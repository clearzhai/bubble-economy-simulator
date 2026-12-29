---
title: 引擎参考与迁移台账
doc_type: engine
status: current
scope: 现行多资产核（src/engine/multi）的迁移契约、禁迁清单、能力矩阵、Stage A–E 验收、验证记录与后续事项；Phase 1 与旧原型仅作归档指针
audience: [维护者, 编码 agent]
updated: 2026-12-29
supersedes: [ENGINE_MIGRATION.md]
---

# 引擎参考与迁移台账

## 1. 定位与范围

本文件是旧原型经营玩法迁移到新 TypeScript 核心的状态台账，同时汇总现行多资产核的公开边界、禁迁清单与验证记录。默认入口 `index.html` 已由多资产核 `src/engine/multi` → `window.EngineMulti` 驱动；`Legacy72` 与 12 股 / 8 块地矩阵是迁移基准快照，当前默认是真实日本 72 回合 Scenario。冻结的单资产 Phase 1 公式 / API 参考见 [`archive/ENGINE_PHASE1.md`](archive/ENGINE_PHASE1.md)；旧原型固定行情层见 [`archive/MARKET_DATA.md`](archive/MARKET_DATA.md)。不要拿旧原型行为反推新规则，不要把真实历史数据 / UI 当作引擎迁移阻塞项；现行设计规则看 [`DESIGN.md`](DESIGN.md)。

## 2. 状态摘要

- 数据口径整理与提交完成（24 只真实日本股票 + 宏观 / 国债 / 大宗商品）；**Stage A–E 核心迁移完成**；默认入口已切换到多资产核，支持直接双击 `index.html` 离线运行；首页大宗 / 外汇 / 信贷只读行情标签已接入。
- `REAL_JAPAN72_SCENARIO` 已默认启用：24 只真实股票（含 `7211` 三菱汽车中途 IPO）、真实央行贴现率联动借贷、真实日本 96 块地；旧 `LEGACY72_SCENARIO`（12 股 / 8 块地）保留为迁移基准与测试对照。
- 2026-12-28 在默认多资产核加入**自有公司股权**（固定总股本 100,000、初始 80/20、双向买卖、无 50% 持股底线、无情绪倍数、可计入股票池抵押）与**地产重估公示**（T 重估、T+1 公示、T+2 入账），状态升到 `schemaVersion 3`；资产页显示自有股权，新增与资产 / 股票 / 地产 / 贷款同级的“地产公示”页面（贷款右侧）。完整现行规则见 `DESIGN.md` §10。自有股权部分属于未来替换范围，实施前维持现状；地产重估公示继续保留。
- **3D 地产地图已实现**（`MAP3D_RENDERING.md`）；旧台账里的 PNG 底图计划已被它取代，不再作为待办。
- **未来公司经营方向未实现**（[`FUTURE_COMPANY.md`](FUTURE_COMPANY.md)）；多项待定，实施前需用户明确指令并同步文档、引擎、界面、测试与存档校验。
- 下一步候选：新引擎风控语义打磨、自有股权 / 重估循环试玩校准、展示层的日 / 分时投影与视觉打磨；公司经营方向需用户确认后才进入实施（见 §8）。
- 本文出现的测试数量（36、43、51、55、59、71、93 等）是各阶段当时的记录，不代表当前总数；当前数量以 `npm test` / `npm run test:legacy` 实际输出为准。

## 3. 已拍板的迁移口径

