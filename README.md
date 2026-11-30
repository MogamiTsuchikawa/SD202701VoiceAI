# 音声AIエージェント開発入門

『Software Design』2027年1月号「音声AIエージェント開発入門」のサンプルコードです。
両サンプルを **TypeScript、React + Vite、Hono（Node）** で実装しています。
記事の接続点を示す抜粋と、接続・終了処理まで含む実行用コードを置きます。

| 場所 | 内容 |
| --- | --- |
| [gpt-live/](gpt-live/README.md) | ブラウザの WebRTC と GPT-Live、Hono が実行する照明モック |
| [local-sts/](local-sts/README.md) | Haas → Gemma → Irodori、会話履歴と照明ツール、Silero VAD、逐次再生と割り込み |
| [excerpts/](excerpts/README.md) | 元ソースから抽出する誌面用リスト7本。各25行・48表示桁以内 |
| [VERIFICATION.md](VERIFICATION.md) | 実行環境、コマンド、実測値、成功・失敗・未検証の範囲 |
| [LICENSES.md](LICENSES.md) | ライブラリとモデルの利用条件 |
| [FILES.md](FILES.md) | 公開対象ファイル一覧 |

## 共通の環境構築

Node **24系**（検証環境は **24.0.1**）と npm を使います。
リポジトリをダウンロードまたはクローンし、ルートディレクトリで以下を実行してください。
両サンプルの依存パッケージは npm workspaces で管理し、`package-lock.json` に固定しています。

```sh
npm ci
npm run check
npm test
```

`check` は TypeScript の `tsc --noEmit`、lint、抜粋と元ソースの同期を検査します。
Vitest は Hono のルートとイベント処理をモックで検証します。
API 接続と実モデルの動作確認は別に [検証記録](VERIFICATION.md) へ記載します。

## 起動

GPT-Live は [専用 README](gpt-live/README.md) に従い、
`gpt-live/.env` の `OPENAI_API_KEY` を Hono で読み込みます。
キーはブラウザへ渡さず、`.env` は Git の対象外です。
マイク音声は OpenAI へ送信されます。照明はサーバーのメモリ上のモックです。

local-sts は [専用 README](local-sts/README.md) に従って speech.cpp とモデル、
Ollama を用意します。まず `local-sts/` で `npm run one-shot -- input.wav` を実行して
WAV 一発話を処理し、その後ブラウザの VAD・逐次再生・割り込みを試してください。
音声モデルの推論はローカルで行います。

両フロントエンドは `getUserMedia` の `echoCancellation` を有効にします。
実マイク・スピーカーの聴感、エコー環境での割り込みは
[検証記録](VERIFICATION.md) の未検証範囲を参照してください。
マイクは localhost または HTTPS で利用します。

自作部分は [MIT](LICENSE) です。取得するソフトウェアとモデルは
それぞれのライセンスに従います。モデル、vendor、ビルド、`node_modules`、
録音・生成音声、生ログ、API キーは Git の配布対象から除外します。

## 公式資料

実装の確認日: **2026-11-04 (JST)**。固定版と詳細 URL は各 README と lock に記録しています。

- [OpenAI GPT-Live](https://developers.openai.com/api/docs/guides/live)
- [speech.cpp](https://github.com/nyosegawa/speech.cpp)
- [Haas-ja-v1.0](https://huggingface.co/third-intelligence/Haas-ja-v1.0)
- [Irodori-TTS-v4.1-Small-MF](https://huggingface.co/Aratako/Irodori-TTS-v4.1-Small-MF)
- [Silero VAD](https://github.com/snakers4/silero-vad)
- [Google Gemma](https://ai.google.dev/gemma/docs)
