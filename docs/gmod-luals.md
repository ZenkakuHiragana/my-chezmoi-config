# GMOD の Lua を LuaLS で解析する

アドオンを client 用と server 用の2つの LuaLS で解析し、使えない側の関数を呼ぶ間違いを見つける。
アドオン側に型定義のリンクやエディタ用の設定は要らない。

## 用意するもの

- PATH に LuaLS。動作を確かめた版は 3.15.0。
- `.chezmoidata/99-specific/gmod.yaml` の `gmod.types` に、型定義の親ディレクトリの絶対パス。中に `client/`、`server/`、`types/` がある。書いていないマシンには何も配置されない。

## 部品

- [config.lua](../dot_config/gmod-luals/config.lua.tmpl)：LuaLS の設定。エディタに依存しない。次のように起動する。

      lua-language-server --configpath=~/.config/gmod-luals/config.lua の絶対パス --gmod_realm=client

- [realm.lua](../.chezmoiexternal.toml)：`if SERVER` / `if CLIENT` の中身を見分けるプラグイン。正本は splashsweps にあり、固定した版を chezmoi が取得する。更新するときは版とハッシュを一緒に変える。
- [gmod.yaml](../.chezmoidata/00-base/gmod.yaml)：どのファイルをどちらの側で読むかの既定。
- [gmod.lua](../.chezmoitemplates/nvim/lua/editor/gmod.lua)：Neovim から2つを起動し、二重の答えをまとめる。

アドオンに `.luarc.client.json` / `.luarc.server.json` があれば、その `workspace.ignoreDir`、`runtime.special`、`runtime.path`、`completion.requireSeparator` を既定より優先する。

config.lua と realm.lua は LuaLS の公開されていない部品を使う。LuaLS を更新したら、診断と定義ジャンプが動くか確かめる。
