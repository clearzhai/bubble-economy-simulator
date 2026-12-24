(function (G) {
  'use strict';

  var B = G.balance;
  var sim = G.sim;
  var S = G.state;
  var A = {};

  // Every action returns { ok: true, state } or { ok: false, msg }.
  // The input state is never mutated.

  function fail(msg) {
    return { ok: false, msg: msg };
  }

  function isPositiveInteger(value) {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
  }

  function guard(state, allowInterestShortfall) {
    if (!state || typeof state !== 'object' || !state.flags) {
      return fail('无效的游戏状态');
    }
    if (state.over) return fail('游戏已经结束');
    if (state.flags.interestShort) {
      if (!allowInterestShortfall) {
        return fail('请先处理未付利息：借新还息或违约');
      }
    } else if (state.t >= B.TURNS_MAX) {
      return fail('已经到终局，无法继续操作');
    }
    return null;
  }

  function normalize(state) {
    var next = S.cloneState(state);
    sim.refresh(next);
    return next;
  }

  function finish(next) {
    sim.fuse(next);
    return { ok: true, state: next };
  }

  function perform(state, allowInterestShortfall, mutate) {
    var blocked = guard(state, allowInterestShortfall);
    if (blocked) return blocked;

    var next = normalize(state);
    var message = mutate(next);
    if (typeof message === 'string') return fail(message);
    return finish(next);
  }

  function assetDef(id, type) {
    if (typeof id !== 'string' || !G.assets.has(id)) return null;
    if (G.assets.typeOf(id) !== type) return null;
    return G.assets.get(id);
  }

  function findStock(state, stockId) {
    for (var i = 0; i < state.stocks.length; i++) {
      if (state.stocks[i].id === stockId) return state.stocks[i];
    }
    return null;
  }

  function findLoan(state, loanId) {
    for (var i = 0; i < state.loans.contracts.length; i++) {
      if (state.loans.contracts[i].id === loanId) return state.loans.contracts[i];
    }
    return null;
  }

  function resolveInterestShortfall(next, resolution) {
    if (!next.flags.interestShort || !next.pendingSettlement) {
      return '当前没有未付利息需要处理';
    }
    var gap = next.pendingSettlement.shortfall;
    if (!Number.isSafeInteger(gap) || gap <= 0 || next.cash !== -gap) {
      return '付息不足状态不一致';
    }

    var oldShortRatio = next.debt.shortRatioBp;
    next.cash += gap;
    sim.addLoanContract(next, 'B-001', gap, next.env.rateBp, next.env.newBorrowShortBp, null);
    sim.setLoansShortBp(
      next,
      Math.min(B.shortRatioCapBp, oldShortRatio + B.rolloverShortIncreaseBp)
    );

    next.flags.interestShort = false;
    next.flags.interestShortfall = 0;
    next.pendingSettlement.resolution = resolution;

    if (resolution === 'default') {
      next.flags.defaultCount += 1;
      // Default triggers an immediate margin call against the current
      // collateral terms, before the rest of the month continues.
      var preMargin = sim.applyMargin(next);
      if (preMargin.marginCalled) {
        next.pendingSettlement.extraMargin = {
          marginCalled: true,
          stockSoldGross: preMargin.stockSoldGross,
          landBookSold: preMargin.landBookSold,
          landSales: preMargin.landSales || []
        };
      }
    }

    // Continue the paused month at step 4. That routine also records history
    // and loads the next round's environment.
    sim.resumeSettlement(next);
  }

  // ---------------------------------------------------------------------------
  // Land actions (whole parcels, referenced by asset ID)
  // ---------------------------------------------------------------------------

  A.buyLand = function (state, parcelId) {
    return perform(state, false, function (next) {
      var def = assetDef(parcelId, 'land');
      if (!def) return '未知的地产编码';
      var parcel = next.land.parcels[def.id];
      if (parcel.owned) return '该地块已经持有';
      if (!isPositiveInteger(parcel.marketValue)) return '地块市价无效';
      if (parcel.marketValue > next.cash) return '现金不足';
      if (parcel.marketValue > B.maxAmount - next.land.book) return '土地账面价值超过安全上限';

      next.cash -= parcel.marketValue;
      parcel.owned = true;
      parcel.pending = null;
      next.turnLandBuy += parcel.marketValue;
    });
  };

  A.sellLand = function (state, parcelId) {
    return perform(state, false, function (next) {
      var def = assetDef(parcelId, 'land');
      if (!def) return '未知的地产编码';
      var parcel = next.land.parcels[def.id];
      if (!parcel.owned) return '未持有该地块';
      if (parcel.pending) return '该地块正在公示，暂不能出售';
      if (sim.hasActiveCollateral(next, def.id)) return '该地块已被抵押锁定';

      var quote = sim.landParcelSaleQuote(next, def.id);
      parcel.owned = false;
      parcel.pending = null;
      next.cash += quote.net;
      next.turnLandSell += quote.amount;
      sim.releaseCollateral(next, 'land', def.id);
    });
  };

  A.requestLandValuation = function (state, parcelId) {
    return perform(state, false, function (next) {
      var def = assetDef(parcelId, 'land');
      if (!def) return '未知的地产编码';
      var parcel = next.land.parcels[def.id];
      if (!parcel.owned) return '未持有该地块';
      if (parcel.pending) return '该地块已在公示中';

      var value = Math.round(parcel.book * next.env.apprFactorBp / 10000);
      if (!Number.isSafeInteger(value) || value < 0 || value > B.maxAmount) {
        return '估值结果超出安全范围';
      }
      parcel.pending = { value: value, round: next.env.round };
    });
  };

  // ---------------------------------------------------------------------------
  // Stock actions (referenced by asset ID)
  // ---------------------------------------------------------------------------

  A.buyStock = function (state, stockId, qty) {
    return perform(state, false, function (next) {
      var def = assetDef(stockId, 'stock');
      if (!def) return '未知的股票编码';
      var stock = findStock(next, def.id);
      if (!stock) return '未知的股票编码';
      if (!isPositiveInteger(qty)) return '买入数量必须为正整数';

      var cost = qty * stock.price;
      if (!Number.isSafeInteger(cost)) return '交易金额超过安全范围';
      if (cost > next.cash) return '现金不足';
      var newShares = stock.shares + qty;
      if (!Number.isSafeInteger(newShares)) return '持股数量超过安全范围';

      stock.avgCost = Math.round(
        (stock.shares * stock.avgCost + cost) / newShares
      );
      stock.shares = newShares;
      next.cash -= cost;
    });
  };

  A.sellStock = function (state, stockId, qty) {
    return perform(state, false, function (next) {
      var def = assetDef(stockId, 'stock');
      if (!def) return '未知的股票编码';
      var stock = findStock(next, def.id);
      if (!stock) return '未知的股票编码';
      if (sim.hasActiveCollateral(next, def.id)) return '该股票已被质押锁定';
      if (!isPositiveInteger(qty)) return '卖出数量必须为正整数';
      if (qty > stock.shares) return '卖出数量超过持股';

      var gross = qty * stock.price;
      if (!Number.isSafeInteger(gross)) return '交易金额超过安全范围';
      var quote = sim.stockSaleQuote(gross);

      stock.shares -= qty;
      if (stock.shares === 0) stock.avgCost = 0;
      next.cash += quote.net;
      next.turnStockSell += gross;
    });
  };

  // ---------------------------------------------------------------------------
  // Financing actions
  // ---------------------------------------------------------------------------

  // Legacy aggregate borrowing: keeps the original collateral-capacity rule.
  A.borrow = function (state, amount) {
    return perform(state, false, function (next) {
      if (!isPositiveInteger(amount)) return '借款金额必须为正整数';

      var capacity = sim.getAvailableBorrow(next);
      if (capacity <= 0) return '当前没有可新增借款额度';
      if (amount > capacity) return '超过可新增借款上限（最多 ' + capacity + ' 万元）';

      sim.addLoanContract(
        next,
        'B-002',
        amount,
        next.env.rateBp,
        next.env.newBorrowShortBp,
        null
      );
      next.cash += amount;
    });
  };

  A.borrowProduct = function (state, productId, amount, collateralId) {
    return perform(state, false, function (next) {
      var product = assetDef(productId, 'product');
      if (!product) return '未知的银行产品编码';
      if (product.category !== 'loan') return '该银行窗口不是借贷产品';
      if (!isPositiveInteger(amount)) return '借款金额必须为正整数';

      var capacity = sim.getBankProductCapacity(next, product.id);
      if (capacity <= 0) return '当前没有可新增借款额度';
      if (amount > capacity) {
        return '超过该产品可借上限（最多 ' + capacity + ' 万元）';
      }

      var collateral = null;
      if (product.collateral === 'none') {
        if (collateralId !== undefined && collateralId !== null && collateralId !== '') {
          return '该产品无需抵押物';
        }
      } else if (product.collateral === 'land') {
        var parcelDef = assetDef(collateralId, 'land');
        if (!parcelDef) return '请选择有效的地产编码作为抵押物';
        var parcel = next.land.parcels[parcelDef.id];
        if (!parcel.owned) return '抵押地块尚未持有';
        if (sim.hasActiveCollateral(next, parcelDef.id)) return '该地块已被其他贷款抵押';
        var parcelCollateral = Math.round(parcel.book * next.env.apprFactorBp / 10000);
        var parcelCapacity = Math.floor(
          parcelCollateral * next.env.collateralRatioBp / 10000
        );
        if (amount > parcelCapacity) {
          return '超过该抵押地块的借款上限（最多 ' + parcelCapacity + ' 万元）';
        }
        collateral = parcelDef.id;
      } else if (product.collateral === 'stock') {
        var stockDef = assetDef(collateralId, 'stock');
        if (!stockDef) return '请选择有效的股票编码作为抵押物';
        var stock = findStock(next, stockDef.id);
        if (!stock || stock.shares <= 0) return '抵押股票尚未持有';
        if (sim.hasActiveCollateral(next, stockDef.id)) return '该股票已被其他贷款质押';
        var stockCollateral = Math.round(
          stock.shares * stock.price * B.stockHaircutBp / 10000
        );
        var stockCapacity = Math.floor(
          stockCollateral * next.env.collateralRatioBp / 10000
        );
        if (amount > stockCapacity) {
          return '超过该质押股票的借款上限（最多 ' + stockCapacity + ' 万元）';
        }
        collateral = stockDef.id;
      }

      sim.addLoanContract(
        next,
        product.id,
        amount,
        sim.getBankProductRate(next, product.id),
        sim.getBankProductShortBp(next, product.id),
        collateral
      );
      next.cash += amount;
    });
  };

  A.repayLoan = function (state, loanId, amount) {
    return perform(state, false, function (next) {
      var contract = findLoan(next, loanId);
      if (!contract) return '未知的贷款合同编码';
      if (!isPositiveInteger(amount)) return '还款金额必须为正整数';
      if (amount > next.cash) return '现金不足';
      if (amount > contract.principal) return '还款金额超过该合同本金';

      next.cash -= amount;
      if (amount === contract.principal) {
        next.loans.contracts = next.loans.contracts.filter(function (item) {
          return item.id !== loanId;
        });
      } else {
        contract.principal -= amount;
      }
    });
  };

  A.repay = function (state, amount) {
    return perform(state, false, function (next) {
      if (!isPositiveInteger(amount)) return '还款金额必须为正整数';
      if (amount > next.cash) return '现金不足';
      if (amount > next.debt.total) return '还款金额超过债务总额';

      next.cash -= amount;
      sim.repayDebt(next, amount);
    });
  };

  A.borrowToPay = function (state) {
    return perform(state, true, function (next) {
      return resolveInterestShortfall(next, 'borrowToPay');
    });
  };

  A.defaultInterest = function (state) {
    return perform(state, true, function (next) {
      return resolveInterestShortfall(next, 'default');
    });
  };

  // ---------------------------------------------------------------------------
  // News visibility
  // ---------------------------------------------------------------------------

  function markNews(state, mark) {
    if (!state || typeof state !== 'object' || !state.flags) {
      return fail('无效的游戏状态');
    }
    var next = S.cloneState(state);
    if (!next.flags.readNews) next.flags.readNews = {};
    mark(next);
    return finish(next);
  }

  A.markNewsRead = function (state, newsId) {
    if (!state || typeof state !== 'object' || !state.flags) {
      return fail('无效的游戏状态');
    }
    if (!G.news.get(state, newsId)) return fail('消息尚未发布或不存在');
    return markNews(state, function (next) {
      next.flags.readNews[newsId] = true;
    });
  };

  A.markAllNewsRead = function (state) {
    return markNews(state, function (next) {
      var items = G.news.list(next);
      for (var i = 0; i < items.length; i++) next.flags.readNews[items[i].id] = true;
    });
  };

  // ---------------------------------------------------------------------------
  // Turn advance
  // ---------------------------------------------------------------------------

  A.settleTurn = function (state) {
    var blocked = guard(state, false);
    if (blocked) return blocked;
    return { ok: true, state: sim.settleTurn(state) };
  };

  G.actions = A;
})(window.Game = window.Game || {});
