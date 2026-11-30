declare const sampleRate: number;
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;
declare class AudioWorkletProcessor { port: MessagePort; process(inputs: Float32Array[][]): boolean }
class CaptureProcessor extends AudioWorkletProcessor {
  // 16 kHzの50 ms分をまとめ、送信待ちとメッセージ数の折り合いをつける。
  private out = new Int16Array(800);
  private used = 0;
  private sum = 0;
  private count = 0;
  private phase = 0;
  process(inputs: Float32Array[][]) {
    const input = inputs[0]?.[0];
    if (!input) return true;
    // 44.1/48 kHzなどの端末入力を、VAD/STT用の16 kHzへそろえる。
    // フレームをまたいで位相を保持し、丸めによる時間のずれを防ぐ。
    for (const sample of input) {
      this.sum += sample; this.count++; this.phase += 16000;
      if (this.phase >= sampleRate) {
        // 区間平均による簡易変換。高域の折り返しを十分に除くものではない。
        const value = Math.max(-1, Math.min(1, this.sum / this.count));
        this.out[this.used++] = Math.round(value * (value < 0 ? 32768 : 32767));
        this.sum = 0; this.count = 0; this.phase -= sampleRate;
        if (this.used === this.out.length) {
          this.port.postMessage(this.out.buffer, [this.out.buffer]);
          this.out = new Int16Array(800); this.used = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('pcm16-capture', CaptureProcessor);
