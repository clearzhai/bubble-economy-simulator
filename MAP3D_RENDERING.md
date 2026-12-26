# 3D 地产地图：当前状态与重烘焙指南

> 范围：`js/landMap3d.js`、`scripts/build-land-map-3d.mjs`、`img/map3d/*`、`css/overview.css`、`src/engine/multi/data/realJapan60Land.ts`。
> 当前工作区没有 `res/` 原始地图数据，所以已完成的部分都是运行时改动；需要重烘焙的水面/植被/道路/低层住宅颜色留给有原始数据的人执行。

## 1. 已完成（无需重烘焙）

### 1.1 色彩空间 BUG

`js/landMap3d.js` 的 `makeFacetMaterial` 原先在 fragment shader 里直接输出 `gl_FragColor = vec4(col, 1.0);`。`THREE.Color` 会把 sRGB hex 转成线性值，自写 `ShaderMaterial` 不再转回 sRGB，导致地块、skyline、exact 实际显示比目标色更暗、更饱和。

已在该行后加入：

```glsl
#include <colorspace_fragment>
```

影响对象：96 个地块网格、skyline、exact。背景实例 shader 原本已有该 include，未改。

### 1.2 运行时颜色

已修改：

- `js/landMap3d.js` 的 `PARCEL_PALETTES`：6 组状态全部重填。屋顶目标色与 CSS 图例/浮标一致：可购买 `#e2a93b`、选中 `#ffdf6b`、已持有 `#2ebd85`；墙面按约 0.87 / 0.76 / 0.61 逐级压暗。完整值见该文件。
- `js/landMap3d.js` 的 `greyFacetMat`：旧 `['#c9d0d8', '#95a0ad', '#788592', '#5f6a76']` → 新 `['#96a4b2', '#7a8896', '#6b7885', '#596571']`。
- `js/landMap3d.js` 的底板：`0x0f151e` → `0x111922`。
- `css/overview.css` 的 `.map-pin-callout.is-selected` 边框和箭头：`#ffe066` → `#ffdf6b`。图例 `.swatch.is-avail/.is-owned/.is-sel` 原本就是 `#e2a93b/#2ebd85/#ffdf6b`，未改。
- 清屏/背景保持 `#0b0e11`，未改。

验证状态：`node --check js/landMap3d.js` 通过；未做浏览器截图验收；本次没有运行 `map:bake`。

## 2. 待执行：重新烘焙地图

### 2.1 准备原始数据

当前工作区缺少以下被 `.gitignore` 忽略的目录，需要从备份/原始下载恢复：

```text
res/地图/region_0..N/{buildings,roads,railways,water,landuse}_N.geojson
res/地图预览/instanced/shape-analysis/turn-signatures-full.json
res/地图预览/instanced/shape-analysis/sample.json
res/地图预览/instanced/shape-analysis/quad-archetype-samples.json
```

还需要已安装 `node_modules`。`res/` 不要提交到 Git。原始数据必须与当前资产版本匹配；只改颜色时，重烘焙后 `meta.counts` 应与当前值一致（当前为 96 地块、2,385,914 个背景实例）。

### 2.2 修改 `scripts/build-land-map-3d.mjs`

只需要改这个脚本里的烘焙色；不要手改 `img/map3d/*.js`。

#### 水面 / 岸线（`buildVectorBase`，约 L266–L446）

| 项目 | 当前值 | 目标值 |
|---|---|---|
| 海面 | `#123652` | `#0b2b3b` |
| 填海地 / 人工岛 | `#0f151e` | `#111922` |
| 内陆水域（水面多边形） | `#17486a` | `#123f50` |
| 水线（河流/运河） | `#2a7199` | `#2e6c80` |
| 海岸线描边 | `#3b82a6` | `#2e6c80` |

#### 植被 / 绿地（同一函数，约 L327–L401）

| 项目 | 当前值 | 目标值 |
|---|---|---|
| 公园 / 花园 / 保护区 | `#224a38` | `#2c664c` |
| 森林 / 林地 / 灌丛 | `#1c3c2d` | `#214c39` |
| 草地（自然草地 / landuse 草地） | `#27503a` / `#254a37` | `#387356` / `#356e52` |
| 高尔夫球场 | `#264d39` | `#2f6a4f` |
| 其他运动绿地 | `#2f5942` | `#33705a` |
| 农田 | `#2e452d` | `#3a5a3a` |
| 湿地 / 沙岸 | `#263f3c` | `#2f5a4f` |
| 墓地 | `#223b35` | `#2c4a42` |
| 机场用地 `aerodrome` | `#1c332c` | `#214c39` |

