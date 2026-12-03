// The "drop-in seam" + a sandbox for evaluating templates.
//
// Templates are no-import `({item}) => JSX` arrow functions that use
// INJECTED globals. They can be AI-generated / user-supplied, so evaluating
// them is a security-critical path (arbitrary JS runs every frame).
//
// Defense in depth (two layers):
//   1. static validation — reject code containing network / storage / DOM-escape
//      / dynamic-code / infinite-loop patterns before it ever runs.
//   2. restricted scope — the eval Function shadows every reachable dangerous
//      global (window/document/fetch/eval/Function/…) with `undefined`, and runs
//      in strict mode (no implicit globals, `this` === undefined).
//
// ⚠️ This is hardening, NOT a hard VM boundary. A determined attacker could still
// reach the real global via a dynamically-computed prototype-chain constructor
// traversal that slips past the static check. PRODUCTION must additionally run
// templates in a sandboxed <iframe sandbox="allow-scripts"> (opaque origin) or a
// QuickJS WASM realm.
import * as React from 'react';
import {
  useCurrentFrame, useVideoConfig, interpolate, interpolateColors,
  spring, Easing, random, Img as RemotionImg, Video, Audio, Sequence, AbsoluteFill, staticFile,
  getRemotionEnvironment,
} from 'remotion';
import { TextStrokeFilterDefs } from './editor/textStrokeFilterElement';
import { composeTextFilterCss, type TextStrokeSpec } from './editor/textStroke';

const HostTextStrokeFilterDefs: React.FC<{ id: string; spec: TextStrokeSpec | null | undefined }> = ({ id, spec }) => {
  const effectiveSpec = spec && !spec.quality
    ? { ...spec, quality: getRemotionEnvironment().isRendering ? ('high' as const) : ('preview' as const) }
    : spec;
  return React.createElement(TextStrokeFilterDefs, { id, spec: effectiveSpec });
};

export type MgItem = { props: Record<string, unknown>; width: number; height: number; durationInFrames?: number; frameOffset?: number };
export type MgComponent = React.FC<{ item: MgItem }>;

// Scraped templates often carry a DANGLING bgImage — a bare asset id like
// "04ff45a7b0" (not a URL). In the browser Player that just 404s harmlessly, but
// under headless render Remotion's <Img> waits on delayRender() until it times // impeccable-disable-line broken-image -- Remotion <Img> mentioned in comments, not a real tag
// out (fatal). So: only render an <Img> when the src is a genuinely loadable URL
// (http/https/data/blob or a root path); otherwise render nothing. For a real
// URL that still fails, onError makes Remotion swallow it instead of throwing.
const isLoadableSrc = (src: unknown): boolean =>
  typeof src === 'string' && /^(https?:|data:|blob:|\/)/.test(src.trim());

const Img: React.FC<Record<string, unknown>> = (props) =>
  isLoadableSrc(props.src)
    ? React.createElement(RemotionImg, {
        ...props,
        onError: props.onError ?? (() => undefined),
      } as React.ComponentProps<typeof RemotionImg>)
    : null;

// MG codegen (including imported MG) sometimes treats pure CSS camel case properties as JSX properties and writes them directly in
// On a host/SVG element, for example `<rect mixBlendMode="overlay" />`. React 19 will report both warning and
// Just discard it - blended mode silently fails. `mix-blend-mode` is CSS-only (never legal DOM/SVG
// attribute), so it is always right to move it into style when creatingElement: both to eliminate the warning and to make the mix really effective.
// Only move this attribute with zero ambiguity (filter/mask/clipPath, etc. are legal SVG attributes and must not be touched).
const CSS_ONLY_PROPS = ['mixBlendMode'] as const;

