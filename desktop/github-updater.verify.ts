import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildLinuxSwapScript,
  buildMacSwapScript,
  buildWindowsUpdateScript,
  compareSemver,
  GitHubDirectUpdater,
  metadataFileForTarget,
  parseElectronBuilderUpdateYaml,
  releaseAssetUrl,
  resolveMacAppBundlePath,
  validateMacInstallTarget,
  type DetachedSpawnRequest,
} from './github-updater.ts';
import { PROJECT_REPOSITORY_URL } from '../shared/project-repository.ts';

function sha512Base64(data: Buffer): string {
  return createHash('sha512').update(data).digest('base64');
}

// 1. Metadata file routing per platform/arch.
assert.equal(metadataFileForTarget('darwin', 'arm64'), 'latest-arm64-mac.yml');
assert.equal(metadataFileForTarget('darwin', 'x64'), 'latest-mac.yml');
assert.equal(metadataFileForTarget('win32', 'x64'), 'latest.yml');
assert.equal(metadataFileForTarget('linux', 'x64'), 'latest-x64-linux.yml');
assert.equal(metadataFileForTarget('freebsd', 'x64'), null);

// 2. Semver comparison & URL builder.
assert.equal(compareSemver('0.6.14', '0.6.13'), 1);
assert.equal(compareSemver('v0.6.13', '0.6.13'), 0);
assert.equal(compareSemver('0.6.13-beta.1', '0.6.13'), -1);
assert.equal(
  releaseAssetUrl(PROJECT_REPOSITORY_URL, 'v0.6.14', 'ZuorenJiandao-0.6.14-arm64.zip'),
  'https://github.com/barbarians1999/ZuorenJiandao/releases/download/v0.6.14/ZuorenJiandao-0.6.14-arm64.zip',
);

// 3. Parse electron-builder latest-arm64-mac.yml preferring .zip for macOS updates.
const macZipPayload = Buffer.from('mock-mac-zip-archive-bytes');
const macZipHash = sha512Base64(macZipPayload);
const dmgHash = sha512Base64(Buffer.from('mock-dmg'));
const macYaml = [
  'version: 0.6.14',
  'files:',
  '  - url: ZuorenJiandao-0.6.14-arm64-mac.zip',
  `    sha512: ${macZipHash}`,
  `    size: ${macZipPayload.length}`,
  '  - url: ZuorenJiandao-0.6.14-arm64.dmg',
  `    sha512: ${dmgHash}`,
  '    size: 8',
  'path: ZuorenJiandao-0.6.14-arm64-mac.zip',
  `sha512: ${macZipHash}`,
  `releaseDate: '2026-12-08T00:00:00.000Z'`,
].join('\n');

const parsedMac = parseElectronBuilderUpdateYaml(macYaml, 'darwin');
assert.equal(parsedMac.version, '0.6.14');
assert.equal(parsedMac.fileName, 'ZuorenJiandao-0.6.14-arm64-mac.zip');
assert.equal(parsedMac.sha512, macZipHash);
assert.equal(parsedMac.size, macZipPayload.length);

// Reject unsafe path traversal & bad SHA-512 in update YAML.
assert.throws(
  () => parseElectronBuilderUpdateYaml(`version: 0.6.14\nfiles:\n  - url: ../evil.zip\n    sha512: ${macZipHash}\n    size: 5`, 'darwin'),
  /非法文件名/,
);
assert.throws(
  () => parseElectronBuilderUpdateYaml(`version: 0.6.14\nfiles:\n  - url: app.zip\n    sha512: invalid-digest\n    size: 5`, 'darwin'),
  /SHA-512/,
);

// 4. macOS app bundle path & pre-flight safety checks.
assert.equal(
  resolveMacAppBundlePath('/Applications/ZuorenJiandao.app/Contents/MacOS/ZuorenJiandao'),
  '/Applications/ZuorenJiandao.app',
);
assert.equal(resolveMacAppBundlePath('/usr/local/bin/node'), null);
assert.equal(
  validateMacInstallTarget('/Applications/ZuorenJiandao.app', () => true).ok,
  true,
);
assert.equal(
  validateMacInstallTarget('/Volumes/ZuorenJiandao/ZuorenJiandao.app', () => true).ok,
  false,
);
assert.equal(
  validateMacInstallTarget('/private/var/folders/x/AppTranslocation/abc/d/ZuorenJiandao.app', () => true).ok,
  false,
);
assert.equal(
  validateMacInstallTarget('/Applications/ZuorenJiandao.app', () => false).ok,
  false,
);

