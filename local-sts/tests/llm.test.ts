import { describe, expect, it } from 'vitest';
import { Conversation } from '../src/server/history';
import { gemmaTokens, type LlmEvent } from '../src/server/llm';

function sse(events: unknown[], done = true): typeof fetch {
  const wire = events.map(event => `data: ${JSON.stringify(event)}\r\n\r\n`).join('') + (done ? 'data: [DONE]\r\n\r\n' : '');
  const bytes = new TextEncoder().encode(wire);
  return async () => new Response(new ReadableStream({ start(controller) {
    for (let index = 0; index < bytes.length; index += 13) controller.enqueue(bytes.subarray(index, index + 13));
    controller.close();
  } }));
}
async function read(request: typeof fetch) {
  const events: LlmEvent[] = [];
  for await (const event of gemmaTokens([{ role: 'user', content: '照明をつけて' }], new AbortController().signal, request)) events.push(event);
  return events;
}
const chunk = (delta: unknown, finish_reason: string | null = null) => ({ choices: [{ index: 0, delta, finish_reason }] });

describe('OpenAI-compatible tool call stream', () => {
  it('requests a result report only after a tool reply without mutating stored history', async () => {
    const history = new Conversation(); history.start('照明をつけて');
    const bodies: { messages: { role: string; content: string }[] }[] = [];
    const request: typeof fetch = async (input, options) => {
      bodies.push(JSON.parse(options?.body as string));
      return sse([chunk({}, 'stop')])(input, options);
    };
    for await (const _event of gemmaTokens(history.messages, new AbortController().signal, request)) {}
    const call = { id: 'a', type: 'function' as const, function: { name: 'set_light', arguments: '{}' } };
    history.calls(undefined, [call]); history.result(call, '{"status":"confirmed"}');
    const before = structuredClone(history.messages);
    for await (const _event of gemmaTokens(history.messages, new AbortController().signal, request)) {}
    expect(bodies[0].messages[0].content).toBe(before[0].content);
    expect(bodies[1].messages[0].content).toBe(`${before[0].content}ツールの結果を受け取ったら、操作結果を短い日本語で報告してください。`);
    expect(bodies[1].messages.at(-1)?.role).toBe('tool');
    expect(history.messages).toEqual(before);
  });

  it('joins argument/name/id fragments by index across split UTF-8 and SSE boundaries', async () => {
    const events = await read(sse([
      chunk({ tool_calls: [{ index: 1, id: 'call-', type: 'function', function: { name: 'set_', arguments: '{"room":"寝' } }] }),
      chunk({ tool_calls: [{ index: 0, id: 'first', type: 'function', function: { name: 'set_light', arguments: '{"room":"リビング","on":true}' } }] }),
      chunk({ tool_calls: [{ index: 1, id: 'second', function: { name: 'light', arguments: '室","on":false}' } }] }),
      chunk({}, 'tool_calls'),
    ]));
    expect(events).toEqual([{ type: 'done', finishReason: 'tool_calls', toolCalls: [
      { id: 'first', type: 'function', function: { name: 'set_light', arguments: '{"room":"リビング","on":true}' } },
      { id: 'call-second', type: 'function', function: { name: 'set_light', arguments: '{"room":"寝室","on":false}' } },
    ] }]);
  });

  it.each(['length', 'content_filter', 'unknown'])('rejects finish_reason %s before exposing executable calls', async reason => {
    await expect(read(sse([chunk({ tool_calls: [{ index: 0, id: 'a', function: { name: 'set_light', arguments: '{}' } }] }), chunk({}, reason)]))).rejects.toThrow('Incomplete');
  });

  it('requires both finish_reason and DONE', async () => {
    await expect(read(sse([chunk({ content: 'こんにちは' })]))).rejects.toThrow('missing finish_reason');
    await expect(read(sse([chunk({}, 'stop')], false))).rejects.toThrow('before DONE');
  });

  it('rejects inconsistent or unidentified calls', async () => {
    await expect(read(sse([chunk({ tool_calls: [{ index: 0, id: 'a', function: { name: 'set_light', arguments: '{}' } }] }), chunk({}, 'stop')]))).rejects.toThrow('Inconsistent');
    await expect(read(sse([chunk({}, 'tool_calls')]))).rejects.toThrow('Inconsistent');
    await expect(read(sse([chunk({ tool_calls: [{ index: 0, function: { name: 'set_light', arguments: '{}' } }] }), chunk({}, 'tool_calls')]))).rejects.toThrow('Inconsistent');
  });

  it('rejects upstream errors and malformed indexes', async () => {
    await expect(read(sse([{ error: { message: 'model unavailable' } }]))).rejects.toThrow('generation failed');
    await expect(read(sse([chunk({ tool_calls: [{ index: -1 }] })]))).rejects.toThrow('Invalid tool call');
  });
});
