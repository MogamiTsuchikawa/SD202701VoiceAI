import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import workletUrl from './capture-worklet.ts?worker&url';
import './style.css';
import { CaptureLifecycle, validateCaptureRate } from './capture-lifecycle';
import { PcmPlayback } from './playback';
interface Event { type: string; text?: string; ms?: number; rate?: number; pcm?: string; turn?: number; start?: number; end?: number; lights?: Record<string, boolean>; executions?: number }
function App() {
  const [status, setStatus] = useState('待機中');
  const [active, setActive] = useState(false);
  const [partial, setPartial] = useState(''); const [input, setInput] = useState(''); const [output, setOutput] = useState('');
  const [events, setEvents] = useState<Event[]>([]);
  const [metrics, setMetrics] = useState<Record<string, number>>({});
  const [lights, setLights] = useState<Record<string, boolean>>({ リビング: false });
  const [executions, setExecutions] = useState(0);
  const lifecycle = useRef(new CaptureLifecycle());
  const running = useRef(false); const cleanup = useRef<() => void>(() => {});
  const state = useRef({ receivedPcm: 0, scheduledPcm: 0, discardedPcm: 0, interrupts: 0, stoppedSources: 0, activeSources: 0, playbackStops: 0, events: [] as Event[] });
  useEffect(() => () => cleanup.current(), []);
  async function start() {
    if (running.current) return; running.current = true; setActive(true);
    const run = lifecycle.current.begin();
    setStatus('接続中'); setInput(''); setOutput(''); setPartial(''); setMetrics({}); setEvents([]); setLights({ リビング: false }); setExecutions(0);
    state.current = { receivedPcm: 0, scheduledPcm: 0, discardedPcm: 0, interrupts: 0, stoppedSources: 0, activeSources: 0, playbackStops: 0, events: [] };
    let stream: MediaStream | undefined; let ctx: AudioContext | undefined; let node: AudioWorkletNode | undefined; let source: MediaStreamAudioSourceNode | undefined;
    let playback: PcmPlayback | undefined;
    let ws: WebSocket;
    const connectSocket = () => new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/audio`);
    // サーバーの生成を止めても、ブラウザに予約済みの音声は鳴り続ける
    const stopPlayback = () => playback?.stop();
    run.own(() => {
      stopPlayback(); node?.disconnect(); source?.disconnect();
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'stop' }));
      else ws?.close();
      if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {});
    });
    const stop = () => {
      run.stop();
      if (lifecycle.current.isCurrent(run)) { running.current = false; setActive(false); setStatus('停止中'); }
    };
    cleanup.current = stop;
    try {
      ctx = new AudioContext(); validateCaptureRate(ctx.sampleRate);
      playback = new PcmPlayback(ctx, state.current);
      await ctx.resume(); if (!run.active) return;
      await ctx.audioWorklet.addModule(workletUrl); if (!run.active) return;
      // 再生音を自分の発話と誤認しにくくする設定。効果はブラウザや機器に依存。
      stream = await run.acquire(
        navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }),
        media => { media.getTracks().forEach(track => { track.stop(); }); },
      );
      if (!stream || !run.active) return;
      source = ctx.createMediaStreamSource(stream);
      node = new AudioWorkletNode(ctx, 'pcm16-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      const mute = ctx.createGain(); mute.gain.value = 0;
      // マイクの自己再生を防ぎつつ、出力先につないでWorkletの処理を進める。
      source.connect(node); node.connect(mute); mute.connect(ctx.destination);
      ws = connectSocket();
      node.port.onmessage = event => {
        if (ws.readyState !== WebSocket.OPEN || !run.active) return;
        // 16 kHz/PCM16の約1秒分。送信が滞ったまま遅延を積み上げない。
        if (ws.bufferedAmount > 32000) { stop(); setStatus('送信が追いつきません'); return; }
        ws.send(event.data as ArrayBuffer);
      };
      ws.onmessage = message => {
        if (!run.active) return;
        const event = JSON.parse(message.data as string) as Event;
        if (event.type === 'audio') {
          state.current.receivedPcm++;
          try {
            if (typeof event.pcm !== 'string' || typeof event.rate !== 'number') throw new Error('Missing PCM');
            playback?.play(event.turn, event.pcm, event.rate);
          }
          catch { stop(); setStatus('音声データが不正です'); }
          return;
        }
        // turn_doneは生成の完了。予約済みのPCMは、その後も再生を続ける。
        state.current.events.push(event); setEvents(current => [...current.slice(-99), event]);
        if (event.ms !== undefined) setMetrics(current => ({ ...current, [event.type]: event.ms as number }));
        if (event.type === 'ready') setStatus('接続済み');
        if (event.type === 'vad_final' && event.turn !== undefined) {
          playback?.begin(event.turn);
          setMetrics(event.ms === undefined ? {} : { vad_final: event.ms });
        }
        // 字幕の返答ではなく、サーバーが実行した結果を表示する
        if (event.type === 'lights' && event.lights) { setLights(event.lights); setExecutions(event.executions ?? 0); }
        // 認識途中の文は書き換わるため、確定字幕とは分けて表示する。
        if (event.type === 'stt_partial') setPartial(event.text ?? '');
        if (event.type === 'stt_final') { setInput(event.text ?? ''); setPartial(''); setOutput(''); }
        if (event.type === 'llm_delta') setOutput(current => current + event.text);
        if (event.type === 'interrupt') { state.current.interrupts++; playback?.interrupt(event.turn ?? 0); }
        if (event.type === 'error') { setStatus(event.text ?? 'エラー'); }
        if (event.type === 'closed') ws.close();
      };
      ws.onerror = () => { if (run.active) { stop(); setStatus('接続エラー'); } };
      ws.onclose = () => { if (run.active) { stop(); setStatus('接続終了'); } };
      Object.assign(window, { __localSts: state.current });
    } catch (error) {
      const current = lifecycle.current.isCurrent(run);
      stop();
      if (current) setStatus(error instanceof Error ? error.message : '起動エラー');
    }
  }
  const labels: Record<string, string> = { vad_final: 'VAD 領域末尾 → 終了確定', stt_final: 'STT 確定', llm_first_token: 'LLM 最初のトークン', tts_first_pcm: 'TTS 最初のPCM', confirmed_to_first_pcm: '終了確定 → 最初のPCM' };
  return <main>
    <p className="eyebrow">TypeScript / React + Vite / Hono</p>
    <h1>声で照明を操作する</h1>
    <p>「リビングの照明を点けて」と話してください。照明はサーバー内のモックです。</p>
    <p className="notice">Haas-ja → Gemma 4 E2B → Irodori。音声・モデルはこのマシン内で処理します。発話は14秒未満にしてください。</p>
    <div className="controls">
      <button type="button" onClick={() => void start()} disabled={active}>会話を開始</button>
      <button type="button" onClick={() => cleanup.current()} disabled={!active}>会話を終了</button>
    </div>
    <p role="status" data-testid="status">{status}</p>
    {Object.entries(lights).map(([room, on]) => <section className={on ? 'light on' : 'light'} key={room}>
      <h2>{room}の照明</h2><strong data-testid={room === 'リビング' ? 'light' : `light-${room}`}>{on ? '点灯' : '消灯'}</strong>
      {room === 'リビング' && <p data-testid="tool-count">ツール実行: {executions} 回</p>}
    </section>)}
    <section><h2>入力字幕</h2><p data-testid="input-transcript"><span data-testid="input">{input || '…'}</span></p>
      <p className="partial" data-testid="partial">認識途中：{partial || '…'}</p>
    </section>
    <section><h2>出力字幕</h2><p data-testid="output-transcript" aria-live="polite"><span data-testid="output">{output || '…'}</span></p></section>
    <section><h2>各段のレイテンシ</h2><dl>{Object.entries(metrics).map(([name, ms]) => <div key={name}><dt>{labels[name] ?? name}</dt><dd>{ms.toFixed(1)} ms</dd></div>)}</dl><p className="notice">最初のPCMはサーバー受信時。スピーカーから聞こえる時刻とは異なります。</p></section>
    <details><summary>イベント</summary><pre data-testid="events">{events.map(e => JSON.stringify(e)).join('\n')}</pre></details>
  </main>;
}
createRoot(document.getElementById('root') as HTMLElement).render(<App />);
