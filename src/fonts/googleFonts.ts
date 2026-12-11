// Google font loader boundary. Catalog/search metadata lives in
// googleFontCatalog.ts so editor controls never evaluate this module.
import {
  GOOGLE_FONT_CATALOG,
  isGenericFontFamily,
  resolveCanonicalFamily,
} from './googleFontCatalog';
export {
  FONT_CATALOG,
  isLoadableFontFamily,
  searchFontCatalog,
} from './googleFontCatalog';
import { selectGoogleFontShards, type GoogleFontInfo, type SelectedGoogleFontShard } from './googleFontShards';
import {
  ensureLocalFont,
  findLocalFont,
  registerLocalFonts,
} from './localFonts';

const MAX_CONCURRENT_SHARD_LOADS = 6;
const SHARD_ATTEMPT_TIMEOUT_MS = 25_000;
const SHARD_MAX_ATTEMPTS = 3;
const RETRY_BACKOFF_MS = [400, 1200];

// Runtime-selected, finite imports are intentional: Vite emits one discoverable
// chunk per family instead of bundling every @remotion/google-fonts loader.
async function loadGoogleFontInfo(family: string): Promise<GoogleFontInfo> {
  switch (family) {
    case 'Anton': return (await import('@remotion/google-fonts/Anton')).getInfo();
    case 'Archivo Black': return (await import('@remotion/google-fonts/ArchivoBlack')).getInfo();
    case 'Bangers': return (await import('@remotion/google-fonts/Bangers')).getInfo();
    case 'Barlow Condensed': return (await import('@remotion/google-fonts/BarlowCondensed')).getInfo();
    case 'Bowlby One': return (await import('@remotion/google-fonts/BowlbyOne')).getInfo();
    case 'Caveat': return (await import('@remotion/google-fonts/Caveat')).getInfo();
    case 'Cormorant Garamond': return (await import('@remotion/google-fonts/CormorantGaramond')).getInfo();
    case 'DM Sans': return (await import('@remotion/google-fonts/DMSans')).getInfo();
    case 'Dancing Script': return (await import('@remotion/google-fonts/DancingScript')).getInfo();
    case 'Fraunces': return (await import('@remotion/google-fonts/Fraunces')).getInfo();
    case 'Fredoka': return (await import('@remotion/google-fonts/Fredoka')).getInfo();
    case 'Inter Tight': return (await import('@remotion/google-fonts/InterTight')).getInfo();
    case 'LXGW WenKai TC': return (await import('@remotion/google-fonts/LXGWWenKaiTC')).getInfo();
    case 'Libre Baskerville': return (await import('@remotion/google-fonts/LibreBaskerville')).getInfo();
    case 'Montserrat': return (await import('@remotion/google-fonts/Montserrat')).getInfo();
    case 'Mulish': return (await import('@remotion/google-fonts/Mulish')).getInfo();
    case 'Newsreader': return (await import('@remotion/google-fonts/Newsreader')).getInfo();
    case 'Noto Serif SC': return (await import('@remotion/google-fonts/NotoSerifSC')).getInfo();
    case 'Noto Serif TC': return (await import('@remotion/google-fonts/NotoSerifTC')).getInfo();
    case 'Nunito': return (await import('@remotion/google-fonts/Nunito')).getInfo();
    case 'Oswald': return (await import('@remotion/google-fonts/Oswald')).getInfo();
    case 'Pinyon Script': return (await import('@remotion/google-fonts/PinyonScript')).getInfo();
    case 'Playfair Display': return (await import('@remotion/google-fonts/PlayfairDisplay')).getInfo();
    case 'Roboto': return (await import('@remotion/google-fonts/Roboto')).getInfo();
    case 'Sora': return (await import('@remotion/google-fonts/Sora')).getInfo();
    case 'Space Mono': return (await import('@remotion/google-fonts/SpaceMono')).getInfo();
    case 'Special Elite': return (await import('@remotion/google-fonts/SpecialElite')).getInfo();
    case 'Unbounded': return (await import('@remotion/google-fonts/Unbounded')).getInfo();
    case 'VT323': return (await import('@remotion/google-fonts/VT323')).getInfo();
    case 'ZCOOL QingKe HuangYou': return (await import('@remotion/google-fonts/ZCOOLQingKeHuangYou')).getInfo();
    default:
      throw new Error(`font loader unavailable: ${family}`);
  }
}

let googleFontCacheMap: Record<string, string> = {};

/** Register a remote-URL -> local-cache-URL map supplied by the render server. */
export function setGoogleFontCacheMap(map?: Readonly<Record<string, string>> | null): void {
  googleFontCacheMap = map ? { ...map } : {};
  (globalThis as Record<string, unknown>).__CC_GOOGLE_FONT_CACHE_MAP__ = googleFontCacheMap;
}

