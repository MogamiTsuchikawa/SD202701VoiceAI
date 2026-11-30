import { describe, it, expect, vi } from 'vitest';
import { AudioConnection } from '../src/server/connection';
import { Sentences, gemmaTokens, normalizeSpeechText } from '../src/server/llm';
import { recognize, reply, type ClientEvent, type Models } from '../src/server/pipeline';
import { readWav, writeWav } from '../src/server/wav';
function fakeModels(): Models {
  return {
    stt: { transcribe: vi.fn(async () => '日本の首都はどこですか') },
    tts: { rate: 48000, async *audio() { yield Buffer.from([1, 0, 2, 0]); yield Buffer.from([3, 0]); } },
    async *tokens() { yield { type: 'text', text: '東京' }; yield { type: 'text', text: 'です。' }; yield { type: 'done', finishReason: 'stop', toolCalls: [] }; },
  };
}
describe('local STS boundaries', () => {
  it('normalizes spoken text while preserving numbers and useful words', () => {
    expect(normalizeSpeechText('**答え**は[東京](https://example.com)です😀。')).toBe('答えは東京です。');
    expect(normalizeSpeechText('- USB は３個です。')).toBe('USB は3個です。');
    expect(normalizeSpeechText('**😀**')).toBe('');
    expect(normalizeSpeechText('set_light{on:true}')).toBe('');
  });
  it('reads PCM16 WAV and rejects truncation', () => {
    const pcm = Buffer.from([1, 0, 255, 127]);
    expect(readWav(writeWav(pcm, 16000))).toEqual({ pcm, rate: 16000 });
    expect(() => readWav(writeWav(pcm, 16000).subarray(0, 45))).toThrow('Truncated');
  });
  it('waits for punctuation and flushes a tail', () => {
    const s = new Sentences(); expect(s.feed('東京')).toEqual([]);
    expect(s.feed('です。次')).toEqual([]); expect(s.finish()).toEqual(['東京です。次']);
    expect(s.feed('あ'.repeat(65))).toEqual(['あ'.repeat(60)]);
  });
  it('emits final STT, text deltas, progressive PCM and separate stage clocks', async () => {
    const models = fakeModels(); const events: ClientEvent[] = []; const signal = new AbortController().signal;
    const text = await recognize(models, Buffer.alloc(3200), 16000, signal, e => events.push(e), 1);
    await reply(models, text, signal, e => events.push(e), 1, performance.now());
    expect(events[0].type).toBe('stt_final');
    expect(events.filter(e => e.type === 'audio')).toHaveLength(2);
    expect(events.filter(e => e.type === 'llm_delta').map(e => e.text).join('')).toBe('東京です。');
    for (const type of ['llm_first_token', 'tts_first_pcm', 'confirmed_to_first_pcm']) expect(events.some(e => e.type === type)).toBe(true);
    expect(events.at(-1)?.type).toBe('turn_done');
  });
  it('VAD onset aborts generation and rejects stale PCM', async () => {
    const events: ClientEvent[] = [];
    let answerSignal: AbortSignal | undefined; let resume: (() => void) | undefined;
    const models = fakeModels();
    models.tokens = async function* (_messages, signal) { answerSignal = signal; yield { type: 'text', text: '東京の天気は晴れです。' }; yield { type: 'done', finishReason: 'stop', toolCalls: [] }; };
    models.tts.audio = async function* () { await new Promise<void>(resolve => { resume = resolve; }); yield Buffer.from([1, 0]); };
    let pushes = 0; const close = vi.fn();
    const connection = new AudioConnection(models, { close, push: () => ++pushes === 1 ? { active: null, regions: [{ start: 0, end: 0.1 }] } : { active: 0.1, regions: [] } }, e => events.push(e));
    connection.push(Buffer.alloc(3200));
    await vi.waitFor(() => expect(resume).toBeDefined());
    connection.push(Buffer.alloc(3200)); resume?.();
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(answerSignal?.aborted).toBe(true); expect(events.filter(e => e.type === 'audio')).toHaveLength(0);
    expect(events.some(e => e.type === 'speech_started')).toBe(true);
    expect(events.find(e => e.type === 'vad_final')?.ms).toBe(0);
    connection.close(); connection.close(); expect(close).toHaveBeenCalledTimes(1);
  });
  it('partial recognition is display-only until VAD final', async () => {
    const events: ClientEvent[] = []; const models = fakeModels(); const tokens = vi.fn(models.tokens); models.tokens = tokens;
    const connection = new AudioConnection(models, { close() {}, push: () => ({ active: 0, regions: [] }) }, e => events.push(e));
    for (let i = 0; i < 11; i++) connection.push(Buffer.alloc(3200));
    await vi.waitFor(() => expect(events.some(e => e.type === 'stt_partial')).toBe(true));
    expect(tokens).not.toHaveBeenCalled(); expect(events.some(e => e.type === 'stt_final')).toBe(false); connection.close();
  });
  it('reads split SSE and ignores reasoning', async () => {
    const encoded = new TextEncoder().encode('data: {"choices":[{"delta":{"reasoning":"hidden","content":"東京"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    let body: RequestInit | undefined;
    const request: typeof fetch = async (_input, options) => { body = options; return new Response(new ReadableStream({ start(c) { c.enqueue(encoded.subarray(0, 37)); c.enqueue(encoded.subarray(37)); c.close(); } })); };
    const result: unknown[] = [];
    for await (const token of gemmaTokens([{ role: 'user', content: '質問' }], new AbortController().signal, request)) result.push(token);
    expect(result).toEqual([{ type: 'text', text: '東京' }, { type: 'done', finishReason: 'stop', toolCalls: [] }]); expect(JSON.parse(body?.body as string).reasoning_effort).toBe('none');
  });
});
