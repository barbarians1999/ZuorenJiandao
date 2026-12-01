import assert from 'node:assert/strict';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DesktopWindowControlButtons } from '../components/DesktopWindowControls';

const moduleUrl = new URL('./UpstreamUpdateNoticeView.tsx', import.meta.url);
const noticeModule = await import(moduleUrl.href).catch(() => null);

assert.ok(noticeModule, '应用应提供非阻塞的上游版本提示');

const { UpstreamUpdateNoticeView } = noticeModule;
const markup = renderToStaticMarkup(
  <div data-dashboard-chrome>
    <UpstreamUpdateNoticeView
      title="发现新版本"
      message="发现左人剪刀新版本 V0.2.0，当前版本 V0.1.9。可以直接下载并安装。"
      actionLabel="下载更新"
      closeLabel="关闭"
      dismissLabel="稍后再说"
      onAction={() => undefined}
      onDismiss={() => undefined}
    />
    <DesktopWindowControlButtons
      translate={(text) => text}
      onAction={() => undefined}
    />
  </div>,
);

assert.match(markup, /发现左人剪刀新版本 V0\.2\.0/, '新版提示必须明确给出官方产品与版本');
assert.match(markup, />下载更新<\/button>/, '桌面新版提示必须提供直接下载动作');
assert.match(markup, /aria-label="关闭"/, '更新提示必须提供可关闭按钮');
assert.match(markup, />稍后再说<\/button>/, '更新提示应提供稍后再说关闭按钮');
assert.match(markup, /role="status"/, '非阻塞提示应使用状态语义');
assert.doesNotMatch(markup, /<a\b/, '更新入口必须走受控桌面 IPC 而不是任意链接');
assert.match(markup, /position:fixed/, '更新提示应固定浮层定位');
assert.match(markup, /right:20px/, '更新提示应固定在右下角');
assert.match(markup, /bottom:20px/, '更新提示应固定在右下角');
assert.match(markup, /z-index:190/, '更新提示必须位于设置弹窗下方，避免遮挡设置操作');
assert.doesNotMatch(markup, /top:50%/, '更新提示不应再居中遮挡画面');
assert.doesNotMatch(markup, /left:50%/, '更新提示不应再居中遮挡画面');
assert.match(markup, /aria-label="窗口控制"/, '桌面窗口控制必须与首页更新提示在同一 dashboard chrome 中可渲染');
assert.equal((markup.match(/class="cc-window-control /g) ?? []).length, 3, 'macOS 标题栏应保留三个窗口控制按钮');

interface ElementLike {
  type?: unknown;
  props?: {
    'aria-label'?: string;
    onClick?: () => void;
    children?: ReactNode;
  };
}

function findElements(node: ReactNode, predicate: (el: ElementLike) => boolean): ElementLike[] {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap((child) => findElements(child, predicate));
  const element = node as ElementLike;
  const matched = predicate(element) ? [element] : [];
  if (element.props?.children !== undefined) {
    matched.push(...findElements(element.props.children, predicate));
  }
  return matched;
}

let dismissCount = 0;
const tree = UpstreamUpdateNoticeView({
  title: '发现新版本',
  message: '发现左人剪刀新版本 V0.2.0，当前版本 V0.1.9。',
  actionLabel: '查看发布页',
  closeLabel: '关闭',
  dismissLabel: '稍后再说',
  onAction: () => undefined,
  onDismiss: () => { dismissCount += 1; },
});
const closeButtons = findElements(tree, (el) => el.type === 'button' && el.props?.['aria-label'] === '关闭');
assert.equal(closeButtons.length, 1, '应渲染一个关闭按钮');
closeButtons[0]?.props?.onClick?.();
assert.equal(dismissCount, 1, '点击关闭按钮必须触发 onDismiss');

console.log('upstream-update-notice.verify: bottom-right dismissible update notice OK');
