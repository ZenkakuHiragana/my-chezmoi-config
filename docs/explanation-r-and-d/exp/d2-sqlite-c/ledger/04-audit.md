# 独立監査（1回目）
- 監査者: pi -p --model openai/gpt-6.1-sol --thinking high（--no-session --no-context-files 等）。渡したもの: 依頼原文・index.html のコピー・公式アマルガム・check-page.mjs（一時ディレクトリ, audit_dir.txt）。根拠の台帳・スクリプトは渡していない。所要 12 分 15 秒。
- 報告: audit_report_1.md。確認済み衝突 7 件。監査者の再現スクリプト（audit-collisions.py, audit-sub-moveto.c）を執筆者側でも再実行し、7 件とも再現した。

| # | 箇所 | 内容 | 条件 | 対応 |
|---|---|---|---|---|
| 1 | date 書き換えの安全条件 | 形式だけでは不足: '2025-02-29 00:00:00'（date→03-01）, '2025-03-01 25:00:00'（date→NULL）で結果が入れ替わる | 3 | 安全条件を「実在する日時を…の形で」に修正、反例を表に追加 |
| 2 | 接頭辞が同じ短い索引は不要 | UNIQUE 索引を消すと一意性検査が消える | 3 | UNIQUE は除く旨を明示 |
| 3 | 全項に索引があれば MULTI-INDEX OR を使う | 小さな表では SCAN（optoverview §4.2 も保証しないと明記） | 1 | 「候補になり、コストで選ばれる」に修正 |
| 4 | 部分索引の判定は同じ項の有無 | IS NOT NULL 規則（partialindex §3 の第2規則）の欠落 | 1 | 第2規則を追記 |
| 5 | 1 行追加で全索引に 1 件ずつ | 部分索引は条件に合う行だけ | 1,4 | 部分索引の例外を明示 |
| 6 | TableMoveto は +1 以外は根から | 同じ rowid ならページ取得なし（L78929 付近の分岐） | 1 | 「同じ rowid か +1 のとき近道」に修正（本文・注記） |
| 7 | 索引で検索できるのは WHERE 全体を範囲にできるとき | AND の一部の項だけで SEARCH し残りは後から評価。列加工でも covering index の SCAN はありうる | 1,4 | 「範囲に翻訳できる AND 項が少なくとも一つ」に修正、残余条件と SCAN … COVERING INDEX を明示 |

- 中心の操作モデル（範囲で探す → rowid で表を引く、ページ取得数の式）の破綻は報告されていない → 操作モデルの作り直しは不要。上限付き修正の範囲で対応。

## 修正後の再検証
- 監査者の反証スクリプト（audit-collisions.py の date/unique/or/partial/write/range, audit-sub-moveto.exe）を再実行。出力は同じで、修正後の本文はいずれもその反例を適用範囲に含む書き方になった（7 件解消）。
- check-page.mjs（1280/390）: 問題 0 件（out/render2）。
- 残存する確認済み衝突: なし。
