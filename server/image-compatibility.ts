import { open, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { ffmpegBin, ffprobeBin } from './media-binaries.ts';
import { uploadDir } from './media-dir.ts';
import { ffmpegThreadArgs, spawnMediaProcess } from './media-process.ts';
import { hasAlphaPixelFormat } from '../desktop/local-media-import.ts';

export type ImageMagicKind =
  | 'jpeg'
  | 'png'
  | 'gif'
  | 'webp'
  | 'bmp'
  | 'tiff'
  | 'avif'
  | 'heic'
  | 'psd'
  | 'text_or_html'
  | 'unknown';

export class ImageCompatibilityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImageCompatibilityError';
  }
}

export interface ImageCompatibilityResult {
  readonly path: string;
  readonly outputPath: string;
  readonly normalized: boolean;
  readonly reason: string;
  readonly width: number;
  readonly height: number;
  readonly magic: ImageMagicKind;
  readonly codec?: string;
}

export async function inspectImageHeader(filePath: string): Promise<ImageMagicKind> {
  const handle = await open(filePath, 'r');
  try {
    const buf = Buffer.alloc(64);
    const { bytesRead } = await handle.read(buf, 0, 64, 0);
    if (bytesRead <= 0) return 'unknown';
    const slice = buf.subarray(0, bytesRead);

    if (slice.length >= 3 && slice[0] === 0xff && slice[1] === 0xd8 && slice[2] === 0xff) {
      return 'jpeg';
    }
    if (
      slice.length >= 8
      && slice[0] === 0x89 && slice[1] === 0x50 && slice[2] === 0x4e && slice[3] === 0x47
      && slice[4] === 0x0d && slice[5] === 0x0a && slice[6] === 0x1a && slice[7] === 0x0a
    ) {
      return 'png';
    }
    if (slice.length >= 6) {
      const head6 = slice.subarray(0, 6).toString('ascii');
      if (head6 === 'GIF87a' || head6 === 'GIF89a') return 'gif';
    }
    if (
      slice.length >= 12
      && slice.subarray(0, 4).toString('ascii') === 'RIFF'
      && slice.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return 'webp';
    }
    if (slice.length >= 2 && slice[0] === 0x42 && slice[1] === 0x4d) {
      return 'bmp';
    }
    if (
      slice.length >= 4
      && ((slice[0] === 0x49 && slice[1] === 0x49 && (slice[2] === 0x2a || slice[2] === 0x2b) && slice[3] === 0x00)
        || (slice[0] === 0x4d && slice[1] === 0x4d && slice[2] === 0x00 && (slice[3] === 0x2a || slice[3] === 0x2b)))
    ) {
      return 'tiff';
    }
    if (slice.length >= 12 && slice.subarray(4, 8).toString('ascii') === 'ftyp') {
      const brand = slice.subarray(8, 12).toString('ascii').toLowerCase();
      if (brand === 'avif' || brand === 'avis') return 'avif';
      if (['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand)) return 'heic';
    }
    if (slice.length >= 4 && slice.subarray(0, 4).toString('ascii') === '8BPS') {
      return 'psd';
    }
    const textLead = slice.toString('utf8').trimStart().toLowerCase();
    if (
      textLead.startsWith('<!doctype')
      || textLead.startsWith('<html')
      || textLead.startsWith('<?xml')
      || textLead.startsWith('<svg')
      || textLead.startsWith('{')
    ) {
      return 'text_or_html';
    }
    return 'unknown';
  } finally {
    await handle.close();
  }
}

function runMediaCommand(
  command: string,
  args: readonly string[],
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<string> {
  if (signal?.aborted) {
    return Promise.reject(signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'));
  }
  return new Promise((resolve, reject) => {
    const child = spawnMediaProcess(command, [...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (err?: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve(stdout);
    };
    const onAbort = (): void => {
      child.kill('SIGKILL');
      finish(signal?.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(new Error(`${command} timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
    child.stdout?.on('data', (chunk: Buffer) => { stdout += String(chunk); });
    child.stderr?.on('data', (chunk: Buffer) => { stderr = `${stderr}${String(chunk)}`.slice(-4_000); });
    child.once('error', (error) => finish(error));
    child.once('close', (code) => {
      if (code === 0) finish();
      else finish(new Error(`${command} exited ${code}: ${stderr.slice(-500)}`));
    });
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isBrowserNativeImage(magic: ImageMagicKind, codecName: string, pixFmt: string): boolean {
  const codec = codecName.toLowerCase();
  const fmt = pixFmt.toLowerCase();
  if (magic === 'jpeg' && codec === 'mjpeg') {
    return !fmt.includes('cmyk') && !fmt.includes('ycck');
  }
  if (magic === 'png' && codec === 'png') return true;
  if (magic === 'webp' && codec === 'webp') return true;
  if (magic === 'gif' && codec === 'gif') return true;
  if (magic === 'bmp' && codec === 'bmp') return true;
  if (magic === 'avif' && codec === 'av1') return true;
  return false;
}

/**
 * Verify true file magic bytes and codec compatibility with Chromium `<img>`,
 * automatically transcoding disguised or unsupported image containers (e.g. a TIFF
 * saved with a `.jpg` extension, or CMYK JPEGs) into browser-native JPEG/PNG.
 */
export async function ensureBrowserCompatibleImage(
  inputPath: string,
  publicSrc: string,
  options: {
    uploadsDirectory?: string;
    signal?: AbortSignal;
  } = {},
): Promise<ImageCompatibilityResult> {
  const info = await stat(inputPath).catch(() => null);
  if (!info || !info.isFile() || info.size <= 0) {
    throw new ImageCompatibilityError('图片文件不存在或为空文件。');
  }

  const magic = await inspectImageHeader(inputPath);
  if (magic === 'text_or_html') {
    throw new ImageCompatibilityError('文件实际内容为文本或网页代码，而非有效图片（请检查下载来源或后缀名）。');
  }

  let probeRaw: string;
  try {
    probeRaw = await runMediaCommand(ffprobeBin(), [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=codec_name,pix_fmt,width,height',
      '-of', 'json', inputPath,
    ], 15_000, options.signal);
  } catch (error) {
    throw new ImageCompatibilityError(
      `图片无法被解码器识别（文件可能已损坏或格式无效）：${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const parsed = JSON.parse(probeRaw) as {
    streams?: Array<{ codec_name?: string; pix_fmt?: string; width?: number; height?: number }>;
  };
  const stream = parsed.streams?.[0];
  const width = Number(stream?.width ?? 0);
  const height = Number(stream?.height ?? 0);
  const codec = String(stream?.codec_name ?? '').trim();
  const pixFmt = String(stream?.pix_fmt ?? '').trim();

  if (!stream || !Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
    throw new ImageCompatibilityError('图片缺少有效的画面分辨率，无法用于剪辑与导出。');
  }

  if (isBrowserNativeImage(magic, codec, pixFmt)) {
    return {
      path: publicSrc,
      outputPath: inputPath,
      normalized: false,
      reason: 'browser-native image',
      width,
      height,
      magic,
      codec,
    };
  }

  const targetDir = options.uploadsDirectory ?? uploadDir();
  const stem = basename(publicSrc, extname(publicSrc)) || basename(inputPath, extname(inputPath));
  const needsAlpha = hasAlphaPixelFormat(pixFmt);
  const outExt = needsAlpha ? 'png' : 'jpg';
  const outName = `${stem}.compat.${outExt}`;
  const outPath = join(targetDir, outName);

  const encodeArgs = needsAlpha
    ? ['-hide_banner', '-loglevel', 'error', '-y', ...ffmpegThreadArgs(), '-i', inputPath, '-frames:v', '1', '-pix_fmt', 'rgba', outPath]
    : ['-hide_banner', '-loglevel', 'error', '-y', ...ffmpegThreadArgs(), '-i', inputPath, '-frames:v', '1', '-pix_fmt', 'yuvj420p', '-q:v', '2', outPath];

  await runMediaCommand(ffmpegBin(), encodeArgs, 60_000, options.signal);
  return {
    path: `/media/uploads/${outName}`,
    outputPath: outPath,
    normalized: true,
    reason: `transcoded non-native image (${magic}/${codec || 'unknown'}) to ${outExt}`,
    width,
    height,
    magic,
    codec,
  };
}
