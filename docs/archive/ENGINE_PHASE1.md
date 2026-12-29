---
title: Engine v2 — Phase 1（冻结的单资产兼容核参考）
doc_type: reference
status: frozen
scope: 已实现并冻结保留的 Phase 1 单资产核的运行命令、公式、参数、状态、API 与测试参考
audience: [维护者, 兼容层与桥接维护者]
updated: 2026-12-29
---

# Engine v2 — Phase 1（冻结的单资产兼容核参考）

## 定位与范围

本文是早期单资产公式 / 参数 / API 参考，**已实现并冻结保留（单资产 Phase 1 兼容核）**，不是未来设计的上限；Phase 1 不再增加新功能。文中“Phase 1 明确未做”的条目，一部分后来由多资产核实现，其余仍不在 Phase 1 范围或未做。

这是一套与旧原型（`js/`、`index.html`）并存的 TypeScript 新核心。Phase 1 只做月频单资产最小闭环；开发 Phase 1 时没有接产品 UI，没有接真实历史数据页面，旧原型和旧测试未改动。之后只为它保留了冻结的 `?engine=v2` 总览预览与 `phase1.html` 独立联调台（见 `../ENGINE.md`），不加入新经营玩法。

- 归档位置：本文原为 `docs/ENGINE_PHASE1.md`（旧名，已移入 `docs/archive/`，不是断链）；正文是冻结参考，不再改写规则。
- 当前主线与默认入口由多资产核承担：先读 `../README.md`、`../DESIGN.md` 与 `../ENGINE.md`，不要把本文当作现行默认行为上限。

## 状态摘要

- **已实现（冻结兼容）**：Phase 1 单资产根引擎仍在 `src/engine` 根层，供已有单资产测试、独立联调台、`?engine=v2` / `phase1.html` 预览和桥接兼容使用。
- **不继续扩展**：土地、多产品、续借、5 池多资产、真实日本 Scenario 等都在多资产核实现；给 Phase 1 加新玩法属于“不计划实现 / 不再沿用”。
- 本文中的默认校准、测试数量与验证描述是 Phase 1 冻结前的记录；默认多资产规则、当前总测试数和后续变化见 `../ENGINE.md` 与 `../README.md`。

## 运行与验证命令

```powershell
npm install
npm run typecheck
npm test                    # Vitest，新引擎与桥接测试
npm run test:legacy         # node --test tests/*.test.js，旧原型归档测试（当前 93 项）
npm run demo:phase1         # 36 个月杠杆策略演示npm run demo:phase1 -- crash     # 四个月后参考价急跌，逐档强卖
npm run demo:phase1 -- baseline  # 玩家不下单，基准路径复现
npm run demo:phase1 -- whale     # 集中买入后一次性砸出
```

Node 只用于开发、类型检查、测试和运行测试驱动。引擎是纯 TypeScript，没有 Node 运行时依赖；以后可被静态浏览器包直接引用。

## 功能范围

- 一个股票资产（id `8058`），参考价是**固定的合成测试路径**，不是真实历史 8058 收盘价。
- 现金、单一持仓的平均成本、一个股票抵押池、一个固定利率贷款产品。
- 五个外部资金池：`core`、`trend`、`value`、`riskAverse`、`backstop`。
- 唯一下单时钟是月频决策期；月内可下多笔市价单，立即改变价格和抵押能力；月末一次自主策略重定价、计息、追保和强平。
- 没有土地、多资产、汇率、债券、期权期货、做空玩家、UI、真实历史数据加载、自动滚续命令、DSCR、银行资金预算或监管模型。

## 代码位置

```text
src/engine/
  config.ts       默认校准和配置校验
  types.ts        状态、命令、回执、视图、流水结构
  math.ts         安全整数、bp、乘除与舍入
  market.ts       五池目标/边界集合竞价、冻结流动性阶梯、逐档成交
  credit.ts       贷款合同、抵押池能力、利息、现金优先追保、强平
  settlement.ts   月末市场步与月结编排
  game.ts         创建、命令分发、不变量、存档、视图
  errors.ts       RuleError / InvariantError
src/demo/phase1.ts  可运行测试驱动
tests/engine/       新引擎 Vitest 测试
```

## 市场步与逐档成交

### 1. 一个市场步内流动性冻结

