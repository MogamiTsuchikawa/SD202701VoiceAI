for (let step = 0; ; step++) {
  if (step === 4) throw new Error('Tool limit');
  // 文脈を保ってLLMへ渡す
  const calls = await generate(
    models, history.messages, signal,
    consume, onFirstToken);
  await flush();
  if (!calls.length) break;
  // 完了した呼び出しだけを実行する
  signal.throwIfAborted();
  history.calls(assistant, calls);
  assistant = undefined;
  for (const call of calls) {
    signal.throwIfAborted();
    const result = history.lights.execute(call);
    history.result(call, result);
    emitLights();
  }
  // 実行結果を含めて再び推論する
}
