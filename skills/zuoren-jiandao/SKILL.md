---
name: zuoren-jiandao
description: >-
  连接并操作本地视频剪辑软件「左人剪刀（ZuorenJiandao）」。涵盖 CLI 快车道（zrjd）与 MCP 实时精修接入、工程防重与只读免锁体检、静默抽帧验收、坐标换算、内置纸纹底板、10 款参数化科普动效套件、2.5D 透视/斜切/滤镜关键帧/抽帧降频/印刷胶片质感、原生字幕/矢量路径/人声侧链闪避及故障恢复。纯软件技术底座手册，不包含任何特定频道的私有美术风格规范。
---

# 左人剪刀（ZuorenJiandao）基础操作技能

**左人剪刀（ZuorenJiandao）** 是一款本地优先、面向外部 AI Agent 的视频剪辑软件，提供 **`zrjd` 命令行快车道** 与 **Streamable HTTP MCP 实时接口**。本技能只包含软件本身的操作方式、参数规范与排障方法，可安全用于任何剪辑项目。

## 按任务查看参考文档

- 安装、连接客户端与开启 `zrjd` 命令行：读 [`references/getting-started.md`](references/getting-started.md)
- `zrjd` 命令速查、MCP 会话流、并发防锁与工程卫生：读 [`references/cli-and-mcp-workflow.md`](references/cli-and-mcp-workflow.md)
- 坐标换算、内置纸纹/科普动效套件、原生字幕/模糊/转场/镜头参数：读 [`references/native-capabilities-and-params.md`](references/native-capabilities-and-params.md)
- 报错排查、僵尸会话恢复与参数常见坑：读 [`references/known-errors.md`](references/known-errors.md)

## 核心操作准则

1. **先启动左人剪刀**：默认 MCP 端点为 `http://localhost:5199/api/external-mcp/mcp`（端口被占用时自动顺延，由 `~/.openchatcut/discovery.json` 自动发布当前端口与令牌）。
2. **`zrjd` CLI 与 MCP 分工**：
   - **批量与体检优先用 `zrjd`**：`zrjd status`、`zrjd projects`、`zrjd inspect`、`zrjd frames`、`zrjd import`、`zrjd batch <plan.json> --snapshot <标签>`、`zrjd session`、`zrjd versions`、`zrjd tools`、`zrjd call`——与 MCP 共用后台与编辑锁，批处理省额度且失败自动回滚。
   - **实时精修与内置专项指导用 MCP**：边看画面边微调、或调用只读内置指导 `load_skill`（按需展开模式下，`ToolSearch` / `load_skill` 会动态展开对应工具并发送 `tools/list_changed`）。
3. **单写防锁与免锁只读**：
   - `zrjd inspect`、`zrjd frames` 与 MCP 的 `read_timeline`、`read_captions`、`read_project`、`view_timeline_frames`、`export_preview_frames`、`track_export`、`verify_export`、`load_skill` **无需开启 `begin_edit_session`** 即可只读查询（或在 `target_project` 传入 `readOnly: true`）。
   - 任何写入操作在任意时刻只能有 **唯一 1 个活跃写者**；使用 `zrjd batch` 可自动托管快照与回滚，手动调用 MCP 写入时必须在 `finally` 中兜底执行 `discard_edit_session` 并清理会话。
4. **工程防重与原地推进**：
   - 调用 `create_project` 前先通过 `zrjd projects list` / `list_projects` 核对是否已有同期工程。
   - 同一作品在同一主工程内原地推进，大改前用 `zrjd versions save` / `manage_versions` 或 `zrjd batch --snapshot` 存版本快照，避免新建一堆冗余 `_v1`/`_v2` 工程。
5. **严禁擅自触发正式导出**：
   - 除非用户明确要求“导出成片 / 渲染输出”，否则**绝不**调用 `submit_export` / `submit_render_job`。
   - 画面验收统一使用后台无弹窗静默抽帧：`zrjd frames <projectId> --grid`、`view_timeline_frames` 或 `export_preview_frames`（或 `npm run render:frames`）。
6. **通用原生视觉与音频能力（`edit_item` / `edit_track`）**：
   - 任意图层遮罩 `mask`（`rectangle` / `ellipse` / `circle` / `polygon` / `image` + `feather` + `invert`）与遮罩关键帧；
   - 2.5D 透视倾斜与斜切关键帧（`perspective` / `rotateX` / `rotateY` / `skewX` / `skewY`）、滤镜关键帧（`brightness` / `contrast` / `saturate` / `blur`）与图层抽帧降频（`posterizeFps`）；
   - 全视觉图层可用印刷胶片质感特效（`builtin:fx-film-grain` 含 `flicker`/`warmth`、`builtin:fx-halftone-print`、`builtin:fx-archival-vignette`、`builtin:fx-ink-roughen`）、图层投影描边（`layerShadow*` / `layerOutline*`）与混合模式；
   - 自由矢量路径（`shapeKind: "path"`）、10 款科普动效套件（含 `zuoren-explainer-map-route` 历史路线地图）、文字逐行基线底杠与入场；
   - 2.5D 虚拟摄像机（`type: "camera"` + `transform.parentId` + `transform.parallax`）与轨道/片段级音频平滑侧链闪避（`duckByTrack` / `duckAttackMs` / `duckReleaseMs`）。

## Skill version

`0.7.1.0`

软件安装包仅内置命令行工具 `zrjd`（在左人剪刀软件内打开 **设置 → 外部 Agent 接入 (MCP & CLI)**，点击 **「一键启用 zrjd」** 即可使用）；`skills/zuoren-jiandao/` 仅作为代码库内的纯软件技术参考手册保留，不随安装包分发。
