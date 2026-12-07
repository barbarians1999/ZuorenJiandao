import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ffmpegBin, tileContactSheet } from './frame-grid.ts';

const execFileAsync = promisify(execFile);

async function makePng(outPath: string, source: string, pixFmt: string): Promise<Buffer> {
  await execFileAsync(ffmpegBin(), [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', source,
    '-frames:v', '1', '-update', '1', '-pix_fmt', pixFmt,
    outPath,
  ]);
  return readFile(outPath);
}

async function main(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'cc-frame-grid-verify-'));
  try {
    // 3 cells (mixing rgba & rgb24 PNGs) -> 2x2 grid with 1 blank pad cell (reproduces Bug #6).
    const cells = [
      { jpeg: await makePng(join(dir, 'c0.png'), 'testsrc2=s=1920x1080:d=1', 'rgba'), label: 'f0 · 0.0s' },
      { jpeg: await makePng(join(dir, 'c1.png'), 'color=c=gold:s=1920x1080:d=1', 'rgb24'), label: 'f30 · 1.0s' },
      { jpeg: await makePng(join(dir, 'c2.png'), 'testsrc=s=1920x1080:d=1', 'rgb24'), label: 'f60 · 2.0s' },
    ];
    const sheetBuf = await tileContactSheet(cells, { cellWidth: 320 });
    assert.ok(sheetBuf.byteLength > 4000, `expected non-trivial contact sheet JPEG, got ${sheetBuf.byteLength} bytes`);

    const sheetPath = join(dir, 'sheet.jpg');
    await writeFile(sheetPath, sheetBuf);

    // Measure luminance & dimensions via ffmpeg signalstats.
    let probeOutput = '';
    try {
      const res = await execFileAsync(ffmpegBin(), [
        '-nostdin', '-hide_banner', '-i', sheetPath,
        '-vf', 'signalstats,metadata=print:file=-',
        '-f', 'null', '-',
      ], { encoding: 'utf8' });
      probeOutput = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string };
      probeOutput = `${e.stdout ?? ''}\n${e.stderr ?? ''}`;
    }

    assert.match(probeOutput, /\b640x360\b/, '2x2 grid of 320x180 cells must be 640x360');
    const yavgMatch = /lavfi\.signalstats\.YAVG=([0-9.]+)/.exec(probeOutput);
    const ymaxMatch = /lavfi\.signalstats\.YMAX=([0-9.]+)/.exec(probeOutput);
    const yavg = yavgMatch ? Number(yavgMatch[1]) : 0;
    const ymax = ymaxMatch ? Number(ymaxMatch[1]) : 0;
    assert.ok(yavg > 20, `contact sheet must not be black (YAVG=${yavg})`);
    assert.ok(ymax > 100, `contact sheet must contain bright frame pixels (YMAX=${ymax})`);

    console.log(`✓ frame-grid.verify: 3-cell 2x2 contact sheet non-black ok (${sheetBuf.byteLength} bytes, YAVG=${yavg.toFixed(1)}, YMAX=${ymax})`);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

void main();
