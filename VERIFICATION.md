# TypeScript 版の実行・検証記録

実施日: **2026-11-04（Asia/Tokyo）**。この記録は今回の React + Vite / Hono 版を実行した結果です。
以前の Python 版のテスト成功を、今回の成功件数や遅延に流用していません。
公開可能な測定値は [verification-results.json](verification-results.json)、起動手順は各 README を参照してください。

## 今回の結果

| 検証 | 結果 |
| --- | --- |
| `npm ci` | 成功。ルートの package-lock.json からインストール |
| `npm run check` | 成功。両 workspace と補助 TS の `tsc --noEmit`、Biome lint、抜粋同期検査 |
| `npm test` | 会話履歴・ツール・音声対策を含む最終件数は下記「会話履歴・照明ツールと音声品質の追加検証」に記載 |
| `npm run build` | 両 React フロントの Vite build 成功 |
| `npm audit` / `npm audit --omit=dev` | 最終依存構成で既知の脆弱性0件 |
| GPT-Live + 実 OpenAI + Chromium 偽マイク | 3回実施。初回は偽入力が無音、後2回は入力字幕・ツール・音声・出力字幕・正常終了を確認 |
| local-sts の実モデル one-shot | cold / warm とも成功。出力 WAV の実 Haas 再認識も成功 |
| local-sts の実モデル + ブラウザ WebSocket | VAD無音280 ms・送信50 msで同じ2発話を2試行。文中ポーズ入り9発話も誤分割なく完走 |
| local-sts RSS / モデル容量 | 1420点計測。同時RSS最大7.571 GiB、モデル論理容量6.673 GiB。16GB以上を推奨（16GB実機は未検証） |
| GGUF 3本 / Gemma 8 blobs | TS の取得・照合スクリプトでハッシュ一致 |
| 誌面抜粋7本 | 元ソース一致、25行以内、48表示桁以内（全角2桁）。リスト7はツールと履歴の更新 |
| 秘密情報 | `.env` の ignore を確認。公開対象・ブラウザ生成物・検証ログの89ファイルを値と照合し、キー混入0件 |
| 実マイク・スピーカーの聴感、音響遅延、実家電 | **未検証** |

旧 Python ソース、pyproject.toml、uv.lock、.python-version、旧仮想環境と型検査キャッシュを削除しました。
今回の音声アプリ・抽出・モデル取得・Gemma 起動に Python / uv は使用していません。
C++ の vendor / build / モデルは再利用しました。**今回 C++ 全体の再ビルドは行っていません**。
Python を呼ばない setup_speech.sh へ修正し、実行済みバイナリの固定コミットを照合しています。

## 環境・固定した依存

| 項目 | 使用した値 |
| --- | --- |
| OS / ハードウェア | macOS 26.4 / 25E246、Apple M5 Max、18 CPU cores、128 GiB RAM |
| Node / npm | mise Node 24.0.1 / npm 11.3.0 |
| React / Vite / Hono | 19.3.1 / 8.3.5 / 4.13.16 |
| Node サーバー / WebSocket | @hono/node-server 2.1.6 / ws 8.22.1 |
| 型検査・lint・テスト | TypeScript 5.9.3 / Biome 2.6.4 / Vitest 5.1.0 |
| Chromium | Playwright CLI の Chromium 157.0.8103.15、revision 1252、headless |
| speech.cpp / ggml | v0.10.1、`03555100287c118b41d1b475044e5ab1e07baa8c` / `e1a9ac12edbb57402618fd6936598603f5ee6266` |
| speech 接続 | worker protocol 4（Haas / Irodori）、public C API major 4 + koffi 3.3.6（Silero） |
| LLM | Ollama 0.40.9、Gemma 4 E2B IT Q4_K_M、専用127.0.0.1:11435、context 4096 |
| STT / TTS / VAD | Haas-ja-v1.0 Q8_0 / Irodori-TTS-v4.1-Small-MF F16 / Silero v6.2 F32 |
| OpenAI | `gpt-live-1`、Responses 委譲 `gpt-6-luna`、音声 `marin` |

npm の直接・推移依存は [package-lock.json](package-lock.json)、音声モデルの revision / SHA-256 は
[local-sts/speech-models.lock.json](local-sts/speech-models.lock.json) に固定しています。
Gemma のローカル manifest SHA-256 は `9697b22037d77262e15dec7eaf77cabba945572bf1ce097354478c684a54110d`。
ライセンス表示は [LICENSES.md](LICENSES.md) にまとめています。

## GPT-Live: 実 OpenAI 接続

### 入力と方法

