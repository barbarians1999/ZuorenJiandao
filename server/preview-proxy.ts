import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { ffmpegBin, ffprobeBin } from './media-binaries.ts';
import { ffmpegThreadCount, spawnMediaProcess } from './media-process.ts';
import { h264EncoderFallbackReason, h264EncodingArgs, h264FilterChain, h264GlobalArgs, resolveH264Encoder, resolveHwDecodeArgs, shouldFallbackH264Encoder, type H264Encoder } from './media-acceleration.ts';
import { getPreviewProxyResolution, normalizePreviewProxyResolution, type PreviewProxyResolution } from './preview-proxy-config.ts';

const PROBE_TIMEOUT_MS = 60_000;
const PROXY_TIMEOUT_MS = 30 * 60_000;
const GOP_SAMPLE_SECONDS = 12;
const LONG_GOP_SECONDS = 4;
const HD_BITRATE_THRESHOLD = 12_000_000;
const PROXY_TARGET_BITRATE = 2_500_000;
const PROXY_PEAK_BITRATE = 4_000_000;
const PROXY_SCALE = "scale='min(1280,iw)':'min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2";
const MAX_CAPTURE_CHARS = 512 * 1024;
const DIRECT_CODECS = new Set(['h264', 'vp8', 'vp9', 'av1']);
const COPYABLE_MP4_AUDIO_CODECS = new Set(['aac', 'mp3']);
const ALPHA_PIX_FMT = /^(?:yuva|rgba|bgra|argb|abgr|gbrap|ya\d|ayuv|pal8)/i;
export const PREVIEW_PROXY_KIND = 'proxy-720-v2';
export const PREVIEW_PROXY_540_KIND = 'proxy-540-v1';
export const PREVIEW_ALPHA_PROXY_KIND = 'proxy-720-alpha-v3';
export const PREVIEW_ALPHA_PROXY_540_KIND = 'proxy-540-alpha-v1';
export const PREVIEW_PROBE_KIND = 'probe-v1';

export function previewProxyKindFor(
  resolution: PreviewProxyResolution = '720p',
  preserveAlpha = false,
): string {
  if (preserveAlpha) {
    return resolution === '540p' ? PREVIEW_ALPHA_PROXY_540_KIND : PREVIEW_ALPHA_PROXY_KIND;
  }
  return resolution === '540p' ? PREVIEW_PROXY_540_KIND : PREVIEW_PROXY_KIND;
}

export interface PreviewProxySpec {
  readonly resolution: PreviewProxyResolution;
  readonly maxWidth: number;
  readonly maxHeight: number;
  readonly targetBitrate: number;
  readonly peakBitrate: number;
  readonly softwareCrf: number;
  readonly scaleFilter: string;
}

export function previewProxySpec(resolution: PreviewProxyResolution = '720p'): PreviewProxySpec {
  if (resolution === '540p') {
    return {
      resolution: '540p',
      maxWidth: 960,
      maxHeight: 540,
      targetBitrate: 1_500_000,
      peakBitrate: 2_500_000,
      softwareCrf: 27,
      scaleFilter: "scale='min(960,iw)':'min(540,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2:flags=fast_bilinear",
    };
  }
  return {
    resolution: '720p',
    maxWidth: 1280,
    maxHeight: 720,
    targetBitrate: PROXY_TARGET_BITRATE,
    peakBitrate: PROXY_PEAK_BITRATE,
    softwareCrf: 25,
    scaleFilter: `${PROXY_SCALE}:flags=fast_bilinear`,
  };
}

export interface PreviewSourceProbe {
  durationMs: number;
  width: number;
  height: number;
  codec: string;
  longGop: boolean;
  unstableCodec: boolean;
  bitrate: number;
  hasBFrames: boolean;
  maxKeyframeGapSeconds: number | null;
  frameRate: number;
  pixFmt?: string;
  hasAlpha?: boolean;
  hasAudio?: boolean;
  audioCodec?: string;
}

export interface PreviewProcessOutput { stdout: string; stderr: string }

function abortError(): Error {
  const error = new Error('derivative request cancelled');
  error.name = 'AbortError';
  return error;
}

