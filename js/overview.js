(function (G) {
  'use strict';

  var B = G.balance;
  var S = G.state;
  var sim = G.sim;
  // Read-only fixed market feed (marketFixedData.js + marketData.js load
  // before this file). The overview uses its monthly summary so the fixed
  // 1984-12 prologue and the settled monthly history share one timeline.
  var MD = G.marketData;
  var O = {};

  var RANGE_DEFS = [
    { id: '6m', label: '6M', months: 6 },
    { id: '12m', label: '12M', months: 12 },
    { id: 'all', label: '全部', months: 0 }
  ];
  var ASSET_TABS = [
    { id: 'stocks', label: '股票' },
    { id: 'land', label: '地产' }
  ];
  var LAND_INDEX = 'land-index';
  var STOCK_INDEX = 'index';

  O.RANGES = RANGE_DEFS.slice();
  O.ASSET_TABS = ASSET_TABS.slice();
  O.STOCK_INDEX = STOCK_INDEX;
  O.LAND_INDEX = LAND_INDEX;

  // ---------------------------------------------------------------------------
  // Formatting / small read-only helpers
  // ---------------------------------------------------------------------------

  function numberWithCommas(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return String(value);
    var sign = value < 0 ? '-' : '';
    var parts = String(Math.abs(value)).split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return sign + parts.join('.');
  }

  function bpPercent(valueBp, digits) {
    if (typeof valueBp !== 'number' || !Number.isFinite(valueBp)) return '—';
    return (valueBp / 100).toFixed(typeof digits === 'number' ? digits : 1) + '%';
  }

  function signedBpPercent(valueBp, digits) {
    if (typeof valueBp !== 'number' || !Number.isFinite(valueBp)) return '—';
    var text = (Math.abs(valueBp) / 100).toFixed(typeof digits === 'number' ? digits : 2) + '%';
    if (valueBp > 0) return '+' + text;
    if (valueBp < 0) return '-' + text;
    return text;
  }

  function bpTone(valueBp) {
    if (typeof valueBp !== 'number' || !Number.isFinite(valueBp) || valueBp === 0) return 'flat';
    return valueBp > 0 ? 'up' : 'down';
  }

  O.formatNumber = numberWithCommas;
  O.formatBpPercent = bpPercent;
  O.formatSignedBpPercent = signedBpPercent;
  O.bpTone = bpTone;

  // ---------------------------------------------------------------------------
  // Asset catalogue + series providers. Providers are pure: state + asset -> points.
  // Future day-K / per-parcel feeds can register without touching render.js.
  // ---------------------------------------------------------------------------

  var SERIES_PROVIDERS = {};

  O.registerSeriesProvider = function (kind, provider) {
    if (typeof kind !== 'string' || !kind) throw new Error('overview: series kind is required');
    if (typeof provider !== 'function') throw new Error('overview: series provider must be a function');
    SERIES_PROVIDERS[kind] = provider;
  };

  function findStock(state, id) {
    for (var i = 0; i < state.stocks.length; i++) {
      if (state.stocks[i].id === id) return state.stocks[i];
    }
    return null;
  }

  O.resolveAsset = function (state, key) {
    if (!state) return null;
    if (key === STOCK_INDEX) {
      return {
        key: STOCK_INDEX,
        kind: 'stockIndex',
        group: 'stocks',
        code: 'INDEX',
        id: 'INDEX',
        name: '股票综合指数',
        subtitle: '游戏内股票综合指数',
        unit: '点'
      };
    }
    if (key === LAND_INDEX) {
      return {
        key: LAND_INDEX,
        kind: 'landIndex',
        group: 'land',
        code: 'LAND',
        id: 'LAND',
        name: '地价指数',
        subtitle: '游戏内地价综合指数',
        unit: '点'
      };
    }
    if (typeof key !== 'string' || !G.assets || !G.assets.has(key)) return null;
    var def = G.assets.get(key);
    if (def && def.type === 'stock') {
      var stock = findStock(state, def.id);
      if (!stock) return null;
      return {
        key: def.id,
        kind: 'stock',
        group: 'stocks',
        code: def.id,
        id: def.id,
        ticker: def.ticker,
        name: def.name,
        subtitle: def.id + ' · ' + def.ticker,
        unit: '万元/股'
      };
    }
    if (def && def.type === 'land') {
      var parcel = state.land && state.land.parcels ? state.land.parcels[def.id] : null;
      if (!parcel) return null;
      return {
        key: def.id,
        kind: 'land',
        group: 'land',
        code: def.id,
        id: def.id,
        name: def.name,
        subtitle: def.id + ' · ' + def.kind + ' · 市价',
        unit: '万元'
      };
    }
    return null;
  };

  O.hasAsset = function (state, key) {
    return !!O.resolveAsset(state, key);
  };

  O.groupOf = function (state, key) {
    var asset = O.resolveAsset(state, key);
    return asset ? asset.group : null;
  };

  function landIndexAt(state, rows) {
    var value = 10000;
    for (var i = 0; i < rows.length; i++) {
      value = Math.round(value * (10000 + rows[i].g) / 10000);
    }
    return value;
  }

  // Monthly line for any asset from the fixed market feed:
  //   [prologue open @ first prologue trading day,
  //    prologue close @ last prologue trading day,   (= the t = 0 open price)
  //    settled month closes @ row.time, ...]
  // The prologue is a fixed opening context; it never replaces or rewrites a
  // settled monthly point. Parcels use the same feed's explicitly projected
  // monthly closes (the engine records no per-parcel monthly history).
  function monthlyLineSeries(state, assetKey) {
    if (!MD || typeof MD.getMonthly !== 'function') return [];
    var monthly = MD.getMonthly(state, assetKey);
    if (!monthly.available) return [];
    var points = [];
    var pro = monthly.prologue;
    if (pro && pro.available) {
      points.push({ time: pro.firstDate, value: pro.open });
      points.push({ time: pro.lastDate, value: pro.close });
    }
    for (var i = 0; i < monthly.bars.length; i++) {
      var bar = monthly.bars[i];
      if (bar.prologue) continue;
      points.push({ time: bar.time, value: bar.close });
    }
    return points;
  }

  function anyAssetSeries(state, asset) {
    return monthlyLineSeries(state, asset.key);
  }

  O.registerSeriesProvider('stockIndex', anyAssetSeries);
  O.registerSeriesProvider('stock', anyAssetSeries);
  O.registerSeriesProvider('landIndex', anyAssetSeries);
  // Parcels: fixed 1984-12 prologue at t = 0, then the feed's projected
  // monthly chain (back-derived from the current market value and settled g).
  O.registerSeriesProvider('land', anyAssetSeries);

  O.getSeries = function (state, assetKey) {
    var asset = O.resolveAsset(state, assetKey);
    if (!asset) return [];
    var provider = SERIES_PROVIDERS[asset.kind];
    if (!provider) return [];
    var points = provider(state, asset) || [];
    return points.map(function (point) {
      return { time: point.time, value: point.value };
    });
  };

  // ---------------------------------------------------------------------------
  // UI state: presentation-only, never written into game state or save files.
  // ---------------------------------------------------------------------------

  O.defaultUi = function () {
    return {
      selectedAsset: STOCK_INDEX,
      selectorTab: 'stocks',
      range: 'all',
      newsExpanded: false
    };
  };

  function normalizeRange(range) {
    for (var i = 0; i < RANGE_DEFS.length; i++) {
      if (RANGE_DEFS[i].id === range) return range;
    }
    return 'all';
  }

  O.normalizeUi = function (ui, state) {
    ui = ui || {};
    var out = {
      selectedAsset: ui.selectedAsset,
      selectorTab: ui.selectorTab === 'land' ? 'land' : 'stocks',
      range: normalizeRange(ui.range),
      newsExpanded: ui.newsExpanded === true
    };
    if (!O.hasAsset(state, out.selectedAsset)) {
      out.selectedAsset = out.selectorTab === 'land' ? LAND_INDEX : STOCK_INDEX;
    }
    out.selectorTab = O.groupOf(state, out.selectedAsset) || 'stocks';
    return out;
  };

  function rangeMonths(range) {
    for (var i = 0; i < RANGE_DEFS.length; i++) {
      if (RANGE_DEFS[i].id === range) return RANGE_DEFS[i].months;
    }
    return 0;
  }

  function sliceRange(points, range) {
    var months = rangeMonths(range);
    if (!months || points.length <= months) return points;
    return points.slice(points.length - months);
  }

  function changeBp(points) {
    if (points.length < 2) return null;
    var first = points[0].value;
    var last = points[points.length - 1].value;
    if (!Number.isFinite(first) || !Number.isFinite(last) || first === 0) return null;
    return Math.round((last - first) * 10000 / first);
  }

  function historyLast(state) {
    return state.lastTurn || null;
  }

  function stockMonthlyBp(state, id) {
    var last = historyLast(state);
    var candle = last && last.stockCandles ? last.stockCandles[id] : null;
    if (!candle || !candle.open) return null;
    return Math.round((candle.close - candle.open) * 10000 / candle.open);
  }

  function assetValue(state, assetKey) {
    var asset = O.resolveAsset(state, assetKey);
    if (!asset) return null;
    if (asset.kind === 'stockIndex') return state.market.indexLevel;
    if (asset.kind === 'landIndex') return landIndexAt(state, state.history || []);
    if (asset.kind === 'stock') {
      var stock = findStock(state, asset.id);
      return stock ? stock.price : null;
    }
    if (asset.kind === 'land') {
      var parcel = state.land.parcels[asset.id];
      return parcel ? parcel.marketValue : null;
    }
    return null;
  }

  function monthlyChangeForAsset(state, assetKey) {
    var asset = O.resolveAsset(state, assetKey);
    if (!asset) return null;
    var last = historyLast(state);
    // Before the first settlement the only month is the fixed 1984-12
    // prologue: its own month change is the "本月涨跌" of every asset.
    if (!last) {
      var pro = MD ? MD.getPrologue(state, assetKey) : null;
      return pro && pro.available ? pro.changeBp : null;
    }
    if (asset.kind === 'stockIndex') return last.indexG;
    if (asset.kind === 'landIndex') return last.g;
    if (asset.kind === 'stock') return stockMonthlyBp(state, asset.id);
    // Once a real month is settled, per-parcel real monthly change is still
    // not recorded; keep the row neutral instead of presenting the projected
    // chain as an official monthly change.
    return null;
  }

  function roundOf(state) {
    return state.env && state.env.round
      ? state.env.round
      : Math.min(state.t + 1, B.TURNS_MAX);
  }

  function statusOf(state) {
    if (state.over) {
      return {
        key: state.flags.survived ? 'survived' : 'bankrupt',
        label: state.flags.survived ? '终局' : '已破产'
      };
    }
    if (state.flags.interestShort) return { key: 'paused', label: '付息待决' };
    return { key: 'running', label: '进行中' };
  }

  // ---------------------------------------------------------------------------
  // Read-only view model
  // ---------------------------------------------------------------------------

  function buildSelectorItems(state, ui) {
    var items = [];
    var stocks = state.stocks || [];
    var i;
    if (ui.selectorTab === 'stocks') {
      items.push({
        key: STOCK_INDEX,
        group: 'stocks',
        code: 'INDEX',
        name: '股票综合指数',
        price: state.market.indexLevel,
        changeBp: monthlyChangeForAsset(state, STOCK_INDEX),
        tone: bpTone(monthlyChangeForAsset(state, STOCK_INDEX)),
        selected: ui.selectedAsset === STOCK_INDEX
      });
      for (i = 0; i < stocks.length; i++) {
        var stock = stocks[i];
        var def = G.assets.get(stock.id) || {};
        // At t = 0 this is the fixed prologue-month change; after a real
        // settlement it is the settled monthly change (stockMonthlyBp).
        var change = monthlyChangeForAsset(state, stock.id);
        items.push({
          key: stock.id,
          group: 'stocks',
          code: stock.id,
          name: def.name || stock.ticker || stock.id,
          price: stock.price,
          changeBp: change,
          tone: bpTone(change),
          selected: ui.selectedAsset === stock.id
        });
      }
      return items;
    }

    items.push({
      key: LAND_INDEX,
      group: 'land',
      code: 'LAND',
      name: '地价指数',
      price: landIndexAt(state, state.history || []),
      changeBp: monthlyChangeForAsset(state, LAND_INDEX),
      tone: bpTone(monthlyChangeForAsset(state, LAND_INDEX)),
      selected: ui.selectedAsset === LAND_INDEX
    });
    var parcels = G.land ? G.land.list(state) : [];
    for (i = 0; i < parcels.length; i++) {
      var parcel = parcels[i];
      var parcelChange = monthlyChangeForAsset(state, parcel.id);
      items.push({
        key: parcel.id,
        group: 'land',
        code: parcel.id,
        name: parcel.name,
        price: parcel.marketValue,
        changeBp: parcelChange,
        tone: bpTone(parcelChange),
        selected: ui.selectedAsset === parcel.id
      });
    }
    return items;
  }

  function buildTicker(state, ui) {
    var items = [];
    function add(key, label) {
      var change = monthlyChangeForAsset(state, key);
      items.push({
        key: key,
        label: label,
        value: assetValue(state, key),
        changeBp: change,
        tone: bpTone(change),
        selected: ui.selectedAsset === key
      });
    }
    add(STOCK_INDEX, '综合指数');
    for (var i = 0; i < state.stocks.length; i++) {
      var stock = state.stocks[i];
      var def = G.assets.get(stock.id) || {};
      add(stock.id, stock.id + ' ' + (def.name || stock.ticker || ''));
    }
    add(LAND_INDEX, '地价指数');
    var parcels = G.land ? G.land.list(state) : [];
    for (var j = 0; j < parcels.length; j++) add(parcels[j].id, parcels[j].id + ' ' + parcels[j].name);
    return items;
  }

  function buildChart(state, ui) {
    var asset = O.resolveAsset(state, ui.selectedAsset);
    var allPoints = O.getSeries(state, asset.key);
    var points = sliceRange(allPoints, ui.range);
    var value = assetValue(state, asset.key);
    var rangeChange = changeBp(points);
    var empty = points.length === 0;
    var emptyTitle = '';
    var emptyText = '';
    if (empty) {
      // Valid states always have at least the fixed 1984-12 prologue, so this
      // is only a defensive fallback (e.g. an unavailable state).
      emptyTitle = '暂无行情数据';
      emptyText = '当前没有可展示的月度走势。';
    }
    return {
      selected: {
        key: asset.key,
        kind: asset.kind,
        group: asset.group,
        code: asset.code,
        name: asset.name,
        subtitle: asset.subtitle,
        unit: asset.unit,
        value: value,
        changeBp: rangeChange,
        tone: bpTone(rangeChange)
      },
      range: ui.range,
      ranges: RANGE_DEFS.map(function (range) {
        return { id: range.id, label: range.label, active: range.id === ui.range };
      }),
      series: points,
      empty: empty,
      emptyTitle: emptyTitle,
      emptyText: emptyText,
      pointCount: points.length,
      signature: [asset.key, ui.range, state.t, points.length, value,
        empty ? emptyTitle : points[points.length - 1].value].join('|')
    };
  }

  function buildSettlement(state) {
    var m = state.metrics;
    var income = m.monthlyIncome;
    var interest = m.interestDue;
    var operatingCash = state.cash + income - interest;
    var shortDebtDue = Math.round(state.debt.total * state.debt.shortRatioBp / 10000);
    var canSettle = !state.over && !state.flags.interestShort && state.t < B.TURNS_MAX;
    return {
      rent: m.rent,
      dividend: m.dividend,
      income: income,
      interestDue: interest,
      shortDebtDue: shortDebtDue,
      currentCash: state.cash,
      operatingCash: operatingCash,
      cashShort: operatingCash < 0,
      canSettle: canSettle,
      buttonLabel: '结算下一回合',
      note: '经营后现金未计入短债强制偿还与追保卖出'
    };
  }

  function buildEconomy(state) {
    var env = state.env;
    function bar(value, max) {
      if (typeof value !== 'number' || !Number.isFinite(value) || !max) return null;
      return Math.max(0, Math.min(100, Math.round(value * 100 / max)));
    }
    return {
      metrics: [
        { key: 'rate', label: '月利率', valueText: bpPercent(env.rateBp, 1), barPct: null },
        { key: 'newShort', label: '新增借款短债', valueText: bpPercent(env.newBorrowShortBp, 1), barPct: bar(env.newBorrowShortBp, 10000) },
        { key: 'ltvLimit', label: '抵押率上限', valueText: bpPercent(env.collateralRatioBp, 1), barPct: bar(env.collateralRatioBp, 10000) },
        { key: 'appraisal', label: '银行鉴定系数', valueText: bpPercent(env.apprFactorBp, 1), barPct: null },
        { key: 'depth', label: '市场深度', valueText: numberWithCommas(env.marketDepth), barPct: bar(env.marketDepth, 10000) },
        { key: 'heat', label: '市场热度', valueText: numberWithCommas(state.market.heat), barPct: bar(state.market.heat, B.heatCap) },
        { key: 'gauge', label: '收购压力', valueText: numberWithCommas(state.flags.acquisitionGauge), barPct: bar(state.flags.acquisitionGauge, B.gaugeCap) }
      ]
    };
  }

  function buildAccount(state) {
    var m = state.metrics;
    return {
      equity: m.equity,
      cash: state.cash,
      debt: state.debt.total,
      availableBorrow: m.availableBorrow,
      ltvBp: m.ltvBp,
      ltvLimitBp: m.ltvLimitBp
    };
  }
  O.buildAccount = buildAccount;

  function buildNews(state, ui) {
    var list = G.news && G.news.list ? G.news.list(state) : [];
    var sorted = list.slice().sort(function (a, b) {
      if (b.at !== a.at) return b.at - a.at;
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    });
    var items = sorted.map(function (item) {
      return {
        id: item.id,
        title: item.title,
        text: item.text,
        at: item.at,
        timeLabel: '第 ' + item.at + ' 月',
        read: item.read === true
      };
    });
    var unreadCount = 0;
    for (var i = 0; i < items.length; i++) if (!items[i].read) unreadCount += 1;
    var expanded = ui.newsExpanded === true;
    var visible = expanded ? items : items.slice(0, 3);
    return {
      items: visible,
      total: items.length,
      unreadCount: unreadCount,
      expanded: expanded,
      hasMore: items.length > 3,
      canExpand: items.length > 3 || expanded,
      toggleLabel: expanded ? '收起' : '全部消息',
      empty: items.length === 0
    };
  }

  function buildHeader(state) {
    var round = roundOf(state);
    return {
      round: round,
      turns: B.TURNS_MAX,
      monthLabel: S.roundLabel(round),
      actName: B.act(round).name,
      status: statusOf(state),
      historyCount: state.history.length
    };
  }

  O.buildModel = function (state, ui) {
    if (!state || !state.metrics || !state.env) throw new Error('overview: invalid state');
    var normalized = O.normalizeUi(ui, state);
    var selectorItems = buildSelectorItems(state, normalized);
    var header = buildHeader(state);
    return {
      header: header,
      account: buildAccount(state),
      settlement: buildSettlement(state),
      economy: buildEconomy(state),
      selector: {
        tabs: ASSET_TABS.map(function (tab) {
          return { id: tab.id, label: tab.label, active: tab.id === normalized.selectorTab };
        }),
        activeTab: normalized.selectorTab,
        items: selectorItems
      },
      chart: buildChart(state, normalized),
      news: buildNews(state, normalized),
      ticker: buildTicker(state, normalized),
      ui: normalized
    };
  };

  G.overview = O;
})(window.Game = window.Game || {});
