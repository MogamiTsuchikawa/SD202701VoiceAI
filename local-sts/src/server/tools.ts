export type LightState = Record<string, boolean>;
export type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };

export const LIGHT_TOOLS = [{
  type: 'function',
  function: {
    name: 'set_light',
    description: '照明の点灯・消灯を操作する。部屋は会話から判断し、分からなければ質問する。照明操作の依頼がない雑談では呼ばない。',
    parameters: {
      type: 'object',
      properties: {
        room: { type: 'string', description: '照明を操作する部屋の日本語名。例: リビング、寝室' },
        on: { type: 'boolean', description: '点灯はtrue、消灯はfalse' },
      },
      required: ['room', 'on'],
      additionalProperties: false,
    },
  },
}];

export class LightController {
  private readonly lights: LightState = { リビング: false };
  executions = 0;

  snapshot(): LightState { return { ...this.lights }; }

  execute(call: ToolCall): string {
    try {
      if (call.function.name !== 'set_light') throw new Error('Unknown tool');
      const args: unknown = JSON.parse(call.function.arguments);
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Expected object');
      const { room, on } = args as Record<string, unknown>;
      if (Object.keys(args).length !== 2 || typeof room !== 'string' || typeof on !== 'boolean') throw new Error('Expected room and on');
      const name = room.trim();
      const hasControl = [...name].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
      if (!name || name.length > 40 || hasControl || ['__proto__', 'constructor', 'prototype'].includes(name)) throw new Error('Invalid room');
      // 引数を検証してから更新し、失敗した操作で状態を変えない
      this.lights[name] = on;
      this.executions++;
      return JSON.stringify({ status: 'confirmed', room: name, on });
    } catch {
      // 失敗も結果として返し、モデルに成功したと思わせない
      return JSON.stringify({ status: 'failed', error: 'Invalid light operation' });
    }
  }
}
