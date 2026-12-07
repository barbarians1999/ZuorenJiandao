import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, lstat, mkdir, readFile, rename, symlink, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type ZrjdCliStatus = 'installed' | 'outdated' | 'not-installed' | 'unavailable';

export interface CliRuntimeInfo {
  readonly mode: 'packaged' | 'dev';
  readonly scriptPath: string;
  readonly appExecPath: string;
}

export interface ZrjdCliInspectResult {
  readonly status: ZrjdCliStatus;
  readonly command: 'zrjd';
  readonly binDir: string;
  readonly commandPath: string;
  readonly scriptPath: string | null;
  readonly inPath: boolean;
  readonly runtimeMode: 'packaged' | 'dev' | null;
}

export interface ZrjdCliInstallResult {
  readonly ok: boolean;
  readonly status: ZrjdCliStatus;
  readonly command: 'zrjd';
  readonly binDir: string;
  readonly commandPath: string;
  readonly scriptPath: string | null;
  readonly inPath: boolean;
  readonly pathUpdated: boolean;
  readonly runtimeMode: 'packaged' | 'dev' | null;
  readonly error?: string;
}

export interface CliInstallOptions {
  readonly home?: string;
  readonly platform?: NodeJS.Platform;
  readonly resourcesPath?: string;
  readonly execPath?: string;
  readonly repoRoot?: string;
  readonly pathEnv?: string;
  readonly pathUpdater?: (binDir: string, action: 'add' | 'remove') => Promise<{ updated: boolean; inPath: boolean }>;
  readonly pathInspector?: (binDir: string) => Promise<boolean>;
}

const PATH_BLOCK_START = '# >>> ZuorenJiandao CLI (zrjd) >>>';
const PATH_BLOCK_END = '# <<< ZuorenJiandao CLI (zrjd) <<<';

function defaultRepoRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
}

export function resolveCliRuntime(options: Pick<CliInstallOptions, 'resourcesPath' | 'execPath' | 'repoRoot'> = {}): CliRuntimeInfo | null {
  const resourcesPath = options.resourcesPath ?? (process as { resourcesPath?: string }).resourcesPath;
  const execPath = options.execPath ?? process.execPath;
  if (resourcesPath) {
    const packagedCli = join(resourcesPath, 'cli', 'zrjd-cli.mjs');
    if (existsSync(packagedCli)) {
      return {
        mode: 'packaged',
        scriptPath: packagedCli,
        appExecPath: execPath,
      };
    }
  }

  const repoRoot = options.repoRoot ?? defaultRepoRoot();
  const devCli = join(repoRoot, 'desktop-dist', 'zrjd-cli.mjs');
  if (existsSync(devCli)) {
    return {
      mode: 'dev',
      scriptPath: devCli,
      appExecPath: execPath,
    };
  }
  return null;
}

