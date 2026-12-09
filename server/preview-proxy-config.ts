import { getKey } from './keystore.ts';

export type PreviewProxyResolution = '720p' | '540p';

export const DEFAULT_PROXY_MAX_GB = 10;
export const DEFAULT_PROXY_TTL_DAYS = 30;
export const DEFAULT_TIMELINE_CACHE_MAX_BYTES = 1024 * 1024 * 1024;
const GIB = 1024 * 1024 * 1024;

export function normalizePreviewProxyResolution(value: unknown): PreviewProxyResolution {
  return value === '540p' ? '540p' : '720p';
}

export function getPreviewProxyResolution(): PreviewProxyResolution {
  return normalizePreviewProxyResolution(getKey('PREVIEW_PROXY_RESOLUTION'));
}

export function getPreviewProxyMaxGb(): number {
  const raw = Number(getKey('PREVIEW_PROXY_MAX_GB'));
  return Number.isInteger(raw) && raw >= 1 && raw <= 500 ? raw : DEFAULT_PROXY_MAX_GB;
}

export function getPreviewProxyMaxBytes(): number {
  const override = Number(process.env.MEDIA_PREVIEW_MAX_BYTES);
  if (Number.isFinite(override) && override > 0) return Math.floor(override);
  return getPreviewProxyMaxGb() * GIB;
}

export function getTimelineAssetCacheMaxBytes(): number {
  const override = Number(process.env.MEDIA_PREVIEW_MAX_BYTES);
  if (Number.isFinite(override) && override > 0) return Math.floor(override);
  return DEFAULT_TIMELINE_CACHE_MAX_BYTES;
}

export function getPreviewProxyTtlDays(): number {
  const raw = getKey('PREVIEW_PROXY_TTL_DAYS').trim();
  if (!raw) return DEFAULT_PROXY_TTL_DAYS;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 3650 ? parsed : DEFAULT_PROXY_TTL_DAYS;
}