function appendBounded(value: string, chunk: Buffer): string {
  const next = value + String(chunk);
  return next.length <= MAX_CAPTURE_CHARS ? next : next.slice(-MAX_CAPTURE_CHARS / 2);
}

export function friendlyProxyError(raw: string): string {
  const message = raw || '';
  if (/ENOSPC|no space left|disk full/i.test(message)) return '硬盘空间不足，无法生成代理';
  if (/ENOENT|no such file|media not found/i.test(message)) return '找不到原视频文件，可能已被移动或删除';
  if (/timed out/i.test(message)) return '转码耗时过长已超时，可点击重试';
  if (/Invalid data|moov atom|corrupt|could not find codec|Decoder .* not found|Invalid argument/i.test(message)) {
    return '原视频编码或封装异常，无法解码，可尝试直接播原片';
  }
  if (/permission denied|EACCES|EPERM/i.test(message)) return '没有文件访问权限，请检查素材位置';
  return '转码失败，可点击重试或直接播原片';
}

export function isTransientProxyError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (error && typeof error === 'object' && 'name' in error && error.name === 'AbortError') return true;
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /abort|cancelled|canceled|timed out|EBUSY|EAGAIN|EMFILE|SIGKILL|SIGTERM/i.test(message);
}

export function runPreviewProcess(
  command: string,
  args: string[],
  signal: AbortSignal,
  timeoutMs: number,
  onStdoutLine?: (line: string) => void,
): Promise<PreviewProcessOutput> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(abortError()); return; }
    const child = spawnMediaProcess(command, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    let lineBuf = '';
    let timedOut = false;
    const abort = () => child.kill('SIGKILL');
    process.once('exit', abort);
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    child.stdout?.on('data', (chunk: Buffer) => {
      const text = String(chunk);
      if (onStdoutLine) {
        lineBuf += text;
        const lines = lineBuf.split(/\r?\n/);
        lineBuf = lines.pop() ?? '';
        for (const line of lines) {
          if (line) onStdoutLine(line);
        }
      } else {
        stdout = appendBounded(stdout, chunk);
      }
    });
    child.stderr?.on('data', (chunk: Buffer) => { stderr = appendBounded(stderr, chunk); });
    child.on('error', (error) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      process.removeListener('exit', abort);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      process.removeListener('exit', abort);
      if (onStdoutLine && lineBuf) onStdoutLine(lineBuf);
      if (signal.aborted) reject(abortError());
      else if (timedOut) reject(new Error(`${command} timed out`));
      else if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${command} exit ${code}: ${stderr.slice(-500)}`));
    });
  });
}

function sampledKeyframeGap(frames: Array<{ best_effort_timestamp_time?: string }> | undefined, durationMs: number): number | null {
  const sampleEnd = Math.min(GOP_SAMPLE_SECONDS, durationMs / 1000);
  const times = (frames ?? [])
    .map((frame) => Number(frame.best_effort_timestamp_time))
    .filter((time) => Number.isFinite(time) && time >= 0 && time <= sampleEnd)
    .sort((a, b) => a - b);
  if (!times.length) return null;
  let previous = 0;
  let largestGap = times[0];
  for (const time of times) {
    largestGap = Math.max(largestGap, time - previous);
    previous = time;
  }
  return Math.max(largestGap, sampleEnd - previous);
}

function positiveNumber(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function rationalFrameRate(value = ''): number {
  const [numerator, denominator = '1'] = value.split('/');
  return positiveNumber(Number(numerator) / Number(denominator));
}

export function hasAlphaChannel(pixFmt?: string, tags?: Record<string, string>): boolean {
  if (pixFmt && ALPHA_PIX_FMT.test(pixFmt.trim())) return true;
  if (tags) {
    for (const [key, value] of Object.entries(tags)) {
      if (/^alpha_mode$/i.test(key) && /^(?:1|true)$/i.test(value.trim())) return true;
    }
  }
  return false;
}

export async function probePreviewSource(file: string, signal: AbortSignal): Promise<PreviewSourceProbe> {
  const { stdout } = await runPreviewProcess(ffprobeBin(), [
    '-v', 'error', '-threads', '1',
    '-read_intervals', `%+${GOP_SAMPLE_SECONDS}`, '-show_packets', '-show_streams', '-show_format',
    '-show_entries', 'format=duration,bit_rate:stream=index,codec_type,codec_name,pix_fmt,width,height,bit_rate,has_b_frames,avg_frame_rate,r_frame_rate:stream_tags=alpha_mode,ALPHA_MODE:packet=stream_index,flags,pts_time,dts_time',
    '-of', 'json', file,
  ], signal, PROBE_TIMEOUT_MS);
  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string; bit_rate?: string };
    streams?: Array<{
      index?: number; codec_type?: string; codec_name?: string; pix_fmt?: string; width?: number; height?: number; bit_rate?: string; has_b_frames?: number;
      avg_frame_rate?: string; r_frame_rate?: string; tags?: Record<string, string>;
    }>;
    packets?: Array<{ stream_index?: number; flags?: string; pts_time?: string; dts_time?: string }>;
  };
  const stream = parsed.streams?.find((candidate) => candidate.codec_type === 'video') ?? parsed.streams?.[0];
  const audioStream = parsed.streams?.find((candidate) => candidate.codec_type === 'audio');
  const hasAudio = Boolean(audioStream);
  const audioCodec = audioStream?.codec_name?.toLowerCase();
  const videoIndex = stream?.index ?? 0;
  const keyframeFrames = (parsed.packets ?? [])
    .filter((packet) => packet.stream_index === videoIndex && typeof packet.flags === 'string' && packet.flags.includes('K'))
    .map((packet) => ({ best_effort_timestamp_time: packet.pts_time ?? packet.dts_time }));
  const durationMs = Math.round(positiveNumber(parsed.format?.duration) * 1000);
  const codec = stream?.codec_name?.toLowerCase() ?? '';
  const maxKeyframeGapSeconds = sampledKeyframeGap(keyframeFrames, durationMs);
  return {
    durationMs,
    width: stream?.width ?? 0,
    height: stream?.height ?? 0,
    codec,
    longGop: durationMs > LONG_GOP_SECONDS * 2000 && (maxKeyframeGapSeconds ?? Infinity) > LONG_GOP_SECONDS,
    unstableCodec: !DIRECT_CODECS.has(codec),
    bitrate: positiveNumber(stream?.bit_rate) || positiveNumber(parsed.format?.bit_rate),
    hasBFrames: positiveNumber(stream?.has_b_frames) > 0,
    maxKeyframeGapSeconds,
    frameRate: rationalFrameRate(stream?.avg_frame_rate) || rationalFrameRate(stream?.r_frame_rate) || 30,
    pixFmt: stream?.pix_fmt?.toLowerCase() ?? '',
    hasAlpha: hasAlphaChannel(stream?.pix_fmt, stream?.tags),
    hasAudio,
    ...(audioCodec ? { audioCodec } : {}),
  };
}

export function previewProxyReason(probe: PreviewSourceProbe, force: boolean): string | null {
  if (probe.hasAlpha) {
    // Opaque H.264 proxies strip alpha and turn transparent overlays black.
    // Downscale >720p or long-GOP transparent overlays into fast-seek 720p VP9+Alpha WebM proxies,
    // and leave lightweight <=720p short-GOP transparent streams untouched.
    if (probe.unstableCodec) return 'unstable-codec';
    const longEdge = Math.max(probe.width, probe.height);
    const shortEdge = Math.min(probe.width, probe.height);
    if (longEdge > 1280 || shortEdge > 720) return 'high-resolution-alpha';
    if (probe.longGop) return 'long-gop-alpha';
    return null;
  }
  if (force) return 'direct-preview-failed';
  if (probe.pixFmt && /(?:10|12|16)(?:le|be)|p010|p016/i.test(probe.pixFmt)) return 'high-bit-depth';
  const longEdge = Math.max(probe.width, probe.height);
  const shortEdge = Math.min(probe.width, probe.height);
  if (longEdge > 1920 || shortEdge > 1080) return 'high-resolution';
  if (probe.longGop) return 'long-gop';
  if (probe.unstableCodec) return 'unstable-codec';
  if (shortEdge >= 1080 && probe.durationMs >= 10_000 && probe.frameRate >= 48) return 'high-framerate-hd';
  if (shortEdge >= 1080 && probe.durationMs >= 30_000 && probe.bitrate >= HD_BITRATE_THRESHOLD) return 'high-hd-bitrate';
  if (shortEdge >= 1080 && probe.durationMs >= 20_000 && probe.hasBFrames
    && (probe.maxKeyframeGapSeconds ?? 0) >= 2) return 'long-hd-gop';
  return null;
}

export interface PreviewProxyEncodeOptions {
  resolution?: PreviewProxyResolution;
  sourceWidth?: number;
  sourceHeight?: number;
  audioCodec?: string;
  progressPipe?: boolean;
}

export function previewProxyEncodeArgs(
  file: string,
  output: string,
  encoder: H264Encoder = 'libx264',
  frameRate = 30,
  decodeArgs: readonly string[] = [],
  options: PreviewProxyEncodeOptions = {},
): string[] {
  const threads = String(Math.min(4, ffmpegThreadCount(), Math.max(2, Math.floor(availableParallelism() / 2))));
  const spec = previewProxySpec(options.resolution ?? '720p');
  const software = encoder === 'libx264';
  const encoding = software
    ? ['-c:v', encoder, '-preset', 'ultrafast', '-tune', 'fastdecode', '-crf', String(spec.softwareCrf), '-pix_fmt', 'yuv420p',
      '-maxrate', String(spec.peakBitrate), '-bufsize', String(spec.peakBitrate)]
    : h264EncodingArgs({ encoder, targetBitrate: spec.targetBitrate,
      maxBitrate: spec.peakBitrate, bufferSize: spec.peakBitrate });
  const profile = encoder === 'h264_amf' || encoder === 'h264_vaapi' ? 'constrained_baseline' : 'baseline';
  const needsScale = !(
    options.sourceWidth && options.sourceHeight
    && options.sourceWidth <= spec.maxWidth
    && options.sourceHeight <= spec.maxHeight
  );
  const filterChain = h264FilterChain(encoder, needsScale ? [spec.scaleFilter] : []);
  const audioArgs = options.audioCodec && COPYABLE_MP4_AUDIO_CODECS.has(options.audioCodec.toLowerCase())
    ? ['-c:a', 'copy']
    : ['-c:a', 'aac', '-b:a', '128k'];
  return [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
    ...h264GlobalArgs(encoder), '-filter_threads', threads, '-threads', threads, ...decodeArgs, '-i', file,
    '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn',
    ...(filterChain ? ['-vf', filterChain] : []),
    ...encoding,
    ...(encoder === 'h264_amf' ? ['-quality', 'speed'] : []),
    '-threads', threads, '-profile:v', profile, '-bf', '0',
    // Hardware encoders enforce keyframe cadence via GOP length; software libx264 uses force_key_frames.
    ...(software ? ['-force_key_frames', 'expr:gte(t,n_forced*0.5)'] : ['-g', String(Math.max(1, Math.floor(frameRate / 2)))]),
    '-movflags', '+faststart',
    ...(options.progressPipe ? ['-progress', 'pipe:1', '-nostats'] : []),
    ...audioArgs, output,
  ];
}

const disqualifiedAutoHardwareEncoders = new Set<H264Encoder>();
const verifiedHardwareEncoders = new Set<H264Encoder>();

export function previewAlphaProxyEncodeArgs(
  file: string,
  output: string,
  frameRate = 30,
  sourceCodec = '',
  resolution: PreviewProxyResolution = '720p',
  progressPipe = false,
): string[] {
  const threads = String(Math.min(4, ffmpegThreadCount(), Math.max(1, Math.floor(availableParallelism() / 4))));
  const keyframeInterval = String(Math.max(1, Math.floor(frameRate / 2)));
  const inputDecoder = sourceCodec === 'vp9' ? ['-c:v', 'libvpx-vp9'] : sourceCodec === 'vp8' ? ['-c:v', 'libvpx'] : [];
  const spec = previewProxySpec(resolution);
  return [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
    '-filter_threads', threads, '-threads', threads, ...inputDecoder, '-i', file,
    '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn',
    '-vf', spec.scaleFilter,
    '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p',
    '-metadata:s:v:0', 'alpha_mode=1', '-auto-alt-ref', '0',
    '-deadline', 'realtime', '-cpu-used', '6', '-row-mt', '1',
    '-tile-columns', '2', '-frame-parallel', '1',
    '-crf', '32', '-b:v', '0', '-g', keyframeInterval,
    '-threads', threads,
    ...(progressPipe ? ['-progress', 'pipe:1', '-nostats'] : []),
    '-c:a', 'libopus', '-b:a', '96k', output,
  ];
}

function createProgressLineHandler(
  durationMs: number | undefined,
  onProgress?: (progress: number) => void,
): ((line: string) => void) | undefined {
  if (!onProgress || !durationMs || durationMs <= 0) return undefined;
  let lastPct = -1;
  let lastEmitAt = 0;
  return (line: string) => {
    const match = line.match(/^out_time_us=(\d+)$/);
    if (!match) return;
    const outTimeUs = Number(match[1]);
    if (!Number.isFinite(outTimeUs) || outTimeUs < 0) return;
    const pct = Math.min(99, Math.max(0, Math.round(outTimeUs / (durationMs * 10))));
    const now = Date.now();
    if (pct > lastPct && (pct - lastPct >= 2 || now - lastEmitAt >= 250)) {
      lastPct = pct;
      lastEmitAt = now;
      onProgress(pct);
    }
  };
}

export async function buildPreviewProxy(file: string, output: string, signal: AbortSignal, {
  preferred, frameRate = 30, preserveAlpha = false, sourceCodec = '',
  resolution = '720p', sourceWidth, sourceHeight, audioCodec, durationMs, onProgress,
}: {
  preferred?: H264Encoder;
  frameRate?: number;
  preserveAlpha?: boolean;
  sourceCodec?: string;
  resolution?: PreviewProxyResolution;
  sourceWidth?: number;
  sourceHeight?: number;
  audioCodec?: string;
  durationMs?: number;
  onProgress?: (progress: number) => void;
} = {}): Promise<void> {
  if (signal.aborted) throw abortError();
  const ffmpeg = ffmpegBin();
  const progressHandler = createProgressLineHandler(durationMs, onProgress);
  const progressPipe = Boolean(progressHandler);
  if (preserveAlpha) {
    await runPreviewProcess(
      ffmpeg,
      previewAlphaProxyEncodeArgs(file, output, frameRate, sourceCodec, resolution, progressPipe),
      signal,
      PROXY_TIMEOUT_MS,
      progressHandler,
    );
    return;
  }
  const resolvedCandidate = preferred ?? await resolveH264Encoder(ffmpeg);
  const encoder = !preferred && disqualifiedAutoHardwareEncoders.has(resolvedCandidate) ? 'libx264' : resolvedCandidate;
  // On AMD AMF with <=1080p H.264, CPU decode avoids GPU->CPU->GPU roundtrip for CPU scaling
  // and keeps the hardware video decoder free for live preview playback.
  const skipHwDecodeForAmf = encoder === 'h264_amf'
    && sourceCodec === 'h264'
    && Math.max(sourceWidth ?? 0, sourceHeight ?? 0) <= 1920;
  const decodeArgs = encoder === 'libx264' || skipHwDecodeForAmf ? [] : await resolveHwDecodeArgs(ffmpeg, encoder);
  const deadline = Date.now() + PROXY_TIMEOUT_MS;
  const encodeOptions: PreviewProxyEncodeOptions = {
    resolution, sourceWidth, sourceHeight, audioCodec, progressPipe,
  };
  try {
    await runPreviewProcess(
      ffmpeg,
      previewProxyEncodeArgs(file, output, encoder, frameRate, decodeArgs, encodeOptions),
      signal,
      PROXY_TIMEOUT_MS,
      progressHandler,
    );
    if (encoder !== 'libx264' && !verifiedHardwareEncoders.has(encoder)) {
      const probe = await probePreviewSource(output, signal);
      const maxGap = 0.5 + 1 / frameRate + 0.001;
      const singleGopShortClip = probe.durationMs > 0 && probe.durationMs <= 600 && probe.maxKeyframeGapSeconds === null;
      if (probe.hasBFrames || (!singleGopShortClip && (probe.maxKeyframeGapSeconds === null || probe.maxKeyframeGapSeconds > maxGap))) {
        throw new Error('Hardware preview proxy has incompatible keyframe spacing or B-frames');
      }
      verifiedHardwareEncoders.add(encoder);
    }
  } catch (error) {
    if (encoder === 'libx264' || signal.aborted || Date.now() >= deadline) throw error;
    const isGlobalEncoderFailure = shouldFallbackH264Encoder(encoder, error)
      || /incompatible keyframe spacing/i.test(error instanceof Error ? error.message : String(error ?? ''));
    if (!preferred && isGlobalEncoderFailure) disqualifiedAutoHardwareEncoders.add(encoder);
    console.warn(`[preview-proxy] ${h264EncoderFallbackReason(encoder, error)}; falling back to libx264`);
    await unlink(output).catch(() => {});
    await runPreviewProcess(
      ffmpeg,
      previewProxyEncodeArgs(file, output, 'libx264', frameRate, [], encodeOptions),
      signal,
      Math.max(1, deadline - Date.now()),
      progressHandler,
    );
  }
}

interface PreviewHit {
  name: string;
  file: string;
  source: { size: number; mtimeMs: number };
}

interface PreviewProxyDependencies {
  resolve: (req: IncomingMessage, res: ServerResponse) => Promise<PreviewHit | null>;
  cachePath: (name: string, source: PreviewHit['source'], kind: string, ext: string) => string;
  atomicBuild: (path: string, build: (tmp: string) => Promise<void>) => Promise<void>;
  runDerivative: <T>(
    req: IncomingMessage,
    res: ServerResponse,
    key: string,
    work: (signal: AbortSignal) => Promise<T>,
    protectedPath?: string,
    retainUntilComplete?: boolean,
    priority?: 'high' | 'normal' | 'low',
  ) => Promise<T>;
  serveCached: (req: IncomingMessage, res: ServerResponse, path: string) => Promise<void>;
  sendJson: (res: ServerResponse, status: number, body: unknown) => void;
  handleError: (res: ServerResponse, label: string, error: unknown) => void;
  logError: (message: string) => void;
}

export type ProxyPayload = {
  source: Pick<PreviewSourceProbe, 'durationMs' | 'width' | 'height' | 'codec' | 'longGop'> & { src: string; hasAlpha: boolean; hasAudio?: boolean };
  proxy:
    | { status: 'not-needed'; reason: string }
    | { status: 'deferred'; reason: string }
    | { status: 'ready'; reason: string; previewSrc: string }
    | { status: 'failed'; reason: string; error: string; friendlyError?: string };
};

export function sourcePayload(src: string, probe: PreviewSourceProbe): ProxyPayload['source'] {
  return {
    src,
    durationMs: probe.durationMs,
    width: probe.width,
    height: probe.height,
    codec: probe.codec,
    longGop: probe.longGop,
    hasAlpha: Boolean(probe.hasAlpha),
    ...(typeof probe.hasAudio === 'boolean' ? { hasAudio: probe.hasAudio } : {}),
  };
}

export async function previousFailure(path: string): Promise<{ reason: string; error: string; friendlyError?: string } | null> {
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8')) as { reason?: string; error?: string; friendlyError?: string };
    if (typeof parsed?.reason === 'string' && typeof parsed?.error === 'string') {
      return {
        reason: parsed.reason,
        error: parsed.error,
        friendlyError: parsed.friendlyError ?? friendlyProxyError(parsed.error),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function readCachedProbe(path: string): Promise<PreviewSourceProbe | null> {
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8')) as Partial<PreviewSourceProbe>;
    if (
      typeof parsed?.durationMs === 'number'
      && typeof parsed?.width === 'number'
      && typeof parsed?.height === 'number'
      && typeof parsed?.codec === 'string'
      && typeof parsed?.longGop === 'boolean'
    ) {
      return parsed as PreviewSourceProbe;
    }
  } catch {
    // Re-probe if cache file is unreadable
  }
  return null;
}

export async function buildProxyFileUrl(
  src: string,
  proxyPath: string,
  preserveAlpha: boolean,
  resolution: PreviewProxyResolution,
): Promise<string> {
  const formatParam = preserveAlpha ? '&format=webm' : '';
  const resParam = resolution !== '720p' ? `&res=${resolution}` : '';
  const mtimeMs = (await stat(proxyPath)).mtimeMs;
  return `/api/preview-proxy-file?src=${encodeURIComponent(src)}${formatParam}${resParam}&revision=${Math.floor(mtimeMs)}`;
}

async function resolveProbeWithCache(
  req: IncomingMessage,
  res: ServerResponse,
  hit: PreviewHit,
  paths: {
    probe: string;
    standardProxy: string;
  },
  deps: PreviewProxyDependencies,
): Promise<PreviewSourceProbe> {
  const cached = await readCachedProbe(paths.probe);
  if (cached) return cached;
  return deps.runDerivative(req, res, `${paths.standardProxy}#probe`, async (signal) => {
    const again = await readCachedProbe(paths.probe);
    if (again) return again;
    const probed = await probePreviewSource(hit.file, signal);
    await deps.atomicBuild(paths.probe, (tmp) => writeFile(tmp, JSON.stringify(probed))).catch(() => undefined);
    return probed;
  }, paths.standardProxy, true, 'high');
}

