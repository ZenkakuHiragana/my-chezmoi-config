# 一次根拠メモ

## GCC 最適化オプション

- 保存資料: [gcc-options.html](gcc-options.html)、GCC, *Optimize Options (Using the GNU Compiler Collection)*、[`-O2`](https://gcc.gnu.org/onlinedocs/gcc/Optimize-Options.html#index-O2) および [`-fvect-cost-model`](https://gcc.gnu.org/onlinedocs/gcc/Optimize-Options.html#index-fvect-cost-model)。オンライン版は更新され得るため、引用の確認には保存資料を用いる。資料のバージョンと実測に使った GCC のバージョンが一致するかは別途確認が必要。
- 保存資料の `-O2` の有効オプション一覧には `-ftree-loop-vectorize`、`-ftree-slp-vectorize`、`-fvect-cost-model=very-cheap` がある。`very-cheap` は依存関係またはアラインメントの実行時チェックが必要なループ、およびエピローグループのベクトル化を無効化し、他は `cheap` と同じ。ベクトル化が有効であっても、個々のループが実際に SIMD 化される保証ではない。実測コードの生成結果はコンパイラ出力で確認する。

## AMD キャッシュ階層

- 保存資料: [amd-gdc19.pdf](amd-gdc19.pdf)、Ken Mitchell / AMD, *AMD Ryzen Processor Software Optimization*, GDC 2019、2019-03-20。スライド 10・20（印字番号。PDF の表示ページ番号は異なり得る）。スライド 20 の比較対象は Ryzen 7 1800X / 2700X、スライド 10 は Pinnacle Ridge。2019 年当時の Zen / Zen+ の説明として扱い、Zen 2 実測機の仕様と混同しない。冒頭には Zen 2 の展望にも触れる旨があるが、スライド 20 を Zen 2 の根拠にはできない。
- スライド 20 はキャッシュライン 64 B、L1 への充填は L2 にも充填、L3 は同一 CCX の 4 コアの L2 から追い出されたラインを受け取る、と記載。L2 タグの L3 内複製は CCX 内転送等に使われる。図表の列は PDF テキスト抽出時にずれ、L1D/L2U 等の数値が行をまたぐため、元の表を目視せずに行を対応付けないこと。スライド 10 の Pinnacle Ridge 図には L1 D-cache 32K・8-way、L2 512K・8-way、L3 8M・16-way とある。
- セット／way の数はスライド 20 の表に含まれるが、抽出テキストの行ずれだけから特定階層の値を断定しない。一般的なセット競合の説明はこのスライドの測定結果そのものではなく、アクセス先が同じセットに偏り、同時に再利用するライン数が way 数を超える場合に起こり得る、という条件付きのモデルとして区別する。アドレスからの実際のセット選択規則やストライド別ミス率は、この資料だけでは確定しない。
- スライド 19 の図には `Prefetch` と `L1/L2 TLB`、`Page Walker` が描かれるが、先読みの検出規則・ページ境界の挙動・TLB の容量やミスコストはここからは確定できない。先読みや TLB がストライドの性能差に関与し得ることと、特定の実測差の原因であることを区別し、後者はカウンタ等の追加検証なしに断定しない。

## C 言語規格 N1570

- 原典: ISO C11 委員会草案 [N1570](https://www.open-std.org/jtc1/sc22/wg14/www/docs/n1570.pdf)。20 秒の通信制限付きで取得を試みたが接続がリセットされ、本文を確認できなかった。行優先配置、unsigned 演算の modulo、浮動小数点演算の再結合に関する条文は未検証であり、このメモを根拠として条文や例外を断定しない。
