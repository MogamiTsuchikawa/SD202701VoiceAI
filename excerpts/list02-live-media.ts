// マイクの音声はメディアトラックで送る
for (const track of
  microphone.getAudioTracks()) {
  connection.addTrack(track, microphone);
}
// 字幕などのイベントはデータチャネルで受ける
const events =
  connection.createDataChannel('oai-events');
events.addEventListener('message', handle);
const offer = await connection.createOffer();
await connection.setLocalDescription(offer);
// 接続候補を接続情報に含めてから送る
await this.gather(connection);
