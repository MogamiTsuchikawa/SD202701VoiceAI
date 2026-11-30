// 停止後に返るマイクも、その開始要求に属する資源として解放する。
export class CaptureRun {
  active = true;
  private releases: (() => void)[] = [];
  own(release: () => void) {
    if (this.active) this.releases.push(release);
    else release();
  }
  async acquire<T>(pending: Promise<T>, release: (resource: T) => void): Promise<T | undefined> {
    const resource = await pending;
    this.own(() => release(resource));
    return this.active ? resource : undefined;
  }
  stop() {
    if (!this.active) return;
    this.active = false;
    for (const release of this.releases.splice(0).reverse()) release();
  }
}
export class CaptureLifecycle {
  private current?: CaptureRun;
  begin() {
    this.current?.stop();
    this.current = new CaptureRun();
    return this.current;
  }
  isCurrent(run: CaptureRun) { return this.current === run; }
}
export function validateCaptureRate(rate: number) {
  // 間引き用の変換器なので、16 kHz未満の入力は開始前に拒否する。
  if (!Number.isFinite(rate) || rate < 16000) throw new Error('16kHz以上の音声入力レートが必要です');
}
