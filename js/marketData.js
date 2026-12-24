(function (G) {
  'use strict';

  // ---------------------------------------------------------------------------
  // marketData: read-only fixed market feed for the UI.
  //
  // DESIGN
  //   * Everything here is a PURE function of (state, assetKey, periodId) and
  //     the frozen tables in marketFixedData.js. No clock, no RNG, no DOM, no
  //     network. The engine's rngState is never read or advanced.
  //   * The engine stays the single source of truth for prices. This layer is
  //     a read-only PROJECTION of the settled monthly ledger:
  //
  //       stock       settled monthly OHLC (state.history[].stockCandles)
  //       index       settled monthly close only -> OHLC derived with a fixed
  //                   wick rule (open = previous close)
  //       land-index  monthly OHLC derived from the settled g chain (base 10000)
  //       parcel      monthly OHLC back-derived from the current market value
  //                   and the settled g chain; the last close is EXACTLY
  //                   state.land.parcels[id].marketValue
  //
  //     Monthly anchors are decomposed into 20 fixed weekday trading days per
  //     month, then each day into 480 one-minute bars, then (for 1s) the last
  //     five one-minute bars into 60 one-second bars each. Day = aggregate of
  //     minutes, week = aggregate of days, 15m / 1h / 4h = aggregate of the
  //     same minutes. The top of every aggregation equals its settled/derived
  //     monthly anchor exactly.
  //   * Volumes, turnover, intraday wicks and intrabar paths are fixed display
  //     projections (the engine has no real volume/tick history). They are
  //     deterministic and labelled projected:true on every result.
  //   * turnover = sum of child turnovers. The leaf is the one-minute bar:
  //     minute turnover = round(minute volume * minute close). Daily / weekly /
  //     15m / 1h / 4h turnover are sums of those values, never a second source.
  //     1s turnover is apportioned from its parent minute so the 300 one-second
  //     bars sum exactly to the last five minutes.
  //   * No history (t = 0) => no series. Nothing is invented for the past.
  // ---------------------------------------------------------------------------

  var B = G.balance;
  var F = G.marketFixedData;
  if (!B || !F) {
    throw new Error('marketData: balance.js and marketFixedData.js must load first');
  }

  var BP = F.BP;
  var MIN_PRICE = F.minPrice;
  var DAYS_PER_MONTH = F.tradingDaysPerMonth;
  var SESSION_MINUTES = F.session.minutes;
  var SECONDS_PER_MINUTE = F.session.secondsPerMinute;
  var SESSION_START_SEC = F.session.startHour * 3600;
  // Daily volume floor: every one of the 480 minutes must hold at least one
  // second bar of volume, so the minute allocator needs >= 60 per minute.
  var MIN_DAY_VOLUME = SESSION_MINUTES * SECONDS_PER_MINUTE;
  var INTRAODAY_DAYS = F.window.intradayTradingDays;
  var TAIL_MINUTES = F.window.secondTailMinutes;
  // Fixed opening context: a hand-written prologue month (1984-12) placed
  // before the first settled month (1985-01). It is not read from or written
  // to state.history; it is always the first anchor of the projection.
  var PROLOGUE_MONTHS = F.prologue.months;
  var PROLOGUE_MONTH_INDEX = F.prologue.monthIndex;
  var PROLOGUE_LABEL = F.prologue.label;

  var MD = {};

  // ---------------------------------------------------------------------------
  // Period metadata
  // ---------------------------------------------------------------------------

  var PERIOD_SOURCE = [
    { id: 'minute', label: '分时', kind: 'intraday', barSeconds: 60, scope: 'latest-session' },
    { id: '1s', label: '1秒', kind: 'candle', barSeconds: 1, scope: 'latest-session-last-5-minutes' },
    { id: '15m', label: '15分钟', kind: 'candle', barSeconds: 900, scope: 'last-120-trading-days' },
    { id: '1h', label: '1小时', kind: 'candle', barSeconds: 3600, scope: 'last-120-trading-days' },
    { id: '4h', label: '4小时', kind: 'candle', barSeconds: 14400, scope: 'last-120-trading-days' },
    { id: '1d', label: '1天', kind: 'candle', barSeconds: 86400, scope: 'prologue-plus-all-settled-months' },
    { id: '1w', label: '1周', kind: 'candle', barSeconds: 604800, scope: 'prologue-plus-all-settled-months' }
  ];
  var PERIOD_BY_ID = {};

  function freezeTree(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      Object.freeze(value);
      for (var key in value) {
        if (Object.prototype.hasOwnProperty.call(value, key)) freezeTree(value[key]);
      }
    }
    return value;
  }

  (function () {
    for (var i = 0; i < PERIOD_SOURCE.length; i++) {
      var def = PERIOD_SOURCE[i];
      freezeTree(def);
      PERIOD_BY_ID[def.id] = def;
    }
    freezeTree(PERIOD_SOURCE);
  })();

  MD.PERIODS = PERIOD_SOURCE;
  MD.PERIOD_IDS = PERIOD_SOURCE.map(function (p) { return p.id; });
  freezeTree(MD.PERIOD_IDS);

  // ---------------------------------------------------------------------------
  // Asset metadata
  // ---------------------------------------------------------------------------

  var ASSET_LIST = [];
  var ASSET_BY_KEY = {};

  function addAsset(key, meta) {
    var asset = {
      key: key,
      id: meta.id,
      kind: meta.kind,
      group: meta.group,
      code: meta.code,
      ticker: meta.ticker === undefined ? null : meta.ticker,
      name: meta.name,
      subtitle: meta.subtitle,
      unit: meta.unit,
      // How the monthly price anchor is obtained (documented above).
      priceBasis: meta.priceBasis,
      profile: F.profiles[key]
    };
    if (!asset.profile) throw new Error('marketData: missing fixed profile for ' + key);
    ASSET_LIST.push(asset);
    ASSET_BY_KEY[key] = asset;
  }

  addAsset('index', {
    id: 'INDEX', kind: 'stockIndex', group: 'stocks', code: 'INDEX', ticker: null,
    name: '股票综合指数', subtitle: '游戏内股票综合指数', unit: '点',
    priceBasis: 'settled-month-close'
  });
  addAsset('land-index', {
    id: 'LAND', kind: 'landIndex', group: 'land', code: 'LAND', ticker: null,
    name: '地价指数', subtitle: '游戏内地价综合指数', unit: '点',
    priceBasis: 'derived-from-g'
  });
  (function () {
    var i;
    for (i = 0; i < B.stocks.length; i++) {
      var s = B.stocks[i];
      addAsset(s.id, {
        id: s.id, kind: 'stock', group: 'stocks', code: s.id, ticker: s.ticker,
        name: s.name, subtitle: s.id + ' · ' + s.ticker, unit: '万元/股',
        priceBasis: 'settled-month-ohlc'
      });
    }
    for (i = 0; i < B.landParcels.length; i++) {
      var p = B.landParcels[i];
      addAsset(p.id, {
        id: p.id, kind: 'land', group: 'land', code: p.id, ticker: null,
        name: p.name, subtitle: p.id + ' · ' + p.kind + ' · 市价', unit: '万元',
        priceBasis: 'projected-from-current-and-g'
      });
    }
  })();

  function copyMeta(asset) {
    return {
      key: asset.key, id: asset.id, kind: asset.kind, group: asset.group,
      code: asset.code, ticker: asset.ticker, name: asset.name,
      subtitle: asset.subtitle, unit: asset.unit
    };
  }

  function basisOf(asset) {
    return {
      monthlyPrice: asset.priceBasis,
      daily: 'fixed-projection',
      intraday: 'fixed-projection',
      volume: 'fixed-projection',
      turnover: 'minute-volume-times-close-summed-up',
      prologue: 'fixed-opening-projection',
      prologueMonth: PROLOGUE_LABEL
    };
  }

  // ---------------------------------------------------------------------------
  // Pure numeric / calendar helpers (no Date, no clock)
  // ---------------------------------------------------------------------------

  function mod(a, n) {
    var r = a % n;
    return r < 0 ? r + n : r;
  }

  function clampInt(value, lo, hi) {
    return value < lo ? lo : (value > hi ? hi : value);
  }

  function round2(value) {
    return Math.round(value * 100) / 100;
  }

  function pad2(value) {
    return value < 10 ? '0' + value : '' + value;
  }

  function finiteInt(value) {
    return typeof value === 'number' && isFinite(value) && Math.floor(value) === value;
  }

  // Days since 1970-01-01 for a proleptic Gregorian civil date (m = 1..12).
  function daysFromCivil(y, m, d) {
    y -= m <= 2 ? 1 : 0;
    var era = Math.floor(y / 400);
    var yoe = y - era * 400;
    var doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
    var doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
    return era * 146097 + doe - 719468;
  }

  function civilFromDays(z) {
    z += 719468;
    var era = Math.floor(z / 146097);
    var doe = z - era * 146097;
    var yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
    var y = yoe + era * 400;
    var doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
    var mp = Math.floor((5 * doy + 2) / 153);
    var d = doy - Math.floor((153 * mp + 2) / 5) + 1;
    var m = mp + (mp < 10 ? 3 : -9);
    y += m <= 2 ? 1 : 0;
    return { y: y, m: m, d: d };
  }

  function dateString(epochDay) {
    var c = civilFromDays(epochDay);
    return c.y + '-' + pad2(c.m) + '-' + pad2(c.d);
  }

  // Monday = 0 .. Sunday = 6 for an epoch-day number.
  function weekdayOf(epochDay) {
    return mod(epochDay + 3, 7);
  }

  function weekStartOf(epochDay) {
    return epochDay - weekdayOf(epochDay);
  }

  // Fixed trading calendar: the first 20 Monday-Friday weekdays of every game
  // month, starting with the fixed prologue month 1984-12 and continuing with
  // 1985-01 .. start + TURNS_MAX - 1 months. Entry slot = (monthIndex + 1).
  var CALENDAR = (function () {
    var out = [];
    for (var slot = 0; slot < B.TURNS_MAX + PROLOGUE_MONTHS; slot++) {
      var mi = slot - PROLOGUE_MONTHS;
      var total = B.startYear * 12 + (B.startMonth - 1) + mi;
      var y = Math.floor(total / 12);
      var m = (total % 12) + 1;
      var first = daysFromCivil(y, m, 1);
      var count = 0;
      var d = 1;
      while (count < DAYS_PER_MONTH) {
        var ed = first + d - 1;
        if (weekdayOf(ed) <= 4) {
          out.push({
            epochDay: ed,
            date: y + '-' + pad2(m) + '-' + pad2(d),
            round: mi + 1,
            monthIndex: mi,
            dayInMonth: count,
            prologue: mi < 0
          });
          count += 1;
        }
        d += 1;
      }
    }
    return out;
  })();

  function calendarFirstSlot(monthIndex) {
    return (monthIndex + PROLOGUE_MONTHS) * DAYS_PER_MONTH;
  }

  // ---------------------------------------------------------------------------
  // Allocation / interpolation helpers
  // ---------------------------------------------------------------------------

  // Split an integer total into integer parts. Each part gets `minEach`, the
  // rest is apportioned by weights using the largest-remainder rule (ties by
  // index). Sum(parts) === total exactly. If total is too small for minEach
  // the floor falls back to floor(total / n).
  function apportionMin(total, weights, minEach) {
    var n = weights.length;
    var out = new Array(n);
    var i;
    total = Math.max(0, Math.floor(total));
    var min = Math.max(0, Math.min(Math.floor(minEach), Math.floor(total / n)));
    var remaining = total - min * n;
    var wsum = 0;
    for (i = 0; i < n; i++) {
      var w0 = weights[i];
      if (typeof w0 === 'number' && w0 > 0) wsum += w0;
    }
    for (i = 0; i < n; i++) out[i] = min;
    if (remaining <= 0) return out;
    if (!(wsum > 0)) {
      var left = remaining;
      for (i = 0; left > 0; i = (i + 1) % n) {
        out[i] += 1;
        left -= 1;
      }
      return out;
    }
    var used = 0;
    var rems = new Array(n);
    for (i = 0; i < n; i++) {
      var w = weights[i];
      var ww = (typeof w === 'number' && w > 0) ? w : 0;
      var exact = remaining * ww / wsum;
      var fl = Math.floor(exact);
      out[i] += fl;
      used += fl;
      rems[i] = exact - fl;
    }
    var leftover = remaining - used;
    var order = new Array(n);
    for (i = 0; i < n; i++) order[i] = i;
    order.sort(function (a, b) { return (rems[b] - rems[a]) || (a - b); });
    for (i = 0; i < leftover; i++) out[order[i % n]] += 1;
    return out;
  }

  // Linear interpolation of a fixed shape / knot table across `count` points.
  function shapeAt(shape, position, count) {
    var len = shape.length;
    if (len === 1) return shape[0];
    if (count <= 1) return shape[0];
    var pos = position * (len - 1) / (count - 1);
    if (pos <= 0) return shape[0];
    if (pos >= len - 1) return shape[len - 1];
    var lo = Math.floor(pos);
    var frac = pos - lo;
    return shape[lo] + (shape[lo + 1] - shape[lo]) * frac;
  }

  // ---------------------------------------------------------------------------
  // Monthly anchors (read-only projection of state.history)
  // ---------------------------------------------------------------------------

  function monthIndexOf(row, fallback) {
    var mi = (row && finiteInt(row.round)) ? row.round - 1 : fallback;
    if (mi < 0 || mi >= B.TURNS_MAX) return -1;
    return mi;
  }

  // Derive a legal monthly OHLC from a close (or open+close) with a fixed wick.
  function deriveMonthOhlc(open, close, wickBp) {
    var top = Math.max(open, close);
    var bot = Math.min(open, close);
    var wick = Math.max(0, Math.floor(wickBp || 0));
    var high = Math.max(top, Math.round(top * (BP + wick) / BP));
    var low = Math.round(bot * (BP - wick) / BP);
    low = Math.max(MIN_PRICE, Math.min(bot, low));
    return { open: open, high: high, low: low, close: close };
  }

  function validOhlc(o, h, l, c) {
    return finiteInt(o) && finiteInt(h) && finiteInt(l) && finiteInt(c)
      && o >= MIN_PRICE && h >= MIN_PRICE && l >= MIN_PRICE && c >= MIN_PRICE
      && h >= Math.max(o, c) && l <= Math.min(o, c);
  }

  function stockAnchors(rows, key) {
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var mi = monthIndexOf(row, i);
      if (mi < 0) continue;
      var candle = row.stockCandles && row.stockCandles[key];
      if (!candle) continue;
      if (!validOhlc(candle.open, candle.high, candle.low, candle.close)) continue;
      out.push({
        monthIndex: mi,
        open: candle.open, high: candle.high, low: candle.low, close: candle.close
      });
    }
    return out;
  }

  function indexAnchors(rows, wickBp) {
    var out = [];
    var prev = B.start.indexLevel;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var mi = monthIndexOf(row, i);
      if (mi < 0) continue;
      if (!finiteInt(row.indexLevel) || row.indexLevel < MIN_PRICE) continue;
      var bar = deriveMonthOhlc(prev, row.indexLevel, wickBp);
      out.push({ monthIndex: mi, open: bar.open, high: bar.high, low: bar.low, close: bar.close });
      prev = row.indexLevel;
    }
    return out;
  }

  function landIndexAnchors(rows, wickBp) {
    var out = [];
    var prev = 10000;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var mi = monthIndexOf(row, i);
      if (mi < 0) continue;
      var g = row.g;
      if (typeof g !== 'number' || !isFinite(g)) continue;
      var close = Math.max(MIN_PRICE, Math.round(prev * (BP + g) / BP));
      var bar = deriveMonthOhlc(prev, close, wickBp);
      out.push({ monthIndex: mi, open: bar.open, high: bar.high, low: bar.low, close: bar.close });
      prev = close;
    }
    return out;
  }

  // Parcels: the engine records only the shared monthly g and the current
  // marketValue. Rebuild a projected monthly close chain by walking the settled
  // g chain BACKWARDS from the current market value, so the last close equals
  // the official current value even after a pending appraisal override.
  function parcelAnchors(rows, currentMarketValue, wickBp) {
    var n = rows.length;
    if (!n || !finiteInt(currentMarketValue) || currentMarketValue < MIN_PRICE) return [];
    var closes = new Array(n);
    var v = currentMarketValue;
    for (var i = n - 1; i >= 0; i--) {
      closes[i] = v;
      var g = rows[i].g;
      if (typeof g !== 'number' || !isFinite(g) || BP + g <= 0) g = 0;
      v = Math.max(MIN_PRICE, Math.round(v * BP / (BP + g)));
    }
    var out = [];
    var prevClose = v;
    for (var j = 0; j < n; j++) {
      var mi = monthIndexOf(rows[j], j);
      if (mi < 0) continue;
      var bar = deriveMonthOhlc(prevClose, closes[j], wickBp);
      out.push({ monthIndex: mi, open: bar.open, high: bar.high, low: bar.low, close: bar.close });
      prevClose = closes[j];
    }
    return out;
  }

  // Formal settled monthly anchors only (1985-01 onward).
  function settledAnchorsFor(state, asset, rows) {
    var profile = asset.profile;
    if (asset.kind === 'stock') return stockAnchors(rows, asset.key);
    if (asset.kind === 'stockIndex') return indexAnchors(rows, profile.monthWickBp);
    if (asset.kind === 'landIndex') return landIndexAnchors(rows, profile.monthWickBp);
    if (asset.kind === 'land') {
      var parcel = state.land && state.land.parcels ? state.land.parcels[asset.key] : null;
      if (!parcel) return [];
      return parcelAnchors(rows, parcel.marketValue, profile.monthWickBp);
    }
    return [];
  }

  function stockWickBpFor(key) {
    for (var i = 0; i < B.stocks.length; i++) {
      if (B.stocks[i].id === key) return Math.max(0, Math.floor(B.stocks[i].wickBp || 0));
    }
    return 0;
  }

  function stockPriceInState(state, key) {
    for (var i = 0; i < state.stocks.length; i++) {
      if (state.stocks[i].id === key) return state.stocks[i].price;
    }
    return null;
  }

  // Back-solve the prologue open from the fixed return and the required close
  // (the t = 0 official opening price). Integer rounding is intentional.
  function prologueOpenFor(close, returnBp) {
    var denom = BP + returnBp;
    if (!(denom > 0)) denom = BP;
    return Math.max(MIN_PRICE, Math.round(close * BP / denom));
  }

  // Fixed opening-context anchor for monthIndex -1 (1984-12). Its close is the
  // asset's t = 0 official opening price. For the continuous chain:
  //   stocks / index / land index  -> the first settled month's open
  //                                   (or the t = 0 official price when no
  //                                    settled month exists yet)
  //   parcels                      -> the opening implied by the back-derived
  //                                   parcel chain (initialValue in a normal
  //                                   state), so there is no gap even after a
  //                                   pending appraisal override.
  function prologueAnchorFor(state, asset, settled) {
    var close = null;
    if (asset.kind === 'stockIndex') {
      close = B.start.indexLevel;
    } else if (asset.kind === 'landIndex') {
      close = 10000;
    } else if (asset.kind === 'stock') {
      close = settled.length ? settled[0].open : stockPriceInState(state, asset.key);
    } else if (asset.kind === 'land') {
      if (settled.length) {
        close = settled[0].open;
      } else {
        var parcel = state.land && state.land.parcels ? state.land.parcels[asset.key] : null;
        close = parcel ? parcel.marketValue : null;
      }
    }
    if (!finiteInt(close) || close < MIN_PRICE) return null;
    var cfg = F.prologue.returnsBp[asset.key];
    var returnBp = finiteInt(cfg) ? cfg : 0;
    var open = prologueOpenFor(close, returnBp);
    var wickBp = asset.kind === 'stock' ? stockWickBpFor(asset.key) : asset.profile.monthWickBp;
    var bar = deriveMonthOhlc(open, close, wickBp);
    return { monthIndex: PROLOGUE_MONTH_INDEX, open: bar.open, high: bar.high, low: bar.low, close: bar.close };
  }

  // Complete monthly anchor list: [fixed prologue] + [settled months].
  function anchorsFor(state, asset, rows) {
    var settled = settledAnchorsFor(state, asset, rows);
    var prologue = prologueAnchorFor(state, asset, settled);
    if (!prologue) return settled;
    return [prologue].concat(settled);
  }

  function anchorsSignature(anchors) {
    var parts = new Array(anchors.length);
    for (var i = 0; i < anchors.length; i++) {
      var a = anchors[i];
      parts[i] = a.monthIndex + ',' + a.open + ',' + a.high + ',' + a.low + ',' + a.close;
    }
    return parts.join(';');
  }

  function isUsableState(state) {
    return !!(state && typeof state === 'object'
      && Array.isArray(state.history)
      && Array.isArray(state.stocks)
      && state.market && typeof state.market === 'object'
      && state.land && typeof state.land === 'object'
      && state.land.parcels && typeof state.land.parcels === 'object');
  }

  // Current official price of an asset. Never writes state.
  function currentPrice(state, asset) {
    var i;
    if (asset.kind === 'stockIndex') return state.market.indexLevel;
    if (asset.kind === 'landIndex') {
      var value = 10000;
      for (i = 0; i < state.history.length; i++) {
        var g = state.history[i].g;
        if (typeof g !== 'number' || !isFinite(g)) continue;
        value = Math.round(value * (BP + g) / BP);
      }
      return value;
    }
    if (asset.kind === 'stock') {
      for (i = 0; i < state.stocks.length; i++) {
        if (state.stocks[i].id === asset.key) return state.stocks[i].price;
      }
      return null;
    }
    if (asset.kind === 'land') {
      var p = state.land.parcels[asset.key];
      return p ? p.marketValue : null;
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Deterministic path construction
  // ---------------------------------------------------------------------------

  // Build `count` integer closes that start from `open` (at virtual index -1),
  // touch `high` at highAt, `low` at lowAt and finish exactly at `close`.
  function buildCloses(open, high, low, close, count, highAt, lowAt, shape, wiggleBp, ref) {
    var wps = [
      { day: -1, value: open },
      { day: highAt, value: high },
      { day: lowAt, value: low },
      { day: count - 1, value: close }
    ];
    wps.sort(function (a, b) { return a.day - b.day; });
    var out = new Array(count);
    var seg = 0;
    for (var j = 0; j < count; j++) {
      while (seg < wps.length - 2 && j > wps[seg + 1].day) seg += 1;
      var t0 = wps[seg].day;
      var t1 = wps[seg + 1].day;
      var v0 = wps[seg].value;
      var v1 = wps[seg + 1].value;
      var base = v0 + (v1 - v0) * (j - t0) / (t1 - t0);
      var w = shapeAt(shape, j, count);
      var wiggle = Math.round(ref * wiggleBp * w / 1000000);
      out[j] = clampInt(Math.round(base) + wiggle, low, high);
    }
    out[highAt] = high;
    out[lowAt] = low;
    out[count - 1] = close;
    return out;
  }

  function buildDailyBars(asset, anchors, withMinutes) {
    var profile = asset.profile;
    var bars = [];
    var days = [];
    for (var a = 0; a < anchors.length; a++) {
      var an = anchors[a];
      var mi = an.monthIndex;
      // mod() keeps the prologue month (mi = -1) on December.
      var calMonth = mod(B.startMonth - 1 + mi, 12) + 1;
      var path = F.dailyPaths[mod(profile.shapeSeed + mi * 3, F.dailyPaths.length)];
      var ref = Math.round((an.open + an.high + an.low + an.close) / 4);
      var closes = buildCloses(
        an.open, an.high, an.low, an.close, DAYS_PER_MONTH,
        path.highDay, path.lowDay,
        F.dailyShapes[path.shape], profile.dayWiggleBp, ref
      );
      var cycleDelta = mod(mi * 7 + profile.volumeCycle, 21) - 10;
      for (var j = 0; j < DAYS_PER_MONTH; j++) {
        var cal = CALENDAR[calendarFirstSlot(mi) + j];
        if (!cal) continue;
        var o = j === 0 ? an.open : closes[j - 1];
        var c = closes[j];
        var top = Math.max(o, c);
        var bot = Math.min(o, c);
        var wick = Math.round(top * profile.dayWickBp * F.dailyWickCurve[j % F.dailyWickCurve.length] / 1000000);
        var hi = Math.min(an.high, top + wick);
        if (hi < top) hi = top;
        var lo = Math.max(an.low, bot - wick);
        if (lo > bot) lo = bot;
        if (lo < MIN_PRICE) lo = MIN_PRICE;
        // Prices are integers. When a monthly range spans more than one tick,
        // never leave a trading day completely flat: give it the smallest
        // legal one-tick range on the side that still has room inside the
        // month envelope. This keeps intraday paths meaningful for low-priced
        // stocks without ever leaving [month low, month high].
        if (hi === lo && an.high > an.low) {
          if (hi < an.high) hi += 1;
          else if (lo > an.low) lo -= 1;
        }
        var vol = Math.round(
          profile.baseVolume
          * F.dailyVolumeCurve[j % F.dailyVolumeCurve.length] / 100
          * F.seasonVolume[calMonth - 1] / 100
          * (100 + cycleDelta) / 100
        );
        if (!(vol >= MIN_DAY_VOLUME)) vol = MIN_DAY_VOLUME;
        days.push({
          epochDay: cal.epochDay, time: cal.date, monthIndex: mi, dayInMonth: j,
          open: o, high: hi, low: lo, close: c, volume: vol
        });
        bars.push({ time: cal.date, open: o, high: hi, low: lo, close: c, volume: vol, turnover: 0 });
      }
    }
    if (withMinutes) {
      for (var b = 0; b < bars.length; b++) {
        var minutes = buildMinuteBars(days[b], asset);
        var turnover = 0;
        for (var m = 0; m < minutes.length; m++) turnover += minutes[m].turnover;
        bars[b].turnover = turnover;
      }
    }
    return { bars: bars, days: days };
  }

  function buildMinuteBars(day, asset) {
    var profile = asset.profile;
    var n = SESSION_MINUTES;
    var path = F.intradayPaths[mod(profile.shapeSeed * 7 + day.epochDay, F.intradayPaths.length)];
    var ref = Math.round((day.open + day.high + day.low + day.close) / 4);
    var closes = buildCloses(
      day.open, day.high, day.low, day.close, n,
      path.highAt, path.lowAt,
      F.intradayShapes[path.shape], profile.minuteWiggleBp, ref
    );
    var weights = new Array(n);
    for (var k = 0; k < n; k++) weights[k] = shapeAt(F.intradayVolumeKnots, k, n);
    var volumes = apportionMin(day.volume, weights, SECONDS_PER_MINUTE);
    var bars = new Array(n);
    var wickLen = F.intradayWickCurve.length;
    for (var i = 0; i < n; i++) {
      var o = i === 0 ? day.open : closes[i - 1];
      var c = closes[i];
      var top = Math.max(o, c);
      var bot = Math.min(o, c);
      var wick = Math.round(top * profile.minuteWickBp * F.intradayWickCurve[i % wickLen] / 1000000);
      var hi = Math.min(day.high, top + wick);
      if (hi < top) hi = top;
      var lo = Math.max(day.low, bot - wick);
      if (lo > bot) lo = bot;
      // Same one-tick rule as the daily bars: every minute of a non-flat day
      // has at least a two-tick high/low span so its 60 one-second children
      // are not forced flat by integer rounding.
      if (hi === lo && day.high > day.low) {
        if (hi < day.high) hi += 1;
        else if (lo > day.low) lo -= 1;
      }
      var v = volumes[i];
      bars[i] = {
        time: day.epochDay * 86400 + SESSION_START_SEC + i * 60,
        open: o, high: hi, low: lo, close: c,
        volume: v, turnover: v * c
      };
    }
    return bars;
  }

  // Expand one one-minute bar into 60 one-second bars. OHLCV and turnover all
  // aggregate back to the parent minute exactly.
  function expandSeconds(minute, minuteIndex, day, asset) {
    var profile = asset.profile;
    var n = SECONDS_PER_MINUTE;
    var path = F.secondPaths[mod(profile.shapeSeed * 11 + day.epochDay * 3 + minuteIndex, F.secondPaths.length)];
    var ref = Math.round((minute.open + minute.high + minute.low + minute.close) / 4);
    var closes = buildCloses(
      minute.open, minute.high, minute.low, minute.close, n,
      path.highAt, path.lowAt,
      F.secondShapes[path.shape], profile.secondWiggleBp, ref
    );
    var weights = new Array(n);
    var shift = (minuteIndex % 5) * 9;
    for (var k = 0; k < n; k++) weights[k] = F.secondVolumeCurve[(k + shift) % n];
    var volumes = apportionMin(minute.volume, weights, 1);
    var tWeights = new Array(n);
    for (k = 0; k < n; k++) tWeights[k] = volumes[k] * closes[k];
    var turnovers = apportionMin(minute.turnover, tWeights, 1);
    var out = new Array(n);
    for (var i = 0; i < n; i++) {
      var o = i === 0 ? minute.open : closes[i - 1];
      var c = closes[i];
      var top = Math.max(o, c);
      var bot = Math.min(o, c);
      var wick = Math.round(top * profile.secondWickBp / BP);
      var hi = Math.min(minute.high, top + wick);
      if (hi < top) hi = top;
      var lo = Math.max(minute.low, bot - wick);
      if (lo > bot) lo = bot;
      if (hi === lo && minute.high > minute.low) {
        if (hi < minute.high) hi += 1;
        else if (lo > minute.low) lo -= 1;
      }
      out[i] = {
        time: minute.time + i,
        open: o, high: hi, low: lo, close: c,
        volume: volumes[i], turnover: turnovers[i]
      };
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Aggregation
  // ---------------------------------------------------------------------------

  function aggregateRange(bars, start, end, time) {
    var first = bars[start];
    var last = bars[end - 1];
    var high = first.high;
    var low = first.low;
    var volume = 0;
    var turnover = 0;
    for (var i = start; i < end; i++) {
      var b = bars[i];
      if (b.high > high) high = b.high;
      if (b.low < low) low = b.low;
      volume += b.volume;
      turnover += b.turnover;
    }
    return {
      time: time, open: first.open, high: high, low: low, close: last.close,
      volume: volume, turnover: turnover
    };
  }

  function buildWeekly(daily) {
    var out = [];
    var bars = daily.bars;
    var days = daily.days;
    var i = 0;
    while (i < bars.length) {
      var weekStart = weekStartOf(days[i].epochDay);
      var j = i + 1;
      while (j < bars.length && weekStartOf(days[j].epochDay) === weekStart) j += 1;
      out.push(aggregateRange(bars, i, j, dateString(weekStart)));
      i = j;
    }
    return out;
  }

  function buildBuckets(days, asset, minutesPerBar) {
    var out = [];
    for (var d = 0; d < days.length; d++) {
      var minutes = buildMinuteBars(days[d], asset);
      for (var start = 0; start < minutes.length; start += minutesPerBar) {
        out.push(aggregateRange(minutes, start, start + minutesPerBar, minutes[start].time));
      }
    }
    return out;
  }

  function pointsFromMinutes(minutes) {
    var out = new Array(minutes.length);
    var cumVolume = 0;
    var cumTurnover = 0;
    for (var i = 0; i < minutes.length; i++) {
      var b = minutes[i];
      cumVolume += b.volume;
      cumTurnover += b.turnover;
      out[i] = {
        time: b.time,
        open: b.open, high: b.high, low: b.low,
        price: b.close,
        avgPrice: round2(cumTurnover / cumVolume),
        volume: b.volume,
        turnover: b.turnover
      };
    }
    return out;
  }

  function latestMinutes(asset, plain) {
    var days = plain.days;
    if (!days.length) return [];
    return buildMinuteBars(days[days.length - 1], asset);
  }

  function computeCandleBars(asset, periodId, anchors) {
    if (periodId === '1d') return buildDailyBars(asset, anchors, true).bars;
    if (periodId === '1w') return buildWeekly(buildDailyBars(asset, anchors, true));
    var plain = buildDailyBars(asset, anchors, false);
    if (periodId === 'minute') return null; // handled by caller
    var allDays = plain.days;
    if (periodId === '1s') {
      var minutes = latestMinutes(asset, plain);
      var tail = minutes.slice(minutes.length - TAIL_MINUTES);
      var out = [];
      for (var i = 0; i < tail.length; i++) {
        var minuteIndex = SESSION_MINUTES - tail.length + i;
        var seconds = expandSeconds(tail[i], minuteIndex, allDays[allDays.length - 1], asset);
        for (var s = 0; s < seconds.length; s++) out.push(seconds[s]);
      }
      return out;
    }
    var days = allDays.slice(Math.max(0, allDays.length - INTRAODAY_DAYS));
    if (periodId === '15m') return buildBuckets(days, asset, 15);
    if (periodId === '1h') return buildBuckets(days, asset, 60);
    if (periodId === '4h') return buildBuckets(days, asset, 240);
    return [];
  }

  // ---------------------------------------------------------------------------
  // Bounded, caller-safe memo. Only internal immutable results are stored;
  // every public result is a fresh deep copy. The key covers the asset, the
  // period and the complete monthly anchor list, which is every state input
  // the output depends on.
  // ---------------------------------------------------------------------------

  var CACHE_LIMIT = 128;
  var CACHE = {};
  var CACHE_ORDER = [];

  function remember(key, build) {
    if (Object.prototype.hasOwnProperty.call(CACHE, key)) return CACHE[key];
    var value = build();
    CACHE[key] = value;
    CACHE_ORDER.push(key);
    if (CACHE_ORDER.length > CACHE_LIMIT) {
      var oldest = CACHE_ORDER.shift();
      delete CACHE[oldest];
    }
    return value;
  }

  function seriesFor(asset, period, anchors) {
    var key = 'S|' + asset.key + '|' + period.id + '|' + anchorsSignature(anchors);
    return remember(key, function () {
      if (period.id === 'minute') {
        var plain = buildDailyBars(asset, anchors, false);
        var points = pointsFromMinutes(latestMinutes(asset, plain));
        return { kind: 'intraday', points: points };
      }
      return { kind: 'candles', bars: computeCandleBars(asset, period.id, anchors) };
    });
  }

  function copyBar(b) {
    return {
      time: b.time, open: b.open, high: b.high, low: b.low, close: b.close,
      volume: b.volume, turnover: b.turnover
    };
  }

  function copyPoint(p) {
    return {
      time: p.time, open: p.open, high: p.high, low: p.low,
      price: p.price, avgPrice: p.avgPrice, volume: p.volume, turnover: p.turnover
    };
  }

  // ---------------------------------------------------------------------------
  // Public read-only API
  // ---------------------------------------------------------------------------

  // Static asset metadata. `state` is accepted (and ignored) so callers can
  // pass the same argument list as the other functions.
  MD.getAssets = function (state) {
    var out = [];
    for (var i = 0; i < ASSET_LIST.length; i++) out.push(copyMeta(ASSET_LIST[i]));
    return out;
  };

  MD.getAsset = function (state, assetKey) {
    var key = typeof assetKey === 'string' ? assetKey : String(assetKey);
    var asset = ASSET_BY_KEY[key];
    return asset ? copyMeta(asset) : null;
  };

  // Period ids that currently have data for this asset. Every usable state
  // has the fixed prologue month, so this is all seven periods even at t = 0.
  // An unknown asset or invalid state still returns [].
  MD.availablePeriods = function (state, assetKey) {
    if (!isUsableState(state)) return [];
    var key = typeof assetKey === 'string' ? assetKey : String(assetKey);
    var asset = ASSET_BY_KEY[key];
    if (!asset) return [];
    if (!anchorsFor(state, asset, state.history).length) return [];
    return MD.PERIOD_IDS.slice();
  };

  // Does the returned window of `periodId` contain prologue-month bars?
  //   1d / 1w            always (the prologue is the first monthly anchor)
  //   minute / 1s        only at t = 0 (then the prologue month is the latest
  //                      day); once a real month is settled those periods show
  //                      the latest settled session
  //   15m / 1h / 4h      while the whole history fits the 120-trading-day
  //                      window (t <= 5); afterwards the window is exactly the
  //                      last six settled months and no prologue bars remain
  function windowIncludesPrologue(periodId, anchors) {
    if (!anchors.length) return false;
    if (periodId === '1d' || periodId === '1w') return true;
    if (periodId === 'minute' || periodId === '1s') return anchors.length === PROLOGUE_MONTHS;
    return anchors.length * DAYS_PER_MONTH <= INTRAODAY_DAYS;
  }

  // Unified series entry point.
  //   period 'minute' -> { kind:'intraday', points:[{time,open,high,low,price,avgPrice,volume,turnover}] }
  //   any candle period -> { kind:'candle', bars:[{time,open,high,low,close,volume,turnover}] }
  // `time` is UNIX seconds for minute/1s/15m/1h/4h and 'YYYY-MM-DD' for 1d/1w.
  // Every failure is a clean envelope with available:false and a reason.
  MD.getSeries = function (state, assetKey, periodId) {
    var key = typeof assetKey === 'string' ? assetKey : String(assetKey);
    var pid = typeof periodId === 'string' ? periodId : String(periodId);
    var asset = ASSET_BY_KEY[key] || null;
    var period = PERIOD_BY_ID[pid] || null;
    var out = {
      assetKey: key,
      period: pid,
      label: period ? period.label : null,
      // Same vocabulary as PERIODS[].kind: 'intraday' or 'candle'.
      kind: period ? period.kind : null,
      scope: period ? period.scope : null,
      available: false,
      reason: null,
      projected: false,
      count: 0,
      prologueMonths: PROLOGUE_MONTHS,
      prologueLabel: PROLOGUE_LABEL,
      settledMonths: 0,
      includesPrologue: false,
      asset: asset ? { key: asset.key, kind: asset.kind, group: asset.group, name: asset.name } : null,
      basis: null,
      bars: [],
      points: []
    };
    if (!isUsableState(state)) { out.reason = 'invalid-state'; return out; }
    out.settledMonths = state.history.length;
    if (!asset) { out.reason = 'unknown-asset'; return out; }
    if (!period) { out.reason = 'unknown-period'; return out; }
    var anchors = anchorsFor(state, asset, state.history);
    if (!anchors.length) { out.reason = 'no-anchors'; out.settledMonths = 0; return out; }
    var cached = seriesFor(asset, period, anchors);
    if (cached.kind === 'intraday') {
      var points = new Array(cached.points.length);
      for (var i = 0; i < points.length; i++) points[i] = copyPoint(cached.points[i]);
      out.points = points;
      out.count = points.length;
    } else {
      var bars = new Array(cached.bars.length);
      for (var j = 0; j < bars.length; j++) bars[j] = copyBar(cached.bars[j]);
      out.bars = bars;
      out.count = bars.length;
    }
    if (!out.count) { out.reason = 'no-data'; return out; }
    out.available = true;
    out.projected = true;
    out.basis = basisOf(asset);
    out.settledMonths = anchors.length - PROLOGUE_MONTHS;
    out.includesPrologue = windowIncludesPrologue(pid, anchors);
    return out;
  };

  // Candlestick-only alias of getSeries (for 'minute' it still returns the
  // intraday envelope with `points`). Kept for call-site readability.
  MD.getCandles = function (state, assetKey, periodId) {
    return MD.getSeries(state, assetKey, periodId);
  };

  // Intraday price line + average price line + volume (latest settled session).
  MD.getIntraday = function (state, assetKey) {
    return MD.getSeries(state, assetKey, 'minute');
  };

  // Moving averages aligned one-to-one with the returned series. Leading
  // entries (index < n - 1) are null, never NaN. Values are rounded to 2 dp.
  MD.getIndicators = function (state, assetKey, periodId) {
    var s = MD.getSeries(state, assetKey, periodId);
    var res = {
      assetKey: s.assetKey, period: s.period, label: s.label, kind: s.kind,
      available: s.available, reason: s.reason, projected: s.projected,
      prologueMonths: s.prologueMonths, prologueLabel: s.prologueLabel,
      settledMonths: s.settledMonths, includesPrologue: s.includesPrologue,
      count: 0, time: [], ma: { ma7: [], ma25: [], ma99: [] }
    };
    if (!s.available) return res;
    var seriesValues = s.kind === 'intraday' ? s.points : s.bars;
    var closes = new Array(seriesValues.length);
    var times = new Array(seriesValues.length);
    for (var i = 0; i < seriesValues.length; i++) {
      times[i] = seriesValues[i].time;
      closes[i] = s.kind === 'intraday' ? seriesValues[i].price : seriesValues[i].close;
    }
    res.time = times;
    res.count = times.length;
    for (var p = 0; p < F.maPeriods.length; p++) {
      var n = F.maPeriods[p];
      res.ma['ma' + n] = movingAverage(closes, times, n);
    }
    return res;
  };

  function movingAverage(values, times, n) {
    var out = new Array(values.length);
    var sum = 0;
    for (var i = 0; i < values.length; i++) {
      sum += values[i];
      if (i >= n) sum -= values[i - n];
      out[i] = i >= n - 1 ? { time: times[i], value: round2(sum / n) } : null;
    }
    return out;
  }

  // Quote / hover statistics over the exact series getSeries would return.
  //   current         latest official price (state.stocks[].price / indexLevel /
  //                   parcel marketValue / derived land index)
  //   previousClose   close of the bar before the latest returned bar; for
  //                   intraday periods the previous trading day's close
  //   change          current - previousClose
  //   changePct       change / previousClose * 100, 2 dp
  //   periodOpen/High/Low   open of first bar, max high, min low of the series
  //   periodChange( Pct)    last close - first open (and % of first open)
  //   volume/turnover       sum over the returned series
  //   amplitudePct    (periodHigh - periodLow) / previousClose * 100, 2 dp
  //   monthHigh/Low/Volume/Turnover   aggregates of the latest anchor month:
  //                   the prologue month at t = 0, otherwise the latest settled
  //                   month (from its 20 daily bars; turnover comes from minutes)
  MD.getStats = function (state, assetKey, periodId) {
    var s = MD.getSeries(state, assetKey, periodId);
    var out = {
      assetKey: s.assetKey, period: s.period, label: s.label, kind: s.kind, scope: s.scope,
      available: false, reason: s.reason, projected: s.projected, basis: s.basis,
      prologueMonths: s.prologueMonths, prologueLabel: s.prologueLabel,
      settledMonths: s.settledMonths, includesPrologue: s.includesPrologue,
      current: null, previousClose: null, change: null, changePct: null,
      periodOpen: null, periodHigh: null, periodLow: null,
      periodChange: null, periodChangePct: null,
      volume: null, turnover: null, amplitudePct: null,
      barCount: 0, firstTime: null, lastTime: null, lastBarClose: null,
      monthHigh: null, monthLow: null, monthVolume: null, monthTurnover: null
    };
    if (!s.available) {
      // Even without a settled series the latest official price is known
      // (e.g. t = 0). Expose only that price; every other statistic stays null.
      var noSeriesAsset = ASSET_BY_KEY[s.assetKey];
      if (noSeriesAsset && isUsableState(state)) {
        var priceNow = currentPrice(state, noSeriesAsset);
        if (finiteInt(priceNow)) out.current = priceNow;
      }
      return out;
    }
    var asset = ASSET_BY_KEY[s.assetKey];
    var seriesValues = s.kind === 'intraday' ? s.points : s.bars;
    var n = seriesValues.length;
    if (!n) { out.reason = 'no-data'; return out; }
    var current = currentPrice(state, asset);
    if (!finiteInt(current)) { out.reason = 'asset-missing'; return out; }

    var first = seriesValues[0];
    var last = seriesValues[n - 1];
    var high = first.high;
    var low = first.low;
    var volume = 0;
    var turnover = 0;
    for (var i = 0; i < n; i++) {
      var b = seriesValues[i];
      if (b.high > high) high = b.high;
      if (b.low < low) low = b.low;
      volume += b.volume;
      turnover += b.turnover;
    }
    var anchors = anchorsFor(state, asset, state.history);
    var dailyPlain = buildDailyBars(asset, anchors, false);
    var previousClose;
    // The 1-second series is a tail of the latest session, so like the
    // intraday line its quote change is measured against the previous
    // trading day's close, not against the previous one-second bar.
    if (s.kind === 'intraday' || s.period === '1s') {
      previousClose = dailyPlain.bars.length >= 2
        ? dailyPlain.bars[dailyPlain.bars.length - 2].close
        : first.open;
    } else {
      previousClose = n >= 2 ? seriesValues[n - 2].close : first.open;
    }
    var finalClose = s.kind === 'intraday' ? last.price : last.close;
    var change = current - previousClose;
    var periodChange = finalClose - first.open;

    var lastAnchor = anchors[anchors.length - 1];
    var monthBars = buildDailyBars(asset, [lastAnchor], true).bars;
    var monthHigh = monthBars[0].high;
    var monthLow = monthBars[0].low;
    var monthVolume = 0;
    var monthTurnover = 0;
    for (var m = 0; m < monthBars.length; m++) {
      var mb = monthBars[m];
      if (mb.high > monthHigh) monthHigh = mb.high;
      if (mb.low < monthLow) monthLow = mb.low;
      monthVolume += mb.volume;
      monthTurnover += mb.turnover;
    }

    out.available = true;
    out.current = current;
    out.previousClose = previousClose;
    out.change = change;
    out.changePct = round2(change / previousClose * 100);
    out.periodOpen = first.open;
    out.periodHigh = high;
    out.periodLow = low;
    out.periodChange = periodChange;
    out.periodChangePct = round2(periodChange / first.open * 100);
    out.volume = volume;
    out.turnover = turnover;
    out.amplitudePct = round2((high - low) / previousClose * 100);
    out.barCount = n;
    out.firstTime = first.time;
    out.lastTime = last.time;
    out.lastBarClose = finalClose;
    out.monthHigh = monthHigh;
    out.monthLow = monthLow;
    out.monthVolume = monthVolume;
    out.monthTurnover = monthTurnover;
    return out;
  };

  // YYYY-MM-DD of the first calendar day of a formal game month.
  function monthStartDate(monthIndex) {
    var total = B.startYear * 12 + (B.startMonth - 1) + monthIndex;
    var y = Math.floor(total / 12);
    var m = (total % 12) + 1;
    return y + '-' + pad2(m) + '-01';
  }

  // Summary of the fixed prologue month built from the first anchor. It is a
  // hand-written opening context, never a value read from state.history.
  function prologueSummaryFor(asset, anchors) {
    var out = {
      assetKey: asset.key, monthIndex: PROLOGUE_MONTH_INDEX, label: PROLOGUE_LABEL,
      title: F.prologue.title, available: false, reason: 'no-prologue',
      projected: false, settled: false,
      open: null, high: null, low: null, close: null,
      changeBp: null, returnBp: null, firstDate: null, lastDate: null,
      tradingDays: DAYS_PER_MONTH, prologueMonths: PROLOGUE_MONTHS, settledMonths: 0
    };
    if (!anchors.length || anchors[0].monthIndex !== PROLOGUE_MONTH_INDEX) return out;
    var pro = anchors[0];
    var first = CALENDAR[calendarFirstSlot(PROLOGUE_MONTH_INDEX)];
    var last = CALENDAR[calendarFirstSlot(PROLOGUE_MONTH_INDEX) + DAYS_PER_MONTH - 1];
    out.available = true;
    out.reason = null;
    out.projected = true;
    out.open = pro.open;
    out.high = pro.high;
    out.low = pro.low;
    out.close = pro.close;
    out.changeBp = Math.round((pro.close - pro.open) * 10000 / pro.open);
    out.returnBp = finiteInt(F.prologue.returnsBp[asset.key]) ? F.prologue.returnsBp[asset.key] : 0;
    out.firstDate = first.date;
    out.lastDate = last.date;
    out.settledMonths = anchors.length - PROLOGUE_MONTHS;
    return out;
  }

  // Fixed 1984-12 opening context for one asset (cheap: monthly anchor only).
  // Its close is the t = 0 official opening price; changeBp is the realized
  // prologue-month change in basis points.
  MD.getPrologue = function (state, assetKey) {
    var key = typeof assetKey === 'string' ? assetKey : String(assetKey);
    var out = {
      assetKey: key, monthIndex: PROLOGUE_MONTH_INDEX, label: PROLOGUE_LABEL,
      title: F.prologue.title, available: false, reason: null, projected: false,
      settled: false, open: null, high: null, low: null, close: null,
      changeBp: null, returnBp: null, firstDate: null, lastDate: null,
      tradingDays: DAYS_PER_MONTH, prologueMonths: PROLOGUE_MONTHS, settledMonths: 0
    };
    if (!isUsableState(state)) { out.reason = 'invalid-state'; return out; }
    var asset = ASSET_BY_KEY[key];
    if (!asset) { out.reason = 'unknown-asset'; return out; }
    var anchors = anchorsFor(state, asset, state.history);
    return prologueSummaryFor(asset, anchors);
  };

  // Lightweight monthly summary for line charts: one bar per month, prologue
  // first (time = its last trading day), then every settled month (time = the
  // first calendar day of the month, identical to state.history[].time).
  // It never touches minute data, so it is cheap even at t = 72.
  // bars[].prologue is true only for the fixed 1984-12 opening context;
  // bars[].settled is true for the formal monthly anchors.
  MD.getMonthly = function (state, assetKey) {
    var key = typeof assetKey === 'string' ? assetKey : String(assetKey);
    var out = {
      assetKey: key, period: '1M', label: '月度', kind: 'monthly',
      available: false, reason: null, projected: false,
      prologueMonths: PROLOGUE_MONTHS, prologueLabel: PROLOGUE_LABEL,
      settledMonths: 0, includesPrologue: false, count: 0,
      asset: null, basis: null, prologue: null, bars: []
    };
    if (!isUsableState(state)) { out.reason = 'invalid-state'; return out; }
    var asset = ASSET_BY_KEY[key];
    if (!asset) { out.reason = 'unknown-asset'; return out; }
    out.asset = { key: asset.key, kind: asset.kind, group: asset.group, name: asset.name };
    out.settledMonths = state.history.length;
    var anchors = anchorsFor(state, asset, state.history);
    if (!anchors.length) { out.reason = 'no-anchors'; out.settledMonths = 0; return out; }
    var bars = [];
    for (var i = 0; i < anchors.length; i++) {
      var a = anchors[i];
      var isPrologue = a.monthIndex === PROLOGUE_MONTH_INDEX;
      var time = isPrologue
        ? CALENDAR[calendarFirstSlot(a.monthIndex) + DAYS_PER_MONTH - 1].date
        : monthStartDate(a.monthIndex);
      bars.push({
        time: time, monthIndex: a.monthIndex, prologue: isPrologue, settled: !isPrologue,
        open: a.open, high: a.high, low: a.low, close: a.close
      });
    }
    out.prologue = prologueSummaryFor(asset, anchors);
    out.bars = bars;
    out.count = bars.length;
    out.includesPrologue = out.prologue.available;
    out.settledMonths = anchors.length - (out.prologue.available ? PROLOGUE_MONTHS : 0);
    out.available = true;
    out.projected = true;
    out.basis = basisOf(asset);
    return out;
  };

  // Reserved interface slots for the next stages. They intentionally report
  // "not implemented" instead of inventing depth or prints.
  MD.getOrderBook = function (state, assetKey) {
    return {
      assetKey: typeof assetKey === 'string' ? assetKey : String(assetKey),
      available: false, reason: 'not-implemented', levels: 0, bids: [], asks: []
    };
  };

  MD.getTicks = function (state, assetKey) {
    return {
      assetKey: typeof assetKey === 'string' ? assetKey : String(assetKey),
      available: false, reason: 'not-implemented', ticks: []
    };
  };

  MD.capabilities = freezeTree({
    orderBook: false,
    ticks: false,
    periods: MD.PERIOD_IDS.slice(),
    window: {
      intradayTradingDays: INTRAODAY_DAYS,
      secondTailMinutes: TAIL_MINUTES,
      tradingDaysPerMonth: DAYS_PER_MONTH,
      sessionMinutes: SESSION_MINUTES,
      prologueMonths: PROLOGUE_MONTHS,
      prologueMonthIndex: PROLOGUE_MONTH_INDEX,
      prologueLabel: PROLOGUE_LABEL
    }
  });

  G.marketData = MD;
})(window.Game = window.Game || {});