每个市场步开始时，根据各池当时库存、步骤开始的市价相对参考价、已波动的市场波动率和玩家持仓集中度，生成一组固定的限价挂单（`market.ladder`）。玩家在这一步内的所有市价单都只按价格优先、同价按订单 id 消耗这组挂单：

- 买入：从最低卖价档开始吃，一直吃到订单用完或卖盘耗尽；
- 卖出：从最高买价档开始吃，一直吃到订单用完或买盘耗尽；
- 每档按自己的价格成交，玩家的成交金额是逐档加总；平均价只用于显示，现金收支用精确的逐档总额；
- 成交价更新为最后一档的价格，抵押池能力立即按这个新市价重算。

同一市场步内，池子不会因为玩家这次下了几笔单而重新报价。因此：

```text
单笔 20 万股吃掉的前 20 万股卖盘
= 连续 20 笔 × 1 万股吃掉的前 20 万股卖盘
```

两者最终价相同，逐档毛成交额相同。佣金、税按**每笔命令**向上取整，拆单只会让总费用相等或更高，不会更便宜。测试覆盖了单笔 200,000 股对 40 笔 × 5,000 股：最终价同为 1002，拆单现金支出比单笔多 31 日元（舍入），更贵。

### 2. 市场步边界

- 初始市场步：`createGame` 以参考路径第一个价格为开步价，生成第一组流动性。
- 月末边界：对已经结束的月份，先将该月历史参考收益按比例标记到市值，然后运行一次**仅五池参与的自主集合竞价**，更新一次步骤波动率，再为接下来的强平/下个月生成新的冻结阶梯。
- 强平和下个月的玩家订单使用这组月末生成的阶梯；月内玩家成交不会更新波动率，也不会提前触发趋势/价值池。

边界集合竞价使用五池的净需求曲线，求解使总净需求跨零的价格；没有玩家直接参与这个竞价。玩家只通过市价单消耗冻结阶梯。这样拆分节奏不会改变自主策略的触发次数。

### 3. 五个池

记参考价为 `B`，某价格 `p` 的价格偏离（整数 bp）为：

```text
dev(p) = trunc((p - B) * 10000 / B)
```

**core（基准/深度池）**

```text
target_core(p) = initialInventory - round(depthShares * dev(p) / 10000)
clamp 到 [minInventory, maxInventory]
```

玩家不交易时，库存等于初值且 `p = B`，目标等于库存，净需求为 0。真实历史路径由参考价 `B` 推进；玩家不交易时 core 不产生成交，卫星池也不产生额外净流。

**riskAverse（稳健做市商）**

```text
halfSpread = min(maxHalfSpread, baseHalfSpread
                 + conc * concentrationSpread / 10000
                 + vol * volatilitySpread / 10000)

bidDepthFactor = max(minBidDepthFactor,
                     10000 - conc * bidDepthConcentrationWeight / 10000
                      - vol * bidDepthVolatilityWeight / 10000)

effectiveBidDepth = bidDepthShares * bidDepthFactor / 10000
```

在 `p < B` 或 `p > B` 超出半边点差的部分，按有效买盘深度/卖盘深度调整目标库存；在点差内目标等于基准库存。玩家持仓集中度越高、已实现波动越大，买盘深度越小、点差越宽。该池不猜方向；它只是提供有风险的流动性。

**trend / value（自主方向池）**

两者只在市场步边界参与五池集合竞价，各自有有限库存/风险上限：

```text
trendTarget(devStart)  = +maxLong  * clamp(devStart, 0, fullScale) / fullScale   （devStart > 0）
                         -maxShort * clamp(-devStart, 0, fullScale) / fullScale  （devStart < 0）

valueTarget(devStart)  = 反向；仅当 |devStart| > entryBand 后开始行动，按超出部分比例建立有限多/空库存。
```

`devStart` 是步骤开始时市价相对参考价的偏离。玩家不下单且价格等于参考价时两者目标均为 0。玩家拆成单笔或多笔买、只要同一市场步结束后的最终状态相同，边界竞价看到的偏离和库存相同，因此趋势/价值不会因拆单节奏被多触发。

trend 在上涨偏离时加买、下跌偏离时加卖；value 逆向。两者有库存上下限，不能无限加仓。由于它们只在月末边界行动，月内价格冲击先由冻结的做市阶梯承接，月末方向池再反应。

**backstop（最后资本）**

