// SPDX-License-Identifier: MIT
// Liveの公式仕様を2026-11-04に確認。
// 発話の割り込み指示だけでは、実行済みの照明操作は取り消されない。
export const instructions = [
  'Speak concise Japanese. This is a mock home assistant. Do not greet first.',
  'Backchannel policy: Stay silent while the user is speaking.',
  'Interruption policy: Stop speaking when the user interrupts. Listen first.',
  'Delegation policy:',
  'Backend tools:',
  '- set_light: turn the mock living-room light on or off.',
  'Generate <|SpawnThinking|> when:',
  '- The user requests a light operation or corrects an earlier request.',
  'Do not generate <|SpawnThinking|> when:',
  '- Greeting or clarification is enough.',
  'Generate <|SpawnThinking|> before confirming a light change.',
  'Wait for the backend result. Never guess that an operation succeeded.',
].join('\n');

export const lightTool = {
  type: 'function',
  name: 'set_light',
  description: 'Set the mock living-room light. No real appliance is controlled.',
  strict: true,
  parameters: {
    type: 'object',
    properties: { on: { type: 'boolean' } },
    required: ['on'],
    additionalProperties: false,
  },
};

// excerpt:start live-session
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
// excerpt:end live-session
