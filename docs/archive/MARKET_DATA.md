---
title: 固定行情数据层（旧原型归档参考，含固定开局预热月）
doc_type: reference
status: archived
scope: 已退役的旧原型固定行情数据层（固定母表 + 前瞻投影、预热月）的文件、算法、周期、API、边界与当时验证记录
audience: [维护者, 旧归档测试维护者]
updated: 2026-12-29
---

# 固定行情数据层（旧原型归档参考，含固定开局预热月）

## 定位与范围

本文是**已实现、仅旧原型归档 / 旧测试路径**的固定行情数据层参考。当前默认入口由多资产核驱动，不再加载 `js/marketFixedData.js`、`js/marketData.js`；本层**不计划迁入新引擎**，仅作旧归档参考与回归测试说明。新引擎的行情展示口径看 `js/overviewMultiSource.js` 等实现。

这是旧原型引擎月度账本的**只读投影**：固定母表 + 真实月线锚点，确定性生成 `分时 / 1秒 / 15分钟 / 1小时 / 4小时 / 1天 / 1周`。核心价格模型、`state`、存档、月度随机结算逻辑均未改动；本层只读、不写 `state.history`、不消耗 RNG、不碰 DOM/网络/系统时钟。

- 归档位置：本文原为 `docs/MARKET_DATA.md`（旧名，已移入 `docs/archive/`，不是断链）。
- 阅读边界：以下正文是旧原型时期加入该行情层时的记录。文中“`index.html` 按序引入两个脚本”“当前总览已按此实现”“旧测试加载器补了两行”等，均指**旧原型入口与旧总览**，不是当前默认入口；当前默认入口与行情展示见 [`../ENGINE.md`](../ENGINE.md)、[`../DESIGN.md`](../DESIGN.md)。
- 不计划项：把旧原型固定行情层迁入新引擎属于“不计划实现 / 不再沿用”；详见 [`../README.md`](../README.md) 状态总表。

## 状态摘要

- **已实现（仅旧原型归档 / 旧测试参考）**：`js/marketFixedData.js`、`js/marketData.js`、`tests/marketData.test.js`（18 个测试）仍可供旧归档与 `npm run test:legacy` 回归使用。
- **不在默认入口**：`index.html` 不再加载旧原型引擎脚本与这两个行情脚本；默认入口由 `src/engine/multi` → `window.EngineMulti` 驱动。
- **不再沿用**：不把旧固定行情层接入新引擎、不把展示投影用于成交/估值/收益计算、不把预热月当已结算历史。
- 本文 API、周期、真实示例、验证数字均为旧原型时期的冻结记录；若与当前实现冲突，以当前默认入口代码、[`../DESIGN.md`](../DESIGN.md) 与 [`../ENGINE.md`](../ENGINE.md) 为准。

用户反馈“开局不能什么都没有”后新增：**固定开局预热月 `1984-12`**（`monthIndex = -1`）。它是一段手写的固定趋势，终点是各资产 t = 0 的官方开盘价；t = 0 时 7 个周期全部可读，第一次结算后真实月线排在预热月之后连续展开。

## 旧原型文件与加载顺序（历史）

| 文件 | 作用 |
| --- | --- |
| `js/marketFixedData.js` | **纯静态母表**（全部 `Object.freeze` 深冻结，可手改）：`profiles`、`prologue`、日/分时/秒路径模板、影线与成交量曲线、窗口配置。导出 `Game.marketFixedData`。 |
| `js/marketData.js` | **只读算法**：把静态母表 + 月线锚点确定性地投影成各周期。导出 `Game.marketData`。 |
| `tests/marketData.test.js` | 18 个测试（自带加载器：`balance, assets, state, simulate, actions, marketFixedData, marketData`）。 |
| `js/overview.js` | 总览接入：月线 = 预热月 2 个点 + 真实月收盘（地块为投影月）；初始“本月涨跌”用预热月涨跌。 |
| `js/render.js` | 仅改两处文案：图例“N 个行情点”，页脚“月度走势（含固定开局预热）”。 |

`index.html` 在 `actions.js` 之后、`overview.js` 之前按序引入两个新脚本。旧测试加载器也补了这两行（`overview.js` 现在依赖 `Game.marketData`）。
`marketData.js` 只依赖 `Game.balance` 和 `Game.marketFixedData`；`overview.js` 依赖 `Game.marketData`。
固定表中出现的 `shapeSeed / volumeCycle` 只是写死的整数相位，不是随机种子。源码不含 `Math.random / Date.now / new Date / nextRandom / noiseBp / fetch / document` 等。

## 核心设计：固定预热月 + 真实月度锚点

