import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { SpeechWorker, TTS_VOICE } from '../src/server/worker';
import { paths, root } from '../src/server/paths';
import { writeWav } from '../src/server/wav';

const output = resolve(process.argv[2] ?? `${root}/artifacts/voice-verification`);
const oldVoice = { voice: 'none', seed: 42, instructions: '落ち着いた声で、自然な日本語を話してください。' };
const phrases = [
  'はい。', '東京です。', 'はい、わかりました。', 'こんにちは。',
  'リビングの照明をつけました。', 'リビングの照明を消しました。',
  'ありがとうございます。', 'お元気ですか。',
];
interface Result {
  name: string; category: string; text: string; recognized: string; surfaceMatch: boolean;
  rate: number; seconds: number; firstPcmMs: number | null; sha256: string;
  bytes: number; chunks: number; peak: number; clippedSamples: number;
  maxAdjacentJump: number; chunkBoundaryJumps: number[];
}
const results: Result[] = [];
let stt: SpeechWorker | undefined; let tts: SpeechWorker | undefined;
const surface = (text: string) => text.normalize('NFKC').replace(/[\p{P}\p{Z}\s]/gu, '');
try {
  await mkdir(output, { recursive: true });
  tts = await new SpeechWorker().start(paths.tts);
  stt = await new SpeechWorker().start(paths.stt);
  if (tts.rate !== 48000) throw new Error(`Expected 48000 Hz, got ${tts.rate}`);
  async function* baseline(text: string) {
    if (!tts) throw new Error('TTS not ready');
    for await (const event of tts.request('synthesize', { ...oldVoice, text })) {
      if (event.type === 'chunk' && event.pcm) yield Buffer.from(event.pcm, 'base64');
      if (event.type === 'end' && event.stop !== 'complete') throw new Error('Incomplete baseline synthesis');
    }
  }
  async function synth(name: string, text: string, prior = false, category = prior ? 'baseline' : 'primary') {
    if (!tts || !stt) throw new Error('Models not ready');
    const parts: Buffer[] = []; const chunkBoundaryJumps: number[] = [];
    let firstPcmMs: number | null = null; let last: number | undefined;
    const start = performance.now();
    for await (const chunk of prior ? baseline(text) : tts.audio(text)) {
      if (!chunk.length) continue;
      if (chunk.length % 2) throw new Error('Invalid PCM16 chunk');
      firstPcmMs ??= performance.now() - start;
      if (last !== undefined) chunkBoundaryJumps.push(Math.abs(chunk.readInt16LE(0) - last));
      last = chunk.readInt16LE(chunk.length - 2); parts.push(chunk);
    }
    const pcm = Buffer.concat(parts); let peak = 0; let clippedSamples = 0; let maxAdjacentJump = 0;
    for (let offset = 0; offset < pcm.length; offset += 2) {
      const sample = pcm.readInt16LE(offset); peak = Math.max(peak, Math.abs(sample));
      if (Math.abs(sample) >= 32767) clippedSamples++;
      if (offset) maxAdjacentJump = Math.max(maxAdjacentJump, Math.abs(sample - pcm.readInt16LE(offset - 2)));
    }
    // 再認識にも生成時のレートを渡し、速度差を混ぜない
    await writeFile(resolve(output, `${name}.wav`), writeWav(pcm, tts.rate));
    const recognized = await stt.transcribe(pcm, tts.rate);
    const result: Result = {
      name, category, text, recognized, surfaceMatch: surface(text) === surface(recognized),
      rate: tts.rate, seconds: pcm.length / 2 / tts.rate, firstPcmMs,
      sha256: createHash('sha256').update(pcm).digest('hex'), bytes: pcm.length,
      chunks: parts.length, peak, clippedSamples, maxAdjacentJump, chunkBoundaryJumps,
    };
    results.push(result); console.log(JSON.stringify(result));
  }
  await synth('prior-short', phrases[0], true);
  await synth('prior-on', phrases[4], true);
  await synth('prior-off', phrases[5], true);
  for (const [index, text] of phrases.entries()) await synth(`fixed-${index}`, text);
  await synth('combined-pair', 'はい。東京です。', false, 'challenge');
  await synth('fixed-on-repeat', phrases[4], false, 'repeat');
  // 表記の一致と内容の一致は異なるため、原文も保存する
  await writeFile(resolve(output, 'results.json'), `${JSON.stringify({
    timestamp: new Date().toISOString(), oldVoice, voice: TTS_VOICE, results,
  }, null, 2)}\n`);
} finally { tts?.close(); stt?.close(); }
