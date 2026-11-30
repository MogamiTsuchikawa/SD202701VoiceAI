// SPDX-License-Identifier: MIT
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { config } from 'dotenv';
import { createApp } from './app.js';

config({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true });
const service = createApp({ apiKey: process.env.OPENAI_API_KEY ?? '' });
const server = serve({ fetch: service.app.fetch, hostname: '127.0.0.1', port: 8787 });
console.log('GPT-Live Hono: http://127.0.0.1:8787 (UI: http://127.0.0.1:5173)');
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  // 最終利用量を受け取れるよう、HTTPサーバーより先に会話を閉じる。
  await service.shutdown();
  server.close();
}
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
