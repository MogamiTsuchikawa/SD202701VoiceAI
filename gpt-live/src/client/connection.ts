// SPDX-License-Identifier: MIT
export type BrowserMetrics = {
  sessionStarted: boolean;
  sessionClosed: boolean;
  remoteTracks: number;
  remoteAudioSamples: number;
  firstInputAudioAtMs: number | null;
  lastInputAudioAtMs: number | null;
  firstOutputAudioAtMs: number | null;
  inputEndToOutputMs: number | null;
  microphoneStopped: boolean;
  peerClosed: boolean;
  events: { type: string; atMs: number }[];
};
export type Caption = { role: 'input' | 'output'; delta: string };
export type ServerState = {
  light: { on: boolean; executions: number };
  status: string;
  errorCode: string | null;
  usage: unknown;
};
export type Diagnostic = { metrics: BrowserMetrics; key?: string; server?: ServerState };
declare global { interface Window { __gptLive?: Diagnostic } }

type Handlers = {
  status: (text: string) => void;
  caption: (caption: Caption) => void;
  server: (state: ServerState) => void;
  update: () => void;
};
export class LiveConnection {
  private peer?: RTCPeerConnection;
  private events?: RTCDataChannel;
  private microphone?: MediaStream;
  private context?: AudioContext;
  private frame = 0;
  private poll?: ReturnType<typeof setInterval>;
  private closeTimeout?: ReturnType<typeof setTimeout>;
  private startTimeout?: ReturnType<typeof setTimeout>;
  private key?: string;
  private closing = false;
  readonly metrics: BrowserMetrics = {
    sessionStarted: false, sessionClosed: false, remoteTracks: 0, remoteAudioSamples: 0,
    firstInputAudioAtMs: null, lastInputAudioAtMs: null, firstOutputAudioAtMs: null,
    inputEndToOutputMs: null, microphoneStopped: false, peerClosed: false, events: [],
  };
  constructor(private readonly audio: HTMLAudioElement, private readonly handlers: Handlers) {
    window.__gptLive = { metrics: this.metrics };
  }

