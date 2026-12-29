---
title: 数据目录与统一口径
doc_type: data
status: current
scope: 原始下载 res/ → data/curated/ 的规范化数据边界、格式口径、数据盘点、已知边界与重建检查
audience: [数据维护者, 编码 agent, 维护者]
updated: 2026-12-29
---

# 数据目录与统一口径

## 定位与范围

本目录管理从 `res/` 下载资料到引擎可用数据的转换边界。**先定数据口径，再把数据送进引擎**；不再让各页面/脚本各自解析供应商 CSV。

## 状态摘要

- **已实现（现行数据层）**：`data/curated/` 规范化股票、宏观、商品数据与 `data/manifest.json`、`scripts/curate-data.mjs` 已提交；仅凭仓库即可读取统一口径数据。原始 `res/` 只读、本地、被忽略。
- **数据与机制分开**：规范化股票数据的复权 / 名义价口径未确认，不直接当作引擎历史名义价格，也不静默替换旧虚构 ID；真实日本 72 回合 Scenario 已作为冻结 Scenario 落地并默认启用（见 [`../docs/ENGINE.md`](../docs/ENGINE.md)）。
- 当前数据盘点为 2026-12-24 扫描结果；重新生成后以 manifest 与实际输出为准。

## 目录边界

| 目录 | 作用 | 是否入库 |
|---|---|---|
| `res/` | 用户下载的未处理原始资料，只读，不修改、不删除、不提交 | 否（`.gitignore`，本地保留） |
| `data/inbox/` | 可能有用但还没清洗/口径不明的文件暂存处；**不会自动被脚本消费** | 目录说明入库，内容忽略 |
| `data/curated/` | `scripts/curate-data.mjs` 生成的统一口径 CSV，可供后续引擎适配器读取 | 是（仓库复现所需） |
| `data/manifest.json` | 数据契约的机器可读清单：来源哈希、输出行数/哈希/日期范围、口径与质量注意事项 | 是 |
| `scripts/curate-data.mjs` | 唯一的数据规范化脚本；只读 `res/`，重建 `data/curated/` 与 `manifest.json` | 是 |

本仓库是非公开仓库：**`data/curated/` 的规范化数据和 `scripts/curate-data.mjs` 必须提交**，仅凭仓库即可读取统一口径数据；未处理的 `res/` 原材料留在本地，不提交。`data/manifest.json` 记录来源与输出哈希，便于核对提交数据与重新生成结果一致。

## 统一格式

- UTF-8 无 BOM、LF 换行、逗号分隔；首行是稳定的 ASCII `snake_case` 列名。
- 日期统一为 `YYYY-MM-DD`（即使源文件是 `1984-1-4` 或 `1974/9/24`）；月/季/年序列用该周期起始日。
- 数值去掉千分位逗号、`%`、`K/M/B` 等展示后缀，使用普通小数点数字；缺测为空字符串；不把“无报价”填成 0。
- 原始股票表的“交易量”如 `10.04M` 规范化为整数股（约 10,040,000）；源表本身是缩写，转换后仍是近似到源显示精度，不假装逐笔精确。
- 百分比统一写成百分点数值（`0.84` 表示 `0.84%`）；利率与收益率在 `unit` 中写清 `percent per annum`。**写引擎前必须显式做年化/月化换算，不能直接把数值当月率。**
- `close` 与 `adj_close` 是两列，原样保留源表“收盘/调整后收盘”；原始资料没有说明复权方法，不得把其中一列默认为历史名义成交价。百分比和成交量不参与复权。

## 当前数据盘点（2026-12-24 扫描）

`res/` 顶层共 **25 个文件**，全部在 `data/curated/source_inventory.csv` 有去向；`archive.zip` 的 3 个成员也在 `manifest.json` 有独立 SHA-256。

| 数据集 | 源文件 | 统一后 | 规模 | 覆盖 |
|---|---|---|---|---|
| 日本股票日线 | 15 个 `历史数据.csv`/中文名文件 | `equities/ohlcv_daily.csv`、`equities/assets.csv`、`equities/aliases.csv` | **14 只不重复股票 / 26,295 行** | 多数 1984-01-04..1991-12-30；三菱汽车 1988-12-05..1991-12-30；8058 截止 1991-12-24 |
| FRED 宏观 | 8 个 `*.csv` | `macro/series.csv`、`macro/observations.csv` | **8 序列 / 10,377 观测** | 各序列不同；NIKKEI225 到 1999-12-30，其他多为月度/季度/年度，详见 `macro/series.csv` |
| 日本财务省 JGB 日度收益率曲线 | `jgbcme_all.csv` | `macro/jgb_yield_curve_daily.csv` | **164,452 行** | 1974-09-24..2026-11-30；1Y..40Y 共 15 个期限；缺报省略 |
| 世界银行商品价格 | `archive.zip` → `prices_monthly.csv` | `commodities/prices_monthly.csv` | **50,587 行** | 1960-01..2026-11；单位按行保留 |
| 世界银行商品指数 | `archive.zip` → `indices_monthly.csv` | `commodities/indices_monthly.csv` | **803 行** | 1960-01..2026-11 |
| 世界银行商品目录/最新摘要 | `archive.zip` → `commodities.csv` | `commodities/catalog.csv` | **71 个商品** | 摘要含 2026 近期值，不能当月度历史价格使用 |

