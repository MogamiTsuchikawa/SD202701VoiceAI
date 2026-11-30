import type { Server } from 'node:http';
import { serve } from '@hono/node-server';
import { WebSocket } from 'ws';
import { describe, it, expect } from 'vitest';
import { allowedOrigin, createApp } from '../src/server/app';
import type { Models } from '../src/server/pipeline';
const models: Models = { stt: { async transcribe() { return 'こんにちは'; } }, tts: { rate: 48000, async *audio() { yield Buffer.alloc(320); } }, async *tokens() { yield { type: 'text', text: 'こんにちは。' }; yield { type: 'done', finishReason: 'stop', toolCalls: [] }; } };
describe('Hono and WebSocket', () => {
  it('serves health and requires upgrade', async () => {
    const { app } = createApp(models);
    expect((await app.request('/api/health')).status).toBe(200);
    expect(await (await app.request('/api/health')).json()).toEqual({ ready: true });
    expect((await app.request('/api/audio')).status).toBe(426);
    expect(allowedOrigin('https://untrusted.example')).toBe(false);
  });
  it('receives PCM, responds and releases on stop', async () => {
    let closed = false;
    const { app, injectWebSocket } = createApp(models, () => ({ close() { closed = true; }, push() { return { active: null, regions: [{ start: 0, end: 0.1 }] }; } }));
    const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }) as Server;
    const sockets = injectWebSocket(server);
    if (!server.listening) await new Promise<void>(resolve => server.once('listening', resolve));
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('No port');
    const ws = new WebSocket(`ws://127.0.0.1:${address.port}/api/audio`); const events: string[] = [];
    try {
      await new Promise<void>((resolve, reject) => {
        ws.on('error', reject);
        ws.on('message', data => {
          const event = JSON.parse(data.toString()) as { type: string }; events.push(event.type);
          if (event.type === 'ready') ws.send(Buffer.alloc(3200));
          if (event.type === 'turn_done') ws.send(JSON.stringify({ type: 'stop' }));
          if (event.type === 'closed') resolve();
        });
      });
      expect(events).toContain('stt_final'); expect(events).toContain('audio'); expect(closed).toBe(true);
    } finally { ws.terminate(); sockets.close(); await new Promise<void>(resolve => server.close(() => resolve())); }
  });
});
