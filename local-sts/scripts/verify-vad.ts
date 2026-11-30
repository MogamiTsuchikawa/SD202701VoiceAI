// STT・LLM・TTSのパイプラインを動かさず、Sileroの発話区切りだけを比較する。
// 生成音声と結果はGitの管理対象外。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root } from '../src/server/paths';
import { SileroVad } from '../src/server/vad';
import { readWav } from '../src/server/wav';

const output = resolve(root, 'artifacts/vad-tuning');
await mkdir(output, { recursive: true });
function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`${command}: ${result.stderr}`);
}
function quietIntervals(pcm: Buffer, rate: number) {
  // 合成時に指定した間と、波形上の静かな区間は一致するとは限らない。
  const result = []; let start = 0;
  for (let i = 0; i <= pcm.length; i += 2) {
    if (i < pcm.length && Math.abs(pcm.readInt16LE(i)) <= 327) continue;
    if (start > 0 && i - start >= rate * 2 * 0.08) {
      result.push({ start: start / (rate * 2), end: i / (rate * 2), durationMs: (i - start) / (rate * 2) * 1000 });
    }
    start = i + 2;
  }
  return result;
}
const fixtures = [];
// 文中の短い間を発話終了と誤判定しないか、同じ文で間の長さを変える。
for (const pauseMs of [200, 250, 300]) {
 for (const phrase of ['capital', 'light', 'tomorrow']) {
  const text = phrase === 'capital' ? `日本の首都は[[slnc ${pauseMs}]]どこですか。短く答えてください。`
    : phrase === 'light' ? `今日は[[slnc ${pauseMs}]]リビングの照明を[[slnc ${pauseMs}]]つけてください。`
    : `明日の朝は[[slnc ${pauseMs}]]いつもより早く[[slnc ${pauseMs}]]起こしてください。`;
  const aiff = resolve(output, `${phrase}-pause-${pauseMs}.aiff`);
  const wav = resolve(output, `${phrase}-pause-${pauseMs}.wav`);
  run('say', ['-v', 'Kyoko', '-o', aiff, text]);
  run('ffmpeg', ['-y', '-loglevel', 'error', '-i', aiff, '-af', 'adelay=1500,apad=pad_dur=2', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav]);
  const bytes = await readFile(wav);
  const audio = readWav(bytes);
  fixtures.push({ name: `${phrase}-pause-${pauseMs}`, text, path: wav, sha256: createHash('sha256').update(bytes).digest('hex'), pauseMs, quietIntervals: quietIntervals(audio.pcm, audio.rate), ...audio });
 }
}
for (const name of ['question', 'interrupt-input']) {
  const path = resolve(root, `artifacts/${name}.wav`);
  if (!existsSync(path)) continue;
  const bytes = await readFile(path); const audio = readWav(bytes);
  if (audio.rate !== 16000) throw new Error('16 kHz fixture required');
  fixtures.push({ name, text: 'Existing verification fixture', path, sha256: createHash('sha256').update(bytes).digest('hex'), pauseMs: null, ...audio });
}
const results = [];
for (const minSilenceMs of [200, 250, 280, 300, 320, 350, 500]) {
  for (const chunkMs of [100, 50]) {
    for (const fixture of fixtures) {
      const vad = new SileroVad(minSilenceMs);
      const regions = [];
      // 短い既存音声も終了判定まで進むよう、末尾に無音を補う。
      const pcm = Buffer.concat([fixture.pcm, Buffer.alloc(64000)]);
      try {
        const bytesPerChunk = chunkMs * 32;
        for (let pos = 0; pos < pcm.length; pos += bytesPerChunk) {
          const chunk = pcm.subarray(pos, pos + bytesPerChunk);
          const got = vad.push(chunk);
          for (const region of got.regions) {
            // 発話末尾と、受信チャンク単位で終了が確定した時刻を分ける。
            const confirmedAt = (pos + chunk.length) / 32000;
            regions.push({ ...region, confirmedAt, waitMs: (confirmedAt - region.end) * 1000 });
          }
        }
      } finally { vad.close(); }
      results.push({ fixture: fixture.name, minSilenceMs, chunkMs, regions });
    }
  }
}
const report = { createdAt: new Date().toISOString(), speechPadMs: 30, minSpeechMs: 250, fixtures: fixtures.map(({ pcm: _pcm, ...fixture }) => fixture), results };
await writeFile(resolve(output, 'comparison.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
if (results.some(result => result.minSilenceMs === 280 && result.chunkMs === 50 && result.fixture.includes('-pause-') && result.regions.length !== 1)) {
  throw new Error('Selected VAD setting split a short-pause fixture; inspect comparison.json');
}
