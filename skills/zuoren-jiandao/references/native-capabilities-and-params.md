# 左人剪刀内置能力与精确参数手册

本文档汇总左人剪刀（ZuorenJiandao）纯软件层面的坐标系换算、内置纸纹背景、图文/特效/遮罩/摄像机属性、原生字幕、局部模糊、转场以及 **9 款内置科普动效套件** 的参数规范与实测防踩坑要点。

---

## 1. 画布坐标换算公式（`1920×1080`）

设元素目标像素位置对应的画布百分比为 `tx = px / 1920 * 100`，`ty = py / 1080 * 100`：

| `anchor` 取值 | 参考原点 | `transform.x` / `transform.y` 换算 |
| :--- | :--- | :--- |
| `"center"`（默认，图片/居中元素常用） | 画布中心 `(50%, 50%)` | `x = tx - 50`，`y = ty - 50` |
| `"top-left"`（左栏多行标题常用） | 安全区左上角 `(5%, 8.89%)`（即 `96px, 96px`） | `x = tx - 5.0`，`y = ty - 8.89` |
| `"middle-left"` | 左中参考点 `(5%, 50%)` | `x = tx - 5.0`，`y = ty - 50.0` |

- **矢量图形（`type: "shape"`）**：使用 **`0..1` 归一化画布坐标**（非百分比），即 `x1 = px / 1920`，`y1 = py / 1080`；矩形与拓扑连接器使用 `x/y/width/height`。
- **矢量图形类型（`shapeKind`）**：支持 `line`、`rect`、`arrow`，以及拓扑连接器 `converge-arrows`（多对一汇聚箭头）、`diverge-arrows`（一对多发散箭头）、`bracket-arrow`（括弧合并箭头）；拓扑连接器支持 `direction`（`"right" | "left" | "up" | "down"`）、`branchCount`（`2..6`）、`branchStyle`（`"curved" | "elbow"`），所有矢量图形均支持 `drawDurationSec`（沿路径生长动画时长）与 `drawStartSec`。
- **`shape` 的 `fillOpacity`**：为 **`0..100` 百分比整数**（传入 `1` 会变成仅 1% 不透明度的空心效果；实心填充请传 `100`）。

---

## 2. 内置纸纹底板（`type: "solid"`）

可通过 `paperPreset` 直接选用内置纹理背景（无需外部背景图），所有预设如下：

| `paperPreset` | 中文名称 | 默认主色调与装饰线 | 适用属性 |
| :--- | :--- | :--- | :--- |
| `"crimson-archive"` | 深红档案底 | `#7f1418 → #5e0a0e → #360507`，金线 `#d4af37` | `paperGrain`、`paperVignette`、`paperAccentLine` |
| `"warm-xuan"` | 暖黄宣纸底 | `#f4ecda → #eadec5 → #dbc8a8`，红线 `#a62121` | `paperGrain`、`paperVignette`、`paperAccentLine` |
| `"charcoal-dossier"` | 暗灰卷宗底 | `#2e2b29 → #1d1b1a → #111010`，金线 `#c7a454` | `paperGrain`、`paperVignette`、`paperAccentLine` |
| `"ink-blueprint"` | 靛青图纸底 | `#20354a → #152433 → #0c1620`，金线 `#d4af37` | `paperGrain`、`paperVignette`、`paperAccentLine` |
| `"custom"` | 自定义三段渐变纸纹 | 配 `paperCenterColor`、`paperMidColor`、`paperEdgeColor`、`paperLineColor` | 同上 |
| `"none"` | 纯色背景 | 仅按普通纯色渲染 | `color` |

---

## 3. 图片、文字、遮罩、摄像机与关键帧属性

