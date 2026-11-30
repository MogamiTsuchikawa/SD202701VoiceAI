export function readWav(wav: Buffer): { pcm: Buffer; rate: number } {
  if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') throw new Error('RIFF WAV required');
  let rate = 0;
  let pcm: Buffer | undefined;
  for (let pos = 12; pos + 8 <= wav.length;) {
    const size = wav.readUInt32LE(pos + 4);
    const start = pos + 8;
    if (start + size > wav.length) throw new Error('Truncated WAV');
    const id = wav.toString('ascii', pos, pos + 4);
    if (id === 'fmt ') {
      // 圧縮WAVやステレオをPCMとして解釈しないよう、入力形式を絞る。
      if (size < 16 || wav.readUInt16LE(start) !== 1 || wav.readUInt16LE(start + 2) !== 1 || wav.readUInt16LE(start + 14) !== 16) throw new Error('Mono PCM16 WAV required');
      rate = wav.readUInt32LE(start + 4);
    }
    if (id === 'data') pcm = wav.subarray(start, start + size);
    // WAVの奇数バイト長のチャンクには、末尾に1バイトのパディングがある。
    pos = start + size + (size % 2);
  }
  if (!rate || !pcm?.length || pcm.length % 2) throw new Error('Missing or invalid WAV audio');
  return { pcm, rate };
}
export function writeWav(pcm: Buffer, rate: number): Buffer {
  // レートは再生速度を決めるため、TTSが返す値をそのままヘッダーに記録する。
  const h = Buffer.alloc(44);
  h.write('RIFF'); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
