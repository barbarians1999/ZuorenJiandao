export type PaperPresetId =
  | 'none'
  | 'custom'
  | 'crimson-archive'
  | 'warm-xuan'
  | 'charcoal-dossier'
  | 'ink-blueprint';

export interface PaperBackgroundPreset {
  id: Exclude<PaperPresetId, 'none' | 'custom'>;
  label: string;
  colors: readonly [string, string, string];
  lineColor: string;
  defaultGrain: number;
  defaultVignette: number;
  defaultAccentLine: boolean;
}

export const PAPER_BACKGROUND_PRESETS: readonly PaperBackgroundPreset[] = [
  {
    id: 'crimson-archive',
    label: '深红档案底',
    colors: ['#7f1418', '#5e0a0e', '#360507'],
    lineColor: '#d4af37',
    defaultGrain: 22,
    defaultVignette: 35,
    defaultAccentLine: true,
  },
  {
    id: 'warm-xuan',
    label: '暖黄宣纸底',
    colors: ['#f4ecda', '#eadec5', '#dbc8a8'],
    lineColor: '#a62121',
    defaultGrain: 20,
    defaultVignette: 28,
    defaultAccentLine: true,
  },
  {
    id: 'charcoal-dossier',
    label: '暗灰卷宗底',
    colors: ['#2e2b29', '#1d1b1a', '#111010'],
    lineColor: '#c7a454',
    defaultGrain: 22,
    defaultVignette: 35,
    defaultAccentLine: false,
  },
  {
    id: 'ink-blueprint',
    label: '靛青图纸底',
    colors: ['#20354a', '#152433', '#0c1620'],
    lineColor: '#d4af37',
    defaultGrain: 18,
    defaultVignette: 32,
    defaultAccentLine: true,
  },
];

const PRESET_MAP = new Map(PAPER_BACKGROUND_PRESETS.map((preset) => [preset.id, preset]));

export interface ResolvedPaperBackground {
  presetId: PaperPresetId;
  preset: PaperBackgroundPreset | null;
  isTextured: boolean;
  color: string;
  colors: readonly [string, string, string];
  lineColor: string;
  paperGrain: number;
  paperVignette: number;
  paperAccentLine: boolean;
}

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

const num = (value: unknown, fallback: number, min: number, max: number): number => {
  const n = Number(value);
  return Number.isFinite(n) ? clamp(n, min, max) : fallback;
};

const pickHex = (value: unknown, fallback: string): string => (
  typeof value === 'string' && value.trim() ? value.trim() : fallback
);

export function resolvePaperBackground(props?: Record<string, unknown>): ResolvedPaperBackground {
  const p = props ?? {};
  const rawPreset = typeof p.paperPreset === 'string' ? p.paperPreset : 'none';
  const preset = rawPreset !== 'none' && rawPreset !== 'custom'
    ? PRESET_MAP.get(rawPreset as Exclude<PaperPresetId, 'none' | 'custom'>) ?? null
    : null;
  const hasCustomStops = typeof p.paperCenterColor === 'string' || typeof p.paperEdgeColor === 'string';
  const isCustom = rawPreset === 'custom' || (!preset && rawPreset !== 'none' && hasCustomStops);
  const presetId: PaperPresetId = preset ? preset.id : isCustom ? 'custom' : 'none';
  const midColor = pickHex(p.paperMidColor, pickHex(p.color, preset?.colors[1] ?? '#1a1a1a'));
  const centerColor = pickHex(p.paperCenterColor, preset?.colors[0] ?? midColor);
  const edgeColor = pickHex(p.paperEdgeColor, preset?.colors[2] ?? midColor);
  return {
    presetId,
    preset,
    isTextured: preset !== null || isCustom,
    color: midColor,
    colors: [centerColor, midColor, edgeColor],
    lineColor: pickHex(p.paperLineColor, preset?.lineColor ?? '#d4af37'),
    paperGrain: num(p.paperGrain, preset?.defaultGrain ?? 20, 0, 100),
    paperVignette: num(p.paperVignette, preset?.defaultVignette ?? 30, 0, 100),
    paperAccentLine: typeof p.paperAccentLine === 'boolean'
      ? p.paperAccentLine
      : (preset?.defaultAccentLine ?? false),
  };
}