`say -v Kyoko` で「リビングの照明を点けて。」を作成し、ffmpeg で48 kHz / mono / PCM16 WAVへ変換。
接続前に音声が流れ終わらないよう先頭7秒、末尾45秒の無音を付けました（全長53.813938秒）。
SHA-256: `a584bdcc923dab392e2f3118186257096a5bde6d50908f0f1abb906a93d9e009`。
録音は入力認識だけに使い、Irodori の声の複製には使っていません。

Playwright CLI の設定ファイルから Chromium を headless で起動しました。主な launch args:

```text
--use-fake-device-for-media-stream
--use-fake-ui-for-media-stream
--use-file-for-fake-audio-capture=<絶対パス>/light-question.wav%noloop
--autoplay-policy=no-user-gesture-required
```

初回はマイクが無音でした。API への再接続前に、課金のない getUserMedia + analyser 単独検査を実行。
元の設定では peak=0、検証用ブラウザに `--no-sandbox` と
`--disable-features=AudioServiceSandbox` を加えると peak=0.1747 を観測できました。
macOS の音声サービスの sandbox と WAV 参照の組合せを疑っていますが、
2フラグを別々には試していないため原因を一つに断定していません。
アプリ通常起動にこの設定は不要で、検証用 Chromium の設定だけです。

### 3回の観測

| 回 | 結果 | 終了イベントの音声 usage | 入力末尾→最初の非無音応答 |
| --- | --- | ---: | ---: |
| 1 | session.started、remote track 1本、session.closed と資源解放を確認。偽マイク無音のため字幕・ツールは未達 | 18秒 | 計測不可 |
| 2 | 入力字幕、照明モック消灯→点灯、ツール1回、非無音音声、出力字幕、正常終了 | 15秒 | **2350.1 ms** |
| 3 | 同じ依頼で追加ツール1回、function_call_output→response.create→後続 response.completed、ツール後の出力字幕、正常終了 | 15秒 | **2549.3 ms** |

セッション作成は合計3回、各1分未満。最終 voice usage の合計は48秒でした。
これは請求総額ではなく、初期化の計上・充当やバックエンドモデル料金を合算した金額でもありません。
自動再試行は行っていません。

2回とも入力字幕は「リビングの照明をつけて」。2回目の最初の出力は「はい、じゅんびするね。」、
3回目は「はい、今操作します。」でした。最初の音声は操作完了の報告ではなく、委譲中の相づちです。
3回目は backend 完了後に「リビングの照明をつけ…」という後続の字幕を受信し、終了要求を送りました。
**最後の文章全体の再生完了や、聴感による内容確認は主張しません**。

2回目は `light.on=true, executions=1`、3回目は同じ Hono 状態で `executions=2`。
両方で sideband の `response.output_item.done` / `response.completed`、`tool.executed`、
`response.item.create`、`response.create` を順に確認しました。
3回目には後続の backend response 完了と、その後の Live 出力字幕もあります。
全3回で `session.closed` を受信し、マイク停止・PeerConnection 終了を確認しました。
3回目の終了直後はブラウザの状態 poll が遅れていましたが、状態APIを再読し `closed` / usage 15秒を確認済みです。

遅延はブラウザ内の同じ performance clock を使用し、AudioContext analyser の RMS > 0.005 による
最後の入力観測から最初の出力観測までを計測しました。requestAnimationFrame 単位の概算です。
semantic な発話終了、パケット到着、スピーカー可聴開始を測った値ではありません。
単一質問の2観測なので、平均・p50・p95 や他構成との優劣を示す値ではありません。

### 公式資料と実接続で確認した点

- 公式の JSON SDP 交換、音声 media track、oai-events データチャネル、sideband attach をそのまま利用できました。スキーマ差異によるサービスエラーは今回観測していません。
- `session.started` は WebRTC 開始であり、照明操作の完了ではありません。Live の相づち、ツール実行、バックエンド完了、結果の発話は別々に進みました。
- sideband の reflected `session.output_audio.delta` は開始直後にも届きましたが、ブラウザの非無音検出はずっと後でした。最初のチャンク受信を最初の発話と数えていません。
- call_id の二重配信や、GPT-Live の実音声割り込み中のバックエンド継続は今回実 API で再現していません。重複排除・遅いツール中の受信継続・非キャンセルはモックで確認しました。
- 正常終了は `session.close` → `session.closed` で確認しました。強制終了・回線断での最終課金確定は未検証です。