机场跑道/停机坪、港区/工业硬地等中性硬地未单独列表，可保持现值或按同样冷灰方向微调，不影响主要图底关系。

#### 道路（同一函数，约 L450–L466）

保留现有 10 个等级的线宽和 renderOrder，只改 `colors`；从高等级到低等级逐级变暗，link 比所属等级略暗：

| OSM highway | 当前值 | 目标值 |
|---|---|---|
| motorway | `#7d8c9d` | `#9fadbb` |
| motorway_link | `#6f7f90` | `#92a1b0` |
| trunk | `#728293` | `#94a2b1` |
| trunk_link | `#68798a` | `#8896a6` |
| primary | `#607283` | `#8897a7` |
| primary_link | `#566879` | `#7d8c9c` |
| secondary | `#4d5f70` | `#7b8a9a` |
| secondary_link | `#485a6b` | `#728191` |
| tertiary | `#3d4d5d` | `#6d7c8b` |
| tertiary_link | `#394958` | `#63717f` |

#### 铁路（约 L467–L483）

**保持现状，不要改色。** 当前值：

```text
rail #c08a55
subway #ad7d58
light_rail / monorail / tram #bd8a5e
```

铁路连接所有可购买商业区，保留现在的橘黄色更容易识别。

#### 低层住宅原型色（`const palettes`，约 L631–L636）

用下面的 4 套替换现有 `palettes`。屋顶改为中亮冷/中性/暖灰，墙面比屋顶暗一档并保留四向差异：

```js
const palettes = [
  { px: rgb('#818a94'), nx: rgb('#919ca7'), pz: rgb('#89939d'), nz: rgb('#747d85'), roof: rgb('#a1adb9') },
  { px: rgb('#84837e'), nx: rgb('#95948e'), pz: rgb('#8c8b86'), nz: rgb('#777672'), roof: rgb('#a5a49e') },
  { px: rgb('#76828e'), nx: rgb('#8493a0'), pz: rgb('#7d8b97'), nz: rgb('#6a7580'), roof: rgb('#93a3b2') },
  { px: rgb('#8e8271'), nx: rgb('#a0937f'), pz: rgb('#978b78'), nz: rgb('#807566'), roof: rgb('#b2a38d') },
];
```

#### 背景实例的 8 个 tint（`const tints`，约 L929）

替换为偏暗、轻微的冷暖/明度变化（整体约 0.88–1.0）：

```js
const tints = [[1, 1, 1], [0.94, 0.96, 0.98], [0.98, 0.95, 0.91], [0.92, 0.96, 0.93], [0.88, 0.90, 0.94], [0.96, 0.91, 0.87], [0.9, 0.9, 0.88], [0.95, 0.93, 0.97]].map((t) => t.map((v) => Math.round(v * 255)));
```

### 2.3 重烘焙

```bash
npm run map:bake
```

脚本会重写：

```text
img/map3d/v10-core.js
img/map3d/v10-vector.js
img/map3d/v10-instances.js
```

只改颜色时不需要 `npm run map:three-bundle`，也不需要 `npm run build:runtime`。生成文件不要手工编辑。

### 2.4 检查与提交

```bash
git status --short
git diff --stat -- scripts/build-land-map-3d.mjs img/map3d
```

确认只改了脚本和 `img/map3d` 生成文件；如果 `meta.counts` / 实例数 / 地块数变化，说明原始数据版本不一致，先不要提交。

浏览器强制刷新后检查：

- `window.__LAND_MAP_3D_READY__ === true`，没有 `window.__LAND_MAP_3D_ERROR__`。
- `Game.landMap3d.getStats()` 的 chunk 数和三角形数合理，没有明显性能回退。
- 水面更深、植被更亮、道路网比屋顶更亮且等级清楚；铁路仍是橘黄色；低层住宅屋顶不再接近纯白；可购买地块橙色仍清晰；6 个机位（丸之内、西新宿、东京湾、城西、横滨、全图）正常。

提交信息用 Conventional Commits 中文标题，例如：

```text
chore(map): 调整地图烘焙配色并重新烘焙资产
```
