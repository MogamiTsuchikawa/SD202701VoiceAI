export type PlaybackMetrics = {
  scheduledPcm: number; discardedPcm: number; stoppedSources: number;
  activeSources: number; playbackStops: number;
};
type PlaybackContext = Pick<AudioContext, 'state' | 'currentTime' | 'createBuffer' | 'createBufferSource' | 'destination'>;

export function decodePcm16(pcm: string, rate: number) {
  if (!Number.isInteger(rate) || rate < 8000 || rate > 192000) throw new Error('Invalid PCM sample rate');
  const raw = atob(pcm);
  if (!raw.length || raw.length % 2) throw new Error('Expected mono PCM16');
  const bytes = Uint8Array.from(raw, char => char.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const samples = new Float32Array(bytes.length / 2);
  // 符号付きリトルエンディアンで読み、負の振幅もそのまま復元する
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
  return samples;
}

export class PcmPlayback {
  private scheduled = new Set<AudioBufferSourceNode>();
  private nextTime = 0;
  private turn = 0;
  private interruptedThrough = 0;
  constructor(private context: PlaybackContext, private metrics: PlaybackMetrics) {}

  begin(turn: number) {
    if (Number.isInteger(turn) && turn > this.turn) this.turn = turn;
  }
  interrupt(turn: number) {
    this.interruptedThrough = Math.max(this.interruptedThrough, turn);
    if (turn >= this.turn) this.stop();
  }
  stop() {
    // サーバーの生成を止めても、ブラウザに予約済みの音声は鳴り続ける。
    if (this.scheduled.size) { this.metrics.stoppedSources += this.scheduled.size; this.metrics.playbackStops++; }
    this.metrics.activeSources = 0;
    for (const player of this.scheduled) { player.stop(); player.disconnect(); }
    this.scheduled.clear(); this.nextTime = 0;
  }
  play(turn: number | undefined, pcm: string, rate: number) {
    // 中断後の遅着PCMも同じターンIDで捨て、止めた声を再開させない
    if (turn !== this.turn || turn <= this.interruptedThrough || this.context.state === 'closed') {
      this.metrics.discardedPcm++;
      return false;
    }
    const samples = decodePcm16(pcm, rate);
    // TTSの出力レートで解釈し、収録側の16 kHzとの違いで音程が変わるのを防ぐ。
    const buffer = this.context.createBuffer(1, samples.length, rate);
    buffer.getChannelData(0).set(samples);
    const player = this.context.createBufferSource(); player.buffer = buffer; player.connect(this.context.destination);
    this.scheduled.add(player); this.metrics.activeSources = this.scheduled.size;
    player.onended = () => { this.scheduled.delete(player); this.metrics.activeSources = this.scheduled.size; player.disconnect(); };
    // 受信の揺らぎを吸収するため少し先から再生し、PCMを時間順に並べる。
    this.nextTime = Math.max(this.context.currentTime + 0.02, this.nextTime);
    player.start(this.nextTime); this.nextTime += buffer.duration;
    this.metrics.scheduledPcm++;
    return true;
  }
}
