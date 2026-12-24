'use strict';

/*
 * Asset registry and ID-based backend interfaces:
 * stocks / land parcels / bank products / news / whole-parcel trading.
 *
 * Run: node --test tests/assets.test.js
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
const B = Game.balance;
const A = Game.actions;
const S = Game.state;
const sim = Game.sim;
const assets = Game.assets;

function fresh(seed = B.defaultSeed) {
  return S.initState(seed);
}

function ok(result) {
  assert.equal(result.ok, true, result.msg);
  return result.state;
}

function fails(result, pattern) {
  assert.equal(result.ok, false);
  assert.match(result.msg, pattern);
}

test('the registry has unique typed IDs for stocks, land, bank products and news', () => {
  const ids = assets.ids();
  assert.equal(new Set(ids).size, ids.length, 'asset IDs must be unique');
  assert.equal(assets.list('stock').length, 12);
  assert.equal(assets.list('land').length, 8);
  assert.equal(assets.list('product').length, 4);
  assert.equal(assets.list('news').length, B.events.length);

  for (const def of assets.list('stock')) {
    assert.match(def.id, /^S-\d{3}$/);
    assert.equal(assets.typeOf(def.id), 'stock');
    assert.ok(def.ticker && def.name);
  }
  for (const def of assets.list('land')) {
    assert.match(def.id, /^L-\d{3}$/);
    assert.equal(assets.typeOf(def.id), 'land');
    assert.ok(def.x >= 0 && def.x <= 1000 && def.y >= 0 && def.y <= 1000);
  }
  for (const def of assets.list('product')) {
    assert.match(def.id, /^B-\d{3}$/);
    assert.equal(assets.typeOf(def.id), 'product');
    assert.ok(def.category === 'loan' || def.category === 'service');
  }
  for (const def of assets.list('news')) {
    assert.match(def.id, /^N-\d{3}$/);
    assert.equal(assets.typeOf(def.id), 'news');
  }

  assert.equal(assets.has('L-001'), true);
  assert.equal(assets.get('L-001').type, 'land');
  assert.equal(assets.get('L-999'), null);
  assert.equal(assets.require('S-001', 'stock').ticker, 'A');
  assert.throws(() => assets.require('L-001', 'stock'), /not a stock/);
  assert.throws(() => assets.require('X-001'), /unknown asset id/);
});

test('land queries expose every parcel and the map pin list', () => {
  const state = fresh();
  const list = Game.land.list(state);
  assert.equal(list.length, 8);
  assert.ok(list.every((p) => p.owned === false));
  assert.equal(Game.land.owned(state).length, 0);

  const pins = Game.land.pins(state);
  assert.equal(pins.length, 8);
  assert.equal(pins[0].id, 'L-001');
  assert.equal(typeof pins[0].x, 'number');
  assert.equal(typeof pins[0].y, 'number');

  const detail = Game.land.get(state, 'L-006');
  assert.equal(detail.name, B.landParcels[5].name);
  assert.equal(detail.book, B.landParcels[5].initialValue);
  assert.throws(() => Game.land.get(state, 'L-999'), /unknown asset id/);
});

test('land is bought and sold only as a whole parcel by ID', () => {
  const state = fresh();
  const before = JSON.stringify(state);
  assert.equal(Game.land.owned(state).length, 0);

  const bought = ok(A.buyLand(state, 'L-006'));
  assert.equal(bought.land.book, 350);
  assert.equal(bought.land.parcels['L-006'].owned, true);
  assert.equal(bought.cash, 650);
  assert.equal(JSON.stringify(state), before, 'actions must not mutate input state');

  fails(A.buyLand(bought, 'L-006'), /已经持有/);
  fails(A.buyLand(state, 'L-999'), /未知的地产编码/);
  fails(A.buyLand(state, 'S-001'), /未知的地产编码/);
  fails(A.buyLand(state, 350), /未知的地产编码/);

  const quote = sim.landParcelSaleQuote(bought, 'L-006');
  const sold = ok(A.sellLand(bought, 'L-006'));
  assert.equal(sold.land.parcels['L-006'].owned, false);
  assert.equal(sold.land.book, 0);
  assert.equal(sold.cash, bought.cash + quote.net);
  fails(A.sellLand(sold, 'L-006'), /未持有/);
  fails(A.sellLand(state, 'L-006'), /未持有/);
});

test('a land valuation is pending for one round, then becomes the parcel market value', () => {
  let state = ok(A.buyLand(fresh(), 'L-006'));
  const bookBefore = state.land.parcels['L-006'].book;
  const expected = Math.round(bookBefore * state.env.apprFactorBp / 10000);

  state = ok(A.requestLandValuation(state, 'L-006'));
  assert.equal(state.land.parcels['L-006'].pending.value, expected);
  assert.equal(state.land.parcels['L-006'].pending.round, 1);
  assert.equal(Game.land.get(state, 'L-006').pending.value, expected);

  fails(A.requestLandValuation(state, 'L-006'), /已在公示/);
  fails(A.sellLand(state, 'L-006'), /公示/);

  const after = ok(A.settleTurn(state));
  assert.equal(after.t, 1);
  assert.equal(after.land.parcels['L-006'].pending, null);
  assert.equal(after.land.parcels['L-006'].marketValue, expected);

  const sold = ok(A.sellLand(after, 'L-006'));
  assert.equal(sold.land.parcels['L-006'].owned, false);
  assert.equal(sold.land.parcels['L-006'].pending, null);
});

test('bank products expose capacity, rate, short share and the loan ledger', () => {
  const state = fresh();
  const products = Game.bank.products(state);
  assert.equal(products.length, 4);
  assert.equal(
    JSON.stringify(products.map((p) => p.name)),
    JSON.stringify(['短期无抵押借贷', '地产借贷', '地产出售', '股票抵押借贷'])
  );
  const unsecured = Game.bank.product(state, 'B-001');
  assert.equal(unsecured.capacity, 300); // 30% of 1000 equity, no debt
  assert.equal(unsecured.rateBp, B.rateBp(1) + B.bankProducts[0].rateSpreadBp);
  assert.equal(unsecured.shortBp, 10000);
  assert.equal(Game.bank.product(state, 'B-002').capacity, 0);
  assert.equal(Game.bank.product(state, 'B-003').type, 'service');

  const borrowed = ok(A.borrowProduct(state, 'B-001', 200));
  assert.equal(borrowed.cash, 1200);
  assert.equal(borrowed.debt.total, 200);
  assert.equal(borrowed.loans.contracts.length, 1);
  assert.equal(borrowed.loans.contracts[0].id, 'D-001');
  assert.equal(borrowed.loans.contracts[0].productId, 'B-001');
  assert.equal(borrowed.loans.contracts[0].collateralId, null);
  assert.equal(borrowed.loans.contracts[0].principal, 200);

  const ledger = Game.bank.ledger(borrowed);
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].productName, '短期无抵押借贷');
  assert.equal(ledger[0].principal, 200);
  assert.equal(Game.bank.products(borrowed).find((p) => p.id === 'B-001').capacity, 100);
});

test('bank product borrowing validates collateral, locks it and releases it on repayment', () => {
  let state = ok(A.buyLand(fresh(), 'L-006'));
  const landCapacity = Game.bank.product(state, 'B-002').capacity;
  assert.ok(landCapacity > 0);

  fails(A.borrowProduct(state, 'B-002', 1), /有效的地产编码/);
  fails(A.borrowProduct(state, 'B-002', landCapacity + 1, 'L-006'), /上限/);
  fails(A.borrowProduct(state, 'B-002', 1, 'L-007'), /尚未持有/);

  const borrowed = ok(A.borrowProduct(state, 'B-002', 200, 'L-006'));
  assert.equal(borrowed.cash, state.cash + 200);
  assert.equal(borrowed.loans.contracts[0].collateralId, 'L-006');
  assert.equal(Game.bank.collateralOptions(borrowed, 'B-002').length, 0);
  fails(A.sellLand(borrowed, 'L-006'), /抵押锁定/);
  fails(A.borrowProduct(borrowed, 'B-002', 1, 'L-006'), /已被其他贷款抵押/);

  const repaid = ok(A.repayLoan(borrowed, 'D-001', 200));
  assert.equal(repaid.debt.total, 0);
  assert.equal(repaid.loans.contracts.length, 0);
  assert.equal(Game.bank.collateralOptions(repaid, 'B-002').length, 1);
  assert.equal(ok(A.sellLand(repaid, 'L-006')).land.book, 0);
});

test('stock collateral loans lock the pledged stock until the contract is repaid', () => {
  let state = ok(A.buyStock(fresh(), 'S-001', 10)); // 600 stock value, 400 cash
  const capacity = Game.bank.product(state, 'B-004').capacity;
  assert.equal(capacity, 210);

  fails(A.borrowProduct(state, 'B-004', 1), /有效的股票编码/);
  fails(A.borrowProduct(state, 'B-004', capacity + 1, 'S-001'), /上限/);

  const borrowed = ok(A.borrowProduct(state, 'B-004', 200, 'S-001'));
  assert.equal(borrowed.loans.contracts[0].collateralId, 'S-001');
  fails(A.sellStock(borrowed, 'S-001', 1), /质押锁定/);

  const repaid = ok(A.repayLoan(borrowed, 'D-001', 200));
  assert.equal(repaid.loans.contracts.length, 0);
  assert.equal(ok(A.sellStock(repaid, 'S-001', 1)).stocks[0].shares, 9);
});

test('bank product validation rejects wrong products and amounts', () => {
  const state = fresh();
  fails(A.borrowProduct(state, 'B-003', 100), /不是借贷产品/);
  fails(A.borrowProduct(state, 'B-999', 100), /未知的银行产品编码/);
  fails(A.borrowProduct(state, 'B-001', 0), /正整数/);
  fails(A.borrowProduct(state, 'B-001', 301), /上限/);
  fails(A.borrowProduct(state, 'B-001', 100, 'L-006'), /无需抵押物/);
  fails(A.borrowProduct(state, 'B-004', 1, 'S-001'), /上限|未持有|没有可新增/);
});

test('current market news is queryable by ID, has unread state, and does not leak future events', () => {
  let state = fresh();
  const initial = Game.news.list(state);
  assert.equal(initial.length, 1);
  assert.equal(initial[0].id, 'N-001');
  assert.equal(initial[0].title, '泡沫前夜');
  assert.equal(initial[0].read, false);
  assert.equal(Game.news.unreadCount(state), 1);

  fails(A.markNewsRead(state, 'N-002'), /尚未发布/);
  fails(A.markNewsRead(state, 'N-999'), /尚未发布/);

  state = ok(A.markNewsRead(state, 'N-001'));
  assert.equal(Game.news.unreadCount(state), 0);
  assert.equal(Game.news.get(state, 'N-001').read, true);
  assert.equal(A.markNewsRead(state, 'N-001').ok, true, 'marking read is idempotent');

  state.t = 6;
  sim.loadEnv(state, 7);
  sim.refresh(state);
  const later = Game.news.list(state);
  assert.equal(JSON.stringify(later.map((n) => n.id)), JSON.stringify(['N-001', 'N-002']));
  assert.equal(Game.news.unreadCount(state), 1);
  assert.equal(later[1].read, false);

  const allRead = ok(A.markAllNewsRead(state));
  assert.equal(Game.news.unreadCount(allRead), 0);
  assert.equal(Game.news.list(allRead).every((n) => n.read), true);
});

test('save/load keeps parcel ownership, loan contracts, valuation state and read news', () => {
  let state = ok(A.buyLand(fresh(), 'L-006'));
  state = ok(A.borrow(state, 100));
  state = ok(A.requestLandValuation(state, 'L-006'));
  state = ok(A.markNewsRead(state, 'N-001'));
  const text = S.serialize(state);
  const loaded = S.deserialize(text);
  assert.equal(JSON.stringify(loaded), JSON.stringify(state));
  assert.equal(loaded.land.parcels['L-006'].owned, true);
  assert.equal(loaded.land.parcels['L-006'].pending.value, state.land.parcels['L-006'].pending.value);
  assert.equal(loaded.loans.contracts[0].id, 'D-001');
  assert.equal(loaded.flags.readNews['N-001'], true);
  assert.equal(Game.news.unreadCount(loaded), 0);
});