### 3.1 图片美化与图层样式（`image` / 通用图层 `props`）
- **档案照片卡**：`archivalCard: true`、`archivalBw: 0..100`（**数值，不可传布尔值**）、`archivalBorder: "thin-paper" | "dark-line" | "none"`、`dropShadow` / `dropShadowBlur` / `dropShadowOpacity` / `dropShadowOffsetY`。
- **单边渐隐（半身立绘融合）**：`singleSideFade: 0..80`（渐隐占边长百分比，如 `28`）、`fadeSide: "top" | "bottom" | "left" | "right"`。
- **通用图层立体描边与投影**：`layerShadowEnabled` / `layerShadowColor` / `layerShadowOpacity` / `layerShadowBlur` / `layerShadowOffsetX` / `layerShadowOffsetY`；`layerOutlineEnabled`、`layerOutlineStyle: "solid" | "torn-paper"`、`layerOutlineColor`、`layerOutlineWidth`、`layerOutlineOpacity`；混合模式 `transform.blendMode`（`normal` / `multiply` / `screen` / `overlay` 等）。

### 3.2 任意遮罩与关键帧缓动
- **遮罩 `mask`**：支持 `"rectangle"`、`"ellipse"`、`"circle"`、`"polygon"`（`points`、`cornerRadius`）与 `"image"`（`maskSrc` / `maskAssetId` / `maskChannel`），配合 `feather` 与 `invert`，以及 `maskX` / `maskY` / `maskWidth` / `maskHeight` / `maskFeather` 关键帧动画。
- **关键帧缓动**：`expoOut`、`cubicOut`、`springOut`、`easeInOut`、`cubicIn`、`quartInOut` 或自定义贝塞尔数组 `[x1, y1, x2, y2]`。

### 3.3 文字与字体（`type: "text"`）
- **字体检索**：调用 `search_fonts` 查询本机与内置可用字体（如 `"Noto Serif SC"`、`"Noto Sans SC"`）。
- **文字样式与避坑**：
  - 支持 `shadowEnabled/Color/Opacity/Blur/OffsetX/OffsetY`、`backgroundColor`、`backgroundPaddingX/Y`、`backgroundRadius`、`accentBarPosition/Color/Width`。
  - `backgroundOpacity` 为 **`0..100` 百分比**（修改 `backgroundColor` 时可省略 `backgroundOpacity` 让其默认 100% 可见）。
  - **关键避坑**：`update_item_props` 若同时传入 `textStylePreset` 与自定义颜色，会先展开预设默认值。如需自定义底色，应先设预设再单独覆盖，或不传 `textStylePreset`。
  - 支持入场动画：`entrance: "baseline-up" | "stagger-up" | "word-stagger" | "highlighter"`，以及预设 `"highlighter-mark"`（配合 `highlightAnimated`、`highlightStartSec`、`highlightDurationSec`）。
  - 支持 **逐行基线红底杠自动贴合**：设置 `underlineMode: "per-line-baseline"`，自动按真实行框在每行文字正下方贴合绘制底杠（永不划穿字体），可调 `underlineColor`（默认 `#a62121`）、`underlineThickness`、`underlineOffsetPx`（默认 `5` px）、`underlineLineTimesSec`（每行依次向右划出时间戳）与 `underlineDurationSec`。

### 3.4 2.5D 虚拟摄像机（`type: "camera"`）
- 放置 `type: "camera"` 片段并指定 `cameraPreset`（`gallery-pan` / `slow-push` / `slow-pull` / `pan-left` / `pan-right` / `static`）与 `cameraScope`（`all-below` / `bound`）。
- 子图层通过 `transform.parentId` 绑定，并设置 `transform.parallax`（`0` 固定 HUD、`0.8` 远景、`1.0` 中景、`1.2` 前景）产生景深视差。

---

## 4. 原生字幕（`edit_captions`）、局部模糊与转场

