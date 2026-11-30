import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, stat } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { root } from '../src/server/paths';
export async function digest(path: string) {
  const hash = createHash('sha256');
  // 大きなモデル全体をメモリに載せずに検証する。
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
// 配布元の更新で認識・合成の結果が変わらないよう、版とハッシュを固定する。
const lock = JSON.parse(await readFile(resolve(root, 'speech-models.lock.json'), 'utf8')) as { models: { name: string; repository: string; revision: string; file: { file: string; size: number; sha256: string } }[] };
await mkdir(resolve(root, 'models'), { recursive: true });
for (const model of lock.models) {
  if (process.argv.length > 2 && !process.argv.slice(2).includes(model.name)) continue;
  const path = resolve(root, 'models', model.file.file);
  const verify = async (file: string) => {
    if ((await stat(file)).size !== model.file.size || await digest(file) !== model.file.sha256) throw new Error(`Model hash mismatch: ${model.name}`);
  };
  if (!await stat(path).catch(() => null)) {
    const url = `https://huggingface.co/${model.repository}/resolve/${model.revision}/${model.file.file}`;
    const result = spawnSync('curl', ['--fail', '--location', '--retry', '3', '--continue-at', '-', '--output', `${path}.part`, url], { stdio: 'inherit' });
    if (result.status !== 0) throw new Error('Download failed');
    // 中断した取得は再開できるが、検証前のファイルはモデルとして使わない。
    await verify(`${path}.part`); await rename(`${path}.part`, path);
  }
  await verify(path); console.log(JSON.stringify({ model: model.name, verified: true, sha256: model.file.sha256 }));
}
