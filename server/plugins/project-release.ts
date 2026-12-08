import type { Plugin } from 'vite';
import {
  PROJECT_LATEST_RELEASE_ROUTE,
  PROJECT_LATEST_RELEASE_URL,
  PROJECT_REPOSITORY_URL,
} from '../../shared/project-repository.ts';
import { proxyDispatcher } from '../outbound-proxy.ts';

export type FallbackReleaseFetcher = (
  input: string,
  init?: RequestInit,
) => Promise<{ url?: string }>;

export interface FetchLatestReleaseTagOptions {
  fetcher?: typeof fetch;
  electronFetcher?: FallbackReleaseFetcher;
  repositoryUrl?: string;
  latestReleaseUrl?: string;
  timeoutMs?: number;
}

export function extractReleaseTagFromUrl(
  location: string,
  repositoryUrl: string = PROJECT_REPOSITORY_URL,
): string | null {
  const trimmed = location.trim();
  if (!trimmed) return null;
  try {
    const repoUrl = new URL(repositoryUrl);
    const resolved = new URL(trimmed, `${repositoryUrl}/releases/latest`);
    const repoPath = repoUrl.pathname.replace(/\/+$/, '');
    const prefix = `${repoPath}/releases/tag/`.toLowerCase();
    if (!resolved.pathname.toLowerCase().startsWith(prefix)) return null;
    const rawTag = resolved.pathname.slice(prefix.length).replace(/\/+$/, '');
    if (!rawTag || rawTag.includes('/')) return null;
    const decoded = decodeURIComponent(rawTag).trim();
    return decoded || null;
  } catch {
    return null;
  }
}

async function resolveElectronFetch(): Promise<FallbackReleaseFetcher | null> {
  if (!process.versions.electron) return null;
  try {
    const electron = await import('electron');
    const netFetch = electron.net?.fetch;
    return typeof netFetch === 'function'
      ? (input, init) => netFetch(input, init)
      : null;
  } catch {
    return null;
  }
}

export async function fetchLatestReleaseTag(
  options: FetchLatestReleaseTagOptions = {},
): Promise<string> {
  const {
    fetcher = globalThis.fetch,
    electronFetcher,
    repositoryUrl = PROJECT_REPOSITORY_URL,
    latestReleaseUrl = PROJECT_LATEST_RELEASE_URL,
    timeoutMs = 8_000,
  } = options;

  try {
    // GitHub exposes the latest stable release as a redirect, without the REST API quota.
    const dispatcher = fetcher === globalThis.fetch ? proxyDispatcher() : undefined;
    const response = await fetcher(latestReleaseUrl, {
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      ...(dispatcher ? { dispatcher } : {}),
    } as RequestInit);
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      const tag = location ? extractReleaseTagFromUrl(location, repositoryUrl) : null;
      if (tag) return tag;
    }
  } catch {
    // Fall through to Electron system-proxy fetch if running inside Electron.
  }

  const fallbackFetch = electronFetcher ?? (await resolveElectronFetch());
  if (fallbackFetch) {
    try {
      const response = await fallbackFetch(latestReleaseUrl, {
        method: 'HEAD',
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
      });
      const tag = response.url ? extractReleaseTagFromUrl(response.url, repositoryUrl) : null;
      if (tag) return tag;
    } catch {
      // Handled by final throw below.
    }
  }

  throw new Error('Missing release tag');
}

export function projectReleasePlugin(): Plugin {
  return {
    name: 'zuoren-project-release',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const pathname = (req.url ?? '').split('?')[0];
        if (req.method !== 'GET' || pathname !== PROJECT_LATEST_RELEASE_ROUTE) return next();

        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', 'application/json');
        if (process.env.CC_SMOKE === '1') {
          res.statusCode = 503;
          res.end(JSON.stringify({ error: 'Update check disabled in smoke mode' }));
          return;
        }
        try {
          const tag = await fetchLatestReleaseTag();
          res.end(JSON.stringify({ tag_name: tag }));
        } catch {
          res.statusCode = 502;
          res.end(JSON.stringify({ error: 'Unable to fetch the latest release tag from GitHub' }));
        }
      });
    },
  };
}
