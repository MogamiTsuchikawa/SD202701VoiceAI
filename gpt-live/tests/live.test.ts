// SPDX-License-Identifier: MIT
import { describe, expect, it, vi } from 'vitest';
import { createApp, type Attach } from '../src/server/app.js';
import { type JsonObject, object, ToolHandler } from '../src/server/tools.js';

const origin = 'http://127.0.0.1:5173';
function request(sdp: unknown = 'v=0\r\n') {
  return new Request('http://localhost/api/session', {
    method: 'POST', headers: { origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sdp }),
  });
}
function envelope(type: string, fields: JsonObject = {}, delegation: unknown = 'delegation1') {
  return { type: 'response.event', delegation_id: delegation, event: { type, ...fields } };
}
const created = () => envelope('response.created', { response: { id: 'response1' } });
const completed = () => envelope('response.completed', { response: { id: 'response1', output: [] } });
const call = (id = 'call1', args = '{"on":true}', name = 'set_light') =>
  envelope('response.output_item.done', { item: { type: 'function_call', call_id: id, arguments: args, name } });

describe('trusted sideband tool owner', () => {
  it('collects completed calls, returns every output then resumes exactly once', async () => {
    const sent: JsonObject[] = [];
    const light = { on: false, executions: 0 };
    const handler = new ToolHandler(light, (event) => sent.push(event));
    await handler.enqueue(created());
    await handler.enqueue(envelope('response.function_call_arguments.done', { arguments: '{"on":true}' }));
    expect(light.executions).toBe(0);
    await handler.enqueue(call());
    await handler.enqueue(call());
    await handler.enqueue(call('call2', '{"on":false}'));
    expect(light.executions).toBe(0);
    await handler.enqueue(completed());
    expect(sent.map((event) => event.type)).toEqual([
      'response.item.create', 'response.item.create', 'response.create',
    ]);
    expect(sent.map((event) => object(event.item).call_id)).toEqual(['call1', 'call2', undefined]);
    expect(light).toEqual({ on: false, executions: 2 });
    await handler.enqueue(completed());
    await handler.enqueue(envelope('response.created', { response: { id: 'response2' } }));
    await handler.enqueue(call());
    await handler.enqueue(envelope('response.completed', { response: { id: 'response2' } }));
    expect(light.executions).toBe(2);
    expect(sent).toHaveLength(3);
  });

  it.each(['not-json', '{"on":"true"}', '{"on":true,"extra":1}', '{}'])('returns failure for invalid args: %s', async (args) => {
    const sent: JsonObject[] = [];
    const light = { on: false, executions: 0 };
    const handler = new ToolHandler(light, (event) => sent.push(event));
    await handler.enqueue(created());
    await handler.enqueue(call('call1', args));
    await handler.enqueue(completed());
    expect(JSON.parse(String(object(sent[0].item).output)).status).toBe('failed');
    expect(sent[1].type).toBe('response.create');
    expect(light.executions).toBe(0);
  });

  it('does not cancel backend work on input or interruption', async () => {
    const sent: JsonObject[] = [];
    let finish: ((value: JsonObject) => void) | undefined;
    const operation = new Promise<JsonObject>((resolve) => { finish = resolve; });
    const handler = new ToolHandler({ on: false, executions: 0 }, (event) => sent.push(event), () => {}, () => operation);
    await handler.enqueue(created());
    await handler.enqueue(call());
    const work = handler.enqueue(completed());
    await Promise.resolve();
    // Input captions never enter a cancellation path; later events are queued.
    const later = handler.enqueue({ type: 'session.input_transcript.delta', delta: '待って' });
    expect(sent).toHaveLength(0);
    finish?.({ status: 'confirmed', on: true });
    await work;
    await later;
    expect(sent.map((event) => event.type)).toEqual(['response.item.create', 'response.create']);
  });

  it('rejects uncorrelated calls and ignores unrelated uncorrelated events', async () => {
    const handler = new ToolHandler({ on: false, executions: 0 }, () => {});
    await handler.enqueue(envelope('response.output_text.delta', { delta: 'hello' }, null));
    await expect(handler.enqueue(envelope('response.output_item.done', { item: { type: 'function_call' } }, null)))
      .rejects.toThrow('Missing delegation');
  });
});

