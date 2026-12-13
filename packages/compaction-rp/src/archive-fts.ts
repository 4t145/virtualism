import { isCompactCheckpointSource } from '@deepseek-ai/dsh-compaction';
import { extractTextContent } from '@deepseek-ai/dsh-llm/message';
import type { Session, SessionId, SessionSeq } from '@deepseek-ai/dsh-session';
import {
  createNarrativeStreamParser,
  DomainError,
  isVirtualismInternalUserSourceKind,
  type JsonObject,
  type SqliteParamValue,
  sessionIdSchema,
  sessionSeqSchema,
  type VirtualismDbServiceFace,
} from '@virtualism/shared';
import type { MechanicHandler } from '@virtualism/state-mechanics';
import { z } from 'zod';

export const COMPACTION_RP_MIGRATION_MODULE_ID = 'compaction_rp' as const;
export const COMPACTION_RP_MIGRATION_VERSION = 1 as const;
export const RECALL_MEMORY_MECHANIC_ID = 'recall_memory' as const;

export const DEFAULT_RECALL_LIMIT = 5;
export const MAX_RECALL_LIMIT = 20;

export const NARRATIVE_ARCHIVE_MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS narrative_archive (
  row_id INTEGER PRIMARY KEY AUTOINCREMENT,
  origin_session_id TEXT NOT NULL,
  start_seq INTEGER NOT NULL,
  end_seq INTEGER NOT NULL,
  turn INTEGER NOT NULL,
  speaker TEXT NOT NULL,
  content TEXT NOT NULL,
  UNIQUE(origin_session_id, start_seq, end_seq, speaker)
);

CREATE INDEX IF NOT EXISTS idx_narrative_archive_origin
  ON narrative_archive(origin_session_id, end_seq);

CREATE VIRTUAL TABLE IF NOT EXISTS narrative_archive_fts USING fts5(
  speaker,
  content,
  content='narrative_archive',
  content_rowid='row_id',
  tokenize='unicode61'
);

CREATE TRIGGER IF NOT EXISTS trg_narrative_archive_ai
AFTER INSERT ON narrative_archive BEGIN
  INSERT INTO narrative_archive_fts(rowid, speaker, content)
  VALUES (new.row_id, new.speaker, new.content);
END;

CREATE TRIGGER IF NOT EXISTS trg_narrative_archive_ad
AFTER DELETE ON narrative_archive BEGIN
  INSERT INTO narrative_archive_fts(narrative_archive_fts, rowid, speaker, content)
  VALUES ('delete', old.row_id, old.speaker, old.content);
END;

CREATE TRIGGER IF NOT EXISTS trg_narrative_archive_au
AFTER UPDATE ON narrative_archive BEGIN
  INSERT INTO narrative_archive_fts(narrative_archive_fts, rowid, speaker, content)
  VALUES ('delete', old.row_id, old.speaker, old.content);
  INSERT INTO narrative_archive_fts(rowid, speaker, content)
  VALUES (new.row_id, new.speaker, new.content);