確認した本文: [Live](https://developers.openai.com/api/docs/guides/live)、
[WebRTC](https://developers.openai.com/api/docs/guides/voice-webrtc?api=live)、
[Delegation](https://developers.openai.com/api/docs/guides/live-delegation)、
[Prompting](https://developers.openai.com/api/docs/guides/live-prompting)、
[Server-side controls](https://developers.openai.com/api/docs/guides/voice-server-controls?api=live)。

ローカルの証拠は ignore 対象の `output/playwright/live-attempt-{1,2,3}.txt`、
`live-attempt-3-final.txt`、`live-real.png`、`live-final.png` とブラウザ設定ファイルです。
APIキーや生PCMをここへ書き出していません。スクリーンショットの画面レイアウトも確認しました。

## local-sts: 実モデル

### Step 1（one-shot）

専用 Ollama を起動し、既存のモデル・C++バイナリで実行しました。

```sh
cd local-sts
npm run gemma -- verify
npm run models
npm run one-shot -- artifacts/question.wav outputs/step1-ts.wav
npm run one-shot -- artifacts/question.wav outputs/step1-ts-warm.wav
SPEECH_NO_UPDATE_CHECK=1 build/speech/speech asr \
  models/Haas-616M-ja-v1.0-Q8_0.gguf outputs/step1-ts-warm.wav
```

入力は Kyoko の「こんにちは。日本の首都はどこですか。短く答えてください。」、
16 kHz / mono / PCM16 / 4.743750秒。SHA-256は
`c3d368b4736000b37d590c4e3950b1c849d24c844b10cd41ad9421ab5e1a309d`。

| 実行 | STT確定 | LLM最初の本文 | TTS最初のPCM | 処理開始→最初のPCM |
| --- | ---: | ---: | ---: | ---: |
| Gemma 初回（cold loadを含む） | 38.553 ms | 2943.273 ms | 51.504 ms | 3055.134 ms |
| Gemma ロード済み | **49.661 ms** | **37.461 ms** | **47.300 ms** | **155.603 ms** |

ASR / TTS worker のロード・warmup と入力WAVの読み込みは表の処理時間から除外しています。
LLMの最初のトークンは reasoning ではなく `delta.content`。TTSの時刻は文を渡してからの最初の非空PCMです。
処理全体には文末を待つ時間もあるため、各列の値を単純に足した値とは一致しません。

回答は「日本の首都は東京です。」。生成WAVは48 kHz / mono / PCM16 / 3.720秒、357164 bytes。
SHA-256 `6ffe4b5aa830a87eea19c7ecf00adc353be1e62e03a198517e616cd50d5d8449` は過去のPython版出力と一致しました。
実 Haas への再入力でも「日本の首都は東京です。」と認識できました。速度改善や聴感品質の証拠とはしません。
ログ: `local-sts/artifacts/step1-ts{,-warm}.jsonl`、`step1-ts-readback.txt`、モデル照合の `*-ts-verify.*`。

### Step 2（短縮前の記録：無音500 ms・送信100 ms）

この節は変更前の記録です。現在の採用設定と再計測値は、後述「VAD短縮後の再計測」を参照してください。

まず GPT-Live と**同じ照明WAV**を、偽マイク → getUserMedia（echoCancellation要求） →
AudioWorklet 16 kHz mono PCM → WebSocket → 実 Silero / Haas / Gemma / Irodori → ブラウザまで通しました。

| 同じ照明WAVでの観測 | 結果 |
| --- | --- |
| 確定認識 | 「リビングの照明をつけて、」 |
| STT / LLM最初の本文 / TTS最初のPCM | 38.368 / 56.284 / 54.809 ms |
| 発話終了確定→最初のPCM | **223.507 ms** |
| 音声送出・再生予約 | 非空PCM 4チャンク受信、AudioBufferSource 4件を予約 |
| 終了 | UI停止・接続終了 |

追加で、先頭1.5秒無音 → 首都の質問WAV → 1.2秒無音 → 照明の質問 → 末尾12秒無音のfixtureを使用。
実モデル・ブラウザで次を確認しました。

| 区間 | 第1発話（首都） | 第2発話（照明） |
| --- | ---: | ---: |
| VAD領域末尾→終了確定（サンプル時計の推定） | 534.000 ms | 594.000 ms |
| STT確定 | 38.373 ms | 18.763 ms |
| LLM最初の本文 | 55.511 ms | 143.103 ms |
| TTS最初のPCM | 49.799 ms | 54.822 ms |
| 発話終了確定→最初のPCM | 164.080 ms | 253.611 ms |
| VAD領域末尾→最初のPCM（上2区間の和による推定） | 698.080 ms | 847.611 ms |

途中認識は合計7件、確定認識は2件。途中の「短く答えています」という誤認識はLLMへ渡さず、
確定した「短く答えてください。」を渡しました。
2番目の speech_started で、最初の回答の再生中・予約済みノード**2件を停止**。
終了ボタン前に `stoppedSources=2, playbackStops=1`、終了後は `stoppedSources=5, activeSources=0` を確認しました。
受信・予約は合計6 PCMチャンク。**turn_doneの後にも再生は続く**ことを確認できました。
この試行では最初のLLM/TTSはすでに生成を終えていたため、実モデルの計算中キャンセルの証拠にはしません。
HTTP abort / worker cancel / 古いPCMの拒否はモックで検証しています。

この時点のlocal-stsには家電操作ツールがありませんでした。照明の返答文は当時の生成テキスト・音声経路の確認であり、
現実の操作やモック照明の変更の証拠ではありません。後述の履歴・ツール追加後の検証と区別します。
音声の受信・Web Audioへの予約・ノード停止までの確認で、実スピーカーからの可聴出力は未検証です。

ログ・スクリーンショット: `output/playwright/local-browser.txt`、`local-real.png`、
`local-interrupt.txt`、`local-interrupt.png`。追加fixture SHA-256:
`8c95dea029c1554e23364c74c3e22e6225647642ec2c3a73b32d0a6d98f4695b`。

### VAD短縮後の再計測（今回の採用設定）

`min_silence_duration_ms=280`、AudioWorkletの送信を**50 ms / 800 samples**に変更しました。
`speech_pad_ms=30`、`min_speech_duration_ms=250`、`threshold=0.5`はモデル既定を維持。
`max_speech_duration_s=15`とアプリの14秒未満制限も維持しています。
VAD領域末尾のpaddingを増やして見かけの待ちを短くする変更はしていません。

`say -v Kyoko` で首都・照明・翌朝の3文脈それぞれに `[[slnc 200]]`、
`[[slnc 250]]`、`[[slnc 300]]` を挿入し、16 kHz / mono / PCM16に変換。
先頭1.5秒・末尾2秒無音を付けた9 WAVを、実Silero C APIへ渡しました。
300 ms指定時の文中低振幅区間（絶対振幅0.01以下が80 ms以上）も約307〜368 msでした。

| 無音判定 / 送信間隔 | 9 WAVの確定待ち | メリット | デメリット・判断 |
| --- | --- | --- | --- |
| 200 / 50 ms | 226〜274 ms | 最も短い | 照明300 msポーズで2領域へ誤分割、棄却 |
| 250 / 50 ms | 262〜298 ms | 全9本が1領域 | 採用値より無音への余裕が小さい |
| **280 / 50 ms（採用）** | **298〜332 ms** | **全9本が1領域、目標内** | 話者・騒音による再調整は必要 |
| 300 / 50 ms | 322〜368 ms | 全9本が1領域 | 一部が350 ms超 |
| 500 / 50 ms | 516〜562 ms | 全9本が1領域 | 待ちが長い |

Sileroは32 msフレームなので、250→280 msで実質256→288 msとなり1フレーム分の余裕を取れます。
同じ280 msでも100 ms送信では一部が362〜382 msとなるため、送信も50 msに短縮しました。
設定値は終了閾値以下の確率の継続時間であり、あらゆる300 msポーズを保つ保証ではありません。
再現: `cd local-sts && ../node_modules/.bin/tsx scripts/verify-vad.ts`。
作成手順・全設定・WAV SHA-256・低振幅区間は `local-sts/artifacts/vad-tuning/comparison.json`、
公開用要約は `verification-results.json` の `localSts.vadTuning` に保存しました。

採用設定で、旧測定と同じ2発話WAV（SHA-256 `8c95dea029c1554e23364c74c3e22e6225647642ec2c3a73b32d0a6d98f4695b`）を
Playwright Chromium偽マイク → AudioWorklet → Hono → 実Silero / Haas / Gemma / Irodori → ブラウザへ通しました。
Gemmaは事前ロード、context 4096。マイクのechoCancellation / noiseSuppression / autoGainControl要求は従来と同じです。

| 区間（ms） | 第1試行・首都 | 第1試行・照明 | **第2試行・首都（図の値）** | 第2試行・照明 |
| --- | ---: | ---: | ---: | ---: |
| VAD領域末尾→終了確定（サンプル時計推定） | 302.000 | 294.000 | **334.000** | 294.000 |
| STT確定 | 56.445 | 25.591 | **34.974** | 17.141 |
| LLM最初の本文 | 81.517 | 48.207 | **52.586** | 50.597 |
| TTS最初のPCM | 51.261 | 52.712 | **49.517** | 55.311 |
| 発話終了確定→最初のPCM | 210.698 | 160.674 | **158.062** | 159.994 |
| VAD領域末尾→最初のPCM（上2区間の和による推定） | 512.698 | 454.674 | **492.062** | 453.994 |

VAD待ちは全4観測で294〜334 ms（旧534 / 594 ms）。他の処理区間には実行間の変動もあるため、
STT / LLM / TTSの値の差をVAD設定による高速化とは解釈しません。
各試行で確定認識2件、途中認識6件、PCM受信・予約6チャンクを確認。
第2試行では次の発話で再生ノード2件を停止し、終了後は停止計5件・activeSources=0でした。
生成中の実モデルキャンセル・実スピーカー可聴開始の新たな検証ではありません。

さらに9 WAVを48 kHz偽マイク用に連結（64.5275秒）し、全パイプラインを1セッションで再実行。
**VAD確定9件・STT確定9件・turn_done 9件・エラー0件**、文中の誤分割なしを確認しました。
確定待ちは順に330 / 332 / 310 / 336 / 324 / 306 / 300 / 310 / 296 msでした。
順序は200 msの首都・照明・翌朝、250 msの同3文脈、300 msの同3文脈です。
PCMは35チャンクを受信・予約し、終了後activeSources=0。
連結WAV SHA-256は `a807f4e144f9a2ac478e15cf469f57aa746ca2fc58a8a24bddb317dc74c58152`。
この測定時の翌朝の依頼への返答は音声経路の確認であり、アラーム設定・照明操作の実行は含みません。

証拠は `output/playwright/vad-final-{cold,warm}.txt`（coldはファイル名でありcold load測定ではない）、
`vad-final-stop.txt`、`vad-final.png`、`vad-pauses-browser.txt`、`vad-pauses-stop.txt`、
偽マイク設定とfixtureメタデータ。公開要約は `localSts.tunedBrowser` と `localSts.vadTuning.pauseBrowser`。
誌面のレイテンシの図には、第2試行・第1発話の測定値を使用しました。
元精度のJSON値による文末待ち等の差分は
`158.062209 - 34.974042 - 52.585916 - 49.517166 = 20.985085 ms` です。

## local-sts: メモリとディスク使用量

同じブラウザ経由の実行13発話（2発話×2試行＋ポーズ入り9発話）を含む142.71秒間、
`ps -axo pid,ppid,rss,command` を目標100 msごとに1420点サンプリングしました。
実間隔中央値100.42 ms、最大149.61 ms。単位は`ps`のKiB（1024 bytes）です。
Ollamaの11435 listenerと子孫runner、Honoの8788 listenerとspeech workerを追跡しました。
ブラウザ・Vite・npm/tsx起動ラッパー・OS・既存11434番Ollamaは合計に含めません。

| 対象 | PID | 標本ピークRSS（KiB） | MiB |
| --- | ---: | ---: | ---: |
| Ollama専用サーバー | 26599 | 35,344 | 34.52 |
| Gemma 4 E2B runner | 29159 | 4,889,152 | 4774.56 |
| Haas worker | 32290 | 760,640 | 742.81 |
| Irodori worker | 32291 | 2,011,792 | 1964.64 |
| Hono＋Silero | 32288 | 269,216 | 262.91 |
| **各カテゴリピークの和** | — | **7,966,144** | **7779.44（7.597 GiB）** |
| **同時合計ピーク** | — | **7,938,800** | **7752.73（7.571 GiB）** |

Ollama親子の同時ピークは4,924,448 KiB（4809.03 MiB）。各行の最大時刻は異なります。
Sileroは独立workerではなくCPU / 1 threadのkoffi / libspeechでHono内に存在します。
**Silero単体RSSは分離できないためHonoに含め、別に足していません**。
RSSの和は共有ページの重複・mmap・圧縮等の影響を受け、必要物理RAMそのものではありません。
これはブラウザ実行区間の標本最大で、起動全期間やサンプル間の厳密な最大値ではありません。

Metal使用量の全量は、今回の`vmmap -summary` / `footprint`では分離できませんでした。
Ollama `/api/ps` の`size_vram`最大は230,382,632 bytes（219.71 MiB）ですが、
共有モデルバッファ全量を示す値とは確認できず、参考報告値に留めます。
Apple Siliconの共有MetalバッファとRSSを二重計上しないよう、合計には加算していません。

**記事での推奨値は「メモリ16GB以上」**です。サーバー側だけで約7.6 GiBに達し、
OS・ブラウザ・Vite・エディターやcontext / 出力長の変動に余裕が必要なためです。
8GB級では余裕が乏しいという判断であり、128 GiB機での今回の測定からの推奨です。
16GB機での実動作や最小要件を検証したとは主張しません。

| モデル | 論理サイズ（bytes） |
| --- | ---: |
| Gemma（manifest＋参照8 blobs、重複なし） | 4,587,159,773 |
| Haas Q8_0 | 656,381,472 |
| Irodori F16 | 1,920,321,792 |
| Silero F32 | 1,238,624 |
| **合計** | **7,165,101,661（7.17 GB / 6.673 GiB）** |

APFSファイル割当サイズ合計は7,174,332,416 bytes（6.682 GiB）。vendor・build・npm依存・
録音・生成音声・他モデルを含みません。空きディスクには別途作業領域が必要です。

再現: サーバー・専用Ollamaを起動後、
`node local-sts/scripts/measure-memory.mjs --seconds 120 --output local-sts/artifacts/memory.json`
を実行したままブラウザで会話します。Ctrl-Cでも集計JSONを保存します。
生ログは `local-sts/artifacts/memory-vad-final.json`、
`memory-*-vmmap.txt` / `memory-*-footprint.txt`、`memory-ollama-api.json`。
公開可能な対象PID・ピーク・容量は `verification-results.json` の `localSts.memory` に保存しています。

## テスト・抜粋・残る境界

VitestではHonoルート、SDP応答、Origin・キーなし・上流エラー、同時作成の予約、sidebandイベント、
完成済み関数の収集・全結果後の再開・call_id重複排除、不正引数、遅いツール中の割り込み非キャンセル、
WebSocketの入力/終了、STT確定境界、SSE・文境界、逐次PCM、VAD時Abort、古いPCMの破棄を確認します。
停止後に到着するgetUserMediaの解放と新しい接続の所有権、16kHz未満の明示拒否も検査しました。
途中のlint・抜粋行番号・Vite共有キャッシュ・接続所有権の不整合は修正後の構成で再検証しています。
Viteのキャッシュはworkspaceごとの `.vite/` に分け、同時起動時の最適化キャッシュ衝突を避けました。

```sh
npm ci
npm run check
npm test
npm run build
npm run excerpts -- --check
```

7抜粋の行数は19 / 13 / 19 / 23 / 25 / 11 / 20、最大表示桁は47 / 45 / 39 / 44 / 43 / 42 / 48。
対応元・行番号・SHA-256は [excerpts/manifest.json](excerpts/manifest.json) にあります。

実マイク・スピーカー、エコー下の割り込み、聴感、長時間会話、ネットワーク断、実家電、
GPT-Liveの実音声割り込み中のツール動作は未検証です。Linux / Windowsでの実行も今回未検証です。
モデルとAPIの仕様は2026-11-04時点で確認したものです。

以前の検証では検証用プロセスを終了しました。下記の追加検証では、開始時から動いていた
GPT-Liveの5173 / 8787番と専用Ollamaの11435番をそのまま再利用・維持しています。

## 会話履歴・照明ツールと音声品質の追加検証

確認日：2026-11-04（JST）。
既存のOllama 0.40.9（127.0.0.1:11435）を使い、新たなOllamaは起動していません。

最終構成で`npm run check`、`npm test`、`npm run build`が成功しました。
Vitestは9 test files、**53件成功**です。履歴の切り詰め・割り込み、tool_callsの断片・終了理由、
ツール実行→再呼び出し、遅着PCM、固定音声設定を含みます。`extract --check`も7本すべて同期しています。

### 履歴とツールの境界

WebSocket接続ごとにsystem＋直近10ユーザーターンを保持します。assistantのツール要求と
role: toolの結果を含む一組ごとに古い履歴を捨てるため、対応のないtool結果だけが残りません。
割り込み後は、正規化してTTSへ渡した合成単位の文までを履歴に残します。
この時点はサーバーで観測できる最小の発話境界であり、耳で聞けた範囲や再生完了の保証ではありません。
実行済みの照明操作とtool結果は割り込みで取り消しません。

`delta.tool_calls`の断片はindex別に結合し、`[DONE]`と`finish_reason`の整合を確認してから実行します。
各応答の本文は終了確認まで保留し、tool_calls応答に混ざる本文は読まず、結果後のstop応答を読み上げます。
従来の「LLMのトークンが来るたび、終了理由を待たずTTSを始める」説明はこの実装には当てはまりません。
PCMは引き続き文単位のTTSから逐次送出します。リスト7は20行・48表示桁・日本語コメント3個です。

公式の[Gemma 4 function calling](https://ai.google.dev/gemma/docs/capabilities/text/function-calling-gemma4)は
E2B-itを例として扱い、[Ollama互換API](https://docs.ollama.com/api/openai-compatibility)はtoolsとstreamをサポートします。
[Ollamaのストリーム処理例](https://docs.ollama.com/capabilities/tool-calling)も要求・結果を蓄積して再呼び出します。
本文に漏れた疑似コードをツールとして実行する処理は設けていません。

### 実Gemmaの成功率

`cd local-sts && ../node_modules/.bin/tsx scripts/verify-tools.ts 5`。
最終のsystem、tools、temperature 0.2、reasoning_effort none、max_tokens 256を使用しました。
LLM・履歴・ツール実行・結果後の再呼び出しは実処理で、STTとTTSだけをモックに置き換えています。
準備ターンは実際の会話ループで作り、手作りの成功済み会話を与えていません。
成功は正しい部屋・onのツール1回、confirmed結果、結果後の発話用本文まで到達したことです。

| 入力条件 | 成功 / 試行 |
| --- | ---: |
| リビングの照明をつけて | 5 / 5 |
| 実際に点灯した会話の後で、やっぱり消して | 5 / 5 |
| リビングの照明を消して、と操作した後で、暗いな | 5 / 5 |
| 寝室の電気をつけて | 5 / 5 |
| 今リビングにいます、と場所だけ伝えた後で、暗いな | **0 / 5** |
| 雑談4種類：挨拶、首都、気分が暗い、照明は便利 | **20 / 20**（誤操作0） |
| 操作を期待した25件 | **20 / 25（80%）** |
| 雑談を含む全45件 | **40 / 45（88.9%）** |

場所だけの条件ではJSON風のツール構文が本文に出ました。照明は変えず、読み上げず、明示エラーにします。
この既知の失敗も測定スクリプトに残しているため、終了コードは1です。ユニットテストの失敗ではありません。
各条件5回の限定された測定であり、一般の依頼に対する80%や100%の成功保証ではありません。
全イベント・要求条件・呼び出し引数はGit対象外の`local-sts/artifacts/tool-calling/verification.json`にあります。

プロンプト調整でも差がありました。長い一括指示で、点灯要求が`set_light{...}`という本文になり、
正式なtool_callsが出ない現象を再現しました。短いsystemにすると正式な呼び出しになります。
一方、結果報告の指示を省くと再呼び出しの本文が空になる例がありました。
結果を受け取った呼び出しにだけ短い報告指示を加えて解消しました。
その指示を最初から加えると、ツールを呼ばず「点灯します」と答える例もあったため、段階を分けています。

### ブラウザの2ターンとレイテンシ

Playwright CLIのChromium偽マイクに、Kyokoの「リビングの照明をつけて。」、20秒の無音、
「やっぱり消して。」を48 kHz mono PCM16で入力しました。先頭6秒・末尾20秒は無音です。
前述の偽マイク用launch flagsを使用し、local-stsの5174 / 8788番だけを起動しました。
実Silero→Haas→Gemmaツール→再Gemma→Irodori→ブラウザ再生を通り、サーバーのlightsイベントと
画面の点灯→消灯、ツール累計1→2回、両方の入力・出力字幕を確認しました。
受信したPCMをブラウザからそのまま取り出し、48 kHz WAVとして保存してHaasで再認識します。
最終の短い固定声キャプションでの結果は次のとおりです。

| ターン | VAD終了待ち | STT確定 | LLM最初の本文 | TTS最初のPCM | 終了確定→最初のPCM |
| --- | ---: | ---: | ---: | ---: | ---: |
| リビングの照明をつけて | 316.0 ms | 22.2 ms | 203.0 ms | 48.3 ms | **298.0 ms** |
| やっぱり消して | 324.0 ms | 22.5 ms | 176.6 ms | 53.0 ms | **277.7 ms** |

両ターンで計6 PCMチャンクを受信・予約し、エラー0でした。入力字幕は
「リビングの照明をつけて、」「やっぱり消して」、出力字幕は
「リビングの照明をつけました。」「リビングの照明を消しました。」です。
Haas再認識は「リビングの照明を付けました」「リビングの照明を消しました」で、内容が一致しました。
WAVは48 kHzで、点灯2.64秒・消灯2.52秒です。計測は各ターン1件で、分布の保証はありません。
イベント・画面・音声は`output/playwright/local-history-browser.json`、`local-history-final.png`、
`local-history-turn-1.wav`と`local-history-turn-2.wav`へ保存しました。
Haas照合は`local-sts/artifacts/final-readback.json`に保存しました。

one-shotでも実モデルで同じ点灯入力を処理し、lightsの消灯→点灯、ツール累計1回、返答WAVの出力を確認しました。
`npm run one-shot -- artifacts/one-shot-light.wav outputs/one-shot-light-final.wav`で実行し、
48 kHz WAVをHaasが「リビングの照明を付けました」と認識しました。

初回の長い声キャプション設定では、点灯347.1ms・消灯278.4msでした。
`confirmed_to_first_pcm`は発話終了確定→最初の非空PCMのサーバー受信までで、
STT、ツール判断、実行、再LLM、TTSを含みます。VADの終了待ち、ブラウザの予約待ち、DACは含みません。
テキスト専用のverify-toolsやTTS単独のfirstPcmMsを、このレイテンシとして使っていません。

### 変な声：原因ごとの再現・修正・確認

著者が聞いた元の音声データはないため、その事象の原因を断定はできません。
ただし、短文に無関係な言葉が混ざる不具合と、ツール構文が読み上げ候補に入る経路は再現しました。
比較は`cd local-sts && ../node_modules/.bin/tsx scripts/verify-voice.ts`で再実行できます。
旧条件3本・最終条件8本・結合文1本・同文再生成1本のWAV、Haas原文、PCM指標を
`local-sts/artifacts/voice-verification/`へ保存します。全13本が48 kHz mono PCM16です。

| 原因候補と再現方法 | 修正・判断 | 確認結果 |
| --- | --- | --- |
| 旧voice none、seed42、旧instructionsで「はい。」を合成 | 短い固定キャプション「落ち着いた成人女性の声。」、seed1234、language jaに変更 | 旧条件はHaasで「はいじゃあ重いから」、最終条件は「はい。」 |
| 長い声キャプションで短文を合成 | キャプションを短く固定 | 長い設定では無音後に「わう」が付加。最終8文は余計な語なしで内容一致 |
| 極短の文、Markdown・絵文字、ツール構文を入力 | 記号等の正規化、文字数字8字未満の途中断片を次の文へ結合、ツール構文は本文全体で拒否 | 単体テストと実モデルで確認。結合文の語頭重複は残る |
| PCMのrate、Int16符号・エンディアン、境界ノイズ | 生成rateをWAVとAudioBufferに使用。符号付きLEで復元、不正な半端サンプルは拒否 | 全13本48 kHz、クリッピング0。チャンク境界差分は自然な隣接差分以内で異常スパイクの証拠なし |
| 割り込み後に旧turnのPCMを到着させる | サーバーのAbortとrequest ID破棄に加え、ブラウザでもturn IDを照合 | 単体テストで旧PCMを破棄、新turnのみ予約、割り込み時に予約済み音源を停止 |
| GPT-Liveも同じPCM経路かを調査 | 固定marinのWebRTC MediaStreamをaudioへ直接接続していることをコードで確認 | 独自のPCMレート変換・二重音声出力経路なし。今回は課金を伴う再接続・聴感判定は未実施 |

最終8文の内容は8/8一致でした。句読点等を除いた機械的な表記一致は6/8で、残りは
「はい」→「ハイ」と「つけました」→「付けました」という表記差です。
点灯文の再生成ではPCMのSHA-256が一致しました。これは同じ文・同じ環境での再現性であり、
キャプションだけで異なる文の話者が厳密に同一になる保証ではありません。
別枠の結合文「はい。東京です。」は「ハハイ、東京です」と認識され、軽い語頭重複が残りました。
Haas一致は内容の確認であり、自然さ・話者の同一性の聴感評価を代替しません。

| 調査した方法 | メリット | デメリット・採否 |
| --- | --- | --- |
| 短い固定キャプション＋seed（採用） | 追加の声素材なしで8文の内容を維持し、短文の異常な長さも改善 | 声の完全固定・誤発声ゼロは保証できない |
| 合成参照声の再利用 | 同じ参照を全発話へ渡せる | 短文で参照の内容が漏れたため不採用 |
| PCMの長い無音で末尾を切る | 一部の余計な後続音は除去できた | 正しい「はい」「東京です」まで失う例があり不採用 |

固定版の[音声パラメータ仕様](https://github.com/nyosegawa/speech.cpp/blob/03555100287c118b41d1b475044e5ab1e07baa8c/docs/models/irodori-tts.md)では
instructionsは声のキャプションで、voice noneはモデル自身が話者を選びます。
従来もseedとinstructionsは有効に渡されており、「未指定だった」とは説明できません。

部屋を省略した操作は履歴を使って処理できました。「暗いな」のような曖昧な依頼では、直前の話題によって結果が変わりました。
ツール呼び出しと完了報告は両方にプロンプトの調整が必要で、短文を読み上げた際の誤発声も一部に残りました。
今回の修正後の実マイク・スピーカー聴感、長時間運転、異なるマシン、実家電は未検証です。
追加検証で起動したlocal-stsのHono・Viteと専用ブラウザは終了しました。
開始時からのGPT-Live 5173 / 8787番とOllama 11435番は維持し、8787番のhealthと11435番のversion応答を確認しました。
