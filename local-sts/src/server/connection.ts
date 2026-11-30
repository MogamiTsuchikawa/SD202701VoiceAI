import { recognize, reply, type Emit, type Models } from './pipeline';
import type { Detector, Region } from './vad';
import { Conversation } from './history';
export class AudioConnection {
  private pcm = Buffer.alloc(0);
  private baseSample = 0;
  private total = 0;
  private active: number | null = null;
  private partialAt = 0;
  private turn = 0;
  private controller?: AbortController;
  private partial?: AbortController;
  private closed = false;
  private readonly history = new Conversation();
  constructor(private models: Models, private vad: Detector, private emit: Emit) {}
  push(pcm: Buffer) {
    if (this.closed) return;
    if (!pcm.length || pcm.length % 2 || pcm.length > 6400) throw new Error('Expected <=200ms mono PCM16');
    this.pcm = Buffer.concat([this.pcm, pcm]); this.total += pcm.length / 2;
    const { active, regions } = this.vad.push(pcm);
    if ((active !== null && this.total / 16000 - active >= 14) || regions.some(r => r.end - r.start >= 14)) throw new Error('Speak in utterances shorter than 14 seconds');
    if (active !== null && active !== this.active) {
      this.interrupt(); this.active = active; this.partialAt = this.total;
      this.emit({ type: 'speech_started', start: active });
    }
    if (regions.length) {
      for (const region of regions) this.finalize(region);
      this.active = null;
    }
    // 途中認識は表示専用。後から変わる文でLLMを動かすと、誤った返答が始まる。
    if (active !== null && this.total - this.partialAt >= 16000 && !this.partial) {
      this.partialAt = this.total;
      const signal = new AbortController(); this.partial = signal;
      void recognize(this.models, this.slice(active, this.total / 16000), 16000, signal.signal, this.emit, this.turn + 1, false)
        .catch(error => this.failed(error, signal.signal)).finally(() => { if (this.partial === signal) this.partial = undefined; });
    }
    // 直近20秒だけ保持し、発話ごとの切り出しに必要なPCMを残す。
    const discard = Math.max(0, this.total - this.baseSample - 320000);
    if (discard) { this.pcm = this.pcm.subarray(discard * 2); this.baseSample += discard; }
  }
  private slice(start: number, end: number) {
    return this.pcm.subarray(Math.max(0, Math.round(start * 16000) - this.baseSample) * 2, Math.max(0, Math.round(end * 16000) - this.baseSample) * 2);
  }
  // excerpt:start interruption
  interrupt() {
    // ブラウザに再生中の音声の停止を指示
    this.emit({ type: 'interrupt',
      turn: this.turn });
    // LLMの生成とTTSの合成を中断
    this.controller?.abort();
    this.partial?.abort();
    this.controller = undefined;
    this.partial = undefined;
    // マイク入力とVADは止めず次の発話を待つ
  }
  // excerpt:end interruption
  private finalize(region: Region) {
    this.interrupt();
    const turn = ++this.turn;
    const controller = new AbortController(); this.controller = controller;
    const confirmedAt = performance.now();
    this.emit({ type: 'vad_final', turn, ...region, ms: Math.max(0, this.total / 16000 - region.end) * 1000 });
    const pcm = Buffer.from(this.slice(region.start, region.end));
    void (async () => {
      // VADで発話全体を確定してから認識し、この結果だけをLLMへ渡す。
      const text = await recognize(this.models, pcm, 16000, controller.signal, this.emit, turn);
      if (text) await reply(this.models, text, controller.signal, this.emit, turn, confirmedAt, undefined, this.history);
    })().catch(error => this.failed(error, controller.signal));
  }
  private failed(error: unknown, signal: AbortSignal) {
    if (!signal.aborted && !this.closed) this.emit({ type: 'error', text: error instanceof Error ? error.message : 'Pipeline failed' });
  }
  close() { if (this.closed) return; this.closed = true; this.interrupt(); this.vad.close(); }
}