1. **“整体迁移完成”** = 旧引擎的全部经营玩法在新 TS 核心有对应能力，并且能跑完整 72 回合；不复刻旧随机价格轨迹，不迁已确认 bug。旧引擎仍是可运行的归档。
2. **统一单位**：引擎内部用安全整数日元、整数股 / 整块、年化 bp。旧“万元” × 10000 转日元，旧月率 bp × 12 转年化 bp；转换只在旧场景适配 / 显示层发生。旧卖税 100bp 等比例参数沿用。
3. **每个可交易资产独立五池**（core / trend / value / riskAverse / backstop）及独立冻结阶梯、库存、风险限制。共同熊市由不可变 Scenario 参考路径 / 政策提供；旧 heat 不再作为价格输入，未来只允许作为派生报告指标。
4. **抵押池口径**：股票、土地各自共享一个抵押池；B-001 无抵押贷款为独立授信；B-002 / B-004 是池产品；B-003 是出售服务，不是贷款。合同条款冻结；短债用真实短 / 长合同，到期审批后续借 = 旧合同结清 + 新合同成立；所有其他合同不变。
5. **现金永不为负**；不自动借新还息。利息不足 / 到期不拖延，走“逾期 → 追保 → 违约”。不保留旧负现金暂停，也不保留旧特殊补息入口。
6. **不静默导入旧存档**：旧原型存档与 Phase1 v1 存档都不自动导入；新状态有 `schemaVersion`、`scenarioId`、`rulesVersion`。旧存档只能拒绝或走显式迁移器。当前 `schemaVersion 3`，旧 v2 明确拒绝。
7. **质量底线**：旧归档 93 项测试保持可运行；迁移开始时新引擎 36 项（Phase1 31 + 单资产桥接 5）作为回归底线；新多资产功能另加测试。UI 视觉冻结，`?engine=v2` 总览和 `phase1.html` 不被无故破坏；当前详细 UI 按 `DESIGN.md` 的页面分工，不主动重排。
8. **真实历史数据与引擎机制分开**：引擎先用冻结的合成 Scenario 跑通，再用整理后的真实数据构造参考世界。后续已落地：数据口径整理提交、真实日本 72 回合 Scenario 默认启用；仍后置：宏观信息页、个股真实历史展示、日线 / 分时 / 秒线投影、视觉打磨等展示层工作。

## 4. 禁止照搬的旧实现

| 旧实现 | 处理 |
|---|---|
| `debt.total / avgRateBp / shortRatioBp` 与合同并存并被聚合操作改写 | 废止；合同是唯一债务真源，汇总只读派生 |
| 聚合 `repay`、`setLoansShortBp`、按比例重分配本金、`releaseCollateral` 扫全部合同 | 禁止；只允许指定合同还款 / 结清，滚动续借生成新合同 |
| 成功续借把全部合同利率按 env.rate 加权重写、丢失产品加点 | 禁止；新合同按当前政策年率 + 产品加点，旧合同条款冻结 |
| `BorrowToPay` 自动新开 B-001、用 env 利率 / 短债占比替代产品参数、无授信、全局改短债比例 | 禁止；普通 `Borrow` 显式申请、重新审额；现金不足形成逾期并处置 |
| 负现金暂停、`defaultInterest` 把欠息资本化 | 禁止；无负现金，不自动资本化 |
| 追保不使用已有现金、按总债务和全部资产（含未质押）强平、冲击延后一轮 heat | 禁止；共享池、现金优先、逐池、同一阶梯、立即重估 / 重查 |
| 土地估值请求锁定 `pending.value`，结算时覆盖暴跌后的市价 | 禁止；只使用当前市场价；旧估值请求只可做只读展示或不提供 |
| 运行时 RNG 生成指数 / 地价 / 股价“历史”、旧 heat 公式驱动所有价格 | 参考路径冻结为 Scenario；RNG 只留给经营决策（如续借审批）并保存抽取状态 |
| 旧 `equity = cash + land.book + stockValue - debt.total` 与抵押 / 市价多套口径 | 统一用当前游戏价：净资产、抵押、池能力、租金基础都派生自同组持仓 / 价格 / 合同 |
| 反序列化只做浅校验、信任派生 / 附加字段 | 新状态严格校验 Scenario、持仓、各资产市场 / 阶梯、回执 / 流水 / 月报；失败抛 `INVALID_SAVE` / 不变量错误 |

## 5. 能力与迁移状态矩阵

状态：`已完成` / `进行中` / `待迁` / `故意替代` / `后置（展示 / 数据）`。下表是迁移主体的能力盘点；带 12 股 / 8 块地 / Legacy72 的行是 Stage A–B 迁移基准快照，**不是当前默认 Scenario**（当前默认是真实日本 72 回合、24 股、96 块地）。已按当前实现更新的行在说明中注明。

