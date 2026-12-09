import type { ClipBlendMode, TimelineItem } from './types';
import { hasActiveUniversalTextureFx } from './universalTextureFx';

export const CLIP_BLEND_MODES: ReadonlyArray<{ id: ClipBlendMode; label: string }> = [
  { id: 'normal', label: '正常' },
  { id: 'multiply', label: '正片叠底（去白融纸）' },
  { id: 'screen', label: '滤色（去黑提亮）' },
  { id: 'overlay', label: '叠加（增强质感）' },
  { id: 'soft-light', label: '柔光（自然融合）' },
  { id: 'hard-light', label: '强光' },
  { id: 'darken', label: '变暗' },
  { id: 'lighten', label: '变亮' },
  { id: 'color-burn', label: '颜色加深' },
  { id: 'color-dodge', label: '颜色减淡' },
  { id: 'difference', label: '差值' },
  { id: 'luminosity', label: '明度' },
];

const BLEND_MODE_SET = new Set<string>(CLIP_BLEND_MODES.map((m) => m.id));

export function isValidClipBlendMode(value: unknown): value is ClipBlendMode {
  return typeof value === 'string' && BLEND_MODE_SET.has(value);
}

export type LayerOutlineStyle = 'solid' | 'torn-paper';

export interface ResolvedLayerShadow {
  enabled: boolean;
  color: string;
  opacity: number;
  blur: number;
  offsetX: number;
  offsetY: number;
}

export interface ResolvedLayerOutline {
  enabled: boolean;
  style: LayerOutlineStyle;
  width: number;
  color: string;
  opacity: number;
}

export interface ResolvedLayerStyling {
  shadow: ResolvedLayerShadow;
  outline: ResolvedLayerOutline;
}

export const LAYER_STYLING_PROP_KEYS = new Set<string>([
  'layerShadowEnabled',
  'layerShadowColor',
  'layerShadowOpacity',
  'layerShadowBlur',
  'layerShadowOffsetX',
  'layerShadowOffsetY',
  'layerOutlineEnabled',
  'layerOutlineStyle',
  'layerOutlineWidth',
  'layerOutlineColor',
  'layerOutlineOpacity',
]);

export type LayerShadowPresetId = 'paper-soft' | 'floating-card' | 'deep-3d';

export const LAYER_SHADOW_PRESETS: Record<LayerShadowPresetId, { label: string; patch: Record<string, unknown> }> = {
  'paper-soft': {
    label: '轻柔纸影',
    patch: {
      layerShadowEnabled: true,
      layerShadowColor: '#000000',
      layerShadowOpacity: 36,
      layerShadowBlur: 18,
      layerShadowOffsetX: 0,
      layerShadowOffsetY: 8,
    },
  },
  'floating-card': {
    label: '悬浮卡片',
    patch: {
      layerShadowEnabled: true,
      layerShadowColor: '#000000',
      layerShadowOpacity: 48,
      layerShadowBlur: 32,
      layerShadowOffsetX: 4,
      layerShadowOffsetY: 16,
    },
  },
  'deep-3d': {
    label: '深邃立体',
    patch: {
      layerShadowEnabled: true,
      layerShadowColor: '#000000',
      layerShadowOpacity: 62,
      layerShadowBlur: 48,
      layerShadowOffsetX: 10,
      layerShadowOffsetY: 26,
    },
  },
};

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

const num = (value: unknown, fallback: number, min: number, max: number): number => {
  const n = Number(value);
  return Number.isFinite(n) ? clamp(n, min, max) : fallback;
};

const opacityPct = (value: unknown, fallback: number): number => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  const pct = n > 0 && n < 1 ? Math.round(n * 1000) / 10 : n;
  return clamp(pct, 0, 100);
};

const colorStr = (value: unknown, fallback: string): string => (
  typeof value === 'string' && value.trim() ? value.trim() : fallback
);

