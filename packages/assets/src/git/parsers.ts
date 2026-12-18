import { isAbsolute } from 'node:path';
import {
  compareUtf16,
  DomainError,
  GIT_COMMIT_SHA_PATTERN,
  SessionId,
  WORKSPACE_GIT_SNAPSHOT_KINDS,
  type WorkspaceGitBranchInfo,
  type WorkspaceGitCommitSummary,
  type WorkspaceGitFileChange,
  type WorkspaceGitFileStatus,
  type WorkspaceGitRemoteInfo,
  type WorkspaceGitSnapshotKind,
} from '@virtualism/shared';

export const GIT_TRAILER_SNAPSHOT_KIND = 'VT-Snapshot-Kind' as const;
export const GIT_TRAILER_STUDIO_SESSION = 'VT-Studio-Session' as const;
export const GIT_TRAILER_STUDIO_TURN = 'VT-Studio-Turn' as const;
export const GIT_TRAILER_PRE_TURN_BASE = 'VT-Pre-Turn-Base' as const;
export const GIT_TRAILER_RESTORED_FROM = 'VT-Restored-From' as const;

const REMOTE_NAME_PATTERN = /^[A-Za-z0-9._-]+$/;
const SCP_REMOTE_URL_PATTERN = /^[A-Za-z0-9._-]+@[A-Za-z0-9][A-Za-z0-9.-]*:[A-Za-z0-9._/~+-]+$/;
const FULL_SHA_PATTERN = /^[0-9a-f]{40}$/i;
const SNAPSHOT_KIND_SET: ReadonlySet<string> = new Set(WORKSPACE_GIT_SNAPSHOT_KINDS);

export interface CommitTrailerMetadata {
  readonly snapshotKind: WorkspaceGitSnapshotKind;
  readonly studioSessionId?: SessionId;
  readonly studioTurn?: number;
  readonly preTurnBaseSha?: string;
  readonly restoredFromSha?: string;
}

export interface ParsedGitStatusPorcelainV2 {
  readonly headSha: string | null;
  readonly currentBranch: string | null;
  readonly detached: boolean;
  readonly aheadCount: number;
  readonly behindCount: number;
  readonly changes: readonly WorkspaceGitFileChange[];
  readonly untrackedPaths: readonly string[];
}

function hasControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function isWorkspaceGitSnapshotKind(raw: string): raw is WorkspaceGitSnapshotKind {
  return SNAPSHOT_KIND_SET.has(raw);
}

/**
 * Formats a commit message with structured `VT-*` trailers separated by a blank line so Git's
 * 1-line commit subject stays clean while machine-routable metadata remains lossless.
 */
export function formatCommitMessageWithTrailers(
  rawMessage: string,
  meta: Readonly<CommitTrailerMetadata>,
): string {
  const trimmed = rawMessage.trim();
  const normalizedBody = trimmed.replace(/\r\n/g, '\n');
  const trailerLines: string[] = [`${GIT_TRAILER_SNAPSHOT_KIND}: ${meta.snapshotKind}`];

  if (meta.studioSessionId !== undefined) {
    trailerLines.push(`${GIT_TRAILER_STUDIO_SESSION}: ${meta.studioSessionId}`);
  }
  if (meta.studioTurn !== undefined) {
    trailerLines.push(`${GIT_TRAILER_STUDIO_TURN}: ${meta.studioTurn}`);
  }
  if (meta.preTurnBaseSha !== undefined) {
    trailerLines.push(`${GIT_TRAILER_PRE_TURN_BASE}: ${meta.preTurnBaseSha}`);
  }
  if (meta.restoredFromSha !== undefined) {
    trailerLines.push(`${GIT_TRAILER_RESTORED_FROM}: ${meta.restoredFromSha}`);
  }

  return `${normalizedBody}\n\n${trailerLines.join('\n')}`;
}