只在 `p > B` 的极端上行区间卖：从 `softStartBp` 开始按二次曲线增加卖盘，在 `ceilingBp` 处提供近乎无限的硬顶卖盘；硬顶是 `floor(B * (10000 + ceilingBp) / 10000)` 的整数价位。

```text
softSupply(p) = softMaxShares * ((dev(p) - softStartBp)
                               / (ceilingBp - softStartBp))^2
```

`p >= hardCap` 时供给为 `hardSupplyShares`。Phase 1 的 backstop **只卖不买**，因此下跌没有自动托底，也不承诺按此前的高价回购；高位买入后立刻卖出必然走过价差/冲击并承担亏损。正常区间 backstop 不成交。

### 4. 价格、抵押与冲击

- 市价 `P` 是最后成交档的价格；如果没有成交，价格不变。
- 由玩家买入推高的 `P` 立即进入抵押池能力，并可用于下一次借款/买入。
- 价格不能超过当前参考价对应的 hard cap；超过卖盘的买入会被部分成交或拒绝。
- 波动率只在市场步边界按 `P_t / P_{t-1} - 1` 的绝对值做 EWMA 更新一次；月内成交不更新。
- 参考路径由 `asset.referencePrices` 固定给出；在月末用当月下一参考价/旧参考价的比例做市值标记，然后运行边界集合竞价。玩家不下单时，竞价价严格等于新参考价，池库存和成交均为 0。

## 信用与抵押池

### 抵押能力和额度

只有一个股票抵押池，按本局当前市价即时重估：

```text
poolCapacity = floor(floor(positionQty * P * discountBp / 10000) * ltvBp / 10000)
poolDebt     = Σ(remaining principal + unpaid interest)  （非 closed 合同）
available    = max(0, poolCapacity - poolDebt)
```

默认 `discountBp = 6000`（60% 折扣），`ltvBp = 8000`（80% LTV），合计最高约为市价 48%。两者都在配置里。

- 借款后要求 `poolDebt <= poolCapacity`，否则拒绝。
- 只有未平仓合同计入债务；部分还款只改指定合同余额。
- 玩家持有股票都在池内，无“未质押股票”单独折扣。
- 自愿卖出前先模拟成交及价格冲击；若卖出后的市价使 `poolDebt > poolCapacity`，整条卖出被拒绝，玩家必须先还款或等待月结追保。
- 新借款会增加现金和债务，不改变净资产；利息和费用消耗现金。价格上涨只是未实现估值，不能直接支付利息。

### 合同

每份合同 `terms` 在成立时冻结：合同 id、产品 id、抵押池 id、原始本金、固定年利率 bp、期限月数、成立月索引、到期月索引。`balance` 可变：剩余本金、未付利息、状态（`active` / `delinquent` / `defaulted` / `closed`）。

Phase 1 只做固定利率、到期一次还本、无自动滚续。到期时：

- 先由现金付息，再尝试用现金付到期本金；
- 现金不足进入逾期/追保；
- 不自动借新还旧或修改旧合同来滚续。

### 月结顺序

1. **市场步刷新**：参考价收益标记 → 五池自主集合竞价（仅池之间）→ 用步骤收益更新一次波动率 → 冻结新阶梯。
2. **计提**：对所有非结清合同按月计息，加到未付利息。
3. **现金优先付到期项**：先按合同 id 顺序付全部到期利息；再付已到期本金。现金只会减到 0，不会为负。
4. **追保现金补足**：若 `poolDebt > poolCapacity`，先用剩余现金按合同 id 顺序提前偿还本金，直到缺口消失或现金耗尽。
5. **追保/违约循环**：若仍有逾期或缺口，且股票可卖，则通过同一冻结阶梯强制卖出。每次卖出后立即用所得按“全池未付利息 → 已到期本金 → 其余本金”顺序偿还，再按新价格重算池能力和所有合同状态。重复直到补足，或没有可卖资产/成交/有效进展为止。
6. **结果**：补足则合同回到 active/closed；无法补足则进入终局：资不抵债为 `BANKRUPTCY`，否则 `DEFAULT`。终局后拒绝所有新命令。

### 强卖 sizing：同时覆盖缺口和抵押品减少

