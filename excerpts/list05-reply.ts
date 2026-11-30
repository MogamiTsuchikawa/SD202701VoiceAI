const speak = async (s: string) => {
  signal.throwIfAborted();
  // TTSへ渡した文だけを履歴に残す
  remember(s);
  const start = performance.now();
  for await (const pcm of models.tts.audio(
    s, signal)) {
    signal.throwIfAborted();
    if (!pcm.length) continue;
    measure(pcm, start);
    // 合成できた部分からPCMを送る
    emit({ type: 'audio', turn,
      rate: models.tts.rate,
      pcm: pcm.toString('base64') });
    collect?.(pcm);
  }
};
const consume = async (delta: string) => {
  emit({ type: 'llm_delta', turn,
    text: delta });
  // 文が1つできるたびにTTSへ渡す
  for (const s of sentences.feed(delta)) {
    await speak(s);
  }
};