describe('Hono session and state routes', () => {
  function fixture() {
    const sent: JsonObject[] = [];
    let receive: (event: JsonObject) => void = () => {};
    const control = { send: (event: JsonObject) => sent.push(event), close: vi.fn() };
    const attach: Attach = vi.fn(async (_id, _key, listener) => { receive = listener; return control; });
    const upstream = vi.fn<typeof fetch>(async () => Response.json({
      session: { id: 'live_opaque_123' }, transport: { type: 'webrtc', sdp: 'answer-sdp' },
    }, { status: 201 }));
    const service = createApp({ apiKey: 'fake-test-key', fetch: upstream, attach });
    return { ...service, sent, upstream, attach, control, receive: (event: JsonObject) => receive(event) };
  }
  it('proxies only fixed server session settings and attaches using unchanged ID', async () => {
    const f = fixture();
    const result = await f.app.request(request());
    expect(result.status).toBe(201);
    const body = await result.json();
    expect(body.transport.sdp).toBe('answer-sdp');
    const [url, options] = f.upstream.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/live/sessions');
    const payload = JSON.parse(String(options?.body));
    expect(payload.transport).toEqual({ type: 'webrtc', sdp: 'v=0\r\n' });
    expect(payload.session.model).toBe('gpt-live-1');
    expect(payload.session.audio.format).toBeUndefined();
    expect(f.attach).toHaveBeenCalledWith('live_opaque_123', 'fake-test-key', expect.any(Function), expect.any(Function));
    f.receive({ type: 'session.started' });
    f.receive({ type: 'session.input_transcript.delta', delta: '照明', end_ms: 1300 });
    f.receive({ type: 'session.output_transcript.delta', delta: '点けました' });
    f.receive({ type: 'session.output_audio.delta', delta: 'not-retained', start_ms: 1400 });
    f.receive(created()); f.receive(call()); f.receive(completed());
    await new Promise((resolve) => setTimeout(resolve, 0));
    const state = await (await f.app.request(`/api/state/${body.key}`)).json();
    expect(state.light).toEqual({ on: true, executions: 1 });
    expect(state.inputTranscript).toBe('照明');
    expect(state.outputTranscript).toBe('点けました');
    expect(state.firstOutputAudio.startMs).toBe(1400);
    expect(JSON.stringify(state)).not.toContain('fake-test-key');
    expect(JSON.stringify(state)).not.toContain('not-retained');
    const close = await f.app.request(new Request(`http://localhost/api/close/${body.key}`, { method: 'POST', headers: { origin } }));
    expect(close.status).toBe(200);
    expect(f.sent.at(-1)?.type).toBe('session.close');
    f.receive({ type: 'session.closed', usage: { duration: 10 } });
    const final = await (await f.app.request(`/api/state/${body.key}`)).json();
    expect(final.status).toBe('closed');
    expect(final.usage).toEqual({ duration: 10 });
    expect(f.control.close).toHaveBeenCalled();
  });
  it('rejects missing key, invalid SDP, foreign origins without calling OpenAI', async () => {
    const upstream = vi.fn<typeof fetch>();
    const missing = createApp({ apiKey: '', fetch: upstream });
    expect((await missing.app.request(request())).status).toBe(503);
    const f = fixture();
    expect((await f.app.request(request(42))).status).toBe(400);
    const foreign = new Request('http://localhost/api/session', {
      method: 'POST', headers: { origin: 'https://example.com' }, body: '{}',
    });
    expect((await f.app.request(foreign)).status).toBe(403);
    expect(f.upstream).not.toHaveBeenCalled();
    expect(upstream).not.toHaveBeenCalled();
  });
  it('redacts upstream body and reports status without automatic retry', async () => {
    const upstream = vi.fn<typeof fetch>(async () => new Response('sensitive arbitrary body', { status: 401 }));
    const { app } = createApp({ apiKey: 'fake', fetch: upstream });
    const response = await app.request(request());
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: 'Live session creation failed', upstreamStatus: 401 });
    expect(upstream).toHaveBeenCalledTimes(1);
  });
  it('reserves creation before awaiting upstream to prevent concurrent paid sessions', async () => {
    let release: ((response: Response) => void) | undefined;
    const upstream = vi.fn<typeof fetch>(() => new Promise((resolve) => { release = resolve; }));
    const attach: Attach = async () => ({ send: () => {}, close: () => {} });
    const { app } = createApp({ apiKey: 'fake', fetch: upstream, attach });
    const first = app.request(request());
    await vi.waitFor(() => expect(upstream).toHaveBeenCalledTimes(1));
    expect((await app.request(request())).status).toBe(409);
    release?.(Response.json({ session: { id: 'live_1' }, transport: { sdp: 'answer' } }));
    expect((await first).status).toBe(201);
    expect(upstream).toHaveBeenCalledTimes(1);
  });
});
