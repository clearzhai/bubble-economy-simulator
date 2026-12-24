(function (G) {
  'use strict';

  var S = {};
  var B = G.balance;

  // mulberry32 keeps the whole run reproducible from rngSeed.
  S.nextRandom = function (state) {
    state.rngState = (state.rngState + 0x6D2B79F5) >>> 0;
    var t = state.rngState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t = t ^ (t + Math.imul(t ^ (t >>> 7), t | 61));
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  S.noiseBp = function (state, amplitudeBp) {
    var amplitude = Math.max(0, Math.floor(amplitudeBp));
    return Math.floor(S.nextRandom(state) * (amplitude * 2 + 1)) - amplitude;
  };

  S.cloneState = function (state) {
    return JSON.parse(JSON.stringify(state));
  };

  S.initialPrice = function (indexLevel, betaBp) {
    return Math.max(
      B.stockPriceMin,
      Math.round(indexLevel * betaBp / 10000 / B.stockPriceDivisor)
    );
  };

  S.initState = function (seed) {
    var rngSeed = Number.isFinite(seed) ? Math.floor(seed) >>> 0 : B.defaultSeed;
    var indexLevel = B.start.indexLevel;
    var stocks = [];

    for (var i = 0; i < B.stocks.length; i++) {
      var def = B.stocks[i];
      stocks.push({
        id: def.id,
        ticker: def.ticker,
        shares: 0,
        price: S.initialPrice(indexLevel, def.betaBp),
        avgCost: 0,
        betaBp: def.betaBp
      });
    }

    var parcels = {};
    for (var p = 0; p < B.landParcels.length; p++) {
      var parcelDef = B.landParcels[p];
      parcels[parcelDef.id] = {
        book: parcelDef.initialValue,
        marketValue: parcelDef.initialValue,
        owned: false,
        pending: null
      };
    }

    var state = {
      // 0 = before round 1; after normal settlement t = 1..71; the ending
      // settlement of round 72 leaves t = 72 and over = true.
      t: 0,
      rngSeed: rngSeed,
      rngState: rngSeed,

      // Negative only while flags.interestShort is true (paused step 3):
      // cash === -flags.interestShortfall until the player resolves it.
      cash: B.start.cash,
      debt: {
        total: B.start.debt,
        shortRatioBp: 0,
        avgRateBp: 0
      },
      land: {
        // Aggregate carrying value of owned parcels. Parcels are the source of
        // truth; this cache is rebuilt from them.
        book: 0,
        // Appraisal in force for the first round.
        apprFactorBp: B.apprFactorBp(1),
        parcels: parcels
      },
      // Loan contracts. The ledger drives debt.total / shortRatioBp / avgRateBp.
      loans: {
        nextId: 1,
        contracts: []
      },
      stocks: stocks,
      market: {
        heat: 0,
        indexLevel: indexLevel
      },
      pendingSellImpact: 0,
      // Current-round trade volumes. The settlement's heat step consumes and
      // clears them when the round completes.
      turnLandBuy: 0,
      turnLandSell: 0,
      turnStockSell: 0,

      flags: {
        acquisitionGauge: B.acquisitionGaugeStart,
        interestShort: false,
        interestShortfall: 0,
        defaultCount: 0,
        survived: false,
        // News IDs the player has already read.
        readNews: {}
      },

      // Environment cache for the current round. It is loaded for round 1 at
      // init and then loaded for the next round when a round settles.
      env: null,
      // Non-null only while settlement is paused at step 3 (unpaid interest).
      pendingSettlement: null,

      over: false,
      overReason: '',
      lastTurn: null,
      history: [],
      metrics: {}
    };

    // simulate.js is loaded after state.js. initState() is only called once
    // every script is on the page, so the dependency is safe at call time.
    if (G.sim && G.sim.loadEnv) G.sim.loadEnv(state, 1);
    if (G.sim && G.sim.refresh) G.sim.refresh(state);

    return state;
  };

  // Round 1 = Jan 1985. Used only for display, never passed to chart APIs as Date.
  S.roundLabel = function (round) {
    var months = (B.startYear * 12 + (B.startMonth - 1)) + (Math.max(1, Math.floor(round)) - 1);
    var year = Math.floor(months / 12);
    var month = (months % 12) + 1;
    return year + '-' + (month < 10 ? '0' + month : '' + month);
  };

  // lightweight-charts accepts 'YYYY-MM-DD', not 'YYYY-MM'.
  S.chartTime = function (round) {
    return S.roundLabel(round) + '-01';
  };

  // Backend save/load. A full snapshot is required: rngSeed + t alone cannot
  // rebuild a state whose holdings depend on the player's action history.
  var SAVE_TAG = 'japanese-bubble-simulator';
  var SAVE_VERSION = 2;

  function core() {
    if (!G.sim || !G.sim.assertSafe) throw new Error('state: simulate.js is not loaded');
    return G.sim;
  }

  S.serialize = function (state) {
    core().assertSafe(state);
    return JSON.stringify({
      game: SAVE_TAG,
      version: SAVE_VERSION,
      state: state
    });
  };

  S.deserialize = function (text) {
    if (typeof text !== 'string') throw new Error('state: save must be a string');
    var parsed;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error('state: save is not valid JSON');
    }
    if (!parsed || parsed.game !== SAVE_TAG || parsed.version !== SAVE_VERSION || !parsed.state) {
      throw new Error('state: unsupported save format');
    }
    var state = parsed.state;
    core().assertCore(state);
    // Recompute derived metrics instead of trusting a possibly stale copy.
    // The core fields (holdings, cash, debt, env, pending settlement) are kept.
    G.sim.refresh(state);
    G.sim.assertSafe(state);
    return state;
  };

  G.state = S;
})(window.Game = window.Game || {});
