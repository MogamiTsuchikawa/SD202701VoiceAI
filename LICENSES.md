# ライセンスとクレジット

確認日: **2026-11-04**。対象はこのリポジトリのサンプルと、実際に使うモデル・実行系。
自作部分は [LICENSE](LICENSE) の MIT License。取得する依存ライブラリ、モデル、
macOS の音声データ、OpenAI のサービスに、この MIT License を適用するものではない。
モデル本体・ビルド済みバイナリ・生成 WAV は Git の配布対象から除外する。

## 使用するもの

| 対象 | ライセンス・条件 | クレジットと配布時に保つもの |
| --- | --- | --- |
| speech.cpp | MIT | Copyright (c) 2026 Sakasegawa。著作権表示と MIT 全文を保持する。 |
| ggml (speech.cpp の submodule) | MIT | The ggml authors。固定したソースに含まれる著作権表示と全文を保持する。 |
| Haas-ja-v1.0 | Apache-2.0。重みと推論コードについて公式カードが明記。 | Third Intelligence (`0x3`)。GGUF 変換・配布: Sakasegawa。ライセンスと既存表示を保持し、改変を明示し、配布物に NOTICE があればそれも保持する。 |
| Irodori-TTS-v4.1-Small-MF (`irodori-tts-mf`) | MIT。モデルカードに追加の倫理制限あり。 | Chihiro Arata / Aratako、Copyright (c) 2026 Aratako。GGUF 変換・配布: Sakasegawa。MIT 全文とモデルカードの制限を保持する。 |
| Semantic-DACVAE-Japanese-32dim (Irodori GGUF 内の codec) | モデルカードは MIT。基底の Meta DACVAE は Apache-2.0。 | Aratako、および Meta / facebookresearch。GGUF 配布元の MIT と Apache-2.0 の両全文を保持する。 |
| Silero VAD v6.2 (v6.2.3 パッケージ由来の GGUF) | MIT | Copyright (c) 2020-present Silero Team。GGUF 変換・配布: Sakasegawa。著作権表示と全文を保持する。 |
| Gemma 4 E2B instruction tuned | **Apache-2.0** | Google DeepMind。Ollama 配布の `gemma4:e2b-it-q4_K_M` を使う。Apache-2.0 の全文と既存表示を保持する。 |
| Ollama 0.40.9 | MIT | Copyright (c) Ollama。実行ファイルは再配布せず公式からインストールする。再配布する場合は同梱される他の依存物の表示も保持する。 |
| Node.js 24系 | MIT（本体）。同梱依存物はそれぞれの条件。 | Node.js contributors。ランタイムは同梱せず、利用環境にインストールする。 |
| React / React DOM 19.3.1 | MIT | Meta Platforms, Inc. and affiliates。ブラウザの UI。 |
| Hono 4.13.16 / @hono/node-server 2.1.6 | MIT | Hono authors。Node HTTP サーバー。WebSocket は ws を使用。 |
| ws 8.22.1 | MIT | Einar Otto Stangvik ほか。サーバーの WebSocket 接続。 |
| dotenv 18.0.9 | BSD-2-Clause | motdotla。Hono 側だけで .env を読み込む。 |
| Koffi 3.3.6 | MIT | Niels Martignène / Koromix。speech.cpp の Silero VAD C API を Node から呼ぶ。 |

JavaScript の直接依存・推移依存と正確な版は、ルートの
[package.json](package.json) / [package-lock.json](package-lock.json) に固定しています。
上表と以下の表示は今回インストールした各 package.json の license と lock を確認したものです。
OpenAI の接続には Node の fetch と ws を使用し、OpenAI SDK は依存に含めません。
ブラウザのマイク取得・音声再生は Web API を使います。

| 開発用の依存物 | ライセンス表示 | 用途 |
| --- | --- | --- |
| TypeScript 5.9.3 | Apache-2.0 | tsc --noEmit による型検査 |
| Vite 8.3.5 / @vitejs/plugin-react 6.2.1 | MIT | フロントエンド開発・ビルド |
| Vitest 5.1.0 | MIT | モックテスト |
| Biome 2.6.4 | MIT OR Apache-2.0 | lint |
| tsx 4.23.15 | MIT | TypeScript の Node 実行 |
| @types/node 24.19.2 / @types/react 19.3.0 / @types/react-dom 19.3.0 / @types/ws 8.18.2 | MIT | 型定義 |

推移依存には MIT、Apache-2.0、BSD-2-Clause、BSD-3-Clause、ISC、MPL-2.0 の表示があります。
それぞれの npm 配布物の LICENSE / NOTICE に従ってください。
モデルとバイナリ、node_modules は同梱せず、ソースと lock を配布します。
将来ビルド済み JavaScript や依存物を同梱する場合は、バンドルされるコードと
実際の配布物のライセンス表示を確認し、必要な著作権表示・原文を保持してください。

