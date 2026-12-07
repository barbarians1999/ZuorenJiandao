import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SKILL_NAME = 'zuoren-jiandao' as const;
export const SKILL_SYNC_CLIENTS = ['antigravity', 'codex'] as const;
export type SkillSyncClient = (typeof SKILL_SYNC_CLIENTS)[number];
export type SkillSyncStatus = 'up-to-date' | 'outdated' | 'not-installed' | 'unavailable';

const SKILL_META_FILENAME = '.zuoren-skill-meta.json';

export interface SkillBundleSource {
  readonly mode: 'packaged' | 'dev';
  readonly dir: string;
}

export interface SkillClientStatus {
  readonly client: SkillSyncClient;
  readonly detected: boolean;
  readonly status: SkillSyncStatus;
  readonly targetPath: string;
  readonly installedVersion: string | null;
}

export interface BundledSkillInspectResult {
  readonly status: SkillSyncStatus;
  readonly skillName: typeof SKILL_NAME;
  readonly bundledVersion: string | null;
  readonly bundledHash: string | null;
  readonly sourceMode: 'packaged' | 'dev' | null;
  readonly clients: readonly SkillClientStatus[];
}

export interface BundledSkillInstallResult extends BundledSkillInspectResult {
  readonly ok: boolean;
  readonly syncedClients: readonly SkillSyncClient[];
  readonly syncedPaths: readonly string[];
  readonly error?: string;
}

export interface BundledSkillUninstallResult extends BundledSkillInspectResult {
  readonly ok: boolean;
  readonly removedClients: readonly SkillSyncClient[];
  readonly error?: string;
}

export interface SkillInstallOptions {
  readonly home?: string;
  readonly resourcesPath?: string;
  readonly repoRoot?: string;
  readonly clients?: readonly SkillSyncClient[];
}

function defaultRepoRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
}

function displayPath(home: string, targetPath: string): string {
  const rel = relative(home, targetPath);
  return rel.startsWith('..') ? targetPath.replaceAll('\\', '/') : `~/${rel.replaceAll('\\', '/')}`;
}

export function resolveBundledSkillSource(
  options: Pick<SkillInstallOptions, 'resourcesPath' | 'repoRoot'> = {},
): SkillBundleSource | null {
  const resourcesPath = options.resourcesPath ?? (process as { resourcesPath?: string }).resourcesPath;
  if (resourcesPath) {
    const packagedDir = join(resourcesPath, 'skills', SKILL_NAME);
    if (existsSync(join(packagedDir, 'SKILL.md'))) {
      return { mode: 'packaged', dir: packagedDir };
    }
  }

  const repoRoot = options.repoRoot ?? defaultRepoRoot();
  const devDir = join(repoRoot, 'skills', SKILL_NAME);
  if (existsSync(join(devDir, 'SKILL.md'))) {
    return { mode: 'dev', dir: devDir };
  }
  return null;
}

export function parseSkillVersion(skillMdText: string): string | null {
  const normalized = skillMdText.replace(/\r\n?/g, '\n');
  const match = /## Skill version\s+\n`([^`]+)`/.exec(normalized);
  return match?.[1]?.trim() || null;
}

async function collectRelativeFiles(rootDir: string, currentDir = rootDir): Promise<string[]> {
  const entries = await readdir(currentDir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name === SKILL_META_FILENAME || entry.name.startsWith('.zrjd-')) {
      continue;
    }
    const full = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...await collectRelativeFiles(rootDir, full));
    } else if (entry.isFile()) {
      files.push(relative(rootDir, full).replaceAll('\\', '/'));
    }
  }
  files.sort();
  return files;
}

export async function hashDirectory(dir: string): Promise<string> {
  const relFiles = await collectRelativeFiles(dir);
  const hash = createHash('sha256');
  for (const relPath of relFiles) {
    hash.update(relPath);
    hash.update('\0');
    hash.update(await readFile(join(dir, relPath)));
    hash.update('\0');
  }
  return hash.digest('hex');
}