function escapeShellSingleQuote(value: string): string {
  return value.replace(/'/g, "'\\''");
}

function escapeBatchValue(value: string): string {
  return value.replace(/"/g, '').replace(/%/g, '%%');
}

export function buildWindowsCmdShim(runtime: { readonly scriptPath: string; readonly appExecPath: string }): string {
  const safeScript = escapeBatchValue(runtime.scriptPath);
  const safeExec = escapeBatchValue(runtime.appExecPath);
  return [
    '@echo off',
    'setlocal',
    'where node >nul 2>nul',
    'if %errorlevel%==0 (',
    `  node "${safeScript}" %*`,
    '  exit /b %errorlevel%',
    ')',
    'set "ELECTRON_RUN_AS_NODE=1"',
    `"${safeExec}" "${safeScript}" %*`,
    'exit /b %errorlevel%',
    '',
  ].join('\r\n');
}

export function buildPosixShim(runtime: { readonly scriptPath: string; readonly appExecPath: string }): string {
  const safeScript = escapeShellSingleQuote(runtime.scriptPath);
  const safeExec = escapeShellSingleQuote(runtime.appExecPath);
  return [
    '#!/bin/sh',
    'if command -v node >/dev/null 2>&1; then',
    `  exec node '${safeScript}' "$@"`,
    'fi',
    'export ELECTRON_RUN_AS_NODE=1',
    `exec '${safeExec}' '${safeScript}' "$@"`,
    '',
  ].join('\n');
}

function normalizeWinPathEntry(entry: string): string {
  return entry.trim().replace(/^"+|"+$/g, '').replace(/[\\/]+$/, '').toLowerCase();
}

function pathContainsEntry(rawPath: string | undefined, targetDir: string, platform: NodeJS.Platform): boolean {
  if (!rawPath) return false;
  const sep = platform === 'win32' ? ';' : ':';
  const normalizedTarget = platform === 'win32'
    ? normalizeWinPathEntry(targetDir)
    : targetDir.trim().replace(/\/+$/, '');
  return rawPath
    .split(sep)
    .map((part) => (platform === 'win32' ? normalizeWinPathEntry(part) : part.trim().replace(/\/+$/, '')))
    .filter(Boolean)
    .includes(normalizedTarget);
}

async function writeAtomic(filePath: string, content: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  await writeFile(tmp, content, 'utf8');
  await rename(tmp, filePath);
}

function runPowerShell(command: string, env: NodeJS.ProcessEnv): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolvePromise) => {
    const tryBin = (bins: string[]) => {
      const bin = bins[0];
      if (!bin) {
        resolvePromise({ code: null, stdout: '', stderr: 'PowerShell not found' });
        return;
      }
      const child = spawn(bin, ['-NoProfile', '-NonInteractive', '-Command', command], {
        env,
        windowsHide: true,
      });
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => child.kill('SIGKILL'), 15_000);
      child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8'); });
      child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });
      child.on('error', () => {
        clearTimeout(timer);
        tryBin(bins.slice(1));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolvePromise({ code, stdout, stderr });
      });
    };
    tryBin(['pwsh.exe', 'powershell.exe']);
  });
}

async function defaultInspectUserPath(
  binDir: string,
  home: string,
  platform: NodeJS.Platform,
  pathEnv?: string,
): Promise<boolean> {
  if (pathContainsEntry(pathEnv ?? process.env.PATH, binDir, platform)) {
    return true;
  }
  if (platform === 'win32') {
    const res = await runPowerShell(
      "[Environment]::GetEnvironmentVariable('Path', 'User')",
      process.env,
    );
    if (res.code === 0 && pathContainsEntry(res.stdout.trim(), binDir, 'win32')) {
      return true;
    }
    return false;
  }
  const rcFiles = [join(home, '.zshrc'), join(home, '.bashrc')];
  for (const rc of rcFiles) {
    try {
      const text = await readFile(rc, 'utf8');
      if (text.includes(PATH_BLOCK_START) || text.includes(binDir)) return true;
    } catch {
      // ignore missing rc
    }
  }
  return false;
}

async function updateWindowsUserPath(binDir: string, action: 'add' | 'remove'): Promise<{ updated: boolean; inPath: boolean }> {
  const script = action === 'add'
    ? "$target=$env:ZRJD_BIN_DIR; $cur=[Environment]::GetEnvironmentVariable('Path','User'); $parts=@(); if($cur){$parts=$cur -split ';'|Where-Object{$_.Trim() -ne ''}}; $norm=$target.TrimEnd('\\/').ToLowerInvariant(); $has=$false; foreach($p in $parts){if($p.Trim().Trim('\"').TrimEnd('\\/').ToLowerInvariant() -eq $norm){$has=$true}}; if(-not $has){$next=($parts+@($target)) -join ';'; [Environment]::SetEnvironmentVariable('Path',$next,'User'); Write-Output 'UPDATED'} else {Write-Output 'UNCHANGED'}"
    : "$target=$env:ZRJD_BIN_DIR; $cur=[Environment]::GetEnvironmentVariable('Path','User'); $parts=@(); if($cur){$parts=$cur -split ';'|Where-Object{$_.Trim() -ne ''}}; $norm=$target.TrimEnd('\\/').ToLowerInvariant(); $kept=@(); $removed=$false; foreach($p in $parts){if($p.Trim().Trim('\"').TrimEnd('\\/').ToLowerInvariant() -eq $norm){$removed=$true} else {$kept+=$p}}; if($removed){[Environment]::SetEnvironmentVariable('Path',($kept -join ';'),'User'); Write-Output 'UPDATED'} else {Write-Output 'UNCHANGED'}";

  const res = await runPowerShell(script, { ...process.env, ZRJD_BIN_DIR: binDir });
  if (res.code !== 0) {
    throw new Error(res.stderr.trim() || `PowerShell exited with code ${res.code}`);
  }
  const updated = res.stdout.includes('UPDATED');
  return { updated, inPath: action === 'add' };
}

