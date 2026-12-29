---
title: 泡沫纪元 · Bubble Economy Simulator
doc_type: entry
status: current
scope: 项目定位、文档入口、当前状态速览、运行验证命令与大致代码位置
audience: [新读者, 维护者, 编码 agent]
updated: 2026-12-29
---

# 泡沫纪元 · Bubble Economy Simulator

日本泡沫经济题材的单机经营模拟器。旧 JavaScript 原型已退役为归档与回归测试，默认入口由新的 TypeScript 多资产核驱动。新的公司经营方向（公司本位、私铁系 + 金融 + 开发商集团等）仍在讨论稿阶段，**尚未实现**。

## 定位与范围

本文件是仓库入口：说明项目是什么、先读哪些文档、当前状态、如何运行验证以及大致代码位置。文档状态定义、权威顺序与完整实现状态总表在 [`docs/README.md`](docs/README.md)；编码 agent 的修改边界在 [`AGENTS.md`](AGENTS.md)。本文不替代设计与迁移台账，未来方向不等于现行行为。

## 文档入口

- [`docs/README.md`](docs/README.md)：**文档索引与实现状态总表**——状态定义、权威顺序、文档目录、已实现 / 已实现但计划替换或移除 / 未实现 / 不计划实现或不再沿用。
- [`AGENTS.md`](AGENTS.md)：给接手编码 agent 的工作手册：当前状态、修改边界、禁区和验证约定。
- [`docs/DESIGN.md`](docs/DESIGN.md)：**现行设计与业务规则**——已拍板的产品信息架构、引擎原则、市场 / 信用 / 数据约定，以及现行自有公司股权与地产重估公示完整规则；自有股权部分已实现但计划替换或移除，地产重估公示继续保留。
- [`docs/ENGINE.md`](docs/ENGINE.md)：**引擎参考与迁移台账**——迁移契约、禁迁旧实现、能力矩阵、Stage A–E 验收、验证记录与后续。
- [`docs/FUTURE_COMPANY.md`](docs/FUTURE_COMPANY.md)：**未来方向与股本基线（未实现）**——公司本位、金融循环、财务展示等讨论稿（逐条标注状态）+ 股票页 UI 修改方案（§12）+ 24 只上市股的本局流通股本调研基线及来源。
- [`docs/MAP3D_RENDERING.md`](docs/MAP3D_RENDERING.md)：3D 地产地图当前状态与重烘焙指南。
- 归档参考：[`docs/archive/ENGINE_PHASE1.md`](docs/archive/ENGINE_PHASE1.md)（Phase 1 单资产核冻结兼容参考）、[`docs/archive/MARKET_DATA.md`](docs/archive/MARKET_DATA.md)（旧原型固定行情层，仅旧归档 / 旧测试，不迁入新引擎）。
- 数据说明在数据目录：[`data/README.md`](data/README.md)、[`data/curated/README.md`](data/curated/README.md)、[`data/inbox/README.md`](data/inbox/README.md)。

## 状态摘要（2026-12-29 整理）

| 部分 | 状态 |
|---|---|
| 默认游戏入口 | `index.html` 由多资产 TypeScript 核（`src/engine/multi` → `window.EngineMulti`）驱动，可直接离线打开 |
| 旧原型 | 核心脚本不再进入默认入口；保留在归档脚本与 `npm run test:legacy`（93 项）作回归参考 |
| Phase 1 单资产核 | `?engine=v2` / `phase1.html` 保留为冻结兼容与开发预览，不再加新经营玩法 |
| 多资产迁移核 | Stage A–E 已完成：月频五池与冻结阶梯、股票与土地、共享抵押池、多贷款产品与 B-003、短债续借、确定性 RNG、现金优先追保、新闻与收购压力、破产 / 终局 |
| 默认 Scenario | 真实日本 72 回合 Scenario（24 只真实股票，含 `7211` 中途 IPO、BOJ 贴现率联动、真实日本 96 块地）默认启用；旧 Legacy72 仍保留为迁移基准与测试对照 |
| 现行自有公司规则 | 固定总股本 100,000、玩家 80/20、`BuyOwnShares` / `SellOwnShares`、自有股权可计入股票池抵押、地产重估公示（T 重估、T+1 公示、T+2 入账），`schemaVersion 3`；**自有股权部分已列入未来方向的替换范围，地产重估公示继续保留** |
| 未来公司方向 | [`docs/FUTURE_COMPANY.md`](docs/FUTURE_COMPANY.md)：公司本位、公司开局上市、私铁系 + 金融 + 开发商、亲手吹泡沫等，**未实现** |
| 逐股流通股本 | 基线数据见 [`docs/FUTURE_COMPANY.md`](docs/FUTURE_COMPANY.md) §11；代码仍每只 `100,000` 股，**未实现** |
| 规范化历史数据与数据规范化层 | `data/curated/` 已提交并可确定性重建，清单与生成脚本入库；原始下载仅本地、不入库 |
| 3D 地产地图 | 已实现；配色与重烘焙流程见 [`docs/MAP3D_RENDERING.md`](docs/MAP3D_RENDERING.md) |