END;
`;

export interface AncestorVisibilityWindow {
  readonly sessionId: SessionId;
  readonly maxEndSeq: number;
}

export interface FallbackParentHint {
  readonly parentSessionId: SessionId;
  readonly forkAnchorSeq: number;
}

export type ArchiveTarget =
  | { readonly kind: 'seqs'; readonly seqs: readonly SessionSeq[] }
  | { readonly kind: 'range'; readonly startSeq: SessionSeq; readonly endSeq: SessionSeq };

export interface ArchiveCompactedRangeInput {
  readonly db: VirtualismDbServiceFace;
  readonly session: Session;
  readonly target: ArchiveTarget;
}

export interface ArchiveCompactedRangeResult {
  readonly archivedRows: number;
  readonly skippedDuplicates: number;
  readonly totalEntriesExtracted: number;
}

export interface RecallArchivedMemoryOptions {
  readonly query: string;
  readonly speaker?: string;
  readonly limit?: number;
  readonly fallbackParent?: Readonly<FallbackParentHint>;
}

export interface ArchivedMemoryHit {
  readonly rowId: number;
  readonly originSessionId: SessionId;
  readonly startSeq: SessionSeq;
  readonly endSeq: SessionSeq;
  readonly turn: number;
  readonly speaker: string;
  readonly content: string;
  readonly rank: number;
}

interface ExtractedArchiveEntry {
  readonly originSessionId: SessionId;
  readonly startSeq: SessionSeq;
  readonly endSeq: SessionSeq;
  readonly turn: number;
  readonly speaker: string;
  readonly content: string;
}

const branchParentRowSchema = z.object({
  parent_session_id: sessionIdSchema.nullable(),
  fork_anchor_seq: z.number().int().nonnegative(),
});

const archivedMemoryRowSchema = z.object({
  row_id: z.number().int().positive(),
  origin_session_id: sessionIdSchema,
  start_seq: sessionSeqSchema,
  end_seq: sessionSeqSchema,
  turn: z.number().int().nonnegative(),
  speaker: z.string(),
  content: z.string(),
  rank: z.number(),
});

const recallMemoryParamsSchema = z
  .object({
    query: z.string().trim().min(1),
    speaker: z.string().trim().min(1).optional(),
    limit: z.number().int().min(1).max(MAX_RECALL_LIMIT).optional(),
  })
  .transform((raw) => ({
    query: raw.query,
    ...(raw.speaker !== undefined ? { speaker: raw.speaker } : {}),
    ...(raw.limit !== undefined ? { limit: raw.limit } : {}),
  }));

const FTS_TOKEN_PATTERN = /\p{L}[\p{L}\p{N}_]*|\p{N}+/gu;

/**
 * Runs the idempotent versioned DDL migration creating `narrative_archive`,
 * external-content `narrative_archive_fts`, and synchronization triggers.
 */
export function migrateNarrativeArchiveSchema(db: VirtualismDbServiceFace): void {
  db.migrate(
    COMPACTION_RP_MIGRATION_MODULE_ID,
    COMPACTION_RP_MIGRATION_VERSION,
    NARRATIVE_ARCHIVE_MIGRATION_SQL,
  );
}

function hasBranchNodesTable(db: VirtualismDbServiceFace): boolean {
  const row = db.db
    .prepare(
      `SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'branch_nodes'`,
    )
    .get();
  return row !== undefined;
}

function fallbackParentFromSession(session: Session): FallbackParentHint | undefined {
  const parentSessionId = session.header.parentSession;
  if (parentSessionId === undefined || session.inheritedEventCount <= 0) {
    return undefined;
  }
  return {
    parentSessionId,
    forkAnchorSeq: Math.max(0, session.inheritedEventCount - 1),
  };
}

/**
 * Walks `branch_nodes` from `sessionId` up to `lineage_root_id`, producing the exact
 * ancestor visibility window list `[(sessionId, MAX_SAFE_INTEGER), (parent1, anchor1), ...]`.
 * Monotonically tightens `maxEndSeq` across hops so nested earlier-turn forks never expose
 * post-fork ancestor events.
 */
export function buildAncestorVisibilityChain(
  db: VirtualismDbServiceFace,
  sessionId: SessionId,
  fallbackParent?: Readonly<FallbackParentHint>,
): readonly AncestorVisibilityWindow[] {
  const chain: AncestorVisibilityWindow[] = [{ sessionId, maxEndSeq: Number.MAX_SAFE_INTEGER }];
  const visited = new Set<SessionId>([sessionId]);

  const branchTableExists = hasBranchNodesTable(db);
  const lookupStmt = branchTableExists
    ? db.db.prepare(
        `SELECT parent_session_id, fork_anchor_seq
         FROM branch_nodes
         WHERE session_id = ?`,
      )
    : undefined;

  let cursorId: SessionId = sessionId;
  let upperBound = Number.MAX_SAFE_INTEGER;
  let usedFallback = false;

  while (true) {
    const rawRow = lookupStmt?.get(cursorId);
    let nextParent: SessionId | null = null;
    let nextAnchor = 0;

    if (rawRow !== undefined) {
      const parsed = branchParentRowSchema.parse(rawRow);
      nextParent = parsed.parent_session_id;
      nextAnchor = parsed.fork_anchor_seq;
    } else if (!usedFallback && cursorId === sessionId && fallbackParent !== undefined) {
      usedFallback = true;
      nextParent = fallbackParent.parentSessionId;
      nextAnchor = Math.max(0, Math.trunc(fallbackParent.forkAnchorSeq));
    }

    if (nextParent === null || visited.has(nextParent)) {
      break;
    }

    upperBound = Math.min(upperBound, nextAnchor);
    visited.add(nextParent);
    chain.push({ sessionId: nextParent, maxEndSeq: upperBound });
    cursorId = nextParent;
  }

  return chain;
}

/**
 * Resolves which ancestor session in `chain` originally produced an event at `seq`.
 * Walks from root down to leaf: the earliest ancestor whose visibility bound covers `seq`
 * is the true `origin_session_id`.
 */
export function resolveOriginSessionIdForSeq(
  chain: readonly AncestorVisibilityWindow[],
  seq: SessionSeq,
): SessionId {
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    const window = chain[i];
    if (window !== undefined && seq <= window.maxEndSeq) {
      return window.sessionId;
    }
  }
  const leaf = chain[0];
  if (leaf === undefined) {
    throw new DomainError('EMPTY_ANCESTOR_CHAIN', 'Ancestor visibility chain cannot be empty');
  }
  return leaf.sessionId;
}

/**
 * Safely sanitizes an untrusted free-text query into FTS5 quoted-token syntax, preventing
 * FTS5 operator or punctuation syntax errors (quotes, parentheses, colons, NOT/OR/NEAR, etc.).
 * Returns `null` when no searchable tokens exist.
 */
export function buildSafeFts5Query(rawQuery: string): string | null {
  const tokens: string[] = [];
  for (const match of rawQuery.matchAll(FTS_TOKEN_PATTERN)) {
    const token = match[0];
    if (token.length > 0) {
      tokens.push(`"${token.replaceAll('"', '""')}"`);
    }
  }
  if (tokens.length === 0) {
    return null;
  }
  return tokens.join(' ');
}