```
预热月 1984-12（monthIndex -1，固定投影，非已结算历史）
  close = 各资产 t = 0 官方开盘价
  open  = max(1, round(close * 10000 / (10000 + prologue.returnsBp[assetKey])))
  high/low = deriveMonthOhlc(open, close, 月影线规则)
        │
        ▼  与正式月完全相同的管线（20 个交易日 → 480 分钟/日 → 60 秒/分钟）
正式已结算月（1985-01 起，按 state.history 顺序）
  股票        history[].stockCandles[id] 已结算月 OHLC（真实锚点）
  指数        history[].indexLevel 已结算月收盘 → 固定规则派生月 OHLC（open=上月收盘，首月 10000）
  地价指数    history[].g 已结算链从 10000 正向复利派生月 OHLC
  地块        history[].g + 当前 marketValue → 从当前市价逆推的月 OHLC 投影
        │
        ▼
  月锚点（[预热] + [正式已结算]） → 每月 20 个交易日（该公历月前 20 个周一至周五）
        → 每日 480 根一分钟（游戏时段 09:00–17:00，连续，含午间）
        → 最新交易日最后 5 分钟 → 300 根一秒
        │
        ▼
  15m / 1h / 4h = 同一分钟序列按 15/60/240 分钟聚合
  1d            = 当日 480 根分钟聚合
  1w            = 日线按“周一”分组聚合
```

### 预热月定义（`js/marketFixedData.js` → `F.prologue`）

```js
F.prologue = {
  months: 1, monthIndex: -1, label: '1984-12', title: '开局预热月',
  returnsBp: { index:180, 'land-index':60, 'S-001':140, 'S-002':90, 'S-003':260,
    'S-004':120, 'S-005':-80, 'S-006':-160, 'S-007':60, 'S-008':320, 'S-009':-140,
    'S-010':170, 'S-011':-110, 'S-012':70,
    'L-001':100, 'L-002':70, 'L-003':40, 'L-004':-30, 'L-005':120, 'L-006':50,
    'L-007':-60, 'L-008':80 }
};
```

- `returnsBp` 是从预热月 open 到 close 的固定月收益（bp）。实际整数价格四舍五入后，实现涨跌（`changeBp`）会与配置值有 1–20bp 差异。例：S-001 配 140bp → open 59 / close 60 → 实现 +169bp；S-005 配 −80bp → open 71 / close 70 → 实现 −141bp；S-006 配 −160bp → open 97 / close 95 → 实现 −206bp；S-008 配 +320bp → open 136 / close 140 → 实现 +294bp。
- 方向刻意混合：股票 8 涨 4 跌（涨：S-001/002/003/004/007/008/010/012；跌：S-005/006/009/011）；地块 6 涨 2 跌（跌：L-004/L-007）；指数 +180bp、地价指数 +60bp。
- 预热月交易日：1984-12 的前 20 个周一至周五 = `1984-12-03` … `1984-12-28`（周六日均不交易；未建节假日表，全游戏统一周一至周五）。共 4 个完整自然周。
- 预热月影线：股票用 `B.stocks[].wickBp`，index/land-index/地块用 `profile.monthWickBp`，走 `deriveMonthOhlc(open, close, wickBp)`。
- 预热月路径变体：沿用现有固定表，`monthIndex = -1` 参与取模（日路径、量能周期等），与正式月无特殊分支。

**预热月 close 的取值（连续性的关键）**

| 资产 | 预热月 close（= 首月 open） |
| --- | --- |
| 股票 S-001..S-012 | 有已结算月时 = 第一条 `stockCandles[id].open`（即 t = 0 官方开盘价）；t = 0 时 = `state.stocks[].price` |
| 股票综合指数 | `B.start.indexLevel`（10000） |
| 地价指数 | 10000 |
| 地块 L-001..L-008 | 有已结算月时 = 逆推链首月 open（正常无 pending 估值覆盖时恰好等于 `initialValue`）；t = 0 时 = `state.land.parcels[key].marketValue`（正常等于 `initialValue`） |

因此没有估值覆盖的正常状态，预热月 close 就是 `stock.price / 10000 / 10000 / initialValue`；出现 pending 估值覆盖时，地块逆推链整体按当前市价重算，预热月 close 随链首 open 调整以保持连续（`projected` 语义，见下）。

### 连续性与聚合保证（测试逐项验证）

