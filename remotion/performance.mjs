import { availableParallelism, freemem, totalmem } from 'node:os';

const MAX_RENDER_CONCURRENCY = 24;
const GIB = 1024 ** 3;

function cpuCount(value) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

function configuredConcurrency(value, cores) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const raw = value.trim();
  const percent = raw.match(/^(\d+(?:\.\d+)?)%$/);
  if (percent) {
    const ratio = Math.min(100, Math.max(1, Number(percent[1]))) / 100;
    return Math.max(1, Math.min(cores, Math.floor(cores * ratio)));
  }
  if (/^\d+$/.test(raw)) return Math.max(1, Math.min(cores, Number(raw)));
  return null;
}

/**
 * Use most of the CPU during export while leaving one or two logical cores for
 * Electron and the OS. Remotion's default is 50% (capped at 8), which leaves a
 * lot of performance unused on modern Apple Silicon and Windows workstations.
 */
export function resolveRenderConcurrency({
  cores = availableParallelism(),
  memoryBytes = totalmem(),
  freeMemoryBytes = freemem(),
  override = process.env.OPENCHATCUT_RENDER_CONCURRENCY,
  accelMode,
} = {}) {
  const count = cpuCount(cores);
  const configured = configuredConcurrency(override, count);
  if (configured !== null) return configured;
  if (count <= 2) return 1;
  const cpuRatio = accelMode === 'fast' ? 0.85 : accelMode === 'balanced' ? 0.5 : 0.8;
  const perTabGib = accelMode === 'fast' ? 0.7 : accelMode === 'balanced' ? 0.5 : 1.25;
  const reserveFreeGib = accelMode === 'fast' ? 0.8 : accelMode === 'balanced' ? 1.0 : 2;
  const cpuTarget = Math.round(count * cpuRatio);
  const availableBudget = Number.isFinite(freeMemoryBytes) && freeMemoryBytes >= 0
    ? Math.max(0, freeMemoryBytes - reserveFreeGib * GIB) : 0;
  const memoryTarget = Math.max(1, Math.floor(Math.min(memoryBytes * 0.5, availableBudget) / (perTabGib * GIB)));
  return Math.max(1, Math.min(MAX_RENDER_CONCURRENCY, cpuTarget, memoryTarget));
}

/** Bound native/browser caches before the renderer starts. This is a budget,
 * not a promise that total process memory cannot exceed the cache sizes. */
export function resolveRenderMemorySettings({ freeMemoryBytes = freemem(), cores = availableParallelism() } = {}) {
  const roomy = Number.isFinite(freeMemoryBytes) && freeMemoryBytes >= 6 * GIB;
  return {
    offthreadVideoCacheSizeInBytes: (roomy ? 256 : 64) * 1024 ** 2,
    // Remotion requires >=240 MiB; never select an invalid smaller cache.
    mediaCacheSizeInBytes: 256 * 1024 ** 2,
    offthreadVideoThreads: roomy ? resolveOffthreadVideoThreads({ cores }) : 1,
  };
}

/** Strip source metadata/chapters on export so private tags (creation_time, GPS, device) never leak. */
export const STRIP_METADATA_ARGS = Object.freeze(['-map_metadata', '-1', '-map_chapters', '-1']);

/** Insert STRIP_METADATA_ARGS before the trailing output file path when safe and not already present. */
export function withStripMetadataArgs(args) {
  if (!Array.isArray(args) || args.length < 2 || args.includes('-map_metadata')) return [...(args ?? [])];
  const output = args[args.length - 1];
  if (typeof output !== 'string' || !output || output.startsWith('-') || /^(?:pipe:|null$|nul$|\/dev\/null$)/i.test(output)) {
    return [...args];
  }
  return [...args.slice(0, -1), ...STRIP_METADATA_ARGS, output];
}

/** FFmpeg has a separate thread pool from render pages and OffthreadVideo.
 * Bound its software codec/filter workers without changing quality settings. */
export function renderFfmpegOverride({ cores = availableParallelism(), freeMemoryBytes = freemem(), hardwareOverride } = {}) {
  const threads = Math.min(cpuCount(cores), Number.isFinite(freeMemoryBytes) && freeMemoryBytes >= 6 * GIB ? 4 : 2);
  return (job) => {
    const args = hardwareOverride ? hardwareOverride(job) : [...job.args];
    const codec = args.findIndex((arg) => arg === '-c:v');
    // Video-copy/final mux and hardware encoding retain their own codec rules.
    if (codec < 0 || args[codec + 1] !== 'libx264') return withStripMetadataArgs(args);
    const bounded = ['-filter_threads', '1', '-filter_complex_threads', '1'];
    for (let index = 0; index < args.length; index++) {
      if (args[index] === '-i') bounded.push('-threads', String(threads));
      bounded.push(args[index]);
      if (index === codec + 1) bounded.push('-threads:v', String(threads));
    }
    return withStripMetadataArgs(bounded);
  };
}

