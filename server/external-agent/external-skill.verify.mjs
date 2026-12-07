import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const skillRoot = resolve(root, 'skills/zuoren-jiandao');
const skillPath = resolve(skillRoot, 'SKILL.md');
const skill = readFileSync(skillPath, 'utf8').replace(/\r\n?/g, '\n');

assert.match(skill, /^---\nname: zuoren-jiandao\ndescription:[\s\S]+?\n---/);
assert.ok(skill.split('\n').length <= 500, 'SKILL.md must stay within 500 lines');

const references = [...skill.matchAll(/`(references\/[^`]+\.md)`/g)].map((match) => match[1]);
assert.ok(references.length >= 4, 'SKILL.md must route to its reference docs');
for (const reference of references) {
  assert.ok(existsSync(resolve(skillRoot, reference)), `missing ${reference}`);
}

const skillVersion = /## Skill version\s+\n`([^`]+)`/.exec(skill)?.[1];
const mcp = readFileSync(resolve(root, 'server/external-agent/mcp.ts'), 'utf8');
const serverBaseline = /ZUOREN_SKILL_BASELINE = '([^']+)'/.exec(mcp)?.[1];
assert.ok(serverBaseline, 'ZUOREN_SKILL_BASELINE must be defined in server/external-agent/mcp.ts');
assert.equal(skillVersion, serverBaseline, 'skill version must match the MCP baseline');

// Drift guardrail: verify built-in explainer kits, paper presets, and core effects/transitions are documented.
const capabilitiesDoc = readFileSync(resolve(skillRoot, 'references/native-capabilities-and-params.md'), 'utf8');

const toolPolicy = readFileSync(resolve(root, 'src/agent/external-tool-policy.ts'), 'utf8');
const templateBlock = /SERVER_DIRECT_TEMPLATE_IDS[\s\S]*?new Set\(\[([\s\S]*?)\]\)/.exec(toolPolicy)?.[1] ?? '';
const kitIds = [...templateBlock.matchAll(/'(zuoren-explainer-[a-z0-9-]+)'/g)].map((m) => m[1]);
assert.ok(kitIds.length >= 8, 'expected at least 8 built-in explainer kits in external-tool-policy.ts');
for (const kitId of kitIds) {
  assert.ok(
    capabilitiesDoc.includes(kitId),
    `drift detected: built-in explainer kit "${kitId}" is missing from skills/zuoren-jiandao/references/native-capabilities-and-params.md`,
  );
}

const paperBackgrounds = readFileSync(resolve(root, 'src/editor/paperBackgrounds.ts'), 'utf8');
const presetsBlock = /PAPER_BACKGROUND_PRESETS[\s\S]*?const PRESET_MAP/.exec(paperBackgrounds)?.[0] ?? '';
const presetIds = [...presetsBlock.matchAll(/id:\s*'([^']+)'/g)].map((m) => m[1]);
assert.ok(presetIds.length >= 4, 'expected at least 4 paper presets in paperBackgrounds.ts');
for (const presetId of presetIds) {
  assert.ok(
    capabilitiesDoc.includes(presetId),
    `drift detected: paper preset "${presetId}" is missing from skills/zuoren-jiandao/references/native-capabilities-and-params.md`,
  );
}

for (const builtinId of [
  'builtin:fx-local-gaussian-blur',
  'builtin:tr-archival-line-wipe',
  'builtin:tr-ink-bleed',
]) {
  assert.ok(
    capabilitiesDoc.includes(builtinId),
    `drift detected: built-in asset "${builtinId}" is missing from skills/zuoren-jiandao/references/native-capabilities-and-params.md`,
  );
}

const knownErrors = readFileSync(resolve(skillRoot, 'references/known-errors.md'), 'utf8');
assert.match(knownErrors, /`list_edit_sessions`/);
assert.match(knownErrors, /`recover_edit_session`/);

// Privacy guardrail: ensure zero private/team channel rules or local personal asset paths leak into public skills.
function collectDocFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectDocFiles(full));
    else if (/\.(?:md|ya?ml)$/i.test(entry.name)) out.push(full);
  }
  return out;
}

const forbiddenPatterns = [
  /Pictures[\\/]素材/,
  /新中国史素材库/,
  /国际共产主义运动频道/,
  /中国现实频道/,
  /中国建国后历史频道/,
];
for (const file of collectDocFiles(skillRoot)) {
  const text = readFileSync(file, 'utf8');
  for (const pattern of forbiddenPatterns) {
    assert.equal(
      pattern.test(text),
      false,
      `privacy check failed: ${file} must not contain private pattern ${pattern}`,
    );
  }
}

console.log(`external skill verify: ok (${skillVersion}, ${references.length} references, ${kitIds.length} kits, ${presetIds.length} paper presets)`);
