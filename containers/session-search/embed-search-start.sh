#!/bin/sh
# embed-search の起動。Ollama を動かし、検索文の埋め込みに使うモデルを先に読み込む。compose の embed-search が実行する。
# Meilisearch は検索文の埋め込みを約 1.5 秒で打ち切り、打ち切られた Ollama はモデルの読み込みもやめる。
# 冷えた状態からの読み込みはそれより長くかかることがあるので、起動時に打ち切らない要求を送って読み込ませる。
# 先に届いた検索が読み込みを始めて打ち切られても、この要求が残って読み込みを終える。
# 使い方: embed-search-start.sh <モデル名>
set -u

model=$1

warm() {
  until ollama list >/dev/null 2>&1; do sleep 1; done
  # 未登録の名前で ollama run すると registry から取得しようとするので、登録されるまで待つ。
  if ! ollama show "$model" >/dev/null 2>&1; then
    echo "embed-search-start: $model の登録を待つ" >&2
    until ollama show "$model" >/dev/null 2>&1; do sleep 5; done
  fi
  until err=$(ollama run "$model" warmup 2>&1 >/dev/null); do
    echo "embed-search-start: $model を読み込めなかった。10 秒後にやり直す: $(printf '%s' "$err" | tail -n 1)" >&2
    sleep 10
  done
  echo "embed-search-start: $model を読み込んだ" >&2
}

warm &
exec /bin/ollama serve