async function updatePosixShellProfiles(home: string, binDir: string, action: 'add' | 'remove'): Promise<{ updated: boolean; inPath: boolean }> {
  const targets = [join(home, '.zshrc'), join(home, '.bashrc')];
  const block = `${PATH_BLOCK_START}\nexport PATH="${binDir}:$PATH"\n${PATH_BLOCK_END}\n`;
  let anyUpdated = false;

  for (const rc of targets) {
    let text = '';
    let exists = true;
    try {
      text = await readFile(rc, 'utf8');
    } catch {
      exists = false;
    }

    const blockRe = new RegExp(`\\n?${escapeRegExp(PATH_BLOCK_START)}[\\s\\S]*?${escapeRegExp(PATH_BLOCK_END)}\\n?`, 'g');
    if (action === 'add') {
      // Write to .zshrc if neither exists, or to any existing rc file.
      if (!exists && rc !== join(home, '.zshrc')) continue;
      if (text.includes(block.trim())) continue;
      const cleaned = text.replace(blockRe, '\n').replace(/\n+$/, '');
      const next = cleaned ? `${cleaned}\n\n${block}` : block;
      await writeAtomic(rc, next);
      anyUpdated = true;
    } else if (exists && blockRe.test(text)) {
      const next = text.replace(blockRe, '\n').replace(/^\n+/, '').replace(/\n{3,}/g, '\n\n');
      await writeAtomic(rc, next);
      anyUpdated = true;
    }
  }

  const localBinDir = join(home, '.local', 'bin');
  const symlinkPath = join(localBinDir, 'zrjd');
  const posixShimPath = join(binDir, 'zrjd');
  if (action === 'add' && existsSync(localBinDir)) {
    try {
      const existingStat = await lstat(symlinkPath).catch(() => null);
      if (!existingStat || existingStat.isSymbolicLink()) {
        if (existingStat) await unlink(symlinkPath);
        await symlink(posixShimPath, symlinkPath);
      }
    } catch {
      // Optional convenience symlink only
    }
  } else if (action === 'remove') {
    const existingStat = await lstat(symlinkPath).catch(() => null);
    if (existingStat?.isSymbolicLink()) {
      await unlink(symlinkPath).catch(() => {});
    }
  }

  return { updated: anyUpdated, inPath: action === 'add' };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function inspectZrjdCli(options: CliInstallOptions = {}): Promise<ZrjdCliInspectResult> {
  const home = options.home ?? homedir();
  const platform = options.platform ?? process.platform;
  const binDir = join(home, '.openchatcut', 'bin');
  const cmdShimPath = join(binDir, 'zrjd.cmd');
  const posixShimPath = join(binDir, 'zrjd');
  const commandPath = platform === 'win32' ? cmdShimPath : posixShimPath;
  const runtime = resolveCliRuntime(options);

  const inPath = options.pathInspector
    ? await options.pathInspector(binDir)
    : await defaultInspectUserPath(binDir, home, platform, options.pathEnv);

  if (!runtime) {
    return {
      status: 'unavailable',
      command: 'zrjd',
      binDir,
      commandPath,
      scriptPath: null,
      inPath,
      runtimeMode: null,
    };
  }

  let shimText: string | null = null;
  try {
    shimText = await readFile(commandPath, 'utf8');
  } catch {
    shimText = null;
  }

  if (shimText === null) {
    return {
      status: 'not-installed',
      command: 'zrjd',
      binDir,
      commandPath,
      scriptPath: runtime.scriptPath,
      inPath,
      runtimeMode: runtime.mode,
    };
  }

  const expected = platform === 'win32' ? buildWindowsCmdShim(runtime) : buildPosixShim(runtime);
  const upToDate = shimText.replace(/\r\n/g, '\n') === expected.replace(/\r\n/g, '\n') && inPath;

  return {
    status: upToDate ? 'installed' : 'outdated',
    command: 'zrjd',
    binDir,
    commandPath,
    scriptPath: runtime.scriptPath,
    inPath,
    runtimeMode: runtime.mode,
  };
}

export async function installZrjdCli(options: CliInstallOptions = {}): Promise<ZrjdCliInstallResult> {
  const home = options.home ?? homedir();
  const platform = options.platform ?? process.platform;
  const binDir = join(home, '.openchatcut', 'bin');
  const cmdShimPath = join(binDir, 'zrjd.cmd');
  const posixShimPath = join(binDir, 'zrjd');
  const commandPath = platform === 'win32' ? cmdShimPath : posixShimPath;
  const runtime = resolveCliRuntime(options);

  if (!runtime) {
    return {
      ok: false,
      status: 'unavailable',
      command: 'zrjd',
      binDir,
      commandPath,
      scriptPath: null,
      inPath: false,
      pathUpdated: false,
      runtimeMode: null,
      error: 'cli-bundle-missing',
    };
  }

  await mkdir(binDir, { recursive: true });
  await writeAtomic(cmdShimPath, buildWindowsCmdShim(runtime));
  await writeAtomic(posixShimPath, buildPosixShim(runtime));
  if (platform !== 'win32') {
    await chmod(posixShimPath, 0o755);
  }

  let pathUpdated = false;
  let inPath = false;
  try {
    const res = options.pathUpdater
      ? await options.pathUpdater(binDir, 'add')
      : platform === 'win32'
        ? await updateWindowsUserPath(binDir, 'add')
        : await updatePosixShellProfiles(home, binDir, 'add');
    pathUpdated = res.updated;
    inPath = res.inPath;
  } catch (error) {
    return {
      ok: false,
      status: 'outdated',
      command: 'zrjd',
      binDir,
      commandPath,
      scriptPath: runtime.scriptPath,
      inPath: false,
      pathUpdated: false,
      runtimeMode: runtime.mode,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  return {
    ok: true,
    status: 'installed',
    command: 'zrjd',
    binDir,
    commandPath,
    scriptPath: runtime.scriptPath,
    inPath,
    pathUpdated,
    runtimeMode: runtime.mode,
  };
}

export async function uninstallZrjdCli(options: CliInstallOptions = {}): Promise<ZrjdCliInstallResult> {
  const home = options.home ?? homedir();
  const platform = options.platform ?? process.platform;
  const binDir = join(home, '.openchatcut', 'bin');
  const cmdShimPath = join(binDir, 'zrjd.cmd');
  const posixShimPath = join(binDir, 'zrjd');
  const commandPath = platform === 'win32' ? cmdShimPath : posixShimPath;
  const runtime = resolveCliRuntime(options);

  await unlink(cmdShimPath).catch(() => {});
  await unlink(posixShimPath).catch(() => {});

  let pathUpdated = false;
  try {
    const res = options.pathUpdater
      ? await options.pathUpdater(binDir, 'remove')
      : platform === 'win32'
        ? await updateWindowsUserPath(binDir, 'remove')
        : await updatePosixShellProfiles(home, binDir, 'remove');
    pathUpdated = res.updated;
  } catch (error) {
    return {
      ok: false,
      status: runtime ? 'not-installed' : 'unavailable',
      command: 'zrjd',
      binDir,
      commandPath,
      scriptPath: runtime?.scriptPath ?? null,
      inPath: false,
      pathUpdated: false,
      runtimeMode: runtime?.mode ?? null,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  return {
    ok: true,
    status: runtime ? 'not-installed' : 'unavailable',
    command: 'zrjd',
    binDir,
    commandPath,
    scriptPath: runtime?.scriptPath ?? null,
    inPath: false,
    pathUpdated,
    runtimeMode: runtime?.mode ?? null,
  };
}