- t = 0：每个资产的预热月完整 20 个交易日的日线、4 根周线、分钟/秒/15m/1h/4h 全部可读。
- t ≥ 1：预热月 20 日的所有 bar 与 t = 0 完全一致；`预热月末日 close = 首条已结算月首日 open`；正式月日线仍精确聚合回 `stockCandles`（股票）、指数/地价指数派生月线（见下）。
- 股票日线正式月：`首日 open = 月 open`、`末日 close = 月 close`、`max(日 high) = 月 high`、`min(日 low) = 月 low`，逐月覆盖 12 只股票（测试从日线索引 20 起跳过预热月）。
- 周线 = 日线按周一聚合（含预热月日线）：`open=首日 open, high=max, low=min, close=末日 close, volume/turnover=求和`；周线 `time` 为该周周一（可以是上月/上年日期，如首周 `1984-12-03`）。
- 15m → 1h（4 合 1）→ 4h（4 合 1）→ 1天（2 合 1）逐字段相等（含 turnover）。
- 分时 480 点聚合 = 最新交易日日线；1 秒 300 根按分钟聚合 = 分时最后 5 根。
- 每条序列最后一根 close/price = 当前官方价：`state.stocks[].price` / `state.market.indexLevel` / 地块 `marketValue` / g 链地价指数。
- 价格为整数且 ≥ 1，`low ≤ min(open,close) ≤ max(open,close) ≤ high`；量为正整数；成交额为整数；时间严格递增。
- 同一 state 重复调用完全一致；改动 `rngState/rngSeed` 后结果不变（含 t = 0）；调用不消耗 RNG、不改 state；存档往返结果一致。
- 内部记忆化 key 含完整月线锚点（含预热月），最多 128 条；所有公开返回都是新对象深拷贝，调用方修改不污染后续结果。

价格很小时最小变动单位为 1，整数舍入会让低价股的分钟路径显得粗；实现保证“只要父级 high>low，每个子 bar 至少有 1 tick 振幅”，父级本身 high==low 的平盘月/日才保持平盘。

## 周期与数据量

`Game.marketData.PERIODS`（冻结）/ `PERIOD_IDS`：

| id | label | kind | time 类型 | scope | 根数（t = 已结算月数） |
| --- | --- | --- | --- | --- | --- |
| `minute` | 分时 | `intraday` | UNIX 秒（number） | `latest-session` | 480 个 point |
| `1s` | 1秒 | `candle` | UNIX 秒 | `latest-session-last-5-minutes` | 300 根 |
| `15m` | 15分钟 | `candle` | UNIX 秒（bar 起点） | `last-120-trading-days` | `min((t+1)*20,120)*32` |
| `1h` | 1小时 | `candle` | UNIX 秒 | 同上 | `min((t+1)*20,120)*8` |
| `4h` | 4小时 | `candle` | UNIX 秒 | 同上 | `min((t+1)*20,120)*2` |
| `1d` | 1天 | `candle` | `'YYYY-MM-DD'` | `prologue-plus-all-settled-months` | `(t+1)*20` |
| `1w` | 1周 | `candle` | `'YYYY-MM-DD'`（周一） | `prologue-plus-all-settled-months` | 由日线按自然周聚合（随月份边界变化） |

各周期根数实例（默认种子，S-001；所有资产根数相同）：

| t | minute | 1s | 15m | 1h | 4h | 1d | 1w |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0（仅预热月） | 480 | 300 | 640 | 160 | 40 | 20 | 4 |
| 1 | 480 | 300 | 1280 | 320 | 80 | 40 | 9 |
| 3 | 480 | 300 | 2560 | 640 | 160 | 80 | 17 |
| 6 | 480 | 300 | 3840 | 960 | 240 | 140 | 30 |

- 时段固定 09:00–17:00（480 分钟，连续，游戏内虚构）；15m bar 起点 09:00, 09:15, …；1h 起点 09:00…16:00；4h 起点 09:00 与 13:00（每日 2 根）。UNIX 秒按固定游戏日历按 UTC 纪元计算。
- `1s`：最新交易日最后 5 个一分钟 bar 各展开 60 秒（`14:55:00–14:59:59`），不是全天逐秒。t = 0 时“最新交易日”是预热月最后一天 `1984-12-28`；t ≥ 1 时为最新已结算交易日。
- `minute`：t = 0 为 `1984-12-28` 的 480 分钟；t ≥ 1 为最新已结算交易日的 480 分钟。
- **日内周期与预热日**：15m/1h/4h 的窗口 = 完整序列（预热 + 已结算）的“最近 ≤120 个交易日”。所以 t = 0..5（总日数 ≤ 120）时窗口包含预热日；t ≥ 6 时总日数 > 120，窗口恰为最近 6 个已结算月，不再包含预热日。例：t=3 的 15m 有 80 天 = 预热 20 + 3 个正式月；t=6 的 15m 只含 6 个正式月。日线/周线始终保留预热月。
- `1w` 首周时间 = `1984-12-03`；1985-01 的 20 个交易日最后一天为 1985-01-28（周一），与 2 月首个交易日同属一个自然周，随结算推进该周线会吸收下月初始交易日，这是日线按自然周聚合的正常结果。

## 资产 key

`getAssets(state)` 返回 22 项静态元数据，顺序固定：`index`（股票综合指数）、`land-index`（地价指数）、`S-001`…`S-012`、`L-001`…`L-008`。
每项：`{key,id,kind,group,code,ticker,name,subtitle,unit}`；`getAsset(state,key)` 单项或 `null`。

## 公开 API（都在 `Game.marketData`）

