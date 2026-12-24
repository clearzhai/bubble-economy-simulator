'use strict';

/*
 * Phase 2 tests: the player action layer on top of the Phase 1 core.
 *
 * Run: node --test tests/phase2.test.js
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

function fresh(seed = B.defaultSeed) {
  return S.initState(seed);
}

function ok(result) {
  assert.equal(result.ok, true, result.msg);
  return result.state;
}

function fails(result, pattern) {
  assert.equal(result.ok, false);
  if (pattern) assert.match(result.msg, pattern);
  return result.msg;
}

function setParcel(state, parcelId, book, marketValue = book) {
  const parcel = state.land.parcels[parcelId];
  parcel.book = book;
  parcel.marketValue = marketValue;
  parcel.pending = null;
  sim.refresh(state);
  return state;
}

// Reset the land ledger to one owned parcel (or none).
function setLand(state, book) {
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

test('buyLand buys one whole parcel by ID; invalid codes and inputs fail cleanly', () => {
  const state = fresh(12345);
  setParcel(state, 'L-006', 400);
  const before = json(state);

  const after = ok(A.buyLand(state, 'L-006'));
  assert.equal(after.cash, 600);
  assert.equal(after.land.book, 400);
  assert.equal(after.land.parcels['L-006'].owned, true);
  assert.equal(after.metrics.equity, 1000);
  assert.equal(after.turnLandBuy, 400);
  assert.equal(json(state), before, 'input state must not be mutated');
  fails(A.buyLand(after, 'L-006'), /已经持有/);

  for (const bad of [0, -1, 1.5, '100', 'L-999', 'S-001', null]) {
    fails(A.buyLand(state, bad));
    assert.equal(json(state), before);
  }
  fails(A.buyLand(state, 'L-005'), /现金不足/);
  assert.equal(json(state), before);
});

test('sellLand sells one whole parcel, pays tax plus slippage, and records the sale', () => {
  const state = setLand(fresh(12345), 1000);
  state.cash = 0;
  sim.refresh(state);
  const before = json(state);
  const parcelId = B.landParcels[0].id;
  const quote = sim.landParcelSaleQuote(state, parcelId);

  // Round 1 depth = 9000 -> 111bp depth slippage; the parcel is 100% of the
  // owned market value -> 1500bp size slippage; tax = 100bp.
  assert.equal(quote.gross, 1000);
  assert.equal(quote.depthSlippageBp, 111);
  assert.equal(quote.sizeSlippageBp, 1500);
  assert.equal(quote.tax, 10);
  assert.equal(quote.depthCost, 11);
  assert.equal(quote.sizeCost, 150);
  assert.equal(quote.net, 829);

  const after = ok(A.sellLand(state, parcelId));
  assert.equal(after.cash, 829);
  assert.equal(after.land.book, 0);
  assert.equal(after.land.parcels[parcelId].owned, false);
  assert.equal(after.debt.total, 0);
  assert.equal(after.metrics.equity, 829);
  assert.equal(after.turnLandSell, 1000);
  assert.equal(after.market.heat, state.market.heat, 'the heat effect waits for settlement');
  assert.equal(json(state), before, 'input state must not be mutated');

  fails(A.sellLand(state, 'L-999'), /未知/);
  fails(A.sellLand(state, 'S-001'), /未知/);
  fails(A.sellLand(fresh(12345), parcelId), /未持有/);
  fails(A.sellLand(state, 0));
  assert.equal(json(state), before);
});

test('buyStock records weighted average cost and sellStock realizes cash after tax', () => {
  let state = fresh(12345);
  state.cash = 2000;
  sim.refresh(state);
  const before = json(state);

  const bought = ok(A.buyStock(state, 'S-001', 10)); // 10 x 60
  assert.equal(bought.cash, 1400);
  assert.equal(bought.stocks[0].shares, 10);
  assert.equal(bought.stocks[0].avgCost, 60);
  assert.equal(bought.metrics.equity, 2000);
  assert.equal(json(state), before);

  // Mark the stock up, then buy another 10 at 120.
  let marked = S.cloneState(bought);
  marked.stocks[0].price = 120;
  sim.refresh(marked);
  const added = ok(A.buyStock(marked, 'S-001', 10));
  assert.equal(added.cash, 200);
  assert.equal(added.stocks[0].shares, 20);
  assert.equal(added.stocks[0].avgCost, 90); // (10*60 + 10*120) / 20

  const soldHalf = ok(A.sellStock(added, 'S-001', 5));
  assert.equal(soldHalf.cash, 794); // 200 + (600 - 6 tax)
  assert.equal(soldHalf.stocks[0].shares, 15);
  assert.equal(soldHalf.stocks[0].avgCost, 90);
  assert.equal(soldHalf.turnStockSell, 600);

  const soldAll = ok(A.sellStock(soldHalf, 'S-001', 15));
  assert.equal(soldAll.cash, 2576); // 794 + (1800 - 18 tax)
  assert.equal(soldAll.stocks[0].shares, 0);
  assert.equal(soldAll.stocks[0].avgCost, 0);
  assert.equal(soldAll.turnStockSell, 2400);
  assert.equal(soldAll.metrics.equity, 2576);

  fails(A.buyStock(fresh(12345), 'S-999', 1), /未知/);
  fails(A.buyStock(fresh(12345), 'A', 1), /未知/);
  fails(A.buyStock(fresh(12345), 'S-001', 0));
  fails(A.buyStock(fresh(12345), 'S-001', -1));
  fails(A.buyStock(fresh(12345), 'S-001', 1.5));
  fails(A.buyStock(fresh(12345), 'S-001', 17), /现金不足/); // 17 x 60 > 1000
  fails(A.sellStock(fresh(12345), 'S-001', 1), /超过/);
  fails(A.sellStock(added, 'S-999', 1), /未知/);
});

test('borrow respects collateral capacity and updates weighted rate and short share', () => {
  let state = setLand(fresh(12345), 1000);
  const before = json(state);

  // collateral 1050, ratio 70% -> capacity 735.
  assert.equal(sim.getAvailableBorrow(state), 735);
  const after = ok(A.borrow(state, 735));
  assert.equal(after.cash, 1735);
  assert.equal(after.debt.total, 735);
  assert.equal(after.debt.avgRateBp, B.rateBp(1));
  assert.equal(after.debt.shortRatioBp, B.newBorrowShortBp(1));
  assert.equal(after.metrics.equity, 2000);
  assert.equal(after.metrics.ltvBp, 7000);
  assert.equal(json(state), before, 'input state must not be mutated');

  fails(A.borrow(state, 736), /超过/);
  fails(A.borrow(state, 0));
  fails(A.borrow(state, -1));
  fails(A.borrow(state, 1.5));
  fails(A.borrow(fresh(12345), 1), /没有可新增借款额度/);

  // A second state with existing debt checks the weighted averages.
  let mixed = setLand(fresh(12345), 1000);
  setDebt(mixed, 300, 10, 1000);
  const capacity = sim.getAvailableBorrow(mixed);
  assert.equal(capacity, 435);
  const mixedAfter = ok(A.borrow(mixed, 435));
  assert.equal(mixedAfter.debt.total, 735);
  assert.equal(mixedAfter.debt.avgRateBp, Math.round((300 * 10 + 435 * 30) / 735));
  assert.equal(
    mixedAfter.debt.shortRatioBp,
    Math.round((300 * 1000 + 435 * 3500) / 735)
  );
});

test('stocks count as collateral for borrowing after the haircut', () => {
  const state = fresh(12345);
  const bought = ok(A.buyStock(state, 'S-001', 10)); // stock value 600, cash 400
  assert.equal(bought.metrics.stockValue, 600);
  assert.equal(bought.metrics.collateralValue, 300);
  assert.equal(sim.getAvailableBorrow(bought), 210);

  const borrowed = ok(A.borrow(bought, 210));
  assert.equal(borrowed.cash, 610);
  assert.equal(borrowed.debt.total, 210);
  assert.equal(borrowed.metrics.ltvBp, 7000);
  assert.equal(borrowed.metrics.equity, 1000);
});

test('actions use the environment loaded for the current round', () => {
  const state = fresh(12345);
  state.t = 60;
  sim.loadEnv(state, 61);
  setLand(state, 1000);
  sim.refresh(state);

  // Round 61's cache: 45% ratio, 85bp rate, 70% short target.
  assert.equal(state.metrics.envRound, 61);
  assert.equal(sim.getAvailableBorrow(state), 405);
  const after = ok(A.borrow(state, 1));
  assert.equal(after.debt.avgRateBp, B.rateBp(61));
  assert.equal(after.debt.shortRatioBp, B.newBorrowShortBp(61));
  assert.equal(after.env.round, 61, 'actions do not advance the environment');
});

test('when g is below r, more leverage produces a lower equity outcome', () => {
  function make(land, cash, debt, rate) {
    const state = fresh(12345);
    state.t = 62;
    sim.loadEnv(state, 63);
    setLand(state, land);
    state.cash = cash;
    // Keep short debt at zero so both cases consume the same noise draws.
    setDebt(state, debt, rate, 0);
    sim.refresh(state);
    return state;
  }

  // Same opening equity (2100); B carries 1000 of debt and 3x the land.
  const unlevered = make(1000, 1100, 0, 0);
  const levered = make(3000, 100, 1000, 85);
  assert.equal(unlevered.metrics.equity, 2100);
  assert.equal(levered.metrics.equity, 2100);

  const a = ok(A.settleTurn(unlevered));
  const b = ok(A.settleTurn(levered));
  assert.equal(a.over, false);
  assert.equal(b.over, false);
  assert.equal(a.lastTurn.g, b.lastTurn.g, 'same seed means the same land shock');
  assert.ok(a.lastTurn.g < B.rateBp(63), 'round 63 land growth is below the borrowing rate');
  assert.ok(b.metrics.equity < a.metrics.equity, 'leverage loses more when g < r');
  assert.ok(
    b.metrics.equity - levered.metrics.equity < a.metrics.equity - unlevered.metrics.equity
  );
});

test('repay lowers cash and debt, and clears debt structure when debt reaches zero', () => {
  let state = fresh(12345);
  state.cash = 500;
  setDebt(state, 400, 50, 4000);
  const before = json(state);

  const partial = ok(A.repay(state, 150));
  assert.equal(partial.cash, 350);
  assert.equal(partial.debt.total, 250);
  assert.equal(partial.debt.avgRateBp, 50);
  assert.equal(partial.debt.shortRatioBp, 4000);
  assert.equal(json(state), before);

  const cleared = ok(A.repay(partial, 250));
  assert.equal(cleared.cash, 100);
  assert.equal(cleared.debt.total, 0);
  assert.equal(cleared.debt.avgRateBp, 0);
  assert.equal(cleared.debt.shortRatioBp, 0);

  fails(A.repay(state, 501), /现金不足/);
  fails(A.repay(state, 450), /超过/);
  fails(A.repay(state, 0));
  fails(A.repay(state, 1.5));
});

test('the leverage loop: buy land, revalue, borrow more, buy more land', () => {
  const state = fresh(12345);
  setParcel(state, 'L-006', 500);
  const bought = ok(A.buyLand(state, 'L-006'));
  const firstCapacity = sim.getAvailableBorrow(bought);
  assert.equal(firstCapacity, 367);

  const settled = ok(A.settleTurn(bought));
  assert.equal(settled.t, 1);
  assert.equal(settled.history.length, 1);
  assert.ok(settled.land.book > 500);
  assert.ok(settled.metrics.equity > 1000);

  const secondCapacity = sim.getAvailableBorrow(settled);
  assert.ok(secondCapacity > firstCapacity, 'revaluation should raise borrowing capacity');

  const borrowed = ok(A.borrow(settled, secondCapacity));
  setParcel(borrowed, 'L-007', secondCapacity);
  const equityBeforeBuy = borrowed.metrics.equity;
  const landBeforeBuy = borrowed.land.book;
  const boughtAgain = ok(A.buyLand(borrowed, 'L-007'));
  assert.equal(boughtAgain.metrics.equity, equityBeforeBuy);
  assert.equal(boughtAgain.land.book, landBeforeBuy + secondCapacity);
  assert.ok(boughtAgain.debt.total === secondCapacity);

  const thirdCapacity = sim.getAvailableBorrow(boughtAgain);
  assert.ok(thirdCapacity > 0, 'buying land with borrowed money reopens capacity');
  const borrowedAgain = ok(A.borrow(boughtAgain, thirdCapacity));
  assert.equal(borrowedAgain.debt.total, secondCapacity + thirdCapacity);
  assert.ok(borrowedAgain.metrics.ltvBp <= B.collateralRatioBp(boughtAgain.metrics.envRound));
});

test('interest shortfall blocks normal actions until borrowToPay resolves it', () => {
  let state = fresh(12345);
  setLand(state, 2000);
  setDebt(state, 1000, 100);
  state.cash = 0;
  sim.refresh(state);

  const short = ok(A.settleTurn(state));
  assert.equal(short.flags.interestShort, true);
  assert.equal(short.flags.interestShortfall, 7);
  assert.equal(short.pendingSettlement.shortfall, 7);
  assert.equal(short.cash, -7, 'the dialog is shown while the interest is still unpaid');
  assert.equal(short.history.length, 0);
  assert.equal(short.over, false);
  const beforeResolution = json(short);

  for (const result of [
    A.buyLand(short, 1),
    A.sellLand(short, 1),
    A.buyStock(short, 'S-001', 1),
    A.sellStock(short, 'S-001', 1),
    A.borrow(short, 1),
    A.repay(short, 1),
    A.settleTurn(short)
  ]) {
    fails(result, /未付利息/);
    assert.equal(json(short), beforeResolution);
  }

  const resolved = ok(A.borrowToPay(short));
  assert.equal(resolved.t, 1, 'resolution completes the paused month without adding a round');
  assert.equal(resolved.flags.interestShort, false);
  assert.equal(resolved.flags.interestShortfall, 0);
  assert.equal(resolved.cash, 0);
  assert.equal(resolved.flags.defaultCount, 0);
  assert.equal(resolved.history.length, 1);
  assert.equal(resolved.env.round, 2);
  assert.equal(resolved.pendingSettlement, null);
  assert.equal(resolved.lastTurn.interestResolution, 'borrowToPay');
  assert.equal(resolved.lastTurn.interestShortfall, 7);
  assert.equal(resolved.lastTurn.interestPaid, resolved.lastTurn.interestDue);
  assert.equal(resolved.lastTurn.rollover.attempted, true);
  assert.equal(resolved.lastTurn.rollover.due, 60);
  assert.ok(resolved.debt.total > 0 && resolved.debt.total <= 1007);
  assert.equal(json(short), beforeResolution, 'input state must not be mutated');

  // After clearing the branch the next settlement is allowed again.
  assert.equal(A.settleTurn(resolved).ok, true);
});

test('defaultInterest capitalizes the gap and forces an immediate margin call', () => {
  // At 69.5% LTV, capitalizing the missed interest pushes LTV over 70%.
  let opening = fresh(12345);
  setLand(opening, 1000);
  opening.cash = 0;
  setDebt(opening, 730, 1000); // rent 2 - interest 73 = gap 71
  sim.refresh(opening);
  assert.ok(opening.metrics.ltvBp < 7000);

  const paused = ok(A.settleTurn(opening));
  assert.equal(paused.flags.interestShort, true);
  assert.equal(paused.cash, -71);
  assert.equal(paused.pendingSettlement.shortfall, 71);
  assert.equal(paused.over, false);
  const before = json(paused);

  const after = ok(A.defaultInterest(paused));
  assert.equal(after.t, 1);
  assert.equal(after.flags.interestShort, false);
  assert.equal(after.flags.interestShortfall, 0);
  assert.equal(after.flags.defaultCount, 1);
  assert.ok(after.cash >= 0, 'selling a whole parcel can leave excess cash');
  assert.equal(after.history.length, 1);
  assert.equal(after.lastTurn.interestResolution, 'default');
  assert.ok(after.land.book < 1000, 'the immediate margin sells land');
  assert.equal(after.over, false);
  assert.equal(
    after.lastTurn.ltvBp <= after.lastTurn.ltvLimitBp,
    true,
    'the margin call must restore LTV'
  );
  assert.ok(after.pendingSellImpact > 0, 'forced sale shock waits for the next heat period');
  assert.equal(json(paused), before, 'input state must not be mutated');

  fails(A.borrowToPay(after), /没有未付利息/);
});

test('actions reject any move once the game is over', () => {
  let state = fresh(12345);
  state.over = true;
  state.overReason = 'test';
  sim.refresh(state);

  fails(A.buyLand(state, 1), /结束/);
  fails(A.borrow(state, 1), /结束/);
  fails(A.settleTurn(state), /结束/);
  fails(A.borrowToPay(state), /结束/);
  fails(A.defaultInterest(state), /结束/);
});

test('the final-round interest branch finalizes only after resolution', () => {
  let state = fresh(12345);
  for (let i = 0; i < 71; i++) state = ok(A.settleTurn(state));
  setLand(state, 10000);
  state.land.apprFactorBp = B.apprFactorBp(71);
  state.cash = 0;
  setDebt(state, 4000, 1000);
  state.flags.interestShort = false;
  state.flags.interestShortfall = 0;
  sim.refresh(state);

  const ending = ok(A.settleTurn(state));
  assert.equal(ending.t, 72);
  assert.equal(ending.flags.interestShort, true);
  assert.equal(ending.cash, -383);
  assert.equal(ending.env.round, 72);
  assert.equal(ending.over, false);
  assert.equal(ending.history.length, 71, 'the ending month is still unbooked');
  assert.equal(ending.pendingSettlement.shortfall, 383);

  const resolved = ok(A.borrowToPay(ending));
  assert.equal(resolved.t, 72);
  assert.equal(resolved.env.round, 72);
  assert.equal(resolved.flags.interestShort, false);
  assert.equal(resolved.pendingSettlement, null);
  assert.equal(resolved.over, true, 'the closing verdict runs after resolution');
  assert.equal(resolved.flags.survived, true);
  assert.equal(resolved.history.length, 72, 'resolution must not add a 73rd round');
});

test('the same action sequence and seed reproduce exactly; dev benchmark uses actions', () => {
  function play(seed) {
    let state = fresh(seed);
    setParcel(state, 'L-006', 300);
    state = ok(A.buyLand(state, 'L-006'));
    state = ok(A.settleTurn(state));
    state = ok(A.borrow(state, 200));
    state = ok(A.buyStock(state, 'S-002', 1));
    state = ok(A.settleTurn(state));
    return state;
  }

  assert.equal(json(play(12345)), json(play(12345)));
  assert.notEqual(json(play(12345)), json(play(54321)));

  const benchmark = Game.dev.runTurns(72, { silent: true });
  assert.equal(benchmark.scenario, 'leverage');
  assert.equal(benchmark.state.over, true);
  assert.equal(benchmark.rows.length, benchmark.state.history.length);
});