function parseTrailersFromCommitBody(rawBody: string): {
  readonly snapshotKind: WorkspaceGitSnapshotKind;
  readonly studioSessionId?: SessionId;
  readonly studioTurn?: number;
  readonly preTurnBaseSha?: string;
  readonly restoredFromSha?: string;
} {
  const lines = rawBody.replace(/\r\n/g, '\n').split('\n');
  // Trim trailing empty lines and extract the bottom-most trailer paragraph per git-interpret-trailers.
  let end = lines.length - 1;
  while (end >= 0 && (lines[end]?.trim().length ?? 0) === 0) {
    end -= 1;
  }
  let start = end;
  while (start >= 0 && (lines[start]?.trim().length ?? 0) > 0) {
    start -= 1;
  }

  let snapshotKind: WorkspaceGitSnapshotKind = 'manual';
  let studioSessionId: SessionId | undefined;
  let studioTurn: number | undefined;
  let preTurnBaseSha: string | undefined;
  let restoredFromSha: string | undefined;

  for (let i = start + 1; i <= end; i += 1) {
    const line = lines[i]?.trim() ?? '';
    const match = /^([A-Za-z0-9-]+):\s*(.+)$/.exec(line);
    if (match?.[1] === undefined || match[2] === undefined) {
      continue;
    }
    const key = match[1];
    const value = match[2].trim();
    if (key === GIT_TRAILER_SNAPSHOT_KIND && isWorkspaceGitSnapshotKind(value)) {
      snapshotKind = value;
    } else if (key === GIT_TRAILER_STUDIO_SESSION && value.length > 0) {
      studioSessionId = SessionId(value);
    } else if (key === GIT_TRAILER_STUDIO_TURN && /^\d+$/.test(value)) {
      studioTurn = Number.parseInt(value, 10);
    } else if (key === GIT_TRAILER_PRE_TURN_BASE && FULL_SHA_PATTERN.test(value)) {
      preTurnBaseSha = value.toLowerCase();
    } else if (key === GIT_TRAILER_RESTORED_FROM && FULL_SHA_PATTERN.test(value)) {
      restoredFromSha = value.toLowerCase();
    }
  }

  return {
    snapshotKind,
    ...(studioSessionId !== undefined ? { studioSessionId } : {}),
    ...(studioTurn !== undefined ? { studioTurn } : {}),
    ...(preTurnBaseSha !== undefined ? { preTurnBaseSha } : {}),
    ...(restoredFromSha !== undefined ? { restoredFromSha } : {}),
  };
}

/**
 * Parses `git log --format=%H%x1f%h%x1f%s%x1f%an%x1f%at%x1f%B%x1e` output cleanly even when
 * commit subjects or bodies contain newlines, quotes, or Unicode characters.
 */
export function parseCommitLogOutput(rawStdout: string): readonly WorkspaceGitCommitSummary[] {
  if (rawStdout.length === 0) {
    return [];
  }
  const records = rawStdout.split('\x1e');
  const commits: WorkspaceGitCommitSummary[] = [];

  for (const rawRecord of records) {
    const cleaned = rawRecord.replace(/^(?:\r?\n)+/, '');
    if (cleaned.length === 0) {
      continue;
    }
    const fields = cleaned.split('\x1f');
    const sha = fields[0]?.trim() ?? '';
    const shortSha = fields[1]?.trim() ?? '';
    const subject = fields[2] ?? '';
    const authorName = fields[3] ?? '';
    const timestampRaw = fields[4]?.trim() ?? '';
    const rawBody = fields.slice(5).join('\x1f');

    if (sha.length === 0 || shortSha.length === 0) {
      continue;
    }
    const timestampSec = Number.parseInt(timestampRaw, 10);
    const committedAtMs =
      Number.isFinite(timestampSec) && timestampSec >= 0 ? timestampSec * 1000 : 0;
    const trailers = parseTrailersFromCommitBody(rawBody);

    commits.push({
      sha,
      shortSha,
      subject,
      authorName,
      committedAtMs,
      snapshotKind: trailers.snapshotKind,
      ...(trailers.studioSessionId !== undefined
        ? { studioSessionId: trailers.studioSessionId }
        : {}),
      ...(trailers.studioTurn !== undefined ? { studioTurn: trailers.studioTurn } : {}),
      ...(trailers.preTurnBaseSha !== undefined ? { preTurnBaseSha: trailers.preTurnBaseSha } : {}),
      ...(trailers.restoredFromSha !== undefined
        ? { restoredFromSha: trailers.restoredFromSha }
        : {}),
    });
  }

  return commits;
}