### 1. `getSeries(state, assetKey, periodId)` / `getCandles(...)`（别名）/ `getIntraday(state, assetKey)`

统一入口，永远返回新 envelope，不抛异常；`getIntraday` = `getSeries(...,'minute')`。

```js
{
  assetKey, period, label, kind,            // kind: 'intraday' | 'candle' | null
  scope,                                    // 见上表；错误时可能为 null
  available: true, reason: null, projected: true, count,
  prologueMonths: 1, prologueLabel: '1984-12',
  settledMonths,                            // 该资产已结算月数（= state.history 中有效月数）
  includesPrologue,                         // 本次返回的 bars/points 是否包含预热月（见下）
  asset: { key, kind, group, name },
  basis: {                                  // 真实性标注
    monthlyPrice, daily:'fixed-projection', intraday:'fixed-projection',
    volume:'fixed-projection', turnover:'minute-volume-times-close-summed-up',
    prologue:'fixed-opening-projection', prologueMonth:'1984-12'
  },
  bars:  [ /* candle 周期；intraday 时为 [] */ ],
  points:[ /* 仅 intraday；candle 周期时为 [] */ ]
}
```

- candle bar：`{ time, open, high, low, close, volume, turnover }`。
- 分时 point：`{ time, open, high, low, price, avgPrice, volume, turnover }`（`price` = 该分钟收盘；`avgPrice` = 当日累计 `Σturnover/Σvolume` 的 2 位小数，是分时均价线，不是官方价）。
- `count = bars.length 或 points.length`。非法资产/周期/state 时 `bars`、`points` 都是 `[]`，`available:false`，`reason` 取值：`invalid-state`、`unknown-asset`、`unknown-period`、`no-anchors`（有效 state 不会出现）、`no-data`。
- 有效 state + 有效资产：t = 0 也返回 `available:true`（只有固定预热月）；`settledMonths = 0`，`projected:true`，`basis.prologue:'fixed-opening-projection'`。

**`includesPrologue` 规则**

| 周期 | 何时为 true |
| --- | --- |
| `1d` / `1w` | 始终（预热月是第一个锚点） |
| `minute` / `1s` | 仅 t = 0（此时预热月是最新交易日）；t ≥ 1 为 false（显示最新已结算交易日） |
| `15m` / `1h` / `4h` | 总交易日 `(settledMonths+1)*20 ≤ 120` 时（t ≤ 5）；t ≥ 6 为 false |

**真实示例（默认种子）**

```js
// t = 0, S-001
M.getSeries(state0,'S-001','1d').bars[0]
// { time:'1984-12-03', open:59, high:60, low:59, close:59, volume:332642, turnover:19733664 }
M.getSeries(state0,'S-001','1d').bars[19]
// { time:'1984-12-28', open:59, high:60, low:59, close:60, volume:425781, turnover:25274712 }
M.getSeries(state0,'S-001','1w').bars.length            // 4
M.getSeries(state0,'S-001','minute').points.slice(-1)[0]
// { time:473101140, open:60, high:60, low:59, price:60, avgPrice:59.36, volume:2089, turnover:125340 }
// t = 6, S-001
M.getSeries(state6,'S-001','1d').bars[20]               // 1985-01 第一根（真实月首日）
// { time:'1985-01-01', open:60, high:61, low:60, close:60, volume:236778, turnover:14278403 }
M.getSeries(state6,'S-001','1d').bars.slice(-1)[0]
// { time:'1985-06-28', open:61, high:62, low:61, close:61, volume:411099, turnover:25181448 }
M.getSeries(state6,'index','minute').points.slice(-1)[0]
// { time:488825940, open:10098, high:10109, low:10087, price:10098, avgPrice:10088.09, volume:33450, turnover:337778100 }
M.getSeries(state6,'index','15m').bars[0]
// { time:473418000, open:10000, high:10011, low:9990, close:10001, volume:271376, turnover:2713877814 } // 已不含预热月（t=6 窗口为 6 个正式月）
```

### 2. `getPrologue(state, assetKey)`（新）

轻量返回固定预热月摘要（不构造分钟数据），始终新对象、不抛异常：

```js
{ assetKey, monthIndex:-1, label:'1984-12', title:'开局预热月',
  available:true, reason:null, projected:true, settled:false,
  open, high, low, close, changeBp, returnBp,
  firstDate:'1984-12-03', lastDate:'1984-12-28', tradingDays:20,
  prologueMonths:1, settledMonths }
```

- `close` = t = 0 官方开盘价；`changeBp = round((close-open)*10000/open)`；`returnBp` = 配置的 `returnsBp`。
- 未知资产 → `available:false, reason:'unknown-asset'`；非法 state → `reason:'invalid-state'`。
- 示例：`getPrologue(state0,'index')` → `{open:9823, high:10090, low:9735, close:10000, changeBp:180, returnBp:180, …}`；`S-001` → `{open:59, high:61, low:58, close:60, changeBp:169, returnBp:140}`；`S-005` → `{open:71, high:73, low:68, close:70, changeBp:-141}`；`L-001` → `{open:891, high:906, low:885, close:900, changeBp:101}`。