强卖数量不能只按“所需现金 / 强平价”粗估，因为卖掉的股票同时会降低池能力。设当前市价 `p`、池缺口 `gap = poolDebt - poolCapacity`、逾期本息 `overdue`，全部卖出费率 `f = (sellCommissionBp + sellTaxBp + forcedSaleFeeBp) / 10000`，抵押能力占市价比例 `h = discountBp * ltvBp / 10000^2`：

```text
净回款约 q * p * (1 - f)
卖后池缺口约 gap - q * p * (1 - f - h)

q_overdue = ceil(overdue / (p * (1 - f)))        // 覆盖逾期利息/到期本金
q_gap     = ceil(gap / (p * (1 - f - h)))        // 同时覆盖缺口与卖后能力下降
q         = max(q_overdue, q_gap)
```

随后用当前整数费用的精确向上取整和整数池能力再校一次（只影响几股的舍入残差），实际卖出仍走冻结阶梯；若阶梯均价更低，按正常流程“成交 → 精确净额回收 → 按新价格重算缺口 → 再检查”，可能再做一笔很小的清理单，而不是在同一价格下把缺口拆成十几笔碎单。默认 crash 场景中，同一缺口从原来的 8 笔碎单（173/83/38/18/8/4/2/1 股）收敛为 2 笔（322 股主单 + 5 股舍入/一跳清理）；连续两个下跌月合计从 16 笔降到 4 笔；36 个月 leverage demo 的累计强卖从 89 笔降到 22 笔。

没有“最多借 N 次”或“最多强卖 N 次”的经济分支；循环只有在每次成交至少减少 1 股且减少池债务时才继续，否则以明确违约/破产结束。技术上的进展守卫只用于防止实现死循环，不构成游戏规则上限。

### 计息与费用

```text
monthlyInterest = roundHalfUp(principal * annualRateBp / (10000 * 12))
```

即年利率的十二分之一，按整月、每个合同独立、月末一次，四舍五入到整数日元；不做日计数、不做复利、不把未付利息资本化。默认年利率 `650bp`。

佣金、税费从玩家现金扣除，按每笔命令的成交总额计算，扣除项向上取整；卖出所得不高于毛额；强平另加强平费。默认买入佣金 20bp、卖出佣金 20bp、卖出税 50bp、强平费 300bp。实际到手净额以逐档成交后的精确金额为准，sizing 不绕过成交或费用。

## 状态、命令和一致性

`GameState` 的主要字段：

- `config`：完整冻结的配置快照，随存档保存；
- `revision`、`monthIndex`、`ended`、`endReason`；
- `cashYen`、`position {qty, costYen}`；
- `market { priceYen, volatilityBp, inventories, ladder, nextLadderOrderId }`；
- `contracts[]`：每份合同 `terms` + `balance`；
- `nextContractNumber`、`forcedSaleCount`；
- `journal[]`：简单事件流水；`monthReports[]`：月末报表；
- `receipts{}`：成功命令的幂等回执。

聚合视图一律派生：`getView(state)` 计算市值、池债务、池能力、可用借款、净资产、风险规避点差/深度等。状态里没有债务汇总、总抵押、LTV 或可用额度缓存。

公开 API：

```ts
createGame(config): GameState
dispatch(state, command, expectedRevision?): { ok, state, receipt } | { ok:false, state, error }
getView(state): GameView
serializeState(state): string
deserializeState(serialized): GameState
validateState(state): void
```

公共 `src/engine/index.ts` 不导出 `executeLadderTrade`、`originateLoan`、`repayContract` 等会原地修改传入状态的内部落地函数；外部/UI 只通过 `dispatch` 修改游戏状态。市场逐档落地函数仍留在 `market.ts` 供引擎内部使用。

命令联合类型：

- `BuyStock { qty }` / `SellStock { qty }`：市价单，按冻结阶梯逐档成交，可部分成交（数量受可用档位限制）；
- `Borrow { amountYen }`：成功后立即增加现金和一份新合同；
- `Repay { contractId, amountYen }`：只改该合同的未付利息/本金，先息后本；
- `AdvanceMonth {}`：运行上述月结管线，可能以盈利/正常到期结束、也可能进入追保/违约。

每条命令：