| 旧能力 | 新引擎状态 | 说明 |
|---|---|---|
| 72 回合、1985-01..1990-12、3 幕 | **已完成（Stage A）** | Scenario `turns=72`、`acts`、月历、回合 `turnIndex`；末回合后 `HORIZON`。Legacy72 与真实日本 Scenario 均为 72 回合 |
| 环境 / 政策时间线 | **已完成（Stage A–C）** | Scenario 每回合年化政策率、股票 / 土地折扣与 LTV、新借短债比例、续借基础、股息 / 租金率均已接入信用与月结 |
| 12 只旧股票的名称 / 初始参考 / 独立行情 | **已完成（Stage A，迁移基准）** | S-001..S-012；冻结合成参考收盘（非真实历史、非旧精确轨迹）；每资产独立五池 / 阶梯。当前默认是真实日本 24 股 Scenario |
| 8 块土地、整块买卖、土地估值 | **已完成（Stage B，迁移基准）** | L-001..L-008，保留 `x/y` 坐标供后续地图 UI；当前市场价成交，不保留 pending 锁价。当前默认 Scenario 为 96 块地 |
| 统一报价 / 五池 / 逐档成交 / 拆单不变性 | **已完成（Phase1 + Stage A 泛化）** | 12 资产各自拥有五池库存 / 阶梯 / 价格冲击；拆单最终价相同、费用不更低；多资产核每个可交易资产独立五池 |
| 持仓 / 成本 / 已实现盈亏 | **已完成（Stage A，股票）** | `positions[assetId] = {qty,costYen}`；平均成本、卖出按数量比例结转 |
| 股票指数 | **已完成（Stage A 派生）** | 游戏指数由游戏价按固定权重派生；参考指数由 Scenario 参考价同权重派生；指数不是定价输入（真实日本 Scenario 为 24 只股票） |
| 旧 heat | **故意替代** | 不作为价格输入 / 第二驱动；未来仅可做派生报告指标 |
| 租金、股息 | **已完成（Stage B）** | 按当前游戏价计算股息与土地租金，不用 land.book |
| B-001 无抵押贷款 | **已完成（Stage B/C）** | 独立授信（净资产 30% 上限）、100% 短期、无自动补息 |
| B-002 / B-004 池贷款 | **已完成（Stage B）** | 股票 / 土地共享抵押池、多合同、互不挪用抵押 |
| B-003 土地出售服务 | **已完成（Stage B）** | 识别为 service，经 `ExecuteService` 映射土地卖单，不建合同 |
| 合同冻结、单合同还款 | **已完成（Stage B）** | `Repay` 指定合同，先息后本，不影响其余合同 |
| 按合同月度计息 | **已完成（Stage B）** | 年化 bp / 12、每合同独立；旧月率已×12 |
| 短债到期 / 续借 | **已完成（Stage C）** | 真实短 / 长合同拆分；到期新合同按当前政策年率 + 产品加点，其余合同不变 |
| 现金优先追保、多池处置 | **已完成（Stage B）** | 股票 / 土地共享池、现金优先、逐池处置（股票复用同一冻结阶梯） |
| 利息不足路径 | **已完成（Stage C）** | 无负现金、无自动借新还息；走逾期→追保→违约 |
| 新闻、收购压力、已读 | **已完成（Stage D）；多资产视图已接入** | N-001..N-015 解锁、`MarkNewsRead` 已读、收购压力表 `acquisitionGauge`；`js/overviewMultiSource.js` 已提供收购压力展示，`js/main.js` 已接入 `MarkNewsRead` 命令（旧记录“UI 后置”已过时） |
| 破产 / 终局 / 结果 | **已完成（Stage B/C/D）** | 支持 `HORIZON` / `DEFAULT` / `BANKRUPTCY` |
| 多资产月报 / 历史 | **已完成（Stage D）** | 月报含多资产持仓、合同、股息 / 租金、强平次数、新闻压力与指数；Legacy72 当时为 12 股 / 8 地块；日 / 分时投影后置 |
| 确定性 RNG | **已完成（Stage C）** | `src/engine/multi/rng.ts`，仅用于续借审批并记录 `seed/state/drawCount` |
| 存档 / 版本 / 校验 | **已完成（当前 schemaVersion 3）** | 不静默导入旧档；严格校验股票、地产、公司股权、公示状态、合同、回执 / 月报 / 新闻；v2 旧档明确拒绝 |
| 默认产品界面接入与旧运行时退役 | **已完成（Stage E）** | `index.html` 默认由 `EngineMulti`（`src/engine/multi`）驱动，已移除所有旧原型引擎脚本；总览 / 资产 / 股票 / 地产 / 贷款与 2026-12-28 新增的“地产公示”页均已接入只读视图与公开 `dispatch` |
| 自有公司股权与减持融资（现行过渡规则） | **已完成（现行）；自有股权部分计划替换或移除** | 固定总股本 100,000，初始玩家 80,000 / 外部 20,000；`BuyOwnShares`/`SellOwnShares` 每回合一次，股价 = 公司公示净资产 / 总股本，无情绪倍数、无 50% 持股下限；买卖款走现有资金池，自有股票不计入 NAV / 指数，但可按股价计入股票池抵押并参与强平。新方向下旧自有股权模型不再沿用，实施前维持现状 |
| 资产页自有股权 / 地产公示页 | **已完成（现行）；自有股权展示部分计划替换或移除** | 资产页股票持有包含自有公司股权行与详情；新增与资产 / 股票 / 地产 / 贷款同级的“地产公示”页（贷款右侧），作为另类地产管理页展示地块公示 / 重估，不放股票 / 公司估值信息。地产公示页继续保留 |
| 地产重估公示 | **已完成（现行并保留）** | 真实市价仍按月参考价；新增每块地的公示价值，`RevalueLand` 在 T 锁定地价、T+1 公示、T+2 入账；不设溢价 / 费用 / 上限；真实市价、抵押、追保仍按当前价 |
| 真实日本 72 回合 Scenario | **已完成并默认启用** | 24 只真实股票（含 `7211` 三菱汽车中途 IPO）、BOJ 贴现率联动借贷、真实日本 96 块地；冻结 Scenario 层提供参考路径 / 政策；`Legacy72` 仍保留 |
| 规范化历史数据层 | **已完成（数据层）** | `data/curated/` 规范化股票 / 宏观 / 商品数据与 manifest / 生成脚本已入库；原始下载仅本地并被忽略；未确认的复权 / 名义价口径不直接当引擎名义价（见 `../data/README.md`） |
| 3D 地产地图 | **已完成** | `js/landMap3d.js`、`scripts/build-land-map-3d.mjs`、`img/map3d/*`；配色修复、重烘焙和验证见 `MAP3D_RENDERING.md`；取代旧台账的 PNG 底图计划（不再沿用） |
| 地图 PNG 底图（旧计划）、真实历史展示、日 / 分时投影、视觉打磨 | **不再沿用 / 后置（展示层）** | PNG 底图路线已被 3D 地产地图取代，不再待办；宏观信息页、个股真实历史展示、日线 / 分时 / 秒线投影、视觉打磨后置，不影响月频引擎迁移。日 / 分时 / 秒线只是展示投影，不参与成交 / 估值 / 追保 |

