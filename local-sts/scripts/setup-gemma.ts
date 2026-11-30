import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root } from '../src/server/paths';
const model = 'gemma4:e2b-it-q4_K_M';
const modelDir = resolve(root, 'models/gemma-ollama');
async function digest(path: string) {
  const h = createHash('sha256'); for await (const chunk of createReadStream(path)) h.update(chunk); return h.digest('hex');
}
async function verify() {
  const path = resolve(modelDir, 'manifests/registry.ollama.ai/library/gemma4/e2b-it-q4_K_M');
  // タグ名が同じでも配布内容は変わりうるため、マニフェスト自体を固定する。
  const expected = '9697b22037d77262e15dec7eaf77cabba945572bf1ce097354478c684a54110d';
  if (await digest(path) !== expected) throw new Error('Gemma manifest changed; review pin');
  const manifest = JSON.parse(await readFile(path, 'utf8')) as { config: { digest: string; size: number }; layers: { digest: string; size: number }[] };
  const blobs = [manifest.config, ...manifest.layers];
  // マニフェストだけでは、重みファイルの欠損・破損を検出できない。
  for (const blob of blobs) {
    if (!blob.digest.startsWith('sha256:')) throw new Error('Invalid digest algorithm');
    const file = resolve(modelDir, 'blobs', blob.digest.replace(':', '-'));
    if ((await stat(file)).size !== blob.size || await digest(file) !== blob.digest.slice(7)) throw new Error('Gemma blob mismatch');
  }
  console.log(JSON.stringify({ model, verifiedBlobs: blobs.length, localManifestSha256: expected }));
}
const action = process.argv[2];
if (action === 'verify') await verify();
else if (action === 'serve' || action === 'pull') {
  const version = spawnSync('ollama', ['--version'], { encoding: 'utf8' });
  if (!`${version.stdout}${version.stderr}`.includes('0.40.9')) throw new Error('Install official Ollama 0.40.9');
  await mkdir(modelDir, { recursive: true });
  // 専用ポートと保存先を使い、普段のOllama設定やモデルと混在させない。
  const env = { ...process.env, OLLAMA_HOST: '127.0.0.1:11435', OLLAMA_MODELS: modelDir, OLLAMA_CONTEXT_LENGTH: '4096', OLLAMA_NO_CLOUD: '1', OLLAMA_NUM_PARALLEL: '1' };
  const child = spawn('ollama', action === 'serve' ? ['serve'] : ['pull', model], { env, stdio: 'inherit' });
  process.once('SIGINT', () => child.kill('SIGINT')); process.once('SIGTERM', () => child.kill('SIGTERM'));
  const code = await new Promise<number | null>((resolveExit, reject) => { child.once('exit', resolveExit); child.once('error', reject); });
  if (code !== 0) throw new Error('Ollama failed');
  if (action === 'pull') await verify();
} else { console.error('Usage: npm run gemma -- serve|pull|verify'); process.exitCode = 1; }
