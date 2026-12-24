(function (G) {
  'use strict';

  // ---------------------------------------------------------------------------
  // Fixed market display tables (static, hand-editable).
  //
  // This file holds ONLY hand-written constants. The read-only algorithms that
  // turn these constants plus the engine's settled monthly anchors into
  // minute / second / 15m / 1h / 4h / day / week series live in marketData.js.
  //
  // Nothing here is sampled at run time. "shapeSeed" / "volumeCycle" are fixed
  // integer phases baked into the tables, not seeds of a random generator.
  // All units: "bp" = 1/10000 of a price; shape / curve entries are integer
  // percentages (100 = 1.0), applied by marketData.js.
  // ---------------------------------------------------------------------------

  var F = {};

  F.VERSION = 1;
  F.BP = 10000;
  F.minPrice = 1;

  // Every game month (1985-01 .. 1992-12) contains exactly this many trading
  // days: the first 20 Monday-Friday weekdays of the calendar month. Weekly
  // candles are then produced by grouping consecutive trading days by the
  // Monday of their calendar week.
  F.tradingDaysPerMonth = 20;

  // Continuous in-game session used only for display projections.
  // 09:00 -> 17:00, 480 one-minute points (no lunch break in game time).
  F.session = {
    startHour: 9,
    minutes: 480,
    secondsPerMinute: 60,
    label: '09:00-17:00'
  };

  // Data windows exposed by marketData.getSeries().
  F.window = {
    // 15m / 1h / 4h: the last N settled trading days.
    intradayTradingDays: 120,
    // 1s: seconds expanded from the last N one-minute bars of the latest day.
    secondTailMinutes: 5
  };

  // Moving averages computed from closes (default set, also documented in
  // marketData.js). There are no other hidden indicator settings.
  F.maPeriods = [7, 25, 99];

  // Fixed per-asset display profiles. One entry per asset key:
  //   index, land-index, S-001..S-012, L-001..L-008.
  //
  // baseVolume     base daily volume in game lots (integer, >= 28800 is kept)
  // shapeSeed      fixed integer phase that selects path variants
  // dayWiggleBp    amplitude (bp of typical price) of the daily path ripple
  // dayWickBp      daily upper/lower wick amplitude (bp of the higher price)
  // monthWickBp    wick used ONLY when a monthly candle must be derived
  //                (index / land index / parcel); settled stock wicks are real
  // minuteWiggleBp amplitude (bp) of the minute path ripple
  // minuteWickBp   per-minute wick amplitude (bp)
  // secondWiggleBp amplitude (bp) of the 1-second path ripple
  // secondWickBp   per-second wick amplitude (bp)
  // volumeCycle    fixed integer phase for the volume cycle (-10..+10%)
  F.profiles = {
    'index': {
      baseVolume: 4200000, shapeSeed: 21, dayWiggleBp: 170, dayWickBp: 50,
      monthWickBp: 90, minuteWiggleBp: 24, minuteWickBp: 8,
      secondWiggleBp: 10, secondWickBp: 3, volumeCycle: 5
    },
    'land-index': {
      baseVolume: 780000, shapeSeed: 23, dayWiggleBp: 80, dayWickBp: 38,
      monthWickBp: 60, minuteWiggleBp: 16, minuteWickBp: 5,
      secondWiggleBp: 8, secondWickBp: 2, volumeCycle: 9
    },
    'S-001': {
      baseVolume: 268000, shapeSeed: 1, dayWiggleBp: 150, dayWickBp: 70,
      monthWickBp: 0, minuteWiggleBp: 22, minuteWickBp: 7,
      secondWiggleBp: 10, secondWickBp: 3, volumeCycle: 3
    },
    'S-002': {
      baseVolume: 176000, shapeSeed: 2, dayWiggleBp: 120, dayWickBp: 60,
      monthWickBp: 0, minuteWiggleBp: 18, minuteWickBp: 6,
      secondWiggleBp: 8, secondWickBp: 2, volumeCycle: 8
    },
    'S-003': {
      baseVolume: 214000, shapeSeed: 3, dayWiggleBp: 300, dayWickBp: 120,
      monthWickBp: 0, minuteWiggleBp: 36, minuteWickBp: 11,
      secondWiggleBp: 16, secondWickBp: 4, volumeCycle: 13
    },
    'S-004': {
      baseVolume: 322000, shapeSeed: 4, dayWiggleBp: 140, dayWickBp: 66,
      monthWickBp: 0, minuteWiggleBp: 20, minuteWickBp: 6,
      secondWiggleBp: 9, secondWickBp: 3, volumeCycle: 18
    },
    'S-005': {
      baseVolume: 298000, shapeSeed: 5, dayWiggleBp: 155, dayWickBp: 72,
      monthWickBp: 0, minuteWiggleBp: 23, minuteWickBp: 7,
      secondWiggleBp: 10, secondWickBp: 3, volumeCycle: 2
    },
    'S-006': {
      baseVolume: 154000, shapeSeed: 6, dayWiggleBp: 115, dayWickBp: 58,
      monthWickBp: 0, minuteWiggleBp: 17, minuteWickBp: 6,
      secondWiggleBp: 8, secondWickBp: 2, volumeCycle: 7
    },
    'S-007': {
      baseVolume: 148000, shapeSeed: 7, dayWiggleBp: 112, dayWickBp: 56,
      monthWickBp: 0, minuteWiggleBp: 16, minuteWickBp: 5,
      secondWiggleBp: 7, secondWickBp: 2, volumeCycle: 12
    },
    'S-008': {
      baseVolume: 386000, shapeSeed: 8, dayWiggleBp: 270, dayWickBp: 110,
      monthWickBp: 0, minuteWiggleBp: 32, minuteWickBp: 10,
      secondWiggleBp: 14, secondWickBp: 4, volumeCycle: 17
    },
    'S-009': {
      baseVolume: 342000, shapeSeed: 9, dayWiggleBp: 250, dayWickBp: 104,
      monthWickBp: 0, minuteWiggleBp: 30, minuteWickBp: 9,
      secondWiggleBp: 13, secondWickBp: 4, volumeCycle: 1
    },
    'S-010': {
      baseVolume: 182000, shapeSeed: 10, dayWiggleBp: 130, dayWickBp: 62,
      monthWickBp: 0, minuteWiggleBp: 19, minuteWickBp: 6,
      secondWiggleBp: 8, secondWickBp: 3, volumeCycle: 6
    },
    'S-011': {
      baseVolume: 236000, shapeSeed: 11, dayWiggleBp: 148, dayWickBp: 68,
      monthWickBp: 0, minuteWiggleBp: 21, minuteWickBp: 6,
      secondWiggleBp: 9, secondWickBp: 3, volumeCycle: 11
    },
    'S-012': {
      baseVolume: 254000, shapeSeed: 12, dayWiggleBp: 165, dayWickBp: 74,
      monthWickBp: 0, minuteWiggleBp: 24, minuteWickBp: 7,
      secondWiggleBp: 10, secondWickBp: 3, volumeCycle: 16
    },
    'L-001': {
      baseVolume: 96000, shapeSeed: 31, dayWiggleBp: 90, dayWickBp: 42,
      monthWickBp: 70, minuteWiggleBp: 16, minuteWickBp: 5,
      secondWiggleBp: 7, secondWickBp: 2, volumeCycle: 4
    },
    'L-002': {
      baseVolume: 84000, shapeSeed: 32, dayWiggleBp: 100, dayWickBp: 40,
      monthWickBp: 65, minuteWiggleBp: 17, minuteWickBp: 5,
      secondWiggleBp: 7, secondWickBp: 2, volumeCycle: 9
    },
    'L-003': {
      baseVolume: 62000, shapeSeed: 33, dayWiggleBp: 80, dayWickBp: 36,
      monthWickBp: 60, minuteWiggleBp: 14, minuteWickBp: 4,
      secondWiggleBp: 6, secondWickBp: 2, volumeCycle: 14
    },
    'L-004': {
      baseVolume: 52000, shapeSeed: 34, dayWiggleBp: 70, dayWickBp: 32,
      monthWickBp: 55, minuteWiggleBp: 12, minuteWickBp: 4,
      secondWiggleBp: 5, secondWickBp: 2, volumeCycle: 19
    },
    'L-005': {
      baseVolume: 118000, shapeSeed: 35, dayWiggleBp: 110, dayWickBp: 46,
      monthWickBp: 80, minuteWiggleBp: 18, minuteWickBp: 6,
      secondWiggleBp: 8, secondWickBp: 2, volumeCycle: 3
    },
    'L-006': {
      baseVolume: 43000, shapeSeed: 36, dayWiggleBp: 75, dayWickBp: 34,
      monthWickBp: 50, minuteWiggleBp: 13, minuteWickBp: 4,
      secondWiggleBp: 5, secondWickBp: 2, volumeCycle: 8
    },
    'L-007': {
      baseVolume: 39000, shapeSeed: 37, dayWiggleBp: 65, dayWickBp: 30,
      monthWickBp: 48, minuteWiggleBp: 12, minuteWickBp: 4,
      secondWiggleBp: 5, secondWickBp: 2, volumeCycle: 13
    },
    'L-008': {
      baseVolume: 76000, shapeSeed: 38, dayWiggleBp: 95, dayWickBp: 38,
      monthWickBp: 62, minuteWiggleBp: 15, minuteWickBp: 5,
      secondWiggleBp: 6, secondWickBp: 2, volumeCycle: 18
    }
  };

  // ---------------------------------------------------------------------------
  // Fixed opening context ("prologue month"): 1984-12.
  //
  // It is NOT settled history. It is a hand-written fixed trend that ends at
  // each asset's t = 0 opening price (stock initial price, index 10000,
  // land index 10000, parcel initialValue). `returnsBp` is the fixed monthly
  // return from the prologue open to the prologue close; the opening price is
  // back-solved from the close with integer rounding in marketData.js:
  //   close = round(open * (BP + returnsBp) / BP)
  // The prologue month is decomposed with the same 20-day / minute / second
  // tables as any other month, so its 20 daily bars and all intraday periods
  // are readable at t = 0. Stocks and parcels deliberately mix up and down
  // months; nothing is sampled at run time.
  // ---------------------------------------------------------------------------
  F.prologue = {
    months: 1,
    monthIndex: -1,
    label: '1984-12',
    title: '开局预热月',
    returnsBp: {
      'index': 180,
      'land-index': 60,
      'S-001': 140,
      'S-002': 90,
      'S-003': 260,
      'S-004': 120,
      'S-005': -80,
      'S-006': -160,
      'S-007': 60,
      'S-008': 320,
      'S-009': -140,
      'S-010': 170,
      'S-011': -110,
      'S-012': 70,
      'L-001': 100,
      'L-002': 70,
      'L-003': 40,
      'L-004': -30,
      'L-005': 120,
      'L-006': 50,
      'L-007': -60,
      'L-008': 80
    }
  };

  // ---------------------------------------------------------------------------
  // Daily path tables (20 trading days per month).
  // highDay / lowDay are the day indices (1..18) at which the month's settled
  // high / low must be touched. shape selects the ripple added to the linear
  // interpolation between waypoints.
  // ---------------------------------------------------------------------------
  F.dailyPaths = [
    { highDay: 8, lowDay: 15, shape: 0 },
    { highDay: 3, lowDay: 7, shape: 1 },
    { highDay: 15, lowDay: 4, shape: 2 },
    { highDay: 11, lowDay: 2, shape: 3 },
    { highDay: 5, lowDay: 17, shape: 4 },
    { highDay: 17, lowDay: 9, shape: 0 },
    { highDay: 2, lowDay: 12, shape: 1 },
    { highDay: 13, lowDay: 6, shape: 2 },
    { highDay: 6, lowDay: 14, shape: 3 },
    { highDay: 16, lowDay: 3, shape: 4 },
    { highDay: 9, lowDay: 18, shape: 2 },
    { highDay: 18, lowDay: 10, shape: 4 },
    { highDay: 4, lowDay: 16, shape: 1 },
    { highDay: 14, lowDay: 8, shape: 3 }
  ];

  // Daily ripple shapes, 20 integer percentages (-100..100).
  F.dailyShapes = [
    [10, -30, 25, -18, 32, -12, 20, -26, 14, -32, 26, -8, 30, -20, 16, -24, 22, -12, 8, 0],
    [18, 40, 28, 12, -12, -26, -14, 10, 24, 8, -10, -20, 4, 18, 12, -4, -16, 6, 10, 0],
    [6, 10, -12, 4, 20, -6, -22, 8, 16, -10, 6, -14, 22, 30, 12, -8, 24, 16, -4, 0],
    [0, 24, -22, 28, -18, 22, -28, 18, -14, 30, -24, 14, -28, 22, -10, 18, -24, 12, -8, 0],
    [-6, 14, 36, 18, -8, -22, -30, -6, 12, 26, 18, 2, -12, -20, -8, 10, 22, 12, 4, 0]
  ];

  // Daily wick length cycle (percent of the profile's dayWickBp), 20 entries.
  F.dailyWickCurve = [70, 95, 110, 80, 120, 60, 90, 105, 75, 130, 85, 100, 70, 115, 90, 80, 125, 95, 60, 110];

  // Daily volume cycle (percent of profile.baseVolume), 20 entries.
  F.dailyVolumeCurve = [100, 112, 96, 104, 118, 92, 108, 124, 88, 102, 114, 98, 106, 122, 90, 110, 100, 116, 94, 128];

  // Calendar-month seasonality of volume (percent), Jan..Dec.
  F.seasonVolume = [95, 90, 105, 98, 102, 112, 108, 96, 104, 100, 94, 116];

  // ---------------------------------------------------------------------------
  // One-minute path tables (480 minutes per session).
  // highAt / lowAt are minute indices (1..478) where the day's high / low is
  // touched. shape selects the fixed micro ripple.
  // ---------------------------------------------------------------------------
  F.intradayPaths = [
    { highAt: 96, lowAt: 310, shape: 0 },
    { highAt: 300, lowAt: 70, shape: 1 },
    { highAt: 45, lowAt: 190, shape: 2 },
    { highAt: 410, lowAt: 120, shape: 3 },
    { highAt: 160, lowAt: 420, shape: 4 },
    { highAt: 250, lowAt: 30, shape: 5 },
    { highAt: 60, lowAt: 330, shape: 6 },
    { highAt: 360, lowAt: 210, shape: 7 },
    { highAt: 135, lowAt: 455, shape: 0 },
    { highAt: 200, lowAt: 100, shape: 2 },
    { highAt: 430, lowAt: 260, shape: 4 },
    { highAt: 75, lowAt: 400, shape: 6 },
    { highAt: 320, lowAt: 40, shape: 3 },
    { highAt: 28, lowAt: 250, shape: 5 },
    { highAt: 390, lowAt: 150, shape: 1 },
    { highAt: 180, lowAt: 300, shape: 7 }
  ];

  // Minute ripple shapes, 17 integer percentages, interpolated to 480 points.
  F.intradayShapes = [
    [0, 35, -40, 30, -25, 45, -30, 20, -45, 35, -20, 40, -35, 25, -30, 20, 0],
    [0, -30, 40, -35, 25, -20, 35, -40, 28, -25, 40, -30, 22, -35, 30, -15, 0],
    [0, 20, 45, -20, 30, -45, 25, 15, -30, 40, -25, 20, -40, 35, -15, 25, 0],
    [0, -45, 20, -30, 40, -15, 35, -25, 15, -40, 30, -20, 45, -25, 20, -30, 0],
    [0, 30, -15, 45, -35, 20, -40, 30, -20, 40, -30, 25, -45, 35, -20, 15, 0],
    [0, -20, 30, -45, 35, -25, 40, -30, 25, -35, 45, -25, 20, -40, 30, -20, 0],
    [0, 40, -30, 20, -40, 35, -20, 30, -45, 25, -15, 40, -30, 20, -35, 30, 0],
    [0, -35, 25, -20, 35, -45, 20, -30, 40, -25, 30, -40, 20, -15, 40, -25, 0]
  ];

  // Per-minute wick length cycle (percent), 16 entries.
  F.intradayWickCurve = [110, 90, 100, 80, 120, 95, 85, 105, 115, 90, 100, 80, 125, 95, 110, 130];

  // Volume rhythm across the session: 25 knots (minute 0, 20, 40 .. 480).
  // A fixed U-shape: heavy open, quiet midday, heavier close.
  F.intradayVolumeKnots = [
    320, 210, 150, 120, 105, 95, 88, 84, 82, 80, 82, 86,
    90, 92, 90, 88, 86, 88, 94, 104, 122, 150, 190, 240, 300
  ];

  // ---------------------------------------------------------------------------
  // One-second path tables (60 seconds per minute, used for the last few
  // minute bars of the latest session).
  // highAt / lowAt are second indices (1..58).
  // ---------------------------------------------------------------------------
  F.secondPaths = [
    { highAt: 18, lowAt: 42, shape: 0 },
    { highAt: 45, lowAt: 12, shape: 1 },
    { highAt: 8, lowAt: 30, shape: 2 },
    { highAt: 52, lowAt: 22, shape: 3 },
    { highAt: 28, lowAt: 50, shape: 4 },
    { highAt: 38, lowAt: 6, shape: 5 },
    { highAt: 14, lowAt: 55, shape: 6 },
    { highAt: 50, lowAt: 34, shape: 7 }
  ];

  // Second ripple shapes, 13 integer percentages, interpolated to 60 points.
  F.secondShapes = [
    [0, 40, -35, 30, -25, 45, -30, 25, -40, 30, -20, 15, 0],
    [0, -30, 40, -25, 35, -40, 20, -30, 45, -25, 30, -15, 0],
    [0, 25, -45, 35, -20, 30, -35, 40, -25, 20, -40, 30, 0],
    [0, -40, 30, -25, 45, -30, 25, -35, 40, -20, 25, -30, 0],
    [0, 35, -20, 40, -35, 25, -45, 30, -20, 35, -30, 20, 0],
    [0, -25, 35, -40, 30, -20, 45, -35, 25, -30, 40, -20, 0],
    [0, 30, -30, 35, -25, 40, -35, 20, -40, 35, -25, 20, 0],
    [0, -35, 20, -30, 40, -25, 30, -45, 35, -20, 30, -25, 0]
  ];

  // Per-second volume weights (percent), 60 entries. A minute's volume is
  // apportioned over its seconds by rotating this fixed curve.
  F.secondVolumeCurve = [
    180, 150, 130, 120, 112, 105, 100, 98, 95, 92, 90, 88, 86, 85, 84,
    83, 82, 81, 80, 80, 81, 82, 83, 84, 85, 86, 88, 90, 92, 95,
    98, 100, 104, 108, 112, 118, 124, 130, 138, 146, 155, 164, 174, 185, 196,
    208, 220, 232, 245, 258, 270, 282, 294, 306, 318, 330, 342, 352, 360, 370
  ];

  // ---------------------------------------------------------------------------
  // Freeze the whole table so no caller can alter the fixed market shape.
  // ---------------------------------------------------------------------------
  function deepFreeze(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      Object.freeze(value);
      for (var key in value) {
        if (Object.prototype.hasOwnProperty.call(value, key)) deepFreeze(value[key]);
      }
    }
    return value;
  }

  deepFreeze(F);
  G.marketFixedData = F;
})(window.Game = window.Game || {});
