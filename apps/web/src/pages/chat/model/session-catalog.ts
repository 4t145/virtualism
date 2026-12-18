import type { SessionSummary } from '@deepseek-ai/dsh-api-remotes/client';
import type { SessionCatalogMeta, SessionId } from '@virtualism/shared';

export type SessionFilterTab = 'active' | 'bookmarked' | 'archived';
export type SessionGroupingMode = 'clustered' | 'timeline';

export const PINNED_CLUSTER_KEY = '__pinned__' as const;
export const PURE_CHAT_CLUSTER_KEY = 'pure-chat' as const;
export const UNCATEGORIZED_CLUSTER_KEY = 'uncategorized' as const;
export const IDENTITY_SCENARIO_ID = 'identity' as const;

export interface SessionCatalogLabels {
  readonly untitled: string;
  readonly pinnedGroup: string;
  readonly pureChat: string;
  readonly uncategorized: string;
}

export interface SessionClusterDescriptor {
  readonly clusterKey: string;
  readonly label: string;
  readonly isCustom: boolean;
}

export interface ProjectedSessionItem {
  readonly sessionId: SessionId;
  readonly summary: SessionSummary;
  readonly meta?: SessionCatalogMeta;
  readonly title: string;
  readonly pinned: boolean;
  readonly bookmarked: boolean;
  readonly archived: boolean;
  readonly running: boolean;
  readonly activityAtMs: number;
  readonly cluster: SessionClusterDescriptor;
  readonly scenarioId?: string;
  readonly lineageSessionIds: readonly SessionId[];
  readonly branchCount: number;
}

export interface SessionClusterGroup {
  readonly clusterKey: string;
  readonly label: string;
  readonly isPinnedGroup: boolean;
  readonly isCustom: boolean;
  readonly items: readonly ProjectedSessionItem[];
  readonly latestActivityAtMs: number;
}

export interface SessionCatalogCounts {
  readonly activeCount: number;
  readonly bookmarkedCount: number;
  readonly archivedCount: number;
}

export interface SessionCatalogProjectionInput {
  readonly sessions: readonly SessionSummary[];
  readonly catalogMetaById: Readonly<Record<string, SessionCatalogMeta>>;
  readonly layerTitleById: ReadonlyMap<string, string>;
  readonly labels: Readonly<SessionCatalogLabels>;
  readonly filterTab: SessionFilterTab;
  readonly groupingMode: SessionGroupingMode;
  readonly searchQuery: string;
  readonly activeSessionId?: SessionId;
}

export interface SessionCatalogView {
  readonly counts: SessionCatalogCounts;
  readonly visibleItems: readonly ProjectedSessionItem[];
  readonly groups: readonly SessionClusterGroup[];
  readonly distinctCustomClusters: readonly string[];
  readonly archivedSessionIds: readonly SessionId[];
  readonly allNonDeletedSessionIds: readonly SessionId[];
}

export type SessionCatalogMetaPatch = Readonly<{
  pinned?: boolean;
  bookmarked?: boolean;
  archived?: boolean;
  customTitle?: string | null;
  clusterLabel?: string | null;
}>;

export function buildCatalogMetaMap(
  items: readonly SessionCatalogMeta[],
): Readonly<Record<string, SessionCatalogMeta>> {
  const map: Record<string, SessionCatalogMeta> = {};
  for (const item of items) {
    map[item.sessionId] = item;
  }
  return map;
}

/**
 * Resolves all non-deleted session IDs sharing the same branch lineage as `sessionId`
 * within the currently known catalog metadata map (always including `sessionId`).
 */
export function resolveLineageMemberIds(
  current: Readonly<Record<string, SessionCatalogMeta>>,
  sessionId: SessionId,
): readonly SessionId[] {
  const existing = current[sessionId];
  const lineageKey = existing?.lineageRootId ?? sessionId;
  const ids = new Set<SessionId>([sessionId]);
  for (const meta of Object.values(current)) {
    if (meta.deleted) {
      continue;
    }
    if ((meta.lineageRootId ?? meta.sessionId) === lineageKey) {
      ids.add(meta.sessionId);
    }
  }
  return [...ids];
}

