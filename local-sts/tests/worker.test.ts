import { describe, expect, it, vi } from 'vitest';
import { SpeechWorker, TTS_VOICE, type WorkerEvent } from '../src/server/worker';

describe('speech worker synthesis', () => {
  it('keeps the voice conditions across consecutive sentences and preserves PCM16 bytes', async () => {
    const worker = new SpeechWorker();
    const request = vi.spyOn(worker, 'request').mockImplementation(async function* () {
      yield { type: 'chunk', pcm: Buffer.from([0, 128, 255, 127]).toString('base64') };
      yield { type: 'end', stop: 'complete' };
    });
    const signal = new AbortController().signal;
    for (const text of ['リビングの照明をつけました。', 'リビングの照明を消しました。']) {
      const chunks: Buffer[] = [];
      for await (const pcm of worker.audio(text, signal)) chunks.push(pcm);
      expect(Buffer.concat(chunks)).toEqual(Buffer.from([0, 128, 255, 127]));
      expect(request).toHaveBeenLastCalledWith('synthesize', { ...TTS_VOICE, text }, signal);
    }
  });

  it('refuses half of a PCM16 sample before forwarding it', async () => {
    const worker = new SpeechWorker();
    vi.spyOn(worker, 'request').mockImplementation(async function* () {
      yield { type: 'chunk', pcm: Buffer.from([1]).toString('base64') };
    });
    const received: Buffer[] = [];
    await expect(async () => { for await (const pcm of worker.audio('テストです。')) received.push(pcm); }).rejects.toThrow('Invalid PCM16 chunk');
    expect(received).toEqual([]);
  });

  it('propagates an incomplete synthesis instead of marking it successful', async () => {
    const worker = new SpeechWorker();
    vi.spyOn(worker, 'request').mockImplementation(async function* (): AsyncGenerator<WorkerEvent> {
      yield { type: 'end', stop: 'limit' };
    });
    await expect(async () => { for await (const _pcm of worker.audio('テストです。')) { /* terminal only */ } }).rejects.toThrow('Incomplete synthesis');
  });
});