## 6. Stage A–E 验收与交付记录

下列为迁移阶段当时的验收记录，测试数字为当时实测；阶段完成后新增的真实日本 Scenario、自有股权、地产公示、3D 地图等见 §5 与 §7。

### Stage A — 迁移契约 + 多股票泛化底座【已完成】

验收：72 回合 / 3 幕 / 终局；12 只旧股初始化与独立参考路径；每资产独立五池 / 阶梯 / 守恒；独立交易只影响该资产；拆单不便宜 / 最终价相同；无玩家参考世界线一致；指数 / 组合派生；失败原子、幂等 / 版本、JSON 保存 / 恢复 / 重放与坏档拒绝；规模 / 性能基线。

**Stage A 实际交付**

- `src/engine/multi/` 新增 Scenario 驱动多资产核心：`createGame(scenario)`、`dispatch`、`getView`、`serializeState`、`deserializeState`、`validateState`、`validateScenario`、`computeStockIndex` 等，通过 `src/engine/multi/index.ts` 暴露。**不修改 Phase1 根出口**；现有 `createGame(config)`、`?engine=v2` 预览和 `phase1.html` 继续走 Phase1 兼容核（现在仍冻结保留）。
- `src/engine/multi/data/legacy72Reference.ts`：由 `scripts/generate-legacy72-reference.mjs` 离线生成并冻结的 72 回合、12 股参考收盘、指数源路径。**不是真实历史，也不是旧随机 / heat 轨迹**；旧初始价 60..150 万元按 ×10000 转为 60..150 万日元；每股 tick = 初始价 / 50（如 S-001 为 12,000 日元），把 12 资产阶梯压到可测规模。
- `src/engine/multi/scenario.ts`：`LEGACY72_SCENARIO`，12 股（旧名称 / ID / 初始参考价 / 冻结合成收盘）、3 幕及其回合范围、每回合政策（政策年率 360/480/1020bp、股票折扣 50%、股票池 LTV 70%/70%/45%、新借短债 35/50/70%、续借基础 9950/9850/6800bp）、费用（旧卖掉税 100bp，暂不收买卖佣金）、初始现金 1000 万元 → 10,000,000 日元、固定 gameplaySeed 与明确 provenance。
- 每个资产独立 `market`：`priceYen`、`volatilityBp`、五池库存、冻结 `ladder`、独立价格网格。每个资产有自己的 `MultiMarketProfile`（相同模板、各自对象），后续可独立改参数。
- 命令：`BuyAsset {assetId, qty}`、`SellAsset {assetId, qty}`、`AdvanceMonth`。旧单资产命令 `BuyStock` 等保留在 Phase1，不混入新入口。
- 存档当时为 `schemaVersion: 2`，带 `scenarioId/rulesVersion`、完整内嵌 Scenario、持仓、各市场、回执 / 月报、RNG 状态。旧原型 / Phase1 存档不静默读取；`deserializeState` 校验失败抛 `RuleError('INVALID_SAVE')`。（当前已是 `schemaVersion 3`，旧 v2 明确拒绝，见 §7。）
- 新测试：`tests/engine/multi/stageA.test.ts`（7 项）。现有 36 项基线测试未改、继续通过。

