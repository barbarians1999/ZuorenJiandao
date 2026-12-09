import assert from 'node:assert/strict';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as Babel from '@babel/standalone';
import { computeScanFocusLayout, EXPLAINER_TEMPLATES } from './explainerTemplates';
import { TEMPLATES } from '../editor/initial';
import { prepareTemplate, validateTemplate, type MgComponent } from '../template-host';
import { buildCommands } from '../editor/storeCommandBuilder';
import { historyReduce, type History } from '../editor/reduce';
import {
  createProject,
  docFromTimeline,
  flushProjectSaves,
  loadProject,
  resetProjectStoreMemory,
  saveProject,
} from '../persist/projectStore';

assert.equal(EXPLAINER_TEMPLATES.length, 10);
assert.equal(new Set(TEMPLATES.map((template) => template.id)).size, TEMPLATES.length);

const EXPECTED_IDS = [
  'zuoren-explainer-scan-focus',
  'zuoren-explainer-flow-steps',
  'zuoren-explainer-data-counter',
  'zuoren-explainer-quote-card',
  'zuoren-explainer-strike-refute',
  'zuoren-explainer-table',
  'zuoren-explainer-map-route',
  'zuoren-explainer-bar-chart',
  'zuoren-explainer-line-chart',
  'zuoren-explainer-pie-chart',
] as const;

for (const id of EXPECTED_IDS) {
  assert.ok(EXPLAINER_TEMPLATES.some((t) => t.id === id), `missing ${id} in EXPLAINER_TEMPLATES`);
  assert.ok(TEMPLATES.some((t) => t.id === id), `missing ${id} in TEMPLATES`);
}

let history: History = {
  past: [],
  present: docFromTimeline({ fps: 30, width: 1920, height: 1080, items: [], selectedId: null }),
  future: [],
};
const commands = buildCommands((action) => { history = historyReduce(history, action); }, () => history.present);

for (const template of EXPLAINER_TEMPLATES) {
  assert.ok(TEMPLATES.includes(template), `${template.id} registered in TEMPLATES`);
  assert.ok(template.thumb?.startsWith('data:image/svg+xml'), `${template.id} has svg thumb`);
  assert.ok(template.propSchema.length >= 5 && template.propSchema.length <= 32, `${template.id} schema length ${template.propSchema.length} within 5..32`);
  assert.equal(new Set(template.propSchema.map((s) => s.key)).size, template.propSchema.length, `${template.id} unique schema keys`);
  validateTemplate(template.code);
  await prepareTemplate(template.code);

  const itemId = commands.addMotionGraphic(template, {
    durationInFrames: 180,
    name: `${template.name}-测试`,
    props: { customTag: 'verified' },
  });
  const timeline = history.present.timelines[0];
  const item = timeline.items.find((entry) => entry.id === itemId)!;
  assert.ok(item);
  assert.equal(item.templateId, template.id);
  assert.equal(item.durationInFrames, 180);
  assert.equal(item.name, `${template.name}-测试`);
  assert.equal(item.props?.customTag, 'verified');
}

const first = history.present.timelines[0].items[0];
history = historyReduce(history, {
  type: 'updateProps',
  id: first.id,
  patch: { labelText: '修改后标签', leaderDir: 'down', lockStartSec: 0.7 },
});
assert.equal(history.present.timelines[0].items[0].props?.labelText, '修改后标签');
assert.equal(history.present.timelines[0].items[0].props?.leaderDir, 'down');

const edited = history.present;
history = historyReduce(history, { type: 'undo' });
assert.notEqual(history.present.timelines[0].items[0].props?.labelText, '修改后标签');
history = historyReduce(history, { type: 'redo' });
assert.deepEqual(history.present, edited);

const originalFetch = globalThis.fetch;
globalThis.fetch = async () => new Response(null, { status: 404 });
try {
  resetProjectStoreMemory();
  const meta = await createProject('explainer-suite-regression', edited);
  await saveProject(meta.id, edited);
  await flushProjectSaves();
  const reopened = await loadProject(meta.id);
  assert.ok(reopened);
  assert.deepEqual(
    reopened.timelines[0].items.map((item) => item.props),
    edited.timelines[0].items.map((item) => item.props),
  );
  assert.equal(reopened.timelines[0].items[0].code, first.code);
} finally {
  resetProjectStoreMemory();
  globalThis.fetch = originalFetch;
}

