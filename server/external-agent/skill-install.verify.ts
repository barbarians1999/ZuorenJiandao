import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  inspectBundledSkill,
  installBundledSkill,
  parseSkillVersion,
  resolveBundledSkillSource,
  SKILL_NAME,
  uninstallBundledSkill,
} from './skill-install.ts';

async function writeBundle(dir: string, version: string, refContent: string): Promise<void> {
  await mkdir(join(dir, 'references'), { recursive: true });
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(
    join(dir, 'SKILL.md'),
    `---\nname: ${SKILL_NAME}\ndescription: test\n---\n\n## Skill version\n\n\`${version}\`\n`,
    'utf8',
  );
  await writeFile(join(dir, 'references', 'guide.md'), refContent, 'utf8');
  await writeFile(join(dir, 'assets', 'icon.bin'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
}

async function main(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'occ-skill-install-'));
  try {
    assert.equal(parseSkillVersion('## Skill version\r\n\r\n`0.6.10.1`\r\n'), '0.6.10.1');

    const homeBoth = join(root, 'home-both');
    const resources = join(root, 'resources');
    const repo = join(root, 'repo');

    // 1. Source missing -> unavailable
    const missing = await inspectBundledSkill({
      home: homeBoth,
      resourcesPath: join(root, 'no-res'),
      repoRoot: join(root, 'no-repo'),
    });
    assert.equal(missing.status, 'unavailable');
    assert.equal(missing.bundledVersion, null);

    // Source resolution prefers packaged resources/skills over dev repo skills
    const packagedSkillDir = join(resources, 'skills', SKILL_NAME);
    const devSkillDir = join(repo, 'skills', SKILL_NAME);
    await writeBundle(packagedSkillDir, '0.6.10.1', '# Guide v1\n');
    await writeBundle(devSkillDir, '0.6.10.0', '# Dev guide\n');
    assert.equal(
      resolveBundledSkillSource({ resourcesPath: resources, repoRoot: repo })?.mode,
      'packaged',
    );
    assert.equal(
      resolveBundledSkillSource({ resourcesPath: join(root, 'no-res'), repoRoot: repo })?.mode,
      'dev',
    );

    // 2. Fresh home with both Antigravity & Codex + sibling private skills
    const antigravityPrivate = join(homeBoth, '.gemini', 'config', 'skills', 'zuoren-narrated-video-workflow');
    const codexPrivate = join(homeBoth, '.codex', 'skills', 'my-private-skill');
    await mkdir(antigravityPrivate, { recursive: true });
    await mkdir(codexPrivate, { recursive: true });
    await writeFile(join(antigravityPrivate, 'SKILL.md'), '# Private Team Workflow\n', 'utf8');
    await writeFile(join(codexPrivate, 'SKILL.md'), '# Private Codex Skill\n', 'utf8');

    const optsBoth = { home: homeBoth, resourcesPath: resources, repoRoot: repo };
    const before = await inspectBundledSkill(optsBoth);
    assert.equal(before.status, 'not-installed');
    assert.equal(before.clients.every((c) => c.detected && c.status === 'not-installed'), true);

    // 3. Install syncs both clients and leaves sibling private skills untouched
    const installed = await installBundledSkill(optsBoth);
    assert.equal(installed.ok, true);
    assert.equal(installed.status, 'up-to-date');
    assert.deepEqual(installed.syncedClients, ['antigravity', 'codex']);
    assert.equal(
      await readFile(join(antigravityPrivate, 'SKILL.md'), 'utf8'),
      '# Private Team Workflow\n',
    );
    assert.equal(
      await readFile(join(codexPrivate, 'SKILL.md'), 'utf8'),
      '# Private Codex Skill\n',
    );

    const meta = JSON.parse(
      await readFile(join(homeBoth, '.codex', 'skills', SKILL_NAME, '.zuoren-skill-meta.json'), 'utf8'),
    ) as { name: string; version: string; contentHash: string };
    assert.equal(meta.name, SKILL_NAME);
    assert.equal(meta.version, '0.6.10.1');
    assert.equal(meta.contentHash, installed.bundledHash);

    // 4. Updating a bundled reference file (even with same version) marks installed clients as outdated
    await writeBundle(packagedSkillDir, '0.6.10.1', '# Guide v1 + new parameter\n');
    const afterContentDrift = await inspectBundledSkill(optsBoth);
    assert.equal(afterContentDrift.status, 'outdated');
    assert.equal(afterContentDrift.clients.every((c) => c.status === 'outdated'), true);

    // Version bump also marks outdated and re-install brings back to up-to-date
    await writeBundle(packagedSkillDir, '0.6.11.0', '# Guide v2\n');
    assert.equal((await inspectBundledSkill(optsBoth)).status, 'outdated');
    const updated = await installBundledSkill(optsBoth);
    assert.equal(updated.ok, true);
    assert.equal(updated.status, 'up-to-date');
    assert.equal(updated.bundledVersion, '0.6.11.0');

    // 5. Partial detection (only Antigravity present, Codex absent)
    const homePartial = join(root, 'home-partial');
    await mkdir(join(homePartial, '.gemini', 'config'), { recursive: true });
    const optsPartial = { home: homePartial, resourcesPath: resources, repoRoot: repo };
    const partialInstall = await installBundledSkill(optsPartial);
    assert.equal(partialInstall.ok, true);
    assert.deepEqual(partialInstall.syncedClients, ['antigravity']);
    assert.equal(partialInstall.status, 'up-to-date');
    assert.equal(existsSync(join(homePartial, '.codex')), false);

    // 6. Clean machine with neither client detected syncs both when explicitly installed
    const homeClean = join(root, 'home-clean');
    await mkdir(homeClean, { recursive: true });
    const optsClean = { home: homeClean, resourcesPath: resources, repoRoot: repo };
    const cleanInstall = await installBundledSkill(optsClean);
    assert.equal(cleanInstall.ok, true);
    assert.deepEqual(cleanInstall.syncedClients, ['antigravity', 'codex']);
    assert.equal(cleanInstall.status, 'up-to-date');

    // 7. Uninstall removes only zuoren-jiandao and preserves sibling private skills
    const uninstalled = await uninstallBundledSkill(optsBoth);
    assert.equal(uninstalled.ok, true);
    assert.equal(uninstalled.status, 'not-installed');
    assert.deepEqual(uninstalled.removedClients, ['antigravity', 'codex']);
    assert.equal(existsSync(join(antigravityPrivate, 'SKILL.md')), true);
    assert.equal(existsSync(join(codexPrivate, 'SKILL.md')), true);
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
  console.log('✓ skill-install: source resolution, Antigravity+Codex sync, drift detection & sibling preservation verified');
}

void main();