### 3. `getMonthly(state, assetKey)`（新，总览折线用）

轻量月度摘要（只算锚点，不构造分钟数据；t = 72 也便宜）：

```js
{ assetKey, period:'1M', label:'月度', kind:'monthly',
  available, reason, projected, prologueMonths:1, prologueLabel:'1984-12',
  settledMonths, includesPrologue, count,
  asset, basis,
  prologue: { /* getPrologue 同结构 */ },
  bars: [ { time, monthIndex, prologue, settled, open, high, low, close }, ... ] }
```

- `bars` 顺序 = 预热月（`monthIndex:-1, prologue:true, settled:false, time:'1984-12-28'`）→ 每个正式月（`time:'YYYY-MM-01'`，与 `state.history[].time` 一致）。
- t = 0 时 `count = 1`；t ≥ 1 时 `count = 1 + settledMonths`。
- 真实月 close：股票 = `stockCandles.close`（= stockPrices）；指数 = `indexLevel`；地价指数 = g 链值；地块 = 逆推投影链的月 close（末月 = 当前 marketValue）。
- 失败时 `available:false, reason` 与 `getSeries` 一致；`bars:[]`、`count:0`。

### 4. `getIndicators(state, assetKey, periodId)`

```js
{ assetKey, period, label, kind, available, reason, projected,
  prologueMonths, prologueLabel, settledMonths, includesPrologue,
  count, time:[...],
  ma: { ma7:[ null|null|{time,value}, ... ], ma25:[...], ma99:[...] } }
```

- 从 close 算；分时用 `points[].price`。`maN[i] = round(Σclose[i-N+1..i]/N × 100)/100`，`i < N-1` 为 `null`（不是 NaN，也不省略）；数组长度始终 = `count`，`time` 与序列逐项对齐。绘图时 `filter(Boolean)`。
- t = 0 也可用：日线 20 根 → `ma7` 从索引 6 起有值，`ma25/ma99` 全 `null`；15m 640 根 → 三个均线均可算（`ma99[97]` 为 null，`ma99[98]` 起有值）；4h 40 根 → `ma25` 从索引 24 起有值、`ma99` 全 `null`。
- 示例（t=0，S-001，1d）：`ma7.slice(5,8)` → `[null, {time:'1984-12-11', value:60.43}, {time:'1984-12-12', value:60.57}]`。

### 5. `getStats(state, assetKey, periodId)`

对 `getSeries(state, assetKey, periodId)` 返回的那段数据做统计；永远返回对象，不可用时 `available:false, reason`，数值字段为 `null`。**已知资产 + 可用 state 时 `current` 始终是当前官方价**（含 t = 0、未知 period 的情况），其余系列派生字段在不可用时为 `null`。
t = 0 时 `available:true`，全部统计由预热月 20 个交易日/分钟算出，不再全 null。

| 字段 | 口径 |
| --- | --- |
| `current` | 当前官方价（stock.price / indexLevel / parcel.marketValue / g 链地价指数）。t=0 = 官方开盘价。 |
| `previousClose` | 上一根返回 bar 的 close；分时/1秒取上一交易日日线 close。t=0 时 1d 的上一根 = 预热月第 19 个交易日 close；15m/1h/4h 为上一根 bar close。 |
| `change` | `current - previousClose`。t=0 的 1d 是预热月最后一个交易日的日涨跌；`periodChange` 才是整段预热月涨跌。 |
| `changePct` | `round(change / previousClose * 10000) / 100`（百分数，2 位） |
| `periodOpen` / `periodHigh` / `periodLow` | 返回序列第一根 open / 所有 high 最大 / 所有 low 最小（分时取点自带 high/low） |
| `periodChange` / `periodChangePct` | `最后close - periodOpen` 及相对 `periodOpen` 的百分比（2 位）。t=0 即预热月内涨跌。 |
| `volume` / `turnover` | 返回序列求和 |
| `amplitudePct` | `round((periodHigh-periodLow) / previousClose * 10000) / 100`（相对 previousClose，2 位） |
| `barCount` / `firstTime` / `lastTime` | 根数与首末时间 |
| `lastBarClose` | 最后一根 close / 分时最后 price（正常有效 state 等于 current） |
| `monthHigh` / `monthLow` | 最新锚点月的日线高/低：t=0 为预热月，t≥1 为最新已结算月 |
| `monthVolume` / `monthTurnover` | 最新锚点月 20 个交易日的量/额求和（额来自分钟聚合） |

