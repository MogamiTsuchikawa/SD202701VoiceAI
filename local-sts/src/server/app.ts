import type { Server } from 'node:http';
import { Hono } from 'hono';
import { WebSocketServer } from 'ws';
import { AudioConnection } from './connection';
import type { Models } from './pipeline';
import { SileroVad, type Detector } from './vad';
export function allowedOrigin(origin: string | undefined) {
  return !origin || ['http://127.0.0.1:5174', 'http://localhost:5174', 'http://127.0.0.1:8788'].includes(origin);
}
export function createApp(models: Models, detector: () => Detector = () => new SileroVad()) {
  const app = new Hono();
  app.get('/api/health', c => c.json({ ready: true }));
  app.get('/api/audio', c => c.json({ error: 'WebSocket upgrade required' }, 426));
  const injectWebSocket = (server: Server) => {
    const sockets = new WebSocketServer({ noServer: true, maxPayload: 6400 });
    // 常駐モデルを共有するため、音声処理は1接続に限定する。
    let occupied = false;
    server.on('upgrade', (request, socket, head) => {
      if (request.url !== '/api/audio' || !allowedOrigin(request.headers.origin) || occupied) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); socket.destroy(); return;
      }
      occupied = true;
      sockets.handleUpgrade(request, socket, head, ws => {
        let connection: AudioConnection | undefined;
        try {
          connection = new AudioConnection(models, detector(), event => { if (ws.readyState === 1) ws.send(JSON.stringify(event)); });
          ws.send(JSON.stringify({ type: 'ready', rate: 16000 }));
        } catch { occupied = false; ws.close(1011, 'VAD startup failed'); }
        ws.on('message', (data, binary) => {
          try {
            if (binary) connection?.push(Buffer.from(data as Buffer));
            else {
              const message = JSON.parse(data.toString()) as { type?: string };
              if (message.type !== 'stop') throw new Error('Unknown control message');
              connection?.close(); ws.send(JSON.stringify({ type: 'closed' })); ws.close();
            }
          } catch { connection?.close(); ws.close(1003, 'Invalid audio or pipeline error'); }
        });
        const close = () => { connection?.close(); occupied = false; };
        ws.once('close', close); ws.once('error', close);
      });
    });
    return sockets;
  };
  return { app, injectWebSocket };
}
