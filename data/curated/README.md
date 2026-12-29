---
title: 规范化生成数据（data/curated）
doc_type: data
status: current
scope: data/curated 生成数据的性质、清单入口与重建约定
audience: [数据维护者, 维护者]
updated: 2026-12-29
---

# Generated canonical data（规范化生成数据）

## 定位与范围

本目录的实际 CSV 由 `npm run data:curate` 从本地 `res/` 生成，并全部提交到仓库，保证统一口径的数据和代码一起检出、可复现。

## 状态摘要

- **已实现（现行数据层）**：本目录是 `scripts/curate-data.mjs` 的规范化输出，已提交；原始 `res/` 只读、本地、被忽略。
- 生成文件清单、行数、SHA-256、日期范围和来源记录见 [`../manifest.json`](../manifest.json)；统一口径与质量注意事项见 [`../README.md`](../README.md)。

## 未决事项与已知边界

- 不要手改本目录生成文件；改 `scripts/curate-data.mjs` 后重跑 `npm run data:curate`。
- 复权 / 名义价口径、未做的清洗与数据边界见 [`../README.md`](../README.md)。

## 关联文档与变更记录

- 数据总说明：[`../README.md`](../README.md)；收件箱说明：[`../inbox/README.md`](../inbox/README.md)；文档索引：[`../../docs/README.md`](../../docs/README.md)。
- 2026-12-29：补 YAML front matter 与统一小节；正文语义未改，统一为 UTF-8/LF。
