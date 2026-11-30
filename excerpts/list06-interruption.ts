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
