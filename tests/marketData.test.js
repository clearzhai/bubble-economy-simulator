'use strict';

/*
 * Fixed, read-only market data layer tests (js/marketFixedData.js +
 * js/marketData.js).
 *
 * Covers: static tables with no runtime random/clock source, empty state at
 * t = 0, every asset / period shape, OHLCV invariants, exact monthly anchor
 * agreement for all stocks, weekly = daily aggregation, intraday resampling
 * from the same minute source, index / land-index / parcel projections,
 * statistics, moving averages, determinism across rngState, purity and
 * memo-mutation safety, save round-trip and reserved order-book slots.
 *
 * Run: node --test tests/marketData.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

function loadGame() {
  const sandbox = { console };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const file of [
    'js/balance.js',
    'js/assets.js',
    'js/state.js',
    'js/simulate.js',
    'js/actions.js',
    'js/marketFixedData.js',
    'js/marketData.js'
  ]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox, { filename: file });
  }
  return sandbox.Game;
}

const Game = loadGame();
const M = Game.marketData;
const F = Game.marketFixedData;
const B = Game.balance;
const A = Game.actions;
const S = Game.state;

const STOCK_KEYS = B.stocks.map((s) => s.id);
const LAND_KEYS = B.landParcels.map((p) => p.id);
const ASSET_KEYS = ['index', 'land-index'].concat(STOCK_KEYS, LAND_KEYS);
const PERIODS = ['minute', '1s', '15m', '1h', '4h', '1d', '1w'];
const INTRADAY_PERIODS = ['minute', '1s', '15m', '1h', '4h'];

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function fresh() {
  return S.initState(B.defaultSeed);
}

function settle(state, months) {
  let current = state;
  for (let i = 0; i < months; i++) {
    const result = A.settleTurn(current);
    assert.equal(result.ok, true, result.msg);
    current = result.state;
  }
  return current;
}

function officialPrice(state, key) {
  if (key === 'index') return state.market.indexLevel;
  if (key === 'land-index') {
    let value = 10000;
    for (const row of state.history) value = Math.round(value * (10000 + row.g) / 10000);
    return value;
  }
  if (key.indexOf('S-') === 0) return state.stocks.find((s) => s.id === key).price;
  return state.land.parcels[key].marketValue;
}

const state0 = fresh();
const state1 = settle(fresh(), 1);
const state3 = settle(fresh(), 3);
const state6 = settle(fresh(), 6);

function assertCandle(bar, label) {
  for (const field of ['open', 'high', 'low', 'close']) {
    assert.ok(Number.isInteger(bar[field]), label + ' ' + field + ' is not an integer');
    assert.ok(bar[field] >= 1, label + ' ' + field + ' is below the minimum price');
  }
  assert.ok(bar.low <= Math.min(bar.open, bar.close), label + ' low above open/close');
  assert.ok(bar.high >= Math.max(bar.open, bar.close), label + ' high below open/close');
  assert.ok(bar.low <= bar.high, label + ' low above high');
  assert.ok(Number.isInteger(bar.volume) && bar.volume > 0, label + ' volume is not a positive integer');
  assert.ok(Number.isInteger(bar.turnover) && bar.turnover >= 0, label + ' turnover is not a non-negative integer');
}

function assertPoint(point, label) {
  for (const field of ['price', 'open', 'high', 'low']) {
    assert.ok(Number.isInteger(point[field]) && point[field] >= 1, label + ' ' + field + ' invalid');
  }
  assert.ok(point.low <= Math.min(point.open, point.price), label + ' low above open/price');
  assert.ok(point.high >= Math.max(point.open, point.price), label + ' high below open/price');
  assert.ok(Number.isFinite(point.avgPrice) && point.avgPrice > 0, label + ' avgPrice invalid');
  assert.ok(Number.isInteger(point.volume) && point.volume > 0, label + ' volume invalid');
  assert.ok(Number.isInteger(point.turnover) && point.turnover >= 0, label + ' turnover invalid');
}

function assertAscendingUnique(items, label) {
  for (let i = 1; i < items.length; i++) {
    assert.ok(items[i].time > items[i - 1].time, label + ' time not strictly ascending at ' + i);
  }
}

function aggregateChunks(bars, size, withTime) {
  const out = [];
  for (let start = 0; start + size <= bars.length; start += size) {
    const chunk = bars.slice(start, start + size);
    const high = Math.max.apply(null, chunk.map((b) => b.high));
    const low = Math.min.apply(null, chunk.map((b) => b.low));
    out.push({
      time: withTime ? chunk[0].time : undefined,
      open: chunk[0].open,
      high: high,
      low: low,
      close: chunk[chunk.length - 1].close,
      volume: chunk.reduce((s, b) => s + b.volume, 0),
      turnover: chunk.reduce((s, b) => s + b.turnover, 0)
    });
  }
  return out;
}

function aggregateByTime(bars, keyOf) {
  const map = new Map();
  for (const b of bars) {
    const key = keyOf(b);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(b);
  }
  const out = [];
  for (const [key, group] of map) {
    out.push({
      time: key,
      open: group[0].open,
      high: Math.max.apply(null, group.map((b) => b.high)),
      low: Math.min.apply(null, group.map((b) => b.low)),
      close: group[group.length - 1].close,
      volume: group.reduce((s, b) => s + b.volume, 0),
      turnover: group.reduce((s, b) => s + b.turnover, 0)
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Static tables & metadata
// ---------------------------------------------------------------------------

test('fixed tables are frozen and the layer has no runtime random, clock or DOM source', () => {
  const banned = [
    /Math\.random/,
    /Date\.now/,
    /new\s+Date\b/,
    /\bDate\s*\(/,
    /performance\.now/,
    /nextRandom/,
    /noiseBp/,
    /\bfetch\s*\(/,
    /XMLHttpRequest/,
    /document\./,
    /setTimeout/,
    /setInterval/,
    /requestAnimationFrame/
  ];
  for (const file of ['js/marketFixedData.js', 'js/marketData.js']) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    for (const pattern of banned) {
      assert.equal(pattern.test(source), false, file + ' matches forbidden source ' + pattern);
    }
  }

  assert.equal(Object.isFrozen(F), true);
  assert.equal(Object.isFrozen(F.profiles), true);
  assert.equal(Object.isFrozen(F.profiles['S-001']), true);
  assert.equal(Object.isFrozen(F.dailyShapes[0]), true);
  assert.equal(Object.isFrozen(F.intradayVolumeKnots), true);
  assert.equal(Object.isFrozen(F.secondVolumeCurve), true);
  assert.equal(Object.isFrozen(F.prologue), true);
  assert.equal(Object.isFrozen(F.prologue.returnsBp), true);
  assert.equal(F.prologue.months, 1);
  assert.equal(F.prologue.monthIndex, -1);
  assert.equal(F.prologue.label, '1984-12');
  for (const key of ASSET_KEYS) {
    assert.ok(Number.isInteger(F.prologue.returnsBp[key]), 'missing fixed prologue return for ' + key);
  }
  assert.ok(ASSET_KEYS.filter((key) => key.indexOf('S-') === 0)
    .some((key) => F.prologue.returnsBp[key] > 0), 'some stock prologue returns are positive');
  assert.ok(ASSET_KEYS.filter((key) => key.indexOf('S-') === 0)
    .some((key) => F.prologue.returnsBp[key] < 0), 'some stock prologue returns are negative');

  const profileKeys = Object.keys(F.profiles).sort();
  assert.equal(profileKeys.length, 22);
  for (const key of ASSET_KEYS) {
    const p = F.profiles[key];
    assert.ok(p, 'missing profile ' + key);
    assert.ok(Number.isInteger(p.baseVolume) && p.baseVolume > 0, key + ' baseVolume');
    assert.ok(Number.isInteger(p.shapeSeed), key + ' shapeSeed');
  }
  assert.equal(F.session.minutes, 480);
  assert.equal(F.tradingDaysPerMonth, 20);
  assert.equal(F.maPeriods.length, 3);
  // Static shape tables must never be silently changed by the runtime.
  const base = F.profiles['S-001'].baseVolume;
  assert.throws(() => { F.profiles['S-001'].baseVolume = 1; });
  assert.equal(F.profiles['S-001'].baseVolume, base);
});

test('period metadata lists the seven required periods and assets expose stable metadata', () => {
  assert.deepEqual(Array.from(M.PERIOD_IDS), PERIODS);
  assert.deepEqual(Array.from(M.PERIODS, (p) => p.label), ['分时', '1秒', '15分钟', '1小时', '4小时', '1天', '1周']);
  assert.deepEqual(Array.from(M.PERIODS, (p) => p.kind), ['intraday', 'candle', 'candle', 'candle', 'candle', 'candle', 'candle']);
  assert.ok(Object.isFrozen(M.PERIOD_IDS));
  assert.ok(Object.isFrozen(M.PERIODS[0]));

  const assets = plain(M.getAssets(state0));
  assert.equal(assets.length, 22);
  assert.deepEqual(assets.map((a) => a.key), ASSET_KEYS);
  assert.equal(assets[0].name, '股票综合指数');
  assert.equal(assets[0].kind, 'stockIndex');
  assert.equal(assets[1].name, '地价指数');
  assert.equal(assets[1].kind, 'landIndex');
  const s1 = assets.find((a) => a.key === 'S-001');
  assert.equal(s1.ticker, 'A');
  assert.equal(s1.name, '大和商社');
  assert.equal(s1.kind, 'stock');
  assert.equal(s1.group, 'stocks');
  const l5 = assets.find((a) => a.key === 'L-005');
  assert.equal(l5.kind, 'land');
  assert.equal(l5.name, '新宿站前综合地块');
  assert.equal(l5.unit, '万元');

  assets[0].name = 'mutated';
  assert.equal(M.getAssets(state0)[0].name, '股票综合指数');
  assert.equal(M.getAsset(state0, 'S-999'), null);
  assert.equal(M.getAsset(state0, 'S-001').name, '大和商社');
  assert.equal(M.getAsset(state0, null), null);
});

// ---------------------------------------------------------------------------
// Empty state & invalid input handling
// ---------------------------------------------------------------------------

test('t = 0 exposes the fixed 1984-12 prologue for every asset and period without touching state.history', () => {
  const before = JSON.stringify(state0);
  const counts = { minute: 480, '1s': 300, '15m': 640, '1h': 160, '4h': 40, '1d': 20, '1w': 4 };
  const r2 = (x) => Math.round(x * 100) / 100;
  assert.equal(state0.history.length, 0, 'the engine history is still empty at t=0');
  for (const key of ASSET_KEYS) {
    assert.deepEqual(Array.from(M.availablePeriods(state0, key)), PERIODS, key + ' periods at t=0');
    const pro = M.getPrologue(state0, key);
    assert.equal(pro.available, true, key + ' prologue');
    assert.equal(pro.label, '1984-12');
    assert.equal(pro.monthIndex, -1);
    assert.equal(pro.projected, true);
    assert.equal(pro.settled, false);
    assert.equal(pro.close, officialPrice(state0, key), key + ' prologue closes at the official opening price');
    assert.equal(pro.open, Math.max(1, Math.round(pro.close * 10000 / (10000 + pro.returnBp))), key + ' prologue open rule');
    assert.equal(pro.changeBp, Math.round((pro.close - pro.open) * 10000 / pro.open), key + ' prologue change');
    assert.ok(Number.isInteger(pro.open) && pro.open >= 1 && Number.isInteger(pro.close));
    assert.equal(pro.firstDate, '1984-12-03');
    assert.equal(pro.lastDate, '1984-12-28');
    assert.equal(pro.tradingDays, 20);
    assert.equal(pro.prologueMonths, 1);
    assert.equal(pro.settledMonths, 0);
    const proDaily = M.getSeries(state0, key, '1d').bars;
    const lastPrologueDay = proDaily[19];

    for (const period of PERIODS) {
      const series = M.getSeries(state0, key, period);
      assert.equal(series.available, true, key + ' ' + period + ' reason=' + series.reason);
      assert.equal(series.count, counts[period], key + ' ' + period + ' prologue-month count');
      assert.equal(series.projected, true);
      assert.equal(series.prologueMonths, 1);
      assert.equal(series.prologueLabel, '1984-12');
      assert.equal(series.settledMonths, 0);
      assert.equal(series.includesPrologue, true, key + ' ' + period + ' includes the prologue');
      assert.equal(series.basis.prologue, 'fixed-opening-projection');
      assert.equal(series.basis.prologueMonth, '1984-12');
      const isIntraday = period === 'minute';
      const items = isIntraday ? series.points : series.bars;
      assert.equal(items.length, series.count);
      for (let i = 0; i < items.length; i++) {
        if (period === '1d' || period === '1w') {
          assert.match(String(items[i].time), /^\d{4}-\d{2}-\d{2}$/);
        } else {
          assert.ok(Number.isInteger(items[i].time) && items[i].time > 0);
        }
        if (isIntraday) assertPoint(items[i], key + ' minute[' + i + ']');
        else assertCandle(items[i], key + ' ' + period + '[' + i + ']');
      }
      assertAscendingUnique(items, key + ' ' + period);
      const last = items[items.length - 1];
      assert.equal(isIntraday ? last.price : last.close, pro.close, key + ' ' + period + ' ends at the opening price');
      if (period === '1d') {
        assert.equal(items[0].time, '1984-12-03');
        assert.equal(items[19].time, '1984-12-28');
        assert.equal(items[0].open, pro.open);
        assert.equal(Math.max.apply(null, items.map((b) => b.high)), pro.high, key + ' prologue daily high');
        assert.equal(Math.min.apply(null, items.map((b) => b.low)), pro.low, key + ' prologue daily low');
        for (let d = 1; d < 20; d++) assert.equal(items[d].open, items[d - 1].close, key + ' continuous prologue days');
      } else if (period === '1w') {
        assert.equal(items[0].open, pro.open, key + ' weekly opens at the prologue open');
        assert.equal(Math.max.apply(null, items.map((b) => b.high)), pro.high, key + ' prologue weekly high');
        assert.equal(Math.min.apply(null, items.map((b) => b.low)), pro.low, key + ' prologue weekly low');
      } else if (period === '1s') {
        assert.equal(items.length, 300);
        assert.ok(Math.max.apply(null, items.map((b) => b.high)) <= lastPrologueDay.high);
        assert.ok(Math.min.apply(null, items.map((b) => b.low)) >= lastPrologueDay.low);
      } else if (isIntraday) {
        assert.equal(items[0].open, lastPrologueDay.open, key + ' minute opens at the last prologue day open');
        assert.equal(Math.max.apply(null, items.map((p) => p.high)), lastPrologueDay.high, key + ' last prologue day minute high');
        assert.equal(Math.min.apply(null, items.map((p) => p.low)), lastPrologueDay.low, key + ' last prologue day minute low');
      } else {
        assert.equal(items[0].open, pro.open, key + ' ' + period + ' opens at the prologue open');
        assert.equal(Math.max.apply(null, items.map((b) => b.high)), pro.high, key + ' ' + period + ' high');
        assert.equal(Math.min.apply(null, items.map((b) => b.low)), pro.low, key + ' ' + period + ' low');
      }
    }

    // t = 0 statistics are fully computable from the prologue month.
    const daily = M.getSeries(state0, key, '1d').bars;
    const stats = M.getStats(state0, key, '1d');
    assert.equal(stats.available, true, key + ' stats at t=0');
    assert.equal(stats.current, officialPrice(state0, key));
    assert.equal(stats.previousClose, daily[18].close);
    assert.equal(stats.change, stats.current - stats.previousClose);
    assert.equal(stats.changePct, r2(stats.change / stats.previousClose * 100));
    assert.equal(stats.periodOpen, daily[0].open);
    assert.equal(stats.periodHigh, pro.high);
    assert.equal(stats.periodLow, pro.low);
    assert.equal(stats.periodChange, pro.close - pro.open);
    assert.equal(stats.periodChangePct, r2((pro.close - pro.open) / pro.open * 100));
    assert.equal(stats.volume, daily.reduce((s, b) => s + b.volume, 0));
    assert.equal(stats.turnover, daily.reduce((s, b) => s + b.turnover, 0));
    assert.equal(stats.amplitudePct, r2((pro.high - pro.low) / stats.previousClose * 100));
    assert.equal(stats.barCount, 20);
    assert.equal(stats.firstTime, '1984-12-03');
    assert.equal(stats.lastTime, '1984-12-28');
    assert.equal(stats.lastBarClose, pro.close);
    assert.equal(stats.monthHigh, pro.high);
    assert.equal(stats.monthLow, pro.low);
    assert.equal(stats.monthVolume, stats.volume);
    assert.equal(stats.monthTurnover, stats.turnover);
    assert.equal(stats.settledMonths, 0);
    assert.equal(stats.includesPrologue, true);
    for (const field of ['current', 'previousClose', 'change', 'changePct', 'periodOpen', 'periodHigh',
      'periodLow', 'periodChange', 'periodChangePct', 'volume', 'turnover', 'amplitudePct']) {
      assert.notEqual(stats[field], null, key + ' stats.' + field + ' at t=0');
    }

    // t = 0 indicators are usable: ma7 warms up inside the 20-day prologue,
    // ma25 / ma99 stay null (never NaN) because there are only 20 bars.
    const ind = M.getIndicators(state0, key, '1d');
    assert.equal(ind.available, true);
    assert.equal(ind.count, 20);
    assert.equal(ind.ma.ma7.length, 20);
    assert.equal(ind.ma.ma7[5], null);
    assert.ok(ind.ma.ma7[6] && Number.isFinite(ind.ma.ma7[6].value));
    assert.equal(ind.ma.ma25.every((v) => v === null), true);
    assert.equal(ind.ma.ma99.every((v) => v === null), true);
    assert.equal(JSON.stringify(ind).indexOf('NaN'), -1);
  }
  // Fixed directions are deliberately mixed across stocks (and parcels).
  const stockChanges = STOCK_KEYS.map((key) => M.getPrologue(state0, key).changeBp);
  assert.ok(stockChanges.some((v) => v > 0), 'some stocks rise in the prologue');
  assert.ok(stockChanges.some((v) => v < 0), 'some stocks fall in the prologue');
  const parcelChanges = LAND_KEYS.map((key) => M.getPrologue(state0, key).changeBp);
  assert.ok(parcelChanges.some((v) => v > 0));
  assert.ok(parcelChanges.some((v) => v < 0));
  // Intraday MAs also work at t = 0 (more bars than a day): 4h=40, 15m=640.
  const m4 = M.getIndicators(state0, 'S-001', '4h');
  assert.equal(m4.count, 40);
  assert.equal(m4.ma.ma99.every((v) => v === null), true);
  assert.equal(m4.ma.ma25[23], null);
  assert.ok(m4.ma.ma25[24] && Number.isFinite(m4.ma.ma25[24].value));
  const m15 = M.getIndicators(state0, 'S-001', '15m');
  assert.equal(m15.count, 640);
  assert.equal(m15.ma.ma99[97], null);
  assert.ok(m15.ma.ma99[98] && Number.isFinite(m15.ma.ma99[98].value));

  assert.equal(state0.history.length, 0);
  assert.equal(JSON.stringify(state0), before, 't=0 queries must not mutate state');
  assert.equal(M.getStats(state0, 'S-001', '1d').current, 60);
  assert.equal(M.getStats(state0, 'index', '1d').current, 10000);
  assert.equal(M.getStats(state0, 'land-index', '1d').current, 10000);
  assert.equal(JSON.stringify(state0.history), '[]');
});

test('unknown assets, unknown periods and invalid states get clean unavailable envelopes', () => {
  const cases = [
    [state3, 'S-999', '1d', 'unknown-asset'],
    [state3, 'nope', '1d', 'unknown-asset'],
    [state3, 'S-001', '2w', 'unknown-period'],
    [state3, 'S-001', 'day', 'unknown-period'],
    [null, 'S-001', '1d', 'invalid-state'],
    [{}, 'S-001', '1d', 'invalid-state'],
    [state3, null, undefined, 'unknown-asset']
  ];
  for (const [state, key, period, reason] of cases) {
    const series = M.getSeries(state, key, period);
    assert.equal(series.available, false);
    assert.equal(series.reason, reason);
    assert.equal(series.count, 0);
    assert.equal(series.bars.length, 0);
    assert.equal(series.points.length, 0);
  }
  assert.equal(M.getStats(state3, 'S-999', '1d').reason, 'unknown-asset');
  assert.equal(M.getStats(state3, 'S-001', '2w').reason, 'unknown-period');
  assert.equal(M.getStats(state3, 'S-001', '2w').available, false);
  // The current official price is still readable for a known asset even when
  // the requested period is unknown; every series-derived field stays null.
  assert.equal(M.getStats(state3, 'S-001', '2w').current, officialPrice(state3, 'S-001'));
  assert.equal(M.getStats(state3, 'S-001', '2w').previousClose, null);
  assert.equal(M.getIndicators(state3, 'S-999', '1d').ma.ma7.length, 0);
  assert.equal(M.getIndicators(state3, 'S-001', '2w').available, false);
  assert.deepEqual(Array.from(M.availablePeriods(state3, 'S-999')), []);
  assert.deepEqual(Array.from(M.availablePeriods(null, 'S-001')), []);
  assert.equal(M.getIntraday(state3, 'S-999').available, false);
  assert.equal(M.getCandles(state3, 'S-001', '1d').available, true);
});

// ---------------------------------------------------------------------------
// Full sweep after settlement
// ---------------------------------------------------------------------------

test('after settlement every asset and period yields valid, ascending, positive data ending at the official price', () => {
  const st = state3;
  // state3 = 3 settled months + the fixed prologue month = 80 trading days.
  const expectedCounts = { minute: 480, '1s': 300, '15m': 2560, '1h': 640, '4h': 160, '1d': 80 };
  const priceBasis = {
    index: 'settled-month-close',
    'land-index': 'derived-from-g'
  };
  const before = JSON.stringify(st);
  for (const key of ASSET_KEYS) {
    assert.deepEqual(Array.from(M.availablePeriods(st, key)), PERIODS, key + ' available periods');
    for (const period of PERIODS) {
      const series = M.getSeries(st, key, period);
      assert.equal(series.available, true, key + ' ' + period + ' reason=' + series.reason);
      assert.equal(series.projected, true);
      assert.equal(series.prologueMonths, 1);
      assert.equal(series.prologueLabel, '1984-12');
      assert.equal(series.settledMonths, 3, key + ' ' + period + ' settled months');
      const expectPrologueInWindow = period === '1d' || period === '1w'
        || period === '15m' || period === '1h' || period === '4h';
      assert.equal(series.includesPrologue, expectPrologueInWindow, key + ' ' + period + ' includesPrologue');
      if (period === '1w') {
        assert.ok(series.count > 0, key + ' weekly empty');
      } else {
        assert.equal(series.count, expectedCounts[period], key + ' ' + period + ' count');
      }
      assert.equal(series.bars.length + series.points.length, series.count);
      const isIntraday = period === 'minute';
      assert.equal(series.kind, isIntraday ? 'intraday' : 'candle');
      const items = isIntraday ? series.points : series.bars;
      assert.equal(items.length, series.count);
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (period === '1d' || period === '1w') {
          assert.match(String(item.time), /^\d{4}-\d{2}-\d{2}$/, key + ' ' + period + ' date format');
        } else {
          assert.ok(Number.isInteger(item.time) && item.time > 0, key + ' ' + period + ' unix time');
        }
        if (isIntraday) assertPoint(item, key + ' minute[' + i + ']');
        else assertCandle(item, key + ' ' + period + '[' + i + ']');
      }
      assertAscendingUnique(items, key + ' ' + period);
      const last = items[items.length - 1];
      const lastClose = isIntraday ? last.price : last.close;
      assert.equal(lastClose, officialPrice(st, key), key + ' ' + period + ' must end at the official price');

      // The basis label tells the UI exactly how the price anchor was made.
      const expectedBasis = key === 'index' ? priceBasis.index
        : key === 'land-index' ? priceBasis['land-index']
          : key.indexOf('S-') === 0 ? 'settled-month-ohlc'
            : 'projected-from-current-and-g';
      assert.equal(series.basis.monthlyPrice, expectedBasis, key + ' basis');
      assert.equal(series.basis.volume, 'fixed-projection');
      assert.equal(series.basis.prologue, 'fixed-opening-projection');
      assert.equal(series.basis.prologueMonth, '1984-12');
    }
    assert.equal(M.getStats(st, key, '1d').current, officialPrice(st, key), key + ' stats current');
  }
  assert.equal(JSON.stringify(st), before, 'the sweep must not mutate state');
});

// ---------------------------------------------------------------------------
// Monthly anchor agreement and weekly aggregation
// ---------------------------------------------------------------------------

test('for every stock, daily bars aggregate exactly to each settled monthly candle', () => {
  const st = state6;
  const months = st.history.length;
  for (const key of STOCK_KEYS) {
    const daily = M.getSeries(st, key, '1d').bars;
    // 20 fixed prologue days first, then 20 settled trading days per month.
    assert.equal(daily.length, (months + 1) * 20, key + ' daily count');
    const prologueLast = daily[19];
    assert.equal(prologueLast.time, '1984-12-28');
    assert.equal(daily[20].open, prologueLast.close, key + ' prologue must connect to the first settled month');
    assert.equal(prologueLast.close, st.history[0].stockCandles[key].open, key + ' prologue closes at the t=0 official opening price');
    for (let m = 0; m < months; m++) {
      const row = st.history[m];
      const candle = row.stockCandles[key];
      // Skip the 20-day prologue block when locating settled month m.
      const bars = daily.slice((m + 1) * 20, (m + 2) * 20);
      const high = Math.max.apply(null, bars.map((b) => b.high));
      const low = Math.min.apply(null, bars.map((b) => b.low));
      assert.equal(bars[0].open, candle.open, key + ' month ' + m + ' first open');
      assert.equal(bars[19].close, candle.close, key + ' month ' + m + ' last close');
      assert.equal(high, candle.high, key + ' month ' + m + ' monthly high');
      assert.equal(low, candle.low, key + ' month ' + m + ' monthly low');
      assert.equal(candle.close, row.stockPrices[key], key + ' month ' + m + ' official close');
      for (let d = 1; d < 20; d++) {
        assert.equal(bars[d].open, bars[d - 1].close, key + ' continuous open at month ' + m + ' day ' + d);
      }
      assert.ok(bars.reduce((s, b) => s + b.volume, 0) > 0);
      assert.ok(bars.reduce((s, b) => s + b.turnover, 0) > 0);
    }
    // Every daily open / close belongs to its day's high-low range.
    for (const bar of daily) assertCandle(bar, key + ' daily');
  }
});

test('weekly candles are the Monday-grouped aggregation of the daily candles', () => {
  const st = state6;
  for (const key of ['S-008', 'index', 'land-index']) {
    const daily = M.getSeries(st, key, '1d').bars;
    const groups = [];
    let current = null;
    for (const bar of daily) {
      const date = new Date(bar.time + 'T00:00:00Z');
      const monday = new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * 86400000)
        .toISOString().slice(0, 10);
      if (!current || current.time !== monday) {
        current = { time: monday, bars: [] };
        groups.push(current);
      }
      current.bars.push(bar);
    }
    const weekly = M.getSeries(st, key, '1w').bars;
    assert.equal(weekly.length, groups.length, key + ' weekly count');
    for (let i = 0; i < groups.length; i++) {
      const bars = groups[i].bars;
      const expected = {
        time: groups[i].time,
        open: bars[0].open,
        high: Math.max.apply(null, bars.map((b) => b.high)),
        low: Math.min.apply(null, bars.map((b) => b.low)),
        close: bars[bars.length - 1].close,
        volume: bars.reduce((s, b) => s + b.volume, 0),
        turnover: bars.reduce((s, b) => s + b.turnover, 0)
      };
      assert.deepEqual(plain(weekly[i]), expected, key + ' weekly bar ' + i);
      assertCandle(weekly[i], key + ' weekly ' + i);
    }
    assertAscendingUnique(weekly, key + ' weekly');
  }
});

// ---------------------------------------------------------------------------
// Intraday source consistency
// ---------------------------------------------------------------------------

test('15m, 1h and 4h bars resample the same minute source into day bars without drift', () => {
  const st = state3;
  for (const key of ['S-002', 'index']) {
    const daily = M.getSeries(st, key, '1d').bars;
    const last120 = daily.slice(-120);
    const s15 = M.getSeries(st, key, '15m').bars;
    const s1h = M.getSeries(st, key, '1h').bars;
    const s4h = M.getSeries(st, key, '4h').bars;
    const points = M.getSeries(st, key, 'minute').points;

    assert.equal(s15.length % 32, 0);
    for (const bar of s15) assert.ok(new Date(bar.time * 1000).getUTCHours() >= 9);

    // 15m -> 1h (4 bars), 1h -> 4h (4 bars), 4h -> day (2 bars).
    const a1h = aggregateChunks(s15, 4, true);
    assert.equal(a1h.length, s1h.length, key + ' 1h count');
    a1h.forEach((bar, i) => assert.deepEqual(plain(bar), plain(s1h[i]), key + ' 15m->1h ' + i));
    const a4h = aggregateChunks(s1h, 4, true);
    assert.equal(a4h.length, s4h.length, key + ' 4h count');
    a4h.forEach((bar, i) => assert.deepEqual(plain(bar), plain(s4h[i]), key + ' 1h->4h ' + i));
    const aDay = aggregateChunks(s4h, 2, true);
    assert.equal(aDay.length, last120.length, key + ' day count');
    aDay.forEach((bar, i) => {
      assert.deepEqual(
        { open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume, turnover: bar.turnover },
        { open: last120[i].open, high: last120[i].high, low: last120[i].low, close: last120[i].close, volume: last120[i].volume, turnover: last120[i].turnover },
        key + ' 4h->day ' + i
      );
    });

    // The 480 intraday points aggregate exactly to the latest daily bar.
    const lastDay = daily[daily.length - 1];
    const summed = {
      open: points[0].open,
      high: Math.max.apply(null, points.map((p) => p.high)),
      low: Math.min.apply(null, points.map((p) => p.low)),
      close: points[points.length - 1].price,
      volume: points.reduce((s, p) => s + p.volume, 0),
      turnover: points.reduce((s, p) => s + p.turnover, 0)
    };
    assert.deepEqual(summed, {
      open: lastDay.open, high: lastDay.high, low: lastDay.low, close: lastDay.close,
      volume: lastDay.volume, turnover: lastDay.turnover
    }, key + ' minute->day');
    // Minute turnover leaf is round(volume * close).
    for (const p of points) assert.equal(p.turnover, p.volume * p.price, key + ' minute turnover leaf');
    // Average price is the cumulative VWAP of the returned minutes (2 dp).
    let cumV = 0;
    let cumT = 0;
    for (const p of points) {
      cumV += p.volume;
      cumT += p.turnover;
      assert.equal(p.avgPrice, Math.round(cumT / cumV * 100) / 100, key + ' avgPrice');
    }
  }
});

test('1s candles cover the last five minutes and aggregate exactly to those minute bars', () => {
  const st = state3;
  for (const key of ['S-001', 'land-index']) {
    const seconds = M.getSeries(st, key, '1s').bars;
    const points = M.getSeries(st, key, 'minute').points;
    const daily = M.getSeries(st, key, '1d').bars;
    assert.equal(seconds.length, 300);
    const tail = points.slice(-5);
    for (let i = 1; i < seconds.length; i++) assert.equal(seconds[i].time, seconds[i - 1].time + 1);
    assert.equal(seconds[0].time, tail[0].time);
    assert.equal(seconds[seconds.length - 1].time, tail[tail.length - 1].time + 59);
    assert.equal(seconds[seconds.length - 1].close, daily[daily.length - 1].close);

    const minutes = aggregateByTime(seconds, (b) => Math.floor(b.time / 60) * 60);
    assert.equal(minutes.length, 5);
    for (let i = 0; i < 5; i++) {
      const expected = {
        time: tail[i].time, open: tail[i].open, high: tail[i].high, low: tail[i].low,
        close: tail[i].price, volume: tail[i].volume, turnover: tail[i].turnover
      };
      assert.deepEqual(plain(minutes[i]), expected, key + ' 1s->minute ' + i);
    }
    for (const bar of seconds) assertCandle(bar, key + ' 1s');
    assertAscendingUnique(seconds, key + ' 1s');
  }
});

test('intraday windows cap at 120 trading days while daily and weekly keep the prologue plus all settled months', () => {
  const st = settle(fresh(), 7);
  const daily = M.getSeries(st, 'S-006', '1d');
  assert.equal(daily.count, 160, '20 prologue days + 7 settled months x 20 days');
  assert.equal(daily.includesPrologue, true);
  assert.equal(daily.settledMonths, 7);
  for (const period of ['15m', '1h', '4h']) {
    const s = M.getSeries(st, 'S-006', period);
    assert.equal(s.count, 120 * ({ '15m': 32, '1h': 8, '4h': 2 })[period], period + ' capped at 120 trading days');
    // 160 total days > 120: the window is the last six settled months and no
    // longer reaches back into the prologue.
    assert.equal(s.includesPrologue, false, period + ' window no longer includes the prologue');
    assert.equal(s.settledMonths, 7);
  }
  assert.equal(M.getSeries(st, 'S-006', 'minute').count, 480);
  assert.equal(M.getSeries(st, 'S-006', 'minute').includesPrologue, false);
  assert.equal(M.getSeries(st, 'S-006', 'minute').settledMonths, 7);
  assert.equal(M.getSeries(st, 'S-006', '1s').count, 300);
  assert.equal(M.getSeries(st, 'S-006', '1s').includesPrologue, false);
  const weekly = M.getSeries(st, 'S-006', '1w');
  assert.ok(weekly.count >= 30 && weekly.count <= 36, 'weekly count ' + weekly.count);
  assert.equal(weekly.includesPrologue, true);

  // Boundary: at t = 3 (80 total days) the intraday window still starts at the
  // prologue; at t = 6 (140 total days) it contains only settled months.
  const early = M.getSeries(state3, 'S-006', '15m');
  assert.equal(early.count, 80 * 32);
  assert.equal(early.includesPrologue, true);
  const late = M.getSeries(state6, 'S-006', '15m');
  assert.equal(late.count, 120 * 32);
  assert.equal(late.includesPrologue, false);
  // The daily series always keeps the 20 prologue days in front.
  assert.equal(M.getSeries(state6, 'S-006', '1d').count, 140);
  assert.equal(M.getSeries(state6, 'S-006', '1d').includesPrologue, true);
});

test('after the first settlement the fixed prologue stays in front and connects continuously to the real month', () => {
  const before0 = JSON.stringify(state0);
  for (const key of ['index', 'S-003', 'land-index', 'L-001']) {
    const before = M.getSeries(state0, key, '1d').bars;
    const after = M.getSeries(state1, key, '1d').bars;
    assert.equal(before.length, 20, key + ' t=0 daily bars');
    assert.equal(after.length, 40, key + ' t=1 daily bars');
    // The 20 prologue days are identical before and after the first real month.
    for (let i = 0; i < 20; i++) {
      assert.equal(JSON.stringify(after[i]), JSON.stringify(before[i]), key + ' prologue day ' + i + ' must stay fixed');
    }
    assert.equal(after[19].close, after[20].open, key + ' prologue -> first settled month must be continuous');
    assert.equal(after[19].close, officialPrice(state0, key), key + ' prologue close = t=0 official opening price');
    assert.equal(after[19].time, '1984-12-28');
    assert.equal(after[20].time, '1985-01-01');
    const s1 = M.getSeries(state1, key, '1d');
    assert.equal(s1.available, true);
    assert.equal(s1.projected, true);
    assert.equal(s1.prologueMonths, 1);
    assert.equal(s1.settledMonths, 1);
    assert.equal(s1.includesPrologue, true);
    // The prologue itself is the same fixed opening context at t=1.
    const p0 = M.getPrologue(state0, key);
    const p1 = M.getPrologue(state1, key);
    for (const field of ['open', 'high', 'low', 'close', 'changeBp', 'returnBp', 'firstDate', 'lastDate']) {
      assert.equal(p1[field], p0[field], key + ' getPrologue.' + field + ' must not change after settlement');
    }
    assert.equal(p0.settledMonths, 0);
    assert.equal(p1.settledMonths, 1);
    // Real monthly closes are never overwritten by the prologue.
    assert.equal(after[39].close, officialPrice(state1, key), key + ' last bar is the real current price');
    if (key.indexOf('S-') === 0) {
      const candle = state1.history[0].stockCandles[key];
      const monthBars = after.slice(20, 40);
      assert.equal(after[39].close, candle.close);
      assert.equal(after[20].open, candle.open);
      assert.equal(Math.max.apply(null, monthBars.map((b) => b.high)), candle.high);
      assert.equal(Math.min.apply(null, monthBars.map((b) => b.low)), candle.low);
    }
    // Intraday: at t=1 the 15m/1h/4h window still includes the prologue (40
    // days <= 120), but minute/1s already show the latest settled session.
    const s15 = M.getSeries(state1, key, '15m');
    assert.equal(s15.count, 40 * 32);
    assert.equal(s15.includesPrologue, true);
    assert.deepEqual(plain(s15.bars.slice(0, 32)), plain(M.getSeries(state0, key, '15m').bars.slice(0, 32)),
      key + ' prologue 15m bars must stay fixed');
    const minute = M.getSeries(state1, key, 'minute');
    assert.equal(minute.count, 480);
    assert.equal(minute.includesPrologue, false);
    assert.equal(minute.settledMonths, 1);
    assert.equal(minute.points.slice(-1)[0].price, officialPrice(state1, key));
    const second = M.getSeries(state1, key, '1s');
    assert.equal(second.count, 300);
    assert.equal(second.includesPrologue, false);
    assert.equal(second.bars.slice(-1)[0].close, officialPrice(state1, key));
  }
  assert.equal(JSON.stringify(state0), before0, 'state0 must stay untouched');
  assert.equal(state0.history.length, 0);

  // Lightweight monthly summary used by the overview: prologue bar + real bar.
  const monthly0 = M.getMonthly(state0, 'S-003');
  assert.equal(monthly0.available, true);
  assert.equal(monthly0.settledMonths, 0);
  assert.equal(monthly0.count, 1);
  assert.equal(monthly0.bars.length, 1);
  assert.equal(monthly0.bars[0].prologue, true);
  assert.equal(monthly0.bars[0].settled, false);
  assert.equal(monthly0.bars[0].time, '1984-12-28');
  assert.equal(monthly0.bars[0].close, officialPrice(state0, 'S-003'));
  assert.equal(monthly0.prologue.close, officialPrice(state0, 'S-003'));
  const monthly1 = M.getMonthly(state1, 'S-003');
  assert.equal(monthly1.count, 2);
  assert.equal(monthly1.settledMonths, 1);
  assert.equal(monthly1.bars[0].prologue, true);
  assert.equal(monthly1.bars[1].prologue, false);
  assert.equal(monthly1.bars[1].settled, true);
  assert.equal(monthly1.bars[1].time, state1.history[0].time);
  assert.equal(monthly1.bars[1].close, state1.history[0].stockCandles['S-003'].close);
  assert.equal(monthly1.prologue.close, monthly0.prologue.close);
  // Monthly summary of a parcel: prologue plus projected months ending at marketValue.
  const parcelMonthly = M.getMonthly(state1, 'L-001');
  assert.equal(parcelMonthly.count, 2);
  assert.equal(parcelMonthly.bars[0].prologue, true);
  assert.equal(parcelMonthly.bars[1].close, state1.land.parcels['L-001'].marketValue);
  assert.equal(parcelMonthly.prologue.close, 900);
  const monthlyBad = M.getMonthly(state0, 'S-999');
  assert.equal(monthlyBad.available, false);
  assert.equal(monthlyBad.reason, 'unknown-asset');
  assert.equal(monthlyBad.bars.length, 0);
  assert.equal(M.getPrologue(state0, 'S-999').reason, 'unknown-asset');
  assert.equal(M.getPrologue(null, 'S-001').reason, 'invalid-state');

  // t=0 results are independent of the engine RNG state, too.
  const other = JSON.parse(JSON.stringify(state0));
  other.rngState = (other.rngState + 0x85EBCA6B) >>> 0;
  other.rngSeed = (other.rngSeed + 13579) >>> 0;
  for (const key of ['index', 'S-003', 'L-005']) {
    for (const period of PERIODS) {
      assert.equal(JSON.stringify(M.getSeries(other, key, period)),
        JSON.stringify(M.getSeries(state0, key, period)), 't=0 ' + key + ' ' + period + ' must not depend on rngState');
    }
  }
});

// ---------------------------------------------------------------------------
// Index / land-index / parcel honesty
// ---------------------------------------------------------------------------

test('index and land-index monthly anchors are derived by fixed rules; parcels are projections from the current market value', () => {
  const st = state6;
  const months = st.history.length;

  // Stock index: only the close is settled; open = previous close, wick fixed.
  {
    const daily = M.getSeries(st, 'index', '1d').bars;
    const wick = F.profiles.index.monthWickBp;
    let prev = B.start.indexLevel;
    for (let m = 0; m < months; m++) {
      // days 0..19 are the fixed prologue; settled months follow.
      const bars = daily.slice((m + 1) * 20, (m + 2) * 20);
      const close = st.history[m].indexLevel;
      const top = Math.max(prev, close);
      const bot = Math.min(prev, close);
      const high = Math.max(top, Math.round(top * (10000 + wick) / 10000));
      const low = Math.max(1, Math.min(bot, Math.round(bot * (10000 - wick) / 10000)));
      assert.equal(bars[0].open, prev, 'index month ' + m + ' open');
      assert.equal(bars[19].close, close, 'index month ' + m + ' close');
      assert.equal(Math.max.apply(null, bars.map((b) => b.high)), high, 'index month ' + m + ' high');
      assert.equal(Math.min.apply(null, bars.map((b) => b.low)), low, 'index month ' + m + ' low');
      prev = close;
    }
    assert.equal(M.getSeries(st, 'index', '1d').basis.monthlyPrice, 'settled-month-close');
  }

  // Land index: forward chain from 10000 with each settled g.
  {
    const daily = M.getSeries(st, 'land-index', '1d').bars;
    const wick = F.profiles['land-index'].monthWickBp;
    let prev = 10000;
    for (let m = 0; m < months; m++) {
      // days 0..19 are the fixed prologue; settled months follow.
      const bars = daily.slice((m + 1) * 20, (m + 2) * 20);
      const close = Math.round(prev * (10000 + st.history[m].g) / 10000);
      const top = Math.max(prev, close);
      const bot = Math.min(prev, close);
      const high = Math.max(top, Math.round(top * (10000 + wick) / 10000));
      const low = Math.max(1, Math.min(bot, Math.round(bot * (10000 - wick) / 10000)));
      assert.equal(bars[0].open, prev, 'land-index month ' + m + ' open');
      assert.equal(bars[19].close, close, 'land-index month ' + m + ' close');
      assert.equal(Math.max.apply(null, bars.map((b) => b.high)), high, 'land-index month ' + m + ' high');
      assert.equal(Math.min.apply(null, bars.map((b) => b.low)), low, 'land-index month ' + m + ' low');
      prev = close;
    }
    assert.equal(prev, officialPrice(st, 'land-index'));
    assert.equal(M.getSeries(st, 'land-index', '1d').basis.monthlyPrice, 'derived-from-g');
  }

  // Parcels: every settled g chain without appraisal overrides starts at the
  // initialValue exactly; the projection always ends at the official value.
  {
    const daily = M.getSeries(st, 'L-001', '1d').bars;
    assert.equal(daily.length, (months + 1) * 20);
    // No appraisal override: the prologue ends at initialValue and the first
    // settled month opens exactly there (continuous timeline).
    assert.equal(daily[19].close, B.landParcels[0].initialValue);
    assert.equal(daily[20].open, B.landParcels[0].initialValue);
    assert.ok(daily[0].open < daily[19].close, 'L-001 prologue trends up to its initialValue');
    assert.equal(daily[daily.length - 1].close, st.land.parcels['L-001'].marketValue);
    const parcelSeries = M.getSeries(st, 'L-001', '1d');
    assert.equal(parcelSeries.basis.monthlyPrice, 'projected-from-current-and-g');

    // Simulate an appraisal override on a throw-away copy: the projected chain
    // must follow the new current value backwards and end on it.
    const overridden = JSON.parse(JSON.stringify(st));
    overridden.land.parcels['L-003'].marketValue = 1500;
    const projected = M.getSeries(overridden, 'L-003', '1d').bars;
    assert.equal(projected[projected.length - 1].close, 1500);
    assert.equal(projected.length, (months + 1) * 20);
    // The prologue close follows the back-derived opening so the chain stays
    // continuous, but it is no longer the untouched initialValue.
    assert.notEqual(projected[19].close, B.landParcels[2].initialValue);
    assert.equal(projected[20].open, projected[19].close);
    assert.notEqual(projected[0].open, B.landParcels[2].initialValue);
    assert.equal(M.getPrologue(overridden, 'L-003').close, projected[19].close);
    for (const bar of projected) assertCandle(bar, 'overridden parcel daily');
    // The same projection is visible at every period, each ending at 1500.
    assert.equal(M.getSeries(overridden, 'L-003', 'minute').points.slice(-1)[0].price, 1500);
    assert.equal(M.getSeries(overridden, 'L-003', '4h').bars.slice(-1)[0].close, 1500);
    assert.equal(M.getSeries(overridden, 'L-003', '1w').bars.slice(-1)[0].close, 1500);
  }
});

// ---------------------------------------------------------------------------
// Purity, determinism, mutation safety
// ---------------------------------------------------------------------------

test('results are pure: no state mutation, no RNG consumption and no dependence on rngState', () => {
  const st = state6;
  const before = JSON.stringify(st);
  const sampled = ['index', 'land-index', 'S-003', 'S-012', 'L-001', 'L-008'];
  for (const key of sampled) {
    for (const period of PERIODS) {
      const first = JSON.stringify(M.getSeries(st, key, period));
      M.getStats(st, key, period);
      M.getIndicators(st, key, period);
      const second = JSON.stringify(M.getSeries(st, key, period));
      assert.equal(second, first, key + ' ' + period + ' repeated call differs');
    }
  }
  assert.equal(JSON.stringify(st), before, 'API calls must not modify state');
  assert.equal(st.rngState, JSON.parse(before).rngState, 'rngState must not advance');

  const other = JSON.parse(before);
  other.rngState = (other.rngState + 0x9E3779B9) >>> 0;
  other.rngSeed = (other.rngSeed + 987654321) >>> 0;
  for (const key of sampled) {
    for (const period of PERIODS) {
      assert.equal(
        JSON.stringify(M.getSeries(other, key, period)),
        JSON.stringify(M.getSeries(st, key, period)),
        key + ' ' + period + ' must not depend on rngState'
      );
      assert.equal(
        JSON.stringify(M.getStats(other, key, period)),
        JSON.stringify(M.getStats(st, key, period)),
        key + ' ' + period + ' stats must not depend on rngState'
      );
    }
  }
});

test('caller mutations cannot leak through the memo and the fixed tables', () => {
  const st = state6;
  for (const period of ['1s', '1h', '1d', 'minute']) {
    const first = M.getSeries(st, 'S-005', period);
    const snapshot = JSON.stringify(first);
    const items = first.kind === 'intraday' ? first.points : first.bars;
    items[0].close = 123456789;
    items[0].price = 123456789;
    items[0].volume = -1;
    items.push({ time: 0, open: 0, high: 0, low: 0, close: 0, volume: 0, turnover: 0 });
    first.available = false;
    first.basis.monthlyPrice = 'hacked';
    if (first.bars) first.bars.length = 0;
    if (first.points) first.points.length = 0;
    assert.equal(JSON.stringify(M.getSeries(st, 'S-005', period)), snapshot, period + ' memo leaked a mutation');
  }

  const stats = M.getStats(st, 'S-005', '1d');
  const statsSnapshot = JSON.stringify(stats);
  stats.current = -1;
  stats.changePct = 999;
  assert.equal(JSON.stringify(M.getStats(st, 'S-005', '1d')), statsSnapshot);

  const ind = M.getIndicators(st, 'S-005', '1d');
  const lastValue = ind.ma.ma7[ind.ma.ma7.length - 1].value;
  ind.ma.ma7[ind.ma.ma7.length - 1].value = -999;
  ind.time[0] = 'hacked';
  assert.equal(M.getIndicators(st, 'S-005', '1d').ma.ma7.slice(-1)[0].value, lastValue);
  assert.notEqual(M.getIndicators(st, 'S-005', '1d').time[0], 'hacked');

  const meta = M.getAssets(st);
  meta[2].name = 'hacked';
  assert.equal(M.getAssets(st)[2].name, '大和商社');
  assert.equal(F.profiles['S-001'].baseVolume, 268000);

  // Push unrelated series through the bounded memo (eviction) and re-check.
  for (const key of ASSET_KEYS) {
    M.getSeries(st, key, '1w');
    M.getSeries(st, key, '1h');
  }
  const again = M.getSeries(st, 'S-005', '1h');
  assert.equal(again.available, true);
  assertCandle(again.bars[0], 'S-005 after cache churn');
});

// ---------------------------------------------------------------------------
// Statistics & indicators
// ---------------------------------------------------------------------------

test('statistics follow the documented definitions for candle and intraday periods', () => {
  const st = state6;
  const keys = ['S-001', 'S-008', 'index', 'land-index', 'L-003'];
  const periods = ['1d', '1h', 'minute'];
  const r2 = (x) => Math.round(x * 100) / 100;
  for (const key of keys) {
    const daily = M.getSeries(st, key, '1d').bars;
    for (const period of periods) {
      const s = M.getSeries(st, key, period);
      const stats = M.getStats(st, key, period);
      assert.equal(stats.available, true, key + ' ' + period + ' stats');
      assert.equal(stats.period, period);
      assert.equal(stats.label, M.PERIODS.find((p) => p.id === period).label);
      const items = s.kind === 'intraday' ? s.points : s.bars;
      const first = items[0];
      const last = items[items.length - 1];
      const finalClose = s.kind === 'intraday' ? last.price : last.close;
      const high = Math.max.apply(null, items.map((b) => b.high));
      const low = Math.min.apply(null, items.map((b) => b.low));
      const volume = items.reduce((sum, b) => sum + b.volume, 0);
      const turnover = items.reduce((sum, b) => sum + b.turnover, 0);
      const current = officialPrice(st, key);
      const previousClose = s.kind === 'intraday'
        ? daily[daily.length - 2].close
        : items[items.length - 2].close;
      const month = daily.slice(-20);

      assert.equal(stats.current, current, key + ' ' + period + ' current');
      assert.equal(stats.lastBarClose, finalClose);
      assert.equal(stats.previousClose, previousClose);
      assert.equal(stats.change, current - previousClose);
      assert.equal(stats.changePct, r2((current - previousClose) / previousClose * 100));
      assert.equal(stats.periodOpen, first.open);
      assert.equal(stats.periodHigh, high);
      assert.equal(stats.periodLow, low);
      assert.equal(stats.periodChange, finalClose - first.open);
      assert.equal(stats.periodChangePct, r2((finalClose - first.open) / first.open * 100));
      assert.equal(stats.volume, volume);
      assert.equal(stats.turnover, turnover);
      assert.equal(stats.amplitudePct, r2((high - low) / previousClose * 100));
      assert.equal(stats.barCount, items.length);
      assert.equal(stats.firstTime, first.time);
      assert.equal(stats.lastTime, last.time);
      assert.equal(stats.monthHigh, Math.max.apply(null, month.map((b) => b.high)));
      assert.equal(stats.monthLow, Math.min.apply(null, month.map((b) => b.low)));
      assert.equal(stats.monthVolume, month.reduce((sum, b) => sum + b.volume, 0));
      assert.equal(stats.monthTurnover, month.reduce((sum, b) => sum + b.turnover, 0));
      assert.equal(stats.basis.monthlyPrice, s.basis.monthlyPrice);
    }
  }
  // Weekly previous close is the previous weekly bar's close.
  const weekly = M.getSeries(st, 'S-001', '1w').bars;
  assert.equal(M.getStats(st, 'S-001', '1w').previousClose, weekly[weekly.length - 2].close);
  // 1s stats describe exactly the 300 returned one-second bars.
  const seconds = M.getSeries(st, 'S-001', '1s').bars;
  const stats1s = M.getStats(st, 'S-001', '1s');
  const dailyS1 = M.getSeries(st, 'S-001', '1d').bars;
  assert.equal(stats1s.barCount, 300);
  assert.equal(stats1s.previousClose, dailyS1[dailyS1.length - 2].close, '1s change is measured against the previous day close');
  assert.equal(stats1s.periodHigh, Math.max.apply(null, seconds.map((b) => b.high)));
  assert.equal(stats1s.periodLow, Math.min.apply(null, seconds.map((b) => b.low)));
  assert.equal(stats1s.volume, seconds.reduce((sum, b) => sum + b.volume, 0));
  assert.equal(JSON.stringify(stats1s).indexOf('NaN'), -1);
});

test('moving averages align with the series, match hand-computed closes and use null for warm-up', () => {
  const st = state6;
  for (const key of ['S-003', 'index']) {
    for (const period of ['1d', '1h', 'minute']) {
      const s = M.getSeries(st, key, period);
      const ind = M.getIndicators(st, key, period);
      const items = s.kind === 'intraday' ? s.points : s.bars;
      const closes = items.map((b) => (s.kind === 'intraday' ? b.price : b.close));
      const times = items.map((b) => b.time);
      assert.equal(ind.available, true);
      assert.equal(ind.count, closes.length);
      assert.deepEqual(plain(ind.time), plain(times), key + ' ' + period + ' indicator times');
      assert.deepEqual(Object.keys(ind.ma).sort(), ['ma25', 'ma7', 'ma99']);
      assert.equal(JSON.stringify(ind).indexOf('NaN'), -1);
      for (const n of [7, 25, 99]) {
        const arr = plain(ind.ma['ma' + n]);
        assert.equal(arr.length, closes.length, key + ' ' + period + ' ma' + n + ' length');
        for (let i = 0; i < arr.length; i++) {
          if (i < n - 1) {
            assert.equal(arr[i], null, key + ' ' + period + ' ma' + n + '[' + i + '] should be null');
          } else {
            let sum = 0;
            for (let j = i - n + 1; j <= i; j++) sum += closes[j];
            assert.deepEqual(arr[i], { time: times[i], value: Math.round(sum / n * 100) / 100 }, key + ' ' + period + ' ma' + n + '[' + i + ']');
          }
        }
      }
    }
  }
  // Not enough bars yet: the prologue's 4h series has 40 bars, so ma25 warms
  // up at index 24 while ma99 stays all null.
  const short = M.getIndicators(state0, 'S-001', '4h');
  assert.equal(short.count, 40);
  assert.equal(short.ma.ma99.every((v) => v === null), true, 'ma99 must be all null with 40 bars');
  assert.equal(short.ma.ma25[23], null);
  assert.ok(short.ma.ma25[24] && typeof short.ma.ma25[24].value === 'number');
  assert.equal(short.ma.ma7[5], null);
  assert.ok(short.ma.ma7[6] && typeof short.ma.ma7[6].value === 'number');
  assert.equal(short.includesPrologue, true);
  assert.equal(short.settledMonths, 0);
  // One settled month adds 20 prologue + 20 settled days = 80 4h bars: ma7 and
  // ma25 are warm, ma99 still has no value (never NaN).
  const short1 = M.getIndicators(state1, 'S-001', '4h');
  assert.equal(short1.count, 80);
  assert.equal(short1.ma.ma99.every((v) => v === null), true);
  assert.ok(short1.ma.ma7[6] && Number.isFinite(short1.ma.ma7[6].value));
  assert.ok(short1.ma.ma25[79] && Number.isFinite(short1.ma.ma25[79].value));
  // Intraday indicators are aligned with the 480 points.
  const intradayInd = M.getIndicators(state3, 'S-003', 'minute');
  assert.equal(intradayInd.count, 480);
  assert.equal(intradayInd.ma.ma7.length, 480);
  assert.equal(intradayInd.ma.ma99[97], null);
  assert.ok(intradayInd.ma.ma99[98] && Number.isFinite(intradayInd.ma.ma99[98].value));
});

// ---------------------------------------------------------------------------
// Save round-trip and reserved interface slots
// ---------------------------------------------------------------------------

test('a save round-trip produces identical series, stats and indicators', () => {
  const st = state3;
  const restored = S.deserialize(S.serialize(st));
  assert.equal(restored.t, st.t);
  for (const key of ['index', 'S-004', 'L-002']) {
    for (const period of PERIODS) {
      assert.equal(
        JSON.stringify(M.getSeries(restored, key, period)),
        JSON.stringify(M.getSeries(st, key, period)),
        key + ' ' + period + ' series after save/load'
      );
      assert.equal(JSON.stringify(M.getStats(restored, key, period)), JSON.stringify(M.getStats(st, key, period)));
    }
    assert.equal(JSON.stringify(M.getIndicators(restored, key, '1d')), JSON.stringify(M.getIndicators(st, key, '1d')));
  }
  assert.equal(M.getStats(restored, 'L-002', '1d').current, restored.land.parcels['L-002'].marketValue);
});

test('order-book and tick slots are reserved and explicitly unimplemented', () => {
  assert.equal(M.capabilities.orderBook, false);
  assert.equal(M.capabilities.ticks, false);
  assert.deepEqual(Array.from(M.capabilities.periods), PERIODS);
  assert.equal(M.capabilities.window.intradayTradingDays, 120);
  assert.equal(M.capabilities.window.secondTailMinutes, 5);
  assert.equal(M.capabilities.window.sessionMinutes, 480);
  assert.equal(M.capabilities.window.tradingDaysPerMonth, 20);
  assert.equal(M.capabilities.window.prologueMonths, 1);
  assert.equal(M.capabilities.window.prologueMonthIndex, -1);
  assert.equal(M.capabilities.window.prologueLabel, '1984-12');
  assert.ok(Object.isFrozen(M.capabilities));
  for (const key of ['S-001', 'index', 'L-001', 'unknown']) {
    const book = plain(M.getOrderBook(state3, key));
    assert.equal(book.available, false);
    assert.equal(book.reason, 'not-implemented');
    assert.equal(book.levels, 0);
    assert.equal(book.bids.length + book.asks.length, 0);
    const ticks = plain(M.getTicks(state3, key));
    assert.equal(ticks.available, false);
    assert.equal(ticks.reason, 'not-implemented');
    assert.equal(ticks.ticks.length, 0);
  }
  // getIntraday is the period='minute' alias.
  assert.equal(
    JSON.stringify(M.getIntraday(state3, 'S-001')),
    JSON.stringify(M.getSeries(state3, 'S-001', 'minute'))
  );
});
