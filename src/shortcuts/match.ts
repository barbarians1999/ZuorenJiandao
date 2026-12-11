// Match KeyboardEvent against binding strings such as "Mod + Alt + V".

export interface ParsedChord {
  mod: boolean;
  alt: boolean;
  shift: boolean;
  ctrl: boolean; // explicit Ctrl (not Mod)
  key: string; // normalized: a-z, enter, backspace, delete, arrowleft, …
  /** Second key held with primary (e.g. K + J). */
  withKey?: string;
}

const ARROW: Record<string, string> = {
  arrowleft: '←',
  arrowright: '→',
  arrowup: '↑',
  arrowdown: '↓',
  left: '←',
  right: '→',
  up: '↑',
  down: '↓',
};

const CODE_KEY_FALLBACK: Record<string, string> = {
  BracketLeft: '[',
  BracketRight: ']',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Backquote: '`',
  Equal: '=',
  Minus: '-',
  Space: 'space',
};

export function isMacPlatform(): boolean {
  if (typeof window !== 'undefined' && window.openChatCutDesktop?.platform) {
    return window.openChatCutDesktop.platform === 'darwin';
  }
  if (typeof navigator === 'undefined') return false;
  const uaDataPlatform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform;
  if (typeof uaDataPlatform === 'string' && uaDataPlatform) {
    return /mac|iphone|ipad/i.test(uaDataPlatform);
  }
  return /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');
}

export function normalizeKey(key: string): string {
  const k = key.length === 1 ? key.toLowerCase() : key.toLowerCase();
  if (k === ' ') return 'space';
  if (k === 'escape') return 'escape';
  if (k === 'backspace') return 'backspace';
  if (k === 'delete') return 'delete';
  if (k === 'enter') return 'enter';
  if (k === 'tab') return 'tab';
  if (k === '`' || k === 'backquote') return '`';
  if (k === '/' || k === 'slash') return '/';
  if (k === '=' || k === 'equal') return '=';
  if (k === '+' || k === 'add') return '+';
  if (k === '-' || k === 'subtract' || k === 'minus') return '-';
  if (k === '【' || k === '{') return '[';
  if (k === '】' || k === '}') return ']';
  if (k === '，') return ',';
  if (k === '。') return '.';
  if (k === '·') return '`';
  if (k.startsWith('arrow')) return k; // arrowleft …
  return k;
}

function codeToShortcutKey(code: string): string | undefined {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  return CODE_KEY_FALLBACK[code];
}

export function eventShortcutKey(
  e: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'> & { code?: string },
): string {
  const normalized = normalizeKey(e.key);
  const code = e.code ?? '';
  const hasModifier = e.altKey || e.ctrlKey || e.metaKey;
  if (normalized === 'process' || normalized === 'unidentified') {
    if (!hasModifier) return CODE_KEY_FALLBACK[code] ?? normalized;
    return codeToShortcutKey(code) ?? normalized;
  }
  if (!hasModifier && CODE_KEY_FALLBACK[code] && !/^[a-z0-9`\-=[\]\\;',./ ]$/i.test(e.key)) {
    return CODE_KEY_FALLBACK[code]!;
  }
  if (hasModifier && !/^[a-z0-9`\-=[\]\\;',./]$/.test(normalized) && !normalized.startsWith('arrow')) {
    return codeToShortcutKey(code) ?? normalized;
  }
  return normalized;
}

function tokenToKey(tok: string): string {
  const t = tok.trim().toLowerCase();
  if (t === 'space') return 'space';
  if (t === '←' || t === 'left') return 'arrowleft';
  if (t === '→' || t === 'right') return 'arrowright';
  if (t === '↑' || t === 'up') return 'arrowup';
  if (t === '↓' || t === 'down') return 'arrowdown';
  if (t === 'backspace') return 'backspace';
  if (t === 'delete') return 'delete';
  if (t === 'enter') return 'enter';
  if (t === 'tab') return 'tab';
  if (t === 'mod' || t === 'cmd' || t === 'command' || t === 'meta' || t === 'ctrl' || t === 'control' || t === 'alt' || t === 'option' || t === 'shift') {
    return ''; // modifiers handled separately
  }
  return t;
}

/** Parse one chord like "Mod + Alt + V" or "K + J". */
export function parseChord(raw: string): ParsedChord | null {
  const parts = raw.split('+').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  let mod = false;
  let alt = false;
  let shift = false;
  let ctrl = false;
  const keys: string[] = [];
  for (const p of parts) {
    const low = p.toLowerCase();
    if (low === 'mod' || low === 'cmd' || low === 'command' || low === 'meta') mod = true;
    else if (low === 'ctrl' || low === 'control') ctrl = true;
    else if (low === 'alt' || low === 'option') alt = true;
    else if (low === 'shift') shift = true;
    else {
      const k = tokenToKey(p);
      if (k) keys.push(k);
    }
  }
  if (!keys.length) return null;
  if (keys.length === 1) return { mod, alt, shift, ctrl, key: keys[0]! };
  // K + J style
  return { mod, alt, shift, ctrl, key: keys[keys.length - 1]!, withKey: keys[0] };
}

/** Split "A / B / C" into alternative chords (preserving literal "/" bindings). */
export function parseBindingAlts(keys: string): ParsedChord[] {
  const trimmed = keys.trim();
  if (!trimmed) return [];
  if (trimmed === '/') {
    const slash = parseChord('/');
    return slash ? [slash] : [];
  }
  return trimmed
    .split(/\s+\/\s+/)
    .map((s) => parseChord(s.trim()))
    .filter((c): c is ParsedChord => !!c);
}

const SHUTTLE_PASSTHROUGH_ACTIONS = new Set([
  'shuttle-back',
  'shuttle-fwd',
  'shuttle-pause',
  'shuttle-jog-back',
  'shuttle-jog-fwd',
]);

export function isClosedShuttlePassthroughSelect(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: string;
    getAttribute?: (name: string) => string | null;
    matches?: (selector: string) => boolean;
  };
  if (el.tagName !== 'SELECT') return false;
  if (el.getAttribute?.('data-cc-shortcut-passthrough') !== 'shuttle') return false;
  try {
    if (el.matches?.(':open')) return false;
  } catch {
    // Ignore unsupported :open pseudo-class checks in older/non-DOM environments.
  }
  return true;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: string; isContentEditable?: boolean; closest?: (s: string) => unknown };
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  try {
    return !!el.closest?.('[contenteditable="true"]');
  } catch {
    return false;
  }
}

