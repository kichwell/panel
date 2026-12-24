"""蓝军：一个会呼吸的模拟交易员。

它每个月给自己定 +10% 的目标，自己盯盘、自己决定、自己下单（纸面）、自己写日记。
它不套现成的规则表——它看趋势、看位置、看大盘、看消息，也看自己手里还剩多少钱、
这个月还差多少。偶尔它会犯错，会犹豫，会想追高又忍住。

每天 09:30-15:55 每隔几分钟被叫醒一次；收盘后写当天复盘。
"""

import csv
import datetime as dt
import json
import os
import urllib.request
from typing import Dict, List, Optional, Tuple

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BLUE = os.path.join(ROOT, "data", "blue.json")
A_CSV = os.path.join(ROOT, "data", "raw", "anker_300866_daily_qfq.csv")
IDX_CSV = os.path.join(ROOT, "data", "raw", "cyb_399006_daily.csv")
NEWS = os.path.join(ROOT, "data", "news.json")

UA = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"}
NEG = "禁售|败诉|召回|处罚|罚款|下调|亏损|减值|减持|关税|调查|侵权|坏账|终止|裁员|退市"
POS = "恢复|和解|达成协议|解禁|解除|获批|中标|回购|增持|新高|分红|增长|突破|涨价|获奖"


def _now() -> dt.datetime:
    return dt.datetime.utcnow() + dt.timedelta(hours=8)


def _get(url: str, timeout: int = 15) -> bytes:
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def load_quotes() -> Dict:
    raw = _get("https://qt.gtimg.cn/q=sz300866,hk00668,whHKDCNY,sz399006")
    text = raw.decode("gbk", "ignore")
    vals = {}
    for line in text.split(";"):
        line = line.strip()
        if "=" not in line or '"' not in line:
            continue
        key = line.split("=")[0].strip().replace("v_", "")
        vals[key] = line.split('"')[1].split("~")

    def num(v: List[str], i: int) -> Optional[float]:
        try:
            return float(v[i])
        except Exception:
            return None

    a, h, fx, ix = vals.get("sz300866", []), vals.get("hk00668", []), vals.get("whHKDCNY", []), vals.get("sz399006", [])
    return {
        "a": num(a, 3), "a_prev": num(a, 4), "a_open": num(a, 5), "a_vol": num(a, 6), "a_hi": num(a, 33), "a_lo": num(a, 34),
        "a_ts": a[30] if len(a) > 30 else "",
        "h": num(h, 3), "h_prev": num(h, 4), "h_hi": num(h, 33), "h_lo": num(h, 34), "h_ts": h[30] if len(h) > 30 else "",
        "fx": num(fx, 3),
        "idx": num(ix, 3), "idx_prev": num(ix, 4), "idx_pct": num(ix, 32),
    }


def load_series():
    rows = list(csv.DictReader(open(A_CSV, encoding="utf-8-sig")))
    d = [r["日期"] for r in rows]
    c = [float(r["收盘"]) for r in rows]
    hi = [float(r["最高"]) for r in rows]
    lo = [float(r["最低"]) for r in rows]
    v = [float(r["成交量(手)"]) for r in rows]
    return d, c, hi, lo, v


def ind(c, hi, lo, v) -> Dict:
    n = len(c)

    def sma(p):
        return sum(c[n - p:]) / p if n >= p else None

    g = l2 = 0.0
    for k in range(1, n):
        ch = c[k] - c[k - 1]
        up, dn = max(ch, 0.0), max(-ch, 0.0)
        if k <= 14:
            g += up
            l2 += dn
        else:
            g = (g * 13 + up) / 14
            l2 = (l2 * 13 + dn) / 14
    rsi = 100 - 100 / (1 + g / l2) if l2 else 100.0
    ma20_10ago = sum(c[n - 30:n - 10]) / 20 if n >= 30 else None
    ma20_up = bool(sma(20) and ma20_10ago and sma(20) > ma20_10ago)
    return {
        "ma20_up": ma20_up,
        "ma5": sma(5), "ma10": sma(10), "ma20": sma(20), "ma60": sma(60),
        "rsi": rsi, "hi60": max(hi[-60:]) if n >= 60 else max(hi), "lo60": min(lo[-60:]) if n >= 60 else min(lo),
        "vol20": sum(v[-21:-1]) / 20 if n >= 21 else v[-1], "last_vol": v[-1],
    }


