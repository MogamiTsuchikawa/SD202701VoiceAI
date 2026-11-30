/**
 * 普段のOllamaを含めず、このサンプル専用のプロセスを計測する。
 * node scripts/measure-memory.mjs --hono-pid <8788の待受PID> \
 *   --ollama-pid <11435の待受PID> --seconds 120 --output artifacts/memory.json
 * PID省略時は待受ポート（8788 / 11435）から検出する。
 * RSSはpsのKiB値。Metalの共有バッファを加算すると二重計上になる。
 */
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const options = new Map();
for (let i = 2; i < process.argv.length; i += 2) options.set(process.argv[i], process.argv[i + 1]);
let honoPid = Number(options.get('--hono-pid') ?? 0);
let ollamaPid = Number(options.get('--ollama-pid') ?? 0);
const intervalMs = Number(options.get('--interval-ms') ?? 100);
const seconds = Number(options.get('--seconds') ?? 120);
const output = resolve(options.get('--output') ?? resolve(root, 'artifacts/memory.json'));
if (![honoPid, ollamaPid].every(n => Number.isInteger(n) && n >= 0)
  || !Number.isFinite(intervalMs) || intervalMs < 20 || !Number.isFinite(seconds) || seconds <= 0) {
  throw new Error('Use --hono-pid PID --ollama-pid PID [--interval-ms 100] [--seconds 120] [--output FILE]');
}

