import { useEffect, useRef, useState, type ChangeEvent, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { useT } from '../../i18n/locale';
import { loadProject, loadProjectThumb, saveProjectThumb } from '../../persist/projectStore';
import type { ProjectMeta } from '../../persist/projectStoreCoordinators';
import type { ProjectQuickStart } from '../../app/projectQuickStart';

export interface DashboardProps {
  projects: ProjectMeta[];
  onOpen: (id: string) => void;
  onNew: (quickStart?: ProjectQuickStart) => void | Promise<void>;
  onRename: (id: string, name: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => Promise<void>;
  onExport: (id: string, name: string) => Promise<string>;
  onImport: (file: File) => Promise<string>;
  onRefresh?: () => Promise<void>;
}

export type DashboardDialog = 'settings' | 'shortcuts' | 'mcp' | 'cleanup' | 'storage';

interface RenameModel {
  editingId: string | null;
  draft: string;
  confirmId: string | null;
  setDraft: (value: string) => void;
  setConfirmId: (value: string | null) => void;
  start: (project: ProjectMeta) => void;
  commit: () => void;
  cancel: () => void;
}

interface TransferModel {
  note: string | null;
  isError: boolean;
  busy: boolean;
  deletingId: string | null;
  fileRef: RefObject<HTMLInputElement | null>;
  run: (work: Promise<string>) => Promise<void>;
  runDelete: (id: string, work: Promise<string>) => Promise<void>;
  pickImport: (event: ChangeEvent<HTMLInputElement>) => void;
}

interface RefreshModel {
  busy: boolean;
  trigger: () => Promise<void>;
}

export interface DashboardModel {
  query: string;
  normalizedQuery: string;
  visibleProjects: ProjectMeta[];
  setQuery: (value: string) => void;
  dialogs: Readonly<Record<DashboardDialog, boolean>>;
  setDialog: (dialog: DashboardDialog, open: boolean) => void;
  rename: RenameModel;
  transfer: TransferModel;
  refresh: RefreshModel;
  thumbs: Readonly<Record<string, string>>;
}

type Translate = (key: string, params?: Record<string, string | number>) => string;

const THUMB_RENDER_CONCURRENCY = 2;
const THUMB_RENDER_VERSION = 1;
const thumbKey = (project: ProjectMeta) => project.updatedAt + THUMB_RENDER_VERSION;

export function relativeProjectTime(ms: number, translate: Translate): string {
  const seconds = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (seconds < 60) return translate('刚刚');
  if (seconds < 3600) return translate('{n} 分钟前', { n: Math.floor(seconds / 60) });
  if (seconds < 86400) return translate('{n} 小时前', { n: Math.floor(seconds / 3600) });
  return translate('{n} 天前', { n: Math.floor(seconds / 86400) });
}

async function renderProjectPoster(project: ProjectMeta, signal: AbortSignal): Promise<string | null> {
  const doc = await loadProject(project.id);
  if (signal.aborted) return null;
  const timeline = doc?.timelines.find((entry) => entry.id === doc.activeTimelineId) ?? doc?.timelines[0];
  if (!timeline?.items?.length) return null;
  const posterItem = timeline.items.filter((item) => item.kind !== 'audio')
    .sort((left, right) => right.durationInFrames - left.durationInFrames)[0];
  if (!posterItem) return null;
  const posterFrame = posterItem.startFrame + Math.floor(posterItem.durationInFrames / 2);
  const response = await fetch('/render-still', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state: timeline, frames: [posterFrame], grid: false }),
    signal,
  });
  if (!response.ok || signal.aborted) return null;
  const json = (await response.json()) as { frames?: { base64?: string }[] };
  const base64 = json.frames?.[0]?.base64;
  return base64 ? `data:image/jpeg;base64,${base64}` : null;
}

async function hydrateProjectPosters(
  projects: ProjectMeta[],
  rendering: Set<string>,
  setThumbs: Dispatch<SetStateAction<Record<string, string>>>,
  isAlive: () => boolean,
  signal: AbortSignal,
): Promise<void> {
  const active = projects.filter((project) => !project.deletedAt);
  const cached = await Promise.all(active.map(async (project) => ({ project, thumb: await loadProjectThumb(project.id) })));
  if (!isAlive() || signal.aborted) return;
  setThumbs(Object.fromEntries(cached.filter(({ project, thumb }) => thumb?.key === thumbKey(project))
    .map(({ project, thumb }) => [project.id, thumb!.dataUrl])));
  const queue = cached.filter(({ project, thumb }) => thumb?.key !== thumbKey(project)
    && !rendering.has(`${project.id}@${thumbKey(project)}`));
  let cursor = 0;
  const worker = async () => {
    while (isAlive() && !signal.aborted) {
      const entry = queue[cursor++];
      if (!entry) return;
      const key = thumbKey(entry.project);
      const cacheKey = `${entry.project.id}@${key}`;
      rendering.add(cacheKey);
      try {
        const dataUrl = await renderProjectPoster(entry.project, signal);
        if (!dataUrl || signal.aborted) continue;
        await saveProjectThumb(entry.project.id, key, dataUrl);
        if (isAlive()) setThumbs((previous) => ({ ...previous, [entry.project.id]: dataUrl }));
      } catch { /* Keep old pictures or placeholders. */ } finally {
        rendering.delete(cacheKey);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(THUMB_RENDER_CONCURRENCY, queue.length) }, worker));
}

