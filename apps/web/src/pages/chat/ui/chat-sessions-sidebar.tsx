import type { SessionSummary } from '@deepseek-ai/dsh-api-remotes/client';
import { useLocalization } from '@fluent/react';
import { assertNever, type SessionCatalogMeta, type SessionId } from '@virtualism/shared';
import {
  Archive,
  ArchiveRestore,
  Bookmark,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderInput,
  FolderTree,
  Layers,
  MessageSquareText,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from '../../../shared/ui.ts';
import {
  type ProjectedSessionItem,
  PURE_CHAT_CLUSTER_KEY,
  projectSessionCatalog,
  type SessionCatalogMetaPatch,
  type SessionClusterGroup,
  type SessionFilterTab,
  type SessionGroupingMode,
} from '../model/session-catalog.ts';
import {
  classifySidebarShortcut,
  isKeyboardEventInEditableContext,
  isModalDialogOpen,
  resolveAdjacentSessionId,
} from '../model/session-shortcuts.ts';

export interface SidebarRenameRequest {
  readonly nonce: number;
  readonly sessionId: SessionId;
}

export interface ChatSessionsSidebarProps {
  readonly sessions: readonly SessionSummary[];
  readonly catalogMetaById: Readonly<Record<string, SessionCatalogMeta>>;
  readonly layerTitleById: ReadonlyMap<string, string>;
  readonly activeSessionId?: SessionId;
  readonly loadingSessions: boolean;
  readonly focusSearchNonce?: number;
  readonly renameRequest?: SidebarRenameRequest;
  readonly onSelectSession: (sessionId: SessionId) => void;
  readonly onNewStory: () => void;
  readonly onRefresh: () => void;
  readonly onUpdateCatalogMeta: (
    sessionId: SessionId,
    patch: SessionCatalogMetaPatch,
  ) => Promise<void> | void;
  readonly onRenameSession: (
    sessionId: SessionId,
    customTitle: string | null,
  ) => Promise<void> | void;
  readonly onDeleteSessions: (sessionIds: readonly SessionId[]) => Promise<void> | void;
}

interface FloatingSessionMenuState {
  readonly sessionId: SessionId;
  readonly top: number;
  readonly left: number;
}

const MENU_WIDTH_PX = 208;
const MENU_ESTIMATED_HEIGHT_PX = 236;
const VIEWPORT_PADDING_PX = 8;

const MENU_KBD_CLASS =
  'ml-auto shrink-0 rounded border border-border-subtle bg-surface-canvas px-1 py-0.5 font-mono text-[10px] leading-none text-fg-muted';

function computeFloatingMenuPosition(trigger: HTMLElement): {
  readonly top: number;
  readonly left: number;
} {
  const rect = trigger.getBoundingClientRect();
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 768;

  const rawLeft = rect.right > 0 ? rect.right - MENU_WIDTH_PX : VIEWPORT_PADDING_PX;
  const left = Math.max(
    VIEWPORT_PADDING_PX,
    Math.min(rawLeft, viewportWidth - MENU_WIDTH_PX - VIEWPORT_PADDING_PX),
  );

  const openBelowTop = rect.bottom + 4;
  const fitsBelow = openBelowTop + MENU_ESTIMATED_HEIGHT_PX <= viewportHeight - VIEWPORT_PADDING_PX;
  const top = fitsBelow
    ? openBelowTop
    : Math.max(VIEWPORT_PADDING_PX, rect.top - MENU_ESTIMATED_HEIGHT_PX - 4);

  return { top, left };
}

function renderClusterIcon(group: Readonly<SessionClusterGroup>) {
  if (group.isPinnedGroup) {
    return <Pin className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />;
  }
  if (group.isCustom) {
    return <Folder className="h-3.5 w-3.5 shrink-0 text-fg-secondary" aria-hidden="true" />;
  }
  if (group.clusterKey === PURE_CHAT_CLUSTER_KEY) {
    return (
      <MessageSquareText className="h-3.5 w-3.5 shrink-0 text-fg-secondary" aria-hidden="true" />
    );
  }
  return <Layers className="h-3.5 w-3.5 shrink-0 text-fg-secondary" aria-hidden="true" />;
}

export function ChatSessionsSidebar({
  sessions,
  catalogMetaById,
  layerTitleById,
  activeSessionId,
  loadingSessions,
  focusSearchNonce,
  renameRequest,
  onSelectSession,
  onNewStory,
  onRefresh,
  onUpdateCatalogMeta,
  onRenameSession,
  onDeleteSessions,
}: ChatSessionsSidebarProps) {
  const { l10n } = useLocalization();

  const [groupingMode, setGroupingMode] = useState<SessionGroupingMode>('clustered');
  const [filterTab, setFilterTab] = useState<SessionFilterTab>('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedClusters, setCollapsedClusters] = useState<ReadonlySet<string>>(() => new Set());
  const [openMenu, setOpenMenu] = useState<FloatingSessionMenuState | null>(null);

  const [focusedSessionId, setFocusedSessionId] = useState<SessionId | undefined>(activeSessionId);
  const [hoveredSessionId, setHoveredSessionId] = useState<SessionId | undefined>(undefined);

  const [renameTarget, setRenameTarget] = useState<ProjectedSessionItem | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [savingRename, setSavingRename] = useState(false);

  const [clusterTarget, setClusterTarget] = useState<ProjectedSessionItem | null>(null);
  const [draftCluster, setDraftCluster] = useState('');
  const [savingCluster, setSavingCluster] = useState(false);

  const sidebarRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const rowButtonRefs = useRef<Map<SessionId, HTMLButtonElement>>(new Map());
  const pendingFocusSessionIdRef = useRef<SessionId | null>(null);
  const lastFocusSearchNonceRef = useRef(0);
  const lastRenameRequestNonceRef = useRef(0);

  const labels = useMemo(
    () => ({
      untitled: formatFluentMessage(l10n, 'chat-page-session-untitled'),
      pinnedGroup: formatFluentMessage(l10n, 'chat-sessions-cluster-pinned'),
      pureChat: formatFluentMessage(l10n, 'chat-sessions-cluster-pure-chat'),
      uncategorized: formatFluentMessage(l10n, 'chat-sessions-cluster-uncategorized'),
    }),
    [l10n],
  );

  const view = useMemo(
    () =>
      projectSessionCatalog({
        sessions,
        catalogMetaById,
        layerTitleById,
        labels,
        filterTab,
        groupingMode,
        searchQuery,
        ...(activeSessionId !== undefined ? { activeSessionId } : {}),
      }),
    [
      sessions,
      catalogMetaById,
      layerTitleById,
      labels,
      filterTab,
      groupingMode,
      searchQuery,
      activeSessionId,
    ],
  );

  const orderedVisibleItems = useMemo<readonly ProjectedSessionItem[]>(() => {
    if (groupingMode === 'timeline') {
      return view.visibleItems;
    }
    const items: ProjectedSessionItem[] = [];
    for (const group of view.groups) {
      if (!collapsedClusters.has(group.clusterKey)) {
        items.push(...group.items);
      }
    }
    return items;
  }, [groupingMode, view.visibleItems, view.groups, collapsedClusters]);

  const itemById = useMemo(() => {
    const map = new Map<SessionId, ProjectedSessionItem>();
    for (const item of view.visibleItems) {
      map.set(item.sessionId, item);
    }
    return map;
  }, [view.visibleItems]);

  const activeMenuItem = openMenu !== null ? itemById.get(openMenu.sessionId) : undefined;

  // Keep focusedSessionId aligned with visible rows and fulfill post-archive/delete focus handoffs.
  useEffect(() => {
    const pendingId = pendingFocusSessionIdRef.current;
    if (pendingId !== null) {
      const btn = rowButtonRefs.current.get(pendingId);
      if (btn !== undefined) {
        pendingFocusSessionIdRef.current = null;
        btn.focus();
      } else if (orderedVisibleItems.length === 0) {
        pendingFocusSessionIdRef.current = null;
      }
    }

    setFocusedSessionId((prev) => {
      if (prev !== undefined && orderedVisibleItems.some((item) => item.sessionId === prev)) {
        return prev;
      }
      if (
        activeSessionId !== undefined &&
        orderedVisibleItems.some((item) => item.sessionId === activeSessionId)
      ) {
        return activeSessionId;
      }
      return orderedVisibleItems[0]?.sessionId;
    });
  }, [orderedVisibleItems, activeSessionId]);

  // Honor parent-triggered search focus (`/` or `Mod+K`) even when the sidebar just opened.
  useEffect(() => {
    if (focusSearchNonce !== undefined && focusSearchNonce > lastFocusSearchNonceRef.current) {
      lastFocusSearchNonceRef.current = focusSearchNonce;
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    }
  }, [focusSearchNonce]);

  const openRenameDialog = useCallback((item: ProjectedSessionItem): void => {
    setOpenMenu(null);
    setRenameTarget(item);
    setDraftTitle(item.meta?.customTitle ?? item.title);
  }, []);

  const openClusterDialog = useCallback((item: ProjectedSessionItem): void => {
    setOpenMenu(null);
    setClusterTarget(item);
    setDraftCluster(item.meta?.clusterLabel ?? '');
  }, []);

  // Honor parent-triggered rename requests (`F2` when sidebar was closed or focus was on stage).
  useEffect(() => {
    if (renameRequest === undefined || renameRequest.nonce <= lastRenameRequestNonceRef.current) {
      return;
    }
    lastRenameRequestNonceRef.current = renameRequest.nonce;
    const direct =
      itemById.get(renameRequest.sessionId) ??
      view.visibleItems.find((item) => item.lineageSessionIds.includes(renameRequest.sessionId));
    if (direct !== undefined) {
      openRenameDialog(direct);
      return;
    }
    const targetArchived = catalogMetaById[renameRequest.sessionId]?.archived === true;
    const fallbackView = projectSessionCatalog({
      sessions,
      catalogMetaById,
      layerTitleById,
      labels,
      filterTab: targetArchived ? 'archived' : 'active',
      groupingMode: 'timeline',
      searchQuery: '',
      activeSessionId: renameRequest.sessionId,
    });
    const fallback = fallbackView.visibleItems.find(
      (item) =>
        item.sessionId === renameRequest.sessionId ||
        item.lineageSessionIds.includes(renameRequest.sessionId),
    );
    if (fallback !== undefined) {
      openRenameDialog(fallback);
    }
  }, [
    renameRequest,
    itemById,
    view.visibleItems,
    sessions,
    catalogMetaById,
    layerTitleById,
    labels,
    openRenameDialog,
  ]);

  useEffect(() => {
    if (openMenu === null) {
      return undefined;
    }
    if (!itemById.has(openMenu.sessionId)) {
      setOpenMenu(null);
      return undefined;
    }
    const handlePointerDown = (event: MouseEvent): void => {
      if (
        event.target instanceof Element &&
        event.target.closest('[data-session-menu-root="true"]') !== null
      ) {
        return;
      }
      setOpenMenu(null);
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenu, itemById]);

  const handleToggleArchive = useCallback(
    (item: ProjectedSessionItem): void => {
      setOpenMenu(null);
      const nextArchived = !item.archived;
      const leavesCurrentTab =
        (nextArchived && filterTab !== 'archived') || (!nextArchived && filterTab === 'archived');

      if (leavesCurrentTab) {
        const adjacentId = resolveAdjacentSessionId(orderedVisibleItems, item.sessionId);
        setFocusedSessionId(adjacentId);
        pendingFocusSessionIdRef.current = adjacentId ?? null;
        if (adjacentId !== undefined) {
          rowButtonRefs.current.get(adjacentId)?.focus();
        }
        const isArchivingActiveSession =
          nextArchived &&
          activeSessionId !== undefined &&
          (item.sessionId === activeSessionId || item.lineageSessionIds.includes(activeSessionId));
        if (isArchivingActiveSession) {
          if (adjacentId !== undefined) {
            onSelectSession(adjacentId);
          } else {
            onNewStory();
          }
        }
      }

      void onUpdateCatalogMeta(item.sessionId, { archived: nextArchived });
    },
    [
      filterTab,
      orderedVisibleItems,
      activeSessionId,
      onSelectSession,
      onNewStory,
      onUpdateCatalogMeta,
    ],
  );

  const handleToggleBookmark = useCallback(
    (item: ProjectedSessionItem): void => {
      setOpenMenu(null);
      const nextBookmarked = !item.bookmarked;
      if (!nextBookmarked && filterTab === 'bookmarked') {
        const adjacentId = resolveAdjacentSessionId(orderedVisibleItems, item.sessionId);
        setFocusedSessionId(adjacentId);
        pendingFocusSessionIdRef.current = adjacentId ?? null;
        if (adjacentId !== undefined) {
          rowButtonRefs.current.get(adjacentId)?.focus();
        }
      }
      void onUpdateCatalogMeta(item.sessionId, { bookmarked: nextBookmarked });
    },
    [filterTab, orderedVisibleItems, onUpdateCatalogMeta],
  );

  const handleDeleteItem = useCallback(
    (item: ProjectedSessionItem): void => {
      setOpenMenu(null);
      const adjacentId = resolveAdjacentSessionId(orderedVisibleItems, item.sessionId);
      setFocusedSessionId(adjacentId);
      pendingFocusSessionIdRef.current = adjacentId ?? null;
      if (adjacentId !== undefined) {
        rowButtonRefs.current.get(adjacentId)?.focus();
      }
      void onDeleteSessions(item.lineageSessionIds);
    },
    [orderedVisibleItems, onDeleteSessions],
  );

  const resolveKeyboardTargetItem = useCallback((): ProjectedSessionItem | undefined => {
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    const focusedRowEl =
      activeEl instanceof Element ? activeEl.closest('[data-session-row]') : null;
    const activeRowAttr = focusedRowEl?.getAttribute('data-session-row');
    if (activeRowAttr !== null && activeRowAttr !== undefined) {
      const fromActiveRow = orderedVisibleItems.find((item) => item.sessionId === activeRowAttr);
      if (fromActiveRow !== undefined) {
        return fromActiveRow;
      }
    }

    if (hoveredSessionId !== undefined) {
      const fromHover = orderedVisibleItems.find((item) => item.sessionId === hoveredSessionId);
      if (fromHover !== undefined) {
        return fromHover;
      }
    }

    if (focusedSessionId !== undefined) {
      const fromFocused = orderedVisibleItems.find((item) => item.sessionId === focusedSessionId);
      if (fromFocused !== undefined) {
        return fromFocused;
      }
    }

    if (activeSessionId !== undefined) {
      const fromActive = orderedVisibleItems.find((item) => item.sessionId === activeSessionId);
      if (fromActive !== undefined) {
        return fromActive;
      }
    }

    return orderedVisibleItems[0];
  }, [orderedVisibleItems, hoveredSessionId, focusedSessionId, activeSessionId]);

  const dispatchSidebarShortcut = useCallback(
    (event: KeyboardEvent | ReactKeyboardEvent): void => {
      if (
        event.defaultPrevented ||
        renameTarget !== null ||
        clusterTarget !== null ||
        isModalDialogOpen()
      ) {
        return;
      }
      if (isKeyboardEventInEditableContext(event.target)) {
        return;
      }

      const action = classifySidebarShortcut(event);
      if (action === null) {
        return;
      }

      const target = resolveKeyboardTargetItem();
      if (target === undefined) {
        return;
      }

      event.preventDefault();

      switch (action.kind) {
        case 'navigate': {
          const currentIndex = orderedVisibleItems.findIndex(
            (item) => item.sessionId === target.sessionId,
          );
          const nextIndex =
            currentIndex < 0
              ? action.delta > 0
                ? 0
                : orderedVisibleItems.length - 1
              : Math.max(0, Math.min(orderedVisibleItems.length - 1, currentIndex + action.delta));
          const nextItem = orderedVisibleItems[nextIndex];
          if (nextItem !== undefined) {
            setFocusedSessionId(nextItem.sessionId);
            rowButtonRefs.current.get(nextItem.sessionId)?.focus();
          }
          break;
        }
        case 'rename':
          openRenameDialog(target);
          break;
        case 'toggle-archive':
          handleToggleArchive(target);
          break;
        case 'toggle-pin':
          setOpenMenu(null);
          void onUpdateCatalogMeta(target.sessionId, { pinned: !target.pinned });
          break;
        case 'toggle-bookmark':
          handleToggleBookmark(target);
          break;
        case 'open-cluster':
          openClusterDialog(target);
          break;
        case 'delete':
          handleDeleteItem(target);
          break;
        default:
          assertNever(action);
      }
    },
    [
      renameTarget,
      clusterTarget,
      resolveKeyboardTargetItem,
      orderedVisibleItems,
      openRenameDialog,
      handleToggleArchive,
      onUpdateCatalogMeta,
      handleToggleBookmark,
      openClusterDialog,
      handleDeleteItem,
    ],
  );

  // Support keyboard triage when hovering a row or dispatching window-level keys while a row has focus.
  useEffect(() => {
    const handleWindowKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) {
        return;
      }
      const sidebarEl = sidebarRef.current;
      if (sidebarEl === null) {
        return;
      }
      if (event.target instanceof Node && sidebarEl.contains(event.target)) {
        return;
      }
      const focusInsideSidebar =
        document.activeElement instanceof Node && sidebarEl.contains(document.activeElement);
      if (!focusInsideSidebar && hoveredSessionId === undefined) {
        return;
      }
      dispatchSidebarShortcut(event);
    };

    window.addEventListener('keydown', handleWindowKeyDown);
    return () => {
      window.removeEventListener('keydown', handleWindowKeyDown);
    };
  }, [hoveredSessionId, dispatchSidebarShortcut]);

  const toggleClusterCollapse = (clusterKey: string): void => {
    setCollapsedClusters((prev) => {
      const next = new Set(prev);
      if (next.has(clusterKey)) {
        next.delete(clusterKey);
      } else {
        next.add(clusterKey);
      }
      return next;
    });
  };

  const handleToggleRowMenu = (sessionId: SessionId, trigger: HTMLElement): void => {
    setOpenMenu((prev) => {
      if (prev !== null && prev.sessionId === sessionId) {
        return null;
      }
      const pos = computeFloatingMenuPosition(trigger);
      return { sessionId, top: pos.top, left: pos.left };
    });
  };

  const handleRenameSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (renameTarget === null || savingRename) {
      return;
    }
    const trimmed = draftTitle.trim();
    setSavingRename(true);
    try {
      await onRenameSession(renameTarget.sessionId, trimmed.length > 0 ? trimmed : null);
      setRenameTarget(null);
    } finally {
      setSavingRename(false);
    }
  };

  const handleRenameReset = async (): Promise<void> => {
    if (renameTarget === null || savingRename) {
      return;
    }
    setSavingRename(true);
    try {
      await onRenameSession(renameTarget.sessionId, null);
      setRenameTarget(null);
    } finally {
      setSavingRename(false);
    }
  };

  const handleClusterSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (clusterTarget === null || savingCluster) {
      return;
    }
    const trimmed = draftCluster.trim();
    setSavingCluster(true);
    try {
      await onUpdateCatalogMeta(clusterTarget.sessionId, {
        clusterLabel: trimmed.length > 0 ? trimmed : null,
      });
      setClusterTarget(null);
    } finally {
      setSavingCluster(false);
    }
  };

  const handleClusterReset = async (): Promise<void> => {
    if (clusterTarget === null || savingCluster) {
      return;
    }
    setSavingCluster(true);
    try {
      await onUpdateCatalogMeta(clusterTarget.sessionId, { clusterLabel: null });
      setClusterTarget(null);
    } finally {
      setSavingCluster(false);
    }
  };

  const renderEmptyState = () => {
    const trimmedQuery = searchQuery.trim();
    const message =
      trimmedQuery.length > 0
        ? formatFluentMessage(l10n, 'chat-sessions-empty-search', { query: trimmedQuery })
        : filterTab === 'bookmarked'
          ? formatFluentMessage(l10n, 'chat-sessions-empty-bookmarked')
          : filterTab === 'archived'
            ? formatFluentMessage(l10n, 'chat-sessions-empty-archived')
            : formatFluentMessage(l10n, 'chat-page-sessions-empty');

    return (
      <p className="rounded-lg border border-dashed border-border-subtle bg-surface-canvas/60 p-4 text-center text-xs leading-relaxed text-fg-muted">
        {message}
      </p>
    );
  };

  const renderSessionRow = (item: ProjectedSessionItem, showClusterHint: boolean) => {
    const selected =
      activeSessionId !== undefined &&
      (item.sessionId === activeSessionId || item.lineageSessionIds.includes(activeSessionId));
    const focused = focusedSessionId === item.sessionId;
    const menuOpen = openMenu?.sessionId === item.sessionId;

    return (
      <li
        key={item.sessionId}
        data-session-row={item.sessionId}
        data-session-active={selected ? 'true' : 'false'}
        data-session-focused={focused ? 'true' : 'false'}
        data-session-branch-count={item.branchCount}
        onMouseEnter={() => setHoveredSessionId(item.sessionId)}
        onMouseLeave={() =>
          setHoveredSessionId((prev) => (prev === item.sessionId ? undefined : prev))
        }
        className="list-none"
      >
        <div
          className={cn(
            'group relative flex items-center gap-1 rounded-lg pr-1 text-xs transition-colors',
            selected
              ? 'bg-accent-primary/15 font-medium text-accent-primary'
              : 'text-fg-secondary hover:bg-surface-elevated hover:text-fg-primary',
          )}
        >
          <button
            type="button"
            ref={(el) => {
              if (el !== null) {
                rowButtonRefs.current.set(item.sessionId, el);
              } else {
                rowButtonRefs.current.delete(item.sessionId);
              }
            }}
            data-session-row-button={item.sessionId}
            aria-current={selected ? 'true' : undefined}
            onFocus={() => setFocusedSessionId(item.sessionId)}
            onClick={() => {
              setFocusedSessionId(item.sessionId);
              onSelectSession(item.sessionId);
            }}
            className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate">{item.title}</span>
              {item.pinned && (
                <Pin
                  data-session-indicator="pinned"
                  className="h-3 w-3 shrink-0 text-accent-primary"
                  aria-label={formatFluentMessage(l10n, 'chat-sessions-indicator-pinned')}
                />
              )}
              {item.bookmarked && (
                <Bookmark
                  data-session-indicator="bookmarked"
                  className="h-3 w-3 shrink-0 fill-current text-lane-pinned"
                  aria-label={formatFluentMessage(l10n, 'chat-sessions-indicator-bookmarked')}
                />
              )}
            </span>
            {showClusterHint && (
              <span className="truncate text-[10px] font-normal text-fg-muted">
                {item.cluster.label}
              </span>
            )}
          </button>

          <div className="flex shrink-0 items-center gap-1">
            {item.running && (
              <Badge variant="accent">
                {formatFluentMessage(l10n, 'chat-page-session-running')}
              </Badge>
            )}
            <div data-session-menu-root="true" className="relative shrink-0">
              <button
                type="button"
                data-session-menu-trigger={item.sessionId}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label={formatFluentAttribute(l10n, 'chat-sessions-row-menu', 'aria-label', {
                  title: item.title,
                })}
                title={formatFluentAttribute(l10n, 'chat-sessions-row-menu', 'title', {
                  title: item.title,
                })}
                onClick={(event) => {
                  event.stopPropagation();
                  setFocusedSessionId(item.sessionId);
                  handleToggleRowMenu(item.sessionId, event.currentTarget);
                }}
                className={cn(
                  'flex h-6 w-6 items-center justify-center rounded-md text-fg-muted transition-opacity hover:bg-surface-canvas hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer',
                  menuOpen
                    ? 'bg-surface-canvas text-fg-primary opacity-100'
                    : 'opacity-50 group-hover:opacity-100 focus-visible:opacity-100',
                )}
              >
                <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </li>
    );
  };

  const filterTabs: readonly {
    readonly tab: SessionFilterTab;
    readonly label: string;
    readonly count: number;
  }[] = [
    {
      tab: 'active',
      label: formatFluentMessage(l10n, 'chat-sessions-tab-active'),
      count: view.counts.activeCount,
    },
    {
      tab: 'bookmarked',
      label: formatFluentMessage(l10n, 'chat-sessions-tab-bookmarked'),
      count: view.counts.bookmarkedCount,
    },
    {
      tab: 'archived',
      label: formatFluentMessage(l10n, 'chat-sessions-tab-archived'),
      count: view.counts.archivedCount,
    },
  ];

  const menuStyle: CSSProperties | undefined =
    openMenu !== null ? { top: `${openMenu.top}px`, left: `${openMenu.left}px` } : undefined;

  const isClustered = groupingMode === 'clustered';
  const toggleClusterMsgId = isClustered
    ? 'chat-sessions-toggle-timeline'
    : 'chat-sessions-toggle-clustering';

  return (
    <aside
      ref={sidebarRef}
      data-chat-sessions-sidebar="true"
      onKeyDown={dispatchSidebarShortcut}
      className="flex h-full w-72 shrink-0 flex-col border-r border-border-subtle bg-surface-panel"
    >
      {/* Header */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-3">
        <h2 className="truncate text-sm font-semibold text-fg-primary">
          {formatFluentMessage(l10n, 'chat-page-sessions-title')}
        </h2>
        <div className="flex items-center gap-1">
          <Button
            variant={isClustered ? 'secondary' : 'ghost'}
            size="icon"
            className="h-7 w-7"
            data-sessions-toggle-clustering="true"
            aria-pressed={isClustered}
            aria-label={formatFluentAttribute(l10n, toggleClusterMsgId, 'aria-label')}
            title={formatFluentAttribute(l10n, toggleClusterMsgId, 'title')}
            onClick={() =>
              setGroupingMode((prev) => (prev === 'clustered' ? 'timeline' : 'clustered'))
            }
          >
            <FolderTree className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            disabled={loadingSessions}
            aria-label={formatFluentMessage(l10n, 'common-action-refresh')}
            onClick={onRefresh}
          >
            <RefreshCw
              className={cn('h-3.5 w-3.5', loadingSessions && 'animate-spin')}
              aria-hidden="true"
            />
          </Button>
          <Button
            variant={activeSessionId === undefined ? 'default' : 'secondary'}
            size="icon"
            className="h-7 w-7"
            data-theater-new-story="true"
            aria-label={formatFluentAttribute(l10n, 'chat-page-new-story', 'aria-label')}
            title={formatFluentAttribute(l10n, 'chat-page-new-story', 'title')}
            onClick={onNewStory}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Search & Filter Strip */}
      <div className="shrink-0 space-y-2 border-b border-border-subtle px-2.5 py-2">
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-fg-muted"
            aria-hidden="true"
          />
          <Input
            ref={searchInputRef}
            data-sessions-search="true"
            data-sessions-search-input="true"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                if (searchQuery.length > 0) {
                  setSearchQuery('');
                } else {
                  event.currentTarget.blur();
                }
              } else if (event.key === 'ArrowDown' && orderedVisibleItems[0] !== undefined) {
                event.preventDefault();
                const firstItem = orderedVisibleItems[0];
                setFocusedSessionId(firstItem.sessionId);
                rowButtonRefs.current.get(firstItem.sessionId)?.focus();
              }
            }}
            placeholder={formatFluentAttribute(l10n, 'chat-sessions-search', 'placeholder')}
            aria-label={formatFluentAttribute(l10n, 'chat-sessions-search', 'aria-label')}
            title={formatFluentAttribute(l10n, 'chat-sessions-search', 'title')}
            className="h-8 pl-8 pr-7 text-xs"
          />
          {searchQuery.length > 0 ? (
            <button
              type="button"
              aria-label={formatFluentAttribute(l10n, 'chat-sessions-search-clear', 'aria-label')}
              onClick={() => setSearchQuery('')}
              className="absolute right-1.5 flex h-5 w-5 items-center justify-center rounded text-fg-muted transition-colors hover:bg-surface-elevated hover:text-fg-primary cursor-pointer"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          ) : (
            <kbd
              data-session-shortcut="search"
              className="pointer-events-none absolute right-2 rounded border border-border-subtle bg-surface-canvas px-1 py-0.5 font-mono text-[10px] leading-none text-fg-muted"
            >
              {formatFluentMessage(l10n, 'chat-sessions-shortcut-search')}
            </kbd>
          )}
        </div>

        <div className="grid grid-cols-3 gap-1 rounded-lg bg-surface-canvas/70 p-0.5">
          {filterTabs.map(({ tab, label, count }) => {
            const active = filterTab === tab;
            return (
              <button
                key={tab}
                type="button"
                data-sessions-filter-tab={tab}
                aria-pressed={active}
                onClick={() => setFilterTab(tab)}
                className={cn(
                  'flex items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] transition-colors cursor-pointer',
                  active
                    ? 'bg-surface-elevated font-medium text-fg-primary shadow-xs'
                    : 'text-fg-muted hover:text-fg-primary',
                )}
              >
                <span className="truncate">{label}</span>
                <span
                  className={cn(
                    'tabular-nums text-[10px]',
                    active ? 'text-accent-primary' : 'text-fg-muted',
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {filterTab === 'archived' && view.archivedSessionIds.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            data-sessions-clear-archived="true"
            className="h-7 w-full justify-center gap-1.5 text-xs text-status-danger hover:bg-status-danger/10 hover:text-status-danger"
            onClick={() => {
              void onDeleteSessions(view.archivedSessionIds);
            }}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {formatFluentMessage(l10n, 'chat-sessions-clear-archived', {
                count: view.counts.archivedCount,
              })}
            </span>
          </Button>
        )}
      </div>

      {/* Clustered or Timeline List */}
      <div
        className="min-h-0 flex-1 overflow-y-auto p-2"
        onScroll={() => {
          if (openMenu !== null) {
            setOpenMenu(null);
          }
        }}
      >
        {view.visibleItems.length === 0 ? (
          renderEmptyState()
        ) : groupingMode === 'timeline' ? (
          <ul data-sessions-timeline-list="true" className="space-y-1">
            {view.visibleItems.map((item) => renderSessionRow(item, true))}
          </ul>
        ) : (
          <div data-sessions-clustered-list="true" className="space-y-2">
            {view.groups.map((group) => {
              const collapsed = collapsedClusters.has(group.clusterKey);
              return (
                <section
                  key={group.clusterKey}
                  data-session-cluster={group.clusterKey}
                  className="space-y-1"
                >
                  <button
                    type="button"
                    aria-expanded={!collapsed}
                    aria-label={formatFluentAttribute(
                      l10n,
                      'chat-sessions-cluster-toggle',
                      'aria-label',
                      { label: group.label },
                    )}
                    onClick={() => toggleClusterCollapse(group.clusterKey)}
                    className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11px] font-medium text-fg-secondary transition-colors hover:bg-surface-elevated hover:text-fg-primary cursor-pointer"
                  >
                    {collapsed ? (
                      <ChevronRight className="h-3 w-3 shrink-0 text-fg-muted" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-3 w-3 shrink-0 text-fg-muted" aria-hidden="true" />
                    )}
                    {renderClusterIcon(group)}
                    <span className="min-w-0 flex-1 truncate">{group.label}</span>
                    <span className="shrink-0 rounded-full bg-surface-canvas px-1.5 py-0.5 text-[10px] tabular-nums text-fg-muted">
                      {group.items.length}
                    </span>
                  </button>

                  {!collapsed && (
                    <ul className="space-y-0.5 pl-1">
                      {group.items.map((item) => renderSessionRow(item, group.isPinnedGroup))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>

      {/* Floating Session Action Menu */}
      {openMenu !== null && activeMenuItem !== undefined && (
        <div
          data-session-menu-root="true"
          role="menu"
          data-session-menu={activeMenuItem.sessionId}
          style={menuStyle}
          className="fixed z-50 w-52 rounded-lg border border-border-strong bg-surface-elevated p-1 text-xs shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            data-session-action="pin"
            onClick={(event) => {
              event.stopPropagation();
              setOpenMenu(null);
              void onUpdateCatalogMeta(activeMenuItem.sessionId, {
                pinned: !activeMenuItem.pinned,
              });
            }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-fg-primary transition-colors hover:bg-surface-panel cursor-pointer"
          >
            {activeMenuItem.pinned ? (
              <PinOff className="h-3.5 w-3.5 shrink-0 text-fg-secondary" aria-hidden="true" />
            ) : (
              <Pin className="h-3.5 w-3.5 shrink-0 text-fg-secondary" aria-hidden="true" />
            )}
            <span className="min-w-0 flex-1 truncate">
              {formatFluentMessage(
                l10n,
                activeMenuItem.pinned ? 'chat-sessions-action-unpin' : 'chat-sessions-action-pin',
              )}
            </span>
            <kbd data-session-shortcut="pin" className={MENU_KBD_CLASS}>
              {formatFluentMessage(l10n, 'chat-sessions-shortcut-pin')}
            </kbd>
          </button>

          <button
            type="button"
            role="menuitem"
            data-session-action="bookmark"
            onClick={(event) => {
              event.stopPropagation();
              handleToggleBookmark(activeMenuItem);
            }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-fg-primary transition-colors hover:bg-surface-panel cursor-pointer"
          >
            <Bookmark
              className={cn(
                'h-3.5 w-3.5 shrink-0',
                activeMenuItem.bookmarked ? 'fill-current text-lane-pinned' : 'text-fg-secondary',
              )}
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1 truncate">
              {formatFluentMessage(
                l10n,
                activeMenuItem.bookmarked
                  ? 'chat-sessions-action-unbookmark'
                  : 'chat-sessions-action-bookmark',
              )}
            </span>
            <kbd data-session-shortcut="bookmark" className={MENU_KBD_CLASS}>
              {formatFluentMessage(l10n, 'chat-sessions-shortcut-bookmark')}
            </kbd>
          </button>

          <button
            type="button"
            role="menuitem"
            data-session-action="rename"
            onClick={(event) => {
              event.stopPropagation();
              openRenameDialog(activeMenuItem);
            }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-fg-primary transition-colors hover:bg-surface-panel cursor-pointer"
          >
            <Pencil className="h-3.5 w-3.5 shrink-0 text-fg-secondary" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">
              {formatFluentMessage(l10n, 'chat-sessions-action-rename')}
            </span>
            <kbd data-session-shortcut="rename" className={MENU_KBD_CLASS}>
              {formatFluentMessage(l10n, 'chat-sessions-shortcut-rename')}
            </kbd>
          </button>

          <button
            type="button"
            role="menuitem"
            data-session-action="cluster"
            onClick={(event) => {
              event.stopPropagation();
              openClusterDialog(activeMenuItem);
            }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-fg-primary transition-colors hover:bg-surface-panel cursor-pointer"
          >
            <FolderInput className="h-3.5 w-3.5 shrink-0 text-fg-secondary" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">
              {formatFluentMessage(l10n, 'chat-sessions-action-cluster')}
            </span>
            <kbd data-session-shortcut="cluster" className={MENU_KBD_CLASS}>
              {formatFluentMessage(l10n, 'chat-sessions-shortcut-cluster')}
            </kbd>
          </button>

          <button
            type="button"
            role="menuitem"
            data-session-action="archive"
            onClick={(event) => {
              event.stopPropagation();
              handleToggleArchive(activeMenuItem);
            }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-fg-primary transition-colors hover:bg-surface-panel cursor-pointer"
          >
            {activeMenuItem.archived ? (
              <ArchiveRestore
                className="h-3.5 w-3.5 shrink-0 text-fg-secondary"
                aria-hidden="true"
              />
            ) : (
              <Archive className="h-3.5 w-3.5 shrink-0 text-fg-secondary" aria-hidden="true" />
            )}
            <span className="min-w-0 flex-1 truncate">
              {formatFluentMessage(
                l10n,
                activeMenuItem.archived
                  ? 'chat-sessions-action-unarchive'
                  : 'chat-sessions-action-archive',
              )}
            </span>
            <kbd data-session-shortcut="archive" className={MENU_KBD_CLASS}>
              {formatFluentMessage(l10n, 'chat-sessions-shortcut-archive')}
            </kbd>
          </button>

          <div className="my-1 border-t border-border-subtle" />

          <button
            type="button"
            role="menuitem"
            data-session-action="delete"
            onClick={(event) => {
              event.stopPropagation();
              handleDeleteItem(activeMenuItem);
            }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-status-danger transition-colors hover:bg-status-danger/10 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">
              {formatFluentMessage(l10n, 'chat-sessions-action-delete')}
            </span>
            <kbd data-session-shortcut="delete" className={MENU_KBD_CLASS}>
              {formatFluentMessage(l10n, 'chat-sessions-shortcut-delete')}
            </kbd>
          </button>
        </div>
      )}

      {/* Rename Session Dialog */}
      <Dialog
        open={renameTarget !== null}
        onOpenChange={(open) => {
          if (!open && !savingRename) {
            setRenameTarget(null);
          }
        }}
      >
        <DialogContent data-session-rename-dialog="true" className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {formatFluentMessage(l10n, 'chat-sessions-rename-dialog-title')}
            </DialogTitle>
            <DialogDescription>
              {formatFluentMessage(l10n, 'chat-sessions-rename-dialog-desc')}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={(event) => void handleRenameSubmit(event)} className="space-y-4">
            <Input
              data-session-rename-input="true"
              value={draftTitle}
              onChange={(event) => setDraftTitle(event.target.value)}
              placeholder={formatFluentAttribute(l10n, 'chat-sessions-rename-input', 'placeholder')}
              aria-label={formatFluentAttribute(l10n, 'chat-sessions-rename-input', 'aria-label')}
              maxLength={160}
              autoFocus
            />

            <DialogFooter className="gap-2">
              {renameTarget?.meta?.customTitle !== undefined && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-session-rename-reset="true"
                  disabled={savingRename}
                  onClick={() => void handleRenameReset()}
                  className="sm:mr-auto"
                >
                  {formatFluentMessage(l10n, 'chat-sessions-rename-reset')}
                </Button>
              )}
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={savingRename}
                onClick={() => setRenameTarget(null)}
              >
                {formatFluentMessage(l10n, 'common-action-cancel')}
              </Button>
              <Button
                type="submit"
                variant="default"
                size="sm"
                data-session-rename-submit="true"
                disabled={savingRename}
              >
                {formatFluentMessage(l10n, 'common-action-save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Cluster Assignment Dialog */}
      <Dialog
        open={clusterTarget !== null}
        onOpenChange={(open) => {
          if (!open && !savingCluster) {
            setClusterTarget(null);
          }
        }}
      >
        <DialogContent data-session-cluster-dialog="true" className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {formatFluentMessage(l10n, 'chat-sessions-cluster-dialog-title')}
            </DialogTitle>
            <DialogDescription>
              {formatFluentMessage(l10n, 'chat-sessions-cluster-dialog-desc')}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={(event) => void handleClusterSubmit(event)} className="space-y-4">
            <Input
              data-session-cluster-input="true"
              value={draftCluster}
              onChange={(event) => setDraftCluster(event.target.value)}
              placeholder={formatFluentAttribute(
                l10n,
                'chat-sessions-cluster-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(l10n, 'chat-sessions-cluster-input', 'aria-label')}
              maxLength={80}
              autoFocus
            />

            {view.distinctCustomClusters.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-fg-secondary">
                  {formatFluentMessage(l10n, 'chat-sessions-cluster-existing-label')}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {view.distinctCustomClusters.map((label) => {
                    const selected = draftCluster.trim() === label;
                    return (
                      <button
                        key={label}
                        type="button"
                        data-session-cluster-pick={label}
                        aria-pressed={selected}
                        onClick={() => setDraftCluster(label)}
                        className={cn(
                          'rounded-full border px-2.5 py-1 text-xs transition-colors cursor-pointer',
                          selected
                            ? 'border-accent-primary bg-accent-primary/15 font-medium text-accent-primary'
                            : 'border-border-subtle bg-surface-panel text-fg-secondary hover:border-border-strong hover:text-fg-primary',
                        )}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-session-cluster-reset="true"
                disabled={savingCluster}
                onClick={() => void handleClusterReset()}
                className="sm:mr-auto"
              >
                {formatFluentMessage(l10n, 'chat-sessions-cluster-reset')}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={savingCluster}
                onClick={() => setClusterTarget(null)}
              >
                {formatFluentMessage(l10n, 'common-action-cancel')}
              </Button>
              <Button
                type="submit"
                variant="default"
                size="sm"
                data-session-cluster-submit="true"
                disabled={savingCluster}
              >
                {formatFluentMessage(l10n, 'common-action-save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </aside>
  );
}
