import { describe, expect, it, vi } from 'vitest';
import { decodePcm16, PcmPlayback } from '../src/client/playback';

function fixture() {
  const sources: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn>; onended?: () => void }[] = [];
  const rates: number[] = [];
  const context = {
    state: 'running', currentTime: 1, destination: {},
    createBuffer: (_channels: number, length: number, rate: number) => {
      rates.push(rate);
      return { duration: length / rate, getChannelData: () => new Float32Array(length) };
    },
    createBufferSource: () => {
      const source = { start: vi.fn(), stop: vi.fn(), disconnect: vi.fn(), connect: vi.fn() };
      sources.push(source); return source;
    },
  };
  const metrics = { scheduledPcm: 0, discardedPcm: 0, stoppedSources: 0, activeSources: 0, playbackStops: 0 };
  const playback = new PcmPlayback(context as unknown as AudioContext, metrics);
  const pcm = Buffer.alloc(96000).toString('base64');
  return { playback, context, sources, rates, metrics, pcm };
}

describe('PCM playback', () => {
  it('decodes signed little-endian samples without changing pitch', () => {
    const pcm = Buffer.alloc(6);
    pcm.writeInt16LE(-32768, 0); pcm.writeInt16LE(0, 2); pcm.writeInt16LE(32767, 4);
    expect([...decodePcm16(pcm.toString('base64'), 48000)]).toEqual([-1, 0, 32767 / 32768]);
    expect(() => decodePcm16('AA==', 48000)).toThrow('PCM16');
    expect(() => decodePcm16(pcm.toString('base64'), 0)).toThrow('sample rate');
  });
  it('schedules at the supplied sample rate in sequence without overlap', () => {
    const { playback, sources, rates, metrics, pcm } = fixture();
    playback.begin(1);
    playback.play(1, pcm, 48000); playback.play(1, pcm, 48000);
    expect(rates).toEqual([48000, 48000]);
    expect(sources[0]?.start).toHaveBeenCalledWith(1.02);
    expect(sources[1]?.start).toHaveBeenCalledWith(2.02);
    expect(metrics.scheduledPcm).toBe(2);
  });
  it('stops queued audio and rejects delayed chunks from interrupted turns', () => {
    const { playback, sources, metrics, pcm } = fixture();
    playback.begin(1); playback.play(1, pcm, 48000); playback.interrupt(1);
    expect(sources[0]?.stop).toHaveBeenCalledOnce();
    expect(playback.play(1, pcm, 48000)).toBe(false);
    playback.begin(2); expect(playback.play(2, pcm, 48000)).toBe(true);
    expect(playback.play(1, pcm, 48000)).toBe(false);
    playback.interrupt(1);
    expect(sources[1]?.stop).not.toHaveBeenCalled();
    expect(playback.play(undefined, pcm, 48000)).toBe(false);
    expect(metrics.discardedPcm).toBe(3);
    expect(metrics.stoppedSources).toBe(1);
    expect(metrics.activeSources).toBe(1);
  });
});