// computeScanFocusLayout: empty label hides card, custom endX/endY auto-bends leader
{
  const def = computeScanFocusLayout(undefined, 1920, 1080);
  assert.equal(def.hasLabelCard, true);
  assert.equal(def.labelText, '重点目标锁定');

  const cleared = computeScanFocusLayout({ labelText: '' }, 1920, 1080);
  assert.equal(cleared.hasLabelCard, false);
  assert.equal(cleared.labelText, '');

  const blank = computeScanFocusLayout({ labelText: '   ', subText: ' ' }, 1920, 1080);
  assert.equal(blank.hasLabelCard, false);

  const subOnly = computeScanFocusLayout({ labelText: '', subText: '备注' }, 1920, 1080);
  assert.equal(subOnly.hasLabelCard, true);

  const rightUp = computeScanFocusLayout({ boxX: 35, boxY: 55, boxW: 20, boxH: 20, endX: 72, endY: 22, labelText: '' }, 1920, 1080);
  assert.equal(rightUp.hasLabelCard, false);
  assert.equal(rightUp.pointsLeft, false);
  assert.ok(rightUp.ax > rightUp.cx && rightUp.mx > rightUp.ax && rightUp.mx < rightUp.ex);
  assert.ok(Math.abs(rightUp.ex - 0.72 * 1920) < 0.01);
  assert.ok(Math.abs(rightUp.ey - 0.22 * 1080) < 0.01);
  assert.ok(Math.abs(rightUp.my - rightUp.ey) < 0.01);

  const leftDown = computeScanFocusLayout({ boxX: 65, boxY: 35, boxW: 20, boxH: 20, endX: 20, endY: 70 }, 1920, 1080);
  assert.equal(leftDown.pointsLeft, true);
  assert.ok(leftDown.ax < leftDown.cx && leftDown.mx < leftDown.ax && leftDown.mx > leftDown.ex);
  assert.ok(Math.abs(leftDown.ex - 0.20 * 1920) < 0.01);
  assert.ok(Math.abs(leftDown.ey - 0.70 * 1080) < 0.01);

  const topBend = computeScanFocusLayout({ boxX: 50, boxY: 65, boxW: 24, boxH: 20, endX: 54, endY: 18 }, 1920, 1080);
  assert.equal(topBend.ax, topBend.cx);
  assert.equal(topBend.ay, topBend.y0);
  assert.ok(Math.abs(topBend.ex - 0.54 * 1920) < 0.01);
  assert.ok(Math.abs(topBend.ey - 0.18 * 1080) < 0.01);
}

// Compile-and-render helper to verify frame-by-frame output of explainer kits
function compileForFrameRender(code: string, getFrame: () => number, fps = 30): MgComponent {
  const match = code.match(/const\s+([A-Za-z_$][\w$]*)\s*=/);
  if (!match) throw new Error('component name not found');
  const transpiled = Babel.transform(code, {
    presets: [['react', { runtime: 'classic' }]],
    filename: 'template.jsx',
  })?.code;
  if (!transpiled) throw new Error('babel produced empty output');
  const AbsoluteFill: React.FC<{ children?: React.ReactNode; style?: React.CSSProperties }> = ({ children, style }) =>
    React.createElement('div', { style }, children);
  const factory = new Function(
    'React',
    'useCurrentFrame',
    'useVideoConfig',
    'AbsoluteFill',
    `"use strict";\n${transpiled}\n;return ${match[1]};`,
  );
  return factory(React, getFrame, () => ({ fps, width: 1920, height: 1080 }), AbsoluteFill) as MgComponent;
}