function extractAssistantSpeakerChunks(
  visibleText: string,
): readonly Readonly<{ readonly speaker: string; readonly content: string }>[] {
  const parser = createNarrativeStreamParser();
  parser.push(visibleText);
  const segments = parser.finish();

  const grouped = new Map<string, string[]>();
  const speakerOrder: string[] = [];

  for (const segment of segments) {
    const trimmed = segment.markdown.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const speaker =
      segment.kind === 'speech'
        ? segment.characterId.trim().length > 0
          ? segment.characterId.trim()
          : 'narrator'
        : 'narrator';
    const existing = grouped.get(speaker);
    if (existing !== undefined) {
      existing.push(trimmed);
    } else {
      grouped.set(speaker, [trimmed]);
      speakerOrder.push(speaker);
    }
  }

  return speakerOrder.map((speaker) => ({
    speaker,
    content: (grouped.get(speaker) ?? []).join('\n'),
  }));
}

/**
 * Extracts visible player, narrator, and `<speech char="...">` character dialogue from the
 * compacted events, attributes each event to its true `origin_session_id` via the `branch_nodes`
 * ancestor chain, and idempotently inserts into `narrative_archive` (synchronized to
 * `narrative_archive_fts` via SQLite triggers).
 */
export async function archiveCompactedRange(
  input: Readonly<ArchiveCompactedRangeInput>,
): Promise<ArchiveCompactedRangeResult> {
  migrateNarrativeArchiveSchema(input.db);

  const events = await input.session.readEvents();
  const fallbackParent = fallbackParentFromSession(input.session);
  const chain = buildAncestorVisibilityChain(input.db, input.session.id, fallbackParent);

  const targetSeqs =
    input.target.kind === 'seqs' ? new Set<SessionSeq>(input.target.seqs) : undefined;
  const rangeStart = input.target.kind === 'range' ? input.target.startSeq : undefined;
  const rangeEnd = input.target.kind === 'range' ? input.target.endSeq : undefined;

  const entries: ExtractedArchiveEntry[] = [];
  let activeTurn = 0;

  for (const event of events) {
    if (event.type === 'turn/start') {
      activeTurn = event.data.turn;
      continue;
    }

    const inTarget =
      targetSeqs !== undefined
        ? targetSeqs.has(event.seq)
        : rangeStart !== undefined &&
          rangeEnd !== undefined &&
          event.seq >= rangeStart &&
          event.seq <= rangeEnd;
    if (!inTarget) {
      continue;
    }

    if (event.type === 'user/message') {
      if (
        isVirtualismInternalUserSourceKind(event.data.source.kind) ||
        isCompactCheckpointSource(event.data.source)
      ) {
        continue;
      }
      const text = extractTextContent(event.data.content, { separator: '\n', trim: true });
      if (text.length === 0) {
        continue;
      }
      const originSessionId = resolveOriginSessionIdForSeq(chain, event.seq);
      entries.push({
        originSessionId,
        startSeq: event.seq,
        endSeq: event.seq,
        turn: activeTurn,
        speaker: 'player',
        content: text,
      });
      continue;
    }

    if (event.type === 'assistant/message') {
      const visibleText = extractTextContent(event.data.message.content, {
        separator: '\n',
        trim: true,
      });
      if (visibleText.length === 0) {
        continue;
      }
      const originSessionId = resolveOriginSessionIdForSeq(chain, event.seq);
      const speakerChunks = extractAssistantSpeakerChunks(visibleText);
      for (const chunk of speakerChunks) {
        entries.push({
          originSessionId,
          startSeq: event.seq,
          endSeq: event.seq,
          turn: event.data.turn,
          speaker: chunk.speaker,
          content: chunk.content,
        });
      }
    }
  }

  if (entries.length === 0) {
    return {
      archivedRows: 0,
      skippedDuplicates: 0,
      totalEntriesExtracted: 0,
    };
  }

  const archivedRows = input.db.withTransaction((db) => {
    const insertStmt = db.prepare(
      `INSERT OR IGNORE INTO narrative_archive
         (origin_session_id, start_seq, end_seq, turn, speaker, content)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    let inserted = 0;
    for (const entry of entries) {
      const result = insertStmt.run(
        entry.originSessionId,
        entry.startSeq,
        entry.endSeq,
        entry.turn,
        entry.speaker,
        entry.content,
      );
      if (Number(result.changes) > 0) {
        inserted += 1;
      }
    }
    return inserted;
  });

  return {
    archivedRows,
    skippedDuplicates: entries.length - archivedRows,
    totalEntriesExtracted: entries.length,
  };
}

/**
 * Performs an ancestor-chain branch-isolated FTS5 search over `narrative_archive_fts`.
 * Strictly filters results to `(origin_session_id = ancestor.sessionId AND end_seq <= ancestor.maxEndSeq)`,
 * guaranteeing 0% cross-branch leakage between sibling branches while recalling 100% of shared
 * pre-fork history.
 */
export function recallArchivedMemory(
  db: VirtualismDbServiceFace,
  queryingSessionId: SessionId,
  options: Readonly<RecallArchivedMemoryOptions>,
): readonly ArchivedMemoryHit[] {
  migrateNarrativeArchiveSchema(db);

  const safeQuery = buildSafeFts5Query(options.query);
  if (safeQuery === null) {
    return [];
  }

  const limit = Math.max(
    1,
    Math.min(MAX_RECALL_LIMIT, Math.trunc(options.limit ?? DEFAULT_RECALL_LIMIT)),
  );
  const ancestors = buildAncestorVisibilityChain(db, queryingSessionId, options.fallbackParent);

  const scopeClauses: string[] = [];
  const params: SqliteParamValue[] = [safeQuery];

  for (const ancestor of ancestors) {
    scopeClauses.push('(a.origin_session_id = ? AND a.end_seq <= ?)');
    params.push(ancestor.sessionId, ancestor.maxEndSeq);
  }

  let speakerClause = '';
  const speaker = options.speaker?.trim();
  if (speaker !== undefined && speaker.length > 0) {
    speakerClause = ' AND a.speaker = ?';
    params.push(speaker);
  }

  params.push(limit);

  const sql = `
    SELECT
      a.row_id,
      a.origin_session_id,
      a.start_seq,
      a.end_seq,
      a.turn,
      a.speaker,
      a.content,
      bm25(narrative_archive_fts) AS rank
    FROM narrative_archive_fts
    JOIN narrative_archive a ON a.row_id = narrative_archive_fts.rowid
    WHERE narrative_archive_fts MATCH ?
      AND (${scopeClauses.join(' OR ')})
      ${speakerClause}
    ORDER BY rank ASC, a.turn DESC, a.end_seq DESC
    LIMIT ?
  `;

  const rawRows = db.db.prepare(sql).all(...params);
  return rawRows.map((raw) => {
    const row = archivedMemoryRowSchema.parse(raw);
    return {
      rowId: row.row_id,
      originSessionId: row.origin_session_id,
      startSeq: row.start_seq,
      endSeq: row.end_seq,
      turn: row.turn,
      speaker: row.speaker,
      content: row.content,
      rank: row.rank,
    };
  });
}

/**
 * Creates the `recall_memory` mechanic handler registered onto `ctx.virtualismMechanics`.
 * Scopes queries to `context.session.id` so both DM sessions and individual multi-actor
 * child sessions stay strictly isolated to their own branch ancestry.
 */
export function createRecallMemoryMechanic(db: VirtualismDbServiceFace): MechanicHandler {
  migrateNarrativeArchiveSchema(db);

  return (params, context): JsonObject => {
    context.signal.throwIfAborted();
    const parsed = recallMemoryParamsSchema.safeParse(params);
    if (!parsed.success) {
      throw new DomainError(
        'INVALID_RECALL_MEMORY_PARAMS',
        `Invalid recall_memory parameters: ${parsed.error.message}`,
        { cause: parsed.error },
      );
    }

    const fallbackParent = fallbackParentFromSession(context.session);
    const hits = recallArchivedMemory(db, context.session.id, {
      query: parsed.data.query,
      ...(parsed.data.speaker !== undefined ? { speaker: parsed.data.speaker } : {}),
      ...(parsed.data.limit !== undefined ? { limit: parsed.data.limit } : {}),
      ...(fallbackParent !== undefined ? { fallbackParent } : {}),
    });

    return {
      query: parsed.data.query,
      ...(parsed.data.speaker !== undefined ? { speaker: parsed.data.speaker } : {}),
      totalMatches: hits.length,
      matches: hits.map((hit) => ({
        originSessionId: hit.originSessionId,
        startSeq: hit.startSeq,
        endSeq: hit.endSeq,
        turn: hit.turn,
        speaker: hit.speaker,
        content: hit.content,
      })),
    };
  };
}
