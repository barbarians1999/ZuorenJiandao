import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { PreviewProxyStatus, PreviewSourceToggle } from './PreviewSourceControls';
import { setPreviewSourceMode } from '../../media/qualityPolicy';

setPreviewSourceMode('original');
let html = renderToStaticMarkup(<PreviewSourceToggle />);
assert.match(html, /aria-label="预览画质"/);
assert.match(html, /data-cc-shortcut-passthrough="shuttle"/);
assert.match(html, /画质：原片/);
assert.match(html, /<option value="original" selected=""/);
setPreviewSourceMode('proxy');
html = renderToStaticMarkup(<PreviewSourceToggle />);
assert.match(html, /画质：流畅（智能）/);
assert.match(html, /<option value="proxy" selected=""/);
setPreviewSourceMode('auto');
html = renderToStaticMarkup(<PreviewSourceToggle />);
assert.match(html, /<option value="proxy" selected=""/);
const proxies = [
  { src: '/a.mp4', proxy: { status: 'loading' as const, reason: 'preparing', phase: 'running' as const, progress: 42 } },
  { src: '/b.mp4', proxy: { status: 'ready' as const, reason: 'ready', previewSrc: '/b-proxy.mp4' } },
  { src: '/c.mp4', proxy: { status: 'failed' as const, reason: 'error', error: 'disk full', friendlyError: '硬盘空间不足' } },
];
html = renderToStaticMarkup(<PreviewProxyStatus proxies={proxies} />);
assert.match(html, /流畅代理 1\/3 · 失败 1/);
assert.match(html, /全部重试/);
assert.doesNotMatch(html, /NaN/);
setPreviewSourceMode('original');
assert.equal(
  renderToStaticMarkup(<PreviewProxyStatus proxies={[proxies[1]!]} />),
  '',
  'hides completely in original mode when there are no failures or pending items',
);
console.log('PreviewSourceControls.verify: 2-mode toggle and interactive status capsule passed');
