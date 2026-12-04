export { TIMELINE_TOOL_SCHEMAS, TIMELINE_TOOL_NAMES } from './schemas/timeline-tools';
import type { AgentContext } from '../context';
import { ASPECT_PRESETS, ratioLabel, type AspectFit, type ProjectDoc, type Timeline } from '../../editor/types';
import { resolveTimelineRenderPlan, sequenceReferenceError, sequenceReferencesTo, type SequenceReference } from '../../editor/sequenceGraph';
import { planExpandSubdraft } from '../../editor/subdraftOperations';
import { planImportSequenceFromProject } from '../../editor/projectSequenceImport';

// manage_timelines — ONE action-based tool, not separate create/switch tools.
// Mutating actions flow through propose→apply via the project-level draft;
// list/switch behave directly.
// `projectId` is omitted because external MCP session targeting is handled elsewhere;
// these tools always operate on the open project.

type Args = Record<string, unknown>;

/** ratio preset OR explicit width/height → canvas dims (null = nothing requested) */
function resolveDims(a: { ratio?: unknown; width?: unknown; height?: unknown }): { width: number; height: number } | null | { error: string } {
  if (typeof a.ratio === 'string' && a.ratio) {
    const preset = ASPECT_PRESETS.find((p) => p.label === a.ratio);
    return preset ? { width: preset.width, height: preset.height } : { error: `unknown ratio ${a.ratio}（可选 ${ASPECT_PRESETS.map((p) => p.label).join('/')}）` };
  }
  if (typeof a.width === 'number' && typeof a.height === 'number' && a.width > 0 && a.height > 0) {
    return { width: Math.round(a.width), height: Math.round(a.height) };
  }
  return null;
}

function findTimeline(doc: ProjectDoc, id: unknown): Timeline | null {
  const q = String(id ?? '');
  if (!q) return null;
  return doc.timelines.find((t) => t.id === q || t.id.startsWith(q) || t.name === q) ?? null;
}

const describe = (t: Timeline, doc: ProjectDoc) => ({
  id: t.id, name: t.name, width: t.width, height: t.height, ratio: ratioLabel(t.width, t.height),
  active: t.id === doc.activeTimelineId, hidden: t.hidden ?? false,
  clips: t.items.length,
  nestedInstances: t.items.filter((item) => item.kind === 'sequence').length,
  durationInFrames: resolveTimelineRenderPlan(doc, t.id).durationInFrames,
});

