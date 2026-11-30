// SPDX-License-Identifier: MIT
import { Hono } from 'hono';
import WebSocket from 'ws';
import { session } from './session.js';
import { object, type JsonObject, type LightState, ToolHandler } from './tools.js';

export type Control = { send: (event: JsonObject) => void; close: () => void };
export type Attach = (
  id: string,
  apiKey: string,
  receive: (event: JsonObject) => void,
  disconnected: () => void,
) => Promise<Control>;

// ツールはsidebandで扱い、APIキーと操作権限をサーバー側に置く。
export const attach: Attach = (id, apiKey, receive, disconnected) =>
  new Promise((resolve, reject) => {
    const socket = new WebSocket(
      `wss://api.openai.com/v1/live/sessions/${encodeURIComponent(id)}/attach`,
      { headers: { Authorization: `Bearer ${apiKey}` }, handshakeTimeout: 15_000 },
    );
    socket.on('message', (data) => {
      try { receive(object(JSON.parse(data.toString()))); }
      catch { disconnected(); socket.close(); }
    });
    socket.once('error', () => { reject(new Error('Sideband connection failed')); });
    socket.on('close', disconnected);
    socket.once('open', () => resolve({
      send: (event) => {
        if (socket.readyState !== WebSocket.OPEN) throw new Error('Sideband unavailable');
        socket.send(JSON.stringify(event));
      },
      close: () => socket.close(),
    }));
  });

type RecordState = {
  key: string;
  id: string;
  light: LightState;
  status: string;
  errorCode: string | null;
  usage: unknown;
  inputTranscript: string;
  outputTranscript: string;
  events: { type: string; atMs: number; code?: string }[];
  firstOutputAudio: { atMs: number; startMs: number | null } | null;
  lastInputTranscriptEndMs: number | null;
  control?: Control;
  timer?: ReturnType<typeof setTimeout>;
};

