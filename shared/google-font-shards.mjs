const CHUNK_SUBSET_RE = /^\[\d+\]$/;

/** Collect Unicode code points from text into `into`. */
export function collectCodePoints(text, into) {
  if (typeof text !== 'string' || !text) return;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined) into.add(cp);
  }
}

/** Parse a CSS unicode-range string (single points, ranges, `?` wildcards) into inclusive `[start, end]` pairs. */
export function parseUnicodeRange(rangeStr) {
  if (typeof rangeStr !== 'string' || !rangeStr.trim()) return [];
  const ranges = [];
  for (const rawToken of rangeStr.split(',')) {
    const token = rawToken.trim().toUpperCase();
    if (!token.startsWith('U+')) continue;
    const body = token.slice(2);
    const dash = body.indexOf('-');
    if (dash !== -1) {
      const start = Number.parseInt(body.slice(0, dash), 16);
      const end = Number.parseInt(body.slice(dash + 1), 16);
      if (Number.isFinite(start) && Number.isFinite(end) && start <= end) {
        ranges.push([start, end]);
      }
      continue;
    }
    if (body.includes('?')) {
      const start = Number.parseInt(body.replaceAll('?', '0'), 16);
      const end = Number.parseInt(body.replaceAll('?', 'F'), 16);
      if (Number.isFinite(start) && Number.isFinite(end) && start <= end) {
        ranges.push([start, end]);
      }
      continue;
    }
    const single = Number.parseInt(body, 16);
    if (Number.isFinite(single)) {
      ranges.push([single, single]);
    }
  }
  return ranges;
}

/** Return true if any code point in `chars` intersects the CSS unicode-range string. */
export function unicodeRangeMatchesChars(rangeStr, chars) {
  if (!chars || chars.size === 0) return false;
  const ranges = parseUnicodeRange(rangeStr);
  if (!ranges.length) return false;
  for (const cp of chars) {
    for (let i = 0; i < ranges.length; i += 1) {
      if (cp >= ranges[i][0] && cp <= ranges[i][1]) return true;
    }
  }
  return false;
}

/** Snap requested numeric weights onto the closest available weights exported by `@remotion/google-fonts`. */
export function pickClosestWeights(availableWeights, requestedWeights) {
  const numeric = availableWeights
    .map((w) => ({ key: String(w), value: Number(w) }))
    .filter((entry) => Number.isFinite(entry.value))
    .sort((a, b) => a.value - b.value);
  if (!numeric.length) return availableWeights.slice(0, 1).map(String);

  const targets = Array.isArray(requestedWeights) && requestedWeights.length > 0
    ? requestedWeights.map((w) => Number(w)).filter((w) => Number.isFinite(w) && w > 0)
    : [400];
  const effectiveTargets = targets.length ? targets : [400];

  const picked = [];
  const seen = new Set();
  for (const target of effectiveTargets) {
    let best = numeric[0];
    let bestDiff = Math.abs(best.value - target);
    for (let i = 1; i < numeric.length; i += 1) {
      const diff = Math.abs(numeric[i].value - target);
      if (diff < bestDiff) {
        best = numeric[i];
        bestDiff = diff;
      }
    }
    if (!seen.has(best.key)) {
      seen.add(best.key);
      picked.push(best.key);
    }
  }
  return picked;
}

function compareChunkSubset(a, b) {
  const aChunk = CHUNK_SUBSET_RE.test(a);
  const bChunk = CHUNK_SUBSET_RE.test(b);
  if (aChunk && bChunk) return Number(a.slice(1, -1)) - Number(b.slice(1, -1));
  if (a === 'latin') return -1;
  if (b === 'latin') return 1;
  return a.localeCompare(b);
}

/**
 * Select the minimal set of `.woff2` shards needed for `meta` given requested weights and used characters.
 * Falls back safely to all chunked shards for the chosen weight(s) when `usedChars` is empty or omitted.
 */
export function selectGoogleFontShards(meta, options = {}) {
  const style = options.style && meta?.fonts?.[options.style]
    ? options.style
    : meta?.fonts?.normal
      ? 'normal'
      : Object.keys(meta?.fonts ?? {})[0];
  if (!style) return [];
  const styleMap = meta.fonts[style];
  const weights = pickClosestWeights(Object.keys(styleMap), options.weights);
  const usedChars = options.usedChars instanceof Set ? options.usedChars : null;
  const unicodeRanges = meta.unicodeRanges ?? {};

  const out = [];
  for (const weight of weights) {
    const subsetMap = styleMap[weight];
    if (!subsetMap) continue;
    const keys = Object.keys(subsetMap);
    const hasChunks = keys.some((k) => CHUNK_SUBSET_RE.test(k));
    let chosen;
    if (usedChars && usedChars.size > 0) {
      chosen = keys.filter((k) => k === 'latin' || unicodeRangeMatchesChars(unicodeRanges[k], usedChars));
      if (!chosen.length) {
        chosen = keys.includes('latin') ? ['latin'] : keys;
      }
    } else if (hasChunks) {
      chosen = keys.filter((k) => k === 'latin' || CHUNK_SUBSET_RE.test(k));
    } else {
      chosen = keys.includes('latin') ? ['latin'] : keys;
    }
    chosen.sort(compareChunkSubset);
    for (const subset of chosen) {
      const url = subsetMap[subset];
      if (!url) continue;
      out.push({
        family: meta.fontFamily,
        style,
        weight,
        subset,
        url,
        ...(unicodeRanges[subset] ? { unicodeRange: unicodeRanges[subset] } : {}),
      });
    }
  }
  return out;
}