function renderTemplateHtml(
  id: string,
  frame: number,
  propsOverride: Record<string, unknown> = {},
  durationInFrames = 300,
): string {
  const tpl = EXPLAINER_TEMPLATES.find((t) => t.id === id)!;
  assert.ok(tpl, `template ${id} exists`);
  let currentFrame = frame;
  const Comp = compileForFrameRender(tpl.code, () => currentFrame, tpl.fps);
  const html = renderToStaticMarkup(
    React.createElement(Comp, {
      item: {
        props: { ...tpl.props, ...propsOverride },
        width: tpl.width,
        height: tpl.height,
        durationInFrames,
        frameOffset: 0,
      },
    }),
  );
  assert.ok(!/\bNaN\b/.test(html), `${id} frame=${frame} must not contain NaN`);
  return html;
}

// 1. data-counter: long clips past 1.3s stay locked on endValue (never jump back to startValue)
{
  const startHtml = renderTemplateHtml('zuoren-explainer-data-counter', 0, {}, 600);
  assert.ok(startHtml.includes('15.8'), 'data-counter starts at 15.8');

  const midHtml = renderTemplateHtml('zuoren-explainer-data-counter', 24, {}, 600);
  assert.ok(!midHtml.includes('3,178'), 'data-counter is still rolling before rollEndSec');

  for (const frame of [54, 90, 150, 300, 580]) {
    const html = renderTemplateHtml('zuoren-explainer-data-counter', frame, {}, 600);
    assert.ok(html.includes('3,178'), `data-counter frame=${frame} locks cleanly on 3,178`);
  }

  // Repro case: 1.3s rollEndSec in a 10s clip
  for (const frame of [39, 45, 90, 180, 270]) {
    const html = renderTemplateHtml('zuoren-explainer-data-counter', frame, {
      startValue: 135,
      endValue: 3448,
      rollStartSec: 0.2,
      rollEndSec: 1.3,
    }, 300);
    assert.ok(html.includes('3,448'), `data-counter rollEndSec=1.3 frame=${frame} stays at 3,448`);
  }

  // Explicit frame override
  const byFrame = renderTemplateHtml('zuoren-explainer-data-counter', 60, {
    startValue: 10,
    endValue: 999,
    rollStartFrame: 10,
    rollEndFrame: 40,
  }, 180);
  assert.ok(byFrame.includes('999'), 'data-counter rollEndFrame override locks at 999');
}

// 2. strike-refute: duration & long-clip stability
{
  const pre = renderTemplateHtml('zuoren-explainer-strike-refute', 5, {}, 300);
  assert.ok(!pre.includes('scaleX('), 'strike line hidden before strikeStartSec');
  for (const frame of [40, 120, 280]) {
    const settled = renderTemplateHtml('zuoren-explainer-strike-refute', frame, {}, 300);
    assert.ok(settled.includes('scaleX(1)'), `strike line locked at scaleX(1) on frame=${frame}`);
  }
}

// 3. bar-chart: horizontal & vertical + themes + custom display text + timing
{
  const h0 = renderTemplateHtml('zuoren-explainer-bar-chart', 0);
  assert.ok(h0.includes('工业化进程耗时对比'));
  const h150 = renderTemplateHtml('zuoren-explainer-bar-chart', 150, {
    itemsText: '德国 | 45 | 年 | 40 多年\n日本 | 78 | 年 | 近 80 年\n*新中国 | 27 | 年 | 27 年',
    themePreset: 'crimson-archive',
  });
  assert.ok(h150.includes('40 多年') && h150.includes('近 80 年') && h150.includes('#d4af37'));

  const v150 = renderTemplateHtml('zuoren-explainer-bar-chart', 150, {
    orientation: 'vertical',
    itemsText: '1952年 | 135 | 万吨\n*1979年 | 3448 | 万吨',
  });
  assert.ok(v150.includes('135 万吨') && v150.includes('3,448 万吨'));
}

