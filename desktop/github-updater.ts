import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import {
  accessSync,
  constants as fsConstants,
  createReadStream,
  createWriteStream,
  existsSync,
  writeFileSync,
} from 'node:fs';
import { chmod, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, posix as pathPosix, resolve as resolvePath } from 'node:path';
import type { ProgressInfo, UpdateInfo } from 'electron-updater';
import { fetchLatestReleaseTag } from '../server/plugins/project-release.ts';
import { outboundProxyUrl, proxyDispatcher } from '../server/outbound-proxy.ts';
import { PROJECT_REPOSITORY_URL } from '../shared/project-repository.ts';

export type UpdaterFetcher = (input: string, init?: RequestInit) => Promise<Response>;

export interface ParsedReleaseFile {
  readonly url: string;
  readonly sha512: string;
  readonly size: number;
}

export interface ParsedReleaseAsset {
  readonly version: string;
  readonly releaseDate: string;
  readonly fileName: string;
  readonly sha512: string;
  readonly size: number;
}

export interface MacInstallTargetCheck {
  readonly ok: boolean;
  readonly appBundlePath?: string;
  readonly reason?: string;
}

export interface DetachedSpawnRequest {
  readonly command: string;
  readonly args: readonly string[];
}

export interface GitHubDirectUpdaterOptions {
  readonly currentVersion: string;
  readonly userDataPath: string;
  readonly execPath?: string;
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
  readonly repositoryUrl?: string;
  readonly appImagePath?: string;
  readonly pid?: number;
  readonly fetchTag?: (options?: { timeoutMs?: number }) => Promise<string>;
  readonly fetcher?: UpdaterFetcher;
  readonly extractMacZip?: (zipPath: string, destinationDir: string) => Promise<void>;
  readonly stripMacQuarantine?: (targetPath: string) => Promise<void>;
  readonly canWriteDir?: (dirPath: string) => boolean;
  readonly spawnDetached?: (request: DetachedSpawnRequest) => void;
  readonly quitApp?: () => void;
}

interface ParsedSemver {
  readonly core: readonly [number, number, number];
  readonly prerelease: readonly string[];
}

interface ReadyInstallArtifact {
  readonly version: string;
  readonly platform: NodeJS.Platform;
  readonly versionDir: string;
  readonly assetPath: string;
  readonly stagedAppPath?: string;
}

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/i;
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
const METADATA_TIMEOUT_MS = 15_000;

function stripQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '\'' && last === '\'') || (first === '"' && last === '"')) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

export function parseSemver(version: string): ParsedSemver | null {
  const match = version.trim().match(SEMVER_RE);
  if (!match) return null;
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4]?.split('.') ?? [],
  };
}

export function normalizeSemver(version: string): string {
  const trimmed = version.trim().replace(/^v/i, '');
  if (!parseSemver(trimmed)) {
    throw new Error(`版本号格式无效: ${version}`);
  }
  return trimmed;
}

export function isPrereleaseVersion(version: string): boolean {
  const parsed = parseSemver(version);
  return Boolean(parsed && parsed.prerelease.length > 0);
}

function comparePrerelease(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) {
    return a.length === b.length ? 0 : a.length === 0 ? 1 : -1;
  }
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const ai = a[i];
    const bi = b[i];
    if (ai === undefined || bi === undefined) return ai === bi ? 0 : ai === undefined ? -1 : 1;
    if (ai === bi) continue;
    const an = /^\d+$/.test(ai) ? Number(ai) : null;
    const bn = /^\d+$/.test(bi) ? Number(bi) : null;
    if (an !== null || bn !== null) {
      if (an === null) return 1;
      if (bn === null) return -1;
      return an > bn ? 1 : -1;
    }
    return ai > bi ? 1 : -1;
  }
  return 0;
}

