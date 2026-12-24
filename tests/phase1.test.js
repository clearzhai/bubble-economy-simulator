'use strict';

/*
 * Phase 1 tests for the pure simulation core.
 *
 * These tests load balance.js, state.js and simulate.js in a VM (no browser,
 * no DOM, no chart library). They are not part of the runtime file list.
 *
 * Run: node --test tests/phase1.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

function loadCore() {
  const sandbox = { console };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const file of ['js/balance.js', 'js/assets.js', 'js/state.js', 'js/simulate.js', 'js/actions.js', 'js/marketFixedData.js', 'js/marketData.js', 'js/overview.js', 'js/main.js']) {
    vm.runInContext(
      fs.readFileSync(path.join(ROOT, file), 'utf8'),
      sandbox,
      { filename: file }
    );
  }
  return sandbox.Game;
}

const Game = loadCore();
const B = Game.balance;
const sim = Game.sim;
const S = Game.state;

function json(value) {
  return JSON.stringify(value);
}

function fresh(seed = B.defaultSeed) {
  return S.initState(seed);
}

// Give one parcel a chosen book/market value and mark it owned.
function ownParcel(state, parcelId, book, marketValue = book) {
  const parcel = state.land.parcels[parcelId];
  parcel.owned = true;
  parcel.book = book;
  parcel.marketValue = marketValue;
  parcel.pending = null;
  sim.refresh(state);
  return state;
}

// Replace the whole land ledger with either no land or one owned parcel.
function setLandBook(state, book) {
  for (const def of B.landParcels) {
    const parcel = state.land.parcels[def.id];
    parcel.owned = false;
    parcel.book = def.initialValue;
    parcel.marketValue = def.initialValue;
    parcel.pending = null;
  }
  if (book > 0) ownParcel(state, B.landParcels[0].id, book);
  sim.refresh(state);
  return state;
}

// Build the loan ledger that backs a chosen aggregate debt structure.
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

function settle(state) {
  return sim.settleTurn(state);
}

function runSilent(start, turns) {
  let state = start;
  for (let i = 0; i < turns; i++) {
    if (state.over) break;
    state = settle(state);
  }
  return state;
}

test('initState returns the production start and a deterministic seed', () => {
  const a = fresh(12345);
  const b = fresh(12345);

  assert.equal(a.t, 0);
  assert.equal(a.cash, 1000);
  assert.equal(a.debt.total, 0);
  assert.equal(a.land.book, 0);
  assert.equal(a.market.indexLevel, 10000);
  assert.equal(a.market.heat, 0);
  assert.equal(a.over, false);
  assert.equal(a.flags.interestShort, false);
  assert.equal(a.stocks.length, B.stocks.length);
  assert.equal(json(a.stocks.map((s) => s.id)), json(B.stocks.map((d) => d.id)));
  assert.equal(
    json(a.stocks.map((s) => s.price)),
    json(B.stocks.map((d) => S.initialPrice(10000, d.betaBp)))
  );
  assert.equal(a.metrics.equity, 1000);
  assert.equal(a.metrics.collateralValue, 0);
  assert.equal(a.metrics.ltvBp, 0);
  assert.equal(a.metrics.envRound, 1);
  assert.equal(a.metrics.ltvLimitBp, B.collateralRatioBp(1));

  assert.equal(json(a), json(b));
  assert.notEqual(a.rngSeed, fresh(999).rngSeed);
  sim.assertSafe(a);
});

test('round labels map round 1 to 1985-01 and round 72 to 1990-12', () => {
  assert.equal(S.roundLabel(1), '1985-01');
  assert.equal(S.roundLabel(2), '1985-02');
  assert.equal(S.roundLabel(12), '1985-12');
  assert.equal(S.roundLabel(13), '1986-01');
  assert.equal(S.roundLabel(72), '1990-12');
});

test('1-based environment boundaries put rounds 1-24 / 25-60 / 61-72 in the right acts', () => {
  assert.equal(B.actOf(24), 1);
  assert.equal(B.actOf(25), 2);
  assert.equal(B.actOf(60), 2);
  assert.equal(B.actOf(61), 3);
  assert.equal(B.actOf(72), 3);

  assert.equal(B.rateBp(24), 30);
  assert.equal(B.rateBp(25), 40);
  assert.equal(B.rateBp(60), 40);
  assert.equal(B.rateBp(61), 85);

  assert.equal(B.collateralRatioBp(60), 7000);
  assert.equal(B.collateralRatioBp(61), 4500);
  assert.equal(B.apprFactorBp(24), 10500);
  assert.equal(B.apprFactorBp(25), 11000);
  assert.equal(B.apprFactorBp(60), 11000);
  assert.equal(B.apprFactorBp(61), 9000);

  assert.equal(B.baseG(60), 190);
  assert.equal(B.baseG(61), -3000);
  assert.equal(B.baseG(62), -2500);
  assert.equal(B.baseG(63), -60);
});

test('equity, collateral, LTV and capacity use the documented identities', () => {
  const state = fresh(12345);
  state.cash = 200;
  setLandBook(state, 1000);
  state.land.apprFactorBp = B.apprFactorBp(1);
  state.stocks[0].shares = 10;
  state.stocks[0].price = 100;
  state.stocks[0].avgCost = 100;
  setDebt(state, 500, 50);
  sim.refresh(state);

  const m = state.metrics;
  assert.equal(m.stockValue, 1000);
  assert.equal(m.landCollateral, 1050);
  assert.equal(m.stockCollateral, 500);
  assert.equal(m.collateralValue, 1550);
  assert.equal(m.equity, 1700);
  assert.equal(m.ltvBp, Math.round(500 * 10000 / 1550));
  assert.equal(m.debtCapacity, Math.floor(1550 * 7000 / 10000));
  assert.equal(m.availableBorrow, m.debtCapacity - 500);
  assert.equal(m.interestDue, 3);
  assert.equal(m.rent, 2);
  assert.equal(m.dividend, 2);
  assert.equal(m.monthlyIncome, 4);
  assert.equal(m.interestCoverBp, Math.round(4 * 10000 / 3));
});

test('income is credited before interest; a cash shortfall pauses at step 3', () => {
  let state = fresh(12345);
  setLandBook(state, 2000);
  setDebt(state, 1000, 100);
  state.cash = 0;
  sim.refresh(state);

  // rent = round(2000 * 200 / 120000) = 3
  // interest = round(1000 * 100 / 10000) = 10
  const after = settle(state);
  assert.equal(after.t, 1);
  assert.equal(after.history.length, 0, 'the month is not booked until the prompt is resolved');
  assert.equal(after.lastTurn, null);
  assert.equal(after.pendingSettlement.rent, 3);
  assert.equal(after.pendingSettlement.dividend, 0);
  assert.equal(after.pendingSettlement.interestDue, 10);
  assert.equal(after.pendingSettlement.shortfall, 7);
  assert.equal(after.cash, -7, 'the unpaid interest is visible as negative cash');
  assert.equal(after.flags.interestShort, true);
  assert.equal(after.flags.interestShortfall, 7);
  assert.equal(after.env.round, 1, 'environment is still the current round while paused');
  assert.equal(after.land.book, 2000, 'step 6 has not run yet');
  assert.equal(after.market.heat, 0, 'step 5 has not run yet');
  assert.equal(after.market.indexLevel, 10000, 'step 7 has not run yet');

  // No free new month while the interest branch is unresolved.
  const blocked = settle(after);
  assert.equal(json(blocked), json(after));
  assert.equal(blocked.t, 1);
  assert.equal(blocked.history.length, 0);
});

test('a solvent month pays rent + dividends and then interest', () => {
  let state = fresh(12345);
  setLandBook(state, 2000);
  setDebt(state, 1000, 100);
  state.cash = 100;
  state.stocks[0].shares = 10;
  state.stocks[0].price = 100;
  state.stocks[0].avgCost = 100;
  sim.refresh(state);

  const after = settle(state);
  // rent 3 + dividend round(1000 * 200 / 120000)=2; interest 10.
  assert.equal(after.lastTurn.rent, 3);
  assert.equal(after.lastTurn.dividend, 2);
  assert.equal(after.lastTurn.interestDue, 10);
  assert.equal(after.lastTurn.interestPaid, 10);
  assert.equal(after.lastTurn.interestShortfall, 0);
  assert.equal(after.cash, 95);
  assert.equal(after.flags.interestShort, false);
  assert.equal(after.lastTurn.marginCalled, false);
});

test('g includes heat and the booked land value is rounded from g', () => {
  let base = fresh(12345);
  setLandBook(base, 1000);
  base.market.heat = 0;
  sim.refresh(base);

  let hot = S.cloneState(base);
  hot.market.heat = 10000;
  sim.refresh(hot);

  const baseAfter = settle(base);
  const hotAfter = settle(hot);

  // Step 5 runs before g, so the active heat includes this round's liquidity
  // flow and the current-round flow counters.
  assert.equal(baseAfter.lastTurn.heat, 50);
  assert.equal(hotAfter.lastTurn.heat, B.heatCap);
  assert.equal(
    baseAfter.lastTurn.g,
    B.baseG(1) + Math.round(B.lambdaHeatBp * baseAfter.lastTurn.heat / 10000) + baseAfter.lastTurn.noiseLandBp
  );
  assert.equal(
    hotAfter.lastTurn.g,
    B.baseG(1) + Math.round(B.lambdaHeatBp * hotAfter.lastTurn.heat / 10000) + hotAfter.lastTurn.noiseLandBp
  );
  assert.equal(
    baseAfter.land.book,
    Math.round(1000 * (10000 + baseAfter.lastTurn.g) / 10000)
  );
});

test('land marks peak above 2x and Act 3 removes more than half from the peak', () => {
  let peak = 1;
  for (let round = 1; round <= 60; round++) {
    peak *= 1 + B.baseG(round) / 10000;
  }
  let trough = peak;
  for (let round = 61; round <= B.TURNS_MAX; round++) {
    trough *= 1 + B.baseG(round) / 10000;
  }

  assert.ok(peak > 2, 'land peak should be > 2x: ' + peak);
  assert.ok(trough / peak < 0.5, 'peak-to-trough should be > 50%: ' + trough / peak);

  const state = fresh(12345);
  state.t = 60;
  sim.loadEnv(state, 61);
  setLandBook(state, 1000);
  sim.refresh(state);
  const crash = settle(state);
  assert.equal(
    crash.lastTurn.g,
    B.baseG(61) + Math.round(B.lambdaHeatBp * crash.lastTurn.heat / 10000) + crash.lastTurn.noiseLandBp
  );
  assert.ok(crash.lastTurn.g < B.rateBp(61), 'Act 3 g should be below r');
  assert.equal(crash.lastTurn.ltvLimitBp, B.collateralRatioBp(61));
});

test('margin call sells whole land parcels and restores LTV, using the settled price', () => {
  let state = fresh(12345);
  state.t = 60;
  sim.loadEnv(state, 61);
  setLandBook(state, 2000);
  state.cash = 500;
  setDebt(state, 800, 35);
  sim.refresh(state);
  const beforeJson = json(state);
  const parcelId = B.landParcels[0].id;

  const after = settle(state);
  const g = after.lastTurn.g;
  const markedBook = Math.round(2000 * (10000 + g) / 10000);

  // Recreate the pre-sale round-61 quote (the settled state now carries env 62).
  const quoteState = S.cloneState(state);
  quoteState.land.parcels[parcelId].book = markedBook;
  quoteState.land.parcels[parcelId].marketValue = markedBook;
  sim.loadEnv(quoteState, 61);
  sim.refresh(quoteState);
  const quote = sim.landParcelSaleQuote(quoteState, parcelId);
  const expectedDebt = 800 - Math.min(quote.net, 800);

  assert.equal(after.lastTurn.marginCalled, true);
  assert.equal(after.lastTurn.landBookSold, markedBook, 'the whole parcel is sold');
  assert.equal(after.lastTurn.stockSoldGross, 0);
  assert.equal(after.land.book, 0);
  assert.equal(after.debt.total, expectedDebt);
  assert.equal(after.lastTurn.ltvBp <= after.lastTurn.ltvLimitBp, true);
  assert.equal(after.over, false);
  assert.equal(
    after.lastTurn.g,
    B.baseG(61) + Math.round(B.lambdaHeatBp * after.lastTurn.heat / 10000) + after.lastTurn.noiseLandBp
  );
  assert.equal(
    after.pendingSellImpact,
    Math.round(B.betaBp * after.lastTurn.landBookSold / B.heatScaler)
  );
  assert.equal(json(state), beforeJson, 'settleTurn must not mutate its input');
});

test('margin call sells stocks before land and can stop after a partial stock sale', () => {
  let state = fresh(12345);
  state.t = 60;
  sim.loadEnv(state, 61);
  setLandBook(state, 2000);
  state.cash = 1000;
  setDebt(state, 3000, 30);
  state.stocks[0].shares = 100;
  state.stocks[0].price = 100;
  state.stocks[0].avgCost = 100;
  sim.refresh(state);

  const after = settle(state);
  const soldShares = 100 - after.stocks[0].shares;
  const settledPrice = after.stocks[0].price;

  assert.equal(after.lastTurn.marginCalled, true);
  assert.ok(soldShares > 0);
  assert.ok(soldShares < 100);
  assert.equal(
    after.lastTurn.stockSoldGross,
    soldShares * settledPrice,
    'the margin sale uses the price updated in step 7'
  );
  assert.equal(after.lastTurn.landBookSold, 0);
  assert.equal(after.lastTurn.ltvBp <= after.lastTurn.ltvLimitBp, true);
  assert.equal(after.over, false);
  assert.equal(after.lastTurn.stockSales.length, 1);
  assert.equal(
    after.pendingSellImpact,
    Math.round(B.betaBp * after.lastTurn.stockSoldGross / B.heatScaler)
  );
});

test('margin failure after selling everything is bankruptcy', () => {
  let state = fresh(12345);
  state.t = 60;
  sim.loadEnv(state, 61);
  setLandBook(state, 2000);
  state.cash = 1000;
  setDebt(state, 2000, 35);
  sim.refresh(state);

  const after = settle(state);
  const markedBook = Math.round(2000 * (10000 + after.lastTurn.g) / 10000);

  assert.equal(after.lastTurn.marginCalled, true);
  assert.equal(after.lastTurn.landBookSold, markedBook);
  assert.equal(after.land.book, 0);
  assert.ok(after.debt.total > 0);
  assert.equal(after.over, true);
  assert.match(after.overReason, /追保失败/);
  assert.equal(after.flags.survived, false);
  assert.equal(sim.isMarginBreach(after), true);
});

test('72 settlements: 71 normal rounds plus the final round, with no 73rd', () => {
  let state = fresh(12345);
  for (let i = 0; i < B.TURNS_MAX; i++) {
    assert.equal(state.over, false, 'over before round ' + (i + 1));
    state = settle(state);
    assert.equal(state.t, i + 1);
  }

  assert.equal(state.t, 72);
  assert.equal(state.over, true);
  assert.equal(state.flags.survived, true);
  assert.equal(state.overReason, '');
  assert.equal(state.history.length, 72);
  assert.equal(state.history[0].round, 1);
  assert.equal(state.history[0].date, '1985-01');
  assert.equal(state.history[71].round, 72);
  assert.equal(state.history[71].date, '1990-12');
  assert.equal(new Set(state.history.map((h) => h.date)).size, 72);

  const again = settle(state);
  assert.equal(json(again), json(state));
  assert.equal(again.t, 72);
  assert.equal(again.history.length, 72);
});

test('same seed is reproducible; a different seed changes the noise path', () => {
  const a = runSilent(fresh(12345), 72);
  const b = runSilent(fresh(12345), 72);
  const c = runSilent(fresh(54321), 72);

  assert.equal(json(a), json(b));
  assert.notEqual(json(a.history.map((h) => h.g)), json(c.history.map((h) => h.g)));
});

test('the fuse clamps extreme but finite values and throws on NaN / non-integers', () => {
  const state = fresh(12345);
  state.cash = B.maxAmount + 123;
  state.market.heat = B.heatCap + 500;
  const fused = sim.fuse(state);
  assert.equal(fused.cash, B.maxAmount);
  assert.equal(fused.market.heat, B.heatCap);
  sim.assertSafe(fused);

  const nanState = fresh(12345);
  nanState.cash = NaN;
  assert.throws(() => sim.fuse(nanState), /not finite/);

  const floatState = fresh(12345);
  floatState.loans.contracts = [{
    id: 'D-001', productId: 'B-002', principal: 1.5, rateBp: 0,
    shortBp: 0, collateralId: null, openedRound: 1
  }];
  assert.throws(() => sim.fuse(floatState), /not an integer/);

  const broken = fresh(12345);
  broken.cash = -1;
  assert.throws(() => sim.assertCore(broken), /cash must be/);
});

test('the dev leverage benchmark rises then goes bankrupt in the crash', () => {
  const result = Game.dev.runTurns(72, { silent: true });
  const state = result.state;
  const rows = result.rows;

  assert.equal(result.scenario, 'leverage');
  assert.ok(rows.length > 0);
  const peak = rows.reduce((best, row) => row.equity > best.equity ? row : best, rows[0]);
  assert.ok(peak.equity > 1000, 'equity should rise during the boom');
  assert.ok(rows.some((row) => row.g < B.rateBp(row.t)), 'g should fall under r');
  assert.equal(state.over, true);
  assert.equal(state.flags.survived, false);
  assert.match(state.overReason, /资不抵债|追保失败/);
  assert.ok(state.history.length < B.TURNS_MAX, 'leverage should break before the quiet finale');
  assert.equal(state.history.length, state.t);
  assert.equal(rows.length, state.t);
  assert.ok(rows.every((row) => Number.isFinite(row.g)));
  assert.ok(rows.every((row) => typeof row.event === 'string'));
  assert.ok(rows.some((row) => row.event.length > 0), 'scripted news is injected');
  assert.ok(rows.every((row) => row.heat >= 0 && row.heat <= B.heatCap));
  assert.ok(rows.some((row) => row.heat > 0), 'the heat step is live');
});

test('the untouched start survives 72 settlements; the 72nd closes the game', () => {
  const result = Game.dev.runTurns(72, { scenario: 'start', silent: true });
  assert.equal(result.scenario, 'start');
  assert.equal(result.rows.length, 72);
  assert.equal(result.state.t, 72);
  assert.equal(result.state.over, true);
  assert.equal(result.state.flags.survived, true);
  assert.equal(Game.main.getState().t, 0, 'dev runs must not mutate the production start');
});

test('dev rows expose the required table columns', () => {
  const result = Game.dev.runTurns(1, { scenario: 'start', silent: true });
  assert.equal(
    Object.keys(result.rows[0]).join(','),
    't,g,book,equity,debt,LTV,cash,heat,event'
  );
  assert.equal(result.rows[0].event, '泡沫前夜');
});

test('unpaid interest in the ending round pauses before finalizing', () => {
  // Start with a coherent 71-round state so history/t are real.
  let state = runSilent(fresh(12345), 71);
  setLandBook(state, 10000);
  state.land.apprFactorBp = B.apprFactorBp(71);
  state.cash = 0;
  setDebt(state, 4000, 1000);
  sim.refresh(state);
  assert.equal(state.env.round, 72);

  // rent 17, interest 400 -> gap 383; LTV is still inside the 45% limit.
  const after = settle(state);
  assert.equal(after.t, 72);
  assert.equal(after.env.round, 72);
  assert.equal(after.flags.interestShort, true);
  assert.equal(after.flags.interestShortfall, 383);
  assert.equal(after.pendingSettlement.rent, 17);
  assert.equal(after.pendingSettlement.interestDue, 400);
  assert.equal(after.cash, -383);
  assert.equal(after.over, false);
  assert.equal(after.flags.survived, false);
  assert.equal(after.history.length, 71, 'the ending month is booked after resolution');
  assert.equal(after.lastTurn.round, 71);

  const blocked = settle(after);
  assert.equal(json(blocked), json(after));
});

test('deterministic random states never produce NaN, negative cash, or an open margin breach', () => {
  let randomState = 0xC0FFEE;
  const nextRandom = () => {
    randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
    return randomState / 4294967296;
  };
  const rnd = (n) => Math.floor(nextRandom() * n);

  for (let i = 0; i < 300; i++) {
    const state = fresh(i + 1);
    state.t = rnd(72);
    sim.loadEnv(state, Math.min(state.t + 1, B.TURNS_MAX));
    state.cash = rnd(100000);
    setLandBook(state, rnd(100000));
    setDebt(
      state,
      rnd(120000),
      rnd(B.rateCapBp + 1),
      rnd(B.shortRatioCapBp + 1)
    );
    state.market.heat = rnd(B.heatCap + 1);
    state.pendingSellImpact = rnd(10000);
    for (const stock of state.stocks) {
      stock.shares = rnd(200);
      stock.price = 1 + rnd(500);
      stock.avgCost = rnd(500);
    }
    sim.refresh(state);
    const before = json(state);
    const after = settle(state);

    assert.equal(json(state), before, 'input must stay untouched');
    sim.assertSafe(after);
    if (after.flags.interestShort) {
      assert.ok(after.cash < 0, 'paused interest shortfalls show as negative cash');
    } else {
      assert.ok(after.cash >= 0);
    }
    if (!after.flags.interestShort && !after.over && after.lastTurn) {
      assert.ok(
        after.lastTurn.ltvBp <= after.lastTurn.ltvLimitBp,
        'a completed month must have restored LTV'
      );
    }
    assert.ok(Number.isFinite(after.metrics.equity));
  }
});

test('the leverage benchmark is robust across many seeds and reproducible', () => {
  const seeds = [1, 2, 3, 7, 42, 999, 2024, 12345];
  for (const seed of seeds) {
    const result = Game.dev.runTurns(72, { seed, silent: true });
    assert.equal(result.scenario, 'leverage');
    sim.assertSafe(result.state);
    assert.equal(result.rows.length, result.state.t);
    assert.ok(result.state.over || result.state.flags.interestShort);
    assert.ok(result.rows.every((row) => Number.isFinite(row.g)));
    assert.ok(result.rows.every((row) => row.cash >= 0 && row.debt >= 0));
  }

  const a = Game.dev.runTurns(72, { seed: 7, silent: true });
  const b = Game.dev.runTurns(72, { seed: 7, silent: true });
  assert.equal(json(a.state), json(b.state));
  assert.equal(json(a.rows), json(b.rows));
});
