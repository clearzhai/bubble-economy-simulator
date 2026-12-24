(function (G) {
  'use strict';

  var B = G.balance;
  var S = G.state;
  var sim = {};
  var BP = 10000;

  // ---------------------------------------------------------------------------
  // Basic integer helpers
  // ---------------------------------------------------------------------------

  function fail(message) {
    throw new Error('simulate: ' + message);
  }

  function clampInt(value, min, max, label) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      fail((label || 'value') + ' is not finite');
    }
    if (!Number.isInteger(value)) {
      fail((label || 'value') + ' is not an integer');
    }
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }

  function clampAmount(value, label) {
    return clampInt(value, 0, B.maxAmount, label);
  }

  function monthlyYield(amount, annualYieldBp) {
    return Math.round(amount * annualYieldBp / (BP * B.monthsPerYear));
  }

  function stockValueOf(state) {
    var total = 0;
    for (var i = 0; i < state.stocks.length; i++) {
      total += state.stocks[i].shares * state.stocks[i].price;
    }
    return total;
  }

  function landCollateralOf(state) {
    return Math.round(state.land.book * state.land.apprFactorBp / BP);
  }

  function parcelIds(state) {
    return Object.keys(state.land.parcels);
  }

  function ownedParcelIds(state) {
    var ids = parcelIds(state);
    var out = [];
    for (var i = 0; i < ids.length; i++) {
      if (state.land.parcels[ids[i]].owned) out.push(ids[i]);
    }
    return out;
  }

  function landBookFromParcels(state) {
    var total = 0;
    var ids = parcelIds(state);
    for (var i = 0; i < ids.length; i++) {
      var p = state.land.parcels[ids[i]];
      if (p.owned) total += p.book;
    }
    return total;
  }

  function landMarketValueOf(state) {
    var total = 0;
    var ids = parcelIds(state);
    for (var i = 0; i < ids.length; i++) {
      var p = state.land.parcels[ids[i]];
      if (p.owned) total += p.marketValue;
    }
    return total;
  }

  function loanIds(state) {
    return state.loans.contracts;
  }

  function computeDebt(state) {
    var total = 0;
    var rateSum = 0;
    var shortSum = 0;
    var contracts = loanIds(state);
    for (var i = 0; i < contracts.length; i++) {
      var c = contracts[i];
      total += c.principal;
      rateSum += c.principal * c.rateBp;
      shortSum += c.principal * c.shortBp;
    }
    return {
      total: total,
      avgRateBp: total > 0 ? Math.round(rateSum / total) : 0,
      shortRatioBp: total > 0
        ? Math.min(B.shortRatioCapBp, Math.round(shortSum / total))
        : 0
    };
  }

  function recomputeDebt(state) {
    var debt = computeDebt(state);
    state.debt.total = debt.total;
    state.debt.avgRateBp = debt.avgRateBp;
    state.debt.shortRatioBp = debt.shortRatioBp;
  }

  function recomputeLandBook(state) {
    state.land.book = landBookFromParcels(state);
  }

  function nextLoanId(state) {
    var id = state.loans.nextId;
    if (!Number.isSafeInteger(id) || id < 1) fail('invalid loan sequence');
    state.loans.nextId = id + 1;
    var digits = String(id);
    while (digits.length < 3) digits = '0' + digits;
    return 'D-' + digits;
  }

  function addLoan(state, productId, principal, rateBp, shortBp, collateralId) {
    var contract = {
      id: nextLoanId(state),
      productId: productId,
      principal: principal,
      rateBp: rateBp,
      shortBp: shortBp,
      collateralId: collateralId || null,
      openedRound: state.env ? state.env.round : 1
    };
    state.loans.contracts.push(contract);
    recomputeDebt(state);
    return contract;
  }

  // Proportional paydown keeps avgRateBp and shortRatioBp stable on partial
  // repayments, which is the aggregate contract the rest of the engine uses.
  function repayDebt(state, amount) {
    var total = state.debt.total;
    if (total <= 0 || amount <= 0) return 0;
    var pay = Math.min(amount, total);
    var remaining = total - pay;
    var contracts = loanIds(state);
    if (remaining === 0) {
      state.loans.contracts = [];
    } else {
      var active = [];
      for (var i = 0; i < contracts.length; i++) {
        if (contracts[i].principal > 0) active.push(contracts[i]);
      }
      var allocated = 0;
      for (var j = 0; j < active.length; j++) {
        if (j === active.length - 1) {
          active[j].principal = remaining - allocated;
        } else {
          var next = Math.floor(active[j].principal * remaining / total);
          allocated += next;
          active[j].principal = next;
        }
      }
      state.loans.contracts = active.filter(function (c) { return c.principal > 0; });
    }
    recomputeDebt(state);
    return pay;
  }

  function setAllShortBp(state, shortBp) {
    var contracts = loanIds(state);
    var value = clampInt(shortBp, 0, B.shortRatioCapBp, 'shortBp');
    for (var i = 0; i < contracts.length; i++) contracts[i].shortBp = value;
    recomputeDebt(state);
  }

  function releaseCollateral(state, kind, id) {
    var contracts = loanIds(state);
    for (var i = 0; i < contracts.length; i++) {
      if (kind === 'land' && contracts[i].collateralId === id) contracts[i].collateralId = null;
      if (kind === 'stock' && contracts[i].collateralId === id) contracts[i].collateralId = null;
    }
  }

  function hasActiveCollateral(state, id) {
    var contracts = loanIds(state);
    for (var i = 0; i < contracts.length; i++) {
      if (contracts[i].collateralId === id) return true;
    }
    return false;
  }

  function stockCollateralOf(state) {
    return Math.round(stockValueOf(state) * B.stockHaircutBp / BP);
  }

  function collateralOf(state) {
    return landCollateralOf(state) + stockCollateralOf(state);
  }

  function stockDefFor(stockId) {
    for (var i = 0; i < B.stocks.length; i++) {
      if (B.stocks[i].id === stockId) return B.stocks[i];
    }
    fail('unknown stock definition: ' + stockId);
  }

  // ---------------------------------------------------------------------------
  // Round environment cache
  // ---------------------------------------------------------------------------

  function environmentForRound(round) {
    if (!Number.isSafeInteger(round) || round < 1 || round > B.TURNS_MAX) {
      fail('invalid environment round: ' + round);
    }
    return {
      round: round,
      rateBp: B.rateBp(round),
      collateralRatioBp: B.collateralRatioBp(round),
      apprFactorBp: B.apprFactorBp(round),
      marketDepth: B.marketDepth(round),
      envLiquidityBp: B.envLiquidityBp(round),
      newBorrowShortBp: B.newBorrowShortBp(round),
      baseG: B.baseG(round),
      baseIndexG: B.baseIndexG(round)
    };
  }

  // Load one round's environment into state. Call at round start and after a
  // round finishes (for the next round). Actions and settlement use the cache.
  sim.environmentForRound = environmentForRound;
  sim.loadEnv = function (state, round) {
    var env = environmentForRound(round);
    state.env = env;
    state.land.apprFactorBp = env.apprFactorBp;
    return env;
  };

  // ---------------------------------------------------------------------------
  // Sale quotes
  // ---------------------------------------------------------------------------

  function landDepthSlippageBp(state) {
    var depth = Math.max(1, state.env.marketDepth);
    return Math.min(
      B.maxLandSlippageBp,
      Math.round(B.baseLandSlippageBp * BP / depth)
    );
  }

  function landSizeSlippageBp(state, parcel) {
    var total = landMarketValueOf(state);
    if (total <= 0) return 0;
    var fractionBp = Math.min(BP, Math.round(parcel.marketValue * BP / total));
    return Math.round(B.landSaleSizeSlippageBp * fractionBp / BP);
  }

  // Whole-parcel quote. The traded value is the parcel's marketValue; the
  // parcel's book value is returned separately for equity/history accounting.
  sim.landParcelSaleQuote = function (state, parcelId) {
    if (!state || !state.env) fail('state.env is required for a land quote');
    if (typeof parcelId !== 'string') fail('invalid land parcel id');
    var parcel = state.land.parcels[parcelId];
    if (!parcel) fail('unknown land parcel: ' + parcelId);
    if (!parcel.owned) fail('land parcel is not owned: ' + parcelId);

    var gross = parcel.marketValue;
    var depthSlippageBp = landDepthSlippageBp(state);
    var sizeSlippageBp = landSizeSlippageBp(state, parcel);
    var tax = Math.round(gross * B.sellTaxBp / BP);
    var depthCost = Math.round(gross * depthSlippageBp / BP);
    var sizeCost = Math.round(gross * sizeSlippageBp / BP);
    var net = Math.max(0, gross - tax - depthCost - sizeCost);

    return {
      parcelId: parcelId,
      amount: parcel.book,
      gross: gross,
      taxBp: B.sellTaxBp,
      depthSlippageBp: depthSlippageBp,
      sizeSlippageBp: sizeSlippageBp,
      slippageBp: depthSlippageBp + sizeSlippageBp,
      tax: tax,
      depthCost: depthCost,
      sizeCost: sizeCost,
      net: net
    };
  };

  sim.stockSaleQuote = function (gross) {
    if (!Number.isSafeInteger(gross) || gross < 0) fail('invalid stock sale amount');
    var tax = Math.round(gross * B.sellTaxBp / BP);
    return {
      gross: gross,
      taxBp: B.sellTaxBp,
      tax: tax,
      net: Math.max(0, gross - tax)
    };
  };

  // ---------------------------------------------------------------------------
  // Derived values
  // ---------------------------------------------------------------------------

  sim.getEquity = function (state) {
    return state.cash + state.land.book + stockValueOf(state) - state.debt.total;
  };

  sim.getCollateralValue = function (state) {
    return collateralOf(state);
  };

  sim.getLtvBp = function (state) {
    var collateralValue = collateralOf(state);
    if (state.debt.total <= 0) return 0;
    if (collateralValue <= 0) return B.ltvCapBp;
    return Math.min(B.ltvCapBp, Math.round(state.debt.total * BP / collateralValue));
  };

  sim.getDebtCapacity = function (state) {
    return Math.floor(collateralOf(state) * state.env.collateralRatioBp / BP);
  };

  sim.getAvailableBorrow = function (state) {
    return Math.max(0, sim.getDebtCapacity(state) - state.debt.total);
  };

  function productDef(productId) {
    if (!G.assets || !G.assets.require) fail('assets.js is required for bank products');
    return G.assets.require(productId, 'product');
  }

  sim.getBankProductRate = function (state, productId) {
    var product = productDef(productId);
    if (product.category !== 'loan') fail('product is not a loan: ' + productId);
    return clampInt(
      state.env.rateBp + product.rateSpreadBp,
      0,
      B.rateCapBp,
      'product rate'
    );
  };

  sim.getBankProductShortBp = function (state, productId) {
    var product = productDef(productId);
    if (product.category !== 'loan') fail('product is not a loan: ' + productId);
    return product.shortBp === null || product.shortBp === undefined
      ? state.env.newBorrowShortBp
      : product.shortBp;
  };

  sim.getBankProductCapacity = function (state, productId) {
    var product = productDef(productId);
    if (product.category !== 'loan') return 0;
    if (product.collateral === 'none') {
      return Math.max(
        0,
        Math.floor(sim.getEquity(state) * product.limitBp / BP) - state.debt.total
      );
    }
    var available = sim.getAvailableBorrow(state);
    if (product.collateral === 'land') {
      return Math.max(
        0,
        Math.min(
          Math.floor(landCollateralOf(state) * state.env.collateralRatioBp / BP),
          available
        )
      );
    }
    if (product.collateral === 'stock') {
      return Math.max(
        0,
        Math.min(
          Math.floor(stockCollateralOf(state) * state.env.collateralRatioBp / BP),
          available
        )
      );
    }
    return 0;
  };

  sim.addLoanContract = function (state, productId, principal, rateBp, shortBp, collateralId) {
    return addLoan(state, productId, principal, rateBp, shortBp, collateralId);
  };

  sim.repayDebt = function (state, amount) {
    return repayDebt(state, amount);
  };

  sim.setLoansShortBp = function (state, shortBp) {
    setAllShortBp(state, shortBp);
  };

  sim.hasActiveCollateral = hasActiveCollateral;

  sim.releaseCollateral = releaseCollateral;

  sim.computeDebt = computeDebt;

  sim.getInterestDue = function (state) {
    return Math.round(state.debt.total * state.debt.avgRateBp / BP);
  };

  sim.isMarginBreach = function (state) {
    return state.debt.total * BP > state.env.collateralRatioBp * collateralOf(state);
  };

  sim.refresh = function (state) {
    if (!state.env) fail('state.env is missing');
    recomputeDebt(state);
    recomputeLandBook(state);
    var stockValue = stockValueOf(state);
    var landCollateral = landCollateralOf(state);
    var stockCollateral = stockCollateralOf(state);
    var collateralValue = landCollateral + stockCollateral;
    var equity = state.cash + state.land.book + stockValue - state.debt.total;
    var ltvBp = 0;
    if (state.debt.total > 0) {
      ltvBp = collateralValue > 0
        ? Math.min(B.ltvCapBp, Math.round(state.debt.total * BP / collateralValue))
        : B.ltvCapBp;
    }
    var interestDue = sim.getInterestDue(state);
    var rent = monthlyYield(state.land.book, B.rentYieldBp);
    var dividend = monthlyYield(stockValue, B.dividendYieldBp);
    var monthlyIncome = rent + dividend;

    state.metrics = {
      envRound: state.env.round,
      landValue: state.land.book,
      stockValue: stockValue,
      equity: equity,
      landCollateral: landCollateral,
      stockCollateral: stockCollateral,
      collateralValue: collateralValue,
      ltvBp: ltvBp,
      ltvLimitBp: state.env.collateralRatioBp,
      debtCapacity: Math.floor(collateralValue * state.env.collateralRatioBp / BP),
      availableBorrow: Math.max(0, Math.floor(collateralValue * state.env.collateralRatioBp / BP) - state.debt.total),
      marketCap: Math.round(equity * B.getPB(state)),
      interestDue: interestDue,
      rent: rent,
      dividend: dividend,
      monthlyIncome: monthlyIncome,
      interestCoverBp: interestDue > 0
        ? Math.min(B.interestCoverCapBp, Math.round(monthlyIncome * BP / interestDue))
        : B.interestCoverCapBp
    };

    return state;
  };

  // ---------------------------------------------------------------------------
  // Safety validation
  // ---------------------------------------------------------------------------

  var ENV_FIELDS = [
    'round', 'rateBp', 'collateralRatioBp', 'apprFactorBp', 'marketDepth',
    'envLiquidityBp', 'newBorrowShortBp', 'baseG', 'baseIndexG'
  ];

  function validateEnv(env) {
    if (!env || typeof env !== 'object') fail('env is missing');
    for (var i = 0; i < ENV_FIELDS.length; i++) {
      var key = ENV_FIELDS[i];
      if (!Number.isSafeInteger(env[key])) fail('env.' + key + ' is not a safe integer');
    }
    if (env.round < 1 || env.round > B.TURNS_MAX) fail('env.round is out of range');
    if (env.rateBp < 0 || env.rateBp > B.rateCapBp) fail('env.rateBp is out of range');
    if (env.collateralRatioBp < 0 || env.collateralRatioBp > BP) fail('env.collateralRatioBp is out of range');
    if (env.apprFactorBp <= 0) fail('env.apprFactorBp must be positive');
    if (env.marketDepth <= 0) fail('env.marketDepth must be positive');
    if (env.newBorrowShortBp < 0 || env.newBorrowShortBp > B.shortRatioCapBp) {
      fail('env.newBorrowShortBp is out of range');
    }
    if (env.baseG < B.gMinBp || env.baseG > B.gMaxBp) fail('env.baseG is out of range');
  }

  function validateMarginTotals(info) {
    if (!info || typeof info !== 'object') fail('margin info is invalid');
    if (typeof info.marginCalled !== 'boolean') fail('marginCalled must be boolean');
    if (!Number.isSafeInteger(info.stockSoldGross) || info.stockSoldGross < 0) fail('stockSoldGross is out of range');
    if (!Number.isSafeInteger(info.landBookSold) || info.landBookSold < 0) fail('landBookSold is out of range');
  }

  function validatePendingSettlement(pending) {
    if (!pending || typeof pending !== 'object') fail('pendingSettlement is invalid');
    var ints = [
      'round', 'rent', 'dividend', 'interestDue', 'shortfall',
      'pendingSellImpactOpening'
    ];
    for (var i = 0; i < ints.length; i++) {
      var value = pending[ints[i]];
      if (!Number.isSafeInteger(value) || value < 0) {
        fail('pendingSettlement.' + ints[i] + ' is out of range');
      }
    }
    if (pending.round < 1 || pending.round > B.TURNS_MAX) fail('pendingSettlement.round is out of range');
    if (pending.shortfall <= 0) fail('pendingSettlement.shortfall must be positive');
    if (pending.resolution !== null && pending.resolution !== 'borrowToPay' && pending.resolution !== 'default') {
      fail('pendingSettlement.resolution is invalid');
    }
    if (pending.extraMargin !== null) validateMarginTotals(pending.extraMargin);
    if (typeof pending.forcedOverReason !== 'string') fail('pendingSettlement.forcedOverReason must be a string');
  }

  sim.assertCore = function (state) {
    if (!state || typeof state !== 'object') fail('state is missing');
    if (!state.flags || typeof state.flags !== 'object') fail('flags is missing');
    if (!state.env || typeof state.env !== 'object') fail('env is missing');

    if (!Number.isSafeInteger(state.t) || state.t < 0 || state.t > B.TURNS_MAX) {
      fail('t must be an integer in 0..' + B.TURNS_MAX);
    }
    if (!Number.isSafeInteger(state.rngSeed)) fail('rngSeed must be a safe integer');
    if (!Number.isSafeInteger(state.rngState)) fail('rngState must be a safe integer');

    if (typeof state.flags.interestShort !== 'boolean') fail('flags.interestShort must be boolean');
    if (!Number.isSafeInteger(state.cash)) fail('cash must be an integer');
    if (state.flags.interestShort) {
      if (state.cash >= 0 || state.cash < -B.maxAmount) {
        fail('cash must be negative while interest is short');
      }
    } else if (state.cash < 0 || state.cash > B.maxAmount) {
      fail('cash must be an integer >= 0');
    }

    if (!state.debt || typeof state.debt !== 'object') fail('debt is missing');
    if (!Number.isSafeInteger(state.debt.total) || state.debt.total < 0 || state.debt.total > B.maxAmount) {
      fail('debt.total is out of range');
    }
    if (!Number.isSafeInteger(state.debt.shortRatioBp) || state.debt.shortRatioBp < 0 || state.debt.shortRatioBp > B.shortRatioCapBp) {
      fail('debt.shortRatioBp is out of range');
    }
    if (!Number.isSafeInteger(state.debt.avgRateBp) || state.debt.avgRateBp < 0 || state.debt.avgRateBp > B.rateCapBp) {
      fail('debt.avgRateBp is out of range');
    }

    if (!state.land || typeof state.land !== 'object') fail('land is missing');
    if (!Number.isSafeInteger(state.land.book) || state.land.book < 0 || state.land.book > B.maxAmount) {
      fail('land.book is out of range');
    }
    if (!Number.isSafeInteger(state.land.apprFactorBp) || state.land.apprFactorBp <= 0) {
      fail('land.apprFactorBp must be a positive integer');
    }
    if (!state.land.parcels || typeof state.land.parcels !== 'object') {
      fail('land.parcels is missing');
    }
    for (var p = 0; p < B.landParcels.length; p++) {
      var parcelId = B.landParcels[p].id;
      var parcel = state.land.parcels[parcelId];
      if (!parcel || typeof parcel !== 'object') fail('land parcel missing: ' + parcelId);
      if (!Number.isSafeInteger(parcel.book) || parcel.book < 0 || parcel.book > B.maxAmount) {
        fail('land.' + parcelId + '.book is out of range');
      }
      if (!Number.isSafeInteger(parcel.marketValue) || parcel.marketValue < 0 || parcel.marketValue > B.maxAmount) {
        fail('land.' + parcelId + '.marketValue is out of range');
      }
      if (typeof parcel.owned !== 'boolean') fail('land.' + parcelId + '.owned must be boolean');
      if (parcel.pending !== null) {
        if (!parcel.pending || typeof parcel.pending !== 'object') {
          fail('land.' + parcelId + '.pending is invalid');
        }
        if (!Number.isSafeInteger(parcel.pending.value) || parcel.pending.value < 0 || parcel.pending.value > B.maxAmount) {
          fail('land.' + parcelId + '.pending.value is out of range');
        }
        if (!Number.isSafeInteger(parcel.pending.round) || parcel.pending.round < 1 || parcel.pending.round > B.TURNS_MAX) {
          fail('land.' + parcelId + '.pending.round is out of range');
        }
      }
    }
    if (landBookFromParcels(state) !== state.land.book) {
      fail('land.book does not match the parcel ledger');
    }

    if (!state.loans || typeof state.loans !== 'object') fail('loans is missing');
    if (!Number.isSafeInteger(state.loans.nextId) || state.loans.nextId < 1) {
      fail('loans.nextId is out of range');
    }
    if (!Array.isArray(state.loans.contracts)) fail('loans.contracts must be an array');
    var loanSeen = {};
    for (var l = 0; l < state.loans.contracts.length; l++) {
      var contract = state.loans.contracts[l];
      if (!contract || typeof contract !== 'object') fail('loan contract is missing');
      if (typeof contract.id !== 'string' || !/^D-\d{3,}$/.test(contract.id)) {
        fail('loan contract id is invalid');
      }
      if (loanSeen[contract.id]) fail('duplicate loan contract id: ' + contract.id);
      loanSeen[contract.id] = true;
      if (!G.assets || !G.assets.has(contract.productId)
        || G.assets.typeOf(contract.productId) !== 'product') {
        fail('loan contract has unknown product: ' + String(contract.productId));
      }
      if (!Number.isSafeInteger(contract.principal) || contract.principal <= 0 || contract.principal > B.maxAmount) {
        fail('loan contract principal is out of range');
      }
      if (!Number.isSafeInteger(contract.rateBp) || contract.rateBp < 0 || contract.rateBp > B.rateCapBp) {
        fail('loan contract rateBp is out of range');
      }
      if (!Number.isSafeInteger(contract.shortBp) || contract.shortBp < 0 || contract.shortBp > B.shortRatioCapBp) {
        fail('loan contract shortBp is out of range');
      }
      if (contract.collateralId !== null) {
        if (typeof contract.collateralId !== 'string') fail('loan contract collateralId is invalid');
        if (!G.assets.has(contract.collateralId)) {
          fail('loan contract has unknown collateral: ' + contract.collateralId);
        }
      }
      if (!Number.isSafeInteger(contract.openedRound) || contract.openedRound < 0 || contract.openedRound > B.TURNS_MAX) {
        fail('loan contract openedRound is out of range');
      }
    }
    var expectedDebt = computeDebt(state);
    if (state.debt.total !== expectedDebt.total
      || state.debt.avgRateBp !== expectedDebt.avgRateBp
      || state.debt.shortRatioBp !== expectedDebt.shortRatioBp) {
      fail('debt does not match the loan ledger');
    }

    if (!Array.isArray(state.stocks)) fail('stocks must be an array');
    if (state.stocks.length !== B.stocks.length) fail('stocks length does not match the asset registry');
    for (var i = 0; i < state.stocks.length; i++) {
      var stock = state.stocks[i];
      if (!stock || typeof stock.id !== 'string' || stock.id !== B.stocks[i].id) {
        fail('stock.id is missing or out of order');
      }
      if (typeof stock.ticker !== 'string') fail('stock.ticker is missing');
      if (!Number.isSafeInteger(stock.shares) || stock.shares < 0) fail('stock.shares is out of range');
      if (!Number.isSafeInteger(stock.price) || stock.price < B.stockPriceMin) fail('stock.price is out of range');
      if (!Number.isSafeInteger(stock.avgCost) || stock.avgCost < 0) fail('stock.avgCost is out of range');
      if (!Number.isSafeInteger(stock.betaBp) || stock.betaBp <= 0) fail('stock.betaBp is out of range');
    }
    if (!Number.isSafeInteger(stockValueOf(state))) fail('stock value is not a safe integer');

    if (!state.market || typeof state.market !== 'object') fail('market is missing');
    if (!Number.isSafeInteger(state.market.heat) || state.market.heat < 0 || state.market.heat > B.heatCap) {
      fail('market.heat is out of range');
    }
    if (!Number.isSafeInteger(state.market.indexLevel) || state.market.indexLevel < 1 || state.market.indexLevel > B.maxAmount) {
      fail('market.indexLevel is out of range');
    }

    if (!Number.isSafeInteger(state.pendingSellImpact) || state.pendingSellImpact < 0) {
      fail('pendingSellImpact is out of range');
    }
    var flowFields = ['turnLandBuy', 'turnLandSell', 'turnStockSell'];
    for (var f = 0; f < flowFields.length; f++) {
      var flowValue = state[flowFields[f]];
      if (!Number.isSafeInteger(flowValue) || flowValue < 0 || flowValue > B.maxAmount) {
        fail(flowFields[f] + ' is out of range');
      }
    }

    if (!Number.isSafeInteger(state.flags.acquisitionGauge) || state.flags.acquisitionGauge < 0 || state.flags.acquisitionGauge > B.gaugeCap) {
      fail('acquisitionGauge is out of range');
    }
    if (!Number.isSafeInteger(state.flags.interestShortfall) || state.flags.interestShortfall < 0) {
      fail('flags.interestShortfall is out of range');
    }
    if (!Number.isSafeInteger(state.flags.defaultCount) || state.flags.defaultCount < 0 || state.flags.defaultCount > B.maxAmount) {
      fail('flags.defaultCount is out of range');
    }
    if (typeof state.flags.survived !== 'boolean') fail('flags.survived must be boolean');
    if (!state.flags.readNews || typeof state.flags.readNews !== 'object' || Array.isArray(state.flags.readNews)) {
      fail('flags.readNews must be an object');
    }
    var readKeys = Object.keys(state.flags.readNews);
    for (var r = 0; r < readKeys.length; r++) {
      if (!G.assets || !G.assets.has(readKeys[r])) fail('unknown read news id: ' + readKeys[r]);
      if (state.flags.readNews[readKeys[r]] !== true) fail('flags.readNews values must be true');
    }

    if (state.flags.interestShort) {
      validatePendingSettlement(state.pendingSettlement);
      if (state.pendingSettlement.round !== state.t) {
        fail('pendingSettlement.round must match t while paused');
      }
      if (state.pendingSettlement.shortfall !== state.flags.interestShortfall) {
        fail('pending settlement shortfall does not match flags');
      }
      if (state.cash !== -state.flags.interestShortfall) {
        fail('negative cash must equal the unpaid interest');
      }
    } else if (state.pendingSettlement !== null) {
      fail('pendingSettlement must be null outside the interest-short branch');
    }

    if (typeof state.over !== 'boolean') fail('over must be boolean');
    if (typeof state.overReason !== 'string') fail('overReason must be a string');
    if (!Array.isArray(state.history)) fail('history must be an array');

    validateEnv(state.env);
    if (state.land.apprFactorBp !== state.env.apprFactorBp) {
      fail('land.apprFactorBp does not match env.apprFactorBp');
    }

    var expectedEnvRound;
    if (state.flags.interestShort) expectedEnvRound = state.t;
    else if (state.over) expectedEnvRound = Math.max(1, Math.min(state.t, B.TURNS_MAX));
    else expectedEnvRound = Math.min(state.t + 1, B.TURNS_MAX);
    if (state.env.round !== expectedEnvRound) {
      fail('env.round does not match the round lifecycle');
    }
  };

  sim.assertMetrics = function (state) {
    if (!state.metrics || typeof state.metrics !== 'object') fail('metrics is missing');
    var m = state.metrics;
    var integerFields = [
      'envRound', 'landValue', 'stockValue', 'equity', 'landCollateral',
      'stockCollateral', 'collateralValue', 'ltvBp', 'ltvLimitBp',
      'debtCapacity', 'availableBorrow', 'marketCap', 'interestDue',
      'rent', 'dividend', 'monthlyIncome', 'interestCoverBp'
    ];
    for (var i = 0; i < integerFields.length; i++) {
      var key = integerFields[i];
      if (!Number.isFinite(m[key])) fail('metrics.' + key + ' is not finite');
      if (!Number.isSafeInteger(m[key])) fail('metrics.' + key + ' is not a safe integer');
    }
    if (m.ltvBp < 0 || m.ltvBp > B.ltvCapBp) fail('metrics.ltvBp is out of range');
    if (m.interestCoverBp < 0) fail('metrics.interestCoverBp is out of range');
    if (m.envRound !== state.env.round) fail('metrics.envRound does not match env');
    if (m.ltvLimitBp !== state.env.collateralRatioBp) fail('metrics.ltvLimitBp does not match env');
  };

  function validateCandle(candle, label) {
    if (!candle || typeof candle !== 'object') fail(label + ' is missing');
    var fields = ['open', 'high', 'low', 'close'];
    for (var i = 0; i < fields.length; i++) {
      if (!Number.isSafeInteger(candle[fields[i]]) || candle[fields[i]] < B.stockPriceMin) {
        fail(label + '.' + fields[i] + ' is out of range');
      }
    }
    if (candle.high < Math.max(candle.open, candle.close)) fail(label + ' high is below open/close');
    if (candle.low > Math.min(candle.open, candle.close)) fail(label + ' low is above open/close');
  }

  sim.assertHistory = function (state) {
    for (var i = 0; i < state.history.length; i++) {
      var h = state.history[i];
      if (!h || typeof h !== 'object') fail('history[' + i + '] is missing');
      if (!Number.isSafeInteger(h.round) || h.round < 1 || h.round > B.TURNS_MAX) {
        fail('history[' + i + '].round is out of range');
      }
      if (!Number.isFinite(h.g)) fail('history[' + i + '].g is not finite');
      if (!Number.isSafeInteger(h.book)) fail('history[' + i + '].book is not a safe integer');
      if (!Number.isSafeInteger(h.equity)) fail('history[' + i + '].equity is not a safe integer');
      if (!Number.isSafeInteger(h.debt)) fail('history[' + i + '].debt is not a safe integer');
      if (!Number.isSafeInteger(h.ltvBp)) fail('history[' + i + '].ltvBp is not a safe integer');
      if (typeof h.time !== 'string') fail('history[' + i + '].time is missing');
      if (!Number.isSafeInteger(h.indexLevel)) fail('history[' + i + '].indexLevel is missing');
      if (!h.stockPrices || typeof h.stockPrices !== 'object') fail('history[' + i + '].stockPrices is missing');
      for (var s = 0; s < B.stocks.length; s++) {
        var stockId = B.stocks[s].id;
        if (!Number.isSafeInteger(h.stockPrices[stockId]) || h.stockPrices[stockId] < B.stockPriceMin) {
          fail('history[' + i + '].stockPrices.' + stockId + ' is invalid');
        }
        validateCandle(h.stockCandles && h.stockCandles[stockId], 'history[' + i + '].stockCandles.' + stockId);
      }
      if (!Array.isArray(h.news)) fail('history[' + i + '].news is missing');
    }
    if (state.history.length > B.TURNS_MAX) fail('history has more entries than rounds');
  };

  sim.assertSafe = function (state) {
    sim.assertCore(state);
    sim.assertMetrics(state);
    if (state.lastTurn !== null && state.lastTurn !== undefined) {
      if (!state.lastTurn || typeof state.lastTurn !== 'object') fail('lastTurn must be an object or null');
      if (!Number.isSafeInteger(state.lastTurn.round)) fail('lastTurn.round is not a safe integer');
      if (!Number.isFinite(state.lastTurn.g)) fail('lastTurn.g is not finite');
    }
    sim.assertHistory(state);
  };

  // End-of-round / pause fuse. NaN and non-integers throw instead of being
  // rounded away; safe rails are clamped.
  sim.fuse = function (state) {
    if (!state || typeof state !== 'object') fail('state is missing');
    if (!state.debt || !state.land || !state.flags || !state.env) fail('core objects missing');
    if (!state.land.parcels) fail('land parcels are missing');
    if (!state.loans || !Array.isArray(state.loans.contracts)) fail('loans are missing');
    if (!Array.isArray(state.stocks)) fail('stocks must be an array');

    var paused = state.flags.interestShort;
    state.t = clampInt(state.t, 0, B.TURNS_MAX, 't');
    state.cash = clampInt(state.cash, paused ? -B.maxAmount : 0, B.maxAmount, 'cash');
    state.debt.total = clampAmount(state.debt.total, 'debt.total');
    state.debt.shortRatioBp = clampInt(state.debt.shortRatioBp, 0, B.shortRatioCapBp, 'debt.shortRatioBp');
    state.debt.avgRateBp = clampInt(state.debt.avgRateBp, 0, B.rateCapBp, 'debt.avgRateBp');
    state.pendingSellImpact = clampInt(state.pendingSellImpact, 0, B.maxAmount, 'pendingSellImpact');
    state.turnLandBuy = clampInt(state.turnLandBuy, 0, B.maxAmount, 'turnLandBuy');
    state.turnLandSell = clampInt(state.turnLandSell, 0, B.maxAmount, 'turnLandSell');
    state.turnStockSell = clampInt(state.turnStockSell, 0, B.maxAmount, 'turnStockSell');
    state.market.heat = clampInt(state.market.heat, 0, B.heatCap, 'market.heat');
    state.market.indexLevel = clampInt(state.market.indexLevel, 1, B.maxAmount, 'market.indexLevel');
    state.flags.acquisitionGauge = clampInt(state.flags.acquisitionGauge, 0, B.gaugeCap, 'acquisitionGauge');
    state.flags.interestShortfall = clampInt(state.flags.interestShortfall, 0, B.maxAmount, 'interestShortfall');
    state.flags.defaultCount = clampInt(state.flags.defaultCount, 0, B.maxAmount, 'defaultCount');

    var parcelKeys = parcelIds(state);
    for (var p = 0; p < parcelKeys.length; p++) {
      var parcel = state.land.parcels[parcelKeys[p]];
      parcel.book = clampAmount(parcel.book, 'land.' + parcelKeys[p] + '.book');
      parcel.marketValue = clampAmount(parcel.marketValue, 'land.' + parcelKeys[p] + '.marketValue');
      if (parcel.pending) {
        parcel.pending.value = clampAmount(parcel.pending.value, 'land.' + parcelKeys[p] + '.pending.value');
      }
    }

    for (var l = 0; l < state.loans.contracts.length; l++) {
      var contract = state.loans.contracts[l];
      contract.principal = clampInt(contract.principal, 1, B.maxAmount, 'loan principal');
      contract.rateBp = clampInt(contract.rateBp, 0, B.rateCapBp, 'loan rateBp');
      contract.shortBp = clampInt(contract.shortBp, 0, B.shortRatioCapBp, 'loan shortBp');
    }
    recomputeDebt(state);
    recomputeLandBook(state);

    for (var i = 0; i < state.stocks.length; i++) {
      var stock = state.stocks[i];
      stock.shares = clampInt(stock.shares, 0, B.maxAmount, 'stock.shares');
      stock.price = clampInt(stock.price, B.stockPriceMin, B.maxAmount, 'stock.price');
      stock.avgCost = clampInt(stock.avgCost, 0, B.maxAmount, 'stock.avgCost');
    }

    sim.refresh(state);
    sim.assertSafe(state);
    return state;
  };

  // ---------------------------------------------------------------------------
  // Forced sales
  // ---------------------------------------------------------------------------

  function addPendingSellImpact(state, volume) {
    if (volume <= 0) return 0;
    var impact = Math.round(B.betaBp * volume / B.heatScaler);
    state.pendingSellImpact = clampInt(
      state.pendingSellImpact + impact,
      0,
      B.maxAmount,
      'pendingSellImpact'
    );
    return impact;
  }

  // Sale proceeds are applied to debt. Forced sales never touch the heat of the
  // current round; they accumulate into pendingSellImpact for the next round.
  function applyStockSaleAndRepay(state, stock, qty) {
    var gross = qty * stock.price;
    var quote = sim.stockSaleQuote(gross);
    var net = quote.net;

    stock.shares -= qty;
    if (stock.shares === 0) stock.avgCost = 0;

    state.cash = clampAmount(state.cash + net, 'cash after stock sale');
    var repay = Math.min(state.debt.total, net);
    state.cash -= repay;
    repayDebt(state, repay);
    releaseCollateral(state, 'stock', stock.id);

    return { stockId: stock.id, qty: qty, gross: gross, net: net, repay: repay };
  }

  function applyLandSaleAndRepay(state, parcelId) {
    var parcel = state.land.parcels[parcelId];
    if (!parcel || !parcel.owned) fail('land parcel is not owned: ' + parcelId);
    var quote = sim.landParcelSaleQuote(state, parcelId);
    var net = quote.net;

    parcel.owned = false;
    parcel.pending = null;
    recomputeLandBook(state);
    state.cash = clampAmount(state.cash + net, 'cash after land sale');
    var repay = Math.min(state.debt.total, net);
    state.cash -= repay;
    repayDebt(state, repay);
    releaseCollateral(state, 'land', parcelId);

    return {
      parcelId: parcelId,
      amount: quote.amount,
      gross: quote.gross,
      net: net,
      repay: repay
    };
  }

  function stockSaleWouldRestore(state, stock, qty, stockValue, landCollateral) {
    var gross = qty * stock.price;
    var quote = sim.stockSaleQuote(gross);
    var debtAfter = state.debt.total - Math.min(quote.net, state.debt.total);
    var remainingStockValue = stockValue - gross;
    var collateralAfter = landCollateral
      + Math.round(remainingStockValue * B.stockHaircutBp / BP);
    return debtAfter * BP <= state.env.collateralRatioBp * collateralAfter;
  }

  function minimumIntegerInRange(upperBound, predicate) {
    var lo = 1;
    var hi = upperBound;
    while (lo < hi) {
      var mid = Math.floor((lo + hi) / 2);
      if (predicate(mid)) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  }

  function enforceMargin(state) {
    var info = {
      marginCalled: false,
      stockSoldGross: 0,
      stockSales: [],
      landBookSold: 0,
      landSales: []
    };

    if (state.debt.total <= 0) return info;
    if (!sim.isMarginBreach(state)) return info;
    info.marginCalled = true;

    // Stocks first, only as much as needed. A ticker can be partially liquidated.
    for (var i = 0; i < state.stocks.length; i++) {
      if (!sim.isMarginBreach(state)) break;
      var stock = state.stocks[i];
      if (stock.shares <= 0) continue;

      var stockValue = stockValueOf(state);
      var landCollateral = landCollateralOf(state);

      if (stockSaleWouldRestore(state, stock, stock.shares, stockValue, landCollateral)) {
        var qty = minimumIntegerInRange(stock.shares, function (q) {
          return stockSaleWouldRestore(state, stock, q, stockValue, landCollateral);
        });
        var sale = applyStockSaleAndRepay(state, stock, qty);
        info.stockSoldGross += sale.gross;
        info.stockSales.push(sale);
      } else {
        var allSale = applyStockSaleAndRepay(state, stock, stock.shares);
        info.stockSoldGross += allSale.gross;
        info.stockSales.push(allSale);
      }

      sim.refresh(state);
    }

    // Then land, whole parcels only. Parcels are sold in ascending book order
    // (tie-break: id) until the margin breach is restored or none remain.
    if (sim.isMarginBreach(state)) {
      var ids = ownedParcelIds(state).sort(function (a, b) {
        var pa = state.land.parcels[a];
        var pb = state.land.parcels[b];
        if (pa.book !== pb.book) return pa.book - pb.book;
        return a < b ? -1 : (a > b ? 1 : 0);
      });
      for (var p = 0; p < ids.length; p++) {
        if (!sim.isMarginBreach(state)) break;
        var landSale = applyLandSaleAndRepay(state, ids[p]);
        info.landBookSold += landSale.amount;
        info.landSales.push(landSale);
        sim.refresh(state);
      }
    }

    return info;
  }

  // Apply a margin call (if due) and record its sale shock for the next round.
  sim.applyMargin = function (state) {
    var margin = enforceMargin(state);
    var volume = margin.stockSoldGross + margin.landBookSold;
    margin.forcedSaleImpact = addPendingSellImpact(state, volume);
    sim.refresh(state);
    return margin;
  };

  // ---------------------------------------------------------------------------
  // Step 4: short-debt rollover
  // ---------------------------------------------------------------------------

  function stockSharesForCash(state, stock, need) {
    if (need <= 0 || stock.shares <= 0) return 0;
    var maxGross = stock.shares * stock.price;
    if (sim.stockSaleQuote(maxGross).net < need) return stock.shares;
    return minimumIntegerInRange(stock.shares, function (q) {
      return sim.stockSaleQuote(q * stock.price).net >= need;
    });
  }

  function applyRollover(state, ctx) {
    var info = {
      attempted: false,
      success: null,
      due: 0,
      successBp: 0,
      cashPaid: 0,
      stockSoldGross: 0,
      landBookSold: 0,
      fullyRepaid: true
    };

    if (state.debt.total <= 0 || state.debt.shortRatioBp <= 0) return info;
    var due = Math.round(state.debt.total * state.debt.shortRatioBp / BP);
    if (due <= 0) return info;

    info.attempted = true;
    info.due = due;

    var initialShortRatioBp = state.debt.shortRatioBp;
    var successBp = B.refiSuccess(initialShortRatioBp, state.env.round);
    info.successBp = successBp;
    var roll = S.nextRandom(state);
    var success = roll * BP < successBp;
    info.success = success;

    if (success) {
      // Renegotiated short debt reprices at the current environment rate.
      var contracts = loanIds(state);
      for (var c = 0; c < contracts.length; c++) {
        var contract = contracts[c];
        contract.rateBp = clampInt(
          Math.round(
            (contract.rateBp * (BP - contract.shortBp)
              + state.env.rateBp * contract.shortBp) / BP
          ),
          0,
          B.rateCapBp,
          'renegotiated rate'
        );
      }
      recomputeDebt(state);
      return info;
    }

    // Failed rollover: repay from cash, then force-sell stocks and whole land
    // parcels.
    var cashPaid = Math.min(state.cash, due);
    state.cash -= cashPaid;
    repayDebt(state, cashPaid);
    due -= cashPaid;
    info.cashPaid = cashPaid;

    var stockVolume = 0;
    var landVolume = 0;
    var landSales = [];
    for (var i = 0; i < state.stocks.length && due > 0; i++) {
      var stock = state.stocks[i];
      if (stock.shares <= 0) continue;
      var qty = stockSharesForCash(state, stock, due);
      if (qty <= 0) continue;
      var stockSale = applyStockSaleAndRepay(state, stock, qty);
      due = Math.max(0, due - stockSale.net);
      stockVolume += stockSale.gross;
    }

    if (due > 0) {
      var parcelIdsLeft = ownedParcelIds(state).sort(function (a, b) {
        var pa = state.land.parcels[a];
        var pb = state.land.parcels[b];
        if (pa.book !== pb.book) return pa.book - pb.book;
        return a < b ? -1 : (a > b ? 1 : 0);
      });
      for (var p = 0; p < parcelIdsLeft.length && due > 0; p++) {
        var landSale = applyLandSaleAndRepay(state, parcelIdsLeft[p]);
        due = Math.max(0, due - landSale.net);
        landVolume += landSale.amount;
        landSales.push(landSale);
      }
    }

    info.stockSoldGross = stockVolume;
    info.landBookSold = landVolume;
    info.landSales = landSales;
    info.saleImpact = addPendingSellImpact(state, stockVolume + landVolume);

    if (due === 0) {
      setAllShortBp(state, 0);
      info.fullyRepaid = true;
    } else {
      info.fullyRepaid = false;
      ctx.forcedOverReason = '短债续借失败：资产不足以偿还到期本金';
    }

    return info;
  }

  // ---------------------------------------------------------------------------
  // News and acquisition gauge
  // ---------------------------------------------------------------------------

  function applyNews(state, round) {
    var items = B.newsFor(round);
    var applied = [];
    var gauge = state.flags.acquisitionGauge;
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      var copy = { id: item.id, title: item.title, text: item.text };
      if (Number.isSafeInteger(item.gauge) && item.gauge !== 0) {
        gauge += item.gauge;
        copy.gauge = item.gauge;
      }
      applied.push(copy);
    }
    state.flags.acquisitionGauge = clampInt(gauge, 0, B.gaugeCap, 'acquisitionGauge');
    return applied;
  }

  function eventString(news) {
    var titles = [];
    for (var i = 0; i < news.length; i++) titles.push(news[i].title);
    return titles.join(' / ');
  }

  // ---------------------------------------------------------------------------
  // Bankruptcy / ending
  // ---------------------------------------------------------------------------

  sim.markBankruptIfNeeded = function (state) {
    sim.refresh(state);
    if (state.metrics.equity <= 0) {
      state.over = true;
      state.overReason = '资不抵债：净资产 ≤ 0';
      state.flags.survived = false;
      return true;
    }
    if (sim.isMarginBreach(state)) {
      state.over = true;
      state.overReason = '追保失败：卖出资产后 LTV 仍高于抵押率上限';
      state.flags.survived = false;
      return true;
    }
    return false;
  };

  // Round 72 ends the game. An unresolved interest shortfall has to be dealt
  // with first (borrowToPay/default then resume this settlement).
  sim.finalizeIfNeeded = function (state) {
    if (state.over) return state;
    if (state.t < B.TURNS_MAX) return state;
    if (state.flags.interestShort) return state;
    if (sim.markBankruptIfNeeded(state)) return state;
    state.over = true;
    state.overReason = '';
    state.flags.survived = true;
    return state;
  };

  // ---------------------------------------------------------------------------
  // Settlement
  // ---------------------------------------------------------------------------

  function beginSettlement(state) {
    var round = state.t + 1;
    // The cache should already be for this round; reloading makes the start-of-
    // round rule explicit and repairs a stale cache.
    sim.loadEnv(state, round);
    sim.refresh(state);
    state.t = round;

    var ctx = {
      round: round,
      rent: 0,
      dividend: 0,
      interestDue: 0,
      shortfall: 0,
      pendingSellImpactOpening: state.pendingSellImpact,
      resolution: null,
      extraMargin: null,
      forcedOverReason: ''
    };

    state.pendingSettlement = ctx;
    state.pendingSellImpact = 0;
    state.flags.survived = false;

    // 2. operating cash flow
    var rent = monthlyYield(state.land.book, B.rentYieldBp);
    var dividend = monthlyYield(stockValueOf(state), B.dividendYieldBp);
    ctx.rent = rent;
    ctx.dividend = dividend;
    state.cash = clampAmount(state.cash + rent + dividend, 'cash after income');

    // 3. interest from cash. If cash is short, stop here and show the prompt.
    var interestDue = sim.getInterestDue(state);
    ctx.interestDue = interestDue;
    if (state.cash < interestDue) {
      ctx.shortfall = interestDue - state.cash;
      state.cash -= interestDue; // negative until the branch is resolved
      state.flags.interestShort = true;
      state.flags.interestShortfall = ctx.shortfall;
      return false;
    }

    state.cash -= interestDue;
    state.flags.interestShort = false;
    state.flags.interestShortfall = 0;
    return true;
  }

  function fillStockHistory(state) {
    var indexNoise = S.noiseBp(state, B.noiseBpIndex);
    var indexRawG = state.env.baseIndexG
      + Math.round(B.lambdaIndexHeatBp * state.market.heat / BP)
      + indexNoise;
    var indexG = clampInt(Math.round(indexRawG), B.gMinBp, B.gMaxBp, 'indexG');
    var oldIndex = state.market.indexLevel;
    var newIndex = Math.round(oldIndex * (BP + indexG) / BP);
    newIndex = clampInt(newIndex, 1, B.maxAmount, 'indexLevel');
    state.market.indexLevel = newIndex;

    var stockPrices = {};
    var stockCandles = {};
    for (var i = 0; i < state.stocks.length; i++) {
      var stock = state.stocks[i];
      var def = stockDefFor(stock.id);
      var noise = S.noiseBp(state, def.noiseBp);
      var rawPrice = newIndex * stock.betaBp * (BP + noise)
        / (BP * BP * B.stockPriceDivisor);
      if (!Number.isFinite(rawPrice)) fail('stock price is not finite');
      var close = clampInt(Math.round(rawPrice), B.stockPriceMin, B.maxAmount, 'stock.price');

      var open = stock.price;
      var wickBp = Math.max(0, Math.floor(def.wickBp || 0));
      var high = Math.round(Math.max(open, close) * (BP + wickBp) / BP);
      var low = Math.round(Math.min(open, close) * (BP - wickBp) / BP);
      high = Math.max(high, open, close);
      low = Math.max(B.stockPriceMin, Math.min(low, open, close));

      stock.price = close;
      stockPrices[stock.id] = close;
      stockCandles[stock.id] = {
        open: open,
        high: high,
        low: low,
        close: close
      };
    }

    return {
      indexG: indexG,
      indexNoiseBp: indexNoise,
      stockPrices: stockPrices,
      stockCandles: stockCandles
    };
  }

  function mergeMarginTotals(primary, extra) {
    var merged = {
      marginCalled: !!(primary && primary.marginCalled),
      stockSoldGross: primary ? primary.stockSoldGross : 0,
      stockSales: primary ? primary.stockSales.slice() : [],
      landBookSold: primary ? primary.landBookSold : 0,
      landSales: primary && primary.landSales ? primary.landSales.slice() : []
    };
    if (extra) {
      merged.marginCalled = merged.marginCalled || !!extra.marginCalled;
      merged.stockSoldGross += extra.stockSoldGross || 0;
      merged.landBookSold += extra.landBookSold || 0;
      if (extra.landSales) merged.landSales = merged.landSales.concat(extra.landSales);
    }
    return merged;
  }

  function finishSettlement(state) {
    var ctx = state.pendingSettlement;
    if (!ctx) fail('pendingSettlement is missing');
    if (ctx.round !== state.t) fail('pending settlement round mismatch');
    if (state.env.round !== state.t) fail('environment round mismatch while settling');

    // 4. short-debt rollover. Forced-sale impacts from this step are added to
    // pendingSellImpact for the next round, never to this round's heat step.
    var rollover = applyRollover(state, ctx);

    // 5. heat. Only the pending shock captured when the round began is used
    // here; forced sales made during this settlement stay for next round.
    var netLandBuy = state.turnLandBuy - state.turnLandSell;
    var sellVolume = state.turnLandSell + state.turnStockSell;
    var heatDelta = Math.round(B.alphaBp * netLandBuy / B.heatScaler)
      - Math.round(B.betaBp * sellVolume / B.heatScaler);
    var heat = state.market.heat
      + heatDelta
      + state.env.envLiquidityBp
      + ctx.pendingSellImpactOpening;
    state.market.heat = clampInt(heat, 0, B.heatCap, 'heat');
    ctx.pendingSellImpactOpening = 0;
    state.turnLandBuy = 0;
    state.turnLandSell = 0;
    state.turnStockSell = 0;

    // 6. land mark
    var noise = S.noiseBp(state, B.noiseBpLand);
    var rawG = state.env.baseG
      + Math.round(B.lambdaHeatBp * state.market.heat / BP)
      + noise;
    if (!Number.isFinite(rawG)) fail('g is not finite in round ' + state.t);
    var g = clampInt(Math.round(rawG), B.gMinBp, B.gMaxBp, 'g');
    var parcelKeys = parcelIds(state);
    for (var p = 0; p < parcelKeys.length; p++) {
      var parcel = state.land.parcels[parcelKeys[p]];
      var markedBook = Math.round(parcel.book * (BP + g) / BP);
      var markedMarket = Math.round(parcel.marketValue * (BP + g) / BP);
      if (!Number.isFinite(markedBook) || !Number.isFinite(markedMarket)) {
        fail('land parcel overflow in round ' + state.t);
      }
      parcel.book = clampAmount(markedBook, 'land.' + parcelKeys[p] + '.book after mark');
      parcel.marketValue = clampAmount(markedMarket, 'land.' + parcelKeys[p] + '.marketValue after mark');
      // A valuation requested in this round has now had its one-round notice
      // period and becomes the parcel's market value.
      if (parcel.pending && parcel.pending.round <= state.t) {
        parcel.marketValue = clampAmount(parcel.pending.value, 'land.' + parcelKeys[p] + '.pending.value');
        parcel.pending = null;
      }
    }
    recomputeLandBook(state);

    // 7. stock prices / index
    var market = fillStockHistory(state);

    // 8. appraisal and LTV
    state.land.apprFactorBp = state.env.apprFactorBp;
    sim.refresh(state);

    // 9-10. margin call and next-round sale shock
    var margin = sim.applyMargin(state);

    // 11. bankruptcy / ending
    if (!sim.markBankruptIfNeeded(state)) {
      if (ctx.forcedOverReason) {
        state.over = true;
        state.overReason = ctx.forcedOverReason;
        state.flags.survived = false;
      } else if (state.t >= B.TURNS_MAX) {
        sim.finalizeIfNeeded(state);
      }
    }

    // 12. news / events and acquisition gauge
    var news = applyNews(state, state.t);
    var event = eventString(news);

    // Bookkeeping record. Build it while the current round's environment is
    // still loaded; the next round's environment changes state.metrics only.
    var marginTotals = mergeMarginTotals(margin, ctx.extraMargin);
    var stockPrices = market.stockPrices;
    var stockCandles = market.stockCandles;
    var indexLevel = state.market.indexLevel;
    var ltvBp = state.metrics.ltvBp;
    var ltvLimitBp = state.metrics.ltvLimitBp;

    state.lastTurn = {
      round: state.t,
      g: g,
      noiseLandBp: noise,
      noiseIndexBp: market.indexNoiseBp,
      indexG: market.indexG,
      rent: ctx.rent,
      dividend: ctx.dividend,
      income: ctx.rent + ctx.dividend,
      interestDue: ctx.interestDue,
      interestPaid: ctx.interestDue,
      interestShortfall: ctx.shortfall,
      interestResolution: ctx.resolution,
      rollover: rollover,
      marginCalled: marginTotals.marginCalled,
      stockSoldGross: marginTotals.stockSoldGross,
      stockSales: marginTotals.stockSales,
      landBookSold: marginTotals.landBookSold,
      forcedSaleImpact: state.pendingSellImpact,
      heat: state.market.heat,
      event: event,
      news: news,
      indexLevel: indexLevel,
      stockPrices: stockPrices,
      stockCandles: stockCandles,
      acquisitionGauge: state.flags.acquisitionGauge,
      ltvBp: ltvBp,
      ltvLimitBp: ltvLimitBp
    };

    state.history.push({
      round: state.t,
      date: S.roundLabel(state.t),
      time: S.chartTime(state.t),
      g: g,
      book: state.land.book,
      equity: state.metrics.equity,
      debt: state.debt.total,
      ltvBp: ltvBp,
      ltvLimitBp: ltvLimitBp,
      cash: state.cash,
      heat: state.market.heat,
      event: event,
      news: news,
      indexLevel: indexLevel,
      stockPrices: stockPrices,
      stockCandles: stockCandles,
      acquisitionGauge: state.flags.acquisitionGauge,
      marginCalled: marginTotals.marginCalled,
      stockSoldGross: marginTotals.stockSoldGross,
      landBookSold: marginTotals.landBookSold
    });

    state.pendingSettlement = null;

    // Load the next round's environment after this round's record is written.
    if (!state.over && state.t < B.TURNS_MAX) {
      sim.loadEnv(state, state.t + 1);
    }

    sim.fuse(state);
    return state;
  }

  sim.settleTurn = function (input) {
    if (!input || typeof input !== 'object') fail('state is missing');
    // Check before cloning: JSON cloning turns NaN/Infinity into null.
    sim.assertCore(input);

    var state = S.cloneState(input);
    sim.refresh(state);
    sim.assertSafe(state);

    if (state.over) return state;
    if (state.flags.interestShort) return state;
    if (state.t >= B.TURNS_MAX) return state;

    var canContinue = beginSettlement(state);
    if (!canContinue) {
      sim.fuse(state);
      return state;
    }
    return finishSettlement(state);
  };

  // Called by borrowToPay/default after they have cleared the interest-short
  // flag. It runs the remaining steps 4..12 without running steps 1..3 again.
  sim.resumeSettlement = function (state) {
    if (!state || typeof state !== 'object') fail('state is missing');
    if (!state.pendingSettlement) fail('pendingSettlement is missing');
    if (state.flags.interestShort) fail('interest is still short');
    if (!state.env || state.env.round !== state.pendingSettlement.round) {
      fail('environment changed while settlement was paused');
    }
    return finishSettlement(state);
  };

  // ---------------------------------------------------------------------------
  // Chart data interface for lightweight-charts v4
  // ---------------------------------------------------------------------------
  // Returned point shapes follow the library's v4 format:
  //   line:   { time: 'YYYY-MM-DD', value: number }
  //   candle: { time: 'YYYY-MM-DD', open, high, low, close }
  // No Date objects are used. History is in round order: strictly ascending.

  var chartData = {};
  chartData.build = function (state) {
    if (!state || !Array.isArray(state.history)) fail('state.history is required');
    var out = {
      equity: [],
      index: [],
      stocks: {},
      stockCandles: {}
    };
    for (var i = 0; i < B.stocks.length; i++) {
      out.stocks[B.stocks[i].id] = [];
      out.stockCandles[B.stocks[i].id] = [];
    }

    for (var h = 0; h < state.history.length; h++) {
      var row = state.history[h];
      var time = row.time || S.chartTime(row.round);
      out.equity.push({ time: time, value: row.equity });
      out.index.push({ time: time, value: row.indexLevel });

      for (var s = 0; s < B.stocks.length; s++) {
        var stockId = B.stocks[s].id;
        if (row.stockPrices && Number.isSafeInteger(row.stockPrices[stockId])) {
          out.stocks[stockId].push({ time: time, value: row.stockPrices[stockId] });
        }
        var candle = row.stockCandles && row.stockCandles[stockId];
        if (candle) {
          out.stockCandles[stockId].push({
            time: time,
            open: candle.open,
            high: candle.high,
            low: candle.low,
            close: candle.close
          });
        }
      }
    }
    return out;
  };

  G.chartData = chartData;

  // Used by the dev table and later by the UI.
  sim.formatBpPercent = function (valueBp) {
    return (valueBp / 100).toFixed(1) + '%';
  };

  G.sim = sim;
})(window.Game = window.Game || {});