- 输入状态不被修改；在 `structuredClone` 草稿上执行，全部业务规则和状态不变量通过后才发布新状态；
- 业务失败返回 `{ ok:false, state:原状态, error }`，不留下半截成交；
- 成功命令带唯一 `commandId`；相同 id 和相同载荷重试返回原回执且不再产生效果；相同 id 不同载荷报 `COMMAND_ID_CONFLICT`；
- 新命令的 `expectedRevision` 不匹配报 `STALE_REVISION`；
- 不读取系统时钟、不使用 `Math.random`；固定数据快照 + 命令序列即可重放。

`serializeState` 使用原生 JSON；所有金额都是安全整数，不使用 BigInt、日期对象或类实例。`deserializeState` 会重新校验完整状态，并把校验失败统一抛成 `RuleError('INVALID_SAVE')`；篡改数量、破坏守恒或破坏合同的存档会被拒绝，不会等到下一条命令才失败。

存档最小校验范围还包括：

- `nextContractNumber` 为正安全整数，合同 id 必须符合 `L-` 加至少 6 位数字的规范序列格式，且 `nextContractNumber` 等于现存最大合同序号 + 1，不会生成重复 id；
- `journal` 必须是数组，每个元素有非空字符串 `type`、非负安全整数 `monthIndex` 和非 null 对象 `details`（只允许原始事件值）；
- `receipts` 必须是普通对象；每个 key 与回执的 `commandId` 相同，`commandType`、可解析且与类型一致的 `commandFingerprint`、`revision`（不大于 state.revision）、`summary` 对象及 `events` 数组结构都必须合法；每条成功命令一份回执，数量等于 `revision`；
- `monthReports` 必须是数组且长度等于 `monthIndex`；每份报表的基本数值字段、月份标签、合同快照和事件数组都校验，报表里的合同 id 必须属于当前合同的留档列表。

## 状态不变量（每次成功命令后检查）

- 现金、持仓、成本、合同余额均为安全整数；现金、持仓、成本非负；技术上限内。
- 外部五池库存之和 + 玩家持仓 = `totalFloatQty`（份额守恒）。backstop 可作为稳定资金有限卖空，库存可为负。
- 合同 id 唯一，条款与产品/池定义一致；本金不超过原始本金；closed 合同没有余额。
- 除终局违约/破产外，`poolDebt <= poolCapacity`；终局允许明确的不足状态。
- 阶梯订单 id 唯一、价格在 `[1, hardCap]`、剩余量正整数；买盘只来自 core/riskAverse，卖盘只来自 core/riskAverse/backstop。
- `journal`、`receipts`、`monthReports` 的结构、回执数量、合同序号和回执版本与当前状态一致。
- `monthReports.length == monthIndex`；正常月结后未付利息已清零，逾期状态只可能存在于月结内部或终局。
- 玩家不交易时池库存不因月末刷新而改变，参考价与收盘价逐月相等。

## 默认校准（全部在 `src/engine/config.ts`，可调）

| 参数 | 默认值 |
|---|---|
| 参考路径 | 48 个月固定合成路径，起价 800 日元（不是真实历史） |
| 初始现金 | 3,000,000 日元 |
| 浮动股本 | 1,000,000 股 |
| core 初始/深度/上下限 | 650,000 / 600,000 / 0–1,300,000 股 |
| riskAverse 初始/买深/卖深 | 350,000 / 120,000 / 200,000 股 |
| riskAverse 基础半边点差/最大 | 80bp / 3,000bp |
| riskAverse 集中度加价/波动加价系数 | 加价系数 400bp（集中度 100% 时加 400bp）/ 200bp（波动率 100% 时加 200bp） |
| riskAverse 买深削弱权重（集中/波动） | 7,000bp / 5,000bp |
| trend 最大多/空、fullScale | 100,000 / 50,000 股；2,000bp |
| value 最大多/空、fullScale、entryBand | 100,000 / 100,000 股；2,000bp；200bp |
| backstop 软起/硬顶/软上限/硬供给 | 6,000bp / 10,000bp；300,000 股 / 100,000,000 股 |
| 抵押折扣 / LTV | 60% / 80% |
| 年利率 / 期限 | 6.5% / 36 个月 |
| 买入/卖出佣金、卖出税、强平费 | 20 / 20 / 50 / 300 bp |
| 波动 EWMA alpha | 25% |
| 技术金额/数量上限 | 1,000,000,000,000,000 日元 / 1,000,000,000 股 |

`maxOrderQty` 默认 500,000,000 股，仅防止技术溢出，不是经济上的借款/交易次数限制。

