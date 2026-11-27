## 確認済み衝突: 1 件

### 1. 安全網コードが、すぐ判定できる不正パターンをタイムアウトとして返す

**(a) 成果物内の該当引用**

対象 HTML の 513〜514 行：

```python
except Exception as e:                      # 不正なパターンや型違いも親へ返す
    q.put(("error", f"{type(e).__name__}: {e}"))
```

一方、親はキューを読む前に、520 行の `p.join(seconds)` で子の終了を待つ。子が終了していなければ `TimeoutError` を送出し、エラー受信後に `ValueError` を返す経路へ進まない（520〜529 行）。

**(b) 反証の再現コマンドと実出力**

成果物から安全網コードをそのまま抽出した反証スクリプトを保存・実行したよ。

```bash
python .pi/work/explanation-r-and-d/eval/tmp-d1-c/audit-timeout-message.py
```

入力は次の不正パターンと空文字列：

```python
pattern = "(?P<" + "a" * 100000 + "->a)"
text = ""
```

実出力：

```text
Python 3.15.2
pattern_length= 100008 text= ''
direct: PatternError message_length= 100045 elapsed= 0.018
wrapped: TimeoutError 正規表現が 1.0 秒を超えた elapsed= 1.107
before q.get: child_alive= True
q.get: error message_length= 100059
after q.get: child_alive= False exitcode= 0
```

直接照合は **0.018 秒で `PatternError`** になったのに、安全網は **`TimeoutError`** を返した。追加確認では、親がキューを読む前は子が終了せず、長いエラーメッセージを受信すると正常終了した。つまり、照合の長時間化ではなく、**キューの送信完了待ちと、受信前の子プロセス終了待ちが待ち合っている**。

**(c) 該当する衝突条件**

**条件 1「挙動の不一致」**。不正パターンのエラーを親へ返すというコード内の説明に反し、長いエラーメッセージになる入力では、構文エラーをタイムアウトとして返すことを確認した。
