---
title: 数据暂存收件箱（data/inbox）
doc_type: data
status: current
scope: data/inbox 的用途、忽略与晋级规则
audience: [数据维护者, 维护者]
updated: 2026-12-29
---

# 数据暂存收件箱

## 定位与范围

这里放**可能有用但尚未整理、口径不明、来源待确认**的文件。放在这里的文件：

- 不参与 `scripts/curate-data.mjs` 的解析；
- 不进入 `data/curated/`、`data/manifest.json` 或任何引擎 / UI 数据路径；
- 默认被 `.gitignore` 忽略，只有本说明受版本控制；整理定稿后迁入 `res/` 并生成到 `data/curated/` 提交。

## 状态摘要

- **现行收件箱约定**：只作待整理候选暂存，不自动消费，不当作正式输入。
- 可选做法：确定需要后，把原始文件归档到 `res/`（保持原样），在 `scripts/curate-data.mjs` 增加映射和校验，再重建 curated。若确认只是废弃资料，再由人工在不影响原始资料的前提下清理。
- 请勿把“已验证且参与规范化”的数据放在这里当正式输入；正式原始资料统一放 `res/`，正式规范化结果统一生成到 `data/curated/`。

## 未决事项与已知边界

- 本目录内容不被版本控制跟踪，无法凭仓库复现；是否需要某个候选、其来源与口径，由维护者人工确认后再决定晋级或清理。
- 与规范化数据相关的口径与限制见 [`../README.md`](../README.md)。

## 关联文档与变更记录

- 数据总说明：[`../README.md`](../README.md)；生成数据说明：[`../curated/README.md`](../curated/README.md)；文档索引：[`../../docs/README.md`](../../docs/README.md)。
- 2026-12-29：补 YAML front matter 与统一小节；正文语义未改，统一为 UTF-8/LF。