function extractFieldAfterNthSpace(record: string, spaceCount: number): string {
  let seen = 0;
  for (let i = 0; i < record.length; i += 1) {
    if (record[i] === ' ') {
      seen += 1;
      if (seen === spaceCount) {
        return record.slice(i + 1);
      }
    }
  }
  return '';
}

function classifyPorcelainXyStatus(xy: string): WorkspaceGitFileStatus {
  const indexCode = xy[0] ?? '.';
  const worktreeCode = xy[1] ?? '.';
  if (indexCode === 'D' || worktreeCode === 'D') {
    return 'deleted';
  }
  if (indexCode === 'A') {
    return 'added';
  }
  if (indexCode === 'R' || worktreeCode === 'R') {
    return 'renamed';
  }
  return 'modified';
}

/**
 * Parses `git status --porcelain=v2 --branch -uall -z` NUL-delimited output so paths containing
 * spaces, quotes, or non-ASCII UTF-8 characters are preserved verbatim.
 */
export function parseStatusPorcelainV2(rawStdout: string): ParsedGitStatusPorcelainV2 {
  let headSha: string | null = null;
  let currentBranch: string | null = null;
  let detached = false;
  let aheadCount = 0;
  let behindCount = 0;

  const changes: WorkspaceGitFileChange[] = [];
  const untrackedPaths: string[] = [];

  const tokens = rawStdout.split('\0');
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === undefined || token.length === 0) {
      continue;
    }

    if (token.startsWith('# branch.oid ')) {
      const value = token.slice('# branch.oid '.length).trim();
      headSha = value === '(initial)' || value.length === 0 ? null : value;
      continue;
    }

    if (token.startsWith('# branch.head ')) {
      const value = token.slice('# branch.head '.length).trim();
      if (value === '(detached)') {
        detached = true;
        currentBranch = null;
      } else if (value.length > 0) {
        detached = false;
        currentBranch = value;
      }
      continue;
    }

    if (token.startsWith('# branch.ab ')) {
      const abMatch = /^\+(\d+)\s+-(\d+)$/.exec(token.slice('# branch.ab '.length).trim());
      if (abMatch?.[1] !== undefined && abMatch[2] !== undefined) {
        aheadCount = Number.parseInt(abMatch[1], 10);
        behindCount = Number.parseInt(abMatch[2], 10);
      }
      continue;
    }

    if (token.startsWith('# ')) {
      continue;
    }

    if (token.startsWith('? ')) {
      const relPath = token.slice(2);
      if (relPath.length > 0) {
        untrackedPaths.push(relPath);
        changes.push({ path: relPath, status: 'untracked' });
      }
      continue;
    }

    if (token.startsWith('1 ')) {
      const xy = token.slice(2, 4);
      const relPath = extractFieldAfterNthSpace(token, 8);
      if (relPath.length > 0) {
        changes.push({
          path: relPath,
          status: classifyPorcelainXyStatus(xy),
        });
      }
      continue;
    }

    if (token.startsWith('2 ')) {
      const xy = token.slice(2, 4);
      const relPath = extractFieldAfterNthSpace(token, 9);
      const origPath = tokens[i + 1] ?? '';
      i += 1;
      if (relPath.length > 0) {
        const isCopy = xy[0] === 'C' || xy[1] === 'C';
        changes.push({
          path: relPath,
          ...(origPath.length > 0 && !isCopy ? { oldPath: origPath } : {}),
          status: isCopy ? 'added' : 'renamed',
        });
      }
      continue;
    }

    if (token.startsWith('u ')) {
      const relPath = extractFieldAfterNthSpace(token, 10);
      if (relPath.length > 0) {
        changes.push({ path: relPath, status: 'modified' });
      }
    }
  }

  changes.sort((a, b) => compareUtf16(a.path, b.path));
  untrackedPaths.sort(compareUtf16);

  return {
    headSha,
    currentBranch,
    detached,
    aheadCount,
    behindCount,
    changes,
    untrackedPaths,
  };
}

/**
 * Parses `git for-each-ref --format=%(HEAD)%x1f%(refname:short)%x1f%(upstream:short) refs/heads`.
 */
