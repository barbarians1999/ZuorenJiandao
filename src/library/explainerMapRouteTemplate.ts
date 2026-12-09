import type { Tpl } from '../types';
import {
  EXPLAINER_CARD_STYLE_OPTIONS,
  EXPLAINER_STYLE_HELPER_JS,
  EXPLAINER_THEME_OPTIONS,
} from './explainerStylePresets';

function makeThumb(svgBody: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270" viewBox="0 0 480 270">${svgBody}</svg>`,
  )}`;
}

const MAP_ROUTE_CODE = `const HistoricalMapRoute = ({item}) => {
  const p = item.props || {};
  ${EXPLAINER_STYLE_HELPER_JS}
  const f = useCurrentFrame() + (item.frameOffset || 0);
  const { fps } = useVideoConfig();
  const dur = Math.max(1, item.durationInFrames || 240);
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const easeInOut = (t) => {
    const c = clamp01(t);
    return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
  };
  const cubicOut = (t) => 1 - Math.pow(1 - clamp01(t), 3);

  const resolvedFont = resolveExplainerFont(p, '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif');
  const themeKey = String(p.themePreset || 'warm-paper');
  const visualStyle = String(p.visualStyle || 'classic');
  const activePreset = EXPLAINER_THEMES[themeKey] || EXPLAINER_THEMES['warm-paper'];
  const cardBg = pickThemeColor(themeKey, p.cardBgColor, '#f4ecda', activePreset.cardBg);
  const inkColor = pickThemeColor(themeKey, p.inkColor, '#1c1816', activePreset.ink);
  const accentColor = pickThemeColor(themeKey, p.accentColor, '#a62121', activePreset.accent);
  const mutedInk = activePreset.mutedInk;
  const fontScale = Math.max(0.7, Math.min(1.8, Number(p.fontScale ?? 1) || 1));
  const fs = (base) => Math.round(base * fontScale);

  const W = 1920;
  const H = 1080;
  const enterP = cubicOut(f / 10);
  const exitP = f > dur - 10 ? clamp01((dur - f) / 10) : 1;

  const mapImageSrc = String(p.mapImageSrc || '').trim();
  const defaultMapBgOpacity = mapImageSrc ? 100 : 0;
  const rawMapBgOp = p.mapBgOpacity !== undefined && p.mapBgOpacity !== '' ? Number(p.mapBgOpacity) : defaultMapBgOpacity;
  const mapBgAlpha = clamp01((Number.isFinite(rawMapBgOp) ? rawMapBgOp : defaultMapBgOpacity) / 100);
  const showGrid = p.showGridOverlay !== undefined ? Boolean(p.showGridOverlay) : !mapImageSrc;
  const curveStyle = String(p.curveStyle || 'smooth') === 'straight' ? 'straight' : 'smooth';
  const strokeW = Math.max(2, Math.min(14, Number(p.strokeWidth ?? 5) || 5));
  const showHeadGlow = p.showHeadGlow !== false;
  const showWaypoints = p.showWaypoints !== false;
  const title = String(p.title ?? '重点路线与区域示意图').trim();
  const subtitle = String(p.subtitle || '').trim();

  const defaultRoutes = '北京(56,42) -> 沈阳(72,30) -> 鞍山(74,35) -> 长春(78,22) | 0.4 | 1.8 | ' + accentColor + ' | solid\\n西安(44,58) -> 武汉(58,64) -> 株洲(57,74) | 1.1 | 1.6 | ' + (activePreset.secondary || '#3d5a73') + ' | dashed';
  const rawRoutes = String(p.routesText ?? defaultRoutes).split(/\\n/).map((l) => l.trim()).filter(Boolean);

  const parseWaypoint = (token) => {
    const m = /^(.*?)\\(\\s*([-\\d.]+)\\s*[,，]\\s*([-\\d.]+)\\s*\\)$/.exec(token.trim());
    if (!m) return null;
    const xPct = Number(m[2]);
    const yPct = Number(m[3]);
    if (!Number.isFinite(xPct) || !Number.isFinite(yPct)) return null;
    return {
      label: m[1].trim(),
      x: Math.max(0, Math.min(100, xPct)) * W / 100,
      y: Math.max(0, Math.min(100, yPct)) * H / 100,
    };
  };

  const buildSmoothSpline = (pts) => {
    const dense = [];
    const wpSampleIdx = [];
    let dStr = '';
    if (pts.length < 2) return { dStr: '', dense: [], wpSampleIdx: [], cumLen: [0], totalLen: 0 };
    if (curveStyle === 'straight') {
      dStr = 'M ' + pts[0].x.toFixed(1) + ' ' + pts[0].y.toFixed(1);
      dense.push({ x: pts[0].x, y: pts[0].y });
      wpSampleIdx.push(0);
      for (let i = 1; i < pts.length; i++) {
        dStr += ' L ' + pts[i].x.toFixed(1) + ' ' + pts[i].y.toFixed(1);
        const a = pts[i - 1];
        const b = pts[i];
        const steps = 16;
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          dense.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
        }
        wpSampleIdx.push(dense.length - 1);
      }
    } else {
      dStr = 'M ' + pts[0].x.toFixed(1) + ' ' + pts[0].y.toFixed(1);
      dense.push({ x: pts[0].x, y: pts[0].y });
      wpSampleIdx.push(0);
      for (let i = 0; i < pts.length - 1; i++) {
        const p0 = pts[Math.max(0, i - 1)];
        const p1 = pts[i];
        const p2 = pts[i + 1];
        const p3 = pts[Math.min(pts.length - 1, i + 2)];
        const c1x = p1.x + (p2.x - p0.x) / 6;
        const c1y = p1.y + (p2.y - p0.y) / 6;
        const c2x = p2.x - (p3.x - p1.x) / 6;
        const c2y = p2.y - (p3.y - p1.y) / 6;
        dStr += ' C ' + c1x.toFixed(1) + ' ' + c1y.toFixed(1) + ', ' + c2x.toFixed(1) + ' ' + c2y.toFixed(1) + ', ' + p2.x.toFixed(1) + ' ' + p2.y.toFixed(1);
        const steps = 24;
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          const u = 1 - t;
          const bx = u * u * u * p1.x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * p2.x;
          const by = u * u * u * p1.y + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * p2.y;
          dense.push({ x: bx, y: by });
        }
        wpSampleIdx.push(dense.length - 1);
      }
    }
    const cumLen = [0];
    let totalLen = 0;
    for (let i = 1; i < dense.length; i++) {
      const dx = dense[i].x - dense[i - 1].x;
      const dy = dense[i].y - dense[i - 1].y;
      totalLen += Math.hypot(dx, dy);
      cumLen.push(totalLen);
    }
    return { dStr, dense, wpSampleIdx, cumLen, totalLen: Math.max(1, totalLen) };
  };

  const sampleSplineAt = (geom, progress) => {
    const target = clamp01(progress) * geom.totalLen;
    const { dense, cumLen } = geom;
    if (!dense.length) return { x: 0, y: 0, angleDeg: 0 };
    let idx = 1;
    while (idx < cumLen.length - 1 && cumLen[idx] < target) idx++;
    const prevL = cumLen[idx - 1] || 0;
    const nextL = cumLen[idx] || geom.totalLen;
    const span = Math.max(1e-4, nextL - prevL);
    const localT = clamp01((target - prevL) / span);
    const a = dense[idx - 1] || dense[0];
    const b = dense[idx] || a;
    const x = a.x + (b.x - a.x) * localT;
    const y = a.y + (b.y - a.y) * localT;
    const angleDeg = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
    return { x, y, angleDeg };
  };

  const routes = rawRoutes.map((line, rIdx) => {
    const parts = line.split('|').map((s) => s.trim());
    const wpRaw = (parts[0] || '').split(/->|→/).map(parseWaypoint).filter(Boolean);
    const startSec = parts[1] !== undefined && parts[1] !== '' && Number.isFinite(Number(parts[1])) ? Math.max(0, Number(parts[1])) : rIdx * 0.6;
    const durSec = parts[2] !== undefined && parts[2] !== '' && Number.isFinite(Number(parts[2])) ? Math.max(0.1, Number(parts[2])) : 1.5;
    const color = parts[3] && /^#/.test(parts[3]) ? parts[3] : (rIdx === 0 ? accentColor : (activePreset.secondary || '#3d5a73'));
    const styleKind = String(parts[4] || 'solid').toLowerCase() === 'dashed' ? 'dashed' : 'solid';
    const geom = buildSmoothSpline(wpRaw);
    const startF = startSec * fps;
    const spanF = Math.max(3, durSec * fps);
    const rawP = clamp01((f - startF) / spanF);
    const drawP = easeInOut(rawP);
    return {
      rIdx,
      waypoints: wpRaw,
      color,
      styleKind,
      geom,
      rawP,
      drawP,
    };
  }).filter((r) => r.waypoints.length >= 2);

  const defaultZones = '东北工业走廊(75,30,11,10) | 1.8 | ' + accentColor;
  const rawZones = String(p.zonesText ?? defaultZones).split(/\\n/).map((l) => l.trim()).filter(Boolean);
  const zones = rawZones.map((line, zIdx) => {
    const parts = line.split('|').map((s) => s.trim());
    const m = /^(.*?)\\(\\s*([-\\d.]+)\\s*[,，]\\s*([-\\d.]+)\\s*[,，]\\s*([-\\d.]+)(?:\\s*[,，]\\s*([-\\d.]+))?\\s*\\)$/.exec(parts[0] || '');
    if (!m) return null;
    const cx = Math.max(0, Math.min(100, Number(m[2]))) * W / 100;
    const cy = Math.max(0, Math.min(100, Number(m[3]))) * H / 100;
    const rx = Math.max(20, Number(m[4]) * W / 100);
    const ry = m[5] !== undefined ? Math.max(20, Number(m[5]) * H / 100) : rx;
    const startSec = parts[1] !== undefined && parts[1] !== '' && Number.isFinite(Number(parts[1])) ? Math.max(0, Number(parts[1])) : 1.4 + zIdx * 0.4;
    const color = parts[2] && /^#/.test(parts[2]) ? parts[2] : accentColor;
    const zp = cubicOut((f - startSec * fps) / Math.max(4, 0.45 * fps));
    return { zIdx, label: m[1].trim(), cx, cy, rx, ry, color, zp };
  }).filter(Boolean);

  const headerChrome = resolveExplainerCardChrome(visualStyle, activePreset, cardBg, inkColor, accentColor, 0.92, {
    radius: 12,
    padCard: Math.round(14 * fontScale) + 'px ' + Math.round(24 * fontScale) + 'px',
    padPlain: '10px 18px',
    topBarW: 5,
    classicAccentSide: 'left',
  });

  const uid = 'mr_' + String(item.templateId || 'map').replace(/[^a-zA-Z0-9]/g, '_');

  return (
    <AbsoluteFill style={{ pointerEvents: 'none', fontFamily: resolvedFont, opacity: enterP * exitP }}>
      {mapImageSrc && mapBgAlpha > 0 ? (
        <AbsoluteFill style={{ opacity: mapBgAlpha }}>
          <Img src={mapImageSrc} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        </AbsoluteFill>
      ) : null}

      <svg width="100%" height="100%" viewBox={'0 0 ' + W + ' ' + H} style={{ position: 'absolute', inset: 0, overflow: 'visible' }}>
        <defs>
          {routes.map((r) => (
            r.styleKind === 'dashed' ? (
              <mask key={'m-' + r.rIdx} id={uid + '-mask-' + r.rIdx}>
                <path
                  d={r.geom.dStr}
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth={strokeW + 10}
                  strokeLinecap="round"
                  strokeDasharray={r.geom.totalLen}
                  strokeDashoffset={r.geom.totalLen * (1 - r.drawP)}
                />
              </mask>
            ) : null
          ))}
        </defs>

        {showGrid && (
          <g opacity={0.22}>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((gx) => (
              <line key={'gx-' + gx} x1={gx * 192} y1={0} x2={gx * 192} y2={H} stroke={mutedInk} strokeWidth={1} strokeDasharray="6 8" />
            ))}
            {[1, 2, 3, 4, 5].map((gy) => (
              <line key={'gy-' + gy} x1={0} y1={gy * 180} x2={W} y2={gy * 180} stroke={mutedInk} strokeWidth={1} strokeDasharray="6 8" />
            ))}
            <g transform="translate(1820, 960)" opacity={0.85}>
              <circle cx={0} cy={0} r={34} fill="none" stroke={inkColor} strokeWidth={1.5} />
              <path d="M 0 -28 L 8 4 L 0 -2 L -8 4 Z" fill={accentColor} />
              <path d="M 0 28 L 8 -4 L 0 2 L -8 -4 Z" fill={mutedInk} opacity={0.5} />
              <text x={0} y={-40} textAnchor="middle" fill={inkColor} fontSize={14} fontWeight={800}>N</text>
            </g>
          </g>
        )}

        {zones.map((z) => {
          if (z.zp <= 0.01) return null;
          return (
            <g key={'z-' + z.zIdx} opacity={z.zp}>
              <ellipse
                cx={z.cx}
                cy={z.cy}
                rx={z.rx * (0.85 + 0.15 * z.zp)}
                ry={z.ry * (0.85 + 0.15 * z.zp)}
                fill={hexToRgba(z.color, 0.14)}
                stroke={z.color}
                strokeWidth={2.5}
                strokeDasharray="10 6"
              />
              {z.label ? (
                <text
                  x={z.cx}
                  y={z.cy - z.ry - 14}
                  textAnchor="middle"
                  fill={z.color}
                  fontSize={fs(22)}
                  fontWeight={800}
                  stroke={cardBg}
                  strokeWidth={5}
                  paintOrder="stroke"
                >
                  {z.label}
                </text>
              ) : null}
            </g>
          );
        })}

        {routes.map((r) => {
          if (r.rawP <= 0.002) return null;
          const head = sampleSplineAt(r.geom, r.drawP);
          const headVisible = r.drawP > 0.02;
          const arrowSize = Math.max(12, strokeW * 2.8);
          return (
            <g key={'r-' + r.rIdx}>
              <path
                d={r.geom.dStr}
                fill="none"
                stroke={hexToRgba(r.color, 0.22)}
                strokeWidth={strokeW + 8}
                strokeLinecap="round"
                strokeDasharray={r.styleKind === 'solid' ? r.geom.totalLen : undefined}
                strokeDashoffset={r.styleKind === 'solid' ? r.geom.totalLen * (1 - r.drawP) : undefined}
                mask={r.styleKind === 'dashed' ? ('url(#' + uid + '-mask-' + r.rIdx + ')') : undefined}
              />
              <path
                d={r.geom.dStr}
                fill="none"
                stroke={r.color}
                strokeWidth={strokeW}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray={r.styleKind === 'dashed' ? (strokeW * 3 + ' ' + strokeW * 2) : r.geom.totalLen}
                strokeDashoffset={r.styleKind === 'solid' ? r.geom.totalLen * (1 - r.drawP) : undefined}
                mask={r.styleKind === 'dashed' ? ('url(#' + uid + '-mask-' + r.rIdx + ')') : undefined}
              />

              {showWaypoints && r.waypoints.map((wp, wi) => {
                const sIdx = r.geom.wpSampleIdx[wi] ?? 0;
                const arrivalFrac = (r.geom.cumLen[sIdx] || 0) / r.geom.totalLen;
                const wpP = cubicOut((r.drawP - arrivalFrac * 0.92) / 0.1);
                if (wpP <= 0.01) return null;
                const isEnd = wi === 0 || wi === r.waypoints.length - 1;
                const rad = (isEnd ? 8.5 : 6) * wpP;
                return (
                  <g key={'wp-' + r.rIdx + '-' + wi} opacity={wpP}>
                    <circle cx={wp.x} cy={wp.y} r={rad + 4} fill={cardBg} opacity={0.92} />
                    <circle cx={wp.x} cy={wp.y} r={rad} fill={isEnd ? r.color : cardBg} stroke={r.color} strokeWidth={3} />
                    {wp.label ? (
                      <text
                        x={wp.x}
                        y={wp.y - rad - 12}
                        textAnchor="middle"
                        fill={inkColor}
                        fontSize={fs(isEnd ? 24 : 20)}
                        fontWeight={isEnd ? 800 : 700}
                        stroke={cardBg}
                        strokeWidth={6}
                        paintOrder="stroke"
                      >
                        {wp.label}
                      </text>
                    ) : null}
                  </g>
                );
              })}

              {headVisible && (
                <g transform={'translate(' + head.x.toFixed(1) + ', ' + head.y.toFixed(1) + ') rotate(' + head.angleDeg.toFixed(1) + ')'}>
                  {showHeadGlow && r.drawP < 0.995 && (
                    <>
                      <circle cx={0} cy={0} r={strokeW * 3.4} fill={hexToRgba(r.color, 0.25)} />
                      <circle cx={0} cy={0} r={strokeW * 1.5} fill="#ffffff" stroke={r.color} strokeWidth={2.5} />
                    </>
                  )}
                  <polygon
                    points={arrowSize * 0.65 + ',0 ' + (-arrowSize * 0.55) + ',' + (-arrowSize * 0.48) + ' ' + (-arrowSize * 0.28) + ',0 ' + (-arrowSize * 0.55) + ',' + (arrowSize * 0.48)}
                    fill={r.color}
                  />
                </g>
              )}
            </g>
          );
        })}
      </svg>

      {title ? (
        <div style={{
          position: 'absolute',
          left: 56,
          top: 44,
          maxWidth: 780,
          ...headerChrome.style,
          color: inkColor,
          boxSizing: 'border-box',
        }}>
          <div style={{ fontSize: fs(30), fontWeight: 800, lineHeight: 1.25 }}>{title}</div>
          {subtitle ? (
            <div style={{ fontSize: fs(19), fontWeight: 600, color: mutedInk, marginTop: 4 }}>{subtitle}</div>
          ) : null}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};`;

export const EXPLAINER_MAP_ROUTE_TEMPLATE: Tpl = {
  id: 'zuoren-explainer-map-route',
  name: '历史路线地图',
  category: 'explainer-kits',
  description: '动态历史地图与矢量路径描边组件，支持底图叠加、多路线平滑曲线沿途生长、光点箭头推进、节点标注与重点区域高亮。',
  tags: ['科普', '地图', '路线', '箭头', '历史'],
  width: 1920,
  height: 1080,
  fps: 30,
  durationInFrames: 240,
  props: {
    title: '重点路线与区域示意图',
    subtitle: '',
    mapImageSrc: '',
    mapBgOpacity: 0,
    showGridOverlay: true,
    routesText: '北京(56,42) -> 沈阳(72,30) -> 鞍山(74,35) -> 长春(78,22) | 0.4 | 1.8 | #a62121 | solid\n西安(44,58) -> 武汉(58,64) -> 株洲(57,74) | 1.1 | 1.6 | #3d5a73 | dashed',
    zonesText: '东北工业走廊(75,30,11,10) | 1.8 | #a62121',
    curveStyle: 'smooth',
    strokeWidth: 5,
    showHeadGlow: true,
    showWaypoints: true,
    fontScale: 1,
    themePreset: 'warm-paper',
    visualStyle: 'classic',
    fontFamily: 'Noto Sans SC',
    cardBgColor: '#f4ecda',
    inkColor: '#1c1816',
    accentColor: '#a62121',
  },
  propSchema: [
    { key: 'title', type: 'string', label: '地图主标题（留空隐藏）', defaultValue: '重点路线与区域示意图' },
    { key: 'subtitle', type: 'string', label: '副标题 / 图例说明（选填）', defaultValue: '' },
    { key: 'mapImageSrc', type: 'string', label: '底图路径（选填，留空叠加在下方地图轨之上）', defaultValue: '' },
    { key: 'mapBgOpacity', type: 'number', label: '内置底图不透明度 (%)', defaultValue: 0, min: 0, max: 100, step: 5 },
    { key: 'showGridOverlay', type: 'boolean', label: '显示经纬网格与指北针', defaultValue: true },
    {
      key: 'routesText',
      type: 'text',
      label: '路线（每行一条：站点(x%,y%) -> 站点(x%,y%) | 起点秒 | 时长秒 | 颜色 | solid/dashed）',
      defaultValue: '北京(56,42) -> 沈阳(72,30) -> 鞍山(74,35) -> 长春(78,22) | 0.4 | 1.8 | #a62121 | solid\n西安(44,58) -> 武汉(58,64) -> 株洲(57,74) | 1.1 | 1.6 | #3d5a73 | dashed',
    },
    {
      key: 'zonesText',
      type: 'text',
      label: '高亮区域（每行一条：区域名(cx%,cy%,rx%,ry?) | 起点秒 | 颜色）',
      defaultValue: '东北工业走廊(75,30,11,10) | 1.8 | #a62121',
    },
    {
      key: 'curveStyle',
      type: 'select',
      label: '路径线型',
      defaultValue: 'smooth',
      options: [
        { label: '平滑样条曲线', value: 'smooth' },
        { label: '直线折线', value: 'straight' },
      ],
    },
    { key: 'strokeWidth', type: 'number', label: '路线粗细 (px)', defaultValue: 5, min: 2, max: 14, step: 0.5 },
    { key: 'showHeadGlow', type: 'boolean', label: '行进光点', defaultValue: true },
    { key: 'showWaypoints', type: 'boolean', label: '沿途站点标注', defaultValue: true },
    { key: 'fontScale', type: 'number', label: '字号缩放倍率', defaultValue: 1, min: 0.7, max: 1.8, step: 0.05 },
    { key: 'themePreset', type: 'select', label: '配色主题', defaultValue: 'warm-paper', options: EXPLAINER_THEME_OPTIONS },
    { key: 'visualStyle', type: 'select', label: '标题框样式', defaultValue: 'classic', options: EXPLAINER_CARD_STYLE_OPTIONS },
    { key: 'fontFamily', type: 'font', label: '字体', defaultValue: 'Noto Sans SC' },
    { key: 'cardBgColor', type: 'color', label: '标注底色', defaultValue: '#f4ecda' },
    { key: 'inkColor', type: 'color', label: '主文字颜色', defaultValue: '#1c1816' },
    { key: 'accentColor', type: 'color', label: '主路线高亮色', defaultValue: '#a62121' },
  ],
  thumb: makeThumb(
    `<rect width="480" height="270" fill="#f4ecda"/>`
    + `<g stroke="#8c7a65" stroke-opacity="0.28" stroke-dasharray="4 4"><line x1="120" y1="0" x2="120" y2="270"/><line x1="240" y1="0" x2="240" y2="270"/><line x1="360" y1="0" x2="360" y2="270"/><line x1="0" y1="90" x2="480" y2="90"/><line x1="0" y1="180" x2="480" y2="180"/></g>`
    + `<ellipse cx="360" cy="84" rx="58" ry="38" fill="#a62121" fill-opacity="0.14" stroke="#a62121" stroke-dasharray="5 3"/>`
    + `<path d="M 110 185 C 180 140, 250 110, 360 84" fill="none" stroke="#a62121" stroke-width="4" stroke-linecap="round"/>`
    + `<circle cx="110" cy="185" r="5" fill="#a62121"/><circle cx="240" cy="126" r="4" fill="#f4ecda" stroke="#a62121" stroke-width="2"/><circle cx="360" cy="84" r="6" fill="#a62121"/>`
    + `<rect x="20" y="18" width="166" height="32" rx="6" fill="#1c1816"/><text x="34" y="39" fill="#f4ecda" font-size="13" font-weight="800" font-family="Microsoft YaHei,sans-serif">历史路线地图</text>`,
  ),
  code: MAP_ROUTE_CODE,
};
