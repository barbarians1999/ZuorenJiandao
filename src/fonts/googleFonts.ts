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
import {
  ensureLocalFont,
  findLocalFont,
  registerLocalFonts,
} from './localFonts';

interface FontLoadResult {
  waitUntilDone: () => Promise<void>;
}

const LATIN_NORMAL_OPTS = { subsets: ['latin'] as ['latin'], ignoreTooManyRequestsWarning: true };

// Runtime-selected, finite imports are intentional: Vite emits one discoverable
// chunk per family instead of bundling every @remotion/google-fonts loader.
async function loadGoogleFace(family: string): Promise<FontLoadResult> {
  switch (family) {
    case 'Anton': return (await import('@remotion/google-fonts/Anton')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'Archivo Black': return (await import('@remotion/google-fonts/ArchivoBlack')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'Bangers': return (await import('@remotion/google-fonts/Bangers')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'Barlow Condensed': return (await import('@remotion/google-fonts/BarlowCondensed')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'Bowlby One': return (await import('@remotion/google-fonts/BowlbyOne')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'Caveat': return (await import('@remotion/google-fonts/Caveat')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'Cormorant Garamond': return (await import('@remotion/google-fonts/CormorantGaramond')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'DM Sans': return (await import('@remotion/google-fonts/DMSans')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'Dancing Script': return (await import('@remotion/google-fonts/DancingScript')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'Fraunces': return (await import('@remotion/google-fonts/Fraunces')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'Fredoka': return (await import('@remotion/google-fonts/Fredoka')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'Inter Tight': return (await import('@remotion/google-fonts/InterTight')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'LXGW WenKai TC': return (await import('@remotion/google-fonts/LXGWWenKaiTC')).loadFont('normal', {
      weights: ['400', '700'],
      subsets: ['chinese-traditional', 'latin'],
      ignoreTooManyRequestsWarning: true,
    });
    case 'Libre Baskerville': return (await import('@remotion/google-fonts/LibreBaskerville')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'Montserrat': return (await import('@remotion/google-fonts/Montserrat')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'Mulish': return (await import('@remotion/google-fonts/Mulish')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'Newsreader': return (await import('@remotion/google-fonts/Newsreader')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'Noto Serif SC': return (await import('@remotion/google-fonts/NotoSerifSC')).loadFont('normal', {
      weights: ['400', '700', '900'],
      subsets: ['chinese-simplified', 'latin'],
      ignoreTooManyRequestsWarning: true,
    });
    case 'Noto Serif TC': return (await import('@remotion/google-fonts/NotoSerifTC')).loadFont('normal', {
      weights: ['400', '700', '900'],
      subsets: ['chinese-traditional', 'latin'],
      ignoreTooManyRequestsWarning: true,
    });
    case 'Nunito': return (await import('@remotion/google-fonts/Nunito')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'Oswald': return (await import('@remotion/google-fonts/Oswald')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'Pinyon Script': return (await import('@remotion/google-fonts/PinyonScript')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'Playfair Display': return (await import('@remotion/google-fonts/PlayfairDisplay')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'Roboto': return (await import('@remotion/google-fonts/Roboto')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'Sora': return (await import('@remotion/google-fonts/Sora')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'Space Mono': return (await import('@remotion/google-fonts/SpaceMono')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'Special Elite': return (await import('@remotion/google-fonts/SpecialElite')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'Unbounded': return (await import('@remotion/google-fonts/Unbounded')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'VT323': return (await import('@remotion/google-fonts/VT323')).loadFont('normal', LATIN_NORMAL_OPTS);
    case 'ZCOOL QingKe HuangYou': return (await import('@remotion/google-fonts/ZCOOLQingKeHuangYou')).loadFont('normal', {
      weights: ['400'],
      subsets: ['chinese-simplified', 'latin'],
      ignoreTooManyRequestsWarning: true,
    });
    default:
      throw new Error(`font loader unavailable: ${family}`);
  }
}

const fontPromises = new Map<string, Promise<void>>();

/** Load one referenced face and resolve only after browser/headless readiness. */
export function ensureFont(family: string, _fontWeight = 400): Promise<void> {
  if (isGenericFontFamily(family)) return Promise.resolve();
  const canonical = resolveCanonicalFamily(family);
  if (!canonical) return Promise.resolve();
  if (findLocalFont(canonical)) return ensureLocalFont(canonical);
  const metadata = GOOGLE_FONT_CATALOG.find((entry) => entry.family === canonical);
  if (!metadata) return Promise.resolve();

  const faceKey = canonical;
  const cached = fontPromises.get(faceKey);
  if (cached) return cached;
  const promise = loadGoogleFace(canonical)
    .then((font) => font.waitUntilDone())
    .catch((error: unknown) => {
      fontPromises.delete(faceKey);
      throw error;
    });
  fontPromises.set(faceKey, promise);
  return promise;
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
