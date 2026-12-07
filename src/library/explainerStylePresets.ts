import type { PropSpec } from '../types';

export const EXPLAINER_THEME_OPTIONS: Array<{ label: string; value: string }> = [
  { label: '暖黄宣纸 · 砖红', value: 'warm-paper' },
  { label: '深红档案 · 暗金', value: 'crimson-archive' },
  { label: '深蓝蓝图 · 亮青', value: 'blueprint-blue' },
  { label: '深炭现代 · 半透明', value: 'dark-charcoal' },
  { label: '墨黑底卡 · 暖金', value: 'dark-ink' },
  { label: '极简白卡 · 钴蓝', value: 'modern-clean' },
  { label: '暗夜科技 · 冰青', value: 'slate-tech' },
  { label: '欧美报刊 · 墨绿', value: 'editorial-nyt' },
  { label: '深夜纪实 · 琥珀橙', value: 'midnight-amber' },
  { label: '学院米白 · 藏青', value: 'ivory-indigo' },
  { label: '透明无底 · 亮色字', value: 'transparent-light' },
  { label: '透明无底 · 深色字', value: 'transparent-dark' },
  { label: '自定义配色', value: 'custom' },
];

export const EXPLAINER_TABLE_THEME_OPTIONS: Array<{ label: string; value: string }> = [
  { label: '深红档案 · 暗金', value: 'crimson-archive' },
  { label: '暖黄宣纸 · 砖红', value: 'warm-paper' },
  { label: '深蓝蓝图 · 亮青', value: 'blueprint-blue' },
  { label: '深炭现代 · 半透明', value: 'dark-charcoal' },
  { label: '墨黑底卡 · 暖金', value: 'dark-ink' },
  { label: '极简白卡 · 钴蓝', value: 'modern-clean' },
  { label: '自定义配色', value: 'custom' },
];

export const EXPLAINER_CARD_STYLE_OPTIONS: Array<{ label: string; value: string }> = [
  { label: '经典卡片（顶条+圆角）', value: 'classic' },
  { label: '报刊硬边（直角+实框）', value: 'editorial' },
  { label: '现代毛玻璃（大圆角+柔光）', value: 'glass' },
  { label: '极简无框（透明去底卡）', value: 'minimal' },
  { label: '左侧粗条（左饰条+柔卡）', value: 'pill-accent' },
];

export const EXPLAINER_SCAN_STYLE_OPTIONS: Array<{ label: string; value: string }> = [
  { label: '四角瞄准框（经典）', value: 'classic' },
  { label: '实线全框（高亮填充）', value: 'full-box' },
  { label: '虚线标框（报刊风）', value: 'dashed-frame' },
  { label: '圆环靶心（胶囊标注）', value: 'circle-radar' },
  { label: '极简底线（无底框标注）', value: 'underline-callout' },
];

export const EXPLAINER_FLOW_STYLE_OPTIONS: Array<{ label: string; value: string }> = [
  { label: '经典方框（圆角+实心箭头）', value: 'classic' },
  { label: '胶囊圆角（现代扁平）', value: 'pill' },
  { label: '报刊硬边（直角+硬阴影）', value: 'editorial' },
  { label: '序号下划线（极简排布）', value: 'underline' },
  { label: '现代磨砂（大圆角+柔光）', value: 'glass' },
];

export const EXPLAINER_BATCH_SKIN_SCHEMA: PropSpec[] = [
  {
    key: 'themePreset',
    type: 'select',
    label: '配色主题（批量切换）',
    defaultValue: 'warm-paper',
    options: EXPLAINER_THEME_OPTIONS,
  },
  {
    key: 'visualStyle',
    type: 'select',
    label: '外观样式（批量切换）',
    defaultValue: 'classic',
    options: EXPLAINER_CARD_STYLE_OPTIONS,
  },
  {
    key: 'fontFamily',
    type: 'font',
    label: '字体（批量切换）',
    defaultValue: 'Noto Sans SC',
  },
];