function resolveBaselineMetaForIds(
  current: Readonly<Record<string, SessionCatalogMeta>>,
  primaryId: SessionId,
  memberIds: readonly SessionId[],
): {
  readonly baseline: SessionCatalogMeta | undefined;
  readonly fallbackScenarioId: string | undefined;
} {
  let baseline = current[primaryId];
  let fallbackScenarioId = baseline?.scenarioId?.trim();
  if (fallbackScenarioId !== undefined && fallbackScenarioId.length === 0) {
    fallbackScenarioId = undefined;
  }

  for (const memberId of memberIds) {
    const meta = current[memberId];
    if (meta === undefined || meta.deleted) {
      continue;
    }
    if (fallbackScenarioId === undefined) {
      const candidate = meta.scenarioId?.trim();
      if (candidate !== undefined && candidate.length > 0) {
        fallbackScenarioId = candidate;
      }
    }
    if (baseline === undefined || meta.updatedAtMs > baseline.updatedAtMs) {
      baseline = meta;
    }
  }

  return { baseline, fallbackScenarioId };
}

export function resolveLineageArchivedState(
  current: Readonly<Record<string, SessionCatalogMeta>>,
  sessionId: SessionId,
): boolean {
  const memberIds = resolveLineageMemberIds(current, sessionId);
  const { baseline } = resolveBaselineMetaForIds(current, sessionId, memberIds);
  return baseline?.archived ?? false;
}

export function applyOptimisticCatalogMetaPatch(
  current: Readonly<Record<string, SessionCatalogMeta>>,
  sessionId: SessionId,
  patch: SessionCatalogMetaPatch,
  nowMs: number,
): Readonly<Record<string, SessionCatalogMeta>> {
  const memberIds = resolveLineageMemberIds(current, sessionId);
  const { baseline, fallbackScenarioId } = resolveBaselineMetaForIds(current, sessionId, memberIds);

  const nextCustomTitle =
    patch.customTitle === undefined
      ? baseline?.customTitle
      : patch.customTitle === null || patch.customTitle.trim().length === 0
        ? undefined
        : patch.customTitle.trim();
  const nextClusterLabel =
    patch.clusterLabel === undefined
      ? baseline?.clusterLabel
      : patch.clusterLabel === null || patch.clusterLabel.trim().length === 0
        ? undefined
        : patch.clusterLabel.trim();

  const nextPinned = patch.pinned ?? baseline?.pinned ?? false;
  const nextBookmarked = patch.bookmarked ?? baseline?.bookmarked ?? false;
  const nextArchived = patch.archived ?? baseline?.archived ?? false;

  const next: Record<string, SessionCatalogMeta> = { ...current };
  for (const targetId of memberIds) {
    const targetExisting = current[targetId];
    const resolvedScenarioId = targetExisting?.scenarioId ?? fallbackScenarioId;
    next[targetId] = {
      sessionId: targetId,
      pinned: nextPinned,
      bookmarked: nextBookmarked,
      archived: nextArchived,
      deleted: targetExisting?.deleted ?? false,
      ...(nextCustomTitle !== undefined ? { customTitle: nextCustomTitle } : {}),
      ...(nextClusterLabel !== undefined ? { clusterLabel: nextClusterLabel } : {}),
      ...(resolvedScenarioId !== undefined ? { scenarioId: resolvedScenarioId } : {}),
      ...(targetExisting?.lineageRootId !== undefined
        ? { lineageRootId: targetExisting.lineageRootId }
        : {}),
      ...(targetExisting?.parentSessionId !== undefined
        ? { parentSessionId: targetExisting.parentSessionId }
        : {}),
      updatedAtMs: nowMs,
    };
  }

  return next;
}

/**
 * Reconciles an authoritative `sessions/updateCatalogMeta` response across all non-deleted
 * siblings sharing the same branch lineage while preserving each branch's own linkage fields.
 */