def equity_of(st: Dict, px_a: float, px_h: float, fx: float) -> float:
    return st["a"] * px_a + st["h"] * px_h * fx + st["cash"]


def _round_lot(sh: float, mk: str) -> int:
    lot = 100
    return int(sh // lot * lot)


BASE_A = 1900
CUT_A = 600


def hist_streak(c: List[float]) -> Tuple[int, int, List[Optional[float]]]:
    """从历史收盘算「连续几天在 MA20 上方/下方」。"""
    n = len(c)
    ma = [sum(c[i - 19:i + 1]) / 20 if i >= 19 else None for i in range(n)]
    below = above = 0
    for i in range(n - 1, 18, -1):
        if c[i] < ma[i]:
            if above:
                break
            below += 1
        else:
            if below:
                break
            above += 1
    return below, above, ma


def _buy_to(a: int, cash: float, px: float, target: int) -> int:
    """想买到 target 股，钱不够就买到钱花光（整手）。"""
    want = target - a
    if want <= 0:
        return 0
    cost = want * px * 1.001
    if cash >= cost:
        return want
    return int(cash / (px * 1.001) // 100 * 100)


def decide(st: Dict, q: Dict, i: Dict, month_ret: float, news_net: int) -> Tuple[Optional[Dict], str, str]:
    """蓝军的头脑 v2。

    回测（2026-09-21 → 12-18）教会我两件事：
    1) 一跌破 MA20 就天天卖 200 股 = 白送手续费还越卖越低 → 改成「连 3 天收在 MA20 下方，一次砍到 600 股」；
    2) 一百两百股的手笔对 106 万的盘子来说就是挠痒 → 按仓位出手（1900 ↔ 600，一次 1300 股）。
    另外：月度 +10% 是记分牌，不是自动卖出的扳机（回测里这个扳机反而在 12 月被来回打脸）。
    """
    pa, ph, fx = q["a"], q["h"], q["fx"]
    ma20, ma60, rsi, hi60 = i["ma20"], i["ma60"], i["rsi"], i["hi60"]
    dist20 = pa / ma20 - 1 if ma20 else 0
    dist_hi = pa / hi60 - 1 if hi60 else 0
    a = st["a"]
    cash = st["cash"]
    below = st.get("below", 0)
    above = st.get("above", 0)
    defensive = bool(st.get("defensive"))
    locked = bool(st.get("locked"))

    def do_buy(target, why, mood, feel):
        sh = _buy_to(a, cash, pa, target)
        if sh <= 0:
            return None, "想买但钱不够", "观望"
        return {"mk": "A", "side": "买", "sh": sh, "why": why}, mood, feel

    # ---------- 防守模式：等它 3 天站回 MA20 才回来 ----------
    if defensive:
        if above >= 3 and a < BASE_A:
            st["defensive"] = False
            return do_buy(BASE_A,
                           "A 连着 %d 天站回 MA20（%.2f）上方了。趋势回来了，把 A 补回 %d 股。" % (above, ma20, BASE_A),
                           "趋势回来了，上", "有点犹豫，但机会不等人")
        if below >= 3 and a > CUT_A:
            return ({"mk": "A", "side": "卖", "sh": a - CUT_A,
                     "why": "还在 MA20 下面（连 %d 天了）。A 从 %d 股再砍到 %d 股。" % (below, a, CUT_A)},
                    "还没企稳，再退一步", "不甘心")
        return None, "防守中，等它站回 MA20", "观望"

    # ---------- 止盈锁定：等回踩 MA20 再买回 ----------
    if locked:
        if 0 <= dist20 <= 0.025 and i.get("ma20_up") and a < BASE_A:
            st["locked"] = False
            return do_buy(BASE_A,
                           "之前在高位止盈过。现在 A 回踩 MA20（%.2f）附近、趋势还向上——把 A 补回 %d 股。" % (ma20, BASE_A),
                           "回踩了，接回来", "平静")
        if below >= 3 and a > CUT_A:
            return ({"mk": "A", "side": "卖", "sh": a - CUT_A,
                     "why": "止盈之后连着 %d 天跌破 MA20（%.2f）。A 从 %d 股减到 %d 股。" % (below, ma20, a, CUT_A)},
                    "止盈之后还在跌，再减", "谨慎")
        return None, "已经止盈过，等回踩再说", "观望"

    # ---------- 正常模式 ----------
    if below >= 3 and a > CUT_A:
        st["defensive"] = True
        return ({"mk": "A", "side": "卖", "sh": a - CUT_A,
                 "why": "A 连着 %d 天收在 MA20（%.2f）下方了。不是一天的噪音，是趋势变了——A 从 %d 股一次砍到 %d 股，先保命。" % (below, ma20, a, CUT_A)},
                "趋势坏了，先保命", "有点难受，但不敢赌")

    if dist_hi > -0.015 and rsi > 63 and a > CUT_A:
        st["locked"] = True
        return ({"mk": "A", "side": "卖", "sh": a - CUT_A,
                 "why": "A 离 60 日高 %.2f 只差 %.1f%%，RSI %.0f 也偏热。前高是硬骨头——先卖到 %d 股，落袋为安。" % (hi60, -dist_hi * 100, rsi, CUT_A)},
                "到前高附近了，先落袋", "有点得意但不敢贪")

    if above >= 3 and a < BASE_A:
        return do_buy(BASE_A,
                       "A 连着 %d 天站上 MA20（%.2f）。趋势回来了，把 A 补回 %d 股。" % (above, ma20, BASE_A),
                       "趋势回来了，上", "有点犹豫，但机会不等人")

    if 0 <= dist20 <= 0.025 and i.get("ma20_up") and cash > 80000 and a < BASE_A:
        st.pop("defensive", None)
        return do_buy(BASE_A,
                       "A 回踩 MA20（%.2f）附近、距 %.1f%%，均线还在向上——趋势没坏。用现金补到 %d 股。" % (ma20, dist20 * 100, BASE_A),
                       "回踩到均线，接一点", "平静")

    return None, "今天没什么特别想做的，看着", "观望"


def news_sentiment() -> int:
    try:
        d = json.load(open(NEWS, encoding="utf-8"))
        items = d.get("items", [])
    except Exception:
        return 0
    net = 0
    for it in items[:8]:
        t = (it.get("title") or "") + (it.get("summary") or "")
        if any(k in t for k in POS.split("|")):
            net += 1
        elif any(k in t for k in NEG.split("|")):
            net -= 1
    return net


def quote_today(q: Dict, now: dt.datetime) -> bool:
    return str(q.get("a_ts", ""))[:8] == now.strftime("%Y%m%d")


def trading(now: dt.datetime) -> bool:
    if now.weekday() >= 5:
        return False
    hm = now.hour * 60 + now.minute
    return (570 <= hm <= 690) or (780 <= hm <= 900)


H_CSV = os.path.join(ROOT, "data", "raw", "anker_00668_daily_hk.csv")
AH_LO = -0.25   # H 比 A 便宜 25% 以上 → 全仓 H
AH_HI = -0.18   # H 的折价回到 18% 以内 → 全仓 A


def load_h_series():
    rows = list(csv.DictReader(open(H_CSV, encoding="utf-8-sig")))
    return {r["日期"]: float(r["收盘"]) for r in rows}


def ah_premium(c, dates, hmap, fx):
    """最新一个 A/H 都有收盘的交易日，H 折人民币相对 A 的溢价（负 = H 便宜）。"""
    for i in range(len(dates) - 1, -1, -1):
        dd = dates[i]
        if dd in hmap and c[i]:
            return hmap[dd] * fx / c[i] - 1
    return None


def switch_to(st, target, pa, ph, fx, prem, now):
    """按 AH 溢价把仓位整体切到 A 或 H（100 股整数倍，零钱留现金）。返回成交列表。"""
    ts = now.strftime("%Y-%m-%d %H:%M")
    today = now.strftime("%Y-%m-%d")
    out = []
    mood = "H 更便宜，换成 H" if target == "H" else "A 相对更划算，换回 A"
    feel = "折价 %.1f%%，相信它会回归" % (-prem * 100)
    if target == "H":
        if st["a"] > 0:
            sh, px = st["a"], pa
            st["cash"] += sh * px * 0.999
            st["a"] = 0
            out.append({"ts": ts, "date": today, "time": now.strftime("%H:%M"), "mk": "A", "side": "卖", "sh": sh, "px": px,
                        "why": "AH 溢价 %.1f%%（H 比 A 便宜 %.1f%%），过了 -25%% 这条线 → 清掉 A，换成 H。" % (prem * 100, -prem * 100),
                        "mood": mood, "feel": feel})
        sh = int(st["cash"] / (ph * fx * 1.0016) // 100 * 100)
        if sh > 0:
            cny = sh * ph * fx * 1.0016
            st["h_cost"] = ((st["h_cost"] * st["h"] + sh * ph) / (st["h"] + sh)) if (st["h"] + sh) else 0
            st["h"] += sh
            st["cash"] -= cny
            out.append({"ts": ts, "date": today, "time": now.strftime("%H:%M"), "mk": "H", "side": "买", "sh": sh, "px": ph,
                        "why": "H 折价 %.1f%%：把现金和 A 换过来的钱一起买入 H（%d 股 @ %.2f HKD）。" % (-prem * 100, sh, ph),
                        "mood": mood, "feel": feel})
    else:
        if st["h"] > 0:
            sh, px = st["h"], ph
            cny = sh * px * fx * 0.9984
            st["cash"] += cny
            st["h"] = 0
            out.append({"ts": ts, "date": today, "time": now.strftime("%H:%M"), "mk": "H", "side": "卖", "sh": sh, "px": px,
                        "why": "AH 溢价 %.1f%%（H 的便宜没那么多了）→ 清掉 H，换回 A。" % (prem * 100),
                        "mood": mood, "feel": feel})
        sh = int(st["cash"] / (pa * 1.001) // 100 * 100)
        if sh > 0:
            cny = sh * pa * 1.001
            st["a_cost"] = ((st["a_cost"] * st["a"] + sh * pa) / (st["a"] + sh)) if (st["a"] + sh) else 0
            st["a"] += sh
            st["cash"] -= cny
            out.append({"ts": ts, "date": today, "time": now.strftime("%H:%M"), "mk": "A", "side": "买", "sh": sh, "px": pa,
                        "why": "AH 溢价 %.1f%%：把 H 换出来的钱买入 A（%d 股 @ %.2f）。" % (prem * 100, sh, pa),
                        "mood": mood, "feel": feel})
    return out


def run():
    now = _now()
    today = now.strftime("%Y-%m-%d")
    st = json.load(open(BLUE, encoding="utf-8"))
    q = load_quotes()
    d, c, hi, lo, v = load_series()
    i = ind(c, hi, lo, v)
    pa, ph, fx = q["a"], q["h"], q["fx"]
    hmap = load_h_series()
    hm = now.hour * 60 + now.minute
    # 信号用「昨天收盘」的溢价（不偷看今天盘中）；16:05 后 HK 也收盘了，用今天的收盘。
    # 优先用行情的昨收/现价，不依赖日线 CSV 有没有及时更新。
    if hm >= 16 * 60 + 5 and q.get("a") and q.get("h"):
        prem = q["h"] * fx / q["a"] - 1
    elif q.get("a_prev") and q.get("h_prev"):
        prem = q["h_prev"] * fx / q["a_prev"] - 1
    else:
        prem = ah_premium(c, d, hmap, fx)

    eq = equity_of(st, pa, ph, fx)
    month = now.strftime("%Y-%m")
    if st.get("month") != month or not st.get("month_start"):
        st["month"] = month
        st["month_start"] = eq
    month_start = st.get("month_start") or eq
    month_ret = eq / month_start - 1 if month_start else 0

    ser = st.setdefault("eqs", [])
    if ser and ser[-1]["date"] == today:
        ser[-1]["eq"] = round(eq, 2)
    else:
        ser.append({"date": today, "eq": round(eq, 2)})

    # 行情日期必须是今天（A、H 都要）——防止港股休市（比如圣诞）时用旧价成交
    hts = str(q.get("h_ts") or "").replace("/", "-")
    h_today = hts[:10] == today
    real_trading = trading(now) and quote_today(q, now) and h_today

    # ---------- 蓝军 v3：AH 溢价轮动 ----------
    # 信号用「昨天收盘」的溢价（不偷看今天的价）：折价≥25% 全仓 H；回到 18% 以内全仓 A；中间不动。
    mode = st.get("mode")
    target = mode
    if prem is not None:
        if prem <= AH_LO:
            target = "H"
        elif prem >= AH_HI:
            target = "A"
    if target is None:
        target = "H"
    st["premium"] = round(prem, 4) if prem is not None else None

    acted_list = []
    if real_trading and mode != target and st.get("last_trade_day") != today:
        acted_list = switch_to(st, target, pa, ph, fx, prem, now)
        if acted_list:
            st["mode"] = target
            st["last_trade_day"] = today
            st.setdefault("trades", []).extend(acted_list)
            for aa in acted_list:
                st.setdefault("notes", []).append({
                    "ts": aa["ts"], "text": "【%s】%s ｜ %s" % (aa["mood"], aa["why"], aa["feel"])})

    # 每天至少留一条手记
    if real_trading and st.get("last_note_day") != today:
        st["last_note_day"] = today
        if acted_list:
            note_txt = "我出手了：" + "；".join("%s%s %d 股 @ %.2f" % (a["side"], a["mk"], a["sh"], a["px"]) for a in acted_list) + "。"
        else:
            note_txt = "看盘：A %.2f、H %.2f，AH 溢价 %.1f%%。我的仓位在 %s，信号还没到换边的时候（-25%% 换 H / -18%% 换 A）。" % (
                pa, ph, (prem or 0) * 100, st.get("mode") or "待定")
        st.setdefault("notes", []).append({"ts": now.strftime("%Y-%m-%d %H:%M"), "text": note_txt})

    # 收盘后写日记（每天一次）—— 16:05 之后，等 HK 收盘价落地再写
    if now.weekday() < 5 and hm >= 16 * 60 + 25 and quote_today(q, now) and st.get("last_journal_day") != today:
        acts = [x for x in st.get("trades", []) if x.get("date") == today]
        act_txt = "；".join("%s%s%d股@%.2f" % (a["side"], a["mk"], a["sh"], a["px"]) for a in acts) or "没有动"
        chg = (pa / (q["a_prev"] or pa) - 1) if q.get("a_prev") else 0
        hchg = (ph / (q["h_prev"] or ph) - 1) if q.get("h_prev") else 0
        st.setdefault("journal", []).append({
            "date": today,
            "title": "第%d天" % (len(st.get("journal", [])) + 1),
            "text": "今天安克 A 收 %.2f（%+.2f%%），H 收 %.2f HKD（%+.2f%%）。AH 溢价 %.1f%%。今天的操作：%s。"
                    "现在 A %d 股、H %d 股、现金 %.0f 元，权益 %.2f 万（本月 %+.2f%%）。"
                    "我现在的立场：%s。明天还是盯同一个数——溢价跌破 -25%% 去 H，回到 -18%% 回 A。" % (
                        pa, chg * 100, ph, hchg * 100, (prem or 0) * 100, act_txt,
                        st["a"], st["h"], st["cash"], eq / 1e4, month_ret * 100,
                        "全仓 H" if st.get("mode") == "H" else "全仓 A"),
            "mood": "复盘",
        })
        st["last_journal_day"] = today

    st["fx"] = fx
    st["pulse"] = now.strftime("%Y-%m-%d %H:%M")
    st["equity"] = round(eq, 2)
    st["month_ret"] = round(month_ret, 4)
    json.dump(st, open(BLUE, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("蓝军 %s ｜ 权益 %.2f 万 ｜ 本月 %+.2f%% ｜ 溢价 %+.1f%% ｜ mode %s ｜ 动作：%s" % (
        st["pulse"], eq / 1e4, month_ret * 100, (prem or 0) * 100, st.get("mode"),
        "+".join("%s%s%d" % (a["side"], a["mk"], a["sh"]) for a in acted_list) or "无"))


if __name__ == "__main__":
    run()