function clientTargetDir(home: string, client: SkillSyncClient): string {
  if (client === 'antigravity') {
    return join(home, '.gemini', 'config', 'skills', SKILL_NAME);
  }
  return join(home, '.codex', 'skills', SKILL_NAME);
}

function isClientDetected(home: string, client: SkillSyncClient): boolean {
  if (client === 'antigravity') {
    return (
      existsSync(join(home, '.gemini', 'config'))
      || existsSync(join(home, '.gemini', 'antigravity'))
      || existsSync(join(home, '.gemini'))
    );
  }
  return existsSync(join(home, '.codex'));
}

async function readInstalledVersion(targetDir: string): Promise<string | null> {
  const skillMdPath = join(targetDir, 'SKILL.md');
  if (existsSync(skillMdPath)) {
    const version = parseSkillVersion(await readFile(skillMdPath, 'utf8'));
    if (version) return version;
  }
  const metaPath = join(targetDir, SKILL_META_FILENAME);
  if (existsSync(metaPath)) {
    try {
      const meta = JSON.parse(await readFile(metaPath, 'utf8')) as { version?: unknown };
      if (typeof meta.version === 'string' && meta.version.trim()) return meta.version.trim();
    } catch {
      /* ignore corrupt meta */
    }
  }
  return null;
}

function computeOverallStatus(clients: readonly SkillClientStatus[], sourceAvailable: boolean): SkillSyncStatus {
  if (!sourceAvailable) return 'unavailable';
  const active = clients.filter(
    (entry) => entry.detected || entry.status === 'up-to-date' || entry.status === 'outdated',
  );
  const pool = active.length > 0 ? active : clients;
  if (pool.every((entry) => entry.status === 'up-to-date')) return 'up-to-date';
  if (pool.some((entry) => entry.status === 'outdated' || entry.status === 'up-to-date')) return 'outdated';
  return 'not-installed';
}

export async function inspectBundledSkill(options: SkillInstallOptions = {}): Promise<BundledSkillInspectResult> {
  const home = options.home ?? homedir();
  const source = resolveBundledSkillSource(options);

  if (!source) {
    const clients: SkillClientStatus[] = SKILL_SYNC_CLIENTS.map((client) => ({
      client,
      detected: isClientDetected(home, client),
      status: 'unavailable',
      targetPath: displayPath(home, clientTargetDir(home, client)),
      installedVersion: null,
    }));
    return {
      status: 'unavailable',
      skillName: SKILL_NAME,
      bundledVersion: null,
      bundledHash: null,
      sourceMode: null,
      clients,
    };
  }

  const [skillMdText, bundledHash] = await Promise.all([
    readFile(join(source.dir, 'SKILL.md'), 'utf8'),
    hashDirectory(source.dir),
  ]);
  const bundledVersion = parseSkillVersion(skillMdText);

  const clients: SkillClientStatus[] = await Promise.all(
    SKILL_SYNC_CLIENTS.map(async (client): Promise<SkillClientStatus> => {
      const targetDir = clientTargetDir(home, client);
      const detected = isClientDetected(home, client);
      const targetPath = displayPath(home, targetDir);
      if (!existsSync(join(targetDir, 'SKILL.md'))) {
        return {
          client,
          detected,
          status: 'not-installed',
          targetPath,
          installedVersion: null,
        };
      }
      const [installedVersion, targetHash] = await Promise.all([
        readInstalledVersion(targetDir),
        hashDirectory(targetDir),
      ]);
      const matches = installedVersion === bundledVersion && targetHash === bundledHash;
      return {
        client,
        detected,
        status: matches ? 'up-to-date' : 'outdated',
        targetPath,
        installedVersion,
      };
    }),
  );

  return {
    status: computeOverallStatus(clients, true),
    skillName: SKILL_NAME,
    bundledVersion,
    bundledHash,
    sourceMode: source.mode,
    clients,
  };
}

async function copyDirectoryFiltered(sourceDir: string, targetDir: string): Promise<void> {
  const relFiles = await collectRelativeFiles(sourceDir);
  await mkdir(targetDir, { recursive: true });
  for (const relPath of relFiles) {
    const dest = join(targetDir, relPath);
    await mkdir(dirname(dest), { recursive: true });
    await copyFile(join(sourceDir, relPath), dest);
  }
}