  private measure(stream: MediaStream, input: boolean) {
    const context = this.context;
    if (!context) return;
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    const mute = context.createGain();
    // 計測用の入力音声をスピーカーへ戻すと、回り込みが起こる。
    mute.gain.value = 0;
    source.connect(analyser).connect(mute).connect(context.destination);
    const samples = new Float32Array(analyser.fftSize);
    const tick = () => {
      if (this.metrics.peerClosed) return;
      analyser.getFloatTimeDomainData(samples);
      const rms = Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);
      const now = performance.now();
      if (rms > 0.005) {
        if (input) {
          this.metrics.firstInputAudioAtMs ??= now;
          this.metrics.lastInputAudioAtMs = now;
          if (this.metrics.firstOutputAudioAtMs !== null) {
            this.metrics.inputEndToOutputMs = this.metrics.firstOutputAudioAtMs - now;
          }
        } else {
          this.metrics.remoteAudioSamples += 1;
          if (this.metrics.firstOutputAudioAtMs === null) {
            this.metrics.firstOutputAudioAtMs = now;
            if (this.metrics.lastInputAudioAtMs !== null) {
              this.metrics.inputEndToOutputMs = now - this.metrics.lastInputAudioAtMs;
            }
          }
        }
      }
      this.frame = requestAnimationFrame(tick);
    };
    tick();
  }

  private handle = (event: MessageEvent<string>) => {
    const message = JSON.parse(event.data);
    const type = String(message.type);
    this.metrics.events.push({ type, atMs: performance.now() });
    if (type === 'session.started') {
      clearTimeout(this.startTimeout);
      this.metrics.sessionStarted = true;
      this.handlers.status('接続済み');
    } else if (type === 'session.closed') {
      this.metrics.sessionClosed = true;
      this.handlers.status('終了済み（session.closed 受信）');
      void this.refresh();
      this.cleanup();
    } else if (type === 'session.input_transcript.delta' || type === 'session.output_transcript.delta') {
      this.handlers.caption({ role: type.includes('input_') ? 'input' : 'output', delta: message.delta });
    } else if (type === 'error') {
      // 上流のエラー本文には内部情報が含まれうるため、コードだけを表示。
      this.handlers.status(`Live エラー: ${message.error?.code ?? 'unknown'}`);
    }
    this.handlers.update();
  };

  private async gather(peer: RTCPeerConnection) {
    if (peer.iceGatheringState === 'complete') return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        peer.removeEventListener('icegatheringstatechange', check);
        reject(new Error('ICE gathering timed out'));
      }, 10_000);
      function check() {
        if (peer.iceGatheringState !== 'complete') return;
        clearTimeout(timer);
        peer.removeEventListener('icegatheringstatechange', check);
        resolve();
      }
      peer.addEventListener('icegatheringstatechange', check);
      check();
    });
  }

  async start() {
    this.handlers.status('接続中');
    try {
      this.context = new AudioContext();
      // ブラウザの自動再生制限に備え、開始ボタンの操作中に有効化。
      await this.context.resume();
      const connection = new RTCPeerConnection();
      this.peer = connection;
      connection.addEventListener('track', ({ track, streams }) => {
        const remote = streams[0] ?? new MediaStream([track]);
        this.metrics.remoteTracks += 1;
        this.audio.srcObject = remote;
        this.measure(remote, false);
        void this.audio.play().catch(() => this.handlers.status('再生ボタンを押してください'));
      });
      // 応答音声をマイクが拾い、ユーザーの発話と誤認するのを抑える。
      const microphone = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
      });
      this.microphone = microphone;
      // マイク許可を待つ間に終了された場合も、取得したトラックを解放。
      if (this.metrics.peerClosed) {
        for (const track of microphone.getTracks()) track.stop();
        return;
      }
      this.measure(microphone, true);
      const handle = this.handle;
      // excerpt:start live-media
      // マイクの音声はメディアトラックで送る
      for (const track of
        microphone.getAudioTracks()) {
        connection.addTrack(track, microphone);
      }
      // 字幕などのイベントはデータチャネルで受ける
      const events =
        connection.createDataChannel('oai-events');
      events.addEventListener('message', handle);
      const offer = await connection.createOffer();
      await connection.setLocalDescription(offer);
      // 接続候補を接続情報に含めてから送る
      await this.gather(connection);
      // excerpt:end live-media
      this.events = events;
      events.addEventListener('close', () => {
        if (!this.metrics.sessionClosed && !this.metrics.peerClosed) {
          this.handlers.status('切断（最終利用量未確認）');
          this.cleanup();
        }
      });
      const response = await fetch('/api/session', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sdp: connection.localDescription?.sdp }),
        signal: AbortSignal.timeout(40_000),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(`${error.error}${error.upstreamStatus ? ` (HTTP ${error.upstreamStatus})` : ''}`);
      }
      const result = await response.json();
      this.key = result.key;
      if (window.__gptLive) window.__gptLive.key = result.key;
      if (this.metrics.peerClosed) {
        void fetch(`/api/close/${this.key}`, { method: 'POST' });
        return;
      }
      await connection.setRemoteDescription({ type: 'answer', sdp: result.transport.sdp });
      // HTTPでの作成時に開始済み。データチャネルからsession.startは送らない。
      this.startTimeout = setTimeout(() => {
        if (!this.metrics.sessionStarted) {
          this.handlers.status('session.started 待機タイムアウト');
          this.end();
        }
      }, 15_000);
      this.poll = setInterval(() => void this.refresh(), 400);
      await this.refresh();
    } catch (error) {
      this.handlers.status(error instanceof Error ? error.message : '接続に失敗しました');
      if (this.key) void fetch(`/api/close/${this.key}`, { method: 'POST' });
      this.cleanup();
    }
  }

  async refresh() {
    if (!this.key) return;
    try {
      const response = await fetch(`/api/state/${this.key}`);
      if (!response.ok) return;
      const state: ServerState = await response.json();
      if (window.__gptLive) window.__gptLive.server = state;
      this.handlers.server(state);
    } catch { /* ローカルサーバーが先に終了した場合も、終了処理を妨げない。 */ }
  }

  end() {
    if (this.closing || this.metrics.peerClosed) return;
    this.closing = true;
    // 終了通知を待つ間も、新しい発話を送らないよう先にマイクを無効化。
    for (const track of this.microphone?.getTracks() ?? []) track.enabled = false;
    this.handlers.status('終了処理中');
    if (this.events?.readyState === 'open' && this.metrics.sessionStarted) {
      this.events.send(JSON.stringify({ type: 'session.close', event_id: crypto.randomUUID() }));
    } else if (this.key) {
      void fetch(`/api/close/${this.key}`, { method: 'POST' });
    } else {
      this.handlers.status('接続を中断しました');
      this.cleanup();
      return;
    }
    // 最終利用量はsession.closedで届くため、接続の解放は受信まで待つ。
    this.closeTimeout = setTimeout(() => {
      this.handlers.status('終了タイムアウト（最終利用量未確認）');
      this.cleanup();
    }, 15_000);
  }

  cleanup() {
    if (this.metrics.peerClosed) return;
    this.metrics.peerClosed = true;
    clearTimeout(this.closeTimeout);
    clearTimeout(this.startTimeout);
    clearInterval(this.poll);
    cancelAnimationFrame(this.frame);
    for (const track of this.microphone?.getTracks() ?? []) track.stop();
    this.metrics.microphoneStopped = true;
    this.events?.close();
    this.peer?.close();
    this.audio.pause();
    this.audio.srcObject = null;
    void this.context?.close();
    this.handlers.update();
  }
}
