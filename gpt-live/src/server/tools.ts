// SPDX-License-Identifier: MIT
export type JsonObject = Record<string, unknown>;
export function object(value: unknown): JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}
export type FunctionCall = { call_id: string; name: string; arguments: string };
export type LightState = { on: boolean; executions: number };
export type Send = (event: JsonObject) => void;

export class ToolHandler {
  readonly seen = new Set<string>();
  private readonly active = new Map<string, string>();
  private readonly batches = new Map<string, FunctionCall[]>();
  private pending = Promise.resolve();

  constructor(
    readonly light: LightState,
    private readonly send: Send,
    private readonly changed: () => void = () => {},
    private readonly execute: (item: FunctionCall) => Promise<JsonObject> = async (item) => {
      if (item.name !== 'set_light') throw new Error('Unknown tool');
      const args = object(JSON.parse(item.arguments));
      if (Object.keys(args).length !== 1 || typeof args.on !== 'boolean') {
        throw new Error('Expected one boolean on');
      }
      light.on = args.on;
      light.executions += 1;
      return { status: 'confirmed', on: light.on };
    },
  ) {}

  // ツール処理だけを直列化し、音声や字幕の受信は待たせない。
  enqueue(envelope: JsonObject): Promise<void> {
    this.pending = this.pending.then(() => this.handle(envelope));
    return this.pending;
  }

  private async handle(envelope: JsonObject): Promise<void> {
    const event = object(envelope.event);
    const item = object(event.item);
    const delegation = envelope.delegation_id;
    if (typeof delegation !== 'string') {
      if (item.type === 'function_call') throw new Error('Missing delegation');
      return;
    }
    if (event.type === 'response.created') {
      const id = object(event.response).id;
      if (typeof id === 'string') this.active.set(delegation, id);
    }
    const response = this.active.get(delegation);
    if (!response) {
      if (item.type === 'function_call') throw new Error('Missing response');
      return;
    }
    const key = `${delegation}:${response}`;
    if (event.type === 'response.output_item.done' && item.type === 'function_call') {
      // 生成途中の引数では実行しない。同じcall_idの再通知も除外する。
      if (typeof item.call_id !== 'string' || typeof item.name !== 'string' ||
          typeof item.arguments !== 'string') throw new Error('Malformed function');
      if (this.seen.has(item.call_id)) return;
      this.seen.add(item.call_id);
      const calls = this.batches.get(key) ?? [];
      calls.push(item as FunctionCall);
      this.batches.set(key, calls);
    } else if (event.type === 'response.completed' && object(event.response).id === response) {
      // 応答完了まで待ち、同じ推論で生じたツールの結果をまとめて返す。
      const calls = this.batches.get(key) ?? [];
      this.batches.delete(key);
      if (calls.length) await this.returnResults(calls);
    } else if (event.type === 'response.failed' || event.type === 'response.incomplete') {
      throw new Error('Backend response did not complete');
    }
  }

  async run(item: FunctionCall): Promise<JsonObject> {
    try {
      const result = await this.execute(item);
      this.changed();
      return result;
    } catch {
      return { status: 'failed', error: 'Invalid light operation' };
    }
  }

  async returnResults(calls: FunctionCall[]): Promise<void> {
    const send = this.send;
    // excerpt:start live-tool
    for (const call of calls) {
      // 操作結果を得てからモデルに返す
      const output = await this.run(call);
      send({
        type: 'response.item.create',
        event_id: crypto.randomUUID(),
        item: {
          type: 'function_call_output',
          // 呼び出しと結果をIDで結び付ける
          call_id: call.call_id,
          output: JSON.stringify(output),
        },
      });
    }
    // 結果の返却だけでは推論は再開しない
    send({
      type: 'response.create',
      event_id: crypto.randomUUID(),
    });
    // excerpt:end live-tool
  }
}
