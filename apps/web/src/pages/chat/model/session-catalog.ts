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

export function applyOptimisticCatalogMetaPatch(
  current: Readonly<Record<string, SessionCatalogMeta>>,
  sessionId: SessionId,
  patch: SessionCatalogMetaPatch,
  nowMs: number,
): Readonly<Record<string, SessionCatalogMeta>> {
  const existing = current[sessionId];
  const nextCustomTitle =
    patch.customTitle === undefined
      ? existing?.customTitle
      : patch.customTitle === null || patch.customTitle.trim().length === 0
        ? undefined
        : patch.customTitle.trim();
  const nextClusterLabel =
    patch.clusterLabel === undefined
      ? existing?.clusterLabel
      : patch.clusterLabel === null || patch.clusterLabel.trim().length === 0
        ? undefined
        : patch.clusterLabel.trim();

  const updated: SessionCatalogMeta = {
    sessionId,
    pinned: patch.pinned ?? existing?.pinned ?? false,
    bookmarked: patch.bookmarked ?? existing?.bookmarked ?? false,
    archived: patch.archived ?? existing?.archived ?? false,
    deleted: existing?.deleted ?? false,
    ...(nextCustomTitle !== undefined ? { customTitle: nextCustomTitle } : {}),
    ...(nextClusterLabel !== undefined ? { clusterLabel: nextClusterLabel } : {}),
    ...(existing?.scenarioId !== undefined ? { scenarioId: existing.scenarioId } : {}),
    updatedAtMs: nowMs,
  };

  return {
    ...current,
    [sessionId]: updated,
  };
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
  const nonDeleted: IndexedProjectedSession[] = [];
  const customClusterSet = new Set<string>();
  const archivedSessionIds: SessionId[] = [];
  let activeCount = 0;
  let bookmarkedCount = 0;
  let archivedCount = 0;

  for (let i = 0; i < input.sessions.length; i += 1) {
    const summary = input.sessions[i];
    if (summary === undefined) {
      continue;
    }
    const meta = input.catalogMetaById[summary.sessionId];
    if (meta?.deleted === true) {
      continue;
    }

    const pinned = meta?.pinned ?? false;
    const bookmarked = meta?.bookmarked ?? false;
    const archived = meta?.archived ?? false;
    const cluster = resolveSessionCluster(meta, input.layerTitleById, input.labels);
    const title = resolveSessionDisplayTitle(summary, meta, input.labels.untitled);
    const activityAtMs = resolveSessionActivityAtMs(summary, meta);
    const scenarioId = meta?.scenarioId?.trim();

    if (cluster.isCustom) {
      customClusterSet.add(cluster.label);
    }

    if (archived) {
      archivedCount += 1;
      archivedSessionIds.push(summary.sessionId);
    } else {
      activeCount += 1;
      if (bookmarked) {
        bookmarkedCount += 1;
      }
    }

    nonDeleted.push({
      originalIndex: i,
      item: {
        sessionId: summary.sessionId,
        summary,
        ...(meta !== undefined ? { meta } : {}),
        title,
        pinned,
        bookmarked,
        archived,
        running: summary.running,
        activityAtMs,
        cluster,
        ...(scenarioId !== undefined && scenarioId.length > 0 ? { scenarioId } : {}),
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
  const allNonDeletedSessionIds = nonDeleted.map((entry) => entry.item.sessionId);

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

  const candidates = sessions.filter((summary) => {
    if (deletedSet.has(summary.sessionId)) {
      return false;
    }
    const meta = catalogMetaById[summary.sessionId];
    return meta?.deleted !== true;
  });

  const nonArchived = candidates.filter(
    (summary) => catalogMetaById[summary.sessionId]?.archived !== true,
  );
  const pool = nonArchived.length > 0 ? nonArchived : candidates;
  if (pool.length === 0) {
    return undefined;
  }

  const sortedPool = pool
    .map((summary, originalIndex) => {
      const meta = catalogMetaById[summary.sessionId];
      return {
        sessionId: summary.sessionId,
        pinned: meta?.pinned ?? false,
        activityAtMs: resolveSessionActivityAtMs(summary, meta),
        originalIndex,
      };
    })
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