async function createProxyPayloadFromProbe(
  probe: PreviewSourceProbe,
  hit: PreviewHit,
  src: string,
  force: boolean,
  probeOnly: boolean,
  resolution: PreviewProxyResolution,
  paths: {
    standardProxy: string;
    standardStatus: string;
    alphaProxy: string;
    alphaStatus: string;
  },
  deps: PreviewProxyDependencies,
  signal: AbortSignal,
): Promise<ProxyPayload> {
  const source = sourcePayload(src, probe);
  const reason = previewProxyReason(probe, force);
  if (!reason) {
    return {
      source,
      proxy: { status: 'not-needed', reason: probe.hasAlpha ? 'alpha-channel-preserved' : 'source-compatible' },
    };
  }
  const preserveAlpha = Boolean(probe.hasAlpha);
  const proxyPath = preserveAlpha ? paths.alphaProxy : paths.standardProxy;
  const statusPath = preserveAlpha ? paths.alphaStatus : paths.standardStatus;
  // A rebuilt file at the same URL can reuse a poisoned browser/decoder cache.
  // The revision changes only when this derivative is actually replaced.
  if (existsSync(proxyPath)) {
    return { source, proxy: { status: 'ready', reason, previewSrc: await buildProxyFileUrl(src, proxyPath, preserveAlpha, resolution) } };
  }
  const failed = await previousFailure(statusPath);
  if (failed) return { source, proxy: { status: 'failed', ...failed } };
  if (probeOnly && !force) {
    return { source, proxy: { status: 'deferred', reason: 'deferred-offscreen' } };
  }
  try {
    await deps.atomicBuild(proxyPath, (tmp) => buildPreviewProxy(hit.file, tmp, signal, {
      frameRate: probe.frameRate,
      preserveAlpha,
      sourceCodec: probe.codec,
      resolution,
      sourceWidth: probe.width,
      sourceHeight: probe.height,
      audioCodec: probe.audioCodec,
      durationMs: probe.durationMs,
    }));
    await unlink(statusPath).catch(() => {});
    return { source, proxy: { status: 'ready', reason, previewSrc: await buildProxyFileUrl(src, proxyPath, preserveAlpha, resolution) } };
  } catch (error) {
    if (signal.aborted) throw error;
    const message = error instanceof Error ? error.message : String(error);
    const friendlyError = friendlyProxyError(message);
    if (!isTransientProxyError(error, signal)) {
      await deps.atomicBuild(statusPath, (tmp) => writeFile(tmp, JSON.stringify({ reason, error: message, friendlyError })));
    }
    deps.logError(`[preview-proxy] ${message}`);
    return { source, proxy: { status: 'failed', reason, error: message, friendlyError } };
  }
}

