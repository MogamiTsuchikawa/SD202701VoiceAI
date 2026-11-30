import { LIGHT_TOOLS, type ToolCall } from './tools';
import type { Message } from './history';

export type LlmEvent = { type: 'text'; text: string } | { type: 'done'; finishReason: 'stop' | 'tool_calls'; toolCalls: ToolCall[] };
type DeltaCall = { index: number; id?: string; type?: string; function?: { name?: string; arguments?: string } };
type Choice = { index?: number; finish_reason?: string | null; delta?: { content?: string | null; tool_calls?: DeltaCall[] } };

export async function* gemmaTokens(messages: Message[], signal: AbortSignal, request = fetch): AsyncGenerator<LlmEvent> {
  // 操作前に結果を言わせず、toolの結果を渡すときだけ報告を促す
  const requestMessages = messages.map((message, index) => index === 0 && message.role === 'system' && messages.at(-1)?.role === 'tool'
    ? { ...message, content: `${message.content}ツールの結果を受け取ったら、操作結果を短い日本語で報告してください。` } : message);
  const response = await request(`${process.env.OLLAMA_URL ?? 'http://127.0.0.1:11435'}/v1/chat/completions`, {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'gemma4:e2b-it-q4_K_M', stream: true, max_tokens: 256,
      temperature: 0.2, reasoning_effort: 'none', messages: requestMessages, tools: LIGHT_TOOLS }),
  });
  if (!response.ok || !response.body) throw new Error(`Ollama HTTP ${response.status}`);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  let finishReason: string | undefined;
  const calls = new Map<number, ToolCall>();
  const accept = (choice: Choice) => {
    if (choice.index !== undefined && choice.index !== 0) return;
    if (finishReason) throw new Error('Ollama data after finish_reason');
    for (const delta of choice.delta?.tool_calls ?? []) {
      if (!Number.isInteger(delta.index) || delta.index < 0 || (delta.type && delta.type !== 'function')) throw new Error('Invalid tool call delta');
      const call = calls.get(delta.index) ?? { id: '', type: 'function', function: { name: '', arguments: '' } };
      // indexごとに結合し、複数の呼び出しの引数を混ぜない
      call.id += delta.id ?? '';
      call.function.name += delta.function?.name ?? '';
      call.function.arguments += delta.function?.arguments ?? '';
      calls.set(delta.index, call);
    }
    if (choice.finish_reason) finishReason = choice.finish_reason;
    return choice.delta?.content ?? undefined;
  };
  try {
    // HTTPの受信単位はSSEの行境界と一致しないため、途中の行を持ち越す。
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      pending += value;
      let newline = pending.indexOf('\n');
      while (newline >= 0) {
        const line = pending.slice(0, newline).trim(); pending = pending.slice(newline + 1);
        if (line.startsWith('data:')) {
          const data = line.slice(5).trim();
          if (data === '[DONE]') {
            const toolCalls = [...calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => call);
            if (finishReason !== 'stop' && finishReason !== 'tool_calls') throw new Error(`Incomplete Ollama response: ${finishReason ?? 'missing finish_reason'}`);
            if ((finishReason === 'tool_calls') !== Boolean(toolCalls.length) || toolCalls.some(c => !c.id || !c.function.name) || new Set(toolCalls.map(c => c.id)).size !== toolCalls.length) throw new Error('Inconsistent tool_calls finish_reason');
            // DONEと終了理由の両方を確認してから実行を許す
            yield { type: 'done', finishReason, toolCalls };
            return;
          }
          const event = JSON.parse(data) as { error?: unknown; choices?: Choice[] };
          if (event.error) throw new Error('Ollama generation failed');
          // reasoningを混ぜず、読み上げ対象のcontentだけを取り出す。
          for (const choice of event.choices ?? []) {
            const text = accept(choice);
            if (text) yield { type: 'text', text };
          }
        }
        newline = pending.indexOf('\n');
      }
    }
    throw new Error('Ollama stream ended before DONE');
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

export function normalizeSpeechText(text: string) {
  // ツール構文が本文に漏れたときは、そのまま読み上げない
  if (/set_light|tool_call|<\|/.test(text)) return '';
  const clean = text.normalize('NFKC')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/gm, '')
    .replace(/[*_`#>|~]/g, '')
    .replace(/\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u200d\ufe0e\ufe0f]/gu, '')
    .replace(/[^\p{L}\p{N}\s。、，,.!?！？ー〜「」『』（）()\-:：]/gu, '')
    .replace(/\s+/g, ' ').trim();
  return /[\p{L}\p{N}]/u.test(clean) ? clean : '';
}

export class Sentences {
  private buffer = '';
  private short = '';
  feed(delta: string) {
    this.buffer += delta;
    const result: string[] = [];
    while (this.buffer) {
      const match = /[。！？!?\n]/.exec(this.buffer);
      // 句点のない長文でも、60文字を上限にTTSへ渡して待ち時間を抑える。
      const boundary = match ? Math.min(match.index + 1, 60) : this.buffer.length >= 60 ? 60 : 0;
      if (!boundary) break;
      const sentence = normalizeSpeechText(this.buffer.slice(0, boundary)); this.buffer = this.buffer.slice(boundary);
      this.short += sentence;
      // 極端に短い断片は次の文と合わせ、合成の不安定さを抑える
      if (this.short.replace(/[^\p{L}\p{N}]/gu, '').length >= 8) { result.push(this.short); this.short = ''; }
    }
    return result;
  }
  finish() { const tail = this.short + normalizeSpeechText(this.buffer); this.buffer = ''; this.short = ''; return tail ? [tail] : []; }
}