export function layerColorWithOpacity(color: string, opacityPercent: number): string {
  const trimmed = color.trim();
  const alpha = clamp(opacityPercent / 100, 0, 1);
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) {
    const r = Number.parseInt(trimmed.slice(1, 3), 16);
    const g = Number.parseInt(trimmed.slice(3, 5), 16);
    const b = Number.parseInt(trimmed.slice(5, 7), 16);
    return `rgba(${r},${g},${b},${Number(alpha.toFixed(3))})`;
  }
  if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
    const r = Number.parseInt(trimmed[1]! + trimmed[1]!, 16);
    const g = Number.parseInt(trimmed[2]! + trimmed[2]!, 16);
    const b = Number.parseInt(trimmed[3]! + trimmed[3]!, 16);
    return `rgba(${r},${g},${b},${Number(alpha.toFixed(3))})`;
  }
  const rgbMatch = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*[\d.]+)?\s*\)$/i.exec(trimmed);
  if (rgbMatch) {
    return `rgba(${rgbMatch[1]},${rgbMatch[2]},${rgbMatch[3]},${Number(alpha.toFixed(3))})`;
  }
  return trimmed;
}

export function resolveLayerStyling(
  item: Pick<TimelineItem, 'props' | 'mask'>,
): ResolvedLayerStyling {
  const p = item.props ?? {};
  // Promote legacy imageStyling dropShadow outside the mask when a mask is active
  // so masks never chop off the item's drop shadow.
  const promotedLegacyShadow = Boolean(item.mask) && p.dropShadow === true && p.layerShadowEnabled !== false;
  const shadowEnabled = p.layerShadowEnabled === true || promotedLegacyShadow;
  const shadowOpacity = p.layerShadowOpacity !== undefined
    ? opacityPct(p.layerShadowOpacity, 42)
    : (promotedLegacyShadow ? opacityPct(p.dropShadowOpacity, 45) : 42);
  const shadowBlur = p.layerShadowBlur !== undefined
    ? num(p.layerShadowBlur, 24, 0, 100)
    : (promotedLegacyShadow ? num(p.dropShadowBlur, 26, 0, 100) : 24);
  const shadowOffsetY = p.layerShadowOffsetY !== undefined
    ? num(p.layerShadowOffsetY, 12, -80, 80)
    : (promotedLegacyShadow ? num(p.dropShadowOffsetY, 12, -80, 80) : 12);

  const outlineStyle: LayerOutlineStyle = p.layerOutlineStyle === 'torn-paper' ? 'torn-paper' : 'solid';

  return {
    shadow: {
      enabled: shadowEnabled && shadowOpacity > 0,
      color: colorStr(p.layerShadowColor, '#000000'),
      opacity: shadowOpacity,
      blur: shadowBlur,
      offsetX: num(p.layerShadowOffsetX, 0, -80, 80),
      offsetY: shadowOffsetY,
    },
    outline: {
      enabled: p.layerOutlineEnabled === true,
      style: outlineStyle,
      width: num(p.layerOutlineWidth, 8, 1, 40),
      color: colorStr(p.layerOutlineColor, '#f8f5ee'),
      opacity: opacityPct(p.layerOutlineOpacity, 100),
    },
  };
}

export function hasActiveLayerEffects(
  item: Pick<TimelineItem, 'props' | 'mask'> & Partial<Pick<TimelineItem, 'kind' | 'effects'>>,
): boolean {
  const s = resolveLayerStyling(item);
  return s.shadow.enabled || s.outline.enabled || hasActiveUniversalTextureFx(item);
}

export function validateLayerStylingProps(props: Record<string, unknown>): string | null {
  for (const b of ['layerShadowEnabled', 'layerOutlineEnabled'] as const) {
    if (props[b] !== undefined && typeof props[b] !== 'boolean') {
      return `${b} must be a boolean`;
    }
  }
  if (props.layerOutlineStyle !== undefined && props.layerOutlineStyle !== 'solid' && props.layerOutlineStyle !== 'torn-paper') {
    return `layerOutlineStyle must be "solid" or "torn-paper" (got ${String(props.layerOutlineStyle)})`;
  }
  for (const c of ['layerShadowColor', 'layerOutlineColor'] as const) {
    if (props[c] !== undefined && (typeof props[c] !== 'string' || !props[c].trim())) {
      return `${c} must be a non-empty color string`;
    }
  }
  for (const [k, min, max] of [
    ['layerShadowOpacity', 0, 100],
    ['layerShadowBlur', 0, 100],
    ['layerShadowOffsetX', -80, 80],
    ['layerShadowOffsetY', -80, 80],
    ['layerOutlineWidth', 1, 40],
    ['layerOutlineOpacity', 0, 100],
  ] as const) {
    if (props[k] !== undefined) {
      const v = props[k];
      if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
        return `${k} must be a finite number in ${min}..${max}`;
      }
    }
  }
  return null;
}