export function commitCatalogMetaAcrossLineage(
  current: Readonly<Record<string, SessionCatalogMeta>>,
  authoritativeMeta: Readonly<SessionCatalogMeta>,
): Readonly<Record<string, SessionCatalogMeta>> {
  const existingPrimary = current[authoritativeMeta.sessionId];
  const primaryLineageRootId = authoritativeMeta.lineageRootId ?? existingPrimary?.lineageRootId;
  const primaryParentSessionId =
    authoritativeMeta.parentSessionId ?? existingPrimary?.parentSessionId;

  const hydratedPrimary: SessionCatalogMeta = {
    ...authoritativeMeta,
    ...(primaryLineageRootId !== undefined ? { lineageRootId: primaryLineageRootId } : {}),
    ...(primaryParentSessionId !== undefined ? { parentSessionId: primaryParentSessionId } : {}),
  };

  const withPrimary: Record<string, SessionCatalogMeta> = {
    ...current,
    [hydratedPrimary.sessionId]: hydratedPrimary,
  };
  const memberIds = resolveLineageMemberIds(withPrimary, hydratedPrimary.sessionId);

  for (const targetId of memberIds) {
    if (targetId === hydratedPrimary.sessionId) {
      continue;
    }
    const targetExisting = current[targetId];
    const resolvedScenarioId = targetExisting?.scenarioId ?? hydratedPrimary.scenarioId;
    const resolvedLineageRootId = targetExisting?.lineageRootId ?? primaryLineageRootId;
    withPrimary[targetId] = {
      sessionId: targetId,
      pinned: hydratedPrimary.pinned,
      bookmarked: hydratedPrimary.bookmarked,
      archived: hydratedPrimary.archived,
      deleted: targetExisting?.deleted ?? false,
      ...(hydratedPrimary.customTitle !== undefined
        ? { customTitle: hydratedPrimary.customTitle }
        : {}),
      ...(hydratedPrimary.clusterLabel !== undefined
        ? { clusterLabel: hydratedPrimary.clusterLabel }
        : {}),
      ...(resolvedScenarioId !== undefined ? { scenarioId: resolvedScenarioId } : {}),
      ...(resolvedLineageRootId !== undefined ? { lineageRootId: resolvedLineageRootId } : {}),
      ...(targetExisting?.parentSessionId !== undefined
        ? { parentSessionId: targetExisting.parentSessionId }
        : {}),
      updatedAtMs: hydratedPrimary.updatedAtMs,
    };
  }

  return withPrimary;
}

export function markSessionsDeletedInMetaMap(
  current: Readonly<Record<string, SessionCatalogMeta>>,
  deletedIds: readonly SessionId[],
  nowMs: number,
): Readonly<Record<string, SessionCatalogMeta>> {
  if (deletedIds.length === 0) {
    return current;
  }
  const next: Record<string, SessionCatalogMeta> = { ...current };
  for (const sessionId of deletedIds) {
    const existing = next[sessionId];
    next[sessionId] = {
      sessionId,
      pinned: existing?.pinned ?? false,
      bookmarked: existing?.bookmarked ?? false,
      archived: existing?.archived ?? false,
      deleted: true,
      ...(existing?.customTitle !== undefined ? { customTitle: existing.customTitle } : {}),
      ...(existing?.clusterLabel !== undefined ? { clusterLabel: existing.clusterLabel } : {}),
      ...(existing?.scenarioId !== undefined ? { scenarioId: existing.scenarioId } : {}),
      ...(existing?.lineageRootId !== undefined ? { lineageRootId: existing.lineageRootId } : {}),
      ...(existing?.parentSessionId !== undefined
        ? { parentSessionId: existing.parentSessionId }
        : {}),
      updatedAtMs: nowMs,
    };
  }
  return next;
}

export function resolveSessionDisplayTitle(
  summary: Readonly<SessionSummary>,
  meta: Readonly<SessionCatalogMeta> | undefined,
  untitledFallback: string,
): string {
  const customTitle = meta?.customTitle?.trim();
  if (customTitle !== undefined && customTitle.length > 0) {
    return customTitle;
  }
  const projectedTitle = summary.projections?.values?.['title'];
  if (typeof projectedTitle === 'string' && projectedTitle.trim().length > 0) {
    return projectedTitle.trim();
  }
  return untitledFallback;
}

