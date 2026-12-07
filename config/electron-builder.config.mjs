// Desktop packaging configuration, introduced in M2 and expanded to three targets in M4. Output: release/.
// Run npm run desktop:dist(:mac-x64 / :win). The pipeline is Vite build → esbuild main process
// → prebuild Remotion bundle → prepare target binaries → electron-builder.
// Notes:
// - files includes only the main-process bundle; electron-builder collects production node_modules automatically.
//   @remotion/renderer is required at runtime, while @remotion/bundler is used only during prebuild.
//   Keep only the CC_EB_TARGET compositor package because each one is about 180 MB.
// - The app ships as an asar archive (one file to map instead of tens of thousands of small
//   files at startup). Anything that must be spawned or dlopen'ed stays a real file via
//   asarUnpack, and code resolves it through server/media-binaries.ts unpackedPath(). The
//   Remotion compositor is the exception: @remotion/renderer chmods and spawns it at the path
//   it resolved, which names the archive even when unpacked, so desktop/remotion-binaries.ts
//   mirrors it into userData and CC_REMOTION_BINARIES_DIR points the renderer there.
// - dist and the prebuilt Remotion bundle use extraResources. prepare-target populates the
//   chrome-headless-shell staging directory, main.ts locates it through process.resourcesPath,
//   and the bundle is copied into writable userData on first launch.
// - Without signing credentials, macOS builds use ad-hoc signing and Windows builds trigger SmartScreen.
//   Add certificates and notarization for official distribution.
// - macOS uses a pre-generated standard icns to avoid corrupt 48 px layers during conversion.
//   Windows uses a multi-resolution ICO generated from the canonical Zuoren SVG.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { verifyPackagedProductAssets, verifyPackagedRuntimeDependencies } from '../desktop/packaged-runtime-dependencies.mjs';

// Package names follow @remotion/renderer optionalDependencies: win32 uses -msvc and Linux includes a libc suffix.
const COMPOSITORS = [
  'darwin-arm64', 'darwin-x64', 'win32-x64-msvc',
  'linux-arm64-gnu', 'linux-arm64-musl', 'linux-x64-gnu', 'linux-x64-musl',
];
const ONNX_RUNTIME_TARGETS = [
  'darwin/arm64', 'darwin/x64', 'win32/arm64', 'win32/x64', 'linux/arm64', 'linux/x64',
];
const TARGET_COMPOSITOR = { 'darwin-arm64': 'darwin-arm64', 'darwin-x64': 'darwin-x64', 'win32-x64': 'win32-x64-msvc', 'linux-x64': 'linux-x64-gnu' };
const target = process.env.CC_EB_TARGET ?? `${process.platform}-${process.arch}`;
const keep = TARGET_COMPOSITOR[target] ?? target;
const nativeInferenceSupported = target.startsWith('darwin-')
  || target.startsWith('win32-') || target.startsWith('linux-');
const keepOnnxRuntime = nativeInferenceSupported ? target.replace('-', '/').replace('-msvc', '') : null;
const nativeInferenceWorkers = nativeInferenceSupported
  ? [
      'desktop-dist/native-asr-worker.mjs',
      'desktop-dist/native-semantic-worker.mjs',
      'desktop-dist/native-clap-worker.mjs',
      'desktop-dist/native-rhythm-worker.mjs',
    ]
  : [];
const onnxRuntimeFilters = keepOnnxRuntime
  ? ONNX_RUNTIME_TARGETS
      .filter((runtimeTarget) => runtimeTarget !== keepOnnxRuntime)
      .flatMap((runtimeTarget) => [
        `!node_modules/onnxruntime-node/bin/napi-v6/${runtimeTarget}/**`,
        // Transformers has its own ONNX version under nested node_modules.
        // Root-only exclusions leave foreign OS/CPU binaries in Windows installers.
        `!node_modules/**/node_modules/onnxruntime-node/bin/napi-v6/${runtimeTarget}/**`,
      ])
  : ['!node_modules/onnxruntime-node/**'];
// sqlite-vec publishes separate extension packages whose suffixes do not all
// match Node's process.platform names. Keep only the package for this artifact.
const SQLITE_VEC_PACKAGES = [
  'darwin-arm64', 'darwin-x64', 'windows-x64', 'linux-arm64', 'linux-x64',
];
const TARGET_SQLITE_VEC_PACKAGE = {
  'darwin-arm64': 'darwin-arm64',
  'darwin-x64': 'darwin-x64',
  'win32-x64': 'windows-x64',
  'linux-arm64': 'linux-arm64',
  'linux-x64': 'linux-x64',
};
const keepSqliteVec = TARGET_SQLITE_VEC_PACKAGE[target];
const sqliteVecFilters = SQLITE_VEC_PACKAGES
  .filter((packageSuffix) => packageSuffix !== keepSqliteVec)
  .map((packageSuffix) => `!node_modules/sqlite-vec-${packageSuffix}/**`);
const hasMacSigningCertificate = Boolean(process.env.CSC_LINK || process.env.CSC_NAME);
const isWindowsTarget = target.startsWith('win32-');
const windowsArtifactName = 'ZuorenJiandao-Setup-${version}-${arch}.${ext}';