OpenAI API と `gpt-live-1` / 委譲先モデルはこの MIT サンプルの配布物ではありません。
[公式 Live ガイド](https://developers.openai.com/api/docs/guides/live) と契約・利用条件に従って利用してください。

Apache-2.0 は商標利用の許諾ではない。ここでは取得したモデルを改変・再配布せずローカル実行する。
将来重みやバイナリを同梱する場合は、実際に同梱するファイルの LICENSE / NOTICE を確認する。

## Irodori のモデルカードにある条件

MF の公式モデルカードは、本人の明示的な同意なしの声の複製・なりすまし、
および他者を欺く目的の合成音声・偽情報生成を禁じている。
参照録音を使わない Voice Design でも実在の人物に似る可能性と、利用者の責任を記している。
サンプルは参照録音を渡さず `voice=none` と文章による声の指定を使う。
`say -v Kyoko` の WAV は ASR のテスト入力だけに使い、声の複製の参照には使わない。

Irodori-TTS **v4-Large** は本サンプルの Small-MF と条件が異なるため対象外。
また **Gemma 4** の Apache-2.0 と、過去の Gemma 世代の独自利用条件を混同しない。

## 保存したライセンス原文

[third-party-licenses/](third-party-licenses/) に、取得元が配布している原文を保存した。
これは依存バイナリ全体の再配布用ライセンス集ではなく、本サンプルの使用対象の表示。
インストールされる npm の依存物は、それぞれの配布物に含まれる表示にも従う。

| ファイル | 原文の取得元 |
| --- | --- |
| [speech.cpp-MIT.txt](third-party-licenses/speech.cpp-MIT.txt) | [speech.cpp LICENSE](https://github.com/nyosegawa/speech.cpp/blob/main/LICENSE) |
| [ggml-MIT.txt](third-party-licenses/ggml-MIT.txt) | [ggml LICENSE](https://github.com/ggml-org/ggml/blob/master/LICENSE) |
| [Haas-ja-v1.0-APACHE-2.0.txt](third-party-licenses/Haas-ja-v1.0-APACHE-2.0.txt) | [GGUF revision 6b965d5 LICENSE](https://huggingface.co/sakasegawa/Haas-ja-v1.0-GGUF/blob/6b965d5007ba780585de51549d57a8c1c0d67c7e/LICENSE) |
| [Irodori-TTS-MF-MIT.txt](third-party-licenses/Irodori-TTS-MF-MIT.txt) | [GGUF revision 9db7da1 LICENSE-MIT](https://huggingface.co/sakasegawa/Irodori-TTS-v4.1-Small-MF-GGUF/blob/9db7da1bec3d1069ef8e29732e0497be60c7b047/LICENSE-MIT) |
| [Irodori-codec-base-APACHE-2.0.txt](third-party-licenses/Irodori-codec-base-APACHE-2.0.txt) | [同 LICENSE-APACHE-2.0](https://huggingface.co/sakasegawa/Irodori-TTS-v4.1-Small-MF-GGUF/blob/9db7da1bec3d1069ef8e29732e0497be60c7b047/LICENSE-APACHE-2.0) |
| [Silero-VAD-MIT.txt](third-party-licenses/Silero-VAD-MIT.txt) | [GGUF revision 7fcb7aa LICENSE](https://huggingface.co/sakasegawa/silero-vad-GGUF/blob/7fcb7aa2a70c312f8579fc987b3e1cdecf9321ca/LICENSE) |
| [Gemma-4-APACHE-2.0.txt](third-party-licenses/Gemma-4-APACHE-2.0.txt) | [Ollama の実モデルが持つ license blob](https://ollama.com/library/gemma4:e2b-it-q4_K_M) (SHA-256 `7339fa418c9ad3e8e12e74ad0fd26a9cc4be8703f9c110728a992b193be85cb2`) |
| [Ollama-MIT.txt](third-party-licenses/Ollama-MIT.txt) | [Ollama v0.40.9 LICENSE](https://github.com/ollama/ollama/blob/v0.40.9/LICENSE) |

## 確認した公式資料 (すべて 2026-11-04)

- [speech.cpp README の License 節](https://github.com/nyosegawa/speech.cpp#license)
- [Haas-ja-v1.0 公式モデルカード](https://huggingface.co/0x3/Haas-ja-v1.0)
- [Haas-ja GGUF 変換元・表示](https://huggingface.co/sakasegawa/Haas-ja-v1.0-GGUF)
- [Irodori-TTS Small-MF 公式モデルカード・倫理制限](https://huggingface.co/Aratako/Irodori-TTS-v4.1-Small-MF)
- [Irodori-TTS Small-MF GGUF の同梱 codec とライセンス](https://huggingface.co/sakasegawa/Irodori-TTS-v4.1-Small-MF-GGUF)
- [Semantic-DACVAE-Japanese-32dim 公式モデルカード](https://huggingface.co/Aratako/Semantic-DACVAE-Japanese-32dim)
- [基底 DACVAE の Apache-2.0](https://github.com/facebookresearch/dacvae/blob/main/LICENSE)
- [Silero VAD 公式](https://github.com/snakers4/silero-vad)
- [Silero GGUF の変換元バージョン・ライセンス](https://huggingface.co/sakasegawa/silero-vad-GGUF)
- [Gemma 4 公式モデルカードの License](https://ai.google.dev/gemma/docs/core/model_card_4)
- [Gemma 4 リリース告知の Apache-2.0](https://blog.google/innovation-and-ai/technology/developers-tools/gemma-4/)

Irodori の codec 基底モデルの一部カードに残る SAM 表記について、GGUF の配布元は
2025-12-19 に Meta の DACVAE リポジトリで Apache-2.0 へ訂正されたと説明している。
本サンプルでは確認した GGUF 配布物の両ライセンス原文を残し、codec を別途改変しない。
