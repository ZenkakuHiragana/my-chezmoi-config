# session-search

会話ログ検索の Meilisearch と、その埋め込みを計算する Ollama 2 台の compose 一式。読み取り専用の MCP サーバーを足す上書きもある。索引を使う側のコード（MCP サーバー、検索の CLI `session.sh`、Pi・agy・ChatGPT の取り込み、Meilisearch への接続と検索の手順のライブラリ）は `client/` にある（`client/README.md`）。

## 構成

| ファイル | git | 中身 |
| --- | --- | --- |
| `compose.yaml` | 追跡 | サービス定義。絶対パスを含まない |
| `compose.gpu.yaml` | 追跡 | `embed-index` に NVIDIA GPU を使わせる上書き |
| `compose.remote.yaml` | 追跡 | `embed-index` を別の PC への転送に差し替える上書き |
| `compose.key.yaml` | 追跡 | Meilisearch にマスターキーをかける上書き |
| `compose.mcp.yaml` | 追跡 | 会話索引を読み取りだけで使う MCP サーバー（`mcp`）を足す上書き |
| `compose.oauth.yaml` | 追跡 | MCP サーバーの前に OAuth の門番（`oauth`）を置く上書き |
| `client/` | 追跡 | 索引を使う側のコード。`client/mcp/` が MCP サーバーの実装（`search` と `fetch` の 2 ツール）、`client/search/` が検索の CLI（`session.sh` の本体）、`client/pi/`・`client/agy/`・`client/chatgpt/` が Pi・agy・ChatGPT の取り込み、`client/lib/` が Meilisearch への接続、検索の手順、一括送信の報告。取り込み全体は `client/README.md` |
| `meilisearch-config.toml` | 追跡 | Meilisearch 本体の設定。compose がマウントする |
| `meilisearch-settings.json` | 追跡 | 会話インデックスの設定（検索項目と埋め込み）の正本 |
| `apply-settings.sh` | 追跡 | `meilisearch-settings` サービスが実行する、設定を当てるスクリプト |
| `embed-search-start.sh` | 追跡 | `embed-search` サービスの起動スクリプト。起動後に検索文用のモデルを読み込む |
| `Modelfile` | 追跡 | Ruri の登録内容。重みは Hugging Face から取得する |
| `.env.example` | 追跡 | ローカル設定の雛形（値なし） |
| `.env` | **無視** | compose 補間用。変数名は `.env.example` を参照 |

初回は `.env.example` を `.env` にコピーして値を入れる。

| サービス | 計算するもの |
| --- | --- |
| `embed-index` | 文書の埋め込み。上書きファイルで GPU や別の PC に替えられる |
| `embed-search` | 検索文の埋め込み。モデルの登録もここで行う |

## 起動・停止

```bash
cd containers/session-search
docker compose up -d
docker compose down            # -v を付けると Ollama に登録したモデルと、門番の登録・トークンが消える
```

`docker compose up` のたびに、サービス `meilisearch-settings` が `meilisearch-settings.json` をインデックス（環境変数 `MEILISEARCH_INDEX`、既定 `conversations`）に当てて終わる。インデックスがなければ作る。`.env` に書いた `MEILISEARCH_INDEX` は compose にだけ効く。結果は `docker compose logs meilisearch-settings` で見られる。会話の取り込みは `client/README.md` を参照。

## モデルの登録（初回だけ）

```bash
MSYS_NO_PATHCONV=1 docker compose exec embed-search ollama create ruri-v3-310m:q8_0 -f /Modelfile
```

`MSYS_NO_PATHCONV=1` は Git Bash のパス変換を止める。モデル名は `meilisearch-settings.json` の `request.model`（2 か所）と、`compose.yaml` の `embed-search` の `entrypoint` の最後の引数と一致させる。

登録する前に `docker compose up` すると、インデックスに文書があれば `meilisearch-settings` は失敗して終わる。登録した後に `docker compose up meilisearch-settings` で当て直す。

