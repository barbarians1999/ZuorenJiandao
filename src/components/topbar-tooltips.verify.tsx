import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const exportHistory = await readFile(new URL('./ExportHistory.tsx', import.meta.url), 'utf8');

assert.match(
  exportHistory,
  /<TopBarIconButton[\s\S]*?icon="download"[\s\S]*?label=\{t\('导出历史'\)\}/,
  '导出历史按钮应复用顶部栏图标按钮',
);
assert.doesNotMatch(
  exportHistory,
  /<button title=\{t\('导出历史'\)\}/,
  '导出历史按钮不应使用样式不可控的原生 title',
);

const topBar = await readFile(new URL('./TopBar.tsx', import.meta.url), 'utf8');
assert.match(
  topBar,
  /<TopBarIconButton[\s\S]*?icon="refresh"[\s\S]*?同步工程/,
  '顶栏应包含使用 TopBarIconButton 的同步工程轻刷新按钮',
);

const dashboardViews = await readFile(new URL('./dashboard/DashboardViews.tsx', import.meta.url), 'utf8');
assert.match(
  dashboardViews,
  /className="cc-dashboard-action"[\s\S]*?model\.refresh\.trigger\(\)[\s\S]*?<Icon name="refresh"/,
  '项目列表工具栏应包含绑定到刷新动作的刷新按钮',
);

const appViews = await readFile(new URL('../app/AppViews.tsx', import.meta.url), 'utf8');
assert.match(
  appViews,
  /refresh\(\{\s*force:\s*true\s*\}\)/,
  '项目列表界面应向 Dashboard 传入强制刷新回调',
);

console.log('top bar immediate tooltips verified');
