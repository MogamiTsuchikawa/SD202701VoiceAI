# GPT-Live: React / WebRTC と Hono の音声エージェント

公式資料の確認日: **2026-11-04**。ブラウザがマイク音声と応答音声を WebRTC で扱い、
Hono が API キー、セッション設定、照明モックの状態を保持します。
音声会話は `gpt-live-1`、推論と関数選択は `session.delegation` で指定した `gpt-6-luna` が担当します。
マイク音声を OpenAI に送信し、API 利用料が発生します。実際の家電は操作しません。
今回の実接続結果と未検証範囲は [VERIFICATION.md](../VERIFICATION.md) に記録します。

## 環境構築

Node.js **24系**（検証機: mise の24.0.1）と npm、Chromium など WebRTC 対応ブラウザを用意します。
OpenAI API キーを用意し、`gpt-live/.env` に `OPENAI_API_KEY=ご自身のキー` の形式で保存してください。
リポジトリのルートディレクトリで次のコマンドを実行します。

```sh
npm ci
npm run check
npm test
npm run server --workspace @voice-samples/gpt-live
```

別のターミナルでリポジトリのルートディレクトリを開き、フロントエンドを起動します。

```sh
npm run dev --workspace @voice-samples/gpt-live
```

`http://127.0.0.1:5173` を開き、「会話を開始」を押してマイク権限を許可します。
「接続済み」になったら「リビングの照明を点けて」と話してください。
照明状態、実行回数、入力字幕、出力字幕をそれぞれ確認し、「会話を終了」で終えます。
ブラウザが自動再生を止めたときは音声プレイヤーの再生ボタンを押します。
実スピーカー環境のエコー性能・聴感は別途確認してください。

Hono は `127.0.0.1:8787` にのみ bind し、Vite が `/api` を proxy します。
ブラウザの `getUserMedia` では `echoCancellation: true` を要求します。
HTTPS または localhost などの secure context が必要です。
`npm run build --workspace @voice-samples/gpt-live` でフロントをビルドできます。
このサンプルの起動手順は Vite 開発サーバーを使います。

### API キー

Hono サーバーは dotenv で `gpt-live/.env` を読み込みます。
既存の環境変数を優先します。Vite の `VITE_` 環境変数には渡しません。
`.env` と `.env.*` は `.gitignore` で除外し、キーの値をログ・レスポンス・生成ファイルへ出しません。
未設定なら `/api/session` は503を返し、OpenAI へ接続しません。
キーを表示する確認コマンドや、キーを含めたシェルコマンドは使用しないでください。

## WebRTC の接続と終了

1. ユーザー操作で AudioContext を開始し、`getUserMedia` でマイクを取得します。
2. PeerConnection へマイク track を追加し、`oai-events` データチャネルと listener を作ります。
3. SDP offer を作り、local description 設定と ICE gathering を終えて Hono へ送ります。
4. Hono は `POST https://api.openai.com/v1/live/sessions` へ JSON の
   `{ session, transport: { type: "webrtc", sdp } }` を API キー付きで送ります。
5. 応答の `session.id` を変更せず sideband へ接続します。
   ブラウザは `transport.sdp` を remote description に設定し、`session.started` を待ちます。

HTTP の作成要求がセッションを開始するため、データチャネルで `session.start` は送りません。
WebRTC が音声形式を交渉するので、セッション設定に `audio.format` は指定しません。
音声は media track、字幕と制御は JSON データチャネルです。
`session.input_audio.append` や `session.output_audio.delta` をブラウザのデータチャネルへ移植しません。
WebRTC 初期化には公式に15秒分の音声利用量計上があり、開始後の時間料金へ充当されます。

終了ボタンではマイク track を無効にして `session.close` を送り、
**`session.closed` を受け取ってから** track、data channel、PeerConnection、AudioContext を解放します。
15秒以内に最終イベントが届かない場合は解放し、「最終利用量未確認」と表示します。
最終 usage はサーバー状態に保存します。音声利用量と推論モデル利用量は別で、総額の表示ではありません。
自動再試行・自動再接続は行いません。サンプルの sideband は120秒で終了要求を送ります。
ブラウザを閉じた場合など、正常な最終イベントを確認できない経路は残ります。

## ツールの所有者と sideband の採用理由

Hono は `wss://api.openai.com/v1/live/sessions/{session_id}/attach` に Bearer 認証で接続します。
同じ Live セッションの events と commands を扱い、音声はブラウザの WebRTC に残します。
sideband は既存セッションに接続するので、ここでも `session.start` は送りません。

| 方式 | メリット | デメリット | 採否 |
| --- | --- | --- | --- |
| Hono の公式 sideband がイベントを直接受信 | 関数呼び出しの出所を OpenAI 接続に限定でき、状態と重複排除をサーバーに集約できる | 追加 WebSocket の接続・終了管理が必要 | **採用**。照明操作の所有者を Hono 一つにする |
| ブラウザの関数イベントを Hono へ転送 | 追加 OpenAI 接続が不要で、公式にも対応方式として記載 | 転送内容の認証・検証・重複排除とクライアント改変への対策が必要 | 今回は採用しない |

