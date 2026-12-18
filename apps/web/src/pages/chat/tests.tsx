// @vitest-environment happy-dom
import type { ClientRemote, SessionSummary } from '@deepseek-ai/dsh-api-remotes/client';
import { FluentResource } from '@fluent/bundle';
import { LocalizationProvider } from '@fluent/react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import {
  PLUGIN_RECORD_TYPES,
  type PromptLayerDef,
  parseLayerId,
  parseScenarioId,
  type SandboxUiSurfaceDef,
  type ScenarioLockPayload,
  type SessionCatalogMeta,
  SessionId,
  SessionSeq,
  VIRTUALISM_RPC_SCHEMAS,
  type VirtualismRpcEndpoint,
  type VirtualismRpcRequestInput,
  type VirtualismRpcResponse,
} from '@virtualism/shared';
import { StrictMode, useCallback, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTavernA2UIService } from '../../entities/a2ui-surface.ts';
import narrativeTurnEnUs from '../../entities/narrative-turn/i18n/en-US.ftl';
import narrativeTurnZhCn from '../../entities/narrative-turn/i18n/zh-CN.ftl';
import sandboxHudEnUs from '../../entities/sandbox-hud/i18n/en-US.ftl';
import sandboxHudZhCn from '../../entities/sandbox-hud/i18n/zh-CN.ftl';
import branchNavigationEnUs from '../../features/branch-navigation/i18n/en-US.ftl';
import branchNavigationZhCn from '../../features/branch-navigation/i18n/zh-CN.ftl';
import { createTavernI18nService } from '../../shared/i18n.ts';
import { createTavernLiveSessionBridge } from '../../shared/live-session.ts';
import {
  createTavernRpcClient,
  type TavernRpcClient,
  type VirtualismRpcCallResult,
} from '../../shared/rpc-client.ts';
import { createTavernStoryUIService } from '../../shared/story-ui.ts';
import { createTavernThemeService } from '../../shared/theme.ts';
import {
  type SetActiveSessionOptions,
  type TavernShellContextValue,
  TavernShellProvider,
} from '../../shared/ui.ts';
import chatComposerEnUs from '../../widgets/chat-composer/i18n/en-US.ftl';
import chatComposerZhCn from '../../widgets/chat-composer/i18n/zh-CN.ftl';
import chatThreadEnUs from '../../widgets/chat-thread/i18n/en-US.ftl';
import chatThreadZhCn from '../../widgets/chat-thread/i18n/zh-CN.ftl';
import storyStageEnUs from '../../widgets/story-stage/i18n/en-US.ftl';
import storyStageZhCn from '../../widgets/story-stage/i18n/zh-CN.ftl';
import { DefaultStoryRenderer } from '../../widgets/story-stage.tsx';
import { ChatPage } from '../chat.tsx';
import chatEnUs from './i18n/en-US.ftl';
import chatZhCn from './i18n/zh-CN.ftl';
import {
  applyOptimisticCatalogMetaPatch,
  commitCatalogMetaAcrossLineage,
  PINNED_CLUSTER_KEY,
  PURE_CHAT_CLUSTER_KEY,
  projectSessionCatalog,
  resolveNextActiveSessionIdAfterDelete,
  resolveSessionCluster,
  resolveSessionDisplayTitle,
  UNCATEGORIZED_CLUSTER_KEY,
} from './model/session-catalog.ts';
import { classifyChatPageShortcut, classifySidebarShortcut } from './model/session-shortcuts.ts';
import {
  createInitialStageContinuity,
  resolveNextStageContinuity,
} from './model/stage-continuity.ts';
import { PromptSyncButton, type ScenarioSyncStatusSnapshot } from './ui/prompt-sync-button.tsx';

function makeSummary(
  id: string,
  options?: Readonly<{
    title?: string;
    updatedAt?: number;
    running?: boolean;
  }>,
): SessionSummary {
  const title = options?.title;
  return {
    agentAvailable: true,
    sessionId: SessionId(id),
    updatedAt: options?.updatedAt ?? 1_000,
    running: options?.running ?? false,
    blank: false,
    ...(title !== undefined
      ? {
          projections: {
            kind: 'sequenced',
            asOfSeq: 1,
            values: { title },
          },
        }
      : {}),
  };
}

function makeMeta(
  id: string,
  overrides?: Partial<Omit<SessionCatalogMeta, 'sessionId'>>,
): SessionCatalogMeta {
  return {
    sessionId: SessionId(id),
    pinned: overrides?.pinned ?? false,
    bookmarked: overrides?.bookmarked ?? false,
    archived: overrides?.archived ?? false,
    deleted: overrides?.deleted ?? false,
    ...(overrides?.customTitle !== undefined ? { customTitle: overrides.customTitle } : {}),
    ...(overrides?.clusterLabel !== undefined ? { clusterLabel: overrides.clusterLabel } : {}),
    ...(overrides?.scenarioId !== undefined ? { scenarioId: overrides.scenarioId } : {}),
    ...(overrides?.lineageRootId !== undefined ? { lineageRootId: overrides.lineageRootId } : {}),
    ...(overrides?.parentSessionId !== undefined
      ? { parentSessionId: overrides.parentSessionId }
      : {}),
    updatedAtMs: overrides?.updatedAtMs ?? 1_000,
  };
}

function extractFluentKeySignature(source: string): ReadonlyMap<string, readonly string[]> {
  const resource = new FluentResource(source);
  const keys = new Map<string, readonly string[]>();
  for (const entry of resource.body) {
    if ('id' in entry && typeof entry.id === 'string') {
      const attrs =
        'attributes' in entry && entry.attributes !== null && typeof entry.attributes === 'object'
          ? Object.keys(entry.attributes).sort()
          : [];
      keys.set(entry.id, attrs);
    }
  }
  return keys;
}

describe('pages/chat session catalog model', () => {
  const labels = {
    untitled: 'Untitled Story',
    pinnedGroup: 'Pinned',
    pureChat: 'Pure Native Chat',
    uncategorized: 'Uncategorized',
  };

  it('resolves display titles and cluster descriptors across custom, pure-chat, story, and fallback cases', () => {
    const layerTitleById = new Map<string, string>([['fog-mystery', 'Fog Mystery']]);

    expect(
      resolveSessionDisplayTitle(
        makeSummary('s1', { title: 'Auto Title' }),
        makeMeta('s1', { customTitle: 'Custom Run' }),
        labels.untitled,
      ),
    ).toBe('Custom Run');
    expect(
      resolveSessionDisplayTitle(
        makeSummary('s2', { title: 'Auto Title' }),
        undefined,
        labels.untitled,
      ),
    ).toBe('Auto Title');
    expect(resolveSessionDisplayTitle(makeSummary('s3'), undefined, labels.untitled)).toBe(
      'Untitled Story',
    );

    expect(
      resolveSessionCluster(
        makeMeta('s1', { clusterLabel: 'Side Quests', scenarioId: 'fog-mystery' }),
        layerTitleById,
        labels,
      ),
    ).toEqual({
      clusterKey: 'custom:Side Quests',
      label: 'Side Quests',
      isCustom: true,
    });

    expect(
      resolveSessionCluster(makeMeta('s2', { scenarioId: 'identity' }), layerTitleById, labels),
    ).toEqual({
      clusterKey: PURE_CHAT_CLUSTER_KEY,
      label: 'Pure Native Chat',
      isCustom: false,
    });

    expect(
      resolveSessionCluster(makeMeta('s3', { scenarioId: 'fog-mystery' }), layerTitleById, labels),
    ).toEqual({
      clusterKey: 'story:fog-mystery',
      label: 'Fog Mystery',
      isCustom: false,
    });

    expect(resolveSessionCluster(undefined, layerTitleById, labels)).toEqual({
      clusterKey: UNCATEGORIZED_CLUSTER_KEY,
      label: 'Uncategorized',
      isCustom: false,
    });
  });

  it('filters deleted sessions, computes tab counts, supports search, and orders pinned/clustered/timeline views', () => {
    const sessions = [
      makeSummary('s-old', { title: 'Old Clock', updatedAt: 100 }),
      makeSummary('s-pin', { title: 'Pinned Run', updatedAt: 200 }),
      makeSummary('s-bm', { title: 'Saved Mystery', updatedAt: 300 }),
      makeSummary('s-arch', { title: 'Archived Note', updatedAt: 400 }),
      makeSummary('s-del', { title: 'Deleted Ghost', updatedAt: 500 }),
    ];

    const catalogMetaById: Readonly<Record<string, SessionCatalogMeta>> = {
      's-old': makeMeta('s-old', { scenarioId: 'identity' }),
      's-pin': makeMeta('s-pin', { pinned: true, scenarioId: 'fog-mystery' }),
      's-bm': makeMeta('s-bm', { bookmarked: true, clusterLabel: 'Favorites' }),
      's-arch': makeMeta('s-arch', {
        archived: true,
        bookmarked: true,
        clusterLabel: 'Completed',
      }),
      's-del': makeMeta('s-del', { deleted: true, pinned: true }),
    };

    const layerTitleById = new Map<string, string>([['fog-mystery', 'Fog Mystery']]);

    const activeClustered = projectSessionCatalog({
      sessions,
      catalogMetaById,
      layerTitleById,
      labels,
      filterTab: 'active',
      groupingMode: 'clustered',
      searchQuery: '',
    });

    expect(activeClustered.counts).toEqual({
      activeCount: 3,
      bookmarkedCount: 1,
      archivedCount: 1,
    });
    expect(activeClustered.allNonDeletedSessionIds).toEqual([
      SessionId('s-old'),
      SessionId('s-pin'),
      SessionId('s-bm'),
      SessionId('s-arch'),
    ]);
    expect(activeClustered.distinctCustomClusters).toEqual(['Completed', 'Favorites']);
    expect(activeClustered.groups.map((g) => g.clusterKey)).toEqual([
      PINNED_CLUSTER_KEY,
      'custom:Favorites',
      PURE_CHAT_CLUSTER_KEY,
    ]);
    expect(activeClustered.groups[0]?.items.map((i) => i.sessionId)).toEqual([SessionId('s-pin')]);

    // Timeline view keeps pinned first then newest-first
    const activeTimeline = projectSessionCatalog({
      sessions,
      catalogMetaById,
      layerTitleById,
      labels,
      filterTab: 'active',
      groupingMode: 'timeline',
      searchQuery: '',
    });
    expect(activeTimeline.groups).toEqual([]);
    expect(activeTimeline.visibleItems.map((i) => i.sessionId)).toEqual([
      SessionId('s-pin'),
      SessionId('s-bm'),
      SessionId('s-old'),
    ]);

    // Bookmarked tab excludes archived sessions even when archived session has bookmarked=true
    const bookmarkedView = projectSessionCatalog({
      sessions,
      catalogMetaById,
      layerTitleById,
      labels,
      filterTab: 'bookmarked',
      groupingMode: 'clustered',
      searchQuery: '',
    });
    expect(bookmarkedView.visibleItems.map((i) => i.sessionId)).toEqual([SessionId('s-bm')]);

    // Archived tab surfaces archived sessions and IDs for batch clear
    const archivedView = projectSessionCatalog({
      sessions,
      catalogMetaById,
      layerTitleById,
      labels,
      filterTab: 'archived',
      groupingMode: 'clustered',
      searchQuery: '',
    });
    expect(archivedView.visibleItems.map((i) => i.sessionId)).toEqual([SessionId('s-arch')]);
    expect(archivedView.archivedSessionIds).toEqual([SessionId('s-arch')]);

    // Search matches both title and cluster label case-insensitively
    const searchByCluster = projectSessionCatalog({
      sessions,
      catalogMetaById,
      layerTitleById,
      labels,
      filterTab: 'active',
      groupingMode: 'clustered',
      searchQuery: 'favorites',
    });
    expect(searchByCluster.visibleItems.map((i) => i.sessionId)).toEqual([SessionId('s-bm')]);
  });

  it('picks next non-deleted active session cleanly when active session is deleted', () => {
    const sessions = [
      makeSummary('s1', { updatedAt: 300 }),
      makeSummary('s2', { updatedAt: 200 }),
      makeSummary('s3', { updatedAt: 100 }),
    ];
    const metaById: Readonly<Record<string, SessionCatalogMeta>> = {
      s3: makeMeta('s3', { archived: true }),
    };

    expect(
      resolveNextActiveSessionIdAfterDelete(SessionId('s1'), [SessionId('s2')], sessions, metaById),
    ).toBe(SessionId('s1'));

    expect(
      resolveNextActiveSessionIdAfterDelete(SessionId('s1'), [SessionId('s1')], sessions, metaById),
    ).toBe(SessionId('s2'));

    expect(
      resolveNextActiveSessionIdAfterDelete(
        SessionId('s1'),
        [SessionId('s1'), SessionId('s2'), SessionId('s3')],
        sessions,
        metaById,
      ),
    ).toBeUndefined();
  });
});