export function resolveSessionCluster(
  meta: Readonly<SessionCatalogMeta> | undefined,
  layerTitleById: ReadonlyMap<string, string>,
  labels: Readonly<Pick<SessionCatalogLabels, 'pureChat' | 'uncategorized'>>,
): SessionClusterDescriptor {
  const customLabel = meta?.clusterLabel?.trim();
  if (customLabel !== undefined && customLabel.length > 0) {
    return {
      clusterKey: `custom:${customLabel}`,
      label: customLabel,
      isCustom: true,
    };
  }
  const scenarioId = meta?.scenarioId?.trim();
  if (scenarioId === IDENTITY_SCENARIO_ID) {
    return {
      clusterKey: PURE_CHAT_CLUSTER_KEY,
      label: labels.pureChat,
      isCustom: false,
    };
  }
  if (scenarioId !== undefined && scenarioId.length > 0) {
    return {
      clusterKey: `story:${scenarioId}`,
      label: layerTitleById.get(scenarioId) ?? scenarioId,
      isCustom: false,
    };
  }
  return {
    clusterKey: UNCATEGORIZED_CLUSTER_KEY,
    label: labels.uncategorized,
    isCustom: false,
  };
}

function resolveSessionActivityAtMs(
  summary: Readonly<SessionSummary>,
  meta: Readonly<SessionCatalogMeta> | undefined,
): number {
  const summaryTs =
    typeof summary.updatedAt === 'number' && Number.isFinite(summary.updatedAt)
      ? summary.updatedAt
      : 0;
  if (summaryTs > 0) {
    return summaryTs;
  }
  return meta?.updatedAtMs ?? 0;
}

interface LineageMemberEntry {
  readonly summary: SessionSummary;
  readonly meta: SessionCatalogMeta | undefined;
  readonly activityAtMs: number;
  readonly originalIndex: number;
}

interface ResolvedLineageGroup {
  readonly representative: LineageMemberEntry;
  readonly resolvedMeta: SessionCatalogMeta | undefined;
  readonly scenarioId: string | undefined;
  readonly activityAtMs: number;
  readonly running: boolean;
  readonly lineageSessionIds: readonly SessionId[];
  readonly firstOriginalIndex: number;
  readonly members: readonly LineageMemberEntry[];
}

