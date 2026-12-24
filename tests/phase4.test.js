'use strict';

/*
 * Phase 4 tests: terminal navigation shells and route separation.
 * DOM click wiring and the persistent chart are exercised by browser smoke tests.
 *
 * Run: node --test tests/phase4.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const VIEWS = ['overview', 'assets', 'stocks', 'land', 'loans'];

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
const fresh = () => Game.state.initState(Game.balance.defaultSeed);

test('each view marks exactly one tab active and unknown views fall back to the overview', () => {
  const state = fresh();

  for (const view of VIEWS) {
    const html = Game.render.app(state, '', view);
    assert.equal((html.match(/aria-current="page"/g) || []).length, 1, view);
    assert.match(
      html,
      new RegExp('class="view-tab is-active" data-tab="' + view + '" aria-current="page"')
    );
    for (const other of VIEWS) {
      if (other === view) continue;
      assert.match(html, new RegExp('class="view-tab" data-tab="' + other + '"'));
    }
  }

  const fallback = Game.render.app(state, '', 'not-a-view');
  assert.match(fallback, /class="view-tab is-active" data-tab="overview" aria-current="page"/);
  assert.match(fallback, /class="terminal-shell"/);
  assert.match(fallback, /id="overview-chart-slot"/);
});

test('overview is read-mostly and trade forms stay on their own routes', () => {
  const state = fresh();
  const before = JSON.stringify(state);

  const overview = Game.render.app(state, '', 'overview');
  assert.match(overview, /data-action="settleTurn"/);
  for (const action of ['buyLand', 'sellLand', 'buyStock', 'sellStock', 'borrow', 'repay']) {
    assert.equal(overview.includes('data-action="' + action + '"'), false, action);
  }
  assert.equal(overview.includes('id="borrow-amount"'), false);
  assert.equal(overview.includes('id="repay-amount"'), false);
  assert.match(overview, /data-ui-action="select-asset"/);
  assert.match(overview, /data-ui-action="set-selector-tab"/);

  const assets = Game.render.app(state, '', 'assets');
  assert.match(assets, /id="asset-route-title">我的资产/);
  assert.match(assets, /data-tab="stocks"/);
  for (const action of ['buyLand', 'sellLand', 'buyStock', 'sellStock']) {
    assert.equal(assets.includes('data-action="' + action + '"'), false, action);
  }

  const map = Game.render.app(state, '', 'land');
  for (const action of ['buyStock', 'sellStock', 'borrow', 'repay']) {
    assert.equal(map.includes('data-action="' + action + '"'), false, action);
  }
  assert.equal(map.includes('地图资源尚未提供'), false);

  const stocks = Game.render.app(state, '', 'stocks');
  for (const action of ['buyStock', 'sellStock']) {
    assert.match(stocks, new RegExp('data-action="' + action + '"'));
  }
  for (const action of ['buyLand', 'sellLand', 'borrow', 'repay']) {
    assert.equal(stocks.includes('data-action="' + action + '"'), false, action);
  }
  assert.equal(stocks.includes('K 线图后续接入'), false);

  const loans = Game.render.app(state, '', 'loans');
  assert.match(loans, /id="loan-route-title">贷款/);
  assert.match(loans, /data-tab="overview"/);
  for (const action of ['buyLand', 'sellLand', 'buyStock', 'sellStock']) {
    assert.equal(loans.includes('data-action="' + action + '"'), false, action);
  }

  assert.equal(JSON.stringify(state), before, 'switching views must not mutate state');
});

test('a finished game hides navigation and view actions regardless of the last view', () => {
  const state = fresh();
  state.over = true;
  state.overReason = '资不抵债：净资产 ≤ 0';
  state.flags.survived = false;

  const html = Game.render.app(state, '', 'stocks');
  assert.match(html, /游戏结束/);
  assert.match(html, /data-action="restart"/);
  assert.equal(html.includes('data-action="buyStock"'), false);
  assert.equal(html.includes('data-action="settleTurn"'), false);
  assert.equal(html.includes('data-tab='), false);
  assert.match(html, /已破产/);
});
