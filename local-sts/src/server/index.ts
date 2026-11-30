import type { Server } from "node:http";
import { serve } from '@hono/node-server';
import { createApp } from './app';
import { openModels } from './pipeline';
// STT・TTSは受付前に起動し、初回発話の読み込み待ちを減らす。
const models = await openModels();
const { app, injectWebSocket } = createApp(models);
const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 8788 });
injectWebSocket(server as Server);
console.log('local-sts ready: http://127.0.0.1:8788');
const close = () => { models.close(); server.close(); process.exit(0); };
process.once('SIGINT', close); process.once('SIGTERM', close);