export async function execTimelineTool(name: string, args: Args, ctx: AgentContext): Promise<unknown> {
  if (name !== 'manage_timelines') return { error: `unknown tool ${name}` };
  const doc = ctx.getDoc();
  switch (String(args.action)) {
    case 'list':
      return [...doc.timelines].sort((a, b) => a.order - b.order).map((t) => describe(t, doc));

    case 'create': {
      // one entry from top-level args, or several from `timelines`
      const entries: Args[] = Array.isArray(args.timelines) && args.timelines.length
        ? (args.timelines as Args[])
        : [{ name: args.name, ratio: args.ratio, width: args.width, height: args.height }];
      const createdIds: string[] = [];
      for (const [i, e] of entries.entries()) {
        const dims = resolveDims(e);
        if (dims && 'error' in dims) return dims;
        const last = i === entries.length - 1;
        createdIds.push(ctx.commands.createTimeline({
          name: typeof e.name === 'string' ? e.name : undefined,
          ...(dims ?? {}),
          activate: last ? args.activate !== false : false, // batch: only the last entry activates
        }));
      }
      const after = ctx.getDoc();
      return { ok: true, created: createdIds.map((id) => { const t = findTimeline(after, id); return t ? describe(t, after) : id; }) };
    }

    case 'duplicate': {
      const src = findTimeline(doc, args.timelineId);
      if (!src) return { error: `no timeline ${args.timelineId}`, available: doc.timelines.map((t) => ({ id: t.id, name: t.name })) };
      const newId = ctx.commands.duplicateTimeline(src.id, {
        name: typeof args.name === 'string' ? args.name : undefined,
        activate: args.activate !== false,
      });
      const after = ctx.getDoc();
      const copy = findTimeline(after, newId);
      return copy ? { ok: true, duplicated: describe(copy, after) } : { ok: true, duplicated: newId };
    }

    case 'switch': {
      const t = findTimeline(doc, args.timelineId);
      if (!t) return { error: `no timeline ${args.timelineId}`, available: doc.timelines.map((x) => ({ id: x.id, name: x.name })) };
      ctx.commands.switchTimeline(t.id);
      return { ok: true, active: describe(t, ctx.getDoc()) };
    }

    case 'update': {
      const t = args.timelineId ? findTimeline(doc, args.timelineId) : findTimeline(doc, doc.activeTimelineId);
      if (!t) return { error: `no timeline ${args.timelineId}` };
      const changed: string[] = [];
      if (typeof args.name === 'string' && args.name.trim()) {
        ctx.commands.renameTimeline(t.id, args.name.trim());
        changed.push('name');
      }
      const dims = resolveDims(args);
      if (dims && 'error' in dims) return dims;
      const fit = typeof args.fit === 'string' ? (args.fit as AspectFit) : undefined;
      if (dims) {
        ctx.commands.retargetTimeline(t.id, dims.width, dims.height, fit);
        changed.push('canvas');
      } else if (fit) {
        ctx.commands.retargetTimeline(t.id, t.width, t.height, fit); // fit-only change
        changed.push('fit');
      }
      if (typeof args.hidden === 'boolean') {
        ctx.commands.setTimelineHidden(t.id, args.hidden);
        changed.push('hidden');
      }
      if (!changed.length) return { error: 'update 需要 name / ratio / width+height / fit / hidden 至少一项' };
      const after = ctx.getDoc();
      const updated = findTimeline(after, t.id);
      return { ok: true, changed, timeline: updated ? describe(updated, after) : t.id };
    }

    case 'insert': {
      const target = findTimeline(doc, args.timelineId);
      if (!target) return { error: `no timeline ${args.timelineId}`, available: doc.timelines.map((t) => ({ id: t.id, name: t.name })) };
      const owner = findTimeline(doc, doc.activeTimelineId);
      if (!owner) return { error: `no active timeline ${doc.activeTimelineId}` };
      const referenceError = sequenceReferenceError(doc, owner.id, target.id);
      if (referenceError) return { error: referenceError.message, sequenceError: referenceError.toJSON() };
      const addResult = ctx.commands.addSequence(target.id, {
        track: typeof args.track === 'string' ? args.track : undefined,
        startFrame: typeof args.startFrame === 'number' ? Math.max(0, Math.round(args.startFrame)) : undefined,
        sourceStartFrame: typeof args.sourceStartFrame === 'number' ? Math.max(0, Math.round(args.sourceStartFrame)) : undefined,
        sourceDurationInFrames: typeof args.sourceDurationInFrames === 'number' ? Math.max(1, Math.round(args.sourceDurationInFrames)) : undefined,
        playbackRate: typeof args.playbackRate === 'number' ? args.playbackRate : undefined,
      });
      if (!addResult.ok) {
        return {
          error: addResult.error,
          ...(addResult.sequenceError ? { sequenceError: addResult.sequenceError } : {}),
        };
      }
      const itemId = addResult.itemId;
      const instance = ctx.getState().items.find((item) => item.id === itemId);
      return { ok: true, item: instance ?? { id: itemId, timelineId: target.id } };
    }

    case 'delete': {
      const ids = Array.isArray(args.timelineIds) && args.timelineIds.length ? args.timelineIds : [args.timelineId];
      const deleted: string[] = [];
      const kept: string[] = [];
      const blocked: Array<{ timeline: string; references: SequenceReference[] }> = [];
      for (const raw of ids) {
        const cur = ctx.getDoc();
        const t = findTimeline(cur, raw);
        if (!t) { kept.push(String(raw)); continue; }
        if (cur.timelines.length <= 1) { kept.push(t.name); continue; } // keep ≥1 (reducer guards too)
        const references = sequenceReferencesTo(cur, t.id);
        if (references.length) { kept.push(t.name); blocked.push({ timeline: t.id, references }); continue; }
        ctx.commands.deleteTimeline(t.id);
        deleted.push(t.name);
      }
      return { ok: deleted.length > 0, deleted, ...(kept.length ? { kept, note: '至少保留一条序列、被嵌套实例引用或未找到的已跳过' } : {}), ...(blocked.length ? { blocked } : {}) };
    }

    case 'pack_compound': {
      const rawIds = args.itemIds;
      if (!Array.isArray(rawIds) || rawIds.length === 0) {
        return { error: 'pack_compound requires non-empty itemIds array' };
      }
      const ids = rawIds.map((entry) => String(entry).trim()).filter(Boolean);
      if (!ids.length) return { error: 'pack_compound requires non-empty itemIds array' };
      const customName = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : undefined;
      const res = ctx.commands.createSubdraft(ids, customName);
      if (!res.ok) return { error: res.error };
      const item = ctx.getState().items.find((entry) => entry.id === res.itemId) ?? null;
      return {
        ok: true,
        action: 'pack_compound',
        timelineId: res.timelineId,
        itemId: res.itemId,
        item,
      };
    }

    case 'unpack_compound': {
      const rawId = typeof args.itemId === 'string' ? args.itemId.trim() : '';
      const targetId = !rawId || rawId === 'selected' ? (ctx.getState().selectedId ?? '') : rawId;
      if (!targetId) return { error: 'unpack_compound requires itemId (the compound sequence item id)' };
      const res = planExpandSubdraft(
        ctx.getDoc(),
        targetId,
        (prefix) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`,
      );
      if (!res.ok) return { error: res.error };
      ctx.commands.applyDoc(res.doc);
      return {
        ok: true,
        action: 'unpack_compound',
        itemIds: res.itemIds,
      };
    }

    case 'import_from_project': {
      const sourceProjectId = typeof args.sourceProjectId === 'string' ? args.sourceProjectId.trim() : '';
      if (!sourceProjectId) return { error: 'import_from_project requires sourceProjectId' };
      const currentId = ctx.getProjectId?.();
      if (currentId && (sourceProjectId === currentId || (sourceProjectId.length >= 6 && currentId.startsWith(sourceProjectId)))) {
        return { error: 'sourceProjectId must be a different project; use action="duplicate" or "insert" within the same project' };
      }
      let sourceDoc: ProjectDoc | null = null;
      if (ctx.loadProjectDoc) {
        sourceDoc = await ctx.loadProjectDoc(sourceProjectId);
      } else {
        const { listProjects, loadProject } = await import('../../persist/projectStore');
        sourceDoc = await loadProject(sourceProjectId);
        if (!sourceDoc) {
          const all = await listProjects({ includeDeleted: false });
          const hits = all.filter((p) => p.id.startsWith(sourceProjectId));
          if (hits.length > 1) {
            return { error: `sourceProjectId prefix "${sourceProjectId}" is ambiguous (${hits.length} matches)` };
          }
          if (hits.length === 1) sourceDoc = await loadProject(hits[0]!.id);
        }
      }
      if (!sourceDoc) return { error: `source project not found or unreadable: ${sourceProjectId}` };
      const res = planImportSequenceFromProject({
        targetDoc: ctx.getDoc(),
        sourceDoc,
        sourceTimelineId: typeof args.sourceTimelineId === 'string' ? args.sourceTimelineId : undefined,
        name: typeof args.name === 'string' ? args.name : undefined,
        insertIntoActive: args.insertIntoActive !== false,
        track: typeof args.track === 'string' ? args.track : undefined,
        startFrame: typeof args.startFrame === 'number' ? args.startFrame : undefined,
        uid: (prefix) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`,
      });
      if (!res.ok) return { error: res.error };
      ctx.commands.applyDoc(res.doc);
      const after = ctx.getDoc();
      const imported = findTimeline(after, res.importedTimelineId);
      return {
        ok: true,
        action: 'import_from_project',
        sourceProjectId,
        importedTimelineId: res.importedTimelineId,
        importedTimelineIds: res.importedTimelineIds,
        insertedItemId: res.insertedItemId,
        addedAssets: res.addedAssets,
        reusedAssets: res.reusedAssets,
        ...(imported ? { timeline: describe(imported, after) } : {}),
      };
    }

    default:
      return { error: `unknown action ${args.action}（可选 list/create/duplicate/switch/update/delete/insert/pack_compound/unpack_compound/import_from_project）` };
  }
}
