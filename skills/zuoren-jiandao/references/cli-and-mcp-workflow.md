# `zrjd` 命令行与 MCP 工作流规范

左人剪刀支持 **`zrjd` CLI 快车道** 与 **MCP 实时接口** 混用，两者共用同一后端与编辑会话锁。

---

## 1. `zrjd` 命令行速查

全局选项：
- `-p, --project <id>`：指定目标工程 ID（支持前缀）
- `--offline`：优先走后台离线直连模式（不强制弹窗）
- `--json`：输出结构化 JSON（便于脚本/AI 读取）
- `--profile <id>`：连接隔离开发档位（`dev-profiles/<id>`）
- `--url <endpoint>` / `--token <token>`：手动指定端点或令牌

常用子命令：

| 命令 | 作用说明 | 是否占编辑锁 |
| :--- | :--- | :--- |
| `zrjd status` | 查看连接状态、端口、模式与当前打开的工程 | 否 |
| `zrjd projects [list\|create\|rename\|duplicate\|delete\|restore]` | 工程生命周期管理（先 `list` 检查再新建，防止重复空壳） | 否 |
| `zrjd inspect [projectId] [--full]` | 只读体检：默认详查激活主时间轴（轨道/V1空隙重叠/音轨/C1字幕）+ 各子时间轴摘要（幕名/时长/元素数）；加 `--full` 展开全部子轴明细 | 否（免锁） |
| `zrjd frames [projectId] [--seconds 1,5,10 \| --frames 30,150] [--grid]` | 后台无窗口静默抽帧 / 九宫格拼图（绝不弹窗触发导出） | 否（免锁） |
| `zrjd import <文件或目录...> [--snapshot <标签>]` | 批量导入本地素材，自动提交并返回 `path -> assetId` 对照表 | 内部自动托管 |
| `zrjd batch <plan.json \| -> [--snapshot <标签>]` | 按计划单原子执行多步上轨、字幕、样式、动效与打包；失败自动回滚并释放会话锁，默认拦截 `submit_export` | 内部自动托管 |
| `zrjd session [list\|recover\|review\|discard]` | 查看、恢复（`--action resume\|discard`）、提交或丢弃编辑会话 | 按操作 |
| `zrjd versions [list\|save\|restore\|delete]` | 查看、保存或回滚工程版本快照 | 按操作 |
| `zrjd tools [关键词]` | 查询可用 MCP 工具名称或查看参数 Schema | 否 |
| `zrjd call <工具名> [JSON参数]` | 万能直通口：调用任意左人剪刀内置工具 | 视工具而定 |

---

## 2. MCP 标准操作链路

### 2.1 免锁只读查询
以下操作可直接调用（无需 `begin_edit_session`）：
- 控制与查询：`openchatcut_status`、`list_projects`、`get_editor_url`、`load_skill`、`ToolSearch`
- 工程只读与导出查询：`read_timeline`、`read_captions`、`read_project`、`read_transcript`、`find_transcript`、`view_timeline_frames`、`view_asset_frames`、`export_preview_frames`、`track_export`、`verify_export`、`search_fonts`、`browse_library`、`list_templates`、`search_templates`、`probe_media`
- 如通过 `target_project` 绑定项目供只读巡检，可传 `readOnly: true`（即使存在其他写者也不抢锁）。

### 2.2 写入执行闭环
1. `target_project(projectId=...)` 绑定目标工程（检查 `bindingMode`：浏览器在线桥接或离线直连）。
2. `list_edit_sessions`（支持 `status`、`includeTerminal`、`limit` 筛选与分页，默认上限 50 且活跃会话排在最前）检查是否有残留 `drafting` 会话；若为已断连的孤立会话（`orphaned: true`），调用 `recover_edit_session` 清理。
3. `begin_edit_session(clientName=..., approvalMode=...)`：
   - 交互式需人工在软件中点同意：`approvalMode: "manual"`；
   - 无人值守或离线直连原子应用：`approvalMode: "auto"`。
4. 首次修改前 `read_project(editSessionId=...)` 获取最新结构与片段 ID。
5. 大改前执行 `manage_versions(action="save", name="...")` 备份。
6. 所有修改工具（`edit_item`、`edit_captions`、`update_item_props`、`manage_timelines`、`manage_effects` 等）必须携带同一个 `editSessionId`。
7. 完成后调用 `review_edit_session`，直到 `get_edit_session` 返回 `applied` 才算成功落盘（若为 `rejected` / `discarded`，按实报告）。
8. **异常清理**：自定义脚本必须在 `finally` 中保证未提交草稿调用 `discard_edit_session`，并关闭 `Mcp-Session-Id` 会话。

---

## 3. 常见高可靠编排规范

### 3.1 唯一单写者与多 Agent 协作边界
- **同一工程同一时刻只允许 1 名写者**持有 `begin_edit_session` 写入权；多个角色不可同时对同一工程执行 `zrjd batch` 或写入型 MCP 调用。
- 只读查询与质检（`zrjd inspect`、`zrjd frames`、`read_timeline`、`view_timeline_frames`）免锁，可安全并发。
- 多章节拆分并行剪辑时，各任务应操作各自独立的临时工程，最后由唯一主写者通过 `manage_timelines(action="import_from_project")` 合并到主工程。

### 3.2 单镜头非波纹替换（`ripple: false`）
精修阶段替换单个分镜画面时：
- 删除旧片段与新增替换片段均传 `"ripple": false`，新片段严格沿用旧分镜槽位的 `fromFrame` 与 `durationInFrames`。
- 替换后保留或重设该镜头的局部模糊遮罩，确保其他轨道（配音、字幕、图层、配乐）时间轴零偏移。

### 3.3 按幕打组复合片段（`pack_compound`）与转场顺序
若轨道上已存在跨片段转场，直接对单侧片段调用 `pack_compound` 会报错 `请把转场两侧的片段一起选中`。正确操作顺序：
1. 先移除草稿中的跨幕/单轨旧转场；
2. 分别选中各幕视觉元素（**不含口播主音频**）调用 `pack_compound`；
3. 确认生成后的复合片段位于同一视频轨（如 `V1`）；
4. 再在两段复合片段接缝处挂载转场。

### 3.4 无窗口静默抽帧验收
- 使用 `zrjd frames <projectId> --seconds ... --grid` 或 MCP `view_timeline_frames` / `export_preview_frames`（支持 `format: "png" | "jpg"`、`fullResolution: true`、`outputDir`）直接输出静帧拼图检查画面；
- **绝不**在用户未明确要求导出成片时调用 `submit_export` / `submit_render_job`。