另有 `assetKey, period, label, kind, scope, projected, basis, prologueMonths, prologueLabel, settledMonths, includesPrologue`。
t = 0 示例（`getStats(state0,'S-001','1d')`）：

```
available:true, projected:true, prologueMonths:1, settledMonths:0, includesPrologue:true,
current:60, previousClose:59, change:1, changePct:1.69,
periodOpen:59, periodHigh:61, periodLow:58, periodChange:1, periodChangePct:1.69,
volume:7058655, turnover:421394355, amplitudePct:5.08, barCount:20,
firstTime:'1984-12-03', lastTime:'1984-12-28', lastBarClose:60,
monthHigh:61, monthLow:58, monthVolume:7058655, monthTurnover:421394355
```

t = 0 的 `getStats(state0,'index','15m')`（640 根）：`current:10000, previousClose:9986, change:14, changePct:0.14, periodOpen:9823, periodHigh:10090, periodLow:9735, periodChange:177, periodChangePct:1.8, volume:112688385, turnover:1118707648970, amplitudePct:3.55, barCount:640, monthHigh:10090, monthLow:9735`。`getStats(state0,'L-001','1d')`：`current:900, previousClose:897, changePct:0.33, periodChange:9`。

t = 6 示例（`getStats(state6,'S-001','1d')`，含预热 + 6 个已结算月，140 根）：`current:61, periodOpen:59, periodHigh:62, periodLow:58, periodChange:2, periodChangePct:3.39, volume:41389697, barCount:140, includesPrologue:true`；`getStats(state6,'S-001','1h')`（960 根，`includesPrologue:false`）：`current:61, periodOpen:60, periodHigh:62, periodLow:58, periodChange:1, periodChangePct:1.67, amplitudePct:6.56, barCount:960`。

### 6. `getAssets(state)` / `getAsset(state, key)` / `availablePeriods(state, key)`

- `availablePeriods`：有效 state + 有效资产 → 始终返回全部 7 个 `['minute','1s','15m','1h','4h','1d','1w']`（t = 0 也有预热月）；非法 state / 未知资产 → `[]`。
- `PERIODS` / `PERIOD_IDS` 冻结；`PERIODS[i] = {id,label,kind,barSeconds,scope}`。

### 7. 预留位与能力表

- `getOrderBook(state, key)` → `{assetKey, available:false, reason:'not-implemented', levels:0, bids:[], asks:[]}`。
- `getTicks(state, key)` → `{assetKey, available:false, reason:'not-implemented', ticks:[]}`。
- `capabilities`（冻结）→ `{orderBook:false, ticks:false, periods:[...], window:{intradayTradingDays:120, secondTailMinutes:5, tradingDaysPerMonth:20, sessionMinutes:480, prologueMonths:1, prologueMonthIndex:-1, prologueLabel:'1984-12'}}`。

## 量、额与真实性标注

- **volume**：引擎没有成交量账本。所有量都是固定母表投影：`日量 = round(baseVolume × dailyVolumeCurve[day] × seasonVolume[month] × (100+volumeCycleDelta)/100)`，不低于 `480×60=28800`；日内按 U 形权重用最大余数法分配（每分钟 ≥60），秒量由父分钟分配（每秒 ≥1）。父周期量 = 子周期量之和，完全精确。预热月同样走这套表（`monthIndex=-1`，12 月季节因子）。
- **turnover**：自底向上求和。分钟 leaf `turnover = volume × price`（整数，精确）；日/周/15m/1h/4h 为子分钟 turnover 求和（日线 turnover ≠ 日close×日volume，是当日 480 个分钟成交额之和）；1 秒的 turnover 从父分钟按 `秒量×秒close` 权重用最大余数法分配，60 根之和精确等于父分钟。分时 `avgPrice = 累计 turnover / 累计 volume`（2 位小数）。
- **`basis.monthlyPrice`**（只描述正式已结算月的价格锚点；t = 0 时尚无正式月）：

| 资产 | `basis.monthlyPrice` | 含义 |
| --- | --- | --- |
| 股票 S-001..S-012 | `settled-month-ohlc` | 正式月 OHLC 是引擎已结算真实值（`wickBp` 原样）；日/分时/秒是固定分解投影 |
| 股票综合指数 | `settled-month-close` | 只有正式月收盘是已结算真实值；open=上月 close（首月 10000），high/low 用 `profile.monthWickBp` 固定规则派生 |
| 地价指数 | `derived-from-g` | 结算的只有 `g`；从 10000 用 `round(prev×(10000+g)/10000)` 正向派生月 close，再派生 OHLC |
| 地块 L-001..L-008 | `projected-from-current-and-g` | 引擎不记录逐块历史；用已结算 `g` 链从当前 `marketValue` 逆推投影月线；末月 close 精确等于当前 `marketValue` |

