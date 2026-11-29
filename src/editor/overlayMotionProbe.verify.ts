import assert from 'node:assert/strict';
import { collectOverlayMotionGraphicTiming } from './overlayMotionProbe';
import { EXPLAINER_TEMPLATES } from '../library/explainerTemplates';
import { EXPLAINER_CHART_TEMPLATES } from '../library/explainerChartTemplates';
import type { TimelineState } from './types';

const scanTpl = EXPLAINER_TEMPLATES.find((t) => t.id === 'zuoren-explainer-scan-focus')!;
const barTpl = EXPLAINER_CHART_TEMPLATES.find((t) => t.id === 'zuoren-explainer-bar-chart')!;
assert.ok(scanTpl.code && barTpl.code);

const state: TimelineState = {
  fps: 30,
  width: 1920,
  height: 1080,
  selectedId: null,
  trackOrder: ['V2', 'V1'],
  tracks: { V2: { kind: 'video' }, V1: { kind: 'video' } },
  items: [
    {
      id: 'mg-scan',
      name: '扫描锁定框',
      kind: 'motion-graphic',
      track: 'V2',
      startFrame: 0,
      durationInFrames: 180,
      templateId: scanTpl.id,
      code: scanTpl.code,
      props: { ...scanTpl.props },
      width: 1920,
      height: 1080,
    },
    {
      id: 'mg-bar',
      name: '柱状图',
      kind: 'motion-graphic',
      track: 'V1',
      startFrame: 200,
      durationInFrames: 180,
      templateId: barTpl.id,
      code: barTpl.code,
      props: { ...barTpl.props },
      width: 1920,
      height: 1080,
    },
    {
      id: 'mg-custom-hold',
      name: '自定义卡片',
      kind: 'motion-graphic',
      track: 'V2',
      startFrame: 400,
      durationInFrames: 120,
      code: `const CustomCard = ({ item }) => {
        const f = useCurrentFrame();
        const op = f < 10 ? f / 10 : f >= 110 ? (120 - f) / 10 : 1;
        return <AbsoluteFill style={{ opacity: op }}><div>{item.props.title || 'hi'}</div></AbsoluteFill>;
      };`,
      props: { title: '静态保持测试' },
      width: 1920,
      height: 1080,
    },
    {
      id: 'mg-video-fallback',
      name: '含视频回退',
      kind: 'motion-graphic',
      track: 'V2',
      startFrame: 550,
      durationInFrames: 60,
      code: `const VideoCard = () => <AbsoluteFill><Video src="/media/uploads/a.mp4" /></AbsoluteFill>;`,
      props: {},
      width: 1920,
      height: 1080,
    },
  ],
};

const summary = await collectOverlayMotionGraphicTiming(state, 0, 620);

const totalAnimatedFrames = (ranges: Array<[number, number]>) =>
  ranges.reduce((sum, [a, b]) => sum + (b - a), 0);

const scanInfo = summary.byItemId['mg-scan'];
assert.ok(scanInfo, 'scan-focus template was probed');
const scanAnimCount = totalAnimatedFrames(scanInfo.animatedRanges);
assert.ok(scanAnimCount > 0 && scanAnimCount < 60, `scan-focus middle hold collapses to static span (animated=${scanAnimCount} of 180)`);

const barInfo = summary.byItemId['mg-bar'];
assert.ok(barInfo, 'bar-chart template was probed');
const barAnimCount = totalAnimatedFrames(barInfo.animatedRanges);
assert.ok(barAnimCount > 0 && barAnimCount < 90, `bar-chart middle hold collapses to static span (animated=${barAnimCount} of 180)`);

const customInfo = summary.byItemId['mg-custom-hold'];
assert.ok(customInfo, 'custom JSX MG was probed');
assert.equal(totalAnimatedFrames(customInfo.animatedRanges), 19, 'only 10 entrance (0..9) + 9 exit (111..119) frames are animated; middle 101 frames (10..110) are 1 static hold');

const videoFallbackInfo = summary.byItemId['mg-video-fallback'];
assert.deepEqual(videoFallbackInfo.animatedRanges, [[550, 610]], 'template referencing <Video> conservatively marks full span animated');

console.log('[verify] overlayMotionProbe passed');
