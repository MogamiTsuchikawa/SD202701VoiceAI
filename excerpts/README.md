# 誌面掲載用の抜粋

実装の確認日: **2026-11-04**。TypeScript のリスト7本です。
接続点を示す抜粋で、単独実行用ではありません。
接続・モデル初期化・終了処理を含む全体は [gpt-live](../gpt-live/README.md) と
[local-sts](../local-sts/README.md) を参照してください。

すべて **25行以内、半角48桁以内**。日本語などの全角文字は2桁で数えます。
ソース内の `// excerpt:start 名前` と `// excerpt:end 名前` の間を、
共通の先頭インデントだけ取り除いて抽出します。行の省略・整形・手修正はしません。

<!-- mapping:start -->
| リスト | 内容 | 抜粋 | 実装の範囲 | 行数 | 最大桁 |
| --- | --- | --- | --- | ---: | ---: |
| 1 | GPT-Live セッション設定と推論への委譲 | [list01-live-session.ts](list01-live-session.ts) | [gpt-live/src/server/session.ts:33–51](../gpt-live/src/server/session.ts#L33-L51) | 19 | 47 |
| 2 | ブラウザの WebRTC とデータチャネル | [list02-live-media.ts](list02-live-media.ts) | [gpt-live/src/client/connection.ts:157–169](../gpt-live/src/client/connection.ts#L157-L169) | 13 | 45 |
| 3 | 完了したツールの結果返却と推論の再開 | [list03-live-tool.ts](list03-live-tool.ts) | [gpt-live/src/server/tools.ts:90–108](../gpt-live/src/server/tools.ts#L90-L108) | 19 | 39 |
| 4 | WAV 一発話を STT・LLM・TTS へつなぐ | [list04-one-shot.ts](list04-one-shot.ts) | [local-sts/src/server/one-shot.ts:15–37](../local-sts/src/server/one-shot.ts#L15-L37) | 23 | 44 |
| 5 | LLM テキストから文単位 TTS と逐次音声へ | [list05-reply.ts](list05-reply.ts) | [local-sts/src/server/pipeline.ts:58–82](../local-sts/src/server/pipeline.ts#L58-L82) | 25 | 43 |
| 6 | 発話開始による割り込み | [list06-interruption.ts](list06-interruption.ts) | [local-sts/src/server/connection.ts:45–55](../local-sts/src/server/connection.ts#L45-L55) | 11 | 42 |
| 7 | ツール呼び出しと履歴の更新 | [list07-conversation.ts](list07-conversation.ts) | [local-sts/src/server/pipeline.ts:86–105](../local-sts/src/server/pipeline.ts#L86-L105) | 20 | 48 |
<!-- mapping:end -->

リポジトリのルートから再生成と整合性の確認を実行します。

```sh
npm run excerpts
npm run excerpts -- --check
```

[extract.ts](extract.ts) は元ソース、生成した抜粋、
`manifest.json` の行番号・SHA-256、上の対応表を照合します。
`--check` はファイルを書き換えず、不一致・行数・表示桁超過で失敗します。
この検査は `npm run check` にも含まれます。実装を変更したら再生成してください。

リスト1のプロンプトとツールスキーマ、リスト2の音声トラックの受信・字幕処理など、
抜粋の外側にある定義も全体のソースで確認してください。
リスト3のツール実行・重複排除・結果返却はHono側で行います。
リスト5はテキストを文単位に確定してTTSへ渡し、返るPCMを順に送る接続です。
リスト6の割り込みは応答処理の中断とブラウザの再生停止を結びます。
リスト7はツール要求と結果を履歴へ加え、同じ履歴でLLMを再呼び出す接続です。
途中認識は表示用で、VADが確定した発話の最終認識だけをLLMへ渡します。

GPT-LiveのInterruption policyはモデルへの指示です。
音声の中断だけではバックエンドの操作は取り消されません。
実API・実モデルでの検証結果と未検証範囲は [検証記録](../VERIFICATION.md) に記載します。

一次資料と接続方式の選択理由は各READMEを参照してください。
サンプルと抜粋は [MIT](../LICENSE) です。
