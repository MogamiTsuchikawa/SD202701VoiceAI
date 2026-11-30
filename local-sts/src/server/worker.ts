import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { paths } from './paths';
// 声の条件を毎回そろえ、文ごとに話者が変わるのを抑える
export const TTS_VOICE = {
  voice: 'none', language: 'ja', seed: 1234,
  instructions: '落ち着いた成人女性の声。',
} as const;
export type WorkerEvent = { type: string; id?: string; pcm?: string; text?: string; stop?: string; protocol?: number; model?: { sample_rate: number }; error?: unknown };
class Queue {
  values: (WorkerEvent | Error)[] = [];
  wake?: () => void;
  push(value: WorkerEvent | Error) { this.values.push(value); this.wake?.(); }
  async next() {
    while (!this.values.length) await new Promise<void>(resolve => { this.wake = resolve; });
    const value = this.values.shift();
    if (value instanceof Error) throw value;
    if (!value) throw new Error('Empty worker queue');
    return value;
  }
}
export class SpeechWorker {
  private process?: ChildProcessWithoutNullStreams;
  private pending = new Map<string, Queue>();
  rate = 0;
  async start(model: string) {
    const child = spawn(paths.binary, ['worker', model], { env: { ...process.env, SPEECH_NO_UPDATE_CHECK: '1' } });
    this.process = child;
    // stdoutはJSONL専用。診断文が混じると音声イベントを読めなくなる。
    child.stderr.on('data', data => process.stderr.write(data));
    const ready = new Queue();
    const fail = (error: Error) => { ready.push(error); for (const q of this.pending.values()) q.push(error); };
    child.once('error', fail);
    child.once('exit', () => fail(new Error('speech worker exited')));
    createInterface({ input: child.stdout }).on('line', line => {
      try {
        const event = JSON.parse(line) as WorkerEvent;
        if (event.type === 'ready') ready.push(event);
        else if (event.type === 'fatal' || (!event.id && event.type === 'error')) fail(new Error('speech worker protocol error'));
        else if (event.id) this.pending.get(event.id)?.push(event);
        else fail(new Error('Invalid worker event'));
      } catch { fail(new Error('Invalid worker JSON')); }
    });
    const timer = setTimeout(() => ready.push(new Error('speech worker startup timed out')), 180_000);
    try {
      const event = await ready.next();
      if (event.protocol !== 4 || !event.model?.sample_rate) throw new Error('Worker protocol 4 required');
      this.rate = event.model.sample_rate;
      return this;
    } catch (error) { this.close(); throw error; }
    finally { clearTimeout(timer); }
  }
  private send(message: object) {
    if (!this.process?.stdin.writable) throw new Error('Worker is closed');
    this.process.stdin.write(`${JSON.stringify(message)}\n`);
  }
  async *request(type: string, options: Record<string, unknown>, signal?: AbortSignal, pcm?: Buffer, rate = 16000): AsyncGenerator<WorkerEvent> {
    signal?.throwIfAborted();
    // 中断した要求の遅着イベントを、新しい発話の結果と取り違えないためのID。
    const id = randomUUID();
    const queue = new Queue();
    this.pending.set(id, queue);
    let terminal = false;
    const abort = () => queue.push(new DOMException('Aborted', 'AbortError'));
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => queue.push(new Error('Worker request timed out')), 180_000);
    try {
      if (pcm) {
        this.send({ type: 'chunk', id, seq: 0, pcm: pcm.toString('base64') });
        options = { ...options, sample_rate: rate };
      }
      this.send({ type, id, ...options });
      while (true) {
        const event = await queue.next();
        signal?.throwIfAborted();
        terminal = ['end', 'error', 'cancelled'].includes(event.type);
        if (event.type === 'error' || event.type === 'cancelled') throw new Error(`Worker ${event.type}`);
        yield event;
        if (terminal) return;
      }
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      // workerは次の停止可能点で止まる。遅着PCMはpendingから外して捨てる。
      if (!terminal && this.process?.stdin.writable) this.send({ type: 'cancel', id });
      this.pending.delete(id);
    }
  }
  async transcribe(pcm: Buffer, rate: number, signal?: AbortSignal) {
    for await (const event of this.request('transcribe', {}, signal, pcm, rate)) {
      if (event.type === 'end') {
        if (event.stop !== 'complete') throw new Error('Incomplete recognition');
        return event.text?.trim() ?? '';
      }
    }
    throw new Error('No STT result');
  }
  async *audio(text: string, signal?: AbortSignal) {
    for await (const event of this.request('synthesize', { ...TTS_VOICE, text }, signal)) {
      if (event.type === 'chunk' && event.pcm) {
        const pcm = Buffer.from(event.pcm, 'base64');
        // 壊れた半端なサンプルをPCM16として再生させない
        if (pcm.length % 2) throw new Error('Invalid PCM16 chunk');
        if (pcm.length) yield pcm;
      }
      if (event.type === 'end' && event.stop !== 'complete') throw new Error('Incomplete synthesis');
    }
  }
  close() { this.process?.kill('SIGTERM'); this.process = undefined; }
}