export function compareSemver(candidate: string, current: string): number {
  const next = parseSemver(candidate);
  const prev = parseSemver(current);
  if (!next || !prev) {
    throw new Error(`无法比较版本号: ${candidate} vs ${current}`);
  }
  for (let i = 0; i < 3; i += 1) {
    if (next.core[i] !== prev.core[i]) return next.core[i]! > prev.core[i]! ? 1 : -1;
  }
  return comparePrerelease(next.prerelease, prev.prerelease);
}

export function metadataFileForTarget(platform: NodeJS.Platform, arch: string): string | null {
  if (platform === 'darwin') {
    if (arch === 'arm64') return 'latest-arm64-mac.yml';
    if (arch === 'x64') return 'latest-mac.yml';
    return null;
  }
  if (platform === 'win32') {
    return arch === 'x64' ? 'latest.yml' : null;
  }
  if (platform === 'linux') {
    return arch === 'x64' ? 'latest-x64-linux.yml' : null;
  }
  return null;
}

function assertSafeReleaseFileName(fileName: string): string {
  const trimmed = fileName.trim();
  if (
    !trimmed
    || trimmed.includes('/')
    || trimmed.includes('\\')
    || trimmed.includes('..')
    || trimmed.includes('\0')
  ) {
    throw new Error(`发布清单包含非法文件名: ${fileName}`);
  }
  return trimmed;
}

function assertValidSha512Base64(sha512: string): string {
  const trimmed = sha512.trim();
  const decoded = trimmed ? Buffer.from(trimmed, 'base64') : Buffer.alloc(0);
  if (decoded.length !== 64) {
    throw new Error('发布清单缺少有效的 SHA-512 校验指纹');
  }
  return trimmed;
}

function preferredExtensionForPlatform(platform: NodeJS.Platform): string {
  if (platform === 'darwin') return '.zip';
  if (platform === 'win32') return '.exe';
  if (platform === 'linux') return '.AppImage';
  throw new Error(`当前平台 ${platform} 暂不支持应用内直连更新`);
}

export function parseElectronBuilderUpdateYaml(
  yamlText: string,
  platform: NodeJS.Platform,
): ParsedReleaseAsset {
  const lines = yamlText.replace(/\r\n?/g, '\n').split('\n');
  let version = '';
  let releaseDate = new Date().toISOString();
  let topPath = '';
  let topSha512 = '';
  const files: ParsedReleaseFile[] = [];
  let inFiles = false;
  let currentFile: { url?: string; sha512?: string; size?: number } | null = null;

  const commitFile = () => {
    if (currentFile?.url && currentFile.sha512) {
      files.push({
        url: assertSafeReleaseFileName(currentFile.url),
        sha512: currentFile.sha512,
        size: Number.isFinite(currentFile.size) ? currentFile.size! : 0,
      });
    }
    currentFile = null;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (!rawLine.startsWith(' ') && !rawLine.startsWith('\t')) {
      commitFile();
      inFiles = false;
      const colonIdx = trimmed.indexOf(':');
      if (colonIdx === -1) continue;
      const key = trimmed.slice(0, colonIdx).trim();
      const value = stripQuotes(trimmed.slice(colonIdx + 1));
      if (key === 'version') version = normalizeSemver(value);
      else if (key === 'releaseDate' && value) releaseDate = value;
      else if (key === 'path' && value) topPath = assertSafeReleaseFileName(value);
      else if (key === 'sha512' && value) topSha512 = value;
      else if (key === 'files') inFiles = true;
      continue;
    }

    if (!inFiles) continue;
    if (trimmed.startsWith('- ')) {
      commitFile();
      currentFile = {};
      const rest = trimmed.slice(2).trim();
      const colonIdx = rest.indexOf(':');
      if (colonIdx !== -1) {
        const key = rest.slice(0, colonIdx).trim();
        const value = stripQuotes(rest.slice(colonIdx + 1));
        if (key === 'url') currentFile.url = value;
        else if (key === 'sha512') currentFile.sha512 = value;
        else if (key === 'size') currentFile.size = Number(value);
      }
      continue;
    }
    if (currentFile) {
      const colonIdx = trimmed.indexOf(':');
      if (colonIdx !== -1) {
        const key = trimmed.slice(0, colonIdx).trim();
        const value = stripQuotes(trimmed.slice(colonIdx + 1));
        if (key === 'url') currentFile.url = value;
        else if (key === 'sha512') currentFile.sha512 = value;
        else if (key === 'size') currentFile.size = Number(value);
      }
    }
  }
  commitFile();

  if (!version) {
    throw new Error('发布清单缺少有效的 version 字段');
  }

  const ext = preferredExtensionForPlatform(platform).toLowerCase();
  const matchedFile = files.find((entry) => entry.url.toLowerCase().endsWith(ext));
  if (matchedFile) {
    return {
      version,
      releaseDate,
      fileName: matchedFile.url,
      sha512: assertValidSha512Base64(matchedFile.sha512),
      size: matchedFile.size,
    };
  }
  if (topPath && topSha512 && topPath.toLowerCase().endsWith(ext)) {
    return {
      version,
      releaseDate,
      fileName: topPath,
      sha512: assertValidSha512Base64(topSha512),
      size: 0,
    };
  }
  throw new Error(`发布清单中未找到适用于当前系统的更新包 (${ext})`);
}