// Interpolated inside each template component body right after `const p = item.props || {};`
// Uses pure ES2019 JS without sandbox-restricted tokens or backslashes.
export const EXPLAINER_STYLE_HELPER_JS = `
  const hexToRgba = (hex, a) => {
    const clean = String(hex || '').replace('#', '').trim();
    if (clean.length === 6) {
      const r = parseInt(clean.slice(0, 2), 16);
      const g = parseInt(clean.slice(2, 4), 16);
      const b = parseInt(clean.slice(4, 6), 16);
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
      }
    }
    return String(hex || '');
  };

  const resolveExplainerFont = (props, fallback) => {
    const aliases = {
      '思源宋体': '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "SimSun", serif',
      '宋体': '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "SimSun", serif',
      '衬线体': '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "SimSun", serif',
      '思源黑体': '"Noto Sans SC", "Source Han Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif',
      '黑体': '"Noto Sans SC", "Source Han Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif',
      '霞鹜文楷': '"LXGW WenKai TC", "STKaiti", "KaiTi", serif',
      '楷体': '"LXGW WenKai TC", "STKaiti", "KaiTi", serif',
    };
    const src = props || {};
    const prefix = src.fontAssetId
      ? 'cc-font-' + Array.from(String(src.fontAssetId)).map((ch) => ch.codePointAt(0).toString(16)).join('-') + ', '
      : '';
    const rawName = String(src.fontFamily || '').trim();
    return prefix + (aliases[rawName] || rawName || fallback || '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif');
  };

  const EXPLAINER_THEMES = {
    'warm-paper': {
      cardBg: '#f4ecda',
      ink: '#1c1816',
      mutedInk: '#6b5d4f',
      accent: '#a62121',
      accentText: '#fff8ee',
      mutedBar: '#8f8172',
      mutedSlice: '#b5a38d',
      secondary: '#3d5a73',
      tertiary: '#6b7a4b',
      palette: ['#5c6b73', '#c49a52', '#6d7f6e', '#8c6d62', '#7a6f82'],
      grid: 'rgba(107,93,79,0.22)',
      track: 'rgba(140,122,101,0.14)',
      border: 'rgba(140,122,101,0.38)',
      glassBorder: 'rgba(255,255,255,0.45)',
      shadow: '0 22px 54px rgba(0,0,0,0.26)',
      transparent: false,
      isDark: false,
      scanFrame: '#f4ecda',
      scanLabelBg: '#1c1816',
      scanText: '#fff8ee',
      strikeRed: '#c83228',
    },
    'crimson-archive': {
      cardBg: '#4b0a0e',
      ink: '#f7efe0',
      mutedInk: '#d9c5a3',
      accent: '#d4af37',
      accentText: '#1c1816',
      mutedBar: '#a3756c',
      mutedSlice: '#a3756c',
      secondary: '#e6a96b',
      tertiary: '#9cb5a0',
      palette: ['#7d5654', '#c2a278', '#6e7b7a', '#9e7f5a', '#6d5b6f'],
      grid: 'rgba(244,236,218,0.18)',
      track: 'rgba(244,236,218,0.10)',
      border: 'rgba(212,175,55,0.38)',
      glassBorder: 'rgba(212,175,55,0.42)',
      shadow: '0 22px 54px rgba(0,0,0,0.42)',
      transparent: false,
      isDark: true,
      scanFrame: '#f7efe0',
      scanLabelBg: '#4b0a0e',
      scanText: '#f7efe0',
      strikeRed: '#d4af37',
    },
    'blueprint-blue': {
      cardBg: '#0e2238',
      ink: '#eef5ff',
      mutedInk: '#9ec0e6',
      accent: '#58b4ff',
      accentText: '#091829',
      mutedBar: '#4c7199',
      mutedSlice: '#5b82ab',
      secondary: '#7ce0d3',
      tertiary: '#f0b865',
      palette: ['#4c7199', '#7ce0d3', '#f0b865', '#93c5fd', '#a5b4fc'],
      grid: 'rgba(116,184,255,0.22)',
      track: 'rgba(116,184,255,0.12)',
      border: 'rgba(116,184,255,0.36)',
      glassBorder: 'rgba(147,197,253,0.42)',
      shadow: '0 24px 58px rgba(4,12,24,0.48)',
      transparent: false,
      isDark: true,
      scanFrame: '#58b4ff',
      scanLabelBg: '#0e2238',
      scanText: '#eef5ff',
      strikeRed: '#fb7185',
    },
    'dark-charcoal': {
      cardBg: '#16181d',
      ink: '#f5f6f8',
      mutedInk: '#b2b8c4',
      accent: '#e05a47',
      accentText: '#ffffff',
      mutedBar: '#5c6370',
      mutedSlice: '#5c6370',
      secondary: '#60a5fa',
      tertiary: '#34d399',
      palette: ['#5c6370', '#60a5fa', '#34d399', '#fbbf24', '#a78bfa'],
      grid: 'rgba(255,255,255,0.14)',
      track: 'rgba(255,255,255,0.08)',
      border: 'rgba(255,255,255,0.20)',
      glassBorder: 'rgba(255,255,255,0.26)',
      shadow: '0 22px 54px rgba(0,0,0,0.44)',
      transparent: false,
      isDark: true,
      scanFrame: '#f5f6f8',
      scanLabelBg: '#16181d',
      scanText: '#f5f6f8',
      strikeRed: '#e05a47',
    },
    'dark-ink': {
      cardBg: '#1c1816',
      ink: '#f4ecda',
      mutedInk: '#c4b8a4',
      accent: '#e0b84c',
      accentText: '#1c1816',
      mutedBar: '#6e6258',
      mutedSlice: '#6e6258',
      secondary: '#d97757',
      tertiary: '#8ab17d',
      palette: ['#6e6258', '#d97757', '#8ab17d', '#5d8aa8', '#b08ea2'],
      grid: 'rgba(244,236,218,0.16)',
      track: 'rgba(244,236,218,0.10)',
      border: 'rgba(224,184,76,0.34)',
      glassBorder: 'rgba(255,255,255,0.22)',
      shadow: '0 22px 54px rgba(0,0,0,0.44)',
      transparent: false,
      isDark: true,
      scanFrame: '#f4ecda',
      scanLabelBg: '#1c1816',
      scanText: '#f4ecda',
      strikeRed: '#c83228',
    },
    'modern-clean': {
      cardBg: '#ffffff',
      ink: '#111827',
      mutedInk: '#64748b',
      accent: '#2563eb',
      accentText: '#ffffff',
      mutedBar: '#94a3b8',
      mutedSlice: '#cbd5e1',
      secondary: '#0ea5e9',
      tertiary: '#10b981',
      palette: ['#94a3b8', '#38bdf8', '#10b981', '#8b5cf6', '#f59e0b'],
      grid: 'rgba(100,116,139,0.20)',
      track: 'rgba(148,163,184,0.16)',
      border: 'rgba(203,213,225,0.85)',
      glassBorder: 'rgba(255,255,255,0.72)',
      shadow: '0 22px 54px rgba(15,23,42,0.14)',
      transparent: false,
      isDark: false,
      scanFrame: '#2563eb',
      scanLabelBg: '#ffffff',
      scanText: '#111827',
      strikeRed: '#dc2626',
    },
    'slate-tech': {
      cardBg: '#0f172a',
      ink: '#f8fafc',
      mutedInk: '#94a3b8',
      accent: '#38bdf8',
      accentText: '#0f172a',
      mutedBar: '#475569',
      mutedSlice: '#475569',
      secondary: '#818cf8',
      tertiary: '#34d399',
      palette: ['#475569', '#818cf8', '#34d399', '#fbbf24', '#f472b6'],
      grid: 'rgba(148,163,184,0.20)',
      track: 'rgba(148,163,184,0.14)',
      border: 'rgba(56,189,248,0.34)',
      glassBorder: 'rgba(148,163,184,0.32)',
      shadow: '0 24px 58px rgba(2,6,23,0.48)',
      transparent: false,
      isDark: true,
      scanFrame: '#38bdf8',
      scanLabelBg: '#0f172a',
      scanText: '#f8fafc',
      strikeRed: '#fb7185',
    },
    'editorial-nyt': {
      cardBg: '#fafaf9',
      ink: '#18181b',
      mutedInk: '#52525b',
      accent: '#0f766e',
      accentText: '#ffffff',
      mutedBar: '#a1a1aa',
      mutedSlice: '#d4d4d8',
      secondary: '#3f3f46',
      tertiary: '#b45309',
      palette: ['#a1a1aa', '#14b8a6', '#d97706', '#6366f1', '#71717a'],
      grid: 'rgba(82,82,91,0.18)',
      track: 'rgba(161,161,170,0.16)',
      border: 'rgba(24,24,27,0.28)',
      glassBorder: 'rgba(255,255,255,0.68)',
      shadow: '0 18px 46px rgba(24,24,27,0.14)',
      transparent: false,
      isDark: false,
      scanFrame: '#18181b',
      scanLabelBg: '#fafaf9',
      scanText: '#18181b',
      strikeRed: '#be123c',
    },
    'midnight-amber': {
      cardBg: '#141417',
      ink: '#f4f4f5',
      mutedInk: '#a1a1aa',
      accent: '#f59e0b',
      accentText: '#141417',
      mutedBar: '#52525b',
      mutedSlice: '#52525b',
      secondary: '#fb923c',
      tertiary: '#38bdf8',
      palette: ['#52525b', '#fb923c', '#38bdf8', '#a78bfa', '#34d399'],
      grid: 'rgba(161,161,170,0.18)',
      track: 'rgba(161,161,170,0.12)',
      border: 'rgba(245,158,11,0.36)',
      glassBorder: 'rgba(255,255,255,0.20)',
      shadow: '0 24px 58px rgba(0,0,0,0.50)',
      transparent: false,
      isDark: true,
      scanFrame: '#f59e0b',
      scanLabelBg: '#141417',
      scanText: '#f4f4f5',
      strikeRed: '#ef4444',
    },
    'ivory-indigo': {
      cardBg: '#f8f7f4',
      ink: '#1e293b',
      mutedInk: '#64748b',
      accent: '#4f46e5',
      accentText: '#ffffff',
      mutedBar: '#94a3b8',
      mutedSlice: '#cbd5e1',
      secondary: '#0284c7',
      tertiary: '#0d9488',
      palette: ['#94a3b8', '#0284c7', '#0d9488', '#e11d48', '#d97706'],
      grid: 'rgba(100,116,139,0.20)',
      track: 'rgba(148,163,184,0.16)',
      border: 'rgba(79,70,229,0.26)',
      glassBorder: 'rgba(255,255,255,0.68)',
      shadow: '0 20px 50px rgba(30,41,59,0.15)',
      transparent: false,
      isDark: false,
      scanFrame: '#4f46e5',
      scanLabelBg: '#f8f7f4',
      scanText: '#1e293b',
      strikeRed: '#e11d48',
    },
    'transparent-light': {
      cardBg: '#1c1816',
      ink: '#f7efe0',
      mutedInk: '#d9c5a3',
      accent: '#d4af37',
      accentText: '#1c1816',
      mutedBar: '#a3756c',
      mutedSlice: '#a3756c',
      secondary: '#e6a96b',
      tertiary: '#9cb5a0',
      palette: ['#7d5654', '#c2a278', '#6e7b7a', '#9e7f5a', '#6d5b6f'],
      grid: 'rgba(244,236,218,0.22)',
      track: 'rgba(244,236,218,0.10)',
      border: 'transparent',
      glassBorder: 'rgba(255,255,255,0.24)',
      shadow: 'none',
      transparent: true,
      isDark: true,
      scanFrame: '#f7efe0',
      scanLabelBg: '#1c1816',
      scanText: '#f7efe0',
      strikeRed: '#ef4444',
    },
    'transparent-dark': {
      cardBg: '#f4ecda',
      ink: '#1c1816',
      mutedInk: '#5c4f42',
      accent: '#a62121',
      accentText: '#fff8ee',
      mutedBar: '#8f8172',
      mutedSlice: '#b5a38d',
      secondary: '#3d5a73',
      tertiary: '#6b7a4b',
      palette: ['#5c6b73', '#c49a52', '#6d7f6e', '#8c6d62', '#7a6f82'],
      grid: 'rgba(92,79,66,0.22)',
      track: 'rgba(92,79,66,0.10)',
      border: 'transparent',
      glassBorder: 'rgba(255,255,255,0.45)',
      shadow: 'none',
      transparent: true,
      isDark: false,
      scanFrame: '#1c1816',
      scanLabelBg: '#f4ecda',
      scanText: '#1c1816',
      strikeRed: '#c83228',
    },
  };

  const normHex = (v) => String(v || '').trim().toLowerCase();
  const pickThemeColor = (themeKey, propVal, schemaDef, presetVal) => {
    if (themeKey === 'custom') return String(propVal || presetVal);
    if (!propVal || normHex(propVal) === normHex(schemaDef)) return presetVal;
    return String(propVal);
  };

  const resolveExplainerCardChrome = (visualStyle, preset, cardBg, inkColor, accentColor, bgAlpha, opts) => {
    const o = opts || {};
    const st = String(visualStyle || 'classic');
    const isMinimal = st === 'minimal' || bgAlpha <= 0.01;
    const isEditorial = st === 'editorial';
    const isGlass = st === 'glass';
    const isPillAccent = st === 'pill-accent';
    const padCard = o.padCard || '44px 56px';
    const padPlain = o.padPlain || '20px 32px';

    if (isMinimal) {
      return {
        isMinimal: true,
        isEditorial: false,
        isGlass: false,
        isPillAccent: false,
        style: {
          background: 'transparent',
          borderRadius: 0,
          border: 'none',
          borderTop: 'none',
          borderLeft: o.minimalLeftBar ? ('6px solid ' + accentColor) : 'none',
          padding: o.minimalLeftBar ? padPlain : (o.padMinimal || padPlain),
          boxShadow: 'none',
          textShadow: preset.isDark ? '0 2px 12px rgba(0,0,0,0.58)' : '0 1px 10px rgba(255,255,255,0.55)',
        },
      };
    }
    if (isEditorial) {
      return {
        isMinimal: false,
        isEditorial: true,
        isGlass: false,
        isPillAccent: false,
        style: {
          background: hexToRgba(cardBg, Math.max(bgAlpha, 0.92)),
          borderRadius: 0,
          border: '2.5px solid ' + inkColor,
          padding: padCard,
          boxShadow: '10px 10px 0 ' + accentColor,
          textShadow: 'none',
        },
      };
    }
    if (isGlass) {
      return {
        isMinimal: false,
        isEditorial: false,
        isGlass: true,
        isPillAccent: false,
        style: {
          background: hexToRgba(cardBg, Math.min(bgAlpha, 0.78)),
          borderRadius: 28,
          border: '1.5px solid ' + preset.glassBorder,
          padding: padCard,
          backdropFilter: 'blur(18px)',
          WebkitBackdropFilter: 'blur(18px)',
          boxShadow: '0 24px 60px rgba(0,0,0,0.22), inset 0 1px 0 rgba(255,255,255,0.25)',
          textShadow: 'none',
        },
      };
    }
    if (isPillAccent) {
      return {
        isMinimal: false,
        isEditorial: false,
        isGlass: false,
        isPillAccent: true,
        style: {
          background: hexToRgba(cardBg, bgAlpha),
          borderRadius: 16,
          border: '1px solid ' + preset.border,
          borderLeft: '12px solid ' + accentColor,
          padding: padCard,
          boxShadow: '0 16px 40px rgba(0,0,0,0.18)',
          textShadow: 'none',
        },
      };
    }
    const classicSide = o.classicAccentSide || 'top';
    const baseStyle = {
      background: hexToRgba(cardBg, bgAlpha),
      borderRadius: o.radius !== undefined ? o.radius : 14,
      border: '1.5px solid ' + preset.border,
      padding: padCard,
      boxShadow: preset.shadow,
      textShadow: 'none',
    };
    if (classicSide === 'top') {
      baseStyle.borderTop = (o.topBarW || 5) + 'px solid ' + accentColor;
    } else if (classicSide === 'left') {
      baseStyle.border = 'none';
      baseStyle.borderLeft = (o.leftBarW || 8) + 'px solid ' + accentColor;
    } else if (classicSide === 'none') {
      baseStyle.border = 'none';
    }
    return {
      isMinimal: false,
      isEditorial: false,
      isGlass: false,
      isPillAccent: false,
      style: baseStyle,
    };
  };
`;