export interface MatchContext {
  /** Currently held non-modifier keys (lowercase normalized). */
  held: ReadonlySet<string>;
  isMac?: boolean;
  /** Preserve the browser's native Copy command when visible text is selected. */
  hasTextSelection?: boolean;
}

export function isShortcutImeComposing(event: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>): boolean {
  return event.isComposing || event.keyCode === 229;
}

export function shouldIgnoreShortcutRepeat(actionId: string, event: Pick<KeyboardEvent, 'repeat'>): boolean {
  return event.repeat && (
    actionId === 'play-pause'
    || actionId === 'toggle-picture'
    || actionId === 'marker-add'
    || actionId === 'marker-shortcut-add-and-open'
  );
}

/**
 * Return matching action id for this keydown, preferring longer/more-modified chords.
 * `catalog` items need { id, keys, disabledWhenTyping? }.
 */
export function matchShortcut(
  e: KeyboardEvent,
  catalog: { id: string; keys: string; disabledWhenTyping?: boolean }[],
  ctx: MatchContext,
): string | null {
  if (e.repeat) {
    // allow repeat only for seek/nudge — caller can filter; we still match
  }
  const key = eventShortcutKey(e);
  const codeFallback = !e.altKey && !e.ctrlKey && !e.metaKey ? CODE_KEY_FALLBACK[e.code] : undefined;
  if (['shift', 'control', 'alt', 'meta'].includes(key)) return null;

  const typing = isTypingTarget(e.target);
  const allowShuttlePassthrough = typing && isClosedShuttlePassthroughSelect(e.target);
  const isMac = ctx.isMac ?? isMacPlatform();

  type Cand = { id: string; score: number };
  const cands: Cand[] = [];

  for (const action of catalog) {
    if (action.id === 'copy' && ctx.hasTextSelection) continue;
    if ((action.disabledWhenTyping !== false) && typing && !(allowShuttlePassthrough && SHUTTLE_PASSTHROUGH_ACTIONS.has(action.id))) {
      continue;
    }
    const alts = parseBindingAlts(action.keys);
    for (const chord of alts) {
      if (chord.key !== key && ARROW[key] !== chord.key && (!codeFallback || chord.key !== codeFallback)) {
        continue;
      }
      // Mod = meta on Mac, ctrl on Windows
      const wantMod = chord.mod;
      const hasMod = isMac ? e.metaKey : e.ctrlKey;
      if (wantMod !== hasMod) continue;
      // explicit Ctrl (rare) — on Mac must be ctrlKey; on Win same as mod if only ctrl
      if (chord.ctrl) {
        if (!e.ctrlKey) continue;
        // if also mod and mac, both meta and ctrl unusual — require ctrl
      } else if (isMac && e.ctrlKey) {
        continue;
      } else if (!isMac && e.metaKey) {
        continue;
      }
      // when not wanting mod, reject accidental cmd/ctrl
      if (!wantMod && !chord.ctrl) {
        if (isMac && e.metaKey) continue;
        if (!isMac && e.ctrlKey) continue;
      }
      if (chord.alt !== e.altKey) continue;
      if (chord.shift !== e.shiftKey) continue;
      if (chord.withKey) {
        const need = normalizeKey(chord.withKey);
        if (!ctx.held.has(need) && need !== key) continue;
      }
      // score: more modifiers + combo wins
      let score = 0;
      if (wantMod) score += 4;
      if (chord.alt) score += 2;
      if (chord.shift) score += 2;
      if (chord.ctrl) score += 3;
      if (chord.withKey) score += 5;
      cands.push({ id: action.id, score });
    }
  }

  if (!cands.length) return null;
  cands.sort((a, b) => b.score - a.score);
  return cands[0]!.id;
}

export { isTypingTarget };