**Stage A 时的数据边界（历史记录）**

Stage A 时仓库已提交 `data/curated/` 真实日本股票 / 宏观规范化数据，但当时没有将其接入或冒充旧 S-001..S-012：旧 12 只股票是虚构标的，真实 14 只股票的口径 / 复权 / 停牌 / 缺日处理尚未经产品确认。后续真实行情应作为新的 Scenario 参考世界（保留真实 `asset_id` 与元数据），而不是替换旧虚构资产 ID；当前真实日本 72 回合 Scenario 已按这一原则落地并默认启用（见 §5），旧 S-xxx 不被静默替换。

**Stage A 兼容策略与单资产硬编码的处置（已更新为现行结果）**

- **有意双核，但只保留一个演进中的核**：`src/engine/multi` 是后续所有经营玩法开发的地方；`src/engine` 根出口的 Phase1 核冻结为兼容运行时，只服务现有单资产测试、`src/bridge/browser.ts`、`?engine=v2`、`phase1.html`。Phase1 不再加入土地 / 多产品 / 续借等新经营能力。
- 现有 36 项测试中的单资产测试、桥接测试不删除、不改语义；新多资产功能只能新增测试。UI 视觉工作不在本轮。
- Stage A 时曾计划在 UI 适配后删除 Phase1 入口及单资产硬编码；实际 Stage E 由多资产核接管默认入口与产品页面，Phase 1 保留为冻结兼容 / 开发预览，不删除、不扩展。以后是否移除需明确用户决定并同步文档。

### Stage B — 土地市场 + 股票 / 土地共享抵押池 + 产品与合同泛化【已完成】

- 8 块整块土地（`src/engine/multi/land.ts`、`src/engine/multi/data/legacy72LandAndNews.ts`），当前市场价买卖与估值，不迁 pending 锁价，保留 `x/y` 坐标。
- `stock` / `land` 共享抵押池与 `unsecured` 无抵押授信（`src/engine/multi/credit.ts`）；多合同、固定条款、逐合同利息；`B-001` / `B-002` / `B-004`；`B-003` 作为服务映射土地卖单且不建合同。
- 现金优先、逐池追保、股票强平复用同一冻结阶梯（含 `extraFeeBp`）；股息 / 租金按当前游戏价计算。
- 验收：`tests/engine/multi/stageB.test.ts`（3/3 通过）。

### Stage C — 短债 / 续借、无抵押、RNG 与逾期路径【已完成】