## GPU を使う

`.env` に次を足して `docker compose up -d` する。`EMBED_INDEX_GPU` は `nvidia-smi -L` が表示する UUID。

```dotenv
COMPOSE_PATH_SEPARATOR=,
COMPOSE_FILE=compose.yaml,compose.gpu.yaml
EMBED_INDEX_GPU=GPU-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
```

## 別の PC の GPU を借りる

1. 借りる先の Ollama にも、同じ `Modelfile` で同じモデル名を登録する。重みが違うと、エラーにならずに検索の質が落ちる。
2. ホストに SSH トンネルを張る: `ssh -N -L 11435:127.0.0.1:11434 <GPU のある PC>`
3. `.env` に次を足して `docker compose up -d` する。

```dotenv
COMPOSE_PATH_SEPARATOR=,
COMPOSE_FILE=compose.yaml,compose.remote.yaml
EMBED_INDEX_REMOTE=host.docker.internal:11435
```

`EMBED_INDEX_REMOTE` はコンテナから届く `ホスト:ポート`。`host.docker.internal` は Docker Desktop だけの名前。
戻すときは、足した行を外して `docker compose up -d`。

## 鍵をかける

1. `secrets/master_key.txt` に鍵を書く。
2. `.env` の `COMPOSE_FILE` に `compose.key.yaml` を並べて（区切りは `COMPOSE_PATH_SEPARATOR=,`）`docker compose up -d` する。
3. Pi、`session.sh`、取り込みを起動する環境で、`MEILISEARCH_API_KEY` に同じ鍵を設定する。

## MCP サーバー

会話索引を読み取りだけで使う MCP サーバー。ツールは `search` と `fetch` で、読める範囲は `session.sh` の `search` と `show` と同じ（複数の検索語、会話の中だけの検索と古い順の閲覧、期間、件数と続き、全文と元ログの場所）。検索の手順は `client/lib/search.ts` を共有する。違いは、件数の既定が 10（`session.sh` は 5）、`fetch` は 1 回に 1 件（複数読むときは呼び分ける）、実行中の会話（Pi の `PI_SESSION_ID`、agy の `ANTIGRAVITY_CONVERSATION_ID`）を除く仕組みが無いこと。鍵をかけた構成（`compose.key.yaml`）で使う。MCP の入口には認証が無いので、`127.0.0.1:8765` に届くものは鍵なしで会話を読める。Pi と agy の会話には URL が無いので、`url` は ChatGPT の会話の結果にだけ付く（Pi と agy の結果は引用のリンクにならない）。

1. 読み取り専用の鍵を作る。コンテナは `node` ユーザーで動くのでファイルは読めるようにし、`secrets/` を他のユーザーから見えなくする。マスターキーはコマンドの引数に出さない。

   ```bash
   chmod 700 secrets
   curl -s -X POST http://127.0.0.1:7700/keys -H @<(printf 'Authorization: Bearer %s' "$(cat secrets/master_key.txt)") -H 'Content-Type: application/json' \
     -d '{"description":"session-search mcp (read-only)","actions":["search","documents.get","settings.get"],"indexes":["*"],"expiresAt":null}' \
     | python3 -c 'import json,sys; print(json.load(sys.stdin)["key"], end="")' > secrets/search_key.txt.new \
     && mv secrets/search_key.txt.new secrets/search_key.txt
   chmod 644 secrets/search_key.txt
   ```

2. `.env` の `COMPOSE_FILE` に `compose.mcp.yaml` を並べて（`compose.yaml,compose.key.yaml,compose.mcp.yaml`。区切りは `COMPOSE_PATH_SEPARATOR=,`）、`docker compose up -d --build` する。