完整的“实现了哪些 / 没实现哪些 / 不计划实现哪些”见 [`docs/README.md`](docs/README.md)。

## 运行与验证

需要 Node.js 20+。

```powershell
npm install
npm run dev           # Vite 开发服务（默认入口为多资产核）
npm run build         # 双入口静态构建
npm run preview       # 预览构建产物
npm run typecheck
npm test              # 新引擎与桥接 / 多资产测试
npm run test:legacy   # 归档旧原型测试
npm run data:curate   # 重新生成规范化数据与数据清单
```

- 测试数量以实际运行输出为准；旧归档测试当前为 93 项。
- 生成的数据、浏览器运行时和构建产物不要手改；重新生成后应保持工作树干净。
- 改代码至少跑 `typecheck`、`npm test`；改前端兼容层再跑 `npm run test:legacy`；改数据后跑 `npm run data:curate`；改地图资产按 [`docs/MAP3D_RENDERING.md`](docs/MAP3D_RENDERING.md) 重烘焙并检查。
- 阶段验证记录、各阶段当时的测试数与边界见 [`docs/ENGINE.md`](docs/ENGINE.md)；旧命令细节见 [`docs/archive/ENGINE_PHASE1.md`](docs/archive/ENGINE_PHASE1.md)。

## 大致代码位置

- 多资产核（唯一继续加经营玩法的地方）：`src/engine/multi`；浏览器公开入口由 `src/bridge/browser.ts` 暴露为 `window.EngineMulti`。
- 单资产 Phase 1 兼容核：`src/engine` 根层，只保留兼容、测试和 `?engine=v2` 预览。
- 浏览器运行时桥与多资产视图适配：`js/engineV2Mode.js`、`js/overviewMultiSource.js`、`src/bridge` 一带。
- 产品前端：`js/render.js`、`js/main.js`、`css/overview.css`、`index.html`。
- 3D 地产地图：`js/landMap3d.js`、`scripts/build-land-map-3d.mjs`、`img/map3d/*`。
- 独立联调台：`src/app`、`phase1.html`，仅开发工具，不是产品首页。
- 真实日本 Scenario 数据：`src/engine/multi/data`；规范化历史数据：`data/curated`；数据规范化脚本：`scripts/curate-data.mjs`。
- 文档：`docs/`；入口与编码约定：根目录本文件与 `AGENTS.md`。

## 设计边界速记

- 经营时钟只有月；日 K、分时、秒线只是展示投影，不参与成交、估值、追保。
- 金额用安全整数日元，数量用整数股 / 整块，利率用年化 bp；不使用 BigInt 或过度复式记账 / 事件溯源。
- 每个资产独立五池与冻结阶梯；拆单不能更便宜、不能重置冲击；趋势 / 价值池只在明确市场步边界刷新。
- 股票与土地各自共享抵押池，按当前游戏价即时重估；合同条款冻结、按合同还款；现金永不为负、不自动借新还息；强卖与普通卖出同一阶梯并逐步重评。
- 旧已确认 bug 不迁：追保不认现金、聚合还款改合同、续借丢加点 / 改所有合同、估值锁旧价、卖出热度口径不一致、存档信任字段等；完整清单见 [`docs/ENGINE.md`](docs/ENGINE.md) §4。
- 真实历史数据不直接替换机制：先冻结 Scenario；真实数据作为独立参考世界 / 展示层。
- 提交信息保留 Conventional Commits 类型前缀，标题与正文使用中文；按主题拆分提交。
- 现行规则看 [`docs/DESIGN.md`](docs/DESIGN.md) 与代码；未来方向见 [`docs/FUTURE_COMPANY.md`](docs/FUTURE_COMPANY.md)，在正式实施前不改变现行行为。

## 未决事项与需注意

- 未来公司经营方向（公司本位、开局形态、本公司股价机制、初始资产包、金融起步、开发规则等）多项待定，**未实现**；实施前需用户明确指令，详见 [`docs/FUTURE_COMPANY.md`](docs/FUTURE_COMPANY.md) §10。
- 自有公司股权是现行过渡规则并计划被替换，地产重估公示保留；新方向实现前不要提前删改现行代码、UI 或测试断言。
- 逐股流通股本基线已调研但未接入代码；代码仍是每只 `100,000` 股。
- 强平粒度、跨幕月结政策回合口径等风控打磨与自有股权 / 重估循环试玩校准尚属下一步候选；日 / 分时投影与视觉打磨后置。详见 [`docs/ENGINE.md`](docs/ENGINE.md) §8、§10。
- 文档未提交或提交状态以 `git status` 为准；本轮文档整理不包含提交。

## 关联文档与变更记录

- 中央索引：[`docs/README.md`](docs/README.md)；编码约定：[`AGENTS.md`](AGENTS.md)；数据说明：[`data/README.md`](data/README.md)。
- 2026-12-29：文档合并整理后同步根入口链接与状态口径：原多份 docs 文档合并为现行 5 份 + 归档 2 份（见 `docs/README.md` §6）。只改文档，未改代码、测试、场景数据或生成文件。
