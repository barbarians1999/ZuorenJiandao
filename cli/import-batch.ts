import { existsSync, statSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { ZrjdError, type ZrjdMcpClient } from './mcp-client.ts';

const DEFAULT_MEDIA_EXTENSIONS = new Set([
  '.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v',
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg',
  '.wav', '.mp3', '.flac', '.m4a', '.aac', '.ogg',
]);

export interface ImportBatchOptions {
  readonly projectId?: string;
  readonly paths: readonly string[];
  readonly manifestPath?: string;
  readonly recursive?: boolean;
  readonly extensions?: readonly string[];
  readonly offline?: boolean;
  readonly dryRun?: boolean;
  readonly commit?: boolean;
  readonly outPath?: string;
  readonly snapshot?: string;
  readonly quiet?: boolean;
}

export interface ImportedAssetRecord {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly src?: string;
  readonly durationInFrames?: number;
  readonly width?: number | null;
  readonly height?: number | null;
}

export interface ImportBatchResult {
  readonly ok: true;
  readonly projectId: string;
  readonly committed: boolean;
  readonly dryRun: boolean;
  readonly requestedCount: number;
  readonly importedCount: number;
  readonly duplicateCount: number;
  readonly imported: readonly ImportedAssetRecord[];
  readonly unsupportedFiles: readonly unknown[];
  readonly errors: readonly unknown[];
  readonly editSessionId?: string;
}

function normalizeExtensions(exts?: readonly string[]): Set<string> {
  if (!exts?.length) return DEFAULT_MEDIA_EXTENSIONS;
  return new Set(
    exts
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean)
      .map((e) => (e.startsWith('.') ? e : `.${e}`)),
  );
}

async function collectDirectoryFiles(
  dirPath: string,
  recursive: boolean,
  allowedExts: ReadonlySet<string>,
): Promise<string[]> {
  const entries = await readdir(dirPath, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const collected: string[] = [];
  for (const entry of entries) {
    const full = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (recursive) {
        collected.push(...await collectDirectoryFiles(full, true, allowedExts));
      }
      continue;
    }
    if (entry.isFile() && allowedExts.has(extname(entry.name).toLowerCase())) {
      collected.push(full);
    }
  }
  return collected;
}