export async function handlePreviewProxy(
  req: IncomingMessage,
  res: ServerResponse,
  deps: PreviewProxyDependencies,
): Promise<void> {
  try {
    const hit = await deps.resolve(req, res);
    if (!hit) return;
    const url = new URL(req.url ?? '/', 'http://localhost');
    const src = url.searchParams.get('src') ?? '';
    const retry = url.searchParams.get('retry') === '1';
    const force = url.searchParams.get('force') === '1' || retry;
    const probeOnly = !force && url.searchParams.get('probeOnly') === '1';
    const rawRes = url.searchParams.get('res');
    const resolution = rawRes ? normalizePreviewProxyResolution(rawRes) : getPreviewProxyResolution();
    const standardKind = previewProxyKindFor(resolution, false);
    const alphaKind = previewProxyKindFor(resolution, true);
    const paths = {
      probe: deps.cachePath(hit.name, hit.source, PREVIEW_PROBE_KIND, 'json'),
      standardProxy: deps.cachePath(hit.name, hit.source, standardKind, 'mp4'),
      standardStatus: deps.cachePath(hit.name, hit.source, `${standardKind}-status`, 'json'),
      alphaProxy: deps.cachePath(hit.name, hit.source, alphaKind, 'webm'),
      alphaStatus: deps.cachePath(hit.name, hit.source, `${alphaKind}-status`, 'json'),
    };
    if (retry) {
      // Only this source's derivative artifacts, never the master media.
      for (const path of [paths.probe, paths.standardStatus, paths.standardProxy, paths.alphaStatus, paths.alphaProxy]) {
        await unlink(path).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
        });
      }
    }
    const probe = await resolveProbeWithCache(req, res, hit, paths, deps);
    const source = sourcePayload(src, probe);
    const reason = previewProxyReason(probe, force);
    if (!reason) {
      if (!res.destroyed) {
        deps.sendJson(res, 200, {
          source,
          proxy: { status: 'not-needed', reason: probe.hasAlpha ? 'alpha-channel-preserved' : 'source-compatible' },
        });
      }
      return;
    }
    const preserveAlpha = Boolean(probe.hasAlpha);
    const proxyPath = preserveAlpha ? paths.alphaProxy : paths.standardProxy;
    const statusPath = preserveAlpha ? paths.alphaStatus : paths.standardStatus;
    if (existsSync(proxyPath)) {
      const previewSrc = await buildProxyFileUrl(src, proxyPath, preserveAlpha, resolution);
      if (!res.destroyed) deps.sendJson(res, 200, { source, proxy: { status: 'ready', reason, previewSrc } });
      return;
    }
    const failed = await previousFailure(statusPath);
    if (failed) {
      if (!res.destroyed) deps.sendJson(res, 200, { source, proxy: { status: 'failed', ...failed } });
      return;
    }
    if (probeOnly) {
      if (!res.destroyed) deps.sendJson(res, 200, { source, proxy: { status: 'deferred', reason: 'deferred-offscreen' } });
      return;
    }
    // Long proxy builds keep their bounded queue lease when the view disconnects.
    const transcodeKey = force ? `${paths.standardProxy}#force` : paths.standardProxy;
    const payload = await deps.runDerivative(req, res, transcodeKey, (signal) => (
      createProxyPayloadFromProbe(probe, hit, src, force, false, resolution, paths, deps, signal)
    ), paths.standardProxy, true, force ? 'high' : 'normal');
    if (!res.destroyed) deps.sendJson(res, 200, payload);
  } catch (error) {
    deps.handleError(res, 'preview-proxy', error);
  }
}

export async function handlePreviewProxyFile(
  req: IncomingMessage,
  res: ServerResponse,
  deps: PreviewProxyDependencies,
): Promise<void> {
  try {
    const hit = await deps.resolve(req, res);
    if (!hit) return;
    const url = new URL(req.url ?? '/', 'http://localhost');
    const isAlphaWebm = url.searchParams.get('format') === 'webm';
    const rawRes = url.searchParams.get('res');
    const resolution = rawRes ? normalizePreviewProxyResolution(rawRes) : '720p';
    const proxyPath = deps.cachePath(
      hit.name,
      hit.source,
      previewProxyKindFor(resolution, isAlphaWebm),
      isAlphaWebm ? 'webm' : 'mp4',
    );
    if (!existsSync(proxyPath)) {
      deps.sendJson(res, 404, { error: 'preview proxy is not ready' });
      return;
    }
    // Stream local proxy files directly without HTTP disk caching so concurrent
    // <video>/<audio> Range requests to the same proxy URL never serialize on
    // Chromium's HttpCache entry lock.
    res.setHeader('Cache-Control', 'no-store');
    await deps.serveCached(req, res, proxyPath);
  } catch (error) {
    deps.handleError(res, 'preview-proxy-file', error);
  }
}
