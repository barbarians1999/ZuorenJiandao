# 左人剪刀常见错误与排障指南

## 1. 连接失败 / 拒绝连接（Connection Refused / 401）

原因：左人剪刀未启动、5199 端口被占用顺延到了新端口，或软件重启后更新了本地令牌。

1. 先确认左人剪刀窗口已在运行。
2. 运行 `zrjd status` 查看自动发现结果，或在软件 **设置 → 外部 Agent 接入 (MCP & CLI)** 查看实时端口并点击对应客户端旁的 **「重新写入」**。
3. 重启客户端或新开终端后重试 `openchatcut_status` / `zrjd status`。

---

## 2. 工程已存在但提示没有已连接的编辑器窗口

项目列表与离线直连可在无浏览器窗口时工作，但依赖前端桥接的工具（如部分在线画布渲染或手动审核）需要打开该工程页面。
- 调用 `get_editor_url` 获取 `editorUrl` 让用户在软件内打开该工程；
- 或使用 `zrjd` CLI / 离线模式（`approvalMode: "auto"`）直接操作本地存储工程。

---

## 3. 按需模式下提示工具不存在（Tool Missing）

如果客户端使用了 `?toolExposure=progressive`（按需省额度模式）：
- 先调用 `ToolSearch` 或 `load_skill` 展开对应领域工具；
- 打开目标工程后调用 `openchatcut_status` 并刷新 MCP 工具列表。

---

## 4. 编辑会话卡住 / 抢锁（Stale / Drafting Edit Session）

发起写入前如果报错已有活跃会话：

1. 调用 `list_edit_sessions`（可传 `status: "active"` 或 `includeTerminal: false, limit: 20` 避免历史列表过长；或终端运行 `zrjd session list`）查看当前会话列表。
2. 对标记为 `orphaned: true` 的断连残留会话，或已知 `editSessionId` 的遗留草稿，直接调用 `recover_edit_session`（或 `zrjd session recover --id <sessionId> --action discard|resume`）：
   - `resume`：仅当草稿基准版本仍与当前工程一致时继续使用；
   - `discard`：安全丢弃废弃草稿，不影响已提交工程数据。
3. 若极端情况出现会话死锁，可在软件 **设置 → 外部 Agent 接入 (MCP & CLI)** 中点击 **「强制释放挂起会话」** 一键解锁。
4. 已处于 `stale`、`cancelled`、`failed` 终态的会话不可复用，直接重新 `begin_edit_session`。

---

## 5. `pack_compound` 报错「请把转场两侧的片段一起选中」

原因：选中的片段一端挂着跨场景转场，而转场另一端的片段未在选区中。
解法：先删除或拆掉跨组边界的旧转场 → 分别对各幕视觉元素调用 `pack_compound` → 确认两个复合片段位于同一轨道 → 最后重新挂上转场。

---

## 6. 高频参数陷阱速查

| 现象 | 常见错因 | 正确写法 |
| :--- | :--- | :--- |
| 字幕缩成极小蚂蚁字 | 把界面“12 字号”写成了 `fontSize: 12` | `1080p` 下 `12` 档对应 `fontSize: 65~66` |
| 矩形图形变成几乎看不见的空心框 | `fillOpacity` 传了 `1`（按 `0..1` 小数理解） | `fillOpacity` 是 `0..100` 百分比整数，实心传 `100` |
| `archivalBw` 不生效 | 传了 `true` | 传 `0..100` 数值（如 `100`） |
| `builtin:tr-archival-line-wipe` 报错 | `direction` 传了 `"left-to-right"` | 只能传 `"left"` / `"right"` / `"up"` / `"down"` |
| `update_item_props` 改卡片底色被还原 | 同时传了 `textStylePreset` 导致预设重展开 | 先设预设，再单独更新 `backgroundColor` |
| 误建出 `C2` 无样式字幕轨 | 调 `import_srt` 时未指定 `captionTrackId: "C1"` | 显式传 `captionTrackId: "C1"` 与 `mode: "replace"` |

---

## 7. 提示基础技能版本过期（Skill Baseline Is Newer）

当 MCP 服务通知 `zuoren-jiandao` 基线版本高于当前安装版本时：

1. 打开左人剪刀 **设置 → 外部 Agent 接入 (MCP & CLI)**；
2. 在 **「左人剪刀基础技能（zuoren-jiandao）」** 卡片点击 **「一键更新技能」**；
3. 软件会自动将最新版本同步到本机 Antigravity 与 Codex 目录，新开 AI 对话即可生效。