let cachedPaperGrainDataUrl: string | null = null;

/** Generate a deterministic 128x128 tileable grayscale noise PNG once (avoids per-frame CPU feTurbulence). */
export function getPaperGrainDataUrl(): string {
  if (cachedPaperGrainDataUrl) return cachedPaperGrainDataUrl;
  const size = 128;
  const rowBytes = 1 + size;
  const rawLen = rowBytes * size;
  const zlibLen = 2 + 5 + rawLen + 4;
  const pngLen = 8 + (12 + 13) + (12 + zlibLen) + 12;
  const buf = new Uint8Array(pngLen);
  const view = new DataView(buf.buffer);

  // PNG signature
  buf.set([137, 80, 78, 71, 13, 10, 26, 10], 0);

  const crc32 = (start: number, length: number): number => {
    let crc = 0xffffffff;
    for (let i = start; i < start + length; i++) {
      crc ^= buf[i]!;
      for (let b = 0; b < 8; b++) {
        crc = (crc & 1) ? ((crc >>> 1) ^ 0xedb88320) : (crc >>> 1);
      }
    }
    return (crc ^ 0xffffffff) >>> 0;
  };

  let pos = 8;
  const writeChunk = (type: string, dataLen: number, fillData: (dataStart: number) => void) => {
    view.setUint32(pos, dataLen, false);
    for (let i = 0; i < 4; i++) buf[pos + 4 + i] = type.charCodeAt(i);
    fillData(pos + 8);
    view.setUint32(pos + 8 + dataLen, crc32(pos + 4, 4 + dataLen), false);
    pos += 12 + dataLen;
  };

  writeChunk('IHDR', 13, (d) => {
    view.setUint32(d, size, false);
    view.setUint32(d + 4, size, false);
    buf[d + 8] = 8; // bit depth
    buf[d + 9] = 0; // grayscale
    buf[d + 10] = 0;
    buf[d + 11] = 0;
    buf[d + 12] = 0;
  });

  writeChunk('IDAT', zlibLen, (d) => {
    buf[d] = 0x78;
    buf[d + 1] = 0x01;
    buf[d + 2] = 0x01;
    buf[d + 3] = rawLen & 0xff;
    buf[d + 4] = (rawLen >>> 8) & 0xff;
    buf[d + 5] = (~rawLen) & 0xff;
    buf[d + 6] = ((~rawLen) >>> 8) & 0xff;

    let seed = 27;
    let s1 = 1;
    let s2 = 0;
    let p = d + 7;
    for (let y = 0; y < size; y++) {
      buf[p++] = 0; // filter None
      s1 = (s1 + 0) % 65521;
      s2 = (s2 + s1) % 65521;
      for (let x = 0; x < size; x++) {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        const n1 = (seed >>> 0) % 256;
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        const n2 = (seed >>> 0) % 256;
        // Centered fine paper grain distribution around mid-gray 128
        const v = (n1 + n2) >> 1;
        buf[p++] = v;
        s1 = (s1 + v) % 65521;
        s2 = (s2 + s1) % 65521;
      }
    }
    view.setUint32(p, ((s2 << 16) | s1) >>> 0, false);
  });

  writeChunk('IEND', 0, () => {});

  let bin = '';
  for (let i = 0; i < buf.length; i += 4096) {
    bin += String.fromCharCode(...buf.subarray(i, Math.min(buf.length, i + 4096)));
  }
  cachedPaperGrainDataUrl = `data:image/png;base64,${btoa(bin)}`;
  return cachedPaperGrainDataUrl;
}
