import type { FontPickerEntry } from './fontPickerModel';
import { isGenericFontFamily } from './googleFontCatalog';
import { ensureLocalFont, findLocalFont } from './localFonts';
import { ensureAssetFont } from './assetFonts';
import { assetFontFamily } from '../../shared/desktop-fonts';

const SAMPLE_LOAD_TIMEOUT_MS = 5_000;

async function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

interface Preview { family: string; face?: FontFace }
const samples = new Map<string, Promise<Preview>>();
const resolvedSamples = new Map<string, Preview>();
const loaded = new Map<string, Preview>();
let queue: Promise<unknown> = Promise.resolve();

function sampleCacheKey(entry: FontPickerEntry): string {
  return entry.face ? `${entry.key}:${entry.face.faceId}`
    : entry.asset ? `${entry.key}:${entry.asset.src}:${entry.asset.sourceContentHash ?? ''}` : entry.key;
}

export function getCachedFontSample(entry: FontPickerEntry): Preview | undefined {
  return resolvedSamples.get(sampleCacheKey(entry));
}

/** Metadata enumeration creates no copies; samples read only visible faces. */
export function loadFontSample(entry: FontPickerEntry): Promise<Preview> {
  const cacheKey = sampleCacheKey(entry);
  const hit = samples.get(cacheKey);
  if (hit) return hit;
  const run = async (): Promise<Preview> => {
    if (entry.asset) {
      await ensureAssetFont(entry.asset);
      const result = { family: assetFontFamily(entry.asset.id) };
      resolvedSamples.set(cacheKey, result);
      return result;
    }
    if (!entry.face) {
      if (!isGenericFontFamily(entry.family)) {
        if (!findLocalFont(entry.family)) throw new Error('仅支持预览本地字体');
        await ensureLocalFont(entry.family);
      }
      const result = { family: entry.family };
      resolvedSamples.set(cacheKey, result);
      return result;
    }
    const api = window.openChatCutDesktop?.fonts;
    if (!api) throw new Error('本机字体需要桌面版');
    const { bytes, face: metadata } = await api.previewFont(entry.face.faceId);
    const source = new Uint8Array(bytes).slice().buffer;
    const family = `cc-preview-${entry.face.faceId}`;
    const face = new FontFace(family, source, { weight: String(metadata.weight), style: metadata.style });
    await face.load();
    document.fonts.add(face);
    const result = { family, face };
    resolvedSamples.set(cacheKey, result);
    loaded.set(cacheKey, result);
    // Fonts borrowed only for browsing are bounded; project fonts remain registered.
    while (loaded.size > 24) {
      const key = loaded.keys().next().value!;
      const old = loaded.get(key);
      if (old?.face) document.fonts.delete(old.face);
      loaded.delete(key); samples.delete(key); resolvedSamples.delete(key);
    }
    return result;
  };
  const promise = queue
    .then(() => withTimeout(run(), SAMPLE_LOAD_TIMEOUT_MS, '字体预览超时'))
    .catch((error: unknown) => { samples.delete(cacheKey); resolvedSamples.delete(cacheKey); throw error; });
  queue = promise.catch(() => undefined);
  samples.set(cacheKey, promise);
  return promise;
}