エンドポイントは `http://127.0.0.1:8765/mcp`（POST だけ）。`client/mcp/` か `client/lib/` を変えたら `docker compose up -d --build mcp`（ビルドの範囲は `client/`、入れるファイルは `client/mcp/Dockerfile.dockerignore`）。鍵を作り直したら `secrets/search_key.txt` を替えて `docker compose up -d --force-recreate mcp`。古い鍵は `GET /keys` で探して `DELETE /keys/<uid>` で消す（マスターキーで）。

## OAuth の門番

ChatGPT や Claude のように OAuth でつなぐクライアントのために、MCP サーバーの前に門番（[sigbit/mcp-auth-proxy](https://github.com/sigbit/mcp-auth-proxy)）を置く。クライアントは初めてつなぐときに自分を登録し（DCR）、ブラウザに出るログイン画面で本人がパスワードを入れて許可すると、トークンを受け取る。門番はトークンを確かめてから MCP サーバーへ流す。TLS は終端しないので、公開するときは前段（Tailscale Funnel など）で HTTPS にする。

1. パスワードを作り、ハッシュを `.env` に書く。平文は `secrets/oauth_password.txt` に置き、ログインのときに見る。ログインの試行回数に制限は無いので、長いランダムな文字列にする。ログインの試行 1 回ごとに bcrypt の照合（コスト 12、4 コアの ARM64 の VM で約 0.26 秒）が走り、同時に来る数にも上限は無い。

   ```bash
   umask 077
   python3 -c 'import secrets; print(secrets.token_urlsafe(32), end="")' > secrets/oauth_password.txt
   docker run --rm -i httpd:2.4-alpine htpasswd -niBC 12 x < secrets/oauth_password.txt | cut -d: -f2 | tr -d '\n'
   ```

   出てきたハッシュを、`$` を含むので単引用符で囲んで `.env` に書く: `OAUTH_PASSWORD_HASH='$2y$12$...'`

2. `.env` に `OAUTH_EXTERNAL_URL`（クライアントから見える URL。パスは付けない。例: `https://<マシン名>.<tailnet の名前>.ts.net`）を書き、`COMPOSE_FILE` に `compose.oauth.yaml` を並べて（`compose.yaml,compose.key.yaml,compose.mcp.yaml,compose.oauth.yaml`。区切りは `COMPOSE_PATH_SEPARATOR=,`）、`docker compose up -d` する。

門番は `127.0.0.1:8766` で待ち受け、クライアントに渡す MCP の URL は `<OAUTH_EXTERNAL_URL>/mcp`。公開するときは前段を `8766` に向ける。`8765`（MCP サーバーそのもの）は認証が無いので、公開しない。`OAUTH_EXTERNAL_URL` はトークンの発行者になるので、変えたらクライアントはつなぎ直す。クライアントの登録とトークンは名前付きボリューム `oauth-data` にあり、消すとクライアントはつなぎ直す（登録からやり直す）。門番を外すときは、`COMPOSE_FILE` から `compose.oauth.yaml` を外す前に `docker compose rm -sf oauth` で止めて消す（外したあとの `up -d` や `down` では消えない）。

## 埋め込み設定を変えるとき

- `indexingEmbedder` の `url`・`request`・`response` を変えると、全文書を埋め込み直す。CPU では数時間以上かかる。計算する場所は、`url` を変えずに上書きファイルで替える。
- `searchEmbedder` は、変えても埋め込み直さない。
- `url` のホスト名は `.internal` で終える。`127.0.0.1` で待ち受ける Ollama は、それ以外の名前の要求を 403 で断る。

## 注意

- `embed-index` はホストの `127.0.0.1:11434` に出る。ホストで別の Ollama が動いていると衝突する。
- `embed-search` の起動直後、モデルを読み込み終えるまでの数秒は、意味検索が失敗するか、Meilisearch が何も言わずに文字検索だけの結果を返すことがある。`embed-index` が文書の埋め込みを計算している間も、CPU を取り合うので同じことが起きる。
- 上書きファイルには Docker Compose 2.30 以降が要る。

`docker compose` の確認コマンドは `../README.md` を参照。
