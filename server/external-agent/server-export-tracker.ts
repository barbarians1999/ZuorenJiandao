import { jobs } from '../plugins/generation-job-store.ts';
import { isExportFailure } from '../../src/export/exportFailure.ts';
import { snapshotOf, type GenerationJobSnapshot, type GenerationJobStatus } from '../plugins/generation-job-types.ts';

type Args = Record<string, unknown>;

const DEFAULT_WAIT_SECONDS = 20;
const MAX_WAIT_SECONDS = 45;
const POLL_INTERVAL_MS = 500;

function mapStatus(status: GenerationJobStatus): 'queued' | 'running' | 'completed' | 'failed' {
  return status === 'succeeded' ? 'completed' : status;
}

function isTerminal(status: 'queued' | 'running' | 'completed' | 'failed'): boolean {
  return status === 'completed' || status === 'failed';
}

function exportJobSnapshots(): GenerationJobSnapshot[] {
  return [...jobs.values()]
    .filter((job) => job.params?.kind === 'export')
    .sort((a, b) => a.createdAt - b.createdAt)
    .map(snapshotOf);
}

function snapshotToPollResult(snapshot: GenerationJobSnapshot): Record<string, unknown> {
  const status = mapStatus(snapshot.status);
  const result = snapshot.result;
  const failure = isExportFailure(snapshot.params?.exportFailure)
    ? snapshot.params.exportFailure
    : undefined;
  return {
    ok: true,
    renderId: snapshot.id,
    status,
    progress: snapshot.progress,
    ...(snapshot.phase ? { phase: snapshot.phase } : {}),
    ...(snapshot.processedFrames !== undefined ? { processedFrames: snapshot.processedFrames } : {}),
    ...(snapshot.totalFrames !== undefined ? { totalFrames: snapshot.totalFrames } : {}),
    ...(status === 'completed' && result?.path ? {
      downloadUrl: result.path,
      name: result.name,
      sizeBytes: result.sizeBytes,
      codec: result.codec,
      durationSeconds: result.durationSeconds,
      width: result.width,
      height: result.height,
      fps: result.fps,
      sourceStartSeconds: result.sourceStartSeconds,
    } : {}),
    ...(status === 'failed' && snapshot.error ? { error: snapshot.error } : {}),
    ...(status === 'failed' && failure ? { failure } : {}),
  };
}

function resolveIdsFromSnapshots(raw: string, snapshots: readonly GenerationJobSnapshot[]): { ids: string[] } | { error: string } {
  const tokens = raw.split(',').map((t) => t.trim()).filter(Boolean);
  if (!tokens.length) return { error: 'renderIds is empty — pass comma-separated render job IDs or prefixes' };
  const ids: string[] = [];
  for (const token of tokens) {
    if (snapshots.some((s) => s.id === token)) {
      ids.push(token);
      continue;
    }
    const matches = snapshots.filter((s) => s.id.startsWith(token));
    if (matches.length > 1) {
      return { error: `renderIds prefix "${token}" is ambiguous (${matches.map((m) => m.id).join(', ')})` };
    }
    ids.push(matches.length === 1 ? matches[0]!.id : token);
  }
  return { ids: [...new Set(ids)] };
}

function selectSnapshots(args: Args, snapshots: readonly GenerationJobSnapshot[]): { ids: string[]; note?: string } | { error: string } {
  const onlyActive = args.onlyActive === true;
  const latest = args.latest !== false;
  let pool = [...snapshots];
  if (onlyActive) {
    pool = pool.filter((s) => s.status === 'queued' || s.status === 'running');
  }
  if (!pool.length) {
    if (onlyActive) {
      return { ids: [], note: 'No active export jobs right now.' };
    }
    return { error: 'No export jobs recorded on the server yet; call submit_render_job first or pass explicit renderIds.' };
  }
  if (latest) return { ids: [pool[pool.length - 1]!.id] };
  return { ids: pool.map((s) => s.id) };
}

function pollIds(ids: readonly string[]): Array<Record<string, unknown>> {
  const map = new Map(exportJobSnapshots().map((s) => [s.id, s]));
  return ids.map((id) => {
    const snap = map.get(id);
    if (!snap) return { error: `render job ${id} not found` };
    return snapshotToPollResult(snap);
  });
}

function presentJobs(results: Array<Record<string, unknown>>, note?: string): Record<string, unknown> {
  if (results.length === 1 && !note) return { ...results[0] };
  return { ok: true, count: results.length, jobs: results, ...(note ? { note } : {}) };
}

/**
 * Server-direct `track_export` implementation backed directly by `generation-job-store`.
 * Immune to browser tab reconnects / long-poll hiccups.
 */
export async function trackServerExportJobs(
  args: Args,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const action = args.action === 'wait' ? 'wait' : args.action === 'status' ? 'status' : null;
  if (!action) return { error: 'action is required: "status" or "wait"' };

  const snapshots = exportJobSnapshots();
  const rawIds = typeof args.renderIds === 'string' && args.renderIds.trim()
    ? args.renderIds
    : typeof args.renderId === 'string' && args.renderId.trim() ? args.renderId : '';

  let ids: string[];
  let note: string | undefined;
  if (rawIds) {
    const resolved = resolveIdsFromSnapshots(rawIds, snapshots);
    if ('error' in resolved) return resolved;
    ids = resolved.ids;
  } else {
    const selected = selectSnapshots(args, snapshots);
    if ('error' in selected) return selected;
    ids = selected.ids;
    note = selected.note;
    if (!ids.length) return { ok: true, count: 0, jobs: [], ...(note ? { note } : {}) };
  }

  if (action === 'status') return presentJobs(pollIds(ids), note);

  const requested = typeof args.timeoutSeconds === 'number' && Number.isFinite(args.timeoutSeconds)
    ? args.timeoutSeconds
    : DEFAULT_WAIT_SECONDS;
  const bounded = Math.min(Math.max(requested, 0), MAX_WAIT_SECONDS);
  const deadline = bounded === 0 ? Date.now() + MAX_WAIT_SECONDS * 1000 : Date.now() + bounded * 1000;

  for (;;) {
    signal?.throwIfAborted();
    const results = pollIds(ids);
    const allSettled = results.every((r) => !('ok' in r) || isTerminal(r.status as 'queued' | 'running' | 'completed' | 'failed'));
    if (allSettled) return presentJobs(results, note);
    if (Date.now() >= deadline) {
      return {
        ...presentJobs(results, note),
        waitExpired: true,
        background: true,
        next: 'The render continues in the background. Report renderId, status, and progress now and end this turn. Do not submit another render or direct the user to the Export button for the same timeline.',
      };
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, POLL_INTERVAL_MS);
      signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
    });
  }
}