`basis.prologue = 'fixed-opening-projection'`、`basis.prologueMonth = '1984-12'` 对所有资产一致；`basis.daily/intraday/volume = 'fixed-projection'`、`basis.turnover = 'minute-volume-times-close-summed-up'`。**预热月永远是固定投影，不是已结算历史**；`projected:true` 表示整条序列是展示投影。唯一可直接称为“已结算真实”的是股票的正式月 OHLC 与指数的正式月收盘。

**不要**把本层数据用于行动成交、账户估值、收益计算——官方价仍以 `state` 为准。

## 旧总览 UI 的接入（旧原型时期记录）

1. 直接 `const M = Game.marketData;`。周期栏用 `M.PERIODS`，切换后统一 `M.getSeries(state, key, periodId)`；`series.kind === 'intraday'` 用 `points` 画 price + avgPrice + volume，其余用 `bars` 画 K 线 + volume。检查 `series.available === false` 再按 `reason` 显示空态（有效 state 不应出现空态）。`includesPrologue` / `settledMonths` 可用于标注。
2. **总览折线**（`overview.js`）读取 `M.getMonthly(state, assetKey)`：
   - `points = [{time:prologue.firstDate, value:prologue.open}, {time:prologue.lastDate, value:prologue.close}, ...每个 settled 月的 {time:bar.time, value:bar.close}]`。
   - t = 0：所有 22 个资产都是 2 个点 → 图 `empty:false`、区间涨跌非空（= `prologue.changeBp`），不再显示“等待首月行情”。
   - t ≥ 1：预热月 2 点 + 每个正式月 1 点（`series[i+2].time/value === state.history[i].time / 正式月 close`），真实月线不被覆盖。地块正式月为投影月，末点 = 当前市价。
   - 预设区间 `6M/12M/全部` 仍按“最后 N 个点”切片：`全部` 保留预热 2 点 + 全部正式月；t=14 时 `6M` = 最后 6 个正式月、`12M` = 最后 12 个正式月（两者均不含预热点，因为正式月数 ≥ N）；小 t 时切片会包含预热点。
3. **“本月涨跌”**（`overview.js` 的 selector 行与 ticker）：
   - t = 0：全部资产（指数/股票/地价指数/地块）用 `getPrologue().changeBp`（预热月涨跌）；股票混合涨跌，地块有涨有跌。
   - t ≥ 1：沿用原有真实口径——`index` = `lastTurn.indexG`，`land-index` = `lastTurn.g`，股票 = `stockMonthlyBp`（最后真实月 close/open），地块仍为 `null`（引擎没有逐块真实月涨跌记录；此时图上的地块月线是明确投影，不拿来冒充官方月涨跌）。
   - 大图 `chart.selected.changeBp` 是所选区间（当前 `range`）首尾点的区间涨跌，t=0 时等于预热月涨跌；t=1 `全部` 时 = 从预热月 open 到最新收盘的区间涨跌。
4. 均线：`M.getIndicators(...).ma.ma7/25/99.filter(Boolean)` 喂 line series。
5. 现有 `overview.js` 的 `resolveAsset/buildModel`、`render.js` 的持久图表宿主、`main.js` 的创建/复用逻辑未改（`main.js` 未改）；`chartMetrics.created` 在切换资产/结算后仍为 1。仅 `render.js` 两处静态文案改为“N 个行情点 / 月度走势（含固定开局预热）”。
6. `overview.js` 还保留 `O.getSeries` / `registerSeriesProvider` 接口；旧行为（直接读 state.history 无预热、逐地块空序列、空标题“等待首月行情”等）已按本轮需求替换。

## 已知边界 / 诚实性

- **不是交易所真实行情**：日期是游戏历（1985-01 起每月 20 个工作日；预热月 1984-12 同规则），时段是虚构的 09:00–17:00 连续 480 分钟；不联网、不读系统时间、不抽样。全部数字只由固定表 + state 月线锚点决定。
- **预热月 1984-12 是固定开局投影**：不是 `state.history` 的记录，t = 0 时 `state.history.length` 仍为 0；它不参与任何核心结算/估值。它的方向/幅度来自 `F.prologue.returnsBp` 手写表，终点是官方首价；开盘价由固定收益反解并取整。
- **1 秒**：只展开最新交易日最后 5 分钟（300 根），不是全天秒线，也不保留历史日的秒线。t = 0 时为 `1984-12-28` 尾盘 5 分钟。
- **15m/1h/4h**：只取最近 ≤120 个已结算交易日；t ≤ 5 时窗口含预热日，t ≥ 6 时不再含预热日。日线/周线始终保留预热月 + 全部正式月。
- **分时**：只返回最新交易日的 480 分钟（t = 0 为预热月最后交易日，t ≥ 1 为最新已结算交易日）；连续、无午休。
- **逐地块**：月线不是引擎真实记录（引擎只记 `g` 和当前 `marketValue`）。无 pending 改价时逆推链首月 open = `initialValue`，预热月 close = `initialValue`；有覆盖时逆推链（含预热月 close）随当前市值重算以保持连续，属于明确标注的固定行情投影。地价指数是 `g` 链派生，也不是已结算点位记录；指数正式月 OHLC 只有 close 真实。
- **成交量/成交额/日内影线**：引擎没有这些账本，全部是固定表投影，仅用于展示。
- **最小价格单位 1**：低价股（如 60 左右）的分钟级波动会被整数舍入压到 1–2 个 tick；父级有振幅时保证每个子 bar 至少 1 tick 振幅，但不保证“每分钟都不同”。
- **盘口/逐笔**：只有占位接口，明确 `available:false, reason:'not-implemented'`，没有编造数据。
- **缓存**：模块内最多 128 条内部结果（按资产+周期+完整月线锚点签名含预热月），只用于避免重复计算；对外全部拷贝。没有写入 `state`/存档。

