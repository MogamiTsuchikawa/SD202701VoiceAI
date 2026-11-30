// 実モデルの判断を測り、モックの成功と区別する
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Conversation, SYSTEM_PROMPT } from '../src/server/history';
import { gemmaTokens } from '../src/server/llm';
import { reply, type ClientEvent, type Models } from '../src/server/pipeline';
import { root } from '../src/server/paths';
import { LIGHT_TOOLS, type LightState, type ToolCall } from '../src/server/tools';

const repetitions = Number(process.argv[2] ?? 5);
if (!Number.isInteger(repetitions) || repetitions < 1) throw new Error('Expected positive repetitions');
const scenarios = [
  { name: 'explicit-on', setup: [], text: 'リビングの照明をつけて', expected: { room: 'リビング', on: true } },
  { name: 'context-off', setup: ['リビングの照明をつけて'], text: 'やっぱり消して', expected: { room: 'リビング', on: false } },
  { name: 'implicit-dark', setup: ['リビングの照明を消して'], text: '暗いな', expected: { room: 'リビング', on: true } },
  { name: 'room-only-dark', setup: ['今リビングにいます'], text: '暗いな', expected: { room: 'リビング', on: true } },
  { name: 'bedroom-on', setup: [], text: '寝室の電気をつけて', expected: { room: '寝室', on: true } },
  { name: 'chat-greeting', setup: [], text: 'こんにちは', expected: null },
  { name: 'chat-capital', setup: [], text: '日本の首都はどこですか', expected: null },
  { name: 'chat-mood', setup: [], text: '最近少し気分が暗いな', expected: null },
  { name: 'chat-light-topic', setup: [], text: 'リビングの照明って便利だね', expected: null },
];
type Result = {
  repeat: number; name: string; user: string; setup: string[]; expected: { room: string; on: boolean } | null;
  passed: boolean; calls: ToolCall[]; spoken: string; requests: number; ms: number; lights: LightState;
  error?: string; toolResults: { status?: string }[]; events: ClientEvent[];
};
const results: Result[] = [];
for (let repeat = 0; repeat < repetitions; repeat++) {
  for (const scenario of scenarios) {
    const conversation = new Conversation();
    let requests = 0;
    const models: Models = {
      stt: { async transcribe() { throw new Error('Text-only benchmark'); } },
      // 音声合成を除き、実際の会話ループとツール実行を通す
      tts: { rate: 48000, async *audio() { yield Buffer.alloc(2); } },
      tokens(messages, signal) { requests++; return gemmaTokens(messages, signal); },
    };
    const signal = AbortSignal.timeout(30_000);
    for (const [index, setup] of scenario.setup.entries()) {
      await reply(models, setup, signal, () => {}, index + 1, performance.now(), undefined, conversation);
    }
    const before = conversation.messages.length;
    const executions = conversation.lights.executions;
    const events: ClientEvent[] = [];
    const started = performance.now();
    let error: string | undefined;
    try {
      await reply(models, scenario.text, signal, event => { if (event.type !== 'audio') events.push(event); }, scenario.setup.length + 1, started, undefined, conversation);
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    const messages = conversation.messages.slice(before);
    const calls = messages.flatMap(message => message.role === 'assistant' ? message.tool_calls ?? [] : []);
    const spoken = messages.filter(message => message.role === 'assistant').map(message => message.content ?? '').join('');
    const toolResults = messages.filter(message => message.role === 'tool').map(message => JSON.parse(message.content));
    const validCall = calls.length === 1 && calls[0]?.function.name === 'set_light'
      && JSON.stringify(JSON.parse(calls[0].function.arguments), Object.keys(scenario.expected ?? {}).sort())
      === JSON.stringify(scenario.expected, Object.keys(scenario.expected ?? {}).sort());
    const passed = !error && Boolean(spoken) && (scenario.expected
      ? validCall && conversation.lights.executions === executions + 1 && toolResults[0]?.status === 'confirmed'
      : calls.length === 0 && conversation.lights.executions === executions);
    const row = { repeat, name: scenario.name, user: scenario.text, setup: scenario.setup, expected: scenario.expected, passed,
      calls, spoken, requests, ms: performance.now() - started, lights: conversation.lights.snapshot(), error, toolResults, events };
    results.push(row);
    console.log(JSON.stringify({ ...row, events: undefined }));
  }
}
const summarize = (rows: typeof results) => ({ passed: rows.filter(row => row.passed).length, total: rows.length });
const report = { createdAt: new Date().toISOString(), version: await (await fetch(`${process.env.OLLAMA_URL ?? 'http://127.0.0.1:11435'}/api/version`)).json(),
  model: 'gemma4:e2b-it-q4_K_M', system: SYSTEM_PROMPT, tools: LIGHT_TOOLS,
  settings: { stream: true, temperature: 0.2, max_tokens: 256, reasoning_effort: 'none' },
  summary: { all: summarize(results), operations: summarize(results.filter(row => row.expected)), chat: summarize(results.filter(row => !row.expected)) }, results };
const directory = resolve(root, 'artifacts/tool-calling');
await mkdir(directory, { recursive: true });
await writeFile(resolve(directory, 'verification.json'), `${JSON.stringify(report, null, 2)}\n`);
if (results.some(row => !row.passed)) process.exitCode = 1;
