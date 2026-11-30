import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { openModels, recognize, reply, type ClientEvent } from './pipeline';
import { readWav, writeWav } from './wav';
import { root } from './paths';
const input = process.argv[2];
if (!input) { console.error('Usage: npm run one-shot -- input.wav [output.wav]'); process.exit(1); }
const output = resolve(process.argv[3] ?? `${root}/outputs/reply.wav`);
const models = await openModels();
const emit = (event: ClientEvent) => {
  if (event.type !== 'audio') console.log(JSON.stringify(event));
};
try {
  // excerpt:start one-shot
  // STTにはWAVのサンプルレートも渡す
  const { pcm, rate } = readWav(
    await readFile(input),
  );
  const signal = new AbortController().signal;
  const parts: Buffer[] = [];
  const started = performance.now();
  const text = await recognize(
    models, pcm, rate, signal, emit, 1,
  );
  // 認識結果が空なら返答を作らない
  if (!text) throw new Error('Empty STT');
  await reply(
    models, text, signal, emit, 1, started,
    chunk => parts.push(chunk),
  );
  // TTSの出力レート（48kHz）で保存
  const wav = writeWav(
    Buffer.concat(parts), models.tts.rate,
  );
  await mkdir(dirname(output),
    { recursive: true });
  await writeFile(output, wav);
  // excerpt:end one-shot
  console.log(JSON.stringify({ type: 'wav_written', path: output, bytes: wav.length }));
} finally { models.close(); }