export function releaseAssetUrl(repositoryUrl: string, tag: string, fileName: string): string {
  const cleanRepo = repositoryUrl.replace(/\/+$/, '');
  return `${cleanRepo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(fileName)}`;
}

export function resolveMacAppBundlePath(execPath: string): string | null {
  const normalized = execPath.replaceAll('\\', '/').trim();
  const marker = '.app/Contents/';
  const idx = normalized.toLowerCase().indexOf(marker.toLowerCase());
  if (idx === -1) return null;
  const bundlePath = normalized.slice(0, idx + '.app'.length);
  return bundlePath || null;
}

function defaultCanWriteDir(dirPath: string): boolean {
  try {
    accessSync(dirPath, fsConstants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export function validateMacInstallTarget(
  appBundlePath: string | null,
  canWriteDir: (dirPath: string) => boolean = defaultCanWriteDir,
): MacInstallTargetCheck {
  if (!appBundlePath) {
    return {
      ok: false,
      reason: '无法识别当前 macOS 应用目录；请先将左人剪刀拖入“应用程序”文件夹后重试。',
    };
  }
  if (appBundlePath.startsWith('/Volumes/')) {
    return {
      ok: false,
      reason: '当前正在磁盘镜像（DMG）中直接运行；请先将软件拖入“应用程序”后再使用应用内更新。',
    };
  }
  if (appBundlePath.includes('/AppTranslocation/')) {
    return {
      ok: false,
      reason: 'macOS 正在随机隔离路径中运行软件；请先打开“应用程序”并双击启动左人剪刀一次，之后即可应用内更新。',
    };
  }
  const parentDir = appBundlePath.startsWith('/')
    ? pathPosix.dirname(appBundlePath)
    : dirname(appBundlePath);
  if (!canWriteDir(parentDir)) {
    return {
      ok: false,
      reason: '当前“应用程序”目录缺少写入权限；请点击“查看发布页”手动下载，或将软件移至可写目录。',
    };
  }
  return { ok: true, appBundlePath };
}

export function buildMacSwapScript(): string {
  return [
    '#!/bin/sh',
    'set -u',
    'OLD_PID="$1"',
    'TARGET_APP="$2"',
    'STAGED_APP="$3"',
    'BACKUP_APP="$4"',
    'LOG_FILE="$5"',
    'exec >"$LOG_FILE" 2>&1',
    'i=0',
    'while kill -0 "$OLD_PID" 2>/dev/null; do',
    '  i=$((i + 1))',
    '  if [ "$i" -ge 150 ]; then',
    '    echo "Timed out waiting for process $OLD_PID to exit"',
    '    exit 1',
    '  fi',
    '  sleep 0.2',
    'done',
    'if [ ! -d "$STAGED_APP" ]; then',
    '  echo "Missing staged app bundle: $STAGED_APP"',
    '  exit 1',
    'fi',
    'rm -rf "$BACKUP_APP"',
    'if [ -e "$TARGET_APP" ]; then',
    '  if ! mv "$TARGET_APP" "$BACKUP_APP"; then',
    '    echo "Failed to move existing app bundle to backup"',
    '    exit 1',
    '  fi',
    'fi',
    'if ! mv "$STAGED_APP" "$TARGET_APP" 2>/dev/null; then',
    '  rm -rf "$TARGET_APP"',
    '  if ! /usr/bin/ditto "$STAGED_APP" "$TARGET_APP"; then',
    '    rm -rf "$TARGET_APP"',
    '    if [ -e "$BACKUP_APP" ]; then mv "$BACKUP_APP" "$TARGET_APP"; fi',
    '    echo "Failed to swap staged app bundle into target path"',
    '    exit 1',
    '  fi',
    'fi',
    '/usr/bin/xattr -dr com.apple.quarantine "$TARGET_APP" 2>/dev/null || true',
    '/usr/bin/open -n "$TARGET_APP" || true',
    'rm -rf "$BACKUP_APP" "$STAGED_APP"',
    'exit 0',
    '',
  ].join('\n');
}

export function buildWindowsUpdateScript(): string {
  return [
    'param(',
    '  [int]$OldPid,',
    '  [string]$InstallerPath,',
    '  [string]$InstallDir,',
    '  [string]$ExePath,',
    '  [string]$LogPath',
    ')',
    '$ErrorActionPreference = "Continue"',
    'for ($i = 0; $i -lt 150; $i++) {',
    '  if (-not (Get-Process -Id $OldPid -ErrorAction SilentlyContinue)) { break }',
    '  Start-Sleep -Milliseconds 200',
    '}',
    'Start-Sleep -Milliseconds 300',
    '$psi = New-Object System.Diagnostics.ProcessStartInfo',
    '$psi.FileName = $InstallerPath',
    '$psi.Arguments = "/S /D=$InstallDir"',
    '$psi.UseShellExecute = $true',
    '$proc = [System.Diagnostics.Process]::Start($psi)',
    'if ($null -eq $proc) {',
    '  "Failed to launch silent installer" | Out-File -FilePath $LogPath -Encoding utf8',
    '  Start-Process -FilePath $InstallerPath',
    '  exit 1',
    '}',
    '$proc.WaitForExit()',
    'if ($proc.ExitCode -eq 0 -and (Test-Path -LiteralPath $ExePath)) {',
    '  Start-Process -FilePath $ExePath',
    '  exit 0',
    '}',
    '"Silent upgrade exited with code $($proc.ExitCode); launching interactive installer" | Out-File -FilePath $LogPath -Encoding utf8',
    'Start-Process -FilePath $InstallerPath',
    'exit $proc.ExitCode',
    '',
  ].join('\r\n');
}

export function buildLinuxSwapScript(): string {
  return [
    '#!/bin/sh',
    'set -u',
    'OLD_PID="$1"',
    'TARGET_APP="$2"',
    'STAGED_APP="$3"',
    'BACKUP_APP="$4"',
    'LOG_FILE="$5"',
    'exec >"$LOG_FILE" 2>&1',
    'i=0',
    'while kill -0 "$OLD_PID" 2>/dev/null; do',
    '  i=$((i + 1))',
    '  if [ "$i" -ge 150 ]; then',
    '    echo "Timed out waiting for process $OLD_PID to exit"',
    '    exit 1',
    '  fi',
    '  sleep 0.2',
    'done',
    'if [ ! -f "$STAGED_APP" ]; then',
    '  echo "Missing staged AppImage: $STAGED_APP"',
    '  exit 1',
    'fi',
    'rm -f "$BACKUP_APP"',
    'if [ -e "$TARGET_APP" ]; then',
    '  if ! mv "$TARGET_APP" "$BACKUP_APP"; then',
    '    echo "Failed to move current AppImage to backup"',
    '    exit 1',
    '  fi',
    'fi',
    'if ! (mv "$STAGED_APP" "$TARGET_APP" 2>/dev/null || cp -f "$STAGED_APP" "$TARGET_APP"); then',
    '  rm -f "$TARGET_APP"',
    '  if [ -e "$BACKUP_APP" ]; then mv "$BACKUP_APP" "$TARGET_APP"; fi',
    '  echo "Failed to install new AppImage"',
    '  exit 1',
    'fi',
    'chmod 0755 "$TARGET_APP"',
    'nohup "$TARGET_APP" >/dev/null 2>&1 &',
    'rm -f "$BACKUP_APP" "$STAGED_APP"',
    'exit 0',
    '',
  ].join('\n');
}

async function resolveDefaultFetcher(): Promise<UpdaterFetcher> {
  const proxy = outboundProxyUrl();
  if (proxy) {
    const dispatcher = proxyDispatcher();
    return (url, init) => globalThis.fetch(url, {
      ...init,
      ...(dispatcher ? { dispatcher } : {}),
    } as RequestInit);
  }
  if (process.versions.electron) {
    try {
      const electron = await import('electron');
      const netFetch = electron.net?.fetch;
      if (typeof netFetch === 'function') {
        return (url, init) => netFetch(url, init);
      }
    } catch {
      // Fall back to global fetch outside Electron runtime.
    }
  }
  return (url, init) => globalThis.fetch(url, init);
}

async function runExecFile(command: string, args: readonly string[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, [...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      if (stderr.length < 1500) stderr += chunk;
    });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with code ${code ?? 'unknown'}: ${stderr.trim()}`));
    });
  });
}

async function hashFileSha512(filePath: string): Promise<{ sha512: string; size: number }> {
  const info = await stat(filePath);
  const hash = createHash('sha512');
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.once('error', reject);
    stream.once('end', resolve);
  });
  return { sha512: hash.digest('base64'), size: info.size };
}

async function findExtractedMacAppBundle(extractDir: string): Promise<string> {
  const entries = await readdir(extractDir, { withFileTypes: true });
  const appDirs = entries
    .filter((entry) => entry.isDirectory() && entry.name.endsWith('.app'))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const preferredName of ['ZuorenJiandao.app']) {
    const match = appDirs.find((entry) => entry.name === preferredName);
    if (match) {
      const candidate = join(extractDir, match.name);
      if (existsSync(join(candidate, 'Contents', 'MacOS'))) return candidate;
    }
  }
  for (const entry of appDirs) {
    const candidate = join(extractDir, entry.name);
    if (existsSync(join(candidate, 'Contents', 'MacOS'))) return candidate;
  }
  throw new Error('解压后的 macOS 更新包中未找到有效的应用包 (.app)');
}

function defaultSpawnDetached(request: DetachedSpawnRequest): void {
  const child = spawn(request.command, [...request.args], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
}

function windowsPowerShellPath(): string {
  const root = process.env.SystemRoot?.trim();
  if (root) {
    const builtIn = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    if (existsSync(builtIn)) return builtIn;
  }
  return 'powershell.exe';
}

export class GitHubDirectUpdater extends EventEmitter {
  autoDownload = false;
  autoInstallOnAppQuit = false;
  allowDowngrade = false;
  allowPrerelease = false;

  private readonly options: GitHubDirectUpdaterOptions;
  private readonly platform: NodeJS.Platform;
  private readonly arch: string;
  private readonly repositoryUrl: string;
  private pendingAsset: (ParsedReleaseAsset & { readonly tag: string }) | null = null;
  private readyArtifact: ReadyInstallArtifact | null = null;

  constructor(options: GitHubDirectUpdaterOptions) {
    super();
    this.options = options;
    this.platform = options.platform ?? process.platform;
    this.arch = options.arch ?? process.arch;
    this.repositoryUrl = (options.repositoryUrl ?? PROJECT_REPOSITORY_URL).replace(/\/+$/, '');
  }

  private async fetchResponse(url: string, timeoutMs: number): Promise<Response> {
    const fetcher = this.options.fetcher ?? (await resolveDefaultFetcher());
    const response = await fetcher(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`下载更新元数据失败 (HTTP ${response.status})`);
    }
    return response;
  }

  private toUpdateInfo(asset: ParsedReleaseAsset): UpdateInfo {
    return {
      version: asset.version,
      releaseDate: asset.releaseDate,
      path: asset.fileName,
      sha512: asset.sha512,
      files: [{
        url: asset.fileName,
        sha512: asset.sha512,
        size: asset.size,
      }],
    };
  }

  async checkForUpdates(): Promise<unknown> {
    this.emit('checking-for-update');
    try {
      const metadataFile = metadataFileForTarget(this.platform, this.arch);
      if (!metadataFile) {
        throw new Error(`当前系统 (${this.platform}/${this.arch}) 暂不支持应用内直连更新`);
      }

      const fetchTag = this.options.fetchTag ?? ((opts) => fetchLatestReleaseTag(opts));
      const tag = await fetchTag({ timeoutMs: METADATA_TIMEOUT_MS });
      if (!this.allowPrerelease && isPrereleaseVersion(tag)) {
        const currentInfo: UpdateInfo = {
          version: normalizeSemver(this.options.currentVersion),
          releaseDate: new Date().toISOString(),
          path: '',
          sha512: '',
          files: [],
        };
        this.pendingAsset = null;
        this.emit('update-not-available', currentInfo);
        return { isUpdateAvailable: false, updateInfo: currentInfo, versionInfo: currentInfo };
      }

      const yamlUrl = releaseAssetUrl(this.repositoryUrl, tag, metadataFile);
      const response = await this.fetchResponse(yamlUrl, METADATA_TIMEOUT_MS);
      const yamlText = await response.text();
      const asset = parseElectronBuilderUpdateYaml(yamlText, this.platform);
      if (compareSemver(asset.version, tag) !== 0) {
        throw new Error(`发布清单版本 (${asset.version}) 与标签 (${tag}) 不一致`);
      }

      const updateAvailable = compareSemver(asset.version, this.options.currentVersion) > 0;
      const info = this.toUpdateInfo(asset);
      if (updateAvailable) {
        this.pendingAsset = { ...asset, tag };
        this.emit('update-available', info);
      } else {
        this.pendingAsset = null;
        this.emit('update-not-available', info);
      }
      return { isUpdateAvailable: updateAvailable, updateInfo: info, versionInfo: info };
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      this.emit('error', error);
      throw error;
    }
  }

  private async cleanupOlderPendingVersions(keepVersion: string): Promise<void> {
    const updatesRoot = join(this.options.userDataPath, 'pending-updates');
    if (!existsSync(updatesRoot)) return;
    const entries = await readdir(updatesRoot, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.name === keepVersion) continue;
      await rm(join(updatesRoot, entry.name), { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private emitProgress(percent: number, transferred: number, total: number): void {
    const progress: ProgressInfo = {
      percent: Math.min(100, Math.max(0, percent)),
      delta: 0,
      transferred,
      total: Math.max(total, transferred, 1),
      bytesPerSecond: 0,
    };
    this.emit('download-progress', progress);
  }

  private async downloadVerifiedAsset(
    asset: ParsedReleaseAsset & { readonly tag: string },
    assetPath: string,
    progressCeiling: number,
  ): Promise<void> {
    if (existsSync(assetPath)) {
      const existing = await hashFileSha512(assetPath).catch(() => null);
      if (existing && existing.sha512 === asset.sha512 && (!asset.size || existing.size === asset.size)) {
        this.emitProgress(progressCeiling, existing.size, existing.size);
        return;
      }
      await rm(assetPath, { force: true }).catch(() => undefined);
    }

    const partPath = `${assetPath}.part`;
    await rm(partPath, { force: true }).catch(() => undefined);

    const downloadUrl = releaseAssetUrl(this.repositoryUrl, asset.tag, asset.fileName);
    const fetcher = this.options.fetcher ?? (await resolveDefaultFetcher());
    const response = await fetcher(downloadUrl, {
      redirect: 'follow',
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`下载更新包失败 (HTTP ${response.status})，可检查代理或稍后重试`);
    }

    const headerLen = Number(response.headers.get('content-length') ?? 0);
    const expectedTotal = asset.size > 0 ? asset.size : (Number.isFinite(headerLen) && headerLen > 0 ? headerLen : 0);
    const hash = createHash('sha512');
    let transferred = 0;
    let lastEmitAt = 0;
    let lastPercent = -1;

    const report = (force = false) => {
      const rawPct = expectedTotal > 0 ? (transferred / expectedTotal) * progressCeiling : 0;
      const pct = Math.min(progressCeiling, Math.max(0, rawPct));
      const now = Date.now();
      if (force || pct - lastPercent >= 1 || now - lastEmitAt >= 150) {
        lastEmitAt = now;
        lastPercent = pct;
        this.emitProgress(pct, transferred, expectedTotal || transferred || 1);
      }
    };

    const fileStream = createWriteStream(partPath);
    try {
      if (response.body) {
        const reader = response.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
          hash.update(buf);
          transferred += buf.byteLength;
          await new Promise<void>((resolve, reject) => {
            const canContinue = fileStream.write(buf, (err) => {
              if (err) reject(err);
            });
            if (canContinue) resolve();
            else fileStream.once('drain', resolve);
          });
          report();
        }
      } else {
        const buf = Buffer.from(await response.arrayBuffer());
        hash.update(buf);
        transferred = buf.byteLength;
        await new Promise<void>((resolve, reject) => {
          fileStream.write(buf, (err) => {
            if (err) reject(err);
            else resolve();
          });
        });
      }
      await new Promise<void>((resolve, reject) => {
        fileStream.end((err?: Error | null) => {
          if (err) reject(err);
          else resolve();
        });
      });

      const actualSha512 = hash.digest('base64');
      if (asset.size > 0 && transferred !== asset.size) {
        throw new Error(`更新包大小校验不一致（预期 ${asset.size} 字节，实际 ${transferred} 字节）`);
      }
      if (actualSha512 !== asset.sha512) {
        throw new Error('更新包安全指纹（SHA-512）校验失败，文件可能已损坏，请重试');
      }
      report(true);
      await rename(partPath, assetPath);
    } catch (error) {
      fileStream.destroy();
      await rm(partPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  async downloadUpdate(): Promise<string[]> {
    if (!this.pendingAsset) {
      const error = new Error('当前没有可下载的更新版本，请先检查更新');
      this.emit('error', error);
      throw error;
    }

    const asset = this.pendingAsset;
    const versionDir = join(this.options.userDataPath, 'pending-updates', asset.version);
    const assetPath = join(versionDir, asset.fileName);

    try {
      await mkdir(versionDir, { recursive: true });
      await this.cleanupOlderPendingVersions(asset.version);

      const ceiling = this.platform === 'darwin' ? 92 : 99;
      await this.downloadVerifiedAsset(asset, assetPath, ceiling);

      let stagedAppPath: string | undefined;
      if (this.platform === 'darwin') {
        const extractDir = join(versionDir, 'extracted');
        await rm(extractDir, { recursive: true, force: true });
        await mkdir(extractDir, { recursive: true });
        const extractor = this.options.extractMacZip
          ?? ((zipPath, destDir) => runExecFile('/usr/bin/ditto', ['-x', '-k', zipPath, destDir]));
        await extractor(assetPath, extractDir);
        stagedAppPath = await findExtractedMacAppBundle(extractDir);
        const stripQuarantine = this.options.stripMacQuarantine
          ?? ((targetPath) => runExecFile('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', targetPath]).catch(() => undefined));
        await stripQuarantine(stagedAppPath);
      } else if (this.platform === 'linux') {
        await chmod(assetPath, 0o755);
      }

      this.readyArtifact = {
        version: asset.version,
        platform: this.platform,
        versionDir,
        assetPath,
        stagedAppPath,
      };
      this.emitProgress(100, asset.size || 1, asset.size || 1);
      this.emit('update-downloaded', this.toUpdateInfo(asset));
      return [stagedAppPath ?? assetPath];
    } catch (err) {
      this.readyArtifact = null;
      const error = err instanceof Error ? err : new Error(String(err));
      this.emit('error', error);
      throw error;
    }
  }

  quitAndInstall(): void {
    try {
      const artifact = this.readyArtifact;
      if (!artifact || !existsSync(artifact.assetPath)) {
        throw new Error('更新文件已失效，请重新下载更新');
      }

      const spawnDetached = this.options.spawnDetached ?? defaultSpawnDetached;
      const quitApp = this.options.quitApp;
      if (!quitApp) {
        throw new Error('缺少应用退出控制回调');
      }
      const oldPid = String(this.options.pid ?? process.pid);
      const canWriteDir = this.options.canWriteDir ?? defaultCanWriteDir;
      const logFile = join(artifact.versionDir, 'apply-update.log');

      if (artifact.platform === 'darwin') {
        const execPath = this.options.execPath ?? process.execPath;
        const target = validateMacInstallTarget(resolveMacAppBundlePath(execPath), canWriteDir);
        if (!target.ok || !target.appBundlePath) {
          throw new Error(target.reason ?? 'macOS 安装目录校验失败');
        }
        if (!artifact.stagedAppPath || !existsSync(artifact.stagedAppPath)) {
          throw new Error('已解压的新版应用不存在，请重新下载');
        }
        const scriptPath = join(artifact.versionDir, 'apply-mac-update.sh');
        const backupApp = `${target.appBundlePath}.backup-${Date.now()}`;
        writeFileSync(scriptPath, buildMacSwapScript(), { mode: 0o755, encoding: 'utf8' });
        spawnDetached({
          command: '/bin/sh',
          args: [scriptPath, oldPid, target.appBundlePath, artifact.stagedAppPath, backupApp, logFile],
        });
        quitApp();
        return;
      }

      if (artifact.platform === 'win32') {
        const exePath = resolvePath(this.options.execPath ?? process.execPath);
        const installDir = dirname(exePath);
        const scriptPath = join(artifact.versionDir, 'apply-win-update.ps1');
        writeFileSync(scriptPath, buildWindowsUpdateScript(), { encoding: 'utf8' });
        spawnDetached({
          command: windowsPowerShellPath(),
          args: [
            '-NoProfile',
            '-ExecutionPolicy',
            'Bypass',
            '-WindowStyle',
            'Hidden',
            '-File',
            scriptPath,
            '-OldPid',
            oldPid,
            '-InstallerPath',
            artifact.assetPath,
            '-InstallDir',
            installDir,
            '-ExePath',
            exePath,
            '-LogPath',
            logFile,
          ],
        });
        quitApp();
        return;
      }

      if (artifact.platform === 'linux') {
        const appImagePath = this.options.appImagePath ?? process.env.APPIMAGE ?? '';
        if (!appImagePath) {
          throw new Error('未检测到当前 AppImage 路径，请点击“查看发布页”手动替换更新。');
        }
        if (!canWriteDir(dirname(appImagePath))) {
          throw new Error('当前 AppImage 所在目录缺少写入权限，无法原地替换更新。');
        }
        const scriptPath = join(artifact.versionDir, 'apply-linux-update.sh');
        const backupPath = `${appImagePath}.backup-${Date.now()}`;
        writeFileSync(scriptPath, buildLinuxSwapScript(), { mode: 0o755, encoding: 'utf8' });
        spawnDetached({
          command: '/bin/sh',
          args: [scriptPath, oldPid, appImagePath, artifact.assetPath, backupPath, logFile],
        });
        quitApp();
        return;
      }

      throw new Error(`当前平台 ${artifact.platform} 不支持应用内重启安装`);
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      this.emit('error', error);
      throw error;
    }
  }
}
