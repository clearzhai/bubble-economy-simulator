(function (G) {
  'use strict';

  var B = G.balance;
  var sim = G.sim;
  var S = G.state;

  // The real game start from SPEC.md. The dev benchmark uses a separate clone.
  var gameState = S.initState(B.defaultSeed);
  var uiNotice = '';
  var activeView = 'overview';
  var overviewUi = G.overview.defaultUi();
  var appRoot = null;
  var chartHost = null;
  var chartInstance = null;
  var chartSeries = null;
  var chartResizeObserver = null;
  var chartDataKey = null;
  var chartHoverEl = null;
  var chartMetrics = { created: 0, mounts: 0, updates: 0 };

  // ---------------------------------------------------------------------------
  // Phase 2 dev harness (the real action layer drives this)
  // ---------------------------------------------------------------------------

  function must(result) {
    if (!result.ok) throw new Error('[dev] action failed: ' + result.msg);
    return result.state;
  }

  // Test-only aggressive policy. It now uses only public Game.actions calls;
  // the production start never runs this.
  function buyAffordableParcels(state, reserve) {
    var bought = true;
    while (bought) {
      bought = false;
      var parcels = G.land.list(state).filter(function (p) {
        return !p.owned && p.marketValue + reserve <= state.cash;
      }).sort(function (a, b) {
        return a.marketValue - b.marketValue;
      });
      if (parcels.length) {
        state = must(G.actions.buyLand(state, parcels[0].id));
        bought = true;
      }
    }
    return state;
  }

  function prepareLeverage(state, round) {
    if (round > B.dev.leverageLastRound) return state;

    for (var k = 0; k < B.dev.leverageIterations; k++) {
      var reserve = sim.getInterestDue(state) * B.dev.leverageReserveMonths;
      state = buyAffordableParcels(state, reserve);

      var capacity = state.metrics.availableBorrow;
      if (capacity <= 0) break;
      state = must(G.actions.borrow(state, capacity));
    }

    var endReserve = sim.getInterestDue(state) * B.dev.leverageReserveMonths;
    state = buyAffordableParcels(state, endReserve);
    return state;
  }

  function devRow(state) {
    return {
      t: state.lastTurn.round,
      g: state.lastTurn.g,
      book: state.land.book,
      equity: state.metrics.equity,
      debt: state.debt.total,
      // The next round's environment may already be loaded on state.metrics,
      // so use the LTV recorded for the settled round.
      LTV: sim.formatBpPercent(state.lastTurn.ltvBp),
      cash: state.cash,
      heat: state.market.heat,
      event: state.lastTurn.event
    };
  }

  G.dev = {};

  // Game.dev.runTurns(72) is the acceptance hook. Both scenarios go through
  // Game.actions; pass { scenario: 'start' } for the untouched production start.
  G.dev.runTurns = function (turns, options) {
    options = options || {};
    if (typeof turns !== 'number' || !Number.isFinite(turns)) turns = B.TURNS_MAX;
    turns = Math.max(1, Math.min(B.TURNS_MAX, Math.floor(turns)));

    var scenario = options.scenario === 'start' ? 'start' : 'leverage';
    var state = S.initState(options.seed);
    var rows = [];

    for (var i = 0; i < turns; i++) {
      if (state.over || state.flags.interestShort) break;
      var round = state.t + 1;
      if (scenario === 'leverage') state = prepareLeverage(state, round);

      var settled = G.actions.settleTurn(state);
      if (!settled.ok) throw new Error('[dev] settle failed: ' + settled.msg);
      state = settled.state;

      // The settlement now stops immediately at step 3 if cash cannot pay
      // interest. This dev policy resolves that prompt immediately by borrowing.
      if (state.flags.interestShort) {
        var resolved = G.actions.borrowToPay(state);
        if (!resolved.ok) throw new Error('[dev] interest resolution failed: ' + resolved.msg);
        state = resolved.state;
      }

      rows.push(devRow(state));
    }

    if (!options.silent) {
      if (console.table) console.table(rows);
      console.log(
        '[dev] scenario=' + (scenario === 'leverage' ? 'leverage (test-only policy, real actions)' : 'start')
        + ' seed=' + state.rngSeed
        + ' settled=' + rows.length
        + ' over=' + state.over
        + ' survived=' + state.flags.survived
        + ' reason=' + (state.overReason || (state.flags.survived ? 'survived to the end' : '-'))
        + ' t=' + state.t
      );
    }

    return { scenario: scenario, rows: rows, state: state };
  };

  // ---------------------------------------------------------------------------
  // Terminal UI: event delegation + persistent chart host.
  // All game-state changes go through Game.actions. overviewUi and the chart
  // instance are presentation state only and never enter gameState/saves.
  // ---------------------------------------------------------------------------

  function chartPalette(tone) {
    if (tone === 'up') {
      return {
        line: '#2EBD85',
        top: 'rgba(46, 189, 133, 0.25)',
        bottom: 'rgba(46, 189, 133, 0.015)'
      };
    }
    if (tone === 'down') {
      return {
        line: '#F6465D',
        top: 'rgba(246, 70, 93, 0.24)',
        bottom: 'rgba(246, 70, 93, 0.015)'
      };
    }
    return {
      line: '#F0B90B',
      top: 'rgba(240, 185, 11, 0.22)',
      bottom: 'rgba(240, 185, 11, 0.015)'
    };
  }

  function chartTimeLabel(time) {
    if (typeof time === 'string') return time.slice(0, 7);
    if (time && typeof time === 'object' && typeof time.year === 'number') {
      var month = typeof time.month === 'number' ? time.month : 1;
      return time.year + '-' + (month < 10 ? '0' + month : '' + month);
    }
    if (typeof time === 'number') {
      return new Date(time * 1000).toISOString().slice(0, 7);
    }
    return '';
  }

  function resetChartHover() {
    if (!chartHoverEl) return;
    chartHoverEl.classList.remove('is-live');
    chartHoverEl.textContent = '移动十字线查看历史月度点位';
  }

  function handleChartHover(param) {
    if (!chartHoverEl || !chartSeries) return;
    if (!param || !param.time || !param.seriesData) {
      resetChartHover();
      return;
    }
    var point = param.seriesData.get(chartSeries);
    if (!point || typeof point.value !== 'number') {
      resetChartHover();
      return;
    }
    chartHoverEl.classList.add('is-live');
    chartHoverEl.textContent = chartTimeLabel(param.time) + '　收盘 '
      + G.overview.formatNumber(point.value);
  }

  function resizeChart() {
    if (!chartInstance || !chartHost || !chartHost.isConnected) return;
    var slot = chartHost.parentNode;
    var width = chartHost.clientWidth || (slot ? slot.clientWidth : 0);
    var height = chartHost.clientHeight || (slot ? slot.clientHeight : 0);
    if (width > 0 && height > 0) chartInstance.applyOptions({ width: width, height: height });
  }

  function ensureChartInstance(slot) {
    if (!chartHost) {
      chartHost = document.createElement('div');
      chartHost.id = 'overview-chart-host';
      chartHost.className = 'market-chart-host';
      chartHost.setAttribute('role', 'img');
    }
    if (chartHost.parentNode !== slot) slot.appendChild(chartHost);
    if (chartInstance) return true;

    var lib = window.LightweightCharts;
    if (!lib || typeof lib.createChart !== 'function') {
      chartHost.classList.add('chart-unavailable');
      return false;
    }
    var width = Math.max(300, slot.clientWidth || chartHost.clientWidth || 600);
    var height = Math.max(220, slot.clientHeight || chartHost.clientHeight || 420);
    chartInstance = lib.createChart(chartHost, {
      width: width,
      height: height,
      layout: {
        background: { type: 'solid', color: 'transparent' },
        textColor: '#929AA5',
        fontFamily: '"Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif',
        fontSize: 11,
        attributionLogo: false
      },
      grid: {
        vertLines: { color: 'rgba(51, 59, 71, 0.32)' },
        horzLines: { color: 'rgba(51, 59, 71, 0.42)' }
      },
      rightPriceScale: {
        borderVisible: false,
        entireTextOnly: true,
        minimumWidth: 64,
        scaleMargins: { top: 0.12, bottom: 0.09 }
      },
      timeScale: {
        borderVisible: false,
        timeVisible: false,
        secondsVisible: false,
        rightOffset: 4,
        barSpacing: 14,
        minBarSpacing: 4,
        lockVisibleTimeRangeOnResize: true
      },
      crosshair: {
        mode: lib.CrosshairMode ? lib.CrosshairMode.Normal : 0,
        vertLine: {
          color: 'rgba(240, 185, 11, 0.38)',
          width: 1,
          style: 2,
          labelBackgroundColor: '#29313D'
        },
        horzLine: {
          color: 'rgba(240, 185, 11, 0.38)',
          width: 1,
          style: 2,
          labelBackgroundColor: '#29313D'
        }
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false
      },
      handleScale: {
        axisPressedMouseMove: true,
        mouseWheel: true,
        pinch: true
      },
      localization: {
        locale: 'zh-CN',
        priceFormatter: function (price) {
          return G.overview.formatNumber(Math.round(price * 100) / 100);
        }
      }
    });
    chartMetrics.created += 1;
    chartSeries = chartInstance.addAreaSeries({
      lineColor: '#F0B90B',
      lineWidth: 2,
      topColor: 'rgba(240, 185, 11, 0.22)',
      bottomColor: 'rgba(240, 185, 11, 0.015)',
      priceLineVisible: true,
      priceLineWidth: 1,
      priceLineColor: 'rgba(240, 185, 11, 0.4)',
      lastValueVisible: true,
      crosshairMarkerVisible: true,
      crosshairMarkerRadius: 4,
      crosshairMarkerBorderColor: '#0B0E11',
      crosshairMarkerBackgroundColor: '#F0B90B',
      priceFormat: { type: 'price', precision: 0, minMove: 1 }
    });
    chartInstance.subscribeCrosshairMove(handleChartHover);
    if (typeof ResizeObserver !== 'undefined') {
      chartResizeObserver = new ResizeObserver(function () { resizeChart(); });
      chartResizeObserver.observe(chartHost);
    }
    return true;
  }

  function applyOverviewChart(model) {
    var slot = appRoot.querySelector('#overview-chart-slot');
    chartHoverEl = appRoot.querySelector('[data-chart-hover]');
    if (!slot) return;
    chartMetrics.mounts += 1;
    if (!ensureChartInstance(slot)) return;
    resizeChart();

    var chart = model.chart;
    var description = chart.selected.name + '历史走势，'
      + (chart.empty ? chart.emptyTitle : chart.pointCount + ' 个历史数据点，最新 '
        + G.overview.formatNumber(chart.selected.value));
    chartHost.setAttribute('aria-label', description);
    if (chartDataKey === chart.signature) {
      resetChartHover();
      return;
    }

    var palette = chartPalette(chart.selected.tone);
    chartSeries.applyOptions({
      lineColor: palette.line,
      topColor: palette.top,
      bottomColor: palette.bottom,
      priceLineColor: palette.line === '#F0B90B' ? 'rgba(240, 185, 11, 0.4)' : palette.line,
      crosshairMarkerBackgroundColor: palette.line
    });
    chartSeries.setData(chart.series);
    chartInstance.applyOptions({
      rightPriceScale: { visible: !chart.empty },
      timeScale: { visible: !chart.empty }
    });
    chartDataKey = chart.signature;
    chartMetrics.updates += 1;
    if (chart.series.length) chartInstance.timeScale().fitContent();
    resetChartHover();
  }

  function captureFocus() {
    if (!appRoot || !document.activeElement || !appRoot.contains(document.activeElement)) return null;
    var el = document.activeElement;
    var attrs = ['data-ui-action', 'data-tab', 'data-action'];
    for (var i = 0; i < attrs.length; i++) {
      if (el.hasAttribute(attrs[i])) {
        var marker = { attr: attrs[i], value: el.getAttribute(attrs[i]) };
        if (attrs[i] === 'data-ui-action') {
          if (marker.value === 'select-asset') {
            marker.keyAttr = 'data-asset-key';
            marker.keyValue = el.getAttribute('data-asset-key');
          } else if (marker.value === 'set-selector-tab') {
            marker.keyAttr = 'data-selector-tab';
            marker.keyValue = el.getAttribute('data-selector-tab');
          } else if (marker.value === 'set-range') {
            marker.keyAttr = 'data-range';
            marker.keyValue = el.getAttribute('data-range');
          }
        }
        return marker;
      }
    }
    return null;
  }

  function restoreFocus(marker) {
    if (!marker) return;
    var nodes = appRoot.querySelectorAll('[' + marker.attr + ']');
    for (var i = 0; i < nodes.length; i++) {
      var matches = nodes[i].getAttribute(marker.attr) === marker.value;
      if (matches && marker.keyAttr) {
        matches = nodes[i].getAttribute(marker.keyAttr) === marker.keyValue;
      }
      if (matches && !nodes[i].disabled) {
        try { nodes[i].focus({ preventScroll: true }); } catch (_) { nodes[i].focus(); }
        return;
      }
    }
  }

  function renderApp() {
    if (!appRoot || !G.render || typeof G.render.app !== 'function') return;
    try {
      var marker = captureFocus();
      appRoot.innerHTML = G.render.app(gameState, uiNotice, activeView, overviewUi);
      var terminal = activeView === 'overview' && !gameState.over && !gameState.flags.interestShort;
      appRoot.setAttribute('data-shell', terminal ? 'overview' : 'page');
      if (terminal) {
        var model = G.overview.buildModel(gameState, overviewUi);
        overviewUi = model.ui;
        applyOverviewChart(model);
      }
      restoreFocus(marker);
    } catch (error) {
      console.error(error);
      appRoot.textContent = '渲染失败：' + (error && error.message ? error.message : error);
    }
  }

  function readNumber(id) {
    var input = document.getElementById(id);
    if (!input) return NaN;
    return input.value === '' ? NaN : Number(input.value);
  }

  function readValue(id) {
    var input = document.getElementById(id);
    return input ? input.value : '';
  }

  function applyResult(result) {
    if (!result || !result.ok) {
      uiNotice = result && result.msg ? result.msg : '操作失败';
      renderApp();
      return;
    }
    gameState = result.state;
    uiNotice = '';
    renderApp();
  }

  function handleAction(action) {
    switch (action) {
      case 'buyLand':
        applyResult(G.actions.buyLand(gameState, readValue('land-buy-id')));
        break;
      case 'sellLand':
        applyResult(G.actions.sellLand(gameState, readValue('land-sell-id')));
        break;
      case 'borrow':
        applyResult(G.actions.borrow(gameState, readNumber('borrow-amount')));
        break;
      case 'repay':
        applyResult(G.actions.repay(gameState, readNumber('repay-amount')));
        break;
      case 'buyStock':
        applyResult(G.actions.buyStock(gameState, readValue('stock-ticker'), readNumber('stock-qty')));
        break;
      case 'sellStock':
        applyResult(G.actions.sellStock(gameState, readValue('stock-ticker'), readNumber('stock-qty')));
        break;
      case 'settleTurn':
        applyResult(G.actions.settleTurn(gameState));
        break;
      case 'borrowToPay':
        applyResult(G.actions.borrowToPay(gameState));
        break;
      case 'defaultInterest':
        applyResult(G.actions.defaultInterest(gameState));
        break;
      case 'restart':
        gameState = S.initState(B.defaultSeed);
        uiNotice = '';
        activeView = 'overview';
        overviewUi = G.overview.defaultUi();
        renderApp();
        break;
    }
  }

  function isKnownView(view) {
    if (!G.render.views) return false;
    for (var i = 0; i < G.render.views.length; i++) {
      if (G.render.views[i].id === view) return true;
    }
    return false;
  }

  function handleUiAction(target) {
    var uiAction = target.getAttribute('data-ui-action');
    if (!uiAction) return false;
    try {
      switch (uiAction) {
        case 'select-asset': {
          var key = target.getAttribute('data-asset-key');
          var group = G.overview.groupOf(gameState, key);
          if (!group) return true;
          overviewUi.selectedAsset = key;
          overviewUi.selectorTab = group;
          uiNotice = '';
          renderApp();
          return true;
        }
        case 'set-selector-tab': {
          var selectorTab = target.getAttribute('data-selector-tab');
          if (selectorTab !== 'stocks' && selectorTab !== 'land') return true;
          overviewUi.selectorTab = selectorTab;
          if (G.overview.groupOf(gameState, overviewUi.selectedAsset) !== selectorTab) {
            overviewUi.selectedAsset = selectorTab === 'land'
              ? G.overview.LAND_INDEX : G.overview.STOCK_INDEX;
          }
          uiNotice = '';
          renderApp();
          return true;
        }
        case 'set-range': {
          var range = target.getAttribute('data-range');
          var known = false;
          for (var i = 0; i < G.overview.RANGES.length; i++) {
            if (G.overview.RANGES[i].id === range) known = true;
          }
          if (!known) return true;
          overviewUi.range = range;
          uiNotice = '';
          renderApp();
          return true;
        }
        case 'toggle-news':
          overviewUi.newsExpanded = !overviewUi.newsExpanded;
          renderApp();
          return true;
        case 'mark-news':
          applyResult(G.actions.markNewsRead(gameState, target.getAttribute('data-news-id')));
          return true;
        case 'mark-all-news':
          applyResult(G.actions.markAllNewsRead(gameState));
          return true;
      }
    } catch (error) {
      console.error(error);
      uiNotice = '操作失败：' + (error && error.message ? error.message : error);
      renderApp();
      return true;
    }
    return false;
  }

  function onAppClick(event) {
    var target = event.target && event.target.closest
      ? event.target.closest('[data-action],[data-tab],[data-ui-action]')
      : null;
    if (!target || !appRoot.contains(target)) return;

    var tab = target.getAttribute('data-tab');
    if (tab) {
      if (!isKnownView(tab)) return;
      activeView = tab;
      uiNotice = '';
      renderApp();
      return;
    }

    if (handleUiAction(target)) return;

    try {
      handleAction(target.getAttribute('data-action'));
    } catch (error) {
      console.error(error);
      uiNotice = '操作失败：' + (error && error.message ? error.message : error);
      renderApp();
    }
  }

  function boot() {
    if (typeof document === 'undefined') return;
    appRoot = document.getElementById('app');
    if (!appRoot) return;
    appRoot.addEventListener('click', onAppClick);
    window.addEventListener('resize', resizeChart);
    renderApp();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot);
    } else {
      boot();
    }
  }

  G.main = {
    phase: '4',
    getState: function () {
      return gameState;
    },
    getUi: function () {
      return G.overview.normalizeUi(overviewUi, gameState);
    },
    getChartInfo: function () {
      return {
        created: chartMetrics.created,
        mounts: chartMetrics.mounts,
        updates: chartMetrics.updates,
        dataKey: chartDataKey,
        hasInstance: !!chartInstance,
        hostMounted: !!(chartHost && chartHost.isConnected)
      };
    }
  };
})(window.Game = window.Game || {});
