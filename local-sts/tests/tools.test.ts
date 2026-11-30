import { describe, expect, it } from 'vitest';
import { LightController, type ToolCall } from '../src/server/tools';

function call(args: unknown, name = 'set_light'): ToolCall {
  return { id: 'call-1', type: 'function', function: { name, arguments: JSON.stringify(args) } };
}

describe('local light tool', () => {
  it('keeps separate room states and returns the executed result', () => {
    const lights = new LightController();
    expect(JSON.parse(lights.execute(call({ room: 'リビング', on: true })))).toEqual({ status: 'confirmed', room: 'リビング', on: true });
    lights.execute(call({ room: '寝室', on: true }));
    lights.execute(call({ room: 'リビング', on: false }));
    expect(lights.snapshot()).toEqual({ リビング: false, 寝室: true });
    expect(lights.executions).toBe(3);
    const snapshot = lights.snapshot(); snapshot.寝室 = false;
    expect(lights.snapshot().寝室).toBe(true);
  });

  it.each([
    [null, 'set_light'],
    [{ room: 'リビング', on: 'true' }, 'set_light'],
    [{ room: 'リビング', on: true, extra: 1 }, 'set_light'],
    [{ room: '', on: true }, 'set_light'],
    [{ room: '__proto__', on: true }, 'set_light'],
    [{ room: 'リビング\n寝室', on: true }, 'set_light'],
    [{ room: 'リビング', on: true }, 'other_tool'],
  ])('rejects invalid operations without changing state: %j', (args, name) => {
    const lights = new LightController();
    expect(JSON.parse(lights.execute(call(args, name)))).toEqual({ status: 'failed', error: 'Invalid light operation' });
    expect(lights.snapshot()).toEqual({ リビング: false });
    expect(lights.executions).toBe(0);
  });

  it('returns a failed result for incomplete JSON', () => {
    const lights = new LightController();
    const incomplete = call({}); incomplete.function.arguments = '{"room":';
    expect(JSON.parse(lights.execute(incomplete)).status).toBe('failed');
    expect(lights.executions).toBe(0);
  });
});
