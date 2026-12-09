import assert from 'node:assert/strict';
import {
  defaultBitrateModeForQuality,
  exportResolutionForCanvas,
  qualityPolicy,
  shouldAutoRequestPreviewProxy,
  shouldPreferMasterPreview,
} from './qualityPolicy';

assert.equal(qualityPolicy('master').allowOptimizeOnIngest, false);
assert.equal(qualityPolicy('master').previewPreferMaster, true);
assert.equal(qualityPolicy('master').defaultBitrateMode, 'high');
assert.equal(qualityPolicy('balanced').previewPreferMaster, false);
assert.equal(qualityPolicy('balanced').defaultBitrateMode, 'auto');

assert.equal(exportResolutionForCanvas({ width: 3840, height: 2160 }, 'master'), '4k');
assert.equal(exportResolutionForCanvas({ width: 1920, height: 1080 }, 'master'), '1080p');
assert.equal(exportResolutionForCanvas({ width: 1920, height: 1080 }, 'balanced'), '1080p');
assert.equal(exportResolutionForCanvas({ width: 1280, height: 720 }, 'balanced'), '720p');
assert.equal(exportResolutionForCanvas({ width: 1280, height: 720 }, 'master'), '720p');
// Master never defaults an HD canvas down to 480p
assert.equal(exportResolutionForCanvas({ width: 854, height: 480 }, 'master'), '480p');
assert.equal(exportResolutionForCanvas({ width: 854, height: 480 }, 'balanced'), '480p');

assert.equal(defaultBitrateModeForQuality('master'), 'high');
assert.equal(defaultBitrateModeForQuality('balanced'), 'auto');
assert.equal(shouldAutoRequestPreviewProxy('master', 'proxy'), true);
assert.equal(shouldAutoRequestPreviewProxy('balanced', 'proxy'), true);
assert.equal(shouldAutoRequestPreviewProxy('master', 'auto'), true, 'legacy auto migrates to smart proxy');
assert.equal(shouldAutoRequestPreviewProxy('balanced', 'original'), false);
assert.equal(shouldAutoRequestPreviewProxy('balanced'), true);
assert.equal(shouldPreferMasterPreview('master', 'proxy'), false);
assert.equal(shouldPreferMasterPreview('balanced', 'original'), true);
assert.equal(shouldPreferMasterPreview('master', 'original'), true);

console.log('qualityPolicy.verify: ok');

const storage = new Map<string, string>();
storage.set('cc.previewSource.v1', 'auto');
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => storage.set(key, value),
} });
const firstSession = await import(new URL('./qualityPolicy.ts?session=first', import.meta.url).href);
assert.equal(firstSession.getPreviewSourceMode(), 'proxy', 'legacy stored auto normalizes to proxy');
firstSession.setPreviewSourceMode('original');
assert.equal(storage.get('cc.previewSource.v1'), 'original');
const reopenedSession = await import(new URL('./qualityPolicy.ts?session=reopened', import.meta.url).href);
assert.equal(reopenedSession.getPreviewSourceMode(), 'original', 'stored choice survives module/session restart');

const freshStorage = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (key: string) => freshStorage.get(key) ?? null,
  setItem: (key: string, value: string) => freshStorage.set(key, value),
} });
const freshSession = await import(new URL('./qualityPolicy.ts?session=fresh', import.meta.url).href);
assert.equal(freshSession.getPreviewSourceMode(), 'proxy');
freshSession.setPreviewSourceMode('proxy');
assert.equal(freshStorage.get('cc.previewSource.v1'), 'proxy', 'explicit setPreviewSourceMode writes default proxy choice to localStorage');
