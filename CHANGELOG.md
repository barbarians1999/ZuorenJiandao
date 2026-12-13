# Changelog / 更新日志

All notable changes to ZuorenJiandao are documented here.  
左人剪刀（ZuorenJiandao）的重要变更记录在此。

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and releases use [Semantic Versioning](https://semver.org/).  
格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循[语义化版本](https://semver.org/lang/zh-CN/)。

## [0.7.4] - 2026-12-13

### 长片导出稳定性与防丢帧修复
- **音频末尾微差防裁帧修复（`remotion/overlay-hybrid.mjs`、`remotion/overlay-hybrid.verify.mjs`）**：
  - 在 `renderAudioTrack` 分段、批次与混音滤波链以及最终封装阶段补齐 `apad` + 精确样本长度裁剪，并移除最终封装时的 `-shortest` 参数（对齐直导硬编通道），彻底解决音频比时间线短几毫秒（如 0.003s）时最终 MP4 被裁掉最后一帧（`76223 -> 76222`）导致整片导出失败的问题；新增短音频容差不丢帧回归测试。
- **超长工程大量贴图防 GPU 通道耗尽（`remotion/render.mjs`）**：
  - `renderOverlayPlates` 对超过 400 张的贴图自动分批轮换浏览器实例（`OVERLAY_PLATE_BROWSER_BATCH = 400`），防止长片一次连续渲染上千张字幕/图表 PNG 时触发 Chromium ANGLE `SharedImageManager::ProduceSkia` 异常或卡死。
- **自动码率磁盘预算修正与 AMD 硬件并发限流（`remotion/overlay-hybrid.mjs`）**：
  - 新增 `parseBitrateBps`，修复 `videoBitrate` 为默认未指定或字符串格式时回落到 30Mbps 导致启动前磁盘空间预算虚高（如 42 分钟 1080p 误报需要 20GB+）的问题；
  - 对 `h264_amf` 硬件混合编码并发路数上限收敛至 2 路，避免空闲内存充裕时 4 路并发导致 AMD D3D11VA/AMF 通道争抢降速；跳过对确定性终帧数不匹配及致命系统错误的无效 1 路重跑。
- **动画与文本退场方向文案明确化（`src/editor/clipAnimation.ts`、`src/editor/textStyles.ts`）**：
  - 明确标注各推入/滑入/甩入动画对应的具体退场方向。

## [0.7.3] - 2026-12-11

### 导出稳定性止损修复与兼容兜底完善
- **3 处静默丢效果防线（`shared/export-route-plan.mjs`、`remotion/overlay-hybrid.mjs`、`src/export/exportPreflight.verify.ts`）**：
  - 为全屏遮挡剔除补齐 2.5D 透视倾斜（`rotateX`/`rotateY`/`skewX`/`skewY`）保护，避免 2.5D 卡片误把底层当作完全不透明遮挡掉；
  - 图层阴影/外描边、`posterizeFps` 低帧率版画定格、滤镜关键帧与嵌套子序列外壳滤镜不再被静态快导或中性外壳拆分规则吞掉；
  - 修正胶片颗粒与暗角叠加滤镜顺序及 BT.709 色彩矩阵参数，避免亮色暖纸与叠加暗角产生色偏。
- **2 处显卡异常软件兜底与混合通道修复（`remotion/render.mjs`、`shared/export-route-plan.mjs`、`remotion/overlay-hybrid.mjs`、`remotion/overlay-hybrid.verify.mjs`）**：
  - 为 `renderClip` 与 `renderTimelineStills` 补充显卡渲染失败自动退回软件渲染（`swangle`）兜底与半截残片清理；
  - 修复短 `.wav` 音效触发局部兼容回退时 `eligible` 标记缺失与混音清单未剔除失效短音轨导致的崩溃，并修复兼容段精渲误向不支持 AMD AMF 的内置组件传参问题。
- **导出界面显卡加速文案如实对齐（`src/export/ExportDialogMain.tsx`、`src/export/ExportDialogTabs.tsx`）**：
  - 准确区分「最后阶段硬件压片编码」与「逐帧画面渲染」，不再误报显卡全链路加速。
- **预览回放、字幕、字体与交互细节打磨（`server/preview-proxy-manager.ts`、`src/agent/useExternalAgentBridge.ts`、`src/captions/CaptionPreviewEditor.tsx`、`src/fonts/FontPicker.tsx`、`src/shortcuts/useShortcutDispatcher.ts`）**：
  - 汇总 `v0.7.1` 以来的交互稳定性改进：视频播放失败时支持自动回退代理播放、外部桥接取消监听改为按需连接以避免长期占用浏览器并发连接池、画布内联字幕编辑框几何更紧凑贴合、字体选择器与预览样本一致性提升，以及收起的穿梭倍速下拉框直接透传回放快捷键。

## [0.7.2] - 2026-12-09

### 极速混合导出覆盖率与预检诊断升级
- **带胶片质感特效的嵌套子序列原生拆平导出（`shared/export-route-plan.mjs`、`remotion/overlay-hybrid.mjs`）**：
  - 支持在安全无遮挡条件下拆平挂载 `builtin:fx-film-grain`（16mm 胶片颗粒）与 `builtin:fx-archival-vignette`（档案胶片暗角）的章节子序列，将全屏胶片氛围层下沉至原生 FFmpeg 后处理合成（`noise` + `eq` 微闪 + `gbrp` 正片叠底暗角），消除整片退回逐帧慢渲的问题。
- **视频滤镜关键帧、档案照片卡片与常规 2D 虚拟镜头加速（`shared/export-route-plan.mjs`、`remotion/overlay-hybrid.mjs`）**：
  - 新增 `blur`、`brightness`、`contrast`、`saturate` 关键帧的 FFmpeg `sendcmd` 逐帧参数调度，呼吸对焦与明暗过渡无需退回浏览器慢渲；
  - 支持 `archivalCard`（黑白反差怀旧调色、纸边描边、0.92 倾斜缩放与柔和投影）及带旋转/位移动画的 `dropShadow` 原生高速合成；
  - 支持覆盖整段且无冲突的 2D 虚拟镜头（`cameraRig`，含 `expoOut`/`cubicIn`/`quartInOut` 缓动）自动合入原生透视缩放变换；
  - 静态纸墨/网点/暗角叠加层不再按逐帧动画重绘贴图；完整保留被拒绝工程的精细渲染区间明细并补齐 `virtual-camera`、`blend-mode`、`transform-3d`、`filter:*` 等中文预检提示（`remotion/render.mjs`、`src/export/exportDiagnostics.ts`）。

## [0.7.1] - 2026-12-09

### v0.7 动效、视觉质感与视听混合能力全面升级
- **2.5D 透视倾斜与斜切关键帧（`src/editor/clipTypes.ts`、`clipFade.ts`、`keyframeRegistry.ts`、`InspectorKeyframeControls.tsx`）**：
  - 为图层变换新增 `perspective`（`200..4000`，默认 `1000`）、`rotateX` / `rotateY`（`-75°..75°`）与 `skewX` / `skewY`（`-45°..45°`）并全程支持关键帧动画；常规 2D 图层保留零开销快速变换路径，直剪导出规划器自动识别并交由完整合成链路渲染。
- **滤镜关键帧动画与图层抽帧降频（`src/editor/posterizeTime.ts`、`keyframeReset.ts`、`TimelineClipWrapper.tsx`、`InspectorVisualControls.tsx`）**：
  - `brightness`、`contrast`、`saturate`、`blur` 正式支持关键帧平滑过渡及一键重置；
  - 新增 `posterizeFps`（`1..30` fps，含 `12 / 8 / 6` 常用预设），让图层内部动画呈现手工定格顿挫感的同时保持外层 2.5D 虚拟摄像机 30fps 丝滑推拉。
- **全视觉图层印刷与胶片质感特效（`src/gl/fx/*`、`src/editor/universalTextureFx.ts`、`LayerEffectsSurface.tsx`）**：
  - 升级 `builtin:fx-film-grain`（新增 `flicker` 微闪与 `warmth` 暖色偏移），新增 `builtin:fx-halftone-print`（报纸网点）、`builtin:fx-archival-vignette`（暗角焦黄）与 `builtin:fx-ink-roughen`（油墨毛边），除作用于视频/图片外还全量开放给文字、纯色纸纹、SVG、动态图形与嵌套复合片段。
- **矢量自由路径与第 10 套「历史路线地图」科普组件（`src/editor/vectorShapes.ts`、`src/library/explainerMapRouteTemplate.ts`、`TimelineGraphicLayers.tsx`）**：
  - 矢量图形新增 `shapeKind: "path"`（多点 Catmull-Rom 平滑曲线/折线、末端箭头、行进发光头点与生长时长）；新增 `zuoren-explainer-map-route` 参数化组件，支持底图叠加、经纬网格、多路线生长、站点标注与重点椭圆区域高亮。
- **轨道与片段级平滑侧链闪避（`src/editor/audioDucking.ts`、`TrackAudioControl.tsx`、`InspectorAudioControls.tsx`、`shared/timeline-media-schedule.mjs`、`remotion/overlay-hybrid.mjs`）**：
  - 支持在轨道或单个片段上设置 `duckByTrack`、`duckDb`（默认 `-10 dB`）、`duckAttackMs`（`120 ms`）与 `duckReleaseMs`（`350 ms`），结合词级时间戳在 `≥ 280 ms` 真实停顿处自然回升呼吸，导出混音链路与实时预览完全一致。

### 智能流畅预览代理与界面交互优化
- **智能流畅代理与缓存管理（`server/preview-proxy-config.ts`、`preview-proxy-manager.ts`、`PreviewCacheSettingsCard.tsx`、`PreviewSourceControls.tsx`、`qualityPolicy.ts`）**：
  - 默认切换为智能流畅代理模式（`720p` / `540p` 可选），支持播放时后台让路、顶部代理状态胶囊进度展示及暂停/恢复/重试；设置页新增预览缓存统计、容量上限/保留天数配置与一键清理。
- **桌面壳、工程列表与液态玻璃细节优化（`desktop/window-frame.ts`、`DashboardViews.tsx`、`src/skins.ts`、`src/glass/glassControls.ts`）**：
  - 统一 Windows 标题栏样式并调整顶部工具区布局，工程列表新增「刷新」按钮，收敛液态玻璃皮肤磨砂表现。

### 稳定性修复与 CLI / 技能同步
- **3 项底层 Bug 修复（`mcp-discovery.ts`、`desktop/main.ts`、`server/frame-grid.ts`、`LayerEffectsSurface.tsx`）**：
  - 防止副窗口或无头抽帧进程覆盖/删除存活主实例的 `~/.openchatcut/discovery.json`；
  - 用确定性多输入 `xstack` 重写拼图合成，修复多段拼接嵌套序列时 `zrjd frames --grid` 拼图变黑问题；
  - 重构 `LayerEffectsSurface` 分离后层描边与前层正文，修复嵌套复合片段内 `layerOutlineStyle: "torn-paper"` 图片在高画质渲染下隐身的问题。
- **工具目录与技能手册同步至 `0.7.1.0`**：更新 `edit_item` / `edit_track` / `manage_effects` 参数文档、生成工具目录并重新打包 `zrjd` CLI。

## [0.6.14] - 2026-12-08

### 应用内直连 GitHub 自动更新（macOS 免隔离原地替换 + Windows/Linux 升级）
- **新增无签名 GitHub Releases 自更新引擎（`desktop/github-updater.ts`、`desktop/github-updater.verify.ts`）**：
  - 直接检查并拉取 `barbarians1999/ZuorenJiandao` Releases 中的 `latest-arm64-mac.yml` / `latest-mac.yml` / `latest.yml` / `latest-x64-linux.yml`，在后台流式下载安装包并校验精确字节大小与 SHA-512 安全指纹；
  - 自动复用软件内配置的 `PROXY_URL` / 系统代理，支持同版本已校验缓存复用，并在发现运行于 macOS DMG 只读镜像或 AppTranslocation 隔离目录时提前拦截给出明确中文引导。
- **macOS 免「隐私与安全性」重复认证原地替换，打通全平台默认直连更新（`desktop/main.ts`、`desktop/update-ipc.ts`、`desktop/update-service.ts`、`server/plugins/project-release.ts`、`shared/desktop-update.ts`、`src/ui/upstreamUpdate.ts`、`src/ui/upstreamUpdateAction.ts`、`src/components/settings/SettingsDialog.tsx`）**：
  - macOS 应用内下载的 `.zip` 不带浏览器 `com.apple.quarantine` 隔离标签；下载后经 `/usr/bin/ditto` 解压并清理隔离属性，点击「重启并安装」后脱离进程带备份/回滚校验完成 `.app` 原地替换并重开新版；
  - Windows 与 Linux 分别拉起静默覆盖升级（受限时自动回退安装向导）与 AppImage 原地替换；设置页面与提示条展示中文失败详情，并提供「查看发布页」一键兜底入口。

### 安装包精简：不再内置技能包，仅保留 `zrjd` 命令行
- **移除随包分发的技能文件夹与设置页技能同步卡片（`config/electron-builder.config.mjs`、`desktop/packaged-runtime-dependencies.mjs`、`desktop/packaged-runtime-dependencies.verify.mjs`、`server/plugins/external-agent.ts`、`src/components/settings/McpGuide.tsx`）**：
  - 桌面安装包不再内置 `skills/zuoren-jiandao/`，仅保留 `zrjd` 命令行工具与 MCP 客户端接入；代码库继续保留 `skills/zuoren-jiandao/` 纯软件技术参考文档与 `npm run verify:agent-skill` 一致性校验，并同步更新 `server/external-agent/mcp-instructions.ts` 与 `AGENTS.md`。

## [0.6.13] - 2026-12-07

### 长视频导出稳定性与致命错误快速止损
- **macOS 升级后动态库软链自愈与致命错误快速止损（`desktop/remotion-binaries.ts`、`desktop/packaged-runtime.ts`、`remotion/direct-hardware.mjs`、`remotion/performance.mjs`、`remotion/render.mjs`）**：
  - macOS 每次启动与校验自动清理旧版本悬空 `.dylib` 软链并重新链接有效 `ffmpeg` 动态库，同时补充 `DYLD_FALLBACK_LIBRARY_PATH` 搜索路径兜底；
  - 将缺动态库（`dyld` / `Library not loaded`）、AAC 音轨封装失败、磁盘空间不足与命令缺失等系统/环境级报错明确归类为致命错误，杜绝导出末尾失败后误回退 SwiftShader 软件渲染从第 0 帧重跑。
- **渲染无头浏览器进程树强杀与临时帧目录自动清扫（`remotion/render-browser.mjs`、`remotion/render-temp-cleanup.mjs`、`remotion/render.mjs`、`server/plugins/export.ts`）**：
  - 为渲染无头浏览器增加 4 秒优雅关闭超时与 Windows `taskkill /T /F` / POSIX 进程组兜底强杀，并在空闲期自动清理遗留过期的 `react-motion-render*`、`remotion-v*-assets*` 与 `occ-export-qa-*` 临时目录。

### 快速混合导出效率升级与新版动效全覆盖
- **解锁高密度音量关键帧原生混音并拆分三段进度（`shared/export-route-plan.mjs`、`remotion/overlay-hybrid.mjs`）**：
  - 将硬件/混合导出的音量关键帧上限从 `24` 提升至 `4096`，并将非线性缓动采样为平衡二叉树 FFmpeg `volume` 表达式（树深 `<= 12`），消除百点以上关键帧导致的表达式过深或退回慢速链路问题；
  - 将混合导出后段进度拆分为「画面分段编码」「音轨提取与混音」「最终封装」三阶段实时上报，消除 86%–97% 区间长时间进度静止。
- **补齐新版图文动效识别与无头测量提速（`shared/export-route-plan.mjs`、`remotion/overlay-hybrid.mjs`、`src/editor/TimelineGraphicLayers.tsx`）**：
  - 将「逐行基线下划线（`per-line-baseline`）」与「矢量图形路径生长（`drawDurationSec`）」正式纳入混合导出动效帧窗口规划，且在无头导出环境下跳过不必要的双帧 `requestAnimationFrame` 空等。

### 外部 Agent (MCP) 会话防锁死、断点直连导出追踪与验收提速
- **会话列表防截断、孤立会话直接恢复与一键释放（`src/agent/external-tool-shape.ts`、`src/agent/external-bridge-runtime.ts`、`server/external-agent/edit-session-ownership.ts`、`server/plugins/external-agent.ts`、`src/agent/useExternalAgentBridge.ts`、`src/components/settings/McpGuide.tsx`）**：
  - `list_edit_sessions` 默认过滤终态并限制返回条数（默认 50 条、活跃会话优先）且自动裁剪过期历史；`recover_edit_session` 支持直接恢复无主孤立会话而无需前置列表查询；
  - 在「外部 Agent 接入 (MCP & CLI)」弹窗中实时展示挂起会话数量，并提供一键「强制释放挂起会话」按钮。
- **导出状态免会话服务端直查与抽检提速（`server/external-agent/server-export-tracker.ts`、`server/external-agent/mcp.ts`、`src/agent/external-tool-policy.ts`、`server/plugins/export-qa.ts`、`server/external-agent/broker.ts`）**：
  - `track_export` / `verify_export` 纳入免锁只读工具，`track_export` 支持直接在服务端读取 `generation-job-store`，避免前端刷新或断连时进度丢失；
  - `verify_export` 在执行 `blackdetect` / `freezedetect` 前将画面降采样至最大 320px 宽并限制 FFmpeg 并发线程（`-threads 4`），将检查超时上限放宽至 5 分钟，避免长视频全高清抽检占满 CPU 超时。

### 媒体导入真伪校验与本机桥接加固
- **真实文件头魔数校验、报错清洗与本机导入回环兜底（`server/image-compatibility.ts`、`desktop/directory-watch-import.ts`、`server/plugins/normalize-media.ts`、`src/media/upload.ts`、`remotion/render-contract.mjs`、`src/agent/tools/agent-path-import-tools.ts`）**：
  - 导入与规范化阶段读取真实魔数文件头，自动识别并转码伪装成 `.jpg` / `.png` 的 TIFF 或 CMYK 图片，防止无头渲染白屏或解码失败；
  - 清洗导出报错中误导用户的内部 `localhost:3000` 地址并给出中文排查提示；在本机浏览器访问模式下为 `import_assets` 补齐本地回环导入兜底通路。

## [0.6.12] - 2026-12-07

### 界面与无障碍体验升级（Apple HIG 审查落地）
- **全量 8 套皮肤对比度门禁升级与语义色分离（`src/skins.ts`、`src/theme.ts`、`src/components/dashboard/dashboard-ui.css`、`src/skins.verify.ts`）**：
  - 统一校准 4 套设计语言（液态玻璃、构成主义、Material、极简主义）日/夜 8 套皮肤的高亮、警示与金色色阶，确保文字与背景对比度全部达到 WCAG AA（≥ 4.5:1），新增 `onDanger` 语义色并将「构成主义」「极简主义」的高亮主色与删除危险色彻底分离；工程列表「确认删除」改为高反差实心警示按钮，并纳入自动化校验门禁。
- **外观模式新增「自动跟随系统」（`src/skins.ts`、`src/components/settings/SkinPicker.tsx`）**：
  - 主题切换弹窗的模式开关升级为「自动 / 夜间 / 日间」三段式，选「自动」后实时跟随 Windows / macOS 深浅色系统设置自动切换，切换皮肤家族时保持偏好不变。
- **高频按钮热区扩大与极小字号抬升（`src/components/timeline/timelineUtil.ts`、`src/components/timeline/TrackHead.tsx`、`src/components/DesktopWindowControls.tsx`、`src/index.css`、`src/editor/editor-ui-polish.css`、`src/audio/intelligence/music-analysis.css`、`src/components/inspector/InspectorVisualControls.css`）**：
  - 轨道头加宽至 `240px`，静音/独奏/隐藏/锁定/删轨及上下移层按钮热区扩大；预览进度条标记点与 macOS 窗口控制按钮热区扩大至 `20×20` 并支持窗口失焦自动变灰；全站消除 `9px` 极小字并抬升至 `10px` 以上，接通内置 `Geist` 字体并统一等宽数字字体变量。
- **液态玻璃质感精调、WebGL2 交互控件与顶栏精简（`src/glass/`、`src/skin-themes.css`、`src/liquidGlassEngine.ts`、`src/components/editorFeedback.css`、`src/components/ToolbarUtilities.tsx`、`src/components/TopBar.tsx`）**：
  - 新增 WebGL2 玻璃滑块/开关/分段胶囊与弹窗弹性展开；精调液态玻璃模糊与饱和度、抬高预览画面清透提示胶囊的暗色对比底、移除内容区（主页迁移横幅与属性内嵌卡片）毛玻璃并收敛高频弹跳动效；
  - 窄窗口下仅隐藏idle「已保存」，始终醒目保留「保存中…」与警示红「保存失败 + 重试保存」，并将顶栏快捷键方案按钮收成紧凑图标。

### 内置 `zrjd` 命令行工具、一键接入向导与 `zuoren-jiandao` 独立技能文档
- **新增 `zrjd` CLI 与一键安装命令行/技能能力（`cli/`、`server/external-agent/cli-install.ts`、`server/external-agent/skill-install.ts`、`src/components/settings/McpGuide.tsx`）**：
  - 支持批量媒体导入、批量计划执行、工程体检摘要（`project-inspect-audit.ts`）与拼图抽帧（`server/frame-grid.ts`），并在设置与外部接入向导中提供一键安装与状态检测。
- **外部 Agent 技能升级为独立 `skills/zuoren-jiandao/` 规范体系（`skills/zuoren-jiandao/`、`server/external-agent/external-skill.verify.mjs`、`server/external-agent/mcp.ts`）**：
  - 移除旧版 `skills/openchatcut/`，建立独立 `zuoren-jiandao` 技能文档、参数手册与自动化防漂移/隐私校验。

### 内置科普图表/表格模板与预览编辑增强
- **新增对比表格模板与科普图表/样式预设扩展（`src/library/explainerTableTemplate.ts`、`src/library/explainerTemplates.ts`、`src/library/explainerChartTemplates.ts`、`src/library/explainerStylePresets.ts`、`src/editor/textStyles.ts`、`src/editor/vectorShapes.ts`、`src/editor/TimelineGraphicLayers.tsx`）**：
  - 补齐原生对比表格模板，增强图表模板、矢量图形、文字样式与档案拼贴能力。
- **属性面板、时间轴与预览文本编辑增强（`src/components/inspector/InspectorContent.tsx`、`InspectorMediaControls.tsx`、`src/components/preview/PreviewWorkspace.tsx`、`previewTextEdit.ts`、`src/components/timeline/TimelineSpeedControl.tsx`、`TimelineTabs.tsx`、`TimelineToolbar.tsx`）**：
  - 增强属性面板控制项、变速/时间轴工具栏体验，支持预览区文本直接编辑与窄窗口响应式右侧抽屉收起/展开。

## [0.6.9] - 2026-12-04

### 多 Agent / 外部 MCP 自动化剪辑工作流全面升级
- **只读查看与抽帧免占编辑锁 + 会话内实时渲染（`src/agent/external-tool-shape.ts`、`src/agent/external-bridge-runtime.ts`、`src/agent/tools/captions-actions.ts`、`src/agent/tools/frames-tool.ts`、`server/external-agent/offline-frames-tools.ts`、`server/external-agent/edit-session-ownership.ts`、`server/external-agent/broker.ts`）**：
  - `read_timeline`、`read_captions`、`view_timeline_frames` 等只读工具免开启 `begin_edit_session` 即可读取已提交工程状态；传入活跃 `editSessionId` 调用 `view_timeline_frames` 时实时渲染草稿中未提交的字幕样式/布局与遮罩参数，并为空闲过久的空 `drafting` 会话增加自动提示与安全清理防锁死。
- **会话内保存版本/导入素材顺延 `baseRevision`（`src/agent/external-bridge-runtime.ts`、`server/external-agent/offline-runtime.ts`）**：
  - 活跃编辑会话中执行 `manage_versions(action="save")` 或 `import_assets` 后自动同步最新 `baseRevision`，消除版本号冲突导致后续编辑被踢出的问题。
- **多轨混合批量 `edit_item(adds)` 严格落轨（`src/agent/tools/edit-item-generic.ts`、`src/editor/storeCommands.ts`、`src/editor/storeCommandBuilder.ts`、`src/agent/tools/edit-item-commit.ts`、`server/external-agent/offline-edit-item.ts`）**：
  - 为显式指定 `trackId` 的批量条目透传 `strictTrack: true`，修复单次混合添加多种媒体及 `props`/`mask`/`parallax` 时高轨素材偶发串轨到 `V1` 拉长总时长的问题。
- **字幕样式读取与工程生命周期接口补齐（`src/agent/tools/captions-tools.ts`、`server/external-agent/mcp.ts`、`server/external-agent/projects.ts`、`server/external-agent/mcp-controls.ts`）**：
  - `read_captions` 完整透出每条字幕轨当前的 `style`、`styleOverride` 与 `layout`；新增 `rename_project` 与带活跃会话检查及 `expectedName` 核验的 `delete_project`。
- **跨工程序列一键拼装、时间轴摘要/筛选、参数容错、单步提交与离线增强（`src/editor/projectSequenceImport.ts`、`src/agent/tools/timeline-tools.ts`、`src/agent/tools/core-data-tools.ts`、`src/agent/tools/timeline-item-projection.ts`、`src/agent/tools/track-tools.ts`、`src/editor/imageStyling.ts`、`server/external-agent/offline-version-tools.ts`、`server/external-agent/mcp-binding.ts`）**：
  - 新增 `manage_timelines(action="import_from_project")` 支持多 Agent 分章并行剪辑后按复合片段拼回主工程并自动去重媒体资产、重排 ID；
  - `read_timeline` 新增画布/时长/轨道汇总、`mask` 字段透出以及 `summaryOnly` / 按轨道 / 按时间区间过滤；
  - 支持 `mask` 的 `shape`/`centerX`/`centerY` 别名、`image`/`video`/`gif`/`svg` 的视觉属性自动归位、`edit_track` 的 `add`/`rename` 与扁平参数、非高风险草稿修改 `autoCommit: true` 一步直达落盘，以及离线 `manage_versions` / `list_edit_sessions` 与 `target_project(..., readOnly: true)` 免锁只读挂载。

### 时间轴胶片缩略图、画布实时拖拽、局部模糊预览与播放流畅度优化
- **分块 LOD 胶片缩略图与波形恢复（`src/media/filmstripLayout.ts`、`src/media/filmstripSegments.ts`、`src/components/timeline/ClipMediaLayers.tsx`、`src/components/timeline/Timeline.tsx`、`server/plugins/media-preview.ts`、`server/plugins/media-preview-transforms.ts`、`server/preview-proxy.ts`）**：
  - 长视频胶片缩略图按视口缩放与可见区间分段按需加载、共享视频/音频条带缓存并修复长媒体波形恢复与多片段预览竞争。
- **预览画布实时变换与播放器轻量局部高斯模糊（`src/components/preview/liveTransformPreview.ts`、`src/editor/LiveItemTransformContext.ts`、`src/components/preview/PreviewTransformOverlay.tsx`、`src/editor/PlayerLocalBlurSurface.tsx`、`src/editor/TimelineMediaLayer.tsx`、`src/editor/TimelineComposition.tsx`）**：
  - 拖拽画面变换、蒙版与马赛克时直接驱动实时预览状态，避免高频改写工程文档引发掉帧；局部高斯模糊新增播放器轻量实时渲染表面。
- **时间轴交互节流与原生播放稳定保护（`src/media/nativePlaybackGuard.ts`、`src/components/timeline/useTimelinePointer.ts`、`src/components/timeline/useTimelineController.ts`、`src/components/PreviewPanel.tsx`、`src/editor/EditorWorkspaceView.tsx`）**：
  - 加固原生播放保护与指针拖动稳定性，减少复杂工程播放与缩放拖动卡顿。

## [0.6.8] - 2026-12-04

### 修复与界面打磨
- **修复时间轴字幕块左右边缘拉伸与接缝联动失效（`src/captions/useCaptionCueGestures.ts`、`src/captions/displayCueTrim.verify.ts`）**：
  - 修正语音识别极短（不足 1 帧）单字或拆分残留碎片导致 `projected.length !== spans.length` 整句拒批的问题，改为按实际音频可播放范围判定并正确计算首尾边界，恢复整条字幕轨的左右边缘拉伸与相邻字幕接缝联动（《衡水3》413 句字幕 100% 通过校验）。
- **液态玻璃主题紧邻视频块保留方圆形圆角（`src/skin-themes.css`、`src/components/timeline/timelineClipNarrowAlignment.verify.ts`）**：
  - 液态玻璃主题下紧邻视频片段的接触面保留圆角矩形外观并隐藏直切硬分隔线，同时完整保留构成主义与极简主义主题的直角拼接样式。

## [0.6.7] - 2026-12-03

### 隐私保护、流畅度与导出提速
- **导出默认清除元数据与隐私清理（`remotion/performance.mjs`、`remotion/direct-cut.mjs`、`remotion/overlay-hybrid.mjs`、`remotion/direct-hardware.mjs`、`server/plugins/export-runtime.ts`）**：
  - 所有视频/音频导出与转码链路默认附加 `-map_metadata -1 -map_chapters -1`，自动抹除源文件可能残留的拍摄设备、GPS 定位、作者、注释、章节等元数据，零额外耗时。
- **长工程首播提速与时间轴拖拽防“未响应”卡死（`src/media/playbackActivity.ts`、`src/media/previewMedia.ts`、`src/media/clipPreview.ts`、`src/media/nativePlaybackGuard.ts`、`server/preview-proxy.ts`、`server/plugins/media-preview.ts`、`src/components/timeline/timelineSeek.ts`、`src/components/timeline/usePlayheadPaint.ts`、`src/components/timeline/useTimelineController.ts`、`src/editor/EditorWorkspaceView.tsx`、`src/editor/RuntimeVideo.tsx`、`src/editor/TimelineComposition.tsx`、`src/components/PreviewPanel.tsx`、`src/components/preview/PreviewTransformOverlay.tsx`、`src/components/preview/PreviewMaskOverlay.tsx`、`src/components/preview/PreviewMosaicOverlay.tsx`、`src/captions/CaptionPreviewEditor.tsx`）**：
  - 后台预览代理将毫秒级媒体探测（`probe-v1.json` 落盘缓存）与耗时转码拆离，自动模式收敛为单路转码且仅覆盖播放头附近 8 个大片段，播放/拖拽期间自动暂停后台代理、波形与缩略图抢占资源；
  - 拖拽时间轴经过未加载/未转码片段时增加视频解码节流、异步释放视频解码器句柄（避免阻塞界面主线程）、屏蔽 `loadedmetadata` 抢回跳转并暂停非隐私滤镜与重绘叠加层，消除“未响应”假死。
- **静态白字字幕导出贴片去重提速与预估时间校准（`src/captions/renderStyles.ts`、`src/captions/overlaySpans.ts`、`remotion/overlay-hybrid.mjs`）**：
  - 统一规范化 `#fff`/`#ffffff`/`rgb()` 等颜色比对并补齐外框/阴影活跃判定，修复简洁白字等无逐字高亮模板在导出时被误判为卡拉 OK 而按每个字重复截 1080p 透明图的问题（20 分钟《衡水3》实测透明图由 4,696 张降至 717 张，减少约 85%，完整保留高清圆角描边画质）；同时修复播放期间同色词切换导致的无谓重绘；
  - 按硬件/软件编码真实耗时比例校准混合导出“透明贴片阶段”进度权重并在阶段切换时保持进度不归零，避免前期剩余时间预估大幅虚高。

## [0.6.6] - 2026-12-03

### 修复与播放性能优化
- **预览与导出文字/图层外描边质量分档与滤镜缓存（`src/editor/textStroke.ts`、`src/editor/textStrokeFilterElement.ts`、`src/editor/LayerEffectsSurface.tsx`、`src/editor/TimelineGraphicLayers.tsx`、`src/template-host.ts`、`src/captions/CaptionStyleMenu.tsx`、`src/captions/CaptionPreviewEditor.tsx`）**：
  - 实时预览自动切换为轻量圆角描边并缓存 SVG `<filter>` 定义，避免 30fps 逐帧重建滤镜 DOM；正式导出继续保留满精度多级圆形外扩 + 高斯抗锯齿。
- **字幕渲染整行描边提升与空闲帧零重绘（`src/captions/CaptionsLayer.tsx`、`src/captions/renderStyles.ts`）**：
  - 无底框且无逐字动效时将描边滤镜整体提升到整句容器一次完成（避免中文单字逐字重复滤镜），修复多轨字幕每帧重建 `preset` 导致缓存失效的问题，无高亮变化时零重绘。
- **连续同强度局部高斯模糊合并复用（`src/gl/fx/uniforms.ts`）**：
  - 同一片段上连续叠放且模糊强度一致的多个局部高斯模糊共享同一份水平/垂直模糊纹理（例如 3 层模糊由 12 轮 GPU Pass 降为 6 轮、重模糊由 6 次降为 2 次）。
- **预览代理按播放指针优先排队 & 虚拟镜头未启用零开销跳过（`src/media/previewMedia.ts`、`src/components/PreviewPanel.tsx`、`src/editor/virtualCamera.ts`、`src/editor/CameraRiggedSurface.tsx`）**：
  - 后台预览代理优先为播放指针处及后续临近大视频准备代理（并在暂停切点时动态重排未开始的队列），同时在工程未启用虚拟镜头与父子绑定时直接跳过 `useCurrentFrame()` 订阅与全轴扫描。
- **播放热路径性能预算门禁（`src/editor/playbackPerformanceBudget.verify.ts`、`scripts/verification-manifest.json`）**：
  - 新增自动化性能预算体检脚本并纳入逻辑校验清单，防止后续新功能引入播放回退。

## [0.6.5] - 2026-12-02

### 修复与体验优化
- **文字与图层外描边算法彻底升级及旧描边清零（`src/editor/textStroke.ts`、`src/editor/textStrokeFilterElement.ts`、`src/editor/TextStrokeFilterDefs.tsx`、`src/editor/LayerEffectsSurface.tsx`、`src/template-host.ts`、`src/captions/CaptionStyleMenu.tsx`、`assets/templates/social-shorts-templates.json`、`assets/templates/openchatcut-templates.json`）**：
  - 将文字及图层外描边由“方形膨胀 + 24 方向超椭圆叠影”全面升级为多级精确圆形外扩 + 边缘杂点预清理 + 各向同性高斯平滑抗锯齿算法，彻底消除中文字体在转角及平直边上的针状尖刺、粗描边空洞与台阶锯齿；
  - 新增无尖刺镂空描边模式（`hollow`），在模板沙箱中开放新描边能力，彻底替换 4 个内置动效模板（`ShortsKeywordPop`、`VibeEffectsOpener`、`FloatingQuestions`、`RetroDecodeStyleCard`）与字幕样式菜单预览中残余的 `WebkitTextStroke`。
- **工程存储读写、界面加载与预览代理性能优化（`server/storage/sqlite-store.ts`、`server/plugins/project-store.ts`、`server/project-store-http-routes.ts`、`server/project-store-transport.ts`、`server/external-agent/projects.ts`、`src/persist/sharedKv.ts`、`src/persist/versionStore.ts`、`src/persist/mediaBlobStore.ts`、`src/export/serverExportRecovery.ts`、`src/components/dashboard/useDashboardModel.ts`、`src/media/previewMedia.ts`、`src/media/useOfflineMedia.ts`、`src/audio/intelligence/store.ts`、`src/agent/external-edit-session.ts`、`src/captions/captionPages.ts`、`src/captions/resolve.ts`）**：
  - SQLite 存储启用预编译语句缓存与内存缓存/临时表优化，新增按前缀范围扫描（`entries-by-prefix`）与仅列键（`list-keys`）查询接口，避免工程列表、导出恢复、音乐分析与版本读取时全库反序列化无关大文档；
  - 首页工程封面渲染支持组件卸载中断，后台自动预览代理增加 2 路并发队列与 150ms 延迟启动让位于首屏视频与波形加载，并优化外部编辑会话规范哈希及字幕词覆盖索引复用。

## [0.6.4] - 2026-12-02

### 修复与稳定性升级
- **修复导出时本地已安装字体被绕过的问题（`src/agent/fontResolver.ts`、`src/fonts/googleFontCatalog.ts`、`server/plugins/export-local-fonts.ts`、`server/plugins/export-submission.ts`）**：
  - 修正自 `v0.5.9` 起在线字体目录检查排在本机/已导入字体之前的优先级问题，使用全部中英文别名优先匹配工程、已导入字库与系统已安装字体；
  - 新增导出受理前自动本地字体绑定（不改动原工程文件），让老工程中使用 `思源宋体` / `Noto Serif SC` 等已在电脑存在的字体自动改走本地文件、零联网出片。
- **在线字体按字按字重裁剪分片与本机磁盘预缓存（`shared/google-font-shards.mjs`、`src/fonts/projectFonts.ts`、`src/fonts/googleFonts.ts`、`remotion/google-font-cache.mjs`、`remotion/Root.tsx`、`remotion/render.mjs`、`assets/fonts/google-font-info.json`）**：
  - 改为按工程实际使用的字重与汉字对应分片精确加载，并限制为最多 6 路并发与 3 次退避重试，避免一次并发请求数百个生僻字分片导致 `NetworkError`；
  - 后台服务导出前将缺少的在线字体分片预先下载并持久化缓存至 `~/.openchatcut/google-fonts-cache`，让多标签页渲染直接从本机高速读取，再次导出即使离线也能毫秒级命中缓存。
- **修复贴图渲染并发过多、非显卡错误无效重试与网络报错中文提示（`remotion/render.mjs`、`server/plugins/export-rendering.ts`）**：
  - 将贴图渲染并发标签数收紧为不超过实际贴图数，避免少数章节标题却同时开十余个浏览器页签；
  - 遇到网络、字体、缺失素材或模板编译错误时不再误切 CPU `swangle` 重复重试 30 秒，并将 `NetworkError` 翻译为清晰中文提示。

## [0.6.3] - 2026-12-02

### 新增与体验优化
- **科普动效组件默认字号与尺寸放大（`src/library/explainerTemplates.ts`、`src/library/explainerChartTemplates.ts`、`src/components/preview/previewTransform.ts`）**：
  - 全面放大 8 款内置科普动效组件（扫光聚焦、步骤流、数据滚动、名言引证、反驳划线及柱状图、折线图、饼图）的默认卡片宽度（1440～1520px）、标题/正文字号、描边与箭头粗细，并为三款图表设置默认 `1.32×` 基准缩放比例，确保 1080p 与手机端预览清晰易读。
- **科普组件多配色主题、多版式风格、字体切换与多选批量换肤（`src/library/explainerStylePresets.ts`、`src/library/explainerTemplates.ts`、`src/library/explainerChartTemplates.ts`、`src/components/inspector/InspectorContent.tsx`）**：
  - 8 款科普组件全部新增 10 套配色主题（含自定义颜色模式）、5 套结构差异化版式风格（经典档案卡片、现代极简编辑、科技荧光终端、报纸社论排版、玻璃拟态浮层）与直显主面板的字体选择器；
  - 在时间线同时框选 2 个及以上同类或不同类科普组件时，属性面板新增「批量切换科普风格」一键同步全片视觉风格。
- **外部 MCP 全权限开放与完整工程生命周期管理（`server/external-agent/projects.ts`、`server/external-agent/mcp-controls.ts`、`server/external-agent/mcp.ts`、`server/external-agent/mcp-binding.ts`、`server/external-agent/mcp-instructions.ts`、`server/external-agent/offline-runtime.ts`、`server/external-agent/offline-tools.ts`、`server/external-agent/offline-media-tools.ts`、`server/external-agent/offline-executor.ts`、`src/agent/external-auto-approve.ts`、`src/agent/external-tool-policy.ts`、`src/agent/tools/project-tools.ts`、`assets/agent/openchatcut-tool-schemas.json`）**：
  - 控制面新增 `delete_project`（支持软删除与 `permanent: true` 彻底删除）、`restore_project`、`duplicate_project`、`rename_project`，并同步为前端工具 `delete_project` 补齐彻底删除支持；
  - 解除同会话多工程锁定，允许已绑定工程时直接 `create_project`、`target_project` 自动解绑切换工程，以及对任意显式 `projectId` 调用 `get_editor_url`；
  - 桌面/浏览器环境外部 MCP 改动默认开启自动批准（`autoApprove: true`），离线 `begin_edit_session` 省略 `approvalMode` 时默认走 `auto`；
  - 离线直写工具面新增 `apply_layout`、`manage_link_group`、`probe_media` 与 `export_jianying_draft`。

## [0.6.2] - 2026-12-01

### 修复与体验优化
- **竖屏素材导入宽高与画布回退修复（`src/editor/mediaContentIdentity.ts`、`shared/media-probe.ts`、`src/editor/visualFrameGeometry.ts`、`src/components/preview/previewTransform.ts`、`src/editor/TimelineMediaLayer.tsx`、`src/editor/TimelineComposition.tsx`）**：
  - 修复重复导入相同文件触发字节去重归并时，漏掉将素材库已解析的真实宽高回填到时间线占位片段的问题，避免初次读取失败的手机录屏（HEVC）或图片（HEIC）一直停留在 `16:9` 占位框导致上下被裁；
  - 为 `parseProbe` 补齐视频流 `rotation` / `tags.rotate` / `side_data_list` 显示矩阵旋转角度解析，对 `±90°` 与 `270°` 竖屏视频自动对调显示宽高，统一通过链接或工具导入时的竖屏比例识别；
  - 在画布渲染与预览选框中补齐素材库尺寸回退（`resolveVisualSourceDimensions`），当片段自身缺失宽高时自动回读关联素材库真实尺寸，未知尺寸在留边模式下保持 `contain` 不被横向拉伸或特效裁切。
- **时间轴顶部栏防挤出遮挡修复（`src/components/timeline/TimelineTabs.tsx`、`src/editor/editor-ui-polish.css`）**：
  - 移除草稿标签栏外层会撑爆宽度的 `flex-shrink: 0` 并改为自适应收缩（`flex: 1 1 0; min-width: 0`），支持鼠标滚轮横向滚动与当前草稿自动滚入视野，超长草稿名自动省略并保留悬浮完整名称提示，彻底避免右侧时间码、缩放滑块、画幅比例/适配按钮（`16:9 · 留边/裁切`）与字幕开关被顶出屏幕右侧。
- **五项通用视觉与自动化能力升级（`src/editor/clipMask.ts`、`src/editor/layerStyling.ts`、`src/editor/keyframes.ts`、`src/editor/textStyles.ts`、`src/editor/virtualCamera.ts`、`server/headless-frame-export.ts`、`desktop/headless-cli.ts`）**：
  - **任意形状与图像遮罩**：新增圆角矩形、正圆、自由多边形/斜切窗（3～16 顶点画布拖拽与圆角）及黑白/透明图遮罩（`luminance` / `alpha` 与撕纸/复古电视窗等预设），全形状支持羽化、反选与遮罩关键帧动画；
  - **通用立体阴影、外描边与图层混合模式**：所有视觉图层支持投影、平滑相纸白边 / SVG 撕纸毛边外描边及 12 种 `mixBlendMode` 混合模式；
  - **顺滑关键帧变速曲线与文字遮罩入场**：内置 `expoOut`、`cubicIn`、`quartInOut`、`springOut` 及自定义贝塞尔曲线；文字新增底线裁切滑出（`baseline-up`）、逐字错峰（`stagger-up` / `word-stagger`）及荧光条横扫（`highlighter` / `highlighter-mark`）；
  - **多图层父子联动与 2.5D 景深视差**：新增虚拟镜头容器与任意图层 `parentId` / `parallax` 视差联动，打通画布预览框几何与混合导出流水线；
  - **免开窗口后台静默抽帧质检**：支持 `npm run render:frames`、桌面端 `--render-frames` / `--background`、`POST /api/projects/render-frames` 与 MCP 增强抽帧导出全分辨率无损 PNG/JPG 及拼版。
- **液态玻璃光学引擎与版本更新提示优化（`src/liquidGlassEngine.ts`、`src/skin-themes.css`、`src/ui/UpstreamUpdateNotice.tsx`、`src/ui/UpstreamUpdateNoticeView.tsx`、`server/plugins/project-release.ts`）**：
  - 为“液态玻璃”皮肤新增基于 Snell 折射与高光边缘的光学表面引擎与样式精修；
  - 优化启动自动检查更新弹窗的标题分层、交互按钮与 GitHub 发行标签检测兜底逻辑。

## [0.6.1] - 2026-12-01

### 体验优化与修复
- **时间轴操作防跳动（`src/components/timeline/Timeline.tsx`、`src/editor/editor-ui-polish.css`、`src/index.css`）**：移除点击/长按片段时在轨道上方挤出并导致整个轨道区下移的「松手移动到……」占位状态栏；仅在拖入已锁定轨道或类型不匹配等受限操作时，在时间轴底部居中轻量悬浮提示，彻底消除轨道跳动。
- **时间轴逐帧缩放与平滑刻度（`src/components/timeline/timelineUtil.ts`、`src/components/timeline/TimelineRuler.tsx`、`src/components/timeline/TimelineToolbar.tsx`、`src/editor/timelineZoom.ts`）**：将最大放大倍数提升至单帧级别（`56×` / `67.2 px/帧`），高倍放大时标尺直接显示逐帧刻度与帧号标签（`MM:SS:FFf`），并将缩放滑块改为对数平滑映射，兼顾长工程全局浏览与单帧精修。
- **轨道高度可调与默认导入轨道选择（`src/components/timeline/TrackHead.tsx`、`src/components/timeline/TrackContextMenu.tsx`、`src/components/timeline/TrackLane.tsx`、`src/editor/timelineViewState.ts`、`src/editor/timelineTypes.ts`、`src/editor/storeCommandBuilder.ts`、`src/media/useEditorMediaIngest.ts`、`src/audio/soundPlacement.ts`）**：
  - 轨道头下边缘支持上下拖拽单独调整每条轨道高度（双击下边缘恢复默认并按工程时间线自动持久化保存），轨道右键菜单同步提供「紧凑 / 默认 / 加高」快捷预设，跨轨拖拽预览自动适配不等高轨道；
  - 轨道头与右键菜单支持将视频、音频、字幕轨设为「默认导入轨道」，素材库双击、点击加号及外部拖入素材均优先落到指定轨道，并在轨道锁定或删除时安全回退清理。
- **后台语音转文字状态明晰与可取消（`src/transcript/transcribe-jobs.ts`、`src/media/useEditorMediaIngest.ts`、`src/media/MediaPoolCard.tsx`、`src/index.css`）**：将素材卡片中央遮挡预览的转圈移至右上角并标注清晰的「转写中」标签，支持点击直接取消当前后台识别，并在悬浮提示中说明后台转写不影响剪辑及可在「设置 → 常规 → 导入后自动转写」关闭。
- **竖屏素材缩略图保比例显示（`src/index.css`、`server/plugins/media-preview-transforms.ts`）**：素材库卡片预览改为完整比例缩放（`object-fit: contain`），不再默认将竖屏录屏裁成横屏；同步修正服务端生成轨道缩略图条探测阶段对旋转标记竖屏视频的显示宽高计算。

## [0.6.0] - 2026-11-28

### 核心升级：通用快速导出通道与全链路 GPU 加速
- **通用快速导出通道重构（`shared/export-route-plan.mjs`、`src/editor/overlayMotionProbe.ts`、`src/template-host.ts`、`remotion/Root.tsx`、`remotion/render.mjs`）**：
  - 移除“无普通视频底片且含局部兼容区间时整片退回完整逐帧渲染”的限制，支持纯图文/档案拼贴/科普动效工程局部混合导出；
  - 导出规划阶段自动透明展开符合条件的嵌套复合片段（`sequence`），保留跨复合片段边界的特殊转场（如“平滑拉幕”）走局部精渲并复用同一个后台无头浏览器会话，不再每处转场重新冷启动；
  - 新增通用 VDOM 帧签名静态保持探测器，对所有内置科普动效与自定义 JSX 组件自动识别静止停留区间并合并复用单张透明贴图，仅对画面发生变化的帧逐帧绘制。
- **全软件显卡加速解锁与单段级自动回退（`remotion/render-browser.mjs`、`remotion/overlay-hybrid.mjs`、`remotion/performance.mjs`、`remotion/render.mjs`、`server/preview-proxy.ts`）**：
  - 解锁 Windows 下无头浏览器 `angle` 硬件画图、每分块最多 4 路 FFmpeg 显卡硬件解码（`-hwaccel`）与硬件压片全链路流水线；
  - 实现贴图批次与兼容转场单段级 `angle -> swangle` 回退、单分块硬解失败自动切回 CPU 解码，以及并发降载时保留已完成分块缓存，单点异常不丢整片进度；
  - 预览轻量副本生成（`server/preview-proxy.ts`）同步补齐硬件解码参数并放宽编码线程上限。
- **导出面板 3 档加速模式与诚实预检预警（`src/export/ExportDialogTabs.tsx`、`src/export/ExportDialogMain.tsx`、`src/export/exportPreflight.ts`、`src/export/exportDiagnostics.ts`、`server/plugins/export-plan.ts`、`server/plugins/export-rendering.ts`）**：
  - 新增「均衡加速（默认，目标约 50% 稳定显卡占用）/ 速度优先 / 兼容模式」三档持久化切换；
  - 顶部状态徽标不再在全片/大比例慢渲时误亮绿灯；当慢速精渲占比超过 30% 时提前亮起橙色慢速预警并列出明细，导出完成后的诊断明细同步展示「画图 / 硬解 / 压片」硬件分工。
- **字幕与标题文字外描边 SVG 滤镜精修（`src/captions/CaptionPreviewEditor.tsx`、`src/captions/CaptionsLayer.tsx`、`src/captions/renderStyles.ts`、`src/editor/TextStrokeFilterDefs.tsx`、`src/editor/textStroke.ts`）**：收紧外描边 SVG 滤镜渲染区域（`-35% / 170%`）避免超大离屏位图开销，同时修正描边与阴影滤镜串一致性校验。
- **长片档案拼贴与混合导出极速冲刺（`src/editor/paperBackgrounds.ts`、`src/editor/TimelineGraphicLayers.tsx`、`src/editor/TimelineComposition.tsx`、`src/fonts/googleFonts.ts`、`shared/export-route-plan.mjs`、`remotion/overlay-hybrid.mjs`、`remotion/render.mjs`、`remotion/performance.mjs`）**：
  - 将纸质底纹噪点由每帧全屏 CPU SVG `<feTurbulence>` 改为进程级预烘焙 128×128 灰度纹理图瓦片平铺（浏览器合成）；无头导出时仅挂载当前帧窗口内可见图层且关闭额外音频组件挂载，精简默认拉丁字体加载子集；
  - 新增静态可放行透明贴图自动转不透明 JPEG 并通过单路 `ffconcat` 直接压片编码，全长纯色/纸纹底板按视频与动图边界自动切段释放不透明区间；
  - 原生 FFmpeg 通道扩展接纳视频不透明度关键帧渐隐渐显及可见微弱投影；对做缓慢推拉平移动效（Ken-Burns）的档案照片/抠图改为“单帧原生贴图精灵 + FFmpeg `perspective` 亚像素平滑变换 + 淡入淡出”合成，免去成千上万帧整屏重拍。
- **全面系统性免重绘审查与四大渲染统一升级（`shared/export-route-plan.mjs`、`shared/export-route-plan.d.mts`、`remotion/overlay-hybrid.mjs`、`remotion/render.mjs`、`src/editor/TimelineClipWrapper.tsx`、`src/captions/CaptionsLayer.tsx`、`src/export/ExportDialogMain.tsx`）**：
  - **全画幅不透明遮挡剔除**：自顶向下累加纯色/纸纹全画幅不透明底板覆盖区间，被完全遮挡的下层视觉素材直接剔除，不再产生底层冗余截图与解码，同时保留被遮挡视频的原有音频轨（在 21 分钟真实工程上将底层垫片由 `1,687` 张降至 `46` 张）；
  - **统一原生精灵引擎**：由单一 `image` 扩展至 `image | svg | solid | text` 贴图，新增裁剪（`crop`）、标准局域聚焦缩放（`ZoomEffect` 全部 10 种波形与抽帧曲线）、文字锚点变换基准（`center` / `top-left` / `middle-left`）、≥15 动画帧成本阈值、`≥60` 帧静止高原自动切分并用 `spriteKey` 复用单张 PNG、纯透明度淡入淡出直通快速滤镜，并加入防夹层回退与防底层膨胀的定点数筛选；
  - **原生 FFmpeg GIF 贴纸与视频运镜关键帧**：循环/有限次数 GIF 贴纸直走 FFmpeg 原生流循环与末帧停格合成；视频片段的二维空间关键帧（平移/缩放/旋转）与合法 `ZoomEffect` 共用亚像素 `perspective` 变换通道，不再仅因运镜退回整段逐帧兼容模式；
  - **合成层缓存与重负载直白预警**：动态包装组件启用 `willChange: 'transform, opacity'` 提示、`WholeLineCaption` 静止预设 `memo` 复用、将 `fade-up`/`pop` 长字幕与持续动画 ≥10 秒的动态组件/文字纳入导出前大白话提示。

## [0.5.10] - 2026-11-28

### 修复与调整
- **移除临时导出结果 1 小时自动清理机制（`server/plugins/export.ts`、`server/plugins/export-runtime.ts`、`server/plugins/generation-job-store.ts`、`server/plugins/generation-job-lifecycle.ts`）**：取消服务端启动与每小时定时清理临时导出文件（`openchatcut-export-job-*`）的扫描任务，同时取消后台导出任务（`server-export`）的 1 小时自动过期与文件删除，避免导出结果超过 1 小时后失效；正常保存完成与手动取消导出时的清理逻辑完整保留。
- **Windows 受管暂存盘兼容 `G:` 与 `D:`（`scripts/test-artifacts.mjs`、`scripts/test-artifacts.verify.mjs`）**：默认优先使用 `G:` 盘并自动兼容 `D:` 盘（如 GitHub Actions Windows 构建环境），两者均不可用时显式报错且不静默回落到 C 盘。

## [0.5.9] - 2026-11-28

### 修复与体验优化
- **修复「已导入」字体只保留最新一个的问题并支持跨工程通用与批量导入（`desktop/font-library.ts`、`desktop/font-library-ipc.ts`、`shared/desktop-fonts.ts`、`desktop/preload.ts`、`src/fonts/fontPickerModel.ts`、`src/fonts/FontPicker.tsx`）**：
  - 点击「导入字体」选定字体后即刻持久化写入受管目录清单（`.imported-fonts.json`），新导入字体置顶、原有已导入字体全部保留并自动去重，无需先应用到片段才会留存；
  - 支持文件选择框一次多选批量导入 `.ttf` / `.otf` / `.ttc`（混入损坏文件时自动跳过并提示数量，不影响正常字体导入）；
  - 导入后的字体在所有新建和已有工程的「已导入」页签中均可直接看到，点击应用时自动将字体资源关联到当前工程，确保工程保存、重开与视频导出完整可用。
- **取消自动化接口字体白名单并支持系统/导入字体自动识别与绑定（`src/editor/textStyles.ts`、`desktop/font-sfnt.ts`、`src/fonts/fontLookup.ts`、`src/agent/fontResolver.ts`、`server/external-agent/server-font-resolver.ts`、`src/agent/tools/font-tools.ts`、`src/agent/tools/edit-item-tools.ts`、`src/agent/tools/core-tools.ts`、`src/agent/tools/captions-actions.ts`、`src/library/explainerTemplates.ts`、`src/library/explainerChartTemplates.ts`）**：
  - 彻底移除 `validateTextClipProps` 中写死的内置字体白名单校验，自动化接口（`edit_item`、`update_item_props`、`edit_captions` 等）支持任意合法 `fontFamily` 写入，不再拦截如「方正小标宋简体 / FZXiaoBiaoSong-B05S」等外部或系统字体；
  - 扩展 `desktop/font-sfnt.ts` 提取字体文件内的全语言家族名与 PostScript 别名（含简体中文 `0x0804`、繁体中文 `0x0404`、英文 `0x0409` 等），配合浏览器端与离线服务端字体解析器，自动匹配内置、工程、跨工程已导入及 Windows 系统字体并自动绑定 `fontAssetId`；未在本机检索到的字体名也会原样保留直写不阻断；
  - `search_fonts` 支持检索内置、工程、已导入与系统字体；8 款科普动效组件同步支持通过 `fontAssetId` 渲染对应字体，并更新工具文档与参数说明。

## [0.5.8] - 2026-11-28

### 新增能力：科普动效套件 3 款参数化数据统计图表
- **条形 / 柱状统计图（`zuoren-explainer-bar-chart`，`src/library/explainerChartTemplates.ts`）**：支持横向条形图与竖向柱状图一键切换；填入 2～6 组“名称 | 数值 | 单位（可选自定义显示文案）”按真实数值比例自动计算柱长/柱高，支持行首 `*` 或序号高亮强调、按口播秒数/帧号逐条平滑伸长、数值同步滚动及底部注释。
- **折线统计图（`zuoren-explainer-line-chart`，`src/library/explainerChartTemplates.ts`）**：支持横轴时间标签与 1～3 组纵轴趋势线，自动绘制坐标轴、网格线与图例；支持直线折线与单调微平滑曲线切换，从左到右动态描线生长，并支持关键年份节点按口播时间点（或描线到达时机）同步点亮并弹出数值气泡。
- **扇形 / 圆环占比图（`zuoren-explainer-pie-chart`，`src/library/explainerChartTemplates.ts`）**：支持单图结构占比与左右双图前后对比两种布局、圆环占比图与实心扇形图两种样式；自动归一化计算 2～6 组扇区角度并生成防重叠外部引线标注与对比图例，支持顺时针平滑扫出及双图比例动态过渡。
- **统一档案配色、画布双击改数据与外部 MCP 同步（`src/components/preview/previewTextEdit.ts`、`src/components/preview/PreviewTextEditBar.tsx`、`src/components/inspector/InspectorContent.tsx`、`src/agent/external-tool-policy.ts`）**：三款图表统一内置「暖黄宣纸（砖红强调）」「深红档案（暗金强调）」「透明底·浅/深色字」「自定义」5 种主题配色，支持在预览画布双击直接多行修改数据，并将进阶踩点/坐标轴上下限参数收纳至属性栏高级折叠区，同步开放至外部/离线 MCP 接口。

### 修复
- **修复「数据滚动对比卡」与「动态划线批驳卡片」长片段定格回跳问题（`src/library/explainerTemplates.ts`）**：补全 `rollEndFrame` 与 `strikeFrames` 的条件计算分支并在动画结束后严格锁定终值，解决超过滚动/划线时间后数值跳回起始值的问题。

## [0.5.7] - 2026-11-27

### 界面自然度与排版适配优化
- **修复右侧属性栏双列行错位并统一控件规格（`src/index.css`、`src/editor/editor-ui-polish.css`）**：让“标签 + 下拉框/分段胶囊”自动铺满右侧两列空间不再挤在窄中列内折行，统一字体选择器、下拉框、数字框、切换开关与取色芯片的高度（30px）和圆角质感。
- **消除「抠图融合与画报卡片」跨页重复并按需展开次级项（`src/components/inspector/InspectorContent.tsx`）**：移除「调整」「蒙版」页签中的重复区块，将其归位至「画面」页签的「变换」下方；「渐隐方向」在「单侧渐隐」大于 `0%` 时按需展开。
- **优化文字、转场与科普组件检查器层次（`src/components/inspector/InspectorMediaControls.tsx`、`src/components/inspector/PropSchemaField.tsx`、`src/editor/useEditorWorkspaceUi.ts`、`src/editor/useEditorController.tsx`）**：
  - 将文字样式与定位基准分为两行清晰排布，用通俗描述替代生硬坐标公式（公式保留在悬停提示中），背景卡片滑杆随「启用背景底色」和「强调色条」按需展开；
  - 将「细线拉幕」「墨迹晕染」转场参数统一为与全局一致的进度滑杆、分段胶囊和圆角取色器；
  - 点击左侧「科普组件」上轨时自动定位到当前播放头并立即选中以在属性栏顶部直接填字，将底层帧级踩点参数收纳至「高级：帧级踩点与微调参数」折叠抽屉，并将连续取色器排布为双列色块网格。
- **整理左侧特效分类与多窗口冲突提示皮肤适配（`src/library/EffectsBrowser.tsx`、`src/components/MultiWindowConflictBanner.tsx`）**：将「特效与画面包装」顶部 6 个子标签规整为 3×2 网格，去掉「形状与马赛克」页底部重复的科普组件并在「科普组件」专页改用双列 16:9 宽图卡片；多窗口只读保护条与弹窗全面接入当前皮肤令牌变量。
- **新增预览区右侧可开关双声道「音量电平表」（`src/components/preview/PreviewAudioLevelMeter.tsx`、`src/components/preview/previewAudioLevelMeterState.ts`、`src/components/preview/PreviewMonitorBar.tsx`、`src/components/PreviewPanel.tsx`）**：在预览监视条右下角新增「音量电平」开关按钮（每次启动固定默认收起，展开后贴在预览区右侧并自动微缩画布不遮挡视频内容），支持左/右（L/R）双声道绿-黄-红渐变跳动柱、`0` 至 `-48 dB` 刻度、实时分贝读数，以及达到 `0 dB` 即亮、回落即灭的无滞留爆音红灯提醒。
- **修复 Windows / macOS 顶栏窗口控制区配色与主页图标避让（`src/components/DesktopWindowControls.tsx`、`src/components/dashboard/dashboard-ui.css`、`src/skin-themes.css`、`src/index.css`）**：将 Windows 原生右上角窗口控制区底色与顶栏面板色完全对齐、保留底部细分割线并将按钮线条调为柔和灰阶；修复 macOS 工程列表主页左上角品牌图标与标题覆盖红黄绿窗口按钮的问题，并统一首页右上角工具胶囊外观与 macOS 标准三色圆点。

## [0.5.6] - 2026-11-27

### 优化与新增能力
- **「重点扫描锁定框」空标签自动隐藏底框与引线终点自动拐弯（`src/library/explainerTemplates.ts`、`src/components/preview/previewTransform.ts`、`src/components/inspector/PropSchemaField.tsx`、`src/agent/tools/schemas/edit-item-tools.ts`）**：
  - 当清空 `labelText`（且无补充小字）时自动隐藏空底框与阴影，仅保留「扫描框 + 折线 + 带光晕终点圆点」以配合外置大标题排版，并同步收紧预览选框避免遮挡周边大字；
  - 新增可选「引线终点横/纵坐标」（`endX` / `endY`，`-1` 表示按方向自动），填入目标百分比坐标后自动选择最近边引出并折线拐弯指向目标位置。

## [0.5.5] - 2026-11-27

### 修复与体验优化
- **修复普通文字卡片背景底色与强调条搭配时偶发不显色（`src/editor/textStyles.ts`、`src/components/inspector/InspectorMediaControls.tsx`、`src/agent/tools/edit-item-generic.ts`、`src/agent/tools/core-data-tools.ts`）**：设置背景色但未显式指定不透明度时自动开启显色，支持 `0..1` 小数不透明度自动换算为百分比，切换预设或更换背景色时自动展开卡片默认值并清除残留 `0%` 透明状态；兼容 `#rgb`/`#rrggbbaa`/`rgb`/`rgba` 色彩格式，并在右侧文字面板补充「启用背景底色」开关与自动显色联动。
- **统一“左上角对齐”与“居中对齐”坐标计算说明（`src/editor/textStyles.ts`、`src/components/inspector/InspectorMediaControls.tsx`、`src/agent/tools/schemas/edit-item-tools.ts`、`src/agent/tools/schemas/core-tools.ts`）**：统一 `center`（原点 `50%, 50%` → `X = tx - 50, Y = ty - 50`）、`top-left`（原点 `5%, 8.9%` → `X = tx - 5, Y = ty - 8.9`）与 `middle-left`（原点 `5%, 50%` → `X = tx - 5, Y = ty - 50`）坐标公式说明、辅助计算函数与检查器动态提示。

## [0.5.4] - 2026-11-27

### 新增能力：档案拼贴与科普解说原生创作套件
- **原生「文字卡」样式、左对齐锚点与中文检索对齐（`src/editor/textStyles.ts`、`src/editor/TimelineGraphicLayers.tsx`、`src/components/preview/previewTextGeometry.ts`、`src/fonts/googleFontCatalog.ts`、`src/agent/tools/edit-item-generic.ts`）**：
  - 支持词条卡片底色、透明度、水平/垂直内边距、圆角及左侧/顶部强调色条（内置 `archival-tag`、`archival-top-tag` 预设并保留预设对比文字配色），补全文字柔和投影与描边渲染；
  - 新增 `anchor`（`center` / `top-left` / `middle-left`）固定左边距排版与预览选框同步；
  - 补全「思源宋体 / 宋体 / 衬线体」「思源黑体 / 黑体」「霞鹜文楷 / 楷体」等中文别名检索，并落实 MCP 文字属性白名单与失效字段提示校验。
- **基础矢量图形、人物/视频单侧渐隐与质感纸纹底板（`src/editor/vectorShapes.ts`、`src/editor/imageStyling.ts`、`src/editor/paperBackgrounds.ts`、`src/editor/TimelineMediaLayer.tsx`、`src/components/inspector/InspectorContent.tsx`）**：
  - 新增 `line` / `rect` / `arrow` 轻量矢量图形，支持 1～20px 精细线条与箭头绘制（不受纯色 5% 裁剪限制）；
  - 将单侧线性渐隐（重点支持底部渐隐 `fadeSide` / `singleSideFade` / `bottomFade`）、柔和立体阴影与一键「档案照片卡片（`archivalCard`）」统一覆盖图片与视频层；
  - 内置「深红档案底」「暖黄宣纸底」「暗灰卷宗底」「靛青图纸底」及自定义径向渐变纸纹颗粒背景板。
- **参数化科普动效组件、书卷感转场与复合片段升级（`src/library/explainerTemplates.ts`、`src/components/preview/previewTextEdit.ts`、`src/gl/shaders/clean-line-wipe.frag`、`src/editor/compositionPlan.ts`、`src/editor/transitionPreview.tsx`）**：
  - 为 5 款透明科普动效模板（「重点扫描锁定框」「多步箭头流程图」「数据滚动对比卡」「金句逐句点亮」「动态划线批驳」）开放语音踩点帧参数，优化预览命中框与双击优先编辑主文字体验；
  - 为 `clean-line-wipe` 开放线条颜色、1～20px 线宽与四向擦除参数，并打通复合片段（`sequence`）WebGL 与导出渲染的细线转场与 `ink-bleed` 墨迹晕染转场。

### 自动化排轨（MCP）与多窗口协同稳定性提升
- **严格轨道落位与连续会话版本同步（`src/editor/storeCommandBuilder.ts`、`src/agent/external-edit-session.ts`、`src/agent/external-bridge-runtime.ts`、`server/external-agent/broker.ts`、`server/external-agent/mcp.ts`）**：统一各类型元素 `strictTrack` 轨道定位规则（无效显式轨道拒绝而不静默回落 `V1`）；实现实时会话内连续导入素材与工具变更的自动版本号同步与重算，提交后无需刷新即可开启下一轮抽帧复核与微调。
- **首页自动进编辑器与后台离线挂载（`src/app/AppViews.tsx`、`server/external-agent/broker-dashboard.ts`、`server/external-agent/mcp-binding.ts`、`server/external-agent/offline-frames-tools.ts`）**：支持在工程列表首页由外部接口直接打开目标工程进入编辑器，或通过后台离线模式执行看帧、字库检索与连续修改。
- **单工程多窗口防冲突保护（`server/external-agent/broker-registry.ts`、`src/components/MultiWindowConflictBanner.tsx`、`src/editor/useEditorProjectPersistence.ts`）**：同一工程在桌面端或浏览器重复打开时返回 HTTP 409 冲突保护并弹出提示弹窗，自动暂停非主控窗口自动保存，支持只读查看或一键接管编辑权。

## [0.5.3] - 2026-11-26

### 修复与体验优化
- **macOS 快捷键全面兼容与防抢焦（`desktop/app-menu.ts`、`src/shortcuts/match.ts`、`src/shortcuts/shortcutScope.ts`、`src/components/TopBar.tsx`、`src/components/PreviewPanel.tsx`、`src/components/timeline/Timeline.tsx`）**：重写自定义 macOS 应用菜单以释放 `Cmd+Z/Shift+Z/X/C/V/A` 与缩放快捷键，修复 Option/中文输入法键位匹配及修饰键干扰；消除顶栏按钮鼠标焦点陷阱，确保空格播放与剪辑快捷键在预览区和检查器聚焦时也稳定生效。
- **默认「液态玻璃」皮肤层级遮挡修复（`src/skin-themes.css`、`src/editor/editor-ui-polish.css`）**：移除布局/工具栏容器的 `backdrop-filter` 与选中片段的 `filter` 层叠上下文，并抬升顶栏与时间轴工具栏层级，彻底解决视频轨遮挡按钮、下拉框及粘性轨道头的问题。
- **本地与 macOS 视频播放防卡加载与防黑屏（`server/media-dir.ts`、`src/media/nativePlaybackGuard.ts`、`src/editor/RuntimeVideo.tsx`）**：为开放式 `video/*`/`audio/*` Range 响应增加 4MB 分段上限避免浏览器连接池饥饿；修复同源 `pendingMetadataSeek` 被误清问题与 React 19 `<video>` 卸载释放，并增加停滞/零尺寸自动代理回退看门狗。
- **时间轴轨道选中与确定性复制粘贴优先级（`src/editor/clipPaste.ts`、`src/components/timeline/timelineClipboardActions.ts`、`src/components/timeline/TrackHead.tsx`、`src/components/timeline/TrackLane.tsx`）**：支持点击轨道空白或轨头选中目标轨并高亮显示，粘贴按「显式选中目标轨 → 选中片段所在轨 → 原来源轨 → 同类默认轨 → 自动新建轨」确定性执行，锁定目标轨直接提示不可粘贴。
- **`V` 一键停用/启用片段（音画全停用）与时间线变灰压暗效果（`src/editor/reducerClipActions.ts`、`src/editor/compositionPlan.ts`、`shared/timeline-media-schedule.mjs`、`shared/export-route-plan.mjs`、`src/components/timeline/TrackLane.tsx`、`src/index.css`）**：扩展 `V` 与右键「停用/启用片段」到全类型片段（含纯音频与复合片段），停用后画面透明且音频与自动压低同步关闭；时间线整块呈现黑白灰度压暗效果，并在外层保留清晰可读的 `已停用` 角标。

## [0.5.1] - 2026-11-26

### 修复与体验优化
- **透明层视频分段导出修复（`remotion/overlay-hybrid.mjs`）**：修复分段混合导出中透明通道叠层视频（如 VP9+Alpha `.webm`）因 `overlay` 滤镜局部帧号偏移导致靠后区间整段丢失的问题，改为按主画面精确时间戳区间叠加。
- **字幕空档重叠修复（`src/captions/captionPages.ts`、`src/captions/captionPreviewTarget.ts`、`src/captions/CaptionCueEditor.tsx`、`src/geometry/caption-qa.ts`）**：自动识别字幕到结束时间准时退场，不再跨空档滞留并与手动字幕或相邻轨道重叠；同步对齐画面点选、列表高亮与多轨避让边界。
- **播放、监视条、快捷键与轨道交互修复**：整合本轮多会话修复（时间轨道播放中途丢画/丢声与音频池修复、JKL 穿梭播放与监视条时间码/拖拽优化、快捷键作用域与匹配修复、新建轨道批量合入与粘贴/拖放轨道整理优化）。
- **全局卡顿、缩放与切回前台性能优化**：缓存 SQLite 就绪态并避免自动保存时解析全部历史工程，按字幕/逐字稿文本门控中文分词索引，缓存编辑锁续期校验码、本地引用路径与胶片条规格；节流窗口缩放、面板分割线与标题栏同步并按值去重，切回前台增加模型包检查冷却且后台暂停高频 UI 轮询；开启胶片条画布硬件加速并将时间轴缩放重绘改为分帧错峰调度，修复字幕预览双倍刷新、隐藏面板空跑与悬浮提示重排问题。

## [0.5.0] - 2026-11-25

### 轨道唯一事实来源架构升级（`track-ssot-v1`）
- **统一排期内核与采样级音频时钟（`shared/timeline-media-schedule.mjs`）**：确立时间轴片段 `startFrame`、`durationInFrames`、`srcInFrame`、`playbackRate` 为预览及各路导出（极速分段混合、无损直切、Remotion、FCPXML）的唯一事实来源；音频调度改为 `1/48000` 有理样本精度累计，彻底根治长工程多章节导出声轨错位与开头重复；彻底退役旧版虚拟文字稿播放字段。
- **文字稿编辑直编真实轨道（`src/transcript/trackEditCompiler.ts`）**：删词、清理废话、压缩停顿与语序重排直接编译为真实轨道切割与联动/字幕/转场重映射，保持单步撤销与正常硬件加速导出（免去强制慢速渲染回退）。
- **独立折叠片段组与旧工程无损升级（`src/editor/foldGroups.ts`、`src/persist/migrations/legacyTranscriptTiming.ts`）**：新增独立于联动组的折叠片段组，折叠态下直接支持切割、拉伸、拖动与复制删除；加载旧工程前自动写入只写一次不可覆盖的原始备份（`project-legacy-backup:<id>`），并按 `L1`–`L5` 无损恢复切分入点。

### 预览与导出共享规则统一（5 项核心修复）
- **关闭字幕保留章节标题（`shared/timeline-media-schedule.mjs`、`remotion/overlay-hybrid.mjs`、`shared/export-route-plan.mjs`）**：统一使用 `isVisualOverlayItemVisible` 判断覆盖层显隐，`captionsHidden: true` 仅隐藏字幕轨，预览与导出均完整保留章节标题文字（`kind: 'text'`）及其他视觉叠加层。
- **GIF 动图按时间轴精准帧同步（`src/editor/SyncedGif.tsx`、`shared/gif-timing.mjs`、`src/media/mediaProbe.ts`）**：新增二进制 GIF 帧延时解析与 `<SyncedGif>` 组件，依据工程时间帧、`srcInFrame` 与 `playbackRate` 在播放、暂停、拖动与裁剪下与快速导出保持逐帧一致。
- **倍速切分小数入点、统一 `ffprobe` 实时预检与画面/伴音解耦（`shared/export-route-plan.mjs`、`remotion/overlay-hybrid.mjs`、`remotion/render.mjs`、`src/export/ExportDialogMain.tsx`）**：修复 `1.5×` 等倍速切分产生小数 `srcInFrame` 时极速导出丢帧/跳音的问题；前后端共享 `planOverlayHybridExport` 与 `summarizeExportPreflight`，后端 `/export/capabilities` 返回真实 `ffprobe` 校验结果与 `pending-media`（「待检查」）状态；纯画面特效精细渲染片段不再迫使连续伴音脱离共享音频排期重拼接。
- **跨帧率（`24/60fps`）与可变帧率（VFR）片尾校验（`remotion/overlay-hybrid.mjs`）**：按工程帧率把源时间消费换算为秒后再校验素材真实时长，并在检测到可变帧率时自动切换时间戳恒定帧率重采样。
- **基础音量为 0 时保留正值音量关键帧（`hasPotentialClipAudio`）**：预览音轨池、叠加层音频、迁移器与导出音频排期统一改用 `hasPotentialClipAudio`，避免静态 `volume === 0` 但后续关键帧拉升音量时被误静音。

## [0.4.2] - 2026-11-25

### 导出引擎架构升级（默认极速硬编）
- **导出路由反转为黑名单分流（`remotion/overlay-hybrid.mjs`、`src/export/exportPreflight.ts`）**：移除工程与片段未知辅助字段的一刀切拒接，默认全片进入 FFmpeg 硬件极速合成通道，仅对真正需要逐帧引擎的高阶特性（关键帧动画、运镜缩放、动态跟踪马赛克、花式转场、嵌套序列、文稿删词等）隔离对应局部片段区间。
- **多路视频/透明通道叠层与静态马赛克全速导出**：支持最多 4 路同屏视频轨（含 VP8/VP9+Alpha 透明动效与画中画）按自底向上轨道顺序原生合成；支持静态位移/缩放/透明度变化及淡入淡出的独立马赛克按真实时间重叠校验层级。
- **补齐常用画面与格式原生支持**：原生支持底层垫图（图片/纯色/动图置于视频轨下方）、视频圆角裁剪、旋转变换、竖屏模糊背景填充、GIF 叠层、多声道（最多 8 声道下混立体声）与宽松时间轴偏移（`±2.0s`），以及常用图片/无损中间编码。
- **导出预检明细透明化（`src/export/ExportDialogMain.tsx`）**：触发分段混合导出时，预检栏可折叠展开逐条时间段（`MM:SS–MM:SS`）、片段名称与对应原因明细。

### 预览与轨道性能提升
- **全面消除预览“白名单保守降档”卡顿**：
  - 独立马赛克 SVG 模糊区域限定到遮罩局部包围盒（`edgeMode="duplicate"`），避免每帧对全屏 1080p 像素做整图高斯模糊。
  - 仅在马赛克与下方转场真实时间重叠时才启用精确 WebGL 双解码转场，不再因存在单个马赛克连坐整片所有转场。
  - 放宽连续切片播放器（`SharedVideoVisualGroup`）共用解码器条件，在播放器预览阶段允许带人声降噪、关键帧、运镜、蒙版的连续切片共用同一解码实例，减少切点卡顿与重建闪烁。
  - 常规浏览器可硬解媒体（MP4/WebM/预览代理）在 1× 及倍速播放下默认启用原生硬件 `<Html5Video>` 与 `pauseWhenBuffering={false}`；透明 WebM 代理（`proxy-720-alpha-v3`）默认开启 `-tile-columns 2 -frame-parallel 1` 多线程解码并跳过静音音轨挂载。
  - 拓宽自动 720p 预览代理覆盖范围（覆盖 10-bit+ 高色深素材、`≥48fps` 高帧率 1080p 素材以及 `≥20s` 长 GOP B 帧高清素材）。

### 界面与工作流修复
- **恢复轨道右键「整理轨道」入口**：在轨道头右键菜单「闭合缝隙」下方恢复「整理轨道」快捷操作。
- **对齐导出自检开关主题造型**：为导出面板“导出后自动质量检查”与“附带导出 MG 动画”开关接入统一 `.cc-switch` 样式优先级，消除构造主义/极简直角皮肤下的“半圆不方”错位外观。

## [0.4.1] - 2026-11-25

### 新增功能
- **按目标时长变速（「变速成 xx 秒」）**：在属性栏变速面板与时间线工具栏变速弹窗中支持直接输入目标秒数并反算播放倍率（支持 `0.10×–8.00×` 边界提示，放慢超过空隙时自动顺延后续碰撞片段）。
- **一键变速填满空隙（「填充至后一视频单元」）**：在属性栏、时间线工具栏及右键菜单支持将选中片段自动变速延长至同一轨道下一个片段开头（音频轨显示为「填充至同轨后一片段」），支持单选与多选批量填充。

### 界面与交互改进
- **轨道上下调整更顺手**：在时间线左侧轨道头新增「上移 / 下移」小按钮，并在轨道右键菜单加入「上移轨道 / 下移轨道 / 移至最上层 / 移至最下层」；仅有一条同类轨道或跨类型拖动时提供更清晰提示。

### 性能优化
- **大幅消除选中、分割与变速主线程卡顿**：滚动裁剪边界预检新增基于不可变片段列表的索引缓存并收敛至当前视野内可见片段，同时将选中态变化从时间线索引、吸附边界与预览播放器重载中解耦。
- **字幕列表编辑提速**：重构字幕分片、断句与选区索引缓存，草稿恢复改用流式哈希；字幕实时预览（`120ms`）与本地草稿写入（`300ms`）改为防抖并在提交/关闭页面时冲刷，时间线字幕轨增加可视窗口虚拟化且不再因列表打字重算整条时间线。
- **播放流畅度与电脑发热/风扇控制**：空闲素材库卡片不再抢跑后台代理转码；播放期间暂停后台代理转码队列、暂停悬停缩略图与叠加层重绘，监视控制条改用直写节点渲染；清理播放期间每 `800ms` 的位置写盘与 `80ms` 轮询，播放时自动延后项目自动保存并移除片段胶片条逐个大小监听器；修复硬件编码器在短片段报错后反复回落 CPU 重编码的问题。
- **自动轻量代理与拖动防堵车**：默认预览画质切换为「画质：自动」，对高分辨率/高码率/长 GOP 素材自动启用轻量代理；拖动时间线播放头时加入视频解码背压，保持红线 60fps 跟手的同时避免连续打断未完成的帧解码。

### 问题修复
- **修复局部模糊/马赛克片段播放黑屏闪烁**：修正 `ClipFx` 在播放连续切帧时对已脱敏画布反复重置隐藏导致黑屏保护层高频闪现的问题，同步预解码独立马赛克遮罩并在播放启停切换时保持预览工程引用稳定，消除 `15–30Hz` 黑屏闪烁。
- **修复透明通道视频与普通视频叠放卡顿**：改用包头探测真实关键帧间隔与音轨存在状态，为 `>720p` 或长 GOP 的透明通道 WebM 贴片自动生成 `720p` 短关键帧透明代理（`proxy-720-alpha-v2.webm`），并为无音轨视频跳过播放器额外 `<Html5Audio>` 实例挂载。

## [0.4.0] - 2026-11-24

### 新增功能
- **全功能分段混合导出与预检**：H.264 导出支持分段混合分流——局部高斯模糊/马赛克/像素化、矩形与圆形遮罩、`.cube` 3D LUT 调色、AI 人声降噪干湿混合、配乐自动闪避、音频交叉淡化、分段线性音量关键帧、`0.25x–4.0x` 变速及基础转场均走原生 FFmpeg 硬件高速通道；仅画中画叠放、特殊转场或复杂关键帧等局部受影响帧自动走精细渲染并无损拼合。导出弹窗支持实时显示预测路线与原因，并在长片开启逐字跳动字幕时提前预警，完成后展示各阶段耗时账单。
- **预览监视控制条与全分辨率静帧导出**：预览区下方新增监视控制栏，集成当前/总时长双时间码、带标记点与入出点区间的时间轴条、`M` 打标、`I`/`O` 设入出点与 `Shift+I`/`Shift+O` 取消、快退/逐帧/快进控制以及一键导出当前帧全分辨率静帧图片。
- **快捷方案切换与素材库增强**：顶栏支持一键切换「剪映 / PR / 自定义」快捷键方案；素材库新增「全部状态 / 已使用 / 未使用」筛选与「新建黑场 / 白场 / 遮罩视频」快捷生成，支持单击素材卡片实时预览原片。
- **应用内深色关闭确认与外部 MCP 自动发现**：关闭窗口时使用跟随软件主题配色的应用内确认弹窗（替代系统白色弹窗）；支持运行时写入 MCP 自动发现文件，并在「设置 → 外部控制」实时检测 Codex、Claude Code、Cursor、Antigravity 的连接状态。

### 性能优化
- **长工程打开与时间轴拖动提速**：工程列表空闲时预加载编辑器、并行读取工程与字形按需分片加载、限制波形/缩略条并发连接以优先保障原片读取、合并防抖时间轴跳转并在跨同源片段与返回插片时复用预览解码画布；预览代理支持可用硬件编码与线程限流。
- **界面精简与包体瘦身**：合并「字幕与文字」入口、内联字幕配色拾色器与滑杆、清理多处检查器冗余提示文案、剔除桌面端冗余构建依赖，大幅缩减安装载荷体积。

### 问题修复
- 修复快速连续删除工程或断连后删除无响应的问题，补充删除中状态与错误提示。
- 修复 Windows 最小化恢复时预览舞台短暂微缩闪烁，以及 J/K/L 穿梭播放按钮状态不同步的问题。
- 修复素材预览在代理切换时重置进度与静音状态、导出路线预检误报视频音量关键帧、监视条子草稿切换与动态快捷键提示、以及打包后 MCP 自动发现版本号回退 `0.0.0` 的问题。

## [Unreleased]

- 2026-11-09：修复自定义构建目录缺失产品字体等资源，避免开启字幕后字体加载失败而导致播放器空白。beta.12 和 beta.13 的包体验收存在共同缺文件盲点；beta.14 新增源码资源与构建及解包载荷逐项比较。源码桌面短播放、解包短冒烟已验证，未做安装或升级验收；详见 `release/playback-caption-20261109/implementation.md`。

- 2026-11-08：候选源码升为 beta.12，按时间线实际使用范围测量统一响度并限制新增样本削波；新增实验性局部高斯马赛克源帧跟踪，继续完善字幕光标分割、合并及字体／列表／时间线衔接。人声／配乐分离和智能视频抠像按用户决定暂缓，不接付费云服务。短检查、真实短渲染及包体交付状态分别记录在 `release/full-acceptance-20261108/implementation.md`，此条不代表安装或升级已经通过。

- 2026-10-31 按确认的首页／编辑器预览调整界面：去掉左上角品牌文字并保留图标；首页提供紧凑工程列表、可点击工程名及保留的工程操作，快捷开始改为简洁分组；编辑器整理顶部工具、增强时间线状态对比，放大属性和轨道文字，修复 Windows 标题栏安全区。浅色和纯黑夜间主题保留。最终源码摘要 `4a89e018dfd433b5a86b559bdac7803112fbe3177554251c65b0aa477794de6a`；UX 7/7、编辑可用性 26/26、标题栏和类型／前端构建检查通过。隔离短工程在先前界面源码下完成受控导入、分割及撤销重做，最终源码复查窗口安全区和字号；鼠标模拟未可靠触发、Electron 窗口截图失败，四张实际页面截图来自独立 headless Chromium。未重新打包、安装／升级或跑长视频；证据见 `release/ui-redesign-20261031/implementation.log`。

## [0.3.3] - 2026-11-21

- 按 `M` 在当前播放头位置添加时间轴标记。同帧重复按键不会叠加标记，支持撤销、重做和随工程保存。
- 修复快速关闭并重新打开同一工程后，旧编辑会话干扰新会话注册和保存的问题。
- 「设置 → 关于」显示当前版本和 GitHub 仓库链接，可手动检查更新。
- 关闭桌面窗口时可彻底退出或隐藏到系统托盘。可记住本次选择，也可在常规设置中恢复每次询问。

## [0.3.0] - 2026-11-10 — 长工程预览性能

- 长素材流畅预览使用最高 720p 的代理。代理生成任务在客户端短暂断开后继续执行，重连可复用任务和结果。
- 播放器仅在播放头附近挂载音频，保留转写删词、片段淡入淡出、轨道增益和转场范围；稳定共享音量回调，预览时跳过确定无声的视频音轨。
- 播放时合并字幕编辑覆盖层的帧更新；闲置的字幕裁切手柄不再持续参与界面合成。悬停、键盘聚焦和拖动仍保留原有操作与外观。
- 同源的分离音频片段不再创建视频缩略图画布，音频波形继续显示。
- 已对真实工程的隔离副本、原素材引用和生产播放器完成短时程序接口检查。中段曾出现一次约 449ms 的画面更新时间间隔，随后两次短测未复现；整片持续播放与物理音画同步尚未验收。

## [0.2.24-beta.13] - 2026-11-09 — 多选视频批量分离音频

- 右键分离音频作用于选区全部待处理视频；正确复用或新建音轨，原视频静音，整批一次撤销／重做。去掉空字幕轨道和底部建轨区域的可见提示文字；字幕生成页简化说明并显示本机引擎真实进度。锁轨、缺源或音频转场明确拒绝，不静默只处理部分。
- Windows x64测试包：C:\Users\User\Downloads\ZuorenJiandao-release\0.2.24-beta.13-20261109\ZuorenJiandao-Setup-0.2.24-beta.13-x64.exe，SHA-256 `8fc1b2858055dc8eb84d6df5ac1d9cc66ec382a58a41d929dc97d625eaf811e3`。类型、14项相关短逻辑、菜单真实组件回调、2秒实际双音段导出、逐文件载荷和独立包体短检查通过。未签名、未安装升级、未人工听审或运行长片。详细身份与原失败见release/batch-detach-audio-20261109/delivery-receipt.json。

## [0.2.24-beta.12] - 2026-11-08 — 字幕编辑、响度范围与实验性马赛克跟踪

- Windows x64候选包：C:\Users\User\Downloads\ZuorenJiandao-release\0.2.24-beta.12-20261108\ZuorenJiandao-Setup-0.2.24-beta.12-x64.exe，528244787字节，SHA-256 `bd8018f5240fb3634998c73d4d6c05721e29555441c309403d31bf643b0ccf23`。源码 `d9c41644a7f804a0a9ab553d2b97393092c2cf3138407b2bd48772b5ca45e7ab`；构建 `69c17728d0d4df7c30bf50e24b055cfaa851f930ec1099cda95aed2a8b37292a`。
- 类型、登记／覆盖门禁及30项相关短回归通过；应用接口短成片、逐文件安装包载荷、独立包体短导出和重启检查通过。未安装、升级、完整人工剪辑、全量标准链或长片验收；未签名，不称稳定版。
- 跟踪仍受重复纹理／遮挡限制；真实声轨分离和智能视频抠像暂缓。完整范围及原失败见本轮delivery-receipt.json和implementation.md。

## [0.2.24-beta.11] - 2026-11-01 — J/K/L 梭播修复与测试包

- 修复 J/K/L 梭播定时器会随时间线组件重绘被清理的问题。beta.11 安装包同时包含分离音频、J/K/L 和局部高斯马赛克画布拖动。
- Windows x64 测试安装包位于 `C:\Users\User\Downloads\ZuorenJiandao-release\0.2.24-beta.11-20261101\ZuorenJiandao-Setup-0.2.24-beta.11-x64.exe`，580,095,964 字节，SHA-256 `c17bccc56b39acfe93b23314df25081323b06faded557f9bce7fa5ebf97ba6c3`；`latest.yml` 的 SHA-512／大小匹配，16 项运行依赖载荷检查通过。
- 2026-11-02 换机迁移：从 U 盘 `G:\ZuorenJiandao-release\0.2.24-beta.11-20261101` 复制安装器、更新清单、blockmap、构建说明和冒烟日志到新 C 盘；逐项核验安装器 SHA-256、blockmap 与清单哈希，U 盘原件保留。
- 隔离包启动、MCP、编辑器、设置持久化、静帧与 90 帧直接导出通过；hybrid 冒烟在 240 秒超时，整体包冒烟未通过。打包 Electron 中 J/L 正反方向实测通过；K、K+J/K+L 和本包马赛克画布拖动未完成验收。beta.10 中分离音频状态曾通过界面检查，beta.11 未重做完整音频播放／导出验收。
- 未进行安装／升级测试，未跑长视频；此包是测试版，不作为稳定版。完整身份、日志及限制见 `release/detach-audio-20261031/implementation.md`。

- 2026-10-30 生成 Windows x64 beta.9 安装包：`D:\ZuorenJiandao-release\0.2.24-beta.9-build-20261030105743\ZuorenJiandao-Setup-0.2.24-beta.9-x64.exe`，580,092,600 字节，SHA-256 `2f5d66d969785222cf8e1f06b3490934c945a77f689c4599fced7a67e65af92b`，源码／构建身份 `075bca7ec02cc1048c341e8398ab05f9ef8de1af8b2c2e50371693a7bdcb973c`。TypeScript、前端、桌面 bundle、Remotion bundle、Windows 运行时、NSIS 和载荷依赖检查通过；隔离包体验证启动、MCP 编辑、direct／hybrid AMD AMF 短导出和重启读取设置通过。更新清单／blockmap 哈希匹配。未实际安装或升级、未跑完整标准套件或长视频；Authenticode 为 NotSigned。首次尝试因 C 盘独立副本空间门槛失败，保留日志并将未验收输出移至 D 盘失败构建目录；改用 D 盘受管测试目录后重跑通过。详见 `release/package-20261030105743/implementation.log` 和首次尝试 `release/package-20261030103059/`。
- 2026-10-26 生成 Windows x64 beta.8 测试安装包，580,092,218 字节，SHA-256 `2f17947dabe771b282f91b4d7e931c0fc2e91973ab84b2f36c56dae88a626125`；源码／构建身份 `7fe1653742fa765a322a6aea91d89e2ab0b4a6101c26dbd118b9fb59574091cb`。独立包启动、MCP 编辑、AMD AMF 短导出及重启设置读取通过。未实际安装／升级、完整标准套件或长视频验收，签名状态未独立核验；旧 beta.8 包仍保留。
- 构建包装器启动期间的失败及修复记录：`release/package-20261026051648/build-recovery.log`。
- 2026-10-21 测试产物防增长（仅工具链源码）：新受管理的临时程序、bundle／渲染和生成素材默认使用 D 盘，新增空间／大小预算与 D 缺席拒绝；接入打包、重型验证及常用短渲染入口的成功收尾和失败最小证据保留。源码指纹相符的合成包及按内容验证的共享大样例可复用，禁止悄悄在 C 盘重新生成大副本。清理 9 项已确认的旧 C 盘构建／重建副本，共 2,001,189,880 逻辑字节，保护哈希不变。8 项短回归及类型检查通过；未构建安装包、未重跑渲染或长片，其他磁盘迁移和 Git 引用异常不属于本轮已验收结果。详见 `release/storage-hygiene-20261021/implementation.log`。
- 2026-10-16 后续审查修复（仅源码／本地构建，未重打安装包）：共享解码片段回到各自轨道的叠放位置；不同速度不再误合并；新建／近期使用的预览副本增加交接保护并保持播放地址版本稳定；导出任务以目标授权／句柄和文件名区分，不再依靠显示路径。蒙版和转场加入分镜版本指纹；移除未使用的 SSR 资源预览接口及专用构造器。逐项失败小复现、定向回归、构建和真实桌面短流程证据在 `release/review-fixes-20261016/`。实际 3 秒／90 帧成片通过完整解码和切点前后上轨画面核对；保存选择器受控，不代表长片、安装或升级验收。下方 beta.8 安装包仍为上一轮源码身份，不包含这些新修复。
- 2026-10-16 本轮已交付未签名 Windows x64 测试安装包 0.2.24-beta.8，位于 `D:\ZuorenJiandao-release\0.2.24-beta.8`，580,178,820 字节，SHA-256 `223a61cffc1c26c00536cbb2d40330d4b467d59e459c643e903c61e2e908f8ea`。源码／构建身份 `2d6cfa4e1be44ec82064b6df326d350248c6fcc26caed853ea618ea77c7b4d58`；最终安装包 2542 个载荷文件逐字节核对通过，独立程序启动、MCP 编辑、三类短导出及重启通过。未做真实安装／升级、完整 666 项或长片验收；下方前轮“未打包”说明保留其历史时间语境。
- 2026-10-16 交接整改：统一验证清单与逻辑／短渲染／桌面／包体／长片分组；登记同时检查已跟踪和未忽略的新验证文件。标准、npm、受影响文件入口共用单项超时、取消和自有子进程树清理，重型检查显式选择。旧失败、小复现和本轮执行记录保留在 `release/handoff-20261016/`；未恢复旧定时或数小时验收。
- 续跑复用增加源码、工程、素材内容、配置、运行时和审计成片身份检查；旧版无身份的通过结果、失败和中断仅保留为历史，不跳过新版应做的验证。素材缓存不再仅按文件大小复用。
- 真实桌面短流程修复两处实际问题：暂停跳转不再被时间码刷新节流挡住；WebCodecs 快导通过正式帧回调补齐末帧时长，避免 180 帧／30fps 的视频轨被标成 5.966667 秒。旧成片与失败记录保留；修复后的界面导出通过 180 帧、30fps、6 秒视频轨、完整解码、源帧和声音切点核查。
- 六处既存超长文件按职责提取，保留原行数断言及行为。隔离桌面实际完成导入、选段、拖入／换序、字幕／换字体、动画试看、蒙版拖动／缩放、撤销重做和保存重开。保存对话框路径受测试控制；自动识别模型未安装、语义索引清理既有警告及静帧质检警告不计作相应功能验收通过。最终包体及交付证据见 `release/handoff-20261016/delivery-verification.json`。
- 修复原生 Chrome 诊断日志混入封装输入的问题，保留日志证据并精确过滤／归档，不放宽载荷字节比较。交付核对后永久删除 9 项本轮可重建临时副本，共 10,993,133,247 字节（约 10.24 GiB）；保留源码、日志、失败样本、新安装包和 beta.7 回退包，保护哈希不变。
- 续接 `open-claude-ui` 界面参考任务：保留暖黄／黑／红构成主义及纯黑夜间主题，延续已实现的轻边框、按钮选中反馈和可取消／复位的面板分隔条。补齐两条分隔条的读屏百分比、实际调整范围和面板名称，沿用现有布局保存与键盘操作；增加专项并接入 `verify:ux-optimization`。预览沿用 `release/ui-polish-preview-20261015` 的实际界面截图；本轮未重新打包。
- 修复时间线视频预览帧条发虚：缩略帧从 44px 提高到 96px，并提高 JPEG 质量；按原始宽高比绘制单帧，长采样区间重复清晰帧格、缩远时合并过密采样，不再把整张帧条横向拉伸到片段宽度。仅刷新帧条缓存，不重算波形或封面；复用已读取图片数据，避免二次请求。增加 FFmpeg 实际帧条生成、裁切／变速／定格布局检查及隔离浏览器画面核对。尚未重打安装包。
- 蒙版增加预览画面直接编辑：进入“蒙版”页后，拖动矩形／椭圆内部移动，四角与四边拉伸尺寸；右侧参数同步，一次拖动一次撤销，Esc 恢复本次调整。控制框与片段的缩放、旋转及入出动画共用坐标计算，不误改片段变换；已有蒙版曲线在播放头写关键帧。
- 多选时说明仅支持单片段画布拖动、保留右侧批量参数；锁轨、改选、跳转或变换改变后结束手势并丢弃迟到写入。蒙版编辑期间隔离普通片段及字幕控制框；编辑模式不进入工程保存或撤销记录。
- 本轮类型检查、15 项专项、隐藏 Electron 的真实 CDP 鼠标操作／保存重开，以及实际拖动工程的 3 秒、90 帧完整导出通过。使用新源码构建的合成引用核对首／中／末帧，未重跑长视频或完整标准链，未重新打包；现有 beta.6 安装包不包含本次直接拖动功能。

## [0.2.24-beta.6] - 2026-10-14 — 蒙版与高斯模糊

- 新增独立“蒙版”和“马赛克”属性页：蒙版提供矩形、椭圆及现有位置／尺寸／羽化关键帧；马赛克按用户要求采用局部或全屏高斯模糊，强度、范围及边缘羽化可直接调整。旧工程的像素格效果保留，不自动转换。
- 打码效果取消选中后仍呈现实际处理画面；准备或处理失败时隐藏源画面，导出处理失败明确拒绝，不静默输出原片。涉及打码的 GLSL 转场暂用预览、导出相同的兼容叠化；局部模糊暂不提供自动跟踪。
- 修复实际桌面验证发现的暂停时调整强度一直等待视频解码的问题，区分源帧就绪与效果参数更新。二级控制文字至少 14px，主要形状／范围卡片至少 76px 高。
- 类型检查、14 项专项、隔离 Electron 实际操作及 3 秒短片导出通过，包括保存重开、撤销重做、取消选中、蒙版关键帧、动画边界、音量保持，以及模拟 WebGL 失败和实际坏着色器拒绝渲染。未跑长视频或完整标准链。
- Windows x64 NSIS 测试安装包已交付到 `D:\ZuorenJiandao-release\0.2.24-beta.6`，580,174,719 字节。独立包体的启动、MCP 编辑、两种 90 帧 AMD AMF 快速导出及真实高斯／蒙版 90 帧导出通过；7 个桌面文件和 1914 个界面／渲染文件与新构建一致。合并打包／USB 拷贝／运行的总时限截断最后重启，保留原失败后只补同一数据目录的重启读取，未重建安装包或重复导出。仍是未签名测试版，不代表真实安装／升级验收；既有语义向量清理警告保留本地索引回退。
- 新包交接后按既有授权永久删除 D 盘 6 项过期 beta.5 文件／包体副本，共 4,281,813,585 字节、5,092 文件（约 3.99 GiB）；两份旧程序副本完全一致，3 份旧日志／报告已转存日志，28 项保护文件校验不变。D 盘为可移动盘且无可用回收站，本次未转移到 C 盘、未清空回收站；当前交付、已安装软件及必要回归资料保留。

## [0.2.24-beta.5] - 2026-10-13 — 五项日常剪辑操作

- 普通文字与字幕共用字体搜索、字样预览、收藏与最近使用，提供内置、系统及本地 TTF／OTF／TTC 导入。系统字体应用时保存所选字形文件并按内容去重，预览与导出共用；字幕可选一或多句、整轨，更换字体不重置其他外观。
- 视频动画支持上下甩入／甩出、独立入出时长和默认开启的自动实际试看，主动跳转优先。切分保留原动画时间窗口，内部切点不重复入出；普通修剪或变速重新附着仍有效的动画。快速导出只合成局部动画窗口，选择“无”不影响选路。
- 字幕面板分为生成与列表，生成后转入列表；统一校对、搜索替换、多选和批量删除，一次撤销。列表与时间线双向选择同步，可关闭自动跟随；长列表按可见范围挂载，外部修改或撤销后编辑框更新到最新值。
- 现有 39 个音效支持全部分类搜索、收藏、最近使用，试听与添加分离。点击添加到播放头，拖入按落点，已有声音则另建普通音效轨道；添加、选中与建轨可一次撤销，不默认为需要压低的配乐。
- “智能分割镜头”统一右键与时间线一级入口，默认只检测当前片段的源范围，三档灵敏度、选切点及查看实际画面。切开关联声音，锁轨整批拒绝，防重复、取消及迟到结果；旧工程与 MCP 编辑协议保持兼容。
- 修复切点“查看画面”把时间线帧号误作鼠标坐标的问题，使用同一帧跳转入口。
- 修复短片导出实测发现的压缩音频约 43 毫秒错位：H.264 合成路线使用无损混音中间文件，最终只压缩一次 AAC，并按导出时间补齐尾部静音；快速剪切、字幕外观和音频控制不变。
- 本轮验收仅使用短素材和隔离数据，不恢复历史长视频压力测试；具体通过项目及打包状态见本轮日志，不代表真实安装／升级验收。
- 最新源码下 32 项专项、类型检查、隔离 Electron 五项交互及两组 6 秒实际成片通过。字幕／字体使用兼容合成；章节标题／画面动画使用局部快导并实际采用 AMD AMF，均完成关键画面、字体、完整解码和音画同步核对。
- Windows x64 NSIS 测试安装包已放在 `D:\ZuorenJiandao-release\0.2.24-beta.5`，580,166,022 字节；独立副本的启动、MCP 编辑、两种短导出及重启设置通过，7 个桌面文件与 1914 个界面／合成资源和新构建一致。未签名，未执行真实安装／升级或完整标准链；既有语义向量清理警告仍保留本地索引回退，不代表语义检索完整验收。
- 新包验证交接后，回收 beta.4 安装包／更新文件和 6 份旧 UI 测试副本，共 9 项、875,350,347 字节；12 份日志已保存，267 个项目保护文件及 6 个新交付文件校验一致，回收载荷可恢复，原回收站内容未清空。同盘移入回收站不等于释放 C 盘空间。

## [0.2.24-beta.4] - 2026-10-12 — 字幕、音频与动画试玩

- 字幕生成前显示本机模型状态并再次确认，未知或未完整下载时不开始音轨准备；生成可以取消，取消后的迟到结果不写入字幕，文字稿保留。生成后列出需要核对的句子，点击暂停并定位对应画面，同时打开该句编辑；保持白字黑边、无动效。
- 音频页集中片段音量、统一响度、淡入淡出及整轨“人声与配乐”，轨道头与右键菜单共用相同设置；沿用现有响度和配乐压低算法。明确视频原有淡入淡出也影响画面，单独调整声音需先分离音频。字幕按钮和句子列表文字至少 14px。
- 增加“试看入场／试看出场”：使用当前片段的正式播放器与合成画面，完成后返回原播放头，试看的临时位置不覆盖草稿保存位置；主动跳转优先保留用户新位置。修复素材加载的内部重定位、结尾 pause→ended 及尾部单帧的边界，不增加动画数量。
- 音轨提取取消会停止本请求的子进程，不触发兼容编码回退，且使用私有临时文件。保留两种成功缓存并按最新有效缓存读取，避免并发请求使已返回的音频地址失效。
- 上述第 5／6 项的 21 项定向检查、全项目类型检查及前端构建通过；隐藏 Electron 使用真实短视频、正式 Player 与生产组件验证试看、取消和核对定位，识别后端为模拟。beta.4 安装包已完成独立打包和隔离验收；未验证真实识别准确度、完整标准链或实际安装／升级。

- 新增可编辑子草稿：右键合并所选多轨片段，双击进入编辑；跨时间线复制粘贴保留相对时间和素材裁切，遇到锁轨或重叠时另建轨道。子草稿创建支持一步撤销。
- 视频、图片和音频可拖入时间线底部空白区自动建轨；时间线内片段也可拖到该区域创建新轨。增加 Ctrl+B 分割，保留原快捷键及用户自定义设置。
- 粘贴文字稿按“选择口播轨道、粘贴文字稿、生成字幕”操作；缺少时间时调用本机识别，同源片段去重识别。保留失败草稿，避免识别回写重置剪辑，并拒绝在识别期间剪辑内容变更后生成过时字幕。
- 新字幕默认白字黑描边，保留字体选择，取消逐词和入出动画配置入口。保留已保存工程及用户字幕预设兼容性。
- 移除标题动画模板、LUT、缩放特效、视觉特效和画面转场的资源／检查器入口；旧工程的渲染支持保留。片段入场、出场动画改为独立卡片，点击即可应用并调整各自时长；基础位置、大小、遮罩和音频功能保留。
- 放大属性、字幕、右键菜单和设置等二级控件的字号及点击区域。
- 追加补齐属性页签、片段名称和说明文字的字号：标题 16px、页签／输入 15px、名称／说明至少 14px。画面动画扩充为 13 种加“无”，增加拉远、左右旋转、弹入、柔焦及左甩，并显示当前已应用效果；入场／出场页签支持方向键切换。
- 参照剪映日常操作增加主轨磁吸：重排、插入、删除和裁切后整理主轨；主轨磁吸、定向联动、自动吸附和预览轴分开控制。新建空白工程默认启用主轨磁吸和联动，旧工程不因读取或切换开关而重新排片。
- 主片可带动明确绑定的标题、画面等附属片段，配乐默认不跟随；右键可设置或解除依附。锁轨、源素材边界或关联冲突会完整拒绝操作并说明原因，拖动预览与松手提交使用相同规划。
- 增加普通组合／取消组合（Ctrl+G／Ctrl+Shift+G），子草稿保留 Alt+G；普通组合和同步锁定分开处理。连续主轨片段合成子草稿时原位替换，返回实际父草稿；保留用户自定义快捷键优先级。
- 完善主轨磁吸粘贴与跨草稿复制，重映射片段依附关系；剪切主片时一并保留实际被联动删除的标题、音频，避免剪贴板丢内容。多素材自动建轨与放入可一步撤销，修复同一次操作中读取旧状态导致素材落错轨道的问题。
- 标题默认放入可用的上层轨道，不误入主轨；Alt+滚轮横向滚动，Ctrl+滚轮缩放时间线，Alt+Shift+滚轮调整轨道高度。
- 新增长素材选段：素材卡打开原片预览，以 I/O 或秒数标记范围后直接加入／拖入时间线；多素材按选段长度排列，自动建轨与加入可一步撤销。原文件不变，重链、帧率或工程变化后旧选段自动失效；音频选段保留原片时间坐标。
- 子草稿右键可制作“只修改这一处”的独立副本，或把整段／裁切区间展开为可编辑原片段。保留内部层次、裁切、音量和联动；无法保持整体效果、字幕／混音规则或遮挡关系时明确拒绝，不静默改变成片。
- 增加依附标记、联动高亮及拖动目标／拒绝原因提示；保存失败保留内容，顶部可直接重试。修复主草稿与子草稿切换时播放头被另一条恢复逻辑归零的问题，新反馈和选段文字至少 14px。
- 26 项定向、34 项编辑器入口及 14 项相关回归通过；最终字号调整后 6 项新检查、全项目类型检查和前端构建再次通过。检查存在交集，不相加作为独立用例总数，也不代表完整仓库标准链通过。
- 隔离 Electron 真实点击／键盘／拖拽通过：选段加入及自动建轨、主轨换序与标题联动、删除撤销、组合、子草稿导航／独立／展开、保存失败重试和草稿重开。使用生产组件，但时间线播放器为事件模拟器，不能据此称完整应用媒体播放或原生包体验收；截图工具超时记录保留。
- 整段和裁切子草稿展开前后的 12 对实际关键画面完全一致；5 秒短导出完整画面／音频解码通过。使用生成素材及低分辨率，不代表长视频性能或同步全面验收。未运行历史长测、真实语音识别、安装／升级或新打包；beta.3 安装包不包含本轮修改。

## [0.2.24-beta.2] - 2026-10-10 — 方案 A 界面调整

- 经用户确认，素材、音乐、字幕、标题动画、转场、特效等改为左侧一级入口；低频应用功能集中到独立菜单，剪辑功能不再藏在“更多工具”内。
- 放大顶栏按钮、导航、属性和时间线操作区；修正 Windows 标题栏主题同步及原生按钮安全区，保留浅色构成主义与纯黑夜间主题。
- 通过类型检查、一级导航、窗口边框／缩放／标题栏、快捷开始、顶部提示及属性控件专项；隔离 Electron 实测主题同步、安全区、工具切换、章节标题编辑和撤销。原始测试环境启动及文件监视失败保留在本轮日志中，不作为通过样本。
- 已打包为本轮 Windows 测试版；未执行全量标准链或重新跑长视频。

## [0.2.24-beta.3] - 2026-10-10 — 「切帧」应用图标

- 将用户确认的「被切开的画框」图标概念整理为干净、透明边缘的矢量主稿；浅奶油黄底、黑色画框与朱红切口，移除概念图中的底色纹理。
- 为 Windows 主程序、安装器、卸载器与安装器页眉统一加入多尺寸 ICO，并更新应用内 PNG 图标。旧图标未继续作为 Windows 安装包输入。
- 新 Windows x64 NSIS 测试安装包 580,032,035 字节；打包 exe 与安装器提取出的图标一致。类型检查、图标／打包专项及隔离启动、MCP、设置重启和两种 90 帧 AMF 短导出通过。
- 本轮不代表全量测试、长视频或真实安装／升级验收；安装包未签名，语义向量清理警告仍保留本地索引回退。
- beta.3 交付确认后，将被替代的 beta.1、beta.2 打包目录移入 Windows 回收站，共 2 项、4,860,974,052 字节；9 份历史日志已按版本保存在 `release/historical-logs/`。回收可恢复，未清空回收站；当前 beta.3 安装包、更新文件及图标哈希验证未变。

## [0.2.24-beta.1] - 2026-10-10

- 交付 Windows x64 setup 测试版，包含本机快速剪切、章节标题局部合成、章节动画和本轮稳定性修改。安装包 580,063,207 字节；没有恢复内置 AI 或旧定时长测。
- 新包验证交付后，按授权永久删除被替代的 0.2.23 安装包、blockmap 和旧更新清单，共 3 个文件、580,613,028 字节；精确清单与日志保留，新交付及保护文件哈希一致，未清空回收站。
- 后续清理旧测试副本：两份被新包替代的测试程序、旧界面构建、旧测试报告及两个打包辅助产物，共 6 项、5368 个文件、3,869,348,880 字节。五份历史日志／文档内容已保留，16 个保护文件校验一致；当前安装程序、隔离工程记录、最新验收和未解决问题证据不动。
- 重新构建界面、桌面程序及合成组件。独立目录包体通过启动、MCP 分割并应用、画面渲染、预览设置写入及重启保留；打包程序内两种快导均实际使用 AMD AMF，3 秒视频的完整画面／音频解码和时长检查通过。1905 个界面／合成文件及主程序与本轮构建一致，更新清单校验通过。
- 包体日志仍出现语义向量清理不可用提示：隔离新资料目录未启用 SQLite 向量库，界面代码会捕获失败并使用本地索引路径；本次不宣称语义检索完整验收。此提示未阻止上述剪辑及导出检查。
- 这是未签名测试版；未实际执行安装／覆盖升级，未重跑完整标准链，复杂效果长片仍有未闭环项。先前 20 分钟生成工程 7 分 03.454 秒的结果仅适用于对应普通剪辑工作负载，不保证所有素材和效果的导出速度。

### 本轮开发过程记录（以下状态以记录当时为准，以本节交付结论为最新状态）

- 完整 20 分钟速度验证通过：1080P/30fps 生成工程，40 段剪切、配乐轨、6 个章节文字标题，经生产入口使用 AMD AMF 导出用时 7 分 03.454 秒。36,000 帧完整解码、准确时长、78 处切点／源画面、12 张标题参考及全部 40 段声音混合／同步检查通过；核查时间不计入导出耗时。生成素材不替代真实拍摄素材或复杂效果验收，且整机空闲内存最低采样约 0.4 GiB，不据此宣称所有内存问题已解决。尚未重新打包。
- 经逐文件 SHA256 核对，永久删除 10 份有完整保留副本的重复渲染构建，共 1,531,267,160 字节；日志、映射清单、成片、原素材、当前安装包及未解决问题证据保留。新 20 分钟成片约 1.40 GiB 仍作为当前证据保存，不能把删除量等同于最终磁盘净增量。

- 持续速度短测通过：3 分钟 1080P/30fps 生成工程（6 段剪切、配乐轨、3 个章节文字标题）经实际生产入口使用 AMD AMF 导出，用时 1 分 54.126 秒；5400 帧完整解码、时长、切点、标题参考画面及六段独立声音混合／同步检查通过。保留测试脚本前置失败及色彩参考错误的原始记录，复核沿用同一成片、不重算速度。此结果不代表真实素材、20 分钟整片、全量测试或安装版验收通过，无新安装包。

- 新增默认启用的本机快速剪切：已验证范围内的同尺寸、同帧率 SDR H.264 普通画面直接处理，独立混合配乐；少量文字章节标题只在其出现区间调用现有合成器。硬件编码器按实际执行的 FFmpeg 探测，保留显式关闭开关和不支持效果的兼容路线，不省略效果。
- 修复快速路线缺少 BT.709 色彩标记、分段声音时间戳精度及 AAC 开头定位问题；画面分段不再额外切开连续音频。增加磁盘预算与运行中保护，原始错误不被清理错误覆盖，快速路线失败不再悄悄启动另一轮长导出。
- 正常导出选路接入只读素材预检，分别记录快速剪切、局部合成和旧合成路线的耗时。短片验证覆盖切点、配乐、独奏、范围导出、标题入场、源帧、声音及实际 AMD AMF 编码；详细证据见 release/direct-cut-export-20261010.log。长片、完整标准链、实际界面点击及安装升级验收未完成，无新安装包，不将短测收益外推为长片速度。

- 最新整片检查在普通工程 75% 时失败：验收脚本把渲染进程的 JavaScript 内存人为限制为 512 MiB，日志明确显示达到这个上限；这不是已证实的整机内存耗尽。原失败、未完成输出和采样保留，多层及标准链尚未开始。正在修正测试配置并增加进程内部内存记录，不将扩大测试上限冒充产品内存优化或长视频验收通过。
- 已去除完整验收进程的诊断用小内存上限，实测无渲染探针验证默认内存配置及单工作进程；每五秒同时记录 JavaScript 内存、外部缓冲和进程占用。保留通过结果的续跑支持多次接续并追溯原记录，拒绝失败或缺失证据。专项通过后仅启动一次串行续跑，完整长视频及全量结果仍待完成。
- 最新普通工程已越过原先 75% 的内存上限中断点，但在 77% 因进程占用采样命令失败而被测试保护取消；没有合格整片，多层和全量标准未启动。该命令原有十秒时限，原报告未保留退出码等细节，不能直接认定为超时或系统内存耗尽。现场保留，先修正采样的有限恢复与错误记录，再继续验收。
- 采样查询改为三十秒时限，仅对确认的本地超时恢复一次，并先保存每次失败的退出信息和耗时。身份错误、无效数据、持续失败和记录保存失败仍会停止。Windows 实际短超时恢复及错误路径回归通过；这不删除旧失败，也不冒充整片通过。
- 修复画面验收的参考尺寸：内部检查可请求真正的 1080P 原尺寸画面，并核对尺寸；MCP 默认缩略图和协议不变。Windows 兼容导出改用软件图形合成，避开已观察到的显示驱动超时路径；不改变编辑预览、效果或硬件编码器选择，可能增加合成耗时。已生成并校验新源码构建，完整生产导出与全量复验仍在串行验证，不提前宣称长视频问题已解决。不同图形后端的旧分段禁止混用。
- 实际原尺寸检查通过：普通／多层各三张 1080P 画面的源帧号完全正确，默认缩略尺寸保留。另发现整片验收脚本导入辅助模块时重复注册工作进程，导致同一任务启动两套渲染；已及时停止仅本测试树并修正入口识别，Windows 无渲染探针确认只剩一个接收器。原失败和采样保留，不将这次重复测试当成产品速度或内存结果；完整整片验收仍需继续。
- 2026-10-10 长视频兼容导出在第 51 段出现浏览器截帧失败；同期 Windows 明确记录 AMD 显示驱动停止响应并恢复，以及图形引擎超时报告。浏览器提示的“内存或磁盘不足”是通用错误映射，不能据此认定系统内存用尽。已保存现场并停止本测试树，没有关闭用户程序或修改驱动。测试流程补上这类错误的停止规则，避免继续启动下一组；相关回归通过。完整导出和最新全量标准仍未完成，尚不能标为稳定版。
- 小范围软件渲染诊断发现验收脚本把 640 像素缩略图当成 1080P 原尺寸参考；原失败和正确的缩略画面均保留。完整字幕画面对比需要真正的原尺寸参考，不能通过放宽断言或放大缩略图冒充验收通过。

- 继续核对验收范围发现：当前 12 分钟兼容基准使用独立进程逐段渲染后拼接，软件普通导出入口仍一次渲染完整范围。即使分段成片和全量检查通过，也不能据此宣称实际软件整片导出的内存问题已解决；实际导出入口的长片验收仍需补齐。现有测试继续串行执行，未改动运行中的产品代码或删减检查。

- 修复验收报告的并发写入冲突：内存采样和分段完成记录由同一文件写入队列依次提交，保留调用时快照、原始失败和上一份完整备份。Windows 实测 48 次并发写入，修复前 46 次失败，修复后全部成功且最后两份记录顺序正确；记录写入失败不再因这项竞争误触发资源取消。原长视频失败证据保留，完整长视频和全量复验仍待结果。
- 2026-10-10 10:56 的长视频验收中断与执行服务停止时间吻合；未发现同期重启或内存耗尽记录，不将其归因于产品 OOM。原报告、已完成分段和中断证据保留，完整导出与本次全量复验仍未完成。补充分段续跑：仅显式选择的同源码、同工程、同配置且已记录完成的分段可复用，先完整解码、核对准确时长并校验复制内容；未完成分段重做，不覆盖旧失败证据，续跑耗时不冒充完整导出速度。
- 2026-10-10 用户明确允许不用回收站，直接删除确认无用的旧产物。已审计并永久删除三份 10 月 8 日的重复渲染缓存，共 459,300,548 字节（约 438 MiB）；素材、截图、结果记录、当前安装包及源码校验均保留。约 1.7 GiB 的旧临时目录仍被 Windows 登记为已安装软件，未擅自删除；其他未解决问题证据仍保留。
- 2026-10-10 按用户明确要求，本次验收可显式关闭固定空闲内存门槛；正常测试默认保护不变。仍采样内存、保留磁盘保护、有限缓存、单并发、超时和取消清理。最新类型检查、十项专项和最新源码渲染构建通过；普通／多层工程各 30 秒真实长素材导出通过完整解码、时长、源帧及音画同步检查，三个检查点偏差约 1 毫秒。完整 12 分钟兼容导出已启动，全量标准复验排在其后，尚未完成，不提前标记稳定版。
- 继续验收前补查遗漏的临时目录，发现约 11.22 GiB 的渲染、旧测试副本和测试浏览器数据；尚未删除，归属不明的浏览器目录不作为清理目标。新的长视频验收同时把输出与临时文件放到 D 盘。全项目类型检查、十项专项及最新源码的受保护渲染构建通过；完整标准链和长视频导出仍待结果。
- 两项仅检查静态文字的验证关闭无关的浏览器依赖预构建和文件监视，保留原有断言，避免扫描生成的测试产物；不改变软件功能。
- 2026-10-10 标准链完成 619 项：618 通过，1 项发现横向／纵向选项缺少英文翻译。已补齐并通过翻译与两项修改后的界面验证；保留初次全量失败记录。实际章节／标题／画面动画八组短片及新增转场渲染通过。修复后的类型检查被内存保护取消，完整长视频兼容导出尚未续跑，不标记为稳定版。
- 进一步限制兼容路线的软件编码／解码和滤镜线程，准备及关键画面检查也使用受限缓存；不降低分辨率、码率或效果。十项针对性检查及两秒分段拼接实测通过；延长的 30 秒诊断仍触发内存保护，已保留失败证据并停止较长测试自动重试，尚不能称长视频导出问题已解决。
- 兼容渲染的默认并发改为参考当前空闲内存，低内存时限制解码线程和缓存；这是内存预算，不保证进程总占用上限。长视频分段验收改为等待独立工作进程实际退出，并将资源取消传递到音频拼接和解码检查。
- 修复分段验收中每段 AAC 填充可能累积时长偏移的问题：分段保留准确时长的 PCM 声音，最后统一编码一次。两段一秒短片的完整解码、准确时长与音画标记检查通过；不代表 12 分钟完整兼容导出已经通过。长基准只能使用源文件校验通过的预构建包，不再静默复用旧包或无保护地重新构建。
- 修复标题单独导出时，两条路线底色不同的问题：预览棋盘格不再进入不透明成片，成片使用黑底；透明导出和嵌套序列继续保持透明。最新源码的兼容导出八组短片分两次完成，快捷导出的标题全片和 16 张关键画面对比通过（隔离 Chrome 155、480p；不代表安装版显卡性能或全部效果双路线验收）。本轮仍未打包或发布稳定版。
- 章节动画全部本地内置：标题新增打字、遮罩擦入、柔焦、弹性落定、字距展开；入出和时长可分别设置，文字内容层动画不覆盖片段位置和缩放。字幕默认行为不变。
- 画面新增左右推入、上下滑入、缩放显现、甩入及对应出场；与现有关键帧、裁切、遮罩和淡入淡出组合，短片段按比例缩短动画时长，不改变声音或源素材时间。
- 资源库新增四款可编辑章节卡（留白横线、黑底序号、色块分栏、构成海报），横竖共八个入口，使用已有本地字体，无资源站或新增大型运行依赖。
- 转场目录新增棋盘消散、百叶开合、双向分屏，保留轻量预览提示；修复 GL 转场中源不透明度重复乘两次的问题。三种转场的 160×90 短片完整解码、端点和中段空间形状检查通过，尚不代表整套效果组合及两条导出路线全部验收通过。
- 最新全项目类型检查及 41 项编辑器／导出／GL 针对性检查通过；真实界面的章节卡添加、拖入、改字、动画设置、保存和重开通过。画面动作完整短片与独立无动画版本的 360448 个声音样本完全一致。全部失败、取消和重试记录保留；测试入口覆盖不冒充全量标准测试通过，未重新运行长视频压力测试。
- 补强短片验收：覆盖全部七种画面动作，转场空间检查拒绝把简化淡化误算为成功；构建缓存增加源文件校验，取消时单独记录结果。显式续跑可仅选择未完成用例，报告明确标注部分测试，标准入口仍默认运行全部；资源保护门槛不变，不自动重试。
- 修正超过 16 张关键画面时的验收漏检，按小批串行请求并核对返回数量；短片重叠和一／两帧可见性实际渲染检查通过。首次构建要求更多空闲内存，避免再次启动后很快触发保护。
- 将渲染浏览器配置和取消清理集中到独立模块，保持原有导出接口；相关成功、失败、取消回归及测试入口完整性检查通过，不冒充全量测试通过。
- 修复两帧片段被入出动画完全藏住的问题，极短标题、章节卡和画面保持可读；转场源画面复用同一套位置／缩放／旋转和裁切数值，保留缩放及遮罩顺序，避免切入转场时恢复原始布局。实际导出边界与独立普通片段基准对比通过，覆盖位置／缩放／裁切／遮罩羽化关键帧／透明度。
- 将轨道叠放、连续片段复用、转场窗口、素材时间和声音规则集中到纯合成计划，预览和两条导出路线共用；工程格式和 MCP 协议不变。
- 轻量预览明确标注简化状态，选中片段时按需使用精确效果；加载和精确预览失败不冒充最终画面。
- 取消导出不再触发换路线或软件编码重试；编码及回退同时失败时保留两次错误，保存失败不重新渲染。
- WebCodecs 编码请求与预检保持一致；羽化及羽化关键帧遮罩明确使用兼容渲染，包括嵌套序列。
- 修复空白数据目录首次启动时设置无法写入的问题，独立包体检查不再接受被跳过的设置保存。
- 标准检查补齐至 609 项；测试记录使用完整快照、上一份备份及逐项日志，保留失败、重试和中断。
- 长视频基准验证实际呈现画面及保存后的原素材地址，完整导出增加转场和字幕画面对比；测试不再自动打开日常浏览器。
- 长视频兼容导出测试显式限制媒体缓存，采样可用内存和磁盘，资源不足自动取消且不再开始下一条重型路线；仅续跑兼容路线时不创建新的测试工程。
- 独立 Windows 包体启动、MCP 剪切、渲染及重启检查已通过；缓存受限的 10 秒兼容渲染通过。12 分钟长视频：简单工程 WebCodecs 全片通过；多层 WebCodecs 因羽化 SVG 遮罩不支持而标记为不支持；简单工程兼容路线的 10 秒分段在资源保护线触发时约完成 60%，未生成可验收的完整成片。已保留中断分段和日志，停止自动重试；尚未发布稳定版或通过实际安装／升级验收。

## [0.2.22] - 2026-10-06

- 新增黄黑红构成主义主题和纯黑夜间主题，移除其他配色选项。
- 重绘左人剪刀图标，使其与构成主义主题保持一致。

## [0.2.23] - 2026-10-06

- 集中维护编辑动作的撤销记录、转场整理和重叠保护策略，要求每种原子动作显式分类；不改变现有编辑行为。

## [0.2.21] - 2026-10-04

- 修复非零起点连续视频组的画面时间重复偏移，保留连续片段解码复用。
- 修复羽化遮罩在零尺寸 SVG 视口中使用百分比滤镜边界导致画面消失的问题。
- GL 转场等待目标素材时间就绪后再抓取纹理，避免跨切点拖动后停留在旧画面。
- 预览提供明确的原片／流畅选择；自动模式保留在次级选项，原有默认与设置保持不变。
- 流畅预览显示准备中、就绪及失败计数，支持显式重试；代理只替换预览副本，保存和导出仍使用原素材。
- 重建后的代理使用独立修订地址，避免重试继续复用旧的浏览器/解码缓存。
- 补齐测试链注册，修正 Windows 发布产物命名，打包后自动执行独立目录启动、MCP 编辑、渲染和预览设置跨应用重启检查。
- 扩展生成素材基准，覆盖 12 分钟完整工程、可识别帧号、音画同步标记、实际呈现延迟及两条导出路线。实测结果以验收报告为准。

## [0.2.20] - 2026-10-02

- 修复 0.2.19 安装后无法启动：主进程直接使用的 undici 未声明为生产依赖，导致安装包缺失此模块。
- 打包时检查主进程与原生工作进程的外部运行依赖，要求明确声明且确实包含在 app.asar 中；不再依赖开发目录补齐缺失模块。
- 启动失败提示补充打包遗漏的可能性，不再仅凭缺失文件错误建议添加杀毒软件白名单。

## [0.2.19] - 2026-10-02

> 本版存在安装包缺失 undici 的启动问题，请使用 0.2.20 修正版。

- 恢复首页的「简单剪辑」「添加背景音乐」「粘贴文字稿生成字幕」三个原生快捷入口；每次新建独立工程，并提供导入与本机转写流程提示。
- 外部 MCP 修改确认面板纳入工作区正常布局，限制高度并允许内部滚动，不再浮在预览或时间线上。
- 字幕面板改为内部滚动，避免文字稿输入框自动聚焦时将快捷引导和标签栏挤出可视区域。
- 预打包渲染器改为仅在开发构建时加载 bundler；构建工具、浏览器字体及视觉处理依赖不再重复作为 Node 运行库收集。
- 修复嵌套 ONNX 运行库遗漏平台筛选的问题，Windows x64 安装包不再包含其他系统及 CPU 架构的原生二进制。
- 补齐精简版设置与字幕提示的英文词条，并修正新版检查工具的忽略目录配置；保留本地识别与外部 MCP 功能。
- Windows Setup 安装包由 654,950,784 字节降为 579,814,798 字节（减少约 11.5%）；未更换 Electron 或剪辑渲染引擎。

## [0.2.18] - 2026-09-30

- 左人剪刀改为本地剪辑软件：移除内置 AI 对话、模型/API 设置、AI 改写与翻译、云端生成和内置 Codex/Copilot 后端。
- Codex 通过外部 MCP 读取、剪辑和导出工程；桥接生命周期与聊天面板彻底分离。
- 保留本机字幕识别、字幕列表、粘贴稿对齐、镜头检测、手动剪辑与导出，兼容已有素材和双语字幕。
- 退役 AI API 返回 410；生产构建禁止混入内置模型和生成模块；生成式 AI SDK 不再作为安装版的运行依赖。
- 包含 stale MCP 绑定修复：拒绝继续编辑、释放工程所有权，但不异常关闭传输。
- 工程版本比较忽略临时选择状态，避免旧工程打开后被 MCP 误判为过期。
- 安装版渲染资源排除运行时素材链接，避免携带用户素材及首次启动的符号链接权限错误。

## [0.2.14] - 2026-09-04

### Added / 新增

- **OrcaRouter is now a named LLM provider preset** — configure its Base URL and API key under Settings → Agent model like any other provider and select it as the chat model (contributed in #130).
  **OrcaRouter 现在是具名 LLM 厂商预设**——在 设置 → Agent 模型 里像其他厂商一样配置 Base URL 与 API Key，并可作为聊天模型选择（#130 贡献）。

- **The server now knows the interface language** — the language switch is mirrored into the non-secret `UI_LOCALE` setting, and server-authored text the user reads directly (starting with the remedy on a failed media import) follows it instead of being fixed Chinese.  
  **服务端现在知道界面语言**——语言切换会同步到非敏感设置 `UI_LOCALE`，服务端直接给用户看的文案（先从素材导入失败的补救提示开始）跟随界面语言，不再固定为中文。

### Changed / 变更

- **The desktop app now ships as an asar archive** — startup maps one archive instead of tens of thousands of small files. ffmpeg, ffprobe, the ONNX runtime and the sqlite-vec extension stay unpacked as real files (they are spawned or dlopen'ed by path), and the Remotion compositor is mirrored into the user-data folder on first launch on every platform, as Windows already did, so exports keep working.  
  **桌面端现在以 asar 归档发布**——启动时只需映射一个归档，而不是成千上万个小文件。ffmpeg、ffprobe、ONNX 运行时和 sqlite-vec 扩展保持解包的真实文件（它们要按路径被拉起或动态加载）；Remotion 合成器在首次启动时镜像到用户数据目录（之前只有 Windows 这样做），导出照常工作。

- **A completed agent run tells you which tool calls failed** — a quiet line under the reply and an entry in the run inspector list the failed calls, replacing the failure banner that used to override the model's answer.  
  **Agent 运行完成后会列出失败的工具调用**——回复下方一行灰色提示和运行检查器里的一条记录列出失败的调用，取代之前覆盖模型回复的失败横幅。

- **Downloads are probed at import time** — `download_media` / `push_asset` rows now carry duration, dimensions, fps, audio/video tracks, codecs and quality risks measured by the bundled ffprobe, so the agent no longer spends a `probe_media` call (and, for a URL, a second download) on a file it just imported. An HTML page or truncated file saved under a media extension fails as `not_media` and never enters the pool.  
  **下载即探测**——`download_media` / `push_asset` 的结果行现在自带应用内 ffprobe 测得的时长、宽高、fps、音视频轨、编码和质量风险，Agent 不必再对刚导入的文件调一次 `probe_media`（远程地址还省掉一次重复下载）。以媒体扩展名保存下来的 HTML 页面或截断文件会以 `not_media` 失败，不会入池。

- **Media pool: remove every offline asset in one click, and one notice instead of a per-card "models not installed" badge** — the missing-media banner gains "Remove all offline media" (with the usual confirmation), and when the local music-analysis packs are not installed the pool shows a single line pointing at Settings → Local AI rather than repeating the same badge under every audio and video card.  
  **素材池：一键移除全部失效素材，「模型未安装」只提示一次**——丢失素材横幅新增「移除全部失效素材」（沿用原有确认框）；本地音乐分析模型包未安装时，素材池只显示一行指向 设置 → 本地 AI 的提示，不再在每张音视频卡片下重复同一个角标。

- **In auto-apply mode, timeline edits now land as each tool call finishes** — the tracks change while the agent works instead of all at once when the run ends, the agent continues from the live project (including anything you changed meanwhile), and the run's edits share one change-log row for rollback. Manual approval mode still collects edits into a proposal.  
  **自动应用模式下，时间线编辑现在随每个工具调用实时落地**——轨道在 Agent 工作时就在变化，而不是整轮结束后一次性出现；Agent 从真实工程继续（包括你中途做的改动）；整轮编辑共用一条修改记录，可一键回滚。人工审批模式仍然汇总成提案。

- **Downloaded media now appears in the media pool as soon as each download finishes** — pool imports land after every tool call instead of when the whole run ends, and a user edit made while the agent was downloading is neither blocked nor overwritten; one change-log row per run collects all of them for rollback.  
  **素材下载完立即出现在媒体池**——每个工具调用结束就入池，不再等整轮 Agent 结束；你在它下载期间做的手动编辑既不会被拦住也不会被覆盖；一轮的所有入池记在同一条修改记录里，可一键回滚。

- **The desktop now ships at the density that used to be the "110%" setting** — Settings → Interface → UI scale reads 100% for it. A scale you had saved is converted once at startup so your window keeps its size after updating (110% → 100%, 100% → 90%).  
  **桌面端默认密度改为原来的「110%」**——设置 → 界面 → 界面缩放 里它现在显示为 100%。你之前保存过的缩放会在启动时换算一次（110% → 100%、100% → 90%），更新后窗口内容大小不变。

### Fixed / 修复

- **Bundled product files now resolve inside the packaged app** — probe, sandbox and export looked for `/voice-samples/...`-style paths under the working directory, which is the user-data folder once packaged; the embedded server registers `resources/dist` as a product-asset root, so those paths resolve exactly as in the dev server.  
  **打包版现在能找到内置资源文件**——探测、沙箱和导出之前按启动目录去找 `/voice-samples/...` 这类路径，而打包后启动目录是用户数据目录；内嵌服务现在把 `resources/dist` 注册为内置资源根目录，解析结果与开发服务一致。

- **`probe_media` now runs the ffprobe bundled with the app instead of the e2b cloud sandbox** — on a machine without an E2B key the tool used to fail with "e2b sandbox is not configured" even though import, previews and export QA were already probing locally. Uploads and bundled assets are read in place; a public URL is fetched through the SSRF-safe transport into a temp file first.  
  **`probe_media` 改用应用自带的 ffprobe，不再依赖 e2b 云沙箱**——没有配置 E2B key 的机器上，这个工具之前会报「e2b sandbox is not configured」，而导入、预览、导出质检其实早就在本地跑 ffprobe 了。上传文件和内置素材直接就地读取；公开 URL 先经过防 SSRF 的抓取落到临时文件再探测。

- **A server-side agent run no longer ends with "I couldn't complete the requested operation" under the model's own reply** — when a tool failed and the model then answered, the run was still marked failed and an English template was appended beneath a Chinese answer. The reply is the outcome; the failed call stays visible on its tool card, matching the in-browser runtime. This also lets the documented fallbacks (probe fails → finalize with ingest defaults) complete.  
  **服务端 Agent 运行不再在模型回复下方追加「I couldn't complete the requested operation」**——工具失败后模型已经作答，整轮却仍被判为失败，并在中文回复下面贴一段英文模板。现在以模型的回复为准，失败的调用仍在其工具卡片上可见，与浏览器端运行时一致；也让文档约定的降级路径（探测失败 → 用导入默认值 finalize）能正常完成。

- **Media-pool ratio badges snap to the ratio people actually name** — a 427×240 trailer read "427:240" because the badge reduced the exact pixel fraction; encoders round to codec-friendly sizes, so a frame within 2% of 16:9, 4:3, 1:1, 3:2, 5:4 or 21:9 (and their portrait forms) now shows that name, a small exact fraction such as 7:5 stays, and anything else shows a proportion like 2.40:1. Canvas sizes are exact and unchanged.  
  **素材池比例角标按人们常说的比例显示**——427×240 的预告片之前显示「427:240」，因为角标直接约分了像素分数；编码器会把尺寸凑成编码友好的数值，所以现在与 16:9、4:3、1:1、3:2、5:4、21:9（及其竖版）偏差在 2% 内的都显示该名称，7:5 这类小分数保留，其余显示为 2.40:1 这样的比例。画布尺寸精确，不受影响。

- **A blocked or blackholed media host no longer freezes `download_media`, with or without a proxy** — remote imports are bounded at the connect phase (10s, covering a proxy tunnel and the TLS handshake) and until response headers arrive (30s), then fail as `upstream_unreachable` with a remedy that matches whether a proxy is configured; a batch stops starting new URLs after 75s so it stays inside the run's stream watchdog instead of dying with "Chunk timeout exceeded". Retry now rewinds the failed turn out of both the chat and the model history and re-sends it, rather than stacking a second copy of the message under the error.  
  **被墙或黑洞的素材主机不再让 `download_media` 挂死，有无代理都一样**——远程导入在连接阶段（10s，覆盖代理隧道与 TLS 握手）和收到响应头之前（30s）都有上限，超时以 `upstream_unreachable` 失败并按是否配置了代理给出对应提示；批量下载 75s 后不再开始新地址，避免撞上运行流看门狗而整轮以「Chunk timeout exceeded」失败。「重试」现在会把失败那轮从聊天与模型历史中回卷后原样重发，而不是在错误下面再叠一条同样的消息。

- **Context-window overflows now recover silently instead of failing the turn (#131)** — the server retries an overflowing turn by compacting the history, then shrinks the output reservation, before surfacing anything. The output reservation is request-aware from the start: a huge-output model (e.g. a 500k-output Grok) no longer starves the input budget on short requests, and stale large tool results are mechanically replaced with one-line stubs only when the conversation is actually under pressure — healthy sessions keep their full history. Oversized tool-call inputs in the recent tail are rescued by replacing their input instead of dead-ending in a retry loop, and when every stage still fails, the overflow guidance now follows the UI language instead of always rendering Chinese.
  **上下文窗口溢出现在静默自愈，不再直接失败本轮（#131）**——服务端先压缩历史重试，再缩小输出预留，都不行才向用户报错。输出预留从一开始就按请求量计算：超大输出模型（如 500k 输出的 Grok）不会再在短请求上挤占输入预算；陈旧的大型工具结果只在会话真正吃紧时才机械替换为一行 stub——健康会话的历史保持原样。近期窗口里超大的工具调用参数会替换其 input 而不是陷入重试死循环；全部手段用尽后的溢出引导也跟随界面语言，不再永远显示中文。

- **Music analysis failures now carry an actionable next step (#134)** — when the required model packs are missing, the tool result names the missing packs and the settings route, and the failed tool row in chat shows an install button that opens the model-pack page directly; the music skill guides the `detect_beats` fallback (BPM + beat frames only) while the packs stay uninstalled.
  **音乐分析失败现在自带可操作的下一步（#134）**——所需模型包缺失时，工具结果会列出缺失包与设置路径，聊天里的失败工具行会出现「去设置安装」按钮，直接打开模型包页面；技能指引在模型包未安装时引导 `detect_beats` 降级方案（仅 BPM 与节拍帧）。

- **Schema validation errors now name the offending field** — a rejected `edit_item` call used to say only "/ must NOT have additional properties" with no hint about which field was extra, so the agent retried the same shape and the edit never landed (#135). The error now reads `/ must NOT have additional properties: "itemId"`, letting the model self-correct on the next attempt.
  **Schema 校验错误现在点名违规字段**——被拒的 `edit_item` 调用过去只说「/ must NOT have additional properties」而不提示多出来的是哪个字段，模型只能原样重试，编辑永远落不了轨（#135）。现在错误会显示 `/ must NOT have additional properties: "itemId"`，模型下一次尝试即可自我修正。

- **Large v3 native transcription resolves its models from the shared catalog (#133)** — desktop native ASR for the large-v3 tier now loads through the same catalog path as the other tiers instead of a hardcoded resolution.
  **Large v3 本地转写从共享模型目录解析模型（#133）**——桌面端 large-v3 档位的本地 ASR 现在与其他档位一样走共享目录解析，不再使用硬编码路径。

- `load_skill` no longer rejects a recoverable call with "Pass either file or files, not both." before the skill is ever read. Models routinely emit both selectors at once — a blank `file` beside a real `files` array, `files: []` beside a real `file`, or paging numbers with no `file` — and every such call died in argument validation, stalling bundled and custom skills alike. The arguments are now normalized before the shared invocation boundary validates them against the tool schema — the schema's `files.minItems`, `file: string` and `offset: integer` rules would otherwise reject `files: []`, `file: null` or `offset: "0"` before any tool code ran. Blank and null selectors are dropped, empty or all-blank `files` arrays fall back to the initial load, a bare string on `files` becomes a one-file batch, integer-looking strings become integers, and paging numbers are discarded when no `file` remains. When both selectors survive, only a non-zero `offset` keeps the paged file (a continuation worth preserving); `offset: 0` on SKILL.md repeats what the initial load already returned, so the batch wins. The prompts that taught the merged shape are fixed with it — the tool description, the skill-library index, and the result notes now state one selector per call instead of naming both paths in a single sentence — and each remaining rejection carries a concrete corrected call, so the same arguments are never the obvious thing to re-send.
  `load_skill` 不再在读取技能之前就以「Pass either file or files, not both.」拒绝一个本可恢复的调用。模型经常同时给出两个选择器——空字符串 `file` 与真实 `files` 数组并存、`files: []` 与真实 `file` 并存，或只有分页参数而没有 `file`——这些调用全部死在参数校验里，内置技能和自定义技能一样中招。现在参数会在共享调用边界按工具 schema 校验**之前**先归一化——否则 schema 的 `files.minItems`、`file: string`、`offset: integer` 会在任何工具代码运行前就拒掉 `files: []`、`file: null` 或 `offset: "0"`。空值与 null 选择器被删除，空数组或全空字符串的 `files` 回退为初次加载，`files` 上的裸字符串视为单文件批量，形如整数的字符串转为整数，没有 `file` 时分页参数被丢弃。两个选择器同时存活时，只有非零 `offset` 才保留分页文件（那是值得保留的续读）；`offset: 0` 打在 SKILL.md 上只是重复首轮加载，所以批量胜出。诱发该形状的提示词一并修正——工具描述、技能库索引与返回 note 改为「每次调用只用一个选择器」，不再把两条路径写进同一句话——并且每个仍然失败的请求都会带上明确的修正调用，避免原样重发同一组错误参数。

- Agent failures no longer hide behind "No output generated. Check the stream for errors." The server turn read the model stream but dropped its `error` chunks, so the provider's real `APICallError` — status code, response body, and the proxy's actionable message ("认证失败，请检查 API Key" / "额度不足" / "接口或模型不存在") — was discarded, and the turn died on the AI SDK's generic fallback instead. Retrying could only reproduce it. The real error now reaches the chat. Two failures it was masking are fixed with it: failure classification compared with `instanceof` against a class from a second copy of `@ai-sdk/provider`, so every provider error fell through to UNKNOWN and was never retried; and a genuinely empty model stream is now classified `EMPTY_RESPONSE` and retried instead of surfacing that same opaque sentence.
  Agent 报错不再被「No output generated. Check the stream for errors.」挡住。服务端读取模型流时丢弃了其中的 `error` 分片，厂商真正的 `APICallError`——状态码、响应体，以及代理生成的可操作提示（「认证失败，请检查 API Key」/「额度不足」/「接口或模型不存在」）——被一并扔掉，这一轮改为死在 AI SDK 的兜底文案上，重试只能复现同样一句。现在真实报错会直接显示在对话里。同时修掉它掩盖的两个问题：失败分类用 `instanceof` 比对了来自第二份 `@ai-sdk/provider` 的类，导致所有厂商错误落入 UNKNOWN 且从不重试；模型确实返回空流时现在归类为 `EMPTY_RESPONSE` 并自动重试，而不是抛出同一句看不懂的话。

## [0.2.13] - 2026-08-31

### Fixed / 修复

- Closing any window on Windows no longer pops "A JavaScript error occurred in the main process — Object has been destroyed": the renderer-recovery disposer ran inside the window's own `closed` handler and touched the already-destroyed `webContents`. macOS was unaffected only because the recovery is Windows-gated, which is exactly why it escaped testing. The same uncaught exception's modal dialog is what deadlocked the release smoke's teardown.
  Windows 关闭任意窗口不再弹出「A JavaScript error occurred in the main process — Object has been destroyed」：渲染器恢复的卸载器在窗口自身的 `closed` 事件里访问了已销毁的 `webContents`。macOS 因恢复逻辑按平台门禁短路而不受影响——这也正是它逃过验证的原因。同一未捕获异常的模态弹窗正是发版冒烟收尾死锁的真身。

## [0.2.12] - 2026-08-31

### Added / 新增

- Inspector **Crop Left / Right / Top / Bottom** under Clip properties → Basic → Transform (below Corner). Values are composition pixels; cropped pixels are fully transparent. Agents call this **flex crop** / **flexcrop** via `edit_item` `transform.crop` or `transform.flexCrop: { left, right, top, bottom }` in pixels (`null` clears). Not a timeline trim. Contributed by @J160KU.
  检查器「裁左 / 裁右 / 裁上 / 裁下」位于片段属性 → 基础 → 变换（圆角下方）。数值为画布像素，裁掉的区域完全透明。Agent 术语为 **flex crop** / **flexcrop**：`edit_item` 的 `transform.crop` 或 `transform.flexCrop: { left, right, top, bottom }`（像素；`null` 清除）。不是时间线裁剪。由 @J160KU 贡献。
- Local transcription gains a **Whisper Large v3 Turbo** tier (#127): near large-v2 quality at a fraction of the decode cost. Desktop runs the 574MB GGML build natively; the browser uses the word-timestamp ONNX export (~1.05GB).
  本地转写新增 **Whisper Large v3 Turbo** 档（#127）：接近 large-v2 的质量、远低于它的解码开销。桌面端本地运行 574MB GGML 模型；浏览器端使用带词级时间戳的 ONNX 导出（约 1.05GB）。

<p align="center">
  <img src="assets/readme-pic/flexcrop-inspector.png" alt="FlexCrop inspector: preview edges 1–4 match Crop Left, Crop Right, Crop Top, and Crop Bottom sliders" width="920" />
</p>

### Fixed / 修复

- **Windows local transcription never actually ran** (#120): packaging moved `whisper-cli.exe` away from its DLLs, so the process died instantly with a bare exit code for every model size. The executable now ships beside its libraries — verified both ways on a real Windows runner. Linux had the same layout fault and is fixed the same way.
  **Windows 本地转写此前从未真正运行过**（#120）：打包把 `whisper-cli.exe` 和它的 DLL 分开放置，任何模型尺寸都会立刻以裸退出码失败。现在可执行文件与库同目录（在真实 Windows runner 上双向验证）；Linux 存在同样的布局问题，一并修复。
- Browser Whisper word timestamps no longer drift from the prefix-alignment bug, and the hallucination-suppression list is active again — transformers.js upgraded to 4.2.0 (#109).
  浏览器 Whisper 词级时间戳不再受前缀对齐问题影响，幻听抑制列表重新生效——transformers.js 升级到 4.2.0（#109）。
- Stopping an agent run and immediately sending the next task no longer loses the new answer: late results from the cancelled run settled with the new run's credentials and tore its stream down (#125). Every run now carries an immutable identity, and stale callbacks are fenced.
  停止 Agent 任务后立刻发送新任务不再丢失新回答：被取消任务的迟到结果曾借用新任务的凭证结算并连带关闭其事件流（#125）。现在每个任务携带不可变身份，过期回调被栅栏拦下。
- One failed proposal apply no longer silently disables every later apply in the session — the symptom behind "the agent says done but the track is empty" (#129).
  一次失败的 proposal 应用不再静默禁用会话内之后的所有应用——即「Agent 说完成了但轨道是空的」的元凶（#129）。
- The floating transcript window no longer opens blank on slow machines: its payload was push-only and the push could beat the page's listener; the window now also pulls on mount.
  浮动文字稿窗口在慢机器上不再打开即空白：载荷原先只推送一次、可能早于页面监听器注册；现在窗口挂载后会主动拉取。
- Preview orange outline, clip-path cut, and rotation pivot stay aligned: the preview wrapper uses the stage content box and a single composition scale so Remotion does not letterbox on Y under the overlay.
  预览橙框、裁切与旋转轴对齐：预览容器按舞台 content box 与单一画布比例适配，避免 Remotion 在 overlay 下上下加黑边。

- A project this build could not read is no longer overwritten by the next save: reads now report missing and unreadable separately, the editor offers retry instead of silently starting from an empty document, a failed bootstrap merge no longer deletes the local project index, and orphan media cleanup no longer purges everything when the index is momentarily empty.
  本版读不懂的工程不会再被下一次保存覆盖：读取区分"不存在"与"读不出"，编辑器给出重试而不是静默从空文档开始；引导合并失败不再删除本地工程索引；索引短暂为空时，孤儿素材清理不再清空全部素材。
- Version history, export history, templates and the job registry now preserve records this build cannot parse instead of dropping them on the next write, so opening a project in an older build no longer discards what a newer one wrote.
  版本历史、导出历史、模板与任务注册表在写回时保留本版解析不了的记录，不再丢弃——用旧版打开工程不会再抹掉新版写入的内容。
- Multicam and link groups with a slightly out-of-range field are repaired rather than discarded, and per-angle evidence is no longer required for the whole group to survive.
  多机位与链接组的轻微越界字段改为修正而非整组丢弃，且不再要求每个角度都带证据才能保留。
- Browser fast export no longer fails on media that is simply slow to open. It inherited Remotion's 30-second per-frame default while the local renderer allowed far more, so the same project could fail on one engine and render on the other; both now share a ten-minute per-frame budget, which bounds a single stuck frame and never the export as a whole.
  浏览器快导不再因素材"打开慢"而失败。此前它沿用 Remotion 的 30 秒单帧默认值，而本机渲染器的预算宽得多，导致同一工程在一个引擎失败、在另一个引擎正常；现在两条路径共用 10 分钟单帧预算，该预算只约束单帧卡死，不限制导出总时长。
- Exports started by the Agent no longer report failure for files that had already been written; the download helper reached the browser through `window`, which does not exist in the tool runtime.
  Agent 发起的导出不再对已经写出的文件报失败——下载辅助函数经由 `window` 访问，而工具运行时没有 `window`。
- FCPXML export now emits a time map for speed-changed clips, and asset collection no longer decides a clip's video/audio makeup from the first item alone.
  FCPXML 导出为变速片段写入 timeMap；素材收集不再仅凭第一个片段判定整体的视频/音频构成。
- An unknown caption template id falls back to the plain style instead of breaking the preview, and bilingual caption translations are marked stale when their timing changes instead of keeping absolute times.
  未知字幕模板 id 回退到 plain 样式而不是让预览崩溃；双语字幕在时间轴变化后标记为过期，不再固化绝对时间。
- Agent runs no longer dispatch the same instruction twice on a rapid double send, tool arguments are bounded so an out-of-range motion-graphic size cannot freeze the tab, model-supplied internal `__` fields are stripped before execution, and a tool that fails midway rolls its draft back instead of leaving a forked one.
  Agent 运行不再因快速双击发送而重复派发同一指令；工具参数加上界，越界的 MG 尺寸不会再冻结标签页；模型传入的内部 `__` 字段在执行前剥离；工具中途失败会回滚草稿而不是留下分叉。
- Transcript word clicks seek to the right frame under a reordered play order, and local ASR no longer falls back to transcribing the whole video.
  在调整播放顺序后，点击文字稿词语可跳转到正确帧；本地 ASR 不再回退成整段视频转写。
- Chat and version writes that fail now surface a toast instead of only a console error.
  聊天与版本写入失败会给出提示，而不是只打一条控制台错误。
- Completed the Russian transcription language labels.
  补全俄语转写语言标签。

### Performance / 性能

- First load dropped from about 3062 KB (900 KB gzip) to 689 KB (198 KB gzip). React was being pulled into the Remotion chunk, so the project list downloaded a 2 MB video renderer it never used; all four locale dictionaries shipped in the entry chunk, so every user parsed three languages they cannot read; and ten dialogs were imported eagerly although each renders only once opened. Dialogs and the non-active languages now load on demand and warm on idle, so opening them stays instant.
  首屏从约 3062 KB（900 KB gzip）降到 689 KB（198 KB gzip）。此前 React 被打进 Remotion 分块，工程列表要下载 2 MB 的视频渲染器却从不使用；四份语言词典全部进入入口分块，每个用户都要解析三种读不懂的语言；十个对话框被静态引入，而它们只有打开时才渲染。现在对话框与非当前语言按需加载并在空闲时预热，打开依然瞬时。
- Moving the pointer across the timeline now updates once per displayed frame instead of once per pointer report: 60 pointer moves went from 890 DOM mutations in 292 ms to 250 in 125 ms.
  在时间线上移动指针改为每显示帧更新一次，而不是每个指针事件更新一次：60 次移动从 890 次 DOM 变更 / 292 ms 降到 250 次 / 125 ms。
- Long transcripts skip layout for off-screen speech blocks: a 9000-word transcript went from 34.29 ms of layout to 0.64 ms, with text selection across off-screen blocks unaffected.
  长文字稿跳过屏幕外语音块的布局：9000 词文字稿的布局耗时从 34.29 ms 降到 0.64 ms，跨屏幕外块的文本选择不受影响。
- Reduced hot-path overhead in the editor store, sequence-graph validation, transcript rendering and agent stream persistence.
  降低编辑器 store、序列图校验、文字稿渲染与 Agent 流式持久化的热路径开销。

### Security / 安全

- Media read paths (`/media/uploads`, upload listing, presigned reads, media preview, and the desktop static file server) now require the same local request shape the write paths already did.
  素材读取路径（`/media/uploads`、上传列表、预签名读取、媒体预览与桌面端静态文件服务）现在与写入路径一样要求相同的本机请求形态。
- Server errors returned to the browser no longer carry absolute filesystem paths, and skill execution rejects inline interpreter invocations.
  返回浏览器的服务端错误不再携带绝对文件系统路径；技能执行拒绝内联解释器调用。

## [0.2.11] - 2026-08-25

### Added / 新增

- Added an end-to-end Agent livestream clipping workflow that analyzes multimodal evidence, creates multiple named source-linked Sequences, verifies each cut, tracks background rendering in the editor, and automatically saves approved clips to My Media with source provenance.
  新增端到端 Agent 直播切片工作流：综合分析多模态证据，批量创建命名且保持源素材引用的独立 Sequence，逐个验证切片，在编辑器中跟踪后台渲染，并将审核通过的成片连同来源信息自动保存到“我的素材”。

## [0.2.10] - 2026-08-24

### Added / 新增

- Added xAI Grok as a built-in Agent provider (grok-4.6 default, OpenAI-compatible API at api.x.ai), with the standard settings page, API key configuration, connection testing, model discovery, and model-capability catalog entries.
  新增 xAI Grok 内置 Agent 供应商（默认 grok-4.6，api.x.ai OpenAI 兼容接口），提供标准设置页、API Key 配置、连接测试、模型发现与模型能力目录条目。
- Added xAI subscription sign-in (SuperGrok / X Premium+): login is owned by the official Grok CLI (`grok login`); OpenChatCut imports the session server-side, refreshes it automatically through auth.x.ai, and streams Grok over the subscription token. Session credentials never reach the browser, and the API-key provider remains available as a fallback.
  新增 xAI 订阅登录（SuperGrok / X Premium+）：登录由官方 Grok CLI 负责（终端运行 grok login），OpenChatCut 在服务端导入会话并经 auth.x.ai 自动续期，以订阅会话令牌运行 Grok。会话凭据不会进入浏览器，API Key 供应商继续作为兜底。
- Added xAI Grok Imagine image and video generation (`grok-imagine` / `grok-imagine-video`): settings pages, connection tests, agent tool schemas, skill references, and the generation job pipeline all carry xAI as a first-class provider. Images are returned as base64 (no CDN download); video runs through the async job model with proxy-aware result downloads. Auth prefers the subscription session and falls back to `LLM_XAI_API_KEY`.
  新增 xAI Grok Imagine 生图与生视频（`grok-imagine` / `grok-imagine-video`）：设置页、连接测试、Agent 工具 schema、技能参考与生成任务管线均把 xAI 作为一等供应商。生图以 base64 返回（免 CDN 下载）；生视频走异步任务模型，结果下载支持代理。鉴权优先订阅会话，回退 `LLM_XAI_API_KEY`。
- Added local Silero VAD (onnx-community silero-vad ONNX via onnxruntime-web) as the silence-removal evidence runner: with `VITE_ENABLE_VAD_SILENCE_REMOVAL` enabled, silence trimming only removes spans the model confirms are non-speech. The flag stays off by default; the model loads lazily on first use.
  新增本地 Silero VAD（onnx-community silero-vad ONNX，经 onnxruntime-web 推理）作为静音删除的证据来源：开启 `VITE_ENABLE_VAD_SILENCE_REMOVAL` 后，仅删除模型确认不含语音的静音段。开关默认关闭，模型首次使用时才加载。

### Fixed / 修复

- Export delivery now uses canonical extensions for H.264, VP8, and ProRes, rejects empty artifacts before commit, serializes export-history writes, and coalesces rapid duplicate starts for the same destination.
  导出现统一使用 H.264、VP8 与 ProRes 的标准扩展名，在写入目标前拦截空制品，串行化导出历史写入，并合并短时间内指向同一目标的重复导出。

## [0.2.9] - 2026-08-20

### Added / 新增

- Desktop native inference now records CPU/GPU capabilities and selects CoreML/Metal, DirectML, CUDA, WebGPU, or CPU per supported workload; Linux packages now include the native inference workers and ONNX Runtime.
  桌面端原生推理现会记录 CPU/GPU 能力，并按工作负载选择 CoreML/Metal、DirectML、CUDA、WebGPU 或 CPU；Linux 安装包同步内置原生推理 worker 与 ONNX Runtime。

### Fixed / 修复

- Desktop imports again create durable managed media copies, keeping preview, normalization, and server-side export reachable after the original file moves or a removable volume is disconnected.
  桌面端导入恢复为可持久的受管素材副本，原文件移动或移动磁盘断开后，预览、规范化与服务端导出仍可访问素材。
- Media processing now applies software encoder thread limits to output encoders, keeps CFR compatibility normalization for large VFR sources, routes probes through the shared low-priority launcher, and releases settled multipart metadata queues.
  媒体处理现会将软编码线程上限应用到输出编码器，为大型 VFR 素材保留 CFR 兼容性转换，通过共享低优先级启动器执行探测，并及时释放已结束的分片元数据队列。
- The Agent run inspector refreshes its sidecar when opened, so the newest run, tool result, and context metrics appear immediately without reloading the editor.
  Agent 运行检查器打开时会刷新旁车记录，无需重新加载编辑器即可显示最新运行、工具结果与上下文指标。

## [0.2.8] - 2026-08-20

### Added / 新增

- Atlas Cloud text-to-music and Sonilo video-to-music/video-to-SFX providers are available from settings and native Agent tools, including asynchronous job recovery and license sidecars.
  新增 Atlas Cloud 文生音乐与 Sonilo 视频配乐/视频音效，可从设置和 Agent 原生工具调用，并支持异步任务恢复与许可证旁车文件。
- The Agent now surfaces missing creative capabilities with an in-editor settings entry and returns actionable diagnostics for unavailable editing tools.
  Agent 现在会提示缺失的创作能力、提供编辑器内设置入口，并在编辑工具不可用时返回可执行的诊断步骤。

### Fixed / 修复

- Windows H.264 export now probes and uses NVIDIA NVENC, Intel Quick Sync, or AMD AMF when available, preserves automatic libx264 fallback, and avoids hardware-frame/CPU-filter conflicts during frame-rate conversion.
  Windows H.264 导出会探测并优先使用 NVIDIA NVENC、Intel Quick Sync 或 AMD AMF，保留 libx264 自动回退，并修复帧率转换中的硬件帧与 CPU 滤镜冲突。
- External MCP registration now keeps a stable token and fallback port across desktop restarts, including first-launch race handling and per-profile isolation.
  外部 MCP 注册的令牌与备用端口现可跨桌面端重启保持稳定，并处理首次启动竞态与多 profile 隔离。
- Sonilo source matching, streamed uploads, response parsing, and persisted sound jobs were hardened so large inputs and interrupted sessions recover predictably.
  加固 Sonilo 素材匹配、流式上传、响应解析和音效任务持久化，使大素材与中断会话可稳定恢复。

## [0.2.7] - 2026-08-17

### Added / 新增

- Marking mode: while playing, the playhead follows the audible media element's own clock (with audio output-latency compensation), so beat markers stay locked to the sound even when the main thread stalls (#90).
  打标记模式：播放时播放头跟随音频元素自身时钟（含音频输出延迟补偿），主线程卡顿时节拍标记仍与听到的声音对齐（#90）。

### Fixed / 修复

- Server-run drafts failed with 'could not be persisted' after a tab switch or browser restart — the run capability was stored in sessionStorage (per-tab, wiped on close). It now persists in localStorage, and the draft error message carries the actual reason (403 capability lost / 404 run gone).
  切换标签页或重启浏览器后 server-run 草稿报"could not be persisted"——运行凭证原本存在 sessionStorage（按标签页隔离、关闭即清）。现改存 localStorage，且草稿报错附带真实原因（403 凭证丢失 / 404 运行不存在）。

## [0.2.6] - 2026-08-17

### Added / 新增

- Transition badges on the timeline gain a right-click menu: five duration presets (0.2/0.3/0.5/1/2s) and remove-transition, without hunting through clip effect lists (#88).
  时间线转场角标新增右键菜单：五档时长预设（0.2/0.3/0.5/1/2 秒）与删除转场，不用再去片段特效列表里翻找（#88）。
- Renderer GL backend now resolves per platform: angle (Metal/D3D) on macOS/Windows, angle-egl on Linux, with CC_RENDER_GL override for diagnosis. GPU compositing benchmarked ~2.2x faster than software.
  渲染 GL 后端按平台解析：macOS/Windows 用 angle（Metal/D3D），Linux 用 angle-egl，支持 CC_RENDER_GL 覆盖诊断。实测 GPU 合成比软件渲染快约 2.2 倍。

### Fixed / 修复

- Snapshot model ids (qwen3.7-plus-2026-05-26 style) now resolve to their base catalog entry, and the unknown-model fallback is grounded in the catalog (context 409,600 / output 65,536) with an in-editor estimate hint — no more 'request is too large' for catalog misses.
  快照式模型 ID（如 qwen3.7-plus-2026-05-26）现匹配到基座条目；未知模型兜底值按目录统计校准（上下文 409,600 / 输出 65,536）并在编辑器提示估算——目录外模型不再报"request is too large"。
- project-store.verify redirects USERPROFILE on Windows so the check uses its temp root (#89).
  project-store.verify 在 Windows 上重定向 USERPROFILE，检查使用临时根目录（#89）。

## [0.2.5] - 2026-08-17

### Added / 新增

- User-adjustable UI scale (80%–150%) in Settings → 界面, with Ctrl/Cmd + Plus/Minus/0 zoom shortcuts persisted to the keystore; composes with the automatic shrink-to-fit window scaling (#85).
  设置 → 界面新增 UI 缩放（80%–150%），支持 Ctrl/Cmd + +/-/0 快捷键并持久化；与窗口自动收缩缩放组合生效（#85）。
- End-to-end CI coverage for agent local-path import: whitelist containment, tool schema, browser gate, and a real main-process import chain (fingerprint, copy, probe, dedupe) run on every release (#84).
  Agent 本地路径导入的端到端 CI 覆盖：白名单、工具 schema、浏览器降级、真实主进程导入链（指纹/副本/探测/去重），每次发版执行（#84）。

### Fixed / 修复

- Editor bridge heartbeat dropped offline (connected:false) when the desktop window was minimized or covered — Electron background throttling now disabled on both editor windows, verified at runtime in the platform smoke tests (#86).
  桌面窗口最小化或被遮挡时编辑桥心跳掉线（connected:false）——两个编辑窗口均关闭 Electron 后台节流，并在三平台 smoke 中做运行时断言（#86）。
- UI consistency pass: off-scale corner radii unified to the 0/2/4/6 scale, stray hardcoded colors (#f77, #e5866a, #a63d38) moved to --cc-* tokens so skins stay consistent.
  UI 一致性修复：非标圆角统一到 0/2/4/6 标度，残留硬编码颜色改用 --cc-* token，换肤保持一致。

## [0.2.4] - 2026-08-16

### Added / 新增

- Media-pool transcription: per-card transcribe button with live status badges, batch transcription from the asset menu, and an auto-transcribe-on-ingest policy (off / local engine / all engines) that protects cloud budgets by default.
  媒体池级转写：卡片转写按钮与实时状态徽章、右键批量转写、导入后自动转写开关（关/仅本地引擎/全部引擎，默认仅本地，保护云端额度）。
- Transcript reader in the media pool: read the full transcript with timestamped paragraphs, copy full text, and step across every transcribed asset — in-page floating panel on web, independent draggable desktop window in the Electron build.
  媒体池文字稿查看：按段落与时间戳通读全部转写稿、一键复制全文、跨素材上/下条切换——网页端为可拖浮层，桌面端为可脱离主窗口的独立浮窗。
- Document attachments: drag md/txt/srt/csv into the composer, lazy-load docx (mammoth) and pdf (pdfjs-dist) parsing (#84).
  文档附件：md/txt/srt/csv 直接拖入输入框，docx/pdf 懒加载解析（#84）。
- Local-path media import for the agent: import_asset / import_folder tools gated by the AGENT_IMPORT_ROOTS whitelist (#84).
  Agent 本地路径导入：import_asset / import_folder 工具 + AGENT_IMPORT_ROOTS 白名单（#84）。
- hf-cdn.sufy.com as a high-speed model download fallback source.
  新增 hf-cdn.sufy.com 高速模型下载源。
- User-selectable project storage location with safe media relocation; isolated development profiles stay isolated, and active SQLite stores are explicitly kept in place until snapshot-based relocation is available.
  工程存储位置可自定义并安全迁移素材；隔离开发 profile 保持隔离，已启用的 SQLite 工程库会明确留在原目录，等待后续快照式迁移。
- followup answers and run timing persist across reloads; server-run output flushes every 2s so reloads keep it.
  followup 答案与运行计时跨刷新持久化；服务端运行输出每 2 秒落盘，刷新不丢。

### Fixed / 修复

- Rotation-coded portrait footage (iPhone-style) was recognized as 16:9; the probe now honors rotation side-data/tags and reports the displayed aspect.
  旋转元数据的竖拍素材（iPhone 风格）被识别为 16:9；探测现按 rotation 元数据报告显示宽高比。
- FCPXML exports now include pathurl with native UTF-8 paths so DaVinci Resolve relinks Chinese-named media (#27).
  FCPXML 导出新增原生 UTF-8 路径的 pathurl，达芬奇可自动重连中文名素材（#27）。
- Server-run capability overrides are applied on the agent run path (#81).
  服务端运行路径应用能力覆盖（#81）。
- Shared-store fallback degrades safely when remote bootstrap fails; editor leases refresh during long polls (#63/#70/#71).
  共享存储降级在远端引导失败时安全回退；编辑器租约在长轮询期间刷新（#63/#70/#71）。
- Pool card control buttons (favorite / menu / transcribe) were swallowed by the card click-capture — clicks now reach them.
  媒体池卡片操作按钮（收藏/菜单/转写）被卡片点击捕获吞掉——点击现已正常到达。

## [0.2.3] - 2026-08-14

### Added / 新增

- download_media and push_asset accept unlimited URL batches (the previous 4-URL cap forced the model to split calls; the server handles one URL per request and has no batch limit).
  download_media 与 push_asset 不再限制批量 URL 数量（原 4 条上限强制模型拆分调用；服务端按单 URL 处理且无批量限制）。
- Server runs now surface model reasoning in the chat Thinking Process block: native reasoning streams and inline <think>/<thinking> content forward as thinking-delta events, accumulate into the assistant message, and survive reloads.
  服务端执行路径恢复思考过程显示：原生推理流与内联 <think>/<thinking> 内容以 thinking-delta 事件转发、累积进助手消息，并跨刷新恢复。
- Long tool execution reports live progress on the chat status line (local ASR model load/download, cloud transcription polling status and elapsed wait).
  长耗时工具执行在聊天状态行实时显示进度（本地 ASR 模型加载/下载、云端转写轮询状态与已等待时间）。

### Fixed / 修复

- AI SDK chunk/step timers abort with a TimeoutError DOMException that was classified as non-retryable; transient provider stalls now retry automatically instead of failing the whole run after a silent 120s wait.
  AI SDK 分块/步骤计时器抛出的 TimeoutError 此前被归为不可重试；瞬时上游断流现在自动重试，不再静默等待 120 秒后整轮失败。
- A model calling a tool it used earlier in the conversation no longer fails with "Tool is not active for this request": canonical-but-inactive tools are admitted at execution time (activation is a token optimization, not a security boundary).
  模型调用对话早前用过、但当前请求未激活的工具不再报 "Tool is not active"：目录内但未激活的工具在执行时自动补激活（激活只是 token 优化，不是安全边界）。
- Missing-audio-track errors now spell out the exact edit_track create call instead of the ambiguous "call edit_track action=list", which models misread as track tools being unavailable.
  缺失音轨错误现在给出明确的 edit_track create 调用方式，替代易被模型误解为"轨道工具不可用"的模糊提示。
- The chat status line showed "writing arguments…" during tool execution (the server never streams argument deltas); it now shows "running…" or the live progress note.
  工具执行阶段聊天状态行此前误显示"正在编写参数…"（服务端从不流式推送参数）；现在显示"正在执行…"或实时进度。

## [0.2.2] - 2026-08-13

### Added / 新增


- Server-side execution is now the only Agent run path: the browser-side model loop is removed, Codex turns and vision image attachments flow through the server, and chat, runtime sidecar, drafts, settlements and proposals persist server-side through a single-writer ledger that survives refreshes and service restarts.
  服务端执行现为 Agent 唯一运行路径：浏览器端模型循环已移除，Codex 回合与视觉图片附件全部经由服务端，聊天、运行时账本、草稿、结算与提案通过单写者账本在服务端持久化，可跨刷新与本地服务重启恢复。
- The Agent loop no longer caps tool turns: the model decides when the task is done. Long runs are protected by transient-LLM-error retries (rate limit, timeout, 5xx, transport), parallel execution of read-only tools behind an exclusive barrier for mutating tools, pressure-driven context compaction with an automatic retry on context-window overflow, recovery closers for interrupted tool calls, and a rolling event window so long runs never die on the event cap.
  Agent 循环不再限制工具轮次，由模型自行决定任务完成时机。长运行由以下机制保护：瞬时 LLM 错误重试（限流/超时/5xx/网络）、只读工具并行执行（写工具独占屏障）、按压力触发的上下文压缩（超上下文自动压缩并重试一次）、中断工具调用的恢复闭合事件，以及滚动事件窗口——长运行不再因事件上限而终止。
- External MCP sessions now close durability and security gaps found by full-tool e2e testing: handoff-token upload admission, registry revision adoption after settlement, owner-gone session cleanup, same-window revision rebinding, and strict external session control tools.
  外部 MCP 会话补齐全工具端到端实测发现的持久化与安全缺口：handoff 令牌上传准入、结算后注册表版本采纳、主人离开后的会话清理、同窗口版本重绑定，以及严格的外部会话控制工具。
- Desktop native ASR inference auto-enables in the Electron shell (opt-out), browser transcription defaults to the base tier, and cross-origin isolation enables threaded wasm in the browser.
  Electron 桌面端默认启用原生 ASR 推理（可关闭），浏览器转写默认使用 base 档位，跨域隔离让浏览器启用多线程 wasm。
- Text-only models now strip image attachments before the request instead of failing, and the output token budget follows the selected model.
  纯文本模型在请求前自动剥离图片附件而不是报错，输出 token 预算跟随所选模型。

### Changed / 变更

- Consecutive same-source clips share one decoder instance, reducing video instance count and playback contention on long split runs.
  连续同源片段共享同一解码实例，减少视频实例数与长分割序列的播放竞争。
- The run inspector no longer repeats the model reply or the raw server event stream; it surfaces diagnostics only.
  运行检查器不再重复展示模型回复与原始服务端事件流，只显示诊断信息。
- The 60-minute music/audio analysis duration cap is removed.
  移除音乐/音频分析 60 分钟时长上限。

### Fixed / 修复

- Left-edge trim on source-free clips could clamp at the preceding clip; left extension now works again (issue #75).
  无源片段的左边缘裁剪曾被前一片段钳制；左向扩展现已恢复（issue #75）。
- CAS contention, settle races and server-restart recovery paths hardened across project documents and the agent runtime ledger; project-store writes no longer surface transient conflicts.
  项目文档与 Agent 运行时账本的 CAS 竞争、结算竞态与服务重启恢复路径全面加固；工程存储写入不再暴露瞬时冲突。
- Full-repo scan findings fixed across persistence, editor, UI, audio and ASR; usage panel metrics, follow-up questions and oversized tool results now work on the server-run path; YOLO approval mode reaches the server draft context.
  全仓扫描发现的问题在持久化、编辑器、UI、音频与 ASR 域逐项修复；用量面板指标、追问与超大工具结果在服务端运行路径正常工作；YOLO 审批模式已传入服务端草稿上下文。
- BytePlus ModelArk catalog entries completed and model size labels corrected to real download totals.
  补齐字节跳动 ModelArk 能力目录，模型大小标签修正为真实下载总量。

## [0.2.1] - 2026-08-11

### Added / 新增

- Added opt-in server-side execution for the built-in Agent on API models. A capability-bound local server now owns the model loop while the active editor continues to execute tools through the existing `EditorCommands` boundary; runs survive page refreshes and local service restarts, and the existing browser execution path remains the default.
  为内置 Agent 的 API 模型新增可选服务端执行模式。本地服务端通过能力令牌接管模型循环，活动编辑器仍经既有 `EditorCommands` 边界执行工具；运行可跨页面刷新和本地服务重启恢复，原有浏览器执行路径继续作为默认模式。
- Added durable server-run events, ordered SSE replay, reconnect recovery, browser tool claim/result handoff, cancellation, proposal continuation, run inspection, and portable recovery metadata without granting the server direct timeline authority.
  新增持久化服务端运行事件、有序 SSE 回放、断线恢复、浏览器工具认领/结果回传、取消、提案续接、运行检查器及可移植恢复元数据，同时不向服务端授予时间线直接修改权限。
- Added a one-click `news-rough-cut` workflow that analyzes the selected news footage before editing, chooses duration from the available information, preserves complete speech, and limits the final soundtrack to the selected source footage's original onsite audio.
  新增一键式 `news-rough-cut` 新闻智能粗剪工作流：剪辑前完整分析选定新闻素材，根据信息量决定成片时长，保留完整讲话语义，并将最终声音严格限制为选定源素材的原始现场声。

### Security / 安全

- Hardened server-run admission and recovery with loopback/same-origin request checks, per-run capabilities, idempotent request digests, bounded histories and event payloads, credential redaction, retention limits, and fail-closed ownership recovery.
  通过回环地址/同源请求校验、逐运行能力令牌、幂等请求摘要、有界历史与事件载荷、凭据脱敏、保留上限及失败即关闭的所有权恢复，加固服务端运行的准入与恢复链路。


## [0.2.0] - 2026-08-11

### Added / 新增

- Added opt-in AI SDK speech routing for OpenAI, Gemini, Mistral Voxtral, and Cartesia, plus cloud transcription through OpenAI, Mistral Voxtral, Deepgram, Groq, ElevenLabs Scribe, and Cartesia. AssemblyAI remains the default transcription route and on-device Whisper remains available; the Agent can discover configured providers and explicitly route to one without exposing credentials.
  新增可选的 AI SDK 语音路由：OpenAI、Gemini、Mistral Voxtral 与 Cartesia 配音，以及 OpenAI、Mistral Voxtral、Deepgram、Groq、ElevenLabs Scribe、Cartesia 云端转写。AssemblyAI 仍是默认转写路径，本地 Whisper 继续可用；Agent 可发现已配置的供应商并显式路由，且不会接触密钥。
- Added in-app desktop updates: packaged Windows and Linux builds can check, download, retry, and install the next GitHub Release from the dashboard notice or Settings. Packaged macOS checks send users to the GitHub Releases download page instead because the current v0.2.0 lane is ad-hoc signed and does not support safe direct installation.
  新增桌面端应用内更新：Windows 与 Linux 安装包可在首页提示或设置中检查、下载、重试并安装下一版 GitHub Release。macOS 安装包检查更新后会改为引导用户前往 GitHub Releases 下载页，因为当前 v0.2.0 发布通道采用临时签名，暂不支持安全的应用内直接安装。
- Added dashboard header shortcuts for contacting the author and opening the OpenChatCut GitHub repository; the contact disclosure shows a selectable email link without leaving the project list.
  首页顶栏新增“联系作者”和 GitHub 仓库快捷入口；联系信息会就地显示可选择的邮箱链接，无需离开工程列表。
- Added opt-in blurred background fill for video and image clips: the Inspector offers exact 0–100% intensity control plus four quick shortcuts, while `edit_item` accepts `backgroundFillStrength`. The sharp foreground remains independently movable, resizable, croppable, and rotatable. Shared preview/export compositing preserves fades, effects, and GLSL transition alpha; FCPXML retains the toggle and percentage as OpenChatCut metadata and explicitly reports that destination editors cannot reconstruct the generated blur layer from those custom fields.
  新增视频与图片片段的可选模糊背景填充：检查器支持 0–100% 精确强度调节和四个快捷档位，`edit_item` 接受 `backgroundFillStrength`；清晰前景框仍可独立移动、缩放、裁剪和旋转。预览与导出共用合成链并保留淡化、特效和 GLSL 转场透明度；FCPXML 会把开关与百分比保存在 OpenChatCut 自定义元数据中，并明确提示目标剪辑软件无法从这些字段自动重建生成的模糊图层。
- Added visual geometry understanding: in-browser MediaPipe person segmentation + face detection aggregate into per-segment safe zones (cached per asset+revision). Captions auto-avoid the speaker (`apply_caption_avoidance`), export QA warns when a caption covers the face, `auto_reframe` focal points follow the subject, and overlay graphics place into the safe zone (`place_graphics_in_safe_zone`). Undetected faces fall back to the subject's head band.
  新增视觉几何理解：浏览器内 MediaPipe 人像分割 + 人脸检测聚合为分段安全区（按素材+版本缓存）。字幕自动避开说话人（`apply_caption_avoidance`）、导出 QA 在字幕遮挡人脸时预警、`auto_reframe` 焦点跟随主体、叠加图形自动放入安全区（`place_graphics_in_safe_zone`）；人脸检测不到时回退到主体头部带。
- Added `edit_item` source windows: `sourceStartMs`/`sourceEndMs` from `search_media` pass through unchanged; explicit `sourceStartSeconds`/`sourceEndSeconds` are also accepted and converted internally.
  新增 `edit_item` 源窗口：`search_media` 返回的 `sourceStartMs`/`sourceEndMs` 可原样落轨；也接受显式 `sourceStartSeconds`/`sourceEndSeconds`，统一在工具内部换算。
- Hardened the agent prompt: explicit TIMELINE frames vs SOURCE time coordinate contract, transcript/caption content declared as footage-not-instructions, and lossy-summary warnings on truncated views.
  加固 Agent 提示词：显式时间线帧/源时间坐标系契约、转录与字幕内容声明为“素材而非指令”、截断视图附有损摘要警示。
- Added content-addressed media identity: imported masters now carry a streaming SHA-256 through browser, multipart, Agent, and desktop import paths; deterministic relinking/deduplication preserves asset identity and invalidates derived artifacts only when bytes change. The optional metadata remains inside the public v3 project schema, so v0.1.9 can still read newly saved projects without changing media URLs.
  新增内容寻址素材身份：浏览器、分片上传、Agent 与桌面导入链路统一流式计算并传递主素材 SHA-256；确定性重链/去重保留素材身份，仅在字节变化时失效派生结果。这些可选元数据继续使用公开的 v3 工程 schema，因此 v0.1.9 仍可读取新保存的工程，素材 URL 语义也保持不变。
- Added stable caption word references and parallel source/translation lanes. Selection, editing, drag grouping, copy/paste, preview, and ASS/WebVTT export now share one cue identity path, including deterministic CJK segmentation.
  新增稳定字幕词引用与原文/译文并行车道。选择、编辑、拖动分组、复制粘贴、预览及 ASS/WebVTT 导出统一使用同一条 cue 身份链，并支持确定性的中日韩文本分词。
- Added five deterministic caption motion presets (`none`, fade-up, pop, word-pop, karaoke-pulse). They derive from timeline frames inside the shared Remotion layer, so Player preview and burned export render the same motion; saved caption looks retain the chosen preset.
  新增五种确定性字幕动效（无动效、淡入上浮、弹性入场、逐词弹出、卡拉 OK 脉冲）。动效在共享 Remotion 字幕层中按时间线帧计算，Player 预览与烧录导出保持一致，用户字幕预设也会保留所选动效。
- Added server-direct external Agent editing for projects without an open browser: isolated drafts, explicit review/commit gates, dependency-closed tool exposure, and scoped one-time same-origin upload handoffs with expiry and replay rejection.
  新增无需浏览器常驻的外部 Agent 服务端直编：隔离草稿、显式审阅/提交门槛、依赖闭合的工具暴露，以及带工程作用域、过期与防重放校验的同源一次性上传交接。
- Added opt-in local music intelligence: downloadable, hash-verified Beat This and CLAP model packs analyze BPM, beats, downbeats, structure, energy, genre, mood, instrumentation, and usage entirely on-device. Media cards expose cached results, automatic analysis is user-controlled, and the Agent can inspect, plan, and atomically apply stale-safe beat-synced cuts through a dedicated skill. Long tracks use bounded windowed rhythm preprocessing and representative semantic sampling.
  新增可选的本地音乐智能：可下载并校验哈希的 Beat This 与 CLAP 模型包完全在端侧分析 BPM、节拍、强拍、段落、能量、流派、情绪、乐器与用途。素材卡可查看缓存结果，导入后自动分析由用户控制；Agent 通过专项技能检查分析、生成方案，并以单次可撤销操作安全执行带分析版本校验的卡点切分。长音频采用有界窗口节奏预处理与代表性语义采样。
- Added opt-in desktop native inference acceleration for Windows and macOS: Windows prefers DirectML, while macOS uses CoreML for Beat This and native Apple-silicon CPU execution for Whisper, Chinese-CLIP, and CLAP. After explicit opt-in, the already-downloaded selected transcription model preloads when an editor opens; other downloaded models load on first use. Unsupported hardware, admission limits, and native failures transparently return the same request to the existing browser WebGPU/WASM engines.
  新增 Windows 与 macOS 可选桌面原生推理加速：Windows 优先使用 DirectML；macOS 的 Beat This 使用 CoreML，Whisper、Chinese-CLIP 与 CLAP 使用 Apple 芯片原生 CPU 执行。用户显式启用后，已下载且当前选中的转写模型会在编辑器打开时预热，其他已下载模型首次使用时按需加载；硬件不支持、资源准入受限或原生推理失败时，同一次请求会透明回退既有浏览器 WebGPU/WASM 引擎。

- Added a durable Agent harness shared by in-app, Codex, and external MCP runs: persisted run/event/approval/checkpoint/artifact records, safe reload and server-restart recovery, lease-fenced browser/offline editing, resumable proposals, portable project transfer, and a read-only run inspector.
  新增由应用内 Agent、Codex 与外部 MCP 共用的持久化运行框架：保存运行、事件、审批、上下文检查点与结果归档；支持页面刷新和服务重启后的安全恢复；用租约隔离浏览器与离线编辑；提案可继续处理，工程包可携带恢复状态，并提供只读运行检查器。
- Added an opt-in SQLite project-store backend with a user-initiated migration flow: the dashboard banner invites migration, the dialog moves projects, chats, versions, exports, and settings into SQLite with an idempotent, resumable import and an HTTP-layer migration endpoint, then switches the runtime atomically. JSON-file paths stay untouched in SQLite mode.
  新增可选的 SQLite 工程库后端与用户主动迁移流程：首页横幅邀请迁移，迁移对话框将工程、聊天、版本、导出与设置迁入 SQLite，导入幂等可续跑，并提供 HTTP 层迁移端点后原子切换运行时；SQLite 模式下 JSON 文件路径保持不变。
- Added self-healing editor session credentials: after a reload the editor re-establishes a valid project-store session without manual sign-in, cross-port deletion stays consistent, and sessionless startups remain read-only.
  新增编辑器会话凭据自愈：页面刷新后自动恢复有效的工程库会话，无需重新登录；跨端口删除保持一致；无会话启动保持只读。
- Added platform-aware native inference routing on desktop: DirectML / CoreML / Apple-silicon workers are chosen per platform and transparently fall back to the browser engines.
  新增桌面端平台感知的原生推理路由：按平台选择 DirectML / CoreML / Apple 芯片 worker，并透明回退到浏览器引擎。
- Added desktop development state isolation and watchable media folders.
  新增桌面开发状态隔离与可监控的媒体文件夹。

### Changed / 变更

- Reduced Agent token use with request-scoped tool schemas, one-shot `ToolSearch` expansion, bounded tool-result/history compaction, provider prompt-cache hints, and an in-chat system/tool/history/cache usage breakdown.
  降低 Agent 令牌消耗：按请求暴露工具 schema、每轮最多一次 `ToolSearch` 扩展、对模型可见的工具结果与旧历史做有界压缩、启用供应商提示词缓存提示，并在聊天框展示系统/工具/历史/缓存用量拆分。
- Upgraded the on-device Base transcription tier to the timestamp-capable Whisper export and gave transcription tools a dedicated five-minute execution window while preserving the 30-second default for unrelated Agent tools.
  本地 Base 转写档升级为支持时间戳的 Whisper 导出；转写工具获得独立的五分钟执行窗口，其他 Agent 工具仍保持默认 30 秒超时。
- Self-hosted Geist + Geist Mono as the UI typeface, removing the network font dependency.
  UI 字体改为自托管 Geist + Geist Mono，不再依赖网络字体。
- Made semantic-index sampling configurable per media import.
  语义索引采样率改为可按素材导入配置。

### Fixed / 修复

- Preserved follow-up message order in agent chats and reduced generation/persistence latency by cutting agent-chat hydration network round-trips.
  修复 Agent 聊天中跟进消息的顺序问题，并通过削减聊天水合的网络往返降低生成与持久化延迟。
- Kept newly saved projects on the public v3 schema for v0.1.9 compatibility, stopped read-only opens from rewriting projects or version snapshots, and made opt-in SQLite migration single-owner, transactional, resumable, and profile-aware.
  新保存的工程继续使用公开的 v3 schema，兼容 v0.1.9；只读打开不再改写工程或版本快照；可选 SQLite 迁移改为单执行者、事务化、可续跑并正确隔离开发 profile。
- Hardened Agent cost and upload boundaries: an explicit cloud transcription provider always uses the paid-operation approval gate, upload receipts remain retryable until the asset edit commits, and upload finalization no longer starts transcription implicitly.
  加固 Agent 费用与上传边界：显式选择云端转写时始终进入付费操作审批；上传回执在素材编辑真正提交前可安全重试；上传完成后不再隐式启动转写。
- Made watched-folder import ownership durable across renderer loss, isolated stale watcher generations, and made native ASR cancellation terminate the active worker immediately so media is not deleted or background inference left running.
  监控文件夹导入在渲染进程丢失时也能保持素材所有权；旧 watcher 代际会被隔离；取消原生 ASR 时立即终止活跃 worker，避免误删素材或残留后台推理。
- Preserved authored clip slots during relink, blocked any partially materialized blob export before job creation, and retained completed browser exports when a destination handle must be reselected.
  重链素材时保留已编排的片段时段；任何 Blob 素材未完全就绪都会在创建导出任务前阻止提交；浏览器导出目标需重新选择时会保留已完成的渲染结果。
- Made isolated development startup reuse only the exact Remotion-compatible cached headless-shell binary, avoiding browser downloads without accepting stale or mismatched executables.
  隔离开发启动现在只复用与当前 Remotion 精确兼容的本地 headless-shell 缓存，避免重复下载，同时拒绝过期或版本不匹配的可执行文件。

## [0.1.9] - 2026-08-06

### Added / 新增

- Added a Skills tab to the library panel: creative workflows + installed custom skills with search, compact cards, edit (name/summary/body) and two-step delete for custom skills.
  资源库面板新增「技能」标签：创作工作流与已安装的自定义技能，支持搜索、紧凑卡片、编辑（名称/说明/正文）与两步删除。
- Added `install_skill`: the Agent can install a complete GitHub skill repo (SKILL.md + references/scripts/assets/examples) into `~/.openchatcut/skills/<slug>/`, with GitHub API rate-limit fallback to a shallow git clone and `GITHUB_TOKEN` support.
  新增 `install_skill`：Agent 可把完整 GitHub 技能仓库（SKILL.md + references/scripts/assets/examples）安装到 `~/.openchatcut/skills/<slug>/`，GitHub API 限流时自动回退浅克隆，并支持 `GITHUB_TOKEN`。
- Skills now load in FULL on use: `load_skill` returns every file under the skill directory (no truncation), and custom skills get an auto-detected dependency check — foreign services (Codex image gen, ElevenLabs, …) are mapped onto configured local capabilities; missing ones are surfaced to the user with Settings guidance.
  技能改为使用即全量加载：`load_skill` 一次返回技能目录内全部文件（不截断）；外部技能自动做依赖检查——其声明的外部服务（Codex 生图、ElevenLabs 等）映射到本机已配置能力，缺失项会提示用户并引导去设置配置。
- Added local skill script execution (`run_skill_script`): whitelisted binaries (bash/node/python/ffmpeg/…) run inside the installed skill directory on the local machine — the equivalent of omp's skill-directory terminal, narrowed for safety.
  新增本机技能脚本执行（`run_skill_script`）：白名单可执行文件（bash/node/python/ffmpeg 等）在已安装技能目录内于本机运行——对应 omp 的“技能目录终端”，并按安全收窄。
- Added vision bypass: when the main model is not multimodal, images are described by a separate configured vision model before being passed to the agent; full vision model catalog and file-part vision input.
  新增视觉旁路：主模型非多模态时，图片先由独立配置的视觉模型描述再交给 Agent；补齐完整视觉模型目录与 file-part 视觉输入。
- Added system-proxy support for server-side fetch (undici global ProxyAgent) plus an HTTPS CONNECT tunnel for the LLM proxy — external APIs honor the user's local proxy (Clash, etc.).
  服务端 fetch 支持系统代理（undici 全局 ProxyAgent），并为 LLM 代理增加 HTTPS CONNECT 隧道——外部 API 统一走用户本地代理（Clash 等）。
- Added preview-source control: preview proxies are no longer auto-generated by default; the preview source switches between original / proxy / auto.
  新增预览源控制：默认不再自动生成预览代理，预览源可在「原始 / 代理 / 自动」间切换。
- Added official vendor icons (Xiaomi MiMo, Mureka, Fish Audio, StepFun) and MCP workflow prompts, approvalMode auto sessions, YOLO fully-automatic mode (paid tools skip confirmation), and the full internal tool surface exposed to external MCP agents (confirm-gated).
  新增官方厂商图标（小米 MiMo、Mureka、Fish Audio、StepFun）、MCP 工作流提示、approvalMode auto 会话、YOLO 全自动模式（付费工具跳过确认），以及对外部 MCP Agent 暴露的完整内部工具面（带确认门槛）。

### Fixed / 修复

- Preview no longer flashes the UNFILTERED source frame when seeking clips with WebGL effects (黑白胶片 etc.) — the effect canvas stays visible across seeks.
  修复：点击时间线跳转时，带 WebGL 效果（黑白胶片等）的片段不再闪现未加滤镜的源画面——跳转期间效果画布保持显示。
- Fixed text clips not showing / half-screen video display with transform keyframes (non-uniform scale axes resolve correctly in preview overlay and render).
  修复：带变换关键帧时文字不显示、视频半屏显示的问题（预览画框与渲染统一支持非均匀缩放轴）。
- Preview playback stops at the end instead of looping; out-of-memory export failures (MCP-driven, e.g. hermes) are humanized with a raised render heap.
  预览播放到结尾自动停止（不再循环）；导出内存溢出（MCP 驱动，如 hermes）给出友好提示并提升渲染堆上限。
- Browser cookies are never forwarded to upstream providers (agent chat 431/400 errors on accumulated localhost cookies).
  浏览器 Cookie 不再透传给上游供应商（修复 localhost Cookie 累积导致的 Agent 对话 431/400 报错）。
- Clips without an audio track no longer fail transcription; find_highlights reports friendly errors; export preflight names the failing media sources.
  无音轨片段不再导致转写失败；高光查找给出友好错误；导出预检报错会点名失败的素材源。

### Performance / 性能

- Hardware-accelerated decoding on every video path; constant-quality proxy encoding; semantic model warm-up.
  全视频路径硬件加速解码；代理转码改为常量质量编码；语义模型预热。
- Local Whisper models now warm in the background after opening a project on both web and desktop, and immediately after a model download or provider switch; only the selected downloaded model is loaded, so warm-up never triggers an implicit download.
  本地 Whisper 模型在网页端与桌面端打开工程后后台预热，模型下载完成或切换转写 Provider 时也会立即安排预热；仅加载当前已下载的选中模型，预热不会偷偷触发下载。

## [0.1.8] - 2026-08-06

### Added / 新增

- Added a user-visible custom-skill directory mirroring `~/.codex/skills` / `~/.claude/skills`: `~/.openchatcut/skills/<slug>/SKILL.md` (Windows `%USERPROFILE%\.openchatcut\skills\...`). `manage_skill create` installs there, hand-dropped SKILL.md files are discovered automatically, and the bundled *skill-creator* workflow guides skill authoring.
  新增用户可见的自定义技能目录，与 `~/.codex/skills` / `~/.claude/skills` 布局一致：`~/.openchatcut/skills/<slug>/SKILL.md`（Windows 为 `%USERPROFILE%\.openchatcut\skills\...`）。`manage_skill create` 安装到此目录，手动放入的 SKILL.md 会被自动发现，内置“技能创作器”工作流可引导技能编写。
- Added slash-command skill selection in the agent chat: `/skill:<slug>` or `/<name>` opens a filtering picker, Tab/Enter activates the creative mode without touching the composer text, and the active workflow shows as a dismissible chip above the input.
  在 Agent 聊天中新增斜杠命令选择技能：输入 `/skill:<slug>` 或 `/<name>` 弹出过滤选择器，Tab/Enter 激活创作模式且不改动输入框文字，当前工作流以可关闭的标签显示在输入框上方。
- Added Agent redo (`redo_last_change`), named version history (`manage_versions` list/save/restore/delete), media-pool operations (favorite, delete with reference confirmation, relink), auto-grade analyze/apply, and track reorder — closing long-standing editor command gaps.
  新增 Agent 重做（`redo_last_change`）、命名版本历史（`manage_versions` 列表/保存/恢复/删除）、素材池操作（收藏、带引用确认的删除、重链接）、自动调色分析与应用，以及轨道重排——补齐了长期缺失的编辑器命令面。
- Routed OpenAI text-to-image through the AI SDK `generateImage` (plain generation path), with gpt options mapped to provider metadata; the edits path keeps its multipart implementation.
  OpenAI 文生图主路径改走 AI SDK `generateImage`（gpt 专属参数映射到 provider metadata）；图生图/编辑路径保留原 multipart 实现。
- Added StepFun and BytePlus ModelArk Agent LLM providers (BytePlus fronts DeepSeek, GLM, and Doubao-Seed models behind one Ark-compatible endpoint with a swappable model id), plus WaveSpeed and BytePlus Seedream image generation, BytePlus Seedance video generation (sharing the seedance2/Volcengine task API and reference limits), and Inworld, Fish Audio, and Speechify text-to-speech providers — each with settings-panel configuration and connection testing.
  新增 StepFun 与 BytePlus ModelArk Agent 大脑厂商（BytePlus 通过同一个 Ark 兼容端点承载 DeepSeek、GLM、豆包 Seed 等模型，可切换模型 ID），以及 WaveSpeed 与 BytePlus Seedream 生图、BytePlus Seedance 生视频（复用 seedance2/火山引擎的任务接口与引用素材限制），以及 Inworld、Fish Audio、Speechify 配音厂商，均支持设置面板配置与连接测试。
- Added first-class ChatGPT subscription sign-in for the built-in Agent through the official Codex CLI, including isolated credential storage, browser/device-code OAuth, account and model discovery, model-specific reasoning-effort selection, model switching, and dynamic OpenChatCut tool calling. Claude Code subscriptions remain available through the existing local MCP connection without exposing Claude OAuth credentials.
  新增基于官方 Codex CLI 的内置 Agent ChatGPT 订阅登录：支持隔离凭据存储、浏览器/设备代码 OAuth、账号与模型发现、按模型选择推理强度、模型切换及 OpenChatCut 动态工具调用。Claude Code 订阅继续通过既有本机 MCP 连接使用，无需向 OpenChatCut 暴露 Claude OAuth 凭据。
- Added first-class Ollama and LM Studio Agent providers with configurable local endpoints, optional API keys, model discovery, and explicit model activation.
  新增 Ollama 与 LM Studio Agent 厂商：支持配置本地端点、可选 API Key、模型发现，并仅在明确保存模型后激活。
- Added validated 4K video export across browser and server render paths, producing a 2160-pixel short edge (`3840×2160` for 16:9 projects) with matching bitrate and quality-check expectations.
  新增经校验的 4K 成片导出，覆盖浏览器与服务端渲染链路；短边输出 2160 像素（16:9 工程为 `3840×2160`），并同步适配码率与质量检查预期。
- Added professional timeline workflows: slip and rate-stretch modes, insert/overwrite placement, atomic multi-clip Inspector edits, nested sequences, source timecode, sync-lock groups, and persistent multicam range switching.
  新增专业时间线工作流：滑移与比率拉伸模式、插入/覆盖落轨、多片段属性原子编辑、嵌套序列、源时间码、同步锁定组，以及可持久化的多机位区间切换。
- Added durable generation and export jobs with refresh recovery, exact-first reruns, provider/reference preflight, editor-level background export state, cancellation, and structured terminal failures.
  新增可恢复的生成与导出任务：支持刷新续跑、精确优先重跑、厂商/引用预检、编辑器级后台导出状态、取消及结构化终态错误。
- Added scene-aware visual and spoken media search, source-versioned semantic artifacts, cached VAD evidence, immutable voice-isolation artifacts, and resumable AssemblyAI jobs.
  新增镜头感知的视觉/口语素材搜索、按源版本管理的语义产物、VAD 证据缓存、不可变人声分离产物，以及可恢复的 AssemblyAI 任务。
- Added a model-aware Agent context meter and automatic semantic conversation compaction: older complete turns are reduced through bounded factual checkpoints near each model's reserve, recent turns and Codex tool evidence stay available, model switches keep the conversation, custom/local context limits are configurable, and API/Codex usage replaces estimates when providers report it.
  新增感知模型上限的 Agent 上下文计量与自动语义压缩：接近各模型预留边界时，通过有界的事实检查点压缩较早完整轮次，近期轮次与 Codex 工具证据保持可用；切换模型继续沿用当前对话，自定义/本地模型可配置上下文上限，并在 API/Codex 返回用量后以实测值替换估算值。
- Added a versioned Agent model-capability catalog sourced from `models.dev`, exact per-model overrides, and settings visibility for context/input/output limits, tool calling, image input, and reasoning support across API and Codex backends; resolved values stay visible, and provider maximum-input ceilings are enforced for both main and summary requests.
  新增来源于 `models.dev` 的版本化 Agent 模型能力目录、精确到模型的覆盖配置，以及 API/Codex 后端统一的上下文/输入/输出上限、工具调用、图片输入与推理能力展示；当前解析值保持可见，并在主请求与摘要请求中强制执行厂商最大输入上限。

### Changed / 变更
- Upgraded the AI SDK to 7.0.52: Anthropic prompt-cache TTL extended to 1h via provider options, SDK-native timeouts on every LLM call site (30s first chunk / 2min step / 30s tool, 60–90s caps on generateText), and the build chain now passes `tsc -b` strict checks.
  AI SDK 升级到 7.0.52：Anthropic 提示词缓存 TTL 通过 provider options 延长到 1 小时，所有 LLM 调用点接入 SDK 原生超时（首块 30 秒/单步 2 分钟/工具 30 秒，问答与压缩 60–90 秒总上限），构建链通过 `tsc -b` 严格检查。
- Selecting a creative workflow (slash command or picker) now only activates it — the composer text is never overwritten, and the active skill is shown as a chip; media asset cards are draggable from anywhere, not just the thumbnail.
  选择创作工作流（斜杠命令或选择器）现在只做激活——不再改写输入框文字，当前技能以标签显示；素材卡片整体可拖拽（不再局限于缩略图）。
- Unified selectable creative workflows and bundled Agent skills around `SKILL.md` + `load_skill` progressive disclosure. External MCP clients can now load guidance without an edit session, and selected workflow bodies no longer occupy the cached system prompt.
  统一可选创作工作流与内置 Agent Skill，改用 `SKILL.md` + `load_skill` 渐进披露；外部 MCP 客户端无需编辑会话即可加载指引，选中工作流的正文也不再占用系统提示缓存。
- Unified timeline geometry around playback-rate-aware source-time/source-window helpers, with one transition-reconciliation pass shared by move, retime, split, trim, ripple, and overwrite operations.
  统一采用感知播放速度的源时间/源窗口计算，并让移动、重定时、切分、裁剪、波纹和覆盖操作共用同一转场校正流程。
- Made selected effect and transition previews use the same deterministic GL frame, progress, uniform, aspect, and color pipeline as export, with explicit fallback states when full parity is unavailable.
  选中特效与转场的预览现在与导出共用确定性的 GL 帧、进度、uniform、画幅和色彩管线；无法完整对齐时会明确显示回退状态。

- Virtualized large resource, media-pool, and timeline surfaces; thumbnails and media previews now activate only near the viewport or on hover, while timeline pointer work is frame-coalesced and magnetic snap points are cached for each gesture.
  对大型资源库、素材池与时间线实施窗口化；缩略图和媒体预览仅在接近视口或悬停时激活，时间线指针更新按帧合并，磁吸点也按单次手势缓存。
- Moved semantic duplicate detection into the existing worker with transferable typed vectors, and deferred Agent providers, tool executors, Google fonts, and the template compiler until their feature is used.
  将语义重复检测移入现有 Worker 并使用可转移类型化向量；Agent 厂商、工具执行器、Google 字体与模板编译器也改为功能实际使用时才加载。
- Bounded rebuildable browser/server caches and multipart sessions, added source-versioned preview derivatives and a cancellable preview-proxy queue, and kept user source media outside automatic eviction.
  为可重建的浏览器/服务端缓存与分片上传会话增加边界，加入按源版本失效的预览派生文件及可取消的预览代理队列，并确保用户源媒体不参与自动淘汰。
- Made editor panel geometry viewport-relative so browser zoom and window resizing preserve user-adjusted proportions, with compact container-driven layouts for dense controls.
  将编辑器面板改为视口比例布局，使浏览器缩放和窗口尺寸变化时仍保留用户调整的区域比例，并为密集控件加入基于容器宽度的紧凑布局。
- Reorganized the inspector into contextual Basic, Video, Audio, and Animation tabs; moved secondary media and timeline actions into compact menus, and made the asset action menu available from right-click.
  将属性面板重组为按上下文启用的基础、视频、音频和动画标签；把次级素材与时间线操作收纳进紧凑菜单，并支持右键打开素材操作菜单。
- Added deduplicated, retention-bounded automatic project versions after idle edits, at five-minute intervals, and before Agent-applied changes; manual named versions remain unbounded by automatic retention.
  新增去重且有保留上限的自动工程版本：编辑空闲后、每五分钟以及 Agent 应用改动前自动留档；手动命名版本不受自动保留上限影响。
- Added Auto, smaller-file, recommended, high-quality, and bounded custom video-bitrate controls across browser and server export paths.
  为浏览器与服务端导出链路新增自动、小文件、推荐、高质量及带边界校验的自定义视频码率控制。
- Clarified that inspector controls affect the selected timeline clip rather than its source media, and improved property hierarchy, numeric-field affordances, and keyframe-control states.
  明确属性面板编辑的是当前时间线片段而非源素材，并优化属性层级、数值输入辨识度与关键帧控件状态。
- Refined the export workbench with aligned parameter rows, restrained selected states, clearer format/codec language, and an output summary covering codec, dimensions, frame rate, bitrate, and filename.
  优化导出工作台：统一参数行对齐与选中态，澄清格式/编码语义，并在输出摘要中展示编码、尺寸、帧率、码率与文件名。
- Unified the Library panel tabs and nested-sequence list with compact typography, a restrained selection indicator, flat rows, and tabular duration metadata.
  统一资源面板标签与嵌套序列列表的紧凑排版，加入克制的选中指示、扁平列表行及等宽时长信息。
- Capped the Agent change-log dialog height and made its entry list independently scrollable with a fixed header and a scoped, visible scrollbar.
  限制 Agent 修改记录弹窗的最大高度，并让记录列表在固定标题栏下独立滚动，同时提供仅作用于该列表的清晰滚动条。

### Fixed / 修复
- Fixed agent skill deletion removing the kv entry but leaving the SKILL.md mirror (id-vs-slug mismatch); the mirror now deletes by slug. Also fixed dragging assets into subfolders (whole card draggable), the slash menu not scrolling with keyboard selection, and a white-screen crash on opening projects caused by a temporal-dead-zone reference.
  修复 Agent 删除技能时仅移除 kv 记录而残留 SKILL.md 镜像的问题（id 与 slug 不一致，镜像现按 slug 删除）；同时修复拖拽素材进子文件夹（整卡可拖）、斜杠菜单不随键盘选择滚动，以及打开工程白屏（暂时性死区引用导致的崩溃）。
- Corrected new provider defaults and probes against official API docs: Fish Audio's default model is now a valid catalog id (`s2.1-pro` instead of the unrecognized `speech-1.6`, which silently fell back), StepFun's default model is now the documented `step-3.7-flash`, and the Inworld connection probe uses the current Voice API (`/voices/v1/voices`) instead of the retired `/tts/v1/voices` path.
  按官方 API 文档修正新增供应商的默认值与连接探测：Fish Audio 默认模型改为有效目录 ID（`s2.1-pro`，原 `speech-1.6` 不被识别会静默回退），StepFun 默认模型改为文档中的 `step-3.7-flash`，Inworld 连接探测改用现行 Voice API（`/voices/v1/voices`）替代已退役的 `/tts/v1/voices`。
- Made server exports feed video effects from frame-accurate decoded media frames before running the WebGL pass, including midpoint-aligned seeks for fractional-rate footage such as 30000/1001, preventing stale, repeated, offset, or black frames after AI-applied color grading and other clip effects.
  服务端导出现在会先取得与时间线精确对齐的解码视频帧，并对 30000/1001 等分数帧率素材采用帧中点定位，再执行 WebGL 特效，避免 AI 调色及其他片段特效导致旧帧、重复帧、错位帧或黑帧。
- Prevented off-playhead selected effects and transitions from reporting perpetual shader loading; real transient media waits now appear only after 160 ms, while durable fallback errors remain immediate.
  修复播放头之外的已选特效或转场持续误报着色器加载的问题；真实的短暂媒体等待仅在超过 160 毫秒后显示，明确的回退错误仍会立即提示。
- Preserved each clip's WebGL effects through transitions and removed per-frame fallback switching; the effect-aware timeline composition now remains visible while exact transition sources warm up.
  转场现在会继续应用前后片段各自的 WebGL 特效，并移除逐帧回退画面切换；精确转场源预热期间会持续显示保留特效的时间线合成画面。

- Prevented API and Codex Agents from claiming an edit succeeded after a tool returned or threw an unresolved failure; failed result envelopes now stay explicit, same-tool retries can recover, and uncorrected completion text is replaced with the real failure.
  修复 API 与 Codex Agent 在工具返回或抛出未解决错误后仍声称编辑成功的问题；失败结果现在会保持明确，同一工具可通过正确重试恢复，未纠正的完成话术则会替换为真实错误。
- Exported valid FCPXML 1.10 media representations with immutable original filenames and desktop source paths beside internal working copies, while removing absolute paths from portable project packages.
  FCPXML 1.10 现在会输出合规的媒体表示，在内部工作副本旁保留不可变的原始文件名与桌面端源路径；可移植工程包则会移除绝对路径。
- Removed the default 10 GiB application-layer upload cap and stopped automatically optimizing compatible media solely for file size, dimensions, or bitrate; explicit upload limits and opt-in optimization remain available.
  移除默认 10 GiB 应用层上传上限，并停止仅因文件大小、分辨率或码率自动优化兼容素材；仍可显式配置上传上限或按需启用优化。
- Routed Electron local-media imports through a native filesystem bridge, so files larger than the HTTP body limit are copied directly into managed storage without buffering the entire source in the renderer.
  Electron 本地素材导入现改走原生文件系统桥接，超过 HTTP 请求体限制的大文件会直接复制到托管存储，无需在渲染进程中缓冲完整源文件。
- Fixed the Codex model selector disappearing after reopening Settings by keeping its picker mounted and automatically refreshing the signed-in account's model catalog.
  修复重新打开设置后 Codex 模型选择器消失的问题：选择器现在会持续显示，并自动刷新已登录账号的模型目录。
- Blocked Agent submission until the configured model catalog is hydrated, and retried one transient gateway/network failure only before any model output is emitted.
  Agent 现在会等待模型目录加载并确认已有可用模型后才允许发送；仅在模型尚未输出任何内容时，对瞬时网关/网络故障安全重试一次。
- Added BOM/CRLF-tolerant SRT import into independent named caption tracks, and streamed local ASR media from the server to AssemblyAI through a same-origin, JSON-only route without browser-side multi-gigabyte `Blob` materialization.
  新增兼容 BOM、CRLF 的 SRT 导入并创建独立命名字幕轨；本地 ASR 素材改由仅接受同源 JSON 请求的服务端路由流式上传至 AssemblyAI，避免浏览器构造数 GB `Blob`。
- Made editor panel dividers keyboard-focusable and arrow-key resizable while preserving compact responsive timeline controls without overlap.
  编辑器面板分隔条现可键盘聚焦并使用方向键调整大小，同时保持紧凑响应式时间线控件互不遮挡。
- Moved rendered frame files out of Chat Completions tool-result text and into native vision messages across OpenAI and compatible providers, preventing base64 payloads from exhausting the model context window during multi-step Agent edits; compatible models that reject visual input retry once with bounded text-only metadata.
  OpenAI 及兼容 Provider 的 Chat Completions 模式下，渲染帧文件不再作为工具结果文本传递，而会转换为原生视觉消息，避免多步 Agent 编辑因 Base64 内容撑爆模型上下文窗口；兼容模型若拒绝视觉输入，会使用有界纯文本元数据安全重试一次。
- Aligned server-export media materialization with the renderer-visible timeline closure, isolated the browser editor bridge behind a process-local credential, and bounded generated-result header and idle-body waits so stalled providers remain recoverable.
  服务端导出媒体物化现与渲染器可见时间线闭包一致；浏览器编辑器桥改用进程内独立凭据；生成结果下载也加入响应头与正文空闲截止时间，使厂商卡死时任务仍可恢复。
- Made browser/server export cancellation reach the encoder, renderer, and destination writer while preserving an already committed success; restored jobs now terminalize safely and use registered cleanup policies instead of unlinking untrusted result paths.
  让浏览器端与服务端导出取消信号贯穿编码器、渲染器和目标写入器，同时不再用迟到取消覆盖已提交成功；恢复任务会安全进入终态，并只通过已注册清理策略处理结果，不再删除不可信路径。
- Made linked audio/video overwrite and split operations atomic, preserved transitions outside punched holes, validated transitions as unique binary seams, and corrected edited-transcript audio slip coordinates.
  将关联音视频的覆盖与切分改为原子操作，保留切洞外侧转场，把转场限制为唯一二元接缝，并修正编辑式转录音频的滑移坐标域。
- Hardened asynchronous voice isolation, multicam sync, generation, and media-derivative commits with live project/item/source revision checks and durable semantic operation IDs.
  为异步人声分离、多机位同步、生成和媒体派生提交加入实时工程、片段、源版本复核及持久语义 operation ID，避免重链或并发编辑后迟到结果回写。
- Made project-package publication transactional across browser and server storage, rejected HTML media fallbacks and cross-frame-rate nested sequences before export, and isolated a single MCP call cancellation from unrelated bridge calls.
  将工程包发布改为跨浏览器与服务端存储的事务流程；在导出前拒绝 HTML 媒体回退及跨帧率嵌套序列；单个 MCP 调用取消也不再级联终止同一桥上的无关调用。
- Restored cloud-only upload media from R2 before export, serialized concurrent hydrations, rejected HTML/non-media responses, and routed all remote probes through DNS/IP/redirect-pinned public fetches to block SSRF and rebinding.
  导出前可从 R2 恢复仅存在云端的上传素材，并串行合并同名并发回源；同时拒绝 HTML/非媒体响应，且所有远程探测都经过 DNS、IP、重定向与地址固定校验，阻断 SSRF 与 DNS 重绑定。
- Made ASR jobs unique by asset/revision/generation, prevented progressive import callbacks from double-submitting paid transcription, and kept stale transcripts reviewable without letting them drive playback, export, search, or edits.
  按素材、源版本和 generation 唯一协调 ASR，避免渐进导入回调重复提交付费转录；旧转录仍可审阅，但不再参与播放、导出、搜索或编辑。
- Corrected rational source-timecode conversion, playback-rate-aware multicam sync, and GL transition endpoint sampling; multicam now rejects mixed rates atomically and transition progress deterministically reaches both 0 and 1.
  修正有理数源时间码换算、感知播放速度的多机位同步及 GL 转场端点采样；多机位会原子拒绝混合速度，转场进度也确定性覆盖 0 与 1。
- Hardened project-index writes, MCP runtime hydration, durable open-job retention, and multi-result generation checkpoints so metadata cannot be lost, old bridges cannot overwrite new state, resumable work is never evicted, and partial Seedance/Mureka outputs cannot be published as complete.
  加固工程索引写入、MCP runtime hydration、未结束任务保留及多结果生成检查点，避免元数据丢失、旧桥覆盖新状态、可恢复任务被淘汰，以及 Seedance/Mureka 部分结果被误判为完成。

- Fixed Chromium export destination selection by using the save-file picker for single-file exports, reserving the directory picker for multi-file bundles, and invalidating stale file handles when the output filename changes.
  修复 Chromium 导出位置选择：单文件导出改用文件保存选择器，多文件打包才使用目录选择器，并在输出文件名变化时清除旧文件句柄。
- Serialized project saves through immutable snapshots, added close/switch flush barriers, and blocked destructive navigation after persistence failures.
  通过不可变快照串行化工程保存，加入关闭/切换前 flush 屏障，并在持久化失败后阻止破坏性导航。
- Rejected stale derived-media commits after relink, bound semantic/blob/ASR/generation outputs to source revisions, and staged project-package publication so failed imports never expose half-written projects.
  重链后拒绝旧派生产物回写，将语义、Blob、ASR 和生成结果绑定到源版本，并通过工程包分阶段发布避免失败导入暴露半成品。
- Bound MCP sessions to project/editor revisions, canceled queued and in-flight calls on timeout or transport close, and pruned expired sessions before request dispatch.
  将 MCP 会话绑定到工程/编辑器版本；超时或传输关闭时同时取消排队与执行中的调用，并在请求分发前清理过期会话。
- Preserved the committed revision across deferred React state updates so external MCP clients can observe `applied`, and rejected every cross-transport tool call carrying another client's `editSessionId`.
  在 React 延迟提交工程状态时保留真实已提交 revision，使外部 MCP 客户端可正确读到 `applied`；同时拒绝所有携带其他客户端 `editSessionId` 的跨传输工具调用。
- Added browser and server export-media preflight so missing media, invalid blob/local references, and nested-sequence errors fail before queueing or rendering.
  新增浏览器端与服务端导出媒体预检，使缺失素材、无效 Blob/本地引用及嵌套序列错误在排队或渲染前失败。
- Fixed preview stalls at transition boundaries by preserving the incoming media element after the transition completes instead of remounting and re-seeking it.
  修复预览在转场边界卡顿的问题：转场结束后保留已在播放的入场媒体元素，不再重新挂载并跳转。
- Balanced fixed-size resource-grid columns across the available panel width instead of leaving a large unused strip at the right edge.
  将固定尺寸的资源卡片列均匀分布到面板可用宽度，不再在网格右侧留下大块空白。
- Standardized timeline toolbar control spacing on a shared four-pixel rhythm while preserving clear separation between editing-tool groups.
  统一时间线工具栏控件的四像素间距节奏，同时保留编辑工具组之间的清晰分隔。
- Replaced duplicate two-line timeline track badges and names with one compact highlighted label: “视频1”/“字幕1” in Chinese and “V1”/“C1” in English.
  将时间线轨道头重复的两行徽章与名称合并为单个紧凑高亮标签：中文显示“视频1”“字幕1”，英文显示“V1”“C1”。
- Rounded variable-speed values for display and matched presets with a tolerance, preventing IEEE-754 noise such as `1.0000000000000004×` from leaking into clip context menus.
  对变速值进行显示舍入并以容差匹配预设，避免 `1.0000000000000004×` 等 IEEE-754 浮点噪声出现在片段右键菜单中。
- Serialized concurrent version mutations, retried failed automatic captures without dropping newer queued snapshots, and required a successful pre-change snapshot plus revision check before internal Agent edits are applied.
  串行化并发版本写入；自动留档失败后保留重试状态且不丢失已排队的新快照；内置 Agent 仅在修改前快照成功且工程版本未变化时才应用改动。
- Preserved requested bitrates during VP8/H.264 FPS retiming, including software-encoder fallback.
  在 VP8/H.264 帧率转换及软件编码回退中保留用户请求的码率。
- Kept compact media menus inside the viewport at narrow panel widths and completed keyboard focus, dismissal, and inspector-tab semantics for the reorganized controls.
  在窄面板下将紧凑素材菜单限制在视口内，并补全重组控件的键盘焦点、关闭行为与属性标签语义。

## [0.1.7] - 2026-07-29

### Added / 新增

- Added community resource packages with category-specific previews, creator and license metadata, review-ready exports, and install URLs shared by the website and editor.
  新增社区资源包：支持按分类生成预览、记录作者与许可证、导出可审核资源，并由官网与编辑器共用安装 URL。
- Added Extension Center discovery synced with the public resource catalog, plus URL/file installation and local enable, disable, and uninstall management.
  新增与官网资源目录同步的扩展中心发现页，并支持通过 URL 或文件安装，以及本地启用、停用和卸载管理。
- Added reusable resource export from the media pool so locally imported or Agent-generated assets can be packaged for contribution.
  新增从素材池导出可复用资源包，支持将本地导入或 Agent 生成的素材整理后投稿。
- Added first-run configuration guidance, direct media placement onto a chosen video track, contextual clip review comments, and expanded Agent review workflows.
  新增首次配置引导、将素材直接放入指定视频轨道、片段上下文评论，以及更完整的 Agent 审阅工作流。

### Changed / 变更

- Streamlined the resource library and Extension Center layouts, removed duplicate sample content, and documented the contribution and installation workflow in both READMEs.
  精简资源库与扩展中心布局，清理重复示例内容，并在中英文 README 中补充投稿与安装流程。
- Added Ko-fi and Afdian sponsorship links to the project documentation.
  在项目文档中新增 Ko-fi 与爱发电赞助入口。

### Fixed / 修复

- Installed URL packages now appear immediately in the Installed tab and remain manageable after reload.
  通过 URL 安装的扩展现在会立即出现在“已安装”页，并在重新加载后继续可管理。
- Fixed timeline drag feedback so the playhead guide remains visible while moving captions, video clips, and other timeline items.
  修复时间线拖动反馈，移动字幕、视频及其他片段时播放头参考线会保持可见。

## [0.1.6] - 2026-07-27

### Added / 新增

- Added an `undo_last_change` agent tool, so "undo that" works in chat. It restores the project state from before the last applied change as a normal proposed edit, meaning the user still confirms it and the revert itself stays undoable.
  新增 `undo_last_change` Agent 工具，在对话里说「撤销刚才那个」即可。它把上一步的工程状态作为一次普通提案编辑恢复，因此仍由用户确认，且这次回滚本身也可以再被撤销。
- Added per-track gap reporting to `read_project`, allowing the agent to find empty ranges without reconstructing them from every clip.
  `read_project` 新增逐轨空隙报告，Agent 无需遍历全部片段即可定位空白区间。
- Added precise Inspector controls with direct numeric entry, drag scrubbing, keyboard adjustment, and one-click resets while preserving keyframe-aware editing.
  检查器新增精确数值输入、拖拽微调、键盘调节与一键复位，同时保持关键帧感知的编辑行为。

### Changed / 变更

- Editing tools now report what actually changed on the timeline instead of a bare success, so the agent no longer has to re-read the whole project after every edit. Ripple moves collapse into rules (`track / fromFrame / by / count`) rather than listing every displaced clip, with created tracks, removed ids, and a re-read hint when a change is too large to enumerate.
  编辑类工具现在会回报时间线上实际发生的变化，而不只是「成功」，Agent 不必在每次编辑后重读整个工程。波纹位移压缩成规则（`track / fromFrame / by / count`）而不是逐条列出被推动的片段，另附新建轨道、被删片段 id，以及变更过多时的重读提示。
- Frame contact sheets now prefer moments where the picture actually changes, filling the rest with even sampling, so a locked-off shot no longer returns a grid of near-identical frames.
  帧联系表现在优先取画面真正发生变化的时刻，其余用均匀取样补齐；固定机位素材不会再返回一整版几乎相同的画面。
- Unified editor panel spacing, controls, typography, and state styling across the shell, library, media pool, preview, chat, timeline, and Inspector.
  统一编辑器壳层、资源库、素材池、预览、聊天、时间线与检查器的间距、控件、字体和状态样式。
- Kept the volatile timeline snapshot out of the cached Agent prompt prefix, improving prompt-cache reuse without changing project context.
  将频繁变化的时间线快照移出 Agent 提示词缓存前缀，在不丢失工程上下文的前提下提高缓存复用率。

### Fixed / 修复

- Fixed FCPXML export writing unusable media paths: `/media/uploads/<name>` was emitted verbatim as `file:///media/uploads/<name>`, pointing at the filesystem root, so every clip imported into DaVinci Resolve or Final Cut was offline. Assets now resolve against the real media directory (honoring `MEDIA_DIR`) with per-segment URL encoding, so non-ASCII and spaced filenames relink correctly.
  修复 FCPXML 导出的素材路径不可用:`/media/uploads/<名字>` 被原样写成 `file:///media/uploads/<名字>`(指向文件系统根目录),导入达芬奇或 Final Cut 后每条素材都是离线的。现按真实素材目录(遵循 `MEDIA_DIR`)换算为绝对路径并逐段 URL 编码,中文与含空格的文件名也能正确重链。
- Fixed FCPXML export flattening transcript-edited audio into one contiguous clip: deleted words came back in the NLE and the material after them was lost. Audio clips now export one clip per kept segment, sharing the same `keptSegments` source of truth as playback. Video clips keep playing continuously through word deletions, so they stay a single clip.
  修复 FCPXML 导出把文字稿编辑过的音频压成单段连续片段:被删掉的词会在 NLE 中重现,其后的内容整段丢失。音频片段现按保留段逐段导出,与播放层共用同一个 `keptSegments` 真源;视频片段的删词不改画面,仍保持单段。
- Fixed Agent generation, progress, aborted-turn history, and media inspection paths so partial replies survive cancellation, image references retain their real MIME type, and frame extraction failures are surfaced and recovered consistently.
  修复 Agent 生成、进度、停止后的历史记录与媒体检查链路：取消时保留已有回复，图片引用保持真实 MIME 类型，抽帧失败能够一致地报告并恢复。
- Fixed generated-result downloads by retrying transient failures and retaining the remote URL when local persistence still fails.
  修复生成结果下载：短暂失败会自动重试，本地持久化仍失败时保留远端 URL。
- Fixed editor persistence and media lifecycle edge cases: pending autosaves now flush when leaving, and cleanup no longer deletes uploads still referenced by a project.
  修复编辑器持久化与素材生命周期边界：离开编辑器时写入待处理自动保存，清理任务也不再删除工程仍在引用的上传素材。
- Fixed invalid timeline state by healing out-of-range fades and keyframes on load, and by keeping edits within clip duration, source media, and cut boundaries.
  修复非法时间线状态：载入时修正越界淡入淡出与关键帧，编辑时保证片段不超出自身时长、源素材和切割边界。
- Fixed slider drags creating excessive undo steps and exposed keyframe controls only where the selected item supports them.
  修复滑杆拖动生成过多撤销步骤的问题，并仅在选中项支持时显示关键帧控件。
- Fixed semantic media search returning duplicate or weak matches by deduplicating results per asset and applying a relevance floor.
  修复语义素材搜索返回重复或低相关结果的问题，现按素材去重并过滤弱匹配。

## [0.1.5] - 2026-07-27

### Fixed / 修复

- Fixed Gemini rejecting agent tool calls with 400 "missing a thought_signature in functionCall parts": thought signatures captured from responses were stored under one provider key but replayed from another, so multi-step tool loops always failed on the second request. Signatures now round-trip end to end (verified against the live Gemini API).
  修复 Gemini 在多步工具调用中报 400 "missing a thought_signature in functionCall parts":响应里捕获的思维签名与重放读取的键不一致,循环第二跳必失败。现签名全程往返(已用真实 Gemini API 验证)。
- Fixed tool schemas using numeric enums (sample rate, bitrate, channels, fps) being rejected by the native Gemini API; the allowed values now live in field descriptions with unchanged integer typing for every provider.
  修复工具 schema 的数字枚举(采样率/码率/声道/帧率)被 Gemini 原生 API 拒收;允许值改写入字段描述,整数类型对所有厂商保持不变。
- Fixed the legacy single-provider config migration grafting the old generic Base URL onto whichever provider is currently selected: providers with any of their own configuration are no longer touched, so switching providers can no longer silently reroute requests to an old relay.
  修复遗留单厂商配置迁移会把旧的通用 Base URL 盖给当前选中厂商的问题:已有任一专属配置的厂商不再被迁移,切换厂商不会再被静默改道到旧中转。

### Changed / 变更

- Switched Gemini, Kimi, Qwen, DeepSeek, and Mistral to their official AI SDK provider packages (`@ai-sdk/google`, `@ai-sdk/moonshotai`, `@ai-sdk/alibaba`, `@ai-sdk/deepseek`, `@ai-sdk/mistral`). Gemini now speaks the native API (`x-goog-api-key`, model-scoped paths) with thought signatures handled by the official provider; a custom Gemini Base URL must now point at a native API root (…/v1beta), not an OpenAI-compatible one. Providers without an official package (GLM, MiniMax, Xiaomi, OpenRouter) stay on `@ai-sdk/openai-compatible`.
  Gemini、Kimi、Qwen、DeepSeek、Mistral 切换到官方 AI SDK 专属包（`@ai-sdk/google`、`@ai-sdk/moonshotai`、`@ai-sdk/alibaba`、`@ai-sdk/deepseek`、`@ai-sdk/mistral`）。Gemini 改走原生 API（`x-goog-api-key`、按模型出路径），thought signature 由官方 provider 处理；自定义 Gemini Base URL 现在需填原生 API 根（…/v1beta）而非 OpenAI 兼容端点。无官方包的厂商（GLM、MiniMax、小米、OpenRouter）继续走 `@ai-sdk/openai-compatible`。

### Added / 新增

- Added an `apply_layout` agent tool that arranges clips into named layouts — split screen, thirds, grid-4, picture-in-picture, and full-frame reset — computing non-stretching cover crops per slot in one undoable step, backed by a new crop primitive on clip transforms.
  新增 `apply_layout` Agent 工具：分屏、三分、四宫格、画中画与整幅复位等命名布局一步摆位（cover 不拉伸），底层为片段变换新增裁切基元，单次可撤销。
- Added a `remove_silence` agent tool that removes dead air on-device — a speech-relative level gate with breathing-room padding that never cuts music beds — ripple-closing gaps per track in one undo step, with a dry-run preview.
  新增 `remove_silence` Agent 工具：本机按「相对本段语音电平」检测死气段（留呼吸口，不切音乐床），同轨波纹闭合、一次撤销，支持 dryRun 预览。
- Added an in-app external MCP connection guide on the dashboard and editor top bar, showing the live endpoint with copy-ready setup for Claude Code, Codex, Cursor, and Claude Desktop.
  工程首页与编辑器顶栏新增外部 MCP 接入指南，显示实际端点并提供 Claude Code / Codex / Cursor / Claude Desktop 的一键复制配置。
- Added an `inspect_color` agent tool that measures a frame by the numbers — luma black/white points, clipping percentages, warm-cool and green-magenta balance per luma band, saturation, and a 12-bin hue histogram — so the agent grades against measurements instead of eyeballing screenshots.
  新增 `inspect_color` Agent 工具：量化单帧的黑白点、溢出比例、分段暖冷/绿品平衡、饱和度与 12 档色相直方图，让 Agent 按数字调色而非目测截图。
- Added a `detect_beats` agent tool with an on-device DSP beat tracker (no model download): bpm, confidence-gated beats and 4/4 downbeats in source seconds, timeline-frame mapping through clip trim and speed, and optional one-step beat/downbeat markers for music-synced cuts.
  新增 `detect_beats` Agent 工具：本机 DSP 节拍检测（无需下载模型），输出 BPM、按可信度守门的拍点与 4/4 强拍（源秒），可经片段裁剪与变速映射到时间线帧，并一步落节拍标记用于卡点剪辑。
- Added a colorist-grade GLSL effect suite: three-way color wheels (lift/gamma/gain), levels (per-channel in/out points + gamma), highlights/shadows recovery, clarity (local-contrast unsharp), and an HSL qualifier (hue-ring secondary with hue shift / saturation / luma controls).
  新增专业调色 GLSL 套件：三路色轮（lift/gamma/gain）、色阶（分通道黑白场 + gamma）、高光/阴影恢复、清晰度（局部对比）与 HSL 限定器（色相环二级校色，可移色相/调饱和/调亮度）。
- Added volume keyframes for audio and video clips: the pen tool draws a 0–200% volume envelope directly on audio clips (drag points, right-click to delete), the inspector volume slider gains a keyframe rail, and `edit_item` accepts a `volume` keyframe channel — keyframes split, retime, and persist like every other channel.
  新增音量关键帧：钢笔工具可直接在音频片段上绘制 0–200% 音量包络（拖点改值、右键删点），检查器音量滑杆带关键帧轨，`edit_item` 支持 `volume` 关键帧通道——与其他通道一样随切割/变速/持久化。
- Added a `change_cam` agent tool for multicam switching: within a time range it keeps the target angle and removes the overlapping segments of the other listed angles (split at the bounds, no ripple, one undoable batch), warning when the target does not cover the whole range.
  新增 `change_cam` Agent 多机位切换工具：在指定区间内保留目标机位、移除其他机位的遮挡段（边界切割、无波纹、单次可撤销），目标覆盖不全时给出警告。

## [0.1.4] - 2026-07-26

### Added / 新增

- Added Xiaomi MiMo as a built-in OpenAI-compatible Agent provider.
  新增小米 MiMo 内置 OpenAI-compatible Agent 供应商。
- Added a Linux x64 AppImage desktop build to the release pipeline.
  发布流水线新增 Linux x64 AppImage 桌面构建。

### Fixed / 修复

- The collapsed thinking block now also recognizes inline `<think>` tags streamed by DeepSeek, MiniMax, GLM, Qwen, MiMo, and relays, in addition to `<thinking>`, uniformly across all providers.
  折叠的思考过程块除 `<thinking>` 外，现在也识别 DeepSeek、MiniMax、GLM、Qwen、MiMo 及各类中转以内联 `<think>` 标签输出的推理，对所有供应商统一生效。
- The desktop app now falls back to a random port when 5199 is taken instead of failing to launch; external MCP clients should use the origin from the startup log in that case.
  5199 端口被占用时，桌面端现在回退到随机端口而不是启动失败；此时外部 MCP 客户端请改用启动日志中的实际地址。
- Dragging a caption cue now clamps against its lane neighbors instead of overlapping them, and a cue dragged into a gap smaller than its own duration snaps back to its original position.
  拖动字幕片段现在会贴齐同 lane 邻居而不再重叠；拖进小于自身时长的间隙时会回弹到原位。

## [0.1.3] - 2026-07-23

### Added / 新增

- Added independent caption tracks, multiple caption tracks per sequence, manual caption creation, and track-type selection when creating a track.
  新增独立字幕轨道、单序列多字幕轨、新建手动字幕，以及新建轨道时选择轨道类型。
- Added direct caption editing in the preview and timeline, including dragging a caption style onto the preview, moving captions, and trimming both edges.
  新增在预览与时间线中直接编辑字幕，支持将字幕样式拖入预览、移动字幕及拖动两端调整时长。
- Added a PR-style Rate Stretch tool that preserves the source range while changing clip duration and playback speed.
  新增 PR 风格的比率拉伸工具，在保持源区间的同时改变片段时长与播放速度。
- Added model-aware Agent parameters and provider validation for image, video, music, sound, and voice generation, including expanded MiniMax and Mureka support.
  新增面向图片、视频、音乐、音效与语音生成的模型级 Agent 参数及供应商校验，并扩展 MiniMax 与 Mureka 支持。
- Added OpenRouter as a built-in OpenAI-compatible Agent provider.
  新增 OpenRouter 内置 OpenAI-compatible Agent 供应商。

### Changed / 变更

- Moved standalone caption styling and manual editing into the dedicated Captions workspace, with a direct “Caption styles” entry from Transcript.
  将独立字幕样式与手动编辑集中到“字幕”工作区，并在“文字稿”中新增“字幕样式”快捷入口。
- Improved local transcription source recovery by falling back to IndexedDB media and the original clip when extracted audio is unavailable.
  改进本地转写素材恢复：提取音频不可用时会回退到 IndexedDB 素材及原始片段。
- Added Ctrl/Command + mouse-wheel zoom to the motion-tracking target picker.
  为运动跟踪目标选择器新增 Ctrl/Command + 鼠标滚轮缩放。

### Fixed / 修复

- Fixed `promptOptimizer` being sent to non-MiniMax image models; it is now emitted only for MiniMax `image-01`.
  修复向非 MiniMax 图片模型发送 `promptOptimizer` 的问题；该参数现在仅用于 MiniMax `image-01`。
- Fixed Agent thinking content rendering raw Markdown instead of formatted, collapsible content.
  修复 Agent 思考过程直接显示 Markdown 原文而未格式化、折叠的问题。
- Fixed motion-tracking previews opening on a black first frame for affected videos.
  修复部分视频打开运动跟踪时预览停在黑色首帧的问题。
- Fixed imprecise floating-point playback-speed labels and clarified exiting Rate Stretch mode.
  修复播放速度显示浮点精度异常的问题，并明确比率拉伸模式的退出方式。

## [0.1.2] - 2026-07-21

### Added / 新增

- Added WebCodecs-accelerated browser video export with live progress, cancellation, and automatic fallback to the compatible server renderer.
  新增基于 WebCodecs 的浏览器加速视频导出，支持实时进度、取消操作，并在不兼容时自动回退服务端渲染。
- Added multi-provider stock search across Pexels, Pixabay, Unsplash, and Freesound with media type, orientation, category, platform, deduplication, and partial-result handling.
  新增覆盖 Pexels、Pixabay、Unsplash 与 Freesound 的多平台素材搜索，支持媒体类型、方向、分类、平台筛选、去重及部分结果返回。
- Added richer Agent editing controls for track-scoped scripts and captions, timeline frame and marker targeting, exact template placement, voice-isolation attachment, and structured follow-up widgets.
  新增更丰富的 Agent 剪辑能力，包括轨道级脚本与字幕、时间线帧和标记定位、模板精确放置、人声隔离挂载及结构化追问组件。
- Added reusable Motion Graphic exports as ProRes 4444 MOV files alongside FCPXML references, plus design-style thumbnails and scenario metadata.
  新增动态图层 ProRes 4444 MOV 复用导出及配套 FCPXML 引用，并补充设计风格缩略图与适用场景元数据。
- Added real-time export progress with processed/total frame counts and estimated time remaining.
  新增实时导出进度，显示已处理/总帧数与预计剩余时间。
- Added hardware-aware local H.264 encoding with VideoToolbox on macOS, NVENC on supported Windows render paths, FFmpeg hardware-encoder probing, and automatic software fallback.
  新增硬件感知的本地 H.264 编码：macOS 使用 VideoToolbox，受支持的 Windows 渲染路径使用 NVENC，FFmpeg 会实际探测硬件编码器并自动回退软件编码。
- Added tracked domain-level checks for desktop, server, Agent tools, editor, captions, persistence, shaders, and export behavior.
  新增并纳入版本管理的领域级检查，覆盖桌面端、服务端、Agent 工具、编辑器、字幕、持久化、shader 与导出行为。

### Changed / 变更

- Exact template placement now scales playback rate, fades, keyframes, zoom animation, and transitions together so retimed templates preserve their original visual rhythm.
  模板精确放置现在会同步缩放播放速率、淡入淡出、关键帧、缩放动画与转场，使变速后的模板保持原有视觉节奏。
- Caption sources now keep a stable explicit order, while repeated Agent proposal operations are compacted only when their arguments truly match.
  字幕来源现在保持稳定的显式顺序；重复的 Agent 提案操作仅在参数完全一致时才会合并。
- Made Remotion render concurrency CPU- and memory-aware, and added a configurable global heavy-export queue to avoid resource contention.
  Remotion 渲染并发现在会根据 CPU 与内存动态调整，并新增可配置的重型导出全局队列以避免资源争抢。
- Normalized variable-frame-rate media before Remotion playback and preserved H.264 bitrate ceilings across hardware and software normalization paths.
  可变帧率素材会在进入 Remotion 播放前完成标准化，同时在硬件与软件归一化路径中保持 H.264 峰值码率约束。

### Fixed / 修复

- Restricted rich-widget media previews to trusted same-origin, blob, and safe data URLs to prevent unintended external or local-network requests.
  富交互组件的媒体预览现在仅允许可信同源、Blob 与安全 Data URL，避免意外访问外部或本地网络地址。
- Fixed silence markers being attached to the wrong segment, Motion Graphic render-cache collisions across durations, and FCPXML references diverging from downloaded MOV filenames.
  修复静音标记关联到错误片段、不同动态图层时长发生渲染缓存冲突，以及 FCPXML 引用与下载 MOV 文件名不一致的问题。
- Fixed automatic export QA bypassing verification when browser rendering succeeded by routing QA-enabled exports through the verifiable server artifact path.
  修复浏览器渲染成功时自动导出质量检查被绕过的问题；开启 QA 后会使用可验证的服务端成片路径。
- Fixed concurrent exports overcommitting local CPU and memory while queued jobs now remain discoverable until they actually start.
  修复多个导出任务同时过量占用本机 CPU 与内存的问题，排队任务会在真正开始前持续保持可查询状态。
- Fixed failed or timed-out export, frame-rate conversion, and media-normalization jobs leaving partial temporary files behind.
  修复导出、帧率转换或素材归一化失败及超时后遗留不完整临时文件的问题。

## [0.1.1] - 2026-07-21

### Added / 新增

- Added configurable built-in Agent providers for Anthropic, OpenAI, Gemini, Kimi, Qwen, GLM, DeepSeek, MiniMax, Mistral, and custom OpenAI-compatible APIs.  
  新增 Anthropic、OpenAI、Gemini、Kimi、Qwen、GLM、DeepSeek、MiniMax、Mistral 及自定义 OpenAI-compatible API 的内置 Agent 配置。
- Added provider-specific API key, Base URL, model configuration, connection checks, and model discovery.  
  新增按供应商隔离的 API Key、Base URL、模型配置、连接检查与模型发现。
- Added multi-provider runtime architecture diagrams and a Discord community link.  
  新增多模型供应商运行时架构图与 Discord 社区入口。

### Changed / 变更

- Migrated the built-in Agent runtime to the Vercel AI SDK provider abstraction.  
  将内置 Agent 运行时迁移到 Vercel AI SDK 多供应商抽象。
- Restricted the desktop release workflow to manual execution and reduced its token permissions.  
  将桌面端发布工作流限制为手动触发，并收紧工作流令牌权限。

## [0.1.0] - 2026-07-20

### Added / 新增

- Initial public release of the local-first, agent-native OpenChatCut video editor.  
  首次公开发布 local-first、agent-native 的 OpenChatCut 视频编辑器。
- Added editable multitrack projects, media management, transcript-driven editing, preview, effects, transitions, motion graphics, LUTs, and production exports.  
  提供可编辑多轨工程、素材管理、文字稿剪辑、预览、特效、转场、动态图形、LUT 与成片导出。
- Added built-in Agent tools and MCP access for Codex and Claude Code.  
  提供内置 Agent 工具及面向 Codex、Claude Code 的 MCP 接入。
- Added Electron desktop packaging for macOS, Windows, and Linux.  
  提供 macOS、Windows 与 Linux 的 Electron 桌面端打包能力。

[0.2.1]: https://github.com/0xsline/OpenChatCut/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/0xsline/OpenChatCut/compare/v0.1.9...v0.2.0
[0.1.9]: https://github.com/0xsline/OpenChatCut/compare/v0.1.8...v0.1.9
[0.1.8]: https://github.com/0xsline/OpenChatCut/compare/v0.1.7...v0.1.8
[0.1.7]: https://github.com/0xsline/OpenChatCut/compare/v0.1.6...v0.1.7
[0.1.6]: https://github.com/0xsline/OpenChatCut/compare/v0.1.5...v0.1.6
[0.1.5]: https://github.com/0xsline/OpenChatCut/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/0xsline/OpenChatCut/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/0xsline/OpenChatCut/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/0xsline/OpenChatCut/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/0xsline/OpenChatCut/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/0xsline/OpenChatCut/releases/tag/v0.1.0