const createElementSafe = ((type: unknown, props: unknown, ...children: unknown[]) => {
  if (typeof type === 'string' && props && typeof props === 'object') {
    const p = props as Record<string, unknown>;
    let moved: Record<string, unknown> | null = null;
    for (const key of CSS_ONLY_PROPS) {
      if (key in p) (moved ??= {})[key] = p[key];
    }
    if (moved) {
      const { style, ...rest } = p;
      // Key: Delete the moved attribute from rest, otherwise it will still remain as a DOM attribute → React will still report a warning.
      for (const key of CSS_ONLY_PROPS) delete (rest as Record<string, unknown>)[key];
      // Explicit style overwrites the moved value (if the author also writes style.mixBlendMode, it shall prevail).
      props = { ...rest, style: { ...moved, ...(style as object | undefined) } };
    }
  }
  return React.createElement(type as never, props as never, ...(children as React.ReactNode[]));
}) as typeof React.createElement;

// Exactly the same as real React, only createElement plus the above host-property→style return.
// Use Proxy to forward all other members (Fragment/hooks/…), not affected by enumerability.
const HostReact = new Proxy(React, {
  get: (target, prop, recv) => (prop === 'createElement' ? createElementSafe : Reflect.get(target, prop, recv)),
});

// The only globals a template legitimately needs (verified across all 211).
const WHITELIST: Record<string, unknown> = {
  React: HostReact, useCurrentFrame, useVideoConfig, interpolate, interpolateColors,
  spring, Easing, random, Img, Video, Audio, Sequence, AbsoluteFill, staticFile,
  TextStrokeFilterDefs: HostTextStrokeFilterDefs, composeTextFilterCss,
};

// Everything reachable that a template must NOT touch → shadowed to undefined.
// NB: 'eval' and 'arguments' are reserved in strict mode and CANNOT be
// parameter names — they are blocked by the static check instead.
const SHADOW = [
  'window', 'self', 'globalThis', 'document', 'navigator', 'location', 'history',
  'parent', 'top', 'opener', 'frames', 'Function', 'require', 'module',
  'exports', 'process', 'importScripts', 'postMessage', 'fetch', 'XMLHttpRequest',
  'WebSocket', 'EventSource', 'localStorage', 'sessionStorage', 'indexedDB',
  'setTimeout', 'setInterval', 'setImmediate', 'queueMicrotask', 'requestAnimationFrame',
  'alert', 'prompt', 'confirm', 'open', 'Worker', 'SharedWorker', 'Notification',
];

