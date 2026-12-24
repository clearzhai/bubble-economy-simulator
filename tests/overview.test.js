'use strict';

/*
 * Overview view-model tests: pure read-only adapters, real history-backed
 * series, range slicing, asset fallbacks and news unread wiring.
 *
 * Run: node --test tests/overview.test.js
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
    'js/marketData.js',
    'js/overview.js',
    'js/render.js',
    'js/main.js'
  ]) {
    vm.runInContext(
      fs.readFileSync(path.join(ROOT, file), 'utf8'),
      sandbox,
      { filename: file }
    );
  }
  return sandbox.Game;
}

const Game = loadGame();
const O = Game.overview;
const A = Game.actions;
const B = Game.balance;
const M = Game.marketData;
const fresh = () => Game.state.initState(B.defaultSeed);

function settle(state, rounds) {
  let current = state;
  for (let i = 0; i < rounds; i++) {
    const result = A.settleTurn(current);
    assert.equal(result.ok, true, result.msg);
    current = result.state;
  }
  return current;
}

test('the initial overview model is pure and shows the fixed opening-prologue trend instead of an empty chart', () => {
  const state = fresh();
  const before = JSON.stringify(state);
  const ui = O.defaultUi();

  const model = O.buildModel(state, ui);
  const second = O.buildModel(state, ui);

  assert.deepEqual(second, model);
  assert.equal(JSON.stringify(state), before, 'building the view model must not mutate state');
  assert.equal(model.header.round, 1);
  assert.equal(model.header.turns, 72);
  assert.equal(model.header.monthLabel, '1985-01');
  assert.equal(model.header.status.key, 'running');

  assert.equal(model.account.equity, 1000);
  assert.equal(model.account.cash, 1000);
  assert.equal(model.settlement.operatingCash, 1000);
  assert.equal(model.settlement.canSettle, true);
  assert.equal(model.settlement.shortDebtDue, 0);

  assert.equal(model.chart.selected.key, 'index');
  assert.equal(model.chart.selected.name, '股票综合指数');
  assert.equal(model.chart.selected.value, 10000);
  assert.equal(model.chart.empty, false);
  assert.equal(model.chart.emptyTitle, '');
  assert.equal(model.chart.series.length, 2);
  assert.equal(model.chart.pointCount, 2);
  const prologue = M.getPrologue(state, 'index');
  assert.equal(prologue.available, true);
  assert.equal(prologue.label, '1984-12');
  assert.equal(prologue.settled, false);
  assert.equal(model.chart.series[0].time, '1984-12-03');
  assert.equal(model.chart.series[0].value, prologue.open);
  assert.equal(model.chart.series[1].time, '1984-12-28');
  assert.equal(model.chart.series[1].value, 10000);
  assert.notEqual(model.chart.series[0].value, model.chart.series[1].value, 'the prologue must have a visible trend');
  assert.equal(model.chart.selected.changeBp, prologue.changeBp);
  assert.equal(model.chart.selected.changeBp, 180);
  assert.equal(model.chart.selected.tone, 'up');
  assert.equal(state.history.length, 0, 'the prologue must not be written into settled history');

  assert.equal(model.selector.activeTab, 'stocks');
  assert.equal(model.selector.items.length, 13);
  assert.equal(model.selector.items[0].key, 'index');
  assert.equal(model.selector.items[0].changeBp, 180);
  assert.equal(model.selector.items[1].code, 'S-001');
  assert.equal(model.selector.items[1].name, '大和商社');
  assert.equal(model.selector.items[1].changeBp, M.getPrologue(state, 'S-001').changeBp);
  assert.equal(model.selector.items[1].tone, 'up');
  assert.equal(model.selector.items.find((item) => item.key === 'S-005').changeBp, -141);
  assert.equal(model.selector.items.find((item) => item.key === 'S-005').tone, 'down');
  assert.ok(model.selector.items.slice(1).some((item) => item.changeBp > 0), 'some stocks rise in the prologue');
  assert.ok(model.selector.items.slice(1).some((item) => item.changeBp < 0), 'some stocks fall in the prologue');
  assert.equal(model.selector.items.slice(1).every((item) => item.changeBp !== null), true);

  assert.equal(model.ticker.length, 22);
  assert.equal(model.ticker.every((item) => item.changeBp !== null), true, 'initial ticker changes must not all be dashes');
  assert.equal(model.news.total, 1);
  assert.equal(model.news.unreadCount, 1);
  assert.equal(model.news.items[0].id, 'N-001');
  assert.equal(model.news.items[0].read, false);

  assert.equal(
    model.economy.metrics.map((item) => item.key).join(','),
    'rate,newShort,ltvLimit,appraisal,depth,heat,gauge'
  );
  assert.equal(model.economy.metrics[0].valueText, '0.3%');
  assert.equal(model.economy.metrics[2].barPct, 70);
});

test('at t = 0 every stock, index, land index and parcel draws a two-point fixed prologue trend with a non-null change', () => {
  const state = fresh();
  const before = JSON.stringify(state);
  const keys = ['index', 'land-index']
    .concat(B.stocks.map((s) => s.id))
    .concat(B.landParcels.map((p) => p.id));
  assert.equal(keys.length, 22);
  let rising = 0;
  let falling = 0;
  for (const key of keys) {
    const model = O.buildModel(state, { selectedAsset: key, range: 'all' });
    const pro = M.getPrologue(state, key);
    assert.equal(pro.available, true, key + ' prologue');
    assert.equal(pro.settled, false, key + ' prologue is not settled history');
    assert.equal(model.chart.selected.key, key);
    assert.equal(model.chart.empty, false, key + ' must not be empty at t=0');
    assert.equal(model.chart.pointCount, 2, key + ' two prologue points');
    assert.equal(model.chart.series.length, 2, key + ' series length');
    assert.equal(JSON.stringify(model.chart.series), JSON.stringify([
      { time: '1984-12-03', value: pro.open },
      { time: '1984-12-28', value: pro.close }
    ]), key + ' prologue points');
    assert.equal(model.chart.selected.value, pro.close, key + ' opens at the official opening price');
    assert.notEqual(model.chart.selected.changeBp, null, key + ' range change');
    assert.equal(model.chart.selected.changeBp, pro.changeBp, key + ' range change equals the prologue change');
    assert.equal(model.chart.selected.tone, pro.changeBp > 0 ? 'up' : 'down');
    if (pro.changeBp > 0) rising += 1;
    if (pro.changeBp < 0) falling += 1;
    const row = model.selector.items.find((item) => item.key === key);
    assert.equal(row.changeBp, pro.changeBp, key + ' "本月" row uses the prologue change');
    assert.equal(model.ticker.find((item) => item.key === key).changeBp, pro.changeBp, key + ' ticker change');
  }
  assert.ok(rising > 0 && falling > 0, 'prologue trends must not all be identical in direction');
  assert.equal(state.history.length, 0, 'overview must not seed state.history');
  assert.equal(JSON.stringify(state), before, 'overview prologue queries must not mutate state');
});

test('one real settlement produces an index line and real stock monthly changes', () => {
  const state = settle(fresh(), 1);
  const model = O.buildModel(state, O.defaultUi());
  const chart = model.chart;

  assert.equal(chart.empty, false);
  // Two fixed prologue points stay in front of the first real monthly close.
  assert.equal(chart.series.length, 3);
  const prologue = M.getPrologue(state, 'index');
  assert.equal(chart.series[0].time, '1984-12-03');
  assert.equal(chart.series[0].value, prologue.open);
  assert.equal(chart.series[1].time, '1984-12-28');
  assert.equal(chart.series[1].value, B.start.indexLevel);
  assert.equal(chart.series[2].time, state.history[0].time);
  assert.equal(chart.series[2].value, state.market.indexLevel);
  assert.equal(chart.selected.value, state.market.indexLevel);
  // Range change spans the prologue open -> latest real close ("全部").
  const firstValue = chart.series[0].value;
  const lastValue = chart.series[chart.series.length - 1].value;
  const rangeChange = Math.round((lastValue - firstValue) * 10000 / firstValue);
  assert.equal(chart.selected.changeBp, rangeChange);
  assert.equal(chart.selected.tone, rangeChange > 0 ? 'up' : 'down');
  // The watchlist "本月" row keeps the current real monthly-change rule.
  assert.equal(model.selector.items[0].changeBp, state.lastTurn.indexG);
  assert.equal(model.selector.items[0].price, state.market.indexLevel);
  assert.equal(model.news.total, 1);

  const stockRow = model.selector.items.find((item) => item.key === 'S-001');
  const candle = state.lastTurn.stockCandles['S-001'];
  assert.equal(
    stockRow.changeBp,
    Math.round((candle.close - candle.open) * 10000 / candle.open)
  );
  assert.equal(stockRow.price, state.stocks[0].price);
});

test('asset selection, land index and projected parcels follow the market feed', () => {
  const state = settle(fresh(), 2);

  const stock = O.buildModel(state, { selectedAsset: 'S-003', range: 'all' });
  assert.equal(stock.chart.selected.key, 'S-003');
  assert.equal(stock.chart.selected.name, '东洋地产');
  assert.equal(stock.selector.activeTab, 'stocks');
  assert.equal(stock.chart.series.length, 4);
  assert.equal(stock.chart.series[0].value, M.getPrologue(state, 'S-003').open);
  assert.equal(stock.chart.series[1].value, M.getPrologue(state, 'S-003').close);
  assert.equal(stock.chart.series[2].value, state.history[0].stockPrices['S-003']);
  assert.equal(stock.chart.series[3].value, state.history[1].stockPrices['S-003']);

  const landIndex = O.buildModel(state, { selectedAsset: 'land-index' });
  assert.equal(landIndex.selector.activeTab, 'land');
  assert.equal(landIndex.selector.items.length, 9);
  assert.equal(landIndex.selector.items[0].key, 'land-index');
  assert.equal(landIndex.chart.empty, false);
  assert.equal(landIndex.chart.series.length, 4);
  assert.equal(landIndex.chart.series[0].value, M.getPrologue(state, 'land-index').open);
  assert.equal(landIndex.chart.series[1].value, 10000);
  const expectedLandIndex = Math.round(Math.round(10000 * (10000 + state.history[0].g) / 10000)
    * (10000 + state.history[1].g) / 10000);
  assert.equal(landIndex.chart.selected.value, expectedLandIndex);
  assert.equal(landIndex.selector.items[0].changeBp, state.lastTurn.g);
  const landFirst = landIndex.chart.series[0].value;
  const landLast = landIndex.chart.series[landIndex.chart.series.length - 1].value;
  assert.equal(landIndex.chart.selected.changeBp,
    Math.round((landLast - landFirst) * 10000 / landFirst));

  const parcel = O.buildModel(state, { selectedAsset: 'L-001' });
  assert.equal(parcel.selector.activeTab, 'land');
  assert.equal(parcel.chart.selected.key, 'L-001');
  assert.equal(parcel.chart.selected.value, state.land.parcels['L-001'].marketValue);
  // Parcels are no longer blank: fixed prologue first, then the explicitly
  // projected monthly chain ending at the current official market value.
  assert.equal(parcel.chart.empty, false);
  assert.equal(parcel.chart.series.length, 4);
  const parcelPrologue = M.getPrologue(state, 'L-001');
  assert.equal(parcel.chart.series[0].value, parcelPrologue.open);
  assert.equal(parcel.chart.series[1].value, parcelPrologue.close);
  assert.equal(parcel.chart.series[1].value, 900, 'prologue closes at the parcel initialValue');
  assert.equal(parcel.chart.series[3].value, state.land.parcels['L-001'].marketValue);
  const parcelFirst = parcel.chart.series[0].value;
  const parcelLast = parcel.chart.series[parcel.chart.series.length - 1].value;
  assert.equal(parcel.chart.selected.changeBp, Math.round((parcelLast - parcelFirst) * 10000 / parcelFirst));
  // After a real month exists, the watchlist keeps the current rule: no
  // official per-parcel monthly change is recorded, so the row stays neutral.
  const parcelRow = parcel.selector.items.find((item) => item.key === 'L-001');
  assert.equal(parcelRow.changeBp, null);
  assert.equal(parcelRow.tone, 'flat');

  const fallback = O.buildModel(state, { selectedAsset: 'not-real', selectorTab: 'land' });
  assert.equal(fallback.chart.selected.key, 'land-index');
  assert.equal(fallback.selector.activeTab, 'land');
});

test('6M, 12M and all ranges slice by calendar points without generating values', () => {
  const state = settle(fresh(), 14);
  const all = O.buildModel(state, { range: 'all' });
  const twelve = O.buildModel(state, { range: '12m' });
  const six = O.buildModel(state, { range: '6m' });

  assert.equal(all.chart.series.length, 16);
  assert.equal(twelve.chart.series.length, 12);
  assert.equal(six.chart.series.length, 6);
  assert.equal(all.chart.pointCount, 16);
  assert.equal(six.chart.ranges.find((r) => r.id === '6m').active, true);
  assert.equal(six.chart.ranges.find((r) => r.id === 'all').active, false);

  const tail = state.history.slice(-6).map((row) => row.indexLevel);
  assert.equal(JSON.stringify(six.chart.series.map((point) => point.value)), JSON.stringify(tail));
  const first = six.chart.series[0].value;
  const last = six.chart.series[six.chart.series.length - 1].value;
  assert.equal(six.chart.selected.changeBp, Math.round((last - first) * 10000 / first));
  const prologue = M.getPrologue(state, 'index');
  assert.equal(all.chart.series[0].time, '1984-12-03');
  assert.equal(all.chart.series[0].value, prologue.open);
  assert.equal(all.chart.series[1].time, '1984-12-28');
  assert.equal(all.chart.series[1].value, 10000);
  // Every real monthly close is still present, in order, right after the two
  // fixed prologue points: the prologue never replaces a settled month.
  for (let i = 0; i < 14; i++) {
    assert.equal(all.chart.series[i + 2].time, state.history[i].time);
    assert.equal(all.chart.series[i + 2].value, state.history[i].indexLevel);
  }
  assert.equal(twelve.chart.series[0].time, state.history[2].time);
  assert.equal(twelve.chart.series[0].value, state.history[2].indexLevel);
  assert.equal(six.chart.series[0].time, state.history[8].time);
  assert.equal(all.chart.series[all.chart.series.length - 1].time, state.history[state.history.length - 1].time);
});

test('news expansion and unread actions use the real news/action interfaces', () => {
  const state = settle(fresh(), 26);
  const collapsed = O.buildModel(state, { newsExpanded: false });
  const expanded = O.buildModel(state, { newsExpanded: true });

  assert.ok(collapsed.news.total >= 5);
  assert.equal(collapsed.news.items.length, 3);
  assert.equal(collapsed.news.hasMore, true);
  assert.equal(expanded.news.items.length, expanded.news.total);
  assert.equal(expanded.news.expanded, true);
  assert.equal(collapsed.news.unreadCount, collapsed.news.total);

  const original = Game.state.cloneState(state);
  const marked = A.markAllNewsRead(state);
  assert.equal(marked.ok, true);
  const afterAll = O.buildModel(marked.state, {});
  assert.equal(afterAll.news.unreadCount, 0);
  assert.equal(afterAll.news.items.every((item) => item.read), true);
  assert.equal(O.buildModel(original, {}).news.unreadCount, collapsed.news.total,
    'marking news read must return a new state and leave the input untouched');

  const one = A.markNewsRead(state, 'N-001');
  assert.equal(one.ok, true);
  const modelOne = O.buildModel(one.state, { newsExpanded: true });
  assert.equal(modelOne.news.unreadCount, collapsed.news.total - 1);
  assert.equal(modelOne.news.items.find((item) => item.id === 'N-001').read, true);
});

test('paused and completed states are represented without offering ordinary actions', () => {
  const finished = Game.dev.runTurns(72, { scenario: 'start', silent: true }).state;
  const done = O.buildModel(finished, {});
  assert.equal(done.header.status.key, 'survived');
  assert.equal(done.settlement.canSettle, false);
  const htmlDone = Game.render.app(finished, '', 'overview');
  assert.match(htmlDone, /游戏结束/);
  assert.equal(htmlDone.includes('data-action="settleTurn"'), false);

  const paused = Game.state.cloneState(fresh());
  paused.flags.interestShort = true;
  paused.flags.interestShortfall = 7;
  paused.cash = -7;
  paused.pendingSettlement = {
    round: 1, rent: 0, dividend: 0, interestDue: 7, shortfall: 7,
    pendingSellImpactOpening: 0, resolution: null, extraMargin: null,
    forcedOverReason: '', interestShort: true
  };
  paused.t = 1;
  Game.sim.refresh(paused);
  const pausedModel = O.buildModel(paused, {});
  assert.equal(pausedModel.header.status.key, 'paused');
  assert.equal(pausedModel.settlement.canSettle, false);
  const htmlPaused = Game.render.app(paused, '', 'overview');
  assert.match(htmlPaused, /role="dialog"/);
  assert.match(htmlPaused, /借新还息/);
  assert.equal(htmlPaused.includes('data-action="settleTurn"'), false);
});
