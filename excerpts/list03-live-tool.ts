for (const call of calls) {
  // 操作結果を得てからモデルに返す
  const output = await this.run(call);
  send({
    type: 'response.item.create',
    event_id: crypto.randomUUID(),
    item: {
      type: 'function_call_output',
      // 呼び出しと結果をIDで結び付ける
      call_id: call.call_id,
      output: JSON.stringify(output),
    },
  });
}
// 結果の返却だけでは推論は再開しない
send({
  type: 'response.create',
  event_id: crypto.randomUUID(),
});
