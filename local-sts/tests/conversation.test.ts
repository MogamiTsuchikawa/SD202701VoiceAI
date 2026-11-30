import { describe, expect, it } from 'vitest';
import { Conversation, type Message } from '../src/server/history';
import type { LlmEvent } from '../src/server/llm';
import { reply, type ClientEvent, type Models } from '../src/server/pipeline';
import type { ToolCall } from '../src/server/tools';

const call: ToolCall = { id: 'light-1', type: 'function', function: { name: 'set_light', arguments: '{"room":"リビング","on":true}' } };
const done: LlmEvent = { type: 'done', finishReason: 'stop', toolCalls: [] };
function models(tokens: Models['tokens']): Models {
  return { stt: { async transcribe() { return ''; } }, tts: { rate: 48000, async *audio() { yield Buffer.from([1, 0]); } }, tokens };
}

describe('conversation history and tool loop', () => {
  it('trims complete user groups, preserving system and call/result pairs', () => {
    const history = new Conversation(2);
    for (let index = 0; index < 3; index++) {
      history.start(`依頼${index}`);
      history.calls(undefined, [{ ...call, id: `call-${index}` }]);
      history.result({ ...call, id: `call-${index}` }, '結果');
      history.spoken({ role: 'assistant', content: '' }, `返答${index}`);
    }
    expect(history.messages[0].role).toBe('system');
    expect(history.messages.filter(m => m.role === 'user').map(m => m.content)).toEqual(['依頼1', '依頼2']);
    expect(history.messages.filter(m => m.role === 'tool').map(m => m.tool_call_id)).toEqual(['call-1', 'call-2']);
    expect(history.messages).toHaveLength(9);
    expect(() => new Conversation(0)).toThrow('positive');
  });

  it('retains only normalized sentences handed to TTS when interrupted', async () => {
    const history = new Conversation(); const controller = new AbortController(); const events: ClientEvent[] = [];
    const spoken: string[] = [];
    const fake = models(async function* () {
      yield { type: 'text', text: '**最初の文を読み上げます**。次の文は読み上げません。' };
      yield done;
    });
    fake.tts.audio = async function* (text) { spoken.push(text); yield Buffer.from([1, 0]); };
    await expect(reply(fake, '説明して', controller.signal, event => {
      events.push(event);
      if (event.type === 'audio') controller.abort();
    }, 1, performance.now(), undefined, history)).rejects.toThrow();
    expect(spoken).toEqual(['最初の文を読み上げます。']);
    expect(history.messages.at(-1)).toEqual({ role: 'assistant', content: '最初の文を読み上げます。' });
    expect(events.some(event => event.type === 'turn_done')).toBe(false);
  });

  it('does not retain incomplete generated text before a validated finish', async () => {
    const history = new Conversation(); const controller = new AbortController();
    const fake = models(async function* () {
      yield { type: 'text', text: 'この文はまだ合成しません。' };
      controller.abort();
      yield done;
    });
    await expect(reply(fake, '質問', controller.signal, () => {}, 1, performance.now(), undefined, history)).rejects.toThrow();
    expect(history.messages.map(m => m.role)).toEqual(['system', 'user']);
  });

  it('executes a completed call, appends the tool result, then voices the second completion', async () => {
    const history = new Conversation(); const requests: Message[][] = []; const spoken: string[] = []; const events: ClientEvent[] = [];
    const fake = models(async function* (messages) {
      requests.push(structuredClone(messages));
      if (requests.length === 1) {
        yield { type: 'text', text: '結果を確認する前の発言です。' };
        yield { type: 'done', finishReason: 'tool_calls', toolCalls: [call] };
      } else {
        yield { type: 'text', text: 'リビングの照明をつけました。' };
        yield done;
      }
    });
    fake.tts.audio = async function* (text) { spoken.push(text); yield Buffer.from([1, 0]); };
    await reply(fake, 'リビングの照明をつけて', new AbortController().signal, event => events.push(event), 1, performance.now(), undefined, history);
    expect(requests).toHaveLength(2);
    expect(requests[0].map(m => m.role)).toEqual(['system', 'user']);
    expect(requests[1].slice(-2)).toEqual([
      { role: 'assistant', content: null, tool_calls: [call] },
      { role: 'tool', tool_call_id: call.id, content: '{"status":"confirmed","room":"リビング","on":true}' },
    ]);
    expect(spoken).toEqual(['リビングの照明をつけました。']);
    expect(events.filter(e => e.type === 'lights').at(-1)).toMatchObject({ lights: { リビング: true }, executions: 1 });
    expect(events.filter(e => e.type === 'llm_delta').map(e => e.text).join('')).toBe('リビングの照明をつけました。');
  });

  it('passes prior spoken context on the following turn and isolates sessions', async () => {
    const history = new Conversation(); let count = 0; let context: Message[] = [];
    const fake = models(async function* (messages) {
      count++; if (count === 2) context = structuredClone(messages);
      yield { type: 'text', text: 'リビングでお話ししましょう。' }; yield done;
    });
    for (let turn = 1; turn <= 2; turn++) await reply(fake, turn === 1 ? '今リビングにいます' : 'やっぱり消して', new AbortController().signal, () => {}, turn, performance.now(), undefined, history);
    expect(context.map(m => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(context[2].content).toBe('リビングでお話ししましょう。');
    history.lights.execute(call);
    expect(new Conversation().lights.snapshot()).toEqual({ リビング: false });
  });

  it.each(['', `set_light{room:リビング,on:true}${'a'.repeat(100)}`])('rejects empty or leaked tool text without audio: %s', async text => {
    const history = new Conversation(); const events: ClientEvent[] = [];
    const fake = models(async function* () { if (text) yield { type: 'text', text }; yield done; });
    await expect(reply(fake, '照明をつけて', new AbortController().signal, e => events.push(e), 1, performance.now(), undefined, history)).rejects.toThrow(text ? 'Tool syntax' : 'No speakable');
    expect(events.some(e => ['audio', 'llm_delta', 'turn_done'].includes(e.type))).toBe(false);
    expect(history.lights.executions).toBe(0);
  });

  it('never executes calls from a stream without completion', async () => {
    const history = new Conversation();
    const fake = models(async function* () { yield { type: 'text', text: 'つけました。' }; });
    await expect(reply(fake, '照明をつけて', new AbortController().signal, () => {}, 1, performance.now(), undefined, history)).rejects.toThrow('did not complete');
    expect(history.lights.executions).toBe(0);
    expect(history.messages.map(m => m.role)).toEqual(['system', 'user']);
  });
});