async function atomicReplaceSkillDir(
  sourceDir: string,
  targetDir: string,
  meta: { readonly name: string; readonly version: string | null; readonly contentHash: string },
): Promise<void> {
  const parentDir = dirname(targetDir);
  await mkdir(parentDir, { recursive: true });
  const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const stagingDir = `${targetDir}.zrjd-tmp-${suffix}`;
  const backupDir = `${targetDir}.zrjd-bak-${suffix}`;
  let movedExisting = false;

  try {
    await copyDirectoryFiltered(sourceDir, stagingDir);
    await writeFile(
      join(stagingDir, SKILL_META_FILENAME),
      `${JSON.stringify({ ...meta, syncedAt: new Date().toISOString() }, null, 2)}\n`,
      'utf8',
    );
    if (existsSync(targetDir)) {
      await rename(targetDir, backupDir);
      movedExisting = true;
    }
    await rename(stagingDir, targetDir);
    if (movedExisting) {
      await rm(backupDir, { recursive: true, force: true });
    }
  } catch (error) {
    if (movedExisting && !existsSync(targetDir) && existsSync(backupDir)) {
      await rename(backupDir, targetDir).catch(() => {});
    }
    await rm(stagingDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

export async function installBundledSkill(options: SkillInstallOptions = {}): Promise<BundledSkillInstallResult> {
  const home = options.home ?? homedir();
  const source = resolveBundledSkillSource(options);
  const before = await inspectBundledSkill(options);
  if (!source || !before.bundledHash) {
    return {
      ...before,
      ok: false,
      syncedClients: [],
      syncedPaths: [],
      error: 'skill-bundle-missing',
    };
  }

  let targets: SkillSyncClient[];
  if (options.clients && options.clients.length > 0) {
    const valid = new Set<SkillSyncClient>();
    for (const c of options.clients) {
      if (SKILL_SYNC_CLIENTS.includes(c)) valid.add(c);
    }
    targets = [...valid];
  } else {
    targets = before.clients
      .filter((entry) => entry.detected || entry.status === 'up-to-date' || entry.status === 'outdated')
      .map((entry) => entry.client);
    if (targets.length === 0) {
      targets = [...SKILL_SYNC_CLIENTS];
    }
  }

  const syncedClients: SkillSyncClient[] = [];
  const syncedPaths: string[] = [];

  try {
    for (const client of targets) {
      const targetDir = clientTargetDir(home, client);
      await atomicReplaceSkillDir(source.dir, targetDir, {
        name: SKILL_NAME,
        version: before.bundledVersion,
        contentHash: before.bundledHash,
      });
      syncedClients.push(client);
      syncedPaths.push(displayPath(home, targetDir));
    }
  } catch (error) {
    const afterFailure = await inspectBundledSkill(options);
    return {
      ...afterFailure,
      ok: false,
      syncedClients,
      syncedPaths,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  const after = await inspectBundledSkill(options);
  return {
    ...after,
    ok: true,
    syncedClients,
    syncedPaths,
  };
}

export async function uninstallBundledSkill(options: SkillInstallOptions = {}): Promise<BundledSkillUninstallResult> {
  const home = options.home ?? homedir();
  const targets = options.clients && options.clients.length > 0
    ? options.clients.filter((c): c is SkillSyncClient => SKILL_SYNC_CLIENTS.includes(c))
    : [...SKILL_SYNC_CLIENTS];

  const removedClients: SkillSyncClient[] = [];
  try {
    for (const client of targets) {
      const targetDir = clientTargetDir(home, client);
      if (existsSync(targetDir)) {
        await rm(targetDir, { recursive: true, force: true });
        removedClients.push(client);
      }
    }
  } catch (error) {
    const afterFailure = await inspectBundledSkill(options);
    return {
      ...afterFailure,
      ok: false,
      removedClients,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  const after = await inspectBundledSkill(options);
  return {
    ...after,
    ok: true,
    removedClients,
  };
}
