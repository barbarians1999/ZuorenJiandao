import { randomUUID } from 'node:crypto';
import {
  deleteStoredEntry,
  getStoredEntry,
  setStoredEntry,
} from '../plugins/project-store.ts';
import { CURRENT_PROJECT_VERSION } from '../../shared/project-version.ts';

export interface ExternalProjectMeta {
  id: string;
  name: string;
  updatedAt: number;
  deletedAt?: number;
  description?: string;
}

function projectMetas(value: unknown): ExternalProjectMeta[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is ExternalProjectMeta => (
    !!entry
    && typeof entry === 'object'
    && typeof (entry as ExternalProjectMeta).id === 'string'
    && typeof (entry as ExternalProjectMeta).name === 'string'
    && typeof (entry as ExternalProjectMeta).updatedAt === 'number'
  ));
}

function positiveNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : fallback;
}

function emptyProject(args: Record<string, unknown>): unknown {
  const timelineId = `tl_${randomUUID()}`;
  const timeline = {
    id: timelineId,
    name: '序列 1',
    order: 0,
    fps: positiveNumber(args.fps, 30),
    width: positiveNumber(args.compositionWidth, 1920),
    height: positiveNumber(args.compositionHeight, 1080),
    items: [],
    selectedId: null,
    trackOrder: ['track_v1'],
    tracks: { track_v1: { kind: 'video' } },
    interaction: { mainTrackId: 'track_v1', magnet: false, linkage: false, snapping: true },
  };
  return {
    version: CURRENT_PROJECT_VERSION,
    assets: [],
    mediaFolders: [],
    timelines: [timeline],
    activeTimelineId: timelineId,
  };
}

export async function listExternalProjects(includeDeleted = false): Promise<ExternalProjectMeta[]> {
  const entry = await getStoredEntry('projects');
  return projectMetas(entry.found ? entry.value : [])
    .filter((project) => includeDeleted || !project.deletedAt)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function resolveExternalProjectMeta(
  projectId: string,
  includeDeleted = true,
): Promise<ExternalProjectMeta> {
  const id = String(projectId ?? '').trim();
  if (!id) throw new Error('projectId is required');
  const all = await listExternalProjects(true);
  const candidates = includeDeleted ? all : all.filter((project) => !project.deletedAt);
  const exact = candidates.find((project) => project.id === id);
  if (exact) return exact;
  const prefixed = candidates.filter((project) => project.id.startsWith(id));
  if (prefixed.length === 1) return prefixed[0]!;
  if (prefixed.length > 1) throw new Error(`projectId prefix "${id}" is ambiguous (${prefixed.length} matches)`);
  throw new Error(`project not found: ${id}`);
}

export async function createExternalProject(
  args: Record<string, unknown>,
): Promise<ExternalProjectMeta> {
  const name = String(args.name ?? '').trim() || 'External MCP Project';
  const description = String(args.description ?? '').trim();
  const meta: ExternalProjectMeta = {
    id: randomUUID(),
    name,
    updatedAt: Date.now(),
    ...(description ? { description } : {}),
  };
  const projects = await listExternalProjects(true);
  await setStoredEntry(`project:${meta.id}`, emptyProject(args));
  await setStoredEntry('projects', [meta, ...projects]);
  return meta;
}

export async function deleteExternalProject(
  projectId: string,
  options?: { permanent?: boolean },
): Promise<{
  ok: true;
  projectId: string;
  name: string;
  permanent: boolean;
  softDeleted?: boolean;
  deleted?: boolean;
  alreadyDeleted?: boolean;
}> {
  const meta = await resolveExternalProjectMeta(projectId, true);
  if (options?.permanent === true) {
    await deleteStoredEntry(`project:${meta.id}`);
    return {
      ok: true,
      projectId: meta.id,
      name: meta.name,
      permanent: true,
      deleted: true,
    };
  }
  if (meta.deletedAt) {
    return {
      ok: true,
      projectId: meta.id,
      name: meta.name,
      permanent: false,
      softDeleted: true,
      alreadyDeleted: true,
    };
  }
  const deletedAt = Math.max(Date.now(), meta.updatedAt + 1);
  const projects = await listExternalProjects(true);
  const nextProjects = projects.map((entry) => (
    entry.id === meta.id
      ? { ...entry, deletedAt, updatedAt: deletedAt }
      : entry
  ));
  await setStoredEntry('projects', nextProjects);
  return {
    ok: true,
    projectId: meta.id,
    name: meta.name,
    permanent: false,
    softDeleted: true,
  };
}

export async function restoreExternalProject(projectId: string): Promise<ExternalProjectMeta> {
  const meta = await resolveExternalProjectMeta(projectId, true);
  const updatedAt = Math.max(Date.now(), meta.updatedAt + 1);
  const restored: ExternalProjectMeta = { ...meta, updatedAt };
  delete restored.deletedAt;
  const projects = await listExternalProjects(true);
  const nextProjects = projects.map((entry) => (entry.id === meta.id ? restored : entry));
  await setStoredEntry('projects', nextProjects);
  return restored;
}

export async function renameExternalProject(
  projectId: string,
  patch: { name?: string; description?: string | null },
): Promise<ExternalProjectMeta> {
  if (patch.name !== undefined && !patch.name.trim()) {
    throw new Error('name must be a non-empty string');
  }
  if (patch.name === undefined && patch.description === undefined) {
    throw new Error('rename_project requires name and/or description');
  }
  const meta = await resolveExternalProjectMeta(projectId, true);
  const nextName = typeof patch.name === 'string' && patch.name.trim()
    ? patch.name.trim()
    : meta.name;
  const next: ExternalProjectMeta = {
    ...meta,
    name: nextName,
    updatedAt: Math.max(Date.now(), meta.updatedAt + 1),
  };
  if (patch.description === null) delete next.description;
  else if (typeof patch.description === 'string') next.description = patch.description;
  const projects = await listExternalProjects(true);
  const nextProjects = projects.map((entry) => (entry.id === meta.id ? next : entry));
  await setStoredEntry('projects', nextProjects);
  return next;
}

export async function duplicateExternalProject(
  projectId: string,
  name?: string,
): Promise<{ sourceProjectId: string; project: ExternalProjectMeta }> {
  const src = await resolveExternalProjectMeta(projectId, true);
  const docEntry = await getStoredEntry(`project:${src.id}`);
  if (!docEntry.found || !docEntry.value) {
    throw new Error(`project document not found: ${src.id}`);
  }
  const copyName = name?.trim() || `[Copy] ${src.name}`;
  const meta: ExternalProjectMeta = {
    id: randomUUID(),
    name: copyName,
    updatedAt: Date.now(),
    ...(src.description ? { description: src.description } : {}),
  };
  const projects = await listExternalProjects(true);
  await setStoredEntry(`project:${meta.id}`, docEntry.value);
  await setStoredEntry('projects', [meta, ...projects]);
  return { sourceProjectId: src.id, project: meta };
}