### 4.1 原生字幕轨道（`C1`）
- 必须使用 `edit_captions` 操作原生字幕轨（默认 `captionTrackId: "C1"`），**严禁用 `type: "text"` 视频文字卡代替口播对白字幕**。
- 首次整轨导入 SRT 时，显式指定 `captionTrackId: "C1"` 与 `mode: "replace"`，再执行 `show_overlay`、`style`、`layout`，防止误建无样式 `C2` 轨。
- 后续微调文字或拆分字幕条优先使用 `cue_update` / `cue_add` / `cue_remove` 原地增量修改，避免整轨覆盖丢失用户在界面中调整过的样式。
- **字号换算陷阱**：`edit_captions(action="style")` 中 `sizePx` 为画布高度像素值；当传入 `fontSize > 2` 时，服务端会自动按像素值换算为等效比例（等价于 `sizePx`）防止字幕飞出画布。在 `1920×1080` 画布下，左人剪刀界面显示的 `12` 档字号实测对应 `sizePx: 65~66`（**严禁**误填成 `12`）。

### 4.2 局部高斯模糊 / 马赛克（`builtin:fx-local-gaussian-blur`）
尽量挂载在目标视频片段的 `effects` 中（`edit_item` 的 `adds` 或 `manage_effects`），方便随片段同步移动或替换：

```json
{
  "assetId": "builtin:fx-local-gaussian-blur",
  "overrides": {
    "center_x": 0.5,
    "center_y": 0.9,
    "width_ratio": 0.4,
    "height_ratio": 0.15,
    "strength": 100,
    "feather": 20
  }
}
```

### 4.3 内置转场（`builtin:tr-*`）
- **细线拉幕**：`builtin:tr-archival-line-wipe`
  - `direction` 仅支持 `"left"` / `"right"` / `"up"` / `"down"`（**禁止**写 `"left-to-right"`）。
  - 可配 `lineColor`（Hex）与 `lineWidthPx`。
- **宣纸墨渗**：`builtin:tr-ink-bleed`（可配 `originX`、`originY`）。
- **叠化**：`builtin:tr-cross-dissolve`（以及其他 `builtin:tr-*` 内置转场，可通过工具 Schema 或 `browse_library` 查询）。

---

## 5. 9 款内置参数化科普动效套件（`explainer-kits`）

通过 `edit_item` 添加 `type: "motion-graphic"`、`assetId: "library:motion-graphic:<组件ID>"`，并用 `update_item_props` 调整属性（居中缩放放置时传入 `posY: 50` 即可精确对齐到 `transform.x/y` 指定中心点）：