ブラウザは関数結果を送信せず、照明変更 API も公開しません。
Hono は OpenAI の sideband で受けた完成済み関数項目だけを実行します。
ローカル単一ユーザー向けで、セッション作成の Origin 検査とランダムな会話キーによる状態参照を行います。
公開サービス化する場合は、アプリのユーザー認証・会話所有権・操作の権限管理を追加してください。
メモリ上の照明状態と実行回数は Hono の再起動で消えます。

### 関数結果と推論の再開

`response.event` の内側 `event.type` を dispatch します。
外側 `delegation_id` と、内側 `response.created.response.id` を対応付け、
`response.output_item.done.item` の **完成した `function_call`** を集めます。
引数 delta や arguments-done だけでは実行しません。
転送された `response.completed.response.output` は空配列になる仕様なので、そこから探し直しません。

このサンプルは response 完了まで集め、全件の引数を検査して順番に実行します。
`set_light` の引数は余分なキーのない `{ "on": boolean }` だけを受理します。
未知の関数、不正 JSON、不正な型は失敗結果として返します。
セッション内の `call_id` を重複排除し、同じ操作や結果を二重に送信しません。

全件を `response.item.create` の `function_call_output` として返した後、
**`response.create` を1回送って推論を再開**します。結果は `call_id` で対応付けます。
この送信に `delegation_id` や `response_id` を追加しません。
`parallel_tool_calls: false` に加え、サーバー側のキューで処理を直列化します。
ツール用キューを音声・字幕受信から分離し、実行待ちで受信を止めません。
永続的な重複排除や、実機操作後の通信断からの復旧は実装していません。

## 割り込み・字幕・レイテンシ

公式の `Backchannel policy` / `Interruption policy` / `Delegation policy` と
`Generate <|SpawnThinking|>` の記法を使い、照明操作と訂正を委譲させます。
割り込まれたら話すのを止めて聞くよう指示しますが、停止時刻を保証する設定ではありません。
Realtime の VAD イベントや `response.cancel` をそのまま使いません。

**発話の割り込みは、すでに始まったバックエンドの処理を停止しません。**
入力字幕を理由にツールや推論を cancel せず、照明変更の実行結果を返します。
「話すのを止める」と「操作を取り消す」は別です。
実家電を扱うなら、操作の確定・取り消し・訂正の状態をアプリ側で設計する必要があります。

`session.input_transcript.delta` / `session.output_transcript.delta` の `delta` を空白も含めて連結します。
字幕は途中の断片であり、認識の正確性・ユーザーの発話終了・再生完了を保証しません。
Responses 完了は、音声が届いた／ユーザーが聞いたことの証拠にもなりません。
`session.started` 後に Responses の設定検査が失敗する場合があるため、`error` も監視します。
エラー本文をそのまま出さず、コードを UI と状態 API に表示します。

検証用に `window.__gptLive` へ以下を保持します（API キーは含みません）。

- セッション開始・終了、remote track 数、マイク解放・PeerConnection 終了。
- マイク・応答 track の AudioContext analyser で RMS が0.005を超えた最初／最後の観測時刻。
- 最後の入力音声観測から最初の出力音声観測までの差。requestAnimationFrame 単位の概算です。
- データチャネルのイベント種別と受信時刻、Hono の公開状態。

sideband の reflected audio も観測し、最初の出力チャンクの受信時刻と `start_ms` を記録します。
PCM や API の生フレームは保存しません。反射音声の時刻、ブラウザの非無音検出、可聴開始は異なる値です。
GPT-Live の semantic な発話終了イベントはこの計測に使っていません。

## ファイルとテスト

| ファイル | 役割 |
| --- | --- |
| `src/server/session.ts` | 会話・委譲・割り込みプロンプトと照明スキーマ |
| `src/server/tools.ts` | 完成した関数の収集、引数検査、重複排除、結果返却と再開 |
| `src/server/app.ts` | Hono ルート、SDP 作成代理、公式 sideband、状態 API |
| `src/server/index.ts` | dotenv、@hono/node-server、終了シグナル |
| `src/client/connection.ts` | WebRTC、字幕 dispatch、AudioContext 計測、終了処理 |
| `src/client/main.tsx` | React UI と照明・字幕の表示 |
| `tests/live.test.ts` | モック Hono ルートとイベント処理の Vitest |

```sh
npm run check
npm test
```

モックでは実 API へ接続せず、固定の偽キーを使います。
セッション設定、SDP 応答、sideband 所有、関数項目の完成境界、複数結果の順序、重複排除、
不正引数、割り込みで処理を止めないこと、キーなし・不正 Origin・上流エラーの秘匿、終了を検証します。
実接続・偽マイクの結果と実マイク／聴感の未検証範囲は [検証記録](../VERIFICATION.md) に分けて記載します。

## 一次資料

以下の本文を2026-11-04に取得して確認しました。

- [Getting started with GPT-Live](https://developers.openai.com/api/docs/guides/live)
- [WebRTC（Live）](https://developers.openai.com/api/docs/guides/voice-webrtc?api=live)
- [Delegation and tools](https://developers.openai.com/api/docs/guides/live-delegation)
- [Prompting GPT-Live](https://developers.openai.com/api/docs/guides/live-prompting)
- [Server-side controls（公式 sideband）](https://developers.openai.com/api/docs/guides/voice-server-controls?api=live)

サンプルは [MIT](../LICENSE)。依存物・サービスの条件は [LICENSES.md](../LICENSES.md) を参照してください。
