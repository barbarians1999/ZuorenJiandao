import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { ProjectDoc, TimelineState } from '../src/editor/types.ts';
import { resolveTimelineRenderPlan } from '../src/editor/sequenceGraph.ts';
import { loadOfflineStoredProject } from './external-agent/offline-project-store.ts';
import { listExternalProjects } from './external-agent/projects.ts';
import { formatFrameLabel, tileContactSheet } from './frame-grid.ts';
import { uploadDir } from './media-dir.ts';
import { renderTimelineStills, setUploadsDirProvider } from './plugins/export-rendering.ts';
import { acceptExportSubmission } from './plugins/export-submission.ts';

const STILL_BATCH_SIZE = 16;

export type HeadlessFrameFormat = 'png' | 'jpg';

export interface HeadlessFrameExportOptions {
  projectId?: string;
  projectFile?: string;
  latest?: boolean;
  project?: unknown;
  state?: unknown;
  timelineId?: string;
  frames?: number[];
  seconds?: number[];
  fromSeconds?: number;
  toSeconds?: number;
  count?: number;
  format?: 'png' | 'jpg' | 'jpeg';
  fullResolution?: boolean;
  grid?: boolean;
  outputDir?: string;
  signal?: AbortSignal;
}

export interface ExportedPreviewFrameFile {
  frame: number;
  seconds: number;
  label: string;
  path: string;
  bytes: number;
}

export interface HeadlessFrameExportResult {
  ok: true;
  projectId?: string;
  timelineId?: string;
  format: HeadlessFrameFormat;
  remotionImageFormat: 'png' | 'jpeg';
  fullResolution: boolean;
  fps: number;
  width: number;
  height: number;
  totalFrames: number;
  outputDir: string;
  files: ExportedPreviewFrameFile[];
  gridPath?: string;
}

export function normalizeHeadlessFrameFormat(
  raw?: string,
): { ext: HeadlessFrameFormat; remotionImageFormat: 'png' | 'jpeg' } {
  const normalized = String(raw ?? 'png').trim().toLowerCase();
  if (normalized === 'jpg' || normalized === 'jpeg') {
    return { ext: 'jpg', remotionImageFormat: 'jpeg' };
  }
  return { ext: 'png', remotionImageFormat: 'png' };
}

