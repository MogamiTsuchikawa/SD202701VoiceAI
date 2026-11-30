import { SpeechWorker } from './worker';
import { paths } from './paths';
import { gemmaTokens, Sentences, type LlmEvent } from './llm';
import { Conversation, type AssistantMessage, type Message } from './history';
import type { LightState, ToolCall } from './tools';
export type ClientEvent = { type: string; turn?: number; text?: string; ms?: number; rate?: number; pcm?: string; start?: number; end?: number; lights?: LightState; executions?: number };
export type Emit = (event: ClientEvent) => void;
export interface Models {
  stt: { transcribe(pcm: Buffer, rate: number, signal?: AbortSignal): Promise<string> };
  tts: { rate: number; audio(text: string, signal?: AbortSignal): AsyncIterable<Buffer> };
  tokens(messages: Message[], signal: AbortSignal): AsyncIterable<LlmEvent>;
}
export async function openModels() {
  // STTとTTSを別workerに置き、モデルを常駐させたまま使い回す。
  const stt = new SpeechWorker(); const tts = new SpeechWorker();
  try {
    await stt.start(paths.stt);
    await tts.start(paths.tts);
    return { stt, tts, tokens: gemmaTokens, close() { stt.close(); tts.close(); } };
  } catch (error) { stt.close(); tts.close(); throw error; }
}
export async function recognize(models: Models, pcm: Buffer, rate: number, signal: AbortSignal, emit: Emit, turn: number, final = true) {
  const start = performance.now();
  const text = await models.stt.transcribe(pcm, rate, signal);
  signal.throwIfAborted();
  emit({ type: final ? 'stt_final' : 'stt_partial', turn, text, ms: performance.now() - start });
  return text;
}
export async function reply(models: Models, text: string, signal: AbortSignal, emit: Emit, turn: number, confirmedAt: number, collect?: (pcm: Buffer) => void, history = new Conversation()) {
  signal.throwIfAborted();
  history.start(text);
  const emitLights = () => emit({ type: 'lights', turn, lights: history.lights.snapshot(), executions: history.lights.executions });
  emitLights();
  let assistant: AssistantMessage | undefined;
  const llmStart = performance.now();
  let firstToken = true; let firstAudio = true;
  const sentences = new Sentences();
  const measure = (_pcm: Buffer, started: number) => {
    if (firstAudio) {
      // 発話確定から測り、STTや文の確定待ちも初動の遅延に含める。
      emit({ type: 'confirmed_to_first_pcm', turn, ms: performance.now() - confirmedAt });
      firstAudio = false;
    }
    if (sentenceStart !== started) {
      emit({ type: 'tts_first_pcm', turn, ms: performance.now() - started });
      sentenceStart = started;
    }
  };
  let sentenceStart = -1;
  const onFirstToken = () => {
    if (firstToken) { emit({ type: 'llm_first_token', turn, ms: performance.now() - llmStart }); firstToken = false; }
  };
  const remember = (s: string) => {
    assistant ??= { role: 'assistant', content: '' };
    history.spoken(assistant, s);
  };
  // excerpt:start reply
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
  // excerpt:end reply
  const flush = async () => { for (const s of sentences.finish()) await speak(s); };
  // excerpt:start conversation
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
  // excerpt:end conversation
  signal.throwIfAborted();
  if (!assistant) throw new Error('No speakable LLM response');
  emit({ type: 'turn_done', turn });
}

async function generate(models: Models, messages: Message[], signal: AbortSignal, consume: (text: string) => Promise<void>, onFirstToken: () => void) {
  let calls: ToolCall[] | undefined;
  const content: string[] = [];
  for await (const event of models.tokens(messages, signal)) {
    signal.throwIfAborted();
    if (calls) throw new Error('LLM event after completion');
    if (event.type === 'text') { onFirstToken(); content.push(event.text); }
    else {
      if ((event.finishReason === 'tool_calls') !== Boolean(event.toolCalls.length)) throw new Error('Invalid LLM completion');
      calls = event.toolCalls;
    }
  }
  signal.throwIfAborted();
  if (!calls) throw new Error('LLM stream did not complete');
  // 呼び出し前の本文で成功を伝えないよう、終了理由を確かめてから読み上げる
  if (!calls.length) {
    if (/set_light|tool_call|<\|/.test(content.join(''))) throw new Error('Tool syntax in LLM text');
    for (const text of content) { signal.throwIfAborted(); await consume(text); }
  }
  return calls;
}
