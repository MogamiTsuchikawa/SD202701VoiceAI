// SPDX-License-Identifier: MIT
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LiveConnection, type ServerState } from './connection.js';
import './style.css';

function App() {
  const audio = useRef<HTMLAudioElement>(null);
  const connection = useRef<LiveConnection | null>(null);
  const [status, setStatus] = useState('待機中');
  const [input, setInput] = useState('');
  const [output, setOutput] = useState('');
  const [server, setServer] = useState<ServerState | null>(null);
  const [, render] = useState(0);
  useEffect(() => () => { connection.current?.end(); }, []);
  const active = connection.current && !connection.current.metrics.peerClosed;
  const start = async () => {
    if (!audio.current || active) return;
    setInput(''); setOutput(''); setServer(null);
    const live = new LiveConnection(audio.current, {
      status: setStatus,
      // 字幕は聞き取りの補助。照明の状態はサーバーから受け取る。
      caption: ({ role, delta }) => role === 'input'
        ? setInput((text) => text + delta) : setOutput((text) => text + delta),
      server: setServer,
      update: () => render((value) => value + 1),
    });
    connection.current = live;
    render((value) => value + 1);
    await live.start();
  };
  return <main>
    <p className="eyebrow">TypeScript / React + Vite / Hono</p>
    <h1>声で照明を操作する</h1>
    <p>「リビングの照明を点けて」と話してください。照明はサーバー内のモックです。</p>
    <p className="notice">開始するとマイク音声を OpenAI に送信します。API 利用料がかかります。</p>
    <div className="controls">
      <button type="button" onClick={() => void start()} disabled={Boolean(active)}>会話を開始</button>
      <button type="button" onClick={() => connection.current?.end()} disabled={!active}>会話を終了</button>
    </div>
    <p role="status" data-testid="status">{status}</p>
    <section className={server?.light.on ? 'light on' : 'light'}>
      <h2>リビングの照明</h2>
      <strong data-testid="light">{server?.light.on ? '点灯' : '消灯'}</strong>
      <p data-testid="tool-count">ツール実行: {server?.light.executions ?? 0} 回</p>
    </section>
    <section><h2>入力字幕</h2><p data-testid="input-transcript">{input || '…'}</p></section>
    <section><h2>出力字幕</h2><p data-testid="output-transcript" aria-live="polite">{output || '…'}</p></section>
    {/* biome-ignore lint/a11y/useMediaCaption: 逐次字幕は上の入力・出力欄に表示。 */}
    <audio ref={audio} autoPlay controls aria-label="応答音声" />
    {server?.errorCode && <p role="alert">バックエンド: {server.errorCode}</p>}
    <p>音声トラック受信: {connection.current?.metrics.remoteTracks ?? 0} 本</p>
    {connection.current?.metrics.sessionClosed && <p>マイクと WebRTC を解放しました。</p>}
  </main>;
}
const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);
