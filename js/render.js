(function (G) {
  'use strict';

  var B = G.balance;
  var S = G.state;
  var sim = G.sim;
  var O = G.overview;

  var VIEWS = [
    { id: 'overview', label: '总览' },
    { id: 'assets', label: '资产' },
    { id: 'stocks', label: '股票' },
    { id: 'land', label: '地产' },
    { id: 'loans', label: '贷款' }
  ];
  var R = {};

  // This file only turns state into HTML. It does not calculate financial
  // values and it does not touch the DOM.
  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatNumber(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return String(value);
    return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function num(value) {
    return esc(formatNumber(value));
  }

  function pct(valueBp) {
    return esc(sim.formatBpPercent(valueBp));
  }

  function roundOf(state) {
    return state.env && state.env.round
      ? state.env.round
      : Math.min(state.t + 1, B.TURNS_MAX);
  }

  function normalizeView(view) {
    for (var i = 0; i < VIEWS.length; i++) {
      if (VIEWS[i].id === view) return view;
    }
    return 'overview';
  }

  function stat(label, value, sub, modifier) {
    return '<article class="stat' + (modifier ? ' ' + modifier : '') + '">'
      + '<span class="stat-label">' + esc(label) + '</span>'
      + '<strong class="stat-value">' + value + '</strong>'
      + (sub ? '<span class="stat-sub">' + sub + '</span>' : '')
      + '</article>';
  }

  function statusOf(state) {
    if (state.over) {
      return state.flags.survived
        ? { key: 'survived', label: '终局' }
        : { key: 'bankrupt', label: '已破产' };
    }
    if (state.flags.interestShort) return { key: 'paused', label: '付息待决' };
    return { key: 'running', label: '进行中' };
  }

  // Compact terminal header used by the overview and the simple route shells.
  function renderTopbar(state, active, interactive) {
    var round = roundOf(state);
    var status = statusOf(state);
    var nav = '';
    if (interactive !== false) {
      var items = '';
      for (var i = 0; i < VIEWS.length; i++) {
        var on = VIEWS[i].id === active;
        items += '<button type="button" class="view-tab' + (on ? ' is-active' : '')
          + '" data-tab="' + VIEWS[i].id + '"'
          + (on ? ' aria-current="page"' : '') + '>'
          + esc(VIEWS[i].label) + '</button>';
      }
      nav = '<nav class="terminal-nav" aria-label="主导航">' + items + '</nav>';
    }
    return '<header class="terminal-topbar">'
      + '<h1 class="sr-only">日本泡沫经济模拟器</h1>'
      + '<div class="brand" aria-label="泡沫纪元 · 日本泡沫经济模拟器">'
      + '<span class="brand-mark" aria-hidden="true">'
      + '<svg viewBox="0 0 24 24" width="24" height="24" fill="none">'
      + '<path d="M4 17.5V12m5 5.5V8m5 9.5V4.5m5 13V10" stroke="currentColor" stroke-width="2.4" stroke-linecap="square"/>'
      + '<path d="M3 20h18" stroke="currentColor" stroke-width="1.2" opacity=".45"/>'
      + '</svg></span>'
      + '<span class="brand-copy"><strong>泡沫纪元</strong><small>BUBBLE DESK</small></span>'
      + '</div>'
      + nav
      + '<div class="terminal-round">'
      + '<span class="round-index">第 <strong>' + round + '</strong><i>/ ' + B.TURNS_MAX + '</i></span>'
      + '<span class="round-sep" aria-hidden="true"></span>'
      + '<span class="round-month">' + esc(S.roundLabel(round)) + '</span>'
      + '<span class="round-act">' + esc(B.act(round).name) + '</span>'
      + '<span class="terminal-status is-' + status.key + '"><i aria-hidden="true"></i>' + esc(status.label) + '</span>'
      + '</div>'
      + '</header>';
  }

  function renderNotice(notice) {
    if (!notice) return '';
    return '<p class="notice" role="alert">' + esc(notice) + '</p>';
  }

  function renderSummary(state) {
    var m = state.metrics;
    var cards = [];

    cards.push(stat(
      '净资产（万元）',
      num(m.equity),
      '',
      m.equity <= 0 ? 'is-negative' : ''
    ));
    cards.push(stat(
      '现金（万元）',
      num(state.cash),
      state.flags.interestShort ? '付息待决：现金为负' : '',
      state.cash < 0 ? 'is-negative' : ''
    ));
    cards.push(stat(
      '总债务（万元）',
      num(state.debt.total),
      '短债 ' + pct(state.debt.shortRatioBp) + ' · 月利率 ' + pct(state.debt.avgRateBp)
    ));
    cards.push(stat(
      '土地账面（万元）',
      num(state.land.book),
      '银行鉴定 ' + pct(state.land.apprFactorBp)
    ));
    cards.push(stat('股票市值（万元）', num(m.stockValue)));
    cards.push(stat('抵押值（万元）', num(m.collateralValue)));
    cards.push(stat(
      'LTV',
      pct(m.ltvBp),
      '上限 ' + pct(m.ltvLimitBp)
    ));
    cards.push(stat(
      '可新增借款（万元）',
      num(m.availableBorrow),
      '按本回合抵押率'
    ));
    cards.push(stat(
      '本月经营收入（万元）',
      num(m.monthlyIncome),
      '租金 ' + num(m.rent) + ' + 股息 ' + num(m.dividend)
    ));
    cards.push(stat('本月利息（万元）', num(m.interestDue)));
    cards.push(stat('市场热度', num(state.market.heat), '上限 ' + num(B.heatCap)));
    cards.push(stat('指数', num(state.market.indexLevel)));
    cards.push(stat(
      '收购压力',
      num(state.flags.acquisitionGauge),
      '上限 ' + num(B.gaugeCap)
    ));

    return '<section class="stat-grid" aria-label="核心数字">' + cards.join('') + '</section>';
  }

  function renderHoldingsTable(state) {
    var rows = '';
    for (var s = 0; s < state.stocks.length; s++) {
      var stock = state.stocks[s];
      var def = G.assets.get(stock.id) || {};
      var bound = state.loans && state.loans.contracts.some(function (c) {
        return c.collateralId === stock.id;
      });
      rows += '<tr>'
        + '<td>' + esc(stock.id) + '</td>'
        + '<td>' + esc((def.ticker ? def.ticker + ' · ' : '') + (def.name || '')) + '</td>'
        + '<td class="numeric">' + num(stock.shares) + '</td>'
        + '<td class="numeric">' + num(stock.price) + '</td>'
        + '<td class="numeric">' + num(stock.avgCost) + '</td>'
        + '<td>' + (bound ? '质押锁定' : '') + '</td>'
        + '</tr>';
    }

    return '<table class="holdings-table">'
      + '<thead><tr><th>编码</th><th>名称</th><th class="numeric">股数</th><th class="numeric">现价</th><th class="numeric">成本</th><th>状态</th></tr></thead>'
      + '<tbody>' + rows + '</tbody>'
      + '</table>';
  }

  function stockOptions() {
    var options = '';
    for (var i = 0; i < B.stocks.length; i++) {
      var def = B.stocks[i];
      options += '<option value="' + esc(def.id) + '">'
        + esc(def.id + ' · ' + def.name) + '</option>';
    }
    return options;
  }

  function renderStocks(state) {
    var m = state.metrics;
    return '<section class="panel stocks-panel" aria-label="股票">'
      + '<h2>股票</h2>'
      + '<p class="hint">查看本月报价与持仓，按当前价格买入或卖出。</p>'
      + '<div class="stat-grid">'
      + stat('股票市值（万元）', num(m.stockValue))
      + stat('股票抵押值（万元）', num(m.stockCollateral))
      + stat('指数', num(state.market.indexLevel))
      + stat('市场热度', num(state.market.heat), '上限 ' + num(B.heatCap))
      + '</div>'
      + '<h3>持仓</h3>'
      + renderHoldingsTable(state)
      + '<h3>交易</h3>'
      + '<div class="actions-grid"><div class="action-card">'
      + '<div class="field">'
      + '<label for="stock-ticker">股票</label>'
      + '<div class="field-control">'
      + '<select id="stock-ticker">' + stockOptions() + '</select>'
      + '</div>'
      + '</div>'
      + '<div class="field">'
      + '<label for="stock-qty">数量（股）</label>'
      + '<div class="field-control">'
      + '<input id="stock-qty" type="number" min="1" step="1" inputmode="numeric" autocomplete="off" placeholder="股数">'
      + '<button type="button" data-action="buyStock">买入</button>'
      + '<button type="button" data-action="sellStock">卖出</button>'
      + '</div>'
      + '<p class="hint">按当前价格成交；卖出扣税。</p>'
      + '</div>'
      + '</div></div>'
      + '</section>';
  }

  function renderLand(state) {
    var m = state.metrics;
    var parcels = G.land.list(state);

    var rows = '';
    var buyOptions = '';
    var sellOptions = '';
    for (var i = 0; i < parcels.length; i++) {
      var p = parcels[i];
      var status = p.owned ? (p.pending ? '公示中' : (p.bound ? '已抵押' : '持有')) : '可购买';
      rows += '<tr>'
        + '<td>' + esc(p.id) + '</td>'
        + '<td>' + esc(p.name) + '</td>'
        + '<td>' + esc(p.kind) + '</td>'
        + '<td class="numeric">' + num(p.book) + '</td>'
        + '<td class="numeric">' + num(p.marketValue) + '</td>'
        + '<td>' + esc(status) + '</td>'
        + '</tr>';
      if (!p.owned) {
        buyOptions += '<option value="' + esc(p.id) + '">'
          + esc(p.id + ' · ' + p.name + ' · ' + p.marketValue + ' 万元') + '</option>';
      }
      if (p.owned && !p.pending && !p.bound) {
        sellOptions += '<option value="' + esc(p.id) + '">'
          + esc(p.id + ' · ' + p.name) + '</option>';
      }
    }

    return '<section class="panel land-panel" aria-label="地产">'
      + '<h2>地产</h2>'
      + '<p class="hint">地块按编码整块持有与出售，成交时扣除税费与滑点。</p>'
      + '<div class="stat-grid">'
      + stat('土地账面（万元）', num(state.land.book), '银行鉴定 ' + pct(state.land.apprFactorBp))
      + stat('土地抵押值（万元）', num(m.landCollateral), '抵押率上限 ' + pct(m.ltvLimitBp))
      + stat('可新增借款（万元）', num(m.availableBorrow), '按本回合抵押率')
      + stat('本月租金（万元）', num(m.rent))
      + '</div>'
      + '<h3>地块台账</h3>'
      + '<table class="holdings-table">'
      + '<thead><tr><th>编码</th><th>名称</th><th>类型</th><th class="numeric">账面</th><th class="numeric">市价</th><th>状态</th></tr></thead>'
      + '<tbody>' + rows + '</tbody>'
      + '</table>'
      + '<div class="actions-grid"><div class="action-card">'
      + '<div class="field">'
      + '<label for="land-buy-id">购买地块</label>'
      + '<div class="field-control">'
      + '<select id="land-buy-id">' + buyOptions + '</select>'
      + '<button type="button" data-action="buyLand">买地</button>'
      + '</div>'
      + '<p class="hint">当前现金 ' + num(state.cash) + ' 万元；整块购买，按市价成交。</p>'
      + '</div>'
      + '<div class="field">'
      + '<label for="land-sell-id">出售地块</label>'
      + '<div class="field-control">'
      + '<select id="land-sell-id">' + sellOptions + '</select>'
      + '<button type="button" data-action="sellLand">卖地</button>'
      + '</div>'
      + '<p class="hint">整块出售，不可部分买卖。</p>'
      + '</div>'
      + '</div></div>'
      + '</section>';
  }

  function signedChange(valueBp) {
    return valueBp == null ? '—' : esc(O.formatSignedBpPercent(valueBp, 2));
  }

  function toneClass(tone) {
    if (tone === 'up') return 'is-up';
    if (tone === 'down') return 'is-down';
    return 'is-flat';
  }

  function renderTickerItem(item, duplicate) {
    var hidden = duplicate ? ' tabindex="-1" aria-hidden="true"' : '';
    var change = signedChange(item.changeBp);
    var label = item.label + ' ' + O.formatNumber(item.value) + ' ' + change;
    return '<button type="button" class="ticker-item' + (item.selected ? ' is-selected' : '')
      + '" data-ui-action="select-asset" data-asset-key="' + esc(item.key) + '"'
      + ' aria-label="' + esc(label) + '"' + hidden + '>'
      + '<span class="ticker-name">' + esc(item.label) + '</span>'
      + '<span class="ticker-value">' + esc(O.formatNumber(item.value)) + '</span>'
      + '<span class="ticker-change ' + toneClass(item.tone) + '">' + change + '</span>'
      + '</button>';
  }

  function renderTicker(items) {
    var primary = '';
    var duplicate = '';
    for (var i = 0; i < items.length; i++) {
      primary += renderTickerItem(items[i], false);
      duplicate += renderTickerItem(items[i], true);
    }
    return '<div class="ticker-bar" data-ticker aria-label="市场行情滚动条">'
      + '<div class="ticker-caption"><i aria-hidden="true"></i><span>市场快报</span></div>'
      + '<div class="ticker-viewport">'
      + '<div class="ticker-track">'
      + '<div class="ticker-group">' + primary + '</div>'
      + '<div class="ticker-group" aria-hidden="true">' + duplicate + '</div>'
      + '</div></div></div>';
  }

  function renderAssetRow(item) {
    return '<button type="button" class="asset-row' + (item.selected ? ' is-selected' : '')
      + '" data-ui-action="select-asset" data-asset-key="' + esc(item.key) + '"'
      + ' aria-pressed="' + (item.selected ? 'true' : 'false') + '">'
      + '<span class="asset-main"><span class="asset-code">' + esc(item.code) + '</span>'
      + '<span class="asset-name" title="' + esc(item.name) + '">' + esc(item.name) + '</span></span>'
      + '<span class="asset-price">' + esc(O.formatNumber(item.price)) + '</span>'
      + '<span class="asset-change ' + toneClass(item.tone) + '">' + signedChange(item.changeBp) + '</span>'
      + '</button>';
  }

  function renderNewsItem(item) {
    var unread = !item.read;
    return '<button type="button" class="news-item' + (unread ? ' is-unread' : '') + '"'
      + ' data-ui-action="mark-news" data-news-id="' + esc(item.id) + '"'
      + (unread ? '' : ' disabled')
      + ' aria-label="' + esc((unread ? '未读消息：' : '已读消息：') + item.title) + '">'
      + '<span class="news-meta"><i aria-hidden="true"></i><span>' + esc(item.timeLabel) + '</span>'
      + '<span class="news-state">' + (unread ? '未读' : '已读') + '</span></span>'
      + '<strong class="news-title">' + esc(item.title) + '</strong>'
      + '<span class="news-summary">' + esc(item.text) + '</span>'
      + '</button>';
  }

  function renderTerminalOverview(state, notice, ui) {
    var model = O.buildModel(state, ui);
    var header = model.header;
    var account = model.account;
    var settlement = model.settlement;
    var chart = model.chart;
    var economy = '';
    var i;
    for (i = 0; i < model.economy.metrics.length; i++) {
      var metric = model.economy.metrics[i];
      economy += '<div class="economy-item">'
        + '<div class="economy-line"><span>' + esc(metric.label) + '</span>'
        + '<strong>' + esc(metric.valueText) + '</strong></div>'
        + (metric.barPct == null ? ''
          : '<span class="economy-track" aria-hidden="true"><i style="width:' + metric.barPct + '%"></i></span>')
        + '</div>';
    }

    var selectorTabs = '';
    for (i = 0; i < model.selector.tabs.length; i++) {
      var selectorTab = model.selector.tabs[i];
      selectorTabs += '<button type="button" class="selector-tab' + (selectorTab.active ? ' is-active' : '')
        + '" data-ui-action="set-selector-tab" data-selector-tab="' + selectorTab.id + '"'
        + ' aria-pressed="' + (selectorTab.active ? 'true' : 'false') + '">'
        + esc(selectorTab.label) + '</button>';
    }
    var assetRows = '';
    for (i = 0; i < model.selector.items.length; i++) assetRows += renderAssetRow(model.selector.items[i]);

    var ranges = '';
    for (i = 0; i < chart.ranges.length; i++) {
      var range = chart.ranges[i];
      ranges += '<button type="button" class="range-btn' + (range.active ? ' is-active' : '')
        + '" data-ui-action="set-range" data-range="' + range.id + '"'
        + ' aria-pressed="' + (range.active ? 'true' : 'false') + '">'
        + esc(range.label) + '</button>';
    }

    var newsItems = '';
    if (model.news.empty) {
      newsItems = '<p class="news-empty">本月暂无公告。</p>';
    } else {
      for (i = 0; i < model.news.items.length; i++) newsItems += renderNewsItem(model.news.items[i]);
    }
    var footerLeft = model.news.canExpand
      ? '<button type="button" class="link-btn" data-ui-action="toggle-news">'
        + (model.news.expanded ? '收起' : '全部消息 (' + model.news.total + ')') + '</button>'
      : '<span class="news-total">共 ' + model.news.total + ' 条</span>';
    var markAllLabel = model.news.unreadCount > 0 ? '全部已读' : '已全部阅读';
    var newsFooter = '<div class="news-foot">' + footerLeft
      + '<button type="button" class="link-btn" data-ui-action="mark-all-news"'
      + (model.news.unreadCount > 0 ? '' : ' disabled') + '>' + markAllLabel + '</button></div>';

    var settleButton = settlement.canSettle
      ? '<button type="button" class="settle-btn" data-action="settleTurn">'
        + '<span>' + esc(settlement.buttonLabel) + '</span><i aria-hidden="true">→</i></button>'
      : '<button type="button" class="settle-btn" disabled>' + esc(header.status.label) + '</button>';
    var cashShortNote = settlement.cashShort
      ? '<p class="settle-alert" role="status"><i aria-hidden="true">!</i>按当前收支，结算时现金可能不足以付息。</p>'
      : '';

    var valueText = O.formatNumber(chart.selected.value);
    var quoteChange = signedChange(chart.selected.changeBp);
    var chartEmpty = chart.empty
      ? '<div class="chart-empty"><span class="chart-empty-mark" aria-hidden="true">'
        + '<svg viewBox="0 0 84 36" width="84" height="36" fill="none">'
        + '<path d="M2 29L18 22l13 4 15-14 14 7 20-15" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'
        + '<circle cx="80" cy="4" r="3" fill="currentColor"/></svg></span>'
        + '<strong>' + esc(chart.emptyTitle) + '</strong><span>' + esc(chart.emptyText) + '</span></div>'
      : '';
    var legendText = chart.empty ? '尚无行情点' : chart.pointCount + ' 个行情点';
    var unreadPill = model.news.unreadCount > 0
      ? '<span class="news-unread">' + model.news.unreadCount + ' 条未读</span>'
      : '<span class="news-unread is-zero">已读</span>';

    var settlementHtml = '<section class="terminal-panel settlement-panel" aria-labelledby="overview-settlement-title">'
      + '<div class="panel-heading"><div><span class="panel-kicker">SETTLEMENT</span>'
      + '<h2 id="overview-settlement-title">本月结算</h2></div>'
      + '<span class="panel-tag">第 ' + header.round + ' 回合</span></div>'
      + '<div class="settle-hero"><div class="settle-hero-main"><span>净资产 <em>万元</em></span>'
      + '<strong class="' + (account.equity <= 0 ? 'is-down' : '') + '">' + esc(O.formatNumber(account.equity)) + '</strong></div>'
      + '<div class="settle-hero-side"><span>现金 <strong>' + esc(O.formatNumber(account.cash)) + '</strong></span>'
      + '<span>总债务 <strong>' + esc(O.formatNumber(account.debt)) + '</strong></span></div></div>'
      + '<dl class="settle-flow">'
      + '<div><dt>租金收入</dt><dd class="is-up">+' + esc(O.formatNumber(settlement.rent)) + '</dd></div>'
      + '<div><dt>股息收入</dt><dd class="is-up">+' + esc(O.formatNumber(settlement.dividend)) + '</dd></div>'
      + '<div><dt>应付利息</dt><dd' + (settlement.interestDue > 0 ? ' class="is-down">-' : '>')
      + esc(O.formatNumber(settlement.interestDue)) + '</dd></div>'
      + '<div><dt>到期短债</dt><dd>' + esc(O.formatNumber(settlement.shortDebtDue)) + '</dd></div>'
      + '<div class="settle-total"><dt>经营后现金</dt><dd class="' + (settlement.cashShort ? 'is-down' : '') + '">'
      + esc(O.formatNumber(settlement.operatingCash)) + '<small>万元</small></dd></div>'
      + '</dl>'
      + '<div class="settle-credit"><span>LTV <strong>' + pct(account.ltvBp) + '</strong>'
      + '<em>上限 ' + pct(account.ltvLimitBp) + '</em></span>'
      + '<span>可借额度 <strong>' + esc(O.formatNumber(account.availableBorrow)) + '</strong> 万</span></div>'
      + '<p class="settle-note">' + esc(settlement.note) + '</p>' + cashShortNote
      + settleButton + '</section>';

    var economyHtml = '<section class="terminal-panel economy-panel" aria-labelledby="overview-economy-title">'
      + '<div class="panel-heading"><div><span class="panel-kicker">MACRO PULSE</span>'
      + '<h2 id="overview-economy-title">经济环境</h2></div>'
      + '<span class="panel-tag">' + esc(header.actName.replace(/^Act\s*\d+\s*·\s*/, '')) + '</span></div>'
      + '<div class="economy-list">' + economy + '</div></section>';

    var chartHtml = '<section class="terminal-panel chart-panel" aria-labelledby="overview-chart-title">'
      + '<header class="chart-head"><div class="chart-identity">'
      + '<span class="panel-kicker">' + esc(chart.selected.subtitle) + '</span>'
      + '<div class="chart-name-row"><h2 id="overview-chart-title">' + esc(chart.selected.name) + '</h2>'
      + '<span class="chart-code">' + esc(chart.selected.code) + '</span></div>'
      + '<div class="chart-quote"><strong>' + esc(valueText) + '</strong>'
      + '<span class="quote-unit">' + esc(chart.selected.unit) + '</span>'
      + '<span class="quote-change ' + toneClass(chart.selected.tone) + '">' + quoteChange + '</span>'
      + '<span class="quote-caption">区间涨跌</span></div></div>'
      + '<div class="range-group" role="group" aria-label="图表时间范围">' + ranges + '</div></header>'
      + '<div class="chart-stage' + (chart.empty ? ' is-empty' : '') + '">'
      + '<div id="overview-chart-slot" class="chart-slot"></div>'
      + '<div class="chart-readout" data-chart-hover>移动十字线查看历史月度点位</div>'
      + chartEmpty + '</div>'
      + '<footer class="chart-foot"><span><i aria-hidden="true"></i>' + esc(chart.selected.name) + ' · 月度走势（含固定开局预热）</span>'
      + '<span>' + esc(legendText) + '</span></footer></section>';

    var selectorHtml = '<section class="terminal-panel selector-panel" aria-labelledby="overview-selector-title">'
      + '<div class="selector-top"><div class="panel-heading"><div><span class="panel-kicker">WATCHLIST</span>'
      + '<h2 id="overview-selector-title">行情选择</h2></div></div>'
      + '<div class="selector-tabs" role="group" aria-label="资产类别">' + selectorTabs + '</div></div>'
      + '<div class="asset-list-head" aria-hidden="true"><span>名称</span><span>最新</span><span>本月</span></div>'
      + '<div class="asset-list" role="list" aria-label="可切换行情的资产">' + assetRows + '</div></section>';

    var newsHtml = '<section class="terminal-panel news-panel" aria-labelledby="overview-news-title">'
      + '<div class="news-head"><div class="panel-heading"><div><span class="panel-kicker">NEWSWIRE</span>'
      + '<h2 id="overview-news-title">最新消息</h2></div></div>' + unreadPill + '</div>'
      + '<div class="news-scroll' + (model.news.expanded ? ' is-expanded' : '') + '">' + newsItems + '</div>'
      + newsFooter + '</section>';

    return '<div class="terminal-shell">'
      + renderTopbar(state, 'overview', true)
      + renderNotice(notice)
      + '<div class="terminal-main">'
      + '<aside class="terminal-left" aria-label="结算与经济环境">' + settlementHtml + economyHtml + '</aside>'
      + '<div class="terminal-center">' + chartHtml + '</div>'
      + '<aside class="terminal-right" aria-label="行情与消息">' + selectorHtml + newsHtml + '</aside>'
      + '</div>'
      + renderTicker(model.ticker)
      + '</div>';
  }

  function renderSimplePage(state, kind) {
    var account = O.buildAccount(state);
    var m = state.metrics;
    if (kind === 'assets') {
      return '<section class="route-card" aria-labelledby="asset-route-title">'
        + '<span class="panel-kicker">PORTFOLIO</span><h1 id="asset-route-title">我的资产</h1>'
        + '<p class="route-lead">集中盘点现金、股票与地产的账面价值，再前往对应市场调整持仓。</p>'
        + '<div class="route-metrics">'
        + '<div><span>净资产</span><strong>' + esc(O.formatNumber(account.equity)) + '</strong><small>万元</small></div>'
        + '<div><span>现金</span><strong>' + esc(O.formatNumber(account.cash)) + '</strong><small>万元</small></div>'
        + '<div><span>股票市值</span><strong>' + esc(O.formatNumber(m.stockValue)) + '</strong><small>万元</small></div>'
        + '<div><span>土地账面</span><strong>' + esc(O.formatNumber(state.land.book)) + '</strong><small>万元</small></div>'
        + '<div><span>总债务</span><strong>' + esc(O.formatNumber(account.debt)) + '</strong><small>万元</small></div>'
        + '</div><div class="route-actions">'
        + '<button type="button" class="primary" data-tab="stocks">查看股票</button>'
        + '<button type="button" data-tab="land">查看地产</button>'
        + '<button type="button" data-tab="overview">返回总览</button></div></section>';
    }
    return '<section class="route-card" aria-labelledby="loan-route-title">'
      + '<span class="panel-kicker">CREDIT DESK</span><h1 id="loan-route-title">贷款</h1>'
      + '<p class="route-lead">这里将承担借款、抵押物和还款的日常管理；当前先呈现本月债务概况。</p>'
      + '<div class="route-metrics">'
      + '<div><span>总债务</span><strong>' + esc(O.formatNumber(state.debt.total)) + '</strong><small>万元</small></div>'
      + '<div><span>平均利率</span><strong>' + pct(state.debt.avgRateBp) + '</strong><small>月</small></div>'
      + '<div><span>短债占比</span><strong>' + pct(state.debt.shortRatioBp) + '</strong><small></small></div>'
      + '<div><span>本月利息</span><strong>' + esc(O.formatNumber(m.interestDue)) + '</strong><small>万元</small></div>'
      + '<div><span>可借额度</span><strong>' + esc(O.formatNumber(account.availableBorrow)) + '</strong><small>万元</small></div>'
      + '</div><div class="route-actions">'
      + '<button type="button" class="primary" data-tab="overview">返回总览</button>'
      + '<button type="button" data-tab="assets">查看资产</button></div></section>';
  }

  function renderInterestDialog(state) {
    var pending = state.pendingSettlement || {};
    return '<div class="modal-backdrop">'
      + '<section class="modal" role="dialog" aria-modal="true" aria-labelledby="interest-dialog-title">'
      + '<h2 id="interest-dialog-title">付息不足</h2>'
      + '<p>现金不足以支付本月利息。请先选择处理方式；选择后会继续完成当月剩余结算。</p>'
      + '<dl class="env-grid">'
      + '<div><dt>本月应付利息</dt><dd>' + num(pending.interestDue || 0) + ' 万元</dd></div>'
      + '<div><dt>资金缺口</dt><dd>' + num(pending.shortfall || 0) + ' 万元</dd></div>'
      + '<div><dt>当前现金</dt><dd>' + num(state.cash) + ' 万元</dd></div>'
      + '<div><dt>已入账租金</dt><dd>' + num(pending.rent || 0) + ' 万元</dd></div>'
      + '<div><dt>已入账股息</dt><dd>' + num(pending.dividend || 0) + ' 万元</dd></div>'
      + '</dl>'
      + '<div class="modal-actions">'
      + '<button type="button" class="primary" data-action="borrowToPay">借新还息</button>'
      + '<button type="button" class="danger" data-action="defaultInterest">违约并立即追保</button>'
      + '</div>'
      + '</section>'
      + '</div>';
  }

  function renderGameOver(state) {
    var survived = state.flags.survived;
    var reason = survived
      ? '你活到了终局。'
      : (state.overReason || '公司已经破产。');
    return '<section class="panel verdict' + (survived ? ' verdict-survived' : '') + '" role="status">'
      + '<h2>游戏结束</h2>'
      + '<p>' + esc(reason) + '</p>'
      + '<div class="settle-row">'
      + '<button type="button" class="primary" data-action="restart">重新开始</button>'
      + '</div>'
      + '</section>';
  }

  R.app = function (state, notice, view, ui) {
    if (!state || !state.metrics || !state.env) {
      return '<section class="panel"><p class="notice">游戏状态无效。</p></section>';
    }

    var active = normalizeView(view);

    if (state.over) {
      return '<div class="terminal-page">' + renderTopbar(state, active, false)
        + '<div class="page-content legacy-page">' + renderNotice(notice)
        + renderSummary(state) + renderGameOver(state) + '</div></div>';
    }

    if (state.flags.interestShort) {
      return '<div class="terminal-page">' + renderTopbar(state, active, false)
        + '<div class="page-content legacy-page">' + renderNotice(notice)
        + renderSummary(state) + '</div>' + renderInterestDialog(state) + '</div>';
    }

    if (active === 'overview') {
      return renderTerminalOverview(state, notice, ui);
    }

    var content = '';
    if (active === 'stocks') content = renderStocks(state);
    else if (active === 'land') content = renderLand(state);
    else content = renderSimplePage(state, active);

    return '<div class="terminal-page">' + renderTopbar(state, active, true)
      + '<div class="page-content">' + renderNotice(notice) + content + '</div></div>';
  };

  R.views = VIEWS.slice();
  G.render = R;
})(window.Game = window.Game || {});