## 验证记录（旧原型时期，历史）

- `node --check js/marketFixedData.js`、`node --check js/marketData.js`、`node --check js/overview.js`、`node --check js/render.js`：通过。
- `node --test tests/*.test.js`：**87/87 通过**（旧 68 个语义已更新 + `marketData` 18 个；其中 `overview.test.js` 新增 1 个“t=0 全 22 资产均有 2 点预热趋势”测试，`marketData.test.js` 由 17 增至 18 个并重写 t=0 覆盖）。约 15 s。
- 关键新覆盖：t=0 全 22 资产 × 7 周期非空且合法、预热月 close = 官方开盘价、20 根预热日/4 根周线/640 根 15m/160 根 1h/40 根 4h/480 分时/300 秒；`getStats`/`getIndicators` t=0 可用；`getMonthly`/`getPrologue`；t=1 预热 20 日与 t=0 字节一致、预热末 close = 首根正式月 open、正式月仍精确聚合回 `stockCandles`、真实月线未被替换；t=0 改 `rngState/rngSeed` 结果不变；`state` 与 `state.history` 未被修改；总览初始有图、初始“本月”非空且股票有涨有跌、结算后真实月线保留、地块投影非空。
- **Chrome 159 headless + DevTools Protocol，`file:///D:/project/html/game/index.html`，视口 1440×1000**（CUA 的应用授权在委派任务中不可用，故使用独立临时 profile 的 headless Chrome 自动化）：真实 DOM 点击 `settleTurn` 结算 1 个月，页面状态 `t:0→1`、`history:0→1`；默认图 2 点（9823→10000，+1.80%）→ 3 点（9823→10000→10033）；`chartInfo.created` 全程 `1`（结算后 mounts/updates 增至 6），`hasInstance:true`；切换股票 `S-003`（t=0 146→150，+2.74%）、地价指数（9940→10000，+0.60%）、地块 `L-001`（891→900，+1.01%）均有图；t=1 后 `S-003`（146/150/151）、地价指数（9940/10000/10120）、`L-001`（891/900/911）继续延伸；资产页往返正常；页面 error 与 CDP exception/console/log/network 错误均为 0。
- 临时截图（系统 temp）：`md_prologue_cdp_t0_default.png`、`md_prologue_cdp_t0_stock.png`、`md_prologue_cdp_t0_land_index.png`、`md_prologue_cdp_t0_parcel.png`、`md_prologue_cdp_t1_default.png`、`md_prologue_cdp_t1_stock.png`、`md_prologue_cdp_t1_parcel.png`；报告 `md_prologue_cdp_report.json`。另有 headless 初始截图 `md_prologue_t0_1440x1000.png`。

## 未决事项

- 本文为归档参考，不改写旧规则，也不把旧层迁入新引擎；默认行情展示与后续展示层工作见 [`../DESIGN.md`](../DESIGN.md) 与 [`../ENGINE.md`](../ENGINE.md)。
- 正文中的验证数字（例如旧原型时期 `87/87`）是当时记录，不是当前测试数；当前旧归档测试为 `npm run test:legacy` 的 93 项，默认入口测试见 [`../README.md`](../README.md)。
- 预热月、旧 22 个资产 key、旧 API 与占位接口均属于旧原型历史；未来新引擎不沿用，也不为旧层新增玩法。

## 关联文档与变更记录

- 中央索引：[`../README.md`](../README.md)；现行设计：[`../DESIGN.md`](../DESIGN.md)；引擎与迁移台账：[`../ENGINE.md`](../ENGINE.md)；冻结的 Phase 1 参考：[`ENGINE_PHASE1.md`](ENGINE_PHASE1.md)；仓库入口：[`../../README.md`](../../README.md)。
- 2026-12-29：文档整理，由旧路径 `docs/MARKET_DATA.md` 移入 `docs/archive/`，补 YAML front matter、定位与范围、状态摘要、未决事项和关联记录；旧原型算法与验证正文保留，标题和措辞标注为历史口径。