// 5. Detached swap script templates include backup/rollback/relaunch semantics.
assert.match(buildMacSwapScript(), /xattr -dr com\.apple\.quarantine/);
assert.match(buildMacSwapScript(), /\/usr\/bin\/open -n/);
assert.match(buildWindowsUpdateScript(), /\/S \/D=\$InstallDir/);
assert.match(buildLinuxSwapScript(), /chmod 0755 "\$TARGET_APP"/);

// 6. Full GitHubDirectUpdater lifecycle (macOS download -> hash verify -> ditto/xattr -> swap script + quit).
const workRoot = mkdtempSync(join(tmpdir(), 'gh-updater-verify-'));
try {
  const macUserData = join(workRoot, 'mac-user-data');
  let fetchCount = 0;
  let dittoCalls = 0;
  let xattrCalls = 0;
  let quitCalls = 0;
  const spawned: DetachedSpawnRequest[] = [];

  const macUpdater = new GitHubDirectUpdater({
    currentVersion: '0.6.13',
    userDataPath: macUserData,
    execPath: '/Applications/ZuorenJiandao.app/Contents/MacOS/ZuorenJiandao',
    platform: 'darwin',
    arch: 'arm64',
    pid: 4242,
    canWriteDir: () => true,
    fetchTag: async () => 'v0.6.14',
    fetcher: async (url) => {
      fetchCount += 1;
      if (url.endsWith('latest-arm64-mac.yml')) {
        return new Response(macYaml, { status: 200 });
      }
      if (url.endsWith('ZuorenJiandao-0.6.14-arm64-mac.zip')) {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(macZipPayload.subarray(0, 10));
            controller.enqueue(macZipPayload.subarray(10));
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'content-length': String(macZipPayload.length) },
        });
      }
      return new Response('not found', { status: 404 });
    },
    extractMacZip: async (_zipPath, destDir) => {
      dittoCalls += 1;
      mkdirSync(join(destDir, 'ZuorenJiandao.app', 'Contents', 'MacOS'), { recursive: true });
      writeFileSync(join(destDir, 'ZuorenJiandao.app', 'Contents', 'MacOS', 'ZuorenJiandao'), 'bin');
    },
    stripMacQuarantine: async () => {
      xattrCalls += 1;
    },
    spawnDetached: (req) => { spawned.push(req); },
    quitApp: () => { quitCalls += 1; },
  });

  const progressPercents: number[] = [];
  macUpdater.on('download-progress', (info: { percent: number }) => { progressPercents.push(info.percent); });

  const checkResult = await macUpdater.checkForUpdates() as { isUpdateAvailable: boolean };
  assert.equal(checkResult.isUpdateAvailable, true);
  assert.equal(fetchCount, 1);

  const downloadedPaths = await macUpdater.downloadUpdate();
  assert.equal(dittoCalls, 1);
  assert.equal(xattrCalls, 1);
  assert.ok(progressPercents.includes(100));
  assert.ok(downloadedPaths[0]?.endsWith('ZuorenJiandao.app'));

  // Re-downloading same verified archive reuses cache without extra HTTP transfer.
  await macUpdater.downloadUpdate();
  assert.equal(fetchCount, 2, 'cached verified zip must skip second download request');

  macUpdater.quitAndInstall();
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0]!.command, '/bin/sh');
  assert.equal(spawned[0]!.args[1], '4242');
  assert.equal(spawned[0]!.args[2], '/Applications/ZuorenJiandao.app');
  assert.equal(quitCalls, 1);
  assert.ok(existsSync(spawned[0]!.args[0]!));

  // Verify DMG install rejection refuses to quit and surfaces Chinese guidance.
  const dmgUserData = join(workRoot, 'dmg-user-data');
  let dmgQuit = 0;
  const dmgUpdater = new GitHubDirectUpdater({
    currentVersion: '0.6.13',
    userDataPath: dmgUserData,
    execPath: '/Volumes/ZuorenJiandao/ZuorenJiandao.app/Contents/MacOS/ZuorenJiandao',
    platform: 'darwin',
    arch: 'arm64',
    fetchTag: async () => 'v0.6.14',
    fetcher: async (url) => (url.endsWith('.yml') ? new Response(macYaml, { status: 200 }) : new Response(macZipPayload, { status: 200 })),
    extractMacZip: async (_zipPath, destDir) => {
      mkdirSync(join(destDir, 'ZuorenJiandao.app', 'Contents', 'MacOS'), { recursive: true });
    },
    stripMacQuarantine: async () => undefined,
    spawnDetached: () => { throw new Error('must not spawn on DMG target'); },
    quitApp: () => { dmgQuit += 1; },
  });
  await dmgUpdater.checkForUpdates();
  await dmgUpdater.downloadUpdate();
  dmgUpdater.on('error', () => undefined);
  assert.throws(() => dmgUpdater.quitAndInstall(), /磁盘镜像/);
  assert.equal(dmgQuit, 0);

  // Verify SHA-512 mismatch rejects corrupted download and deletes partial file.
  const corruptUserData = join(workRoot, 'corrupt-user-data');
  const corruptUpdater = new GitHubDirectUpdater({
    currentVersion: '0.6.13',
    userDataPath: corruptUserData,
    platform: 'darwin',
    arch: 'arm64',
    fetchTag: async () => 'v0.6.14',
    fetcher: async (url) => (url.endsWith('.yml')
      ? new Response(macYaml, { status: 200 })
      : new Response(Buffer.from('corrupted-zip-bytes'), { status: 200 })),
  });
  await corruptUpdater.checkForUpdates();
  corruptUpdater.on('error', () => undefined);
  await assert.rejects(() => corruptUpdater.downloadUpdate(), /校验不一致|SHA-512/);
  assert.equal(existsSync(join(corruptUserData, 'pending-updates', '0.6.14', 'ZuorenJiandao-0.6.14-arm64-mac.zip')), false);

  // 7. Windows updater downloads Setup.exe, verifies SHA-512, writes PS1 & invokes quitApp.
  const winPayload = Buffer.from('mock-nsis-setup-bytes');
  const winHash = sha512Base64(winPayload);
  const winYaml = [
    'version: 0.6.14',
    'files:',
    '  - url: ZuorenJiandao-Setup-0.6.14-x64.exe',
    `    sha512: ${winHash}`,
    `    size: ${winPayload.length}`,
    'path: ZuorenJiandao-Setup-0.6.14-x64.exe',
    `sha512: ${winHash}`,
  ].join('\n');
  const winUserData = join(workRoot, 'win-user-data');
  const winSpawned: DetachedSpawnRequest[] = [];
  let winQuit = 0;
  const winUpdater = new GitHubDirectUpdater({
    currentVersion: '0.6.13',
    userDataPath: winUserData,
    execPath: join(workRoot, 'win-app', 'ZuorenJiandao.exe'),
    platform: 'win32',
    arch: 'x64',
    pid: 9090,
    fetchTag: async () => 'v0.6.14',
    fetcher: async (url) => (url.endsWith('latest.yml') ? new Response(winYaml, { status: 200 }) : new Response(winPayload, { status: 200 })),
    spawnDetached: (req) => { winSpawned.push(req); },
    quitApp: () => { winQuit += 1; },
  });
  await winUpdater.checkForUpdates();
  await winUpdater.downloadUpdate();
  winUpdater.quitAndInstall();
  assert.equal(winQuit, 1);
  assert.equal(winSpawned.length, 1);
  assert.match(winSpawned[0]!.command, /powershell\.exe$/i);
  const ps1Path = winSpawned[0]!.args[6]!;
  assert.match(readFileSync(ps1Path, 'utf8'), /\/S \/D=\$InstallDir/);
} finally {
  rmSync(workRoot, { recursive: true, force: true });
}

console.log('github-updater.verify: manifest parsing, sha512 verification, cache reuse, DMG guard, and mac/win swap OK');