// 4. line-chart: linear & smooth + multi-series + highlight node callouts
{
  const linearHtml = renderTemplateHtml('zuoren-explainer-line-chart', 90);
  assert.ok(linearHtml.includes('历年钢产量增长趋势') && linearHtml.includes('3,448 万吨'));

  const smoothMulti = renderTemplateHtml('zuoren-explainer-line-chart', 120, {
    curveMode: 'smooth',
    seriesText: '*甲国 | 10, 40, 90, 160\n乙国 | 20, 35, 60, 85\n丙国 | 5, 18, 42, 70',
    xLabels: '1950, 1960, 1970, 1980',
    highlightNodes: '1980',
    themePreset: 'crimson-archive',
  });
  assert.ok(smoothMulti.includes('甲国') && smoothMulti.includes('乙国') && smoothMulti.includes('丙国'));
  assert.ok(smoothMulti.includes(' C'), 'smooth mode emits cubic Bezier C commands');
}

// 5. pie-chart: dual morph & single donut/pie + 100% single slice safety
{
  const dualHtml = renderTemplateHtml('zuoren-explainer-pie-chart', 120);
  assert.ok(dualHtml.includes('1949 年') && dualHtml.includes('1978 年') && dualHtml.includes('80% → 20%'));

  const singlePie = renderTemplateHtml('zuoren-explainer-pie-chart', 120, {
    layoutMode: 'single',
    chartStyle: 'pie',
    slicesText: '*公有制经济 | 65\n个体经济 | 20\n其他 | 15',
    themePreset: 'transparent-light',
  });
  assert.ok(singlePie.includes('公有制经济 65%') && singlePie.includes('个体经济 20%'));

  const fullSlice = renderTemplateHtml('zuoren-explainer-pie-chart', 120, {
    layoutMode: 'single',
    slicesText: '*全部 | 100\n其余 | 0',
  });
  assert.ok(fullSlice.includes('100%'));
}

// 6. Readable default sizing regressions across all 8 explainer kits
{
  const scanTpl = EXPLAINER_TEMPLATES.find((t) => t.id === 'zuoren-explainer-scan-focus')!;
  assert.equal(scanTpl.props.boxW, 28);
  assert.equal(scanTpl.props.boxH, 32);
  assert.equal(scanTpl.props.leaderLength, 140);
  const scanHtml = renderTemplateHtml('zuoren-explainer-scan-focus', 60);
  assert.ok(scanHtml.includes('font-size:40px'), 'scan-focus renders enlarged 40px label card');

  const flow3 = renderTemplateHtml('zuoren-explainer-flow-steps', 90);
  assert.ok(flow3.includes('font-size:54px'), 'flow-steps 3-step default uses 54px typography');
  const flow6 = renderTemplateHtml('zuoren-explainer-flow-steps', 120, {
    stepsText: '第一步\n第二步\n第三步\n第四步\n第五步\n第六步',
  });
  assert.ok(flow6.includes('font-size:38px'), 'flow-steps 6-step uses readable 38px typography');

  const counterHtml = renderTemplateHtml('zuoren-explainer-data-counter', 90);
  assert.ok(counterHtml.includes('width:1440px') && counterHtml.includes('font-size:96px'), 'data-counter enlarged card width and hero number');

  const quoteTpl = EXPLAINER_TEMPLATES.find((t) => t.id === 'zuoren-explainer-quote-card')!;
  assert.equal(quoteTpl.props.fontSize, 62);
  const quoteHtml = renderTemplateHtml('zuoren-explainer-quote-card', 120);
  assert.ok(quoteHtml.includes('width:1520px') && quoteHtml.includes('font-size:62px'), 'quote-card enlarged width and 62px font');

  const refuteTpl = EXPLAINER_TEMPLATES.find((t) => t.id === 'zuoren-explainer-strike-refute')!;
  assert.equal(refuteTpl.props.fontSize, 74);
  assert.equal(refuteTpl.props.strikeThickness, 11);
  const refuteHtml = renderTemplateHtml('zuoren-explainer-strike-refute', 60);
  assert.ok(refuteHtml.includes('font-size:74px'), 'strike-refute enlarged 74px claim font');

  for (const chartId of ['zuoren-explainer-bar-chart', 'zuoren-explainer-line-chart', 'zuoren-explainer-pie-chart']) {
    const chartHtml = renderTemplateHtml(chartId, 90);
    assert.ok(chartHtml.includes('scale(1.32)'), `${chartId} renders with 1.32 base scale at default cardScale=100`);
  }
}

