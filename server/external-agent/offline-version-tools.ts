import { randomUUID } from 'node:crypto';
import type { AgentContext } from '../../src/agent/context.js';
import type { ProjectDoc } from '../../src/editor/types.js';
import { runProjectMigrations } from '../../src/persist/migrations/index.js';
import { getStoredEntry, setStoredEntry } from '../plugins/project-store.ts';

type Args = Record<string, unknown>;

interface StoredProjectVersion {
  id: string;
  name: string;
  createdAt: number;
  automatic?: boolean;
  doc: ProjectDoc;
}

const versionsKey = (projectId: string) => `versions:${projectId}`;

function validVersion(raw: unknown): StoredProjectVersion | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const entry = raw as Partial<StoredProjectVersion>;
  if (typeof entry.id !== 'string' || typeof entry.name !== 'string' || typeof entry.createdAt !== 'number') {
    return null;
  }
  const migrated = runProjectMigrations(entry.doc);
  if (!migrated) return null;
  return {
    ...entry,
    id: entry.id,
    name: entry.name,
    createdAt: entry.createdAt,
    automatic: entry.automatic === true,
    doc: migrated.doc,
  };
}

function slimVersion(v: StoredProjectVersion) {
  return {
    id: v.id,
    name: v.name,
    createdAt: v.createdAt,
    automatic: v.automatic === true,
    timelines: v.doc.timelines.length,
    activeTimelineId: v.doc.activeTimelineId,
  };
}

function findVersion(versions: StoredProjectVersion[], ref: string): StoredProjectVersion | null {
  const q = ref.trim();
  if (!q) return null;
  const exact = versions.find((v) => v.id === q);
  if (exact) return exact;
  const hits = versions.filter((v) => v.id.startsWith(q) || v.name === q);
  return hits.length === 1 ? hits[0]! : null;
}

async function readVersions(projectId: string): Promise<{ valid: StoredProjectVersion[]; opaque: unknown[] }> {
  const entry = await getStoredEntry(versionsKey(projectId));
  if (!entry.found || !Array.isArray(entry.value)) return { valid: [], opaque: [] };
  const valid: StoredProjectVersion[] = [];
  const opaque: unknown[] = [];
  for (const raw of entry.value) {
    const parsed = validVersion(raw);
    if (parsed) valid.push(parsed);
    else opaque.push(raw);
  }
  valid.sort((a, b) => b.createdAt - a.createdAt);
  return { valid, opaque };
}

export async function execOfflineVersionTool(
  name: string,
  args: Args,
  ctx: AgentContext,
): Promise<unknown> {
  if (name !== 'manage_versions') return { error: `unknown tool ${name}` };
  const projectId = ctx.getProjectId?.();
  if (!projectId) return { error: 'manage_versions requires a targeted project id' };

  const action = String(args.action ?? '');
  switch (action) {
    case 'list': {
      const { valid } = await readVersions(projectId);
      return {
        ok: true,
        count: valid.length,
        versions: valid.map(slimVersion),
        note: 'Use versionId from this list with restore or delete. Full project bodies are not listed.',
      };
    }
    case 'save': {
      const label = String(args.name ?? '').trim();
      if (!label) return { error: 'save requires name (checkpoint label)' };
      const { valid, opaque } = await readVersions(projectId);
      const version: StoredProjectVersion = {
        id: randomUUID(),
        name: label,
        createdAt: Date.now(),
        automatic: false,
        doc: structuredClone(ctx.getDoc()),
      };
      await setStoredEntry(versionsKey(projectId), [version, ...valid, ...opaque]);
      return { ok: true, saved: slimVersion(version) };
    }
    case 'restore': {
      const ref = String(args.versionId ?? '').trim();
      if (!ref) return { error: 'restore requires versionId from list' };
      const { valid } = await readVersions(projectId);
      const version = findVersion(valid, ref);
      if (!version) {
        const ambiguous = valid.filter((v) => v.id.startsWith(ref) || v.name === ref);
        if (ambiguous.length > 1) {
          return { error: `ambiguous versionId ${ref}`, candidates: ambiguous.slice(0, 6).map(slimVersion) };
        }
        return { error: `version not found: ${ref}`, available: valid.slice(0, 12).map(slimVersion) };
      }
      if (args.confirm !== true) {
        return {
          needsConfirm: true,
          version: slimVersion(version),
          note: 'Restoring replaces the entire open project with this snapshot. Resend with confirm:true to apply.',
        };
      }
      const before = ctx.getDoc();
      ctx.commands.applyDoc(structuredClone(version.doc));
      return {
        ok: true,
        restored: slimVersion(version),
        note: before.activeTimelineId !== version.doc.activeTimelineId
          ? 'Active timeline switched to the snapshot\'s active sequence.'
          : 'Project document replaced with the named version.',
      };
    }
    case 'delete': {
      const ref = String(args.versionId ?? '').trim();
      if (!ref) return { error: 'delete requires versionId from list' };
      const { valid, opaque } = await readVersions(projectId);
      const version = findVersion(valid, ref);
      if (!version) return { error: `version not found: ${ref}` };
      await setStoredEntry(
        versionsKey(projectId),
        [...valid.filter((v) => v.id !== version.id), ...opaque],
      );
      return { ok: true, deleted: slimVersion(version) };
    }
    default:
      return { error: `unknown action ${action}; use list/save/restore/delete` };
  }
}
