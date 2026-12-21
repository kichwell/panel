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


def run():
    now = _now()
    today = now.strftime("%Y-%m-%d")
    st = json.load(open(BLUE, encoding="utf-8"))
    q = load_quotes()
    d, c, hi, lo, v = load_series()
    i = ind(c, hi, lo, v)
    pa, ph, fx = q["a"], q["h"], q["fx"]

    eq = equity_of(st, pa, ph, fx)
    # 月初净值
    month = now.strftime("%Y-%m")
    if st.get("month") != month or not st.get("month_start"):
        st["month"] = month
        st["month_start"] = eq
    month_start = st.get("month_start") or eq
    month_ret = eq / month_start - 1 if month_start else 0

    # 每日净值快照
    ser = st.setdefault("eqs", [])
    if ser and ser[-1]["date"] == today:
        ser[-1]["eq"] = round(eq, 2)
    else:
        ser.append({"date": today, "eq": round(eq, 2)})

    # 连续站上/跌破 MA20 的天数（每天只更新一次；初始化时从历史收盘倒推）
    if "below" not in st or "above" not in st:
        bl, ab, _ = hist_streak(c)
        st["below"] = bl
        st["above"] = ab
    real_trading = trading(now) and quote_today(q, now)
    if real_trading and st.get("streak_day") != today:
        st["streak_day"] = today
        if i["ma20"] and pa < i["ma20"]:
            st["below"] = st.get("below", 0) + 1
            st["above"] = 0
        elif i["ma20"]:
            st["above"] = st.get("above", 0) + 1
            st["below"] = 0

    acted = None
    if real_trading and st.get("last_trade_day") != today:
        act, mood, feel = decide(st, q, i, month_ret, news_sentiment())
        if act:
            px = pa if act["mk"] == "A" else ph
            sh = act["sh"]
            fee = 0.001 if act["mk"] == "A" else 0.0016
            cny = px * sh * (fx if act["mk"] == "H" else 1)
            if act["side"] == "买":
                if cny * (1 + fee) <= st["cash"]:
                    if act["mk"] == "A":
                        ac = st["a_cost"] * st["a"] + cny
                        st["a"] += sh
                        st["a_cost"] = (ac / st["a"]) if st["a"] else 0
                    else:
                        st["h"] += sh
                        st["h_cost"] = (st["h_cost"] * (st["h"] - sh) + cny) / st["h"] if st["h"] else 0
                    st["cash"] -= cny * (1 + fee)
                    acted = {"ts": now.strftime("%Y-%m-%d %H:%M"), "date": today, "time": now.strftime("%H:%M"),
                             "mk": act["mk"], "side": "买", "sh": sh, "px": px, "why": act["why"], "mood": mood, "feel": feel}
                else:
                    acted = {"kind": "msg", "ts": now.strftime("%Y-%m-%d %H:%M"), "text": "想买但钱不够：" + act["why"]}
            else:
                held = st["a"] if act["mk"] == "A" else st["h"]
                if held >= sh:
                    if act["mk"] == "A":
                        st["a"] -= sh
                    else:
                        st["h"] -= sh
                    st["cash"] += cny * (1 - fee)
                    acted = {"ts": now.strftime("%Y-%m-%d %H:%M"), "date": today, "time": now.strftime("%H:%M"),
                             "mk": act["mk"], "side": "卖", "sh": sh, "px": px, "why": act["why"], "mood": mood, "feel": feel}
    if acted and acted.get("side"):
        st.setdefault("trades", []).append(acted)
        st["last_trade_day"] = today
        st.setdefault("notes", []).append({
            "ts": acted["ts"], "text": "【%s】%s ｜ %s ｜ 心情：%s" % (mood, acted["why"], acted["feel"], acted["mood"])})

    # 每天至少留一条手记（有动作就记动作，没动作就记盘面）
    if real_trading and st.get("last_note_day") != today:
        st["last_note_day"] = today
        if acted and acted.get("side"):
            note_txt = "我出手了：%s %s %s %d 股 @ %.2f。%s" % (
                acted["side"], "A" if acted["mk"] == "A" else "H", "股" if False else "", acted["sh"], acted["px"], acted["why"])
        else:
            note_txt = "看盘：A %.2f（%+.2f%%），H %.2f，MA20 %.2f，RSI %.0f，本月 %+.1f%%。今天按兵不动，%s。" % (
                pa, ((q.get("a_pct") or 0)), ph, i["ma20"], i["rsi"], month_ret * 100,
                "觉得还没到我心里的位置" if pa > i["ma20"] else "有点慌，但先不割在坑里")
        st.setdefault("notes", []).append({"ts": now.strftime("%Y-%m-%d %H:%M"), "text": note_txt})

    # 收盘后写日记（每天一次）
    hm = now.hour * 60 + now.minute
    if now.weekday() < 5 and hm >= 15 * 60 and quote_today(q, now) and st.get("last_journal_day") != today:
        acts = [x for x in st.get("trades", []) if x.get("date") == today]
        act_txt = "；".join("%s%s%d股@%.2f" % (a["side"], "A" if a["mk"] == "A" else "H", a["sh"], a["px"]) for a in acts) or "没有动"
        chg = (pa / (q["a_prev"] or pa) - 1) if q.get("a_prev") else 0
        hchg = (ph / (q["h_prev"] or ph) - 1) if q.get("h_prev") else 0
        j = {
            "date": today,
            "title": "第%d天" % (len(st.get("journal", [])) + 1),
            "text": "今天安克 A 收 %.2f（%+.2f%%），H 收 %.2f HKD（%+.2f%%）。" % (pa, chg * 100, ph, hchg * 100) +
                    "我的操作：%s。" % act_txt +
                    "现在手上 A %d 股、H %d 股、现金 %.0f 元，权益 %.2f 万，距 10%% 月度目标还差 %.1f 个点。" % (
                        st["a"], st["h"], st["cash"], eq / 1e4, (0.10 - month_ret) * 100) +
                    "MA20 %.2f、MA60 %.2f，收盘%s MA20 %s、%s MA60 %s。" % (
                        i["ma20"], i["ma60"], "在" if pa > i["ma20"] else "在", "上方" if pa > i["ma20"] else "下方",
                        "在" if pa > i["ma60"] else "在", "上方" if pa > i["ma60"] else "下方") +
                    "RSI %.0f。".replace("RSI", "RSI") % i["rsi"],
            "mood": "复盘",
        }
        st.setdefault("journal", []).append(j)
        st["last_journal_day"] = today

    st["fx"] = fx
    st["pulse"] = now.strftime("%Y-%m-%d %H:%M")
    st["equity"] = round(eq, 2)
    st["month_ret"] = round(month_ret, 4)
    json.dump(st, open(BLUE, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("蓝军 %s ｜ 权益 %.2f 万 ｜ 本月 %+.2f%% ｜ 动作：%s" % (
        st["pulse"], eq / 1e4, month_ret * 100, (acted or {}).get("side", "无")))


if __name__ == "__main__":
    run()
