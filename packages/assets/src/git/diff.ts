import { lstatSync, realpathSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import {
  isBinaryMediaPath,
  type WorkspaceGitDiffFileEntry,
  type WorkspaceGitFileStatus,
} from '@virtualism/shared';

export const MAX_GIT_DIFF_FILE_PATCH_BYTES = 64 * 1024;
export const MAX_GIT_DIFF_TOTAL_BYTES = 256 * 1024;
export const BINARY_SNIFF_SAMPLE_BYTES = 8 * 1024;

export interface GitNameStatusEntry {
  readonly path: string;
  readonly oldPath?: string;
  readonly status: WorkspaceGitFileStatus;
}

/**
 * Truncates UTF-8 text strictly at a whole code-point boundary so multi-byte characters
 * (such as CJK script) are never split mid-sequence.
 */
export function truncateUtf8ByBytes(
  text: string,
  maxBytes: number,
): { readonly text: string; readonly truncated: boolean } {
  if (maxBytes <= 0) {
    return { text: '', truncated: text.length > 0 };
  }
  const buf = Buffer.from(text, 'utf8');
  if (buf.byteLength <= maxBytes) {
    return { text, truncated: false };
  }
  let end = maxBytes;
  while (end > 0 && ((buf[end] ?? 0) & 0xc0) === 0x80) {
    end -= 1;
  }
  return {
    text: buf.subarray(0, end).toString('utf8'),
    truncated: true,
  };
}

function mapGitStatusLetter(rawCode: string): WorkspaceGitFileStatus {
  const letter = rawCode[0] ?? 'M';
  if (letter === 'A' || letter === 'C') {
    return 'added';
  }
  if (letter === 'D') {
    return 'deleted';
  }
  if (letter === 'R') {
    return 'renamed';
  }
  return 'modified';
}

/**
 * Parses `git diff --name-status -M -z` or `git diff-tree --root --no-commit-id -r --name-status -M -z`
 * into an ordered list of exact, unquoted file statuses and paths.
 */
export function parseGitNameStatusZ(rawStdout: string): readonly GitNameStatusEntry[] {
  if (rawStdout.length === 0) {
    return [];
  }
  const tokens = rawStdout.split('\0');
  const entries: GitNameStatusEntry[] = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const rawCode = tokens[i];
    if (rawCode === undefined || rawCode.length === 0) {
      continue;
    }
    const letter = rawCode[0] ?? '';
    if (letter === 'R' || letter === 'C') {
      const oldPath = tokens[i + 1] ?? '';
      const newPath = tokens[i + 2] ?? '';
      i += 2;
      if (newPath.length > 0) {
        entries.push({
          path: newPath,
          ...(letter === 'R' && oldPath.length > 0 ? { oldPath } : {}),
          status: mapGitStatusLetter(rawCode),
        });
      }
    } else {
      const filePath = tokens[i + 1] ?? '';
      i += 1;
      if (filePath.length > 0) {
        entries.push({
          path: filePath,
          status: mapGitStatusLetter(rawCode),
        });
      }
    }
  }

  return entries;
}

function splitUnifiedDiffSections(rawPatch: string): readonly string[] {
  const normalized = rawPatch.replace(/\r\n/g, '\n');
  if (normalized.trim().length === 0) {
    return [];
  }
  const lines = normalized.split('\n');
  const sections: string[] = [];
  let current: string[] | undefined;

  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      if (current !== undefined) {
        sections.push(current.join('\n').trimEnd());
      }
      current = [line];
    } else if (current !== undefined) {
      current.push(line);
    }
  }
  if (current !== undefined) {
    sections.push(current.join('\n').trimEnd());
  }
  return sections;
}

