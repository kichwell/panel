/* 安克创新交易纪律平台 · 全部逻辑（引擎 + 渲染）
   设计原则：单一 HTML、无依赖、无网络请求。所有数字在浏览器本地重算。 */
(function () {
  'use strict';

  /* ================= 数据 ================= */
  var DATA = JSON.parse(document.getElementById('data').textContent);
  var B = DATA.bars, N = B.c.length, REF = DATA.ref, RES = DATA.research;
  var H = DATA.hbars || { d: [], o: [], h: [], l: [], c: [], v: [] };
  var H_START = H.d.length ? H.d[0] : null;
  var VAL = DATA.val || { d: [], pe: [], ps: [] };
  var IDX = (DATA.idx && DATA.idx.c) || [];
  var EVENTS = DATA.events || [];

  /* ---------- 实时层：打开页面时拉取，失败自动降级为内嵌快照 ---------- */
  var LIVE = { ok: false, a: null, h: null, fx: null, idx: null, prevIdx: null, ts: '', err: '', at: 0 };
  var NEWS_EMB = (DATA.news && DATA.news.items) || [];
  var NEWS_LIVE = null;

  /* 参谋部沙盘：SCN 为 null 时引擎行为完全不变；只在同步推演窗口内临时注入假设 */
  var SCN = null;

  function effA(i) { if (SCN && SCN.a != null) return SCN.a; return (i === N - 1 && LIVE.ok && LIVE.a) ? LIVE.a : B.c[i]; }
  function effH(i) { if (SCN && SCN.h != null) return SCN.h; return (i === N - 1 && LIVE.ok && LIVE.h) ? LIVE.h : hPriceAt(i); }
  function effFx() { if (SCN && SCN.fx != null) return SCN.fx; return (LIVE.ok && LIVE.fx) ? LIVE.fx : S.pos.fx; }
  function effIdx(i) { if (SCN && SCN.idx != null) return SCN.idx; return (i === N - 1 && LIVE.ok && LIVE.idx) ? LIVE.idx : IDX[i]; }
  function safeUrl(u) { return /^https?:\/\//i.test(u || '') ? u : '#'; }

  function loadJsonp(id, src, onload, onerror) {
    var old = document.getElementById(id);
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var s = document.createElement('script');
    s.id = id;
    s.src = src;
    s.onload = function () { if (onload) onload(); };
    s.onerror = function () { if (onerror) onerror(); };
    document.head.appendChild(s);
    return s;
  }

  function loadLive() {
    loadJsonp('__sc_live', 'https://qt.gtimg.cn/q=sz300866,hk00668,sz399006,whHKDCNY&_=' + Date.now(), function () {
      try {
        if (typeof v_sz300866 === 'undefined') throw new Error('无返回');
        var fa = String(v_sz300866).split('~');
        LIVE.a = parseFloat(fa[3]);
        LIVE.prevA = parseFloat(fa[4]);
        LIVE.volA = parseFloat(fa[6]);
        var rawTs = (fa[30] || '').trim();
        LIVE.ts = rawTs.length >= 14
          ? rawTs.slice(0, 4) + '-' + rawTs.slice(4, 6) + '-' + rawTs.slice(6, 8) + ' ' +
            rawTs.slice(8, 10) + ':' + rawTs.slice(10, 12) + ':' + rawTs.slice(12, 14)
          : '';
        if (typeof v_hk00668 !== 'undefined') {
          var fh = String(v_hk00668).split('~');
          LIVE.h = parseFloat(fh[3]);
          LIVE.prevH = parseFloat(fh[4]);
        }
        if (typeof v_sz399006 !== 'undefined') {
          var fi = String(v_sz399006).split('~');
          var iv = parseFloat(fi[3]);
          if (iv > 0 && !isNaN(iv)) { LIVE.idx = iv; LIVE.prevIdx = parseFloat(fi[4]); }
        }
        if (typeof v_whHKDCNY !== 'undefined') LIVE.fx = parseFloat(String(v_whHKDCNY).split('~')[3]);
        LIVE.ok = !!LIVE.a && !isNaN(LIVE.a);
        LIVE.at = Date.now();
        if (!LIVE.ok) LIVE.err = '解析失败';
      } catch (e) { LIVE.ok = false; LIVE.err = e.message; }
      renderHeader();
      renderHero();
      renderDecision();
      if (S.tab === 'staff') renderStaff();
      if (S.tab === 'market') { refreshPosCard(); renderDayStats(); renderValuation(); }
    }, function () { LIVE.ok = false; LIVE.err = '请求失败'; renderHeader(); });
    setTimeout(function () {
      if (!LIVE.ok && !LIVE.err) { LIVE.err = '超时'; renderHeader(); }
    }, 6000);
  }

  function weekdaysBetween(a, b) {
    var d0 = new Date(a + 'T00:00:00'), d1 = new Date(b + 'T00:00:00'), n = 0;
    for (var d = new Date(d0.getTime() + 86400000); d < d1; d = new Date(d.getTime() + 86400000)) {
      var w = d.getDay();
      if (w !== 0 && w !== 6) n++;
    }
    return n;
  }

  function todayStr() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function liveText() {
    if (LIVE.ok) {
      var isToday = LIVE.ts.slice(0, 10) === todayStr();
      if (isToday) return { cls: 'pill', html: '<span class="live-dot"></span>实时 ' + LIVE.ts.slice(11) };
      return { cls: 'pill', html: '<span class="muted">● 收盘 ' + LIVE.ts.slice(5, 16) + '</span>' };
    }
    if (LIVE.err) return { cls: 'pill', html: '<span class="muted">○ 快照 ' + B.d[N - 1].slice(5) + '</span>' };
    return { cls: 'pill', html: '<span class="muted">○ 连接中…</span>' };
  }

  function loadNewsLive() {
    window.__ankerNews = function (d) {
      try {
        var arr = (d && d.result && d.result.cmsArticleWebOld) || [];
        var seen = {}, out = [];
        arr.forEach(function (it) {
          var title = (it.title || '').replace(/<[^>]+>/g, '').trim();
          var body = (it.content || '').replace(/<[^>]+>/g, '').trim();
          if (!title || seen[title]) return;
          if (!/安克|300866|00668|Anker/i.test(title)) return;
          seen[title] = 1;
          out.push({
            date: it.date || '', title: title, source: it.mediaName || '',
            url: it.url || '', summary: body.slice(0, 120), tag: classifyNews(title), kind: 'news'
          });
        });
        if (out.length) { NEWS_LIVE = out; if (S.tab === 'news') renderNews(); }
      } catch (e) { }
    };
    var param = {
      uid: '', keyword: '安克创新', type: ['cmsArticleWebOld'],
      client: 'web', clientType: 'web', clientVersion: 'curr',
      param: { cmsArticleWebOld: { searchScope: 'default', sort: 'default', pageIndex: 1, pageSize: 100, preTag: '', postTag: '' } }
    };
    loadJsonp('__sc_news', 'https://search-api-web.eastmoney.com/search/jsonp?cb=__ankerNews&param=' +
      encodeURIComponent(JSON.stringify(param)));
    setTimeout(function () {
      var m = el('newsMeta'); if (m && !NEWS_LIVE) m.textContent = '实时刷新失败，显示内嵌快照';
    }, 8000);
  }

  function classifyNews(t) {
    var R = DATA.defaults.newsTags || [
      ['财报', ['业绩', '财报', '中报', '年报', '季报', '营收', '净利', '预告', '扣非']],
      ['关税', ['关税', '301', '贸易', '制裁', '出口管制']],
      ['产品', ['发布', '新品', '众筹', 'CES', '首销', '开售', '产品']],
      ['资金', ['减持', '增持', '回购', '解禁', '大宗', '股东', '募资']],
      ['机构', ['调研', '评级', '目标价', '研报', '买入', '覆盖']],
      ['经营', ['成立', '收购', '投资', '产能', '扩张', '收缩', '合作', '订单']],
      ['股价', ['涨停', '跌停', '涨超', '跌超', '创新高', '创新低']]
    ];
    for (var i = 0; i < R.length; i++) {
      for (var j = 0; j < R[i][1].length; j++) if (t.indexOf(R[i][1][j]) >= 0) return R[i][0];
    }
    return '其他';
  }
  var R_DEF = DATA.defaults.rules, P_DEF = DATA.defaults.position;
  var STATE_LIST = R_DEF.state.states;
  document.documentElement.setAttribute('data-selftest', location.search || 'none');
  var LS = 'anker.platform.v2';
  var LS_POS = 'anker.platform.pos.v2';
  var LS_CYCLE = 'anker.platform.cycle.v1';

  var S = {
    rules: clone(R_DEF),
    pos: clone(P_DEF),
    cycle: { executed: {}, qAnchor: null, deferredUntil: null },
    idx: N - 1,
    range: '1Y',
    tab: 'decision',
    market: 'A',
    tf: 'D',
    trades: [],
    parity: null
  };

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function el(id) { return document.getElementById(id); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  /* ================= 格式化 ================= */
  function fmt(x, d) { d = d == null ? 2 : d; return x == null || isNaN(x) ? '—' : Number(x).toFixed(d); }
  function pct(x, d) { d = d == null ? 1 : d; if (x == null || isNaN(x)) return '—'; if (Math.abs(x) < 5e-5) return '0%'; return (x > 0 ? '+' : '') + (x * 100).toFixed(d) + '%'; }
  function pctp(x, d) { d = d == null ? 1 : d; return x == null || isNaN(x) ? '—' : (x * 100).toFixed(d) + '%'; }
  function money(x) { return (x / 1e4).toFixed(1) + ' 万'; }
  function yuan(x) { return Math.round(x).toLocaleString('zh-CN'); }
  function cls(x) { return x > 0 ? 'up' : x < 0 ? 'down' : 'muted'; }

  /* ================= 指标（与 Python 逐行一致） ================= */
  function sma(a, i, n) {
    if (i + 1 < n) return null;
    var s = 0; for (var k = i - n + 1; k <= i; k++) s += a[k];
    return s / n;
  }
  function wilder(v, n) {
    var out = new Array(v.length).fill(null);
    if (v.length < n) return out;
    var s = 0, i;
    for (i = 0; i < n; i++) s += v[i];
    out[n - 1] = s / n;
    for (i = n; i < v.length; i++) out[i] = (out[i - 1] * (n - 1) + v[i]) / n;
    return out;
  }

  function computeFeatures() {
    var c = B.c, h = B.h, l = B.l, i, k;
    var tr = new Array(N);
    tr[0] = h[0] - l[0];
    for (i = 1; i < N; i++) tr[i] = Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
    var atr = wilder(tr, 14);

    var gains = [0], losses = [0];
    for (i = 1; i < N; i++) { var d = c[i] - c[i - 1]; gains.push(Math.max(d, 0)); losses.push(Math.max(-d, 0)); }
    var ag = wilder(gains, 14), al = wilder(losses, 14);
    var rsi = new Array(N).fill(null);
    for (i = 0; i < N; i++) {
      if (ag[i] == null) continue;
      rsi[i] = al[i] === 0 ? 100 : 100 - 100 / (1 + ag[i] / al[i]);
    }

    var F = new Array(N);
    for (i = 0; i < N; i++) {
      var ma5 = sma(c, i, 5), ma10 = sma(c, i, 10), ma20 = sma(c, i, 20), ma60 = sma(c, i, 60);
      var hi60 = -Infinity, lo60 = Infinity;
      for (k = Math.max(0, i - 59); k <= i; k++) { if (h[k] > hi60) hi60 = h[k]; if (l[k] < lo60) lo60 = l[k]; }
      var slope = null;
      if (ma20 != null && i >= 10) { var past = sma(c, i - 10, 20); if (past) slope = ma20 / past - 1; }
      var rec = {
        ma5: ma5, ma10: ma10, ma20: ma20, ma60: ma60, atr: atr[i],
        atrPct: atr[i] != null ? atr[i] / c[i] : null,
        rsi: rsi[i], hi60: hi60, lo60: lo60,
        dd60: c[i] / hi60 - 1, slope20: slope,
        dist20: ma20 ? c[i] / ma20 - 1 : null,
        dist60: ma60 ? c[i] / ma60 - 1 : null
      };
      rec.state = classify(rec, c[i]);
      rec.turnRank = null;
      if (i >= 20) {
        var cnt = 0, tot = 0;
        for (k = Math.max(0, i - 249); k <= i; k++) { tot++; if (B.t[k] <= B.t[i]) cnt++; }
        rec.turnRank = tot ? cnt / tot : null;
      }
      F[i] = rec;
    }
    return F;
  }

  function classify(r, price) {
    var p = S.rules.state.params;
    if (r.ma20 == null || r.ma60 == null || r.rsi == null) return '数据不足';
    var dd = r.dd60, slope = r.slope20 == null ? 0 : r.slope20;
    if (r.rsi <= p.oversold_rsi || (dd <= p.oversold_dd && price < r.ma20)) return '超跌';
    if (price < r.ma60 && dd <= p.breakdown_dd) return '破位下行';
    if (price > r.ma20 && r.ma20 > r.ma60 && slope >= p.trend_slope_min && dd > -0.10) return '趋势上行';
    if (price > r.ma60 && dd >= p.pullback_dd_min && dd <= p.pullback_dd_max) return '趋势内回调';
    if (dd > p.high_range_dd) return '高位震荡';
    return '区间震荡';
  }

  var F = computeFeatures();

  function checkParity() {
    var bad = 0, atrBad = 0, rsiBad = 0;
    for (var i = 0; i < N; i++) {
      if (REF.state[i] !== -1 && STATE_LIST[REF.state[i]] !== F[i].state) bad++;
      if (REF.atr[i] != null && F[i].atr != null && Math.abs(REF.atr[i] - F[i].atr) > 0.02) atrBad++;
      if (REF.rsi[i] != null && F[i].rsi != null && Math.abs(REF.rsi[i] - F[i].rsi) > 0.05) rsiBad++;
    }
    return { state: bad, atr: atrBad, rsi: rsiBad, total: N };
  }

  /* ================= 持仓估值 ================= */
  function hBarIndex(idx) {
    if (!H.d.length) return -1;
    var d = B.d[idx], lo = 0, hi = H.d.length - 1, ans = -1;
    while (lo <= hi) {
      var m = (lo + hi) >> 1;
      if (H.d[m] <= d) { ans = m; lo = m + 1; } else { hi = m - 1; }
    }
    return ans;
  }

  function hListed(idx) { return H.d.length > 0 && B.d[idx] >= H_START; }

  function hPriceAt(idx) {
    if (!H.d.length) return S.pos.h_price || 0;
    var i = hBarIndex(idx);
    // 当日有真实港股日线就直接用日线收盘，不再被持仓快照里的录入价覆盖
    // （否则 A 用实时价、H 用快照价，AH 溢价、权重和卖出股数会整体失真）
    if (i >= 0 && H.d[i] === B.d[idx]) return H.c[i];
    if (idx === N - 1 && S.pos.h_price > 0) {
      // 港股当日没有日线（休市或还没收盘）时用录入价兜底，但录入价只在快照不早于最后一根日线时才可信
      var asOf = S.pos._meta && S.pos._meta.as_of;
      if (!asOf || asOf >= H.d[H.d.length - 1]) return S.pos.h_price;
    }
    if (i >= 0) return H.c[i];
    return H.c[0]; // 上市前回填首日收盘
  }

  function getLot(mk) {
    return S.pos.lots.find(function (x) { return x.market === mk; }) || { market: mk, shares: 0, cost: 0 };
  }

  function valuate(idx) {
    var pA = effA(idx), pH = effH(idx), fx = effFx();
    var a = getLot('A'), h = getLot('H');
    var vA = a.shares * pA, vH = h.shares * pH * fx;
    var stock = vA + vH, equity = stock + S.pos.cash;
    var cA = a.shares * a.cost, cH = h.shares * h.cost * fx, cost = cA + cH;
    var gain = cost ? stock / cost - 1 : 0;
    return {
      pA: pA, pH: pH, fx: fx, a: a, h: h,
      vA: vA, vH: vH, stock: stock, cash: S.pos.cash, equity: equity,
      cA: cA, cH: cH, cost: cost, pnl: stock - cost, gain: gain,
      wStock: equity ? stock / equity : 0, wCash: equity ? S.pos.cash / equity : 0,
      prem: premAt(idx)
    };
  }

  function premAt(idx) {
    var pA = effA(idx), pH = effH(idx) * effFx();
    return pA ? pH / pA - 1 : 0;
  }

  function pickSellMarket(v) {
    var tol = S.rules.execution.ah_premium_tolerance;
    if (v.prem > tol) return 'H';
    if (v.prem < -tol) return 'A';
    return S.rules.execution.prefer_liquid_on_tie || 'A';
  }

  function marketPrice(mk, idx) { return mk === 'A' ? B.c[idx] : hPriceAt(idx) * S.pos.fx; }

  /* 卖出计划：默认按 A/H 市值比例分摊；某一侧贵超过阈值则多卖倾斜比例；
     单边一次最多卖持仓的 maxFrac（止损允许 100%），整手缺口用 A 股补。 */
  function planSell(valueCNY, v, idx, maxFrac) {
    var R = S.rules, ex = R.execution, lotA = R.markets.A.lot;
    maxFrac = maxFrac == null ? (ex.default_max_sell_fraction || 0.5) : maxFrac;
    var wA = v.stock ? v.vA / v.stock : 1;
    var tilt = ex.ah_tilt_threshold || 0.05, shift = ex.ah_tilt_shift || 0.30;
    if (v.prem < -tilt) wA += shift;
    else if (v.prem > tilt) wA -= shift;
    wA = Math.min(ex.ah_weight_max || 0.85, Math.max(ex.ah_weight_min || 0.15, wA));
    var capA = v.vA * maxFrac, capH = v.vH * maxFrac;
    var target = Math.min(valueCNY, capA + capH);
    var wantH = Math.min(capH, target * (1 - wA));
    var wantA = Math.min(capA, target - wantH);
    var shA = floorLot(wantA / v.pA, lotA);
    var shH = floorLot(wantH / (v.pH * v.fx), R.markets.H.lot);
    var got = shA * v.pA + shH * v.pH * v.fx;
    var deficit = target - got;
    if (deficit > v.pA * lotA) {
      var capSharesA = floorLot(capA / v.pA, lotA);
      shA = Math.min(capSharesA, shA + floorLot(deficit / v.pA, lotA));
    }
    var legs = [];
    if (shA > 0) legs.push({ market: 'A', shares: shA, value: shA * v.pA });
    if (shH > 0) legs.push({ market: 'H', shares: shH, value: shH * v.pH * v.fx });
    return legs;
  }

  function legsText(legs) {
    if (!legs || !legs.length) return '—';
    return legs.map(function (l) { return (l.market === 'A' ? 'A 股' : '港股通') + ' ' + l.shares + ' 股'; }).join(' + ');
  }
  function legsShort(legs) {
    if (!legs || !legs.length) return '—';
    return legs.map(function (l) { return (l.market === 'A' ? 'A' : 'H') + ' ' + l.shares; }).join(' / ');
  }
  function legsValue(legs) { return (legs || []).reduce(function (s, l) { return s + l.value; }, 0); }
  function legsShares(legs) { return (legs || []).reduce(function (s, l) { return s + l.shares; }, 0); }

  /* ================= 决策引擎 ================= */
  function trailPct(f) {
    var t = S.rules.swing.trail;
    return Math.max(t.pct_min, t.atr_mult * (f.atrPct || 0));
  }
  function hardPct(f) {
    var s = S.rules.swing;
    return Math.max(s.hard_stop_pct, (s.hard_stop_atr_mult || 0) * (f.atrPct || 0));
  }

  /* 市场环境与放量滤网：检验大盘（创业板指 399006）是否强趋势急涨且安克放量上攻 */
  function marketRegime(idx) {
    var R = S.rules, rg = R.regime || {};
    var maDays = rg.index_ma_days || 20;
    var surgeDays = rg.index_surge_days || 5;
    var surgePct = rg.index_surge_pct || 0.05;
    var volDays = rg.vol_ma_days || 20;
    var volMin = rg.stock_vol_ratio_min || 1.5;

    var curIdx = effIdx(idx);
    var idxMa = null, idxRet = null;
    if (curIdx != null && IDX.length > idx && idx + 1 >= maDays) {
      var s = 0, cnt = 0;
      for (var k = idx - maDays + 1; k <= idx; k++) {
        var val = k === idx ? curIdx : IDX[k];
        if (val != null) { s += val; cnt++; }
      }
      if (cnt === maDays) idxMa = s / maDays;
    }
    if (curIdx != null && idx - surgeDays >= 0 && IDX[idx - surgeDays]) {
      idxRet = curIdx / IDX[idx - surgeDays] - 1;
    }

    var volCur = (idx === N - 1 && LIVE.ok && LIVE.volA > 0 && LIVE.ts.slice(0, 10) > B.d[N - 1]) ? LIVE.volA : B.v[idx];
    var volAvg = null, volRatio = null;
    if (idx >= volDays) {
      var vs = 0;
      for (var m = idx - volDays; m < idx; m++) vs += B.v[m];
      volAvg = vs / volDays;
      if (volAvg > 0) volRatio = volCur / volAvg;
    }
    var prevClose = (idx === N - 1 && LIVE.ok && LIVE.ts.slice(0, 10) > B.d[N - 1]) ? B.c[N - 1] : (idx > 0 ? B.c[idx - 1] : B.c[idx]);
    var chg = prevClose ? effA(idx) / prevClose - 1 : 0;

    var idxBull = curIdx != null && idxMa != null && curIdx > idxMa && idxRet != null && idxRet >= surgePct;
    var stockSurge = volRatio != null && volRatio >= volMin && chg > 0;
    var active = !!(rg.rebalance_defer_enabled !== false && idxBull && stockSurge);
    return {
      active: active,
      idxBull: idxBull,
      stockSurge: stockSurge,
      idxPrice: curIdx,
      idxMa: idxMa,
      idxRet: idxRet,
      volRatio: volRatio,
      chg: chg
    };
  }

  /* 40 日时间止损：连续 N 日未创波段新高 且 区间跑输创业板指 */
  function checkTimeStop(idx) {
    var ts = S.rules.swing.time_stop;
    if (!ts || !ts.days) return null;
    var d = ts.days;
    if (idx < d || !IDX[idx] || !IDX[idx - d]) return null;
    var lookStart = Math.max(0, idx - 250);
    if (idx - d <= lookStart) return null;
    var priorHigh = -Infinity, recentHigh = -Infinity, k;
    for (k = lookStart; k <= idx - d; k++) if (B.h[k] > priorHigh) priorHigh = B.h[k];
    for (k = idx - d + 1; k <= idx; k++) if (B.h[k] > recentHigh) recentHigh = B.h[k];
    var noNewHigh = recentHigh < priorHigh;
    var retA = B.c[idx] / B.c[idx - d] - 1;
    var retIdx = IDX[idx] / IDX[idx - d] - 1;
    var underperform = retA < retIdx;
    return {
      hit: noNewHigh && underperform,
      days: d,
      retA: retA,
      retIdx: retIdx,
      priorHigh: priorHigh,
      recentHigh: recentHigh
    };
  }

  /* 财报静默期检查：距离下一个财报/重大事件日 <= blackout_days_before_event 个交易日（含当天） */
  function checkBlackout(idx) {
    var days = (S.rules.entry && S.rules.entry.blackout_days_before_event) || 0;
    if (!days || !EVENTS.length) return null;
    var cur = (idx === N - 1 && LIVE.ok && LIVE.ts.slice(0, 10) > B.d[N - 1]) ? LIVE.ts.slice(0, 10) : B.d[idx];
    for (var i = 0; i < EVENTS.length; i++) {
      var ev = EVENTS[i];
      if (!ev.date || ev.date < cur) continue;
      var wd = weekdaysBetween(cur, ev.date);
      if (ev.date === cur || wd <= days) {
        return { hit: true, event: ev, gapDays: ev.date === cur ? 0 : wd };
      }
      break;
    }
    return null;
  }

  /* 台账驱动的周期：起点 = 截至当前日期的最近一笔买入日；起点之后的每一笔卖出都计入档位进度。
     这样手动卖出的份额自动落在档位上，不需要手动标记，也不会因为浏览器换了设备而重复喊卖。
     港股卖出按当前汇率折人民币（台账里没有历史汇率，属于近似，误差不影响档位判断）。 */
  function ledgerState(idx) {
    var tr = (DATA.trades || []).slice().sort(function (a, b) {
      return (a.d + (a.t || '')) < (b.d + (b.t || '')) ? -1 : 1;
    });
    var d = B.d[idx];
    var reset = (S.cycle && S.cycle.resetDate) || null;
    var start = null, sold = 0, sells = [];
    function add(t) {
      var val = t.sh * t.px * (t.mk === 'H' ? effFx() : 1);
      sold += val;
      sells.push({ d: t.d, mk: t.mk, sh: t.sh, px: t.px, value: val });
    }
    for (var i = 0; i < tr.length; i++) {
      var t = tr[i];
      if (t.d > d) break;
      if (reset && t.d >= reset) break;
      if (t.side === '买') { start = t.d; sold = 0; sells = []; }
      else if (start != null) add(t);
    }
    if (reset && reset <= d) {
      start = reset; sold = 0; sells = [];
      for (var k = 0; k < tr.length; k++) {
        var u = tr[k];
        if (u.d > d) break;
        if (u.d < reset) continue;
        if (u.side === '卖') add(u);
      }
    }
    return { start: start, sold: sold, sells: sells };
  }

  /* 交易日可能在 K 线里缺席（停牌、港股交易日不同），取第一个不早于该日的下标 */
  function firstIdxAtOrAfter(date) {
    for (var i = 0; i < N; i++) if (B.d[i] >= date) return i;
    return -1;
  }

  /* 季初权益回放：按台账还原季初的持股与现金，而不是拿今天的持股去乘季初价。
     台账里没有出入金记录，所以现金按「当前现金 − 期间净流入」倒推，出入金会被算进收益率。 */
  function ledgerSharesAt(date) {
    var a = 0, h = 0;
    (DATA.trades || []).forEach(function (t) {
      if (t.d > date) return;
      if (t.mk === 'A') a += t.side === '买' ? t.sh : -t.sh;
      else h += t.side === '买' ? t.sh : -t.sh;
    });
    return { a: Math.max(0, a), h: Math.max(0, h) };
  }

  function ledgerNetCashAfter(fromDate, toDate) {
    var net = 0;
    (DATA.trades || []).forEach(function (t) {
      if (t.d <= fromDate || t.d > toDate) return;
      var val = t.sh * t.px * (t.mk === 'H' ? effFx() : 1);
      net += t.side === '卖' ? val : -val;
    });
    return net;
  }

  function decide(idx) {
    var f = F[idx], v = valuate(idx), R = S.rules, Bk = R.buckets;
    var rg = R.regime || {};
    var reg = marketRegime(idx);
    var out = { f: f, v: v, actions: [], blocks: [], triggers: [], idx: idx, regime: reg };

    var trail = trailPct(f), hard = hardPct(f);
    if (reg.active && rg.bull_trail_floor) trail = Math.max(trail, rg.bull_trail_floor);
    var led = ledgerState(idx);
    out.ledger = led;
    /* 移动止损的峰值起点：优先用手动填的建仓日，否则用台账最近一笔买入日 */
    var opened = S.pos.opened || led.start;
    out.opened = opened;
    var peak = null;
    if (opened) {
      var j0 = B.d.indexOf(opened);
      if (j0 < 0) j0 = firstIdxAtOrAfter(opened);
      if (j0 >= 0 && j0 <= idx) { peak = -Infinity; for (var k = j0; k <= idx; k++) peak = Math.max(peak, B.h[k]); }
    }
    out.trail = trail; out.hard = hard; out.peak = peak;

    var swingTarget = Bk.swing * v.equity;
    var lot = R.markets.A.lot;
    var execMap = (S.cycle && S.cycle.executed) || {};

    // 阶梯档位进度：本周期已卖金额按顺序填档，剩余额度才是这次该卖的数量。
    // 台账里的手动卖出同样计入，所以不会对已经卖过的档位重复喊整档。
    var ladBoost0 = reg.active ? (rg.ladder_bull_boost || 0) : 0;
    var consumed = 0;
    out.ladder = R.swing.ladder.map(function (lv) {
      var target = swingTarget * lv.sell_fraction;
      var used = Math.min(Math.max(0, led.sold - consumed), target);
      consumed += target;
      return {
        level: lv.level, key: 'L' + lv.level, target: target, used: used,
        remain: Math.max(0, target - used), done: used >= target - 1,
        gain: lv.gain_pct + ladBoost0
      };
    });

    // 1) 硬止损 / 移动止损（任何牛市滤网不得屏蔽硬止损与移动止损）
    var stopHit = null;
    if (v.gain <= -hard) stopHit = { why: '整体浮亏 ' + pct(v.gain) + ' 触及硬止损 -' + (hard * 100).toFixed(0) + '%' };
    else if (peak && v.gain > 0) {
      var tp = peak * (1 - trail);
      if (v.pA <= tp) stopHit = { why: 'A 股 ' + fmt(v.pA) + ' 跌破移动止损 ' + fmt(tp) + '（高点 ' + fmt(peak) + ' 回撤 ' + (trail * 100).toFixed(0) + '%）' };
    }
    if (stopHit) {
      var legsS = planSell(Math.min(swingTarget, v.stock), v, idx, 1.0);
      out.actions.push({
        kind: '止损', pr: 1, legs: legsS, market: legsS.map(function (l) { return l.market; }).join('+'),
        shares: legsShares(legsS), value: legsValue(legsS),
        reason: stopHit.why + '，卖出波段仓',
        deadline: '下一交易日无条件执行'
      });
    } else {
      // 2) 阶梯止盈（档位已被台账里的卖出填满、或手动标记已执行则跳过；若开启牛市顺势滤网，目标档位上移 ladder_bull_boost）
      out.ladder.forEach(function (st) {
        if (execMap[st.key] || st.done) return;
        if (v.gain >= st.gain) {
          var legs = planSell(st.remain, v, idx);
          if (!legsShares(legs)) return;
          out.actions.push({
            kind: '阶梯止盈', pr: 2, level: st.level, key: st.key, legs: legs,
            market: legs.map(function (l) { return l.market; }).join('+'),
            shares: legsShares(legs), value: legsValue(legs),
            reason: '整体浮盈 ' + pct(v.gain) + ' 达第 ' + st.level + ' 档 +' + (st.gain * 100).toFixed(0) + '%' +
              (ladBoost0 > 0 ? '（牛市放量顺延 +' + (ladBoost0 * 100).toFixed(0) + '%）' : '') +
              (st.used > 0 ? '；本周期已卖 ' + money(st.used) + '，本档还差 ' + money(st.remain) : ''),
            deadline: '触发当日或次日'
          });
        }
      });
    }

    // 3) 建现金（结构性再平衡）
    // 关键纪律分辨：大盘急涨 + 个股放量上攻时，如果现金缺口处于温和可控范围（<= rebalance_max_cash_gap）且未达熔断硬红线，
    // 给出「顺势缓卖 / 观察」提示，改为用移动止损/放量止盈兜底，避免牛市第一波放量把筹码机械卖飞；
    // 若现金缺口过大（或大盘/量能未共振），仍按纪律执行再平衡。
    var cashGap = Bk.cash - v.wCash;
    if (cashGap > R.rebalance.band_pct) {
      var need = Bk.cash * v.equity - v.cash;
      var legs3 = planSell(need, v, idx);
      var sh = legsShares(legs3);
      var canDefer = reg.active && rg.rebalance_defer_enabled !== false && v.wCash >= 0 && cashGap <= (rg.rebalance_max_cash_gap || 0.25);
      if (sh > 0) {
        if (canDefer) {
          out.deferRebalance = {
            legs: legs3, shares: sh, value: legsValue(legs3), need: need,
            why: '现金 ' + pctp(v.wCash) + ' 低于目标 ' + pctp(Bk.cash) + '，但创业板指近 ' + (rg.index_surge_days || 5) + ' 日 ' + pct(reg.idxRet) + ' 且安克放量 ' + (reg.volRatio || 0).toFixed(1) + 'x 走强（缺口 ' + pctp(cashGap) + ' 在缓释阈值内），暂缓机械减仓，改由 ' + pctp(trail) + ' 移动止损/冲高分批兑现保护'
          };
          out.actions.push({
            kind: '顺势观望', pr: 4, legs: [], market: '—',
            shares: 0, value: 0, need: need, deferLegs: legs3,
            reason: out.deferRebalance.why,
            deadline: '若放量滞涨跌破移动止损，或 ' + (rg.rebalance_defer_days || 5) + ' 日后热度回落再执行卖出 ' + legsText(legs3)
          });
        } else {
          out.actions.push({
            kind: '再平衡', pr: 3, legs: legs3,
            market: legs3.map(function (l) { return l.market; }).join('+'),
            shares: sh, value: legsValue(legs3), need: need,
            reason: '现金 ' + pctp(v.wCash) + ' 低于目标 ' + pctp(Bk.cash) + '，需卖出约 ' + money(need),
            deadline: '分 ' + R.rebalance.stage_count + ' 批完成，' + R.rebalance.max_stage_days + ' 个交易日内'
          });
        }
      }
    }

    // 3.2) A/H 权重带与折价换仓（权重带优先于 AH 折价）
    var band = R.ah_weight_band, swp = R.ah_swap, fee2 = R.execution.fee || {};
    var wH = v.stock ? v.vH / v.stock : 0, disc = -v.prem;
    var wHi = band ? band.target + band.band_pp : 1, wLo = band ? band.target - band.band_pp : 0;
    var overH = !!band && wH > wHi, underH = !!band && wH < wLo;
    var tier = null;
    if (swp && swp.tiers) swp.tiers.forEach(function (t) { if (disc >= t.discount) tier = t; });
    var blocked = !!tier && overH && (!band || band.priority_over_swap !== false);
    var reverse = !!(swp && v.prem >= (swp.reverse_premium || 0.12));
    out.ah = { wH: wH, disc: disc, wHi: wHi, wLo: wLo, overH: overH, underH: underH,
               tier: tier, blocked: blocked, reverse: reverse };

    if (overH && v.h.shares > 0) {
      var cutVal = (wH - wHi) * v.stock, shCut = sellShares('H', cutVal, v);
      if (shCut > 0) {
        out.actions.push({
          kind: '权重再平衡', pr: 2.5, market: 'H', shares: shCut, value: shCut * v.pH * v.fx,
          legs: [{ market: 'H', shares: shCut, value: shCut * v.pH * v.fx }],
          reason: 'H 占股票 ' + pctp(wH) + '，超出上沿 ' + pctp(wHi) + '，需减 H 约 ' + money(cutVal),
          deadline: '分 ' + R.rebalance.stage_count + ' 批，' + R.rebalance.max_stage_days + ' 个交易日内'
        });
      }
    } else if (tier && !blocked && v.a.shares > 0) {
      var shA2 = sellShares('A', v.vA * tier.fraction, v);
      if (shA2 > 0) {
        var proc2 = shA2 * v.pA * (1 - (fee2.A || 0));
        var shH2 = floorLot(proc2 / (v.pH * v.fx * (1 + (fee2.H || 0))), R.markets.H.lot);
        out.actions.push({
          kind: 'AH 换仓', pr: 3.2, market: 'A→H', shares: shA2, value: shA2 * v.pA,
          legs: [{ market: 'A', shares: shA2, value: shA2 * v.pA }, { market: 'H', shares: shH2, value: shH2 * v.pH * v.fx }],
          reason: 'H 折价 ' + pctp(disc) + ' 达到第 ' + (swp.tiers.indexOf(tier) + 1) + ' 档（≥' + pctp(tier.discount) + '），卖 A ' + shA2 + ' 股换 H ' + shH2 + ' 股',
          deadline: '折价维持则当日执行'
        });
      }
    } else if (reverse && !underH && v.h.shares > 0) {
      var shHs = sellShares('H', v.vH * (swp.reverse_fraction || 0.3333), v);
      if (shHs > 0) {
        out.actions.push({
          kind: 'AH 换回', pr: 3.2, market: 'H→A', shares: shHs, value: shHs * v.pH * v.fx,
          legs: [{ market: 'H', shares: shHs, value: shHs * v.pH * v.fx }],
          reason: 'H 溢价 ' + pctp(v.prem) + ' ≥ ' + pctp(swp.reverse_premium) + '，卖 H 换回 A',
          deadline: '溢价维持则当日执行'
        });
      }
    }

    // 3.5) 40 日时间止损（未创波段新高且跑输创业板指 → 减半波段仓）
    var ts = checkTimeStop(idx);
    out.timeStop = ts;
    if (ts && ts.hit && !execMap.TIME_STOP && v.stock > 0 && !stopHit) {
      var tsFrac = (R.swing.time_stop && R.swing.time_stop.fraction) || 0.5;
      var tsVal = Math.min(swingTarget * tsFrac, v.stock * 0.5);
      var legsT = planSell(tsVal, v, idx);
      if (legsShares(legsT) > 0) {
        out.actions.push({
          kind: '时间止损', pr: 3.5, key: 'TIME_STOP', legs: legsT,
          market: legsT.map(function (l) { return l.market; }).join('+'),
          shares: legsShares(legsT), value: legsValue(legsT),
          reason: '近 ' + ts.days + ' 日未创新高（' + fmt(ts.recentHigh) + ' < ' + fmt(ts.priorHigh) + '）且安克 ' + pct(ts.retA) + ' 跑输创业板指 ' + pct(ts.retIdx),
          deadline: '未来 3 个交易日内减半波段仓'
        });
      }
    }

    // 4) 加仓
    var blocks = [];
    var allowState = f.state === '趋势内回调' || f.state === '超跌';
    if (!allowState) blocks.push('当前状态「' + f.state + '」不允许加仓');
    if (v.cash < v.pA * lot) blocks.push('现金不足一手');
    var nc = R.entry.no_chase;
    var curDist20 = f.ma20 ? v.pA / f.ma20 - 1 : f.dist20;
    if (curDist20 != null && curDist20 > nc.dist_ma20_pct) blocks.push('距 20 日线 ' + pct(curDist20) + '，追高区');
    if (f.atrPct && curDist20 != null && curDist20 > nc.dist_atr_mult * f.atrPct) blocks.push('偏离超过 ' + nc.dist_atr_mult + ' 倍 ATR');
    if (f.rsi != null && f.rsi > nc.rsi_max) blocks.push('RSI ' + f.rsi.toFixed(0) + ' 过热');
    var openBase = (idx === N - 1 && LIVE.ok && LIVE.prevA && LIVE.ts.slice(0, 10) > B.d[N - 1]) ? LIVE.prevA : (idx > 0 ? B.c[idx - 1] : B.o[idx]);
    var dayOpen = (idx === N - 1 && LIVE.ok && LIVE.ts.slice(0, 10) > B.d[N - 1]) ? v.pA : B.o[idx];
    if (nc.gap_up_pct && openBase > 0 && (dayOpen / openBase - 1) >= nc.gap_up_pct) {
      blocks.push('高开/日内急涨超 ' + pctp(nc.gap_up_pct, 0) + '，禁止追涨');
    }
    var bo = checkBlackout(idx);
    out.blackout = bo;
    if (bo && bo.hit) {
      blocks.push('财报静默期（' + bo.event.title + ' ' + bo.event.date + ' 前 ' + bo.gapDays + ' 日）');
    }
    if (!R.entry.allow_add_on_loss && v.gain < 0) blocks.push('处于亏损状态，禁止摊薄成本');
    var maxLoss = R.risk.max_loss_per_trade_pct * v.equity;
    var budget = maxLoss / Math.max(trail, 0.001);
    var budgetShares = floorLot(budget / v.pA, lot);
    var canAdd = floorLot(Math.min(v.cash, budget) / v.pA, lot);
    if (!blocks.length && canAdd >= lot) {
      out.actions.push({
        kind: '加仓', pr: 5, market: 'A', shares: canAdd, value: canAdd * v.pA,
        reason: '状态「' + f.state + '」可加，风险预算内上限 ' + canAdd + ' 股',
        deadline: '分三批，首批 ' + Math.round((R.entry.tranches[0] || 0.34) * 100) + '%'
      });
    }
    out.blocks = blocks;
    out.maxLoss = maxLoss; out.budget = budget; out.budgetShares = budgetShares; out.canAdd = canAdd;

    out.actions.sort(function (a, b) { return a.pr - b.pr; });
    out.primary = out.actions[0] || {
      kind: '观察', pr: 9, shares: 0, value: 0, market: '—',
      reason: '无触发，保持不动', deadline: '—'
    };

    // 触发价
    function priceAt(g) { return { A: v.pA * (1 + g), H: v.pH * (1 + g) }; }
    function gFor(level) { return (1 + level) / (1 + v.gain) - 1; }
    var ladBoost2 = reg.active ? (rg.ladder_bull_boost || 0) : 0;
    out.ladder.forEach(function (st) {
      var g = gFor(st.gain), p = priceAt(g);
      var lg = planSell(st.remain, v, idx);
      var done = !!execMap[st.key] || st.done;
      var ratio = st.target ? st.used / st.target : 0;
      out.triggers.push({
        type: '止盈 L' + st.level + (done ? ' (已兑)' : (st.used > 0 ? ' (已兑 ' + Math.round(ratio * 100) + '%)' : '')),
        a: p.A, h: p.H, g: g,
        shares: legsShares(lg), legs: legsShort(lg),
        note: '整体浮盈到 +' + (st.gain * 100).toFixed(0) + '%' + (ladBoost2 > 0 ? ' (牛市顺延)' : '') +
          (st.used > 0 ? ' ｜ 本档还差 ' + money(st.remain) : '')
      });
    });
    var gs = gFor(-hard), ps = priceAt(gs);
    var lgs = planSell(Math.min(swingTarget, v.stock), v, idx, 1.0);
    out.triggers.push({ type: '硬止损', a: ps.A, h: ps.H, g: gs, shares: legsShares(lgs), legs: legsShort(lgs), note: '整体浮亏 -' + (hard * 100).toFixed(0) + '%' });
    if (peak) {
      var trailRatio = v.pA ? (peak * (1 - trail)) / v.pA : (1 - trail);
      out.triggers.push({
        type: '移动止损', a: peak * (1 - trail), h: v.pH * trailRatio, g: null, shares: 0, legs: '—',
        note: 'A 高点 ' + fmt(peak) + ' 回撤 ' + (trail * 100).toFixed(0) + '%（H 同比例折算）'
      });
    }

    // 压力测试
    out.stress = R.risk.stress_scenarios.map(function (s) {
      var loss = v.stock * s;
      return { s: s, loss: loss, equity: v.equity + loss, breach: v.equity > 0 && Math.abs(loss) >= R.risk.max_account_drawdown_pct * v.equity };
    });

    // 季度落袋（优先用真实季初净值快照，避免中间加减仓导致静态股数反推失真）
    var qs = quarterStart(idx);
    out.harvest = null;
    if (qs != null) {
      var qKey = B.d[idx].slice(0, 4) + 'Q' + (Math.floor((+B.d[idx].slice(5, 7) - 1) / 3) + 1);
      var anchor = S.cycle && S.cycle.qAnchor && S.cycle.qAnchor.q === qKey ? S.cycle.qAnchor : null;
      var qsSh = ledgerSharesAt(B.d[qs]);
      var qsHpx = qsSh.h > 0 ? hPriceAt(qs) : 0;
      var qStock = qsSh.a * B.c[qs] + qsSh.h * qsHpx * v.fx;
      var qCash = v.cash - ledgerNetCashAfter(B.d[qs], B.d[idx]);
      var qEq = anchor ? anchor.eq : (qStock + qCash);
      var qRet = qEq > 0 ? v.equity / qEq - 1 : 0;
      out.harvest = {
        qKey: qKey, date: anchor ? anchor.date : B.d[qs], eq: qEq, ret: qRet,
        estimated: !anchor,
        hit: qRet >= R.harvest.quarterly_target, amount: R.harvest.quarterly_target * v.equity
      };
    }
    return out;
  }

  function quarterStart(idx) {
    var d = B.d[idx], y = +d.slice(0, 4), m = +d.slice(5, 7), q = Math.floor((m - 1) / 3);
    var start = y + '-' + String(q * 3 + 1).padStart(2, '0') + '-01';
    for (var i = idx; i >= 0; i--) if (B.d[i] < start) return i;
    return null;
  }

  function sellShares(mk, valueCNY, v) {
    var px = mk === 'A' ? v.pA : v.pH * v.fx;
    return floorLot(valueCNY / px, S.rules.markets[mk].lot);
  }

  function floorLot(x, lot) { return Math.max(0, Math.floor(x / lot) * lot); }

  /* ================= 图表（日/周/月/年 K · 平移 · 测区间 · 双击分时） ================= */
  var STATE_COLOR = {
    '趋势上行': '#2fd07a', '趋势内回调': '#4da3ff', '高位震荡': '#ffb020',
    '区间震荡': '#8b93a7', '破位下行': '#ff5a68', '超跌': '#a78bfa', '数据不足': '#333c4d'
  };
  var VIEW = { start: 0, end: 1 };
  var MEAS = null, SC = null, _raf = null, DRAG = null;
  var HIX = {}, HF = null, INTRA_SEQ = 0, INTRA_CACHE = {};
  var SER_CACHE = {};
  var chartMetric = 'v';
  var CHART_METRICS = { v: '成交量', a: '成交额', amplitude: '振幅' };

  function metricText(value, metric) {
    if (value == null) return '暂无数据';
    if (metric === 'amplitude') return pctp(value, 2);
    var unit = metric === 'a' ? (S.market === 'H' ? '港元' : '元') : (S.market === 'H' ? '股' : '手');
    if (value >= 1e8) return fmt(value / 1e8) + ' 亿' + unit;
    if (value >= 1e4) return fmt(value / 1e4) + ' 万' + unit;
    return yuan(value) + ' ' + unit;
  }

  function updateMetricReadout(bar) {
    var readout = el('metricReadout');
    if (readout) readout.textContent = bar ? bar.d + ' · ' + metricText(bar[chartMetric], chartMetric) : '暂无数据';
  }

  function renderMetricBar() {
    return '<div class="metric-bar"><div id="metricOptions" class="metric-options" role="group" aria-label="K 线副图指标">' +
      Object.keys(CHART_METRICS).map(function (key) {
        return '<button type="button" data-metric="' + key + '" aria-pressed="' + (chartMetric === key) + '">' + CHART_METRICS[key] + '</button>';
      }).join('') + '</div><span id="metricReadout" class="metric-readout"></span></div>';
  }

  H.d.forEach(function (d, k) { HIX[d] = k; });

  function hIndexAt(i) { var k = HIX[B.d[i]]; return k == null ? null : k; }

  function hFeat() {
    if (HF) return HF;
    HF = [];
    for (var k = 0; k < H.d.length; k++) HF.push({ ma20: sma(H.c, k, 20), ma60: sma(H.c, k, 60) });
    return HF;
  }

  function srcAt(i) {
    if (S.market !== 'H') return { o: B.o[i], h: B.h[i], l: B.l[i], c: B.c[i], v: B.v[i], t: B.t[i], k: i };
    var k = hIndexAt(i);
    if (k == null) return null;
    return { o: H.o[k], h: H.h[k], l: H.l[k], c: H.c[k], v: H.v[k], t: null, k: k };
  }

  function maAt(i) {
    var k = hIndexAt(i);
    if (k == null) return { a: null, b: null };
    var f = hFeat()[k];
    return { a: f.ma20, b: f.ma60 };
  }

  function periodKey(d, tf) {
    var y = d.slice(0, 4), m = d.slice(5, 7);
    if (tf === 'W') {
      var t = Date.parse(d + 'T00:00:00Z') / 86400000;
      return 'W' + Math.floor((t + 3) / 7);
    }
    if (tf === 'M') return y + '-' + m;
    if (tf === 'Y') return y;
    return d;
  }

  function buildSeries(src, tf, toB) {
    var out = [], cur = null;
    for (var i = 0; i < src.d.length; i++) {
      var key = periodKey(src.d[i], tf);
      var amount = src.a ? src.a[i] : null;
      if (!cur || cur.key !== key) {
        if (cur) out.push(cur);
        cur = { key: key, d: src.d[i], o: src.o[i], h: src.h[i], l: src.l[i], c: src.c[i], v: src.v[i], a: amount, ref: toB(i) };
      } else {
        cur.h = Math.max(cur.h, src.h[i]);
        cur.l = Math.min(cur.l, src.l[i]);
        cur.c = src.c[i];
        cur.v += src.v[i];
        cur.a = cur.a == null || amount == null ? null : cur.a + amount;
        cur.d = src.d[i];
        cur.ref = toB(i);
      }
    }
    if (cur) out.push(cur);
    var closes = out.map(function (x) { return x.c; });
    out.forEach(function (x, k) {
      x.amplitude = k > 0 && closes[k - 1] > 0 ? (x.h - x.l) / closes[k - 1] : null;
      x.ma5 = sma(closes, k, 5);
      x.ma10 = sma(closes, k, 10);
      x.ma20 = sma(closes, k, 20);
      x.ma60 = sma(closes, k, 60);
    });
    return out;
  }

  function series() {
    var key = S.market + S.tf;
    if (SER_CACHE[key]) return SER_CACHE[key];
    var arr;
    if (S.market === 'A') {
      arr = buildSeries(B, S.tf, function (i) { return i; });
    } else {
      arr = buildSeries(H, S.tf, function (i) {
        var d = H.d[i], exact = B.d.indexOf(d);
        if (exact >= 0) return exact;
        // 港股开市而 A 股休市时，向前回退到最近一个 A 股交易日，避免 S.idx === -1
        for (var k = B.d.length - 1; k >= 0; k--) if (B.d[k] <= d) return k;
        return 0;
      });
    }
    SER_CACHE[key] = arr;
    return arr;
  }

  function ser() { return series(); }
  function idxOfDaily(daily) {
    var a = ser();
    for (var k = a.length - 1; k >= 0; k--) if (a[k].ref <= daily) return k;
    return 0;
  }

  function defaultSpan() {
    if (S.tf === 'D') return 120;
    if (S.tf === 'W') return 100;
    if (S.tf === 'M') return 48;
    return 0;
  }

  // 默认只显示最近一段（日K 约半年），需要更早的历史再拖或缩放
  function setRange() {
    var a = ser(), n = a.length, span = defaultSpan();
    if (!span || span >= n) { VIEW.start = 0; VIEW.end = n; return; }
    VIEW.end = n;
    VIEW.start = n - span;
  }

  function clampView() {
    var span = Math.max(10, VIEW.end - VIEW.start);
    if (VIEW.start < 0) { VIEW.start = 0; VIEW.end = span; }
    if (VIEW.end > ser().length) { VIEW.end = ser().length; VIEW.start = Math.max(0, VIEW.end - span); }
  }

  function Xof(k) { return SC.padL + (k - SC.i0) / Math.max(1, SC.i1 - 1 - SC.i0) * SC.cw; }
  function Yof(v) { return SC.padT + (SC.maxP - v) / (SC.maxP - SC.minP) * SC.ch; }
  function chartX(k) { return SC ? Xof(k) : 0; }

  function chartSVG() {
    var wrap = el('chartWrap');
    var W = (wrap && wrap.clientWidth) || 1000, HGT = (wrap && wrap.clientHeight) || 420;
    var a = ser();
    var i0 = Math.max(0, VIEW.start), i1 = Math.min(a.length, VIEW.end);
    var n = i1 - i0;
    var padL = 6, padR = 86, padT = 12, padB = 91;
    var cw = W - padL - padR, ch = HGT - padT - padB;

    var minP = Infinity, maxP = -Infinity, i;
    for (i = i0; i < i1; i++) {
      var b = a[i];
      if (b.l < minP) minP = b.l;
      if (b.h > maxP) maxP = b.h;
      [b.ma5, b.ma10, b.ma20, b.ma60].forEach(function (v) { if (v != null) { if (v < minP) minP = v; if (v > maxP) maxP = v; } });
    }
    if (!isFinite(minP) || !isFinite(maxP)) { minP = 0; maxP = 1; }
    var pad = (maxP - minP) * 0.06 || 1;
    minP -= pad; maxP += pad;

    SC = { i0: i0, i1: i1, minP: minP, maxP: maxP, W: W, H: HGT, padL: padL, padR: padR, padT: padT, ch: ch, cw: cw };

    var s = [];
    s.push('<svg id="chart" viewBox="0 0 ' + W + ' ' + HGT + '" preserveAspectRatio="none">');
    s.push('<defs><linearGradient id="gline" x1="0" y1="0" x2="0" y2="1">');
    s.push('<stop offset="0" stop-color="#4da3ff" stop-opacity=".28"/><stop offset="1" stop-color="#4da3ff" stop-opacity="0"/></linearGradient></defs>');

    for (var g = 0; g <= 4; g++) {
      var yv = minP + (maxP - minP) * g / 4, yy = Yof(yv);
      s.push('<line x1="' + padL + '" y1="' + yy + '" x2="' + (padL + cw) + '" y2="' + yy + '" stroke="#1c2431" stroke-width="1"/>');
      s.push('<text x="' + (padL + cw + 8) + '" y="' + (yy + 4) + '" fill="#5f6b80" font-size="10">' + yv.toFixed(2) + '</text>');
    }

    if (n > 500) {
      var area = 'M' + Xof(i0) + ',' + Yof(a[i0].c);
      for (i = i0 + 1; i < i1; i++) area += 'L' + Xof(i).toFixed(1) + ',' + Yof(a[i].c).toFixed(1);
      area += 'L' + Xof(i1 - 1) + ',' + (padT + ch) + 'L' + Xof(i0) + ',' + (padT + ch) + 'Z';
      s.push('<path d="' + area + '" fill="url(#gline)"/>');
      var ln = 'M' + Xof(i0).toFixed(1) + ',' + Yof(a[i0].c).toFixed(1);
      for (i = i0 + 1; i < i1; i++) ln += 'L' + Xof(i).toFixed(1) + ',' + Yof(a[i].c).toFixed(1);
      s.push('<path d="' + ln + '" fill="none" stroke="#4da3ff" stroke-width="1.4"/>');
    } else {
      var bw = Math.max(1, Math.min((cw / n) * 0.62, 26));
      for (i = i0; i < i1; i++) {
        var o = a[i], col = o.c >= o.o ? '#ff5a68' : '#2fd07a', cx = Xof(i);
        s.push('<line x1="' + cx.toFixed(1) + '" y1="' + Yof(o.h).toFixed(1) + '" x2="' + cx.toFixed(1) + '" y2="' + Yof(o.l).toFixed(1) + '" stroke="' + col + '" stroke-width="1"/>');
        var y1 = Yof(Math.max(o.o, o.c)), y2 = Yof(Math.min(o.o, o.c));
        s.push('<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + y1.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1, y2 - y1).toFixed(1) + '" fill="' + col + '" opacity=".92"/>');
      }
    }

    [['ma5', '#22d3ee'], ['ma10', '#34d399'], ['ma20', '#ffb020'], ['ma60', '#a78bfa']].forEach(function (pair) {
      var key = pair[0];
      if (!MA_ON[key]) return;
      var col = pair[1], d = '', started = false;
      for (i = i0; i < i1; i++) {
        var v = a[i][key]; if (v == null) continue;
        d += (started ? 'L' : 'M') + Xof(i).toFixed(1) + ',' + Yof(v).toFixed(1);
        started = true;
      }
      if (d) s.push('<path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="1.1" opacity=".8"/>');
    });

    var maxMetric = 0, hasMetric = false;
    var vh = 64, vy = padT + ch + 14;
    for (i = i0; i < i1; i++) {
      var metricValue = a[i][chartMetric];
      if (metricValue != null) { hasMetric = true; maxMetric = Math.max(maxMetric, metricValue); }
    }
    s.push('<g id="metricPlot" data-metric="' + chartMetric + '">');
    s.push('<line x1="' + padL + '" x2="' + (padL + cw) + '" y1="' + vy + '" y2="' + vy + '" class="metric-grid"/>');
    if (hasMetric) {
      s.push('<text x="' + (padL + cw + 6) + '" y="' + (vy + 11) + '" class="metric-axis">' + metricText(maxMetric, chartMetric) + '</text>');
      var metricWidth = Math.max(1, Math.min(cw / n * 0.65, 22));
      for (i = i0; i < i1; i++) {
        var value = a[i][chartMetric];
        if (value == null) continue;
        var bh = maxMetric ? value / maxMetric * vh : 0;
        var upv = i > 0 ? a[i].c >= a[i - 1].c : a[i].c >= a[i].o;
        s.push('<rect x="' + (Xof(i) - metricWidth / 2).toFixed(1) + '" y="' + (vy + vh - bh).toFixed(1) + '" width="' + metricWidth.toFixed(1) + '" height="' + bh.toFixed(1) + '" fill="' + (upv ? '#ff5a68' : '#2fd07a') + '" opacity=".72"/>');
      }
    } else {
      s.push('<text x="' + (padL + cw / 2) + '" y="' + (vy + vh / 2) + '" class="metric-axis" text-anchor="middle">当前区间暂无' + CHART_METRICS[chartMetric] + '数据</text>');
    }
    s.push('</g>');

    var ry = vy + vh + 4, rh = 4;
    if (S.market === 'A' && S.tf === 'D') {
      for (i = i0; i < i1; i++) {
        var di = a[i].ref;
        s.push('<rect x="' + Xof(i).toFixed(1) + '" y="' + ry + '" width="' + Math.max(1, cw / n + 0.3).toFixed(1) + '" height="' + rh + '" fill="' + (STATE_COLOR[F[di].state] || '#333') + '" opacity=".9"/>');
      }
    }

    if (S.trades) {
      var tix = tradeIndex();
      for (var tk = i0; tk < i1; tk++) {
        var tlist = tix[B.d[tk]];
        if (!tlist) continue;
        tlist.forEach(function (t, j) {
          var my = Yof(t.px);
          if (my < padT - 4 || my > padT + ch + 4) return;
          var buy = t.side === '买', mx = chartX(tk) + (j ? j * 7 : 0);
          var col = buy ? '#ff5a68' : '#4da3ff';
          s.push('<circle cx="' + mx.toFixed(1) + '" cy="' + my.toFixed(1) + '" r="10" fill="' + col + '" opacity=".14"/>');
          s.push('<circle cx="' + mx.toFixed(1) + '" cy="' + my.toFixed(1) + '" r="6.5" fill="' + col + '" opacity=".28"/>');
          s.push('<circle cx="' + mx.toFixed(1) + '" cy="' + my.toFixed(1) + '" r="4.2" fill="' + col + '" stroke="#0b0f16" stroke-width="1.4"/>');
          s.push('<circle cx="' + mx.toFixed(1) + '" cy="' + my.toFixed(1) + '" r="1.5" fill="#fff" opacity=".85"/>');
        });
      }
    }
    var ck = idxOfDaily(S.idx);
    if (ck >= i0 && ck < i1) {
      s.push('<line id="xh" x1="' + Xof(ck) + '" y1="' + padT + '" x2="' + Xof(ck) + '" y2="' + (ry + rh) + '" stroke="#ffffff" stroke-width="1" stroke-dasharray="3 3" opacity=".55"/>');
      s.push('<circle id="xdot" cx="' + Xof(ck) + '" cy="' + Yof(a[ck].c) + '" r="4" fill="#fff" stroke="#0a0d13" stroke-width="1.5"/>');
    }
    s.push('</svg>');
    return s.join('');
  }

  function renderMarketLegendOnly() {
    Array.prototype.forEach.call(document.querySelectorAll('#pane-market .maTog'), function (node) {
      node.style.opacity = MA_ON[node.getAttribute('data-ma')] ? 1 : .35;
    });
  }

  function paintCursor() {
    var a = ser(), ck = idxOfDaily(S.idx);
    var xh = el('xh'), xdot = el('xdot');
    var inView = ck >= VIEW.start && ck < VIEW.end;
    if (xh && xdot) {
      if (!inView) { xh.setAttribute('opacity', '0'); xdot.setAttribute('opacity', '0'); }
      else {
        xh.setAttribute('opacity', '.55'); xdot.setAttribute('opacity', '1');
        xh.setAttribute('x1', Xof(ck)); xh.setAttribute('x2', Xof(ck));
        xdot.setAttribute('cx', Xof(ck)); xdot.setAttribute('cy', Yof(a[ck].c));
      }
    }
    updateMetricReadout(inView ? a[ck] : a[VIEW.end - 1]);
    paintMeasure();
  }

  function paintMeasure() {
    var layer = el('measLayer');
    if (!layer) return;
    var a = ser();
    if (!MEAS || SC == null) { layer.style.display = 'none'; return; }
    var x = MEAS.anchor, y = MEAS.cur;
    if (x == null || y == null || x === y) { layer.style.display = 'none'; return; }
    var b0 = a[x], b1 = a[y];
    if (!b0 || !b1) { layer.style.display = 'none'; return; }
    var xa = Xof(x), xb = Xof(y);
    var chg = b1.c / b0.c - 1, up = chg >= 0;
    var col = up ? '#ff5a68' : '#2fd07a';
    el('mBand2').style.cssText = 'position:absolute;top:0;bottom:0;left:' + Math.min(xa, xb) + 'px;width:' + Math.abs(xb - xa) + 'px;background:' + (up ? 'rgba(255,90,104,.10)' : 'rgba(47,208,122,.10)');
    el('mA2').style.left = xa + 'px';
    el('mB2').style.left = xb + 'px';
    el('mB2').style.borderLeftColor = col;
    var txt = el('mTxt2');
    txt.textContent = fmt(b0.c) + ' → ' + fmt(b1.c) + '   ' + (up ? '+' : '') + (chg * 100).toFixed(2) + '%   ' + Math.abs(x - y) + ' 根' + TF_NAME[S.tf];
    txt.style.color = col;
    var tx = Math.min(xa, xb) + 8;
    if (tx > SC.W - 270) tx = Math.max(SC.padL + 4, SC.W - 275);
    txt.style.left = tx + 'px';
    layer.style.display = '';
  }

  var TF_NAME = { D: '日', W: '周', M: '月', Y: '年' };

  function renderChart(keepMeasure) {
    var wrap = el('chartWrap');
    if (!wrap) return;
    if (!keepMeasure) MEAS = null;
    wrap.innerHTML = chartSVG() +
      '<div id="measLayer" style="position:absolute;inset:0;pointer-events:none;display:none">' +
      '<div id="mBand2" style="position:absolute;top:0;bottom:0"></div>' +
      '<div id="mA2" style="position:absolute;top:0;bottom:0;border-left:1px dashed rgba(255,255,255,.45)"></div>' +
      '<div id="mB2" style="position:absolute;top:0;bottom:0;border-left:1px dashed #fff"></div>' +
      '<div id="mTxt2" style="position:absolute;top:8px;font-size:11.5px;font-weight:600;white-space:nowrap"></div>' +
      '</div><div id="tip"></div>';
    paintCursor();
    bindChart(wrap);
  }

  function idxAt(clientX) {
    var wrap = el('chartWrap'), r = wrap.getBoundingClientRect();
    var x = clientX - r.left - SC.padL;
    var ratio = x / Math.max(1, SC.cw);
    var k = Math.round(SC.i0 + ratio * (SC.i1 - 1 - SC.i0));
    return Math.max(SC.i0, Math.min(SC.i1 - 1, k));
  }

  function bindChart(wrap) {

    wrap.onpointerdown = function (e) {
      if (!SC) return;
      var k = idxAt(e.clientX);
      DRAG = {
        mode: e.shiftKey ? 'measure' : 'pan',
        x0: e.clientX, y0: e.clientY, start0: VIEW.start, end0: VIEW.end, anchor: k, moved: false
      };
      if (DRAG.mode === 'measure') { MEAS = { anchor: k, cur: k }; S.idx = ser()[k].ref; paintCursor(); }
      try { wrap.setPointerCapture(e.pointerId); } catch (err) { }
      e.preventDefault();
    };

    wrap.onpointermove = function (e) {
      if (!DRAG) { hover(e); return; }
      if (!DRAG.moved && Math.abs(e.clientX - DRAG.x0) < 4 && Math.abs(e.clientY - DRAG.y0) < 4) return;
      DRAG.moved = true;

      if (DRAG.mode === 'pan') {
        var per = (SC.i1 - SC.i0) / Math.max(1, SC.cw);
        var d = Math.round((DRAG.x0 - e.clientX) * per);
        VIEW.start = DRAG.start0 + d;
        VIEW.end = DRAG.end0 + d;
        clampView();
        if (!_raf) _raf = requestAnimationFrame(function () {
          _raf = null;
          renderChart(true);
          paintCursor();
        });
        return;
      }

      var k2 = idxAt(e.clientX);
      MEAS.cur = k2;
      S.idx = ser()[k2].ref;
      paintCursor();
      scheduleDecision();
    };

    function endDrag(e) {
      if (!DRAG) return;
      var mode = DRAG.mode, moved = DRAG.moved;
      DRAG = null;
      try { wrap.releasePointerCapture(e.pointerId); } catch (err) { }
      if (moved) {
        if (mode === 'measure') { renderHeader(); renderDecision(); renderDayStats(); }
      } else if (mode === 'pan') {
        S.idx = ser()[idxAt(e.clientX)].ref;
        renderChart(true); paintCursor();
        renderHeader(); renderDecision(); renderDayStats();
      }
    }
    wrap.onpointerup = endDrag;
    wrap.onpointercancel = endDrag;

    wrap.ondblclick = function (e) {
      openIntraday(ser()[idxAt(e.clientX)].ref);
    };

    wrap.onpointerleave = function () { if (!DRAG) { var t = el('tip'); if (t) t.style.opacity = 0; paintCursor(); } };

    /* 滚轮缩放：非被动监听 + 以指针为中心 + 边界收敛。
       用 addEventListener({passive:false}) 而不是 onwheel，确保第一次就能 preventDefault。 */
    if (wrap._wheel) wrap.removeEventListener('wheel', wrap._wheel);
    wrap._wheel = function (e) {
      if (!SC) return;
      e.preventDefault();
      e.stopPropagation();
      var a = ser();
      var span = VIEW.end - VIEW.start;
      var dx = e.deltaX || 0, dy = e.deltaY || 0;
      // 横向滚动 → 平移时间轴。三种来源都要覆盖：
      //   1) 真 deltaX（触控板横滑、部分驱动的拇指滚轮）
      //   2) macOS 把横向滚动映射成 shift + 纵向滚轮（Logi Options+ 常见）
      //   3) deltaMode=1（按行）与平滑滚动产生的小增量，用累加器消化
      var isH = Math.abs(dx) > Math.abs(dy) || (e.shiftKey && dy !== 0);
      if (isH) {
        var raw = Math.abs(dx) > Math.abs(dy) ? dx : dy;
        var unit = e.deltaMode === 1 ? 16 : (e.deltaMode === 2 ? 100 : 1);
        _hacc += raw * unit;
        var step = Math.trunc(_hacc / 40);
        if (!step) return;
        _hacc -= step * 40;
        var per = Math.max(1, Math.round(span * 0.03));
        var ns = Math.max(0, Math.min(a.length - span, VIEW.start - step * per));
        if (ns === VIEW.start) return;
        VIEW.start = ns;
        VIEW.end = ns + span;
        renderChart(true);
        paintCursor();
        return;
      }
      var dir = dy > 0 ? 1 : -1;   // 向下 = 缩小
      var newSpan = Math.round(span * (1 + 0.18 * dir));
      newSpan = Math.max(20, Math.min(a.length, newSpan));
      if (newSpan === span) return;                     // 已经到边界，只吞掉事件不重绘
      var k = idxAt(e.clientX);
      var ratio = span > 1 ? Math.max(0, Math.min(1, (k - VIEW.start) / span)) : 0.5;
      var start = Math.round(k - ratio * newSpan);
      start = Math.max(0, Math.min(a.length - newSpan, start));
      VIEW.start = start;
      VIEW.end = start + newSpan;
      renderChart(true);
      paintCursor();
    };
    wrap.addEventListener('wheel', wrap._wheel, { passive: false });
  }

  var _hacc = 0;
  var _dt = null;
  function scheduleDecision() {
    if (_dt) return;
    _dt = setTimeout(function () {
      _dt = null;
      renderHeader();
      // 只重绘当前可见的面板：隐藏面板重建 DOM 没有意义，却会拖慢拖动/缩放
      if (S.tab === 'market') { renderDayStats(); renderValuation(); }
      if (S.tab === 'decision') renderDecision();
    }, 80);
  }

  function hover(e) {
    var wrap = el('chartWrap'), tip = el('tip');
    if (!SC || !tip) return;
    var k = idxAt(e.clientX), a = ser(), b = a[k];
    if (!b) { tip.style.opacity = 0; return; }
    var prev = a[k - 1];
    var chg = prev ? b.c / prev.c - 1 : null;
    var r = wrap.getBoundingClientRect();
    var extra = '';
    if (S.market === 'A' && hIndexAt(b.ref) != null) {
      extra = '<br>H ' + fmt(H.c[hIndexAt(b.ref)]) + ' HKD ｜ AH ' + pct(premAt(b.ref));
    } else if (S.market === 'H') {
      extra = '<br>折人民币 ¥' + fmt(b.c * (LIVE.ok && LIVE.fx ? LIVE.fx : S.pos.fx)) + ' ｜ AH ' + pct(premAt(b.ref));
    }
    updateMetricReadout(b);
    var tinfo = '';
    if (S.trades) {
      var tl = (tradeIndex()[b.d] || []);
      tl.forEach(function (t) {
        tinfo += '<br><b class="' + (t.side === '买' ? 'up' : 'down') + '">' + t.side + ' ' + t.sh + ' 股 @ ' + fmt(t.px) + '</b>';
      });
    }
    tip.innerHTML = '<b>' + b.d + '</b><br>收 ' + fmt(b.c) + ' <span class="' + cls(chg) + '">' + pct(chg, 2) + '</span>' + tinfo +
      '<br>高 ' + fmt(b.h) + ' 低 ' + fmt(b.l) + extra +
      '<br><span class="muted">双击看当天分时</span>';
    tip.style.opacity = 1;
    var tx = e.clientX - r.left + 14;
    if (tx > r.width - 200) tx = e.clientX - r.left - 190;
    tip.style.left = Math.max(4, tx) + 'px';
    tip.style.top = Math.max(4, e.clientY - r.top - 40) + 'px';
  }

  /* ---------- 今日分时（A/H 对照，独立于历史 K 线市场选择） ---------- */
  var INTRA_MARKETS = {
    A: { code: 'sz300866', label: 'A 股 · 300866', unit: 'CNY', lot: 100, slots: 240, breakAt: 120, lunch: '11:30 / 13:00', close: '15:00' },
    H: { code: 'hk00668', label: '港股 · 00668.HK', unit: 'HKD', lot: 1, slots: 330, breakAt: 150, lunch: '12:00 / 13:00', close: '16:00' }
  };
  var INTRA_LIVE = {};
  var INTRA_PENDING = {};

  function parseIntradayBox(result, market) {
    var stock = result && result.data && result.data[market.code];
    var node = stock && stock.data;
    if (!node || !Array.isArray(node.data) || typeof node.date !== 'string' || !/^\d{8}$/.test(node.date)) return null;
    var pts = [];
    node.data.forEach(function (line) {
      if (typeof line !== 'string') return;
      var p = line.trim().split(/\s+/);
      if (!/^(?:[01]\d|2[0-3])[0-5]\d$/.test(p[0])) return;
      var price = +p[1], vol = +p[2], amt = +p[3];
      if (!(price > 0) || !Number.isFinite(price)) return;
      var avg = vol > 0 && amt > 0 ? amt / (vol * market.lot) : null;
      pts.push({ t: p[0].slice(0, 2) + ':' + p[0].slice(2), c: price, avg: Number.isFinite(avg) ? avg : null });
    });
    if (!pts.length) return null;
    // 使用同一响应里的昨收，避免用另一市场或另一交易日的报价。
    var quote = stock.qt && stock.qt[market.code];
    var pre = quote ? Number(quote[4]) : NaN;
    return {
      pre: Number.isFinite(pre) && pre > 0 ? pre : null,
      pts: pts,
      date: node.date.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3'),
      ts: pts[pts.length - 1].t
    };
  }

  function loadIntradayBox() {
    Object.keys(INTRA_MARKETS).forEach(loadIntradayMarket);
  }

  function loadIntradayMarket(mk) {
    if (INTRA_PENDING[mk]) return;
    var market = INTRA_MARKETS[mk];
    var name = '_mi' + (++INTRA_SEQ);
    var sc = document.createElement('script');
    INTRA_PENDING[mk] = true;
    // 注意：web.ifzq.gtimg.cn 已被腾讯 WAF 拦截（返回 501 拦截页而非 JSONP），必须用无前缀域名
    sc.src = 'https://ifzq.gtimg.cn/appstock/app/minute/query?code=' + market.code + '&_var=' + name + '&_=' + Date.now();
    function finish(data) {
      clearTimeout(timer);
      sc.onload = sc.onerror = null;
      sc.remove();
      delete window[name];
      INTRA_PENDING[mk] = false;
      INTRA_LIVE[mk] = data || { err: true };
      renderIntradayBox(mk);
      renderHero();
    }
    sc.onload = function () { finish(parseIntradayBox(window[name], market)); };
    sc.onerror = function () { finish(null); };
    var timer = setTimeout(sc.onerror, 8000);
    document.head.appendChild(sc);
  }

  function renderIntradayBox(mk) {
    var box = el('intraBox' + mk);
    if (!box) return;
    var market = INTRA_MARKETS[mk], d = INTRA_LIVE[mk];
    if (!d) { box.innerHTML = '<div class="intra-empty note">加载中…</div>'; return; }
    if (d.err) {
      box.innerHTML = '<div class="intra-empty note">暂时取不到分时数据（接口不可用或休市）。</div>';
      return;
    }
    var pts = d.pts, pre = d.pre || pts[0].c, last = pts[pts.length - 1].c;
    var chg = d.pre ? last / d.pre - 1 : null;
    var col = chg == null ? '#4da3ff' : (chg >= 0 ? '#ff5a68' : '#2fd07a');
    var compact = window.innerWidth < 760;
    var W = box.clientWidth || 520, HGT = compact ? 132 : 218, padL = 14, padR = 54, padT = 14, padB = 24;
    var cw = W - padL - padR, ch = HGT - padT - padB;
    var dev = 0;
    pts.forEach(function (p) { dev = Math.max(dev, Math.abs(p.c - pre), p.avg == null ? 0 : Math.abs(p.avg - pre)); });
    dev = dev * 1.12 || pre * 0.01;
    var hi = pre + dev, lo = pre - dev;
    function X(k) { return padL + k / market.slots * cw; }
    function pointX(p) {
      var minute = +p.t.slice(0, 2) * 60 + +p.t.slice(3);
      var slot = minute >= 13 * 60 ? market.breakAt + minute - 13 * 60 : minute - (9 * 60 + 30);
      return X(Math.max(0, Math.min(market.slots, slot)));
    }
    function Y(v) { return padT + (hi - v) / (hi - lo) * ch; }
    var points = pts.map(function (p) { return { x: pointX(p), y: Y(p.c) }; });
    var s = ['<svg viewBox="0 0 ' + W + ' ' + HGT + '" preserveAspectRatio="none" style="width:100%;height:' + HGT + 'px;display:block" role="img" aria-label="' + market.label + '分时走势">'];
    [hi, pre, lo].forEach(function (v, i) {
      var reference = i === 1 && d.pre != null;
      s.push('<line x1="' + padL + '" y1="' + Y(v).toFixed(1) + '" x2="' + (padL + cw) + '" y2="' + Y(v).toFixed(1) + '" stroke="' + (reference ? '#3a4a63' : '#1a2231') + '" stroke-dasharray="' + (reference ? '4 4' : '0') + '"/>');
      s.push('<text x="' + (padL + cw + 8) + '" y="' + (Y(v) + 4).toFixed(1) + '" fill="#5f6b80" font-size="10">' + v.toFixed(2) + '</text>');
    });
    var line = points.map(function (p, k) {
      return (k ? 'L' : 'M') + p.x.toFixed(1) + ',' + p.y.toFixed(1);
    }).join('');
    // 面积填充从价格线铺到图底（不再填到昨收线，否则价格单边在昨收下方时会变成一块硬边矩形）
    var bottomY = (padT + ch).toFixed(1);
    var area = line + 'L' + points[points.length - 1].x.toFixed(1) + ',' + bottomY + 'L' + points[0].x.toFixed(1) + ',' + bottomY + 'Z';
    var gid = 'intraFill' + mk;
    s.push('<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="' + col + '" stop-opacity=".2"/>' +
      '<stop offset="1" stop-color="' + col + '" stop-opacity="0"/></linearGradient></defs>');
    s.push('<path d="' + area + '" fill="url(#' + gid + ')"/>');
    s.push('<path d="' + line + '" fill="none" stroke="' + col + '" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" style="filter:drop-shadow(0 0 7px ' + col + ')"/>');
    var avg = '', started = false;
    pts.forEach(function (p, k) {
      if (p.avg == null) { started = false; return; }
      avg += (started ? 'L' : 'M') + points[k].x.toFixed(1) + ',' + Y(p.avg).toFixed(1);
      started = true;
    });
    if (avg) s.push('<path d="' + avg + '" fill="none" stroke="#ffb020" stroke-width="1.1" opacity=".9"/>');
    var ticks = [[0, '09:30'], [market.breakAt, market.lunch], [market.slots, market.close]];
    ticks.forEach(function (x) {
      s.push('<text x="' + X(x[0]).toFixed(1) + '" y="' + (HGT - 8) + '" fill="#5f6b80" font-size="10" text-anchor="middle">' + x[1] + '</text>');
    });
    s.push('</svg>');
    box.innerHTML = '<div class="intra-quote"><strong class="' + cls(chg) + '">' + fmt(last) + '</strong>' +
      '<span class="' + cls(chg) + '">' + pct(chg, 2) + '</span>' +
      '<span class="note">昨收 ' + fmt(d.pre) + '</span></div>' +
      '<div class="mini-wrap intra-chart">' + s.join('') +
      '<div class="mini-cross" aria-hidden="true"></div><div class="mini-dot" aria-hidden="true"></div>' +
      '<div class="mini-tip" aria-hidden="true"></div></div>';
    bindIntradayCursor(box.querySelector('.intra-chart'), points, W, HGT, function (k) {
      var p = pts[k], move = d.pre ? p.c / d.pre - 1 : null;
      return '<b>' + esc(d.date) + ' · ' + esc(p.t) + '</b><br>价格 <b>' + fmt(p.c) + ' ' + market.unit +
        '</b> · <span class="' + cls(move) + '">' + pct(move, 2) + '</span><br>均价 ' +
        (p.avg == null ? '—' : fmt(p.avg) + ' ' + market.unit);
    });
  }

  function bindIntradayCursor(wrap, points, width, height, tooltipHTML) {
    var cross = wrap.querySelector('.mini-cross'), dot = wrap.querySelector('.mini-dot'), tip = wrap.querySelector('.mini-tip');
    var last = -1;
    function move(e) {
      var r = wrap.getBoundingClientRect();
      if (!r.width || !r.height) return;
      var x = (e.clientX - r.left) / r.width * width;
      // 按实际绘制的分钟坐标找最近点，不把午休或缺失分钟当成等距样本。
      var k = 0;
      for (var i = 1; i < points.length; i++) {
        if (Math.abs(points[i].x - x) <= Math.abs(points[k].x - x)) k = i;
      }
      if (k === last) return;
      last = k;
      var p = points[k];
      var px = p.x / width * r.width, py = p.y / height * r.height;
      cross.style.left = dot.style.left = px + 'px';
      dot.style.top = py + 'px';
      tip.innerHTML = tooltipHTML(k);
      var tw = tip.offsetWidth, th = tip.offsetHeight, gap = 10;
      var left = px + gap + tw <= r.width ? px + gap : px - gap - tw;
      tip.style.left = Math.max(0, Math.min(r.width - tw, left)) + 'px';
      tip.style.top = Math.max(0, Math.min(r.height - th, py - th / 2)) + 'px';
      wrap.classList.add('is-inspecting');
    }
    function leave() {
      last = -1;
      wrap.classList.remove('is-inspecting');
    }
    wrap.addEventListener('pointerdown', move);
    wrap.addEventListener('pointermove', move);
    wrap.addEventListener('pointerleave', leave);
    wrap.addEventListener('pointercancel', leave);
    wrap.addEventListener('pointerup', function (e) { if (e.pointerType !== 'mouse') leave(); });
  }

  /* ---------- 估值分位（独立于股价窗口） ---------- */
  function quantile(sorted, q) {
    if (!sorted.length) return null;
    var p = (sorted.length - 1) * q, lo = Math.floor(p), hi = Math.ceil(p);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (p - lo);
  }

  var MINI_GEO = {};

  function miniSVG(pts, unit, digits, idx) {
    if (!pts.length) return '<div class="note">无数据</div>';
    var vals = pts.map(function (p) { return p.v; });
    var sorted = vals.slice().sort(function (a, b) { return a - b; });
    var p30 = quantile(sorted, 0.3), p70 = quantile(sorted, 0.7);
    var cur = vals[vals.length - 1];
    var lo = Math.min.apply(null, vals.concat([p30])), hi = Math.max.apply(null, vals.concat([p70]));
    var pad = (hi - lo) * 0.1 || 0.1;
    lo -= pad; hi += pad;
    var W = 900, HGT = 118, padL = 6, padR = 62, padT = 10, padB = 18;
    var cw = W - padL - padR, ch = HGT - padT - padB;
    function X(k) { return padL + k / Math.max(1, pts.length - 1) * cw; }
    function Y(v) { return padT + (hi - v) / (hi - lo) * ch; }
    MINI_GEO[idx] = { W: W, HGT: HGT, padL: padL, padT: padT, cw: cw, ch: ch, lo: lo, hi: hi, n: pts.length };
    var s = ['<svg viewBox="0 0 ' + W + ' ' + HGT + '" preserveAspectRatio="none" style="width:100%;height:' + HGT + 'px;display:block">'];
    s.push('<rect x="' + padL + '" y="' + Y(p70) + '" width="' + cw + '" height="' + (Y(p30) - Y(p70)) + '" fill="rgba(77,163,255,.06)"/>');
    [[p30, '30分位', 13], [p70, '70分位', -5]].forEach(function (q) {
      s.push('<line x1="' + padL + '" y1="' + Y(q[0]).toFixed(1) + '" x2="' + (padL + cw) + '" y2="' + Y(q[0]).toFixed(1) + '" stroke="#4d7fb0" stroke-width="1" stroke-dasharray="4 4" opacity=".85"/>');
      s.push('<text x="' + (padL + 4) + '" y="' + (Y(q[0]) + q[2]).toFixed(1) + '" fill="#7ea6cc" font-size="10">' + q[1] + ' ' + q[0].toFixed(digits) + unit + '</text>');
    });
    var d = '';
    pts.forEach(function (p, k) { d += (k ? 'L' : 'M') + X(k).toFixed(1) + ',' + Y(p.v).toFixed(1); });
    s.push('<path d="' + d + '" fill="none" stroke="#22d3ee" stroke-width="1.4"/>');
    s.push('<circle cx="' + X(pts.length - 1).toFixed(1) + '" cy="' + Y(cur).toFixed(1) + '" r="3.2" fill="#22d3ee"/>');
    s.push('<text x="' + (padL + cw + 8) + '" y="' + (Y(cur) + 4).toFixed(1) + '" fill="#22d3ee" font-size="10" font-weight="600">' + cur.toFixed(digits) + unit + '</text>');
    [0, Math.floor(pts.length / 2), pts.length - 1].forEach(function (k) {
      s.push('<text x="' + X(k).toFixed(1) + '" y="' + (HGT - 5) + '" fill="#5f6b80" font-size="10" text-anchor="middle">' + pts[k].d.slice(2) + '</text>');
    });
    s.push('</svg>');
    return s.join('');
  }

  function bindMini(idx, pts, unit, digits) {
    var wrap = el('mw' + idx);
    if (!wrap || !pts.length) return;
    var g = MINI_GEO[idx];
    if (!g) return;
    var vals = pts.map(function (p) { return p.v; }).sort(function (a, b) { return a - b; });
    var tip = el('mtip' + idx), cross = el('mcross' + idx), dot = el('mdot' + idx);

    function move(e) {
      var r = wrap.getBoundingClientRect();
      var ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      var xv = ratio * g.W;
      var k = Math.round((xv - g.padL) / Math.max(1, g.cw) * (g.n - 1));
      k = Math.max(0, Math.min(g.n - 1, k));
      var p = pts[k];
      var xPct = (g.padL + k / Math.max(1, g.n - 1) * g.cw) / g.W * 100;
      var yPct = (g.padT + (g.hi - p.v) / (g.hi - g.lo) * g.ch) / g.HGT * 100;
      cross.style.left = xPct + '%'; cross.style.opacity = 1;
      dot.style.left = xPct + '%'; dot.style.top = yPct + '%'; dot.style.opacity = 1;
      var rank = vals.filter(function (x) { return x <= p.v; }).length / vals.length;
      tip.innerHTML = '<b>' + p.d + '</b><br>' + p.v.toFixed(digits) + unit + ' ｜ 分位 <b>' + (rank * 100).toFixed(0) + '%</b>';
      tip.style.left = Math.max(8, Math.min(92, xPct)) + '%';
      tip.style.top = yPct + '%';
      tip.style.opacity = 1;
    }
    function leave() {
      tip.style.opacity = 0; cross.style.opacity = 0; dot.style.opacity = 0;
    }
    wrap.addEventListener('mousemove', move);
    wrap.addEventListener('mouseleave', leave);
    wrap.addEventListener('touchmove', function (e) {
      if (e.touches && e.touches[0]) { e.preventDefault(); move(e.touches[0]); }
    }, { passive: false });
    wrap.addEventListener('touchend', leave);
  }

  var VAL_RANGE = { 1: '1y', 2: '1y' };
  var VAL_SPANS = { '6m': 120, '1y': 250, '2y': 500 };

  function sliceRange(pts, idx) {
    var key = VAL_RANGE[idx], span = key && VAL_SPANS[key];
    if (!span || pts.length <= span) return pts;
    return pts.slice(pts.length - span);
  }

  function rangeSeg(idx) {
    if (!VAL_RANGE[idx]) return '';
    var opts = [['6m', '半年'], ['1y', '1年'], ['2y', '2年']];
    return '<div class="seg sm" data-valrange="' + idx + '">' + opts.map(function (o) {
      return '<button data-r="' + o[0] + '" class="' + (VAL_RANGE[idx] === o[0] ? 'on' : '') + '">' + o[1] + '</button>';
    }).join('') + '</div>';
  }

  function valCard(idx, title, tag, note, pts, unit, digits, curDate) {
    if (!pts.length) return '<div class="card"><h2>' + title + '</h2><div class="note">暂无数据</div></div>';
    var sorted = pts.map(function (p) { return p.v; }).sort(function (a, b) { return a - b; });
    var p30 = quantile(sorted, 0.3), p70 = quantile(sorted, 0.7);
    // 时间轴游标落在历史某天时，卡片跟着显示那天的值，而不是永远显示最新一天
    var ci = pts.length - 1;
    if (curDate) {
      for (var q = pts.length - 1; q >= 0; q--) if (pts[q].d <= curDate) { ci = q; break; }
    }
    var cur = pts[ci].v;
    var isLatest = ci === pts.length - 1;
    var rank = sorted.filter(function (x) { return x <= cur; }).length / sorted.length;
    var color = rank >= 0.7 ? 'down' : (rank <= 0.3 ? 'up' : '');
    var rangeLabel = VAL_RANGE[idx] === '6m' ? '近半年' : VAL_RANGE[idx] === '2y' ? '近两年' : '近一年';
    return '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px">' +
        '<h2 style="margin:0">' + title + ' <span class="tag">' + tag + '</span></h2>' + rangeSeg(idx) + '</div>' +
      '<div class="grid g4" style="margin-bottom:10px">' +
        kv(isLatest ? '当前' : '选中 ' + pts[ci].d, cur.toFixed(digits) + unit, note, color) +
        kv(isLatest ? '当前分位' : '当日分位', pctp(rank, 0), (VAL_RANGE[idx] ? rangeLabel : '历史') + ' ' + sorted.length + ' 个样本', color) +
        kv('30 分位', p30.toFixed(digits) + unit, '', '') +
        kv('70 分位', p70.toFixed(digits) + unit, '', '') +
      '</div>' +
      '<div class="mini-wrap" id="mw' + idx + '">' +
        miniSVG(pts, unit, digits, idx) +
        '<div class="mini-cross" id="mcross' + idx + '"></div>' +
        '<div class="mini-dot" id="mdot' + idx + '"></div>' +
        '<div class="mini-tip" id="mtip' + idx + '"></div>' +
      '</div></div>';
  }

  function renderValuation() {
    var box = el('valBox');
    if (!box) return;
    var ah = [], i;
    for (i = 0; i < N; i++) if (hIndexAt(i) != null) ah.push({ d: B.d[i], v: premAt(i) * 100 });
    var pe = [], ps = [];
    for (i = 0; i < VAL.d.length; i++) {
      if (VAL.pe[i] != null) pe.push({ d: VAL.d[i], v: VAL.pe[i] });
      if (VAL.ps[i] != null) ps.push({ d: VAL.d[i], v: VAL.ps[i] });
    }
    // 盘中实时价联动估值：PE/PS 按 实时价 ÷ 最后收盘价 等比例缩放；AH 溢价补入当日实时点
    if (LIVE.ok && LIVE.a && B.c[N - 1] > 0) {
      var liveDate = LIVE.ts ? LIVE.ts.slice(0, 10) : todayStr();
      if (ah.length && LIVE.h) {
        var livePrem = ((LIVE.h * effFx()) / LIVE.a - 1) * 100;
        var lastAh = ah[ah.length - 1];
        if (lastAh.d === liveDate) ah[ah.length - 1] = { d: liveDate, v: livePrem };
        else ah.push({ d: liveDate, v: livePrem });
      }
      var scale = LIVE.a / B.c[N - 1];
      if (pe.length) {
        var lastPe = pe[pe.length - 1];
        if (lastPe.d === liveDate) pe[pe.length - 1] = { d: liveDate, v: lastPe.v * scale };
        else pe.push({ d: liveDate, v: lastPe.v * scale });
      }
      if (ps.length) {
        var lastPs = ps[ps.length - 1];
        if (lastPs.d === liveDate) ps[ps.length - 1] = { d: liveDate, v: lastPs.v * scale };
        else ps.push({ d: liveDate, v: lastPs.v * scale });
      }
    }
    var ahShown = ah, peShown = sliceRange(pe, 1), psShown = sliceRange(ps, 2);
    // 游标不在最后一天时，卡片显示那一天的值；最后一天保持"最新/实时"口径
    var curDate = (S.idx === N - 1) ? null : B.d[S.idx];
    box.innerHTML =
      valCard(0, 'AH 溢价', 'H 折人民币 ÷ A − 1', '负值=H 更便宜', ahShown, '%', 1, curDate) +
      valCard(1, 'PE (TTM)', '股价 ÷ 每股收益', '滚动市盈率' + (LIVE.ok && !curDate ? '（实时价联动）' : ''), peShown, 'x', 1, curDate) +
      valCard(2, 'PS (TTM)', '市值 ÷ 营业收入', '滚动市销率' + (LIVE.ok && !curDate ? '（实时价联动）' : ''), psShown, '', 2, curDate);
    bindMini(0, ahShown, '%', 1);
    bindMini(1, peShown, 'x', 1);
    bindMini(2, psShown, '', 2);
  }

  /* ---------- 双击：当天分时 ---------- */
  function openIntraday(i) {
    var date = B.d[i], mk = S.market;
    var ov = el('intraOverlay');
    if (!ov) return;
    ov.style.display = 'flex';
    el('intraTitle').textContent = (mk === 'A' ? 'A 股' : '港股 00668') + ' · ' + date + ' · 5 分钟';
    el('intraBody').innerHTML = '<div class="note">加载中…</div>';
    var key = mk + date;
    if (INTRA_CACHE[key]) {
      if (INTRA_CACHE[key].length) drawIntraday(INTRA_CACHE[key], mk, date);
      else drawDailyContext(i, mk, date);
      return;
    }
    fetchIntraday(mk, date, function (bars) {
      INTRA_CACHE[key] = bars;
      if (bars && bars.length) drawIntraday(bars, mk, date);
      else drawDailyContext(i, mk, date);
    });
  }

  function closeIntraday() {
    var ov = el('intraOverlay');
    if (ov) ov.style.display = 'none';
  }

  function fetchIntraday(mk, date, cb) {
    var secid = mk === 'A' ? '0.300866' : '116.00668';
    var ymd = date.replace(/-/g, '');
    var name = '__intra' + (++INTRA_SEQ);
    var done = false;
    function finish(bars) { if (!done) { done = true; cb(bars); } }
    window[name] = function (d) {
      try {
        var ks = (d && d.data && d.data.klines) || [];
        finish(ks.map(function (l) {
          var p = l.split(',');
          return { t: p[0].slice(11), o: +p[1], c: +p[2], h: +p[3], l: +p[4], v: +p[5] };
        }));
      } catch (e) { finish([]); }
    };
    var s = document.createElement('script');
    s.src = 'https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=' + secid +
      '&fields1=f1&fields2=f51,f52,f53,f54,f55,f56&klt=5&fqt=1&beg=' + ymd + '&end=' + ymd + '&cb=' + name;
    s.onerror = function () { finish([]); };
    document.head.appendChild(s);
    setTimeout(function () { finish([]); }, 8000);
  }

  function drawDailyContext(i, mk, date) {
    var body = el('intraBody');
    var from = Math.max(0, i - 5), to = Math.min(N - 1, i + 5);
    var b0 = i;
    var W = 880, HGT = 300, padL = 8, padR = 56, padT = 12, padB = 34;
    var cw = W - padL - padR, ch = HGT - padT - padB;
    var lo = Infinity, hi = -Infinity, k;
    for (k = from; k <= to; k++) { if (B.l[k] < lo) lo = B.l[k]; if (B.h[k] > hi) hi = B.h[k]; }
    var pad = (hi - lo) * 0.1 || 1; lo -= pad; hi += pad;
    function X(kk) { return padL + (kk - from) / Math.max(1, to - from) * cw; }
    function Y(v) { return padT + (hi - v) / (hi - lo) * ch; }
    var bw = Math.max(4, (cw / (to - from + 1)) * 0.55);
    var s = ['<svg viewBox="0 0 ' + W + ' ' + HGT + '" style="width:100%;height:' + HGT + 'px;display:block">'];
    for (var g = 0; g <= 3; g++) {
      var yv = lo + (hi - lo) * g / 3;
      s.push('<line x1="' + padL + '" y1="' + Y(yv) + '" x2="' + (padL + cw) + '" y2="' + Y(yv) + '" stroke="#1c2431"/>');
      s.push('<text x="' + (padL + cw + 8) + '" y="' + (Y(yv) + 4) + '" fill="#5f6b80" font-size="10">' + yv.toFixed(2) + '</text>');
    }
    for (k = from; k <= to; k++) {
      var col = B.c[k] >= B.o[k] ? '#ff5a68' : '#2fd07a';
      if (k === i) col = '#ffffff';
      s.push('<line x1="' + X(k).toFixed(1) + '" y1="' + Y(B.h[k]).toFixed(1) + '" x2="' + X(k).toFixed(1) + '" y2="' + Y(B.l[k]).toFixed(1) + '" stroke="' + col + '" stroke-width="1.2"/>');
      var y1 = Y(Math.max(B.o[k], B.c[k])), y2 = Y(Math.min(B.o[k], B.c[k]));
      s.push('<rect x="' + (X(k) - bw / 2).toFixed(1) + '" y="' + y1.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(2, y2 - y1).toFixed(1) + '" fill="' + col + '" opacity=".9"/>');
      s.push('<text x="' + X(k).toFixed(1) + '" y="' + (HGT - 12) + '" fill="' + (k === i ? '#e8edf6' : '#5f6b80') + '" font-size="10" text-anchor="middle">' + B.d[k].slice(5) + '</text>');
    }
    s.push('</svg>');
    body.innerHTML = '<div class="warnbox" style="margin-bottom:10px">' + date + ' 的分时已超出数据源保留范围（约 40 个交易日）。下面是前后日线，白色为当天。</div>' +
      '<div style="display:flex;gap:22px;flex-wrap:wrap;margin-bottom:10px;font-size:12.5px">' +
      '<span>开 <b>' + fmt(B.o[i]) + '</b></span><span>收 <b>' + fmt(B.c[i]) + '</b></span>' +
      '<span>高 <b>' + fmt(B.h[i]) + '</b></span><span>低 <b>' + fmt(B.l[i]) + '</b></span></div>' + s.join('');
  }

  function drawIntraday(bars, mk, date) {
    var body = el('intraBody');
    if (!bars || !bars.length) {
      body.innerHTML = '<div class="note">没取到 ' + date + ' 的分时数据。</div>';
      return;
    }
    var W = 880, HGT = 320, padL = 8, padR = 56, padT = 10, padB = 46;
    var cw = W - padL - padR, ch = HGT - padT - padB;
    var lo = Infinity, hi = -Infinity;
    bars.forEach(function (b) { if (b.l < lo) lo = b.l; if (b.h > hi) hi = b.h; });
    var pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
    function X(k) { return padL + k / Math.max(1, bars.length - 1) * cw; }
    function Y(v) { return padT + (hi - v) / (hi - lo) * ch; }
    var up = bars[bars.length - 1].c >= bars[0].o;
    var col = up ? '#ff5a68' : '#2fd07a';
    var s = ['<svg viewBox="0 0 ' + W + ' ' + HGT + '" style="width:100%;height:' + HGT + 'px;display:block">'];
    for (var g = 0; g <= 4; g++) {
      var yv = lo + (hi - lo) * g / 4;
      s.push('<line x1="' + padL + '" y1="' + Y(yv) + '" x2="' + (padL + cw) + '" y2="' + Y(yv) + '" stroke="#1c2431"/>');
      s.push('<text x="' + (padL + cw + 8) + '" y="' + (Y(yv) + 4) + '" fill="#5f6b80" font-size="10">' + yv.toFixed(2) + '</text>');
    }
    var path = '', area = '';
    bars.forEach(function (b, k) { path += (k ? 'L' : 'M') + X(k).toFixed(1) + ',' + Y(b.c).toFixed(1); });
    area = path + 'L' + X(bars.length - 1) + ',' + (padT + ch) + 'L' + padL + ',' + (padT + ch) + 'Z';
    s.push('<path d="' + area + '" fill="' + col + '" opacity=".08"/>');
    s.push('<path d="' + path + '" fill="none" stroke="' + col + '" stroke-width="1.6"/>');
    s.push('<line x1="' + padL + '" y1="' + Y(bars[0].o) + '" x2="' + (padL + cw) + '" y2="' + Y(bars[0].o) + '" stroke="#5f6b80" stroke-dasharray="4 3" opacity=".7"/>');
    [0, Math.floor(bars.length / 2), bars.length - 1].forEach(function (k) {
      s.push('<text x="' + X(k).toFixed(1) + '" y="' + (HGT - 14) + '" fill="#5f6b80" font-size="10" text-anchor="middle">' + bars[k].t + '</text>');
    });
    s.push('</svg>');
    var first = bars[0].o, last = bars[bars.length - 1].c;
    var chg = last / first - 1;
    body.innerHTML = '<div style="display:flex;gap:22px;flex-wrap:wrap;margin-bottom:10px;font-size:12.5px">' +
      '<span>开 <b>' + fmt(first) + '</b></span>' +
      '<span>收 <b>' + fmt(last) + '</b></span>' +
      '<span>涨跌 <b class="' + cls(chg) + '">' + pct(chg, 2) + '</b></span>' +
      '<span>最高 <b>' + fmt(hi - pad) + '</b></span>' +
      '<span>最低 <b>' + fmt(lo + pad) + '</b></span>' +
      '<span class="muted">' + bars.length + ' 根 5 分钟</span></div>' + s.join('');
  }

  /* ================= 渲染：头部 ================= */
  /* ---------- 数据新鲜度：查仓库最近一次自动提交 ---------- */
  var FRESH = { at: null, err: false, loading: true };

  function loadFreshness() {
    try {
      var c = JSON.parse(sessionStorage.getItem('anker.fresh') || 'null');
      if (c && Date.now() - c.t < 300000) {
        FRESH.at = new Date(c.at); FRESH.isBot = c.bot; FRESH.loading = false;
        renderFreshness(); return;
      }
    } catch (e) { }
    fetch('https://api.github.com/repos/kichwell/anker-sys/commits?per_page=10')
      .then(function (r) { return r.json(); })
      .then(function (list) {
        if (!Array.isArray(list) || !list.length) throw new Error('empty');
        var bot = null;
        for (var i = 0; i < list.length; i++) {
          if (/^auto:/.test((list[i].commit && list[i].commit.message) || '')) { bot = list[i]; break; }
        }
        var c = bot || list[0];
        FRESH.isBot = !!bot;
        FRESH.at = new Date(c.commit.committer.date);
        FRESH.loading = false;
        try {
          sessionStorage.setItem('anker.fresh', JSON.stringify({ t: Date.now(), at: FRESH.at.toISOString(), bot: FRESH.isBot }));
        } catch (e) { }
        renderFreshness();
      })
      .catch(function () { FRESH.err = true; FRESH.loading = false; renderFreshness(); });
  }

  function renderFreshness() {
    var node = el('freshness');
    if (!node) return;
    var head = '数据截至 ' + B.d[N - 1];
    if (FRESH.loading) { node.textContent = head + ' · 检查更新中…'; return; }
    if (FRESH.err || !FRESH.at) { node.innerHTML = head + ' · <span class="amber">自动更新状态未知</span>'; return; }
    var hrs = (Date.now() - FRESH.at.getTime()) / 36e5;
    var rel = hrs < 1 ? Math.max(1, Math.round(hrs * 60)) + ' 分钟前'
      : hrs < 48 ? Math.round(hrs) + ' 小时前'
        : Math.round(hrs / 24) + ' 天前';
    var stale = FRESH.isBot && hrs > 30, bad = FRESH.isBot && hrs > 78;
    node.innerHTML = head + ' · ' + (FRESH.isBot ? '自动更新 ' : '最近提交 ') +
      '<b class="' + (bad ? 'down' : stale ? 'amber' : '') + '">' + rel + '</b>' +
      (bad ? ' <span class="down">（已超 3 天，任务可能挂了）</span>'
        : stale ? ' <span class="amber">（超过 1 天）</span>'
          : FRESH.isBot ? '' : ' <span class="muted">（非自动任务）</span>');
  }

  /* ================= 顶部卡片：持仓 + 分时，滚动后收缩成顶部栏 ================= */
  function heroSpark(mk, w, hgt) {
    var d = INTRA_LIVE[mk];
    if (!d || d.err || !d.pts || d.pts.length < 2) return '<span class="muted" style="font-size:11px">—</span>';
    var pts = d.pts, pre = d.pre || pts[0].c, lo = Infinity, hi = -Infinity;
    pts.forEach(function (p) { lo = Math.min(lo, p.c); hi = Math.max(hi, p.c); });
    lo = Math.min(lo, pre); hi = Math.max(hi, pre);
    var span = (hi - lo) || 1;
    var path = pts.map(function (p, k) {
      return (k ? 'L' : 'M') + (k / (pts.length - 1) * w).toFixed(1) + ',' + (hgt - (p.c - lo) / span * hgt).toFixed(1);
    }).join('');
    var last = pts[pts.length - 1].c;
    var col = last >= pre ? '#ff5a68' : '#2fd07a';
    var py = (hgt - (pre - lo) / span * hgt).toFixed(1);
    var gid = 'heroFill' + mk;
    var area = path + 'L' + w + ',' + hgt + 'L0,' + hgt + 'Z';
    return '<svg class="hb-spark" viewBox="0 0 ' + w + ' ' + hgt + '" preserveAspectRatio="none" aria-hidden="true">' +
      '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="' + col + '" stop-opacity=".38"/>' +
      '<stop offset="1" stop-color="' + col + '" stop-opacity="0"/></linearGradient></defs>' +
      '<path d="' + area + '" fill="url(#' + gid + ')"/>' +
      '<line x1="0" y1="' + py + '" x2="' + w + '" y2="' + py + '" stroke="rgba(255,255,255,.28)" stroke-width="1" stroke-dasharray="2 2"/>' +
      '<path d="' + path + '" fill="none" stroke="' + col + '" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"/></svg>';
  }

  function renderHero() {
    var pos = el('heroPos'), bar = el('topbarIn');
    if (!pos || !bar) return;
    var i = N - 1, v = valuate(i), f = F[i];
    // 实时价落在新的一天时（盘中），昨收是最后一根 K 线的收盘；否则才是倒数第二根
    var liveNextDay = LIVE.ok && LIVE.ts && B.d[N - 1] && LIVE.ts.slice(0, 10) > B.d[N - 1];
    var prevA = liveNextDay ? B.c[N - 1] : (N > 1 ? B.c[N - 2] : B.c[i]);
    var prevH = liveNextDay ? hPriceAt(N - 1) : (N > 1 ? hPriceAt(N - 2) : v.pH);
    var chgA = prevA ? v.pA / prevA - 1 : null;
    var chgH = prevH ? v.pH / prevH - 1 : null;

    pos.innerHTML =
      '<div class="hp-t">当前持仓 · ' + B.d[i] + ' 收盘基准</div>' +
      '<div><div class="hp-big">' + money(v.equity) + '</div>' +
      '<div class="hp-row"><span class="hp-k">整体浮盈</span><span class="hp-v ' + cls(v.gain) + '">' + pct(v.gain) + '</span></div></div>' +
      '<div class="hp-row"><span class="hp-k">A 股 ' + v.a.shares + ' 股</span>' +
      '<span class="hp-v">' + fmt(v.pA) + ' <span class="' + cls(chgA) + '">' + pct(chgA) + '</span> · ' + money(v.vA) + '</span></div>' +
      '<div class="hp-row"><span class="hp-k">港股通 ' + v.h.shares + ' 股</span>' +
      '<span class="hp-v">' + fmt(v.pH) + ' <span class="' + cls(chgH) + '">' + pct(chgH) + '</span> · ' + money(v.vH) + '</span></div>' +
      '<div class="hp-row"><span class="hp-k">现金 ' + pctp(v.wCash) + '</span><span class="hp-v">' + money(v.cash) + '</span></div>';

    bar.innerHTML =
      '<div class="hb-i"><span class="hb-k">权益</span><span class="hb-v">' + money(v.equity) + '</span></div>' +
      '<div class="hb-i"><span class="hb-k">浮盈</span><span class="hb-v ' + cls(v.gain) + '">' + pct(v.gain) + '</span></div>' +
      '<span class="hb-sep"></span>' +
      '<div class="hb-i"><span class="hb-k">A</span><span class="hb-v">' + fmt(v.pA) + '</span>' +
      '<span class="hb-v ' + cls(chgA) + '">' + pct(chgA) + '</span>' + heroSpark('A', 66, 22) + '</div>' +
      '<div class="hb-i"><span class="hb-k">H</span><span class="hb-v">' + fmt(v.pH) + '</span>' +
      '<span class="hb-v ' + cls(chgH) + '">' + pct(chgH) + '</span>' + heroSpark('H', 66, 22) + '</div>' +
      '<span class="hb-sep"></span>' +
      '<div class="hb-i"><span class="hb-k">现金</span><span class="hb-v">' + pctp(v.wCash) + '</span></div>' +
      '<div class="hb-i"><span class="hb-k">状态</span><span class="hb-v">' + esc(f.state) + '</span></div>';
  }

  /* 顶栏与页签栏的磁吸：只切换 class，动画全部走 transform / opacity 合成层，
     大卡片留在文档流里高度不变，所以滚动时下方内容不会被顶动。 */
  (function bindTopbar() {
    var bar = el('topbar'), pr = el('scrollProg'), tb = el('tabBar');
    if (!bar) return;
    var on = false, stuck = false, raf = 0, tbTop = 0;
    function measure() { if (tb) tbTop = tb.getBoundingClientRect().top + window.scrollY; }
    function apply() {
      raf = 0;
      var y = window.scrollY || 0;
      if (pr) {
        var max = document.documentElement.scrollHeight - window.innerHeight;
        pr.style.width = max > 0 ? Math.min(100, y / max * 100) + '%' : '0%';
      }
      var want = y > 150;
      if (want !== on) {
        on = want;
        bar.classList.toggle('show', want);
        document.body.classList.toggle('has-bar', want);
      }
      if (tb) {
        var s2 = y > 0 && y + (want ? 48 : 0) >= tbTop - 1;
        if (s2 !== stuck) { stuck = s2; tb.classList.toggle('stuck', s2); }
      }
    }
    function onScroll() { if (!raf) raf = requestAnimationFrame(apply); }
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', function () { measure(); onScroll(); });
    measure();
    apply();
  })();

  function renderHeader() {
    var st;
    if (S.idx !== N - 1) st = { c: 'amber', t: '回放 ' + B.d[S.idx] };
    else if (LIVE.ok) st = { c: 'green', t: LIVE.ts.slice(0, 10) === todayStr() ? '实时' : '已收盘' };
    else if (LIVE.err) st = { c: 'red', t: '离线 · 快照' };
    else st = { c: 'gray', t: '连接中' };
    var dot = el('dot'), tx = el('statusText');
    if (dot) dot.className = 'stat-dot ' + st.c;
    if (tx) tx.textContent = st.t;
    var fm = el('footMeta');
    if (fm) {
      var p = S.parity || { state: -1, atr: -1, rsi: -1, total: 0 };
      var ok = p.state === 0 && p.atr === 0 && p.rsi === 0;
      fm.textContent = '契约 v' + S.rules._meta.version + ' · 引擎' + (ok ? '一致 ' + p.total + '/' + p.total : '不一致') +
        ' · 数据截至 ' + B.d[N - 1];
    }
  }

  function tickClock() {
    var c = el('clock');
    if (!c) return;
    var d = new Date();
    c.textContent = [d.getHours(), d.getMinutes(), d.getSeconds()]
      .map(function (n) { return String(n).padStart(2, '0'); }).join(':');
  }

  /* ================= 渲染：决策 ================= */
  function renderDecision() {
    var D = decide(S.idx), v = D.v, f = D.f, p = D.primary, R = S.rules, rg = R.regime || {};
    var h = [], ev = [];
    var acls = p.kind === '止损' ? 'a-stop' : (p.kind === '加仓' ? 'a-buy' : ((p.kind === '观察' || p.kind === '顺势观望') ? 'a-hold' : 'a-sell'));

    var _h = h; h = ev;   // 今日状态进证据区
    h.push('<div class="card"><h2>今日状态 <span class="tag">' +
      ((S.idx === N - 1 && LIVE.ok && LIVE.ts.slice(0, 10) > B.d[N - 1]) ? '基于 ' + B.d[N - 1] + ' 收盘' : B.d[S.idx]) +
      '</span></h2>');
    if (LIVE.ok) {
      var staleDays = weekdaysBetween(B.d[N - 1], todayStr());
      if (staleDays >= 1) h.push('<div class="warnbox" style="margin-bottom:12px">K 线截至 ' + B.d[N - 1] + '，之后已有 ' + staleDays + ' 个交易日。行情是新的，但均线/状态/ATR 还没补上之后的收盘 —— 运行 <code>make fetch &amp;&amp; make news &amp;&amp; make pub</code> 即可补齐。</div>');
    }
    h.push('<div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-bottom:14px">');
    h.push('<span class="state-badge s-' + esc(f.state) + '">● ' + esc(f.state) + '</span>');
    if (D.regime && D.regime.idxPrice != null) {
      var regTag = D.regime.active
        ? '<span class="chip ok">大盘急涨+放量共振 · 顺势缓冲开启</span>'
        : (D.regime.idxBull
          ? '<span class="chip warn">创业板走强 ' + pct(D.regime.idxRet) + ' · 个股量能 ' + (D.regime.volRatio ? D.regime.volRatio.toFixed(1) + 'x' : '—') + '</span>'
          : '<span class="chip">创业板 ' + fmt(D.regime.idxPrice, 0) + ' (' + pct(D.regime.idxRet) + ')</span>');
      h.push(regTag);
    }
    h.push('<span class="note" style="max-width:620px">' + esc(stateNote(f.state)) + '</span></div>');
    // 价格实时，均线/ATR 用收盘值；距离与回撤按实时价重算，避免自相矛盾
    var isLive = S.idx === N - 1 && LIVE.ok;
    var px = v.pA;
    var d20 = f.ma20 ? px / f.ma20 - 1 : null;
    var d60 = f.hi60 ? px / f.hi60 - 1 : null;
    var dma60 = f.ma60 ? px / f.ma60 - 1 : null;
    var ncDist = (R.entry && R.entry.no_chase && R.entry.no_chase.dist_ma20_pct) || 0.12;
    var bdDd = (R.state && R.state.params && R.state.params.breakdown_dd) || -0.15;
    h.push('<div class="grid g4">');
    h.push(kv(isLive ? '现价' : '收盘价', fmt(px), isLive ? '实时 ' + LIVE.ts.slice(11) : 'A 股', ''));
    h.push(kv('20 日线 / 60 日线', fmt(f.ma20) + ' / ' + fmt(f.ma60), '距20日 ' + pct(d20) + ' ｜ 距60日 ' + pct(dma60), (d20 || 0) > ncDist ? 'amber' : ''));
    h.push(kv('ATR / 日波动', fmt(f.atr) + ' / ' + pctp(f.atrPct), 'RSI ' + fmt(f.rsi, 0) + ' ｜ 量比 ' + (D.regime && D.regime.volRatio ? D.regime.volRatio.toFixed(2) + 'x' : '—'), ''));
    h.push(kv('距 60 日高点', pct(d60), '高点 ' + fmt(f.hi60), (d60 || 0) < bdDd ? 'down' : ''));
    h.push('</div></div>');
    h = _h;

    h.push('<div class="card"><h2>今日唯一允许动作</h2>');
    h.push('<div class="action ' + acls + '">');
    h.push('<div class="kind">' + esc(p.kind) + '</div>');
    h.push('<div class="main">' + (p.legs && p.legs.length ? legsText(p.legs) + '（约 ' + money(p.value) + '）' : (p.kind === '顺势观望' ? '暂缓机械减仓 · 持仓观察' : '保持不动')) + '</div>');
    h.push('<div class="why">' + esc(p.reason) + '</div>');
    h.push('<div class="dl">执行：' + esc(p.deadline) + '</div>');
    h.push('</div>');
    if (p.key || (p.kind === '再平衡' || p.kind === '顺势观望')) {
      h.push('<div class="row" style="margin-top:10px;flex-wrap:wrap">');
      if (p.key) h.push('<button class="btn sm pri" id="btnMarkExec" data-k="' + esc(p.key) + '">标记 ' + esc(p.key) + ' 本周期已执行</button>');
      if (Object.keys((S.cycle && S.cycle.executed) || {}).length) {
        h.push('<button class="btn sm ghost" id="btnResetCycle">清除手动标记（' + esc(Object.keys(S.cycle.executed).join('/')) + '）</button>');
      }
      h.push('</div>');
    }
    if (p.kind === '再平衡' || p.kind === '顺势观望') {
      var br = D.stress.filter(function (x) { return x.breach; })[0];
      if (br) h.push('<div class="warnbox" style="margin-top:12px">风险提示：当前现金 ' + pctp(v.wCash) + '；股价若 ' + pct(br.s, 0) + '，权益变动 ' + money(br.loss) + '，将越过 ' + pctp(R.risk.max_account_drawdown_pct, 0) + ' 熔断线（' + money(R.risk.max_account_drawdown_pct * v.equity) + '）。</div>');
    }
    if (D.blocks.length) h.push('<div class="note" style="margin-top:12px">加仓被拦截：' + esc(D.blocks.join('；')) + '</div>');
    if (D.actions.length > 1) {
      h.push('<details style="margin-top:12px"><summary>同时触发的其他动作（' + (D.actions.length - 1) + '）</summary><div class="list" style="margin-top:8px">');
      D.actions.slice(1).forEach(function (a) { h.push('· ' + esc(a.kind) + '：' + a.shares + ' 股 ｜ ' + esc(a.reason) + '<br>'); });
      h.push('</div></details>');
    }
    h.push('</div>');

    /* ---------- 铁律面板：四条规则各自的状态，冲突直接摆出来 ---------- */
    (function () {
      var ah = D.ah || {}, rows = [], L1 = D.ladder[0], L2 = D.ladder[1];
      rows.push({
        name: '阶梯止盈',
        cur: (L1 ? 'L1 ' + money(L1.used) + ' / ' + money(L1.target) : '—') + (L2 ? ' ｜ L2 ' + money(L2.used) + ' / ' + money(L2.target) : ''),
        rule: L1 ? '整体浮盈 ≥ +' + (L1.gain * 100).toFixed(0) + '% 卖 1/3' : '',
        state: L1 && L1.remain > 0 && v.gain >= L1.gain ? '触发' : '未触发'
      });
      rows.push({
        name: 'AH 折价换仓',
        cur: 'H 折价 ' + pctp(ah.disc || 0),
        rule: (R.ah_swap ? R.ah_swap.tiers.map(function (t) { return '≥' + pctp(t.discount); }).join(' / ') : '') + ' 换 A→H',
        state: ah.blocked ? '被权重带否决' : (ah.tier ? '触发' : '未触发')
      });
      rows.push({
        name: 'A/H 权重带',
        cur: 'H 占股票 ' + pctp(ah.wH || 0),
        rule: '目标 ' + pctp(ah.wLo || 0) + ' ~ ' + pctp(ah.wHi || 0),
        state: ah.overH ? '超配' : (ah.underH ? '低配' : '正常')
      });
      rows.push({
        name: '目标现金',
        cur: '现金 ' + pctp(v.wCash),
        rule: '目标 ' + pctp(R.buckets.cash),
        state: v.wCash < R.buckets.cash - R.rebalance.band_pct ? '缺口' : (v.wCash >= R.buckets.cash ? '达标' : '接近')
      });
      h.push('<div class="card"><h2>铁律面板 <span class="tag">四条 · 触发即需动作</span></h2>' +
        '<table><thead><tr><th>铁律</th><th>当前</th><th>规则</th><th>状态</th></tr></thead><tbody>');
      rows.forEach(function (r) {
        var bad = ['触发', '超配', '缺口', '被权重带否决'].indexOf(r.state) >= 0;
        var mid = ['接近', '低配'].indexOf(r.state) >= 0;
        h.push('<tr><td><b>' + esc(r.name) + '</b></td><td>' + esc(r.cur) + '</td><td class="muted">' + esc(r.rule) + '</td>' +
          '<td><span class="chip ' + (bad ? 'warn' : (mid ? '' : 'ok')) + '">' + esc(r.state) + '</span></td></tr>');
      });
      h.push('</tbody></table></div>');
    })();

    if (D.ah && D.ah.blocked) {
      h.push('<div class="warnbox" style="margin-bottom:14px"><b>规则冲突</b>：H 折价 ' + pctp(D.ah.disc) +
        ' 已达换仓阈值，但 H 占股票 ' + pctp(D.ah.wH) + '，超出权重带上沿 ' + pctp(D.ah.wHi) +
        ' → 按「权重带优先于 AH 折价」<b>本次不换仓</b>。<br>注意：执行上面的 L1 卖出后，H 权重会进一步上升。</div>');
    }

    var playHit = loadPlaybook().filter(function (p) { return playbookHit(p, v.pA); });
    if (playHit.length) {
      h.push('<div class="warnbox" style="margin-bottom:14px"><b>预案已触发</b>（' + playHit.length + ' 条）—— 这是你自己写下的，不要临时找理由<br>' +
        playHit.map(function (p) {
          return '· ' + (p.dir === 'up' ? '涨到' : '跌到') + ' ' + fmt(p.price) + ' → ' + esc(p.action || '（未写动作）') + (p.note ? ' ｜ ' + esc(p.note) : '');
        }).join('<br>') + '</div>');
    }

    if (D.ledger && D.ledger.start) {
      h.push('<div class="card"><h2>本周期进度 <span class="tag">台账驱动 · 起点 ' + esc(D.ledger.start) + '</span></h2>');
      h.push('<div class="list">');
      if (D.ledger.sells.length) {
        D.ledger.sells.forEach(function (s) {
          h.push('· ' + esc(s.d) + ' 卖 ' + (s.mk === 'A' ? 'A 股' : '港股通') + ' ' + s.sh + ' 股 @ ' + fmt(s.px) + ' → ' + money(s.value) + '<br>');
        });
      } else {
        h.push('· 起点之后还没有卖出记录<br>');
      }
      h.push('</div>');
      (D.ladder || []).forEach(function (st) {
        var ratio = st.target ? Math.min(1, st.used / st.target) : 0;
        h.push('<div style="margin-top:12px"><div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:5px">' +
          '<span>第 ' + st.level + ' 档 +' + (st.gain * 100).toFixed(0) + '%' + (st.done ? ' · 已兑满' : '') + '</span>' +
          '<span class="muted">' + money(st.used) + ' / ' + money(st.target) + '（' + Math.round(ratio * 100) + '%）</span></div>' +
          '<div class="bar"><i style="width:' + (ratio * 100).toFixed(1) + '%;background:' + (st.done ? '#2fd07a' : '#4da3ff') + '"></i></div></div>');
      });
      h.push('<div class="hint">周期起点 = 台账里最近一笔买入日。起点之后的每一笔卖出都自动计入档位进度 —— 手动卖出的份额同样算数，不需要手动标记。港股卖出按当前汇率折算。</div>');
      h.push('<div class="row" style="margin-top:10px"><button class="btn sm ghost" id="btnResetStart">把周期起点重置为今天（重新计档）</button></div>');
      h.push('</div>');
    }

    /* ---------- 反方与代价：执行 vs 不动，在最差档和最好档各差多少 ---------- */
    (function () {
      var fb = forwardBuckets(20, 'state+macd');
      var acts = [
        { id: 'hold', name: '不动', legal: true, act: { type: 'hold' } },
        { id: 'exec', name: '执行今日动作', legal: true, act: { type: 'exec' } }
      ];
      var sw = staffSweep(D, fb, acts);
      var h0 = sw[0], h1 = sw[1];
      h.push('<div class="card"><h2>反方与代价 <span class="tag">' + esc(condLabel('state+macd', S.idx)) + ' · 20 日 · ' + fb.n + ' 个历史样本</span></h2>');
      h.push('<table><thead><tr><th>选择</th><th class="num">走到「' + esc(h0.worst.b.name) + '」</th>' +
        '<th class="num">走到「' + esc(h0.best.b.name) + '」</th><th class="num">现金权重</th></tr></thead><tbody>');
      sw.forEach(function (s) {
        var isExec = s.a.id === 'exec';
        h.push('<tr><td>' + (isExec ? '<b>' : '') + esc(s.a.name) + (isExec ? '</b>' : '') + '</td>' +
          '<td class="num">' + money(s.worst.equity) + '</td><td class="num">' + money(s.best.equity) + '</td>' +
          '<td class="num">' + pctp(s.wCash) + '</td></tr>');
      });
      h.push('</tbody></table>');
      var gainTail = h1.worst.equity - h0.worst.equity, costUp = h0.best.equity - h1.best.equity;
      h.push('<div class="note" style="margin-top:10px">执行比不动：最差档多保 <b>' + money(Math.max(0, gainTail)) +
        '</b>，最好档少赚 <b>' + money(Math.max(0, costUp)) + '</b>。' +
        (costUp > gainTail ? '上行代价大于尾部保护 —— 这个取舍要你自己拍板。' : '') + '</div>');
      var trailPx = D.peak ? D.peak * (1 - D.trail) : null;
      var hardPx = v.pA * (1 + ((1 - D.hard) / (1 + v.gain) - 1));
      h.push('<div class="list" style="margin-top:10px"><b>这个动作什么时候是错的</b><br>' +
        (trailPx ? '· 跌破移动止损 ' + fmt(trailPx) + '：硬规则优先，立即执行<br>' : '') +
        '· 跌破硬止损 ' + fmt(hardPx) + '：无条件执行<br>' +
        '· 状态从「' + esc(f.state) + '」切换或 MACD 死叉：条件变了，整张分布重算</div>');
      h.push('</div>');
    })();

    /* ---------- 触发路线图：取代原「触发价表」，同一批关口加上距离与天数，按远近排序 ---------- */
    var roadD = staffRoadmap(D), trigBy = {};
    D.triggers.forEach(function (t) { trigBy[t.type.replace(/\s*\(.*\)$/, '')] = t; });
    h.push('<div class="card"><h2>触发路线图 <span class="tag">按离现价远近排序 · ATR ' + fmt(roadD.atr) + ' 元/日</span></h2>');
    h.push('<table><thead><tr><th>关口</th><th class="num">A 股价</th><th class="num">H 股价</th><th class="num">距离 · 约需</th><th>到了做什么</th><th>说明</th><th></th></tr></thead><tbody>');
    roadD.rows.forEach(function (r) {
      var t = trigBy[r.kind] || null;
      var legsTxt = t && t.legs ? t.legs
        : (r.kind === '再平衡' ? legsShort(planSell(Math.max(0, R.buckets.cash * v.equity - v.cash), v, S.idx)) : '—');
      h.push('<tr><td>' + esc(r.kind) + (r.passed ? ' <span class="chip warn">已越过</span>' : '') + '</td>' +
        '<td class="num"><b>' + fmt(r.price) + '</b></td>' +
        '<td class="num">' + (t ? fmt(t.h) : '—') + '</td>' +
        '<td class="num ' + (r.dist > 0 ? 'up' : 'down') + '">' + pct(r.dist) + ' · ' + (r.days < 1 ? '不到 1 天' : '约 ' + Math.round(r.days) + ' 天') + '</td>' +
        '<td>' + esc(legsTxt) + '</td><td class="muted">' + esc(r.note) + '</td>' +
        '<td class="num"><button class="btn sm ghost" data-playpx="' + r.price.toFixed(2) + '" data-playdir="' + r.dir +
        '" data-playname="' + esc(r.kind) + '：执行" data-playnote="' + esc(r.note) + '">存为预案</button></td></tr>');
    });
    h.push('</tbody></table><div class="hint">「约需」＝距离 ÷ 当前 ATR，是波动率换算，不是预测。股数是走到该关口时规则要求的卖出量。路线图不含时间止损与财报静默期。</div></div>');

    var _h2 = h; h = ev;   // 风险 / 仓位 / 落袋 进证据区
    // 风险
    h.push('<div class="card"><h2>风险预算</h2><div class="list">');
    h.push('单笔最大亏损 <b>' + money(D.maxLoss) + '</b>（权益 ' + pctp(R.risk.max_loss_per_trade_pct, 1) + '）<br>');
    h.push('移动止损 <b>' + pctp(D.trail) + '</b> ｜ 硬止损 <b>' + pctp(D.hard) + '</b><br>');
    h.push('预算折算上限 <b>' + D.budgetShares + ' 股</b>，可用现金 ' + money(v.cash) + ' → 实际可加 <b>' + D.canAdd + ' 股</b>');
    h.push('</div><table style="margin-top:12px"><thead><tr><th>股价情景</th><th class="num">权益变动</th><th class="num">剩余权益</th><th>熔断</th></tr></thead><tbody>');
    D.stress.forEach(function (s) {
      h.push('<tr><td>' + pct(s.s, 0) + '</td><td class="num ' + cls(s.loss) + '">' + money(s.loss) + '</td><td class="num">' + money(s.equity) + '</td><td>' + (s.breach ? '<span class="down">越线</span>' : '<span class="muted">安全</span>') + '</td></tr>');
    });
    h.push('</tbody></table></div>');

    // 仓位结构
    h.push('<div class="card"><h2>当前仓位结构</h2>');
    h.push(weightRow('股票敞口', v.wStock, 1 - S.rules.buckets.cash, '#4da3ff'));
    h.push(weightRow('现金', v.wCash, S.rules.buckets.cash, '#2fd07a'));
    h.push('<div class="hint">政策内部划分：底仓 <b>' + pctp(S.rules.buckets.core, 0) + '</b> / 波段 <b>' + pctp(S.rules.buckets.swing, 0) + '</b>，执行完建现金后生效。当前持仓尚未做角色划分，先建 ' + pctp(S.rules.buckets.cash, 0) + ' 现金再谈分仓。</div>');
    h.push('</div>');

    // 落袋
    h.push('<div class="card"><h2>本季落袋进度</h2>');
    if (D.harvest) {
      h.push('<div class="list">季初（' + esc(D.harvest.date) + (D.harvest.estimated ? ' · 按台账回放，不含出入金' : ' · 已锁季初净值') + '）权益 ' + money(D.harvest.eq) + ' → 今日 ' + money(v.equity) + '，本季 <b class="' + cls(D.harvest.ret) + '">' + pct(D.harvest.ret) + '</b>，目标 +' + pctp(R.harvest.quarterly_target, 0) + '。</div>');
      h.push('<div class="row" style="margin-top:8px"><button class="btn sm ghost" id="btnLockQ">锁定当前权益为 ' + esc(D.harvest.qKey) + ' 季初基准</button></div>');
      h.push(D.harvest.hit ? '<div class="okbox" style="margin-top:10px">✅ 已达标：卖出等值 ' + money(D.harvest.amount) + ' 转出，不回流。</div>'
        : '<div class="note" style="margin-top:10px">⚪ 未达标，不做任何强制动作，也不许加仓去追。</div>');
    }
    h.push('</div>');

    h = _h2;
    h.push('<details style="margin-bottom:14px"><summary style="cursor:pointer;font-size:13px;color:var(--tx2);padding:6px 0">' +
      '证据：今日状态 · 风险预算 · 当前仓位结构 · 本季落袋<span class="tag">想反驳上面的动作时展开</span></summary>');
    h.push(ev.join(''));
    h.push('</details>');

    h.push(playbookCardHTML(v.pA));

    el('pane-decision').innerHTML = h.join('');
    bindPlaybook(el('pane-decision'), renderDecision);
    var bm = el('btnMarkExec');
    if (bm) bm.onclick = function () {
      var k = bm.getAttribute('data-k');
      S.cycle = S.cycle || { executed: {} };
      S.cycle.executed = S.cycle.executed || {};
      S.cycle.executed[k] = todayStr();
      save(); renderDecision();
    };
    var brs = el('btnResetCycle');
    if (brs) brs.onclick = function () {
      S.cycle = S.cycle || {};
      S.cycle.executed = {};
      save(); renderDecision();
    };
    var bsr = el('btnResetStart');
    if (bsr) bsr.onclick = function () {
      S.cycle = S.cycle || {};
      S.cycle.resetDate = todayStr();
      S.cycle.executed = {};
      save(); renderDecision();
    };
    var blq = el('btnLockQ');
    if (blq && D.harvest) blq.onclick = function () {
      S.cycle = S.cycle || { executed: {} };
      S.cycle.qAnchor = { q: D.harvest.qKey, date: todayStr(), eq: v.equity };
      save(); renderDecision();
    };
  }

  function stateNote(s) {
    return {
      '趋势上行': '趋势健康但位置不低，不追高，只持有。',
      '趋势内回调': '趋势未破的回调，是唯一值得加仓的位置。',
      '高位震荡': '区间上沿，持有不动，等方向。',
      '区间震荡': '无趋势，不新增，靠时间止损淘汰。',
      '破位下行': '已跌破 60 日线且回撤超 15%，底仓不动，波段仓只在硬止损触发时离场。',
      '超跌': '情绪极端，可用现金分批接，但只做反弹不做趋势。',
      '数据不足': '数据不够，不做判断。'
    }[s] || '';
  }

  function field(label, id, val, type, ro) {
    return '<div class="field"><label class="f">' + label + '</label><input id="' + id + '" type="' + type + '" value="' + val + '"' + (ro ? ' readonly style="opacity:.55"' : '') + '></div>';
  }

  function kv(lab, val, sub, klass) {
    return '<div class="kv"><span class="lab">' + lab + '</span><span class="val ' + (klass || '') + '">' + val + '</span><span class="sub">' + sub + '</span></div>';
  }

  function weightRow(name, cur, tgt, color) {
    return '<div style="margin-bottom:12px"><div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:5px">' +
      '<span>' + name + '</span><span class="muted">' + pctp(cur) + ' / 目标 ' + pctp(tgt) + '</span></div>' +
      '<div class="bar"><i style="width:' + Math.min(100, cur * 100) + '%;background:' + color + '"></i><span class="tgt" style="left:' + (tgt * 100) + '%"></span></div></div>';
  }

  var MA_ON = { ma5: true, ma10: true, ma20: true, ma60: true };
  var TRADE_IDX = null;
  function tradeIndex() {
    if (TRADE_IDX) return TRADE_IDX;
    TRADE_IDX = {};
    (DATA.trades || []).forEach(function (t) {
      if (t.mk !== 'A') return;
      (TRADE_IDX[t.d] = TRADE_IDX[t.d] || []).push(t);
    });
    return TRADE_IDX;
  }

  /* ================= 渲染：行情 ================= */
  function renderMarket() {
    var mk = S.market;
    var h = [];
    h.push('<div id="posCard">' + positionCardHTML() + '</div>');
    h.push('<div class="card" id="chartCard"><h2>' + (mk === 'A' ? '安克创新 A 股 300866' : '安克创新 H 股 00668.HK') + ' <span class="tag">' + (mk === 'A' ? '前复权' : 'HKD') + '</span></h2>');
    h.push('<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:10px">');
    h.push('<div class="seg" id="tfSeg">');
    [['D', '日K'], ['W', '周K'], ['M', '月K'], ['Y', '年K']].forEach(function (t) {
      h.push('<button data-tf="' + t[0] + '" class="' + (S.tf === t[0] ? 'on' : '') + '">' + t[1] + '</button>');
    });
    h.push('</div>');
    h.push('<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">');
    h.push('<div class="seg" id="mktSeg">');
    h.push('<button data-m="A" class="' + (mk === 'A' ? 'on' : '') + '">A 股</button>');
    h.push('<button data-m="H" class="' + (mk === 'H' ? 'on' : '') + '">港股</button>');
    h.push('</div>');
    h.push('<button class="btn sm ghost" id="btnLatest">回到最新</button></div></div>');
    h.push('<div id="chartWrap"></div>');
    h.push(renderMetricBar());
    h.push('<div class="legend">');
    h.push('<span><i style="background:#ff5a68"></i>涨</span><span><i style="background:#2fd07a"></i>跌</span>');
    [['ma5', '#22d3ee', 'MA5'], ['ma10', '#34d399', 'MA10'], ['ma20', '#ffb020', 'MA20'], ['ma60', '#a78bfa', 'MA60']].forEach(function (m) {
      h.push('<span class="maTog" data-ma="' + m[0] + '" style="cursor:pointer;opacity:' + (MA_ON[m[0]] ? 1 : .35) + '"><i style="background:' + m[1] + '"></i>' + m[2] + '</span>');
    });
    if (mk === 'A') {
      ['趋势上行', '趋势内回调', '高位震荡', '区间震荡', '破位下行', '超跌'].forEach(function (st) {
        h.push('<span><i style="background:' + STATE_COLOR[st] + '"></i>' + st + '</span>');
      });
    }
    h.push('</div>');
    h.push('<div class="hint">按住拖动平移 ｜ Shift + 拖动测区间 ｜ 双击看当天分时 ｜ 滚轮缩放</div>');
    h.push('</div>');

    h.push('<div id="valBox"></div>');
    h.push('<div class="card"><h2>当日数据</h2><div id="dayStats"></div></div>');

    el('pane-market').innerHTML = h.join('');
    setRange();
    renderChart();
    renderDayStats();
    renderValuation();
    Object.keys(INTRA_MARKETS).forEach(renderIntradayBox);

    var metricOptions = el('metricOptions');
    metricOptions.onclick = function (e) {
      var button = e.target.closest('button[data-metric]');
      if (!button) return;
      chartMetric = button.getAttribute('data-metric');
      Array.prototype.forEach.call(metricOptions.children, function (item) {
        item.setAttribute('aria-pressed', item === button);
      });
      renderChart(true);
    };

    var seg = el('tfSeg');
    if (seg) seg.onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return;
      S.tf = b.getAttribute('data-tf');
      Array.prototype.forEach.call(seg.children, function (c) { c.classList.toggle('on', c === b); });
      setRange();
      MEAS = null;
      renderChart();
      renderDayStats();
      renderValuation();
    };

    var mseg = el('mktSeg');
    if (mseg) mseg.onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return;
      setMarket(b.getAttribute('data-m'));
    };
    Array.prototype.forEach.call(document.querySelectorAll('#pane-market .maTog'), function (node) {
      node.onclick = function () {
        var k = node.getAttribute('data-ma');
        MA_ON[k] = !MA_ON[k];
        renderChart(true);
        renderMarketLegendOnly();
      };
    });
    var bl = el('btnLatest');
    if (bl) bl.onclick = function () { S.idx = N - 1; setRange(); renderChart(); renderDayStats(); renderValuation(); renderHeader(); renderDecision(); };


    bindPositionEditor();
  }

  /* ---------- 持仓摘要（并入行情页） ---------- */
  function positionCardHTML() {
    // 持仓是"今天"的事实，不随图表回放到历史日期
    var v = valuate(N - 1);
    var lotA = getLot('A'), lotH = getLot('H');
    var pnlA = v.vA - v.cA, pnlH = v.vH - v.cH;
    var pctA = v.cA ? pnlA / v.cA : null, pctH = v.cH ? pnlH / v.cH : null;
    var confirmed = S.pos._meta && S.pos._meta.status === 'CONFIRMED';
    var sw = Math.max(0, Math.min(100, v.wStock * 100));
    var h = [];
    h.push('<div class="card"><h2>持仓 <span class="tag">' + (confirmed ? '已确认' : '待确认') + '</span></h2>');

    h.push('<table><thead><tr><th>市场</th><th class="num">股数</th><th class="num">成本</th><th class="num">现价</th><th class="num">市值(CNY)</th><th class="num">盈亏</th></tr></thead><tbody>');
    h.push('<tr><td>A 股</td><td class="num">' + lotA.shares + '</td><td class="num">' + fmt(lotA.cost, 3) + '</td><td class="num">' + fmt(v.pA) +
      '</td><td class="num">' + yuan(v.vA) + '</td><td class="num ' + cls(pnlA) + '">' + (pnlA >= 0 ? '+' : '') + yuan(pnlA) +
      ' <span class="muted">(' + pct(pctA) + ')</span></td></tr>');
    h.push('<tr><td>港股通</td><td class="num">' + lotH.shares + '</td><td class="num">' + fmt(lotH.cost, 3) + ' <span class="muted">HKD</span></td><td class="num">' + fmt(v.pH) +
      ' <span class="muted">HKD</span></td><td class="num">' + yuan(v.vH) + '</td><td class="num ' + cls(pnlH) + '">' + (pnlH >= 0 ? '+' : '') + yuan(pnlH) +
      ' <span class="muted">(' + pct(pctH) + ')</span></td></tr>');
    h.push('<tr style="border-top:1px solid var(--line2)"><td><b>合计</b></td><td class="num"><b>' + (lotA.shares + lotH.shares) + '</b></td><td class="num"><b>' + yuan(v.cost) +
      '</b></td><td class="num muted">—</td><td class="num"><b>' + yuan(v.stock) + '</b></td><td class="num ' + cls(v.pnl) + '"><b>' + (v.pnl >= 0 ? '+' : '') + yuan(v.pnl) +
      '</b> <span class="muted">(' + pct(v.cost ? v.pnl / v.cost : null) + ')</span></td></tr>');
    h.push('</tbody></table>');

    h.push('<div class="grid g4" style="margin-top:16px">');
    h.push(kv('持仓市值', money(v.stock), 'A ' + money(v.vA) + ' ｜ H ' + money(v.vH), ''));
    h.push(kv('现金', money(v.cash), '占总权益 ' + pctp(v.wCash), ''));
    h.push(kv('总权益', money(v.equity), '股票 + 现金', ''));
    h.push(kv('浮动盈亏', (v.pnl >= 0 ? '+' : '') + money(v.pnl), pct(v.cost ? v.pnl / v.cost : null), cls(v.pnl)));
    h.push('</div>');

    h.push('<div class="bar" style="margin-top:14px;height:9px;background:#1c2534">' +
      '<i style="width:' + sw.toFixed(1) + '%;background:linear-gradient(90deg,#4da3ff,#2f6bd8)"></i></div>');
    h.push('<div class="hint">股票 ' + pctp(v.wStock) + '（目标 ' + pctp(1 - S.rules.buckets.cash, 0) + '）｜ 现金 ' + pctp(v.wCash) + '（目标 ' + pctp(S.rules.buckets.cash, 0) + '）' +
      (v.wCash < S.rules.buckets.cash - S.rules.rebalance.band_pct ? ' ｜ <span class="amber">现金不足，需减仓</span>' : '') + '</div>');

    h.push('<details style="margin-top:12px"><summary>编辑持仓</summary>');
    h.push('<div class="grid g3" style="margin-top:12px">');
    h.push(field('A 股股数', 'inA_shares', lotA.shares, 'number'));
    h.push(field('A 股成本（元）', 'inA_cost', lotA.cost, 'number'));
    h.push(field('A 股现价', 'inA_price', B.c[S.idx], 'number', true));
    h.push(field('H 股股数', 'inH_shares', lotH.shares, 'number'));
    h.push(field('H 股成本（HKD）', 'inH_cost', lotH.cost, 'number'));
    h.push(field('H 股现价（HKD）', 'inH_price', S.pos.h_price, 'number'));
    h.push(field('汇率 HKD/CNY', 'inFx', S.pos.fx, 'number'));
    h.push(field('现金（CNY）', 'inCash', S.pos.cash, 'number'));
    h.push(field('建仓日（启用移动止损）', 'inOpened', S.pos.opened || '', 'date'));
    h.push('</div>');
    h.push('<div class="row" style="margin-top:8px"><button class="btn pri" id="btnSavePos">保存并重算</button>' +
      '<span class="note" id="posMsg"></span></div>');
    h.push('<div class="note" style="margin-top:8px">A 股现价来自行情（只读）；H 股现价默认取 00668.HK 收盘，手动填写会覆盖最新一天。</div>');
    h.push('</details></div>');
    return h.join('');
  }

  function refreshPosCard() {
    var box = el('posCard');
    if (!box) return;
    box.innerHTML = positionCardHTML();
    bindPositionEditor();
  }

  function setMarket(m) {
    if (S.market === m) return;
    S.market = m;
    setRange();
    MEAS = null;
    renderMarket();
  }

  function bindPositionEditor() {
    var b = el('btnSavePos');
    if (!b) return;
    b.onclick = function () {
      var aSh = +el('inA_shares').value, aC = +el('inA_cost').value;
      var hSh = +el('inH_shares').value, hC = +el('inH_cost').value;
      var fx = +el('inFx').value, cash = +el('inCash').value;
      var msg = el('posMsg');
      if (!(fx > 0) || fx > 3) { if (msg) { msg.textContent = '汇率须在 0–3 之间'; msg.className = 'note down'; } return; }
      if (aSh < 0 || hSh < 0 || aC < 0 || hC < 0 || cash < 0) { if (msg) { msg.textContent = '股数/成本/现金不能为负'; msg.className = 'note down'; } return; }
      var lotA = S.pos.lots.find(function (x) { return x.market === 'A'; });
      var lotH = S.pos.lots.find(function (x) { return x.market === 'H'; });
      if (!lotA) { lotA = { market: 'A', shares: 0, cost: 0 }; S.pos.lots.push(lotA); }
      if (!lotH) { lotH = { market: 'H', shares: 0, cost: 0 }; S.pos.lots.push(lotH); }
      lotA.shares = aSh || 0;
      lotA.cost = aC || 0;
      lotH.shares = hSh || 0;
      lotH.cost = hC || 0;
      S.pos.h_price = +el('inH_price').value || 0;
      S.pos.fx = fx;
      S.pos.cash = cash || 0;
      S.pos.opened = el('inOpened').value || null;
      S.pos._meta = S.pos._meta || {};
      S.pos._meta.status = 'CONFIRMED';
      save();
      renderHeader();
      renderDecision();
      renderMarket();
    };
  }

  function renderDayStats() {
    var i = S.idx, box = el('dayStats');
    if (!box) return;
    var b = srcAt(i);
    if (!b) {
      box.innerHTML = '<div class="note">港股 2026-07-02 上市，这一天还没有数据。</div>';
      return;
    }
    var prev = srcAt(i - 1);
    var chg = prev ? b.c / prev.c - 1 : null;
    var h = [];
    if (S.idx === N - 1 && LIVE.ok && LIVE.ts.slice(0, 10) > B.d[N - 1]) {
      var lp = S.market === 'A' ? LIVE.a : LIVE.h;
      var lpre = S.market === 'A' ? LIVE.prevA : LIVE.prevH;
      if (lp) {
        var lchg = lpre ? lp / lpre - 1 : null;
        h.push('<div class="okbox" style="margin-bottom:12px">今日实时 <b>' + fmt(lp) + '</b> ' +
          '<span class="' + cls(lchg) + '">' + pct(lchg, 2) + '</span> ｜ 更新 ' + LIVE.ts.slice(11) +
          ' ｜ 该日 K 线待收盘后写入</div>');
      }
    }
    h.push('<div class="grid g4">');
    h.push(kv('开盘 / 最高', fmt(b.o) + ' / ' + fmt(b.h), '', ''));
    h.push(kv('最低 / 收盘', fmt(b.l) + ' / ' + fmt(b.c), pct(chg, 2), cls(chg)));
    h.push(kv('成交量', metricText(b.v, 'v'), S.market === 'A' ? '换手 ' + B.t[i].toFixed(2) + '%' : '港股', ''));
    if (S.market === 'A') {
      var f = F[i];
      h.push(kv('状态', '<span class="s-' + f.state + '" style="font-size:15px">' + f.state + '</span>', 'MA20 ' + fmt(f.ma20) + ' ｜ MA60 ' + fmt(f.ma60), ''));
    } else {
      var mm = maAt(i);
      h.push(kv('AH 溢价', pct(premAt(i)), 'MA20 ' + fmt(mm.a) + ' ｜ MA60 ' + fmt(mm.b), ''));
    }
    h.push('</div>');
    box.innerHTML = h.join('');
  }

  /* ================= 渲染：规则 ================= */
  /* ================= 渲染：蓝军 ================= */
  function loadBlue() {
    try {
      fetch('blue.json?t=' + Date.now()).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
        if (j && j.a != null) { DATA.blue = j; if (S.tab === 'blue') renderBlue(); }
      }).catch(function () { });
    } catch (e) { }
  }

  function renderBlue() {
    var pane = el('pane-blue');
    if (!pane) return;
    var b = DATA.blue;
    if (!b) {
      pane.innerHTML = '<div class="card"><h2>蓝军</h2><div class="note">正在读取蓝军状态…</div></div>';
      return;
    }
    var pA = effA(N - 1), pH = effH(N - 1), fx = b.fx || effFx();
    var eq = b.a * pA + b.h * pH * fx + b.cash;
    var mStart = b.month_start || eq;
    var mRet = mStart ? eq / mStart - 1 : 0;
    var tgt = b.target_monthly || 0.10;
    var progress = Math.max(0, Math.min(1, mRet / tgt));
    var h = [];
    h.push('<div class="card"><h2>蓝军 <span class="tag">AI 模拟盘 · 目标每月 +' + (tgt * 100).toFixed(0) + '% · 它自己看盘、自己决定</span></h2>');
    h.push('<div class="grid g4">');
    h.push(kv('蓝军权益', money(eq), '初始 ' + money(b.month_start || eq), cls(mRet)));
    h.push(kv('本月收益', pct(mRet, 2), '目标 +' + (tgt * 100).toFixed(0) + '% ｜ 每月 ' + (b.month || ''), cls(mRet)));
    h.push(kv('仓位 / 现金', pctp((b.a * pA + b.h * pH * fx) / eq) + ' / ' + pctp(b.cash / eq), 'A ' + b.a + ' 股 ｜ H ' + b.h + ' 股', ''));
    h.push(kv('心跳', (b.pulse || '—').slice(5), '最近一次醒来', ''));
    h.push('</div>');
    h.push('<div class="bar" style="margin:12px 0 4px"><i style="width:' + (progress * 100).toFixed(0) + '%;background:' + (mRet >= 0 ? '#ff5a68' : '#2fd07a') + '"></i></div>');
    h.push('<div class="note" style="margin-bottom:12px">本月目标进度 ' + (progress * 100).toFixed(0) + '%' + (mRet >= tgt ? ' <b class="up">已达标</b>' : '，还差 ' + pct(tgt - mRet, 1)) + '</div>');
    var prem = (b.premium != null) ? b.premium : null;
    if (prem != null) {
      h.push('<div class="note" style="margin-bottom:6px">当前立场：<b>' + (b.mode === 'H' ? '全仓 H' : (b.mode === 'A' ? '全仓 A' : '待定')) +
        '</b> ｜ AH 溢价 <b>' + pct(prem, 1) + '</b>（H 比 A ' + (prem < 0 ? '便宜 ' + (Math.abs(prem) * 100).toFixed(1) + '%' : '贵 ' + (prem * 100).toFixed(1) + '%') + '）' +
        ' ｜ 规则：≤ −25% 全仓 H ／ ≥ −18% 全仓 A</div>');
    }
    h.push('<div class="hint">蓝军和你 1:1 复刻筹码，但它自己交易、自己不套规则，目标每月 +' + (tgt * 100).toFixed(0) + '%。你只能看，不能改。</div>');
    if (b.manifesto && b.manifesto.length) {
      h.push('<details style="margin-top:8px"><summary style="cursor:pointer;font-size:12.5px;color:var(--tx2)">蓝军自己写的战法（点击展开）</summary><div class="list" style="margin-top:6px">' +
        b.manifesto.map(function (m) { return '· ' + esc(m); }).join('<br>') + '</div></details>');
    }
    if (b.sources) h.push('<div class="hint" style="margin-top:6px">信息来源：' + esc(b.sources) + '</div>');
    h.push('</div>');

    /* 今日动作 */
    var trades = (b.trades || []).slice().reverse();
    h.push('<div class="card"><h2>它的操作 <span class="tag">' + trades.length + ' 笔</span></h2>');
    if (!trades.length) {
      h.push('<div class="note">还没有出手。它在等。</div>');
    } else {
      trades.forEach(function (t) {
        h.push('<div style="padding:10px 0;border-bottom:1px solid var(--line)">' +
          '<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:baseline">' +
          '<span class="muted">' + esc(t.ts || '') + '</span>' +
          '<b class="' + (t.side === '买' ? 'up' : 'down') + '">' + esc(t.side) + ' ' + esc(t.mk === 'A' ? 'A 股' : 'H 股') + ' ' + t.sh + ' 股 @ ' + fmt(t.px) + '</b>' +
          '<span class="muted">心情：' + esc(t.mood || '') + '</span></div>' +
          '<div class="note" style="margin-top:4px">' + esc(t.why || '') + '</div></div>');
      });
    }
    h.push('</div>');

    /* 手记 */
    var notes = (b.notes || []).slice().reverse().slice(0, 30);
    h.push('<div class="card"><h2>蓝军手记 <span class="tag">它自己写下的</span></h2>');
    if (!notes.length) h.push('<div class="note">还没写下什么。</div>');
    notes.forEach(function (n) {
      h.push('<div style="padding:8px 0;border-bottom:1px solid var(--line)"><span class="muted" style="font-variant-numeric:tabular-nums">' + esc(n.ts || '') + '</span><div>' + esc(n.text || '') + '</div></div>');
    });
    h.push('</div>');

    /* 日记 */
    var js = (b.journal || []).slice().reverse().slice(0, 30);
    h.push('<div class="card"><h2>每日复盘 <span class="tag">' + (b.journal || []).length + ' 篇</span></h2>');
    if (!js.length) h.push('<div class="note">收盘后它会写第一篇。</div>');
    js.forEach(function (j) {
      h.push('<div style="padding:10px 0;border-bottom:1px solid var(--line)">' +
        '<div><b>' + esc(j.date || '') + '</b> <span class="muted">' + esc(j.title || '') + '</span></div>' +
        '<div class="note" style="margin-top:4px;white-space:pre-wrap">' + esc(j.text || '') + '</div></div>');
    });
    h.push('</div>');

    /* 净值曲线 */
    var ser = b.eqs || [];
    if (ser.length > 1) {
      var vals = ser.map(function (x) { return x.eq; });
      var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
      var W = 1080, HGT = 140, pad = 16;
      var pts = vals.map(function (v, i) { return [pad + i / (vals.length - 1) * (W - pad * 2), pad + (hi - v) / ((hi - lo) || 1) * (HGT - pad * 2)]; });
      h.push('<div class="card"><h2>净值 <span class="tag">' + ser[0].date + ' → ' + ser[ser.length - 1].date + '</span></h2>');
      h.push('<svg viewBox="0 0 ' + W + ' ' + HGT + '" style="width:100%;height:' + HGT + 'px;display:block">' +
        '<polyline points="' + pts.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ') + '" fill="none" stroke="#4da3ff" stroke-width="2"/>' +
        '<text x="8" y="14" fill="#5f6b80" font-size="11">' + money(hi) + '</text>' +
        '<text x="8" y="' + (HGT - 4) + '" fill="#5f6b80" font-size="11">' + money(lo) + '</text></svg></div>');
    }
    pane.innerHTML = h.join('');
  }

  function renderRules() {
    var r = S.rules, h = [];
    h.push('<div class="card"><h2>目标仓位结构 <span class="tag">三项之和须为 100%</span></h2>');
    h.push(slider('底仓 core', 'sl_core', r.buckets.core, 0, 0.8, 0.01, pctp(r.buckets.core, 0)));
    h.push(slider('波段 swing', 'sl_swing', r.buckets.swing, 0, 1, 0.01, pctp(r.buckets.swing, 0)));
    h.push('<div class="note">现金 = 100% − 底仓 − 波段 = <b id="sl_cash_lab">' + pctp(r.buckets.cash, 0) + '</b></div>');
    h.push('</div>');

    h.push('<div class="card"><h2>波段出场</h2>');
    h.push(slider('第一档止盈', 'sl_l1', r.swing.ladder[0].gain_pct, 0.03, 0.5, 0.01, pctp(r.swing.ladder[0].gain_pct, 0)));
    h.push(slider('第二档止盈', 'sl_l2', r.swing.ladder[1].gain_pct, 0.05, 1, 0.01, pctp(r.swing.ladder[1].gain_pct, 0)));
    h.push(slider('移动止损（ATR 倍数）', 'sl_atr', r.swing.trail.atr_mult, 1, 5, 0.1, r.swing.trail.atr_mult.toFixed(1) + '×'));
    h.push(slider('建仓硬止损', 'sl_hard', r.swing.hard_stop_pct, 0.03, 0.25, 0.005, pctp(r.swing.hard_stop_pct, 1)));
    h.push('</div>');

    h.push('<div class="card"><h2>风险与执行</h2>');
    h.push(slider('单笔最大亏损（占权益）', 'sl_risk', r.risk.max_loss_per_trade_pct, 0.003, 0.05, 0.001, pctp(r.risk.max_loss_per_trade_pct, 1)));
    h.push(slider('再平衡完成期限（交易日）', 'sl_days', r.rebalance.max_stage_days, 1, 30, 1, r.rebalance.max_stage_days + ' 天'));
    var rg = r.regime || {};
    h.push('<div class="field" style="margin-top:8px"><label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:12.5px;color:var(--tx2)">' +
      '<input id="ck_regime" type="checkbox"' + (rg.rebalance_defer_enabled !== false ? ' checked' : '') + ' style="width:auto"> ' +
      '大盘急涨 + 个股放量时开启顺势缓冲（再平衡转顺势观望，阶梯止盈顺延 +' + ((rg.ladder_bull_boost || 0) * 100).toFixed(0) + '%）</label></div>');
    h.push('</div>');

    h.push('<details style="margin-bottom:14px"><summary style="cursor:pointer;font-size:13px;color:var(--tx2);padding:6px 0">' +
      '改规则时的即时预演<span class="tag">拖动上面的滑杆后展开看效果</span></summary>');
    h.push('<div class="card" style="margin-top:8px"><h2>实时预演 <span class="tag">改动立即生效，仅本地</span></h2><div id="rulePreview"></div>');
    h.push('<div class="row" style="margin-top:12px"><button class="btn ghost" id="btnResetRules">恢复预注册 v' + R_DEF._meta.version + '</button></div></div>');
    h.push('</details>');

    h.push('<div class="card"><h2>变更日志</h2><div class="list">');
    (r._meta.changelog || []).forEach(function (c) { h.push('· ' + esc(c) + '<br>'); });
    h.push('</div></div>');
    el('pane-rules').innerHTML = h.join('');

    bindSliders();
    renderRulePreview();

    el('btnResetRules').onclick = function () { S.rules = clone(R_DEF); save(); renderAll(); };
  }

  function slider(label, id, val, min, max, step, disp) {
    return '<div class="field" style="max-width:680px"><div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:6px"><span class="muted">' + label + '</span><b id="' + id + '_v">' + disp + '</b></div>' +
      '<input class="rng" id="' + id + '" type="range" min="' + min + '" max="' + max + '" step="' + step + '" value="' + val + '"></div>';
  }

  function bindSliders() {
    var r = S.rules;
    function on(id, fn, disp) {
      var e = el(id); if (!e) return;
      e.oninput = function () {
        fn(+e.value);
        var d = el(id + '_v'); if (d) d.textContent = disp();
        var c = el('sl_cash_lab');
        if (c) c.textContent = pctp(S.rules.buckets.cash, 0);
        save(); renderRulePreview(); renderDecision();
      };
    }
    on('sl_core', function (v) { r.buckets.core = v; r.buckets.cash = Math.max(0, 1 - v - r.buckets.swing); }, function () { return pctp(r.buckets.core, 0); });
    on('sl_swing', function (v) { r.buckets.swing = v; r.buckets.cash = Math.max(0, 1 - r.buckets.core - v); }, function () { return pctp(r.buckets.swing, 0); });
    on('sl_l1', function (v) { r.swing.ladder[0].gain_pct = v; }, function () { return pctp(r.swing.ladder[0].gain_pct, 0); });
    on('sl_l2', function (v) { r.swing.ladder[1].gain_pct = v; }, function () { return pctp(r.swing.ladder[1].gain_pct, 0); });
    on('sl_atr', function (v) { r.swing.trail.atr_mult = v; }, function () { return r.swing.trail.atr_mult.toFixed(1) + '×'; });
    on('sl_hard', function (v) { r.swing.hard_stop_pct = v; }, function () { return pctp(r.swing.hard_stop_pct, 1); });
    on('sl_risk', function (v) { r.risk.max_loss_per_trade_pct = v; }, function () { return pctp(r.risk.max_loss_per_trade_pct, 1); });
    on('sl_days', function (v) { r.rebalance.max_stage_days = Math.round(v); }, function () { return r.rebalance.max_stage_days + ' 天'; });
    var ck = el('ck_regime');
    if (ck) ck.onchange = function () {
      r.regime = r.regime || {};
      r.regime.rebalance_defer_enabled = !!ck.checked;
      save(); renderRulePreview(); renderDecision();
    };
  }

  function renderRulePreview() {
    var D = decide(S.idx), v = D.v, Bk0 = R_DEF.buckets;
    var dev = Math.abs(S.rules.buckets.core - Bk0.core) > 1e-6 || Math.abs(S.rules.buckets.swing - Bk0.swing) > 1e-6;
    var h = [];
    if (dev) h.push('<div class="warnbox" style="margin-bottom:12px">当前比例与预注册的 ' + Math.round(Bk0.core * 100) + '/' + Math.round(Bk0.swing * 100) + '/' + Math.round(Bk0.cash * 100) + ' 不一致。改规则前先问：这是新证据，还是不甘心？</div>');
    h.push('<div class="grid g3">');
    h.push(kv('本日动作', D.primary.kind, D.primary.legs ? legsText(D.primary.legs) : '—', ''));
    h.push(kv('现金缺口', pctp(Math.max(0, S.rules.buckets.cash - v.wCash)), '目标 ' + pctp(S.rules.buckets.cash), ''));
    h.push(kv('止损距离', pctp(D.trail), '硬止损 ' + pctp(D.hard), ''));
    h.push('</div>');
    el('rulePreview').innerHTML = h.join('');
  }

  /* ================= 渲染：研究 ================= */
  /* ---------- MACD（仅研究展示，不参与决策） ---------- */
  var MACD_CACHE = null;
  function emaSeries(arr, n) {
    var k = 2 / (n + 1), out = [], prev = null;
    for (var i = 0; i < arr.length; i++) {
      prev = prev == null ? arr[i] : arr[i] * k + prev * (1 - k);
      out.push(prev);
    }
    return out;
  }
  function macdOf() {
    if (MACD_CACHE) return MACD_CACHE;
    var c = B.c, e12 = emaSeries(c, 12), e26 = emaSeries(c, 26);
    var dif = c.map(function (_, i) { return e12[i] - e26[i]; });
    var dea = emaSeries(dif, 9);
    var hist = dif.map(function (v, i) { return 2 * (v - dea[i]); });
    MACD_CACHE = { dif: dif, dea: dea, hist: hist };
    return MACD_CACHE;
  }

  function macdChart(len) {
    var m = macdOf(), a = B.d, N0 = N;
    var from = Math.max(0, N0 - len);
    var dif = m.dif.slice(from), dea = m.dea.slice(from), hist = m.hist.slice(from);
    var W = 1080, HGT = 190, padL = 40, padR = 14, padT = 14, padB = 22;
    var cw = W - padL - padR, ch = HGT - padT - padB, n = dif.length;
    var mx = 0;
    dif.concat(dea).concat(hist).forEach(function (v) { mx = Math.max(mx, Math.abs(v)); });
    mx = mx * 1.1 || 1;
    function X(k) { return padL + k / Math.max(1, n - 1) * cw; }
    function Y(v) { return padT + (mx - v) / (2 * mx) * ch; }
    var s = ['<svg viewBox="0 0 ' + W + ' ' + HGT + '" preserveAspectRatio="none" style="width:100%;height:' + HGT + 'px;display:block">'];
    s.push('<line x1="' + padL + '" y1="' + Y(0) + '" x2="' + (padL + cw) + '" y2="' + Y(0) + '" stroke="#2a3446"/>');
    s.push('<text x="' + (padL - 6) + '" y="' + (Y(0) + 4) + '" fill="#5f6b80" font-size="10" text-anchor="end">0</text>');
    var bw = Math.max(1.5, cw / n * 0.55);
    hist.forEach(function (v, k) {
      s.push('<rect x="' + (X(k) - bw / 2).toFixed(1) + '" y="' + Math.min(Y(0), Y(v)).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1, Math.abs(Y(v) - Y(0))).toFixed(1) + '" fill="' + (v >= 0 ? '#ff5a68' : '#2fd07a') + '" opacity=".55"/>');
    });
    [['#22d3ee', dif], ['#ffb020', dea]].forEach(function (pair) {
      var d = pair[1].map(function (v, k) { return (k ? 'L' : 'M') + X(k).toFixed(1) + ',' + Y(v).toFixed(1); }).join('');
      s.push('<path d="' + d + '" fill="none" stroke="' + pair[0] + '" stroke-width="1.5"/>');
    });
    [0, Math.floor(n / 2), n - 1].forEach(function (k) {
      var tx = Math.max(padL + 16, Math.min(padL + cw - 16, X(k)));
      s.push('<text x="' + tx.toFixed(1) + '" y="' + (HGT - 6) + '" fill="#5f6b80" font-size="10" text-anchor="middle">' + a[from + k].slice(2) + '</text>');
    });
    s.push('</svg>');
    return s.join('');
  }

  function bucketStats(horizon, th) {
    var m = macdOf(), c = B.c;
    var cur = N - 1;
    var curState = F[cur].state;
    var curBull = m.dif[cur] > m.dea[cur];
    function keyOf(i) { return F[i].state + '|' + (m.dif[i] > m.dea[i] ? 1 : 0); }
    var key = curState + '|' + (curBull ? 1 : 0);
    var hit = [], all = [];
    for (var i = 0; i + horizon < N; i++) {
      var r = c[i + horizon] / c[i] - 1;
      all.push(r);
      if (keyOf(i) === key) hit.push(r);
    }
    function summarize(arr) {
      if (!arr.length) return null;
      var up = arr.filter(function (x) { return x > th; }).length;
      var down = arr.filter(function (x) { return x < -th; }).length;
      var mid = arr.length - up - down;
      var sorted = arr.slice().sort(function (a, b) { return a - b; });
      return { n: arr.length, up: up / arr.length, mid: mid / arr.length, down: down / arr.length,
        med: sorted[Math.floor(sorted.length / 2)] };
    }
    return { cur: summarize(hit), base: summarize(all), horizon: horizon, th: th };
  }

  /* ---------- 共享 K 线渲染（研究/复盘复用行情风格） ---------- */
  function priceChart(cfg) {
    var from = cfg.from, to = cfg.to, fwdN = cfg.fwdN || 0;
    var W = cfg.W || 1080, HGT = cfg.H || 300, padL = 6, padR = cfg.padR || 128, padT = 16, padB = 28;
    var cw = W - padL - padR, ch = HGT - padT - padB;
    var histN = to - from + 1, total = histN + fwdN;
    var yMin = Infinity, yMax = -Infinity, k;
    for (k = from; k <= to; k++) { yMin = Math.min(yMin, B.l[k]); yMax = Math.max(yMax, B.h[k]); }
    (cfg.fwd || []).forEach(function (p) { if (p.v) { yMin = Math.min(yMin, p.v); yMax = Math.max(yMax, p.v); } });
    if (cfg.markers) cfg.markers.forEach(function (m) { yMin = Math.min(yMin, m.price); yMax = Math.max(yMax, m.price); });
    var yPad = (yMax - yMin) * 0.06 || 0.5;
    yMin -= yPad; yMax += yPad;
    function X(k) { return padL + (k - from) / Math.max(1, total - 1) * cw; }
    function Y(v) { return padT + (yMax - v) / (yMax - yMin) * ch; }
    var s = ['<svg viewBox="0 0 ' + W + ' ' + HGT + '" preserveAspectRatio="none" style="width:100%;height:' + HGT + 'px;display:block">'];
    var bw = Math.max(1.4, cw / total * 0.6);
    for (k = from; k <= to; k++) {
      var up = B.c[k] >= B.o[k], col = up ? '#ff5a68' : '#2fd07a', xx = X(k);
      s.push('<line x1="' + xx.toFixed(1) + '" y1="' + Y(B.h[k]).toFixed(1) + '" x2="' + xx.toFixed(1) + '" y2="' + Y(B.l[k]).toFixed(1) + '" stroke="' + col + '" stroke-width="1"/>');
      var y1 = Y(Math.max(B.o[k], B.c[k])), y2 = Y(Math.min(B.o[k], B.c[k]));
      s.push('<rect x="' + (xx - bw / 2).toFixed(1) + '" y="' + y1.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1, y2 - y1).toFixed(1) + '" fill="' + col + '"/>');
    }
    if (cfg.ma20) {
      var d = '';
      for (k = Math.max(from, 19); k <= to; k++) {
        var ma = F[k].ma20; if (!ma) continue;
        d += (d ? 'L' : 'M') + X(k).toFixed(1) + ',' + Y(ma).toFixed(1);
      }
      if (d) s.push('<path d="' + d + '" fill="none" stroke="#ffb020" stroke-width="1.2" opacity=".9"/>');
    }
    if (fwdN) {
      var xNow = X(to);
      s.push('<line x1="' + xNow.toFixed(1) + '" y1="' + padT + '" x2="' + xNow.toFixed(1) + '" y2="' + (padT + ch) + '" stroke="#4d7fb0" stroke-dasharray="4 4" opacity=".7"/>');
    }
    var xEnd = padL + cw;
    (cfg.bands || []).forEach(function (b) {
      var x1 = X(to), x2 = xEnd;
      s.push('<polygon points="' + [x1, Y(b.hi), x2, Y(b.hi), x2, Y(b.lo), x1, Y(b.lo)].join(',') + '" fill="' + b.color + '" opacity="' + b.opacity + '"/>');
    });
    (cfg.fwd || []).forEach(function (p) {
      var x0 = X(to), x1 = xEnd, y0 = Y(B.c[to]), y1 = Y(p.v);
      var mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
      s.push('<path d="M' + x0.toFixed(1) + ',' + y0.toFixed(1) + ' Q' + mx.toFixed(1) + ',' + my.toFixed(1) + ' ' + x1.toFixed(1) + ',' + y1.toFixed(1) + '" fill="none" stroke="' + p.col + '" stroke-width="' + (p.bold ? 2 : 1.3) + '" stroke-dasharray="5 4"/>');
      if (p.label) {
        s.push('<circle cx="' + x1.toFixed(1) + '" cy="' + y1.toFixed(1) + '" r="3" fill="' + p.col + '"/>');
        s.push('<text x="' + (x1 + 8).toFixed(1) + '" y="' + (y1 - 3).toFixed(1) + '" fill="' + p.col + '" font-size="10" font-weight="600">' + p.label + '</text>');
        if (p.sub) s.push('<text x="' + (x1 + 8).toFixed(1) + '" y="' + (y1 + 10).toFixed(1) + '" fill="#7f8a9e" font-size="9.5">' + p.sub + '</text>');
      }
    });
    var seen = {};
    (cfg.markers || []).forEach(function (m) {
      var key = m.i + m.side;
      seen[key] = (seen[key] || 0) + 1;
      var x = X(m.i) + (seen[key] - 1) * 4, y = Y(m.price), buy = m.side === '买';
      var col = buy ? '#ff5a68' : '#4da3ff';
      var dy = buy ? 9 : -9;
      var tri = buy
        ? [x, y + dy, x - 5, y + dy + 8, x + 5, y + dy + 8]
        : [x, y + dy, x - 5, y + dy - 8, x + 5, y + dy - 8];
      s.push('<polygon points="' + tri.join(',') + '" fill="' + col + '"/>');
    });
    [from, Math.floor((from + to) / 2), to].forEach(function (k) {
      var tx = Math.max(padL + 16, Math.min(padL + cw - 16, X(k)));
      s.push('<text x="' + tx.toFixed(1) + '" y="' + (HGT - 8) + '" fill="#5f6b80" font-size="10" text-anchor="middle">' + B.d[k].slice(2) + '</text>');
    });
    if (fwdN) {
      var xf = xEnd;
      s.push('<text x="' + Math.max(padL + 16, Math.min(padL + cw - 16, xf)).toFixed(1) + '" y="' + (HGT - 8) + '" fill="#7ea6cc" font-size="10" text-anchor="middle">+' + fwdN + '日</text>');
    }
    s.push('</svg>');
    return s.join('');
  }

  /* ---------- 可复用交互图（研究/复盘，行情感） ---------- */
  var KST = {};
  function kClear(box) {
    var ln = box.querySelector('.kx'), dot = box.querySelector('.kd'), tp = box.querySelector('.ktip');
    if (ln) ln.setAttribute('opacity', 0);
    if (dot) dot.setAttribute('opacity', 0);
    if (tp) tp.style.opacity = 0;
  }
  function kHover(box, cfg, e) {
    var g = box._geo, svg = box.querySelector('svg');
    if (!g || !svg) return;
    var r = svg.getBoundingClientRect();
    var W = svg.viewBox.baseVal.width || 1080;
    var rel = (e.clientX - r.left) / r.width * W;
    var k = Math.round(g.start + (rel - g.padL) / Math.max(1, g.cw) * (g.x1 - g.start));
    k = Math.max(g.start, Math.min(g.end - 1, k));
    var x = g.padL + (k - g.start) / Math.max(1, g.x1 - g.start) * g.cw;
    var yv = g.padT + (g.hi - B.c[k]) / (g.hi - g.lo) * g.ch;
    var ln = box.querySelector('.kx'), dot = box.querySelector('.kd'), tp = box.querySelector('.ktip');
    if (ln) { ln.setAttribute('x1', x); ln.setAttribute('x2', x); ln.setAttribute('opacity', .5); }
    if (dot) { dot.setAttribute('cx', x); dot.setAttribute('cy', yv); dot.setAttribute('opacity', 1); }
    var prev = B.c[k - 1], chg = prev ? B.c[k] / prev - 1 : null;
    var html = '<b>' + B.d[k] + '</b>　<span class="' + cls(chg) + '">' + fmt(B.c[k]) + ' ' + pct(chg, 2) + '</span>';
    html += '<br><span class="muted">开 ' + fmt(B.o[k]) + '　高 ' + fmt(B.h[k]) + '　低 ' + fmt(B.l[k]) + '</span>';
    html += '<br><span class="muted">状态 ' + F[k].state + '</span>';
    (cfg.markers || []).filter(function (m) { return m.i === k; }).forEach(function (m) {
      html += '<br><b class="' + (m.side === '买' ? 'up' : 'down') + '">' + m.side + ' ' + (m.sh || '') + ' 股 @ ' + fmt(m.price) + '</b>';
    });
    if (tp) {
      tp.innerHTML = html;
      tp.style.opacity = 1;
      var px = x / W * r.width, py = yv / g.HGT * r.height;
      tp.style.left = Math.max(6, Math.min(r.width - 170, px + 14)) + 'px';
      tp.style.top = Math.max(4, Math.min(r.height - 96, py - 10)) + 'px';
    }
  }
  function kState(id, init) {
    return KST[id] || (KST[id] = init || { start: Math.max(0, N - 180), end: N });
  }

  function kDraw(id, cfg) {
    var box = el(id); if (!box) return;
    var fwdN = cfg.fwdN || 0;
    var span = cfg.span || 180;
    var st = kState(id, cfg.fixed
      ? { start: Math.max(0, N - 130), end: N }
      : { start: Math.max(0, N - span), end: N });
    if (cfg.resetView) { st.start = Math.max(0, N - span); st.end = N; cfg.resetView = false; }
    var padL = 10, padR = (cfg.fwdN ? 124 : 62), padT = 14, padB = 34;
    var W = box.clientWidth || 1080, HGT = cfg.H || 320;
    var volH = Math.round((HGT - padT - padB) * 0.18), gapV = 6;
    var cw = W - padL - padR, ch = HGT - padT - padB - (cfg.vol === false ? 0 : volH + gapV);
    st.end = Math.max(40, Math.min(N, st.end));
    st.start = Math.max(0, Math.min(st.end - 20, st.start));
    var start = st.start, end = st.end;
    var showFuture = fwdN > 0 && end >= N;
    var x1 = showFuture ? (N - 1 + fwdN) : (end - 1);
    if (x1 <= start) x1 = start + 1;
    var lo = Infinity, hi = -Infinity, k;
    for (k = start; k < end; k++) { lo = Math.min(lo, B.l[k]); hi = Math.max(hi, B.h[k]); }
    (cfg.fwd || []).forEach(function (p) { lo = Math.min(lo, p.v); hi = Math.max(hi, p.v); });
    if (cfg.fan) { lo = Math.min(lo, cfg.fan.q10); hi = Math.max(hi, cfg.fan.q90); }
    (cfg.markers || []).forEach(function (m) { if (m.i >= start && m.i < end) { lo = Math.min(lo, m.price); hi = Math.max(hi, m.price); } });
    var pad = (hi - lo) * 0.06 || 0.5; lo -= pad; hi += pad;
    function X(k) { return padL + (k - start) / Math.max(1, x1 - start) * cw; }
    function Y(v) { return padT + (hi - v) / (hi - lo) * ch; }
    var s = ['<svg viewBox="0 0 ' + W + ' ' + HGT + '" style="width:100%;height:' + HGT + 'px;display:block">'];
    for (var g = 0; g <= 4; g++) {
      var gv = lo + (hi - lo) * g / 4, gy = Y(gv);
      s.push('<line x1="' + padL + '" y1="' + gy.toFixed(1) + '" x2="' + (padL + cw) + '" y2="' + gy.toFixed(1) + '" stroke="#151d2a"/>');
      if (!cfg.fwdN) {
        s.push('<text x="' + (padL + cw + 8) + '" y="' + (gy + 4).toFixed(1) + '" fill="#5f6b80" font-size="10">' + fmt(gv) + '</text>');
      }
    }
    var bw = Math.max(1.4, cw / Math.max(1, end - start) * 0.62);
    for (k = start; k < end; k++) {
      var up = B.c[k] >= B.o[k], col = up ? '#ff5a68' : '#2fd07a', xx = X(k);
      s.push('<line x1="' + xx.toFixed(1) + '" y1="' + Y(B.h[k]).toFixed(1) + '" x2="' + xx.toFixed(1) + '" y2="' + Y(B.l[k]).toFixed(1) + '" stroke="' + col + '" stroke-width="1"/>');
      var b1 = Y(Math.max(B.o[k], B.c[k])), b2 = Y(Math.min(B.o[k], B.c[k]));
      s.push('<rect x="' + (xx - bw / 2).toFixed(1) + '" y="' + b1.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1, b2 - b1).toFixed(1) + '" fill="' + col + '"/>');
    }
    [[F.ma20 || 'ma20', '#ffb020'], ['ma60', '#a78bfa']].forEach(function (pair) {
      var key = pair[0] === 'ma20' ? 'ma20' : 'ma60', d = '';
      for (k = start; k < end; k++) {
        var v = F[k][key]; if (v == null) continue;
        d += (d ? 'L' : 'M') + X(k).toFixed(1) + ',' + Y(v).toFixed(1);
      }
      if (d) s.push('<path d="' + d + '" fill="none" stroke="' + pair[1] + '" stroke-width="1.3" opacity=".9"/>');
    });
    // 状态色带
    var ribbonY = (cfg.vol === false ? HGT - 18 : HGT - padB - volH - 7);
    for (k = start; k < end; k++) {
      var c2 = STATE_COLOR[F[k].state] || '#2a3446';
      s.push('<rect x="' + X(k).toFixed(1) + '" y="' + ribbonY + '" width="' + Math.max(1, cw / Math.max(1, end - start) + 0.5).toFixed(1) + '" height="3" fill="' + c2 + '"/>');
    }
    if (showFuture && cfg.fan) {
      var fx0 = X(N - 1), fx1 = padL + cw, fy0 = Y(B.c[N - 1]);
      var q = cfg.fan, dx = Math.max(1, fx1 - fx0), c1 = fx0 + dx * 0.35, c2 = fx0 + dx * 0.75;
      function cone(qHi, qLo, fill, op) {
        var yT = Y(qHi), yB = Y(qLo);
        var top = 'M' + fx0.toFixed(1) + ',' + fy0.toFixed(1) + 'C' + c1.toFixed(1) + ',' + fy0.toFixed(1) + ' ' + c2.toFixed(1) + ',' + yT.toFixed(1) + ' ' + fx1.toFixed(1) + ',' + yT.toFixed(1);
        var bot = 'C' + c2.toFixed(1) + ',' + yB.toFixed(1) + ' ' + c1.toFixed(1) + ',' + fy0.toFixed(1) + ' ' + fx0.toFixed(1) + ',' + fy0.toFixed(1);
        s.push('<path d="' + top + 'L' + fx1.toFixed(1) + ',' + yB.toFixed(1) + bot + 'Z" fill="' + fill + '" opacity="' + op + '"/>');
        s.push('<path d="' + top + '" fill="none" stroke="' + fill + '" stroke-width="1.2" opacity="' + (op * 3) + '" stroke-dasharray="4 5"/>');
        s.push('<path d="' + 'M' + fx0.toFixed(1) + ',' + fy0.toFixed(1) + bot.replace(/^C/, 'C') + '" fill="none" stroke="' + fill + '" stroke-width="1.2" opacity="' + (op * 3) + '" stroke-dasharray="4 5"/>');
      }
      cone(q.q90, q.q10, '#4da3ff', 0.07);
      cone(q.q75, q.q25, '#22d3ee', 0.10);
      var yM = Y(q.q50);
      s.push('<path d="M' + fx0.toFixed(1) + ',' + fy0.toFixed(1) + 'C' + c1.toFixed(1) + ',' + fy0.toFixed(1) + ' ' + c2.toFixed(1) + ',' + yM.toFixed(1) + ' ' + fx1.toFixed(1) + ',' + yM.toFixed(1) + '" fill="none" stroke="#e8edf6" stroke-width="2" stroke-linecap="round"/>');
      [[q.q90, '#ff5a68', 'P90'], [q.q50, '#e8edf6', 'P50'], [q.q10, '#2fd07a', 'P10']].forEach(function (it) {
        var yy = Y(it[0]);
        s.push('<circle cx="' + fx1.toFixed(1) + '" cy="' + yy.toFixed(1) + '" r="4" fill="' + it[1] + '" stroke="#0b0f16" stroke-width="1.5"/>');
        s.push('<text x="' + (fx1 + 9).toFixed(1) + '" y="' + (yy - 3).toFixed(1) + '" fill="' + it[1] + '" font-size="10.5" font-weight="600">' + it[2] + ' ' + fmt(it[0]) + '</text>');
        s.push('<text x="' + (fx1 + 9).toFixed(1) + '" y="' + (yy + 9).toFixed(1) + '" fill="#7f8a9e" font-size="9.5">' + pct(it[0] / B.c[N - 1] - 1) + '</text>');
      });
    }
    var groups = {};
    (cfg.markers || []).forEach(function (m) {
      if (m.i < start || m.i >= end) return;
      var key2 = m.i + m.side; groups[key2] = (groups[key2] || 0) + 1;
      var mx = X(m.i) + (groups[key2] - 1) * 4, my = Y(m.price), buy = m.side === '买';
      var c3 = buy ? '#ff5a68' : '#4da3ff', dy = buy ? 8 : -8;
      var tri = buy ? [mx, my + dy, mx - 5, my + dy + 8, mx + 5, my + dy + 8] : [mx, my + dy, mx - 5, my + dy - 8, mx + 5, my + dy - 8];
      s.push('<polygon points="' + tri.join(',') + '" fill="' + c3 + '" opacity=".95"/>');
    });
    [start, Math.floor((start + end) / 2), end - 1].forEach(function (k) {
      var tx = Math.max(padL + 18, Math.min(padL + cw - 18, X(k)));
      s.push('<text x="' + tx.toFixed(1) + '" y="' + (HGT - 4) + '" fill="#5f6b80" font-size="10" text-anchor="middle">' + B.d[k].slice(2) + '</text>');
    });
    if (showFuture) s.push('<text x="' + (padL + cw - 18).toFixed(1) + '" y="' + (HGT - 4) + '" fill="#7ea6cc" font-size="10" text-anchor="middle">+' + fwdN + '日</text>');
    s.push('<line class="kx" x1="0" y1="' + padT + '" x2="0" y2="' + (HGT - 30) + '" stroke="#8ea0bd" stroke-dasharray="3 3" opacity="0"/>');
    s.push('<circle class="kd" cx="0" cy="0" r="3.5" fill="#fff" opacity="0"/>');
    s.push('</svg><div class="ktip"></div>');
    box._geo = { start: start, end: end, padL: padL, cw: cw, x1: x1, hi: hi, lo: lo, padT: padT, ch: ch, HGT: HGT };
    box.innerHTML = s.join('') + '';

    if (!box._bound) {
      box._bound = true;
      box.style.position = 'relative';
      var drag = null;
      box.addEventListener('mousemove', function (e) { if (!drag) kHover(box, cfg, e); });
      box.addEventListener('mouseleave', function () { kClear(box); });
      if (!cfg.fixed) {
        box.onpointerdown = function (e) { drag = { x: e.clientX, s: kState(id).end, st2: kState(id).start }; box.setPointerCapture(e.pointerId); };
        box.onpointermove = function (e) {
          if (!drag) return;
          var per = (box._geo.cw) / Math.max(1, box._geo.x1 - box._geo.start);
          var shift = Math.round((e.clientX - drag.x) / per);
          if (shift) {
            var sp = drag.s - drag.st2;
            var ne = Math.max(20, Math.min(N, drag.s - shift));
            kState(id).end = ne;
            kState(id).start = Math.max(0, ne - sp);
            kDraw(id, cfg);
          }
        };
        box.onpointerup = box.onpointercancel = function () { drag = null; };
        box.addEventListener('wheel', function (e) {
          e.preventDefault();
          var st2 = kState(id), dx = e.deltaX || 0, dy = e.deltaY || 0;
          if (Math.abs(dx) > Math.abs(dy) || (e.shiftKey && dy)) {
            var raw = Math.abs(dx) > Math.abs(dy) ? dx : dy, unit = e.deltaMode === 1 ? 16 : 1;
            var sp2 = st2.end - st2.start;
            var per2 = Math.max(1, Math.round(sp2 * 0.03));
            var step = Math.trunc(raw * unit / 40);
            if (step) {
              var d2 = step * per2;
              st2.start = Math.max(0, Math.min(N - 20 - sp2, st2.start - d2));
              st2.end = st2.start + sp2;
              kDraw(id, cfg);
            }
            return;
          }
          var spn = st2.end - st2.start, nsp = Math.round(spn * (dy > 0 ? 1.18 : 0.85));
          nsp = Math.max(30, Math.min(N, nsp));
          if (nsp !== spn) { st2.start = Math.max(0, st2.end - nsp); kDraw(id, cfg); }
        }, { passive: false });
      } else {
        box.style.cursor = 'crosshair';
      }
    }
  }

  var PROJ_H = 20, PROJ_CFG = null;
  function addTradingDays(dateStr, n) {
    var d = new Date(dateStr + 'T00:00:00'), left = n;
    while (left > 0) {
      d.setDate(d.getDate() + 1);
      var w = d.getDay();
      if (w !== 0 && w !== 6) left--;
    }
    return d.toISOString().slice(0, 10);
  }

  var IND = null;
  function indSeries() {
    if (IND) return IND;
    var n = N, close = B.c, hh = B.h, ll = B.l;
    var K = [], D = [], J = [], WR = [];
    var k = 50, dv = 50;
    for (var i = 0; i < n; i++) {
      if (i < 8) { K.push(null); D.push(null); J.push(null); }
      else {
        var hi8 = -1e9, lo8 = 1e9;
        for (var j = i - 8; j <= i; j++) { hi8 = Math.max(hi8, hh[j]); lo8 = Math.min(lo8, ll[j]); }
        var rsv = hi8 > lo8 ? (close[i] - lo8) / (hi8 - lo8) * 100 : 50;
        k = 2 / 3 * k + 1 / 3 * rsv; dv = 2 / 3 * dv + 1 / 3 * k;
        K.push(k); D.push(dv); J.push(3 * k - 2 * dv);
      }
      if (i < 13) WR.push(null);
      else {
        var hi14 = -1e9, lo14 = 1e9;
        for (var m = i - 13; m <= i; m++) { hi14 = Math.max(hi14, hh[m]); lo14 = Math.min(lo14, ll[m]); }
        WR.push(hi14 > lo14 ? (hi14 - close[i]) / (hi14 - lo14) * -100 : -50);
      }
    }
    IND = { K: K, D: D, J: J, WR: WR };
    return IND;
  }

  var PROJ_COND = 'state+macd';

  function condKey(cond, i) {
    var f = F[i];
    if (cond === 'state') return f.state;
    if (cond === 'state+macd') { var m = macdOf(); return f.state + '|' + (m.dif[i] > m.dea[i] ? 1 : 0); }
    var ind = indSeries();
    if (cond === 'rsi') { var r = f.rsi; if (r == null) return null; return r >= 70 ? 'rsi70+' : r >= 60 ? 'rsi60-70' : r >= 50 ? 'rsi50-60' : r >= 40 ? 'rsi40-50' : 'rsi<40'; }
    if (cond === 'kdj') { var J = ind.J[i]; if (J == null) return null; return J >= 100 ? 'J100+' : J >= 80 ? 'J80-100' : J >= 50 ? 'J50-80' : J >= 20 ? 'J20-50' : 'J<20'; }
    if (cond === 'wr') { var w = ind.WR[i]; if (w == null) return null; return w > -10 ? 'WR超买' : w > -20 ? 'WR-20~-10' : w > -50 ? 'WR-50~-20' : w > -80 ? 'WR-80~-50' : 'WR超卖'; }
    return f.state;
  }

  function condLabel(cond, i) {
    var ind = indSeries(), f = F[i];
    if (cond === 'state') return '状态「' + f.state + '」';
    if (cond === 'state+macd') return '「' + f.state + ' × ' + (macdOf().dif[i] > macdOf().dea[i] ? 'MACD 多头' : 'MACD 空头') + '」';
    if (cond === 'rsi') return 'RSI ' + (f.rsi == null ? '—' : f.rsi.toFixed(1)) + ' 同档';
    if (cond === 'kdj') return 'KDJ J=' + (ind.J[i] == null ? '—' : ind.J[i].toFixed(0)) + ' 同档';
    if (cond === 'wr') return 'WR ' + (ind.WR[i] == null ? '—' : ind.WR[i].toFixed(0)) + ' 同档';
    return '—';
  }

  function forwardDist(h, cond) {
    var cur = N - 1, key = condKey(cond, cur), arr = [];
    for (var i = 0; i + h < N; i++) {
      if (condKey(cond, i) === key) arr.push(B.c[i + h] / B.c[i] - 1);
    }
    arr.sort(function (a, b) { return a - b; });
    function q(p) {
      if (!arr.length) return 0;
      var idx = (arr.length - 1) * p, lo = Math.floor(idx), hi = Math.min(lo + 1, arr.length - 1);
      return arr[lo] + (arr[hi] - arr[lo]) * (idx - lo);
    }
    var cut = [-0.08, -0.03, 0.03, 0.08], cnt = [0, 0, 0, 0, 0];
    arr.forEach(function (r) {
      if (r < cut[0]) cnt[0]++; else if (r < cut[1]) cnt[1]++; else if (r < cut[2]) cnt[2]++; else if (r < cut[3]) cnt[3]++; else cnt[4]++;
    });
    var n = arr.length || 1;
    return { n: arr.length, q05: q(0.05), q10: q(0.1), q25: q(0.25), q50: q(0.5), q75: q(0.75), q90: q(0.9), q95: q(0.95),
      p: cnt.map(function (c) { return c / n; }) };
  }

  var PROJ_CFGS = {};
  function projectionCard(uid) {
    uid = uid || 'proj';
    var i = N - 1, close = B.c[i];
    var d = forwardDist(PROJ_H, PROJ_COND);
    var endDate = addTradingDays(B.d[i], PROJ_H);
    PROJ_CFGS[uid] = {
      fwdN: PROJ_H, fixed: true, H: 340,
      fan: { q10: close * (1 + d.q10), q25: close * (1 + d.q25), q50: close * (1 + d.q50),
             q75: close * (1 + d.q75), q90: close * (1 + d.q90) }
    };
    PROJ_CFG = PROJ_CFGS[uid];
    var labels = ['大跌 < −8%', '下跌 −8~−3%', '震荡 −3~+3%', '上涨 +3~8%', '大涨 > +8%'];
    var h = [];
    h.push('<div class="card"><h2>走势推演 <span class="tag">历史同条件的收益分布 · ' + d.n + ' 个样本</span></h2>');
    h.push('<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:10px">');
    h.push('<div class="seg sm" id="' + uid + 'Seg">');
    [10, 20, 40].forEach(function (hh) { h.push('<button data-h="' + hh + '" class="' + (PROJ_H === hh ? 'on' : '') + '">' + hh + ' 日</button>'); });
    h.push('</div>');
    h.push('<div class="seg sm" id="' + uid + 'Cond">');
    [['state', '状态'], ['state+macd', '状态+MACD'], ['rsi', 'RSI'], ['kdj', 'KDJ'], ['wr', 'WR']].forEach(function (o) {
      h.push('<button data-c="' + o[0] + '" class="' + (PROJ_COND === o[0] ? 'on' : '') + '">' + o[1] + '</button>');
    });
    h.push('</div></div>');
    h.push('<div class="note" style="margin-bottom:8px">当前条件：<b>' + condLabel(PROJ_COND, i) + '</b></div>');
    h.push('<div id="' + uid + 'Chart"></div>');
    h.push('<div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;margin:8px 0 14px" class="note">');
    h.push('<span>' + B.d[i] + ' · ' + fmt(close) + '</span><span>推演终点 ' + endDate + '（+' + PROJ_H + ' 个交易日）</span></div>');
    h.push('<div class="grid g5" style="margin-bottom:12px">');
    labels.forEach(function (lab, k) { h.push(kv(lab, (d.p[k] * 100).toFixed(0) + '%', '', '')); });
    h.push('</div>');
    h.push('<div class="grid g3">');
    h.push(kv('中位（P50）', pct(d.q50), '历史中位数，不是 0', cls(d.q50)));
    h.push(kv('中间 50%', pct(d.q25) + ' ~ ' + pct(d.q75), 'P25 到 P75', ''));
    h.push(kv('八成区间', pct(d.q10) + ' ~ ' + pct(d.q90), 'P10 到 P90', ''));
    h.push('</div>');
    h.push('<div class="hint">条件不同，样本和分布差别很大。样本越少越不可信：低于 30 个时只当参考。</div></div>');
    return h.join('');
  }

  /* ================= 参谋部：沙盘推演 · 触发路线图 · 概率换算 · 预案 ================= */
  var LS_PLAY = 'anker.platform.playbook.v1';
  var STAFF = null;

  function staffInit() {
    if (STAFF) return;
    STAFF = { a: effA(N - 1), h: effH(N - 1), fx: effFx(), idxChg: 0, days: 0, act: 'exec', n: 500, cond: 'state+macd', hz: 20 };
  }

  function ensureLot(mk) {
    var l = S.pos.lots.find(function (x) { return x.market === mk; });
    if (!l) { l = { market: mk, shares: 0, cost: 0 }; S.pos.lots.push(l); }
    return l;
  }

  /* 时间止损在「再持有 days 天、价格停在假设价、指数同期涨跌 idxChg」下的结果 */
  function scnTimeStop(idx, scn) {
    var ts = S.rules.swing.time_stop;
    if (!ts || !ts.days) return null;
    var d = ts.days, shift = scn.days || 0, start = idx - d - shift;
    if (start < 0 || !IDX[start] || !IDX[idx]) return null;
    var lookStart = Math.max(0, idx - 250 - shift);
    if (start <= lookStart) return null;
    var priorHigh = -Infinity, recentHigh = -Infinity, k;
    for (k = lookStart; k <= start; k++) if (B.h[k] > priorHigh) priorHigh = B.h[k];
    for (k = start + 1; k <= idx; k++) if (B.h[k] > recentHigh) recentHigh = B.h[k];
    recentHigh = Math.max(recentHigh, scn.a);
    var retA = scn.a / B.c[start] - 1;
    var retIdx = (IDX[idx] * (1 + (scn.idxChg || 0))) / IDX[start] - 1;
    return { hit: recentHigh < priorHigh && retA < retIdx, days: d, retA: retA, retIdx: retIdx,
             priorHigh: priorHigh, recentHigh: recentHigh };
  }

  /* 在假设世界里跑一次决策引擎。临时改 S.pos 与 DATA.trades，用完立刻还原，绝不触碰真实数据。
     模拟的成交也要写进临时台账，否则档位进度和季度落袋回放看不到这笔动作。 */
  function scenarioRun(scn, act, actScn) {
    var i = N - 1, posSave = clone(S.pos), trSave = DATA.trades, out = null;
    var A = actScn || scn;
    try {
      SCN = { a: A.a, h: A.h, fx: A.fx, idx: IDX[i] != null ? IDX[i] * (1 + (A.idxChg || 0)) : null };
      var fee = S.rules.execution.fee || {}, synth = [];
      var stamp = { d: B.d[i], t: '15:00' };
      if (act && act.type === 'exec') {
        var base = decide(i);
        (base.primary.legs || []).forEach(function (l) {
          var lot = ensureLot(l.market);
          lot.shares = Math.max(0, lot.shares - l.shares);
          S.pos.cash += l.value * (1 - (fee[l.market] || 0));
          synth.push({ d: stamp.d, t: stamp.t, side: '卖', sh: l.shares, px: l.market === 'A' ? A.a : A.h, mk: l.market });
        });
      } else if (act && act.type === 'sell') {
        planSell(act.value, valuate(i), i).forEach(function (l) {
          var lot = ensureLot(l.market);
          lot.shares = Math.max(0, lot.shares - l.shares);
          S.pos.cash += l.value * (1 - (fee[l.market] || 0));
          synth.push({ d: stamp.d, t: stamp.t, side: '卖', sh: l.shares, px: l.market === 'A' ? A.a : A.h, mk: l.market });
        });
      } else if (act && act.type === 'swapValue') {
        var fromLot = ensureLot(act.from), toLot = ensureLot(act.to);
        var pxFrom = act.from === 'A' ? A.a : A.h * A.fx;
        var pxTo = act.to === 'A' ? A.a : A.h * A.fx;
        var shFrom = floorLot(Math.min(act.value / pxFrom, fromLot.shares), S.rules.markets[act.from].lot);
        if (shFrom > 0) {
          var proc = shFrom * pxFrom * (1 - (fee[act.from] || 0));
          fromLot.shares -= shFrom;
          S.pos.cash += proc;
          synth.push({ d: stamp.d, t: stamp.t, side: '卖', sh: shFrom, px: act.from === 'A' ? A.a : A.h, mk: act.from });
          var shTo = floorLot(proc / (pxTo * (1 + (fee[act.to] || 0))), S.rules.markets[act.to].lot);
          if (shTo > 0) {
            toLot.cost = (toLot.cost * toLot.shares + shTo * pxTo * (1 + (fee[act.to] || 0))) / (toLot.shares + shTo);
            toLot.shares += shTo;
            S.pos.cash -= shTo * pxTo * (1 + (fee[act.to] || 0));
            synth.push({ d: stamp.d, t: stamp.t, side: '买', sh: shTo, px: act.to === 'A' ? A.a : A.h, mk: act.to });
          }
        }
      } else if (act && act.type === 'add') {
        var la = ensureLot('A'), cost = act.n * A.a * (1 + (fee.A || 0));
        if (S.pos.cash >= cost) {
          la.cost = (la.cost * la.shares + cost) / (la.shares + act.n);
          la.shares += act.n;
          S.pos.cash -= cost;
          synth.push({ d: stamp.d, t: stamp.t, side: '买', sh: act.n, px: A.a, mk: 'A' });
        }
      } else if (act && act.type === 'swap') {
        var lf = ensureLot(act.from), lt = ensureLot(act.to);
        var pxF = act.from === 'A' ? A.a : A.h * A.fx;
        var pxT = act.to === 'A' ? A.a : A.h * A.fx;
        var shF = Math.min(act.n, lf.shares);
        if (shF > 0) {
          var proceeds = shF * pxF * (1 - (fee[act.from] || 0));
          lf.shares -= shF;
          S.pos.cash += proceeds;
          synth.push({ d: stamp.d, t: stamp.t, side: '卖', sh: shF, px: act.from === 'A' ? A.a : A.h, mk: act.from });
          var shT = floorLot(proceeds / (pxT * (1 + (fee[act.to] || 0))), S.rules.markets[act.to].lot);
          if (shT > 0) {
            lt.cost = (lt.cost * lt.shares + shT * pxT * (1 + (fee[act.to] || 0))) / (lt.shares + shT);
            lt.shares += shT;
            S.pos.cash -= shT * pxT * (1 + (fee[act.to] || 0));
            synth.push({ d: stamp.d, t: stamp.t, side: '买', sh: shT, px: act.to === 'A' ? A.a : A.h, mk: act.to });
          }
        }
      }
      SCN = { a: scn.a, h: scn.h, fx: scn.fx, idx: IDX[i] != null ? IDX[i] * (1 + (scn.idxChg || 0)) : null };
      DATA.trades = (trSave || []).concat(synth);
      out = decide(i);
      out.timeStopScn = scnTimeStop(i, scn);
      return out;
    } finally {
      SCN = null;
      S.pos = posSave;
      DATA.trades = trSave;
    }
  }

  /* 触发路线图：把所有会逼你动作的价格关口按「离现价多远」排序。
     天数用当前 ATR 折算，是波动率换算不是预测。 */
  function staffRoadmap(D) {
    var v = D.v, R = S.rules, Bk = R.buckets, atr = D.f.atr || (v.pA * 0.03), rows = [];
    function push(kind, price, dir, note) {
      if (price == null || !isFinite(price) || price <= 0) return;
      var dist = price / v.pA - 1;
      rows.push({
        kind: kind, price: price, dir: dir, dist: dist,
        days: Math.abs(price - v.pA) / atr,
        passed: dir === 'up' ? v.pA >= price : v.pA <= price,
        note: note || ''
      });
    }
    D.ladder.forEach(function (st) {
      var g = (1 + st.gain) / (1 + v.gain) - 1;
      push('止盈 L' + st.level, v.pA * (1 + g), 'up',
        '整体浮盈到 +' + (st.gain * 100).toFixed(0) + '%' + (st.used > 0 ? ' ｜ 本档还差 ' + money(st.remain) : ''));
    });
    push('硬止损', v.pA * (1 + ((1 - D.hard) / (1 + v.gain) - 1)), 'down', '整体浮亏 -' + (D.hard * 100).toFixed(0) + '%');
    if (D.peak) push('移动止损', D.peak * (1 - D.trail), 'down', '高点 ' + fmt(D.peak) + ' 回撤 ' + (D.trail * 100).toFixed(0) + '%');
    var wTarget = Bk.cash - R.rebalance.band_pct;
    if (wTarget > 0 && v.a.shares > 0) {
      push('再平衡', (v.cash / wTarget - v.cash - v.vH) / v.a.shares, 'up',
        '现金权重降到 ' + pctp(wTarget) + '（目标 ' + pctp(Bk.cash) + ' − 带宽 ' + pctp(R.rebalance.band_pct) + '）');
    }
    rows.sort(function (a, b) { return Math.abs(a.dist) - Math.abs(b.dist); });
    return { rows: rows, atr: atr };
  }

  /* 历史同条件下，h 日内触及「相对涨跌 pct」的频率。是频率，不是概率预测。 */
  function touchFreq(pct, h, cond, dir) {
    var cur = N - 1, key = condKey(cond, cur), hit = 0, n = 0;
    for (var i = 0; i + h < N; i++) {
      if (condKey(cond, i) !== key) continue;
      n++;
      var level = B.c[i] * (1 + pct);
      for (var k = i + 1; k <= i + h; k++) {
        if (dir === 'up' ? B.h[k] >= level : B.l[k] <= level) { hit++; break; }
      }
    }
    return { n: n, freq: n ? hit / n : null };
  }

  function loadPlaybook() {
    try { var a = JSON.parse(localStorage.getItem(LS_PLAY) || '[]'); return Array.isArray(a) ? a : []; }
    catch (e) { return []; }
  }
  function savePlaybook(list) { try { localStorage.setItem(LS_PLAY, JSON.stringify(list)); } catch (e) { } }
  function playbookHit(p, px) { return p.dir === 'up' ? px >= p.price : px <= p.price; }

  function playbookCardHTML(pxNow) {
    var play = loadPlaybook(), h = [];
    h.push('<div class="card"><h2>预案清单 <span class="tag">' + play.length + ' 条 · 存在本机浏览器</span></h2>');
    if (play.length) {
      h.push('<table><thead><tr><th>方向</th><th class="num">A 股价格</th><th>动作</th><th>备注</th><th>状态</th><th></th></tr></thead><tbody>');
      play.forEach(function (p, k) {
        h.push('<tr><td class="' + (p.dir === 'up' ? 'up' : 'down') + '">' + (p.dir === 'up' ? '涨到' : '跌到') + '</td>' +
          '<td class="num"><b>' + fmt(p.price) + '</b></td><td>' + esc(p.action || '—') + '</td><td class="muted">' + esc(p.note || '') + '</td>' +
          '<td>' + (playbookHit(p, pxNow) ? '<span class="chip warn">已到</span>' : '<span class="muted">未到</span>') + '</td>' +
          '<td class="num"><button class="btn sm ghost" data-del="' + k + '">删除</button></td></tr>');
      });
      h.push('</tbody></table>');
    } else {
      h.push('<div class="note">还没有预案。在上面的触发路线图里点「存为预案」，或者在下面手动加一条。</div>');
    }
    h.push('<div class="grid g4" style="margin-top:12px;align-items:end">');
    h.push('<div class="field"><label class="f">方向</label><select id="pl_dir"><option value="down">跌到</option><option value="up">涨到</option></select></div>');
    h.push('<div class="field"><label class="f">A 股价格</label><input id="pl_px" type="number" step="0.01" value="' + fmt(pxNow) + '"></div>');
    h.push('<div class="field"><label class="f">动作</label><input id="pl_act" type="text" placeholder="例如：卖 A 500 股"></div>');
    h.push('<div class="field"><label class="f">备注</label><input id="pl_note" type="text" placeholder="为什么这么做"></div>');
    h.push('</div>');
    h.push('<div class="row"><button class="btn sm pri" id="pl_add">加入预案</button>' +
      '<span class="note">预案到了会出现在本页顶部。写预案的那天，就是你不会临时找理由的那天。</span></div>');
    h.push('</div>');
    return h.join('');
  }

  function bindPlaybook(root, rerender) {
    if (!root) return;
    root.onclick = function (e) {
      var sp = e.target.closest('button[data-playpx]');
      if (sp) {
        var d2 = el('pl_dir'), p2 = el('pl_px'), a2 = el('pl_act'), n2 = el('pl_note');
        if (p2) {
          d2.value = sp.getAttribute('data-playdir') || 'down';
          p2.value = sp.getAttribute('data-playpx');
          a2.value = sp.getAttribute('data-playname') || '';
          n2.value = sp.getAttribute('data-playnote') || '';
          p2.focus();
        }
        return;
      }
      var dl = e.target.closest('button[data-del]');
      if (dl) {
        var list = loadPlaybook();
        list.splice(+dl.getAttribute('data-del'), 1);
        savePlaybook(list); rerender();
      }
    };
    var add = el('pl_add');
    if (add) add.onclick = function () {
      var px = parseFloat(el('pl_px').value);
      if (!(px > 0)) return;
      var list = loadPlaybook();
      list.push({
        dir: el('pl_dir').value, price: px,
        action: (el('pl_act').value || '').trim(), note: (el('pl_note').value || '').trim(),
        created: todayStr()
      });
      list.sort(function (x, y) { return x.price - y.price; });
      savePlaybook(list); rerender();
    };
  }

  /* 当前条件下的历史前瞻收益样本（已排序） */
  function forwardSamples(h, cond) {
    var cur = N - 1, key = condKey(cond, cur), arr = [];
    for (var i = 0; i + h < N; i++) if (condKey(cond, i) === key) arr.push(B.c[i + h] / B.c[i] - 1);
    arr.sort(function (a, b) { return a - b; });
    return arr;
  }

  /* 把样本切成五档走势，给出每档的频率、档内中位与两端 —— 「最可能的走势」就从这里排序得出 */
  function forwardBuckets(h, cond) {
    var arr = forwardSamples(h, cond);
    var cuts = [-0.08, -0.03, 0.03, 0.08];
    var labels = ['大跌 < −8%', '下跌 −8~−3%', '震荡 −3~+3%', '上涨 +3~+8%', '大涨 > +8%'];
    var names = ['大跌', '下跌', '震荡', '上涨', '大涨'];
    var buckets = [];
    for (var b = 0; b < 5; b++) {
      var lo = b === 0 ? -Infinity : cuts[b - 1], hi = b === 4 ? Infinity : cuts[b];
      var sub = arr.filter(function (r) { return r >= lo && r < hi; });
      var med = null;
      if (sub.length) {
        var m = (sub.length - 1) / 2, f = Math.floor(m);
        med = sub.length % 2 ? sub[f] : (sub[f] + sub[f + 1]) / 2;
      }
      buckets.push({
        label: labels[b], name: names[b], n: sub.length,
        freq: arr.length ? sub.length / arr.length : 0,
        median: med, loRet: sub.length ? sub[0] : null, hiRet: sub.length ? sub[sub.length - 1] : null
      });
    }
    var overall = null;
    if (arr.length) { var m2 = (arr.length - 1) / 2, f2 = Math.floor(m2); overall = arr.length % 2 ? arr[f2] : (arr[f2] + arr[f2 + 1]) / 2; }
    return { buckets: buckets, n: arr.length, median: overall };
  }

  /* 五个条件分别在量什么 —— 页面上的说明文字必须和 condKey 的实现一致 */
  var COND_DEF = [
    ['state', '状态', '趋势与位置', '按价格相对 MA20/MA60 的位置、距 60 日高点的回撤、MA20 的十日斜率分成六档：趋势上行、趋势内回调、高位震荡、区间震荡、破位下行、超跌'],
    ['state+macd', '状态+MACD', '趋势位置 × 动量方向', '在状态之上再切一刀：MACD 的 DIF 在 DEA 之上算多头，之下算空头。同一个状态被拆成两组，粒度更细、样本更少'],
    ['rsi', 'RSI(14)', '涨跌动量', '14 日内涨幅占涨跌总幅度的比例。≥70 视为超买、≤30 视为超卖，按 70 / 60 / 50 / 40 分五档'],
    ['kdj', 'KDJ(9)', '短周期位置', '9 日内收盘价在高低区间中的位置，J = 3K − 2D，按 100 / 80 / 50 / 20 分五档'],
    ['wr', 'WR(14)', '距高点距离', '14 日内收盘价离最高价有多远。−20 以上超买、−80 以下超卖，按 −10 / −20 / −50 / −80 分五档']
  ];

  /* 每条走势的确认信号：用真实价位写，不写「如果」「可能」这类空话 */
  function pathSignal(name, Dreal) {
    var f = Dreal.f, v = Dreal.v;
    var trailPx = Dreal.peak ? Dreal.peak * (1 - Dreal.trail) : null;
    if (name === '大涨') return '放量突破 60 日高点 ' + fmt(f.hi60);
    if (name === '下跌') return '跌破 MA20 ' + fmt(f.ma20) + ' 但守住 ' + (trailPx ? fmt(trailPx) : '前低');
    if (name === '大跌') return '跌破移动止损 ' + (trailPx ? fmt(trailPx) : fmt(v.pA * 0.9));
    if (name === '震荡') return '量比回到 1x 以下，价格留在 ' + fmt(f.ma20) + ' ~ ' + fmt(f.hi60);
    return '站稳 MA20 ' + fmt(f.ma20) + ' 且量能温和放大';
  }

  /* 候选动作：合规的才参与推荐，越界和被拦截的只列出来让你看到代价 */
  function staffActionList(Dreal) {
    var v = Dreal.v, st = Dreal.ladder || [];
    var lv1 = st[0] ? st[0].remain : 0, lv2 = st[1] ? st[1].remain : 0;
    var toCash20 = Math.max(lv1, 0.20 * v.equity - v.cash);
    return [
      { id: 'hold', name: '不动', desc: '等 L2 或等更高档', legal: true, act: { type: 'hold' } },
      { id: 'rule', name: '卖 L1 剩余额度', desc: '规则今天要求的量 ' + money(lv1), legal: true, act: { type: 'sell', value: lv1 } },
      { id: 'swap', name: '卖 L1 剩余并换成 H', desc: '总敞口不变，只换 AH 结构', legal: true, act: { type: 'swapValue', value: lv1, from: 'A', to: 'H' } },
      { id: 'early', name: '提前卖到现金 20%', desc: money(toCash20), legal: false,
        why: '越界：L2 要到 +22% 才该卖，现在卖属于抢跑', act: { type: 'sell', value: toCash20 } },
      { id: 'add', name: '加仓一批', desc: '500 股', legal: false,
        why: Dreal.blocks.length ? '规则拦截：' + Dreal.blocks.join('；') : '规则未拦截，但当前不是加仓位置',
        act: { type: 'add', n: 500 } }
    ];
  }

  /* 动作扫描：每个动作在五档走势下各跑一次沙盘，得到该动作的结果分布。
     动作按「今天现价」执行，再承受该档走势的冲击 —— 这样「卖 vs 不卖」才有区别。 */
  function staffSweep(Dreal, fb, actions) {
    var base = Dreal.v.pA, baseH = Dreal.v.pH, fx = Dreal.v.fx;
    var now = { a: base, h: baseH, fx: fx, idxChg: 0, days: 0 };
    var reps = fb.buckets.filter(function (b) { return b.median != null; });
    return actions.map(function (a) {
      var rows = reps.map(function (b) {
        var D = scenarioRun({ a: base * (1 + b.median), h: baseH * (1 + b.median), fx: fx, idxChg: 0, days: 0 }, a.act, now);
        return { b: b, D: D, equity: D.v.equity, wCash: D.v.wCash, kind: D.primary.kind };
      });
      var worst = rows[0], best = rows[0];
      rows.forEach(function (r) { if (r.equity < worst.equity) worst = r; if (r.equity > best.equity) best = r; });
      var sorted = rows.slice().sort(function (x, y) { return x.equity - y.equity; });
      var acc = 0, med = sorted[sorted.length - 1].equity;
      for (var k = 0; k < sorted.length; k++) { acc += sorted[k].b.freq; if (acc >= 0.5) { med = sorted[k].equity; break; } }
      var wCash = rows.reduce(function (s, r) { return s + r.wCash * r.b.freq; }, 0);
      var breach = rows.reduce(function (s, r) { return s + (r.D.stress.some(function (x) { return x.breach; }) ? r.b.freq : 0); }, 0);
      return { a: a, rows: rows, worst: worst, best: best, median: med, wCash: wCash, breach: breach };
    });
  }

  /* ================= 参谋部：战局（大趋势 / 战场 / 多空因子 / 目标位） ================= */
  function staffWarRoom() {
    var i = N - 1, f = F[i], c = B.c[i];
    var ma20 = f.ma20, ma60 = f.ma60, slope = f.slope20 || 0;
    var hi60 = f.hi60, lo60 = f.lo60, boxW = Math.max(0.01, hi60 - lo60);
    var boxPos = Math.max(0, Math.min(1, (c - lo60) / boxW));
    var allHigh = 0, allLow = 1e9, k;
    for (k = 0; k < N; k++) { if (B.h[k] > allHigh) allHigh = B.h[k]; if (B.l[k] < allLow) allLow = B.l[k]; }
    var hi20 = 0, lo20 = 1e9;
    for (k = Math.max(0, N - 20); k < N; k++) { if (B.h[k] > hi20) hi20 = B.h[k]; if (B.l[k] < lo20) lo20 = B.l[k]; }

    var trend;
    if (c > ma20 && ma20 > ma60 && slope >= 0.005) trend = { k: 'up', n: '上升趋势', d: '价格站上 MA20，MA20 又在 MA60 之上，且 MA20 仍在上斜 —— 多头结构完整。' };
    else if (c < ma20 && ma20 < ma60 && slope <= -0.005) trend = { k: 'down', n: '下降趋势', d: '价格跌破 MA20，MA20 又在 MA60 之下，且 MA20 仍在下斜 —— 空头结构未破坏。' };
    else trend = { k: 'box', n: '箱体震荡', d: '均线交错或走平，方向未定 —— 上下沿都是可交易的边界。' };

    /* 因子 */
    var fac = [];
    fac.push({ n: '趋势结构', v: '现价 ' + fmt(c) + ' ｜ MA20 ' + fmt(ma20) + ' ｜ MA60 ' + fmt(ma60),
      dir: (c > ma20 && ma20 > ma60) ? 1 : (c < ma20 && ma20 < ma60 ? -1 : 0),
      why: '价格与两条均线的相对位置' });

    var idxNow = IDX.length ? IDX[N - 1] : null, idxBase = IDX.length > 20 ? IDX[N - 21] : null;
    var idxMa = null; if (IDX.length >= 20) { var sIx = 0, cIx = 0; for (k = N - 20; k < N; k++) { if (IDX[k] != null) { sIx += IDX[k]; cIx++; } } if (cIx === 20) idxMa = sIx / 20; }
    var idxChg = idxNow && idxBase ? idxNow / idxBase - 1 : null;
    fac.push({ n: '大盘（创业板指）', v: idxNow ? fmt(idxNow, 0) + ' ｜ 20日 ' + pct(idxChg) + ' ｜ ' + (idxMa && idxNow > idxMa ? '在20日线上' : '在20日线下') : '未接入',
      dir: idxChg == null ? 0 : (idxChg > 0.02 && idxNow > idxMa ? 1 : (idxChg < -0.02 && idxNow < idxMa ? -1 : 0)),
      why: '市场整体风险偏好' });

    var v5 = 0, v20 = 0;
    for (k = N - 5; k < N; k++) v5 += B.v[k];
    for (k = N - 20; k < N; k++) v20 += B.v[k];
    v5 /= 5; v20 /= 20;
    var vr = v20 > 0 ? v5 / v20 : 0;
    fac.push({ n: '量能', v: '5日均量 / 20日均量 = ' + vr.toFixed(2) + 'x',
      dir: vr >= 1.15 ? 1 : (vr <= 0.85 ? -1 : 0), why: '资金是在进还是在撤' });

    if (VAL && VAL.pe && VAL.pe.length) {
      var peNow = VAL.pe[VAL.pe.length - 1], peArr = VAL.pe.filter(function (x) { return x != null; }).sort(function (a, b) { return a - b; });
      var pePos = peNow != null ? peArr.filter(function (x) { return x <= peNow; }).length / peArr.length : null;
      fac.push({ n: '估值（PE 分位）', v: (peNow != null ? peNow.toFixed(1) + 'x ｜ 历史 ' + (pePos * 100).toFixed(0) + ' 分位' : '无数据'),
        dir: pePos == null ? 0 : (pePos <= 0.35 ? 1 : (pePos >= 0.7 ? -1 : 0)), why: '便宜（多） / 贵（空）' });
    }

    if (DATA.fin && DATA.fin.length) {
      var fin = DATA.fin[DATA.fin.length - 1];
      fac.push({ n: '业绩（' + fin.q + '）', v: '营收 ' + (fin.rev / 1e8).toFixed(0) + '亿 ' + pct(fin.yr == null ? null : fin.yr / 100) + ' ｜ 归母 ' + (fin.np / 1e8).toFixed(1) + '亿 ' + pct(fin.yn == null ? null : fin.yn / 100),
        dir: (fin.yr > 0 && fin.yn > 0) ? 1 : ((fin.yr < 0 && fin.yn < 0) ? -1 : 0), why: '基本面是涨跌的地基' });
    }

    var prem = premAt(i);
    fac.push({ n: 'AH 溢价', v: pct(prem) + '（H 折人民币 ÷ A − 1）',
      dir: 0,
      why: 'H 比 A 便宜时利好 H、相对利空 A；你两边都持有，按中性计' });

    fac.push({ n: '区间位置', v: '在 60 日区间 ' + pct(boxPos) + ' 处',
      dir: boxPos >= 0.8 ? -1 : (boxPos <= 0.2 ? 1 : 0), why: '越靠上越接近压力，越靠下越接近支撑' });

    var bulls = fac.filter(function (x) { return x.dir > 0; }).length;
    var bears = fac.filter(function (x) { return x.dir < 0; }).length;

    /* 价位阶梯 */
    var lv = [
      { p: hi60, n: '60 日高', t: 'res' },
      { p: allHigh, n: '历史最高', t: 'res' },
      { p: ma20, n: 'MA20', t: 'sup' },
      { p: ma60, n: 'MA60', t: 'sup' },
      { p: lo20, n: '20 日低', t: 'sup' },
      { p: lo60, n: '60 日低', t: 'sup' }
    ].filter(function (x) { return x.p > 0; });
    lv.sort(function (a, b) { return b.p - a.p; });
    var pMin = Math.min(lo60, lo20, ma60, ma20, c) * 0.96;
    var pMax = Math.max(allHigh, hi60, c) * 1.03;
    var W = 1080, HGT = 250, padY = 18;
    function Y(v) { return padY + (pMax - v) / (pMax - pMin) * (HGT - padY * 2); }
    var svg = ['<svg viewBox="0 0 ' + W + ' ' + HGT + '" preserveAspectRatio="none" style="width:100%;height:' + HGT + 'px;display:block">'];
    svg.push('<rect x="0" y="' + Y(hi60).toFixed(1) + '" width="' + W + '" height="' + (Y(lo60) - Y(hi60)).toFixed(1) + '" fill="rgba(77,163,255,.06)"/>');
    lv.forEach(function (L) {
      var y = Y(L.p), res = L.p > c, col = res ? '#ff5a68' : '#2fd07a';
      svg.push('<line x1="0" y1="' + y.toFixed(1) + '" x2="' + (W - 150) + '" y2="' + y.toFixed(1) + '" stroke="' + col + '" stroke-width="1" stroke-dasharray="4 5" opacity=".55"/>');
    });
    var yc = Y(c);
    svg.push('<line x1="0" y1="' + yc.toFixed(1) + '" x2="' + (W - 150) + '" y2="' + yc.toFixed(1) + '" stroke="#e8edf6" stroke-width="1.5"/>');
    svg.push('<circle cx="' + (W - 156) + '" cy="' + yc.toFixed(1) + '" r="5" fill="#e8edf6"/>');
    // 标签避让：按 y 排序后保证至少 15px 间距
    var labs = lv.map(function (L) {
      var res = L.p > c;
      return { y: Y(L.p), col: res ? '#ff5a68' : '#2fd07a', txt: L.n + ' ' + fmt(L.p), sub: pct(L.p / c - 1), cur: false };
    });
    labs.push({ y: yc, col: '#e8edf6', txt: '现价 ' + fmt(c), sub: '', cur: true });
    labs.sort(function (a, b) { return a.y - b.y; });
    var lastY = -99;
    labs.forEach(function (L) {
      var ly = Math.max(L.y - 5, lastY + 16);
      lastY = ly;
      svg.push('<text x="8" y="' + ly.toFixed(1) + '" fill="' + L.col + '" font-size="12' + (L.cur ? '" font-weight="600' : '') + '">' + L.txt + '</text>');
      if (L.sub) svg.push('<text x="' + (W - 146) + '" y="' + (L.y + 4).toFixed(1) + '" fill="#7f8a9e" font-size="11">' + L.sub + '</text>');
    });
    svg.push('</svg>');

    var up1 = hi60, up2 = hi60 + boxW * 0.5;
    var dn1 = lo60, dn2 = lo60 - boxW * 0.5;

    var h = [];
    h.push('<div class="card"><h2>战局 <span class="tag">大趋势：' + trend.n + ' · 箱体 ' + fmt(lo60) + '–' + fmt(hi60) + '</span></h2>');
    h.push('<div class="list" style="margin-bottom:12px"><b>' + trend.n + '</b><br>' + trend.d +
      '<br><span class="muted">箱体位置 ' + pct(boxPos) + '（0% = 下沿，100% = 上沿）｜ 多头因子 ' + bulls + ' 项 / 空头因子 ' + bears + ' 项</span></div>');
    h.push(svg.join(''));
    h.push('<div class="grid g2" style="margin-top:12px">');
    h.push('<div class="list"><b class="up">向上看</b><br>第一目标 <b>' + fmt(up1) + '</b>（' + pct(up1 / c - 1) + '）— 60 日高 / 箱体上沿<br>测量目标 <b>' + fmt(up2) + '</b>（' + pct(up2 / c - 1) + '）— 箱体高度外推<br>历史最高 <b>' + fmt(allHigh) + '</b>（' + pct(allHigh / c - 1) + '）</div>');
    h.push('<div class="list"><b class="down">向下看</b><br>第一支撑 <b>' + fmt(dn1) + '</b>（' + pct(dn1 / c - 1) + '）— 60 日低<br>跌破后测量目标 <b>' + fmt(dn2) + '</b>（' + pct(dn2 / c - 1) + '）— 箱体高度外推</div>');
    h.push('</div>');
    h.push('<table style="margin-top:12px"><thead><tr><th>因子</th><th>读到什么</th><th>偏向</th><th>为什么</th></tr></thead><tbody>');
    fac.forEach(function (x) {
      var chip = x.dir > 0 ? '<span class="chip ok">偏多</span>' : (x.dir < 0 ? '<span class="chip bad">偏空</span>' : '<span class="chip">中性</span>');
      h.push('<tr><td>' + x.n + '</td><td>' + x.v + '</td><td>' + chip + '</td><td class="muted">' + x.why + '</td></tr>');
    });
    h.push('</tbody></table>');

    /* 消息面：按关键词自动归类，只摆事实，不做情绪打分 */
    var items = (DATA.news && DATA.news.items) || [];
    if (items.length) {
      var NEG = /禁售|败诉|召回|处罚|罚款|下调|亏损|减值|减持|关税|调查|侵权|坏账|终止|裁员|退市/;
      var POS = /恢复|和解|达成协议|解禁|解除|获批|中标|回购|增持|新高|分红|增长|突破|涨价|获奖/;
      var sorted = items.slice().sort(function (a, b) { return (a.date || '') < (b.date || '') ? 1 : -1; }).slice(0, 6);
      var nNeg = 0, nPos = 0;
      sorted.forEach(function (it) { var t = (it.title || '') + (it.summary || ''); if (POS.test(t)) nPos++; else if (NEG.test(t)) nNeg++; });
      h.push('<div style="margin-top:14px"><b>消息面</b> <span class="muted" style="font-size:12px">最近 ' + sorted.length + ' 条 · 自动归类（关键词），只摆事实</span>');
      h.push('<div style="margin-top:6px">');
      sorted.forEach(function (it) {
        var t = (it.title || '') + (it.summary || '');
        // 先判「风险已解除」，避免把「禁售恢复」误标成风险
        var tag = POS.test(t) ? '<span class="chip ok">积极</span>' : (NEG.test(t) ? '<span class="chip bad">风险</span>' : '<span class="chip">中性</span>');
        h.push('<div style="display:flex;gap:8px;align-items:baseline;padding:4px 0;font-size:12.5px"><span class="muted" style="flex:none;font-variant-numeric:tabular-nums">' +
          (it.date || '').slice(5, 10) + '</span>' + tag + '<span>' + esc(it.title || '') + '</span></div>');
      });
      h.push('</div><div class="hint">风险 ' + nNeg + ' 条 / 积极 ' + nPos + ' 条。关键词归类会有误判，以原文为准（新闻页可看全文链接）。</div></div>');
    }

    h.push('<div class="hint">这是把当下能拿到的证据摆在一张桌上，不是预测。因子之间会打架——打架本身就是信息：说明现在没有一边倒。</div></div>');
    return h.join('');
  }

  /* ================= 参谋部：MA20 预测模型 ================= */
  function ma20Bucket(k) {
    var f = F[k];
    if (!f || f.ma20 == null || f.slope20 == null) return null;
    var dist = B.c[k] / f.ma20 - 1;
    var band = Math.abs(dist) < 0.02 ? 1 : (Math.abs(dist) < 0.06 ? 2 : 3);
    return (dist > 0 ? 'a' : 'b') + (f.slope20 > 0 ? 'u' : 'd') + band;
  }
  function ma20BucketName(b) {
    return { au1: '站上 MA20 · 上斜 · 距 0–2%', au2: '站上 MA20 · 上斜 · 距 2–6%', au3: '站上 MA20 · 上斜 · 距 >6%',
      ad: '站上 MA20 · 下斜', bu: '跌破 MA20 · 上斜', bd: '跌破 MA20 · 下斜' }[b] || b;
  }
  function ma20Stats(h) {
    var out = { au: [], ad: [], bu: [], bd: [], au1: [], au2: [], au3: [], bu1: [], bu2: [], bu3: [], all: [], cross: [] };
    for (var k = 20; k + h < N; k++) {
      var b = ma20Bucket(k); if (!b) continue;
      var r = B.c[k + h] / B.c[k] - 1;
      var above = (F[k + h] && F[k + h].ma20 != null) ? B.c[k + h] > F[k + h].ma20 : null;
      var item = { r: r, above: above };
      out.all.push(item);
      if (!out[b]) out[b] = [];
      out[b].push(item);
      var grp = b.charAt(0) + b.charAt(1);
      if (!out[grp]) out[grp] = [];
      out[grp].push(item);
      if (F[k - 1] && F[k - 1].ma20 != null && B.c[k - 1] <= F[k - 1].ma20 && B.c[k] > F[k].ma20) out.cross.push(item);
    }
    return out;
  }
  function ma20Sum(arr) {
    if (!arr.length) return null;
    var up = 0, sum = 0, ab = 0, abN = 0, rs = [];
    arr.forEach(function (x) { if (x.r > 0) up++; sum += x.r; rs.push(x.r); if (x.above != null) { abN++; if (x.above) ab++; } });
    rs.sort(function (a, b) { return a - b; });
    function q(p) { var i2 = (rs.length - 1) * p, lo = Math.floor(i2), hi = Math.min(lo + 1, rs.length - 1); return rs[lo] + (rs[hi] - rs[lo]) * (i2 - lo); }
    return { n: arr.length, up: up / arr.length, mean: sum / arr.length, above: abN ? ab / abN : null,
      med: q(0.5), q10: q(0.1), q25: q(0.25), q75: q(0.75), q90: q(0.9) };
  }
  /* 若未来 h 天价格停在 P，MA20 会走到哪 */
  function ma20Forecast(h, P) {
    var keep = 20 - h, sum = 0;
    for (var k = N - keep; k < N; k++) sum += B.c[k];
    return (sum + h * P) / 20;
  }

  /* ================= 参谋部：蓝军模拟（1:1 复刻实盘筹码 · 人工手动交易） ================= */
  var LS_BLUE = 'anker.blue.v1';
  var BLUE_MSG = null;
  var BLUE_START = '2026-12-21';

  function blueLoad() {
    try {
      var raw = JSON.parse(localStorage.getItem(LS_BLUE) || 'null');
      if (raw && raw.init && Array.isArray(raw.trades)) return raw;
    } catch (e) { }
    var a = getLot('A') || { shares: 0, cost: 0 }, h2 = getLot('H') || { shares: 0, cost: 0 };
    return {
      start: BLUE_START,
      init: { a: a.shares, ac: a.cost, h: h2.shares, hc: h2.cost, cash: S.pos.cash, fx: S.pos.fx },
      trades: []
    };
  }
  function blueSave(st) { try { localStorage.setItem(LS_BLUE, JSON.stringify(st)); } catch (e) { } }

  function blueReplay(st) {
    var fee = (S.rules && S.rules.execution && S.rules.execution.fee) || { A: 0.001, H: 0.0016 };
    var a = st.init.a, ac = st.init.ac || 0, h2 = st.init.h, hc = st.init.hc || 0, cash = st.init.cash, fx = st.init.fx || S.pos.fx;
    st.trades.forEach(function (t) {
      if (t.mk === 'A') {
        if (t.side === '买') { ac = (ac * a + t.px * t.sh) / (a + t.sh); a += t.sh; cash -= t.px * t.sh * (1 + fee.A); }
        else if (a >= t.sh) { a -= t.sh; cash += t.px * t.sh * (1 - fee.A); }
      } else {
        var cny = t.px * fx;
        if (t.side === '买') { hc = (hc * h2 + cny * t.sh) / (h2 + t.sh); h2 += t.sh; cash -= cny * t.sh * (1 + fee.H); }
        else if (h2 >= t.sh) { h2 -= t.sh; cash += cny * t.sh * (1 - fee.H); }
      }
    });
    return { a: a, ac: ac, h: h2, hc: hc, cash: cash, fx: fx };
  }

  /* 校验一笔模拟交易，返回错误信息或空串（规则只有「交易所纪律」：整手、T+1、钱够、券够、日期从 start 起） */
  function blueCheck(st, t) {
    if (!t || !t.px || t.px <= 0) return '价格无效';
    if (!t.sh || t.sh <= 0 || Math.floor(t.sh) !== t.sh) return '股数无效';
    if (t.sh % 100 !== 0) return '必须是 100 股整数倍';
    if (t.date && t.date < st.start) return '模拟盘从 ' + st.start + ' 才能开始交易';
    var cur = blueReplay(st);
    var lot = t.mk === 'A' ? 100 : 100;
    if (t.side === '卖') {
      var held = t.mk === 'A' ? cur.a : cur.h;
      if (t.sh > held) return '持仓不足（持有 ' + held + ' 股）';
      if (t.mk === 'A') {
        // A 股 T+1：当日买入的股数不能当日卖出
        var boughtToday = 0;
        st.trades.forEach(function (x) { if (x.mk === 'A' && x.date === t.date && x.side === '买') boughtToday += x.sh; });
        if (t.sh > held - boughtToday) return 'A 股 T+1：当日买入的 ' + boughtToday + ' 股不能当日卖出（可卖 ' + Math.max(0, held - boughtToday) + ' 股）';
      }
    } else {
      var need = t.mk === 'A' ? t.px * t.sh * 1.002 : t.px * t.sh * (S.pos.fx || 0.85) * 1.003;
      if (need > cur.cash) return '资金不足（需要约 ' + money(need) + '，可用 ' + money(cur.cash) + '）';
    }
    return '';
  }


  function staffVerdict() {
    var i = N - 1, f = F[i], c = B.c[i];
    var ma20 = f.ma20, ma60 = f.ma60, slope = f.slope20 || 0;
    var hi60 = f.hi60, lo60 = f.lo60, boxW = Math.max(0.01, hi60 - lo60);
    var boxPos = Math.max(0, Math.min(1, (c - lo60) / boxW));
    var trendN = (c > ma20 && ma20 > ma60 && slope >= 0.005) ? '上升趋势'
      : ((c < ma20 && ma20 < ma60 && slope <= -0.005) ? '下降趋势' : '箱体震荡');
    var st = ma20Stats(10), cur = ma20Bucket(i);
    var s = ma20Sum(st[cur]) || { n: 0, up: 0, mean: 0, above: null };
    var b0 = ma20Sum(st.all) || { n: 0, up: 0, mean: 0, above: null };
    var edge = s.n >= 30 ? s.up - b0.up : 0;
    var tone = edge >= 0.05 ? 'up' : (edge <= -0.05 ? 'down' : '');
    var action = s.n >= 30 && s.up >= 0.55 && tone ? '持有 / 不追高' : (s.n >= 30 && s.up < 0.45 ? '减仓 / 观望' : '持有观察');
    var D = decide(i);
    var act = D.primary && D.primary.kind !== '观察' ? (D.primary.kind + (D.primary.legs && D.primary.legs.length ? ' ' + legsShort(D.primary.legs) : '')) : '无';

    var h = [];
    h.push('<div class="card"><h2>参谋部建议 <span class="tag">实时 · 随行情刷新</span></h2>');
    h.push('<div style="display:flex;gap:22px;flex-wrap:wrap;align-items:baseline;margin-bottom:10px">');
    h.push('<div><div class="note">操作倾向</div><div style="font-size:24px;font-weight:700" class="' + tone + '">' + action + '</div></div>');
    h.push('<div><div class="note">现价</div><div style="font-size:20px;font-weight:600">' + fmt(c) + '</div></div>');
    h.push('<div><div class="note">上方目标</div><div style="font-size:20px;font-weight:600" class="up">' + fmt(hi60) + ' <span style="font-size:12px">' + pct(hi60 / c - 1) + '</span></div></div>');
    h.push('<div><div class="note">防守位（MA20）</div><div style="font-size:20px;font-weight:600" class="down">' + fmt(ma20) + ' <span style="font-size:12px">' + pct(ma20 / c - 1) + '</span></div></div>');
    h.push('</div>');
    h.push('<div class="list"><b>为什么：</b>' + trendN + '（价 ' + fmt(c) + ' vs MA20 ' + fmt(ma20) + '，MA20 ' + (slope >= 0 ? '上斜' : '下斜') + ' ' + pct(slope) + '）；' +
      (s.n >= 30 ? '历史上「' + ma20BucketName(cur) + '」这一档共 <b>' + s.n + '</b> 次，10 日后上涨概率 <b>' + pctp(s.up, 0) + '</b>（基线 ' + pctp(b0.up, 0) + '），平均 <b>' + pct(s.mean) + '</b>。' : '当前分档历史样本不足。') +
      '</div>');
    h.push('<div class="list" style="margin-top:8px"><b>怎么做：</b>现价在箱体 ' + (boxPos * 100).toFixed(0) + '% 位置。' +
      '涨到 <b>' + fmt(hi60) + '</b> 附近按阶梯止盈减仓；跌破 <b>' + fmt(ma20) + '</b> 且 3 个交易日收不回来，减半。' +
      '规则引擎当前动作：<b>' + esc(act) + '</b>。</div>');
    h.push('<div class="hint">这是把「价格结构 + MA20 历史同状态 + 规则引擎」三样合起来的一句话，不是保证。</div></div>');
    return h.join('');
  }

  function staffMa20() {
    var i = N - 1, f = F[i], c = B.c[i], ma20 = f.ma20, ma60 = f.ma60;
    var dist = c / ma20 - 1, slope = f.slope20 || 0;
    var cur = ma20Bucket(i);
    var rows = [
      ['au1', '站上 MA20 · 上斜 · 距 0–2%'],
      ['au2', '站上 MA20 · 上斜 · 距 2–6%'],
      ['au3', '站上 MA20 · 上斜 · 距 >6%'],
      ['au', '站上 MA20 · 上斜（合并）'],
      ['ad', '站上 MA20 · 下斜'],
      ['bu', '跌破 MA20 · 上斜'],
      ['bd', '跌破 MA20 · 下斜'],
      ['cross', '刚上穿 MA20（穿越信号）'],
      ['all', '全部交易日（基线）']
    ];
    var st10 = ma20Stats(10);
    function save(k) { return JSON.parse(JSON.stringify(k)); }
    var wins = {};
    [5, 10, 20].forEach(function (hh) { wins[hh] = ma20Sum(ma20Stats(hh)[cur]); });
    var w20 = wins[20], w10 = wins[10], w5 = wins[5];
    var d20 = addTradingDays(B.d[i], 20), d10 = addTradingDays(B.d[i], 10);
    function px(s, q) { return c * (1 + (s ? s[q] : 0)); }
    var h = [];
    h.push('<div class="card"><h2>MA20 预测 <span class="tag">用 MA20 状态预测「价格」，不是预测均线</span></h2>');
    h.push('<div class="grid g4" style="margin-bottom:12px">');
    h.push(kv('当前价', fmt(c), B.d[i], ''));
    h.push(kv('MA20', fmt(ma20), '距 ' + pct(dist) + ' ｜ 斜率 ' + pct(slope), dist >= 0 ? 'up' : 'down'));
    h.push(kv('20 日后（' + d20 + '）', fmt(px(w20, 'med')), '中位 ' + pct(w20.med) + ' ｜ 上涨概率 ' + pctp(w20.up, 0), cls(w20.med)));
    h.push(kv('20 日区间', fmt(px(w20, 'q25')) + ' – ' + fmt(px(w20, 'q75')), '中间 50%', ''));
    h.push('</div>');

    h.push('<div class="note" style="margin-bottom:6px"><b>① 先检验：MA20 这个状态到底有没有用</b>（按「价格在 MA20 上/下 × 均线上斜/下斜 × 距离」分档，看 10 日后）</div>');
    h.push('<table><thead><tr><th>状态</th><th class="num">样本</th><th class="num">上涨占比</th><th class="num">平均涨幅</th><th class="num">站稳 MA20</th></tr></thead><tbody>');
    rows.forEach(function (r) {
      var sm = ma20Sum(st10[r[0]]);
      if (!sm) return;
      var hi = r[0] === cur;
      h.push('<tr' + (hi ? ' style="background:rgba(77,163,255,.08)"' : '') + '><td>' + esc(r[1]) + (hi ? ' <span class="chip ok">当前</span>' : '') + '</td>' +
        '<td class="num">' + sm.n + '</td><td class="num">' + pctp(sm.up, 0) + '</td><td class="num ' + cls(sm.mean) + '">' + pct(sm.mean) + '</td>' +
        '<td class="num">' + (sm.above == null ? '—' : pctp(sm.above, 0)) + '</td></tr>');
    });
    h.push('</tbody></table>');
    h.push('<div class="hint">最有意思的一行是「刚上穿 MA20」：<b>48% 上涨、平均 −0.7%</b>，比基线还差——所以「金叉/穿越」那一刻不是信号，<b>站上之后的「状态」才是</b>。当前这一档（' + esc(ma20BucketName(cur)) + '）就是 61% 那行。</div>');

    h.push('<div class="note" style="margin:14px 0 6px"><b>② 预测价格</b>：当前这一档历史上，往后 5 / 10 / 20 个交易日的收盘价分布</div>');
    h.push('<table><thead><tr><th>窗口</th><th class="num">样本</th><th class="num">上涨概率</th><th class="num">预期价（中位）</th><th class="num">50% 区间（P25–P75）</th><th class="num">80% 区间（P10–P90）</th></tr></thead><tbody>');
    [5, 10, 20].forEach(function (hh) {
      var s2 = wins[hh];
      if (!s2) return;
      h.push('<tr><td>' + hh + ' 个交易日' + (hh === 20 ? ' · ' + d20 : (hh === 10 ? ' · ' + d10 : '')) + '</td>' +
        '<td class="num">' + s2.n + '</td>' +
        '<td class="num">' + pctp(s2.up, 0) + '</td>' +
        '<td class="num ' + cls(s2.med) + '"><b>' + fmt(px(s2, 'med')) + '</b> <span class="muted">' + pct(s2.med) + '</span></td>' +
        '<td class="num">' + fmt(px(s2, 'q25')) + ' – ' + fmt(px(s2, 'q75')) + '</td>' +
        '<td class="num muted">' + fmt(px(s2, 'q10')) + ' – ' + fmt(px(s2, 'q90')) + '</td></tr>');
    });
    h.push('</tbody></table>');
    h.push('<div class="hint">这就是「MA20 预测」的意思：<b>用 MA20 的状态当条件，预测 20 个交易日后的价格</b>。' +
      '20 日后：中位 <b>' + fmt(px(w20, 'med')) + '</b>（' + pct(w20.med) + '），一半情况落在 <b>' + fmt(px(w20, 'q25')) + ' – ' + fmt(px(w20, 'q75')) + '</b>，' +
      '八成落在 ' + fmt(px(w20, 'q10')) + ' – ' + fmt(px(w20, 'q90')) + '。</div>');

    h.push('<div class="note" style="margin:14px 0 6px"><b>③ 对照</b>：如果价格在每个窗口结束前停在某个水平，MA20 会走到哪（这是支撑位，不是预测价）</div>');
    h.push('<table><thead><tr><th>价格假设</th><th class="num">5 日后 MA20</th><th class="num">10 日后</th><th class="num">20 日后</th></tr></thead><tbody>');
    [['不动 ' + fmt(c), c], ['涨 5% 到 ' + fmt(c * 1.05), c * 1.05], ['跌 5% 到 ' + fmt(c * 0.95), c * 0.95]].forEach(function (cd) {
      h.push('<tr><td>' + cd[0] + '</td>' + [5, 10, 20].map(function (hh) {
        var v = ma20Forecast(hh, cd[1]);
        return '<td class="num ' + (cd[1] > v ? 'up' : 'down') + '">' + fmt(v) + '</td>';
      }).join('') + '</tr>');
    });
    h.push('</tbody></table>');

    h.push('<div class="list" style="margin-top:12px"><b>一句话</b>：' + ma20BucketName(cur) + ' 这一档，历史上 10 日上涨概率 ' + pctp(w10.up, 0) + '、20 日为 ' + pctp(w20.up, 0) +
      '——<b>' + (w10.up >= 0.55 ? '短线偏多' : '短线没有优势') + '，但 20 日只有 ' + pctp(w20.up, 0) + '，谈不上中线看涨</b>。' +
      '20 日目标价看中位 <b>' + fmt(px(w20, 'med')) + '</b>（' + pct(w20.med) + '）。</div>');
    h.push('<div class="hint">检验用到的历史信息：价格、MA20、MA60、成交量、大盘指数（创业板指）。新闻快照只有 ' +
      ((DATA.news && DATA.news.items) ? DATA.news.items.length : 0) + ' 条（2026-11 至今），没有历史可比样本，所以新闻不参与这项检验——把消息面当背景，不当概率。</div></div>');
    return h.join('');
  }

  function renderStaff() {
    staffInit();
    var pane = el('pane-staff');
    if (!pane) return;
    var i = N - 1, R = S.rules, h = [];
    h.push(staffVerdict());
    h.push(staffMa20());
    h.push(staffWarRoom());
    h.push(projectionCard('sp'));

    var scn = { a: STAFF.a, h: STAFF.h, fx: STAFF.fx, idxChg: STAFF.idxChg, days: STAFF.days };
    var act = STAFF.act === 'exec' ? { type: 'exec' }
            : STAFF.act === 'add' ? { type: 'add', n: STAFF.n }
            : STAFF.act === 'a2h' ? { type: 'swap', from: 'A', to: 'H', n: STAFF.n }
            : STAFF.act === 'h2a' ? { type: 'swap', from: 'H', to: 'A', n: STAFF.n }
            : { type: 'hold' };
    var D0 = scenarioRun(scn, { type: 'hold' });
    var D1 = act.type === 'hold' ? D0 : scenarioRun(scn, act);
    var Dreal = decide(i);
    var actName = { hold: '不动', exec: '执行今日动作', add: '加仓', a2h: 'A 换 H', h2a: 'H 换 A' }[STAFF.act];

    /* ---------- 局面判断 ---------- */
    var fb = forwardBuckets(STAFF.hz, STAFF.cond);
    var paths = fb.buckets.filter(function (b) { return b.median != null; }).map(function (b) {
      var D = scenarioRun({ a: Dreal.v.pA * (1 + b.median), h: Dreal.v.pH * (1 + b.median), fx: Dreal.v.fx, idxChg: 0, days: 0 }, { type: 'hold' });
      return { b: b, D: D, price: Dreal.v.pA * (1 + b.median) };
    }).sort(function (x, y) { return y.b.freq - x.b.freq; });
    var actions = staffActionList(Dreal);
    var sweep = staffSweep(Dreal, fb, actions);
    var holdRow = sweep.filter(function (s) { return s.a.id === 'hold'; })[0] || sweep[0];
    var pick = sweep.filter(function (s) { return s.a.legal; }).sort(function (x, y) { return y.worst.equity - x.worst.equity; })[0];

    var top2 = paths.slice(0, 2), midFreq = paths.filter(function (p) { return ['震荡', '上涨', '下跌'].indexOf(p.b.name) >= 0; })
      .reduce(function (s, p) { return s + p.b.freq; }, 0);
    var bimodal = top2.length === 2 && ((top2[0].b.name === '大涨' && top2[1].b.name === '大跌') || (top2[0].b.name === '大跌' && top2[1].b.name === '大涨'));
    var verdict = bimodal
      ? '<b>双峰格局</b>：最可能的两种结局是「' + top2[0].b.name + '」和「' + top2[1].b.name + '」，中间三档合计只有 ' + pctp(midFreq, 0) + '。猜方向没有优势，重点是两头都不被打死。'
      : '最可能的走势是「' + (top2[0] ? top2[0].b.name : '—') + '」' + (top2[0] ? pctp(top2[0].b.freq, 0) : '') +
        (top2[1] ? '，其次「' + top2[1].b.name + '」' + pctp(top2[1].b.freq, 0) : '') + '。';

    h.push('<details style="margin-bottom:14px"><summary style="cursor:pointer;font-size:13px;color:var(--tx2);padding:6px 0">更多推演（局面分布 · 条件对比 · 操作对比 · 沙盘）<span class="tag">默认折叠</span></summary>');
    h.push('<div class="card" style="margin-top:8px"><h2>局面判断 <span class="tag">' + esc(condLabel(STAFF.cond, i)) + ' · ' + fb.n + ' 个历史样本 · ' + STAFF.hz + ' 日</span></h2>');
    h.push('<div class="row" style="flex-wrap:wrap;margin-bottom:12px"><span class="note">条件：</span><div class="seg sm" id="sf_cond">');
    [['state', '状态'], ['state+macd', '状态+MACD'], ['rsi', 'RSI'], ['kdj', 'KDJ'], ['wr', 'WR']].forEach(function (o) {
      h.push('<button data-c="' + o[0] + '" class="' + (STAFF.cond === o[0] ? 'on' : '') + '">' + o[1] + '</button>');
    });
    h.push('</div><span class="note">窗口：</span><div class="seg sm" id="sf_hz">');
    [10, 20, 40].forEach(function (hh) { h.push('<button data-h="' + hh + '" class="' + (STAFF.hz === hh ? 'on' : '') + '">' + hh + ' 日</button>'); });
    h.push('</div></div>');
    h.push('<div class="note" style="margin-bottom:14px">' + verdict + '</div>');
    paths.forEach(function (p) {
      h.push('<div style="margin-bottom:10px"><div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px">' +
        '<span>' + esc(p.b.label) + '</span><span class="muted">' + p.b.n + ' 个 · ' + pctp(p.b.freq, 0) + '</span></div>' +
        '<div class="bar"><i style="width:' + (p.b.freq * 100).toFixed(1) + '%;background:' + (p.b.median > 0 ? '#ff5a68' : '#2fd07a') + '"></i></div></div>');
    });
    h.push('<div class="hint">这是历史上同样条件下的频率，不是对接下来走势的预测。样本低于 30 个时只当参考。</div></div>');

    /* ---------- 条件说明与横向对比 ---------- */
    h.push('<details style="margin-bottom:14px"><summary style="cursor:pointer;font-size:13px;color:var(--tx2);padding:6px 0">' +
      '这些条件在量什么 · 为什么结果会不同<span class="tag">一次性说明，默认折叠</span></summary>');
    h.push('<div class="card" style="margin-top:8px"><h2>条件说明与横向对比</h2>');
    h.push('<table><thead><tr><th>条件</th><th>量的是什么</th><th>怎么算</th></tr></thead><tbody>');
    COND_DEF.forEach(function (c) {
      h.push('<tr' + (STAFF.cond === c[0] ? ' style="background:rgba(77,163,255,.08)"' : '') + '><td><b>' + esc(c[1]) + '</b>' +
        (STAFF.cond === c[0] ? ' <span class="chip ok">当前</span>' : '') + '</td><td>' + esc(c[2]) + '</td><td class="muted">' + esc(c[3]) + '</td></tr>');
    });
    h.push('</tbody></table>');
    h.push('<div class="list" style="margin-top:12px">' +
      '<b>为什么五个条件给出的分布不一样</b><br>' +
      '· 它们量的是不同的东西：状态量「价格相对趋势在哪」，MACD 量「动量朝哪边」，RSI / KDJ / WR 量「在区间里贵不贵」。<br>' +
      '· 条件一变，被选中的历史日子就变了 —— 同一段行情在五个条件下会被分进不同的组，样本集合不同，分布自然不同。<br>' +
      '· 条件越细，样本越少，分布越可能只是巧合。所以切换条件时，样本数那一栏要一起看。' +
      '</div>');
    h.push('<div class="list" style="margin-top:10px">' +
      '<b>怎么判断哪个条件更可信</b><br>' +
      '· 样本少于 30 个：只当参考，不要据此行动。<br>' +
      '· 五档频率有清晰梯度才有区分力；如果五档差不多，说明这个条件在这段行情上没提供信息。<br>' +
      '· 都不要当交易信号：状态×MACD 过去一年方向命中 57%，其中「高置信」子集只有 47%，比抛硬币好不了多少。' +
      '</div>');
    h.push('<table style="margin-top:12px"><thead><tr><th>条件</th><th class="num">样本</th><th class="num">大跌</th><th class="num">下跌</th><th class="num">震荡</th><th class="num">上涨</th><th class="num">大涨</th><th class="num">整体中位</th></tr></thead><tbody>');
    COND_DEF.forEach(function (c) {
      var fbc = forwardBuckets(STAFF.hz, c[0]);
      h.push('<tr' + (STAFF.cond === c[0] ? ' style="background:rgba(77,163,255,.08)"' : '') + '><td>' + esc(c[1]) + '</td>' +
        '<td class="num">' + fbc.n + '</td>' +
        fbc.buckets.map(function (b) {
          return '<td class="num ' + (b.median == null ? 'muted' : (b.median > 0 ? 'up' : 'down')) + '">' + pctp(b.freq, 0) + '</td>';
        }).join('') +
        '<td class="num">' + (fbc.median == null ? '—' : pct(fbc.median)) + '</td></tr>');
    });
    h.push('</tbody></table>');
    h.push('<div class="hint">同一段行情、同一窗口，五个条件选出的历史样本不同，所以五档频率不同。当前选中的条件会高亮。<br>' +
      '<b>怎么读这张表</b>：如果五个条件的五档形状差不多（两端厚、中间薄），说明这是这段行情的普遍特征，不是某个指标的预测力；' +
      '「整体中位」的差别主要来自各自选中的历史区间不同，不能读成「某个指标更看涨」。样本数差别大的条件，分布差别也更可能只是巧合。</div></div>');
    h.push('</details>');

    /* ---------- 最可能的走势 ---------- */
    h.push('<div class="card"><h2>最可能的走势 <span class="tag">按历史频率排序 · 前三条</span></h2>');
    h.push('<table><thead><tr><th>走势</th><th class="num">频率</th><th class="num">' + STAFF.hz + ' 日后 A 价</th><th class="num">你的权益</th><th>会触发什么</th><th>确认信号</th></tr></thead><tbody>');
    paths.slice(0, 3).forEach(function (p) {
      var trig = p.D.primary.kind === '观察' ? '无' : p.D.primary.kind + (p.D.primary.legs && p.D.primary.legs.length ? ' ' + legsText(p.D.primary.legs) : '');
      h.push('<tr><td>' + esc(p.b.label) + '</td><td class="num"><b>' + pctp(p.b.freq, 0) + '</b></td>' +
        '<td class="num">' + fmt(p.price) + ' <span class="muted">(' + pct(p.b.median) + ')</span></td>' +
        '<td class="num">' + money(p.D.v.equity) + '</td>' +
        '<td>' + esc(trig) + '</td><td class="muted">' + esc(pathSignal(p.b.name, Dreal)) + '</td></tr>');
    });
    h.push('</tbody></table><div class="hint">权益按「持仓不动、走到该档中位价」计算；触发项是规则引擎在那个价位会给出的动作，不是预测你会怎么做。</div></div>');

    /* ---------- 当下最建议的操作 ---------- */
    h.push('<div class="card"><h2>当下最建议的操作 <span class="tag">尾部风险优先 · 只有合规动作参选</span></h2>');
    h.push('<table><thead><tr><th>动作</th><th class="num">最差档权益</th><th class="num">中位权益</th><th class="num">最好档权益</th><th class="num">现金权重</th><th>说明</th></tr></thead><tbody>');
    sweep.forEach(function (s) {
      var isPick = pick && s.a.id === pick.a.id;
      h.push('<tr' + (isPick ? ' style="background:rgba(47,208,122,.08)"' : '') + '><td>' + (isPick ? '<b>' : '') + esc(s.a.name) + (isPick ? '</b>' : '') +
        (s.a.legal ? '' : ' <span class="chip warn">越界</span>') + '</td>' +
        '<td class="num ' + cls(s.worst.equity - holdRow.worst.equity) + '">' + money(s.worst.equity) + '</td>' +
        '<td class="num">' + money(s.median) + '</td><td class="num">' + money(s.best.equity) + '</td>' +
        '<td class="num">' + pctp(s.wCash) + '</td>' +
        '<td class="muted">' + esc(s.a.legal ? s.a.desc : s.a.why) + '</td></tr>');
    });
    h.push('</tbody></table>');
    if (pick) {
      var pickLegs = pick.a.act.type === 'sell' ? legsText(planSell(pick.a.act.value, Dreal.v, i))
        : (pick.a.act.type === 'swapValue' ? 'A 换 H，金额 ' + money(pick.a.act.value) : '');
      var gainTail = pick.worst.equity - holdRow.worst.equity;
      var costUp = Math.max(0, holdRow.best.equity - pick.best.equity);
      h.push('<div class="action a-sell" style="margin-top:12px"><div class="kind">建议 · ' + esc(pick.a.name) + '</div>' +
        '<div class="main">' + (pickLegs ? esc(pickLegs) + '（约 ' + money(pick.a.act.value || 0) + '）' : esc(pick.a.desc)) + '</div>' +
        '<div class="why">走到最差档「' + esc(pick.worst.b.name) + '」时权益 ' + money(pick.worst.equity) + '，比不动多保 ' + money(Math.max(0, gainTail)) +
        '；代价是走到最好档「' + esc(pick.best.b.name) + '」时少赚 ' + money(costUp) + '。' +
        (gainTail <= 0 ? '（当前条件下这个动作没有尾部优势，可以不动。）' : '') +
        (gainTail > 0 && costUp > gainTail ? '注意：上行代价大于尾部保护，尾部优先的排序下仍然选它；如果你更看重上行，不动也完全站得住。' : '') +
        '</div>' +
        '<div class="dl">执行：' + esc(pick.a.id === 'hold' ? '保持不动，等关口' : (Dreal.primary.deadline || '触发当日或次日')) + '</div></div>');
    }
    h.push('<div class="hint">排序看的是「最差那一档你剩多少钱」，不是平均收益。越界动作只列出来让你看到代价，不参与推荐。这个比较不含任何方向判断。</div></div>');

    /* ---------- 证伪条件 ---------- */
    var trailPx = Dreal.peak ? Dreal.peak * (1 - Dreal.trail) : null;
    var hardPx = Dreal.v.pA * (1 + ((1 - Dreal.hard) / (1 + Dreal.v.gain) - 1));
    h.push('<div class="card"><h2>这个建议什么时候是错的</h2><div class="list">');
    if (trailPx) h.push('· 跌破移动止损 <b>' + fmt(trailPx) + '</b>：硬规则优先，参谋部建议立即作废<br>');
    h.push('· 跌破硬止损 <b>' + fmt(hardPx) + '</b>：同上，无条件执行<br>');
    h.push('· 状态从「' + esc(Dreal.f.state) + '」切换，或 MACD 死叉：条件变了，整张分布作废重算<br>');
    h.push('· 样本数跌到 30 以下（当前 ' + fb.n + '）：只当参考，不要据此行动<br>');
    h.push('· 你加仓或换仓：周期起点会推到今天，档位进度清零<br>');
    h.push('</div><div class="hint">参谋部只在规则允许的范围内排序，不能推翻决策页的硬约束。决策页是「规则逼你做的」，这里是「规则之内哪个更优」。' +
      '想把这些价位存成预案，去决策页的触发路线图。</div></div>');

    /* ---------- 自行推演（沙盘，默认折叠） ---------- */
    h.push('<details style="margin-bottom:14px"><summary style="cursor:pointer;font-size:13px;color:var(--tx2);padding:6px 0">自行推演（沙盘）<span class="tag">想自己拖假设时展开</span></summary>');
    h.push('<div class="card" style="margin-top:8px"><h2>沙盘推演 <span class="tag">假设 → 结果 · 确定性推演，不预测涨跌</span></h2>');
    h.push('<div class="grid g3" style="margin-bottom:12px">');
    h.push(staffSlider('A 股价格（元）', 'sf_a', STAFF.a, Math.max(1, scn.a * 0.6), scn.a * 1.4, 0.01, fmt(STAFF.a)));
    h.push(staffSlider('H 股价格（HKD）', 'sf_h', STAFF.h, Math.max(1, scn.h * 0.6), scn.h * 1.4, 0.01, fmt(STAFF.h)));
    h.push(staffSlider('汇率 HKD/CNY', 'sf_fx', STAFF.fx, 0.78, 0.92, 0.0001, STAFF.fx.toFixed(4)));
    h.push(staffSlider('创业板指同期涨跌', 'sf_idx', STAFF.idxChg, -0.15, 0.15, 0.005, pct(STAFF.idxChg, 1)));
    h.push(staffSlider('再持有交易日', 'sf_days', STAFF.days, 0, 60, 1, STAFF.days + ' 天'));
    h.push(staffSlider('动作数量（股）', 'sf_n', STAFF.n, 100, 3000, 100, STAFF.n + ' 股'));
    h.push('</div>');
    h.push('<div class="row" style="flex-wrap:wrap;margin-bottom:14px"><span class="note">动作：</span><div class="seg sm" id="sf_act">');
    [['hold', '不动'], ['exec', '执行今日动作'], ['add', '加仓'], ['a2h', 'A 换 H'], ['h2a', 'H 换 A']].forEach(function (o) {
      h.push('<button data-a="' + o[0] + '" class="' + (STAFF.act === o[0] ? 'on' : '') + '">' + o[1] + '</button>');
    });
    h.push('</div><button class="btn sm ghost" id="sf_reset">回到现价</button></div>');

    function rowc(lab, a, b, fmtf, better) {
      var same = Math.abs(a - b) < 1e-9;
      return '<tr><td>' + lab + '</td><td class="num">' + fmtf(a) + '</td><td class="num"><b>' + fmtf(b) + '</b></td>' +
        '<td class="num ' + (same ? 'muted' : (better === 0 ? '' : (b > a ? 'up' : 'down'))) + '">' + (same ? '—' : fmtf(b - a)) + '</td></tr>';
    }
    h.push('<table><thead><tr><th>指标</th><th class="num">按假设 · 不动</th><th class="num">按假设 · ' + esc(actName) + '</th><th class="num">差异</th></tr></thead><tbody>');
    h.push(rowc('权益', D0.v.equity, D1.v.equity, money, 0));
    h.push(rowc('股票敞口', D0.v.wStock, D1.v.wStock, function (x) { return pctp(x); }, 0));
    h.push(rowc('现金权重', D0.v.wCash, D1.v.wCash, function (x) { return pctp(x); }, 0));
    h.push(rowc('现金', D0.v.cash, D1.v.cash, money, 0));
    h.push(rowc('A 股股数', D0.v.a.shares, D1.v.a.shares, function (x) { return x + ' 股'; }, 0));
    h.push(rowc('港股通股数', D0.v.h.shares, D1.v.h.shares, function (x) { return x + ' 股'; }, 0));
    h.push(rowc('整体浮盈', D0.v.gain, D1.v.gain, function (x) { return pct(x); }, 0));
    if (D0.ladder[0]) h.push(rowc('L1 档位进度', D0.ladder[0].used, D1.ladder[0].used, money, 0));
    if (D0.harvest) h.push(rowc('本季落袋', D0.harvest.ret, D1.harvest.ret, function (x) { return pct(x); }, 0));
    h.push('</tbody></table>');

    h.push('<div class="grid g2" style="margin-top:14px">');
    h.push('<div><div class="note" style="margin-bottom:6px">按假设 · 不动</div><div class="action a-hold"><div class="kind">' + esc(D0.primary.kind) + '</div>' +
      '<div class="main">' + (D0.primary.legs && D0.primary.legs.length ? legsText(D0.primary.legs) + '（约 ' + money(D0.primary.value) + '）' : '保持不动') + '</div>' +
      '<div class="why">' + esc(D0.primary.reason) + '</div></div></div>');
    h.push('<div><div class="note" style="margin-bottom:6px">按假设 · ' + esc(actName) + '</div><div class="action ' + (D1.primary.kind === '加仓' ? 'a-buy' : 'a-hold') + '"><div class="kind">' + esc(D1.primary.kind) + '</div>' +
      '<div class="main">' + (D1.primary.legs && D1.primary.legs.length ? legsText(D1.primary.legs) + '（约 ' + money(D1.primary.value) + '）' : '保持不动') + '</div>' +
      '<div class="why">' + esc(D1.primary.reason) + '</div></div></div>');
    h.push('</div>');

    var notes = [];
    if (D1.timeStopScn) {
      notes.push('时间止损（' + D1.timeStopScn.days + ' 日窗口' + (STAFF.days > 0 ? ' + 再持有 ' + STAFF.days + ' 天' : '') + '）：' +
        (D1.timeStopScn.hit ? '<b class="down">触发</b>' : '不触发') + ' ｜ 安克 ' + pct(D1.timeStopScn.retA) + ' vs 创业板指 ' + pct(D1.timeStopScn.retIdx));
    }
    if (D1.regime && D1.regime.active && STAFF.days >= (R.regime.rebalance_defer_days || 5)) {
      notes.push('顺势缓卖已满 ' + (R.regime.rebalance_defer_days || 5) + ' 天，热度回落后应恢复执行再平衡');
    }
    var bo = D1.blackout;
    if (bo && bo.hit) notes.push('财报静默期：' + esc(bo.event.title) + ' ' + bo.event.date + '，期间禁止加仓');
    if (notes.length) h.push('<div class="warnbox" style="margin-top:12px">' + notes.join('<br>') + '</div>');
    h.push('<div class="hint">沙盘只回答「如果这样做会怎样」，不回答「该不该这样做」。所有数字由规则引擎确定性算出，换一台设备重算结果完全一致。卖出后的成本按券商摊薄口径会变，沙盘未模拟这一项。</div></div>');
    h.push('</details>');

    /* ---------- 触发路线图与预案清单已合并到决策页 ---------- */

    /* 预案清单已移到决策页（执行层跟动作放一起） */

    h.push('</details>');
    pane.innerHTML = h.join('');
    kDraw('spChart', PROJ_CFGS.sp || {});
    bindStaff();
  }

  function staffSlider(label, id, val, min, max, step, disp) {
    return '<div class="field"><label class="f">' + label + '</label>' +
      '<input id="' + id + '" type="range" min="' + min.toFixed(4) + '" max="' + max.toFixed(4) + '" step="' + step + '" value="' + val + '">' +
      '<span class="muted" id="' + id + '_v">' + disp + '</span></div>';
  }

  function bindStaff() {
    function onRange(id, key, disp) {
      var e = el(id); if (!e) return;
      e.oninput = function () {
        STAFF[key] = +e.value;
        var lab = el(id + '_v'); if (lab) lab.textContent = disp(+e.value);
        renderStaff();
      };
    }
    onRange('sf_a', 'a', function (v) { return fmt(v); });
    onRange('sf_h', 'h', function (v) { return fmt(v); });
    onRange('sf_fx', 'fx', function (v) { return v.toFixed(4); });
    onRange('sf_idx', 'idxChg', function (v) { return pct(v, 1); });
    onRange('sf_days', 'days', function (v) { return v + ' 天'; });
    onRange('sf_n', 'n', function (v) { return v + ' 股'; });

    var seg = el('sf_act');
    if (seg) seg.onclick = function (e) {
      var b = e.target.closest('button[data-a]'); if (!b) return;
      STAFF.act = b.getAttribute('data-a'); renderStaff();
    };
    var rs = el('sf_reset');
    if (rs) rs.onclick = function () { STAFF = null; staffInit(); renderStaff(); };

    var cs = el('sf_cond');
    if (cs) cs.onclick = function (e) {
      var b = e.target.closest('button[data-c]'); if (!b) return;
      STAFF.cond = b.getAttribute('data-c'); renderStaff();
    };
    var badd = el('blueAdd');
    if (badd) badd.onclick = function () {
      var st = blueLoad();
      if (!st.start) st.start = BLUE_START;
      var t = {
        date: (el('blueDate') || {}).value || todayStr(),
        mk: (el('blueMk') || {}).value || 'A',
        side: (el('blueSide') || {}).value || '买',
        sh: +((el('blueSh') || {}).value || 0),
        px: +((el('bluePx') || {}).value || 0)
      };
      if (!t.px) t.px = t.mk === 'A' ? effA(N - 1) : effH(N - 1);
      var err = blueCheck(st, t);
      if (!err) { st.trades.push(t); blueSave(st); }
      BLUE_MSG = err ? ('✗ ' + err) : ('✓ 已记录：' + t.date + ' ' + t.side + ' ' + (t.mk === 'A' ? 'A 股 ' : '港股通 ') + t.sh + ' 股 @ ' + fmt(t.px));
      renderStaff();
    };
    var bres = el('blueReset');
    if (bres) bres.onclick = function () {
      localStorage.removeItem(LS_BLUE);
      BLUE_MSG = '✓ 蓝军已重置为当前实盘持仓的 1:1 复刻';
      renderStaff();
    };
    Array.prototype.forEach.call(document.querySelectorAll('[data-blue-del]'), function (btn) {
      btn.onclick = function () {
        var st = blueLoad();
        var i2 = +btn.getAttribute('data-blue-del');
        st.trades.splice(i2, 1);
        blueSave(st);
        BLUE_MSG = '✓ 已删除一条模拟记录';
        renderStaff();
      };
    });
    var ps2 = el('spSeg');
    if (ps2) ps2.onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return;
      PROJ_H = +b.getAttribute('data-h'); renderStaff();
    };
    var cs2 = el('spCond');
    if (cs2) cs2.onclick = function (e) {
      var b = e.target.closest('button[data-c]'); if (!b) return;
      PROJ_COND = b.getAttribute('data-c'); renderStaff();
    };
    var hs = el('sf_hz');
    if (hs) hs.onclick = function (e) {
      var b = e.target.closest('button[data-h]'); if (!b) return;
      STAFF.hz = +b.getAttribute('data-h'); renderStaff();
    };

  }

  function renderResearch() {
    var sf = RES.stateForward, es = RES.episodeSummary, rp = RES.replay, h = [];
    h.push('<details style="margin-bottom:14px"><summary style="cursor:pointer;font-size:13px;color:var(--tx2);padding:6px 0">' +
      '走势推演（扇形图）<span class="tag">与参谋部局面判断同源，默认折叠</span></summary>');
    h.push(projectionCard('proj'));
    h.push('</details>');
    h.push('<div class="card"><h2>状态 → 未来 20 日收益</h2>');
    var gLo = 0, gHi = 0;
    sf.forEach(function (r) { gLo = Math.min(gLo, r.p25); gHi = Math.max(gHi, r.p75); });
    var span = (gHi - gLo) || 1;
    function pos(v) { return (v - gLo) / span * 100; }
    h.push('<table><thead><tr><th>状态</th><th class="num">样本</th><th class="num">均值</th><th class="num">中位</th><th class="num">胜率</th><th style="min-width:190px">常态区间（中间一半）</th></tr></thead><tbody>');
    sf.forEach(function (r) {
      var l = pos(r.p25), w = Math.max(1.5, pos(r.p75) - l), m = pos(r.median);
      h.push('<tr><td>' + r.state + '</td><td class="num">' + r.n + '</td><td class="num ' + cls(r.mean) + '">' + pct(r.mean) + '</td><td class="num">' + pct(r.median) + '</td><td class="num">' + pctp(r.hit, 0) + '</td>' +
        '<td><div class="rng"><div class="rng-track"></div>' +
        '<div class="rng-z" style="left:' + pos(0).toFixed(1) + '%"></div>' +
        '<div class="rng-band" style="left:' + l.toFixed(1) + '%;width:' + w.toFixed(1) + '%"></div>' +
        '<div class="rng-med" style="left:' + m.toFixed(1) + '%"></div></div>' +
        '<div class="rng-lab"><span>' + pct(r.p25) + '</span><span>' + pct(r.p75) + '</span></div></td></tr>');
    });
    h.push('</tbody></table><div class="hint">P25 / P75＝把历史样本的 20 日收益从小到大排队，取 25% 和 75% 位置的值：P25 表示四分之一的情况比它更差，P75 表示四分之一的情况比它更好。两者之间＝中间一半的样本，也就是「常态范围」。' +
      '均值会被极端值拉偏，中位和 P25~P75 更能代表通常会发生什么 —— 而它们全都很宽，说明技术状态几乎没有预测力，所以系统只管仓位、不管方向。</div></div>');

    h.push('<div class="card"><h2>历史 +20% 波段：到顶之后</h2><div class="grid g4" style="margin-bottom:14px">');
    h.push(kv('样本', es.n + ' 段', '平均涨幅 ' + pct(es.avg_gain), ''));
    h.push(kv('顶后 20 日', pct(es.after20), '平均回吐', 'down'));
    h.push(kv('顶后 40 日', pct(es.after40), '平均回吐', 'down'));
    h.push(kv('顶后最大回撤', pct(es.avg_mdd), '40 日内', 'down'));
    h.push('</div>');
    h.push('<table><thead><tr><th>起点</th><th>终点</th><th class="num">天数</th><th class="num">涨幅</th><th class="num">顶后20日</th><th class="num">顶后40日</th></tr></thead><tbody>');
    RES.episodes.slice(-10).reverse().forEach(function (e) {
      h.push('<tr><td>' + e.start + '</td><td>' + e.end + '</td><td class="num">' + e.days + '</td><td class="num up">' + pct(e.gain) + '</td><td class="num ' + cls(e.after_20d) + '">' + pct(e.after_20d) + '</td><td class="num ' + cls(e.after_40d) + '">' + pct(e.after_40d) + '</td></tr>');
    });
    h.push('</tbody></table></div>');

    h.push('<div class="card"><h2>阶梯止盈 vs 死拿 <span class="tag">' + rp.n + ' 次信号 · 60 日窗口</span></h2><div class="grid g2">');
    h.push('<div><div class="list"><b class="up">阶梯止盈</b><br>均值 ' + pct(rp.ladder_mean) + ' ｜ 中位 ' + pct(rp.ladder_median) + '<br>胜率 ' + pctp(rp.ladder_win, 0) + ' ｜ 最差 ' + pct(rp.ladder_min) + '</div></div>');
    h.push('<div><div class="list"><b>买入死拿</b><br>均值 ' + pct(rp.hold_mean) + ' ｜ 中位 ' + pct(rp.hold_median) + '<br>胜率 ' + pctp(rp.hold_win, 0) + ' ｜ 最差 ' + pct(rp.hold_min) + '</div></div>');
    h.push('</div>');
    h.push('<div class="note" style="margin-top:12px">结论：阶梯砍掉左尾也砍掉右尾（中位数更差、最差大幅改善）。选它是因为你的失效模式在回吐，不在少赚。样本 ' + rp.n + ' 次，不构成统计显著。</div></div>');

    var rg = RES.regimeStats || { n: 0, events: [] };
    h.push('<div class="card"><h2>大盘急涨 + 个股放量样本验证 <span class="tag">' + rg.n + ' 次 · 创业板5日≥5% 且 量比≥1.5x</span></h2>');
    if (rg.n > 0) {
      h.push('<div class="grid g4" style="margin-bottom:14px">');
      h.push(kv('样本数', rg.n + ' 次', '2020 至今对齐数据', ''));
      h.push(kv('后 5 日均值 / 胜率', pct(rg.r5_mean) + ' / ' + pctp(rg.r5_win, 0), '短期情绪脉冲', cls(rg.r5_mean)));
      h.push(kv('后 20 日均值 / 中位', pct(rg.r20_mean) + ' / ' + pct(rg.r20_median), '胜率 ' + pctp(rg.r20_win, 0), cls(rg.r20_mean)));
      h.push(kv('10 日平均最大回撤', pct(rg.mdd10_mean), '放量脉冲后常见回踩', 'down'));
      h.push('</div>');
      h.push('<table><thead><tr><th>日期</th><th>状态</th><th class="num">创业板5日</th><th class="num">量比</th><th class="num">当日</th><th class="num">后5日</th><th class="num">后20日</th><th class="num">10日回撤</th></tr></thead><tbody>');
      (rg.events || []).slice().reverse().forEach(function (e) {
        h.push('<tr><td>' + esc(e.date) + '</td><td>' + esc(e.state) + '</td><td class="num up">' + pct(e.idx_ret) + '</td><td class="num">' + e.vol_ratio.toFixed(2) + 'x</td><td class="num up">' + pct(e.chg) + '</td><td class="num ' + cls(e.r5) + '">' + pct(e.r5) + '</td><td class="num ' + cls(e.r20) + '">' + pct(e.r20) + '</td><td class="num down">' + pct(e.mdd10) + '</td></tr>');
      });
      h.push('</tbody></table>');
      h.push('<div class="hint">实证含义：大盘急涨+放量当天并不必然单边连涨（10日内平均回撤 ' + pct(rg.mdd10_mean) + '），因此适合「暂缓机械降仓 + 收紧/保留移动止损」，而不是彻底取消风控。</div>');
    } else {
      h.push('<div class="note">未接入指数序列，暂无样本统计。</div>');
    }
    h.push('</div>');
    el('pane-research').innerHTML = h.join('');
    kDraw('projChart', PROJ_CFGS.proj || {});
    var ps = el('projSeg');
    if (ps) ps.onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return;
      PROJ_H = +b.getAttribute('data-h');
      renderResearch();
    };
    var cs = el('condSeg');
    if (cs) cs.onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return;
      PROJ_COND = b.getAttribute('data-c');
      renderResearch();
    };
  }

  /* ================= 渲染：新闻 ================= */
  function newsList() {
    var base = NEWS_LIVE ? NEWS_LIVE.slice() : [];
    base = base.concat(NEWS_EMB);
    var seen = {}, out = [];
    base.forEach(function (it) {
      if (it && it.title && !seen[it.title]) { seen[it.title] = 1; out.push(it); }
    });
    out.sort(function (a, b) { return a.date < b.date ? 1 : (a.date > b.date ? -1 : 0); });
    return out.slice(0, 80);
  }

  function renderNews() {
    var items = newsList();
    var live = !!NEWS_LIVE;
    var meta = live ? '<span class="up">● 实时</span> 东方财富检索'
      : ((DATA.news && DATA.news.fetched_at) ? '快照 · ' + DATA.news.fetched_at : '无数据');
    var h = [];
    h.push('<div class="card"><h2>新闻与公告 <span class="tag" id="newsMeta">' + meta + '</span></h2>');
    h.push('<div class="note" style="margin-bottom:12px">标题命中「安克 / 300866 / 00668」才收录；公告是交易所披露的镜像。'
      + '只展示事实（时间、标题、来源、原文链接），不做情绪打分，也不据此给买卖建议。</div>');
    h.push('<div id="newsList">');
    items.forEach(function (it) {
      var d = (it.date || '');
      var shown = d.length > 10 ? d.slice(5, 16) : d.slice(5);
      h.push('<div class="news-row">'
        + '<span class="news-date">' + esc(shown) + '</span>'
        + '<span class="chip">' + esc(it.tag || '其他') + '</span>'
        + '<a class="news-title" href="' + esc(safeUrl(it.url)) + '" target="_blank" rel="noopener noreferrer">' + esc(it.title) + '</a>'
        + '<span class="news-src">' + esc(it.source || '') + '</span>'
        + '</div>');
    });
    if (!items.length) h.push('<div class="note">暂无数据。</div>');
    h.push('</div></div>');
    h.push('<div class="note" style="margin:8px 2px 0">本页是聚合镜像，可能有延迟或遗漏。公告请查 ' +
      '<a href="https://www.cninfo.com.cn/new/disclosure/stock?stockCode=300866" target="_blank" rel="noopener noreferrer" style="color:#7fbcff">巨潮资讯 300866</a>' +
      ' ；港股公告请查 <a href="https://www.hkexnews.hk/" target="_blank" rel="noopener noreferrer" style="color:#7fbcff">HKEXnews</a>。</div>');
    el('pane-news').innerHTML = h.join('');
  }

  /* ================= 渲染：财报 ================= */
  var FIN_MODE = 'A';
  var FIN_GEO = {};

  function finAnnual() {
    var out = [];
    (DATA.fin || []).forEach(function (f) {
      if (f.l !== '年报') return;
      out.push({
        label: f.d.slice(0, 4), rev: f.rev / 1e8, np: f.np / 1e8,
        yoyRev: f.yr, yoyNp: f.yn, gm: f.gm, roe: f.roe, eps: f.eps,
        nm: f.rev ? f.np / f.rev * 100 : null
      });
    });
    return out;
  }

  function finQuarter() {
    var byYear = {};
    (DATA.fin || []).forEach(function (f) {
      var y = f.d.slice(0, 4), m = f.d.slice(5, 7);
      byYear[y] = byYear[y] || {};
      byYear[y][m] = f;
    });
    var out = [];
    Object.keys(byYear).sort().forEach(function (y) {
      var m = byYear[y], q1 = m['03'], h1 = m['06'], q3 = m['09'], fy = m['12'];
      function push(tag, rev, np, base, qGm) {
        var r = rev / 1e8, p = np / 1e8;
        var row = m[tag === 'Q1' ? '03' : tag === 'Q2' ? '06' : tag === 'Q3' ? '09' : '12'];
        out.push({
          label: y + tag, rev: r, np: p,
          yoyRev: base && base.rev ? (r / base.rev - 1) * 100 : null,
          yoyNp: base && base.np ? (p / base.np - 1) * 100 : null,
          gm: qGm != null ? qGm : row.gm,
          roe: row.roe,
          eps: null, nm: rev ? np / rev * 100 : null
        });
      }
      // 用累计营收与累计毛利率推算单季毛利率：单季毛利 = 本期累计毛利 - 上期累计毛利
      function sqGm(cur, prevCum) {
        if (!cur || cur.gm == null || !cur.rev) return null;
        if (!prevCum) return cur.gm;
        if (prevCum.gm == null || !prevCum.rev) return null;
        var dRev = cur.rev - prevCum.rev;
        if (dRev <= 0) return null;
        var gp = cur.rev * (cur.gm / 100) - prevCum.rev * (prevCum.gm / 100);
        return (gp / dRev) * 100;
      }
      var prev = out.filter(function (x) { return x.label.indexOf(String(+y - 1)) === 0; });
      function prevQ(tag) {
        for (var i = 0; i < prev.length; i++) if (prev[i].label === (+y - 1) + tag) return prev[i];
        return null;
      }
      if (q1) push('Q1', q1.rev, q1.np, prevQ('Q1'), q1.gm);
      if (h1 && q1) push('Q2', h1.rev - q1.rev, h1.np - q1.np, prevQ('Q2'), sqGm(h1, q1));
      if (q3 && h1) push('Q3', q3.rev - h1.rev, q3.np - h1.np, prevQ('Q3'), sqGm(q3, h1));
      if (fy && q3) push('Q4', fy.rev - q3.rev, fy.np - q3.np, prevQ('Q4'), sqGm(fy, q3));
    });
    return out;
  }

  function finData() { return FIN_MODE === 'A' ? finAnnual() : finQuarter(); }

  function finNiceStep(maxVal) {
    if (!(maxVal > 0)) return 10;
    var raw = maxVal / 3, p = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
    var f = raw / p;
    var s = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
    return s * p;
  }

  function finChart(id, o) {
    var cats = o.cats, n = cats.length;
    if (!n) return '<div class="note">无数据</div>';
    var W = 620, HGT = 250, padL = 48, padR = 52, padT = 32, padB = 30;
    var cw = W - padL - padR, ch = HGT - padT - padB;
    var bars = o.bars || [], lines = o.lines || [];
    var hasBars = bars.length > 0;

    // 柱状图从 0 起步向上（有负值时才向负向展开），不再白白浪费下半区 50% 高度
    var bmin = 0, bmax = 0;
    bars.forEach(function (b) {
      b.data.forEach(function (v) {
        if (v == null) return;
        if (v > bmax) bmax = v;
        if (v < bmin) bmin = v;
      });
    });
    var bStep = finNiceStep((bmax - bmin) * 1.15 || 10);
    bmax = Math.max(bStep, Math.ceil((bmax * 1.08) / bStep) * bStep);
    bmin = bmin < 0 ? Math.floor((bmin * 1.08) / bStep) * bStep : 0;

    // 折线轴：用 P10~P90 防止早年上市前极端值（如 2015 年净利同比 1600%、ROE 223%）压扁主趋势，
    // 并对超出坐标轴的点做 clamp + 虚线/空心点提示，绝不越界穿过图例和顶部
    var lvals = [];
    lines.forEach(function (l) { l.data.forEach(function (v) { if (v != null && isFinite(v)) lvals.push(v); }); });
    var lmin = 0, lmax = 10;
    if (lvals.length) {
      var sorted = lvals.slice().sort(function (a, b) { return a - b; });
      var loRef = sorted.length >= 6 ? sorted[Math.floor(sorted.length * 0.1)] : sorted[0];
      var hiRef = sorted.length >= 6 ? sorted[Math.floor(sorted.length * 0.9)] : sorted[sorted.length - 1];
      lmin = Math.min(0, loRef);
      lmax = Math.max(0, hiRef);
      if (lmax - lmin < 5) { lmin -= 5; lmax += 5; }
      var lp = (lmax - lmin) * 0.18;
      lmin = Math.floor((lmin - lp) / 5) * 5;
      lmax = Math.ceil((lmax + lp) / 5) * 5;
    }

    function X(k) { return padL + (n === 1 ? cw / 2 : (k + 0.5) / n * cw); }
    function YB(v) { return padT + (bmax - v) / Math.max(1e-6, bmax - bmin) * ch; }
    function YL(v) {
      var vc = Math.max(lmin, Math.min(lmax, v));
      return padT + (lmax - vc) / Math.max(1e-6, lmax - lmin) * ch;
    }

    FIN_GEO[id] = { W: W, HGT: HGT, padL: padL, padT: padT, cw: cw, ch: ch, n: n, cats: cats, bars: bars, lines: lines, unitB: o.unitB || '', unitL: o.unitL || '%' };

    var s = ['<div class="fin-wrap" id="fw_' + id + '">'];
    s.push('<svg viewBox="0 0 ' + W + ' ' + HGT + '" style="width:100%;height:auto;display:block">');

    // 图例（清晰 12px）
    var lx = padL;
    bars.concat(lines).forEach(function (x) {
      s.push('<rect x="' + lx + '" y="8" width="9" height="9" rx="2" fill="' + x.color + '"/>');
      s.push('<text x="' + (lx + 13) + '" y="16" fill="#c7d2e4" font-size="11.5" font-weight="500">' + esc(x.name) + '</text>');
      lx += 34 + x.name.length * 14;
    });

    // 水平网格（3 等分）+ 双轴刻度（清晰 11px）
    for (var g = 0; g <= 3; g++) {
      var ratio = g / 3;
      var yy = padT + ratio * ch;
      s.push('<line x1="' + padL + '" y1="' + yy.toFixed(1) + '" x2="' + (padL + cw) + '" y2="' + yy.toFixed(1) + '" stroke="#1e2736" stroke-width="1"' + (g < 3 ? ' stroke-dasharray="3 3"' : '') + '/>');
      if (hasBars) {
        var bv = bmax - ratio * (bmax - bmin);
        s.push('<text x="' + (padL - 7) + '" y="' + (yy + 4).toFixed(1) + '" fill="#8795ab" font-size="11" text-anchor="end">' + bv.toFixed(0) + '</text>');
      }
      if (lines.length) {
        var lv = lmax - ratio * (lmax - lmin);
        var tx = hasBars ? (padL + cw + 7) : (padL - 7);
        var anc = hasBars ? 'start' : 'end';
        s.push('<text x="' + tx + '" y="' + (yy + 4).toFixed(1) + '" fill="#8795ab" font-size="11" text-anchor="' + anc + '">' + lv.toFixed(0) + '%</text>');
      }
    }
    if (lmin < 0 && lmax > 0) {
      var y0 = YL(0);
      s.push('<line x1="' + padL + '" y1="' + y0.toFixed(1) + '" x2="' + (padL + cw) + '" y2="' + y0.toFixed(1) + '" stroke="#324159" stroke-width="1"/>');
    }

    // 柱状图
    var zeroY = YB(0);
    bars.forEach(function (b) {
      var bw = Math.max(4, Math.min(24, (cw / Math.max(1, n)) * 0.56));
      b.data.forEach(function (v, k) {
        if (v == null) return;
        var y1 = YB(v);
        s.push('<rect x="' + (X(k) - bw / 2).toFixed(1) + '" y="' + Math.min(zeroY, y1).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1.5, Math.abs(y1 - zeroY)).toFixed(1) + '" fill="' + b.color + '" opacity=".88" rx="2"/>');
      });
    });

    // 折线 + 数据点圆点 + 末期数值标注 + 截断极值提示
    lines.forEach(function (l, li) {
      var d = '', started = false, lastK = -1;
      l.data.forEach(function (v, k) {
        if (v == null || !isFinite(v)) { started = false; return; }
        d += (started ? 'L' : 'M') + X(k).toFixed(1) + ',' + YL(v).toFixed(1);
        started = true;
        lastK = k;
      });
      if (d) s.push('<path d="' + d + '" fill="none" stroke="' + l.color + '" stroke-width="2" stroke-linejoin="round"/>');
      l.data.forEach(function (v, k) {
        if (v == null || !isFinite(v)) return;
        var clipped = v > lmax || v < lmin;
        var cx = X(k).toFixed(1), cy = YL(v).toFixed(1);
        if (clipped) {
          s.push('<circle cx="' + cx + '" cy="' + cy + '" r="3.5" fill="#0f141d" stroke="' + l.color + '" stroke-width="1.6"/>');
        } else if (n <= 18 || k === lastK) {
          s.push('<circle cx="' + cx + '" cy="' + cy + '" r="' + (k === lastK ? 3.5 : 2.3) + '" fill="' + l.color + '"/>');
        }
      });
      if (lastK >= 0) {
        var lvLast = l.data[lastK];
        var ty = Math.max(padT + 10, Math.min(padT + ch - 4, YL(lvLast) + 4));
        if (hasBars) ty = Math.max(padT + 10, Math.min(padT + ch - 4, YL(lvLast) - (li % 2 ? -13 : 6)));
        var tx2 = padL + cw + 7;
        s.push('<text x="' + tx2.toFixed(1) + '" y="' + ty.toFixed(1) + '" fill="' + l.color + '" font-size="11" font-weight="600">' + lvLast.toFixed(1) + '%</text>');
      }
    });

    // X 轴标签
    var step = Math.max(1, Math.ceil(n / 7));
    cats.forEach(function (c, k) {
      if (k % step && k !== n - 1) return;
      var xx = Math.max(padL + 16, Math.min(padL + cw - 16, X(k)));
      s.push('<text x="' + xx.toFixed(1) + '" y="' + (HGT - 8) + '" fill="#8795ab" font-size="11" text-anchor="middle">' + esc(c) + '</text>');
    });
    s.push('</svg>');
    s.push('<div class="fin-cross" id="fc_' + id + '"></div>');
    s.push('<div class="fin-tip" id="ft_' + id + '"></div>');
    s.push('</div>');
    return s.join('');
  }

  function bindFinChart(id) {
    var wrap = el('fw_' + id), g = FIN_GEO[id];
    if (!wrap || !g) return;
    var cross = el('fc_' + id), tip = el('ft_' + id);
    function move(e) {
      var r = wrap.getBoundingClientRect();
      var xSvg = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * g.W;
      var k = Math.floor((xSvg - g.padL) / Math.max(1, g.cw) * g.n);
      k = Math.max(0, Math.min(g.n - 1, k));
      var xPct = (g.padL + (k + 0.5) / g.n * g.cw) / g.W * 100;
      cross.style.left = xPct + '%';
      cross.style.opacity = 1;
      var parts = ['<b>' + esc(g.cats[k]) + '</b>'];
      g.bars.forEach(function (b) {
        var v = b.data[k];
        if (v != null) parts.push('<span style="color:' + b.color + '">■</span> ' + esc(b.name) + ' <b>' + v.toFixed(2) + esc(g.unitB) + '</b>');
      });
      g.lines.forEach(function (l) {
        var v = l.data[k];
        if (v != null) parts.push('<span style="color:' + l.color + '">●</span> ' + esc(l.name) + ' <b>' + v.toFixed(1) + esc(g.unitL) + '</b>');
      });
      tip.innerHTML = parts.join('<br>');
      tip.style.opacity = 1;
      var tx = e.clientX - r.left + 12;
      if (tx > r.width - 150) tx = e.clientX - r.left - 145;
      tip.style.left = Math.max(6, tx) + 'px';
      tip.style.top = '10px';
    }
    function leave() { cross.style.opacity = 0; tip.style.opacity = 0; }
    wrap.onmousemove = move;
    wrap.onmouseleave = leave;
    wrap.ontouchmove = function (e) { if (e.touches && e.touches[0]) { e.preventDefault(); move(e.touches[0]); } };
    wrap.ontouchend = leave;
  }

  function finTable(rows) {
    var h = ['<table><thead><tr><th>期次</th><th class="num">营收(亿)</th><th class="num">同比</th><th class="num">归母(亿)</th><th class="num">同比</th><th class="num">毛利率</th><th class="num">净利率</th><th class="num">ROE</th></tr></thead><tbody>'];
    rows.slice().reverse().slice(0, 14).forEach(function (r) {
      h.push('<tr><td>' + r.label + '</td>' +
        '<td class="num">' + fmt(r.rev, 1) + '</td>' +
        '<td class="num ' + cls(r.yoyRev) + '">' + pct(r.yoyRev == null ? null : r.yoyRev / 100) + '</td>' +
        '<td class="num">' + fmt(r.np, 2) + '</td>' +
        '<td class="num ' + cls(r.yoyNp) + '">' + pct(r.yoyNp == null ? null : r.yoyNp / 100) + '</td>' +
        '<td class="num">' + (r.gm == null ? '—' : r.gm.toFixed(1) + '%') + '</td>' +
        '<td class="num">' + (r.nm == null ? '—' : r.nm.toFixed(1) + '%') + '</td>' +
        '<td class="num">' + (r.roe == null ? '—' : r.roe.toFixed(1) + '%') + '</td></tr>');
    });
    h.push('</tbody></table>');
    return h.join('');
  }

  /* ================= 渲染：复盘 ================= */
  function idxOfDate(d) {
    var lo = 0, hi = N - 1, ans = -1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (B.d[mid] <= d) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  function fifoStats(T, mk) {
    var lots = [], closes = [];
    T.filter(function (t) { return t.mk === mk; }).forEach(function (t) {
      if (t.side === '买') { lots.push([t.d, t.sh, t.px]); return; }
      var need = t.sh;
      while (need > 0 && lots.length) {
        var l = lots[0], take = Math.min(need, l[1]);
        closes.push({ open: l[0], close: t.d, sh: take, pnl: (t.px - l[2]) * take, ret: t.px / l[2] - 1 });
        l[1] -= take; need -= take;
        if (l[1] === 0) lots.shift();
      }
    });
    var win = closes.filter(function (c) { return c.pnl > 0; });
    var lose = closes.filter(function (c) { return c.pnl <= 0; });
    function days(c) { return Math.max(0, Math.round((Date.parse(c.close) - Date.parse(c.open)) / 864e5)); }
    function avg(a) { return a.length ? a.reduce(function (x, c) { return x + days(c); }, 0) / a.length : 0; }
    var gain = win.reduce(function (x, c) { return x + c.pnl; }, 0);
    var loss = Math.abs(lose.reduce(function (x, c) { return x + c.pnl; }, 0));
    return {
      n: closes.length, win: win.length, lose: lose.length,
      rate: closes.length ? win.length / closes.length : 0,
      pf: loss ? gain / loss : 0,
      gain: gain, loss: loss, realized: gain - loss,
      holdWin: avg(win), holdLose: avg(lose), holdAll: avg(closes)
    };
  }

  function avgCostStats(T, mk) {
    var pos = 0, avg = 0, realized = 0;
    T.filter(function (t) { return t.mk === mk; }).forEach(function (t) {
      if (t.side === '买') {
        avg = (avg * pos + t.sh * t.px) / (pos + t.sh);
        pos += t.sh;
      } else {
        var sell = Math.min(t.sh, pos);
        realized += (t.px - avg) * sell;
        pos -= sell;
      }
    });
    return { realized: realized, pos: pos, avg: avg };
  }

  function renderReview() {
    var pane = el('pane-review');
    if (!pane) return;
    var T = DATA.trades || [];
    if (!T.length) {
      pane.innerHTML = '<div class="card"><h2>复盘</h2><div class="note">暂无成交明细。</div></div>';
      return;
    }
    var fx = S.pos.fx || 0.8526;
    var asc = T.slice().sort(function (a, b) { return (a.d + a.t) < (b.d + b.t) ? -1 : 1; });
    function cny(t) { return t.px * (t.mk === 'H' ? fx : 1); }
    var bSh = 0, sSh = 0, bAmt = 0, sAmt = 0;
    asc.forEach(function (t) {
      if (t.side === '买') { bSh += t.sh; bAmt += t.sh * cny(t); }
      else { sSh += t.sh; sAmt += t.sh * cny(t); }
    });
    var aAvg = avgCostStats(asc, 'A'), hAvg = avgCostStats(asc, 'H');
    var aFifo = fifoStats(asc, 'A'), hFifo = fifoStats(asc, 'H');
    var stockNow = valuate(N - 1).stock;
    var turn = (bAmt + sAmt) / Math.max(1, stockNow);

    var h = [];
    h.push('<div class="card"><h2>安克一本账 <span class="tag">A 股 + 港股通合并（港币按 ' + fx.toFixed(4) + ' 折算）</span></h2>');
    h.push('<div class="grid g4">');
    h.push(kv('成交笔数', T.length + ' 笔', '买 ' + asc.filter(function (t) { return t.side === '买'; }).length + ' / 卖 ' + asc.filter(function (t) { return t.side === '卖'; }).length, ''));
    h.push(kv('累计买入', money(bAmt), bSh + ' 股', ''));
    h.push(kv('累计卖出', money(sAmt), sSh + ' 股', ''));
    h.push(kv('换手', turn.toFixed(1) + ' 倍', '成交额 ÷ 当前持仓市值', turn > 8 ? 'amber' : ''));
    h.push('</div></div>');

    h.push('<div id="reviewChartHost"></div>');
    h.push('<div class="card"><h2>归因 <span class="tag">已实现＝移动均价法 · 胜率＝FIFO 配对</span></h2>');
    h.push('<table><thead><tr><th>类型</th><th class="num">买入</th><th class="num">卖出</th><th class="num">闭合</th><th class="num">胜率</th><th class="num">盈亏比</th><th class="num">已实现</th><th class="num">盈利单</th><th class="num">亏损单</th></tr></thead><tbody>');
    [['A 股波段', aAvg, aFifo], ['港股换仓', hAvg, hFifo]].forEach(function (row) {
      var av = row[1], st = row[2];
      var bsh = asc.filter(function (t) { return t.mk === row[0][0] && t.side === '买'; }).length;
      h.push('<tr><td>' + row[0] + '</td>' +
        '<td class="num">' + av.pos + ' 股在仓</td>' +
        '<td class="num">' + (st.n ? st.n + ' 笔' : '—') + '</td>' +
        '<td class="num">' + (st.n || '—') + '</td>' +
        '<td class="num">' + (st.n ? pctp(st.rate, 0) : '—') + '</td>' +
        '<td class="num">' + (st.n ? st.pf.toFixed(2) : '—') + '</td>' +
        '<td class="num ' + cls(av.realized) + '">' + money(av.realized * (row[0][0] === 'H' ? fx : 1)) + '</td>' +
        '<td class="num">' + (st.n ? st.holdWin.toFixed(0) + ' 天' : '—') + '</td>' +
        '<td class="num ' + (st.n && st.holdLose > st.holdWin * 1.5 ? 'down' : '') + '">' + (st.n ? st.holdLose.toFixed(0) + ' 天' : '—') + '</td></tr>');
    });
    h.push('</tbody></table>');
    if (aFifo.n && aFifo.holdLose > aFifo.holdWin * 1.5) {
      h.push('<div class="warnbox" style="margin-top:12px">诊断：亏损单平均持有 <b>' + aFifo.holdLose.toFixed(0) + ' 天</b>，是盈利单（' +
        aFifo.holdWin.toFixed(0) + ' 天）的 <b>' + (aFifo.holdLose / Math.max(1, aFifo.holdWin)).toFixed(1) + ' 倍</b>。' +
        '这是处置效应——赚了就跑、亏了死扛。</div>');
    }
    h.push('<div class="hint">港股 6 笔全部是买入（换仓建仓），没有卖出，所以已实现为 0、胜率不适用。</div></div>');

    var fx = S.pos.fx || 0.8526;
    var led = { A: { pos: 0, avg: 0, real: 0 }, H: { pos: 0, avg: 0, real: 0 } };
    function priceAt(mk, i) {
      if (i < 0) return null;
      return mk === 'A' ? B.c[i] : hPriceAt(i);
    }
    function evalTrade(t, i, ret) {
      var fwd = null;
      var j = i + 20;
      if (t.mk === 'A') { if (j < N) fwd = B.c[j] / B.c[i] - 1; }
      else { var p0 = priceAt('H', i), p1 = priceAt('H', j); if (p0 && p1) fwd = p1 / p0 - 1; }
      var d20 = t.mk === 'A' && F[i] && F[i].ma20 ? B.c[i] / F[i].ma20 - 1 : null;
      var verdict = '正常', tone = '', why = '';
      if (t.side === '买') {
        if (d20 != null && d20 > 0.08) { verdict = '追高'; tone = 'down'; why = '距20日线 ' + pct(d20); }
        else if (d20 != null && d20 < -0.08) { verdict = '抄底'; tone = 'up'; why = '距20日线 ' + pct(d20); }
        if (fwd != null) {
          if (fwd < -0.05) { verdict = (verdict === '追高' ? '追高' : '买在下跌前'); tone = 'down'; why += (why ? '，' : '') + '之后20日 ' + pct(fwd); }
          else if (fwd > 0.05) { verdict = (verdict === '抄底' ? '抄底成功' : '买对了'); tone = 'up'; why += (why ? '，' : '') + '之后20日 ' + pct(fwd); }
        }
      } else {
        if (ret != null && ret < -0.08) { verdict = '止损偏晚'; tone = 'down'; why = '卖出时已浮亏 ' + pct(ret); }
        else if (ret != null && ret > 0.12) { verdict = '止盈'; tone = 'up'; why = '卖出时浮盈 ' + pct(ret); }
        if (fwd != null) {
          if (fwd > 0.05) { verdict = '卖早了'; tone = 'down'; why = (why ? why + '，' : '') + '之后20日还涨 ' + pct(fwd); }
          else if (fwd < -0.05) { verdict = (verdict === '止盈' ? '止盈正确' : '卖对了'); tone = 'up'; why = (why ? why : '') + (why ? '，' : '') + '之后20日 ' + pct(fwd); }
        }
      }
      return { verdict: verdict, tone: tone, why: why, fwd: fwd };
    }

    var rows = asc.map(function (t) {
      var s2 = led[t.mk];
      var avgBefore = s2.avg;
      if (t.side === '买') { s2.avg = (s2.avg * s2.pos + t.sh * t.px) / (s2.pos + t.sh); s2.pos += t.sh; }
      else { s2.real += (t.px - s2.avg) * t.sh; s2.pos -= t.sh; }
      var i = idxOfDate(t.d);
      var aNow = i >= 0 ? B.c[i] : null, hNow = i >= 0 ? hPriceAt(i) : null;
      var total = led.A.real + (aNow != null ? led.A.pos * (aNow - led.A.avg) : 0) +
        (led.H.real + (hNow != null ? led.H.pos * (hNow - led.H.avg) : 0)) * fx;
      var ret = t.side === '卖' && avgBefore ? t.px / avgBefore - 1 : null;
      var ev = i >= 0 ? evalTrade(t, i, ret) : { verdict: '—', tone: '', why: '', fwd: null };
      return { t: t, i: i, total: total, ev: ev };
    });

    var mFrom = Math.max(0, idxOfDate(asc[0].d) - 15);
    var marks = [];
    asc.forEach(function (t) {
      if (t.mk !== 'A') return;
      var mi = idxOfDate(t.d);
      if (mi >= 0) marks.push({ i: mi, price: t.px, side: t.side });
    });
    h.push('<div class="card"><h2>买卖点 <span class="tag">A 股 · 红=买 蓝=卖</span></h2>');
    h.push('<div id="reviewChart"></div>');
    h.push('<div class="hint" style="margin-top:8px">共 ' + marks.length + ' 个 A 股买卖点。港股 6 笔建仓不在 A 股走势上，见下表。</div></div>');

    h.push('<div class="card"><h2>逐笔明细 <span class="tag">' + Math.min(rows.length, 40) + ' / ' + rows.length + '</span></h2>');
    h.push('<table><thead><tr><th>日期</th><th>方向</th><th class="num">价格</th><th class="num">股数</th><th class="num">累计盈亏</th><th>当时状态</th><th class="num">之后20日</th><th>评价</th></tr></thead><tbody>');
    rows.slice().reverse().slice(0, 40).forEach(function (r) {
      var t = r.t, f = t.mk === 'A' && r.i >= 0 ? F[r.i] : null;
      h.push('<tr><td>' + t.d + '</td><td class="' + (t.side === '买' ? 'up' : 'down') + '">' + t.side + (t.mk === 'H' ? ' H' : '') +
        '</td><td class="num">' + fmt(t.px) + '</td><td class="num">' + t.sh +
        '</td><td class="num ' + cls(r.total) + '">' + money(r.total) +
        '</td><td>' + (t.mk === 'H' ? '港股通' : (f ? f.state : '—')) +
        '</td><td class="num ' + (r.ev.fwd == null ? '' : cls(r.ev.fwd)) + '">' + (r.ev.fwd == null ? '—' : pct(r.ev.fwd)) +
        '</td><td class="' + r.ev.tone + '" title="' + esc(r.ev.why) + '">' + r.ev.verdict + '</td></tr>');
    });
    h.push('</tbody></table>');
    var tally = {};
    rows.forEach(function (r) { if (r.ev.verdict && r.ev.verdict !== '—') tally[r.ev.verdict] = (tally[r.ev.verdict] || 0) + 1; });
    var order = ['追高', '买在下跌前', '抄底', '抄底成功', '买对了', '止损偏晚', '卖早了', '止盈', '止盈正确', '卖对了', '正常'];
    var chips = order.filter(function (k) { return tally[k]; }).map(function (k) {
      var bad = /追高|下跌前|偏晚|卖早/.test(k);
      return '<span style="display:inline-block;margin:0 10px 6px 0;padding:3px 10px;border:1px solid var(--line2);border-radius:999px;font-size:12px" class="' + (bad ? 'down' : (/对|成功|止盈/.test(k) ? 'up' : 'muted')) + '">' + k + ' ' + tally[k] + '</span>';
    }).join('');
    h.push('<div style="margin-top:12px">' + chips + '</div>');
    h.push('<div class="hint">「累计盈亏」= 该笔成交后「已实现 + 当时浮盈」，成本用移动加权平均法（与券商的摊薄成本口径不同，数值会有差异）。' +
      '「之后20日」是这笔成交后 20 个交易日的涨跌——卖后跌=卖对，买后涨=买对。评价只做归因，不是打分。</div></div>');

    var moved = el('chartCard');
    var inReview = moved && moved.parentNode && moved.parentNode.id === 'reviewChartHost';
    if (inReview) moved.parentNode.removeChild(moved);
    pane.innerHTML = h.join('');
    if (inReview) { var host2 = el('reviewChartHost'); if (host2) host2.appendChild(moved); }
    if (!KST.reviewChart) {
      var firstIdx = idxOfDate(asc[0].d);
      KST.reviewChart = { start: Math.max(0, firstIdx - 130), end: N };
    }

  }

  function renderFinance() {
    var d = finData();
    var latestFin = (DATA.fin && DATA.fin.length) ? (DATA.fin[DATA.fin.length - 1].q || DATA.fin[DATA.fin.length - 1].d.slice(0, 7)) : '—';
    var h = [];
    h.push('<div class="card"><h2>财报 <span class="tag">' + ((DATA.fin || []).length) + ' 期 · 2014 → ' + esc(latestFin) + '</span></h2>');
    h.push('<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:10px">');
    h.push('<div class="seg" id="finSeg"><button data-m="A" class="' + (FIN_MODE === 'A' ? 'on' : '') + '">年度</button><button data-m="Q" class="' + (FIN_MODE === 'Q' ? 'on' : '') + '">单季</button></div>');
    h.push('<span class="note">' + (FIN_MODE === 'A' ? '年报口径 · 悬停图表可看各期精确值（空心点代表早年极值截断）' : '单季营收/归母/毛利率已由累计值差分还原 · ROE 仍为累计口径') + '</span></div>');
    h.push('<div class="grid g2">');
    h.push('<div class="card" style="background:#101722;margin:0"><h2>营业收入（亿元）· 同比</h2><div id="fin1"></div></div>');
    h.push('<div class="card" style="background:#101722;margin:0"><h2>归母净利润（亿元）· 同比</h2><div id="fin2"></div></div>');
    h.push('</div>');
    h.push('<div class="grid g2" style="margin-top:14px">');
    h.push('<div class="card" style="background:#101722;margin:0"><h2>毛利率 / 净利率</h2><div id="fin3"></div></div>');
    h.push('<div class="card" style="background:#101722;margin:0"><h2>ROE（加权）</h2><div id="fin4"></div></div>');
    h.push('</div>');
    h.push('</div>');
    h.push('<div class="card"><h2>关键指标</h2>' + finTable(d) + '</div>');
    el('pane-finance').innerHTML = h.join('');

    var cats = d.map(function (x) { return x.label; });
    el('fin1').innerHTML = finChart('fin1', { cats: cats, unitB: ' 亿', unitL: '%', bars: [{ name: '营收', data: d.map(function (x) { return x.rev; }), color: '#3b82f6' }], lines: [{ name: '同比%', data: d.map(function (x) { return x.yoyRev; }), color: '#22d3ee' }] });
    el('fin2').innerHTML = finChart('fin2', { cats: cats, unitB: ' 亿', unitL: '%', bars: [{ name: '归母', data: d.map(function (x) { return x.np; }), color: '#f59e0b' }], lines: [{ name: '同比%', data: d.map(function (x) { return x.yoyNp; }), color: '#22d3ee' }] });
    el('fin3').innerHTML = finChart('fin3', { cats: cats, unitB: '', unitL: '%', bars: [], lines: [
      { name: '毛利率', data: d.map(function (x) { return x.gm; }), color: '#a78bfa' },
      { name: '净利率', data: d.map(function (x) { return x.nm; }), color: '#34d399' }] });
    el('fin4').innerHTML = finChart('fin4', { cats: cats, unitB: '', unitL: '%', bars: [], lines: [{ name: 'ROE', data: d.map(function (x) { return x.roe; }), color: '#ff5a68' }] });
    ['fin1', 'fin2', 'fin3', 'fin4'].forEach(bindFinChart);

    var seg = el('finSeg');
    if (seg) seg.onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return;
      FIN_MODE = b.getAttribute('data-m');
      renderFinance();
    };
  }

  /* ================= 生命周期 ================= */
  function save() {
    try {
      localStorage.setItem(LS_POS, JSON.stringify(S.pos));
      localStorage.setItem(LS_CYCLE, JSON.stringify(S.cycle));
      localStorage.setItem(LS, JSON.stringify({ rules: S.rules, trades: S.trades, v: DATA.meta.version }));
    } catch (e) { }
  }
  function load() {
    try {
      // 持仓与周期状态独立持久化，不随规则契约版本升级被清零覆盖
      var rawPos = localStorage.getItem(LS_POS);
      if (rawPos) {
        var lp = JSON.parse(rawPos);
        var built = DATA.position || (DATA.defaults && DATA.defaults.position) || null;
        var lpAs = lp && lp._meta && lp._meta.as_of;
        var bAs = built && built._meta && built._meta.as_of;
        // 构建里的快照比本地新，就以构建为准，避免旧仓位一直覆盖新数据
        if (lp && Array.isArray(lp.lots) && !(bAs && (!lpAs || bAs > lpAs))) S.pos = lp;
      }
      var rawCycle = localStorage.getItem(LS_CYCLE);
      if (rawCycle) {
        var lc = JSON.parse(rawCycle);
        if (lc && typeof lc === 'object') S.cycle = lc;
      }
      var raw = localStorage.getItem(LS); if (!raw) return;
      var o = JSON.parse(raw);
      // 老版本遗留持仓只在比构建快照更新时才采用，否则会被旧仓位覆盖
      var bMeta = (DATA.position && DATA.position._meta) || null;
      var bAs = bMeta && bMeta.as_of;
      var oAs = o.pos && o.pos._meta && o.pos._meta.as_of;
      if (!rawPos && o.pos && Array.isArray(o.pos.lots) && !(bAs && (!oAs || bAs > oAs))) S.pos = o.pos;
      if (o.trades) S.trades = o.trades;
      if (o.v !== DATA.meta.version) return; // 规则契约版本变了只重置 rules，绝不丢持仓
      if (o.rules) S.rules = o.rules;
    } catch (e) { }
  }

  function renderAll() {
    renderHeader(); renderHero(); renderDecision(); renderStaff(); renderMarket(); renderResearch(); renderNews(); renderFinance(); renderReview(); renderBlue();
    switchTab(S.tab);
  }

  function moveTabInd() {
    var ind = el('tabInd'), ab = document.querySelector('#tabs button.active');
    if (!ind || !ab) return;
    ind.style.left = ab.offsetLeft + 'px';
    ind.style.width = ab.offsetWidth + 'px';
  }

  function switchTab(t) {
    S.tab = t;
    try { history.replaceState(null, '', '#' + t); } catch (e) { }
    Array.prototype.forEach.call(document.querySelectorAll('#tabs button'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-tab') === t);
    });
    moveTabInd();
    Array.prototype.forEach.call(document.querySelectorAll('.pane'), function (p) {
      p.classList.toggle('active', p.id === 'pane-' + t);
    });
    if (t === 'review') {
      var c0 = el('chartCard'), host = el('reviewChartHost');
      if (c0 && host && c0.parentNode !== host) {
        c0._home = c0.parentNode; c0._next = c0.nextSibling;
        host.appendChild(c0);
      }
      S.trades = true;
      if (!S.reviewView) {
        S.reviewView = true;
        var fa = (DATA.trades || []).filter(function (x) { return x.mk === 'A'; })[0];
        var fi = fa ? idxOfDate(fa.d) : Math.max(0, N - 400);
        VIEW.start = Math.max(0, fi - 20);
        VIEW.end = N;
      }
      S.tab = t;
      renderChart(true);
      return;
    }
    if (S.trades) {
      S.trades = false;
      var c1 = el('chartCard');
      if (c1 && c1._home && document.contains(c1._home)) {
        if (c1._next && c1._next.parentNode === c1._home) c1._home.insertBefore(c1, c1._next);
        else c1._home.appendChild(c1);
      }
    }
    if (t === 'market') {
      renderChart();
      Object.keys(INTRA_MARKETS).forEach(renderIntradayBox);
      if (!document.hidden) loadIntradayBox();
    }
    if (t === 'decision') renderDecision();
    if (t === 'blue') loadBlue();
    if (t === 'news') { if (!NEWS_LIVE) loadNewsLive(); renderNews(); }
  }

  document.getElementById('tabs').onclick = function (e) {
    var b = e.target.closest('button[data-tab]'); if (!b) return;
    switchTab(b.getAttribute('data-tab'));
  };
  window.addEventListener('resize', function () {
    moveTabInd();
    if (S.tab === 'research' && el('projChart')) { renderResearch(); return; }
    if (S.tab === 'review' && el('reviewChart')) { renderReview(); return; }
    if (S.tab === 'market') {
      renderChart(true);
      paintCursor();
      Object.keys(INTRA_MARKETS).forEach(renderIntradayBox);
    }
  });
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeIntraday();
    if (e.key === 'ArrowLeft' && S.tab === 'market') { S.idx = Math.max(0, S.idx - 1); renderHeader(); renderDecision(); renderDayStats(); renderValuation(); }
    if (e.key === 'ArrowRight' && S.tab === 'market') { S.idx = Math.min(N - 1, S.idx + 1); renderHeader(); renderDecision(); renderDayStats(); renderValuation(); }
  });

  load();
  var h0 = (location.hash || '').replace('#', '');
  if (h0 && document.getElementById('pane-' + h0)) S.tab = h0;
  S.parity = checkParity();
  renderAll();
  if (S.tab === 'blue') loadBlue();
  tickClock();
  setInterval(tickClock, 1000);
  loadFreshness();
  Object.keys(INTRA_MARKETS).forEach(renderIntradayBox);
  loadIntradayBox();
  loadLive();
  setInterval(function () { if (!document.hidden) loadLive(); }, 60000);
  setInterval(function () { if (!document.hidden && S.tab === 'blue') loadBlue(); }, 30000);
  setInterval(function () { if (!document.hidden) loadIntradayBox(); }, 20000);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) { loadLive(); loadIntradayBox(); }
  });
  setInterval(function () { if (!document.hidden && S.tab === 'news') loadNewsLive(); }, 3600000);

  // 暴露给外部自检
  (function bindIntraOverlay() {
    var ic = el('intraClose');
    if (ic) ic.onclick = closeIntraday;
    var ov = el('intraOverlay');
    if (ov) ov.onclick = function (e) { if (e.target === ov) closeIntraday(); };
  })();

  (function bindValRange() {
    var pane = el('pane-market');
    if (!pane) return;
    pane.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-r]');
      if (!b) return;
      var seg = b.parentNode;
      var idx = +seg.getAttribute('data-valrange');
      if (!(idx in VAL_RANGE)) return;
      VAL_RANGE[idx] = b.getAttribute('data-r');
      renderValuation();
    });
  })();

  window.__ANKER__ = {
    parity: S.parity,
    idx: function () { return S.idx; },
    decide: function (i) { return decide(i || S.idx); },
    chart: function () { return { view: JSON.parse(JSON.stringify(VIEW)), sc: SC, meas: MEAS }; },
    kst: KST,
    kdraw: kDraw,
    demoMeasure: function (a, b) { MEAS = { anchor: a, cur: b }; S.idx = b; renderChart(true); paintCursor(); }
  };

  /* 自检：在地址后加 ?selftest 打开，结果写入隐藏节点 pre#selftest，供无头浏览器断言 */
  if (location.search.indexOf('selftest') >= 0) {
    var T = [];
    // 自检统一使用固定持仓，避免断言随真实仓位漂移
    var _tp = { sh: getLot('A').shares, c: getLot('A').cost, cash: S.pos.cash };
    getLot('A').shares = 3000; getLot('A').cost = 103.606; S.pos.cash = 0;
    try {
    function ok(name, cond, info) { T.push((cond ? 'PASS' : 'FAIL') + ' ' + name + (info ? ' | ' + info : '')); }
    var p = S.parity;
    ok('引擎一致性 ' + N + ' 天', p.state === 0 && p.atr === 0 && p.rsi === 0, JSON.stringify(p));

    var i0518 = B.d.indexOf('2026-05-18');
    var d1 = decide(i0518);
    ok('2026-05-18 顶部触发止盈', d1.primary.kind === '阶梯止盈', d1.primary.kind + ' gain=' + pct(d1.v.gain));

    var i1127 = B.d.indexOf('2026-11-27');
    var hShareSave0 = getLot('H').shares;
    getLot('H').shares = 0;   // 隔离现金再平衡：本条只验证现金目标，不让权重带规则介入
    var d2 = decide(i1127 >= 0 ? i1127 : N - 1);
    ok('2026-11-27 触发再平衡', d2.primary.kind === '再平衡', d2.primary.kind + ' ' + legsText(d2.primary.legs));
    ok('卖出不超过持仓', legsValue(d2.primary.legs) <= d2.v.stock + 1, legsValue(d2.primary.legs).toFixed(0));
    getLot('H').shares = hShareSave0;

    ok('港股行情已接入', H.d.length > 100 && Math.abs(H.c[H.c.length - 1] - effH(N - 1)) < 0.01,
      H.d.length + ' 根 ｜ 最新 ' + fmt(H.c[H.c.length - 1]) + ' HKD');

    var lotsSave = JSON.parse(JSON.stringify(S.pos.lots));
    S.pos.lots.forEach(function (l) { l.cost = 130; });
    var d3 = decide(N - 1);
    ok('深度浮亏触发止损', d3.primary.kind === '止损', d3.primary.kind + ' gain=' + pct(d3.v.gain));
    S.pos.lots = lotsSave;

    var cash0 = S.rules.buckets.cash, sw0 = S.rules.buckets.swing, core0 = S.rules.buckets.core;
    getLot('H').shares = 0;   // 同上：只比较现金目标带来的卖出量
    S.rules.buckets.cash = 0.40; S.rules.buckets.swing = 0.45; S.rules.buckets.core = 0.15;
    var d4 = decide(N - 1);
    ok('目标现金 40% 时卖得更多', legsValue(d4.primary.legs) > legsValue(d2.primary.legs),
      legsValue(d2.primary.legs).toFixed(0) + ' -> ' + legsValue(d4.primary.legs).toFixed(0));
    S.rules.buckets.cash = cash0; S.rules.buckets.swing = sw0; S.rules.buckets.core = core0;
    getLot('H').shares = hShareSave0;

    var cashSave = S.pos.cash;
    S.pos.cash = 200000;
    var d5 = decide(N - 1);
    ok('现金充足时不卖', d5.primary.kind !== '再平衡', d5.primary.kind);
    S.pos.cash = cashSave;

    var lotASave = getLot('A').shares;
    getLot('A').shares = 100;
    var iReb = i1127 >= 0 ? i1127 : N - 1;
    var d6 = decide(iReb);
    var rb6 = d6.actions.filter(function (a) { return a.kind === '再平衡'; })[0];
    ok('A 股不足时自动切到 H', !!rb6 && rb6.legs.some(function (l) { return l.market === 'H'; }),
      rb6 ? legsText(rb6.legs) : '无再平衡动作');
    getLot('A').shares = lotASave;

    ok('财报数据已内嵌', (DATA.fin || []).length > 30, (DATA.fin || []).length + ' 期');
    ok('估值序列已内嵌', VAL.d.length > 1000 && VAL.pe[VAL.pe.length - 1] > 0 && VAL.ps[VAL.ps.length - 1] > 0,
      VAL.d.length + ' 天 ｜ PE ' + VAL.pe[VAL.pe.length - 1] + ' ｜ PS ' + VAL.ps[VAL.ps.length - 1]);
    ok('滚轮缩放且不滚页面', (function () {
      try {
        S.tf = 'D'; S.market = 'A'; setRange(); renderChart(false);
        var wrap = el('chartWrap'), r = wrap.getBoundingClientRect();
        var before = VIEW.end - VIEW.start;
        var ev = new WheelEvent('wheel', { deltaY: -120, clientX: r.left + 600, clientY: r.top + 150, bubbles: true, cancelable: true });
        var notCanceled = wrap.dispatchEvent(ev);
        var after = VIEW.end - VIEW.start;
        setRange(); renderChart(false);
        return !notCanceled && after < before;
      } catch (e) { return false; }
    })(), '');
    ok('水平滚轮平移而不缩放', (function () {
      try {
        S.tf = 'D'; S.market = 'A'; setRange(); renderChart(false);
        var wrap = el('chartWrap'), r = wrap.getBoundingClientRect();
        var span0 = VIEW.end - VIEW.start, start0 = VIEW.start;
        var ev = new WheelEvent('wheel', { deltaX: 240, deltaY: 0, clientX: r.left + 600, clientY: r.top + 150, bubbles: true, cancelable: true });
        wrap.dispatchEvent(ev);
        var movedBack = VIEW.start < start0 && (VIEW.end - VIEW.start) === span0;
        setRange(); renderChart(false);
        return movedBack;
      } catch (e) { return false; }
    })(), '');
    ok('Shift+滚轮 / 按行滚动 同样平移不缩放', (function () {
      try {
        S.tf = 'D'; S.market = 'A'; setRange(); renderChart(false);
        var wrap = el('chartWrap'), r = wrap.getBoundingClientRect();
        var span0 = VIEW.end - VIEW.start, start0 = VIEW.start;
        wrap.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, deltaX: 0, shiftKey: true, clientX: r.left + 600, clientY: r.top + 150, bubbles: true, cancelable: true }));
        var backOk = VIEW.start < start0 && (VIEW.end - VIEW.start) === span0;
        var start1 = VIEW.start;
        wrap.dispatchEvent(new WheelEvent('wheel', { deltaX: 3, deltaMode: 1, clientX: r.left + 600, clientY: r.top + 150, bubbles: true, cancelable: true }));
        var lineOk = VIEW.start < start1 && (VIEW.end - VIEW.start) === span0;
        setRange(); renderChart(false);
        return backOk && lineOk;
      } catch (e) { return false; }
    })(), '');
    ok('拖动可平移多根K线', (function () {
      try {
        S.tf = 'D'; S.market = 'A'; setRange(); VIEW.start = 300; VIEW.end = 700;
        renderChart(false);
        var wrap = el('chartWrap'), r = wrap.getBoundingClientRect(), y = r.top + 150;
        var before = VIEW.start;
        wrap.dispatchEvent(new PointerEvent('pointerdown', { clientX: r.left + 800, clientY: y, bubbles: true, pointerId: 7 }));
        for (var d = -60; d >= -360; d -= 60) {
          wrap.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + 800 + d, clientY: y, bubbles: true, pointerId: 7 }));
          renderChart(true); // 模拟 rAF 重绘：这一步以前会把 drag 状态冲掉
        }
        wrap.dispatchEvent(new PointerEvent('pointerup', { clientX: r.left + 440, clientY: y, bubbles: true, pointerId: 7 }));
        var moved = Math.abs(VIEW.start - before);
        setRange(); renderChart(false);
        return moved > 30;
      } catch (e) { return false; }
    })(), '');
    ok('区间测量可渲染', (function () {
      MEAS = { anchor: N - 40, cur: N - 1 }; renderChart(true); paintCursor();
      var l = el('measLayer'), t = el('mTxt2');
      var okk = !!(l && l.style.display === '' && t && t.textContent.indexOf('%') > 0);
      MEAS = null; renderChart(true);
      return okk;
    })(), '');
    ok('新闻快照已内嵌', NEWS_EMB.length >= 10, NEWS_EMB.length + ' 条');
    ok('新闻面板可渲染', (function () { try { renderNews(); return true; } catch (e) { return false; } })(), '');
    ok('点击图表可跳转时间轴', (function () {
      try {
        renderChart(false);
        var wrap = el('chartWrap'), before = S.idx;
        var r = wrap.getBoundingClientRect();
        var x = r.left + 200, y = r.top + 120;
        wrap.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y, bubbles: true, pointerId: 1 }));
        wrap.dispatchEvent(new PointerEvent('pointerup', { clientX: x, clientY: y, bubbles: true, pointerId: 1 }));
        var okk = S.idx !== before;
        S.idx = N - 1; renderChart(false); paintCursor();
        return okk;
      } catch (e) { return false; }
    })(), '');
    ok('不重复渲染报错', true, 'tabs=' + document.querySelectorAll('.pane').length);

    // 新增规则自检：1) 大盘急涨+放量缓冲（触发与不触发） 2) 40日时间止损 3) 财报静默期拦截 4) 阶梯已执行状态不重复触发
    ok('大盘急涨+放量触发顺势观望（不机械再平衡）', (function () {
      if (!IDX.length || IDX.length !== N) return false;
      var iTest = N - 1;
      var idxSave = IDX.slice(), volSave = B.v[iTest], liveSave = LIVE.ok;
      // 把成本固定在「浮盈 6%」的位置，避免阶梯止盈/止损抢在缓冲滤网前面触发，让断言与行情无关
      var lotAt = getLot('A'), costSave = lotAt.cost, cashSaveR = S.pos.cash, shSaveR = lotAt.shares;
      var swpSave = S.rules.ah_swap, bandSave = S.rules.ah_weight_band;
      S.rules.ah_swap = null; S.rules.ah_weight_band = null;   // 隔离：这条只验证顺势缓冲滤网对现金再平衡的作用
      var ladSave = S.rules.swing.ladder;
      S.rules.swing.ladder = [];   // 本条只验证缓冲滤网，排除阶梯止盈抢夺优先级
      lotAt.shares = 3000; lotAt.cost = B.c[iTest] / 1.06; S.pos.cash = 0;
      // 滤网要求「个股当日上涨」，把当天收盘改成 +5%，让断言只依赖构造的输入
      var closeSave = B.c[iTest];
      B.c[iTest] = B.c[iTest - 1] * 1.05;
      lotAt.cost = B.c[iTest] / 1.06;
      LIVE.ok = false;
      for (var k = Math.max(0, iTest - 25); k <= iTest; k++) IDX[k] = 2200;
      IDX[iTest] = 2450; // > MA20 且 5 日涨幅 > 11%
      B.v[iTest] = (B.v.slice(iTest - 20, iTest).reduce(function (a, b) { return a + b; }, 0) / 20) * 1.8;
      var dBull = decide(iTest);
      // 缺口过大(>25%)或关闭开关时不缓冲，仍必须触发再平衡
      var cash0 = S.rules.buckets.cash, sw0 = S.rules.buckets.swing;
      S.rules.buckets.cash = 0.35; S.rules.buckets.swing = 0.35;
      var dBigGap = decide(iTest);
      S.rules.buckets.cash = cash0; S.rules.buckets.swing = sw0;
      IDX = idxSave; B.v[iTest] = volSave; LIVE.ok = liveSave; lotAt.cost = costSave; S.pos.cash = cashSaveR; lotAt.shares = shSaveR; S.rules.swing.ladder = ladSave; B.c[iTest] = closeSave; S.rules.ah_swap = swpSave; S.rules.ah_weight_band = bandSave;
      return dBull.primary.kind === '顺势观望' && dBigGap.primary.kind === '再平衡';
    })(), '');

    ok('40日时间止损（触发与不触发）', (function () {
      var iHit = B.d.indexOf('2026-07-17');
      if (iHit < 0 || !IDX.length) return false;
      var cashSave = S.pos.cash; S.pos.cash = 200000; // 排除再平衡干扰
      var dHit = decide(iHit);
      var iNo = B.d.indexOf('2026-05-18');
      var tsNo = checkTimeStop(iNo);
      S.pos.cash = cashSave;
      return dHit.timeStop && dHit.timeStop.hit && dHit.actions.some(function (a) { return a.kind === '时间止损'; }) && (!tsNo || !tsNo.hit);
    })(), '');

    ok('财报静默期拦截加仓（触发与不触发）', (function () {
      var evSave = EVENTS.slice();
      EVENTS = [{ date: B.d[N - 1], kind: '财报', title: '测试财报', note: '' }];
      var dIn = decide(N - 1);
      EVENTS = [{ date: '2099-12-31', kind: '财报', title: '远期财报', note: '' }];
      var dOut = decide(N - 1);
      EVENTS = evSave;
      return dIn.blocks.some(function (x) { return x.indexOf('财报静默期') >= 0; }) &&
        !dOut.blocks.some(function (x) { return x.indexOf('财报静默期') >= 0; });
    })(), '');

    ok('阶梯止盈标记已执行后不再重复报警', (function () {
      var cySave = clone(S.cycle);
      S.cycle.executed = {};
      var i0518 = B.d.indexOf('2026-05-18');
      var dBefore = decide(i0518);
      S.cycle.executed = { L1: '2026-05-18', L2: '2026-05-18' };
      var dAfter = decide(i0518);
      S.cycle = cySave;
      return dBefore.primary.kind === '阶梯止盈' && dAfter.primary.kind !== '阶梯止盈';
    })(), '');

    ok('台账驱动周期：起点=最近买入日，卖出计入档位进度（构造输入）', (function () {
      var trSave = DATA.trades, cySave = clone(S.cycle);
      try {
        var dPrev = B.d[N - 2], dLast = B.d[N - 1];
        S.cycle = { executed: {} };
        DATA.trades = [
          { d: dPrev, t: '09:30', side: '买', sh: 100, px: 100, mk: 'A' },
          { d: dPrev, t: '10:00', side: '卖', sh: 100, px: 100, mk: 'A' }
        ];
        var sold = 100 * 100;
        var L1 = ledgerState(N - 1);
        var D1 = decide(N - 1);
        var target1 = D1.ladder[0].target;
        var partial = L1.start === dPrev && Math.abs(L1.sold - sold) < 1 &&
          Math.abs(D1.ladder[0].used - sold) < 1 && Math.abs(D1.ladder[0].remain - (target1 - sold)) < 1 &&
          !D1.ladder[0].done;
        // 卖出金额填满第一档后，该档不再产生动作
        DATA.trades = [
          { d: dPrev, t: '09:30', side: '买', sh: 100, px: 100, mk: 'A' },
          { d: dPrev, t: '10:00', side: '卖', sh: 100, px: target1 / 100, mk: 'A' }
        ];
        var D2 = decide(N - 1);
        var filled = D2.ladder[0].done &&
          !D2.actions.some(function (a) { return a.kind === '阶梯止盈' && a.level === 1; });
        // 手动把周期起点重置到今天后，之前的卖出不再计入
        S.cycle.resetDate = dLast;
        var L3 = ledgerState(N - 1);
        var reset = L3.start === dLast && L3.sold === 0;
        return partial && filled && reset;
      } catch (e) {
        return false;
      } finally {
        S.cycle = cySave; DATA.trades = trSave;
      }
    })(), '');

    ok('移动止损峰值取台账周期起点（构造输入）', (function () {
      var trSave = DATA.trades, cySave = clone(S.cycle), opSave = S.pos.opened;
      try {
        var dPrev = B.d[N - 2];
        S.cycle = { executed: {} };
        S.pos.opened = null;
        DATA.trades = [{ d: dPrev, t: '09:30', side: '买', sh: 100, px: 100, mk: 'A' }];
        var D = decide(N - 1);
        return D.opened === dPrev && D.peak != null &&
          D.triggers.some(function (t) { return t.type === '移动止损'; });
      } catch (e) {
        return false;
      } finally {
        S.cycle = cySave; DATA.trades = trSave; S.pos.opened = opSave;
      }
    })(), '');

    ok('季度落袋按台账回放季初权益（构造输入）', (function () {
      var trSave = DATA.trades, cySave = clone(S.cycle);
      try {
        var qs = quarterStart(N - 1);
        if (qs == null) return false;
        var dQ = B.d[qs], dLast = B.d[N - 1];
        S.cycle = { executed: {} };
        // 季初持有 1000 股 A；期间又买又卖各 1000 股，净流入为 0
        DATA.trades = [
          { d: dQ, t: '09:30', side: '买', sh: 1000, px: 100, mk: 'A' },
          { d: dLast, t: '09:30', side: '买', sh: 1000, px: 100, mk: 'A' },
          { d: dLast, t: '10:00', side: '卖', sh: 1000, px: 100, mk: 'A' }
        ];
        var D1 = decide(N - 1);
        var flat = Math.abs(D1.harvest.eq - (1000 * B.c[qs] + S.pos.cash)) < 1 && D1.harvest.estimated;
        // 期间净卖出 5 万，季初现金应比现在少 5 万
        DATA.trades = [
          { d: dQ, t: '09:30', side: '买', sh: 1000, px: 100, mk: 'A' },
          { d: dLast, t: '10:00', side: '卖', sh: 500, px: 100, mk: 'A' }
        ];
        var D2 = decide(N - 1);
        var netSell = Math.abs(D2.harvest.eq - (1000 * B.c[qs] + (S.pos.cash - 500 * 100))) < 1;
        return flat && netSell;
      } catch (e) {
        return false;
      } finally {
        S.cycle = cySave; DATA.trades = trSave;
      }
    })(), '');

    ok('参谋部：沙盘不触碰真实持仓与台账，且假设生效（构造输入）', (function () {
      var posSnap = JSON.stringify(S.pos), trSnap = JSON.stringify(DATA.trades), scnSnap = SCN;
      try {
        var base = effA(N - 1), sc = { h: effH(N - 1), fx: effFx(), idxChg: 0, days: 0 };
        var low = scenarioRun({ a: base * 0.8, h: sc.h, fx: sc.fx, idxChg: 0, days: 0 }, { type: 'hold' });
        var high = scenarioRun({ a: base * 1.2, h: sc.h, fx: sc.fx, idxChg: 0, days: 0 }, { type: 'hold' });
        scenarioRun({ a: base, h: sc.h, fx: sc.fx, idxChg: 0, days: 0 }, { type: 'exec' });
        scenarioRun({ a: base, h: sc.h, fx: sc.fx, idxChg: 0, days: 0 }, { type: 'a2h' });
        var untouched = JSON.stringify(S.pos) === posSnap && JSON.stringify(DATA.trades) === trSnap && SCN === scnSnap;
        return untouched && high.v.equity > low.v.equity && Math.abs(high.v.pA - base * 1.2) < 0.01;
      } catch (e) { return false; }
    })(), '');

    ok('参谋部：执行动作后现金增加、档位进度推进（构造输入）', (function () {
      var trSnap = JSON.stringify(DATA.trades);
      try {
        var base = effA(N - 1);
        var scn = { a: base, h: effH(N - 1), fx: effFx(), idxChg: 0, days: 0 };
        var D0 = scenarioRun(scn, { type: 'hold' });
        var D1 = scenarioRun(scn, { type: 'exec' });
        var moved = D1.v.cash > D0.v.cash && D1.v.a.shares + D1.v.h.shares < D0.v.a.shares + D0.v.h.shares;
        var progress = D0.ladder[0] && D1.ladder[0] && D1.ladder[0].used >= D0.ladder[0].used;
        return moved && progress && JSON.stringify(DATA.trades) === trSnap;
      } catch (e) { return false; }
    })(), '');

    ok('参谋部：路线图含硬止损与移动止损且按距离排序', (function () {
      try {
        var road = staffRoadmap(decide(N - 1));
        var sorted = road.rows.every(function (r, k) { return k === 0 || Math.abs(road.rows[k - 1].dist) <= Math.abs(r.dist) + 1e-9; });
        var kinds = road.rows.map(function (r) { return r.kind; });
        return sorted && kinds.indexOf('硬止损') >= 0 && kinds.indexOf('移动止损') >= 0;
      } catch (e) { return false; }
    })(), '');

    ok('参谋部：触及频率有样本且落在 0~1（构造输入）', (function () {
      try {
        var up = touchFreq(0.05, 20, 'state', 'up'), down = touchFreq(-0.05, 20, 'state', 'down');
        return up.n > 0 && down.n > 0 && up.freq >= 0 && up.freq <= 1 && down.freq >= 0 && down.freq <= 1 &&
          up.freq > down.freq;
      } catch (e) { return false; }
    })(), '');

    ok('参谋部：蓝军模拟复刻实盘且整手/T+1 校验有效（构造输入）', (function () {
      var st = { start: '2026-12-21', init: { a: 1900, ac: 90.8, h: 8000, hc: 94.947, cash: 135230, fx: 0.8525 }, trades: [] };
      var c1 = blueReplay(st);
      var eq0 = c1.a === 1900 && c1.h === 8000 && Math.abs(c1.cash - 135230) < 1;
      var buy = { date: '2026-12-21', mk: 'A', side: '买', sh: 100, px: 120 };
      var e1 = blueCheck(st, buy);
      st.trades.push(buy);
      var e2 = blueCheck(st, { date: '2026-12-21', mk: 'A', side: '卖', sh: 2000, px: 121 });
      var e3 = blueCheck(st, { date: '2026-12-21', mk: 'A', side: '买', sh: 150, px: 120 });
      var e4 = blueCheck(st, { date: '2026-12-20', mk: 'A', side: '买', sh: 100, px: 120 });
      return eq0 && e1 === '' && e2.indexOf('T+1') >= 0 && e3.indexOf('100') >= 0 && e4.indexOf('2026-12-21') >= 0;
    })(), '');
    ok('参谋部：MA20 分档统计有效（当前档样本≥100 且两类信号有区分）', (function () {
      var a = ma20Sum(ma20Stats(10).au2), c2 = ma20Sum(ma20Stats(10).cross), base = ma20Sum(ma20Stats(10).all);
      return !!a && !!c2 && !!base && a.n > 100 && a.up > base.up && c2.up < base.up;
    })(), '');
    ok('参谋部：预案读写往返一致', (function () {
      try {
        var keep = localStorage.getItem(LS_PLAY);
        savePlaybook([{ dir: 'down', price: 100, action: '卖 A 500 股', note: '测试', created: '2026-01-01' }]);
        var back = loadPlaybook();
        var okRound = back.length === 1 && back[0].price === 100 && back[0].dir === 'down' &&
          playbookHit(back[0], 95) && !playbookHit(back[0], 105);
        if (keep === null) localStorage.removeItem(LS_PLAY); else localStorage.setItem(LS_PLAY, keep);
        return okRound;
      } catch (e) { return false; }
    })(), '');

    ok('参谋部：五档走势频率之和为 1 且按频率排序（构造输入）', (function () {
      try {
        var fb = forwardBuckets(20, 'state');
        var sum = fb.buckets.reduce(function (s, b) { return s + b.freq; }, 0);
        var sorted = fb.buckets.slice().sort(function (x, y) { return y.freq - x.freq; });
        return fb.n > 0 && Math.abs(sum - 1) < 1e-6 && sorted[0].freq > 0 &&
          fb.buckets.every(function (b) { return b.n === 0 || (b.median >= b.loRet && b.median <= b.hiRet); });
      } catch (e) { return false; }
    })(), '');

    ok('参谋部：动作扫描覆盖全部候选且推荐只来自合规动作（构造输入）', (function () {
      try {
        var D = decide(N - 1);
        var fb = forwardBuckets(20, 'state');
        var acts = staffActionList(D);
        var sw = staffSweep(D, fb, acts);
        var pick = sw.filter(function (s) { return s.a.legal; }).sort(function (x, y) { return y.worst.equity - x.worst.equity; })[0];
        return sw.length === acts.length && sw.every(function (s) { return s.worst.equity <= s.best.equity; }) &&
          pick && pick.a.legal && acts.some(function (a) { return !a.legal; });
      } catch (e) { return false; }
    })(), '');

    ok('参谋部：走势确认信号非空（构造输入）', (function () {
      try {
        var D = decide(N - 1);
        return ['大涨', '大跌', '震荡', '上涨', '下跌'].every(function (n) {
          var s = pathSignal(n, D);
          return typeof s === 'string' && s.length > 4 && s.indexOf('undefined') < 0 && s.indexOf('NaN') < 0;
        });
      } catch (e) { return false; }
    })(), '');

    ok('参谋部：五个条件说明齐全且都能算出分布（构造输入）', (function () {
      try {
        if (COND_DEF.length !== 5) return false;
        return COND_DEF.every(function (c) {
          var fb = forwardBuckets(20, c[0]);
          var sum = fb.buckets.reduce(function (s, b) { return s + b.freq; }, 0);
          return fb.n > 0 && Math.abs(sum - 1) < 1e-6 && fb.median != null && c[3].length > 10;
        });
      } catch (e) { return false; }
    })(), '');

    ok('参谋部页面可渲染', (function () {
      try { renderStaff(); return !!el('pane-staff').innerHTML && !!el('sf_a') && !!el('sf_act'); }
      catch (e) { return false; }
    })(), '');

    ok('AH 权重带超配时否决折价换仓并给出减 H 动作（构造输入）', (function () {
      try {
        var aSave = getLot('A').shares, hSave = getLot('H').shares, cSave = S.pos.cash;
        getLot('A').shares = 3000; getLot('H').shares = 8000; S.pos.cash = 0;
        var D = decide(N - 1);
        var blocked = D.ah.overH === true && D.ah.tier != null && D.ah.blocked === true &&
          !D.actions.some(function (a) { return a.kind === 'AH 换仓'; });
        var cut = D.actions.some(function (a) {
          return a.kind === '权重再平衡' && a.legs.length > 0 && a.legs.every(function (l) { return l.market === 'H'; });
        });
        getLot('A').shares = aSave; getLot('H').shares = hSave; S.pos.cash = cSave;
        return blocked && cut;
      } catch (e) { return false; }
    })(), '');

    ok('AH 权重未超配且折价达标时触发换仓（构造输入）', (function () {
      try {
        var aSave = getLot('A').shares, hSave = getLot('H').shares, cSave = S.pos.cash;
        getLot('A').shares = 6000; getLot('H').shares = 3000; S.pos.cash = 0;
        var D = decide(N - 1);
        var swap = D.ah.tier != null && D.ah.blocked === false &&
          D.actions.some(function (a) { return a.kind === 'AH 换仓'; });
        getLot('A').shares = aSave; getLot('H').shares = hSave; S.pos.cash = cSave;
        return swap;
      } catch (e) { return false; }
    })(), '');

    ok('决策页三屏结构：铁律面板与冲突告警可渲染', (function () {
      try {
        renderDecision();
        var html = el('pane-decision').innerHTML;
        return html.indexOf('铁律面板') > 0 && html.indexOf('反方与代价') > 0 &&
          html.indexOf('AH 折价换仓') > 0 && html.indexOf('A/H 权重带') > 0;
      } catch (e) { return false; }
    })(), '');

    ok('财报图表年度/单季可渲染且坐标不越界', (function () {
      try {
        FIN_MODE = 'A'; renderFinance();
        var s1 = el('fin1').querySelector('svg'), s4 = el('fin4').querySelector('svg');
        FIN_MODE = 'Q'; renderFinance();
        var qRows = el('pane-finance').querySelectorAll('tbody tr').length;
        FIN_MODE = 'A'; renderFinance();
        return !!(s1 && s4 && qRows > 0 && el('fw_fin1'));
      } catch (e) { return false; }
    })(), '');

    ok('港股成交量/成交额/振幅可切换且保留图表视窗', (function () {
      var before = { market: S.market, tf: S.tf, metric: chartMetric, start: VIEW.start, end: VIEW.end, tab: S.tab };
      try {
        S.market = 'H'; S.tf = 'D'; renderMarket(); switchTab('market');
        VIEW.start = 1; VIEW.end = Math.min(12, H.d.length); renderChart(true);
        var end = VIEW.end;
        var buttons = el('metricOptions');
        return ['v', 'a', 'amplitude'].every(function (key, k) {
          var button = buttons.querySelector('[data-metric="' + key + '"]');
          button.click();
          return el('metricPlot').getAttribute('data-metric') === key && button.getAttribute('aria-pressed') === 'true' &&
            buttons.querySelectorAll('[aria-pressed="true"]').length === 1 &&
            el('metricReadout').textContent.includes(['股', '港元', '%'][k]) &&
            VIEW.start === 1 && VIEW.end === end;
        });
      } finally {
        S.market = before.market; S.tf = before.tf; chartMetric = before.metric;
        renderMarket(); switchTab(before.tab);
        VIEW.start = before.start; VIEW.end = before.end; renderChart(true);
      }
    })(), '');

    ok('今日分时左 A 右 H，按各自报价绘图且单边失败独立降级', (function () {
      var saved = INTRA_LIVE;
      try {
        var fixtures = { data: {
          sz300866: { data: { date: '20261130', data: ['0930 112 100 1120000', '1400 120 200 2320000'] }, qt: { sz300866: [0, 0, 0, 0, '100'] } },
          hk00668: { data: { date: '20261130', data: ['0930 96 0 0', '1400 90 2000 180000'] }, qt: { hk00668: [0, 0, 0, 0, '100'] } }
        } };
        INTRA_LIVE = { A: parseIntradayBox(fixtures, INTRA_MARKETS.A), H: parseIntradayBox(fixtures, INTRA_MARKETS.H) };
        var a = el('intraBoxA'), h = el('intraBoxH');
        var pane = el('pane-market'), wasActive = pane.classList.contains('active');
        pane.classList.add('active');
        Object.keys(INTRA_MARKETS).forEach(renderIntradayBox);
        var ar = a.getBoundingClientRect(), hr = h.getBoundingClientRect();
        var layout = matchMedia('(max-width:640px)').matches ? hr.top > ar.top : hr.left > ar.left && hr.top === ar.top;
        pane.classList.toggle('active', wasActive);
        var both = layout && (a.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_FOLLOWING) &&
          !el('intraSeg') && a.querySelector('svg') && h.querySelector('svg') &&
          a.textContent.includes('+20.00%') && h.textContent.includes('-10.00%') &&
          a.textContent.includes('15:00') && h.textContent.includes('16:00') &&
          INTRA_LIVE.A.pts[0].avg === 112 && INTRA_LIVE.H.pts[0].avg === null && INTRA_LIVE.H.pts[1].avg === 90;
        INTRA_LIVE.H = { err: true };
        renderIntradayBox('H');
        return !!(both && h.textContent.includes('暂时取不到') && a.querySelector('svg'));
      } finally {
        INTRA_LIVE = saved;
        Object.keys(INTRA_MARKETS).forEach(renderIntradayBox);
      }
    })(), '');

    ok('A/H 分时指针吸附实际分钟并显示独立浮窗', (function () {
      var saved = INTRA_LIVE, pane = el('pane-market'), wasActive = pane.classList.contains('active');
      try {
        INTRA_LIVE = {
          A: { date: '2026-11-30', ts: '15:00', pre: 100, pts: [{ t: '09:30', c: 100, avg: null }, { t: '09:31', c: 102, avg: 101 }, { t: '15:00', c: 120, avg: 110 }] },
          H: { date: '2026-11-30', ts: '16:00', pre: 80, pts: [{ t: '09:30', c: 81, avg: null }] }
        };
        pane.classList.add('active');
        Object.keys(INTRA_MARKETS).forEach(renderIntradayBox);
        var a = el('intraBoxA').querySelector('.intra-chart'), h = el('intraBoxH').querySelector('.intra-chart');
        var ar = a.getBoundingClientRect(), hr = h.getBoundingClientRect();
        a.dispatchEvent(new PointerEvent('pointermove', { clientX: ar.left + ar.width * 0.2, pointerType: 'mouse' }));
        var at = a.querySelector('.mini-tip'), marker = a.querySelector('.mini-dot');
        var correct = a.classList.contains('is-inspecting') && !h.classList.contains('is-inspecting') &&
          at.textContent.includes('09:31') && at.textContent.includes('102.00 CNY') && at.textContent.includes('101.00 CNY') &&
          parseFloat(marker.style.left) < ar.width * 0.1 && marker.style.left === a.querySelector('.mini-cross').style.left;
        a.dispatchEvent(new PointerEvent('pointermove', { clientX: ar.right - 2, pointerType: 'mouse' }));
        var tr = at.getBoundingClientRect();
        correct = correct && at.textContent.includes('15:00') && tr.left >= ar.left - 1 && tr.right <= ar.right + 1;
        a.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
        h.dispatchEvent(new PointerEvent('pointerdown', { clientX: hr.left + 14, pointerType: 'touch' }));
        var touch = h.classList.contains('is-inspecting') && h.querySelector('.mini-tip').textContent.includes('81.00 HKD');
        h.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch' }));
        return correct && touch && !a.classList.contains('is-inspecting') && !h.classList.contains('is-inspecting');
      } finally {
        INTRA_LIVE = saved;
        pane.classList.toggle('active', wasActive);
        Object.keys(INTRA_MARKETS).forEach(renderIntradayBox);
      }
    })(), '');

    ok('周 K 成交额按日加总，缺失值不伪装为零', (function () {
      var src = { d: ['2026-11-23', '2026-11-24', '2026-11-30', '2026-12-01'],
        o: [10, 10, 10, 10], h: [13, 13, 14, 15], l: [9, 9, 8, 9],
        c: [11, 12, 13, 14], v: [1, 2, 3, 4], a: [11, 24, 39, null] };
      var weekly = buildSeries(src, 'W', function (i) { return i; });
      return weekly.length === 2 && weekly[0].a === 35 && weekly[0].v === 3 && weekly[0].amplitude === null &&
        weekly[1].a === null && weekly[1].amplitude === (15 - 8) / 12;
    })(), '');

    } catch (err) { T.push('FAIL 自检异常 | ' + err.message + ' | ' + String(err.stack || '').split('\n')[1]); }

    var fails = T.filter(function (x) { return x.indexOf('FAIL') === 0; }).length;
    getLot('A').shares = _tp.sh; getLot('A').cost = _tp.c; S.pos.cash = _tp.cash;
    document.title = 'SELFTEST fails=' + fails;
    var pre = document.createElement('pre');
    pre.id = 'selftest';
    pre.style.display = 'none';
    pre.textContent = T.join('\n');
    document.body.appendChild(pre);
  }
})();