type Options = { apiKey: string; fetch?: typeof fetch; attach?: Attach; origins?: string[] };
export function createApp(options: Options) {
  const app = new Hono();
  const records = new Map<string, RecordState>();
  const finalized = new Map<string, () => void>();
  let creating = false;
  const light = { on: false, executions: 0 };
  const http = options.fetch ?? fetch;
  const connect = options.attach ?? attach;
  const origins = options.origins ?? ['http://127.0.0.1:5173', 'http://localhost:5173'];
  const close = (record: RecordState) => {
    if (record.status === 'closed') return;
    record.status = 'closing';
    try { record.control?.send({ type: 'session.close', event_id: crypto.randomUUID() }); }
    catch { record.status = 'disconnected'; }
  };
  app.use('/api/*', async (c, next) => {
    if (c.req.method !== 'GET' && !origins.includes(c.req.header('origin') ?? '')) {
      return c.json({ error: 'Unexpected request origin' }, 403);
    }
    await next();
  });
  app.get('/api/health', (c) => c.json({ ok: true, keyConfigured: Boolean(options.apiKey) }));
  app.post('/api/session', async (c) => {
    if (!options.apiKey.trim()) return c.json({ error: 'OPENAI_API_KEY is not configured' }, 503);
    if (creating || [...records.values()].some((r) => ['created', 'connected', 'closing'].includes(r.status))) {
      return c.json({ error: 'End the existing local conversation first' }, 409);
    }
    if (Number(c.req.header('content-length')) > 65_536) return c.json({ error: 'Offer too large' }, 413);
    let body: JsonObject;
    try { body = object(await c.req.json()); }
    catch { return c.json({ error: 'Invalid JSON' }, 400); }
    if (typeof body.sdp !== 'string' || !body.sdp.trim() || body.sdp.length > 65_536) {
      return c.json({ error: 'An SDP offer is required' }, 400);
    }
    // 同時リクエストで課金セッションが二重作成されないよう、通信前に予約。
    if (creating) return c.json({ error: 'Session creation is already in progress' }, 409);
    creating = true;
    let record: RecordState | undefined;
    try {
      const response = await http('https://api.openai.com/v1/live/sessions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${options.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ session, transport: { type: 'webrtc', sdp: body.sdp } }),
        signal: AbortSignal.timeout(25_000),
      });
      if (!response.ok) {
        return c.json({ error: 'Live session creation failed', upstreamStatus: response.status }, 502);
      }
      const result = object(await response.json());
      const id = object(result.session).id;
      const sdp = object(result.transport).sdp;
      if (typeof id !== 'string' || typeof sdp !== 'string') throw new Error('Invalid SDP response');
      record = {
        key: crypto.randomUUID(), id, light, status: 'created', errorCode: null, usage: null,
        inputTranscript: '', outputTranscript: '', events: [], firstOutputAudio: null,
        lastInputTranscriptEndMs: null,
      };
      records.set(record.key, record);
      const current = record;
      const event = (type: string, code?: string) => {
        current.events.push({ type, atMs: performance.now(), ...(code ? { code } : {}) });
        if (current.events.length > 128) current.events.shift();
      };
      const handler = new ToolHandler(light, (message) => {
        if (!current.control) throw new Error('No sideband');
        current.control.send(message);
        event(message.type as string);
      }, () => event('tool.executed'));
      current.control = await connect(id, options.apiKey, (message) => {
        const type = message.type;
        if (typeof type !== 'string') return;
        if (type === 'response.event') {
          event(String(object(message.event).type));
          void handler.enqueue(message).catch(() => {
            current.errorCode = 'tool_protocol_failed';
            close(current);
          });
        } else if (type === 'session.input_transcript.delta') {
          current.inputTranscript += typeof message.delta === 'string' ? message.delta : '';
          current.lastInputTranscriptEndMs = typeof message.end_ms === 'number' ? message.end_ms : null;
          event(type);
        } else if (type === 'session.output_transcript.delta') {
          current.outputTranscript += typeof message.delta === 'string' ? message.delta : '';
          event(type);
        } else if (type === 'session.output_audio.delta' && !current.firstOutputAudio) {
          current.firstOutputAudio = {
            atMs: performance.now(), startMs: typeof message.start_ms === 'number' ? message.start_ms : null,
          };
          event(type);
        } else if (type === 'error') {
          const code = object(message.error).code;
          current.errorCode = typeof code === 'string' && /^[a-z0-9_]+$/.test(code) ? code : 'live_error';
          event(type, current.errorCode);
        } else if (type === 'session.closed') {
          current.status = 'closed';
          finalized.get(current.key)?.();
          current.usage = message.usage ?? null;
          event(type);
          clearTimeout(current.timer);
          current.control?.close();
          const expiry = setTimeout(() => records.delete(current.key), 300_000);
          expiry.unref();
        } else if (type === 'session.started') {
          current.status = 'connected';
          event(type);
        }
        // sidebandにも届く入出力PCMは、ログにも会話状態にも保存しない。
      }, () => {
        if (current.status !== 'closed') current.status = 'disconnected';
        finalized.get(current.key)?.();
        clearTimeout(current.timer);
      });
      current.status = 'connected';
      // ブラウザを放置しても課金セッションが残り続けないよう、上限を設ける。
      current.timer = setTimeout(() => close(current), 120_000);
      current.timer.unref();
      return c.json({ session: { id }, transport: { type: 'webrtc', sdp }, key: current.key }, 201);
    } catch {
      if (record) {
        if (record.control) { close(record); record.control.close(); }
        record.status = 'failed';
      }
      return c.json({ error: 'Live connection failed; no automatic retry' }, 502);
    } finally {
      creating = false;
    }
  });
  app.get('/api/state/:key', (c) => {
    const record = records.get(c.req.param('key'));
    if (!record) return c.json({ error: 'Unknown local conversation' }, 404);
    const { control: _control, timer: _timer, key: _key, ...state } = record;
    return c.json(state);
  });
  app.post('/api/close/:key', (c) => {
    const record = records.get(c.req.param('key'));
    if (!record) return c.json({ error: 'Unknown local conversation' }, 404);
    close(record);
    return c.json({ status: record.status });
  });
  return {
    app,
    shutdown: async () => {
      await Promise.all([...records.values()].map((record) => {
        if (['closed', 'disconnected', 'failed'].includes(record.status)) return Promise.resolve();
        return new Promise<void>((resolve) => {
          const finish = () => {
            clearTimeout(timer);
            finalized.delete(record.key);
            resolve();
          };
          const timer = setTimeout(finish, 15_000);
          finalized.set(record.key, finish);
          close(record);
        });
      }));
      for (const record of records.values()) { clearTimeout(record.timer); record.control?.close(); }
    },
  };
}
