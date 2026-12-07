import type { Tpl } from '../types';
import {
  EXPLAINER_CARD_STYLE_OPTIONS,
  EXPLAINER_STYLE_HELPER_JS,
  EXPLAINER_TABLE_THEME_OPTIONS,
} from './explainerStylePresets';

function makeThumb(svgBody: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270" viewBox="0 0 480 270">${svgBody}</svg>`,
  )}`;
}

const TABLE_CARD_CODE = `const ComparisonTableCard = ({item}) => {
  const p = item.props || {};
  ${EXPLAINER_STYLE_HELPER_JS}
  const f = useCurrentFrame() + (item.frameOffset || 0);
  const { fps } = useVideoConfig();
  const dur = Math.max(1, item.durationInFrames || 180);
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const cubicOut = (t) => 1 - Math.pow(1 - clamp01(t), 3);

  const resolvedFont = resolveExplainerFont(p, '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif');
  const themeKey = String(p.themePreset || 'warm-paper');
  const visualStyle = String(p.visualStyle || 'classic');
  const activePreset = EXPLAINER_THEMES[themeKey] || EXPLAINER_THEMES['warm-paper'];
  const cardBg = pickThemeColor(themeKey, p.cardBgColor, '#f4ecda', activePreset.cardBg);
  const inkColor = pickThemeColor(themeKey, p.inkColor, '#1c1816', activePreset.ink);
  const accentColor = pickThemeColor(themeKey, p.accentColor, '#a62121', activePreset.accent);
  const mutedInk = activePreset.mutedInk;
  const defaultAlphaPct = themeKey === 'dark-charcoal' ? 84 : 94;
  const rawOpacity = p.cardBgOpacity !== undefined && p.cardBgOpacity !== '' ? Number(p.cardBgOpacity) : defaultAlphaPct;
  const bgAlpha = activePreset.transparent ? 0 : clamp01((Number.isFinite(rawOpacity) ? rawOpacity : defaultAlphaPct) / 100);
  const fontScale = Math.max(0.7, Math.min(1.8, Number(p.fontScale ?? 1) || 1));
  const fs = (base) => Math.round(base * fontScale);
  const padX = Math.round(22 * fontScale);
  const padY = Math.round(14 * fontScale);

  const chrome = resolveExplainerCardChrome(visualStyle, activePreset, cardBg, inkColor, accentColor, bgAlpha, {
    radius: 16,
    padCard: Math.round(30 * fontScale) + 'px ' + Math.round(38 * fontScale) + 'px',
    padPlain: '16px 24px',
    topBarW: 6,
    classicAccentSide: 'top',
  });

  const normalizeCellBreaks = (txt) => String(txt || '')
    .replace(/<br\\s*\\/?>/gi, '\\n')
    .replace(/\\\\n/g, '\\n')
    .trim();

  const rawHeaders = String(p.headersText ?? '对照维度 | 印度（私有制） | *新中国（公有制）')
    .split(/[|｜]+/)
    .map((s) => s.trim())
    .filter((s, idx, arr) => s.length > 0 || arr.length <= 1);

  const parsedHeaders = (rawHeaders.length >= 2 ? rawHeaders : ['对照维度', '对比项 A', '*对比项 B']).map((h) => {
    const isAccent = h.startsWith('*');
    return {
      text: normalizeCellBreaks(h.replace(/^\\*+/, '').trim()),
      isAccent,
    };
  });

  const rawRows = String(p.rowsText ?? '土地制度 | 保留地主土地私有 | *彻底土改实现耕者有其田\\n积累能力 | 资本分散难以集中 | *统筹积累投向核心基建\\n工业路径 | 依赖外资轻工业起步 | *独立建成完整工业体系')
    .split(/\\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const parsedRows = (rawRows.length ? rawRows : ['示例维度 | 方案 A | *方案 B']).map((line) => {
    const rawCells = line.split(/[|｜]+/).map((s) => s.trim());
    const firstRaw = rawCells[0] || '';
    const rowAccent = firstRaw.startsWith('*');
    const cells = rawCells.map((cell, ci) => {
      const cellAccent = ci === 0 ? rowAccent : cell.startsWith('*');
      return {
        text: normalizeCellBreaks(cell.replace(/^\\*+/, '').trim()),
        isAccent: cellAccent,
      };
    });
    return { rowAccent, cells };
  });

  const colCount = Math.max(
    parsedHeaders.length,
    ...parsedRows.map((r) => r.cells.length),
    2,
  );

  const headers = Array.from({ length: colCount }, (_, ci) => parsedHeaders[ci] || { text: '列 ' + (ci + 1), isAccent: false });
  const rows = parsedRows.map((r) => ({
    rowAccent: r.rowAccent,
    cells: Array.from({ length: colCount }, (_, ci) => r.cells[ci] || { text: '', isAccent: false }),
  }));

  const rawWeights = String(p.colWeights || '')
    .split(/[,，:：|\\s]+/)
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
  const weights = Array.from({ length: colCount }, (_, ci) => {
    if (ci < rawWeights.length) return rawWeights[ci];
    if (colCount >= 3) return ci === 0 ? 0.82 : 1.25;
    return ci === 0 ? 0.9 : 1.3;
  });
  const gridTemplateColumns = weights.map((w) => w.toFixed(2) + 'fr').join(' ');

  const parsedRowFrames = String(p.rowFrames || '')
    .split(/[,，\\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => Number(s))
    .filter((n) => Number.isFinite(n) && n >= 0);

  const parsedRowTimesSec = String(p.rowTimesSec ?? '0.3, 0.9, 1.5, 2.1')
    .split(/[,，\\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => Number(s))
    .filter((n) => Number.isFinite(n) && n >= 0);

  const hasTiming = parsedRowFrames.length > 0 || parsedRowTimesSec.length > 0;
  const rowAnimFrames = Math.max(3, Math.round(Math.max(0.08, Number(p.rowAnimDurationSec ?? 0.35)) * fps));
  const rowStarts = rows.map((_, rIdx) => {
    if (!hasTiming) return 0;
    if (parsedRowFrames.length > 0) {
      if (rIdx < parsedRowFrames.length) return Math.round(parsedRowFrames[rIdx]);
      const last = Math.round(parsedRowFrames[parsedRowFrames.length - 1]);
      return last + Math.round(0.5 * fps) * (rIdx - parsedRowFrames.length + 1);
    }
    if (rIdx < parsedRowTimesSec.length) return Math.round(parsedRowTimesSec[rIdx] * fps);
    const lastSec = parsedRowTimesSec[parsedRowTimesSec.length - 1];
    return Math.round((lastSec + 0.55 * (rIdx - parsedRowTimesSec.length + 1)) * fps);
  });

  const enterP = cubicOut(f / 10);
  const exitP = f > dur - 10 ? clamp01((dur - f) / 10) : 1;
  const tableTitle = String(p.tableTitle ?? '两种制度核心对照').trim();
  const titleFontSize = Number(p.titleFontSize) > 0 ? Math.round(Number(p.titleFontSize)) : fs(34);
  const footnote = String(p.footnote || '').trim();
  const posY = Number(p.posY ?? 45);
  const cardScale = Math.max(0.5, Math.min(1.5, Number(p.cardScale ?? 100) / 100));

  const cellBorderColor = activePreset.isDark ? hexToRgba(inkColor, 0.20) : hexToRgba(mutedInk, 0.28);
  const outerBorderColor = activePreset.isDark ? hexToRgba(accentColor, 0.45) : hexToRgba(inkColor, 0.28);
  const headerBg = hexToRgba(accentColor, activePreset.isDark ? 0.22 : 0.12);
  const accentHeaderBg = accentColor;
  const zebraBg = activePreset.isDark ? 'rgba(255,255,255,0.035)' : hexToRgba(mutedInk, 0.06);
  const rowHighlightBg = hexToRgba(accentColor, activePreset.isDark ? 0.20 : 0.12);
  const cellHighlightBg = hexToRgba(accentColor, activePreset.isDark ? 0.16 : 0.09);

  const lastRowEnd = rowStarts.length ? rowStarts[rowStarts.length - 1] + rowAnimFrames : 10;
  const footnoteP = f >= lastRowEnd ? 1 : cubicOut((f - Math.max(0, lastRowEnd - 12)) / 10);

  return (
    <AbsoluteFill style={{ pointerEvents: 'none', fontFamily: resolvedFont }}>
      <div style={{
        position: 'absolute',
        left: '50%',
        top: posY + '%',
        width: 1440,
        maxWidth: '91%',
        transform: 'translate(-50%, -50%) scale(' + cardScale + ') translateY(' + ((1 - enterP) * 18) + 'px)',
        ...chrome.style,
        color: inkColor,
        opacity: enterP * exitP,
        boxSizing: 'border-box',
      }}>
        {tableTitle ? (
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: Math.round(12 * fontScale),
            fontSize: titleFontSize,
            fontWeight: 800,
            letterSpacing: 0.5,
            marginBottom: Math.round(18 * fontScale),
            paddingBottom: chrome.isEditorial ? Math.round(10 * fontScale) : 0,
            borderBottom: chrome.isEditorial ? ('2px solid ' + inkColor) : 'none',
            color: inkColor,
          }}>
            {!chrome.isEditorial && (
              <span style={{
                width: Math.max(5, Math.round(6 * fontScale)),
                height: Math.round(titleFontSize * 0.92),
                borderRadius: chrome.isGlass ? 999 : 3,
                background: accentColor,
                flexShrink: 0,
              }} />
            )}
            <span>{tableTitle}</span>
          </div>
        ) : null}

        <div style={{
          border: '1.5px solid ' + outerBorderColor,
          borderRadius: chrome.isEditorial ? 0 : 10,
          overflow: 'hidden',
        }}>
          <div style={{
            display: 'grid',
            gridTemplateColumns,
            borderBottom: '2px solid ' + outerBorderColor,
          }}>
            {headers.map((h, ci) => (
              <div key={ci} style={{
                padding: padY + 'px ' + padX + 'px',
                background: h.isAccent ? accentHeaderBg : headerBg,
                color: h.isAccent ? activePreset.accentText : inkColor,
                fontSize: fs(25),
                fontWeight: 800,
                lineHeight: 1.35,
                whiteSpace: 'pre-line',
                wordBreak: 'break-word',
                overflowWrap: 'anywhere',
                borderLeft: ci > 0 ? ('1px solid ' + cellBorderColor) : 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'flex-start',
                boxSizing: 'border-box',
              }}>
                {h.text}
              </div>
            ))}
          </div>

          {rows.map((row, ri) => {
            const startF = rowStarts[ri] ?? 0;
            const rowP = !hasTiming ? 1 : (f <= startF ? 0 : f >= startF + rowAnimFrames ? 1 : cubicOut((f - startF) / rowAnimFrames));
            const baseRowBg = row.rowAccent ? rowHighlightBg : (ri % 2 === 1 ? zebraBg : 'transparent');
            return (
              <div key={ri} style={{
                display: 'grid',
                gridTemplateColumns,
                background: baseRowBg,
                borderTop: ri > 0 ? ('1px solid ' + cellBorderColor) : 'none',
                borderLeft: row.rowAccent ? ('5px solid ' + accentColor) : '5px solid transparent',
                opacity: rowP,
                transform: 'translateY(' + ((1 - rowP) * 14).toFixed(2) + 'px)',
              }}>
                {row.cells.map((cell, ci) => {
                  const colAccent = headers[ci] && headers[ci].isAccent;
                  const cellHighlighted = row.rowAccent || cell.isAccent || colAccent;
                  const cellBg = !row.rowAccent && (cell.isAccent || colAccent) ? cellHighlightBg : 'transparent';
                  const isFirstCol = ci === 0;
                  return (
                    <div key={ci} style={{
                      padding: padY + 'px ' + padX + 'px',
                      background: cellBg,
                      color: (row.rowAccent || cell.isAccent) ? (activePreset.isDark ? '#ffffff' : accentColor) : inkColor,
                      fontSize: fs(23),
                      fontWeight: cellHighlighted || isFirstCol ? 700 : 500,
                      lineHeight: 1.44,
                      whiteSpace: 'pre-line',
                      wordBreak: 'break-word',
                      overflowWrap: 'anywhere',
                      borderLeft: ci > 0 ? ('1px solid ' + cellBorderColor) : 'none',
                      display: 'flex',
                      alignItems: 'center',
                      boxSizing: 'border-box',
                    }}>
                      {cell.text}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>

        {footnote ? (
          <div style={{
            marginTop: Math.round(14 * fontScale),
            paddingTop: Math.round(10 * fontScale),
            borderTop: '1px solid ' + cellBorderColor,
            fontSize: fs(20),
            fontWeight: 600,
            color: mutedInk,
            opacity: footnoteP,
            transform: 'translateY(' + ((1 - footnoteP) * 6).toFixed(2) + 'px)',
          }}>
            {footnote}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};`;

export const EXPLAINER_TABLE_TEMPLATE: Tpl = {
  id: 'zuoren-explainer-table',
  name: '档案对照表',
  category: 'explainer-kits',
  description: '自动对齐的档案对照表组件，支持可选主标题、| 分隔表头与多行数据、格内换行、* 高亮整行或重点列、列宽权重、逐行踩点入场及 4 套配色主题。',
  tags: ['科普', '对照表', '对比表格', '档案'],
  width: 1920,
  height: 1080,
  fps: 30,
  durationInFrames: 180,
  props: {
    tableTitle: '两种制度核心对照',
    headersText: '对照维度 | 印度（私有制） | *新中国（公有制）',
    rowsText: '土地制度 | 保留地主土地私有 | *彻底土改实现耕者有其田\n积累能力 | 资本分散难以集中 | *统筹积累投向核心基建\n工业路径 | 依赖外资轻工业起步 | *独立建成完整工业体系',
    colWeights: '',
    rowTimesSec: '0.3, 0.9, 1.5, 2.1',
    rowFrames: '',
    rowAnimDurationSec: 0.35,
    fontScale: 1,
    titleFontSize: 0,
    footnote: '',
    themePreset: 'warm-paper',
    visualStyle: 'classic',
    fontFamily: 'Noto Sans SC',
    posY: 45,
    cardScale: 100,
    cardBgOpacity: 94,
    cardBgColor: '#f4ecda',
    inkColor: '#1c1816',
    accentColor: '#a62121',
  },
  propSchema: [
    { key: 'tableTitle', type: 'string', label: '表格主标题（留空隐藏）', defaultValue: '两种制度核心对照' },
    { key: 'headersText', type: 'string', label: '表头（| 分隔，前缀 * 高亮整列）', defaultValue: '对照维度 | 印度（私有制） | *新中国（公有制）' },
    { key: 'rowsText', type: 'text', label: '表格行（每行一条，| 分隔列，格内可用 \\n 换行，* 高亮行/格）', defaultValue: '土地制度 | 保留地主土地私有 | *彻底土改实现耕者有其田\n积累能力 | 资本分散难以集中 | *统筹积累投向核心基建\n工业路径 | 依赖外资轻工业起步 | *独立建成完整工业体系' },
    { key: 'colWeights', type: 'string', label: '列宽权重（逗号分隔，留空自动）', defaultValue: '' },
    { key: 'rowTimesSec', type: 'string', label: '逐行落位时间（秒，逗号分隔）', defaultValue: '0.3, 0.9, 1.5, 2.1' },
    { key: 'fontScale', type: 'number', label: '字号缩放倍率', defaultValue: 1, min: 0.7, max: 1.8, step: 0.05 },
    { key: 'titleFontSize', type: 'number', label: '主标题字号 (0=自动)', defaultValue: 0, min: 0, max: 84, step: 2 },
    { key: 'footnote', type: 'string', label: '底部注释（选填）', defaultValue: '' },
    { key: 'themePreset', type: 'select', label: '配色主题', defaultValue: 'warm-paper', options: EXPLAINER_TABLE_THEME_OPTIONS },
    { key: 'visualStyle', type: 'select', label: '卡片样式', defaultValue: 'classic', options: EXPLAINER_CARD_STYLE_OPTIONS },
    { key: 'fontFamily', type: 'font', label: '字体', defaultValue: 'Noto Sans SC' },
    { key: 'posY', type: 'number', label: '画面垂直位置 (%)', defaultValue: 45, min: 15, max: 80, step: 1 },
    { key: 'cardScale', type: 'number', label: '整体缩放 (%)', defaultValue: 100, min: 50, max: 150, step: 5 },
    { key: 'cardBgOpacity', type: 'number', label: '底卡不透明度 (%)', defaultValue: 94, min: 0, max: 100, step: 5 },
    { key: 'cardBgColor', type: 'color', label: '底卡颜色', defaultValue: '#f4ecda' },
    { key: 'inkColor', type: 'color', label: '主文字颜色', defaultValue: '#1c1816' },
    { key: 'accentColor', type: 'color', label: '重点高亮色', defaultValue: '#a62121' },
    { key: 'rowFrames', type: 'string', label: '踩点：逐行落位帧（优先于秒数）', defaultValue: '' },
    { key: 'rowAnimDurationSec', type: 'number', label: '单行入场时长 (秒)', defaultValue: 0.35, min: 0.1, max: 1.5, step: 0.05 },
  ],
  thumb: makeThumb(
    `<rect width="480" height="270" fill="#4b0a0e"/>`
    + `<rect x="34" y="26" width="412" height="218" rx="10" fill="#f4ecda"/>`
    + `<rect x="34" y="26" width="412" height="5" fill="#a62121"/>`
    + `<text x="56" y="60" fill="#1c1816" font-size="16" font-weight="800" font-family="Microsoft YaHei,sans-serif">两种制度核心对照</text>`
    + `<rect x="54" y="76" width="372" height="32" fill="#e8dbc2"/>`
    + `<rect x="302" y="76" width="124" height="32" fill="#a62121"/>`
    + `<text x="68" y="97" fill="#1c1816" font-size="12" font-weight="800">对照维度</text>`
    + `<text x="190" y="97" fill="#1c1816" font-size="12" font-weight="800">印度（私有制）</text>`
    + `<text x="316" y="97" fill="#fff8ee" font-size="12" font-weight="800">新中国（公有制）</text>`
    + `<rect x="54" y="108" width="372" height="114" fill="none" stroke="#8c7a65" stroke-opacity="0.45"/>`
    + `<line x1="54" y1="146" x2="426" y2="146" stroke="#8c7a65" stroke-opacity="0.35"/>`
    + `<line x1="54" y1="184" x2="426" y2="184" stroke="#8c7a65" stroke-opacity="0.35"/>`
    + `<line x1="168" y1="76" x2="168" y2="222" stroke="#8c7a65" stroke-opacity="0.35"/>`
    + `<line x1="302" y1="76" x2="302" y2="222" stroke="#8c7a65" stroke-opacity="0.35"/>`
    + `<rect x="302" y="108" width="124" height="114" fill="#a62121" fill-opacity="0.1"/>`
    + `<text x="68" y="132" fill="#1c1816" font-size="12" font-weight="700">土地制度</text>`
    + `<text x="180" y="132" fill="#1c1816" font-size="11">保留地主私有</text>`
    + `<text x="314" y="132" fill="#a62121" font-size="11" font-weight="700">耕者有其田</text>`
    + `<text x="68" y="170" fill="#1c1816" font-size="12" font-weight="700">积累能力</text>`
    + `<text x="180" y="170" fill="#1c1816" font-size="11">资本分散难集中</text>`
    + `<text x="314" y="170" fill="#a62121" font-size="11" font-weight="700">统筹投向基建</text>`
    + `<text x="68" y="208" fill="#1c1816" font-size="12" font-weight="700">工业路径</text>`
    + `<text x="180" y="208" fill="#1c1816" font-size="11">依赖外资起步</text>`
    + `<text x="314" y="208" fill="#a62121" font-size="11" font-weight="700">完整工业体系</text>`,
  ),
  code: TABLE_CARD_CODE,
};
