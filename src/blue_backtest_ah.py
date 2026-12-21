"""蓝军 v3 回测：AH 溢价轮动（昨天收盘的溢价 → 今天收盘换边）。

规则：AH 溢价 ≤ -25% → 全仓 H；≥ -18% → 全仓 A；中间按兵不动。
用法： python3 -m src.blue_backtest_ah [--start 2026-09-21]
"""
import argparse
import csv
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FX = 0.8553
LO, HI = -0.25, -0.18


def load():
    a = {r["日期"]: float(r["收盘"]) for r in csv.DictReader(open(os.path.join(ROOT, "data/raw/anker_300866_daily_qfq.csv"), encoding="utf-8-sig"))}
    h = {r["日期"]: float(r["收盘"]) for r in csv.DictReader(open(os.path.join(ROOT, "data/raw/anker_00668_daily_hk.csv"), encoding="utf-8-sig"))}
    return a, h


def run(start: str):
    A0, H0 = load()
    all_days = sorted(set(A0) | set(H0))
    A, H, la, lh = {}, {}, None, None
    for d in all_days:
        la = A0.get(d, la); lh = H0.get(d, lh)
        A[d], H[d] = la, lh
    ds = [d for d in all_days if d >= start]
    P = {d: H[d] * FX / A[d] - 1 for d in ds}

    eq = 1900 * A[ds[0]] + 8000 * H[ds[0]] * FX + 135230
    eq0 = eq
    cur = "H" if P[ds[0]] <= LO else ("A" if P[ds[0]] >= HI else "H")
    sw = []
    for i in range(1, len(ds)):
        d, pd = ds[i], ds[i - 1]
        eq *= 1 + ((A[d] / A[pd] - 1) if cur == "A" else (H[d] / H[pd] - 1))
        p = P[pd]  # 昨天的溢价
        tgt = "H" if p <= LO else ("A" if p >= HI else cur)
        if tgt != cur:
            eq *= 0.998  # 双边费用
            sw.append((d, round(p * 100, 1), cur, tgt))
            cur = tgt
    print("起始 %s  %.0f → %.0f  %+.1f%%  （同期 A %+.1f%% / H %+.1f%%）" % (
        start, eq0, eq, (eq / eq0 - 1) * 100, (A[ds[-1]] / A[ds[0]] - 1) * 100, (H[ds[-1]] / H[ds[0]] - 1) * 100))
    for s in sw:
        print("    %s 溢价 %+.1f%%  %s → %s" % s)
    # 月度
    mm = {}
    cur = "H" if P[ds[0]] <= LO else ("A" if P[ds[0]] >= HI else "H")
    e = eq0
    for i in range(1, len(ds)):
        d, pd = ds[i], ds[i - 1]
        e *= 1 + ((A[d] / A[pd] - 1) if cur == "A" else (H[d] / H[pd] - 1))
        p = P[pd]
        tgt = "H" if p <= LO else ("A" if p >= HI else cur)
        if tgt != cur:
            e *= 0.998; cur = tgt
        mm.setdefault(d[:7], []).append(e)
    print("月度：" + " ".join("%s %+.1f%%" % (k, (v[-1] / v[0] - 1) * 100) for k, v in mm.items()))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--start", default="2026-07-02")
    run(ap.parse_args().start)
