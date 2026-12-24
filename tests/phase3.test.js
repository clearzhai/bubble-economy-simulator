'use strict';

/*
 * Phase 3 tests: pure state -> HTML rendering.
 * DOM click wiring is exercised in the browser smoke test.
 *
 * Run: node --test tests/phase3.test.js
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
const S = Game.state;
const sim = Game.sim;
const A = Game.actions;

function json(value) {
  return JSON.stringify(value);
}

function fresh(seed = B.defaultSeed) {
  return S.initState(seed);
}

function setLand(state, book) {
  for (const def of B.landParcels) {
    const parcel = state.land.parcels[def.id];
    parcel.owned = false;
    parcel.book = def.initialValue;
    parcel.marketValue = def.initialValue;
    parcel.pending = null;
  }
  const parcel = state.land.parcels[B.landParcels[0].id];
  parcel.owned = true;
  parcel.book = book;
  parcel.marketValue = book;
  sim.refresh(state);
  return state;
}

function setDebt(state, total, rateBp) {
  state.loans.contracts = [{
    id: 'D-001',
    productId: 'B-002',
    principal: total,
    rateBp,
    shortBp: 0,
    collateralId: null,
    openedRound: 1
  }];
  state.loans.nextId = 2;
  sim.refresh(state);
  return state;
}

function pausedState() {
  const state = fresh();
  setLand(state, 2000);
  setDebt(state, 1000, 100);
  state.cash = 0;
  sim.refresh(state);
  const result = A.settleTurn(state);
  assert.equal(result.ok, true, result.msg);
  assert.equal(result.state.flags.interestShort, true);
  return result.state;
}

test('the initial overview renders the terminal dashboard without developer labels or trade forms', () => {
  const state = fresh();
  const before = json(state);
  const html = Game.render.app(state);

  assert.equal(typeof html, 'string');
  assert.equal(Game.main.phase, '4');
  assert.match(html, /泡沫纪元/);
  assert.match(html, /本月结算/);
  assert.match(html, /股票综合指数/);
  assert.match(html, /id="overview-chart-slot"/);
  assert.match(html, /第 <strong>1<\/strong><i>\/ 72<\/i>/);

  assert.equal(html.includes('Phase 4'), false);
  assert.equal(html.includes('seed 12345'), false);
  assert.equal(html.includes('K 线图后续接入'), false);
  assert.equal(html.includes('地图资源尚未提供'), false);
  assert.match(html, /class="view-tab is-active" data-tab="overview" aria-current="page"/);
  for (const view of ['assets', 'stocks', 'land', 'loans']) {
    assert.match(html, new RegExp('data-tab="' + view + '"'));
  }
  assert.match(html, /data-action="settleTurn"/);
  assert.match(html, /data-ui-action="select-asset"/);
  assert.match(html, /data-ui-action="set-range"/);
  assert.match(html, /data-ui-action="mark-all-news"/);
  assert.equal(html.includes('id="borrow-amount"'), false);
  assert.equal(html.includes('id="repay-amount"'), false);
  for (const action of ['buyLand', 'sellLand', 'buyStock', 'sellStock']) {
    assert.equal(html.includes('data-action="' + action + '"'), false);
  }
  assert.equal(html.includes('data-action="borrowToPay"'), false);
  assert.equal(html.includes('data-action="defaultInterest"'), false);
  assert.equal(html.includes('data-action="restart"'), false);
  assert.equal(html.includes('role="dialog"'), false);
  assert.equal(html.includes('class="modal-backdrop"'), false);

  const stocksHtml = Game.render.app(state, '', 'stocks');
  for (const action of ['buyStock', 'sellStock']) {
    assert.match(stocksHtml, new RegExp('data-action="' + action + '"'));
  }
  for (const id of ['stock-ticker', 'stock-qty']) {
    assert.match(stocksHtml, new RegExp('id="' + id + '"'));
  }
  assert.match(stocksHtml, /class="holdings-table"/);

  const landHtml = Game.render.app(state, '', 'land');
  for (const action of ['buyLand', 'sellLand']) {
    assert.match(landHtml, new RegExp('data-action="' + action + '"'));
  }
  for (const id of ['land-buy-id', 'land-sell-id']) {
    assert.match(landHtml, new RegExp('id="' + id + '"'));
  }

  assert.equal(json(state), before, 'rendering must not mutate state');
});

test('the summary displays state.metrics instead of recalculating equity or capacity', () => {
  const state = fresh();
  state.metrics.equity = 123456789;
  state.metrics.availableBorrow = 987654321;
  const html = Game.render.app(state);

  assert.match(html, /123,456,789/);
  assert.match(html, /987,654,321/);
});

test('a paused interest settlement renders a blocking dialog with only the two resolutions', () => {
  const state = pausedState();
  const html = Game.render.app(state);

  assert.match(html, /role="dialog"/);
  assert.match(html, /付息不足/);
  assert.match(html, /data-action="borrowToPay"/);
  assert.match(html, /data-action="defaultInterest"/);
  assert.match(html, /资金缺口/);
  assert.match(html, /当前现金/);
  assert.match(html, /-7/);
  assert.equal(html.includes('data-action="settleTurn"'), false);
  assert.equal(html.includes('data-action="buyLand"'), false);
  assert.equal(html.includes('data-action="borrow"'), false);
  assert.equal(html.includes('id="land-buy-id"'), false);
});

test('the ending screen shows a verdict and restart, and escaped dynamic text', () => {
  const result = Game.dev.runTurns(B.TURNS_MAX, { scenario: 'start', silent: true });
  const finalState = result.state;
  const finalHtml = Game.render.app(finalState);
  assert.match(finalHtml, /游戏结束/);
  assert.match(finalHtml, /你活到了终局/);
  assert.match(finalHtml, /data-action="restart"/);
  assert.equal(finalHtml.includes('data-action="settleTurn"'), false);

  const bankrupt = S.cloneState(finalState);
  bankrupt.flags.survived = false;
  bankrupt.overReason = '<img src=x onerror=alert(1)>';
  const notice = '<script>alert(1)</script>';
  const html = Game.render.app(bankrupt, notice);
  assert.equal(html.includes('<img src=x'), false);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.equal(html.includes('<script>alert(1)</script>'), false);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /role="alert"/);
  assert.match(html, /已破产/);
});
