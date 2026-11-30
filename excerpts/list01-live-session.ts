export const session = {
  // 会話と音声の応答は音声モデルが担当
  model: 'gpt-live-1',
  instructions,
  audio: { output: { voice: 'marin' } },
  delegation: {
    // 推論とツール呼び出しはバックエンドへ委譲
    type: 'responses',
    responses: {
      model: 'gpt-6-luna',
      instructions: 'Use set_light.',
      tools: [lightTool],
      tool_choice: 'auto',
      // 照明操作の順序を保つため直列化
      parallel_tool_calls: false,
    },
  },
  store: false,
};