function parseFallbackPathFromSection(section: string): {
  readonly path: string;
  readonly oldPath?: string;
  readonly status: WorkspaceGitFileStatus;
} {
  const lines = section.split('\n');
  let status: WorkspaceGitFileStatus = 'modified';
  let oldPath: string | undefined;
  let newPath: string | undefined;

  for (const line of lines) {
    if (line.startsWith('@@ ')) {
      break;
    }
    if (line.startsWith('new file mode ')) {
      status = 'added';
    } else if (line.startsWith('deleted file mode ')) {
      status = 'deleted';
    } else if (line.startsWith('rename from ')) {
      status = 'renamed';
      oldPath = line.slice('rename from '.length);
    } else if (line.startsWith('rename to ')) {
      status = 'renamed';
      newPath = line.slice('rename to '.length);
    } else if (line.startsWith('--- a/')) {
      oldPath ??= line.slice('--- a/'.length);
    } else if (line.startsWith('+++ b/')) {
      newPath ??= line.slice('+++ b/'.length);
    }
  }

  if (newPath === undefined) {
    const header = lines[0] ?? '';
    const bIdx = header.lastIndexOf(' b/');
    if (bIdx > 0) {
      newPath = header.slice(bIdx + 3);
    }
  }

  const resolvedPath = newPath ?? oldPath ?? 'unknown';
  return {
    path: resolvedPath,
    ...(status === 'renamed' && oldPath !== undefined && oldPath !== resolvedPath
      ? { oldPath }
      : {}),
    status,
  };
}

/**
 * Parses unified diff output paired with exact `--name-status -z` metadata into structured
 * per-file entries, cleanly detecting binary assets without emitting binary noise.
 */
export function parseUnifiedDiffWithMetadata(
  rawPatch: string,
  nameStatusEntries: readonly GitNameStatusEntry[],
): readonly WorkspaceGitDiffFileEntry[] {
  const sections = splitUnifiedDiffSections(rawPatch);
  const count = Math.max(sections.length, nameStatusEntries.length);
  const results: WorkspaceGitDiffFileEntry[] = [];

  for (let i = 0; i < count; i += 1) {
    const section = sections[i] ?? '';
    const meta = nameStatusEntries[i] ?? parseFallbackPathFromSection(section);

    const lines = section.length > 0 ? section.split('\n') : [];
    let hasBinaryMarker = false;
    let inHunk = false;
    let addedLines = 0;
    let removedLines = 0;

    for (const line of lines) {
      if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
        hasBinaryMarker = true;
        break;
      }
      if (line.startsWith('@@ ')) {
        inHunk = true;
        continue;
      }
      if (!inHunk) {
        continue;
      }
      if (line.startsWith('+')) {
        addedLines += 1;
      } else if (line.startsWith('-')) {
        removedLines += 1;
      }
    }

    const isBinary = hasBinaryMarker || isBinaryMediaPath(meta.path);
    results.push({
      path: meta.path,
      ...(meta.oldPath !== undefined ? { oldPath: meta.oldPath } : {}),
      status: meta.status,
      isBinary,
      addedLines: isBinary ? 0 : addedLines,
      removedLines: isBinary ? 0 : removedLines,
      patch: isBinary ? '' : section,
    });
  }

  return results;
}

function bufferContainsNulByte(buf: Uint8Array, limit: number): boolean {
  const bound = Math.min(buf.byteLength, limit);
  for (let i = 0; i < bound; i += 1) {
    if (buf[i] === 0) {
      return true;
    }
  }
  return false;
}

/**
 * Builds a diff entry for an untracked workspace file, reading at most `MAX_GIT_DIFF_FILE_PATCH_BYTES + 1`
 * bytes so large or binary files are handled safely without blowing memory or emitting binary garbage.
 */
