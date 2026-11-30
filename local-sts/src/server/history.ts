import { LightController, type ToolCall } from './tools';

export type AssistantMessage = { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] };
export type Message = { role: 'system' | 'user'; content: string } | AssistantMessage | { role: 'tool'; content: string; tool_call_id: string };
export const SYSTEM_PROMPT = 'あなたは日本語で短く答える音声アシスタントです。照明操作の依頼にはツールを使います。部屋名は会話から判断します。照明の話で暗いと言われたら点灯します。気分の暗さや雑談では操作しません。記号や箇条書きは使いません。';

export class Conversation {
  readonly messages: Message[] = [{ role: 'system', content: SYSTEM_PROMPT }];
  readonly lights = new LightController();
  constructor(private readonly maxTurns = 10) {
    if (!Number.isInteger(maxTurns) || maxTurns < 1) throw new Error('Expected positive history limit');
  }
  start(text: string) {
    this.messages.push({ role: 'user', content: text });
    const users = this.messages.flatMap((message, index) => message.role === 'user' ? [index] : []);
    // ユーザー発話から次の発話までを一組とし、toolの対応を壊さず古い組を落とす
    if (users.length > this.maxTurns) this.messages.splice(1, users[users.length - this.maxTurns] - 1);
  }
  spoken(message: AssistantMessage, text: string) {
    if (!this.messages.includes(message)) this.messages.push(message);
    // 再生完了は分からないためTTSへ渡した文を単位とし、未合成の続きは残さない
    message.content = (message.content ?? '') + text;
  }
  calls(message: AssistantMessage | undefined, calls: ToolCall[]) {
    const assistant = message ?? { role: 'assistant', content: null };
    if (!this.messages.includes(assistant)) this.messages.push(assistant);
    assistant.tool_calls = calls;
  }
  result(call: ToolCall, content: string) { this.messages.push({ role: 'tool', tool_call_id: call.id, content }); }
}