export function resolveHeadlessFrameIndices(
  opts: Pick<HeadlessFrameExportOptions, 'frames' | 'seconds' | 'fromSeconds' | 'toSeconds' | 'count'>,
  totalFrames: number,
  fps: number,
): number[] {
  const safeFps = fps > 0 && Number.isFinite(fps) ? fps : 30;
  const maxFrame = Math.max(0, Math.round(totalFrames) - 1);
  let raw: number[];

  if (Array.isArray(opts.frames) && opts.frames.length > 0) {
    raw = opts.frames.map(Number).filter(Number.isFinite);
  } else if (Array.isArray(opts.seconds) && opts.seconds.length > 0) {
    raw = opts.seconds.map((s) => Math.round(Number(s) * safeFps)).filter(Number.isFinite);
  } else {
    const defaultCount = 6;
    const count = Math.max(1, Math.min(200, Math.round(Number(opts.count) || defaultCount)));
    const fromS = typeof opts.fromSeconds === 'number' && Number.isFinite(opts.fromSeconds) ? opts.fromSeconds : null;
    const toS = typeof opts.toSeconds === 'number' && Number.isFinite(opts.toSeconds) ? opts.toSeconds : null;
    if (fromS != null && toS != null && toS > fromS) {
      const fromF = Math.max(0, Math.round(fromS * safeFps));
      const toF = Math.min(maxFrame + 1, Math.round(toS * safeFps));
      const span = Math.max(1, toF - fromF);
      raw = Array.from({ length: count }, (_, i) => fromF + Math.round(((i + 0.5) / count) * span));
    } else {
      const span = Math.max(1, maxFrame + 1);
      raw = Array.from({ length: count }, (_, i) => Math.round(((i + 0.5) / count) * span));
    }
  }

  return [...new Set(
    raw.map((f) => Math.max(0, Math.min(maxFrame, Math.round(f)))),
  )].sort((a, b) => a - b);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseProjectFilePayload(
  rawJson: unknown,
  explicitTimelineId?: string,
): { project?: unknown; state?: unknown; timelineId?: string } {
  if (!isPlainRecord(rawJson)) throw new Error('projectFile JSON root must be an object');
  if (rawJson.project !== undefined || rawJson.state !== undefined) {
    return {
      project: rawJson.project,
      state: rawJson.state,
      timelineId: explicitTimelineId ?? (typeof rawJson.timelineId === 'string' ? rawJson.timelineId : undefined),
    };
  }
  if (Array.isArray(rawJson.timelines)) {
    return {
      project: rawJson,
      timelineId: explicitTimelineId ?? (typeof rawJson.activeTimelineId === 'string' ? rawJson.activeTimelineId : undefined),
    };
  }
  if (Array.isArray(rawJson.items)) {
    return { state: rawJson, timelineId: explicitTimelineId };
  }
  throw new Error('projectFile JSON is neither a ProjectDoc nor a TimelineState');
}

export async function exportProjectPreviewFrames(
  options: HeadlessFrameExportOptions,
): Promise<HeadlessFrameExportResult> {
  options.signal?.throwIfAborted();
  setUploadsDirProvider(uploadDir);

  let resolvedProjectId = options.projectId?.trim() || undefined;
  let timelineId = options.timelineId?.trim() || undefined;
  let projectInput = options.project;
  let stateInput = options.state;

  if (!projectInput && !stateInput) {
    if (options.projectFile?.trim()) {
      const text = await readFile(resolve(options.projectFile.trim()), 'utf8');
      const parsed = parseProjectFilePayload(JSON.parse(text), timelineId);
      projectInput = parsed.project;
      stateInput = parsed.state;
      timelineId = parsed.timelineId;
    } else {
      if (!resolvedProjectId && options.latest) {
        const list = await listExternalProjects(false);
        resolvedProjectId = list[0]?.id;
      }
      if (!resolvedProjectId) {
        throw new Error('Pass projectId, projectFile, state/project, or latest: true');
      }
      const stored = await loadOfflineStoredProject(resolvedProjectId);
      if (!stored) {
        throw new Error(`Stored project "${resolvedProjectId}" not found`);
      }
      projectInput = stored.doc;
      timelineId = timelineId ?? stored.doc.activeTimelineId;
    }
  }

  if (!stateInput && isPlainRecord(projectInput) && Array.isArray(projectInput.timelines)) {
    const activeId = timelineId ?? (typeof projectInput.activeTimelineId === 'string' ? projectInput.activeTimelineId : undefined);
    const timelines = projectInput.timelines.filter(isPlainRecord);
    const matched = (activeId ? timelines.find((t) => t.id === activeId) : undefined) ?? timelines[0];
    if (matched) {
      stateInput = {
        ...matched,
        ...(Array.isArray(projectInput.assets) ? { assets: projectInput.assets } : {}),
      };
      if (!timelineId && typeof matched.id === 'string') timelineId = matched.id;
    }
  }

  const accepted = await acceptExportSubmission(
    {
      state: stateInput,
      project: projectInput,
      timelineId,
    },
    { signal: options.signal },
  );

  try {
    const planState = accepted.plan.state as TimelineState;
    const planProject = accepted.plan.project as ProjectDoc | undefined;
    const planTimelineId = accepted.plan.timelineId;
    const totalFrames = planProject && planTimelineId
      ? resolveTimelineRenderPlan(planProject, planTimelineId).durationInFrames
      : Math.max(1, ...(planState.items ?? []).map((item) => item.startFrame + item.durationInFrames), 1);

    const frameList = resolveHeadlessFrameIndices(options, totalFrames, planState.fps || 30);
    if (!frameList.length) {
      throw new Error('No frames selected to export');
    }

    const { ext, remotionImageFormat } = normalizeHeadlessFrameFormat(options.format);
    const fullResolution = options.fullResolution !== false;
    const outDir = options.outputDir?.trim()
      ? resolve(options.outputDir.trim())
      : await mkdtemp(join(tmpdir(), 'zuoren-frames-'));
    await mkdir(outDir, { recursive: true });

    const renderedAll: Array<{ frame: number; base64: string }> = [];
    for (let i = 0; i < frameList.length; i += STILL_BATCH_SIZE) {
      options.signal?.throwIfAborted();
      const batch = frameList.slice(i, i + STILL_BATCH_SIZE);
      const batchOut = (await renderTimelineStills({
        state: planState,
        project: planProject,
        timelineId: planTimelineId,
        frames: batch,
        fullResolution,
        imageFormat: remotionImageFormat,
        signal: options.signal,
      })) as Array<{ frame: number; base64: string }>;
      renderedAll.push(...batchOut);
    }

    const fps = planState.fps || 30;
    const files: ExportedPreviewFrameFile[] = [];
    const gridCells: Array<{ jpeg: Buffer; label: string }> = [];

    for (const rendered of renderedAll) {
      const sec = rendered.frame / fps;
      const label = formatFrameLabel(rendered.frame, fps);
      const filename = `frame-${String(rendered.frame).padStart(6, '0')}-${sec.toFixed(2)}s.${ext}`;
      const filePath = join(outDir, filename);
      const buf = Buffer.from(rendered.base64, 'base64');
      await writeFile(filePath, buf);
      files.push({
        frame: rendered.frame,
        seconds: Number(sec.toFixed(3)),
        label,
        path: filePath,
        bytes: buf.byteLength,
      });
      if (options.grid) {
        gridCells.push({ jpeg: buf, label });
      }
    }

    let gridPath: string | undefined;
    if (options.grid && gridCells.length >= 2) {
      const sheet = await tileContactSheet(gridCells, {
        cellWidth: gridCells.length > 9 ? 280 : 320,
      });
      gridPath = join(outDir, 'contact-sheet.jpg');
      await writeFile(gridPath, sheet);
    }

    return {
      ok: true,
      ...(resolvedProjectId ? { projectId: resolvedProjectId } : {}),
      ...(planTimelineId ? { timelineId: planTimelineId } : {}),
      format: ext,
      remotionImageFormat,
      fullResolution,
      fps,
      width: planState.width,
      height: planState.height,
      totalFrames,
      outputDir: outDir,
      files,
      ...(gridPath ? { gridPath } : {}),
    };
  } finally {
    await accepted.cleanup();
  }
}