// Layer 1: static blocklist (targets usage patterns, not bare words in comments).
const FORBIDDEN: [RegExp, string][] = [
  [/\bimport\s*[({]/, 'dynamic import()'],
  [/(^|[^.\w])import\s+[\w{*"']/m, 'import statement'],
  [/\brequire\s*\(/, 'require()'],
  [/\beval\b/, 'eval (any form)'],
  [/\barguments\b/, 'arguments'],
  [/\bnew\s+Function\b/, 'new Function'],
  [/\.\s*constructor\b/, '.constructor (escape vector)'],
  [/\bwindow\s*[.[]/, 'window access'],
  [/\bdocument\s*[.[]/, 'document access'],
  [/\bglobalThis\b/, 'globalThis'],
  [/\bfetch\s*\(/, 'fetch()'],
  [/\bnew\s+(XMLHttpRequest|WebSocket|EventSource|Worker)\b/, 'network/worker'],
  [/\b(localStorage|sessionStorage|indexedDB)\s*[.[]/, 'storage access'],
  [/\.\s*cookie\b/, 'cookie access'],
  [/\bimportScripts\b/, 'importScripts'],
  [/\b(setTimeout|setInterval)\s*\(/, 'timers'],
  [/while\s*\(\s*true\s*\)/, 'infinite loop while(true)'],
  [/for\s*\(\s*;\s*;\s*\)/, 'infinite loop for(;;)'],
  [/\bdebugger\b/, 'debugger'],
];

// strip comments so prose like "video window." doesn't trip the blocklist.
// (only used for the security scan — the original code is what actually runs.)
function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
}

export function validateTemplate(code: string): void {
  const scan = stripComments(code);
  for (const [re, reason] of FORBIDDEN) {
    if (re.test(scan)) throw new Error(`sandbox 拒绝：检测到「${reason}」`);
  }
}

const cache = new Map<string, MgComponent>();
const pending = new Map<string, Promise<MgComponent>>();
const transpiledCache = new Map<string, { output: string; name: string }>();
const probeCompiledCache = new Map<string, MgComponent>();

let probeCurrentFrame = 0;
let probeVideoConfig = { fps: 30, width: 1920, height: 1080, durationInFrames: 1, id: 'probe', defaultProps: {} };
const noopProbe = () => undefined;

const ProbeReact = new Proxy(React, {
  get: (target, prop, recv) => {
    if (prop === 'createElement') return createElementSafe;
    if (prop === 'useId') return () => 'cc-mg-probe';
    if (prop === 'useMemo') return <T>(fn: () => T) => fn();
    if (prop === 'useCallback') return <T>(fn: T) => fn;
    if (prop === 'useRef') return <T>(initial: T) => ({ current: initial });
    if (prop === 'useState') return <T>(initial: T | (() => T)) => [typeof initial === 'function' ? (initial as () => T)() : initial, noopProbe];
    if (prop === 'useEffect' || prop === 'useLayoutEffect') return noopProbe;
    return Reflect.get(target, prop, recv);
  },
});

const ProbeAbsoluteFill: React.FC<Record<string, unknown>> = ({ children, ...props }) =>
  React.createElement('cc:AbsoluteFill', props, children as React.ReactNode);

const ProbeSequence: React.FC<Record<string, unknown>> = ({ children, ...props }) =>
  React.createElement('cc:Sequence', props, children as React.ReactNode);

const PROBE_WHITELIST: Record<string, unknown> = {
  React: ProbeReact,
  useCurrentFrame: () => probeCurrentFrame,
  useVideoConfig: () => probeVideoConfig,
  interpolate,
  interpolateColors,
  spring,
  Easing,
  random,
  Img,
  Video,
  Audio,
  Sequence: ProbeSequence,
  AbsoluteFill: ProbeAbsoluteFill,
  staticFile,
  TextStrokeFilterDefs,
  composeTextFilterCss,
};

function templateName(code: string): string {
  const itemSignature = code.match(
    /const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(\s*\{[^)}]*\bitem\b[^)}]*\}/,
  );
  const fallback = code.match(/const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:\(|async\b|function)/);
  const name = (itemSignature ?? fallback)?.[1];
  if (!name) throw new Error('template: 找不到 `const NAME = (...)` 声明');
  return name;
}

function evaluateTemplate(transpiled: string, name: string, whitelist: Record<string, unknown> = WHITELIST): MgComponent {
  const names = [...Object.keys(whitelist), ...SHADOW];
  const values = [...Object.values(whitelist), ...SHADOW.map(() => undefined)];
  const factory = new Function(...names, `"use strict";\n${transpiled}\n;return ${name};`);
  return factory(...values) as MgComponent;
}

async function compileUncached(code: string): Promise<MgComponent> {
  validateTemplate(code);
  const name = templateName(code);
  // Compiler boundary: user/plugin JSX is the only path allowed to load Babel.
  const Babel = await import('@babel/standalone');
  const result = Babel.transform(code, {
    presets: [['react', { runtime: 'classic' }]],
    filename: 'template.jsx',
  });
  const output = result?.code;
  if (!output) throw new Error('template: babel 无输出');
  transpiledCache.set(code, { output, name });
  return evaluateTemplate(output, name);
}

function serializeProbeValue(val: unknown, budget: { left: number }, depth: number): string | null {
  if (depth > 32 || budget.left <= 0) return null;
  budget.left -= 1;
  if (val === null || val === undefined || typeof val === 'boolean') return '';
  if (typeof val === 'string') return JSON.stringify(val);
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return 'null';
    return String(Math.round(val * 10000) / 10000);
  }
  if (typeof val === 'function') return '[fn]';
  if (Array.isArray(val)) {
    const parts: string[] = [];
    for (const item of val) {
      const s = serializeProbeValue(item, budget, depth + 1);
      if (s === null) return null;
      parts.push(s);
    }
    return `[${parts.join(',')}]`;
  }
  if (React.isValidElement(val)) {
    const type = val.type;
    const props = (val.props ?? {}) as Record<string, unknown>;
    if (type === ProbeSequence) {
      const from = typeof props.from === 'number' ? props.from : 0;
      const dur = typeof props.durationInFrames === 'number' ? props.durationInFrames : Infinity;
      const local = probeCurrentFrame - from;
      if (local < 0 || local >= dur) return '';
      const prevFrame = probeCurrentFrame;
      probeCurrentFrame = local;
      try {
        return serializeProbeValue(props.children, budget, depth + 1);
      } finally {
        probeCurrentFrame = prevFrame;
      }
    }
    if (typeof type === 'function') {
      if ((type as { prototype?: { isReactComponent?: boolean } }).prototype?.isReactComponent) return null;
      try {
        const rendered = (type as (p: Record<string, unknown>) => unknown)(props);
        return serializeProbeValue(rendered, budget, depth + 1);
      } catch {
        return null;
      }
    }
    const tag = typeof type === 'string' ? type : String(type);
    if (tag === 'video' || tag === 'cc:Video') return null;
    const keys = Object.keys(props).filter((k) => k !== 'children' && k !== 'key' && k !== 'ref').sort();
    const attrParts: string[] = [];
    for (const k of keys) {
      const pv = props[k];
      if (pv === undefined || typeof pv === 'function') continue;
      const s = serializeProbeValue(pv, budget, depth + 1);
      if (s === null) return null;
      attrParts.push(`${k}:${s}`);
    }
    const childrenStr = props.children !== undefined ? serializeProbeValue(props.children, budget, depth + 1) : '';
    if (childrenStr === null) return null;
    return `<${tag}{${attrParts.join(',')}}>${childrenStr}</${tag}>`;
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    const parts: string[] = [];
    for (const k of keys) {
      const v = obj[k];
      if (v === undefined || typeof v === 'function') continue;
      const s = serializeProbeValue(v, budget, depth + 1);
      if (s === null) return null;
      parts.push(`${k}:${s}`);
    }
    return `{${parts.join(',')}}`;
  }
  return String(val);
}

/**
 * Evaluate a prepared template at `localFrame` outside React Fiber and return a deterministic
 * structural signature string, or `null` if the template cannot be safely static-probed.
 */
export function probeTemplateSignatureAtFrame(
  code: string,
  item: MgItem,
  localFrame: number,
  fps = 30,
): string | null {
  if (!code || /\b(?:Video|OffthreadVideo|Gif)\b/.test(stripComments(code))) return null;
  let probeFn = probeCompiledCache.get(code);
  if (!probeFn) {
    const transpiled = transpiledCache.get(code);
    if (!transpiled) return null;
    probeFn = evaluateTemplate(transpiled.output, transpiled.name, PROBE_WHITELIST);
    probeCompiledCache.set(code, probeFn);
  }
  const prevFrame = probeCurrentFrame;
  const prevConfig = probeVideoConfig;
  probeCurrentFrame = localFrame;
  probeVideoConfig = {
    fps,
    width: item.width || 1920,
    height: item.height || 1080,
    durationInFrames: Math.max(1, item.durationInFrames ?? 1),
    id: 'probe',
    defaultProps: {},
  };
  try {
    const tree = probeFn({ item });
    return serializeProbeValue(tree, { left: 2500 }, 0);
  } catch {
    return null;
  } finally {
    probeCurrentFrame = prevFrame;
    probeVideoConfig = prevConfig;
  }
}

/** Validate, compile, and cache one code-backed template before it can render. */
export function prepareTemplate(code: string): Promise<MgComponent> {
  const compiled = cache.get(code);
  if (compiled) return Promise.resolve(compiled);
  const inFlight = pending.get(code);
  if (inFlight) return inFlight;
  const promise = compileUncached(code).then(
    (component) => {
      cache.set(code, component);
      pending.delete(code);
      return component;
    },
    (error: unknown) => {
      pending.delete(code);
      throw error;
    },
  );
  pending.set(code, promise);
  return promise;
}

/** Synchronous render path. Call prepareTemplate() at a readiness boundary first. */
export function getCompiledTemplate(code: string): MgComponent {
  const compiled = cache.get(code);
  if (!compiled) throw new Error('template: 尚未完成编译');
  return compiled;
}
