# ローカルのカスケード型 Speech-to-Speech

React + Vite のブラウザと Hono（Node 24 / `@hono/node-server`）で、
Silero VAD → Haas-ja-v1.0 → Gemma 4 E2B → Irodori-TTS v4.1-Small-MF を接続します。
ソースは [MIT](../LICENSE)。モデルの条件は [LICENSES.md](../LICENSES.md)、
実測・未検証範囲は [VERIFICATION.md](../VERIFICATION.md) を参照してください。

## セットアップ

macOS / Apple Silicon、Node 24（検証は mise 24.0.1）、npm、Git、CMake、
Xcode Command Line Tools、[Ollama 0.40.9](https://github.com/ollama/ollama/releases/tag/v0.40.9) が必要です。
初回は依存パッケージ、speech.cpp、モデルの取得にネットワーク接続が必要です。
以下の各コマンド例はリポジトリのルートディレクトリから実行してください。

```sh
npm ci
cd local-sts
sh scripts/setup_speech.sh
npm run gemma -- serve
```

別ターミナルで専用 Ollama のモデルを取得・照合します。
既存の11434番サービスを変更せず、11435番と `models/gemma-ollama/` を使います。

```sh
cd local-sts
npm run gemma -- pull
npm run gemma -- verify
```

speech.cpp は commit `03555100287c118b41d1b475044e5ab1e07baa8c`（v0.10.1）、
ggml は `e1a9ac12edbb57402618fd6936598603f5ee6266` に固定します。
モデル3本は `speech-models.lock.json` の不変 revision・サイズ・SHA-256、Gemma は
取得済み manifest と8 blobs の SHA-256 を検証します。既存のモデル・ビルドを再利用できます。
モデル、vendor、ビルド、録音、生成音声、ログは Git の対象外です。

## Step 1: WAV 一発話を処理する

誌面では最初に [one-shot.ts](src/server/one-shot.ts) の STT → LLM → TTS 接続を示します。
入力は mono / PCM16 WAV。macOS の標準音声で作る例です。

```sh
cd local-sts
mkdir -p artifacts outputs
say -v Kyoko -o artifacts/question.aiff \
  'こんにちは。日本の首都はどこですか。短く答えてください。'
afconvert -f WAVE -d LEI16@16000 -c 1 \
  artifacts/question.aiff artifacts/question.wav
npm run one-shot -- artifacts/question.wav
# 第2引数で出力先を変更できます。
afplay outputs/reply.wav
```

ASR/TTS worker のロード・warmup 後に計測を始めます。Gemma の初回ロード時間は含まれます。
Kyoko の録音は認識入力だけに使い、Irodori に参照音声は渡しません。

## Step 2: VAD・逐次再生・割り込み

```sh
cd local-sts
npm run server
```

別ターミナルでリポジトリのルートから `npm run dev --workspace @voice-samples/local-sts` を実行し、<http://127.0.0.1:5174> を開きます。
「会話を開始」を押してマイクを許可し、「接続済み」になってから短く話します。「会話を終了」で停止します。
「リビングの照明をつけて」に続けて「やっぱり消して」と話すと、照明モックが点灯→消灯します。
画面はGPT-Live版と同じヘッダ・操作ボタン・照明・字幕・ステータスの構成で、各段のレイテンシを追加表示します。
マイクには `echoCancellation: true` を指定します。ブラウザや機器によって効果は異なり、
実マイク・スピーカーでの聴感検証は別途必要です。

AudioWorklet はブラウザの入力レートから16 kHz mono PCM16へ変換し、50 ms（800 samples）ずつWebSocket送信します。
入力AudioContextが16 kHz未満なら開始前に拒否します。開始・停止を続けて操作した場合も、
マイク権限の応答が後から返った古い開始要求はそのマイクを解放し、新しい接続には渡しません。
Honoサーバーは1接続のみ受け付けます。Silero はCPU / 1 thread、`min_silence_duration_ms` は280 msです（下記の比較で採用）。
発話開始でブラウザの予約済み AudioBufferSource をすべて停止し、LLM HTTP stream と
TTS worker request を AbortSignal で中断します。worker は次の停止可能点でキャンセルされます。
新しい発話が始まるまでは、文末後も予約済みPCMの逐次再生を続けます。
発話開始から確定まで14秒未満の短い発話を対象にし、超過時は接続を閉じます。
接続ごとに日本語のsystem指示と直近10ユーザーターンの履歴を持ち、毎回LLMへ渡します。
1ターンには、そのユーザー発話から次の発話までのassistant・toolの往復も含めます。
古いターンは一組ごと削除し、ツール要求と結果を分断しません。切断で履歴・照明状態を破棄します。
再接続の復元、複数ユーザーの同時受付、長文口述は実装していません。

割り込み時は、正規化してTTSに渡した文までをassistant履歴に残し、まだ渡していない続きは捨てます。
短い断片を結合した場合は、その合成単位を1文として扱います。ブラウザから再生完了の確認を返す仕組みがないため、
この単位は実際に耳で聞けた範囲の厳密な記録ではありません。合成中や再生待ちの文が残る場合もあります。
既にサーバーで実行した照明操作とrole: toolの結果は保持し、割り込みで取り消しません。
ブラウザでもturn IDを照合し、停止後に遅れて到着した古いPCMを再生しません。

## 照明ツールと会話ループ

GemmaにはOpenAI互換の`tools`で`set_light(room: string, on: boolean)`を渡します。
SSEの受信行を復元し、`delta.tool_calls`のID・関数名・引数断片を`index`ごとに結合します。
`[DONE]`と`finish_reason: "tool_calls"`を確認してから引数を検証し、サーバー内の部屋別照明を更新します。
assistantのツール要求と`tool_call_id`付きのrole: tool結果を履歴へ追加し、LLMを再度呼びます。
状態の表示はLLMの字幕ではなく、サーバーからの`lights`イベントに従います。実家電は操作しません。
one-shotも同じ`reply`とツール実行を通り、履歴はその1回だけです。

本文に操作前の完了報告が混ざることを防ぐため、各LLM応答は終了理由を確認するまで本文を保留します。
`tool_calls`ならその本文を読み上げず、実行結果を得た後の`stop`応答を文単位でTTSに渡します。
ツール後の再呼び出し時だけ、systemに「操作結果を短い日本語で報告する」という指示を補います。
この補足を全呼び出しに入れると、実モデルがツールを使わず操作したように答える例がありました。
LLM呼び出しは最大4回に制限し、不完全なストリーム・空の返答・本文に漏れたツール構文はエラーにします。
本文の疑似コードを解析して照明を操作するフォールバックは設けていません。

## VADの確定待ちを短くする

無音判定を500→**280 ms**、AudioWorkletの送信間隔を100→**50 ms**にしました。
Sileroの32 msフレームと送信待ちを含め、ブラウザの同じ2発話WAVで終了確定待ちは
旧534 / 594 msから、再試行では**334 / 294 ms**になりました。
`speech_pad_ms=30`、`min_speech_duration_ms=250`、`threshold=0.5`はモデル既定のままです。
末尾のpaddingを増やして計測上の待ちを縮める変更はしていません。

`say -v Kyoko` の `[[slnc 200]]` / `250` / `300` を文中に挿入した
3文脈（首都・照明・翌朝の依頼）×3種類＝9 WAVを実Sileroで比較しました。
300 ms指定時の文中低振幅区間も約307〜368 msであることをWAVから確認しています。

| 無音判定 / 送信間隔 | 9 WAVの確定待ち | メリット | デメリット・判断 |
| --- | --- | --- | --- |
| 200 / 50 ms | 226〜274 ms | 最も速い | 照明の300 msポーズで2発話に誤分割、棄却 |
| 250 / 50 ms | 262〜298 ms | 9本とも無分割 | 280 msより無音に対する余裕が小さい |
| **280 / 50 ms（採用）** | **298〜332 ms** | **9本とも無分割、目標内** | 一般話者・騒音下では別途調整が必要 |
| 300 / 50 ms | 322〜368 ms | 9本とも無分割 | 一部で350 ms超 |
| 500 / 50 ms | 516〜562 ms | 9本とも無分割 | 待ちが長い |

250→280 msは32 msフレーム上で実質256→288 msとなるため、1フレーム分の余裕を採りました。
この値は音声の確率が終了閾値を下回った継続時間であり、あらゆる話者の300 msポーズを
必ず保つという保証ではありません。今回の合成音声以外、騒音・実マイクは未検証です。

比較を再実行するにはmacOSのKyokoとffmpegが必要です。WAV・SHA-256・全設定の結果は
Git対象外の `artifacts/vad-tuning/comparison.json` に出力します。

```sh
cd local-sts
../node_modules/.bin/tsx scripts/verify-vad.ts
```

## speech.cpp の接続方法

公式の worker protocol と C API を採用しました。C++の独自改変やPythonプロセスは不要です。

| 方法 | メリット | デメリット・採否 |
| --- | --- | --- |
| `speech worker` + Silero C API（採用） | Node の子プロセスでJSONL・PCM・cancelを直接扱える。常駐モデルをwarmupできる。公開C APIで逐次VADの開始・確定を取得できる | VADはworker非対応のため、Node FFIの`koffi`で同梱`libspeech`を呼ぶ |
| `speech serve` | STT/TTSをHTTPのOpenAI互換APIで呼べる | Sileroによる逐次発話開始通知はHTTP転写から得られず、割り込み用に別経路が必要 |

worker のstdoutはJSONL専用、診断はstderrです。protocol 4とC API major 4を検証します。
Haasは一発話をまとめて認識します。発話中1秒ごとの再認識は表示用の `stt_partial` であり、
ネイティブのトークン途中配信ではありません。Sileroが発話終了を確定した区間だけを
再認識し、`stt_final` をLLMへ渡します。

GemmaはOllamaの`/v1/chat/completions`で`stream: true`、`reasoning_effort: "none"`。
SSEの`delta.content`を本文として保持し、reasoningは読み上げません。
終了理由の確認後、句点等（または60文字）で区切った文をIrodoriへ渡し、
worker `chunk.pcm`を受け次第ブラウザへ送出します。文字・数字が8字未満の短い断片は次の文と結合し、
最後の残りだけはその長さでも合成します。Markdown・絵文字などは読み上げ前に除去します。
Irodoriは文全体の潜在表現を生成後、codecのデコードを窓ごとに進めます。
文字を1字ずつ追加するTTS APIではなく、文を待つ時間も最初のPCMまでに含みます。

全発話に同じ短い声のキャプション「落ち着いた成人女性の声。」、`language: ja`、`seed: 1234`を指定します。
従来もseedとinstructionsはありましたが、旧設定の「はい。」で無関係な言葉が出る現象を再現しました。
固定設定で改善し、照明の応答を含む8種類でHaas再認識の内容が一致しました。
長いキャプションでは短文の生成が不自然に長くなり、余計な音が出たため短いものを採用しました。
別の結合例「はい。東京です。」では語頭の重複が残りました。
`voice: none`のキャプション指定は話者の完全固定や誤発声ゼロを保証しません。
合成した参照声の再利用も試しましたが、短文で参照内容が漏れたため採用していません。
音声品質・原因別の再現方法は [検証記録](../VERIFICATION.md) を参照してください。

## 計測とテスト

| イベント | 計測区間 |
| --- | --- |
| `vad_final.ms` | VAD領域末尾から終了確定までの待ち。受信済みサンプル時計との差 `(total/16000 - region.end)*1000` による推定 |
| `stt_final.ms` | 確定区間をworkerへ渡してから最終テキストまで |
| `llm_first_token.ms` | 最初のLLM呼び出し開始から最初の本文`delta.content`まで。先にツールを呼ぶ場合はその判断・実行・再呼び出しも含む |
| `tts_first_pcm.ms` | 文の合成開始から最初の非空PCMまで（文ごと） |
| `confirmed_to_first_pcm.ms` | VADの発話終了確定から最初の非空PCMまで。one-shotでは処理開始が起点 |

最初のPCMはサーバー受信時刻で、DAC・可聴開始ではありません。VADの終了確定待ちは
`confirmed_to_first_pcm`に含みません。UIの途中字幕と確定字幕は別欄です。
UIイベントの`turn_done`は生成の完了であり、スピーカー再生の完了を意味しません。

```sh
npm run check
npm test
```

モックでHonoルート・WebSocket入力/終了、履歴の10ターン制限・接続間分離、
割り込み時の発話済み履歴、tool_calls断片の結合・終了理由、ツール実行と再呼び出し、STT確定境界、SSE分割、文境界、
逐次PCM、VADオンセットでのAbortと古いPCMの拒否、停止後に返るマイクの解放と
新しい開始要求の資源保護、16 kHz未満の入力拒否を検証します。
実モデルの測定は [VERIFICATION.md](../VERIFICATION.md) に分けて記録します。

実モデルのツール判断と音声の比較を再実行するには、既存の専用Ollamaを起動したまま以下を実行します。
`verify-tools`のSTT/TTSはモックで、LLM判断・サーバーのツール実行・再呼び出しが実処理です。
場所だけを伝えた後の「暗いな」も失敗例として含むため、その条件が失敗すると終了コード1になります。
`verify-voice`は実Irodoriと実Haasを使い、48 kHz WAVと比較結果をGit対象外の`artifacts/`へ保存します。

```sh
cd local-sts
../node_modules/.bin/tsx scripts/verify-tools.ts 5
../node_modules/.bin/tsx scripts/verify-voice.ts
```

## メモリとモデル容量

ローカル版は **メモリ16GB以上を推奨** します。Apple M5 Max / 128 GiB、
context 4096、同時1接続で、実モデルをブラウザ経由で13発話動かして測定しました。
実行中142.71秒・1420点のRSS標本最大（目標100 ms間隔）です。起動全期間の厳密な最大値ではありません。

| プロセス | ピークRSS（MiB） |
| --- | ---: |
| Ollama専用サーバー＋Gemma 4 E2B runner | 4809.03 |
| speech.cpp Haas worker | 742.81 |
| speech.cpp Irodori worker | 1964.64 |
| Hono＋Silero（同一Nodeプロセス） | 262.91 |
| **同時合計ピーク** | **7752.73（7.571 GiB）** |
| 内部5プロセスそれぞれのピークの和 | 7779.44（7.597 GiB） |

Ollama行は親子の同時ピークです。最終行は親・runnerも分けた5プロセスそれぞれのピークの和のため、表示4行の和とはわずかに異なります。
Sileroは別workerではなくHono内のkoffi / libspeechで動きます。Silero単体のRSSは分離できず、
Honoと重複して加算していません。Ollamaの親子プロセスを追跡し、既存11434番を除外しました。
RSS合計は共有ページの重複等を含み得るため、必要物理RAMそのものではありません。
OS・ブラウザ・Vite・エディターを含まないサーバー側だけで約7.6 GiBに達するため、
8GB級には余裕が乏しく、16GB以上を推奨します。長いcontext・出力・併用アプリでは増えます。
**16GB機で実動作確認した最小要件ではありません**。

Apple SiliconのMetalバッファはCPUとメモリを共有します。Ollama `/api/ps` の
`size_vram` 最大は230,382,632 bytes（219.71 MiB）でしたが、共有モデルバッファ全量を
示す値とは確認できませんでした。`vmmap` / `footprint` でも各モデルのMetal全量は分離できず、
RSSへの加算はしていません。

| モデル | ディスク容量（bytes） |
| --- | ---: |
| Gemma（manifest＋参照8 blobs） | 4,587,159,773 |
| Haas Q8_0 | 656,381,472 |
| Irodori F16 | 1,920,321,792 |
| Silero F32 | 1,238,624 |
| **合計（論理サイズ）** | **7,165,101,661（7.17 GB / 6.673 GiB）** |

APFSのファイル割当サイズ合計は7,174,332,416 bytes（6.682 GiB）。ビルド・vendor・npm依存・
録音や出力音声は含みません。空きディスクはモデルだけでなく、これらの作業領域も確保してください。

サーバー・専用Ollamaを起動後、以下を実行したままブラウザで会話し、終了後Ctrl-Cで保存できます。
`ps` のKiBを集計し、`/api/ps` は1秒ごとに記録します。

```sh
cd local-sts
node scripts/measure-memory.mjs --seconds 120 --output artifacts/memory.json
```

詳細と対象PID・公開可能な集計値は [VERIFICATION.md](../VERIFICATION.md) と
[verification-results.json](../verification-results.json) を参照してください。

## 公式資料（2026-11-04 確認）

- [worker protocol](https://github.com/nyosegawa/speech.cpp/blob/03555100287c118b41d1b475044e5ab1e07baa8c/docs/worker.md)
- [Silero VAD](https://github.com/nyosegawa/speech.cpp/blob/03555100287c118b41d1b475044e5ab1e07baa8c/docs/models/silero-vad.md)
- [public C API](https://github.com/nyosegawa/speech.cpp/blob/03555100287c118b41d1b475044e5ab1e07baa8c/include/speech.h)
- [speech serve / CLI](https://github.com/nyosegawa/speech.cpp/blob/03555100287c118b41d1b475044e5ab1e07baa8c/docs/cli.md)
- [Ollama OpenAI compatibility](https://docs.ollama.com/api/openai-compatibility)
- [Ollama streaming tool calling](https://docs.ollama.com/capabilities/tool-calling)
- [Gemma 4 E2B function calling](https://ai.google.dev/gemma/docs/capabilities/text/function-calling-gemma4)
- [Irodori worker parameters](https://github.com/nyosegawa/speech.cpp/blob/03555100287c118b41d1b475044e5ab1e07baa8c/docs/models/irodori-tts.md)
- [Gemma 4 E2B Q4](https://ollama.com/library/gemma4:e2b-it-q4_K_M)
