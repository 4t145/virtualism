// @vitest-environment happy-dom
import type { ClientRemote, SessionSummary } from '@deepseek-ai/dsh-api-remotes/client';
import { FluentResource } from '@fluent/bundle';
import { LocalizationProvider } from '@fluent/react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import {
  type PromptLayerDef,
  parseLayerId,
  type SessionCatalogMeta,
  SessionId,
  VIRTUALISM_RPC_SCHEMAS,
  type VirtualismRpcEndpoint,
  type VirtualismRpcRequestInput,
  type VirtualismRpcResponse,
} from '@virtualism/shared';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { createTavernA2UIService } from '../../entities/a2ui-surface.ts';
import { createTavernI18nService } from '../../shared/i18n.ts';
import { createTavernLiveSessionBridge } from '../../shared/live-session.ts';
import type { TavernRpcClient, VirtualismRpcCallResult } from '../../shared/rpc-client.ts';
import { createTavernStoryUIService } from '../../shared/story-ui.ts';
import { createTavernThemeService } from '../../shared/theme.ts';
import { type TavernShellContextValue, TavernShellProvider } from '../../shared/ui.ts';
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
  PINNED_CLUSTER_KEY,
  PURE_CHAT_CLUSTER_KEY,
  projectSessionCatalog,
  resolveNextActiveSessionIdAfterDelete,
  resolveSessionCluster,
  resolveSessionDisplayTitle,
  UNCATEGORIZED_CLUSTER_KEY,
} from './model/session-catalog.ts';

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
