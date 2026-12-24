(function (G) {
  'use strict';

  // Every tunable number, curve and scripted event lives here.
  var B = {};

  B.TURNS_MAX = 72;
  B.monthsPerYear = 12;
  B.startYear = 1985;
  B.startMonth = 1;
  B.defaultSeed = 12345;

  // Safety rails. Real game values are many orders of magnitude smaller.
  B.maxAmount = 1e11;
  B.heatCap = 10000;
  B.gaugeCap = 10000;
  B.ltvCapBp = 200000;
  B.rateCapBp = 2000;
  B.shortRatioCapBp = 10000;
  B.gMinBp = -5000;
  B.gMaxBp = 3000;
  B.interestCoverCapBp = 100000;

  B.start = {
    cash: 1000,
    landBook: 0,
    debt: 0,
    indexLevel: 10000
  };

  // Phase 1 engine benchmark only. The real start never reads these values.
  B.dev = {
    leverageLastRound: 60,
    leverageReserveMonths: 2,
    leverageIterations: 16
  };

  B.acts = [
    {
      id: 1,
      name: 'Act 1 · 小公司',
      pressure: '收购压力',
      note: '利率低、放水、抵押松。先活下来，再把杠杆架起来。',
      range: '1985 — 1986'
    },
    {
      id: 2,
      name: 'Act 2 · 融资狂欢',
      pressure: '融资绑定拉满',
      note: '市场热度升温，地价加速。借得越多，账面越漂亮。',
      range: '1987 — 1989'
    },
    {
      id: 3,
      name: 'Act 3 · 债务危机',
      pressure: '利率 > 涨幅、追保、传染',
      note: '地价先暴跌后阴跌，银行收紧鉴定与抵押率。活着比赚得多重要。',
      range: '1990'
    }
  ];

  // t = round being settled / last settled, 1..B.TURNS_MAX.
  // 1..24 Act 1, 25..60 Act 2, 61..72 Act 3.
  B.actOf = function (t) {
    if (t <= 24) return 1;
    if (t <= 60) return 2;
    return 3;
  };

  B.act = function (t) {
    return B.acts[B.actOf(t) - 1];
  };

  // Tradable listed vehicles. The stable asset ID is S-###; ticker is only a
  // short display code. No counterparties, no NPCs.
  // noiseBp: monthly close noise. wickBp: display-only high/low range for the
  // monthly K-line candles (the candle fields are for chart consumers only).
  B.stocks = [
    { id: 'S-001', ticker: 'A', name: '大和商社', betaBp: 6000, noiseBp: 300, wickBp: 200 },
    { id: 'S-002', ticker: 'B', name: '东海银行', betaBp: 10000, noiseBp: 300, wickBp: 250 },
    { id: 'S-003', ticker: 'C', name: '东洋地产', betaBp: 15000, noiseBp: 450, wickBp: 300 },
    { id: 'S-004', ticker: 'D', name: '三菱商事', betaBp: 6500, noiseBp: 300, wickBp: 210 },
    { id: 'S-005', ticker: 'E', name: '三井物产', betaBp: 7000, noiseBp: 320, wickBp: 220 },
    { id: 'S-006', ticker: 'F', name: '住友银行', betaBp: 9500, noiseBp: 280, wickBp: 240 },
    { id: 'S-007', ticker: 'G', name: '富士银行', betaBp: 9000, noiseBp: 280, wickBp: 240 },
    { id: 'S-008', ticker: 'H', name: '野村证券', betaBp: 14000, noiseBp: 500, wickBp: 320 },
    { id: 'S-009', ticker: 'I', name: '日兴证券', betaBp: 13000, noiseBp: 480, wickBp: 310 },
    { id: 'S-010', ticker: 'J', name: '东京海上火灾', betaBp: 8000, noiseBp: 280, wickBp: 230 },
    { id: 'S-011', ticker: 'K', name: '日本制铁', betaBp: 7500, noiseBp: 320, wickBp: 230 },
    { id: 'S-012', ticker: 'L', name: '松下电器', betaBp: 8500, noiseBp: 350, wickBp: 240 }
  ];

  // Land parcels. Every parcel is a whole, indivisible asset: it is bought,
  // revalued and sold by its stable ID. initialValue is the book/market value
  // at t = 0 (before round 1). x / y are 0..1000 map coordinates for the map
  // pin layer; the map image itself is still deferred.
  B.landParcels = [
    { id: 'L-001', name: '银座核心商业地块', kind: '商业', x: 820, y: 430, initialValue: 900 },
    { id: 'L-002', name: '丸之内写字楼地块', kind: '办公', x: 760, y: 380, initialValue: 760 },
    { id: 'L-003', name: '六本木住宅地块', kind: '住宅', x: 640, y: 470, initialValue: 560 },
    { id: 'L-004', name: '品川仓储物流地块', kind: '仓储', x: 620, y: 720, initialValue: 420 },
    { id: 'L-005', name: '新宿站前综合地块', kind: '综合', x: 500, y: 350, initialValue: 1250 },
    { id: 'L-006', name: '筑地市场商铺地块', kind: '商铺', x: 860, y: 560, initialValue: 350 },
    { id: 'L-007', name: '多摩川郊区住宅地块', kind: '住宅', x: 300, y: 640, initialValue: 300 },
    { id: 'L-008', name: '横滨港工业地块', kind: '工业', x: 420, y: 820, initialValue: 680 }
  ];

  // Bank products / windows. B-001..B-004 are the four bank tabs; B-003 is a
  // sale service, not a loan. rateSpreadBp is added to env.rateBp. shortBp null
  // means "use env.newBorrowShortBp at drawdown".
  B.bankProducts = [
    {
      id: 'B-001', name: '短期无抵押借贷', type: 'loan', collateral: 'none',
      limitBasis: 'equity', limitBp: 3000, rateSpreadBp: 100, shortBp: 10000
    },
    {
      id: 'B-002', name: '地产借贷', type: 'loan', collateral: 'land',
      limitBasis: 'collateral', rateSpreadBp: 0, shortBp: null
    },
    {
      id: 'B-003', name: '地产出售', type: 'service', collateral: 'land'
    },
    {
      id: 'B-004', name: '股票抵押借贷', type: 'loan', collateral: 'stock',
      limitBasis: 'collateral', rateSpreadBp: 50, shortBp: null
    }
  ];

  // Index points -> yen-ish per-share price in the game's 万円 unit.
  B.stockPriceDivisor = 100;
  B.stockPriceMin = 1;

  B.rateBp = function (t) {
    if (t <= 24) return 30;
    if (t <= 60) return 40;
    return 85;
  };

  // Act 1/2 70%, Act 3 45%.
  B.collateralRatioBp = function (t) {
    return t <= 60 ? 7000 : 4500;
  };

  B.stockHaircutBp = 5000;

  // Bank appraisal multiplier: euphoria first, liquidation value later.
  B.apprFactorBp = function (t) {
    if (t <= 24) return 10500;
    if (t <= 60) return 11000;
    return 9000;
  };

  // Monthly land-price growth, basis points.
  // Calibration note (Phase 1): the appendix's 2 x -500bp crash plus -60bp
  // tail only removes ~15% from the peak and never clears the "fall by more
  // than half" anchor. Two violent months + a long small-negative tail remove
  // ~51% from the peak while still following "暴跌 -> 长期阴跌".
  B.baseG = function (t) {
    if (t <= 24) return 80;
    if (t <= 60) return 120 + Math.floor((t - 25) * 2);
    if (t === 61) return -3000; // -30%
    if (t === 62) return -2500; // -25%
    return -60; // long, slow bleed (-0.6%/month)
  };

  B.lambdaHeatBp = 150;

  // Monthly index growth, basis points. Calibrated for ~3x boom then ~-60%.
  B.baseIndexG = function (t) {
    if (t <= 24) return 110;
    if (t <= 60) return 230 + Math.floor((t - 25) * 5);
    if (t === 61) return -1800;
    if (t === 62) return -1400;
    if (t === 63) return -800;
    if (t === 64) return -500;
    return -500;
  };

  B.lambdaIndexHeatBp = 80;

  // Buying/selling pressure on market heat.
  B.alphaBp = 5000;
  B.betaBp = 8000;
  B.heatScaler = 10000;

  // Monthly liquidity injection/withdrawal in heat bp.
  B.envLiquidityBp = function (t) {
    return t <= 60 ? 50 : -120;
  };

  B.noiseBpLand = 40;
  B.noiseBpIndex = 200;

  B.marketDepth = function (t) {
    if (t <= 24) return 9000;
    if (t <= 60) return 10000;
    if (t <= 62) return 2500;
    if (t <= 65) return 1500;
    return 800;
  };

  B.baseLandSlippageBp = 100;
  B.maxLandSlippageBp = 2500;
  // Extra price concession for selling a large part of the land book. Linear in
  // the fraction sold up to the full book. No hard sale-quantity cap.
  // Keep <= (10000 - sellTaxBp - maxLandSlippageBp) / 2 so net proceeds remain
  // monotone as the sale grows; margin/rollover searches rely on that.
  B.landSaleSizeSlippageBp = 1500;

  // How much of every new loan is short-term. Act 3 = maturity wall.
  B.newBorrowShortBp = function (t) {
    if (t <= 24) return 3500;
    if (t <= 60) return 5000;
    return 7000;
  };

  // Borrow-to-pay / default pushes the debt stack shorter.
  B.rolloverShortIncreaseBp = 600;

  B.refiSuccess = function (shortRatioBp, t) {
    var base = t <= 24 ? 9950 : (t <= 60 ? 9850 : 6800);
    var penalty = Math.round(shortRatioBp * 1500 / 10000);
    return Math.max(500, Math.min(9950, base - penalty));
  };

  B.getPB = function () {
    return 1;
  };

  // Annualised payout yields, converted to monthly cash in simulate.
  B.dividendYieldBp = 200;
  B.rentYieldBp = 200;

  B.sellTaxBp = 100;

  B.acquisitionGaugeStart = 6000;

  // News/event script. gauge is a pressure meter shown to the player.
  B.events = [
    {
      id: 'N-001',
      at: 1,
      title: '泡沫前夜',
      text: '1985 年，广场协议后的日元急速升值。出口转弱，资金却开始涌向土地与股票。'
    },
    {
      id: 'N-002',
      at: 7,
      title: '秃鹫基金举牌',
      text: '一家海外基金在公开市场吸纳股份，要求公司提高资本效率。股东稳定度下降。',
      gauge: -700
    },
    {
      id: 'N-003',
      at: 13,
      title: '地价抬头',
      text: '东京核心区地价连续数月上涨，银行开始主动上门询问是否需要并购贷款。'
    },
    {
      id: 'N-004',
      at: 19,
      title: '收购传闻',
      text: '市场传言一家综合商社正在组建收购联合体。收购压力升温。',
      gauge: -500
    },
    {
      id: 'N-005',
      at: 25,
      title: '融资狂欢',
      text: '金融自由化与低利率叠加，地价与股价进入自我强化的上升螺旋。股东暂时站到了你这边。',
      gauge: 900
    },
    {
      id: 'N-006',
      at: 31,
      title: '股票神话',
      text: '指数再创新高。银行、地产、商社轮番上涨，人人都相信地价不会下跌。'
    },
    {
      id: 'N-007',
      at: 37,
      title: '东京地价飙升',
      text: '核心地块一天一个价，抵押物重估带来的可借额度像滚雪球一样增长。'
    },
    {
      id: 'N-008',
      at: 43,
      title: '窗口指导',
      text: '大藏省要求银行抑制房地产贷款。资金仍在流入，但门缝开始收紧。'
    },
    {
      id: 'N-009',
      at: 49,
      title: '最后的狂欢',
      text: '融资成本仍然很低，地价涨幅远高于利息。每个人都觉得自己能在音乐停下前离场。'
    },
    {
      id: 'N-010',
      at: 55,
      title: '泡沫顶点',
      text: '利率开始抬头，银行内部已经有人讨论“抵押物真的值这个价吗”。'
    },
    {
      id: 'N-011',
      at: 61,
      title: '地价急转直下',
      text: '银行收紧鉴定与抵押率。地价单月重挫，抵押品价值瞬间蒸发，杠杆开始反噬。'
    },
    {
      id: 'N-012',
      at: 62,
      title: '追保潮',
      text: '股价与地价同步下跌，银行要求追加担保。卖出本身又成了下一轮下跌的理由。'
    },
    {
      id: 'N-013',
      at: 64,
      title: '流动性枯竭',
      text: '土地挂牌无人接盘，成交价与账面价的裂口越来越大。想卖，也得有人买。'
    },
    {
      id: 'N-014',
      at: 67,
      title: '资产负债表衰退',
      text: '企业不再追求利润最大化，而是忙着还债。地价进入漫长阴跌。'
    },
    {
      id: 'N-015',
      at: 71,
      title: '漫长阴跌',
      text: '泡沫破裂不是一声巨响，而是一场持续十几年的慢性病。游戏把它压缩成了最后几个月。'
    }
  ];

  B.newsFor = function (t) {
    var out = [];
    for (var i = 0; i < B.events.length; i++) {
      if (B.events[i].at === t) out.push(B.events[i]);
    }
    return out;
  };

  G.balance = B;
})(window.Game = window.Game || {});