## 测试覆盖

- 基准：无玩家时 48 个月逐月价格等于参考价，池库存和成交量恒为 0，卫星净需求在参考价处为 0。
- 拆单：单笔 200,000 股与 40 笔 5,000 股最终价相同、逐档毛额相同；拆分费用只能更高（买卖两侧均测）。
- 规模：500 股对 200,000 股价格冲击明显不同；backstop 在正常区间不成交，极端单达到 1600 硬顶；高位买入后卖出无法套利，且没有低位 backstop 托底。
- 集中度：玩家持有 40% 流通盘时 risk-averse 点差由 80bp 扩大到 240bp、有效买深下降；400,000 股一次性卖出使价格从 1202 跌至 354 且净资产下降。
- 自主策略：同一市场步内 trend/value 不交易；月末边界才产生可观测的买入/卖出。
- 信用：多合同独立；还一份不改另一份条款；池能力对价格即时重估；最大借款边界精确；过量卖出被拒；借款买入/涨价/可借额上升循环可启动且有界。
- 月结：现金充足时只计息不卖；池不足额时先用现金补足且零强卖；利息短缺后一笔强卖补足；急跌时连续两个月重新触发追保，每个缺口为一笔大单加至多一笔极小舍入/一跳清理单（322+5、261+5 股；旧算法为 8+8 笔），逐次重估；价格到 1 日元硬底且无买盘时明确破产；技术状态无负现金。
- 原子性/幂等/存档/重放：失败命令不改输入；相同 commandId 重放不双扣；旧 revision 被拒；JSON 往返继续执行与不中断一致；同命令序列重放逐字节一致；删除/篡改合同序号、流水、回执、月报、伪造回执 key/类型/指纹/未来版本/数组型 receipts 等坏存档都在读取时被拒绝。
- 公共导出面：`executeLadderTrade`、`originateLoan`、`repayContract` 不在 `src/engine/index.ts`；仅 `dispatch` 修改状态。
- 确定性混合命令走查：四个固定种子下混合买卖、借款、还款和月结，并每步重查现金非负、合同条款冻结、池债务不超过能力等不变量。

## Phase 1 明确未做的内容

- 旧 UI 接入、浏览器构建入口、日 K/分时投影、图表。
- 真实 8058 或任何真实个股历史数据；`referencePrices` 默认是合成固定路径。
- 自动滚续命令、浮动利率、多贷款产品差异、多抵押池、土地、外汇、商品、债券、股票做空。
- DSCR、银行资金预算、监管反馈规则、工资/租金/企业经营现金流。申请新贷款只受抵押池能力约束；付息靠现有现金，缺现金就会进入追保或卖出。
- 多币种、分红、拆股、公司行为、真实交易税费/日历。
- 完整复式记账；当前是合同/现金/持仓登记项 + 事件流水 + 月报，靠不变量和场景测试保证一致性。
- Web Worker/大数据性能优化；当前阶梯约数千档，Phase 1 量级下类型检查、测试和演示均在本机毫秒到数十毫秒级完成。

## 未决事项

- 本文为冻结参考，不列会改动 Phase 1 的待办：不向 Phase 1 添加土地、多产品、续借、新 UI 等新玩法。
- 文中“Phase 1 明确未做”的条目中，部分后来已在多资产核实现（如土地、多产品、续借、真实日本 Scenario 等），以 [`../ENGINE.md`](../ENGINE.md) 的状态为准；其余仍不在 Phase 1 范围。
- Phase 1 的版本、测试记录与参数保持冻结；若未来要移除或调整兼容入口，需先有明确用户决定并同步 [`../README.md`](../README.md)、[`../DESIGN.md`](../DESIGN.md)、[`../ENGINE.md`](../ENGINE.md)。

## 关联文档与变更记录

- 中央索引：[`../README.md`](../README.md)；现行设计：[`../DESIGN.md`](../DESIGN.md)；迁移台账与验证：[`../ENGINE.md`](../ENGINE.md)；仓库入口：[`../../README.md`](../../README.md)。
- 2026-12-29：文档整理，由旧路径 `docs/ENGINE_PHASE1.md` 移入 `docs/archive/`，补 YAML front matter、定位与范围、状态摘要、未决事项和关联记录；规则与公式正文未改，仅同步运行命令注释与当前路径。