| 组件名称 | `assetId` 中的组件 ID | 核心可调参数 |
| :--- | :--- | :--- |
| **重点扫描锁定框** | `zuoren-explainer-scan-focus` | `boxX`, `boxY`, `boxW`, `boxH`（百分比）, `leaderDirection`（`right`/`down`/`left`/`up`）, `leaderLength`, `endX`, `endY`（`0..100%` 可选折线终点，`-1` 按方向自动）, `lockStartSec`, `lockEndSec`, `scanStartFrame`, `lockStartFrame`, `lockEndFrame`, `labelText`（传 `""` 自动隐藏底框仅保留引线+圆点）, `subText`, `themePreset`, `visualStyle`, `fontFamily`, `frameColor`, `accentColor`, `textColor`, `labelBgColor`, `labelBgOpacity` |
| **多步箭头流程图** | `zuoren-explainer-flow-steps` | `stepsText`（换行分隔，词前 `*` 为重点框）, `stepTimesSec`, `stepFrames`, `highlightSteps`, `direction`（`horizontal`/`vertical`）, `posY`, `cardScale`, `themePreset`, `visualStyle`, `fontFamily`, `boxBgColor`, `boxTextColor`, `boxBorderColor`, `accentBgColor`, `accentTextColor`, `arrowColor` |
| **数据滚动对比卡** | `zuoren-explainer-data-counter` | `metricName`, `startLabel`, `startValue`, `endLabel`, `endValue`, `unit`, `decimals`, `rollStartSec`, `rollEndSec`, `rollStartFrame`, `rollEndFrame`, `fontScale`（`0.8..1.8`）, `titleFontSize`, `footnote`, `themePreset`, `visualStyle`, `fontFamily`, `cardBgColor`, `cardBgOpacity`, `inkColor`, `accentColor` |
| **条形 / 柱状统计图** | `zuoren-explainer-bar-chart` | `chartTitle`, `orientation`（`horizontal`/`vertical`）, `itemsText`（每行 `"名称 \| 数值 \| 单位"`，行首 `*` 高亮）, `defaultUnit`, `highlightIndex`, `itemTimesSec`, `itemFrames`, `growDurationSec`, `maxValue`, `showGrid`, `showValueRoll`, `fontScale`（`0.8..1.8`）, `titleFontSize`, `footnote`, `themePreset`, `visualStyle`, `posY`, `cardScale`, `cardBgColor`, `cardBgOpacity`, `inkColor`, `accentColor`, `mutedColor` |
| **折线统计图** | `zuoren-explainer-line-chart` | `chartTitle`, `xLabels`（逗号分隔）, `seriesText`（每行 `"*系列 \| v1, v2, ..."`）, `unit`, `curveMode`（`linear`/`smooth`）, `drawStartSec`, `drawEndSec`, `drawStartFrame`, `drawEndFrame`, `highlightNodes`, `highlightTimesSec`, `highlightFrames`, `yMin`, `yMax`, `showNodeValues`, `fontScale`（`0.8..1.8`）, `titleFontSize`, `footnote`, `themePreset`, `visualStyle`, `posY`, `cardScale`, `cardBgColor`, `cardBgOpacity`, `inkColor`, `accentColor`, `mutedColor` |
| **扇形 / 圆环占比图** | `zuoren-explainer-pie-chart` | `chartTitle`, `layoutMode`（`dual`/`single`）, `chartStyle`（`donut`/`pie`）, `slicesText`（每行 `"*名称 \| 数值"`）, `leftTitle`, `compareSlicesText`, `rightTitle`, `compareBadge`, `dualAnimStyle`（`morph` 等）, `sweepStartSec`, `sweepEndSec`, `compareStartSec`, `compareEndSec`, `sweepStartFrame`, `sweepEndFrame`, `compareStartFrame`, `compareEndFrame`, `fontScale`（`0.8..1.8`）, `titleFontSize`, `footnote`, `themePreset`, `visualStyle`, `posY`, `cardScale`, `cardBgColor`, `cardBgOpacity`, `inkColor`, `accentColor`, `mutedColor` |
| **金句逐句点亮卡片** | `zuoren-explainer-quote-card` | `quoteLines`（换行分句，行首 `*` 高亮、`~` 划掉）, `lineTimesSec`, `lineFrames`, `highlightLines`, `strikeLines`, `sourceText`, `dimOpacity`, `fontSize`, `themePreset`, `visualStyle`, `fontFamily`, `cardBgColor`, `cardBgOpacity`, `inkColor`, `accentColor` |
| **动态划线批驳卡片** | `zuoren-explainer-strike-refute` | `claimText`, `correctionText`, `strikeStartSec`, `strikeDurationSec`, `strikeStartFrame`, `strikeDurationFrames`, `fontSize`, `themePreset`, `visualStyle`, `fontFamily`, `textColor`, `strikeColor`, `strikeThickness`, `cardBgColor`, `cardBgOpacity` |
| **档案对照表** | `zuoren-explainer-table` | `tableTitle`, `headersText`（`\|` 分隔，前缀 `*` 高亮整列）, `rowsText`（每行一条，`\|` 分隔列，支持 `\n` 格内换行，`*` 高亮整行或重点格）, `colWeights`, `rowTimesSec`, `rowFrames`, `rowAnimDurationSec`, `fontScale`（`0.7..1.8`）, `titleFontSize`, `footnote`, `themePreset`（`crimson-archive`/`warm-paper`/`blueprint-blue`/`dark-charcoal` 等）, `visualStyle`, `fontFamily`, `posY`, `cardScale`, `cardBgOpacity`, `cardBgColor`, `inkColor`, `accentColor` |