describe('pages/chat session management UI & i18n parity', () => {
  afterEach(() => {
    cleanup();
  });

  it('maintains 100% Fluent key and attribute parity between zh-CN and en-US', () => {
    const zh = extractFluentKeySignature(chatZhCn);
    const en = extractFluentKeySignature(chatEnUs);

    expect([...zh.keys()].sort()).toEqual([...en.keys()].sort());
    for (const [key, zhAttrs] of zh.entries()) {
      expect(en.get(key), `Attribute parity mismatch for Fluent key "${key}"`).toEqual(zhAttrs);
    }
  });

  it('supports pin, bookmark + filter tab, archive + restore, rename, clustering toggle & custom group, and active-session delete fallback', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeI18n = [
      i18nCtrl.service.registerResources({
        namespace: 'pages.chat',
        resources: { 'zh-CN': chatZhCn, 'en-US': chatEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'widgets.story-stage',
        resources: { 'zh-CN': storyStageZhCn, 'en-US': storyStageEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'widgets.chat-thread',
        resources: { 'zh-CN': chatThreadZhCn, 'en-US': chatThreadEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'widgets.chat-composer',
        resources: { 'zh-CN': chatComposerZhCn, 'en-US': chatComposerEnUs },
      }),
    ];
    const themeCtrl = createTavernThemeService();
    const a2ui = createTavernA2UIService();
    const liveSession = createTavernLiveSessionBridge();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);

    const s1 = SessionId('sess-fog-1');
    const s2 = SessionId('sess-pure-2');
    const s3 = SessionId('sess-fog-3');

    const initialSessions: SessionSummary[] = [
      makeSummary(s1, { title: 'Clocktower Opening', updatedAt: 3_000 }),
      makeSummary(s2, { title: 'Freeform Brainstorm', updatedAt: 2_000 }),
      makeSummary(s3, { title: 'Harbor Investigation', updatedAt: 1_000 }),
    ];

    const catalogDb = new Map<SessionId, SessionCatalogMeta>([
      [s1, makeMeta(s1, { scenarioId: 'fog-mystery', updatedAtMs: 3_000 })],
      [s2, makeMeta(s2, { scenarioId: 'identity', updatedAtMs: 2_000 })],
      [s3, makeMeta(s3, { scenarioId: 'fog-mystery', updatedAtMs: 1_000 })],
    ]);

    const fogLayer: PromptLayerDef = {
      id: parseLayerId('fog-mystery'),
      version: '1.0.0',
      title: 'Fog Mystery',
      archetype: 'recipe',
      playable: true,
      sections: {},
    };

    const renameRemoteCalls: Array<{ readonly sessionId: SessionId; readonly title: string }> = [];
    const deleteRpcCalls: Array<readonly SessionId[]> = [];
    const updateMetaRpcCalls: Array<VirtualismRpcRequestInput<'sessions/updateCatalogMeta'>> = [];

    const rpc: TavernRpcClient = {
      async call<E extends VirtualismRpcEndpoint>(
        endpoint: E,
        payload: VirtualismRpcRequestInput<E>,
      ): Promise<VirtualismRpcCallResult<VirtualismRpcResponse<E>>> {
        if (endpoint === 'layers/list') {
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['layers/list'].response.parse({
              layers: [fogLayer],
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['assets/list'].response.parse({
              packages: [],
              layers: [fogLayer],
              pendingCodeTrust: [],
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'sessions/listCatalogMeta') {
          const parsedReq =
            VIRTUALISM_RPC_SCHEMAS['sessions/listCatalogMeta'].request.parse(payload);
          const ids = parsedReq.sessionIds;
          const items =
            ids !== undefined
              ? ids
                  .map((id) => catalogDb.get(id))
                  .filter((item): item is SessionCatalogMeta => item !== undefined)
              : [...catalogDb.values()];
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['sessions/listCatalogMeta'].response.parse({
              items,
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'sessions/updateCatalogMeta') {
          const parsedReq =
            VIRTUALISM_RPC_SCHEMAS['sessions/updateCatalogMeta'].request.parse(payload);
          updateMetaRpcCalls.push(parsedReq);
          const existing = catalogDb.get(parsedReq.sessionId);
          const nextCustomTitle =
            parsedReq.customTitle === undefined
              ? existing?.customTitle
              : parsedReq.customTitle === null
                ? undefined
                : parsedReq.customTitle;
          const nextClusterLabel =
            parsedReq.clusterLabel === undefined
              ? existing?.clusterLabel
              : parsedReq.clusterLabel === null
                ? undefined
                : parsedReq.clusterLabel;
          const updated: SessionCatalogMeta = {
            sessionId: parsedReq.sessionId,
            pinned: parsedReq.pinned ?? existing?.pinned ?? false,
            bookmarked: parsedReq.bookmarked ?? existing?.bookmarked ?? false,
            archived: parsedReq.archived ?? existing?.archived ?? false,
            deleted: existing?.deleted ?? false,
            ...(nextCustomTitle !== undefined ? { customTitle: nextCustomTitle } : {}),
            ...(nextClusterLabel !== undefined ? { clusterLabel: nextClusterLabel } : {}),
            ...(existing?.scenarioId !== undefined ? { scenarioId: existing.scenarioId } : {}),
            updatedAtMs: Date.now(),
          };
          catalogDb.set(parsedReq.sessionId, updated);
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['sessions/updateCatalogMeta'].response.parse({
              meta: updated,
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'sessions/delete') {
          const parsedReq = VIRTUALISM_RPC_SCHEMAS['sessions/delete'].request.parse(payload);
          deleteRpcCalls.push(parsedReq.sessionIds);
          for (const id of parsedReq.sessionIds) {
            const existing = catalogDb.get(id);
            catalogDb.set(id, {
              sessionId: id,
              pinned: existing?.pinned ?? false,
              bookmarked: existing?.bookmarked ?? false,
              archived: existing?.archived ?? false,
              deleted: true,
              ...(existing?.scenarioId !== undefined ? { scenarioId: existing.scenarioId } : {}),
              updatedAtMs: Date.now(),
            });
          }
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['sessions/delete'].response.parse({
              deletedIds: parsedReq.sessionIds,
            }) as VirtualismRpcResponse<E>,
          };
        }
        return {
          ok: false,
          error: { code: 'UNHANDLED', message: `Unhandled endpoint ${endpoint}` },
        };
      },
      async uploadBundle() {
        return { ok: false, error: { code: 'NOT_USED', message: 'not used' } };
      },
      resolveCasUrl(uri) {
        return String(uri);
      },
      resolveAssetUrl(uri) {
        return String(uri);
      },
    };

    const fakeRemote = {
      session: {
        list: async () => ({
          ok: true as const,
          value: { items: initialSessions },
        }),
        follow: async function* () {
          // Empty finite stream for sidebar tests
        },
        prompt: async () => ({ ok: true as const, value: { accepted: true as const } }),
        cancel: async () => ({ ok: true as const, value: { accepted: true as const } }),
        rename: async (req: { readonly sessionId: SessionId; readonly title: string }) => {
          renameRemoteCalls.push(req);
          return { ok: true as const, value: { title: req.title, seq: 1 } };
        },
      },
    } as unknown as ClientRemote;

    const activeHistory: Array<SessionId | undefined> = [];

    function Harness() {
      const [activeSessionId, setActiveSessionId] = useState<SessionId | undefined>(s1);
      const shell: TavernShellContextValue = {
        rpc,
        remote: fakeRemote,
        i18n: i18nCtrl.service,
        theme: themeCtrl.service,
        a2ui,
        liveSession,
        storyUI,
        activePanel: 'chat',
        previousWorkspacePanel: 'chat',
        activeSettingsSection: 'appearance',
        setActivePanel: () => undefined,
        openSettings: () => undefined,
        setSettingsSection: () => undefined,
        exitSettings: () => undefined,
        activeSessionId,
        setActiveSessionId: (next) => {
          activeHistory.push(next);
          setActiveSessionId(next);
        },
        renderSlot: () => null,
        SessionProvider: ({ children }) => <>{children}</>,
      };

      return (
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shell}>
            <ChatPage />
          </TavernShellProvider>
        </LocalizationProvider>
      );
    }

    try {
      const view = render(<Harness />);

      // 1. Initial clustered view groups Fog Mystery (s1, s3) and Pure Native Chat (s2)
      await waitFor(() => {
        expect(
          view.container.querySelector('[data-session-cluster="story:fog-mystery"]'),
        ).not.toBeNull();
        expect(view.container.querySelector('[data-session-cluster="pure-chat"]')).not.toBeNull();
      });

      // 2. Opening action menu on s2 must NOT switch active session away from s1
      const menuTriggerS2 = view.container.querySelector(`[data-session-menu-trigger="${s2}"]`);
      expect(menuTriggerS2).not.toBeNull();
      if (menuTriggerS2 instanceof HTMLElement) {
        fireEvent.click(menuTriggerS2);
      }
      expect(activeHistory).toEqual([]);
      expect(
        view.container
          .querySelector(`[data-session-row="${s1}"]`)
          ?.getAttribute('data-session-active'),
      ).toBe('true');

      // 3. Pin s2 -> creates __pinned__ top group and marks indicator
      const pinBtn = view.container.querySelector('[data-session-action="pin"]');
      expect(pinBtn).not.toBeNull();
      if (pinBtn instanceof HTMLElement) {
        fireEvent.click(pinBtn);
      }
      await waitFor(() => {
        const pinnedGroup = view.container.querySelector(
          `[data-session-cluster="${PINNED_CLUSTER_KEY}"]`,
        );
        expect(pinnedGroup).not.toBeNull();
        expect(pinnedGroup?.querySelector(`[data-session-row="${s2}"]`)).not.toBeNull();
        expect(
          pinnedGroup?.querySelector(
            `[data-session-row="${s2}"] [data-session-indicator="pinned"]`,
          ),
        ).not.toBeNull();
      });

      // 4. Bookmark s3 and verify Bookmarked tab
      const menuTriggerS3 = view.container.querySelector(`[data-session-menu-trigger="${s3}"]`);
      if (menuTriggerS3 instanceof HTMLElement) {
        fireEvent.click(menuTriggerS3);
      }
      const bookmarkBtn = view.container.querySelector('[data-session-action="bookmark"]');
      if (bookmarkBtn instanceof HTMLElement) {
        fireEvent.click(bookmarkBtn);
      }
      await waitFor(() => {
        expect(
          view.container.querySelector(
            `[data-session-row="${s3}"] [data-session-indicator="bookmarked"]`,
          ),
        ).not.toBeNull();
      });

      const bookmarkedTab = view.container.querySelector('[data-sessions-filter-tab="bookmarked"]');
      if (bookmarkedTab instanceof HTMLElement) {
        fireEvent.click(bookmarkedTab);
      }
      expect(view.container.querySelector(`[data-session-row="${s3}"]`)).not.toBeNull();
      expect(view.container.querySelector(`[data-session-row="${s1}"]`)).toBeNull();

      // Return to Active tab
      const activeTab = view.container.querySelector('[data-sessions-filter-tab="active"]');
      if (activeTab instanceof HTMLElement) {
        fireEvent.click(activeTab);
      }

      // 5. Rename s1 via Dialog -> calls both remote.session.rename and sessions/updateCatalogMeta
      const menuTriggerS1 = view.container.querySelector(`[data-session-menu-trigger="${s1}"]`);
      if (menuTriggerS1 instanceof HTMLElement) {
        fireEvent.click(menuTriggerS1);
      }
      const renameBtn = view.container.querySelector('[data-session-action="rename"]');
      if (renameBtn instanceof HTMLElement) {
        fireEvent.click(renameBtn);
      }
      const renameInput = document.body.querySelector('[data-session-rename-input="true"]');
      expect(renameInput).not.toBeNull();
      if (renameInput instanceof HTMLInputElement) {
        fireEvent.change(renameInput, { target: { value: 'Midnight Case File' } });
      }
      const renameSubmit = document.body.querySelector('[data-session-rename-submit="true"]');
      if (renameSubmit instanceof HTMLElement) {
        fireEvent.click(renameSubmit);
      }
      await waitFor(() => {
        expect(view.container.querySelector(`[data-session-row="${s1}"]`)?.textContent).toContain(
          'Midnight Case File',
        );
      });
      expect(renameRemoteCalls).toEqual([{ sessionId: s1, title: 'Midnight Case File' }]);

      // 6. Assign custom cluster to s3 -> creates custom:Detective Notes cluster
      const menuTriggerS3Cluster = view.container.querySelector(
        `[data-session-menu-trigger="${s3}"]`,
      );
      if (menuTriggerS3Cluster instanceof HTMLElement) {
        fireEvent.click(menuTriggerS3Cluster);
      }
      const clusterActionBtn = view.container.querySelector('[data-session-action="cluster"]');
      if (clusterActionBtn instanceof HTMLElement) {
        fireEvent.click(clusterActionBtn);
      }
      const clusterInput = document.body.querySelector('[data-session-cluster-input="true"]');
      expect(clusterInput).not.toBeNull();
      if (clusterInput instanceof HTMLInputElement) {
        fireEvent.change(clusterInput, { target: { value: 'Detective Notes' } });
      }
      const clusterSubmit = document.body.querySelector('[data-session-cluster-submit="true"]');
      if (clusterSubmit instanceof HTMLElement) {
        fireEvent.click(clusterSubmit);
      }
      await waitFor(() => {
        expect(
          view.container.querySelector('[data-session-cluster="custom:Detective Notes"]'),
        ).not.toBeNull();
      });

      // Reuse existing custom cluster pill on s1, then reset s1 back to automatic story clustering
      const menuTriggerS1Cluster = view.container.querySelector(
        `[data-session-menu-trigger="${s1}"]`,
      );
      if (menuTriggerS1Cluster instanceof HTMLElement) {
        fireEvent.click(menuTriggerS1Cluster);
      }
      const clusterActionS1 = view.container.querySelector('[data-session-action="cluster"]');
      if (clusterActionS1 instanceof HTMLElement) {
        fireEvent.click(clusterActionS1);
      }
      const existingPill = document.body.querySelector(
        '[data-session-cluster-pick="Detective Notes"]',
      );
      expect(existingPill).not.toBeNull();
      if (existingPill instanceof HTMLElement) {
        fireEvent.click(existingPill);
      }
      const clusterSubmit2 = document.body.querySelector('[data-session-cluster-submit="true"]');
      if (clusterSubmit2 instanceof HTMLElement) {
        fireEvent.click(clusterSubmit2);
      }
      await waitFor(() => {
        const customGroup = view.container.querySelector(
          '[data-session-cluster="custom:Detective Notes"]',
        );
        expect(customGroup?.querySelector(`[data-session-row="${s1}"]`)).not.toBeNull();
      });

      // Reset s1 back to auto story clustering
      const menuTriggerS1Reset = view.container.querySelector(
        `[data-session-menu-trigger="${s1}"]`,
      );
      if (menuTriggerS1Reset instanceof HTMLElement) {
        fireEvent.click(menuTriggerS1Reset);
      }
      const clusterActionS1Reset = view.container.querySelector('[data-session-action="cluster"]');
      if (clusterActionS1Reset instanceof HTMLElement) {
        fireEvent.click(clusterActionS1Reset);
      }
      const clusterResetBtn = document.body.querySelector('[data-session-cluster-reset="true"]');
      expect(clusterResetBtn).not.toBeNull();
      if (clusterResetBtn instanceof HTMLElement) {
        fireEvent.click(clusterResetBtn);
      }
      await waitFor(() => {
        const storyGroup = view.container.querySelector(
          '[data-session-cluster="story:fog-mystery"]',
        );
        expect(storyGroup?.querySelector(`[data-session-row="${s1}"]`)).not.toBeNull();
      });

      // 6b. Search input filters by title/cluster label cleanly
      const searchInput = view.container.querySelector('[data-sessions-search="true"]');
      expect(searchInput).not.toBeNull();
      if (searchInput instanceof HTMLInputElement) {
        fireEvent.change(searchInput, { target: { value: 'Midnight Case' } });
      }
      expect(view.container.querySelector(`[data-session-row="${s1}"]`)).not.toBeNull();
      expect(view.container.querySelector(`[data-session-row="${s2}"]`)).toBeNull();
      if (searchInput instanceof HTMLInputElement) {
        fireEvent.change(searchInput, { target: { value: '' } });
      }

      // 7. Toggle clustering off -> flat timeline view; toggle back on -> clustered view
      const clusterToggle = view.container.querySelector(
        '[data-sessions-toggle-clustering="true"]',
      );
      expect(clusterToggle?.getAttribute('aria-pressed')).toBe('true');
      if (clusterToggle instanceof HTMLElement) {
        fireEvent.click(clusterToggle);
      }
      expect(clusterToggle?.getAttribute('aria-pressed')).toBe('false');
      expect(view.container.querySelector('[data-sessions-timeline-list="true"]')).not.toBeNull();
      if (clusterToggle instanceof HTMLElement) {
        fireEvent.click(clusterToggle);
      }
      expect(clusterToggle?.getAttribute('aria-pressed')).toBe('true');

      // 8. Archive s3 -> moves to Archived tab; restore returns it to Active tab
      const menuTriggerS3Archive = view.container.querySelector(
        `[data-session-menu-trigger="${s3}"]`,
      );
      if (menuTriggerS3Archive instanceof HTMLElement) {
        fireEvent.click(menuTriggerS3Archive);
      }
      const archiveAction = view.container.querySelector('[data-session-action="archive"]');
      if (archiveAction instanceof HTMLElement) {
        fireEvent.click(archiveAction);
      }
      await waitFor(() => {
        expect(view.container.querySelector(`[data-session-row="${s3}"]`)).toBeNull();
      });

      const archivedTab = view.container.querySelector('[data-sessions-filter-tab="archived"]');
      if (archivedTab instanceof HTMLElement) {
        fireEvent.click(archivedTab);
      }
      expect(view.container.querySelector(`[data-session-row="${s3}"]`)).not.toBeNull();
      expect(view.container.querySelector('[data-sessions-clear-archived="true"]')).not.toBeNull();

      // Restore s3 from archive
      const menuTriggerS3Restore = view.container.querySelector(
        `[data-session-menu-trigger="${s3}"]`,
      );
      if (menuTriggerS3Restore instanceof HTMLElement) {
        fireEvent.click(menuTriggerS3Restore);
      }
      const unarchiveAction = view.container.querySelector('[data-session-action="archive"]');
      if (unarchiveAction instanceof HTMLElement) {
        fireEvent.click(unarchiveAction);
      }
      await waitFor(() => {
        expect(view.container.querySelector(`[data-session-row="${s3}"]`)).toBeNull();
      });

      if (activeTab instanceof HTMLElement) {
        fireEvent.click(activeTab);
      }
      expect(view.container.querySelector(`[data-session-row="${s3}"]`)).not.toBeNull();

      // 9. Delete currently active session s1 -> removes s1 and falls back to pinned s2
      const menuTriggerS1Delete = view.container.querySelector(
        `[data-session-menu-trigger="${s1}"]`,
      );
      if (menuTriggerS1Delete instanceof HTMLElement) {
        fireEvent.click(menuTriggerS1Delete);
      }
      const deleteAction = view.container.querySelector('[data-session-action="delete"]');
      expect(deleteAction).not.toBeNull();
      if (deleteAction instanceof HTMLElement) {
        fireEvent.click(deleteAction);
      }

      await waitFor(() => {
        expect(view.container.querySelector(`[data-session-row="${s1}"]`)).toBeNull();
        expect(
          view.container
            .querySelector(`[data-session-row="${s2}"]`)
            ?.getAttribute('data-session-active'),
        ).toBe('true');
      });
      expect(deleteRpcCalls).toEqual([[s1]]);
      expect(activeHistory.at(-1)).toBe(s2);

      // 10. Archive s3 again and batch-clear archived via [data-sessions-clear-archived="true"]
      const menuTriggerS3Batch = view.container.querySelector(
        `[data-session-menu-trigger="${s3}"]`,
      );
      if (menuTriggerS3Batch instanceof HTMLElement) {
        fireEvent.click(menuTriggerS3Batch);
      }
      const archiveForBatch = view.container.querySelector('[data-session-action="archive"]');
      if (archiveForBatch instanceof HTMLElement) {
        fireEvent.click(archiveForBatch);
      }
      await waitFor(() => {
        expect(view.container.querySelector(`[data-session-row="${s3}"]`)).toBeNull();
      });

      if (archivedTab instanceof HTMLElement) {
        fireEvent.click(archivedTab);
      }
      const clearArchivedBtn = view.container.querySelector(
        '[data-sessions-clear-archived="true"]',
      );
      expect(clearArchivedBtn).not.toBeNull();
      if (clearArchivedBtn instanceof HTMLElement) {
        fireEvent.click(clearArchivedBtn);
      }
      await waitFor(() => {
        expect(deleteRpcCalls).toEqual([[s1], [s3]]);
        expect(view.container.querySelector(`[data-session-row="${s3}"]`)).toBeNull();
      });

      // 11. Delete final active session s2 -> falls back cleanly to undefined (launcher)
      if (activeTab instanceof HTMLElement) {
        fireEvent.click(activeTab);
      }
      const menuTriggerS2Final = view.container.querySelector(
        `[data-session-menu-trigger="${s2}"]`,
      );
      if (menuTriggerS2Final instanceof HTMLElement) {
        fireEvent.click(menuTriggerS2Final);
      }
      const deleteFinal = view.container.querySelector('[data-session-action="delete"]');
      if (deleteFinal instanceof HTMLElement) {
        fireEvent.click(deleteFinal);
      }
      await waitFor(() => {
        expect(view.container.querySelector(`[data-session-row="${s2}"]`)).toBeNull();
        expect(activeHistory.at(-1)).toBeUndefined();
      });
      expect(deleteRpcCalls).toEqual([[s1], [s3], [s2]]);
      expect(updateMetaRpcCalls.length).toBeGreaterThanOrEqual(7);

      view.unmount();
    } finally {
      for (const dispose of disposeI18n) {
        dispose();
      }
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });
});

describe('pages/chat seamless branch continuity & custom sandboxUi preservation', () => {
  afterEach(() => {
    cleanup();
  });

  it('keeps continuityKey stable across in-tree branch transitions and rotates epoch on unrelated or launcher switches', () => {
    const sA = SessionId('sess-a');
    const sB = SessionId('sess-b');
    const sC = SessionId('sess-c');
    const sUnrelated = SessionId('sess-unrelated');

    const initial = createInitialStageContinuity(sA);
    expect(initial.continuityKey).toBe('stage:0:sess-a');
    expect(initial.isBranchContinuation).toBe(false);

    // Matching in-tree branch switch A -> B preserves continuityKey & epoch
    const afterBranchB = resolveNextStageContinuity(initial, sB, {
      fromSessionId: sA,
      toSessionId: sB,
    });
    expect(afterBranchB).toEqual({
      sessionId: sB,
      continuityKey: 'stage:0:sess-a',
      isBranchContinuation: true,
      epoch: 0,
    });

    // Chained branch switch B -> C preserves the exact same continuityKey
    const afterBranchC = resolveNextStageContinuity(afterBranchB, sC, {
      fromSessionId: sB,
      toSessionId: sC,
    });
    expect(afterBranchC.continuityKey).toBe('stage:0:sess-a');
    expect(afterBranchC.isBranchContinuation).toBe(true);

    // Returning to sA via sidebar (pendingBranch === null) increments epoch and rotates continuityKey
    const afterSidebarReturnA = resolveNextStageContinuity(afterBranchC, sA, null);
    expect(afterSidebarReturnA.isBranchContinuation).toBe(false);
    expect(afterSidebarReturnA.epoch).toBe(1);
    expect(afterSidebarReturnA.continuityKey).toBe('stage:1:sess-a');
    expect(afterSidebarReturnA.continuityKey).not.toBe(initial.continuityKey);

    // Mismatched sourceSessionId never falsely continues continuity
    const afterMismatched = resolveNextStageContinuity(afterSidebarReturnA, sUnrelated, {
      fromSessionId: sB,
      toSessionId: sUnrelated,
    });
    expect(afterMismatched.isBranchContinuation).toBe(false);
    expect(afterMismatched.continuityKey).toBe('stage:2:sess-unrelated');

    // Returning to launcher clears continuityKey and rotates epoch
    const afterLauncher = resolveNextStageContinuity(afterMismatched, undefined, null);
    expect(afterLauncher).toEqual({
      sessionId: undefined,
      isBranchContinuation: false,
      epoch: 3,
    });
  });

  it('keeps custom mode:stage sandboxUi iframe mounted without srcDoc reload or immersive reset across regenerateTurn async snapshot gap, and resets cleanly on unrelated sidebar switch', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeI18n = [
      i18nCtrl.service.registerResources({
        namespace: 'pages.chat',
        resources: { 'zh-CN': chatZhCn, 'en-US': chatEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'widgets.story-stage',
        resources: { 'zh-CN': storyStageZhCn, 'en-US': storyStageEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'widgets.chat-thread',
        resources: { 'zh-CN': chatThreadZhCn, 'en-US': chatThreadEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'widgets.chat-composer',
        resources: { 'zh-CN': chatComposerZhCn, 'en-US': chatComposerEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'entities.sandbox-hud',
        resources: { 'zh-CN': sandboxHudZhCn, 'en-US': sandboxHudEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'entities.narrative-turn',
        resources: { 'zh-CN': narrativeTurnZhCn, 'en-US': narrativeTurnEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'features.branch-navigation',
        resources: { 'zh-CN': branchNavigationZhCn, 'en-US': branchNavigationEnUs },
      }),
    ];
    const themeCtrl = createTavernThemeService();
    const a2ui = createTavernA2UIService();
    const liveSession = createTavernLiveSessionBridge();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);

    const sessionA = SessionId('session-a');
    const sessionB = SessionId('session-b');
    const sessionC = SessionId('session-c');
    const sessionUnrelated = SessionId('session-unrelated');

    const stageSurface: SandboxUiSurfaceDef = {
      title: 'Lantern VN Stage',
      mode: 'stage',
      html: '<main id="vn-root">Lantern Harbor Stage</main><script>window.Virtualism.onState(s => s.turns); const go = p => window.Virtualism.sendPrompt(p);</script>',
    };

    const scenarioLayerId = parseLayerId('lantern-harbor');
    const scenarioLayer: PromptLayerDef = {
      id: scenarioLayerId,
      version: '1.0.0',
      title: 'Lantern Harbor',
      archetype: 'recipe',
      playable: true,
      sections: {},
      sandboxUi: stageSurface,
    };

    const makeScenarioLockEvent = (): {
      readonly type: string;
      readonly seq: number;
      readonly time: number;
      readonly data: ScenarioLockPayload;
    } => ({
      type: PLUGIN_RECORD_TYPES.scenarioLock,
      seq: 0,
      time: 1_000,
      data: {
        schemaVersion: 1,
        scenarioId: parseScenarioId('lantern-harbor'),
        layerOrder: [scenarioLayerId],
        compiledTier0: 'System prompt.',
        characterSnapshots: {},
        initialWorldState: { hp: 20 },
        sandboxUiSnapshot: stageSurface,
        mode: 'dm',
        tailPlacement: 'after-user',
      },
    });

    const makeTurnEvents = (assistantText: string) => [
      makeScenarioLockEvent(),
      { type: 'turn/start', seq: 1, time: 1_001, data: { turn: 1 } },
      {
        type: 'user/message',
        seq: 2,
        time: 1_002,
        data: {
          turn: 1,
          message: { role: 'user', content: [{ type: 'text', text: 'Inspect the pier.' }] },
        },
      },
      {
        type: 'assistant/message',
        seq: 3,
        time: 1_003,
        data: {
          turn: 1,
          step: 0,
          message: { role: 'assistant', content: [{ type: 'text', text: assistantText }] },
        },
      },
      { type: 'turn/end', seq: 4, time: 1_004, data: { turn: 1, reason: { kind: 'completed' } } },
    ];

    const createDeferred = () => {
      let resolveFn: () => void = () => undefined;
      const promise = new Promise<void>((resolve) => {
        resolveFn = resolve;
      });
      return { promise, resolve: resolveFn };
    };

    const sessionBSnapshotGate = createDeferred();
    const sessionBFollowStarted = createDeferred();
    const sessionCSnapshotGate = createDeferred();
    const sessionCFollowStarted = createDeferred();
    const unrelatedSnapshotGate = createDeferred();
    const unrelatedFollowStarted = createDeferred();

    const followCalls: SessionId[] = [];
    let swipeCount = 0;

    const initialSessions: SessionSummary[] = [
      makeSummary(sessionA, { title: 'Lantern Harbor Run', updatedAt: 3_000 }),
      makeSummary(sessionUnrelated, { title: 'Pure Chat Side Note', updatedAt: 2_000 }),
    ];

    const catalogMetaItems: SessionCatalogMeta[] = [
      makeMeta(sessionA, { scenarioId: 'lantern-harbor', updatedAtMs: 3_000 }),
      makeMeta(sessionUnrelated, { scenarioId: 'identity', updatedAtMs: 2_000 }),
    ];

    const rpc: TavernRpcClient = {
      async call<E extends VirtualismRpcEndpoint>(
        endpoint: E,
        payload: VirtualismRpcRequestInput<E>,
      ): Promise<VirtualismRpcCallResult<VirtualismRpcResponse<E>>> {
        if (endpoint === 'layers/list') {
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['layers/list'].response.parse({
              layers: [scenarioLayer],
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['assets/list'].response.parse({
              packages: [],
              layers: [scenarioLayer],
              pendingCodeTrust: [],
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'sessions/listCatalogMeta') {
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['sessions/listCatalogMeta'].response.parse({
              items: catalogMetaItems,
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'branches/swipeTurn') {
          const parsedReq = VIRTUALISM_RPC_SCHEMAS['branches/swipeTurn'].request.parse(payload);
          swipeCount += 1;
          const nextId = swipeCount === 1 ? sessionB : sessionC;
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['branches/swipeTurn'].response.parse({
              sessionId: nextId,
              parentSessionId: parsedReq.sessionId,
              lineageRootId: sessionA,
              forkTurn: parsedReq.turn,
              forkAnchorSeq: SessionSeq(1),
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'branches/listSiblings') {
          const parsedReq = VIRTUALISM_RPC_SCHEMAS['branches/listSiblings'].request.parse(payload);
          const siblings = [
            {
              sessionId: sessionA,
              parentSessionId: null,
              forkTurn: parsedReq.turn,
              forkAnchorSeq: SessionSeq(1),
              createdAtMs: 1_000,
            },
            ...(swipeCount >= 1
              ? [
                  {
                    sessionId: sessionB,
                    parentSessionId: sessionA,
                    forkTurn: parsedReq.turn,
                    forkAnchorSeq: SessionSeq(1),
                    createdAtMs: 2_000,
                  },
                ]
              : []),
            ...(swipeCount >= 2
              ? [
                  {
                    sessionId: sessionC,
                    parentSessionId: sessionB,
                    forkTurn: parsedReq.turn,
                    forkAnchorSeq: SessionSeq(1),
                    createdAtMs: 3_000,
                  },
                ]
              : []),
          ];
          const activeIndex = Math.max(
            0,
            siblings.findIndex((item) => item.sessionId === parsedReq.sessionId),
          );
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['branches/listSiblings'].response.parse({
              lineageRootId: sessionA,
              turn: parsedReq.turn,
              activeIndex,
              siblings,
            }) as VirtualismRpcResponse<E>,
          };
        }
        return {
          ok: false,
          error: { code: 'UNHANDLED', message: `Unhandled endpoint ${endpoint}` },
        };
      },
      async uploadBundle() {
        return { ok: false, error: { code: 'NOT_USED', message: 'not used' } };
      },
      resolveCasUrl(uri) {
        return String(uri);
      },
      resolveAssetUrl(uri) {
        return String(uri);
      },
    };

    const fakeRemote = {
      session: {
        list: async () => ({
          ok: true as const,
          value: { items: initialSessions },
        }),
        follow: async function* (
          req: { readonly address: { readonly kind: 'session'; readonly sessionId: SessionId } },
          signal?: AbortSignal,
        ) {
          const targetId = req.address.sessionId;
          followCalls.push(targetId);

          const waitGate = async (gate: Promise<void>): Promise<boolean> => {
            if (signal?.aborted) {
              return false;
            }
            await new Promise<void>((resolve) => {
              const onAbort = () => resolve();
              signal?.addEventListener('abort', onAbort, { once: true });
              void gate.then(() => {
                signal?.removeEventListener('abort', onAbort);
                resolve();
              });
            });
            return signal?.aborted !== true;
          };

          if (targetId === sessionA) {
            yield {
              type: 'snapshot' as const,
              records: makeTurnEvents('Original fog rolls across the pier.').map((event) => ({
                event,
              })),
            };
          } else if (targetId === sessionB) {
            sessionBFollowStarted.resolve();
            if (!(await waitGate(sessionBSnapshotGate.promise))) {
              return;
            }
            yield {
              type: 'snapshot' as const,
              records: makeTurnEvents('Regenerated lantern light cuts through the mist.').map(
                (event) => ({ event }),
              ),
            };
          } else if (targetId === sessionC) {
            sessionCFollowStarted.resolve();
            if (!(await waitGate(sessionCSnapshotGate.promise))) {
              return;
            }
            yield {
              type: 'snapshot' as const,
              records: makeTurnEvents('Third branch reveals the harbor bell.').map((event) => ({
                event,
              })),
            };
          } else if (targetId === sessionUnrelated) {
            unrelatedFollowStarted.resolve();
            if (!(await waitGate(unrelatedSnapshotGate.promise))) {
              return;
            }
            yield {
              type: 'snapshot' as const,
              records: [
                {
                  event: {
                    type: 'turn/start',
                    seq: 0,
                    time: 2_000,
                    data: { turn: 1 },
                  },
                },
                {
                  event: {
                    type: 'assistant/message',
                    seq: 1,
                    time: 2_001,
                    data: {
                      turn: 1,
                      step: 0,
                      message: {
                        role: 'assistant',
                        content: [{ type: 'text', text: 'Unrelated pure chat reply.' }],
                      },
                    },
                  },
                },
                {
                  event: {
                    type: 'turn/end',
                    seq: 2,
                    time: 2_002,
                    data: { turn: 1, reason: { kind: 'completed' } },
                  },
                },
              ],
            };
          }

          await new Promise<void>((resolve) => {
            if (signal?.aborted) {
              resolve();
              return;
            }
            signal?.addEventListener('abort', () => resolve(), { once: true });
          });
        },
        prompt: async () => ({ ok: true as const, value: { accepted: true as const } }),
        cancel: async () => ({ ok: true as const, value: { accepted: true as const } }),
      },
    } as unknown as ClientRemote;

    const PassthroughSessionProvider: TavernShellContextValue['SessionProvider'] = ({
      children,
    }) => <>{children}</>;

    let observedActiveSessionId: SessionId | undefined = sessionA;
    let observedShellImmersive = false;

    function Harness() {
      const [activeSessionId, setActiveSessionIdState] = useState<SessionId | undefined>(sessionA);
      const [immersiveFullscreen, setImmersiveFullscreenState] = useState(false);

      observedActiveSessionId = activeSessionId;
      observedShellImmersive = immersiveFullscreen;

      const setActiveSessionId = useCallback(
        (next: SessionId | undefined, options?: Readonly<SetActiveSessionOptions>): void => {
          setActiveSessionIdState(next);
          if (next === undefined || options?.preserveImmersive !== true) {
            setImmersiveFullscreenState(false);
          }
        },
        [],
      );

      const shell: TavernShellContextValue = {
        rpc,
        remote: fakeRemote,
        i18n: i18nCtrl.service,
        theme: themeCtrl.service,
        a2ui,
        liveSession,
        storyUI,
        activePanel: 'chat',
        previousWorkspacePanel: 'chat',
        activeSettingsSection: 'appearance',
        setActivePanel: () => undefined,
        openSettings: () => undefined,
        setSettingsSection: () => undefined,
        exitSettings: () => undefined,
        activeSessionId,
        setActiveSessionId,
        immersiveFullscreen,
        setImmersiveFullscreen: setImmersiveFullscreenState,
        renderSlot: () => null,
        SessionProvider: PassthroughSessionProvider,
      };

      return (
        <StrictMode>
          <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
            <TavernShellProvider value={shell}>
              <ChatPage />
            </TavernShellProvider>
          </LocalizationProvider>
        </StrictMode>
      );
    }

    try {
      const view = render(<Harness />);

      // 1. Wait for session-a's custom mode:'stage' sandboxUi iframe to mount with Turn 1 settled
      await waitFor(() => {
        expect(view.container.querySelector('iframe')).not.toBeNull();
        expect(
          view.container
            .querySelector('[data-default-story-renderer="true"]')
            ?.getAttribute('data-story-stage-mode'),
        ).toBe('stage');
      });

      const iframeBefore = view.container.querySelector('iframe');
      expect(iframeBefore).toBeInstanceOf(HTMLIFrameElement);
      const srcDocBefore = iframeBefore?.getAttribute('srcdoc');
      expect(srcDocBefore).toBeTruthy();

      const postedFrames: unknown[] = [];
      const fakeIframeWindow = {
        postMessage: vi.fn((payload: unknown) => {
          postedFrames.push(payload);
        }),
      } as unknown as Window;
      if (iframeBefore !== null) {
        Object.defineProperty(iframeBefore, 'contentWindow', {
          configurable: true,
          value: fakeIframeWindow,
        });
        fireEvent.load(iframeBefore);
      }

      expect(postedFrames).toContainEqual(
        expect.objectContaining({
          type: 'virtualism:state',
          turns: [
            expect.objectContaining({
              turn: 1,
              segments: [
                expect.objectContaining({
                  markdown: 'Original fog rolls across the pier.',
                }),
              ],
            }),
          ],
        }),
      );

      // 2. Enter Immersive Fullscreen mode
      const enterImmersiveBtn = view.container.querySelector(
        '[data-toggle-immersive-stage="true"]',
      );
      expect(enterImmersiveBtn).not.toBeNull();
      if (enterImmersiveBtn instanceof HTMLElement) {
        fireEvent.click(enterImmersiveBtn);
      }
      await waitFor(() => {
        expect(
          view.container
            .querySelector('[data-story-stage="true"]')
            ?.getAttribute('data-story-immersive'),
        ).toBe('true');
        expect(observedShellImmersive).toBe(true);
      });

      // 3. Trigger regenerateTurn(1) from the custom stage iframe bridge -> forks session-b
      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeIframeWindow,
          data: { type: 'virtualism:regenerate-turn', turn: 1 },
        }),
      );

      // Wait until activeSessionId has switched to session-b and follow(session-b) has started,
      // while session-b's snapshot is still intentionally delayed behind sessionBSnapshotGate!
      await sessionBFollowStarted.promise;
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      // 4. PRE-SNAPSHOT ASYNC GAP ASSERTIONS:
      //    Exact same iframe DOM instance, untouched srcdoc, immersive fullscreen preserved!
      expect(observedActiveSessionId).toBe(sessionB);
      expect(view.container.querySelector('iframe')).toBe(iframeBefore);
      expect(iframeBefore?.getAttribute('srcdoc')).toBe(srcDocBefore);
      expect(
        view.container
          .querySelector('[data-story-stage="true"]')
          ?.getAttribute('data-story-immersive'),
      ).toBe('true');
      expect(observedShellImmersive).toBe(true);

      // 5. Release session-b's snapshot and verify atomic swap with zero iframe unmount/reload
      await act(async () => {
        sessionBSnapshotGate.resolve();
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(postedFrames).toContainEqual(
          expect.objectContaining({
            type: 'virtualism:state',
            turns: [
              expect.objectContaining({
                turn: 1,
                segments: [
                  expect.objectContaining({
                    markdown: 'Regenerated lantern light cuts through the mist.',
                  }),
                ],
              }),
            ],
          }),
        );
      });

      expect(view.container.querySelector('iframe')).toBe(iframeBefore);
      expect(iframeBefore?.getAttribute('srcdoc')).toBe(srcDocBefore);
      expect(
        view.container
          .querySelector('[data-story-stage="true"]')
          ?.getAttribute('data-story-immersive'),
      ).toBe('true');
      expect(observedShellImmersive).toBe(true);

      // 6. Exit immersive, manually open left Sessions drawer, regenerate again (session-b -> session-c):
      //    Sessions drawer stays open AND exact same iframe stays mounted!
      const exitImmersiveBtn = view.container.querySelector('[data-exit-immersive-stage="true"]');
      expect(exitImmersiveBtn).not.toBeNull();
      if (exitImmersiveBtn instanceof HTMLElement) {
        fireEvent.click(exitImmersiveBtn);
      }
      await waitFor(() => {
        expect(
          view.container
            .querySelector('[data-story-stage="true"]')
            ?.getAttribute('data-story-immersive'),
        ).toBe('false');
      });

      const toggleSessionsBtn = view.container.querySelector('[data-toggle-chat-sessions="true"]');
      expect(toggleSessionsBtn).not.toBeNull();
      if (toggleSessionsBtn instanceof HTMLElement) {
        fireEvent.click(toggleSessionsBtn);
      }
      await waitFor(() => {
        expect(
          view.container.querySelector(`[data-session-row="${sessionUnrelated}"]`),
        ).not.toBeNull();
      });

      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeIframeWindow,
          data: { type: 'virtualism:regenerate-turn', turn: 1 },
        }),
      );
      await sessionCFollowStarted.promise;
      await act(async () => {
        sessionCSnapshotGate.resolve();
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(observedActiveSessionId).toBe(sessionC);
        expect(postedFrames).toContainEqual(
          expect.objectContaining({
            type: 'virtualism:state',
            turns: [
              expect.objectContaining({
                turn: 1,
                segments: [
                  expect.objectContaining({
                    markdown: 'Third branch reveals the harbor bell.',
                  }),
                ],
              }),
            ],
          }),
        );
      });

      // Exact same iframe AND manually opened Sessions drawer remained open!
      expect(view.container.querySelector('iframe')).toBe(iframeBefore);
      expect(
        view.container.querySelector(`[data-session-row="${sessionUnrelated}"]`),
      ).not.toBeNull();

      // 7. Clicking an UNRELATED session in ChatSessionsSidebar immediately resets turnStore
      //    during the pre-snapshot gap so stale sandboxUi never bleeds into the unrelated session!
      const unrelatedBtn = view.container.querySelector(
        `[data-session-row="${sessionUnrelated}"] button`,
      );
      expect(unrelatedBtn).not.toBeNull();
      if (unrelatedBtn instanceof HTMLElement) {
        fireEvent.click(unrelatedBtn);
      }

      await unrelatedFollowStarted.promise;
      await act(async () => {
        await Promise.resolve();
      });

      expect(observedActiveSessionId).toBe(sessionUnrelated);
      expect(view.container.querySelector('iframe')).toBeNull();
      expect(
        view.container
          .querySelector('[data-default-story-renderer="true"]')
          ?.getAttribute('data-story-stage-mode'),
      ).toBe('classic');

      await act(async () => {
        unrelatedSnapshotGate.resolve();
        await Promise.resolve();
      });
      expect(followCalls).toContain(sessionA);
      expect(followCalls).toContain(sessionB);
      expect(followCalls).toContain(sessionC);
      expect(followCalls).toContain(sessionUnrelated);

      view.unmount();
    } finally {
      for (const dispose of disposeI18n) {
        dispose();
      }
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('keeps PromptSyncButton synced state steady across in-tree regenerateTurn while resetting immediately on unrelated session switches', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeI18n = [
      i18nCtrl.service.registerResources({
        namespace: 'pages.chat',
        resources: { 'zh-CN': chatZhCn, 'en-US': chatEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'widgets.story-stage',
        resources: { 'zh-CN': storyStageZhCn, 'en-US': storyStageEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'widgets.chat-thread',
        resources: { 'zh-CN': chatThreadZhCn, 'en-US': chatThreadEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'widgets.chat-composer',
        resources: { 'zh-CN': chatComposerZhCn, 'en-US': chatComposerEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'entities.sandbox-hud',
        resources: { 'zh-CN': sandboxHudZhCn, 'en-US': sandboxHudEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'entities.narrative-turn',
        resources: { 'zh-CN': narrativeTurnZhCn, 'en-US': narrativeTurnEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'features.branch-navigation',
        resources: { 'zh-CN': branchNavigationZhCn, 'en-US': branchNavigationEnUs },
      }),
    ];
    const themeCtrl = createTavernThemeService();
    const a2ui = createTavernA2UIService();
    const liveSession = createTavernLiveSessionBridge();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);

    const scenarioLayerId = parseLayerId('lantern-harbor');
    const sessionA = SessionId('sess-sync-branch-a');
    const sessionB = SessionId('sess-sync-branch-b');
    const sessionUnrelated = SessionId('sess-sync-unrelated');

    const stageSurface: SandboxUiSurfaceDef = {
      title: 'Lantern Harbor Stage',
      mode: 'stage',
      html: '<main id="vn-root">Lantern Harbor Stage</main><script>window.Virtualism.onState(s => s.turns); const go = p => window.Virtualism.sendPrompt(p);</script>',
    };
    const scenarioLayer: PromptLayerDef = {
      id: scenarioLayerId,
      version: '2.0.0',
      title: 'Lantern Harbor',
      archetype: 'recipe',
      playable: true,
      sections: {},
      sandboxUi: stageSurface,
    };

    const makeTurnEvents = (assistantText: string, compiledTier0: string) => [
      {
        type: PLUGIN_RECORD_TYPES.scenarioLock,
        seq: 0,
        time: 1_000,
        data: {
          schemaVersion: 1,
          scenarioId: parseScenarioId('lantern-harbor'),
          layerOrder: [scenarioLayerId],
          compiledTier0,
          characterSnapshots: {},
          initialWorldState: { hp: 20 },
          sandboxUiSnapshot: stageSurface,
          mode: 'dm',
          tailPlacement: 'after-user',
        } satisfies ScenarioLockPayload,
      },
      { type: 'turn/start', seq: 1, time: 1_001, data: { turn: 1 } },
      {
        type: 'user/message',
        seq: 2,
        time: 1_002,
        data: {
          turn: 1,
          message: { role: 'user', content: [{ type: 'text', text: 'Inspect the pier.' }] },
        },
      },
      {
        type: 'assistant/message',
        seq: 3,
        time: 1_003,
        data: {
          turn: 1,
          step: 0,
          message: { role: 'assistant', content: [{ type: 'text', text: assistantText }] },
        },
      },
      { type: 'turn/end', seq: 4, time: 1_004, data: { turn: 1, reason: { kind: 'completed' } } },
    ];

    const createDeferred = () => {
      let resolveFn: () => void = () => undefined;
      const promise = new Promise<void>((resolve) => {
        resolveFn = resolve;
      });
      return { promise, resolve: resolveFn };
    };

    const sessionBStatusStarted = createDeferred();
    const sessionBStatusGate = createDeferred();
    const sessionBFollowStarted = createDeferred();
    const sessionBSnapshotGate = createDeferred();
    const unrelatedStatusStarted = createDeferred();
    const unrelatedStatusGate = createDeferred();

    let sessionAOutdated = true;
    const statusRequests: SessionId[] = [];

    const initialSessions: SessionSummary[] = [
      makeSummary(sessionA, { title: 'Lantern Harbor Sync Run', updatedAt: 3_000 }),
      makeSummary(sessionUnrelated, { title: 'Other Story Session', updatedAt: 2_000 }),
    ];
    const catalogMetaItems: SessionCatalogMeta[] = [
      makeMeta(sessionA, { scenarioId: 'lantern-harbor', updatedAtMs: 3_000 }),
      makeMeta(sessionUnrelated, { scenarioId: 'identity', updatedAtMs: 2_000 }),
    ];

    const rpc: TavernRpcClient = {
      async call<E extends VirtualismRpcEndpoint>(
        endpoint: E,
        payload: VirtualismRpcRequestInput<E>,
      ): Promise<VirtualismRpcCallResult<VirtualismRpcResponse<E>>> {
        if (endpoint === 'layers/list') {
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['layers/list'].response.parse({
              layers: [scenarioLayer],
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['assets/list'].response.parse({
              packages: [],
              layers: [scenarioLayer],
              pendingCodeTrust: [],
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'sessions/listCatalogMeta') {
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['sessions/listCatalogMeta'].response.parse({
              items: catalogMetaItems,
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'models/getGenerationParams') {
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['models/getGenerationParams'].response.parse({
              globalDefaults: {},
              effective: {},
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'sessions/getScenarioSyncStatus') {
          const parsedReq =
            VIRTUALISM_RPC_SCHEMAS['sessions/getScenarioSyncStatus'].request.parse(payload);
          statusRequests.push(parsedReq.sessionId);
          if (parsedReq.sessionId === sessionA) {
            return {
              ok: true,
              value: VIRTUALISM_RPC_SCHEMAS['sessions/getScenarioSyncStatus'].response.parse({
                sessionId: sessionA,
                canSync: true,
                isOutdated: sessionAOutdated,
                scenarioId: scenarioLayerId,
                layerOrder: [scenarioLayerId],
                lockedFingerprint: sessionAOutdated ? 'sha256:v1' : 'sha256:v2',
                latestFingerprint: 'sha256:v2',
              }) as VirtualismRpcResponse<E>,
            };
          }
          if (parsedReq.sessionId === sessionB) {
            sessionBStatusStarted.resolve();
            await sessionBStatusGate.promise;
            return {
              ok: true,
              value: VIRTUALISM_RPC_SCHEMAS['sessions/getScenarioSyncStatus'].response.parse({
                sessionId: sessionB,
                canSync: true,
                isOutdated: false,
                scenarioId: scenarioLayerId,
                layerOrder: [scenarioLayerId],
                lockedFingerprint: 'sha256:v2',
                latestFingerprint: 'sha256:v2',
              }) as VirtualismRpcResponse<E>,
            };
          }
          unrelatedStatusStarted.resolve();
          await unrelatedStatusGate.promise;
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['sessions/getScenarioSyncStatus'].response.parse({
              sessionId: parsedReq.sessionId,
              canSync: false,
              isOutdated: false,
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'sessions/syncScenarioPrompt') {
          const parsedReq =
            VIRTUALISM_RPC_SCHEMAS['sessions/syncScenarioPrompt'].request.parse(payload);
          sessionAOutdated = false;
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['sessions/syncScenarioPrompt'].response.parse({
              sessionId: parsedReq.sessionId,
              updated: true,
              scenarioId: scenarioLayerId,
              layerOrder: [scenarioLayerId],
              activeToolNames: [],
              fingerprint: 'sha256:v2',
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'branches/swipeTurn') {
          const parsedReq = VIRTUALISM_RPC_SCHEMAS['branches/swipeTurn'].request.parse(payload);
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['branches/swipeTurn'].response.parse({
              sessionId: sessionB,
              parentSessionId: parsedReq.sessionId,
              lineageRootId: sessionA,
              forkTurn: parsedReq.turn,
              forkAnchorSeq: SessionSeq(0),
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'branches/listSiblings') {
          const parsedReq = VIRTUALISM_RPC_SCHEMAS['branches/listSiblings'].request.parse(payload);
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['branches/listSiblings'].response.parse({
              lineageRootId: sessionA,
              turn: parsedReq.turn,
              activeIndex: parsedReq.sessionId === sessionB ? 1 : 0,
              siblings: [
                {
                  sessionId: sessionA,
                  parentSessionId: null,
                  forkTurn: parsedReq.turn,
                  forkAnchorSeq: SessionSeq(0),
                  createdAtMs: 1_000,
                },
                {
                  sessionId: sessionB,
                  parentSessionId: sessionA,
                  forkTurn: parsedReq.turn,
                  forkAnchorSeq: SessionSeq(0),
                  createdAtMs: 2_000,
                },
              ],
            }) as VirtualismRpcResponse<E>,
          };
        }
        return {
          ok: false,
          error: { code: 'UNHANDLED', message: `Unhandled endpoint ${endpoint}` },
        };
      },
      async uploadBundle() {
        return { ok: false, error: { code: 'NOT_USED', message: 'not used' } };
      },
      resolveCasUrl(uri) {
        return String(uri);
      },
      resolveAssetUrl(uri) {
        return String(uri);
      },
    };

    const fakeRemote = {
      session: {
        list: async () => ({ ok: true as const, value: { items: initialSessions } }),
        follow: async function* (
          req: { readonly address: { readonly kind: 'session'; readonly sessionId: SessionId } },
          signal?: AbortSignal,
        ) {
          const targetId = req.address.sessionId;
          if (targetId === sessionA) {
            yield {
              type: 'snapshot' as const,
              records: makeTurnEvents('Original turn.', 'Prompt v1').map((event) => ({ event })),
            };
          } else if (targetId === sessionB) {
            sessionBFollowStarted.resolve();
            await sessionBSnapshotGate.promise;
            if (signal?.aborted) {
              return;
            }
            yield {
              type: 'snapshot' as const,
              records: makeTurnEvents('Regenerated turn with v2.', 'Prompt v2').map((event) => ({
                event,
              })),
            };
          } else {
            yield {
              type: 'snapshot' as const,
              records: [],
            };
          }

          await new Promise<void>((resolve) => {
            if (signal?.aborted) {
              resolve();
              return;
            }
            signal?.addEventListener('abort', () => resolve(), { once: true });
          });
        },
        prompt: async () => ({ ok: true as const, value: { accepted: true as const } }),
        cancel: async () => ({ ok: true as const, value: { accepted: true as const } }),
      },
    } as unknown as ClientRemote;

    const PassthroughSessionProvider: TavernShellContextValue['SessionProvider'] = ({
      children,
    }) => <>{children}</>;

    let observedActiveSessionId: SessionId | undefined = sessionA;

    function Harness() {
      const [activeSessionId, setActiveSessionIdState] = useState<SessionId | undefined>(sessionA);
      observedActiveSessionId = activeSessionId;

      const setActiveSessionId = useCallback((next: SessionId | undefined): void => {
        setActiveSessionIdState(next);
      }, []);

      const shell: TavernShellContextValue = {
        rpc,
        remote: fakeRemote,
        i18n: i18nCtrl.service,
        theme: themeCtrl.service,
        a2ui,
        liveSession,
        storyUI,
        activePanel: 'chat',
        previousWorkspacePanel: 'chat',
        activeSettingsSection: 'appearance',
        setActivePanel: () => undefined,
        openSettings: () => undefined,
        setSettingsSection: () => undefined,
        exitSettings: () => undefined,
        activeSessionId,
        setActiveSessionId,
        renderSlot: () => null,
        SessionProvider: PassthroughSessionProvider,
      };

      return (
        <StrictMode>
          <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
            <TavernShellProvider value={shell}>
              <ChatPage />
            </TavernShellProvider>
          </LocalizationProvider>
        </StrictMode>
      );
    }

    try {
      const view = render(<Harness />);

      // 1. Wait for outdated PromptSyncButton and custom stage iframe on sessionA
      await waitFor(() => {
        const btn = view.container.querySelector('[data-sync-scenario-prompt="true"]');
        expect(btn?.getAttribute('data-sync-outdated')).toBe('true');
        expect(view.container.querySelector('iframe')).not.toBeNull();
      });

      const iframeEl = view.container.querySelector('iframe');
      const fakeIframeWindow = { postMessage: vi.fn() } as unknown as Window;
      if (iframeEl !== null) {
        Object.defineProperty(iframeEl, 'contentWindow', {
          configurable: true,
          value: fakeIframeWindow,
        });
        fireEvent.load(iframeEl);
      }

      // 2. Click 「更新提示词」 -> button transitions to `已同步最新设定` (`data-sync-state="synced"`)
      const syncBtn = view.container.querySelector('[data-sync-scenario-prompt="true"]');
      expect(syncBtn).toBeInstanceOf(HTMLElement);
      if (syncBtn instanceof HTMLElement) {
        fireEvent.click(syncBtn);
      }
      await waitFor(() => {
        const btn = view.container.querySelector('[data-sync-scenario-prompt="true"]');
        expect(btn?.getAttribute('data-sync-outdated')).toBe('false');
        expect(btn?.getAttribute('data-sync-state')).toBe('synced');
        expect(btn?.textContent).toContain('已同步最新设定');
      });

      // 3. Trigger in-tree `regenerateTurn(1)` -> switches activeSessionId from sessionA to sessionB
      //    while keeping `stageContinuityKey` unchanged!
      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeIframeWindow,
          data: { type: 'virtualism:regenerate-turn', turn: 1 },
        }),
      );

      await Promise.all([sessionBFollowStarted.promise, sessionBStatusStarted.promise]);
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      // 4. PRE-STATUS / PRE-SNAPSHOT ASYNC GAP:
      //    PromptSyncButton MUST NOT flicker to null or outdated while sessionB's status refreshes!
      expect(observedActiveSessionId).toBe(sessionB);
      const btnDuringGap = view.container.querySelector('[data-sync-scenario-prompt="true"]');
      expect(btnDuringGap).not.toBeNull();
      expect(btnDuringGap?.getAttribute('data-sync-outdated')).toBe('false');
      expect(btnDuringGap?.getAttribute('data-sync-state')).toBe('synced');
      expect(btnDuringGap?.textContent).toContain('已同步最新设定');

      // 5. Release sessionB's status & snapshot -> stays steadily synced!
      await act(async () => {
        sessionBStatusGate.resolve();
        sessionBSnapshotGate.resolve();
        await Promise.resolve();
      });
      await waitFor(() => {
        expect(statusRequests).toContain(sessionB);
        const btnAfter = view.container.querySelector('[data-sync-scenario-prompt="true"]');
        expect(btnAfter?.getAttribute('data-sync-outdated')).toBe('false');
        expect(btnAfter?.getAttribute('data-sync-state')).toBe('synced');
        expect(btnAfter?.textContent).toContain('已同步最新设定');
      });

      // 6. Open Sessions drawer and switch to an UNRELATED session -> `stageContinuityKey` rotates
      //    and PromptSyncButton resets immediately during the pre-status gap!
      const toggleSessionsBtn = view.container.querySelector('[data-toggle-chat-sessions="true"]');
      expect(toggleSessionsBtn).toBeInstanceOf(HTMLElement);
      if (toggleSessionsBtn instanceof HTMLElement) {
        fireEvent.click(toggleSessionsBtn);
      }
      await waitFor(() => {
        expect(
          view.container.querySelector(`[data-session-row="${sessionUnrelated}"] button`),
        ).not.toBeNull();
      });
      const unrelatedBtn = view.container.querySelector(
        `[data-session-row="${sessionUnrelated}"] button`,
      );
      if (unrelatedBtn instanceof HTMLElement) {
        fireEvent.click(unrelatedBtn);
      }

      await unrelatedStatusStarted.promise;
      await act(async () => {
        await Promise.resolve();
      });
      expect(observedActiveSessionId).toBe(sessionUnrelated);
      expect(view.container.querySelector('[data-sync-scenario-prompt="true"]')).toBeNull();

      await act(async () => {
        unrelatedStatusGate.resolve();
        await Promise.resolve();
      });

      view.unmount();
    } finally {
      for (const dispose of disposeI18n) {
        dispose();
      }
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('PromptSyncButton hides up-to-date state in immersive mode while preserving outdated, syncing, and synced pills', () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeChat = i18nCtrl.service.registerResources({
      namespace: 'pages.chat',
      resources: { 'zh-CN': chatZhCn, 'en-US': chatEnUs },
    });

    const baseStatus: ScenarioSyncStatusSnapshot = {
      sessionId: SessionId('sess-immersive-unit'),
      canSync: true,
      isOutdated: false,
      scenarioId: parseLayerId('lantern-harbor'),
      layerOrder: [parseLayerId('lantern-harbor')],
      lockedFingerprint: 'sha256:v2',
      latestFingerprint: 'sha256:v2',
    };

    try {
      const l10n = i18nCtrl.service.getSnapshot().l10n;
      const { container, rerender } = render(
        <LocalizationProvider l10n={l10n}>
          <PromptSyncButton
            status={baseStatus}
            syncing={false}
            justSynced={false}
            disabled={false}
            immersive={true}
            onSync={() => undefined}
          />
        </LocalizationProvider>,
      );

      // 1. Up-to-date in immersive mode renders nothing (zero clutter)
      expect(container.querySelector('[data-sync-scenario-prompt="true"]')).toBeNull();

      // 2. Actively syncing while already up-to-date still renders compact syncing pill in immersive mode
      rerender(
        <LocalizationProvider l10n={l10n}>
          <PromptSyncButton
            status={baseStatus}
            syncing={true}
            justSynced={false}
            disabled={false}
            immersive={true}
            onSync={() => undefined}
          />
        </LocalizationProvider>,
      );
      const syncingBtn = container.querySelector('[data-sync-scenario-prompt="true"]');
      expect(syncingBtn).not.toBeNull();
      expect(syncingBtn?.getAttribute('data-sync-outdated')).toBe('false');
      expect(syncingBtn?.getAttribute('data-sync-state')).toBe('syncing');
      expect(syncingBtn?.textContent).toContain('同步中');
      expect(syncingBtn?.className).toContain('h-7');
      expect(syncingBtn?.className).toContain('text-[11px]');
      expect(syncingBtn?.className).toContain('bg-surface-panel/90');
      expect(syncingBtn?.hasAttribute('disabled')).toBe(true);

      // 3. Outdated in immersive mode renders warning pill matched to h-7 floating bar
      rerender(
        <LocalizationProvider l10n={l10n}>
          <PromptSyncButton
            status={{ ...baseStatus, isOutdated: true, lockedFingerprint: 'sha256:v1' }}
            syncing={false}
            justSynced={false}
            disabled={false}
            immersive={true}
            onSync={() => undefined}
          />
        </LocalizationProvider>,
      );
      const outdatedBtn = container.querySelector('[data-sync-scenario-prompt="true"]');
      expect(outdatedBtn).not.toBeNull();
      expect(outdatedBtn?.getAttribute('data-sync-outdated')).toBe('true');
      expect(outdatedBtn?.getAttribute('data-sync-state')).toBe('outdated');
      expect(outdatedBtn?.className).toContain('h-7');
      expect(outdatedBtn?.className).toContain('text-[11px]');
      expect(outdatedBtn?.className).toContain('bg-surface-panel/90');
      expect(outdatedBtn?.className).toContain('border-status-warning/60');
      expect(outdatedBtn?.className).toContain('text-status-warning');

      // 4. Synced feedback in immersive mode renders success pill matched to h-7 floating bar
      rerender(
        <LocalizationProvider l10n={l10n}>
          <PromptSyncButton
            status={baseStatus}
            syncing={false}
            justSynced={true}
            disabled={false}
            immersive={true}
            onSync={() => undefined}
          />
        </LocalizationProvider>,
      );
      const syncedBtn = container.querySelector('[data-sync-scenario-prompt="true"]');
      expect(syncedBtn).not.toBeNull();
      expect(syncedBtn?.getAttribute('data-sync-outdated')).toBe('false');
      expect(syncedBtn?.getAttribute('data-sync-state')).toBe('synced');
      expect(syncedBtn?.className).toContain('h-7');
      expect(syncedBtn?.className).toContain('text-[11px]');
      expect(syncedBtn?.className).toContain('bg-surface-panel/90');
      expect(syncedBtn?.className).toContain('border-status-success/50');
      expect(syncedBtn?.className).toContain('text-status-success');
    } finally {
      disposeChat();
      i18nCtrl.dispose();
    }
  });

  it('surfaces PromptSyncButton pill inside Immersive Fullscreen floating bar when outdated, syncs in place without exiting immersive, and hides once synced feedback clears', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeI18n = [
      i18nCtrl.service.registerResources({
        namespace: 'pages.chat',
        resources: { 'zh-CN': chatZhCn, 'en-US': chatEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'widgets.story-stage',
        resources: { 'zh-CN': storyStageZhCn, 'en-US': storyStageEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'widgets.chat-thread',
        resources: { 'zh-CN': chatThreadZhCn, 'en-US': chatThreadEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'widgets.chat-composer',
        resources: { 'zh-CN': chatComposerZhCn, 'en-US': chatComposerEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'entities.sandbox-hud',
        resources: { 'zh-CN': sandboxHudZhCn, 'en-US': sandboxHudEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'entities.narrative-turn',
        resources: { 'zh-CN': narrativeTurnZhCn, 'en-US': narrativeTurnEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'features.branch-navigation',
        resources: { 'zh-CN': branchNavigationZhCn, 'en-US': branchNavigationEnUs },
      }),
    ];
    const themeCtrl = createTavernThemeService();
    const a2ui = createTavernA2UIService();
    const liveSession = createTavernLiveSessionBridge();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);

    const scenarioLayerId = parseLayerId('lantern-harbor');
    const sessionId = SessionId('sess-immersive-sync-1');
    const stageSurface: SandboxUiSurfaceDef = {
      title: 'Lantern Harbor Stage',
      mode: 'stage',
      html: '<main id="vn-root">Lantern Harbor Stage</main><script>window.Virtualism.onState(s => s.turns); const go = p => window.Virtualism.sendPrompt(p);</script>',
    };
    const scenarioLayer: PromptLayerDef = {
      id: scenarioLayerId,
      version: '2.0.0',
      title: 'Lantern Harbor',
      archetype: 'recipe',
      playable: true,
      sections: {},
      sandboxUi: stageSurface,
    };

    const createDeferred = () => {
      let resolveFn: () => void = () => undefined;
      const promise = new Promise<void>((resolve) => {
        resolveFn = resolve;
      });
      return { promise, resolve: resolveFn };
    };

    const syncStarted = createDeferred();
    const syncGate = createDeferred();
    let isOutdated = true;
    const syncCalls: SessionId[] = [];

    const rpc: TavernRpcClient = {
      async call<E extends VirtualismRpcEndpoint>(
        endpoint: E,
        payload: VirtualismRpcRequestInput<E>,
      ): Promise<VirtualismRpcCallResult<VirtualismRpcResponse<E>>> {
        if (endpoint === 'layers/list') {
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['layers/list'].response.parse({
              layers: [scenarioLayer],
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['assets/list'].response.parse({
              packages: [],
              layers: [scenarioLayer],
              pendingCodeTrust: [],
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'sessions/listCatalogMeta') {
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['sessions/listCatalogMeta'].response.parse({
              items: [makeMeta(sessionId, { scenarioId: 'lantern-harbor', updatedAtMs: 3_000 })],
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'models/getGenerationParams') {
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['models/getGenerationParams'].response.parse({
              globalDefaults: {},
              effective: {},
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'sessions/getScenarioSyncStatus') {
          const parsedReq =
            VIRTUALISM_RPC_SCHEMAS['sessions/getScenarioSyncStatus'].request.parse(payload);
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['sessions/getScenarioSyncStatus'].response.parse({
              sessionId: parsedReq.sessionId,
              canSync: true,
              isOutdated,
              scenarioId: scenarioLayerId,
              layerOrder: [scenarioLayerId],
              lockedFingerprint: isOutdated ? 'sha256:v1' : 'sha256:v2',
              latestFingerprint: 'sha256:v2',
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'sessions/syncScenarioPrompt') {
          const parsedReq =
            VIRTUALISM_RPC_SCHEMAS['sessions/syncScenarioPrompt'].request.parse(payload);
          syncCalls.push(parsedReq.sessionId);
          syncStarted.resolve();
          await syncGate.promise;
          isOutdated = false;
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['sessions/syncScenarioPrompt'].response.parse({
              sessionId: parsedReq.sessionId,
              updated: true,
              scenarioId: scenarioLayerId,
              layerOrder: [scenarioLayerId],
              activeToolNames: [],
              fingerprint: 'sha256:v2',
            }) as VirtualismRpcResponse<E>,
          };
        }
        return {
          ok: false,
          error: { code: 'UNHANDLED', message: `Unhandled endpoint ${endpoint}` },
        };
      },
      async uploadBundle() {
        return { ok: false, error: { code: 'NOT_USED', message: 'not used' } };
      },
      resolveCasUrl(uri) {
        return String(uri);
      },
      resolveAssetUrl(uri) {
        return String(uri);
      },
    };

    const fakeRemote = {
      session: {
        list: async () => ({
          ok: true as const,
          value: {
            items: [
              makeSummary(sessionId, { title: 'Lantern Harbor Immersive', updatedAt: 3_000 }),
            ],
          },
        }),
        follow: async function* (
          _req: { readonly address: { readonly kind: 'session'; readonly sessionId: SessionId } },
          signal?: AbortSignal,
        ) {
          yield {
            type: 'snapshot' as const,
            records: [
              {
                event: {
                  type: PLUGIN_RECORD_TYPES.scenarioLock,
                  seq: 0,
                  time: 1_000,
                  data: {
                    schemaVersion: 1,
                    scenarioId: parseScenarioId('lantern-harbor'),
                    layerOrder: [scenarioLayerId],
                    compiledTier0: 'Prompt v1',
                    characterSnapshots: {},
                    initialWorldState: { hp: 20 },
                    sandboxUiSnapshot: stageSurface,
                    mode: 'dm',
                    tailPlacement: 'after-user',
                  } satisfies ScenarioLockPayload,
                },
              },
            ],
          };
          await new Promise<void>((resolve) => {
            if (signal?.aborted) {
              resolve();
              return;
            }
            signal?.addEventListener('abort', () => resolve(), { once: true });
          });
        },
        prompt: async () => ({ ok: true as const, value: { accepted: true as const } }),
        cancel: async () => ({ ok: true as const, value: { accepted: true as const } }),
      },
    } as unknown as ClientRemote;

    const PassthroughSessionProvider: TavernShellContextValue['SessionProvider'] = ({
      children,
    }) => <>{children}</>;

    function Harness() {
      const [activeSessionId, setActiveSessionIdState] = useState<SessionId | undefined>(sessionId);
      const setActiveSessionId = useCallback((next: SessionId | undefined): void => {
        setActiveSessionIdState(next);
      }, []);

      const shell: TavernShellContextValue = {
        rpc,
        remote: fakeRemote,
        i18n: i18nCtrl.service,
        theme: themeCtrl.service,
        a2ui,
        liveSession,
        storyUI,
        activePanel: 'chat',
        previousWorkspacePanel: 'chat',
        activeSettingsSection: 'appearance',
        setActivePanel: () => undefined,
        openSettings: () => undefined,
        setSettingsSection: () => undefined,
        exitSettings: () => undefined,
        activeSessionId,
        setActiveSessionId,
        renderSlot: () => null,
        SessionProvider: PassthroughSessionProvider,
      };

      return (
        <StrictMode>
          <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
            <TavernShellProvider value={shell}>
              <ChatPage />
            </TavernShellProvider>
          </LocalizationProvider>
        </StrictMode>
      );
    }

    try {
      const view = render(<Harness />);

      // 1. Wait for outdated sync status + custom stage enter-immersive button
      await waitFor(() => {
        const headerSyncBtn = view.container.querySelector('[data-sync-scenario-prompt="true"]');
        expect(headerSyncBtn?.getAttribute('data-sync-outdated')).toBe('true');
        expect(view.container.querySelector('[data-toggle-immersive-stage="true"]')).not.toBeNull();
      });

      // 2. Enter Immersive Fullscreen -> floating bar renders BOTH outdated sync pill AND exit button
      const enterImmersiveBtn = view.container.querySelector(
        '[data-toggle-immersive-stage="true"]',
      );
      expect(enterImmersiveBtn).toBeInstanceOf(HTMLElement);
      if (enterImmersiveBtn instanceof HTMLElement) {
        fireEvent.click(enterImmersiveBtn);
      }

      const stageSection = view.container.querySelector('[data-story-stage="true"]');
      expect(stageSection?.getAttribute('data-story-immersive')).toBe('true');
      expect(view.container.querySelector('header')).toBeNull();

      const floatingBar = view.container.querySelector('[data-immersive-floating-bar="true"]');
      expect(floatingBar).not.toBeNull();
      expect(floatingBar?.querySelectorAll('button')).toHaveLength(2);
      const immersiveSyncBtn = floatingBar?.querySelector(
        '[data-sync-scenario-prompt="true"][data-sync-outdated="true"]',
      );
      const exitImmersiveBtn = floatingBar?.querySelector('[data-exit-immersive-stage="true"]');
      expect(immersiveSyncBtn).toBeInstanceOf(HTMLElement);
      expect(exitImmersiveBtn).toBeInstanceOf(HTMLElement);
      if (immersiveSyncBtn instanceof Element && exitImmersiveBtn instanceof Element) {
        expect(
          Boolean(
            immersiveSyncBtn.compareDocumentPosition(exitImmersiveBtn) &
              Node.DOCUMENT_POSITION_FOLLOWING,
          ),
        ).toBe(true);
      }

      // 3. Click sync inside immersive floating bar -> invokes sessions/syncScenarioPrompt without exiting immersive
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      if (immersiveSyncBtn instanceof HTMLElement) {
        fireEvent.click(immersiveSyncBtn);
      }
      await syncStarted.promise;
      expect(syncCalls).toEqual([sessionId]);
      expect(stageSection?.getAttribute('data-story-immersive')).toBe('true');
      const syncingPill = floatingBar?.querySelector('[data-sync-scenario-prompt="true"]');
      expect(syncingPill?.getAttribute('data-sync-state')).toBe('syncing');
      expect(syncingPill?.hasAttribute('disabled')).toBe(true);

      // 4. Complete sync -> transitions to `已同步最新设定` (`data-sync-state="synced"`) while staying immersive
      await act(async () => {
        syncGate.resolve();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(stageSection?.getAttribute('data-story-immersive')).toBe('true');
      const syncedPill = floatingBar?.querySelector('[data-sync-scenario-prompt="true"]');
      expect(syncedPill).not.toBeNull();
      expect(syncedPill?.getAttribute('data-sync-outdated')).toBe('false');
      expect(syncedPill?.getAttribute('data-sync-state')).toBe('synced');
      expect(syncedPill?.textContent).toContain('已同步最新设定');
      expect(floatingBar?.querySelectorAll('button')).toHaveLength(2);

      // 5. Once `justSynced` feedback timer expires on an up-to-date session, sync pill disappears cleanly
      act(() => {
        vi.advanceTimersByTime(2_600);
      });
      expect(stageSection?.getAttribute('data-story-immersive')).toBe('true');
      expect(floatingBar?.querySelector('[data-sync-scenario-prompt="true"]')).toBeNull();
      expect(floatingBar?.querySelectorAll('button')).toHaveLength(1);
      expect(floatingBar?.querySelector('[data-exit-immersive-stage="true"]')).not.toBeNull();

      // 6. Exiting immersive restores the up-to-date header sync icon; re-entering keeps floating bar single-button
      const exitBtnAfter = floatingBar?.querySelector('[data-exit-immersive-stage="true"]');
      if (exitBtnAfter instanceof HTMLElement) {
        fireEvent.click(exitBtnAfter);
      }
      expect(stageSection?.getAttribute('data-story-immersive')).toBe('false');
      const headerCurrentBtn = view.container.querySelector(
        'header [data-sync-scenario-prompt="true"]',
      );
      expect(headerCurrentBtn?.getAttribute('data-sync-state')).toBe('current');

      const reEnterBtn = view.container.querySelector('[data-toggle-immersive-stage="true"]');
      if (reEnterBtn instanceof HTMLElement) {
        fireEvent.click(reEnterBtn);
      }
      const reEnteredFloatingBar = view.container.querySelector(
        '[data-immersive-floating-bar="true"]',
      );
      expect(reEnteredFloatingBar?.querySelectorAll('button')).toHaveLength(1);
      expect(reEnteredFloatingBar?.querySelector('[data-sync-scenario-prompt="true"]')).toBeNull();

      view.unmount();
    } finally {
      vi.useRealTimers();
      for (const dispose of disposeI18n) {
        dispose();
      }
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });
});

describe('pages/chat Wave 59A lineage collapsing, keyboard shortcuts, and snapshot loading feedback', () => {
  afterEach(() => {
    cleanup();
  });

  const labels = {
    untitled: 'Untitled Story',
    pinnedGroup: 'Pinned',
    pureChat: 'Pure Native Chat',
    uncategorized: 'Uncategorized',
  };

  it('collapses multi-branch fork lineages into one projected row, resolves newest lineage metadata, and propagates optimistic patches', () => {
    const root = SessionId('sess-root');
    const fork1 = SessionId('sess-fork-1');
    const fork2 = SessionId('sess-fork-2');
    const other = SessionId('sess-other');

    const sessions = [
      makeSummary(root, { title: 'Clocktower Tale', updatedAt: 1_000 }),
      makeSummary(fork1, { title: 'Clocktower Tale', updatedAt: 2_000 }),
      makeSummary(fork2, { title: 'Clocktower Tale', updatedAt: 3_000 }),
      makeSummary(other, { title: 'Harbor Side Quest', updatedAt: 2_500 }),
    ];

    const metaById: Readonly<Record<string, SessionCatalogMeta>> = {
      [root]: makeMeta(root, {
        scenarioId: 'fog-mystery',
        lineageRootId: root,
        updatedAtMs: 1_000,
      }),
      [fork1]: makeMeta(fork1, {
        scenarioId: 'fog-mystery',
        lineageRootId: root,
        parentSessionId: root,
        updatedAtMs: 2_000,
      }),
      // Simulate pre-existing disk state where only leaf fork2 was archived/renamed
      [fork2]: makeMeta(fork2, {
        scenarioId: 'fog-mystery',
        lineageRootId: root,
        parentSessionId: fork1,
        archived: true,
        customTitle: 'Leaf Archived Title',
        updatedAtMs: 4_000,
      }),
      [other]: makeMeta(other, {
        scenarioId: 'identity',
        lineageRootId: other,
        updatedAtMs: 2_500,
      }),
    };

    const layerTitleById = new Map<string, string>([['fog-mystery', 'Fog Mystery']]);

    // Active tab hides the entire archived lineage (no parent root/fork1 leaking underneath!)
    const activeView = projectSessionCatalog({
      sessions,
      catalogMetaById: metaById,
      layerTitleById,
      labels,
      filterTab: 'active',
      groupingMode: 'clustered',
      searchQuery: '',
      activeSessionId: other,
    });
    expect(activeView.counts).toEqual({ activeCount: 1, bookmarkedCount: 0, archivedCount: 1 });
    expect(activeView.visibleItems.map((i) => i.sessionId)).toEqual([other]);
    expect(activeView.archivedSessionIds).toEqual([root, fork1, fork2]);

    // Archived tab collapses the 3-branch lineage into 1 row with activeSessionId preference
    const archivedView = projectSessionCatalog({
      sessions,
      catalogMetaById: metaById,
      layerTitleById,
      labels,
      filterTab: 'archived',
      groupingMode: 'timeline',
      searchQuery: '',
      activeSessionId: fork1,
    });
    expect(archivedView.visibleItems).toHaveLength(1);
    expect(archivedView.visibleItems[0]).toMatchObject({
      sessionId: fork1,
      title: 'Leaf Archived Title',
      archived: true,
      activityAtMs: 3_000,
      lineageSessionIds: [root, fork1, fork2],
      branchCount: 3,
    });

    // Optimistic patch + authoritative commit propagate across all lineage members
    const unarchived = applyOptimisticCatalogMetaPatch(metaById, fork1, { archived: false }, 5_000);
    expect(unarchived[root]?.archived).toBe(false);
    expect(unarchived[fork1]?.archived).toBe(false);
    expect(unarchived[fork2]?.archived).toBe(false);
    expect(unarchived[root]?.customTitle).toBe('Leaf Archived Title');
    expect(unarchived[fork1]?.parentSessionId).toBe(root);

    const committed = commitCatalogMetaAcrossLineage(unarchived, {
      sessionId: fork1,
      pinned: true,
      bookmarked: false,
      archived: false,
      deleted: false,
      customTitle: 'Committed Lineage',
      scenarioId: 'fog-mystery',
      updatedAtMs: 6_000,
    });
    expect(committed[root]).toMatchObject({
      pinned: true,
      customTitle: 'Committed Lineage',
      lineageRootId: root,
    });
    expect(committed[fork2]).toMatchObject({
      pinned: true,
      customTitle: 'Committed Lineage',
      lineageRootId: root,
      parentSessionId: fork1,
    });

    // Pure shortcut classifier guards Ctrl+R / Ctrl+A / editable targets
    expect(
      classifySidebarShortcut({
        key: 'r',
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        shiftKey: false,
      }),
    ).toBeNull();
    expect(
      classifySidebarShortcut({
        key: 'a',
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        shiftKey: false,
      }),
    ).toBeNull();
    expect(
      classifyChatPageShortcut(
        { key: '/', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false },
        { isEditable: true },
      ),
    ).toBeNull();
    expect(
      classifyChatPageShortcut(
        { key: 'b', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false },
        { isEditable: true },
      ),
    ).toBeNull();
  });

  it('deduplicates forked branches in ChatSessionsSidebar and propagates rename/archive/delete across the entire lineage', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeI18n = [
      i18nCtrl.service.registerResources({
        namespace: 'pages.chat',
        resources: { 'zh-CN': chatZhCn, 'en-US': chatEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'widgets.story-stage',
        resources: { 'zh-CN': storyStageZhCn, 'en-US': storyStageEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'widgets.chat-thread',
        resources: { 'zh-CN': chatThreadZhCn, 'en-US': chatThreadEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'widgets.chat-composer',
        resources: { 'zh-CN': chatComposerZhCn, 'en-US': chatComposerEnUs },
      }),
    ];
    const themeCtrl = createTavernThemeService();
    const a2ui = createTavernA2UIService();
    const liveSession = createTavernLiveSessionBridge();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);

    const root = SessionId('sess-sync-root');
    const fork1 = SessionId('sess-sync-fork1');
    const fork2 = SessionId('sess-sync-fork2');
    const other = SessionId('sess-other-story');

    const initialSessions: SessionSummary[] = [
      makeSummary(root, { title: 'Synced Story', updatedAt: 1_000 }),
      makeSummary(fork1, { title: 'Synced Story', updatedAt: 2_000 }),
      makeSummary(fork2, { title: 'Synced Story', updatedAt: 3_000 }),
      makeSummary(other, { title: 'Standalone Story', updatedAt: 1_500 }),
    ];

    const catalogDb = new Map<SessionId, SessionCatalogMeta>([
      [
        root,
        makeMeta(root, { scenarioId: 'fog-mystery', lineageRootId: root, updatedAtMs: 1_000 }),
      ],
      [
        fork1,
        makeMeta(fork1, {
          scenarioId: 'fog-mystery',
          lineageRootId: root,
          parentSessionId: root,
          updatedAtMs: 2_000,
        }),
      ],
      [
        fork2,
        makeMeta(fork2, {
          scenarioId: 'fog-mystery',
          lineageRootId: root,
          parentSessionId: fork1,
          updatedAtMs: 3_000,
        }),
      ],
      [
        other,
        makeMeta(other, { scenarioId: 'identity', lineageRootId: other, updatedAtMs: 1_500 }),
      ],
    ]);

    const fogLayer: PromptLayerDef = {
      id: parseLayerId('fog-mystery'),
      version: '1.0.0',
      title: 'Fog Mystery',
      archetype: 'recipe',
      playable: true,
      sections: {},
    };

    const deleteRpcCalls: Array<readonly SessionId[]> = [];

    const rpc: TavernRpcClient = {
      async call<E extends VirtualismRpcEndpoint>(
        endpoint: E,
        payload: VirtualismRpcRequestInput<E>,
      ): Promise<VirtualismRpcCallResult<VirtualismRpcResponse<E>>> {
        if (endpoint === 'layers/list') {
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['layers/list'].response.parse({
              layers: [fogLayer],
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['assets/list'].response.parse({
              packages: [],
              layers: [fogLayer],
              pendingCodeTrust: [],
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'sessions/listCatalogMeta') {
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['sessions/listCatalogMeta'].response.parse({
              items: [...catalogDb.values()],
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'sessions/updateCatalogMeta') {
          const parsedReq =
            VIRTUALISM_RPC_SCHEMAS['sessions/updateCatalogMeta'].request.parse(payload);
          const existing = catalogDb.get(parsedReq.sessionId);
          const targetLineageRoot = existing?.lineageRootId ?? parsedReq.sessionId;
          const nowMs = Date.now();
          for (const [id, entry] of catalogDb.entries()) {
            if ((entry.lineageRootId ?? id) !== targetLineageRoot || entry.deleted) {
              continue;
            }
            const nextCustomTitle =
              parsedReq.customTitle === undefined
                ? entry.customTitle
                : parsedReq.customTitle === null
                  ? undefined
                  : parsedReq.customTitle;
            const nextClusterLabel =
              parsedReq.clusterLabel === undefined
                ? entry.clusterLabel
                : parsedReq.clusterLabel === null
                  ? undefined
                  : parsedReq.clusterLabel;
            catalogDb.set(id, {
              ...entry,
              pinned: parsedReq.pinned ?? entry.pinned,
              bookmarked: parsedReq.bookmarked ?? entry.bookmarked,
              archived: parsedReq.archived ?? entry.archived,
              ...(nextCustomTitle !== undefined ? { customTitle: nextCustomTitle } : {}),
              ...(nextClusterLabel !== undefined ? { clusterLabel: nextClusterLabel } : {}),
              updatedAtMs: nowMs,
            });
          }
          const updated = catalogDb.get(parsedReq.sessionId);
          if (updated === undefined) {
            return { ok: false, error: { code: 'NOT_FOUND', message: 'missing' } };
          }
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['sessions/updateCatalogMeta'].response.parse({
              meta: updated,
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'sessions/delete') {
          const parsedReq = VIRTUALISM_RPC_SCHEMAS['sessions/delete'].request.parse(payload);
          deleteRpcCalls.push(parsedReq.sessionIds);
          for (const id of parsedReq.sessionIds) {
            const existing = catalogDb.get(id);
            if (existing !== undefined) {
              catalogDb.set(id, { ...existing, deleted: true, updatedAtMs: Date.now() });
            }
          }
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['sessions/delete'].response.parse({
              deletedIds: parsedReq.sessionIds,
            }) as VirtualismRpcResponse<E>,
          };
        }
        return {
          ok: false,
          error: { code: 'UNHANDLED', message: `Unhandled endpoint ${endpoint}` },
        };
      },
      async uploadBundle() {
        return { ok: false, error: { code: 'NOT_USED', message: 'not used' } };
      },
      resolveCasUrl(uri) {
        return String(uri);
      },
      resolveAssetUrl(uri) {
        return String(uri);
      },
    };

    const fakeRemote = {
      session: {
        list: async () => ({ ok: true as const, value: { items: initialSessions } }),
        follow: async function* () {
          // Empty finite stream
        },
        prompt: async () => ({ ok: true as const, value: { accepted: true as const } }),
        cancel: async () => ({ ok: true as const, value: { accepted: true as const } }),
      },
    } as unknown as ClientRemote;

    function Harness() {
      const [activeSessionId, setActiveSessionId] = useState<SessionId | undefined>(fork2);
      const shell: TavernShellContextValue = {
        rpc,
        remote: fakeRemote,
        i18n: i18nCtrl.service,
        theme: themeCtrl.service,
        a2ui,
        liveSession,
        storyUI,
        activePanel: 'chat',
        previousWorkspacePanel: 'chat',
        activeSettingsSection: 'appearance',
        setActivePanel: () => undefined,
        openSettings: () => undefined,
        setSettingsSection: () => undefined,
        exitSettings: () => undefined,
        activeSessionId,
        setActiveSessionId: (next) => setActiveSessionId(next),
        renderSlot: () => null,
        SessionProvider: ({ children }) => <>{children}</>,
      };
      return (
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shell}>
            <ChatPage />
          </TavernShellProvider>
        </LocalizationProvider>
      );
    }

    try {
      const view = render(<Harness />);

      // 1. All 3 forked branches collapse into ONE sidebar row (total 2 rows including `other`)
      await waitFor(() => {
        const rows = view.container.querySelectorAll('[data-session-row]');
        expect(rows).toHaveLength(2);
      });
      const lineageRow = view.container.querySelector(`[data-session-row="${fork2}"]`);
      expect(lineageRow).not.toBeNull();
      expect(lineageRow?.getAttribute('data-session-active')).toBe('true');
      expect(lineageRow?.getAttribute('data-session-branch-count')).toBe('3');
      expect(view.container.querySelector(`[data-session-row="${root}"]`)).toBeNull();
      expect(view.container.querySelector(`[data-session-row="${fork1}"]`)).toBeNull();

      // 2. Archiving the lineage row hides the entire branch tree without exposing root/fork1
      const menuTrigger = view.container.querySelector(`[data-session-menu-trigger="${fork2}"]`);
      if (menuTrigger instanceof HTMLElement) {
        fireEvent.click(menuTrigger);
      }
      const archiveAction = view.container.querySelector('[data-session-action="archive"]');
      if (archiveAction instanceof HTMLElement) {
        fireEvent.click(archiveAction);
      }
      await waitFor(() => {
        expect(view.container.querySelectorAll('[data-session-row]')).toHaveLength(1);
        expect(view.container.querySelector(`[data-session-row="${other}"]`)).not.toBeNull();
        expect(view.container.querySelector(`[data-session-row="${root}"]`)).toBeNull();
        expect(view.container.querySelector(`[data-session-row="${fork1}"]`)).toBeNull();
      });

      // 3. Archived tab shows ONE lineage row; deleting via menu removes ALL 3 branch session IDs
      const archivedTab = view.container.querySelector('[data-sessions-filter-tab="archived"]');
      if (archivedTab instanceof HTMLElement) {
        fireEvent.click(archivedTab);
      }
      await waitFor(() => {
        expect(view.container.querySelectorAll('[data-session-row]')).toHaveLength(1);
      });
      const archivedTrigger = view.container.querySelector(
        `[data-session-menu-trigger="${fork2}"]`,
      );
      if (archivedTrigger instanceof HTMLElement) {
        fireEvent.click(archivedTrigger);
      }
      const deleteAction = view.container.querySelector('[data-session-action="delete"]');
      if (deleteAction instanceof HTMLElement) {
        fireEvent.click(deleteAction);
      }
      await waitFor(() => {
        expect(deleteRpcCalls).toEqual([[root, fork1, fork2]]);
        expect(view.container.querySelectorAll('[data-session-row]')).toHaveLength(0);
      });

      view.unmount();
    } finally {
      for (const dispose of disposeI18n) {
        dispose();
      }
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('supports sidebar & workspace keyboard shortcuts with <kbd> hints, auto-advancing archive, and input-focus guards', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeI18n = [
      i18nCtrl.service.registerResources({
        namespace: 'pages.chat',
        resources: { 'zh-CN': chatZhCn, 'en-US': chatEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'widgets.story-stage',
        resources: { 'zh-CN': storyStageZhCn, 'en-US': storyStageEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'widgets.chat-thread',
        resources: { 'zh-CN': chatThreadZhCn, 'en-US': chatThreadEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'widgets.chat-composer',
        resources: { 'zh-CN': chatComposerZhCn, 'en-US': chatComposerEnUs },
      }),
    ];
    const themeCtrl = createTavernThemeService();
    const a2ui = createTavernA2UIService();
    const liveSession = createTavernLiveSessionBridge();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);

    const s1 = SessionId('sess-key-1');
    const s2 = SessionId('sess-key-2');
    const s3 = SessionId('sess-key-3');

    const initialSessions: SessionSummary[] = [
      makeSummary(s1, { title: 'Alpha Story', updatedAt: 3_000 }),
      makeSummary(s2, { title: 'Beta Story', updatedAt: 2_000 }),
      makeSummary(s3, { title: 'Gamma Story', updatedAt: 1_000 }),
    ];

    const catalogDb = new Map<SessionId, SessionCatalogMeta>([
      [s1, makeMeta(s1, { scenarioId: 'identity', updatedAtMs: 3_000 })],
      [s2, makeMeta(s2, { scenarioId: 'identity', updatedAtMs: 2_000 })],
      [s3, makeMeta(s3, { scenarioId: 'identity', updatedAtMs: 1_000 })],
    ]);

    const deleteRpcCalls: Array<readonly SessionId[]> = [];
    const activeHistory: Array<SessionId | undefined> = [];

    const rpc: TavernRpcClient = {
      async call<E extends VirtualismRpcEndpoint>(
        endpoint: E,
        payload: VirtualismRpcRequestInput<E>,
      ): Promise<VirtualismRpcCallResult<VirtualismRpcResponse<E>>> {
        if (endpoint === 'layers/list') {
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['layers/list'].response.parse({
              layers: [],
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['assets/list'].response.parse({
              packages: [],
              layers: [],
              pendingCodeTrust: [],
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'sessions/listCatalogMeta') {
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['sessions/listCatalogMeta'].response.parse({
              items: [...catalogDb.values()],
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'sessions/updateCatalogMeta') {
          const parsedReq =
            VIRTUALISM_RPC_SCHEMAS['sessions/updateCatalogMeta'].request.parse(payload);
          const existing = catalogDb.get(parsedReq.sessionId);
          const updated: SessionCatalogMeta = {
            sessionId: parsedReq.sessionId,
            pinned: parsedReq.pinned ?? existing?.pinned ?? false,
            bookmarked: parsedReq.bookmarked ?? existing?.bookmarked ?? false,
            archived: parsedReq.archived ?? existing?.archived ?? false,
            deleted: existing?.deleted ?? false,
            ...(parsedReq.customTitle !== undefined
              ? parsedReq.customTitle !== null
                ? { customTitle: parsedReq.customTitle }
                : {}
              : existing?.customTitle !== undefined
                ? { customTitle: existing.customTitle }
                : {}),
            ...(parsedReq.clusterLabel !== undefined
              ? parsedReq.clusterLabel !== null
                ? { clusterLabel: parsedReq.clusterLabel }
                : {}
              : existing?.clusterLabel !== undefined
                ? { clusterLabel: existing.clusterLabel }
                : {}),
            ...(existing?.scenarioId !== undefined ? { scenarioId: existing.scenarioId } : {}),
            updatedAtMs: Date.now(),
          };
          catalogDb.set(parsedReq.sessionId, updated);
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['sessions/updateCatalogMeta'].response.parse({
              meta: updated,
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'sessions/delete') {
          const parsedReq = VIRTUALISM_RPC_SCHEMAS['sessions/delete'].request.parse(payload);
          deleteRpcCalls.push(parsedReq.sessionIds);
          for (const id of parsedReq.sessionIds) {
            const existing = catalogDb.get(id);
            if (existing !== undefined) {
              catalogDb.set(id, { ...existing, deleted: true, updatedAtMs: Date.now() });
            }
          }
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['sessions/delete'].response.parse({
              deletedIds: parsedReq.sessionIds,
            }) as VirtualismRpcResponse<E>,
          };
        }
        return {
          ok: false,
          error: { code: 'UNHANDLED', message: `Unhandled endpoint ${endpoint}` },
        };
      },
      async uploadBundle() {
        return { ok: false, error: { code: 'NOT_USED', message: 'not used' } };
      },
      resolveCasUrl(uri) {
        return String(uri);
      },
      resolveAssetUrl(uri) {
        return String(uri);
      },
    };

    const fakeRemote = {
      session: {
        list: async () => ({ ok: true as const, value: { items: initialSessions } }),
        follow: async function* () {
          // Empty finite stream
        },
        prompt: async () => ({ ok: true as const, value: { accepted: true as const } }),
        cancel: async () => ({ ok: true as const, value: { accepted: true as const } }),
      },
    } as unknown as ClientRemote;

    function Harness() {
      const [activeSessionId, setActiveSessionId] = useState<SessionId | undefined>(s1);
      const shell: TavernShellContextValue = {
        rpc,
        remote: fakeRemote,
        i18n: i18nCtrl.service,
        theme: themeCtrl.service,
        a2ui,
        liveSession,
        storyUI,
        activePanel: 'chat',
        previousWorkspacePanel: 'chat',
        activeSettingsSection: 'appearance',
        setActivePanel: () => undefined,
        openSettings: () => undefined,
        setSettingsSection: () => undefined,
        exitSettings: () => undefined,
        activeSessionId,
        setActiveSessionId: (next) => {
          activeHistory.push(next);
          setActiveSessionId(next);
        },
        renderSlot: () => null,
        SessionProvider: ({ children }) => <>{children}</>,
      };
      return (
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shell}>
            <ChatPage />
          </TavernShellProvider>
        </LocalizationProvider>
      );
    }

    try {
      const view = render(<Harness />);

      await waitFor(() => {
        expect(view.container.querySelector(`[data-session-row="${s1}"]`)).not.toBeNull();
        expect(view.container.querySelector(`[data-session-row="${s2}"]`)).not.toBeNull();
        expect(view.container.querySelector(`[data-session-row="${s3}"]`)).not.toBeNull();
      });

      // 1. Discoverable <kbd> hints in search bar & floating menu + shortcut tooltips
      expect(view.container.querySelector('[data-session-shortcut="search"]')?.textContent).toBe(
        '/',
      );
      expect(
        view.container.querySelector('[data-theater-new-story="true"]')?.getAttribute('title'),
      ).toContain('Alt+N');
      expect(
        view.container.querySelector('[data-toggle-chat-sessions="true"]')?.getAttribute('title'),
      ).toContain('Ctrl+B');

      const triggerS1 = view.container.querySelector(`[data-session-menu-trigger="${s1}"]`);
      if (triggerS1 instanceof HTMLElement) {
        fireEvent.click(triggerS1);
      }
      expect(view.container.querySelector('[data-session-shortcut="pin"]')?.textContent).toBe('P');
      expect(view.container.querySelector('[data-session-shortcut="bookmark"]')?.textContent).toBe(
        'S',
      );
      expect(view.container.querySelector('[data-session-shortcut="rename"]')?.textContent).toBe(
        'F2',
      );
      expect(view.container.querySelector('[data-session-shortcut="cluster"]')?.textContent).toBe(
        'M',
      );
      expect(view.container.querySelector('[data-session-shortcut="archive"]')?.textContent).toBe(
        'E',
      );
      expect(view.container.querySelector('[data-session-shortcut="delete"]')?.textContent).toBe(
        'Del',
      );
      fireEvent.keyDown(document, { key: 'Escape' });

      // 2. Focus row s1 -> ArrowDown moves focus to s2 -> ArrowUp moves back to s1
      const btnS1 = view.container.querySelector(`[data-session-row-button="${s1}"]`);
      const btnS2 = view.container.querySelector(`[data-session-row-button="${s2}"]`);
      expect(btnS1).not.toBeNull();
      expect(btnS2).not.toBeNull();
      if (btnS1 instanceof HTMLElement) {
        btnS1.focus();
        fireEvent.keyDown(btnS1, { key: 'ArrowDown' });
      }
      expect(document.activeElement).toBe(btnS2);

      // 3. Pin (`p`) and Bookmark (`s`) on focused row s2
      if (btnS2 instanceof HTMLElement) {
        fireEvent.keyDown(btnS2, { key: 's' });
      }
      await waitFor(() => {
        expect(
          view.container.querySelector(
            `[data-session-row="${s2}"] [data-session-indicator="bookmarked"]`,
          ),
        ).not.toBeNull();
      });

      const currentBtnS2 = view.container.querySelector(`[data-session-row-button="${s2}"]`);
      if (currentBtnS2 instanceof HTMLElement) {
        currentBtnS2.focus();
        fireEvent.keyDown(currentBtnS2, { key: 'p' });
      }
      await waitFor(() => {
        expect(
          view.container.querySelector(
            `[data-session-row="${s2}"] [data-session-indicator="pinned"]`,
          ),
        ).not.toBeNull();
      });

      // 4. `F2` opens Rename dialog on focused row; Ctrl+R must NOT trigger rename
      const btnS1Again = view.container.querySelector(`[data-session-row-button="${s1}"]`);
      if (btnS1Again instanceof HTMLElement) {
        btnS1Again.focus();
        fireEvent.keyDown(btnS1Again, { key: 'r', ctrlKey: true });
      }
      expect(document.body.querySelector('[data-session-rename-dialog="true"]')).toBeNull();

      if (btnS1Again instanceof HTMLElement) {
        fireEvent.keyDown(btnS1Again, { key: 'F2' });
      }
      await waitFor(() => {
        expect(document.body.querySelector('[data-session-rename-dialog="true"]')).not.toBeNull();
      });
      // Close rename dialog via cancel button
      const cancelRenameBtn = document.body.querySelector(
        '[data-session-rename-dialog="true"] button[type="button"]:not([data-session-rename-reset])',
      );
      if (cancelRenameBtn instanceof HTMLElement) {
        fireEvent.click(cancelRenameBtn);
      }
      await waitFor(() => {
        expect(document.body.querySelector('[data-session-rename-dialog="true"]')).toBeNull();
      });

      // 5. Input-focus safety guard: typing single keys inside search input never archives/pins/deletes
      const searchInput = view.container.querySelector('[data-sessions-search-input="true"]');
      expect(searchInput).not.toBeNull();
      if (searchInput instanceof HTMLInputElement) {
        searchInput.focus();
        fireEvent.keyDown(searchInput, { key: 'e' });
        fireEvent.keyDown(searchInput, { key: 'Delete' });
        fireEvent.keyDown(searchInput, { key: 'b', ctrlKey: true });
      }
      expect(view.container.querySelector('[data-chat-sessions-sidebar="true"]')).not.toBeNull();
      expect(view.container.querySelectorAll('[data-session-row]')).toHaveLength(3);
      expect(deleteRpcCalls).toEqual([]);
      if (searchInput instanceof HTMLInputElement) {
        searchInput.blur();
      }

      // 6. Ctrl+B toggles sidebar closed; `/` reopens sidebar & focuses search input
      fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
      await waitFor(() => {
        expect(view.container.querySelector('[data-chat-sessions-sidebar="true"]')).toBeNull();
      });

      fireEvent.keyDown(window, { key: '/' });
      await waitFor(() => {
        const reopenedSearch = view.container.querySelector('[data-sessions-search-input="true"]');
        expect(reopenedSearch).not.toBeNull();
        expect(document.activeElement).toBe(reopenedSearch);
      });
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }

      // 6b. `F2` when sidebar is collapsed re-opens sidebar and opens Rename dialog for active session
      fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
      await waitFor(() => {
        expect(view.container.querySelector('[data-chat-sessions-sidebar="true"]')).toBeNull();
      });
      fireEvent.keyDown(window, { key: 'F2' });
      await waitFor(() => {
        expect(view.container.querySelector('[data-chat-sessions-sidebar="true"]')).not.toBeNull();
        expect(document.body.querySelector('[data-session-rename-dialog="true"]')).not.toBeNull();
      });
      const cancelRenameBtn2 = document.body.querySelector(
        '[data-session-rename-dialog="true"] button[type="button"]:not([data-session-rename-reset])',
      );
      if (cancelRenameBtn2 instanceof HTMLElement) {
        fireEvent.click(cancelRenameBtn2);
      }
      await waitFor(() => {
        expect(document.body.querySelector('[data-session-rename-dialog="true"]')).toBeNull();
      });

      // 7. `E` archives focused active session s1 and auto-advances focus & activeSessionId to adjacent row s3
      const activeBtnS1 = view.container.querySelector(`[data-session-row-button="${s1}"]`);
      if (activeBtnS1 instanceof HTMLElement) {
        activeBtnS1.focus();
        fireEvent.keyDown(activeBtnS1, { key: 'e' });
      }
      await waitFor(() => {
        expect(view.container.querySelector(`[data-session-row="${s1}"]`)).toBeNull();
        expect(activeHistory.at(-1)).toBe(s3);
      });

      // 8. `Delete` deletes focused session s3
      const btnS3 = view.container.querySelector(`[data-session-row-button="${s3}"]`);
      if (btnS3 instanceof HTMLElement) {
        btnS3.focus();
        fireEvent.keyDown(btnS3, { key: 'Delete' });
      }
      await waitFor(() => {
        expect(deleteRpcCalls).toEqual([[s3]]);
        expect(view.container.querySelector(`[data-session-row="${s3}"]`)).toBeNull();
      });

      // 9. `Alt+Shift+A` archives the final active session s2 directly and falls back cleanly to launcher
      fireEvent.keyDown(window, { key: 'A', altKey: true, shiftKey: true });
      await waitFor(() => {
        expect(view.container.querySelector(`[data-session-row="${s2}"]`)).toBeNull();
        expect(activeHistory.at(-1)).toBeUndefined();
      });

      // 10. Select a restored session or trigger `Alt+N` directly to ensure New Story launcher stays wired
      fireEvent.keyDown(window, { key: 'n', altKey: true });
      await waitFor(() => {
        expect(view.container.querySelector('[data-theater-story-launcher="true"]')).not.toBeNull();
      });

      view.unmount();
    } finally {
      for (const dispose of disposeI18n) {
        dispose();
      }
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('shows non-blocking session snapshot loading state until snapshot arrives, and immediately resolves known sandboxUi via catalogMeta scenarioId', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeI18n = [
      i18nCtrl.service.registerResources({
        namespace: 'pages.chat',
        resources: { 'zh-CN': chatZhCn, 'en-US': chatEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'widgets.story-stage',
        resources: { 'zh-CN': storyStageZhCn, 'en-US': storyStageEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'widgets.chat-thread',
        resources: { 'zh-CN': chatThreadZhCn, 'en-US': chatThreadEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'widgets.chat-composer',
        resources: { 'zh-CN': chatComposerZhCn, 'en-US': chatComposerEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'entities.sandbox-hud',
        resources: { 'zh-CN': sandboxHudZhCn, 'en-US': sandboxHudEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'entities.narrative-turn',
        resources: { 'zh-CN': narrativeTurnZhCn, 'en-US': narrativeTurnEnUs },
      }),
      i18nCtrl.service.registerResources({
        namespace: 'features.branch-navigation',
        resources: { 'zh-CN': branchNavigationZhCn, 'en-US': branchNavigationEnUs },
      }),
    ];
    const themeCtrl = createTavernThemeService();
    const a2ui = createTavernA2UIService();
    const liveSession = createTavernLiveSessionBridge();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);

    const classicId = SessionId('sess-classic-loading');
    const stageId = SessionId('sess-stage-instant');
    const stageLayerId = parseLayerId('instant-stage-world');
    const stageUi: SandboxUiSurfaceDef = {
      title: 'Instant Stage HUD',
      mode: 'stage',
      html: '<main>Instant Stage</main>',
    };
    const stageLayer: PromptLayerDef = {
      id: stageLayerId,
      version: '1.0.0',
      title: 'Instant Stage World',
      archetype: 'recipe',
      playable: true,
      sections: {},
      sandboxUi: stageUi,
    };

    const sessions: SessionSummary[] = [
      makeSummary(classicId, { title: 'Slow Classic Chat', updatedAt: 2_000 }),
      makeSummary(stageId, { title: 'Fast Custom Stage', updatedAt: 3_000 }),
    ];

    const catalogMetaItems: SessionCatalogMeta[] = [
      makeMeta(classicId, { scenarioId: 'identity', updatedAtMs: 2_000 }),
      makeMeta(stageId, { scenarioId: stageLayerId, updatedAtMs: 3_000 }),
    ];

    let releaseClassicSnapshot: (() => void) | undefined;
    const classicSnapshotGate = new Promise<void>((resolve) => {
      releaseClassicSnapshot = resolve;
    });
    const neverResolvingStageGate = new Promise<void>(() => undefined);

    const rpc: TavernRpcClient = {
      async call<E extends VirtualismRpcEndpoint>(
        endpoint: E,
      ): Promise<VirtualismRpcCallResult<VirtualismRpcResponse<E>>> {
        if (endpoint === 'layers/list') {
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['layers/list'].response.parse({
              layers: [stageLayer],
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['assets/list'].response.parse({
              packages: [],
              layers: [stageLayer],
              pendingCodeTrust: [],
            }) as VirtualismRpcResponse<E>,
          };
        }
        if (endpoint === 'sessions/listCatalogMeta') {
          return {
            ok: true,
            value: VIRTUALISM_RPC_SCHEMAS['sessions/listCatalogMeta'].response.parse({
              items: catalogMetaItems,
            }) as VirtualismRpcResponse<E>,
          };
        }
        return {
          ok: false,
          error: { code: 'UNHANDLED', message: `Unhandled endpoint ${endpoint}` },
        };
      },
      async uploadBundle() {
        return { ok: false, error: { code: 'NOT_USED', message: 'not used' } };
      },
      resolveCasUrl(uri) {
        return String(uri);
      },
      resolveAssetUrl(uri) {
        return String(uri);
      },
    };

    const fakeRemote = {
      session: {
        list: async () => ({ ok: true as const, value: { items: sessions } }),
        follow: async function* (req: { readonly address: { readonly sessionId: SessionId } }) {
          if (req.address.sessionId === classicId) {
            await classicSnapshotGate;
            yield {
              type: 'snapshot' as const,
              records: [
                {
                  seq: 1,
                  event: {
                    type: 'turn/start',
                    time: 100,
                    data: { turn: 1 },
                  },
                },
                {
                  seq: 2,
                  event: {
                    type: 'user/message',
                    time: 101,
                    data: {
                      turn: 1,
                      message: {
                        role: 'user',
                        source: { kind: 'user' },
                        content: [{ type: 'text', text: 'Hello after load' }],
                      },
                    },
                  },
                },
                {
                  seq: 3,
                  event: {
                    type: 'assistant/message',
                    time: 102,
                    data: {
                      turn: 1,
                      step: 0,
                      message: {
                        role: 'assistant',
                        content: [{ type: 'text', text: 'Loaded reply!' }],
                      },
                    },
                  },
                },
                {
                  seq: 4,
                  event: {
                    type: 'turn/end',
                    time: 103,
                    data: { turn: 1, reason: { kind: 'completed' } },
                  },
                },
              ],
            };
            return;
          }
          await neverResolvingStageGate;
        },
        prompt: async () => ({ ok: true as const, value: { accepted: true as const } }),
        cancel: async () => ({ ok: true as const, value: { accepted: true as const } }),
      },
    } as unknown as ClientRemote;

    let switchActiveSession: ((next: SessionId | undefined) => void) | undefined;

    function Harness() {
      const [activeSessionId, setActiveSessionId] = useState<SessionId | undefined>(classicId);
      switchActiveSession = setActiveSessionId;
      const shell: TavernShellContextValue = {
        rpc,
        remote: fakeRemote,
        i18n: i18nCtrl.service,
        theme: themeCtrl.service,
        a2ui,
        liveSession,
        storyUI,
        activePanel: 'chat',
        previousWorkspacePanel: 'chat',
        activeSettingsSection: 'appearance',
        setActivePanel: () => undefined,
        openSettings: () => undefined,
        setSettingsSection: () => undefined,
        exitSettings: () => undefined,
        activeSessionId,
        setActiveSessionId: (next) => setActiveSessionId(next),
        renderSlot: () => null,
        SessionProvider: ({ children }) => <>{children}</>,
      };
      return (
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shell}>
            <ChatPage />
          </TavernShellProvider>
        </LocalizationProvider>
      );
    }

    try {
      const view = render(<Harness />);

      // 1. Before snapshot yields on classic session, non-blocking loading indicator is shown
      await waitFor(() => {
        expect(view.container.querySelector('[data-chat-session-loading="true"]')).not.toBeNull();
      });

      // 2. Once snapshot yields, loading indicator clears and turn content renders
      act(() => {
        releaseClassicSnapshot?.();
      });
      await waitFor(() => {
        expect(view.container.querySelector('[data-chat-session-loading="true"]')).toBeNull();
        expect(view.container.textContent).toContain('Loaded reply!');
      });

      // 3. Switching to a known custom `stage` project resolves `effectiveSandboxUi` immediately
      //    from `catalogMetaById[stageId].scenarioId` without flashing Classic empty state or spinner!
      act(() => {
        switchActiveSession?.(stageId);
      });
      await waitFor(() => {
        expect(view.container.querySelector('[data-chat-session-loading="true"]')).toBeNull();
        expect(
          view.container.querySelector('[data-story-custom-ui-badge="true"]')?.textContent,
        ).toBe('Instant Stage HUD');
        expect(view.container.querySelector('iframe')).not.toBeNull();
        expect(view.container.textContent).toContain('Instant Stage World');
      });

      view.unmount();
    } finally {
      for (const dispose of disposeI18n) {
        dispose();
      }
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('renders prominent Create Story Card onboarding hero on Story Launcher and dispatches blank-card, template-picker, and studio actions', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeChatI18n = i18nCtrl.service.registerResources({
      namespace: 'pages.chat',
      resources: { 'zh-CN': chatZhCn, 'en-US': chatEnUs },
    });
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const liveSession = createTavernLiveSessionBridge();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);

    const openBlankCard = vi.fn();
    const openTemplatePicker = vi.fn();
    const setActivePanel = vi.fn();

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint) {
        if (endpoint === 'sessions/listCatalogMeta') {
          return { ok: true, value: { items: [] } };
        }
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: [] } };
        }
        if (endpoint === 'assets/list') {
          return { ok: true, value: { packages: [], layers: [], pendingCodeTrust: [] } };
        }
        if (endpoint === 'models/getGenerationParams') {
          return { ok: true, value: { globalDefaults: {}, effective: {} } };
        }
        return {
          ok: false,
          error: { code: 'UNUSED', message: endpoint, details: {} },
        };
      },
    });

    const fakeRemote = {
      session: {
        list: async () => ({ ok: true as const, value: { items: [], hasMore: false } }),
      },
    } as unknown as ClientRemote;

    const shell: TavernShellContextValue = {
      rpc,
      remote: fakeRemote,
      i18n: i18nCtrl.service,
      theme: themeCtrl.service,
      a2ui,
      liveSession,
      storyUI,
      activePanel: 'chat',
      previousWorkspacePanel: 'chat',
      activeSettingsSection: 'appearance',
      setActivePanel,
      openCanvasNewBlankCard: openBlankCard,
      openCanvasTemplatePicker: openTemplatePicker,
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: undefined,
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    };

    try {
      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shell}>
            <ChatPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(
          view.container.querySelector('[data-theater-create-card-hero="true"]'),
        ).not.toBeNull();
      });

      const hero = view.container.querySelector('[data-theater-create-card-hero="true"]');
      expect(hero?.textContent).toContain('创建你的专属故事卡');
      expect(view.container.textContent).toContain('开始游玩已有故事');

      const createBtn = view.container.querySelector('[data-theater-create-story-card="true"]');
      const templatesBtn = view.container.querySelector('[data-theater-open-templates="true"]');
      const gotoStudioBtn = view.container.querySelector('[data-theater-goto-studio="true"]');
      expect(createBtn).toBeInstanceOf(HTMLButtonElement);
      expect(templatesBtn).toBeInstanceOf(HTMLButtonElement);
      expect(gotoStudioBtn).toBeInstanceOf(HTMLButtonElement);

      if (createBtn instanceof HTMLButtonElement) {
        fireEvent.click(createBtn);
      }
      if (templatesBtn instanceof HTMLButtonElement) {
        fireEvent.click(templatesBtn);
      }
      if (gotoStudioBtn instanceof HTMLButtonElement) {
        fireEvent.click(gotoStudioBtn);
      }

      expect(openBlankCard).toHaveBeenCalledTimes(1);
      expect(openTemplatePicker).toHaveBeenCalledTimes(1);
      expect(setActivePanel).toHaveBeenCalledWith('canvas');

      // Verify zh-CN / en-US Fluent key parity on pages/chat
      expect(extractFluentKeySignature(chatZhCn)).toEqual(extractFluentKeySignature(chatEnUs));

      view.unmount();
    } finally {
      disposeChatI18n();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });
});