export function parseBranchesForEachRef(rawStdout: string): readonly WorkspaceGitBranchInfo[] {
  const branches: WorkspaceGitBranchInfo[] = [];
  for (const line of rawStdout.replace(/\r\n/g, '\n').split('\n')) {
    if (line.length === 0) {
      continue;
    }
    const parts = line.split('\x1f');
    const headMarker = parts[0]?.trim() ?? '';
    const name = parts[1]?.trim() ?? '';
    const upstream = parts[2]?.trim() ?? '';
    if (name.length === 0) {
      continue;
    }
    branches.push({
      name,
      current: headMarker === '*',
      ...(upstream.length > 0 ? { upstream } : {}),
    });
  }
  branches.sort((a, b) => {
    if (a.current !== b.current) {
      return a.current ? -1 : 1;
    }
    return compareUtf16(a.name, b.name);
  });
  return branches;
}

/**
 * Parses `git remote -v` into deduplicated fetch/push remote entries.
 */
export function parseRemotesVerbose(rawStdout: string): readonly WorkspaceGitRemoteInfo[] {
  const map = new Map<string, { fetchUrl?: string; pushUrl?: string }>();
  for (const line of rawStdout.replace(/\r\n/g, '\n').split('\n')) {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const tabIdx = trimmed.indexOf('\t');
    if (tabIdx <= 0) {
      continue;
    }
    const name = trimmed.slice(0, tabIdx).trim();
    const rest = trimmed.slice(tabIdx + 1).trim();
    const kindMatch = /^(.*?)\s+\((fetch|push)\)$/.exec(rest);
    if (kindMatch?.[1] === undefined || kindMatch[2] === undefined) {
      continue;
    }
    const url = kindMatch[1].trim();
    const direction = kindMatch[2];
    const existing = map.get(name) ?? {};
    if (direction === 'fetch') {
      existing.fetchUrl = url;
    } else {
      existing.pushUrl = url;
    }
    map.set(name, existing);
  }

  return [...map.entries()]
    .sort(([a], [b]) => compareUtf16(a, b))
    .map(([name, urls]) => ({
      name,
      fetchUrl: urls.fetchUrl ?? urls.pushUrl ?? '',
      pushUrl: urls.pushUrl ?? urls.fetchUrl ?? '',
    }));
}

/**
 * Validates a Git remote name, rejecting flag-like prefixes (`-`) and unsafe characters.
 * @throws {DomainError} `INVALID_GIT_REMOTE_NAME`
 */
export function validateGitRemoteName(rawName: string): string {
  const trimmed = rawName.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > 64 ||
    trimmed.startsWith('-') ||
    !REMOTE_NAME_PATTERN.test(trimmed)
  ) {
    throw new DomainError(
      'INVALID_GIT_REMOTE_NAME',
      `Invalid Git remote name "${rawName}". Remote names may only contain letters, digits, ".", "_", and "-" and must not start with "-".`,
    );
  }
  return trimmed;
}

/**
 * Validates a Git remote URL against an explicit protocol allowlist (`https://`, `http://`,
 * `ssh://`, or SCP-style `git@host:path`), rejecting flag injection (`-`) and `ext::` handlers.
 * Local `file://` or absolute directory paths are admitted strictly when `allowLocalRemotePathsForTesting` is `true`.
 *
 * @throws {DomainError} `INVALID_GIT_REMOTE_URL`
 */
