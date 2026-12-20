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
    return {
        "ma5": sma(5), "ma10": sma(10), "ma20": sma(20), "ma60": sma(60),
        "rsi": rsi, "hi60": max(hi[-60:]) if n >= 60 else max(hi), "lo60": min(lo[-60:]) if n >= 60 else min(lo),
        "vol20": sum(v[-21:-1]) / 20 if n >= 21 else v[-1], "last_vol": v[-1],
    }


def equity_of(st: Dict, px_a: float, px_h: float, fx: float) -> float:
    return st["a"] * px_a + st["h"] * px_h * fx + st["cash"]


def _round_lot(sh: float, mk: str) -> int:
    lot = 100
    return int(sh // lot * lot)


def decide(st: Dict, q: Dict, i: Dict, month_ret: float, news_net: int) -> Tuple[Optional[Dict], str, str]:
    """蓝军的头脑。返回 (动作或 None, 理由, 心情)。"""
    pa, ph, fx = q["a"], q["h"], q["fx"]
    ma20, ma60, ma5 = i["ma20"], i["ma60"], i["ma5"]
    hi60, rsi = i["hi60"], i["rsi"]
    dist20 = pa / ma20 - 1 if ma20 else 0
    dist_hi = pa / hi60 - 1 if hi60 else 0
    volr = (q.get("a_vol") or 0) / i["vol20"] if i["vol20"] else 0
    cash_w = st["cash"] / equity_of(st, pa, ph, fx) if equity_of(st, pa, ph, fx) else 0
    idx_pct = q.get("idx_pct") or 0

    # 1) 月度达标：先把一部分利润落袋
    if month_ret >= 0.10 and st["a"] >= 200:
        return ({"mk": "A", "side": "卖", "sh": 200,
                 "why": "本月已经 +%.1f%%，超过了我给自己定的 10%% 目标。先卖掉 200 股 A，把利润落袋一部分——剩下的继续赌。" % (month_ret * 100)},
                "达标了，落袋为安", "高兴但克制")

    # 2) 跌破 MA20 且走势转弱：止损
    if dist20 < -0.02 and st["a"] >= 200 and ma20 and pa < ma20:
        return ({"mk": "A", "side": "卖", "sh": 200,
                 "why": "A 跌到了 %.2f，已经跌破 MA20（%.2f）%.1f%%。趋势可能坏了，先减 200 股防守。" % (pa, ma20, -dist20 * 100)},
                "破位了，先走一步", "心里不痛快")

    # 3) 逼近 60 日高 + 超买：止盈一部分
    if dist_hi > -0.015 and rsi > 63 and st["a"] >= 200:
        return ({"mk": "A", "side": "卖", "sh": 200,
                 "why": "A 已经逼近 60 日高点 %.2f（差 %.1f%%），RSI %.0f 也偏热。阻力位附近先卖 200 股，落一点袋。" % (hi60, -dist_hi * 100, rsi)},
                "到前高附近了，先落袋", "有点得意但不敢贪")

    # 4) 回踩 MA20 + 趋势未破 + 有现金：低吸
    if -0.005 <= dist20 <= 0.025 and ma20 and ma60 and ma20 > ma60 and st["cash"] > 80000 and st["a"] < 2200:
        return ({"mk": "A", "side": "买", "sh": 200,
                 "why": "A 回到 MA20（%.2f）附近，距离只有 %.1f%%，而且 MA20 还在 MA60 上方，趋势没坏。用现金接 200 股。" % (ma20, dist20 * 100)},
                "回踩到均线，接一点", "平静")

    # 5) 大盘大跌、持仓多：减仓避险
    if idx_pct <= -2.0 and st["a"] >= 300:
        return ({"mk": "A", "side": "卖", "sh": 200,
                 "why": "创业板指今天跌了 %.1f%%，大盘太弱了。先卖 200 股 A 降低敞口。" % idx_pct},
                "大盘不好，防御", "紧张")

    # 6) 消息面偏空：握紧
    if news_net < 0 and st["a"] >= 300:
        return ({"mk": "A", "side": "卖", "sh": 100,
                 "why": "最近的公告和新闻偏负面（净 %d 条），趁还没反映到价格上，先减 100 股。" % news_net},
                "消息不好，先撤一点", "谨慎")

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

    acted = None
    real_trading = trading(now) and quote_today(q, now)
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