function resolveLineageGroups(
  sessions: readonly SessionSummary[],
  catalogMetaById: Readonly<Record<string, SessionCatalogMeta>>,
  activeSessionId?: SessionId,
  excludeIds?: ReadonlySet<SessionId>,
): {
  readonly groups: readonly ResolvedLineageGroup[];
  readonly allNonDeletedSessionIds: readonly SessionId[];
} {
  const buckets = new Map<SessionId, LineageMemberEntry[]>();
  const allNonDeletedSessionIds: SessionId[] = [];

  for (let i = 0; i < sessions.length; i += 1) {
    const summary = sessions[i];
    if (summary === undefined) {
      continue;
    }
    if (excludeIds?.has(summary.sessionId) === true) {
      continue;
    }
    const meta = catalogMetaById[summary.sessionId];
    if (meta?.deleted === true) {
      continue;
    }
    allNonDeletedSessionIds.push(summary.sessionId);

    const lineageKey = meta?.lineageRootId ?? summary.sessionId;
    const entry: LineageMemberEntry = {
      summary,
      meta,
      activityAtMs: resolveSessionActivityAtMs(summary, meta),
      originalIndex: i,
    };
    const bucket = buckets.get(lineageKey);
    if (bucket !== undefined) {
      bucket.push(entry);
    } else {
      buckets.set(lineageKey, [entry]);
    }
  }

  const groups: ResolvedLineageGroup[] = [];
  for (const members of buckets.values()) {
    const first = members[0];
    if (first === undefined) {
      continue;
    }

    let representative: LineageMemberEntry | undefined;
    if (activeSessionId !== undefined) {
      representative = members.find((m) => m.summary.sessionId === activeSessionId);
    }
    if (representative === undefined) {
      representative = first;
      for (let i = 1; i < members.length; i += 1) {
        const candidate = members[i];
        if (candidate !== undefined && candidate.activityAtMs > representative.activityAtMs) {
          representative = candidate;
        }
      }
    }

    // Resolve lineage-wide catalog metadata from the member with the highest `updatedAtMs`
    // (falling back to the representative's meta) so pre-existing lineages where only one
    // fork was archived/renamed/pinned are immediately recognized consistently.
    let bestMeta = representative.meta;
    let fallbackScenarioId = bestMeta?.scenarioId?.trim();
    if (fallbackScenarioId !== undefined && fallbackScenarioId.length === 0) {
      fallbackScenarioId = undefined;
    }
    let maxActivityAtMs = first.activityAtMs;
    let anyRunning = first.summary.running;
    let firstOriginalIndex = first.originalIndex;

    for (const member of members) {
      if (member.activityAtMs > maxActivityAtMs) {
        maxActivityAtMs = member.activityAtMs;
      }
      if (member.summary.running) {
        anyRunning = true;
      }
      if (member.originalIndex < firstOriginalIndex) {
        firstOriginalIndex = member.originalIndex;
      }
      if (member.meta !== undefined) {
        if (fallbackScenarioId === undefined) {
          const candidateScenario = member.meta.scenarioId?.trim();
          if (candidateScenario !== undefined && candidateScenario.length > 0) {
            fallbackScenarioId = candidateScenario;
          }
        }
        if (bestMeta === undefined || member.meta.updatedAtMs > bestMeta.updatedAtMs) {
          bestMeta = member.meta;
        }
      }
    }

    const bestScenarioTrimmed = bestMeta?.scenarioId?.trim();
    const resolvedScenarioId =
      bestScenarioTrimmed !== undefined && bestScenarioTrimmed.length > 0
        ? bestScenarioTrimmed
        : fallbackScenarioId;

    const lineageRootId = representative.meta?.lineageRootId ?? bestMeta?.lineageRootId;
    const parentSessionId = representative.meta?.parentSessionId;

    const resolvedMeta: SessionCatalogMeta | undefined =
      bestMeta !== undefined
        ? {
            sessionId: representative.summary.sessionId,
            pinned: bestMeta.pinned,
            bookmarked: bestMeta.bookmarked,
            archived: bestMeta.archived,
            deleted: bestMeta.deleted,
            ...(bestMeta.customTitle !== undefined ? { customTitle: bestMeta.customTitle } : {}),
            ...(bestMeta.clusterLabel !== undefined ? { clusterLabel: bestMeta.clusterLabel } : {}),
            ...(resolvedScenarioId !== undefined ? { scenarioId: resolvedScenarioId } : {}),
            ...(lineageRootId !== undefined ? { lineageRootId } : {}),
            ...(parentSessionId !== undefined ? { parentSessionId } : {}),
            updatedAtMs: bestMeta.updatedAtMs,
          }
        : undefined;

    groups.push({
      representative,
      resolvedMeta,
      scenarioId: resolvedScenarioId,
      activityAtMs: maxActivityAtMs,
      running: anyRunning,
      lineageSessionIds: members.map((m) => m.summary.sessionId),
      firstOriginalIndex,
      members,
    });
  }

  return { groups, allNonDeletedSessionIds };
}

function resolveLineageDisplayTitle(
  group: Readonly<ResolvedLineageGroup>,
  untitledFallback: string,
): string {
  const customTitle = group.resolvedMeta?.customTitle?.trim();
  if (customTitle !== undefined && customTitle.length > 0) {
    return customTitle;
  }
  const repTitle = group.representative.summary.projections?.values?.['title'];
  if (typeof repTitle === 'string' && repTitle.trim().length > 0) {
    return repTitle.trim();
  }
  // Fall back to the most recent branch with a projected title if the active/newest fork
  // has not populated its own title projection yet.
  let bestCandidateTitle: string | undefined;
  let bestCandidateTs = -1;
  for (const member of group.members) {
    const candidate = member.summary.projections?.values?.['title'];
    if (
      typeof candidate === 'string' &&
      candidate.trim().length > 0 &&
      member.activityAtMs >= bestCandidateTs
    ) {
      bestCandidateTitle = candidate.trim();
      bestCandidateTs = member.activityAtMs;
    }
  }
  return bestCandidateTitle ?? untitledFallback;
}

