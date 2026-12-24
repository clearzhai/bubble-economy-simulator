'use strict';

/*
 * Backend-completion tests: environment lifecycle, rollover, heat,
 * stock/index marking, news/gauge and the chart-data interfaces.
 *
 * Run: node --test tests/backend.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const BP = 10000;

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
const B = Game.balance;
const sim = Game.sim;
const S = Game.state;
const A = Game.actions;

function json(value) {
  return JSON.stringify(value);
}

function fresh(seed = 12345) {
  return S.initState(seed);
}

function settle(state) {
  return sim.settleTurn(state);
}

function setLandBook(state, book) {
  for (const def of B.landParcels) {
    const parcel = state.land.parcels[def.id];
    parcel.owned = false;
    parcel.book = def.initialValue;
    parcel.marketValue = def.initialValue;
    parcel.pending = null;
  }
  if (book > 0) {
    const parcel = state.land.parcels[B.landParcels[0].id];
    parcel.owned = true;
    parcel.book = book;
    parcel.marketValue = book;
  }
  sim.refresh(state);
  return state;
}

function setDebt(state, total, rateBp = 0, shortRatioBp = 0) {
  state.loans.contracts = total > 0
    ? [{
      id: 'D-001',
      productId: 'B-002',
      principal: total,
      rateBp,
      shortBp: shortRatioBp,
      collateralId: null,
      openedRound: 1
    }]
    : [];
  state.loans.nextId = total > 0 ? 2 : 1;
  sim.refresh(state);
  return state;
}

function ok(result) {
  assert.equal(result.ok, true, result.msg);
  return result.state;
}

// Pick an rngState whose very next roll has the requested rollover outcome.
// Used to make the branch tests deterministic regardless of the seed.
function rngStateForRoll(successBp, shouldSucceed) {
  for (let i = 1; i < 1000000; i++) {
    const probe = { rngState: i };
    const draw = S.nextRandom(probe);
    if ((draw * BP < successBp) === shouldSucceed) return i;
  }
  throw new Error('no rngState found for rollover outcome');
}

function rolloverState(shortRatioBp, cash, landBook, avgRateBp) {
  const state = fresh();
  setLandBook(state, landBook);
  state.cash = cash;
  setDebt(state, 1000, avgRateBp, shortRatioBp);
  sim.refresh(state);
  return state;
}

function expectedDepthSlippage(round) {
  return Math.min(
    B.maxLandSlippageBp,
    Math.round(B.baseLandSlippageBp * BP / B.marketDepth(round))
  );
}

function expectedCandle(open, close, wickBp) {
  let high = Math.round(Math.max(open, close) * (BP + wickBp) / BP);
  let low = Math.round(Math.min(open, close) * (BP - wickBp) / BP);
  high = Math.max(high, open, close);
  low = Math.max(B.stockPriceMin, Math.min(low, open, close));
  return { open, high, low, close };
}

test('the environment cache is loaded for the current round and advanced at round end', () => {
  let state = fresh();
  assert.equal(state.env.round, 1);
  assert.equal(state.land.apprFactorBp, B.apprFactorBp(1));
  assert.equal(state.metrics.envRound, 1);

  for (let round = 1; round <= B.TURNS_MAX; round++) {
    assert.equal(state.env.round, round, 'round ' + round + ' starts with its own cache');
    const after = settle(state);
    assert.equal(after.t, round);
    assert.equal(after.flags.interestShort, false);
    assert.equal(after.lastTurn.ltvLimitBp, B.collateralRatioBp(round));
    assert.equal(after.history.length, round);

    if (round < B.TURNS_MAX) {
      assert.equal(after.env.round, round + 1);
      assert.equal(after.land.apprFactorBp, B.apprFactorBp(round + 1));
    } else {
      assert.equal(after.env.round, B.TURNS_MAX);
      assert.equal(after.over, true);
    }
    assert.equal(after.metrics.envRound, after.env.round);

    if (round === 24) {
      assert.equal(after.env.round, 25);
      assert.equal(after.land.apprFactorBp, 11000);
    }
    if (round === 60) {
      assert.equal(after.env.round, 61);
      assert.equal(after.land.apprFactorBp, 9000);
    }
    if (round === 61) {
      assert.equal(after.lastTurn.ltvLimitBp, 4500);
    }
    state = after;
  }

  assert.equal(state.flags.survived, true);
});

test('interest shortfall stops before step 4 and does not consume random draws', () => {
  const state = fresh();
  setLandBook(state, 2000);
  setDebt(state, 1000, 100, 5000);
  state.cash = 0;
  sim.refresh(state);
  const before = json(state);
  const rngBefore = state.rngState;

  const paused = settle(state);
  assert.equal(paused.t, 1);
  assert.equal(paused.flags.interestShort, true);
  assert.equal(paused.cash, -7, 'rent 3 minus interest 10');
  assert.equal(paused.pendingSettlement.interestDue, 10);
  assert.equal(paused.pendingSettlement.shortfall, 7);
  assert.equal(paused.rngState, rngBefore, 'step 4 has not sampled yet');
  assert.equal(paused.debt.total, 1000);
  assert.equal(paused.debt.shortRatioBp, 5000);
  assert.equal(paused.history.length, 0);
  assert.equal(paused.lastTurn, null);
  assert.equal(paused.market.heat, 0);
  assert.equal(paused.market.indexLevel, 10000);
  assert.equal(paused.land.book, 2000);
  assert.equal(paused.flags.acquisitionGauge, B.acquisitionGaugeStart);
  assert.equal(json(state), before, 'input state must not be mutated');

  const resolved = ok(A.borrowToPay(paused));
  assert.equal(resolved.t, 1);
  assert.equal(resolved.history.length, 1);
  assert.equal(resolved.env.round, 2);
  assert.equal(resolved.lastTurn.rollover.attempted, true);
  assert.notEqual(resolved.rngState, rngBefore, 'step 4 samples after resolution');
  assert.equal(resolved.lastTurn.news.length, 1, 'step 12 also waits for resolution');
});

test('a successful rollover renegotiates the short debt rate without selling assets', () => {
  const state = rolloverState(5000, 1000, 2000, 40);
  state.rngState = rngStateForRoll(B.refiSuccess(5000, 1), true);
  const after = settle(state);

  const expectedAvg = Math.round(
    (40 * (BP - 5000) + sim.environmentForRound(1).rateBp * 5000) / BP
  );

  assert.equal(after.over, false);
  assert.equal(after.lastTurn.rollover.success, true);
  assert.equal(after.lastTurn.rollover.due, 500);
  assert.equal(after.lastTurn.rollover.cashPaid, 0);
  assert.equal(after.debt.total, 1000);
  assert.equal(after.debt.shortRatioBp, 5000);
  assert.equal(after.debt.avgRateBp, expectedAvg);
  assert.equal(after.lastTurn.stockSoldGross, 0);
  assert.equal(after.lastTurn.landBookSold, 0);
  assert.equal(after.pendingSellImpact, 0);
  assert.equal(after.lastTurn.marginCalled, false);
});

test('a failed rollover repays from cash and clears the short-term slot', () => {
  const state = rolloverState(8000, 1000, 2000, 10);
  state.rngState = rngStateForRoll(B.refiSuccess(8000, 1), false);
  const after = settle(state);

  assert.equal(after.over, false);
  assert.equal(after.lastTurn.rollover.success, false);
  assert.equal(after.lastTurn.rollover.cashPaid, 800);
  assert.equal(after.lastTurn.rollover.stockSoldGross, 0);
  assert.equal(after.lastTurn.rollover.landBookSold, 0);
  assert.equal(after.lastTurn.rollover.fullyRepaid, true);
  assert.equal(after.debt.total, 200);
  assert.equal(after.debt.shortRatioBp, 0);
  assert.equal(after.lastTurn.marginCalled, false);
});

test('forced rollover sales happen at step 4 but their heat shock waits for the next round', () => {
  const state = rolloverState(8000, 0, 2000, 10);
  state.rngState = rngStateForRoll(B.refiSuccess(8000, 1), false);
  const after = settle(state);

  assert.equal(after.over, false);
  assert.equal(after.lastTurn.rollover.success, false);
  assert.equal(after.lastTurn.rollover.stockSoldGross, 0);
  assert.ok(after.lastTurn.rollover.landBookSold > 0);
  assert.equal(after.lastTurn.rollover.fullyRepaid, true);
  assert.equal(after.debt.shortRatioBp, 0);
  assert.equal(after.lastTurn.heat, 50, 'this round has not consumed the forced-sale shock');
  assert.ok(after.pendingSellImpact > 0);
  assert.equal(after.lastTurn.marginCalled, false);

  const next = settle(after);
  const expectedHeat = Math.min(
    B.heatCap,
    after.lastTurn.heat + B.envLiquidityBp(2) + after.pendingSellImpact
  );
  assert.equal(next.lastTurn.heat, expectedHeat, 'the shock is applied at the next heat step');
  assert.equal(next.lastTurn.rollover.attempted, false);
});

test('heat consumes the opening pending shock and player flows, then clears flows', () => {
  let state = fresh();
  state.market.heat = 1000;
  state.pendingSellImpact = 100;
  state.cash = 1000;
  state.land.parcels['L-006'].book = 100;
  state.land.parcels['L-006'].marketValue = 100;
  sim.refresh(state);

  state = ok(A.buyLand(state, 'L-006'));
  assert.equal(state.market.heat, 1000, 'actions never move heat directly');
  const after = settle(state);
  const expectedHeat = 1000
    + Math.round(B.alphaBp * 100 / B.heatScaler)
    + B.envLiquidityBp(1)
    + 100;
  assert.equal(after.lastTurn.heat, expectedHeat);
  assert.equal(after.turnLandBuy, 0);
  assert.equal(after.turnLandSell, 0);
  assert.equal(after.turnStockSell, 0);
  assert.equal(after.pendingSellImpact, 0);

  // A stock sale has only the sell term (no land-purchase term).
  let stockState = fresh();
  stockState.market.heat = 1000;
  sim.refresh(stockState);
  stockState = ok(A.buyStock(stockState, 'S-001', 1));
  stockState = ok(A.sellStock(stockState, 'S-001', 1));
  assert.equal(stockState.market.heat, 1000);
  const sold = settle(stockState);
  assert.equal(
    sold.lastTurn.heat,
    Math.min(
      B.heatCap,
      1000 + B.envLiquidityBp(1) - Math.round(B.betaBp * 60 / B.heatScaler)
    )
  );
  assert.equal(sold.turnStockSell, 0);
});

test('step 7 updates the index and every stock, and writes monthly OHLC candles', () => {
  const input = fresh();
  const probe = S.cloneState(input);
  const landNoise = S.noiseBp(probe, B.noiseBpLand);
  const indexNoise = S.noiseBp(probe, B.noiseBpIndex);
  const stockNoise = {};
  for (const def of B.stocks) stockNoise[def.id] = S.noiseBp(probe, def.noiseBp);

  const after = settle(input);
  const env = sim.environmentForRound(1);

  assert.equal(after.lastTurn.noiseLandBp, landNoise);
  assert.equal(after.lastTurn.noiseIndexBp, indexNoise);
  assert.equal(after.rngState, probe.rngState, 'draw order matches step 6 then step 7');

  const heat = after.lastTurn.heat;
  const expectedIndexG = Math.max(
    B.gMinBp,
    Math.min(
      B.gMaxBp,
      env.baseIndexG + Math.round(B.lambdaIndexHeatBp * heat / BP) + indexNoise
    )
  );
  const expectedIndex = Math.max(
    1,
    Math.round(10000 * (BP + expectedIndexG) / BP)
  );
  assert.equal(after.lastTurn.indexG, expectedIndexG);
  assert.equal(after.market.indexLevel, expectedIndex);

  for (const def of B.stocks) {
    const stock = after.stocks.find((item) => item.id === def.id);
    const open = input.stocks.find((item) => item.id === def.id).price;
    const expectedClose = Math.max(
      B.stockPriceMin,
      Math.round(
        expectedIndex * stock.betaBp * (BP + stockNoise[def.id])
        / (BP * BP * B.stockPriceDivisor)
      )
    );
    const expected = expectedCandle(open, expectedClose, def.wickBp);
    assert.equal(stock.price, expected.close);
    assert.equal(after.lastTurn.stockPrices[def.id], expected.close);
    assert.equal(json(after.lastTurn.stockCandles[def.id]), json(expected));
  }

  const row = after.history[0];
  assert.equal(row.time, '1985-01-01');
  assert.equal(row.indexLevel, expectedIndex);
  assert.equal(row.stockPrices['S-001'], after.stocks.find((s) => s.id === 'S-001').price);
  assert.equal(json(row.stockCandles['S-001']), json(after.lastTurn.stockCandles['S-001']));
});

test('chartData returns lightweight-charts v4 line and candlestick series with valid time', () => {
  const result = Game.dev.runTurns(72, { scenario: 'start', silent: true });
  const state = result.state;
  const data = Game.chartData.build(state);

  const expectedLength = B.TURNS_MAX;
  assert.equal(data.equity.length, expectedLength);
  assert.equal(data.index.length, expectedLength);
  for (const def of B.stocks) {
    assert.equal(data.stocks[def.id].length, expectedLength);
    assert.equal(data.stockCandles[def.id].length, expectedLength);
  }

  const times = data.equity.map((point) => point.time);
  assert.equal(times[0], '1985-01-01');
  assert.equal(times[times.length - 1], '1990-12-01');
  assert.equal(new Set(times).size, expectedLength);
  for (let i = 0; i < times.length; i++) {
    assert.match(times[i], /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(typeof times[i], 'string');
    assert.equal(times[i] instanceof Date, false);
    if (i > 0) assert.ok(times[i] > times[i - 1]);
  }

  for (let i = 0; i < state.history.length; i++) {
    const row = state.history[i];
    assert.equal(data.equity[i].value, row.equity);
    assert.equal(data.index[i].value, row.indexLevel);
    assert.equal(data.equity[i].time, row.time);
    for (const def of B.stocks) {
      const stockId = def.id;
      const line = data.stocks[stockId][i];
      const candle = data.stockCandles[stockId][i];
      assert.equal(line.value, row.stockPrices[stockId]);
      assert.equal(candle.close, row.stockPrices[stockId]);
      assert.equal(candle.time, row.time);
      assert.ok(candle.high >= Math.max(candle.open, candle.close));
      assert.ok(candle.low <= Math.min(candle.open, candle.close));
      assert.ok(candle.low >= B.stockPriceMin);
      if (i > 0) {
        assert.equal(candle.open, data.stockCandles[stockId][i - 1].close);
      }
    }
  }

  const empty = Game.chartData.build(fresh());
  assert.equal(empty.equity.length, 0);
  assert.equal(empty.index.length, 0);
  for (const def of B.stocks) {
    assert.equal(empty.stocks[def.id].length, 0);
    assert.equal(empty.stockCandles[def.id].length, 0);
  }
});

test('news is injected at step 12, drives the acquisition gauge, and is recorded', () => {
  let state = fresh();
  for (let i = 0; i < 25; i++) state = settle(state);

  let expectedGauge = B.acquisitionGaugeStart;
  for (let round = 1; round <= 25; round++) {
    const events = B.newsFor(round);
    for (const event of events) {
      expectedGauge = Math.max(
        0,
        Math.min(B.gaugeCap, expectedGauge + (event.gauge || 0))
      );
    }
    const row = state.history[round - 1];
    assert.equal(row.acquisitionGauge, expectedGauge);
    assert.equal(row.news.length, events.length);
    assert.equal(row.event, events.map((event) => event.title).join(' / '));
    assert.equal(row.news.length > 0, row.event.length > 0);
  }
  assert.equal(state.history[6].acquisitionGauge, 5300);
  assert.equal(state.history[18].acquisitionGauge, 4800);
  assert.equal(state.history[24].acquisitionGauge, 5700);
  assert.equal(state.flags.acquisitionGauge, 5700);

  // Clamp a positive event at the upper gauge cap.
  const clamped = fresh();
  clamped.t = 24;
  sim.loadEnv(clamped, 25);
  clamped.flags.acquisitionGauge = B.gaugeCap - 100;
  sim.refresh(clamped);
  const after = settle(clamped);
  assert.equal(after.flags.acquisitionGauge, B.gaugeCap);
  assert.equal(after.lastTurn.news[0].title, '融资狂欢');
  assert.equal(after.lastTurn.news[0].gauge, 900);
  assert.equal(after.history[0].acquisitionGauge, B.gaugeCap);
});

test('save/load round-trips full state, including the paused interest prompt', () => {
  let played = fresh();
  played = ok(A.buyLand(played, 'L-006'));
  played = ok(A.settleTurn(played));
  played = ok(A.borrow(played, 200));
  const save = S.serialize(played);
  const loaded = S.deserialize(save);
  assert.equal(json(loaded), json(played));
  assert.equal(loaded.lastTurn.round, played.lastTurn.round);

  const pausedInput = fresh();
  setLandBook(pausedInput, 2000);
  setDebt(pausedInput, 1000, 100);
  pausedInput.cash = 0;
  sim.refresh(pausedInput);
  const paused = settle(pausedInput);
  assert.equal(paused.flags.interestShort, true);
  const loadedPaused = S.deserialize(S.serialize(paused));
  assert.equal(json(loadedPaused), json(paused));
  assert.equal(loadedPaused.cash, -7);
  assert.equal(loadedPaused.pendingSettlement.shortfall, 7);

  const fromOriginal = ok(A.borrowToPay(paused));
  const fromLoaded = ok(A.borrowToPay(loadedPaused));
  assert.equal(json(fromLoaded), json(fromOriginal));

  assert.throws(() => S.deserialize('{'), /valid JSON/);
  assert.throws(() => S.deserialize('{"game":"x","version":1,"state":{}}'), /unsupported/);
  assert.throws(
    () => S.deserialize('{"game":"japanese-bubble-simulator","version":3,"state":{}}'),
    /unsupported/
  );
});

test('whole-parcel sale quotes grow with the parcel share and worsen in the crash', () => {
  // The coefficient bound is still useful if whole-parcel sizing is ever
  // replaced by a quantity search.
  assert.ok(
    B.landSaleSizeSlippageBp <= (BP - B.sellTaxBp - B.maxLandSlippageBp) / 2
  );

  const state = fresh();
  const lots = { 'L-001': 1000, 'L-002': 4000, 'L-003': 5000 };
  for (const id of Object.keys(lots)) {
    const parcel = state.land.parcels[id];
    parcel.owned = true;
    parcel.book = lots[id];
    parcel.marketValue = lots[id];
  }
  sim.refresh(state);

  const small = sim.landParcelSaleQuote(state, 'L-001');
  const mid = sim.landParcelSaleQuote(state, 'L-002');
  const large = sim.landParcelSaleQuote(state, 'L-003');

  assert.equal(small.depthSlippageBp, expectedDepthSlippage(1));
  assert.equal(small.sizeSlippageBp, Math.round(B.landSaleSizeSlippageBp * 1000 / BP));
  assert.equal(mid.sizeSlippageBp, Math.round(B.landSaleSizeSlippageBp * 4000 / BP));
  assert.equal(large.sizeSlippageBp, Math.round(B.landSaleSizeSlippageBp * 5000 / BP));
  assert.ok(small.sizeSlippageBp < mid.sizeSlippageBp);
  assert.ok(mid.sizeSlippageBp < large.sizeSlippageBp);
  assert.ok(small.net < mid.net && mid.net < large.net);

  const sold = ok(A.sellLand(state, 'L-001'));
  assert.equal(sold.land.book, 9000);
  assert.equal(sold.land.parcels['L-001'].owned, false);
  assert.equal(sold.cash, state.cash + small.net);

  // The crash's shallow market makes the same parcel sale worse.
  const crisis = S.cloneState(state);
  crisis.t = 60;
  sim.loadEnv(crisis, 61);
  sim.refresh(crisis);
  const crash = sim.landParcelSaleQuote(crisis, 'L-003');
  assert.equal(crash.depthSlippageBp, expectedDepthSlippage(61));
  assert.ok(crash.depthSlippageBp > large.depthSlippageBp);
  assert.equal(crash.sizeSlippageBp, large.sizeSlippageBp);
  assert.ok(crash.net < large.net);
});