const labels = ['ollama_server', 'ollama_runner', 'haas_worker', 'irodori_worker', 'hono_silero'];
const processes = new Map();
const categoryPeakKiB = Object.fromEntries(labels.map(label => [label, 0]));
const samples = [];
let simultaneousPeak = { rssKiB: 0, elapsedMs: 0, categories: {} };
let ollamaCombinedPeakKiB = 0;
let stopping = false;
let nextApiAt = 0;
let ollamaApiPeak = { sizeVramBytes: 0, sizeBytes: 0, elapsedMs: 0, models: [] };
const ollamaApiSamples = [];
const discoverListener = port => {
  try { return Number(execFileSync('/usr/sbin/lsof', [`-tiTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).trim().split('\n')[0]); }
  catch { return 0; }
};
process.once('SIGINT', () => { stopping = true; });
process.once('SIGTERM', () => { stopping = true; });
const startedAt = new Date().toISOString();
const start = performance.now();
while (!stopping && performance.now() - start < seconds * 1000) {
  const sampleStart = performance.now();
  if (!honoPid) honoPid = discoverListener(8788);
  if (!ollamaPid) ollamaPid = discoverListener(11435);
  const rows = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,rss=,command='], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
    .trim().split('\n').map(line => {
      const match = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
      return match ? { pid: +match[1], ppid: +match[2], rssKiB: +match[3], command: match[4] } : null;
    }).filter(Boolean);
  const byPid = new Map(rows.map(row => [row.pid, row]));
  // VAD設定の比較でHonoを再起動しても、計測対象を追い直す。
  if (honoPid && !byPid.has(honoPid)) honoPid = discoverListener(8788);
  if (ollamaPid && !byPid.has(ollamaPid)) ollamaPid = discoverListener(11435);
  const descendantOf = (pid, parent) => {
    const seen = new Set();
    while (pid && !seen.has(pid)) {
      if (pid === parent) return true;
      seen.add(pid);
      pid = byPid.get(pid)?.ppid ?? 0;
    }
    return false;
  };
  const totals = Object.fromEntries(labels.map(label => [label, 0]));
  const elapsedMs = performance.now() - start;
  for (const row of rows) {
    let label;
    if (row.pid === honoPid) label = 'hono_silero';
    else if (row.pid === ollamaPid) label = 'ollama_server';
    else if (descendantOf(row.pid, ollamaPid)) label = 'ollama_runner';
    else if (descendantOf(row.pid, honoPid) && /\bspeech worker\b.*Haas-/i.test(row.command)) label = 'haas_worker';
    else if (descendantOf(row.pid, honoPid) && /\bspeech worker\b.*Irodori-/i.test(row.command)) label = 'irodori_worker';
    if (!label) continue;
    totals[label] += row.rssKiB;
    const previous = processes.get(row.pid);
    processes.set(row.pid, {
      pid: row.pid, ppid: row.ppid, label,
      peakRssKiB: Math.max(previous?.peakRssKiB ?? 0, row.rssKiB),
      firstSeenMs: previous?.firstSeenMs ?? elapsedMs,
      lastSeenMs: elapsedMs,
    });
  }
  for (const label of labels) categoryPeakKiB[label] = Math.max(categoryPeakKiB[label], totals[label]);
  ollamaCombinedPeakKiB = Math.max(ollamaCombinedPeakKiB, totals.ollama_server + totals.ollama_runner);
  const rssKiB = Object.values(totals).reduce((a, b) => a + b, 0);
  if (rssKiB > simultaneousPeak.rssKiB) simultaneousPeak = { rssKiB, elapsedMs, categories: totals };
  samples.push({ elapsedMs, rssKiB, categories: totals });
  if (elapsedMs >= nextApiAt) {
    nextApiAt = elapsedMs + 1000;
    try {
      const response = await fetch('http://127.0.0.1:11435/api/ps', { signal: AbortSignal.timeout(500) });
      if (!response.ok) throw new Error('Ollama API unavailable');
      const body = await response.json();
      const models = (body.models ?? []).map(model => ({ name: model.name, size: model.size, size_vram: model.size_vram, context_length: model.context_length }));
      const sizeVramBytes = models.reduce((sum, model) => sum + (model.size_vram ?? 0), 0);
      const sizeBytes = models.reduce((sum, model) => sum + (model.size ?? 0), 0);
      ollamaApiSamples.push({ elapsedMs, models, sizeVramBytes, sizeBytes });
      if (sizeVramBytes > ollamaApiPeak.sizeVramBytes) ollamaApiPeak = { sizeVramBytes, sizeBytes, elapsedMs, models };
    } catch { /* 専用サービスの起動前も計測を続ける。 */ }
  }
  const remaining = intervalMs - (performance.now() - sampleStart);
  if (remaining > 0) await new Promise(resolveDelay => setTimeout(resolveDelay, remaining));
}

const disk = [];
for (const file of ['Haas-616M-ja-v1.0-Q8_0.gguf', 'Irodori-TTS-866M-MF-v4.1-F16.gguf', 'silero-vad-309K-v6.2-F32.gguf']) {
  const info = await stat(resolve(root, 'models', file));
  disk.push({ model: file, logicalBytes: info.size, allocatedBytes: info.blocks * 512 });
}
const manifestPath = resolve(root, 'models/gemma-ollama/manifests/registry.ollama.ai/library/gemma4/e2b-it-q4_K_M');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const blobs = [...new Map([manifest.config, ...manifest.layers].map(blob => [blob.digest, blob])).values()];
const gemma = { model: 'gemma4:e2b-it-q4_K_M (manifest + referenced blobs)', logicalBytes: 0, allocatedBytes: 0, blobCount: blobs.length };
for (const file of [manifestPath, ...blobs.map(blob => resolve(root, 'models/gemma-ollama/blobs', blob.digest.replace(':', '-')))]) {
  const info = await stat(file);
  gemma.logicalBytes += info.size;
  gemma.allocatedBytes += info.blocks * 512;
}
disk.push(gemma);
const report = {
  startedAt, finishedAt: new Date().toISOString(), durationMs: performance.now() - start,
  requestedIntervalMs: intervalMs, sampleCount: samples.length,
  method: 'macOS ps -axo pid,ppid,rss,command; rss in KiB, descendants of explicit dedicated service PIDs',
  scope: 'Hono includes in-process Silero; two speech workers; dedicated Ollama server and all its runner descendants; browser/Vite/OS excluded',
  metal: 'Ollama /api/ps size_vram is recorded as a GPU allocation report, not physical RSS. Apple Silicon shared Metal buffers overlap process mappings; do not add it or logged buffer capacities to RSS. speech.cpp Metal use is not separately measured.',
  ollamaApiPeak, ollamaApiSamples,
  roots: { honoPid, ollamaPid }, processes: [...processes.values()], categoryPeakKiB,
  ollamaCombinedPeakKiB,
  // 各処理のピーク時刻は異なるため、合計と同時使用量のピークは区別する。
  sumOfCategoryPeaksKiB: Object.values(categoryPeakKiB).reduce((a, b) => a + b, 0),
  simultaneousPeak,
  disk: { files: disk, logicalBytes: disk.reduce((sum, file) => sum + file.logicalBytes, 0), allocatedBytes: disk.reduce((sum, file) => sum + file.allocatedBytes, 0) },
  samples,
};
await mkdir(dirname(output), { recursive: true });
await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ output, sampleCount: samples.length, categoryPeakKiB, simultaneousPeak, disk: report.disk }, null, 2));
