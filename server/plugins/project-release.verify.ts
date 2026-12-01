import assert from 'node:assert/strict';
import {
  extractReleaseTagFromUrl,
  fetchLatestReleaseTag,
} from './project-release.ts';

assert.equal(
  extractReleaseTagFromUrl('https://github.com/barbarians1999/ZuorenJiandao/releases/tag/v0.6.1'),
  'v0.6.1',
);
assert.equal(
  extractReleaseTagFromUrl('/barbarians1999/ZuorenJiandao/releases/tag/v0.6.2'),
  'v0.6.2',
);
assert.equal(
  extractReleaseTagFromUrl('/BARBARIANS1999/zuorenjiandao/releases/tag/v0.6.3'),
  'v0.6.3',
);
assert.equal(
  extractReleaseTagFromUrl('https://github.com/barbarians1999/ZuorenJiandao/releases/tag/v0.6.4?foo=1#bar'),
  'v0.6.4',
);

for (const invalid of [
  '',
  'https://github.com/barbarians1999/ZuorenJiandao/releases',
  'https://github.com/barbarians1999/ZuorenJiandao/releases/tag/',
  'https://github.com/barbarians1999/ZuorenJiandao/releases/tag/v0.6.1/extra',
  'https://github.com/other/repo/releases/tag/v1.0.0',
]) {
  assert.equal(extractReleaseTagFromUrl(invalid), null, `invalid release URL must return null: ${invalid}`);
}

const directTag = await fetchLatestReleaseTag({
  fetcher: async () => new Response(null, {
    status: 302,
    headers: {
      location: 'https://github.com/barbarians1999/ZuorenJiandao/releases/tag/v0.6.1',
    },
  }),
});
assert.equal(directTag, 'v0.6.1');

const fallbackTag = await fetchLatestReleaseTag({
  fetcher: async () => {
    throw new Error('direct network blocked');
  },
  electronFetcher: async () => ({
    url: 'https://github.com/barbarians1999/ZuorenJiandao/releases/tag/v0.6.2',
  }) as Response,
});
assert.equal(fallbackTag, 'v0.6.2');

await assert.rejects(
  fetchLatestReleaseTag({
    fetcher: async () => new Response(null, { status: 200 }),
    electronFetcher: async () => ({ url: 'https://github.com/barbarians1999/ZuorenJiandao/releases' }) as Response,
  }),
  /Missing release tag/,
);

console.log('project-release.verify: tag extraction, redirect check, and Electron fallback OK');