// 7. Theme presets, visual styles, font schema, and cross-template batch skinning regressions
{
  const themeChecks: Array<[string, string]> = [
    ['modern-clean', '#2563eb'],
    ['slate-tech', '#38bdf8'],
    ['editorial-nyt', '#0f766e'],
    ['midnight-amber', '#f59e0b'],
    ['ivory-indigo', '#4f46e5'],
  ];

  for (const tpl of EXPLAINER_TEMPLATES) {
    assert.ok(tpl.propSchema.length <= 32, `${tpl.id} schema length <= 32`);
    assert.ok(tpl.propSchema.some((s) => s.key === 'themePreset' && s.type === 'select'), `${tpl.id} has themePreset select`);
    assert.ok(tpl.propSchema.some((s) => s.key === 'visualStyle' && s.type === 'select'), `${tpl.id} has visualStyle select`);
    assert.ok(tpl.propSchema.some((s) => s.key === 'fontFamily' && s.type === 'font'), `${tpl.id} has fontFamily font selector`);

    for (const [themePreset, expectedAccent] of themeChecks) {
      const html = renderTemplateHtml(tpl.id, 90, { themePreset });
      assert.ok(html.toLowerCase().includes(expectedAccent), `${tpl.id} renders accent ${expectedAccent} for theme ${themePreset}`);
    }

    const customHtml = renderTemplateHtml(tpl.id, 90, {
      themePreset: 'custom',
      cardBgColor: '#123456',
      boxBgColor: '#123456',
      labelBgColor: '#123456',
      accentColor: '#654321',
      accentBgColor: '#654321',
      strikeColor: '#654321',
      fontFamily: 'Noto Serif SC',
    });
    assert.ok(customHtml.includes('Noto Serif SC'), `${tpl.id} honors custom fontFamily`);

    for (const visualStyle of ['editorial', 'glass', 'minimal', 'pill-accent']) {
      const styleHtml = renderTemplateHtml(tpl.id, 90, { visualStyle });
      assert.ok(styleHtml.length > 0, `${tpl.id} renders visualStyle=${visualStyle}`);
    }
  }

  const radarScan = renderTemplateHtml('zuoren-explainer-scan-focus', 60, { visualStyle: 'circle-radar' });
  assert.ok(radarScan.includes('<ellipse'), 'scan-focus circle-radar renders ellipse frame');
  const fullBoxScan = renderTemplateHtml('zuoren-explainer-scan-focus', 60, { visualStyle: 'full-box' });
  assert.ok(fullBoxScan.includes('border-radius:10px'), 'scan-focus full-box renders rounded label box');

  const pillFlow = renderTemplateHtml('zuoren-explainer-flow-steps', 90, { visualStyle: 'pill' });
  assert.ok(pillFlow.includes('border-radius:999px'), 'flow-steps pill style uses pill radius');
  const underlineFlow = renderTemplateHtml('zuoren-explainer-flow-steps', 90, { visualStyle: 'underline' });
  assert.ok(underlineFlow.includes('>01<'), 'flow-steps underline style renders step index 01');

  // Comparison table: 4 presets, row timing, * highlight, manual cell line break, fontScale
  for (const preset of ['crimson-archive', 'warm-paper', 'blueprint-blue', 'dark-charcoal']) {
    const tblHtml = renderTemplateHtml('zuoren-explainer-table', 90, {
      themePreset: preset,
      tableTitle: '对比标题',
      headersText: '项目 | 甲方 | *乙方',
      rowsText: '第一行 | 普通内容\\n换行续行 | *重点内容\n*重点行 | 整行高亮 | 第三列',
      colWeights: '1, 1.5, 1.5',
      rowTimesSec: '0.2, 1.0',
      fontScale: 1.25,
    });
    assert.ok(tblHtml.includes('对比标题'), `table renders title for ${preset}`);
    assert.ok(tblHtml.includes('普通内容\n换行续行'), `table supports manual cell newline for ${preset}`);
    assert.ok(tblHtml.includes('grid-template-columns:1.00fr 1.50fr 1.50fr'), `table applies colWeights for ${preset}`);
  }
  const tblEarly = renderTemplateHtml('zuoren-explainer-table', 10, {
    rowsText: '第一行 | A | B\n第二行 | C | D',
    rowTimesSec: '0.1, 2.0',
  });
  assert.ok(tblEarly.includes('opacity:0'), 'second row remains hidden before its rowTimesSec');

  // Line chart endpoint values stay unclipped (outside clipPath with smart start/end anchors) & fontScale works across all 4 chart kits
  const lineHtml = renderTemplateHtml('zuoren-explainer-line-chart', 120, {
    xLabels: '1952, 1957, 1979',
    seriesText: '*钢产量 | 135, 535, 3448',
    highlightNodes: '1957',
    showNodeValues: true,
    fontScale: 1.4,
    titleFontSize: 52,
  });
  assert.ok(lineHtml.includes('font-size:52px'), 'line chart honors titleFontSize');
  assert.ok(lineHtml.includes('text-anchor="start"') && lineHtml.includes('>135<'), 'first node value uses start anchor outside clipPath');
  assert.ok(lineHtml.includes('text-anchor="end"') && lineHtml.includes('>3,448<'), 'last node value uses end anchor outside clipPath');
  assert.ok(lineHtml.includes('font-size="28"'), 'line chart scales node value font with fontScale 1.4');

  const barHtmlScaled = renderTemplateHtml('zuoren-explainer-bar-chart', 120, { fontScale: 1.4, titleFontSize: 48 });
  assert.ok(barHtmlScaled.includes('font-size:48px'), 'bar chart honors titleFontSize');
  assert.ok(barHtmlScaled.includes('font-size:36px'), 'bar chart scales bar labels with fontScale 1.4');

  const pieHtmlScaled = renderTemplateHtml('zuoren-explainer-pie-chart', 120, { fontScale: 1.5, titleFontSize: 50 });
  assert.ok(pieHtmlScaled.includes('font-size:50px'), 'pie chart honors titleFontSize');
  assert.ok(pieHtmlScaled.includes('font-size="50"'), 'pie chart scales dual donut % cleanly within inner ring at fontScale 1.5');
  assert.ok(pieHtmlScaled.includes('font-size:33px'), 'pie chart scales legend with fontScale 1.5');

  const counterHtmlScaled = renderTemplateHtml('zuoren-explainer-data-counter', 120, { fontScale: 1.25, titleFontSize: 54 });
  assert.ok(counterHtmlScaled.includes('font-size:54px'), 'data-counter honors titleFontSize');
  assert.ok(counterHtmlScaled.includes('font-size:120px'), 'data-counter scales hero number with fontScale 1.25');

  const mapEarly = renderTemplateHtml('zuoren-explainer-map-route', 5, {
    title: '一五计划工业路线',
    routesText: '北京(55,40) -> 鞍山(75,28) | 0.5 | 1.5 | #a62121 | solid',
    zonesText: '东北工业区(75,28,10,8) | 2.0 | #a62121',
  });
  assert.ok(mapEarly.includes('一五计划工业路线'), 'map-route renders title');
  assert.ok(!mapEarly.includes('东北工业区'), 'map-route hides zone before startSec');

  const mapLate = renderTemplateHtml('zuoren-explainer-map-route', 90, {
    title: '一五计划工业路线',
    routesText: '北京(55,40) -> 鞍山(75,28) | 0.5 | 1.5 | #a62121 | solid',
    zonesText: '东北工业区(75,28,10,8) | 2.0 | #a62121',
  });
  assert.ok(mapLate.includes('北京') && mapLate.includes('鞍山') && mapLate.includes('东北工业区'), 'map-route reveals waypoints and highlighted zones after arrival');
  assert.ok(mapLate.includes('<path'), 'map-route renders SVG route path');
}

console.log('explainerTemplates.verify: all 8 explainer kits compile in sandbox, themes/styles/fonts, data-counter/strike-refute stability, bar/line/pie charts, scan-focus layout, enlarged defaults, undo/redo, save and reopen OK');
