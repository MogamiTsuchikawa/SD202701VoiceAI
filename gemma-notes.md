# Gemma の固定値と過去の調査記録

確認日: **2026-11-04**。サンプルでは Gemma 4 E2B を使用する。
以下の実測値は TypeScript への移行前に取得した調査記録で、今回の実装の性能値ではない。
現行 TypeScript 版のコマンドと検証結果は [local-sts/README.md](local-sts/README.md) と
[VERIFICATION.md](VERIFICATION.md) を参照。
E2B は実効 2.3B、埋め込みを含むパラメータ数は 5.1B と公式モデルカードが説明する。
Gemma 4 は Apache-2.0。過去の Gemma 独自利用規約を当てはめない。

## 公式資料

- [Google のリリース一覧](https://ai.google.dev/gemma/docs/releases)
- [Gemma 4 モデルカード](https://ai.google.dev/gemma/docs/core/model_card_4)
- [Google DeepMind の Gemma 4](https://deepmind.google/models/gemma/gemma-4/)
- [Ollama の固定するモデルタグ](https://ollama.com/library/gemma4:e2b-it-q4_K_M)
- [Ollama の OpenAI 互換 API](https://docs.ollama.com/api/openai-compatibility)
- [Ollama 環境変数・GPU 確認](https://docs.ollama.com/faq)
- [Ollama v0.40.9](https://github.com/ollama/ollama/releases/tag/v0.40.9)

いずれも上記確認日に Web から参照した。

## 環境と固定値

| 項目 | 実測・実確認した値 |
| --- | --- |
| OS | macOS 26.4 (25E246)、Darwin 25.4.0、arm64 |
| チップ | Apple M5 Max |
| Ollama client/server | 0.40.9 |
| 実行ファイル | `/usr/local/bin/ollama` |
| 実行ファイル SHA-256 | `be4b054f8ebf8b3b185daa30671849a80f22c2b2ef45e064de562f69aba46a96` |
| 現行セットアップ | Node 24系 / TypeScript。npm workspace の gemma スクリプト |
| モデル | `gemma4:e2b-it-q4_K_M`、Q4_K_M、Ollama の llamacpp runner |
| registry manifest SHA-256 / API model ID | `b37049369adfe3d2b653af0ab301a062ca5cbe96ace6aa0d3f2559ee9b563fc2` |
| ローカル manifest SHA-256 | `9697b22037d77262e15dec7eaf77cabba945572bf1ce097354478c684a54110d` |
| 保持する blob | config、重み、projector、draft、template、license、params、元 manifest、計 8 個 / 4,587,158,057 bytes |
| 重み blob SHA-256 | `6dd7ac24fe13a238898e16e253ebc7a72fa27fb83f2658c2f6c241df3af5937d` (3,502,493,472 bytes) |
| GPU | `ollama ps` で 100% GPU、context 4096、runner llamacpp |
| API endpoint | `http://127.0.0.1:11435/v1/chat/completions` |
| モデルの配置先 | `local-sts/models/gemma-ollama/` (gitignore) |

現行 Ollama は元の registry manifest を blob として保持する層を追加するため、
ローカル manifest のハッシュは API のモデル ID と異なる。setup helper はローカル
manifest と全 8 blob のサイズ・SHA-256 を検証する。

## 実行したコマンド

既存の Ollama が `11434` で動作していたため、別ポートと専用モデルディレクトリを使用した。
既存サーバーのモデルや設定は変更していない。

```sh
ollama --version
ollama list
curl -fsS http://127.0.0.1:11434/api/version

# リポジトリのルートから実行
mkdir -p local-sts/artifacts
OLLAMA_HOST=127.0.0.1:11435 \
OLLAMA_MODELS="$PWD/local-sts/models/gemma-ollama" \
OLLAMA_CONTEXT_LENGTH=4096 \
OLLAMA_NO_CLOUD=1 \
OLLAMA_NUM_PARALLEL=1 \
ollama serve > local-sts/artifacts/ollama-server.log 2>&1

# 別ターミナル
OLLAMA_HOST=127.0.0.1:11435 ollama pull gemma4:e2b-it-q4_K_M
curl -fsS http://127.0.0.1:11435/api/show \
  -d '{"model":"gemma4:e2b-it-q4_K_M"}'
# 現行サンプルのモデル取得・照合（リポジトリのルートから実行）
npm run gemma -w local-sts -- verify
npm run gemma -w local-sts -- pull
OLLAMA_HOST=127.0.0.1:11435 ollama ps
```

初回には `ollama pull gemma4:e2b` も実行したが、この環境で alias が選ぶ MLX 版は
7.5 GB だったため中止し、上の 4.6 GB の GGUF タグへ固定した。
新しく実行する際は alias を使う必要はない。

再実行用には次の helper を使える。

```sh
# ターミナル 1 (リポジトリのルートから実行、終了は Ctrl-C)
npm run gemma -w local-sts -- serve

# ターミナル 2
npm run gemma -w local-sts -- pull
npm run gemma -w local-sts -- verify
```

helper は Ollama 0.40.9 を要求する。タグの内容が変わると取得後の SHA 検証が失敗する。
その場合に pin を自動更新せず、配布元・モデルカードと実測を確認してから更新する。

## 実 API 検証結果

移行前の HTTP クライアントから `stream: true` の SSE を読み、
最初の空でない `choices[0].delta.content` までを TTFT とした。
HTTP 接続・prompt 評価を含む。音声処理時間は含まない。
初回のプローブは system に日本語音声エージェント・一文の指定、
user に「こんにちは。好きな季節を教えてください。」を渡した。

| 実行 | 状態 | content TTFT | HTTP/SSE 終了まで |
| --- | --- | ---: | ---: |
| 初回プローブ 1 | 専用サーバーでモデル初ロードを含む | 2660.154 ms | 2770.080 ms |
| 初回プローブ 2 | モデルロード済み | 38.521 ms | 118.368 ms |
| 保存した helper の probe 1 | モデルロード済み | 58.187 ms | 110.939 ms |
| 保存した helper の probe 2 | モデルロード済み | 17.225 ms | 60.293 ms |

どの測定も短い返答の各 1 回であり、分布・p50 の測定ではない。
初回 2 回の返答は「私は感情を持たないため、好きな季節はありません。」で、
reasoning の受信文字数は 0。保存した helper の prompt は少し短い。
生の測定ログは `local-sts/artifacts/gemma-api-verification.json`、
モデル情報は `local-sts/artifacts/gemma-show.json` に保存した (いずれも gitignore)。

## API の注意点

`/api/show` の実レスポンスは `thinking.values = [false, true]`、
`thinking.default = true`。音声応答では `reasoning_effort: "none"` を渡す。
公式互換 API の説明は、boolean 型の thinking モデルで `"none"` を false へ対応させる。
実ストリームでも reasoning 出力なし・content 出力ありを確認した。
content 以外の reasoning は読み上げにも次の会話履歴にも入れない。

サンプルでは Gemma 4 のネイティブ音声入力を使わず、speech.cpp の STT 結果の
テキストを OpenAI 互換 API に渡す。したがってカスケード型の構成を保つ。
OpenAI 互換 endpoint によるキャンセルは HTTP 応答を閉じて行う。
実際の中断処理の統合検証は `VERIFICATION.md` の local-sts 項に従う。
