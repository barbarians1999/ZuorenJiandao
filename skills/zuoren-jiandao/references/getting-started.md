# 安装与接入左人剪刀

当需要首次配置左人剪刀与外部 AI 客户端（Antigravity、Codex、Claude Code、Cursor）连接、启用 `zrjd` 命令行，或同步最新基础技能时，按本指南操作。

---

## 1. 推荐方式：软件内一键完成（零手动配置）

启动左人剪刀，打开右上角 **设置 → 外部 Agent 接入 (MCP & CLI)**：

1. **一键安装 / 更新左人剪刀基础技能**：
   - 在 **「左人剪刀基础技能（zuoren-jiandao）」** 卡片点击 **「一键安装技能」**（或 **「一键更新技能」**）。
   - 软件会自动检测本机的 **Antigravity**（`~/.gemini/config/skills/zuoren-jiandao`）与 **Codex**（`~/.codex/skills/zuoren-jiandao`）目录，并将当前版本的技术手册写入。
2. **一键启用命令行工具 `zrjd`**：
   - 在 **「命令行工具（zrjd）」** 卡片点击 **「一键启用 zrjd」**，会在 `~/.openchatcut/bin` 生成可执行快捷命令并加入用户 `PATH`。新开终端后运行 `zrjd status` 即可验证。
3. **一键连接客户端（MCP）**：
   - **按需展开模式（推荐省额度）**：打开「MCP 按需展开工具（省额度模式）」开关，连接地址会附带 `?toolExposure=progressive`。初始仅暴露连接、会话、只读查询、`ToolSearch` 与 `load_skill`；调用 `ToolSearch` 或 `load_skill` 后自动展开所需工具并触发 `tools/list_changed`。
   - **全量兼容模式**：关闭按需开关，使用默认端点直接暴露全部可用工具。
   - 点击 **Antigravity** / **Codex** / **Claude Code** / **Cursor** 卡片旁的 **「立即连接」**（若提示配置过期则点 **「更新配置」**），重启对应客户端即可生效。

---

## 2. 自动发现文件与默认端点

- **默认 Streamable HTTP 端点**：`http://localhost:5199/api/external-mcp/mcp`（若 5199 被占用会自动回退到空闲端口，设置弹窗会显示当前真实端口）。
- **自动发现文件**：`~/.openchatcut/discovery.json`（隔离开发档位位于 `~/.openchatcut/dev-profiles/<id>/discovery.json`）。`zrjd` 命令行会自动读取其中的当前端口与 Bearer 令牌，无需手填。

---

## 3. 手动接入命令（备用）

### Codex

检查当前配置：

```bash
codex mcp get openchatcut
```

若不存在或端口/令牌已变更，从左人剪刀 **设置 → 外部 Agent 接入** 复制令牌并重新写入：

```bash
export OPENCHATCUT_MCP_TOKEN='<token>'
codex mcp remove openchatcut
codex mcp add openchatcut \
  --url http://localhost:5199/api/external-mcp/mcp \
  --bearer-token-env-var OPENCHATCUT_MCP_TOKEN
```

### Claude Code / 其他 Streamable HTTP 客户端

```bash
claude mcp add --transport http \
  -H "Authorization: Bearer <token>" \
  openchatcut http://localhost:5199/api/external-mcp/mcp
```

若客户端支持 `tools/list_changed` 动态刷新工具列表，可在 URL 后附加 `?toolExposure=progressive` 或发送请求头 `X-OpenChatCut-Tool-Exposure: progressive`。

---

## 4. 连通性自检与令牌生命周期

连接完成后调用：

1. `openchatcut_status`（或在终端运行 `zrjd status`）
2. `list_projects`（或在终端运行 `zrjd projects list`）

**令牌说明**：本地服务每次重启若未固定 `OPENCHATCUT_MCP_TOKEN` 环境变量，会重新生成内存令牌并自动刷新 `discovery.json`；若客户端连接报 `401`，在设置弹窗重新点一次 **「重新写入」** 即可（禁止将密钥写入代码仓库或工程文档）。