export async function buildUntrackedFileDiffEntry(
  unitRealDir: string,
  relPath: string,
  signal?: AbortSignal,
): Promise<WorkspaceGitDiffFileEntry | undefined> {
  signal?.throwIfAborted();
  const absPath = resolve(unitRealDir, relPath);
  if (!absPath.startsWith(`${unitRealDir}${sep}`)) {
    return undefined;
  }

  let st: ReturnType<typeof lstatSync>;
  try {
    st = lstatSync(absPath);
  } catch {
    return undefined;
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    return undefined;
  }
  const realFile = realpathSync(absPath);
  if (!realFile.startsWith(`${unitRealDir}${sep}`)) {
    return undefined;
  }

  if (isBinaryMediaPath(relPath)) {
    return {
      path: relPath,
      status: 'untracked',
      isBinary: true,
      addedLines: 0,
      removedLines: 0,
      patch: '',
    };
  }

  const handle = await open(realFile, 'r');
  try {
    signal?.throwIfAborted();
    const readCap = MAX_GIT_DIFF_FILE_PATCH_BYTES + 1;
    const buffer = Buffer.allocUnsafe(Math.min(st.size, readCap));
    let totalRead = 0;
    while (totalRead < buffer.byteLength) {
      const step = await handle.read(buffer, totalRead, buffer.byteLength - totalRead, totalRead);
      if (step.bytesRead === 0) {
        break;
      }
      totalRead += step.bytesRead;
    }
    const slice = buffer.subarray(0, totalRead);
    if (bufferContainsNulByte(slice, BINARY_SNIFF_SAMPLE_BYTES)) {
      return {
        path: relPath,
        status: 'untracked',
        isBinary: true,
        addedLines: 0,
        removedLines: 0,
        patch: '',
      };
    }

    const fileTruncated = st.size > MAX_GIT_DIFF_FILE_PATCH_BYTES;
    let decodeEnd = fileTruncated
      ? Math.min(slice.byteLength, MAX_GIT_DIFF_FILE_PATCH_BYTES)
      : slice.byteLength;
    if (fileTruncated) {
      while (decodeEnd > 0 && ((slice[decodeEnd] ?? 0) & 0xc0) === 0x80) {
        decodeEnd -= 1;
      }
    }
    const contentText = slice.subarray(0, decodeEnd).toString('utf8');
    const normalized = contentText.replace(/\r\n/g, '\n');
    const rawLines = normalized.length === 0 ? [] : normalized.split('\n');
    if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') {
      rawLines.pop();
    }

    const addedLines = rawLines.length;
    const patchLines: string[] = [
      `diff --git a/${relPath} b/${relPath}`,
      'new file mode 100644',
      '--- /dev/null',
      `+++ b/${relPath}`,
    ];
    if (addedLines > 0) {
      patchLines.push(`@@ -0,0 +1,${addedLines} @@`);
      for (const line of rawLines) {
        patchLines.push(`+${line}`);
      }
    }

    return {
      path: relPath,
      status: 'untracked',
      isBinary: false,
      addedLines,
      removedLines: 0,
      patch: patchLines.join('\n'),
      ...(fileTruncated ? { truncated: true } : {}),
    };
  } finally {
    await handle.close();
  }
}

/**
 * Enforces the 64 KB per-file patch cap and 256 KB total diff payload cap across all entries.
 */
export function enforceDiffPayloadCaps(entries: readonly WorkspaceGitDiffFileEntry[]): {
  readonly files: readonly WorkspaceGitDiffFileEntry[];
  readonly totalAddedLines: number;
  readonly totalRemovedLines: number;
  readonly truncated: boolean;
} {
  let remainingTotalBytes = MAX_GIT_DIFF_TOTAL_BYTES;
  let anyTruncated = false;
  let totalAddedLines = 0;
  let totalRemovedLines = 0;
  const cappedFiles: WorkspaceGitDiffFileEntry[] = [];

  for (const entry of entries) {
    totalAddedLines += entry.addedLines;
    totalRemovedLines += entry.removedLines;

    if (entry.isBinary) {
      cappedFiles.push(entry);
      continue;
    }

    const fileLimit = Math.min(MAX_GIT_DIFF_FILE_PATCH_BYTES, Math.max(0, remainingTotalBytes));
    const sliced = truncateUtf8ByBytes(entry.patch, fileLimit);
    const patchBytes = Buffer.byteLength(sliced.text, 'utf8');
    remainingTotalBytes = Math.max(0, remainingTotalBytes - patchBytes);
    const entryTruncated = entry.truncated === true || sliced.truncated;
    if (entryTruncated) {
      anyTruncated = true;
    }

    cappedFiles.push({
      path: entry.path,
      ...(entry.oldPath !== undefined ? { oldPath: entry.oldPath } : {}),
      status: entry.status,
      isBinary: false,
      addedLines: entry.addedLines,
      removedLines: entry.removedLines,
      patch: sliced.text,
      ...(entryTruncated ? { truncated: true } : {}),
    });
  }

  return {
    files: cappedFiles,
    totalAddedLines,
    totalRemovedLines,
    truncated: anyTruncated,
  };
}
