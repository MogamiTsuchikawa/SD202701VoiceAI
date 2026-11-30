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
