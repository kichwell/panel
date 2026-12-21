"""蓝军回测：如果几个月前就按这套「脑子」入市，今天会怎样？

用法： python3 -m src.blue_backtest --start 2026-09-21
"""
import argparse
import csv
import datetime as dt
import importlib.util
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FX = 0.8553


def _rows(name):
    with open(os.path.join(ROOT, "data", "raw", name), encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


def run(start: str):
    spec = importlib.util.spec_from_file_location("blue", os.path.join(ROOT, "src", "blue.py"))
    blue = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(blue)

    A, H, IX = _rows("anker_300866_daily_qfq.csv"), _rows("anker_00668_daily_hk.csv"), _rows("cyb_399006_daily.csv")
    hmap = {r["日期"]: float(r["收盘"]) for r in H}
    imap = {r["日期"]: float(r["涨跌幅(%)"]) for r in IX}
    c = [float(r["收盘"]) for r in A]
    hi = [float(r["最高"]) for r in A]
    lo = [float(r["最低"]) for r in A]
    v = [float(r["成交量(手)"]) for r in A]
    dates = [r["日期"] for r in A]
    i0 = next(i for i, d in enumerate(dates) if d >= start)

    a, cash = 1900, 135230.0
    h0 = 8000
    eq0 = a * c[i0] + h0 * hmap[dates[i0]] * FX + cash
    month, mstart = dates[i0][:7], eq0
    below = above = 0
    flags = {"defensive": False, "locked": False}
    trades, eqs = [], []

    for i in range(i0, len(A)):
        d = dates[i]
        if d[:7] != month:
            month = d[:7]
            mstart = eqs[-1][1] if eqs else eq0
        pa = c[i]
        ph = hmap.get(d)
        if ph is None:
            continue
        if i > i0 and dates[i - 1] in hmap:
            if c[i - 1] < (sum(c[i - 20:i]) / 20 if i >= 20 else c[i - 1]):
                pass
        # 连续天数：用收盘 vs 当日 MA20（与 live 一样，MA20 不含今天的收盘）
        ma20 = sum(c[i - 19:i]) / 19 if i >= 19 else None
        # 用前一天收盘算 MA20，保持和实盘「今日价 vs 昨日MA20」一致
        ma20prev = sum(c[i - 20:i]) / 20 if i >= 20 else None
        if ma20prev:
            if c[i] < ma20prev:
                below += 1; above = 0
            else:
                above += 1; below = 0
        st = {"a": a, "cash": cash, "below": below, "above": above, "defensive": flags.get("defensive"), "locked": flags.get("locked")}
        ic = blue.ind(c[:i], hi[:i], lo[:i], v[:i])
        q = {"a": pa, "a_prev": c[i - 1], "a_vol": v[i], "h": ph, "h_prev": hmap.get(dates[i - 1]), "fx": FX,
             "idx_pct": imap.get(d, 0)}
        eq = a * pa + h0 * ph * FX + cash
        mret = eq / mstart - 1
        act, mood, feel = blue.decide(st, q, ic, mret, 0)
        flags["defensive"] = st.get("defensive")
        flags["locked"] = st.get("locked")
        if act:
            sh = act["sh"]
            px = pa if act["mk"] == "A" else ph
            cny = px * sh * (FX if act["mk"] == "H" else 1)
            fee = 0.001 if act["mk"] == "A" else 0.0016
            if act["side"] == "买" and cny * (1 + fee) <= cash:
                a += sh; cash -= cny * (1 + fee)
                trades.append((d, "买", sh, px, act["why"]))
            elif act["side"] == "卖" and a >= sh:
                a -= sh; cash += cny * (1 - fee)
                trades.append((d, "卖", sh, px, act["why"]))
        eqs.append((d, a * pa + h0 * ph * FX + cash))

    # 月度收益
    mm = {}
    for dd, ee in eqs:
        mm.setdefault(dd[:7], []).append(ee)
    print("月度：", "  ".join("%s %+.2f%%" % (k, (v[-1] / v[0] - 1) * 100) for k, v in mm.items()))
    eq1 = eqs[-1][1]
    bh0 = 1900 * c[i0] + 8000 * hmap[dates[i0]] * FX + 135230
    bh1 = 1900 * c[-1] + 8000 * hmap[dates[-1]] * FX + 135230
    print("起始 %s  权益 %.0f → %.0f  (%.2f%%)" % (start, eq0, eq1, (eq1 / eq0 - 1) * 100))
    print("同期不动（1:1 复刻持有）: %.2f%%" % ((bh1 / bh0 - 1) * 100))
    print("交易 %d 笔:" % len(trades))
    for t in trades:
        print("  %s %s %d 股 @ %.2f ｜ %s" % (t[0], t[1], t[2], t[3], t[4][:70]))
    print("最终 A %d 股，现金 %.0f" % (a, cash))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--start", default="2026-09-21")
    args = ap.parse_args()
    run(args.start)