export function validateGitRemoteUrl(
  rawUrl: string,
  allowLocalRemotePathsForTesting: boolean,
): string {
  const trimmed = rawUrl.trim();
  if (
    trimmed.length === 0 ||
    trimmed.startsWith('-') ||
    hasControlChars(trimmed) ||
    /\s/.test(trimmed)
  ) {
    throw new DomainError(
      'INVALID_GIT_REMOTE_URL',
      `Invalid Git remote URL "${rawUrl}": URL must not be empty, start with "-", or contain whitespace/control characters`,
    );
  }

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('ext::') || lower.includes('::')) {
    throw new DomainError(
      'INVALID_GIT_REMOTE_URL',
      `Disallowed Git remote transport in "${rawUrl}"`,
    );
  }

  if (lower.startsWith('https://') || lower.startsWith('http://') || lower.startsWith('ssh://')) {
    try {
      const parsed = new URL(trimmed);
      if (
        (parsed.protocol === 'https:' ||
          parsed.protocol === 'http:' ||
          parsed.protocol === 'ssh:') &&
        parsed.hostname.length > 0 &&
        !parsed.hostname.startsWith('-')
      ) {
        return trimmed;
      }
    } catch {
      // Fall through to structured error below.
    }
    throw new DomainError('INVALID_GIT_REMOTE_URL', `Malformed Git remote URL "${rawUrl}"`);
  }

  if (SCP_REMOTE_URL_PATTERN.test(trimmed)) {
    const colonIdx = trimmed.indexOf(':');
    const remotePath = colonIdx >= 0 ? trimmed.slice(colonIdx + 1) : '';
    if (remotePath.length > 0 && !remotePath.startsWith('-')) {
      return trimmed;
    }
  }

  if (allowLocalRemotePathsForTesting) {
    if (lower.startsWith('file://')) {
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === 'file:' && parsed.pathname.length > 0) {
          return trimmed;
        }
      } catch {
        // Fall through to error.
      }
    }
    if (isAbsolute(trimmed) && !trimmed.startsWith('-')) {
      return trimmed;
    }
  }

  throw new DomainError(
    'INVALID_GIT_REMOTE_URL',
    `Unsupported Git remote URL "${rawUrl}". Use https://, http://, ssh://, or git@host:owner/repo.git.`,
  );
}

/**
 * Performs pre-subprocess guard validation on a branch name before `git check-ref-format --branch`.
 * @throws {DomainError} `INVALID_GIT_BRANCH`
 */
export function validateGitBranchArgBasic(rawBranch: string): string {
  const trimmed = rawBranch.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > 128 ||
    trimmed.startsWith('-') ||
    hasControlChars(trimmed) ||
    /\s/.test(trimmed)
  ) {
    throw new DomainError('INVALID_GIT_BRANCH', `Invalid Git branch name "${rawBranch}"`);
  }
  return trimmed;
}

/**
 * Validates a hexadecimal commit SHA (4..40 hex chars) and rejects leading `-` flag injection.
 * @throws {DomainError} `INVALID_GIT_SHA`
 */
export function validateGitCommitSha(rawSha: string): string {
  const trimmed = rawSha.trim();
  if (trimmed.startsWith('-') || !GIT_COMMIT_SHA_PATTERN.test(trimmed)) {
    throw new DomainError('INVALID_GIT_SHA', `Invalid Git commit SHA "${rawSha}"`);
  }
  return trimmed.toLowerCase();
}

export function isGitAuthErrorOutput(output: string): boolean {
  const lower = output.toLowerCase();
  return (
    lower.includes('authentication failed') ||
    lower.includes('could not read username') ||
    lower.includes('terminal prompts disabled') ||
    lower.includes('permission denied (publickey') ||
    lower.includes('permission to ') ||
    lower.includes('http basic: access denied') ||
    lower.includes('invalid username or password') ||
    lower.includes('authorization failed') ||
    lower.includes('repository not found')
  );
}

export function isGitNonFastForwardErrorOutput(output: string): boolean {
  const lower = output.toLowerCase();
  return (
    lower.includes('non-fast-forward') ||
    lower.includes('[rejected]') ||
    lower.includes('fetch first') ||
    lower.includes('updates were rejected')
  );
}

export function isGitMergeConflictOutput(output: string): boolean {
  return (
    output.includes('CONFLICT') ||
    output.includes('Automatic merge failed') ||
    output.includes('fix conflicts and then commit the result') ||
    output.includes('Merge conflict in')
  );
}

export function isGitUnrelatedHistoriesOutput(output: string): boolean {
  return output.toLowerCase().includes('refusing to merge unrelated histories');
}

export function isGitRemoteRefMissingOutput(output: string): boolean {
  const lower = output.toLowerCase();
  return (
    lower.includes("couldn't find remote ref") ||
    lower.includes('could not find remote ref') ||
    lower.includes('no such ref was fetched')
  );
}