interface IndexedProjectedSession {
  readonly item: ProjectedSessionItem;
  readonly originalIndex: number;
}

function compareSessionsByPinThenRecency(
  left: Readonly<IndexedProjectedSession>,
  right: Readonly<IndexedProjectedSession>,
): number {
  if (left.item.pinned !== right.item.pinned) {
    return left.item.pinned ? -1 : 1;
  }
  if (left.item.activityAtMs !== right.item.activityAtMs) {
    return right.item.activityAtMs - left.item.activityAtMs;
  }
  return left.originalIndex - right.originalIndex;
}

function matchesFilterTab(item: Readonly<ProjectedSessionItem>, tab: SessionFilterTab): boolean {
  switch (tab) {
    case 'active':
      return !item.archived;
    case 'bookmarked':
      return item.bookmarked && !item.archived;
    case 'archived':
      return item.archived;
  }
}

export function projectSessionCatalog(
  input: Readonly<SessionCatalogProjectionInput>,
): SessionCatalogView {
  const { groups: lineageGroups, allNonDeletedSessionIds } = resolveLineageGroups(
    input.sessions,
    input.catalogMetaById,
    input.activeSessionId,
  );

  const nonDeleted: IndexedProjectedSession[] = [];
  const customClusterSet = new Set<string>();
  const archivedSessionIds: SessionId[] = [];
  let activeCount = 0;
  let bookmarkedCount = 0;
  let archivedCount = 0;

  for (const group of lineageGroups) {
    const meta = group.resolvedMeta;
    const pinned = meta?.pinned ?? false;
    const bookmarked = meta?.bookmarked ?? false;
    const archived = meta?.archived ?? false;
    const cluster = resolveSessionCluster(meta, input.layerTitleById, input.labels);
    const title = resolveLineageDisplayTitle(group, input.labels.untitled);

    if (cluster.isCustom) {
      customClusterSet.add(cluster.label);
    }

    if (archived) {
      archivedCount += 1;
      archivedSessionIds.push(...group.lineageSessionIds);
    } else {
      activeCount += 1;
      if (bookmarked) {
        bookmarkedCount += 1;
      }
    }

    nonDeleted.push({
      originalIndex: group.firstOriginalIndex,
      item: {
        sessionId: group.representative.summary.sessionId,
        summary: group.representative.summary,
        ...(meta !== undefined ? { meta } : {}),
        title,
        pinned,
        bookmarked,
        archived,
        running: group.running,
        activityAtMs: group.activityAtMs,
        cluster,
        ...(group.scenarioId !== undefined ? { scenarioId: group.scenarioId } : {}),
        lineageSessionIds: group.lineageSessionIds,
        branchCount: group.lineageSessionIds.length,
      },
    });
  }

  const normalizedQuery = input.searchQuery.trim().toLowerCase();
  const matching = nonDeleted
    .filter(({ item }) => {
      if (!matchesFilterTab(item, input.filterTab)) {
        return false;
      }
      if (normalizedQuery.length === 0) {
        return true;
      }
      return (
        item.title.toLowerCase().includes(normalizedQuery) ||
        item.cluster.label.toLowerCase().includes(normalizedQuery)
      );
    })
    .sort(compareSessionsByPinThenRecency);

  const visibleItems = matching.map((entry) => entry.item);
  const distinctCustomClusters = [...customClusterSet].sort((a, b) => a.localeCompare(b));

  if (input.groupingMode === 'timeline') {
    return {
      counts: { activeCount, bookmarkedCount, archivedCount },
      visibleItems,
      groups: [],
      distinctCustomClusters,
      archivedSessionIds,
      allNonDeletedSessionIds,
    };
  }

  const pinnedItems: ProjectedSessionItem[] = [];
  const clusterBuckets = new Map<
    string,
    {
      readonly descriptor: SessionClusterDescriptor;
      readonly items: ProjectedSessionItem[];
      latestActivityAtMs: number;
      readonly firstIndex: number;
    }
  >();

  let bucketOrder = 0;
  for (const { item } of matching) {
    if (item.pinned) {
      pinnedItems.push(item);
      continue;
    }
    const existingBucket = clusterBuckets.get(item.cluster.clusterKey);
    if (existingBucket !== undefined) {
      existingBucket.items.push(item);
      if (item.activityAtMs > existingBucket.latestActivityAtMs) {
        existingBucket.latestActivityAtMs = item.activityAtMs;
      }
    } else {
      clusterBuckets.set(item.cluster.clusterKey, {
        descriptor: item.cluster,
        items: [item],
        latestActivityAtMs: item.activityAtMs,
        firstIndex: bucketOrder,
      });
      bucketOrder += 1;
    }
  }

  const orderedClusters: SessionClusterGroup[] = [...clusterBuckets.values()]
    .sort((left, right) => {
      if (left.latestActivityAtMs !== right.latestActivityAtMs) {
        return right.latestActivityAtMs - left.latestActivityAtMs;
      }
      return left.firstIndex - right.firstIndex;
    })
    .map((bucket) => ({
      clusterKey: bucket.descriptor.clusterKey,
      label: bucket.descriptor.label,
      isPinnedGroup: false,
      isCustom: bucket.descriptor.isCustom,
      items: bucket.items,
      latestActivityAtMs: bucket.latestActivityAtMs,
    }));

  const groups: SessionClusterGroup[] =
    pinnedItems.length > 0
      ? [
          {
            clusterKey: PINNED_CLUSTER_KEY,
            label: input.labels.pinnedGroup,
            isPinnedGroup: true,
            isCustom: false,
            items: pinnedItems,
            latestActivityAtMs: pinnedItems[0]?.activityAtMs ?? 0,
          },
          ...orderedClusters,
        ]
      : orderedClusters;

  return {
    counts: { activeCount, bookmarkedCount, archivedCount },
    visibleItems,
    groups,
    distinctCustomClusters,
    archivedSessionIds,
    allNonDeletedSessionIds,
  };
}

