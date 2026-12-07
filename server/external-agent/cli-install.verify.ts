import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildPosixShim,
  buildWindowsCmdShim,
  inspectZrjdCli,
  installZrjdCli,
  resolveCliRuntime,
  uninstallZrjdCli,
} from './cli-install.ts';

async function main(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'occ-cli-install-'));
  try {
    const home = join(root, 'home');
    const resources = join(root, 'resources');
    const repo = join(root, 'repo');
    await mkdir(join(home, '.local', 'bin'), { recursive: true });
    await mkdir(join(resources, 'cli'), { recursive: true });
    await mkdir(join(repo, 'desktop-dist'), { recursive: true });

    const packagedScript = join(resources, 'cli', 'zrjd-cli.mjs');
    const devScript = join(repo, 'desktop-dist', 'zrjd-cli.mjs');
    await writeFile(packagedScript, 'console.log("packaged");\n', 'utf8');
    await writeFile(devScript, 'console.log("dev");\n', 'utf8');

    // 1. Runtime resolution prefers packaged resources/cli/zrjd-cli.mjs over dev desktop-dist
    const packagedRuntime = resolveCliRuntime({
      resourcesPath: resources,
      execPath: 'C:\\Program Files\\ZuorenJiandao\\ZuorenJiandao.exe',
      repoRoot: repo,
    });
    assert.equal(packagedRuntime?.mode, 'packaged');
    assert.equal(packagedRuntime?.scriptPath, packagedScript);

    const devRuntime = resolveCliRuntime({
      resourcesPath: join(root, 'missing-resources'),
      execPath: process.execPath,
      repoRoot: repo,
    });
    assert.equal(devRuntime?.mode, 'dev');
    assert.equal(devRuntime?.scriptPath, devScript);

    const missingRuntime = resolveCliRuntime({
      resourcesPath: join(root, 'missing-resources'),
      repoRoot: join(root, 'missing-repo'),
    });
    assert.equal(missingRuntime, null);

    // 2. Generated shims prefer node when present and fall back to ELECTRON_RUN_AS_NODE=1
    const cmdShim = buildWindowsCmdShim({
      scriptPath: packagedScript,
      appExecPath: 'C:\\Program Files\\ZuorenJiandao\\ZuorenJiandao.exe',
    });
    assert.match(cmdShim, /where node >nul 2>nul/);
    assert.match(cmdShim, /set "ELECTRON_RUN_AS_NODE=1"/);
    assert.match(cmdShim, /ZuorenJiandao\.exe/);
    assert.ok(cmdShim.includes('\r\n'), 'Windows .cmd shim must use CRLF line endings');

    const posixShim = buildPosixShim({
      scriptPath: packagedScript,
      appExecPath: '/Applications/ZuorenJiandao.app/Contents/MacOS/ZuorenJiandao',
    });
    assert.match(posixShim, /command -v node/);
    assert.match(posixShim, /export ELECTRON_RUN_AS_NODE=1/);

    // 3. Install / Inspect / Outdated / Uninstall lifecycle in isolated temp home (mocked PATH updater)
    let pathActive = false;
    const pathActions: Array<{ binDir: string; action: 'add' | 'remove' }> = [];
    const commonOpts = {
      home,
      platform: 'win32' as const,
      resourcesPath: resources,
      execPath: 'C:\\Program Files\\ZuorenJiandao\\ZuorenJiandao.exe',
      repoRoot: repo,
      pathEnv: 'C:\\Windows\\System32',
      pathInspector: async () => pathActive,
      pathUpdater: async (binDir: string, action: 'add' | 'remove') => {
        pathActions.push({ binDir, action });
        const next = action === 'add';
        const updated = pathActive !== next;
        pathActive = next;
        return { updated, inPath: pathActive };
      },
    };

    const before = await inspectZrjdCli(commonOpts);
    assert.equal(before.status, 'not-installed');
    assert.equal(before.inPath, false);

    const installed = await installZrjdCli(commonOpts);
    assert.equal(installed.ok, true);
    assert.equal(installed.status, 'installed');
    assert.equal(installed.inPath, true);
    assert.equal(installed.pathUpdated, true);
    assert.equal(installed.runtimeMode, 'packaged');

    const cmdText = await readFile(join(home, '.openchatcut', 'bin', 'zrjd.cmd'), 'utf8');
    assert.ok(cmdText.includes(packagedScript));

    const afterInstall = await inspectZrjdCli(commonOpts);
    assert.equal(afterInstall.status, 'installed');
    assert.equal(afterInstall.inPath, true);

    // Outdated detection when scriptPath changes (e.g. upgraded app path)
    const afterUpgrade = await inspectZrjdCli({
      ...commonOpts,
      resourcesPath: join(root, 'missing-resources'),
      execPath: process.execPath,
    });
    assert.equal(afterUpgrade.status, 'outdated');

    // Uninstall removes shims and calls PATH remover
    const uninstalled = await uninstallZrjdCli(commonOpts);
    assert.equal(uninstalled.ok, true);
    assert.equal(uninstalled.status, 'not-installed');
    assert.equal(uninstalled.inPath, false);
    assert.deepEqual(pathActions.map((entry) => entry.action), ['add', 'remove']);

    const afterUninstall = await inspectZrjdCli(commonOpts);
    assert.equal(afterUninstall.status, 'not-installed');
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
  console.log('✓ cli-install: runtime resolution, Windows/POSIX shims, install/outdated/uninstall lifecycle verified');
}

void main();
