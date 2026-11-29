import type { TimelineState } from './timelineTypes.js';
import { prepareTemplate, probeTemplateSignatureAtFrame } from '../template-host.js';

export interface OverlayMotionGraphicItemTiming {
  cutFrames: number[];
  animatedRanges: Array<[number, number]>;
}

export interface OverlayMotionGraphicTimingSummary {
  byItemId: Record<string, OverlayMotionGraphicItemTiming>;
}

const PROBE_TIME_BUDGET_MS = 2500;

/**
 * Probe each visible `motion-graphic` clip over `[rangeStart, rangeEnd)` using deterministic
 * VDOM tree signatures so static hold plateaus collapse into a single reusable overlay plate,
 * regardless of whether the template is built-in or user/AI-authored.
 */
export async function collectOverlayMotionGraphicTiming(
  state: TimelineState,
  rangeStart: number,
  rangeEnd: number,
): Promise<OverlayMotionGraphicTimingSummary> {
  const byItemId: Record<string, OverlayMotionGraphicItemTiming> = {};
  if (!state || !Array.isArray(state.items) || rangeEnd <= rangeStart) {
    return { byItemId };
  }
  const fps = Math.max(1, Number(state.fps) || 30);
  const assetsById = new Map((state.assets ?? []).map((asset) => [asset.id, asset]));

  for (const item of state.items) {
    if (!item || item.kind !== 'motion-graphic') continue;
    if (state.tracks?.[item.track]?.hidden || item.pictureDisabled === true) continue;
    const s = Math.max(rangeStart, item.startFrame);
    const e = Math.min(rangeEnd, item.startFrame + item.durationInFrames);
    if (e <= s) continue;

    const code = item.code || (item.templateId ? assetsById.get(item.templateId)?.code : undefined);
    if (!code) {
      byItemId[item.id] = { cutFrames: [s, e], animatedRanges: [[s, e]] };
      continue;
    }

    try {
      await prepareTemplate(code);
    } catch {
      byItemId[item.id] = { cutFrames: [s, e], animatedRanges: [[s, e]] };
      continue;
    }

    const mgItem = {
      props: item.props ?? {},
      width: item.width ?? state.width ?? 1920,
      height: item.height ?? state.height ?? 1080,
      durationInFrames: item.sourceDurationInFrames ?? item.durationInFrames,
      frameOffset: 0,
    };
    const frameOffset = item.frameOffset ?? 0;
    const startedAt = Date.now();
    const sigs: string[] = [];
    let bailedAt: number | null = null;

    for (let f = s; f < e; f++) {
      if ((f - s) % 256 === 255 && Date.now() - startedAt > PROBE_TIME_BUDGET_MS) {
        bailedAt = f;
        break;
      }
      const localFrame = (f - item.startFrame) + frameOffset;
      const sig = probeTemplateSignatureAtFrame(code, mgItem, localFrame, fps);
      if (sig === null) {
        bailedAt = f;
        break;
      }
      sigs.push(sig);
    }

    const cutSet = new Set<number>([s, e]);
    const animatedRanges: Array<[number, number]> = [];
    let runStart = s;
    let prevSig = sigs[0];
    const resolvedEnd = bailedAt ?? e;

    if (sigs.length === 0) {
      animatedRanges.push([s, e]);
    } else {
      for (let i = 1; i < sigs.length; i++) {
        const f = s + i;
        if (sigs[i] !== prevSig) {
          cutSet.add(f);
          if (f - runStart === 1) {
            animatedRanges.push([runStart, f]);
          }
          runStart = f;
          prevSig = sigs[i];
        }
      }
      if (resolvedEnd - runStart === 1) {
        animatedRanges.push([runStart, resolvedEnd]);
      }
      if (bailedAt !== null && bailedAt < e) {
        cutSet.add(bailedAt);
        animatedRanges.push([bailedAt, e]);
      }
    }

    byItemId[item.id] = {
      cutFrames: [...cutSet].sort((a, b) => a - b),
      animatedRanges,
    };
  }

  return { byItemId };
}
