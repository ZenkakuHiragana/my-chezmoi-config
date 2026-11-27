ウチが確認できた衝突は **4件**だよ。

### 1. 空白を含むパターンの推奨書き換えで、受理集合が変わる

**該当引用（§6）**
> `(\w+\s?)+` → `(\w+\s)*\w+`。最も根本的な対策です。

§4では、それぞれに `^`・`$` を付けた形を比較しているが、末尾空白を受理しなくなる変更は説明されていない。

**再現コマンド**
```bash
python - <<'PY'
import re
for p in (r'^(\w+\s?)+$', r'^(\w+\s)*\w+$'):
    m = re.match(p, 'a ')
    print(p, '=>', None if m is None else m.group(0))
PY
```

**実出力**（Python 3.15.2）
```text
^(\w+\s?)+$ => a 
^(\w+\s)*\w+$ => None
```
元は末尾空白を含む `'a '` に成功し、書き換え後は失敗する。

**該当条件：3「意味破壊」**

### 2. 「意味が同じ」とする簡約で、キャプチャ結果が失われる

**該当引用**
> `a+$` は意味が同じなのに（§1）

> `(a+)+` → `a+`（§6の推奨書き換え）

受理集合は同じでも、`re` の返すキャプチャ結果は同じではなく、その変更は説明されていない。

**再現コマンド**
```bash
python - <<'PY'
import re
for p in (r'(a+)+$', r'a+$'):
    m = re.match(p, 'aaa')
    print(p, 'span=', m.span(), 'groups=', m.groups())
PY
```

**実出力**
```text
(a+)+$ span= (0, 3) groups= ('aaa',)
a+$ span= (0, 3) groups= ()
```

**該当条件：3「意味破壊」**

### 3. `match()` の説明図に、開始位置を移動する動作が混入している

**該当引用**
> `re.compile(p).match(s)` の時間を測りました。（§1）

> すべて失敗 → 開始位置をずらして同じことを繰り返す…（§2の探索図）

`Pattern.match()` は指定された開始位置だけを試し、失敗しても後続位置を探索しない。

**再現コマンド**
```bash
python - <<'PY'
import re
p = re.compile(r'(a+)+$')
print('match:', p.match('baa'))
print('search:', p.search('baa').span())
print('explicit pos=1:', p.match('baa', 1).span())
PY
```

**実出力**
```text
match: None
search: (1, 3)
explicit pos=1: (1, 3)
```

**該当条件：1「挙動の不一致」、4「内部矛盾」**

### 4. 幅390 pxで探索図が横にはみ出し、文字が切れる

**該当箇所**
```css
.tree{ ... white-space:pre }
```
§2の探索図、特に「すべて失敗 → 開始位置をずらして…」の行。

**再現コマンド**
```bash
node dot_agents/exact_skills/mechanism-textbook/scripts/check-page.mjs \
  .pi/work/python-regex-slow/index.html \
  .pi/work/explanation-r-and-d/calibration/shots-regex
```

**実出力（該当部分）**
```text
問題: 1 件
  横へのはみ出し: ページの幅 436 px が画面の幅 390 px を超える（幅 390 px・initial）
```

さらに同じコマンドへ `--height 12000` を付けて全体を撮影し、画像を直接確認した。幅390 pxでは探索図の行末が画面右端で切れている。幅1280 pxでは同じ行を表示できている。

**画像根拠：** [390 pxの探索図部分](.pi/work/explanation-r-and-d/calibration/shots-regex/390-crop-1400.png)

**該当条件：5「描画破綻」**
