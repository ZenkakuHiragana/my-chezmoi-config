# Neovim

必要なもの: Neovim 0.12 以上、Git、ripgrep、lazygit、tree-sitter CLI、C コンパイラー（Windows は gcc）。
プラグインと色分けの定義は、最初の起動で自動的に入る。

## 新しいマシンで

言語サーバーは Neovim の中で入れる。Rust は `rustup component add rust-analyzer`、HLSL は HLSL Tools を PATH に置く。

    :MasonInstall clangd json-lsp lua-language-server marksman neocmakelsp taplo vtsls yaml-language-server

## 更新

1. `:lua vim.pack.update()` で差分を見て、`:w` で確定、`:q` で取りやめ。
2. 設定ディレクトリの nvim-pack-lock.json を、chezmoi の .chezmoitemplates/nvim/ に上書きコピーする。
3. 色分けの定義は `:TSUpdate`、言語サーバーは `:Mason` で更新する。

## 操作

- 迷ったら Space を2回。操作を日本語か英語で検索して、そのまま実行できる。Space を押して待つと候補が出る。
- Quickfix では `+` / `-` で前後を広げる・畳む。一覧を書き換えて `:w` すると各バッファに反映される（ファイルには保存しない）。
- GMOD のアドオンは client と server を自動で見分ける。`grn`（名前変更）と `grr`（参照）は、どちら側のファイルから使っても両側をまとめて扱う。
- Windows の Noctty では、起動時とノーマルモードに戻ったときに IME を切る。SSH 先では左 Alt を使う。