- 产品短 / 长真实合同拆分、到期新合同续借（当前政策年率 + 产品加点，其他合同零变化）；拒续后现金优先 → 同池处置 / 违约。
- 确定性 RNG（`src/engine/multi/rng.ts`）仅用于经营续借审批，状态保存、重放逐字节一致；`B-001` 独立授信；无负现金、无自动借新还息。
- 验收：`tests/engine/multi/stageC.test.ts`（3/3 通过）。

### Stage D — 72 回合完整旧题材场景与迁移验收【已完成】

- 新闻 `N-001`..`N-015`、`MarkNewsRead` 已读、收购压力表 `acquisitionGauge` 合入 Legacy72 Scenario（`rulesVersion: 'stage-d-v1'`）；多资产月报与视图输出完整。
- 验收：`tests/engine/multi/stageD.test.ts`（2/2 通过）；`npm run typecheck` 通过；Vitest 51/51 通过。

### Stage E — 新引擎接入产品界面并退役旧运行时【已完成】

- `src/bridge/browser.ts` 新增冻结的 `window.EngineMulti`（仅暴露 `src/engine/multi/index.ts` 公开表面，不暴露内部 mutate 函数），同时保留 `window.EngineV2` 维持 Phase 1 兼容测试与 `?engine=v2` 预览。
- 新增 `js/overviewMultiSource.js` 只读视图适配器，并在 `js/engineV2Mode.js`、`js/overviewSource.js`、`js/overview.js` 中接入当时 `schemaVersion: 2` 的多资产路由（后续版本见 §7）。
- `js/render.js` 与 `js/main.js` 按设计说明页面分工完成当时的 5 个产品页面（总览、资产、股票、地产、贷款）与终局页接入：所有状态修改唯一经 `EngineMulti.dispatch` 执行（`BuyAsset`、`SellAsset`、`BuyLand`、`SellLand`、`ExecuteService(B-003)`、`Borrow`、`Repay`、`MarkNewsRead`、`AdvanceMonth`）。2026-12-28 又新增“地产公示”页与 `BuyOwnShares` / `SellOwnShares` / `RevalueLand` 命令，见 §7。
- `index.html` 默认入口已切至 `EngineMulti`，彻底停止加载旧原型脚本（`js/balance.js`、`js/assets.js`、`js/state.js`、`js/simulate.js`、`js/actions.js`、`js/marketFixedData.js`、`js/marketData.js`）；旧原型仅保留于归档脚本与 `npm run test:legacy`（93 项）供回归参考。
- 验收：`tests/engine/multi/stageE.test.ts`（4/4 通过，在零旧脚本沙盒下验证默认入口、5 路由渲染、公开 API 边界与端到端业务流）；`npm run typecheck`、Vitest 55/55、`npm run build`、`npm run test:legacy` 93/93 全部通过。
- 后续补充（UI 存档）：默认入口顶栏新增“存档”入口与弹窗，通过独立 JSON 文件导出多个档位，并可一次选择多个存档文件后在列表中选择读取；读取统一走 `EngineMulti.deserializeState`，坏档 / 旧档拒绝。`tests/engine/multi/stageE.test.ts` 新增用例；实测 Vitest 59/59、`npm run typecheck`、`npm run build`、`npm run test:legacy` 93/93 通过。
- 后续补充（2026-12-28）：自有公司股权与地产公示页纳入后，Stage E 测试扩至 8 项（多资产 UI 六条路由，含地产公示），详见 §7。

## 7. 后续已实现：自有公司股权与地产重估公示（2026-12-28）