### 股票映射与注意

- 数字文件名视为主映射：`5401` 新日本制铁、`6752` 松下电器、`6758` 索尼、`7203` 丰田汽车、`7267` 本田技研、`7751` 佳能、`8001` 伊藤忠商事、`8031` 三井物产、`8058` 三菱商事、`8802` 三菱地所、`8830` 住友不动产。
- `三菱电机.csv` → `6503`、`三菱汽车.csv` → `7211`、`三菱重工.csv` → `7011`：文件名没有代码，按公司名与常见东证代码映射，`assets.csv` 的 `id_basis=inferred_from_company_name`，不是从文件内容验证得来。
- `三菱地产.csv` 与 `8802历史数据.csv` **SHA-256 完全相同**，是重复别名，不另算一只资产；`equities/aliases.csv` 记录此事。
- 旧游戏原型的 12 只 `S-001..S-012` 是虚构/混合标的，不等于这里的真实代码清单。迁移时不要把真实公司数据静默塞进旧 S-xxx 身份；应通过显式映射/新 Scenario 资产 ID 处理。
- 源表的 `beta/noise/wick` 并没有出现在这些历史 CSV 里，它们是原型配置，不是历史数据字段。

### 宏观与商品注意

- `macro/series.csv` 记录每个 FRED series_id 的标题、频率、单位和缺失行数；`macro/observations.csv` 只存非缺失值（长表：`date,series_id,value`）。
- FRED 的 `.` 缺失值（主要见 NIKKEI225）被跳过，原始行数不丢：`missing_rows` 记录差额。
- JGB 源表第一行是来源说明、第二行才是表头；输出为长表 `date,tenor_years,yield_pct`，原表 `-` 无报价不落行，不填 0。
- 世界银行商品的价格单位逐行不同（如 `$/mt`、`$/kg`），必须和 `commodity_id/unit` 一起读；`indices_monthly.csv` 的各分项是源表指数水平，源文件未注明基期，不在脚本里猜基期。
- `commodities/catalog.csv` 是带最新值/分位数的摘要快照；**引擎历史回测不得读取其 `latest_price` 等字段作为1985–1991价格**，应使用 `prices_monthly.csv` 对应月份。

## 游戏相关窗口与后续迁移

- 原型游戏覆盖 1985-01..1990-12。`manifest.json` 的 `analysis_window` 暂定 1984-01-01..1991-12-31，便于首月前一年热身与终局后一年对照；**curated 文件保留全量，不在这里截断**。后续引擎 Scenario/适配器在读取时按窗口切片并显式声明。
- 股票日线是真实历史数据参考，不会自动替换新引擎已确认的五池模型或 72 回合合成参考路径。要接入真实参考路径时，先生成离线 Scenario 快照并固定版本，再让引擎消费；不要让 UI 或实时下载决定成交价。
- 当前尚未做的清洗：未处理节假日差异/停牌规则、未确认供应商复权方法、未做月/周聚合、未对宏观频率做对齐、未把商品单位统一换算成同一货币。它们应在具体引擎适配需求明确后另加派生层，不要污染这层原始规范化数据。

## 重建与检查

```powershell
npm run data:curate
```

只读 `res/`，重写 `data/curated/` 与 `data/manifest.json`。脚本对日期、OHLC 边界、重复日期/重复别名、列数、归档成员做校验；不修改、不删除任何原始文件。`data/curated/source_inventory.csv` 可查每个原始文件的去向。若把新文件放进 `data/inbox/`，先人工/脚本检查，再决定是否成为正式来源或仅留参考；inbox 内容不会自动进入 curated。

## 未决事项与已知边界

- 规范化股票数据的复权 / 名义价口径未确认；不直接当作引擎历史名义价格或替换旧虚构 ID，需另建 Scenario / 引用层。
- 当前尚未做的清洗（见“游戏相关窗口与后续迁移”）：未处理节假日差异 / 停牌规则、未确认供应商复权方法、未做月 / 周聚合、未对宏观频率做对齐、未把商品单位统一换算成同一货币；应在具体引擎适配需求明确后另加派生层，不污染本层原始规范化数据。
- 商品目录 `commodities/catalog.csv` 是带最新值 / 分位数的摘要快照，不得当 1985–1991 历史价格；历史使用 `prices_monthly.csv` 对应月份。
- 原始 `res/` 不提交，干净 clone 无法直接重跑 `data:curate`，需先由维护者恢复原始资料；`data/inbox/` 不会自动消费。

## 关联文档与变更记录

- 中央索引：[`../docs/README.md`](../docs/README.md)；现行设计的数据口径：[`../docs/DESIGN.md`](../docs/DESIGN.md) §8；引擎与迁移台账：[`../docs/ENGINE.md`](../docs/ENGINE.md)；根入口：[`../README.md`](../README.md)。
- 生成数据说明：[`curated/README.md`](curated/README.md)；收件箱说明：[`inbox/README.md`](inbox/README.md)；机器可读清单：[`manifest.json`](manifest.json)。
- 2026-12-24：数据盘点扫描（本文“当前数据盘点”）。
- 2026-12-29：文档格式整理，补 front matter、定位与范围、状态摘要、未决事项与关联记录；链接同步到合并后的 docs。数据与生成脚本未改。