/** OffthreadVideo is memory-heavy; scale it more conservatively than pages. */
export function resolveOffthreadVideoThreads({ cores = availableParallelism() } = {}) {
  const count = cpuCount(cores);
  if (count <= 2) return 1;
  return Math.max(2, Math.min(4, Math.ceil(count / 4)));
}

/**
 * Remotion natively maps H.264 to VideoToolbox on macOS and NVENC on Windows
 * and Linux. Other probed engines are selected through a narrow FFmpeg override.
 */
export function remotionHardwareAcceleration(codec, {
  platform = process.platform,
  disabled = /^(?:1|true|yes)$/i.test(process.env.OPENCHATCUT_DISABLE_HARDWARE_ENCODING ?? ''),
  encoder,
} = {}) {
  if (disabled || codec !== 'h264' || encoder === 'libx264') return 'disable';
  if (encoder === 'h264_videotoolbox') return platform === 'darwin' ? 'required' : 'disable';
  if (encoder === 'h264_nvenc') {
    return platform === 'win32' || platform === 'linux' ? 'required' : 'disable';
  }
  if (encoder) return 'disable';
  return platform === 'darwin' || platform === 'win32' || platform === 'linux'
    ? 'required'
    : 'disable';
}

/** Stable, high-quality H.264 bitrate scaled by output pixels and frame rate. */
export function resolveH264VideoBitrate({ width, height, fps, scale = 1 } = {}) {
  const outputWidth = Math.max(2, Number(width) * Number(scale));
  const outputHeight = Math.max(2, Number(height) * Number(scale));
  const frameRate = Math.max(1, Number(fps));
  const raw = Number.isFinite(outputWidth * outputHeight * frameRate)
    ? outputWidth * outputHeight * frameRate * 0.16
    : 10_000_000;
  const clamped = Math.max(4_000_000, Math.min(30_000_000, raw));
  return `${Math.ceil(clamped / 500_000) * 500}k`;
}

/** Fatal binary, dynamic-loader, or OS resource errors that must abort immediately rather than retrying software/SwiftShader. */
export function isFatalSystemOrBinaryError(error) {
  const message = error instanceof Error
    ? `${error.message}\n${error.cause instanceof Error ? error.cause.message : String(error.cause ?? '')}`
    : String(error ?? '');
  return /dyld\[\d+\]|Library not loaded:|Referenced from:|image not found|error while loading shared libraries|cannot open shared object file|STATUS_DLL_NOT_FOUND|AAC audio mux finalization failed|PCM audio mux requires|ENOSPC|No space left on device|EACCES|Permission denied|spawn .* ENOENT/i.test(message);
}

/** Runtime device/driver failure that an encoder-list probe cannot detect. */
export function isHardwareEncoderFailure(error) {
  if (isFatalSystemOrBinaryError(error)) return false;
  const message = error instanceof Error
    ? `${error.message}\n${error.cause instanceof Error ? error.cause.message : String(error.cause ?? '')}`
    : String(error ?? '');
  return /videotoolbox|nvenc|nvcuda|libcuda|qsv|quick sync|mfx|amf|vaapi|va-api|renderD\d+|no (?:nvenc )?capable devices|no device|device setup failed|hardware encoder|failed to open encoder|could not open encoder|error initializing output stream/i.test(message);
}

export function hardwareEncoderFailureClass(error) {
  const message = error instanceof Error
    ? `${error.message}\n${error.cause instanceof Error ? error.cause.message : String(error.cause ?? '')}`
    : String(error ?? '');
  if (/no (?:nvenc )?capable devices|no device|device unavailable|renderD\d+|cannot load|not available/i.test(message)) {
    return 'device-unavailable';
  }
  if (/unsupported|unknown encoder|encoder not found|not implemented/i.test(message)) {
    return 'unsupported';
  }
  if (/initializ|failed to open|could not open|device setup/i.test(message)) {
    return 'initialization-failed';
  }
  return 'runtime-failure';
}

const SOFTWARE_H264_PROFILE = Object.freeze({
  id: 'libx264',
  label: 'Software (libx264)',
  hardware: false,
  transport: 'server',
});
const DIRECT_H264_ENCODERS = {
  h264_videotoolbox: true,
  h264_nvenc: true,
  h264_qsv: true,
  h264_amf: true,
  h264_vaapi: true,
};
const VAAPI_DEVICE_PATTERN = /^\/dev\/dri\/renderD\d+$/;