export async function resolveImportPaths(options: {
  readonly paths: readonly string[];
  readonly manifestPath?: string;
  readonly recursive?: boolean;
  readonly extensions?: readonly string[];
}): Promise<string[]> {
  const allowedExts = normalizeExtensions(options.extensions);
  const rawInputs: string[] = [...options.paths];

  if (options.manifestPath) {
    const manifestAbs = resolve(options.manifestPath);
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(manifestAbs, 'utf8'));
    } catch (error) {
      throw new ZrjdError(
        'invalid-manifest',
        `无法解析导入清单 ${manifestAbs}：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).paths)
        ? (parsed as Record<string, unknown>).paths as unknown[]
        : null;
    if (!list) {
      throw new ZrjdError('invalid-manifest', '导入清单必须是路径数组或包含 "paths" 数组的对象。');
    }
    for (const entry of list) {
      if (typeof entry === 'string' && entry.trim()) rawInputs.push(entry.trim());
    }
  }

  if (!rawInputs.length) {
    throw new ZrjdError('missing-paths', '请提供至少一个本地文件、文件夹路径或 --manifest 清单。');
  }

  const seen = new Set<string>();
  const resolved: string[] = [];
  for (const item of rawInputs) {
    const abs = resolve(item);
    if (!existsSync(abs)) {
      throw new ZrjdError('path-not-found', `找不到本地路径：${abs}`);
    }
    const st = statSync(abs);
    if (st.isDirectory()) {
      const files = await collectDirectoryFiles(abs, Boolean(options.recursive), allowedExts);
      for (const file of files) {
        if (!seen.has(file)) {
          seen.add(file);
          resolved.push(file);
        }
      }
    } else if (st.isFile()) {
      if (!seen.has(abs)) {
        seen.add(abs);
        resolved.push(abs);
      }
    }
  }

  if (!resolved.length) {
    throw new ZrjdError('no-media-found', '指定路径下未找到符合格式的媒体文件。');
  }
  return resolved;
}

export async function runImportBatch(
  client: ZrjdMcpClient,
  options: ImportBatchOptions,
): Promise<ImportBatchResult> {
  const files = await resolveImportPaths({
    paths: options.paths,
    manifestPath: options.manifestPath,
    recursive: options.recursive,
    extensions: options.extensions,
  });

  if (!options.projectId?.trim()) {
    throw new ZrjdError('missing-project', '请通过 --project <id> 指定要导入素材的目标工程。');
  }
  const projectId = options.projectId.trim();

  await client.callTool('target_project', {
    projectId,
    openInEditor: options.offline ? false : true,
  });

  const begun = await client.callTool<{ editSessionId?: string }>('begin_edit_session', {
    clientName: 'zrjd-cli',
    approvalMode: 'auto',
  });
  const editSessionId = typeof begun?.editSessionId === 'string' ? begun.editSessionId : '';
  if (!editSessionId) {
    throw new ZrjdError('session-error', '未能开启编辑会话（未返回 editSessionId）。');
  }

  if (options.snapshot?.trim()) {
    await client.callTool('manage_versions', {
      action: 'save',
      name: options.snapshot.trim(),
      editSessionId,
    });
  }

  const imported: ImportedAssetRecord[] = [];
  const unsupportedFiles: unknown[] = [];
  const errors: unknown[] = [];
  let duplicateCount = 0;

  const chunkSize = 100;
  const totalChunks = Math.ceil(files.length / chunkSize);

  for (let i = 0; i < totalChunks; i += 1) {
    const chunk = files.slice(i * chunkSize, (i + 1) * chunkSize);
    if (!options.quiet) {
      process.stderr.write(`[import ${i + 1}/${totalChunks}] 正在导入 ${chunk.length} 个素材...\n`);
    }
    const res = await client.callTool<Record<string, unknown>>('import_assets', {
      paths: chunk,
      editSessionId,
    });
    if (Array.isArray(res.imported)) {
      for (const entry of res.imported) {
        if (entry && typeof entry === 'object') {
          imported.push(entry as ImportedAssetRecord);
        }
      }
    }
    if (typeof res.duplicateCount === 'number') duplicateCount += res.duplicateCount;
    if (Array.isArray(res.unsupportedFiles)) unsupportedFiles.push(...res.unsupportedFiles);
    if (Array.isArray(res.errors)) errors.push(...res.errors);
  }

  const shouldCommit = !options.dryRun && options.commit !== false;
  if (options.dryRun) {
    await client.callTool('discard_edit_session', { editSessionId });
  } else if (shouldCommit) {
    await client.callTool('review_edit_session', {
      editSessionId,
      summary: `zrjd import (${imported.length} imported, ${duplicateCount} duplicates)`,
    });
  } else {
    // User explicitly requested --no-commit to keep draft open: untrack so withMcpSession leaves it
    client.trackEditSession(null);
  }

  const result: ImportBatchResult = {
    ok: true,
    projectId,
    committed: shouldCommit,
    dryRun: Boolean(options.dryRun),
    requestedCount: files.length,
    importedCount: imported.length,
    duplicateCount,
    imported,
    unsupportedFiles,
    errors,
    ...(shouldCommit || options.dryRun ? {} : { editSessionId }),
  };

  if (options.outPath) {
    const absOut = resolve(options.outPath);
    await writeFile(absOut, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  }

  return result;
}

export function formatImportBatchResult(res: ImportBatchResult): string {
  const modeNote = res.dryRun
    ? '（预演模式，已自动撤销未写入）'
    : res.committed
      ? '（已提交生效）'
      : `（已保留草稿会话：${res.editSessionId ?? '-'}）`;
  const lines: string[] = [
    `素材导入完成${modeNote}：请求 ${res.requestedCount} 个，新增 ${res.importedCount} 个，重复跳过 ${res.duplicateCount} 个`,
  ];
  for (const item of res.imported) {
    const dur = typeof item.durationInFrames === 'number' ? ` ${item.durationInFrames}f` : '';
    const dims = item.width && item.height ? ` ${item.width}x${item.height}` : '';
    lines.push(`  - [${item.kind}] ${item.name} -> id=${item.id}${dims}${dur}`);
  }
  if (res.unsupportedFiles.length) {
    lines.push(`不支持的文件 (${res.unsupportedFiles.length})：${JSON.stringify(res.unsupportedFiles.slice(0, 10))}`);
  }
  if (res.errors.length) {
    lines.push(`导入错误 (${res.errors.length})：${JSON.stringify(res.errors.slice(0, 10))}`);
  }
  return lines.join('\n');
}