/**
 * Resolves the first non-deleted, non-archived conversation representative for auto-selection
 * on initial page load, collapsing forked lineages to their most recent branch.
 */
export function resolveInitialActiveSessionId(
  sessions: readonly SessionSummary[],
  catalogMetaById: Readonly<Record<string, SessionCatalogMeta>>,
): SessionId | undefined {
  const { groups } = resolveLineageGroups(sessions, catalogMetaById);
  const firstActive = groups.find((group) => group.resolvedMeta?.archived !== true);
  return firstActive?.representative.summary.sessionId;
}

/**
 * Resolves the next active session ID after deleting one or more sessions so the UI
 * never remains pointed at a deleted session.
 */
export function resolveNextActiveSessionIdAfterDelete(
  activeSessionId: SessionId | undefined,
  deletedIds: readonly SessionId[],
  sessions: readonly SessionSummary[],
  catalogMetaById: Readonly<Record<string, SessionCatalogMeta>>,
): SessionId | undefined {
  if (activeSessionId === undefined) {
    return undefined;
  }
  const deletedSet = new Set<SessionId>(deletedIds);
  if (!deletedSet.has(activeSessionId)) {
    return activeSessionId;
  }

  const { groups } = resolveLineageGroups(sessions, catalogMetaById, undefined, deletedSet);
  const nonArchived = groups.filter((group) => group.resolvedMeta?.archived !== true);
  const pool = nonArchived.length > 0 ? nonArchived : groups;
  if (pool.length === 0) {
    return undefined;
  }

  const sortedPool = pool
    .map((group) => ({
      sessionId: group.representative.summary.sessionId,
      pinned: group.resolvedMeta?.pinned ?? false,
      activityAtMs: group.activityAtMs,
      originalIndex: group.firstOriginalIndex,
    }))
    .sort((left, right) => {
      if (left.pinned !== right.pinned) {
        return left.pinned ? -1 : 1;
      }
      if (left.activityAtMs !== right.activityAtMs) {
        return right.activityAtMs - left.activityAtMs;
      }
      return left.originalIndex - right.originalIndex;
    });

  return sortedPool[0]?.sessionId;
}