function resolveCachedFontUrl(remoteUrl: string): string {
  const globalMap = (globalThis as Record<string, unknown>).__CC_GOOGLE_FONT_CACHE_MAP__ as Record<string, string> | undefined;
  return googleFontCacheMap[remoteUrl] ?? globalMap?.[remoteUrl] ?? remoteUrl;
}

const infoPromises = new Map<string, Promise<GoogleFontInfo>>();
const shardPromises = new Map<string, Promise<void>>();

function getGoogleFontInfoCached(canonical: string): Promise<GoogleFontInfo> {
  let pending = infoPromises.get(canonical);
  if (!pending) {
    pending = loadGoogleFontInfo(canonical).catch((error: unknown) => {
      infoPromises.delete(canonical);
      throw error;
    });
    infoPromises.set(canonical, pending);
  }
  return pending;
}

async function loadFontFaceWithTimeout(face: FontFace, timeoutMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      face.load(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Timed out loading font shard')), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function loadSingleShard(
  shard: SelectedGoogleFontShard,
  resolvedUrl: string,
  opts?: { timeoutMs?: number; maxAttempts?: number },
): Promise<void> {
  const timeoutMs = opts?.timeoutMs ?? SHARD_ATTEMPT_TIMEOUT_MS;
  const maxAttempts = Math.max(1, opts?.maxAttempts ?? SHARD_MAX_ATTEMPTS);
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const face = new FontFace(shard.family, `url(${resolvedUrl}) format('woff2')`, {
      weight: shard.weight,
      style: shard.style,
      ...(shard.unicodeRange ? { unicodeRange: shard.unicodeRange } : {}),
    });
    try {
      await loadFontFaceWithTimeout(face, timeoutMs);
      document.fonts.add(face);
      return;
    } catch (error: unknown) {
      lastError = error;
      if (attempt < maxAttempts) {
        const waitMs = RETRY_BACKOFF_MS[attempt - 1] ?? 1200;
        await sleep(waitMs);
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

function ensureShardLoaded(
  shard: SelectedGoogleFontShard,
  opts?: { timeoutMs?: number; maxAttempts?: number },
): Promise<void> {
  const resolvedUrl = resolveCachedFontUrl(shard.url);
  const key = `${shard.family}\0${shard.style}\0${shard.weight}\0${shard.subset}\0${resolvedUrl}`;
  const cached = shardPromises.get(key);
  if (cached) return cached;
  const pending = loadSingleShard(shard, resolvedUrl, opts).catch((error: unknown) => {
    shardPromises.delete(key);
    throw error;
  });
  shardPromises.set(key, pending);
  return pending;
}

async function runWithConcurrency<T>(items: readonly T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  if (!items.length) return;
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index]!;
      index += 1;
      await worker(current);
    }
  });
  await Promise.all(workers);
}

/** Load only the needed weights and unicode shards for a face, preferring local cache URLs when present. */
export async function ensureFont(
  family: string,
  fontWeight = 400,
  opts?: { weights?: readonly number[]; usedChars?: ReadonlySet<number>; timeoutMs?: number; maxAttempts?: number },
): Promise<void> {
  if (isGenericFontFamily(family)) return;
  const canonical = resolveCanonicalFamily(family);
  if (!canonical) return;
  if (findLocalFont(canonical)) return ensureLocalFont(canonical);
  const metadata = GOOGLE_FONT_CATALOG.find((entry) => entry.family === canonical);
  if (!metadata) return;
  if (typeof FontFace === 'undefined' || typeof document === 'undefined') return;

  const info = await getGoogleFontInfoCached(canonical);
  const requestedWeights = opts?.weights?.length ? opts.weights : [fontWeight];
  const shards = selectGoogleFontShards(info, {
    weights: requestedWeights,
    usedChars: opts?.usedChars,
  });
  if (!shards.length) return;

  try {
    await runWithConcurrency(shards, MAX_CONCURRENT_SHARD_LOADS, (shard) => ensureShardLoaded(shard, opts));
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `在线字体「${canonical}」下载失败（${detail}）。请检查网络/代理设置后重试，或在工程中改用本地已安装字体。`,
      { cause: error },
    );
  }
}

let runtimeReady = false;

/** Register bundled FontFaces without downloading their bytes. */
export function loadProjectFonts(): void {
  if (runtimeReady) return;
  runtimeReady = true;
  try {
    registerLocalFonts();
  } catch {
    // Registration is opportunistic; explicit ensureFont() remains fail-closed.
  }
}
