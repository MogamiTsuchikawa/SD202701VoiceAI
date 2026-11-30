// SPDX-License-Identifier: MIT
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const directory = join(root, 'excerpts');
const lists = [
  ['live-session', 'GPT-Live セッション設定と推論への委譲'],
  ['live-media', 'ブラウザの WebRTC とデータチャネル'],
  ['live-tool', '完了したツールの結果返却と推論の再開'],
  ['one-shot', 'WAV 一発話を STT・LLM・TTS へつなぐ'],
  ['reply', 'LLM テキストから文単位 TTS と逐次音声へ'],
  ['interruption', '発話開始による割り込み'],
  ['conversation', 'ツール呼び出しと履歴の更新'],
] as const;

// 誌面の桁数に合わせ、全角・幅広文字は2桁として数える。
function columns(line: string): number {
  let result = 0;
  for (const character of line) {
    const c = character.codePointAt(0) ?? 0;
    const wide = c >= 0x1100 && (
      c <= 0x115f || c === 0x2329 || c === 0x232a ||
      (c >= 0x2e80 && c <= 0xa4cf && c !== 0x303f) ||
      (c >= 0xac00 && c <= 0xd7a3) ||
      (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0xfe10 && c <= 0xfe19) ||
      (c >= 0xfe30 && c <= 0xfe6f) ||
      (c >= 0xff01 && c <= 0xff60) ||
      (c >= 0xffe0 && c <= 0xffe6) ||
      (c >= 0x1f300 && c <= 0x1faff) ||
      (c >= 0x20000 && c <= 0x3fffd)
    );
    result += wide ? 2 : 1;
  }
  return result;
}

async function* sourceFiles(path: string): AsyncGenerator<string> {
  const entries = await readdir(path, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) yield* sourceFiles(child);
    else if (/\.tsx?$/.test(entry.name)) yield child;
  }
}

type Excerpt = {
  source: string;
  start: number;
  end: number;
  text: string;
};

async function collect(): Promise<Map<string, Excerpt>> {
  const found = new Map<string, Excerpt>();
  for (const workspace of ['gpt-live', 'local-sts']) {
    for await (const file of sourceFiles(join(root, workspace, 'src'))) {
      const lines = (await readFile(file, 'utf8')).split(/\r?\n/);
      const opened = new Map<string, number>();
      for (const [index, line] of lines.entries()) {
        const marker = line.match(/^\s*\/\/\s*excerpt:(start|end)\s+(\S+)\s*$/);
        if (!marker) continue;
        const [, action, name] = marker;
        if (!name) throw new Error(`Invalid marker in ${file}`);
        if (action === 'start') {
          if (opened.has(name) || found.has(name)) {
            throw new Error(`Duplicate excerpt: ${name}`);
          }
          opened.set(name, index + 1);
          continue;
        }
        const begin = opened.get(name);
        if (begin === undefined) throw new Error(`Unopened excerpt: ${name}`);
        opened.delete(name);
        const block = lines.slice(begin, index);
        if (block.some((value) => value.includes('\t'))) {
          throw new Error(`Tabs are not allowed in excerpt: ${name}`);
        }
        const nonempty = block.filter((value) => value.trim().length > 0);
        const indent = Math.min(...nonempty.map((value) => value.match(/^ */)?.[0].length ?? 0));
        const text = `${block.map((value) => value.slice(indent)).join('\n')}\n`;
        found.set(name, {
          source: relative(root, file).replaceAll('\\', '/'),
          start: begin + 1,
          end: index,
          text,
        });
      }
      if (opened.size > 0) throw new Error(`Unclosed markers: ${file}`);
    }
  }
  return found;
}

async function save(name: string, value: string, check: boolean): Promise<void> {
  const path = join(directory, name);
  if (!check) {
    await writeFile(path, value);
    return;
  }
  let actual: string;
  try {
    actual = await readFile(path, 'utf8');
  } catch {
    throw new Error(`Missing excerpt artifact: ${name}`);
  }
  if (actual !== value) throw new Error(`Stale excerpt artifact: ${name}`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== '--check')) {
    throw new Error('Usage: npm run excerpts -- [--check]');
  }
  const check = args.includes('--check');
  const found = await collect();
  const manifest = [];
  for (const [index, [name, title]] of lists.entries()) {
    const excerpt = found.get(name);
    if (!excerpt) throw new Error(`Missing source excerpt: ${name}`);
    const lines = excerpt.text.slice(0, -1).split('\n');
    const maximum = Math.max(...lines.map(columns));
    if (lines.length < 1 || lines.length > 25 || maximum > 48) {
      throw new Error(`${name}: ${lines.length} lines, ${maximum} columns (limit 25 / 48)`);
    }
    const file = `list${String(index + 1).padStart(2, '0')}-${name}.ts`;
    await save(file, excerpt.text, check);
    manifest.push({
      number: index + 1,
      title,
      file,
      source: excerpt.source,
      start: excerpt.start,
      end: excerpt.end,
      lines: lines.length,
      columns: maximum,
      sha256: createHash('sha256').update(excerpt.text).digest('hex'),
    });
  }
  await save('manifest.json', `${JSON.stringify(manifest, null, 2)}\n`, check);
  const readme = await readFile(join(directory, 'README.md'), 'utf8');
  const table = [
    '| リスト | 内容 | 抜粋 | 実装の範囲 | 行数 | 最大桁 |',
    '| --- | --- | --- | --- | ---: | ---: |',
    ...manifest.map((item) =>
      `| ${item.number} | ${item.title} | [${item.file}](${item.file}) | ` +
      `[${item.source}:${item.start}–${item.end}]` +
      `(../${item.source}#L${item.start}-L${item.end}) | ${item.lines} | ${item.columns} |`,
    ),
  ].join('\n');
  const start = '<!-- mapping:start -->';
  const end = '<!-- mapping:end -->';
  if (!readme.includes(start) || !readme.includes(end)) {
    throw new Error('Missing README mapping markers');
  }
  const expected = readme.replace(
    /<!-- mapping:start -->[\s\S]*?<!-- mapping:end -->/,
    `${start}\n${table}\n${end}`,
  );
  await save('README.md', expected, check);
  console.log(`PASS: ${manifest.length} excerpts, <=25 lines / <=48 columns, source in sync`);
}

await main();
