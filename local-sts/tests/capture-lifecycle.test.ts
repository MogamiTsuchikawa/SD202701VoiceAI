import { describe, it, expect, vi } from 'vitest';
import { CaptureLifecycle, validateCaptureRate } from '../src/client/capture-lifecycle';
describe('capture start/stop ownership', () => {
  it('stops a late microphone from an old start without closing a newer capture', async () => {
    const lifecycle = new CaptureLifecycle();
    const old = lifecycle.begin();
    const oldTrack = { stop: vi.fn() }; const newTrack = { stop: vi.fn() };
    let resolveOld: ((track: typeof oldTrack) => void) | undefined;
    const waiting = old.acquire(new Promise<typeof oldTrack>(resolve => { resolveOld = resolve; }), track => track.stop());
    old.stop();
    const current = lifecycle.begin();
    expect(await current.acquire(Promise.resolve(newTrack), track => track.stop())).toBe(newTrack);
    resolveOld?.(oldTrack);
    expect(await waiting).toBeUndefined();
    expect(oldTrack.stop).toHaveBeenCalledOnce(); expect(newTrack.stop).not.toHaveBeenCalled();
    expect(lifecycle.isCurrent(old)).toBe(false); expect(current.active).toBe(true);
    old.stop(); expect(newTrack.stop).not.toHaveBeenCalled();
    current.stop(); current.stop(); expect(newTrack.stop).toHaveBeenCalledOnce();
  });
  it('rejects sub16k input instead of labeling 8k samples as16k', () => {
    expect(() => validateCaptureRate(8000)).toThrow('16kHz');
    expect(() => validateCaptureRate(16000)).not.toThrow();
    expect(() => validateCaptureRate(44100)).not.toThrow();
    expect(() => validateCaptureRate(48000)).not.toThrow();
  });
});