function overrideH264Args(args, encoder, vaapiDevice) {
  const next = [...args];
  const lastInputIndex = next.lastIndexOf('-i');
  const codecIndex = next.findIndex((arg, index) => index > lastInputIndex && arg === '-c:v' && index + 1 < next.length);
  if (codecIndex < 0 || next[codecIndex + 1] === 'copy') return next;
  next[codecIndex + 1] = encoder;
  const pixelFormat = encoder === 'h264_vaapi'
    ? 'vaapi'
    : encoder === 'h264_qsv' || encoder === 'h264_amf' ? 'nv12' : 'yuv420p';
  const pixelIndex = next.findIndex((arg, index) => index > lastInputIndex && arg === '-pix_fmt');
  if (pixelIndex >= 0 && pixelIndex + 1 < next.length) next[pixelIndex + 1] = pixelFormat;
  else next.splice(codecIndex, 0, '-pix_fmt', pixelFormat);
  if (encoder !== 'h264_vaapi') return next;

  const deviceIndex = next.indexOf('-i');
  next.splice(Math.max(0, deviceIndex), 0, '-vaapi_device', vaapiDevice);
  const adjustedLastInput = next.lastIndexOf('-i');
  const filterIndex = next.findIndex((arg, index) => index > adjustedLastInput && arg === '-vf');
  if (filterIndex >= 0 && filterIndex + 1 < next.length) {
    next[filterIndex + 1] = `${next[filterIndex + 1]},format=nv12,hwupload`;
  } else {
    const outputCodecIndex = next.findIndex((arg, index) => index > adjustedLastInput && arg === '-c:v');
    next.splice(outputCodecIndex, 0, '-vf', 'format=nv12,hwupload');
  }
  return next;
}

/** Override only H.264 encoding steps; final copy/mux steps stay untouched. */
export function h264FfmpegOverride(encoder, {
  vaapiDevice = process.env.OPENCHATCUT_VAAPI_DEVICE,
} = {}) {
  if (!Object.hasOwn(DIRECT_H264_ENCODERS, encoder)) {
    throw new Error(`unsupported direct H.264 encoder: ${String(encoder)}`);
  }
  const rawDevice = String(vaapiDevice ?? '').trim();
  const device = VAAPI_DEVICE_PATTERN.test(rawDevice) ? rawDevice : '/dev/dri/renderD128';
  return ({ args }) => overrideH264Args(args, encoder, device);
}

/** A declared hardware attempt always reports the profile that actually completed. */
export async function withEncoderProfileFallback({
  render,
  hardwareOptions,
  softwareOptions,
  hardwareProfile,
  softwareProfile = SOFTWARE_H264_PROFILE,
  cleanup = async () => {},
  onFallback = () => {},
  signal,
}) {
  signal?.throwIfAborted();
  try {
    return { result: await render(hardwareOptions), encoder: hardwareProfile };
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof Error && error.name === 'AbortError') throw error;
    if (!hardwareProfile.hardware || !isHardwareEncoderFailure(error)) throw error;
    const encoderFallbackReason = `${hardwareProfile.id}: ${hardwareEncoderFailureClass(error)}`;
    await cleanup();
    signal?.throwIfAborted();
    onFallback(error);
    signal?.throwIfAborted();
    try {
      const result = await render(softwareOptions);
      return { result, encoder: softwareProfile, encoderFallbackReason };
    } catch (fallbackError) {
      signal?.throwIfAborted();
      if (fallbackError instanceof Error && fallbackError.name === 'AbortError') throw fallbackError;
      throw new AggregateError([error, fallbackError],
        `Hardware encoding failed: ${error instanceof Error ? error.message : String(error)}; software fallback failed: ${fallbackError instanceof Error ? fallbackError.message : String(fallbackError)}`,
        { cause: fallbackError });
    }
  }
}

/** Backward-compatible fallback helper for Remotion's native hardware mode. */
export async function withHardwareEncoderFallback({
  render,
  hardwareOptions,
  softwareOptions,
  cleanup = async () => {},
  onFallback = () => {},
}) {
  try {
    return await render(hardwareOptions);
  } catch (error) {
    if (hardwareOptions.hardwareAcceleration === 'disable' || !isHardwareEncoderFailure(error)) throw error;
    await cleanup();
    onFallback(error);
    return render(softwareOptions);
  }
}