- Scenario 新增 `company.totalShares = 100000`、`company.initialPlayerShares = 80000`（Legacy72 与 RealJapan 相同）；`rulesVersion` 更新为 `own-equity-v1` / `own-equity-real-v1`，`scenarioId` 保持不变。
- 状态新增 `company.playerShares`、`company.lastOwnShareTradeTurnIndex`，以及每块地的 `reportedValueYen`、`pendingRevaluationValueYen`、`pendingRevaluationEffectiveTurnIndex`；`schemaVersion: 3`，旧 v2 明确拒绝（不静默迁移）。
- 命令：`BuyOwnShares` / `SellOwnShares`（固定股本、双向、每回合一次、实时股价、沿用现有买卖佣金 / 税、无控制权下限、买卖款进入 / 来自同一资金池）；`RevalueLand`（T 锁价→T+1 公示→T+2 入账；卖出 / 强制卖出取消待公示）。
- 股价只由公司公示净资产 / 总股本派生；自有股票不计入 NAV / 指数，但按股价计入股票池抵押（B-004 可用）；股票池强平时先卖上市股票，现金和上市股票不足时按同一规则强卖自有股权（收强制费）。现有市场净资产、土地抵押、追保继续按当前真实市价；月报 / 视图新增公司快照，公司股价不落盘为第二价格缓存。
- 界面：资产页股票持有包含自有公司股权行与查看器；股票页增加“我的公司股权”面板（`data-action="buyOwnShares"` / `data-action="sellOwnShares"`）；地产页已持有地块增加公示价值 / 公示中状态与 `data-action="revalueLand"`；新增“地产公示”页（`data-multi-route="valuation"`，位于贷款右侧）作为另类地产管理页，列出地产持有侧栏、地块公示 / 重估按钮，不放股票信息；重估按钮走 `data-ui-action="revalue-land-direct"`。所有写入仍经 `EngineMulti.dispatch`。
- 验证：`npm run typecheck` 通过；Vitest **71/71**；`npm run build` 通过；旧归档 **93/93**；新测试 `tests/engine/multi/ownEquity.test.ts` 10 项（含自有股权股票池抵押与强平），Stage E 扩至 8 项（含自有股权行、地产公示页重估按钮与单选地块展示）。
- 明确保留的风险：玩家可减持到 0% 仍继续控制公司，减持款进入公司资金池会抬高公司净资产 / 授信 / 原终局评分；地价下跌时也可不重估而让股价停留旧公示值。这是本轮按用户要求保留的游戏化简化；若后续要失控 / 收购后果或强制重估，需另立规则。
- 状态分类：自有公司股权（玩家持股、双向买卖、自有股权计入股票池抵押并参与强平，以及对应 UI / 测试断言）属于**已实现，但计划替换或移除**；地产重估公示与地产公示页属于**已实现（现行）并继续保留**。新方向未实现前，现行代码照旧运行。

现行规则全文见 `DESIGN.md` §10；未来替换范围见 `FUTURE_COMPANY.md`；状态总表见 `README.md` §4。

## 8. 后置、下一步与验证边界

### 8.1 仍后置（不阻塞引擎迁移完成）

- 真实日本 Scenario、数据层、3D 地产地图均已完成，不再列作待办；PNG 底图路线已由 3D 地图取代，不再沿用。
- 仍后置：宏观信息页、个股真实历史展示、日线 / 分时 / 秒线投影、完整旧 UI 多资产适配的进一步视觉工作与视觉重做。这些是展示层 / 数据展示事项，在引擎能力稳定且产品另行决定后接；日 / 分时 / 秒线只是展示投影，不参与成交、估值、追保。

### 8.2 下一步候选（尚未完成；不是已承诺排期）

1. **新引擎自身风控与语义打磨**：优化股票追保强平粒度（避免微小缺口整仓清盘）、明确跨幕月结的政策回合口径，并补齐强平 / 跨池隔离 / 违约 / 坏档拒绝等深度风控测试。
2. **自有股权 / 重估循环试玩校准**：在现行过渡规则下做体验与数值校准；不改变已拍板规则，实施前不改口径。
3. **公司经营方向**：[`FUTURE_COMPANY.md`](FUTURE_COMPANY.md) 讨论稿，多项待定；实施前需用户明确指令并同步文档、引擎、界面、测试与存档校验。
4. **展示层**：日线 / 分时投影与暗色终端视觉细节打磨（后置，不影响引擎迁移完成）。

每一阶段都应独立提交并保留测试记录；不要跳过 B/C/D 直接做 E（迁移顺序说明），也不要为了旧页面表单方便把旧规则搬回新引擎。旧引擎的回归价值仍限于归档参考与旧测试；新语义测试写在新引擎测试中。

## 9. Stage A 验证记录（当时本机实测）