export default {
  appId: 'org.zuoren.jiandao',
  productName: isWindowsTarget ? '左人剪刀' : 'ZuorenJiandao',
  artifactName: isWindowsTarget
    ? windowsArtifactName
    : '${productName}-${version}-${arch}.${ext}',
  directories: { output: process.env.CC_EB_OUTPUT?.trim() || 'release' },
  // 7z LZMA maximum compression for the distributable installers (dmg/zip/nsis/AppImage).
  // Trade-off: noticeably slower packaging time in exchange for a smaller final download.
  // The app.asar content itself is handled by the `compression` setting; native binaries
  // (onnxruntime-node, ffmpeg-static, @remotion/compositor, sqlite-vec) stay unpacked per asarUnpack.
  compression: 'maximum',
  files: [
    // Two bundles: the entry (desktop/bootstrap.ts) and the application it
    // imports dynamically (desktop/main.ts). Shipping only the entry would make
    // every launch fail on a missing ./app-main.mjs.
    'desktop-dist/main.mjs',
    'desktop-dist/app-main.mjs',
    'desktop-dist/preload.cjs',
    ...nativeInferenceWorkers,
    'package.json',
    // Include @ffprobe-installer explicitly so hoisted transitive platform binaries are never skipped.
    'node_modules/@ffprobe-installer/**',
    // Keep only the target compositor; renderer selects its package from process.platform at runtime.
    ...COMPOSITORS.filter((c) => c !== keep).map((c) => `!node_modules/@remotion/compositor-${c}/**`),
    // onnxruntime-node publishes every platform in one package; ship only this artifact's binary.
    ...onnxRuntimeFilters,
    // sqlite-vec (semantic vectors): ship only the target platform's vec0 extension.
    ...sqliteVecFilters,
    // Browser-only WASM/JS, sourcemaps, and TypeScript declarations are bundled by Vite and unneeded inside app.asar.
    '!node_modules/onnxruntime-web/**',
    '!node_modules/**/node_modules/onnxruntime-web/**',
    '!node_modules/@huggingface/transformers/dist/transformers.web*',
    '!node_modules/**/*.map',
    '!node_modules/**/*.d.ts',
    '!node_modules/**/*.d.mts',
    '!node_modules/**/*.d.cts',
  ],
  asar: true,
  // Real files next to the archive (app.asar.unpacked): executables and shared libraries
  // that a child process or SQLite must open by path. Node's own require of a .node binding
  // is redirected here by Electron; spawn/dlopen paths go through unpackedPath().
  asarUnpack: [
    'node_modules/ffmpeg-static/**',
    'node_modules/@ffprobe-installer/**',
    'node_modules/@remotion/compositor-*/**',
    'node_modules/onnxruntime-node/**',
    'node_modules/sqlite-vec-*/**',
    'node_modules/koffi/**',
  ],
  extraResources: [
    // Exclude media/uploads because Vite copies all of public/ into dist, which would embed gigabytes of user assets.
    // uploadsMiddleware serves /media/uploads directly from the asset directory (userData in packaged builds),
    // so resources/dist never needs those files.
    { from: 'dist', to: 'dist', filter: ['**/*', '!media/uploads/**'] },
    // Rendering attaches runtime uploads here as a junction/symlink. It is
    // neither a product asset nor portable, and may contain user media.
    { from: 'desktop-dist/remotion-bundle', to: 'remotion-bundle', filter: ['**/*', '!media/uploads', '!media/uploads/**'] },
    { from: 'desktop-dist/chrome-headless-shell', to: 'chrome-headless-shell', filter: ['**/*', '!**/debug.log'] },
    { from: 'desktop-dist/zrjd-cli.mjs', to: 'cli/zrjd-cli.mjs' },
    { from: 'skills/zuoren-jiandao', to: 'skills/zuoren-jiandao', filter: ['**/*'] },
  ],
  npmRebuild: false,
  // Fail before producing an installer if a main-process runtime dependency
  // would only resolve from the developer checkout outside app.asar.
  afterPack(context) {
    const resources = context.electronPlatformName === 'darwin'
      ? join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
      : join(context.appOutDir, 'resources');
    verifyPackagedRuntimeDependencies(join(resources, 'app.asar'));
    verifyPackagedProductAssets(resources);
    if (target in TARGET_COMPOSITOR) {
      const ffprobeRel = `app.asar.unpacked/node_modules/@ffprobe-installer/${target}/${target.startsWith('win32-') ? 'ffprobe.exe' : 'ffprobe'}`;
      if (!existsSync(join(resources, ffprobeRel))) {
        throw new Error(`Missing unpacked ffprobe binary for ${target}: ${ffprobeRel}`);
      }
    }
  },
  mac: {
    target: ['dmg', 'zip'],
    category: 'public.app-category.video',
    icon: 'assets/branding/zuoren-jiandao-icon.icns',
    entitlements: 'desktop/entitlements.mac.plist',
    entitlementsInherit: 'desktop/entitlements.mac.plist',
    // Hardened runtime is required for Developer ID distribution. Ad-hoc local
    // and CI packages have no notarization identity, so enabling it only adds
    // library-validation restrictions without a security benefit.
    hardenedRuntime: hasMacSigningCertificate,
    // Sign the bundle ad hoc without a Developer ID so Finder still treats it as executable.
    // When CI injects CSC_LINK / CSC_NAME, electron-builder selects the official certificate automatically.
    ...(hasMacSigningCertificate ? {} : { identity: '-' }),
  },
  win: {
    target: ['nsis'],
    executableName: 'ZuorenJiandao',
    icon: 'assets/branding/zuoren-jiandao-icon.ico',
  },
  nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    installerIcon: 'assets/branding/zuoren-jiandao-icon.ico',
    uninstallerIcon: 'assets/branding/zuoren-jiandao-icon.ico',
    installerHeaderIcon: 'assets/branding/zuoren-jiandao-icon.ico',
  },
  linux: {
    target: ['AppImage'],
    icon: 'public/zuoren-jiandao-icon.png',
    category: 'AudioVideo',
    // Keep the executable name stable for release/linux-unpacked/openchatcut and CI smoke tests.
    executableName: 'openchatcut',
    // Pair with package.json desktopName so desktop environments associate the window with its .desktop entry.
    syncDesktopName: true,
  },
};
