# 使える実物・一次資料・観測できない内部量

## 実物（外部オラクル）
- Python 3.15.2 同梱 sqlite3 モジュール: SQLite 3.53.1（compile_options: ENABLE_DBSTAT_VTAB あり、ENABLE_STAT4 なし、DEFAULT_PAGE_SIZE=4096, DEFAULT_CACHE_SIZE=-2000）
  - EXPLAIN QUERY PLAN / EXPLAIN / dbstat 仮想表 / ANALYZE(sqlite_stat1) / set_progress_handler
- 公式アマルガム 3.53.1（src/sqlite-amalgamation-3530100, sqlite.org/2026/sqlite-amalgamation-3530100.zip）を mingw gcc でコンパイルした計測ハーネス（未改変ライブラリ + 公開 API）
  - sqlite3_db_status(SQLITE_DBSTATUS_CACHE_HIT / CACHE_MISS) → ページャへのページ取得要求数（論理ページ取得数）と、そのうちファイルから読んだ数
  - sqlite3_stmt_status(VM_STEP, FULLSCAN_STEP, SORT, AUTOINDEX)
  - 実行時間（QueryPerformanceCounter 相当: clock via sqlite3 外の Windows API）
- Node v26.7.0 の node:sqlite（SQLite 3.53.4）: 補助（使う予定なし）
- Android SDK の sqlite3 CLI 3.32.2: 古いので使わない

## 一次資料（src/docs に保存、2026-11-26 取得）
- queryplanner.html, optoverview.html, fileformat2.html, partialindex.html, expridx.html,
  lang_createindex.html, eqp.html, lang_analyze.html, datatype3.html, queryplanner-ng.html,
  lang_indexedby.html, lang_expr.html
- ソースコード: sqlite3.c (3.53.1) — sqlite3DefaultRowEst (L130876), getPageNormal (L65121), btreeNext (~L79440)

## 直接観測できない内部量
- B-tree 降下中にどの子ポインタを選んだかの逐次列（→ dbstat による木構造と、ページ取得数の合計で間接観測）
- プランナが各候補に付けたコスト値（→ EXPLAIN QUERY PLAN による選択結果のみ観測）
- CPU キャッシュ・OS ページキャッシュの効果（→ 時間は warm 状態の中央値として扱い、ページ取得数を主たる因果単位にする）