- `npm run typecheck`：通过。
- Stage A Vitest：**7/7 通过**；全量新测试 **43/43** 通过（Phase1 31 + 桥接 5 + Stage A 7）；旧归档 **93/93** 通过（提交前复跑为准）。
- 72 回合无玩家基线：12 只股票逐月收盘严格等于冻结参考路径；每次月末 12 资产刷新成交量为 0；三幕在 1987-01 进入 Act 2、1990-01 进入 Act 3；第 72 次后 `HORIZON`，1990-12 结束。
- 规模 / 性能（测试内记录，机器相关）：初始 **2,616** 个阶梯订单（最多单资产 **218**），初始状态 JSON **242,532** 字节；本机多次运行的 5 回合推进平均落在 **约 3–6 ms/回合**（断言上限为 500 ms/回合，仅为防回归，不作为性能承诺）。
- 拆分不便宜：5000 股单笔 vs 50×100 股，最终价相同；带 20bp 买 / 卖佣金时拆单总成本不低于单笔；卖出侧同策略、税收逐笔向上取整，拆单净收入不高于单笔。
- 独立交易：重仓买 S-001 使 S-001 价从 600,000 至 648,000 日元；S-002/S-003 的价、库存、阶梯逐字段不变；指数与组合由当日游戏价派生。
- 保存 / 恢复 / 重放：JSON 往返继续与不中断执行逐字节一致；同显式命令序列重放一致；结构篡改（缺持仓、负数量、非 tick 单价、库存不守恒、缺回执、坏月报、坏 RNG、坏 Scenario）全部在读取时拒绝。

> 以上为 Stage A 当时实测；后续 Stage B–E、2026-12-28 自有股权 / 地产公示的验证记录分别见 §6、§7，测试数为各阶段当时记录。

## 10. 未决事项

- 新引擎风控与语义打磨（强平粒度、跨幕月结政策回合口径、深度风控测试）尚未完成，属于下一步候选，不是已实现承诺。
- 自有股权 / 重估循环的试玩校准未完成；现行过渡规则的已知风险见 `DESIGN.md` §10.5。
- 展示层：宏观信息页、个股真实历史展示、日线 / 分时 / 秒线投影与视觉打磨后置；它们不影响月频引擎迁移完成。
- 规范化股票数据的复权 / 名义价口径仍未确认，不得直接当作引擎历史名义价格；相关口径与限制见 `../data/README.md`。
- 未来公司经营方向与 24 家逐股股本均未实现，多项待定见 [`FUTURE_COMPANY.md`](FUTURE_COMPANY.md) §10；实施前需用户明确指令。
- 旧 PNG 底图计划不再是待办；旧原型固定行情层不计划迁入新引擎（见 `archive/MARKET_DATA.md`）。

## 11. 关联文档与变更记录

- 中央索引：[`README.md`](README.md)；现行设计与业务规则：[`DESIGN.md`](DESIGN.md)；未来方向与股本基线：[`FUTURE_COMPANY.md`](FUTURE_COMPANY.md)；3D 地图运维：[`MAP3D_RENDERING.md`](MAP3D_RENDERING.md)。
- 归档参考：[`archive/ENGINE_PHASE1.md`](archive/ENGINE_PHASE1.md)（冻结的 Phase 1）、[`archive/MARKET_DATA.md`](archive/MARKET_DATA.md)（旧原型固定行情层，不迁入新引擎）。
- 根目录入口：[`../README.md`](../README.md)、[`../AGENTS.md`](../AGENTS.md)；数据说明：[`../data/README.md`](../data/README.md)。

变更记录：

- 迁移期间：Stage A–E 核心迁移、默认入口切换、旧存档拒绝策略与验证记录；Stage A 的 12 股 / 8 块地是迁移基准。
- 后续：真实日本 72 回合 Scenario 默认启用、数据规范化层提交、3D 地产地图实现与配色重烘焙（2026-12-27）、新闻 / 收购压力多资产视图接入。
- 2026-12-28：自有公司股权与地产重估公示实现（`schemaVersion 3`）；新增“地产公示”页；验证记录见 §7。
- 2026-12-29：文档合并整理。原 `ENGINE_MIGRATION.md`（旧名，文件已删除）更新并改名为本文；修正过时记录：PNG 底图计划不再待办（3D 地图已实现）、真实日本 Scenario 已落地并默认启用、新闻 UI 已接入多资产视图、Phase 1 保留为冻结兼容而非待删除；新增“未决事项”与状态分类。原 `ENGINE_PHASE1.md` 移入 `archive/`；本文只改文档，未改代码、测试、场景数据或生成文件。
