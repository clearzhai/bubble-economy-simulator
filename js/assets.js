(function (G) {
  'use strict';

  var B = G.balance;
  var A = {};
  var PREFIX = { stock: 'S', land: 'L', product: 'B', news: 'N' };
  var ID_RE = /^[A-Z]{1,3}-\d{3,}$/;
  var byId = {};
  var lists = { stock: [], land: [], product: [], news: [] };

  function fail(message) {
    throw new Error('assets: ' + message);
  }

  function copyOf(source) {
    var out = {};
    for (var key in source) {
      if (Object.prototype.hasOwnProperty.call(source, key)) out[key] = source[key];
    }
    return out;
  }

  function requireInt(value, min, max, label) {
    if (!Number.isSafeInteger(value) || value < min || value > max) {
      fail(label + ' is out of range');
    }
  }

  function register(def, type) {
    if (!def || typeof def !== 'object') fail('definition is missing');
    if (typeof def.id !== 'string' || !ID_RE.test(def.id)) {
      fail('invalid asset id: ' + String(def.id));
    }
    if (def.id.indexOf(PREFIX[type] + '-') !== 0) {
      fail('id prefix mismatch for ' + type + ': ' + def.id);
    }
    if (byId[def.id]) fail('duplicate asset id: ' + def.id);
    if (type === 'news') {
      if (typeof def.title !== 'string' || !def.title) fail('title missing: ' + def.id);
    } else if (typeof def.name !== 'string' || !def.name) {
      fail('name missing: ' + def.id);
    }

    if (type === 'stock') {
      if (typeof def.ticker !== 'string' || !def.ticker) fail('ticker missing: ' + def.id);
      requireInt(def.betaBp, 1, B.maxAmount, def.id + '.betaBp');
      requireInt(def.noiseBp, 0, B.maxAmount, def.id + '.noiseBp');
      requireInt(def.wickBp, 0, B.maxAmount, def.id + '.wickBp');
    } else if (type === 'land') {
      if (typeof def.kind !== 'string' || !def.kind) fail('kind missing: ' + def.id);
      requireInt(def.x, 0, 1000, def.id + '.x');
      requireInt(def.y, 0, 1000, def.id + '.y');
      requireInt(def.initialValue, 1, B.maxAmount, def.id + '.initialValue');
    } else if (type === 'product') {
      if (def.type !== 'loan' && def.type !== 'service') fail('product type invalid: ' + def.id);
      if (['none', 'land', 'stock'].indexOf(def.collateral) < 0) {
        fail('product collateral invalid: ' + def.id);
      }
      if (def.type === 'loan') {
        requireInt(def.rateSpreadBp, -B.rateCapBp, B.rateCapBp, def.id + '.rateSpreadBp');
        if (def.shortBp !== null && def.shortBp !== undefined) {
          requireInt(def.shortBp, 0, B.shortRatioCapBp, def.id + '.shortBp');
        }
        if (def.limitBasis === 'equity') {
          requireInt(def.limitBp, 0, 10000, def.id + '.limitBp');
        }
      }
    } else if (type === 'news') {
      requireInt(def.at, 1, B.TURNS_MAX, def.id + '.at');
      if (typeof def.text !== 'string') fail('text missing: ' + def.id);
    }

    var stored = copyOf(def);
    if (type === 'product') stored.category = def.type;
    if (type === 'news') stored.name = def.title;
    stored.type = type;
    Object.freeze(stored);
    byId[def.id] = stored;
    lists[type].push(stored);
  }

  for (var i = 0; i < B.stocks.length; i++) register(B.stocks[i], 'stock');
  for (i = 0; i < B.landParcels.length; i++) register(B.landParcels[i], 'land');
  for (i = 0; i < B.bankProducts.length; i++) register(B.bankProducts[i], 'product');
  for (i = 0; i < B.events.length; i++) register(B.events[i], 'news');

  // ---------------------------------------------------------------------------
  // Static registry
  // ---------------------------------------------------------------------------

  A.get = function (id) {
    return byId[id] || null;
  };

  A.has = function (id) {
    return Object.prototype.hasOwnProperty.call(byId, id);
  };

  A.typeOf = function (id) {
    return byId[id] ? byId[id].type : null;
  };

  A.require = function (id, type) {
    var def = byId[id];
    if (!def) fail('unknown asset id: ' + String(id));
    if (type && def.type !== type) {
      fail('asset ' + id + ' is not a ' + type);
    }
    return def;
  };

  A.list = function (type) {
    if (!lists[type]) fail('unknown asset type: ' + String(type));
    return lists[type].slice();
  };

  A.ids = function (type) {
    if (type) return A.list(type).map(function (def) { return def.id; });
    return Object.keys(byId);
  };

  A.landPins = function () {
    return A.list('land').map(function (def) {
      return { id: def.id, name: def.name, x: def.x, y: def.y };
    });
  };

  A.validate = function () {
    return true;
  };

  G.assets = A;

  // ---------------------------------------------------------------------------
  // State-aware query helpers. They only read state; actions own every mutation.
  // ---------------------------------------------------------------------------

  function loansOf(state) {
    return state.loans && Array.isArray(state.loans.contracts)
      ? state.loans.contracts
      : [];
  }

  function isBound(state, assetId) {
    var contracts = loansOf(state);
    for (var i = 0; i < contracts.length; i++) {
      if (contracts[i].collateralId === assetId) return true;
    }
    return false;
  }

  function parcelState(state, def) {
    var p = state && state.land && state.land.parcels
      ? state.land.parcels[def.id]
      : null;
    if (!p) fail('state is missing parcel ' + def.id);
    return p;
  }

  var land = {};
  land.list = function (state) {
    return A.list('land').map(function (def) {
      var p = parcelState(state, def);
      return {
        id: def.id,
        name: def.name,
        kind: def.kind,
        x: def.x,
        y: def.y,
        initialValue: def.initialValue,
        owned: !!p.owned,
        book: p.book,
        marketValue: p.marketValue,
        pending: p.pending
          ? { value: p.pending.value, round: p.pending.round }
          : null,
        bound: isBound(state, def.id)
      };
    });
  };

  land.get = function (state, id) {
    var def = A.require(id, 'land');
    return land.list(state).filter(function (item) { return item.id === def.id; })[0];
  };

  land.pins = function (state) {
    return land.list(state).map(function (item) {
      return {
        id: item.id,
        name: item.name,
        x: item.x,
        y: item.y,
        owned: item.owned,
        bound: item.bound
      };
    });
  };

  land.owned = function (state) {
    return land.list(state).filter(function (item) { return item.owned; });
  };

  G.land = land;

  var bank = {};

  function productInfo(state, def) {
    var out = {
      id: def.id,
      name: def.name,
      type: def.category,
      collateral: def.collateral,
      limitBasis: def.limitBasis || null,
      limitBp: Number.isSafeInteger(def.limitBp) ? def.limitBp : null,
      rateSpreadBp: Number.isSafeInteger(def.rateSpreadBp) ? def.rateSpreadBp : null
    };
    if (def.category === 'loan' && G.sim && G.sim.getBankProductCapacity) {
      out.rateBp = G.sim.getBankProductRate(state, def.id);
      out.shortBp = G.sim.getBankProductShortBp(state, def.id);
      out.capacity = G.sim.getBankProductCapacity(state, def.id);
    } else {
      out.rateBp = null;
      out.shortBp = null;
      out.capacity = 0;
    }
    return out;
  }

  bank.products = function (state) {
    return A.list('product').map(function (def) { return productInfo(state, def); });
  };

  bank.product = function (state, id) {
    return productInfo(state, A.require(id, 'product'));
  };

  bank.capacity = function (state, id) {
    var def = A.require(id, 'product');
    return def.category === 'loan' && G.sim && G.sim.getBankProductCapacity
      ? G.sim.getBankProductCapacity(state, def.id)
      : 0;
  };

  bank.ledger = function (state) {
    return loansOf(state).map(function (c) {
      var def = A.get(c.productId);
      return {
        id: c.id,
        productId: c.productId,
        productName: def ? def.name : '',
        principal: c.principal,
        rateBp: c.rateBp,
        shortBp: c.shortBp,
        collateralId: c.collateralId,
        openedRound: c.openedRound
      };
    });
  };

  bank.collateralOptions = function (state, productId) {
    var product = A.require(productId, 'product');
    var ratio = state.env ? state.env.collateralRatioBp : 0;
    var out = [];
    var i;

    if (product.collateral === 'land') {
      var parcels = land.list(state);
      for (i = 0; i < parcels.length; i++) {
        var p = parcels[i];
        if (!p.owned || p.bound) continue;
        var collateral = Math.round(p.book * state.land.apprFactorBp / 10000);
        out.push({
          id: p.id,
          name: p.name,
          capacity: Math.floor(collateral * ratio / 10000),
          book: p.book,
          marketValue: p.marketValue
        });
      }
    } else if (product.collateral === 'stock') {
      for (i = 0; i < state.stocks.length; i++) {
        var stock = state.stocks[i];
        if (stock.shares <= 0 || isBound(state, stock.id)) continue;
        var def = A.require(stock.id, 'stock');
        var stockCollateral = Math.round(
          stock.shares * stock.price * B.stockHaircutBp / 10000
        );
        out.push({
          id: stock.id,
          name: def.name,
          capacity: Math.floor(stockCollateral * ratio / 10000),
          shares: stock.shares,
          price: stock.price
        });
      }
    }
    return out;
  };

  G.bank = bank;

  var news = {};

  news.list = function (state) {
    var round = state.env && state.env.round ? state.env.round : 1;
    var read = state.flags && state.flags.readNews ? state.flags.readNews : {};
    var out = [];
    var defs = A.list('news');
    for (var i = 0; i < defs.length; i++) {
      var def = defs[i];
      if (def.at > round) continue;
      out.push({
        id: def.id,
        title: def.title,
        text: def.text,
        at: def.at,
        round: def.at,
        gauge: Number.isSafeInteger(def.gauge) ? def.gauge : 0,
        read: !!read[def.id]
      });
    }
    return out;
  };

  news.unreadCount = function (state) {
    var items = news.list(state);
    var count = 0;
    for (var i = 0; i < items.length; i++) if (!items[i].read) count += 1;
    return count;
  };

  news.get = function (state, id) {
    var items = news.list(state);
    for (var i = 0; i < items.length; i++) {
      if (items[i].id === id) return items[i];
    }
    return null;
  };

  G.news = news;
})(window.Game = window.Game || {});