function useProjectPosters(projects: ProjectMeta[], refreshTick: number): Readonly<Record<string, string>> {
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const renderingRef = useRef(new Set<string>());
  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    void hydrateProjectPosters(projects, renderingRef.current, setThumbs, () => alive, controller.signal);
    return () => {
      alive = false;
      controller.abort();
    };
  }, [projects, refreshTick]);
  return thumbs;
}

function useProjectRename(onRename: DashboardProps['onRename']): RenameModel {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [confirmId, setConfirmId] = useState<string | null>(null);
  useEffect(() => {
    if (!confirmId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setConfirmId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmId]);
  const start = (project: ProjectMeta) => {
    setEditingId(project.id);
    setDraft(project.name);
    setConfirmId(null);
  };
  const commit = () => {
    if (editingId && draft.trim()) onRename(editingId, draft.trim());
    setEditingId(null);
  };
  return { editingId, draft, confirmId, setDraft, setConfirmId, start, commit, cancel: () => setEditingId(null) };
}

interface DashboardStatusModel {
  note: string | null;
  isError: boolean;
  setStatus: (message: string | null, opts?: { isError?: boolean; autoClearMs?: number }) => void;
}

function useDashboardStatus(): DashboardStatusModel {
  const [note, setNote] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);
  const timerRef = useRef<number | undefined>(undefined);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
    };
  }, []);

  const setStatus = (message: string | null, opts?: { isError?: boolean; autoClearMs?: number }) => {
    if (timerRef.current !== undefined) {
      window.clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
    if (!mountedRef.current) return;
    setIsError(Boolean(opts?.isError));
    setNote(message);
    if (message && opts?.autoClearMs && opts.autoClearMs > 0) {
      timerRef.current = window.setTimeout(() => {
        timerRef.current = undefined;
        if (!mountedRef.current) return;
        setNote((current) => (current === message ? null : current));
      }, opts.autoClearMs);
    }
  };

  return { note, isError, setStatus };
}

function useProjectTransfer(onImport: DashboardProps['onImport'], status: DashboardStatusModel): TransferModel {
  const translate = useT();
  const [busy, setBusy] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const run = async (work: Promise<string>) => {
    setBusy(true);
    status.setStatus(translate('处理中…'));
    try { status.setStatus(await work); }
    catch (error) {
      status.setStatus(
        translate('失败:{error}', { error: error instanceof Error ? error.message : String(error) }),
        { isError: true },
      );
    }
    finally { setBusy(false); }
  };
  const runDelete = async (id: string, work: Promise<string>) => {
    setDeletingId(id);
    try { await run(work); }
    finally { setDeletingId(null); }
  };
  const pickImport = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) void run(onImport(file));
  };
  return { note: status.note, isError: status.isError, busy, deletingId, fileRef, run, runDelete, pickImport };
}

function useProjectRefresh(
  onRefresh: DashboardProps['onRefresh'],
  status: DashboardStatusModel,
  onRefreshed: () => void,
): RefreshModel {
  const translate = useT();
  const [busy, setBusy] = useState(false);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const trigger = async () => {
    if (!onRefresh || inFlightRef.current) return;
    inFlightRef.current = true;
    setBusy(true);
    status.setStatus(null);
    try {
      await onRefresh();
      if (!mountedRef.current) return;
      onRefreshed();
      status.setStatus(translate('已刷新工程列表'), { autoClearMs: 2500 });
    } catch (error) {
      status.setStatus(
        translate('刷新失败：{error}', { error: error instanceof Error ? error.message : String(error) }),
        { isError: true },
      );
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  };

  return { busy, trigger };
}

function useDashboardDialogs() {
  const [dialogs, setDialogs] = useState<Record<DashboardDialog, boolean>>({ settings: false, shortcuts: false, mcp: false, cleanup: false, storage: false });
  const setDialog = (dialog: DashboardDialog, open: boolean) => {
    setDialogs((current) => ({ ...current, [dialog]: open }));
  };
  return { dialogs, setDialog };
}

export function useDashboardModel(props: DashboardProps): DashboardModel {
  const [query, setQuery] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visibleProjects = normalizedQuery
    ? props.projects.filter((project) => project.name.toLocaleLowerCase().includes(normalizedQuery))
    : props.projects;
  const { dialogs, setDialog } = useDashboardDialogs();
  const status = useDashboardStatus();
  const rename = useProjectRename(props.onRename);
  const transfer = useProjectTransfer(props.onImport, status);
  const refresh = useProjectRefresh(props.onRefresh, status, () => setRefreshTick((n) => n + 1));
  const thumbs = useProjectPosters(props.projects, refreshTick);
  return {
    query,
    normalizedQuery,
    visibleProjects,
    setQuery,
    dialogs,
    setDialog,
    rename,
    transfer,
    refresh,
    thumbs,
  };
}
