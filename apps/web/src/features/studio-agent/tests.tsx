// @vitest-environment happy-dom
import type { ClientRemote, SessionSummary } from '@deepseek-ai/dsh-api-remotes/client';
import { LocalizationProvider } from '@fluent/react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  BUILTIN_CAPABILITY_IDS,
  foldLayerStack,
  formatCasAssetUri,
  type ImageGenConfigSnapshot,
  type LayerId,
  type MediaAssetSummary,
  type ParsedStudioElementMention,
  type PromptLayerDef,
  parseCasSha256,
  parseCharacterId,
  parseLayerId,
  parseWorkspaceRelPath,
  SessionId,
  VIRTUALISM_RPC_SCHEMAS,
  type WorkspaceEntryNode,
} from '@virtualism/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTavernI18nService } from '../../shared/i18n.ts';
import { createTavernRpcClient } from '../../shared/rpc-client.ts';
import {
  appendMentionTokenToComposer,
  buildAssetMentionCandidates,
  createStudioAgentStore,
  isStudioAgentBusy,
  isStudioAgentSessionSummary,
  partitionStudioToolCalls,
  resolveMentionChipMeta,
  STUDIO_MENTION_CATEGORY_ORDER,
  StudioAgentPane,
  type StudioAgentRemoteFace,
  type StudioMentionWorkspaceContext,
  type StudioTurnGitCheckpoint,
  summarizeMentionCategories,
} from '../studio-agent.ts';
import studioAgentEnUs from './i18n/en-US.ftl';
import studioAgentZhCn from './i18n/zh-CN.ftl';
import { insertMentionTokensAtCaret } from './ui/studio-agent-pane.tsx';

type FollowStream = ReturnType<ClientRemote['session']['follow']>;
type FollowFrame = FollowStream extends AsyncIterable<infer F> ? F : never;

function createManualAsyncQueue<T>() {
  const buffered: T[] = [];
  const waiters: Array<(result: IteratorResult<T>) => void> = [];
  let closed = false;

  const push = (item: T): void => {
    if (closed) {
      return;
    }
    const waiter = waiters.shift();
    if (waiter !== undefined) {
      waiter({ value: item, done: false });
    } else {
      buffered.push(item);
    }
  };

  const close = (): void => {
    closed = true;
    while (waiters.length > 0) {
      const waiter = waiters.shift();
      waiter?.({ value: undefined as unknown as T, done: true });
    }
  };

  const iterable: AsyncIterable<T> = {
    [Symbol.asyncIterator](): AsyncIterator<T> {
      return {
        next(): Promise<IteratorResult<T>> {
          const nextItem = buffered.shift();
          if (nextItem !== undefined) {
            return Promise.resolve({ value: nextItem, done: false });
          }
          if (closed) {
            return Promise.resolve({ value: undefined as unknown as T, done: true });
          }
          return new Promise<IteratorResult<T>>((resolve) => {
            waiters.push(resolve);
          });
        },
      };
    },
  };

  return { push, close, iterable };
}

function extractFtlMessageIds(ftlSource: string): readonly string[] {
  const ids: string[] = [];
  for (const line of ftlSource.split('\n')) {
    const match = /^([a-z][a-z0-9-]*)\s*=/.exec(line);
    if (match?.[1] !== undefined) {
      ids.push(match[1]);
    }
  }
  return ids.sort();
}

function makeLayer(id: string, title: string, extra?: Partial<PromptLayerDef>): PromptLayerDef {
  return {
    id: parseLayerId(id),
    version: '1.0.0',
    title,
    kind: 'vrecipe',
    ...extra,
  };
}

function makeMockSummary(
  sessionId: ReturnType<typeof SessionId>,
  values: Record<string, unknown>,
): SessionSummary {
  return {
    sessionId,
    running: false,
    updatedAt: 2000,
    projections: {
      kind: 'exact',
      asOfSeq: 0,
      values,
    },
  } as unknown as SessionSummary;
}

describe('features/studio-agent', () => {
  afterEach(() => {
    cleanup();
  });

  it('maintains 100% Fluent message key parity between zh-CN.ftl and en-US.ftl', () => {
    expect(extractFtlMessageIds(studioAgentZhCn)).toEqual(extractFtlMessageIds(studioAgentEnUs));
  });

  it('partitions Studio Agent sessions from Story sessions via projection or vt-studio- prefix', () => {
    const studioByProjection = makeMockSummary(SessionId('custom-session-1'), {
      title: 'Studio: Harbor',
      virtualismStudioSession: {
        schemaVersion: 1,
        activeProjectId: parseLayerId('proj-harbor'),
        createdAtMs: 1000,
      },
    });

    const storyWithNullProjection = makeMockSummary(SessionId('story-session-1'), {
      title: 'Story Play',
      virtualismStudioSession: null,
    });

    const studioByPrefixFallback = makeMockSummary(SessionId('vt-studio-abcd-1234'), {});

    const plainStory = makeMockSummary(SessionId('sess-regular-story'), {
      title: 'Inn Story',
    });

    expect(isStudioAgentSessionSummary(studioByProjection)).toBe(true);
    expect(isStudioAgentSessionSummary(studioByPrefixFallback)).toBe(true);
    expect(isStudioAgentSessionSummary(storyWithNullProjection)).toBe(false);
    expect(isStudioAgentSessionSummary(plainStory)).toBe(false);
  });

  it('folds follow snapshots and live frames, skips studio-context messages, and syncs live mutations without replaying history', async () => {
    const projId = parseLayerId('proj-chronicle');
    const localId = parseLayerId('local-weather');
    const shaA = parseCasSha256('a'.repeat(64));
    const studioSessionId = SessionId('vt-studio-live-1');
    const storySessionId = SessionId('story-other-1');

    const historicalLayer = makeLayer('proj-chronicle', 'Historical Title');
    const upsertedLayer = makeLayer('proj-chronicle', 'Updated Chronicle', {
      sections: {
        'world:tone': { mode: 'replace', content: 'Atmospheric coastal mystery.' },
      },
    });
    const stageLayer = makeLayer('proj-chronicle', 'Updated Chronicle', {
      sections: {
        'world:tone': { mode: 'replace', content: 'Atmospheric coastal mystery.' },
      },
      sandboxUi: {
        mode: 'stage',
        title: 'Chronicle Stage',
        html: '<main id="stage-root">Ready</main>',
      },
    });
    const detachedOwnerLayer = makeLayer('proj-chronicle', 'Updated Chronicle', {
      includes: [],
    });

    const queue = createManualAsyncQueue<FollowFrame>();
    const setContextCalls: Array<Record<string, unknown>> = [];
    const promptCalls: Array<Record<string, unknown>> = [];
    const selectModelCalls: Array<Record<string, unknown>> = [];
    const cancelCalls: Array<Record<string, unknown>> = [];
    const mutatedEvents: Array<readonly PromptLayerDef[]> = [];
    const deletedEvents: Array<readonly LayerId[]> = [];

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'assets/listMedia') {
          return {
            ok: true,
            value: {
              media: [
                {
                  sha256: shaA,
                  uri: formatCasAssetUri(shaA),
                  mimeType: 'image/png',
                  sizeBytes: 128,
                  label: 'Harbor Map',
                  tags: ['map'],
                  createdAtMs: 1000,
                },
              ],
            },
          };
        }
        if (endpoint === 'studio/createSession') {
          return {
            ok: true,
            value: {
              sessionId: studioSessionId,
              title: 'Studio: Chronicle',
            },
          };
        }
        if (endpoint === 'studio/setWorkspaceContext') {
          const parsed =
            VIRTUALISM_RPC_SCHEMAS['studio/setWorkspaceContext'].request.parse(payload);
          setContextCalls.push(parsed);
          return { ok: true, value: { updated: true } };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const remote: StudioAgentRemoteFace = {
      session: {
        list: async () => ({
          ok: true,
          value: {
            items: [
              makeMockSummary(storySessionId, {
                title: 'Story Play',
                virtualismStudioSession: null,
              }),
              makeMockSummary(studioSessionId, {
                title: 'Studio: Chronicle',
                virtualismStudioSession: {
                  schemaVersion: 1,
                  activeProjectId: projId,
                  createdAtMs: 3000,
                },
              }),
            ],
            hasMore: false,
          },
        }),
        follow: () => queue.iterable as unknown as FollowStream,
        prompt: async (req) => {
          promptCalls.push(req as unknown as Record<string, unknown>);
          return { ok: true, value: { accepted: true } } as unknown as Awaited<
            ReturnType<ClientRemote['session']['prompt']>
          >;
        },
        cancel: async (req) => {
          cancelCalls.push(req as unknown as Record<string, unknown>);
          return { ok: true, value: { cancelled: true } } as unknown as Awaited<
            ReturnType<ClientRemote['session']['cancel']>
          >;
        },
        selectModel: async (req) => {
          selectModelCalls.push(req as unknown as Record<string, unknown>);
          return { ok: true, value: { selected: true } } as unknown as Awaited<
            ReturnType<ClientRemote['session']['selectModel']>
          >;
        },
      },
      models: {
        catalog: async () => ({
          ok: true,
          value: {
            default: { provider: 'deepseek', model: 'deepseek-chat' },
            routableProviders: ['deepseek'],
            groups: [
              {
                id: 'deepseek',
                name: 'DeepSeek',
                models: [
                  { id: 'deepseek-chat', name: 'DeepSeek Chat' },
                  { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner' },
                ],
              },
            ],
            failures: [],
          },
        }),
      },
    };

    const store = createStudioAgentStore({
      rpc,
      remote,
      onLayersMutated: (layers) => mutatedEvents.push(layers),
      onLayersDeleted: (ids) => deletedEvents.push(ids),
    });

    try {
      await store.bootstrap();

      // Only Studio sessions appear in store.sessions; Story sessions are partitioned out
      expect(store.getSnapshot().sessions.map((s) => s.sessionId)).toEqual([studioSessionId]);
      expect(store.getSnapshot().mediaAssets).toHaveLength(1);
      expect(store.getSnapshot().modelCatalog?.defaultModel).toBe('deepseek-chat');

      // Send prompt without activeSessionId -> auto-creates Studio session and attaches follow!
      const sendRes = await store.sendPrompt(`Update @layer:${projId} using @cas:${shaA} please.`);
      expect(sendRes.ok).toBe(true);
      expect(store.getSnapshot().activeSessionId).toBe(studioSessionId);
      expect(promptCalls).toHaveLength(1);

      // Push initial snapshot containing a historical tool/result + synthetic studio-context message
      queue.push({
        type: 'snapshot',
        records: [
          {
            event: {
              type: 'turn/start',
              data: { turn: 1 },
            },
          },
          {
            event: {
              type: 'user/message',
              data: {
                source: { kind: 'user' },
                content: [{ type: 'text', text: `Inspect @layer:${projId} and @cas:${shaA}` }],
              },
            },
          },
          {
            event: {
              type: 'user/message',
              data: {
                source: { kind: 'virtualism:studio-context', turn: 1 },
                content: [{ type: 'text', text: '<studio_context>HIDDEN</studio_context>' }],
              },
            },
          },
          {
            event: {
              type: 'tool/call',
              data: {
                turn: 1,
                step: 1,
                callId: 'hist-call-1',
                name: 'studio_upsert_layer',
                arguments: JSON.stringify({ id: projId }),
              },
            },
          },
          {
            event: {
              type: 'tool/result',
              data: {
                turn: 1,
                step: 1,
                message: {
                  source: { callId: 'hist-call-1' },
                  content: [
                    {
                      type: 'text',
                      text: JSON.stringify({
                        ok: true,
                        targetLayerId: projId,
                        mutatedLayers: [historicalLayer],
                      }),
                    },
                  ],
                },
              },
            },
          },
          {
            event: {
              type: 'assistant/message',
              data: {
                turn: 1,
                step: 1,
                message: {
                  content: [{ type: 'text', text: 'Initial inspection complete.' }],
                },
              },
            },
          },
          {
            event: {
              type: 'turn/end',
              data: { turn: 1, reason: { kind: 'completed' } },
            },
          },
        ],
      } as unknown as FollowFrame);

      await waitFor(() => {
        expect(store.getSnapshot().turns).toHaveLength(1);
      });

      const turn1 = store.getSnapshot().turns[0];
      expect(turn1?.userText).toBe(`Inspect @layer:${projId} and @cas:${shaA}`);
      expect(turn1?.userText).not.toContain('HIDDEN');
      expect(turn1?.mentions.layerIds).toEqual([projId]);
      expect(turn1?.mentions.casSha256s).toEqual([shaA]);
      expect(turn1?.markdownText).toBe('Initial inspection complete.');
      expect(turn1?.toolCalls[0]?.status).toBe('success');
      // Historical snapshot replay MUST NOT invoke live canvas mutation callbacks!
      expect(mutatedEvents).toHaveLength(0);
      expect(deletedEvents).toHaveLength(0);

      // Now stream a live Turn 2 with reasoning + upsert + design_frontend + error tool + delete
      queue.push({
        type: 'event',
        event: { type: 'turn/start', data: { turn: 2 } },
      } as unknown as FollowFrame);
      queue.push({
        type: 'event',
        event: {
          type: 'user/message',
          data: {
            source: { kind: 'user' },
            content: [{ type: 'text', text: `Design stage for @layer:${projId}` }],
          },
        },
      } as unknown as FollowFrame);
      queue.push({
        type: 'event',
        event: {
          type: 'user/message',
          data: {
            source: { kind: 'virtualism:studio-context', turn: 2 },
            content: [{ type: 'text', text: '<studio_workspace_focus />' }],
          },
        },
      } as unknown as FollowFrame);
      queue.push({
        type: 'assistant-stream',
        frame: { type: 'start', attemptId: 'att-2', turn: 2, step: 1 },
      } as unknown as FollowFrame);
      queue.push({
        type: 'assistant-stream',
        frame: {
          type: 'chunk',
          attemptId: 'att-2',
          time: 4000,
          chunk: { type: 'reasoning-delta', index: 0, text: 'Planning stage layout...' },
        },
      } as unknown as FollowFrame);
      queue.push({
        type: 'assistant-stream',
        frame: {
          type: 'chunk',
          attemptId: 'att-2',
          time: 4010,
          chunk: { type: 'text-delta', index: 0, text: 'Building **Stage UI**...' },
        },
      } as unknown as FollowFrame);

      await waitFor(() => {
        const snap = store.getSnapshot();
        expect(snap.isStreaming).toBe(true);
        expect(snap.turns[1]?.markdownText).toBe('Building **Stage UI**...');
        expect(snap.turns[1]?.reasoning[0]?.streaming).toBe(true);
      });

      // Live tool 1: studio_upsert_layer
      queue.push({
        type: 'event',
        event: {
          type: 'tool/call',
          data: {
            turn: 2,
            step: 1,
            callId: 'live-upsert-1',
            name: 'studio_upsert_layer',
            arguments: '{}',
          },
        },
      } as unknown as FollowFrame);
      queue.push({
        type: 'event',
        event: {
          type: 'tool/result',
          data: {
            turn: 2,
            step: 1,
            message: {
              source: { callId: 'live-upsert-1' },
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    ok: true,
                    targetLayerId: projId,
                    mutatedLayers: [upsertedLayer],
                  }),
                },
              ],
            },
          },
        },
      } as unknown as FollowFrame);

      // Duplicate delivery of same callId must be deduplicated
      queue.push({
        type: 'event',
        event: {
          type: 'tool/result',
          data: {
            turn: 2,
            step: 1,
            message: {
              source: { callId: 'live-upsert-1' },
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    ok: true,
                    targetLayerId: projId,
                    mutatedLayers: [upsertedLayer],
                  }),
                },
              ],
            },
          },
        },
      } as unknown as FollowFrame);

      // Live tool 2: studio_design_frontend
      queue.push({
        type: 'event',
        event: {
          type: 'tool/call',
          data: {
            turn: 2,
            step: 1,
            callId: 'live-ui-1',
            name: 'studio_design_frontend',
            arguments: '{}',
          },
        },
      } as unknown as FollowFrame);
      queue.push({
        type: 'event',
        event: {
          type: 'tool/result',
          data: {
            turn: 2,
            step: 1,
            message: {
              source: { callId: 'live-ui-1' },
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    ok: true,
                    layerId: projId,
                    mode: 'stage',
                    mutatedLayers: [stageLayer],
                    referencedCasUris: [],
                  }),
                },
              ],
            },
          },
        },
      } as unknown as FollowFrame);

      // Live tool 3: domain error tool result (ok: false)
      queue.push({
        type: 'event',
        event: {
          type: 'tool/call',
          data: {
            turn: 2,
            step: 1,
            callId: 'live-err-1',
            name: 'studio_upsert_layer',
            arguments: '{}',
          },
        },
      } as unknown as FollowFrame);
      queue.push({
        type: 'event',
        event: {
          type: 'tool/result',
          data: {
            turn: 2,
            step: 1,
            message: {
              source: { callId: 'live-err-1' },
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    ok: false,
                    errorCode: 'TIER0_DYNAMIC_MACRO_FORBIDDEN',
                    error: 'Dynamic macro not allowed in Tier 0.',
                  }),
                },
              ],
            },
          },
        },
      } as unknown as FollowFrame);

      // Live tool 4: studio_delete_layer
      queue.push({
        type: 'event',
        event: {
          type: 'tool/call',
          data: {
            turn: 2,
            step: 1,
            callId: 'live-del-1',
            name: 'studio_delete_layer',
            arguments: '{}',
          },
        },
      } as unknown as FollowFrame);
      queue.push({
        type: 'event',
        event: {
          type: 'tool/result',
          data: {
            turn: 2,
            step: 1,
            message: {
              source: { callId: 'live-del-1' },
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    ok: true,
                    deletedLayerIds: [localId],
                    mutatedLayers: [detachedOwnerLayer],
                  }),
                },
              ],
            },
          },
        },
      } as unknown as FollowFrame);

      queue.push({
        type: 'event',
        event: {
          type: 'assistant/message',
          data: {
            turn: 2,
            step: 1,
            message: {
              content: [{ type: 'text', text: 'Done! Stage frontend is ready.' }],
            },
          },
        },
      } as unknown as FollowFrame);
      queue.push({
        type: 'event',
        event: {
          type: 'turn/end',
          data: { turn: 2, reason: { kind: 'completed' } },
        },
      } as unknown as FollowFrame);

      await waitFor(() => {
        const snap = store.getSnapshot();
        expect(snap.isStreaming).toBe(false);
        expect(snap.turns[1]?.status).toBe('completed');
      });

      // Verify deduplicated live mutations and deletions
      expect(mutatedEvents).toHaveLength(3);
      expect(mutatedEvents[0]?.[0]?.title).toBe('Updated Chronicle');
      expect(mutatedEvents[1]?.[0]?.sandboxUi?.mode).toBe('stage');
      expect(mutatedEvents[2]?.[0]?.id).toBe(projId);
      expect(deletedEvents).toEqual([[localId]]);

      const turn2 = store.getSnapshot().turns[1];
      expect(turn2?.userText).toBe(`Design stage for @layer:${projId}`);
      expect(turn2?.markdownText).toBe('Done! Stage frontend is ready.');
      expect(turn2?.toolCalls.find((c) => c.callId === 'live-ui-1')?.designedFrontendMode).toBe(
        'stage',
      );
      expect(turn2?.toolCalls.find((c) => c.callId === 'live-err-1')?.status).toBe('error');
      expect(turn2?.toolCalls.find((c) => c.callId === 'live-err-1')?.errorCode).toBe(
        'TIER0_DYNAMIC_MACRO_FORBIDDEN',
      );

      // Workspace focus sync deduplicates identical values & omits undefined fields
      await store.syncWorkspaceContext({ activeProjectId: projId, focusedLayerId: projId });
      await store.syncWorkspaceContext({ activeProjectId: projId, focusedLayerId: projId });
      expect(setContextCalls).toHaveLength(1);
      expect(setContextCalls[0]).toEqual({
        sessionId: studioSessionId,
        activeProjectId: projId,
        focusedLayerId: projId,
      });

      // Model selection & cancel forwarding
      await store.selectModel({ provider: 'deepseek', model: 'deepseek-reasoner' });
      expect(selectModelCalls).toEqual([
        { sessionId: studioSessionId, provider: 'deepseek', model: 'deepseek-reasoner' },
      ]);
      await store.cancelTurn();
      expect(cancelCalls).toEqual([{ sessionId: studioSessionId }]);
    } finally {
      queue.close();
      store.dispose();
    }
  });

  it('supports @ mention popover filtering/keyboard insertion, media upload -> @cas mention, and 1-click Preview UI jump', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeI18n = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'zh-CN': studioAgentZhCn, 'en-US': studioAgentEnUs },
    });

    const projLayer = makeLayer('proj-moonlit', '月下旅馆', { kind: 'vrecipe' });
    const localLayer = makeLayer('local-tavern-lore', '旅馆传闻', {
      kind: 'vlayer',
      ownerProjectId: projLayer.id,
    });
    const sharedLayer = makeLayer('shared-dice-rules', '通用规则', { kind: 'vlayer' });
    const catalog = [projLayer, localLayer, sharedLayer];

    const existingSha = parseCasSha256('b'.repeat(64));
    const uploadedSha = parseCasSha256('c'.repeat(64));
    const existingMedia: MediaAssetSummary = {
      sha256: existingSha,
      uri: formatCasAssetUri(existingSha),
      mimeType: 'image/png',
      sizeBytes: 256,
      label: 'Cover Art',
      tags: ['cover'],
      createdAtMs: 1000,
    };

    const uploadedMedia: MediaAssetSummary = {
      sha256: uploadedSha,
      uri: formatCasAssetUri(uploadedSha),
      mimeType: 'image/png',
      sizeBytes: 64,
      label: 'hero.png',
      tags: [],
      createdAtMs: 2000,
    };

    // Quick pure candidate builder assertion
    const filteredCandidates = buildAssetMentionCandidates(
      { catalog, mediaAssets: [existingMedia] },
      'cover',
    );
    expect(filteredCandidates).toHaveLength(1);
    expect(filteredCandidates[0]?.kind).toBe('media');

    const queue = createManualAsyncQueue<FollowFrame>();
    const studioSessionId = SessionId('vt-studio-ui-1');
    const uploadPayloads: Array<Record<string, unknown>> = [];

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { media: [existingMedia] } };
        }
        if (endpoint === 'assets/uploadMedia') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['assets/uploadMedia'].request.parse(payload);
          uploadPayloads.push(parsed);
          return { ok: true, value: { asset: uploadedMedia, deduplicated: false } };
        }
        if (endpoint === 'studio/createSession') {
          return { ok: true, value: { sessionId: studioSessionId, title: 'Studio: 月下旅馆' } };
        }
        if (endpoint === 'studio/setWorkspaceContext') {
          return { ok: true, value: { updated: true } };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const remote: StudioAgentRemoteFace = {
      session: {
        list: async () => ({ ok: true, value: { items: [], hasMore: false } }),
        follow: () => queue.iterable as unknown as FollowStream,
        prompt: async () =>
          ({ ok: true, value: { accepted: true } }) as unknown as Awaited<
            ReturnType<ClientRemote['session']['prompt']>
          >,
        cancel: async () =>
          ({ ok: true, value: { cancelled: true } }) as unknown as Awaited<
            ReturnType<ClientRemote['session']['cancel']>
          >,
      },
    };

    const controller = createStudioAgentStore({
      rpc,
      remote,
      initialWorkspaceFocus: { activeProjectId: projLayer.id, focusedLayerId: projLayer.id },
    });
    const onFocusLayer = vi.fn();
    const onPreviewFrontend = vi.fn();
    const onClose = vi.fn();

    try {
      await controller.bootstrap();
      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioAgentPane
            controller={controller}
            catalog={catalog}
            onFocusLayer={onFocusLayer}
            onPreviewFrontend={onPreviewFrontend}
            onClose={onClose}
          />
        </LocalizationProvider>,
      );

      // 1. Click `@ 引用资产` button -> opens AssetMentionPopover with both Projects/Layers & Media sections
      const mentionBtn = view.container.querySelector('[data-studio-mention-btn="true"]');
      expect(mentionBtn).not.toBeNull();
      if (mentionBtn instanceof HTMLElement) {
        fireEvent.click(mentionBtn);
      }

      const popover = await waitFor(() => {
        const el = view.container.querySelector('[data-studio-mention-popover="true"]');
        expect(el).not.toBeNull();
        return el as HTMLElement;
      });
      expect(popover.querySelector('[data-studio-mention-section="layers"]')).not.toBeNull();
      expect(popover.querySelector('[data-studio-mention-section="media"]')).not.toBeNull();

      // Keyboard navigation: ArrowDown once selects `local-tavern-lore`, Enter inserts `@layer:local-tavern-lore `
      const input = view.container.querySelector(
        '[data-studio-agent-input="true"]',
      ) as HTMLTextAreaElement;
      expect(input).not.toBeNull();
      fireEvent.keyDown(input, { key: 'ArrowDown' });
      fireEvent.keyDown(input, { key: 'Enter' });

      await waitFor(() => {
        expect(input.value).toBe('@layer:local-tavern-lore ');
        expect(view.container.querySelector('[data-studio-mention-popover="true"]')).toBeNull();
      });

      // 2. Typing `@cover` filters popover to media asset and clicking inserts `@cas:<sha>`
      const nextText = `${input.value}@cover`;
      fireEvent.change(input, {
        target: { value: nextText, selectionStart: nextText.length },
      });

      const mediaItem = await waitFor(() => {
        const el = view.container.querySelector(`[data-studio-mention-item="cas:${existingSha}"]`);
        expect(el).not.toBeNull();
        return el as HTMLElement;
      });
      fireEvent.click(mediaItem);

      await waitFor(() => {
        expect(input.value).toBe(`@layer:local-tavern-lore @cas:${existingSha} `);
      });

      // 3. Upload local PNG media via file input -> calls `assets/uploadMedia` and appends `@cas:<uploadedSha> `
      const fileInput = view.container.querySelector(
        '[data-studio-upload-media-input="true"]',
      ) as HTMLInputElement;
      expect(fileInput).not.toBeNull();
      const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const pngFile = new File([pngBytes], 'hero.png', { type: 'image/png' });
      fireEvent.change(fileInput, { target: { files: [pngFile] } });

      await waitFor(() => {
        expect(uploadPayloads).toHaveLength(1);
        expect(uploadPayloads[0]?.['label']).toBe('hero.png');
        expect(input.value).toContain(`@cas:${uploadedSha} `);
      });

      // 4. Send prompt & emit a live `studio_design_frontend` tool result -> verify 1-click jump & Preview UI buttons
      const sendBtn = view.container.querySelector('[data-studio-agent-send="true"]');
      expect(sendBtn).not.toBeNull();
      if (sendBtn instanceof HTMLElement) {
        fireEvent.click(sendBtn);
      }

      await waitFor(() => {
        expect(controller.getSnapshot().activeSessionId).toBe(studioSessionId);
      });

      queue.push({
        type: 'event',
        event: { type: 'turn/start', data: { turn: 1 } },
      } as unknown as FollowFrame);
      queue.push({
        type: 'event',
        event: {
          type: 'user/message',
          data: {
            source: { kind: 'user' },
            content: [
              {
                type: 'text',
                text: `Design stage for @layer:${projLayer.id} with @cas:${uploadedSha}`,
              },
            ],
          },
        },
      } as unknown as FollowFrame);
      queue.push({
        type: 'event',
        event: {
          type: 'tool/call',
          data: {
            turn: 1,
            step: 1,
            callId: 'ui-call-1',
            name: 'studio_design_frontend',
            arguments: JSON.stringify({ layerId: projLayer.id, mode: 'stage' }),
          },
        },
      } as unknown as FollowFrame);
      queue.push({
        type: 'event',
        event: {
          type: 'tool/result',
          data: {
            turn: 1,
            step: 1,
            message: {
              source: { callId: 'ui-call-1' },
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    ok: true,
                    layerId: projLayer.id,
                    mode: 'stage',
                    mutatedLayers: [
                      {
                        ...projLayer,
                        sandboxUi: {
                          mode: 'stage',
                          html: '<section>Moonlit Stage</section>',
                        },
                      },
                    ],
                  }),
                },
              ],
            },
          },
        },
      } as unknown as FollowFrame);
      queue.push({
        type: 'event',
        event: {
          type: 'assistant/message',
          data: {
            turn: 1,
            step: 1,
            message: { content: [{ type: 'text', text: '全屏舞台界面已生成。' }] },
          },
        },
      } as unknown as FollowFrame);
      queue.push({
        type: 'event',
        event: { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
      } as unknown as FollowFrame);

      const previewBtn = await waitFor(() => {
        const el = view.container.querySelector(`[data-studio-preview-frontend="${projLayer.id}"]`);
        expect(el).not.toBeNull();
        return el as HTMLElement;
      });

      // User mention badge & thumbnail rendered
      expect(
        view.container.querySelector(`[data-studio-user-mention-layer="${projLayer.id}"]`),
      ).not.toBeNull();
      const casBadge = view.container.querySelector(
        `[data-studio-user-mention-cas="${uploadedSha}"]`,
      );
      expect(casBadge?.querySelector('img')?.getAttribute('src')).toBe(
        `/api/virtualism/cas?sha256=${uploadedSha}`,
      );

      // Tool card localized title & 1-click actions
      expect(screen.getByText('编辑自定义界面')).toBeTruthy();
      const jumpBtn = view.container.querySelector(`[data-studio-jump-layer="${projLayer.id}"]`);
      expect(jumpBtn).not.toBeNull();
      if (jumpBtn instanceof HTMLElement) {
        fireEvent.click(jumpBtn);
      }
      expect(onFocusLayer).toHaveBeenCalledWith(projLayer.id);

      fireEvent.click(previewBtn);
      expect(onPreviewFrontend).toHaveBeenCalledWith(projLayer.id);

      view.unmount();
    } finally {
      queue.close();
      controller.dispose();
      disposeI18n();
      i18nCtrl.dispose();
    }
  });

  it('harvests all 7 categories (11 editable element kinds), supports category tabs, prefix filtering, keyboard cycling, and clickable semantic chips', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeI18n = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'zh-CN': studioAgentZhCn, 'en-US': studioAgentEnUs },
    });

    const avatarSha = parseCasSha256('1'.repeat(64));
    const mapSha = parseCasSha256('2'.repeat(64));
    const bgmSha = parseCasSha256('3'.repeat(64));

    const sharedRules = makeLayer('shared-core-rules', '核心规则库', {
      kind: 'vlayer',
      sections: {
        'rules:dm-core': {
          slot: 'preamble',
          title: '地下城主核心守则',
          content: '始终先检定后叙事。',
        },
      },
      triggers: {
        'rule:bloodied': {
          channel: 'rule',
          guard: 'state.pc.hp <= 10',
          content: '生命值危急时触发重伤演出。',
        },
      },
      state: {
        fieldsPatch: {
          pc: {
            kind: 'object',
            properties: {
              hp: { kind: 'integer', description: '当前生命值' },
              ac: { kind: 'integer', description: '护甲等级' },
              gold: { kind: 'integer' },
            },
          },
          actors: {
            kind: 'collection',
            itemFields: {
              mood: { kind: 'string', description: '角色当前情绪' },
            },
          },
          secrets: {
            kind: 'object',
            visibility: 'secret',
            properties: {
              vaultCode: { kind: 'string', description: '地窖暗门密码' },
            },
          },
        },
        initialStateMerge: {
          pc: { hp: 24, ac: 15, gold: 40 },
          weather: { fog: 'heavy' },
        },
      },
      tables: {
        loot_table: { tier1: '铁匕首', tier2: '琥珀灯笼' },
      },
      scripts: {
        combat_roll: {
          id: 'combat_roll',
          description: '结算武器命中与重击伤害',
          code: 'return { hit: true };',
        },
      },
      sandboxUi: {
        mode: 'hud',
        title: '规则 HUD',
        html: '<div>HUD</div>',
      },
    });

    const projectId = parseLayerId('proj-citadel');
    const localLayer = makeLayer('local-harbor-lore', '港口风物层', {
      kind: 'vlayer',
      ownerProjectId: projectId,
      triggers: {
        'lore:amber-shard': {
          channel: 'lore',
          anchors: ['琥珀', '残片', 'amber'],
          content: '深海雾墙外产出的发光晶体。',
        },
      },
    });

    const elenaId = parseCharacterId('elena');
    const valenId = parseCharacterId('valen');

    const rootProject = makeLayer('proj-citadel', '沉没星城', {
      kind: 'vrecipe',
      includes: [sharedRules.id, localLayer.id],
      sections: {
        'world:opening-tone': {
          slot: 'body',
          title: '舞台基调',
          content: '潮湿的海风与古老钟楼。',
        },
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            [elenaId]: {
              id: elenaId,
              name: '艾琳娜',
              persona: { role: '酒馆老板娘' },
              presentation: { avatar: formatCasAssetUri(avatarSha) },
            },
            [valenId]: {
              id: valenId,
              name: '瓦伦',
              aliases: ['老船长'],
              presentation: {},
            },
          },
        },
        [BUILTIN_CAPABILITY_IDS.openings]: {
          items: {
            'opening-harbor': {
              id: 'opening-harbor',
              title: '雨夜归港',
              segments: [
                { kind: 'narration', id: 'seg-1', markdown: '雨夜钟声响起。', closed: true },
              ],
            },
          },
        },
      },
      sandboxUi: {
        mode: 'stage',
        title: '星城全屏舞台',
        html: '<main>Citadel Stage</main>',
      },
    });

    // Simulate an unsaved section on the active root draft that is not yet persisted in catalog
    const activeRootDraft: PromptLayerDef = {
      ...rootProject,
      sections: {
        ...rootProject.sections,
        'draft:unsaved-note': {
          slot: 'postamble',
          title: '未保存草稿提示词',
          content: '仅存在于当前编辑器草稿中。',
        },
      },
    };

    const folded = foldLayerStack([sharedRules, localLayer, rootProject]);
    const catalog = [rootProject, localLayer, sharedRules];
    const mediaAssets: readonly MediaAssetSummary[] = [
      {
        sha256: mapSha,
        uri: formatCasAssetUri(mapSha),
        mimeType: 'image/png',
        sizeBytes: 512,
        label: '星城海图',
        tags: ['map'],
        createdAtMs: 1000,
      },
      {
        sha256: bgmSha,
        uri: formatCasAssetUri(bgmSha),
        mimeType: 'audio/mpeg',
        sizeBytes: 2048,
        label: '雨夜港风',
        tags: ['bgm'],
        createdAtMs: 2000,
      },
    ];
    const layerTitles = new Map<LayerId, string>([
      [rootProject.id, '沉没星城'],
      [localLayer.id, '港口风物层'],
      [sharedRules.id, '核心规则库'],
    ]);

    const imageGenConfig: ImageGenConfigSnapshot = {
      defaultRouteId: 'auto',
      effectiveRouteId: 'google-gemini',
      routes: [
        {
          route: {
            id: 'google-gemini',
            label: 'Google Gemini Image',
            protocol: 'google-gemini',
            enabled: true,
            baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
            model: 'gemini-2.5-flash-image',
            apiKeyEnv: 'GEMINI_API_KEY',
          },
          builtin: true,
          credentialConfigured: true,
          ready: true,
        },
        {
          route: {
            id: 'local-comfyui',
            label: 'Local ComfyUI',
            protocol: 'comfyui',
            enabled: false,
            baseUrl: 'http://127.0.0.1:8188',
            model: 'flux-dev.safetensors',
          },
          builtin: true,
          credentialConfigured: true,
          ready: false,
        },
      ],
    };

    const sampleWorkspaceTree: readonly WorkspaceEntryNode[] = [
      {
        kind: 'file',
        name: 'project.yaml',
        relPath: parseWorkspaceRelPath('project.yaml'),
        role: 'manifest',
        sizeBytes: 120,
        updatedAtMs: 1700000000000,
        isBinary: false,
      },
      {
        kind: 'directory',
        name: 'ui',
        relPath: parseWorkspaceRelPath('ui'),
        children: [
          {
            kind: 'file',
            name: 'stage.js',
            relPath: parseWorkspaceRelPath('ui/stage.js'),
            role: 'ui',
            sizeBytes: 420,
            updatedAtMs: 1700000000000,
            isBinary: false,
          },
        ],
      },
    ];

    const workspaceCtx: StudioMentionWorkspaceContext = {
      catalog,
      mediaAssets,
      workspaceTree: sampleWorkspaceTree,
      activeFolded: folded,
      activeRootDraft,
      focusedLayer: localLayer,
      layerTitles,
      imageGenConfig,
    };

    // 1. Pure harvester covers all 9 categories and all 13 editable element kinds
    const allCandidates = buildAssetMentionCandidates(workspaceCtx, '');
    const summary = summarizeMentionCategories(allCandidates);
    expect(summary.nonEmptyCategories).toEqual(STUDIO_MENTION_CATEGORY_ORDER);
    expect(summary.counts.files).toBe(2); // project.yaml, ui/stage.js
    expect(summary.counts.sections).toBe(3); // rules:dm-core, world:opening-tone, draft:unsaved-note
    expect(summary.counts.triggers).toBe(2); // rule:bloodied, lore:amber-shard
    expect(summary.counts.state).toBeGreaterThanOrEqual(10); // pc, pc.hp, pc.ac, pc.gold, actors, actors.mood, secrets, secrets.vaultCode, weather, weather.fog + loot_table
    expect(summary.counts.scripts).toBe(3); // @ui:proj-citadel, @ui:shared-core-rules, @script:combat_roll
    expect(summary.counts.capabilities).toBe(3); // @actor:elena, @actor:valen, @opening:opening-harbor
    expect(summary.counts.layers).toBe(3); // @project:proj-citadel, @layer:local-harbor-lore, @layer:shared-core-rules
    expect(summary.counts.media).toBe(2); // mapSha, bgmSha
    expect(summary.counts['image-models']).toBe(3); // google-gemini, local-comfyui, auto

    // Verify nested state paths, secret visibility inheritance, unsaved draft section, and exact insert tokens
    expect(allCandidates.map((c) => c.insertText)).toEqual(
      expect.arrayContaining([
        '@section:rules:dm-core ',
        '@section:draft:unsaved-note ',
        '@trigger:lore:amber-shard ',
        '@trigger:rule:bloodied ',
        '@state:pc ',
        '@state:pc.hp ',
        '@state:actors.mood ',
        '@state:secrets.vaultCode ',
        '@state:weather.fog ',
        '@table:loot_table ',
        '@ui:proj-citadel ',
        '@ui:shared-core-rules ',
        '@script:combat_roll ',
        '@actor:elena ',
        '@actor:valen ',
        '@opening:opening-harbor ',
        '@project:proj-citadel ',
        '@layer:local-harbor-lore ',
        '@layer:shared-core-rules ',
        `@cas:${mapSha} `,
        `@cas:${bgmSha} `,
        '@image-model:google-gemini ',
        '@image-model:local-comfyui ',
        '@image-model:auto ',
      ]),
    );

    const secretChild = allCandidates.find(
      (c) => c.kind === 'state' && c.fieldPath === 'secrets.vaultCode',
    );
    expect(secretChild?.kind === 'state' ? secretChild.visibility : undefined).toBe('secret');

    // Verify smart prefix filtering (full prefix, short alias, and colon-containing general query)
    expect(buildAssetMentionCandidates(workspaceCtx, 'state:pc.hp').map((c) => c.key)).toEqual([
      'state:pc.hp',
    ]);
    expect(buildAssetMentionCandidates(workspaceCtx, 'sec:dm-core').map((c) => c.key)).toEqual([
      'section:rules:dm-core',
    ]);
    expect(buildAssetMentionCandidates(workspaceCtx, 'rules:dm').map((c) => c.key)).toEqual([
      'section:rules:dm-core',
    ]);
    expect(buildAssetMentionCandidates(workspaceCtx, 'actor:瓦伦').map((c) => c.key)).toEqual([
      'actor:valen',
    ]);
    expect(buildAssetMentionCandidates(workspaceCtx, 'ui:星城').map((c) => c.key)).toEqual([
      'ui:proj-citadel',
    ]);
    expect(buildAssetMentionCandidates(workspaceCtx, 'project:').map((c) => c.key)).toEqual([
      'project:proj-citadel',
    ]);
    expect(buildAssetMentionCandidates(workspaceCtx, 'layer:').map((c) => c.key)).toEqual([
      'layer:local-harbor-lore',
      'layer:shared-core-rules',
    ]);
    expect(
      buildAssetMentionCandidates(workspaceCtx, 'image-model:gemini').map((c) => c.key),
    ).toEqual(['image-model:google-gemini']);
    expect(buildAssetMentionCandidates(workspaceCtx, 'imgmodel:comfy').map((c) => c.key)).toEqual([
      'image-model:local-comfyui',
    ]);
    expect(buildAssetMentionCandidates(workspaceCtx, 'imagen:auto').map((c) => c.key)).toEqual([
      'image-model:auto',
    ]);

    // Verify pure mention chip metadata resolution for actor avatar + image model route
    const actorChipMeta = resolveMentionChipMeta(
      {
        kind: 'actor',
        category: 'capabilities',
        characterId: 'elena',
        canonical: '@actor:elena',
      },
      workspaceCtx,
    );
    expect(actorChipMeta.label).toBe('艾琳娜');
    expect(actorChipMeta.imageUri).toBe(formatCasAssetUri(avatarSha));
    expect(actorChipMeta.interactive).toBe(true);

    const imageModelChipMeta = resolveMentionChipMeta(
      {
        kind: 'image-model',
        category: 'image-models',
        routeId: 'google-gemini',
        canonical: '@image-model:google-gemini',
      },
      workspaceCtx,
    );
    expect(imageModelChipMeta.label).toBe('Google Gemini Image');
    expect(imageModelChipMeta.interactive).toBe(true);

    // 2. Render StudioAgentPane and exercise category pills, Tab cycling, prefix insertion, header polish, and clickable chips
    const queue = createManualAsyncQueue<FollowFrame>();
    const studioSessionId = SessionId('vt-studio-cat-1');
    const longSessionTitle = '超级无敌长标题的沉没星城 AI 创作对话会话用于验证单行截断不溢出';
    const rpc = createTavernRpcClient({
      async call(_channel, endpoint) {
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { media: [...mediaAssets] } };
        }
        if (endpoint === 'imageGen/getConfig') {
          return { ok: true, value: imageGenConfig };
        }
        if (endpoint === 'studio/createSession') {
          return { ok: true, value: { sessionId: studioSessionId, title: longSessionTitle } };
        }
        if (endpoint === 'studio/setWorkspaceContext') {
          return { ok: true, value: { updated: true } };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });
    const remote: StudioAgentRemoteFace = {
      session: {
        list: async () => ({
          ok: true,
          value: {
            items: [
              makeMockSummary(studioSessionId, {
                title: longSessionTitle,
                virtualismStudioSession: {
                  schemaVersion: 1,
                  activeProjectId: rootProject.id,
                  createdAtMs: 5000,
                },
              }),
            ],
            hasMore: false,
          },
        }),
        follow: () => queue.iterable as unknown as FollowStream,
        prompt: async () =>
          ({ ok: true, value: { accepted: true } }) as unknown as Awaited<
            ReturnType<ClientRemote['session']['prompt']>
          >,
        cancel: async () =>
          ({ ok: true, value: { cancelled: true } }) as unknown as Awaited<
            ReturnType<ClientRemote['session']['cancel']>
          >,
      },
      models: {
        catalog: async () => ({
          ok: true,
          value: {
            default: { provider: 'deepseek', model: 'deepseek-chat' },
            routableProviders: ['deepseek'],
            groups: [
              {
                id: 'deepseek',
                name: 'DeepSeek',
                models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat Long Model Name' }],
              },
            ],
            failures: [],
          },
        }),
      },
    };

    const controller = createStudioAgentStore({
      rpc,
      remote,
      initialSessionId: studioSessionId,
      initialWorkspaceFocus: { activeProjectId: rootProject.id, focusedLayerId: localLayer.id },
    });
    const navigatedMentions: ParsedStudioElementMention[] = [];

    try {
      await controller.bootstrap();
      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioAgentPane
            controller={controller}
            catalog={catalog}
            workspaceTree={sampleWorkspaceTree}
            activeFolded={folded}
            activeRootDraft={activeRootDraft}
            focusedLayer={localLayer}
            layerTitles={layerTitles}
            onFocusLayer={vi.fn()}
            onPreviewFrontend={vi.fn()}
            onNavigateToMention={(mention) => navigatedMentions.push(mention)}
            onClose={vi.fn()}
          />
        </LocalizationProvider>,
      );

      // Verify header selects have single-line truncation classes & hover title + spacious focus badges
      const sessionTrigger = view.container.querySelector(
        '[data-studio-agent-session-select="true"]',
      );
      const modelTrigger = view.container.querySelector('[data-studio-agent-model-select="true"]');
      expect(sessionTrigger?.getAttribute('title')).toBe(longSessionTitle);
      expect(sessionTrigger?.className).toContain('min-w-0');
      expect(modelTrigger?.getAttribute('title')).toBe('DeepSeek Chat Long Model Name');
      const focusChipBadges = view.container.querySelectorAll(
        '[data-studio-agent-focus-chip="true"] > span',
      );
      expect(focusChipBadges.length).toBe(2);
      expect(focusChipBadges[0]?.className).toContain('py-0.5');
      expect(focusChipBadges[0]?.className).not.toContain('py-0 ');

      // Open `@` popover and verify all 7 category pills + 'all' pill render
      const input = view.container.querySelector(
        '[data-studio-agent-input="true"]',
      ) as HTMLTextAreaElement;
      fireEvent.change(input, { target: { value: '@', selectionStart: 1 } });

      const popover = await waitFor(() => {
        const el = view.container.querySelector('[data-studio-mention-popover="true"]');
        expect(el).not.toBeNull();
        return el as HTMLElement;
      });
      const catBar = popover.querySelector('[data-studio-mention-categories="true"]');
      expect(catBar).not.toBeNull();
      expect(catBar?.querySelector('[data-studio-mention-category-tab="all"]')).not.toBeNull();
      for (const cat of STUDIO_MENTION_CATEGORY_ORDER) {
        expect(catBar?.querySelector(`[data-studio-mention-category-tab="${cat}"]`)).not.toBeNull();
      }

      // Click `state` category tab -> only state/table section visible, select `@state:pc.hp ` via Enter
      const stateTab = catBar?.querySelector(
        '[data-studio-mention-category-tab="state"]',
      ) as HTMLElement;
      fireEvent.click(stateTab);
      expect(popover.querySelector('[data-studio-mention-section="state"]')).not.toBeNull();
      expect(popover.querySelector('[data-studio-mention-section="sections"]')).toBeNull();
      expect(popover.querySelector('[data-studio-mention-item="state:pc.hp"]')).not.toBeNull();
      expect(popover.querySelector('[data-studio-mention-item="table:loot_table"]')).not.toBeNull();

      // Press Tab from `state` -> cycles to `scripts` category tab (`@ui:` & `@script:`)
      fireEvent.keyDown(input, { key: 'Tab' });
      await waitFor(() => {
        expect(popover.querySelector('[data-studio-mention-section="scripts"]')).not.toBeNull();
        expect(
          popover.querySelector('[data-studio-mention-item="ui:proj-citadel"]'),
        ).not.toBeNull();
      });

      // Press Enter to insert `@ui:proj-citadel `
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(() => {
        expect(input.value).toBe('@ui:proj-citadel ');
      });

      // Type `@actor:` prefix -> inserts `@actor:elena ` via Enter
      const actorTyped = `${input.value}@actor:`;
      fireEvent.change(input, { target: { value: actorTyped, selectionStart: actorTyped.length } });
      await waitFor(() => {
        const elenaOpt = view.container.querySelector('[data-studio-mention-item="actor:elena"]');
        expect(elenaOpt).not.toBeNull();
        expect(elenaOpt?.querySelector('img')?.getAttribute('src')).toBe(
          `/api/virtualism/cas?sha256=${avatarSha}`,
        );
      });
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(() => {
        expect(input.value).toBe('@ui:proj-citadel @actor:elena ');
      });

      // Type `@state:pc.hp` prefix -> inserts `@state:pc.hp ` via Enter
      const stateTyped = `${input.value}@state:pc.hp`;
      fireEvent.change(input, { target: { value: stateTyped, selectionStart: stateTyped.length } });
      await waitFor(() => {
        expect(
          view.container.querySelector('[data-studio-mention-item="state:pc.hp"]'),
        ).not.toBeNull();
      });
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(() => {
        expect(input.value).toBe('@ui:proj-citadel @actor:elena @state:pc.hp ');
      });

      // Type `@section:rules:` -> inserts `@section:rules:dm-core ` via Enter
      const secTyped = `${input.value}@section:rules:`;
      fireEvent.change(input, { target: { value: secTyped, selectionStart: secTyped.length } });
      await waitFor(() => {
        expect(
          view.container.querySelector('[data-studio-mention-item="section:rules:dm-core"]'),
        ).not.toBeNull();
      });
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(() => {
        expect(input.value).toBe(
          '@ui:proj-citadel @actor:elena @state:pc.hp @section:rules:dm-core ',
        );
      });

      // Type `@project:` -> inserts `@project:proj-citadel ` via Enter
      const projTyped = `${input.value}@project:`;
      fireEvent.change(input, { target: { value: projTyped, selectionStart: projTyped.length } });
      await waitFor(() => {
        expect(
          view.container.querySelector('[data-studio-mention-item="project:proj-citadel"]'),
        ).not.toBeNull();
      });
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(() => {
        expect(input.value).toBe(
          '@ui:proj-citadel @actor:elena @state:pc.hp @section:rules:dm-core @project:proj-citadel ',
        );
      });

      // Type `@image-model:` -> inserts `@image-model:google-gemini ` via Enter
      const imgModelTyped = `${input.value}@image-model:`;
      fireEvent.change(input, {
        target: { value: imgModelTyped, selectionStart: imgModelTyped.length },
      });
      await waitFor(() => {
        expect(
          view.container.querySelector('[data-studio-mention-item="image-model:google-gemini"]'),
        ).not.toBeNull();
      });
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(() => {
        expect(input.value).toBe(
          '@ui:proj-citadel @actor:elena @state:pc.hp @section:rules:dm-core @project:proj-citadel @image-model:google-gemini ',
        );
      });

      // 3. Emit a user turn referencing all 12 mention kinds and verify semantic clickable chips!
      const allElevenPrompt = [
        '请协同调整',
        '@section:rules:dm-core',
        '@trigger:lore:amber-shard',
        '@state:pc.hp',
        '@table:loot_table',
        '@script:combat_roll',
        '@ui:proj-citadel',
        '@actor:elena',
        '@opening:opening-harbor',
        '@project:proj-citadel',
        '@layer:local-harbor-lore',
        `@cas:${mapSha}`,
        '@image-model:google-gemini',
      ].join(' ');

      queue.push({
        type: 'event',
        event: { type: 'turn/start', data: { turn: 1 } },
      } as unknown as FollowFrame);
      queue.push({
        type: 'event',
        event: {
          type: 'user/message',
          data: {
            source: { kind: 'user' },
            content: [{ type: 'text', text: allElevenPrompt }],
          },
        },
      } as unknown as FollowFrame);
      queue.push({
        type: 'event',
        event: { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
      } as unknown as FollowFrame);

      const expectedChips: ReadonlyArray<{
        readonly canonical: string;
        readonly labelFragment: string;
        readonly clickable: boolean;
      }> = [
        {
          canonical: '@section:rules:dm-core',
          labelFragment: '提示词 · 地下城主核心守则',
          clickable: true,
        },
        {
          canonical: '@trigger:lore:amber-shard',
          labelFragment: '触发词 · lore:amber-shard',
          clickable: true,
        },
        { canonical: '@state:pc.hp', labelFragment: '状态 · pc.hp', clickable: true },
        { canonical: '@table:loot_table', labelFragment: '数据表 · loot_table', clickable: true },
        { canonical: '@script:combat_roll', labelFragment: '脚本 · combat_roll', clickable: true },
        { canonical: '@ui:proj-citadel', labelFragment: '前端 · 星城全屏舞台', clickable: true },
        { canonical: '@actor:elena', labelFragment: '角色 · 艾琳娜', clickable: true },
        { canonical: '@opening:opening-harbor', labelFragment: '开场 · 雨夜归港', clickable: true },
        { canonical: '@project:proj-citadel', labelFragment: '项目 · 沉没星城', clickable: true },
        {
          canonical: '@layer:local-harbor-lore',
          labelFragment: '图层 · 港口风物层',
          clickable: true,
        },
        { canonical: `@cas:${mapSha}`, labelFragment: '媒体 · 星城海图', clickable: false },
        {
          canonical: '@image-model:google-gemini',
          labelFragment: '生图模型 · Google Gemini Image',
          clickable: true,
        },
      ];

      await waitFor(() => {
        expect(
          view.container.querySelector('[data-studio-mention-chip="@section:rules:dm-core"]'),
        ).not.toBeNull();
      });

      for (const spec of expectedChips) {
        const chip = view.container.querySelector(
          `[data-studio-mention-chip="${spec.canonical}"]`,
        ) as HTMLElement | null;
        expect(chip, `Missing chip for ${spec.canonical}`).not.toBeNull();
        expect(chip?.textContent).toContain(spec.labelFragment);
        if (spec.clickable) {
          expect(chip?.tagName.toLowerCase()).toBe('button');
          if (chip !== null) {
            fireEvent.click(chip);
          }
        } else {
          expect(chip?.tagName.toLowerCase()).toBe('span');
        }
      }

      // Actor chip renders circular CAS avatar and CAS chip renders image thumbnail
      const actorChip = view.container.querySelector('[data-studio-mention-chip="@actor:elena"]');
      expect(actorChip?.querySelector('img')?.getAttribute('src')).toBe(
        `/api/virtualism/cas?sha256=${avatarSha}`,
      );
      const casChip = view.container.querySelector(`[data-studio-mention-chip="@cas:${mapSha}"]`);
      expect(casChip?.querySelector('img')?.getAttribute('src')).toBe(
        `/api/virtualism/cas?sha256=${mapSha}`,
      );

      // Every clickable chip fired `onNavigateToMention` with the exact parsed mention
      expect(navigatedMentions.map((m) => m.canonical)).toEqual(
        expectedChips.filter((c) => c.clickable).map((c) => c.canonical),
      );

      view.unmount();
    } finally {
      queue.close();
      controller.dispose();
      disposeI18n();
      i18nCtrl.dispose();
    }
  });

  it('renders icon-only composer buttons & in-composer model selector, and preserves multi-session history across + New Conversation drafts', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeI18n = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'zh-CN': studioAgentZhCn, 'en-US': studioAgentEnUs },
    });

    const projLayer = makeLayer('proj-obsidian-harbor', '黑曜港湾', { kind: 'vrecipe' });
    const catalog = [projLayer];

    const session1Id = SessionId('vt-studio-multi-aaaa');
    const session2Id = SessionId('vt-studio-multi-bbbb');
    const createdSessionIds = [session1Id, session2Id];
    let createSessionCount = 0;

    // Simulate a realistic host whose session.list() initially returns untitled sessions
    // until DSH's session-title service writes a title.
    const serverSessions: SessionSummary[] = [];
    const sessionQueues = new Map<
      SessionId,
      ReturnType<typeof createManualAsyncQueue<FollowFrame>>
    >();
    const sentPrompts: Array<{ readonly sessionId: SessionId; readonly text: string }> = [];

    const ensureQueue = (sid: SessionId) => {
      let q = sessionQueues.get(sid);
      if (q === undefined) {
        q = createManualAsyncQueue<FollowFrame>();
        sessionQueues.set(sid, q);
      }
      return q;
    };

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint) {
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { media: [] } };
        }
        if (endpoint === 'studio/createSession') {
          const nextId = createdSessionIds[createSessionCount];
          createSessionCount += 1;
          if (nextId === undefined) {
            return {
              ok: false,
              error: { code: 'LIMIT', message: 'No more mock sessions', details: {} },
            };
          }
          serverSessions.unshift(
            makeMockSummary(nextId, {
              title: null,
              virtualismStudioSession: {
                schemaVersion: 1,
                activeProjectId: projLayer.id,
                createdAtMs: 1000 + createSessionCount * 1000,
              },
            }),
          );
          return {
            ok: true,
            value: { sessionId: nextId, title: 'Studio: 黑曜港湾' },
          };
        }
        if (endpoint === 'studio/setWorkspaceContext') {
          return { ok: true, value: { updated: true } };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const remote: StudioAgentRemoteFace = {
      session: {
        list: async () => ({
          ok: true,
          value: { items: [...serverSessions], hasMore: false },
        }),
        follow: (req) => {
          const sid = req.address.kind === 'session' ? req.address.sessionId : session1Id;
          return ensureQueue(sid).iterable as unknown as FollowStream;
        },
        prompt: async (req) => {
          const text = req.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
          sentPrompts.push({ sessionId: req.sessionId, text });
          return { ok: true, value: { accepted: true } } as unknown as Awaited<
            ReturnType<ClientRemote['session']['prompt']>
          >;
        },
        cancel: async () =>
          ({ ok: true, value: { cancelled: true } }) as unknown as Awaited<
            ReturnType<ClientRemote['session']['cancel']>
          >,
        selectModel: async () =>
          ({ ok: true, value: { selected: true } }) as unknown as Awaited<
            ReturnType<ClientRemote['session']['selectModel']>
          >,
      },
      models: {
        catalog: async () => ({
          ok: true,
          value: {
            default: { provider: 'deepseek', model: 'deepseek-chat' },
            routableProviders: ['deepseek'],
            groups: [
              {
                id: 'deepseek',
                name: 'DeepSeek',
                models: [
                  { id: 'deepseek-chat', name: 'DeepSeek Chat' },
                  { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner' },
                ],
              },
            ],
            failures: [],
          },
        }),
      },
    };

    const controller = createStudioAgentStore({
      rpc,
      remote,
      initialWorkspaceFocus: { activeProjectId: projLayer.id, focusedLayerId: projLayer.id },
    });

    try {
      await controller.bootstrap();
      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioAgentPane
            controller={controller}
            catalog={catalog}
            onFocusLayer={vi.fn()}
            onPreviewFrontend={vi.fn()}
            onClose={vi.fn()}
          />
        </LocalizationProvider>,
      );

      // 1. Composer layout: icon-only mention / upload / send buttons + in-composer model selector
      const composer = view.container.querySelector('[data-studio-agent-composer="true"]');
      expect(composer).not.toBeNull();
      const mentionBtn = composer?.querySelector('[data-studio-mention-btn="true"]');
      const uploadBtn = composer?.querySelector('[data-studio-upload-media-btn="true"]');
      const sendBtn = composer?.querySelector('[data-studio-agent-send="true"]');
      const modelSelect = composer?.querySelector('[data-studio-agent-model-select="true"]');
      expect(mentionBtn).not.toBeNull();
      expect(uploadBtn).not.toBeNull();
      expect(sendBtn).not.toBeNull();
      expect(modelSelect).not.toBeNull();

      // Buttons must be icon-only (no text labels, no duplicate "@ @" text) with accessible labels & tooltips
      expect(mentionBtn?.textContent?.trim()).toBe('');
      expect(mentionBtn?.querySelector('svg')).not.toBeNull();
      expect(mentionBtn?.getAttribute('aria-label')).toBeTruthy();
      expect(mentionBtn?.getAttribute('title')).toBeTruthy();

      expect(uploadBtn?.textContent?.trim()).toBe('');
      expect(uploadBtn?.querySelector('svg')).not.toBeNull();
      expect(uploadBtn?.getAttribute('aria-label')).toBeTruthy();
      expect(uploadBtn?.getAttribute('title')).toBeTruthy();

      expect(sendBtn?.textContent?.trim()).toBe('');
      expect(sendBtn?.querySelector('svg')).not.toBeNull();
      expect(sendBtn?.getAttribute('aria-label')).toBeTruthy();
      expect(sendBtn?.getAttribute('title')).toBeTruthy();

      // Model selector lives ONLY inside the composer, not in the top header
      expect(
        view.container.querySelectorAll('[data-studio-agent-model-select="true"]'),
      ).toHaveLength(1);

      // Initially on a fresh empty draft -> `+` button is disabled
      const newSessionBtn = view.container.querySelector(
        '[data-studio-agent-new-session="true"]',
      ) as HTMLButtonElement;
      expect(newSessionBtn.disabled).toBe(true);

      // 2. Send first prompt in Session 1 -> lazily creates Session 1 with prompt-derived title
      const input = composer?.querySelector(
        '[data-studio-agent-input="true"]',
      ) as HTMLTextAreaElement;
      fireEvent.change(input, {
        target: { value: '帮我设计黑曜港湾的酒馆交易系统', selectionStart: 15 },
      });
      if (sendBtn instanceof HTMLElement) {
        fireEvent.click(sendBtn);
      }

      await waitFor(() => {
        expect(createSessionCount).toBe(1);
        expect(controller.getSnapshot().activeSessionId).toBe(session1Id);
        expect(controller.getSnapshot().sessionTitles[session1Id]).toBe(
          '帮我设计黑曜港湾的酒馆交易系统',
        );
      });

      // Emit Session 1 user message + live session/title upgrade + turn/end
      const q1 = ensureQueue(session1Id);
      q1.push({
        type: 'event',
        event: { type: 'turn/start', data: { turn: 1 } },
      } as unknown as FollowFrame);

      // While streaming, Send switches to an icon-only Stop button inside the composer
      await waitFor(() => {
        const cancelBtn = composer?.querySelector('[data-studio-agent-cancel="true"]');
        expect(cancelBtn).not.toBeNull();
        expect(cancelBtn?.textContent?.trim()).toBe('');
        expect(cancelBtn?.querySelector('svg')).not.toBeNull();
        expect(cancelBtn?.getAttribute('aria-label')).toBeTruthy();
        expect(cancelBtn?.getAttribute('title')).toBeTruthy();
      });

      q1.push({
        type: 'event',
        event: {
          type: 'user/message',
          data: {
            source: { kind: 'user' },
            content: [{ type: 'text', text: '帮我设计黑曜港湾的酒馆交易系统' }],
          },
        },
      } as unknown as FollowFrame);
      q1.push({
        type: 'event',
        event: {
          type: 'session/title',
          data: { title: '黑曜港湾酒馆交易系统', messageSeqs: [1], source: { kind: 'fallback' } },
        },
      } as unknown as FollowFrame);
      q1.push({
        type: 'event',
        event: {
          type: 'assistant/message',
          data: {
            turn: 1,
            step: 1,
            message: { content: [{ type: 'text', text: '已为你规划酒馆交易系统。' }] },
          },
        },
      } as unknown as FollowFrame);
      q1.push({
        type: 'event',
        event: { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
      } as unknown as FollowFrame);

      await waitFor(() => {
        const trigger = view.container.querySelector('[data-studio-agent-session-select="true"]');
        expect(trigger?.getAttribute('title')).toBe('黑曜港湾酒馆交易系统');
        expect(newSessionBtn.disabled).toBe(false);
      });

      // 3. Click `+` -> enters clean `新对话` draft WITHOUT calling createSession and WITHOUT losing Session 1!
      fireEvent.click(newSessionBtn);

      await waitFor(() => {
        const snap = controller.getSnapshot();
        expect(snap.activeSessionId).toBeUndefined();
        expect(snap.turns).toHaveLength(0);
        expect(snap.sessions.map((s) => s.sessionId)).toEqual([session1Id]);
        const trigger = view.container.querySelector('[data-studio-agent-session-select="true"]');
        expect(trigger?.getAttribute('title')).toBe('新对话');
      });
      expect(createSessionCount).toBe(1);
      expect(newSessionBtn.disabled).toBe(true);

      // 4. Switch back to Session 1 -> Session 1 is preserved and restorable
      controller.selectSession(session1Id);
      await waitFor(() => {
        expect(controller.getSnapshot().activeSessionId).toBe(session1Id);
        const trigger = view.container.querySelector('[data-studio-agent-session-select="true"]');
        expect(trigger?.getAttribute('title')).toBe('黑曜港湾酒馆交易系统');
      });

      // 5. Click `+` again and send a prompt in Session 2 -> BOTH Session 1 and Session 2 coexist with distinct titles!
      fireEvent.click(newSessionBtn);
      await waitFor(() => {
        expect(controller.getSnapshot().activeSessionId).toBeUndefined();
      });

      fireEvent.change(input, {
        target: { value: '添加一个暴风雪天气沙箱检定脚本', selectionStart: 15 },
      });
      const currentSendBtn = composer?.querySelector('[data-studio-agent-send="true"]');
      if (currentSendBtn instanceof HTMLElement) {
        fireEvent.click(currentSendBtn);
      }

      await waitFor(() => {
        const snap = controller.getSnapshot();
        expect(createSessionCount).toBe(2);
        expect(snap.activeSessionId).toBe(session2Id);
        expect(snap.sessions.map((s) => s.sessionId)).toEqual([session2Id, session1Id]);
        expect(snap.sessionTitles[session1Id]).toBe('黑曜港湾酒馆交易系统');
        expect(snap.sessionTitles[session2Id]).toBe('添加一个暴风雪天气沙箱检定脚本');
        const trigger = view.container.querySelector('[data-studio-agent-session-select="true"]');
        expect(trigger?.getAttribute('title')).toBe('添加一个暴风雪天气沙箱检定脚本');
      });
      expect(sentPrompts.map((p) => p.sessionId)).toEqual([session1Id, session2Id]);

      // 6. Legacy sessions sharing identical titles are cleanly disambiguated with their 4-char ID suffix
      const legacyA = SessionId('vt-studio-legacy-1111');
      const legacyB = SessionId('vt-studio-legacy-2222');
      serverSessions.push(
        makeMockSummary(legacyA, {
          title: 'Studio: 黑曜港湾',
          virtualismStudioSession: {
            schemaVersion: 1,
            activeProjectId: projLayer.id,
            createdAtMs: 500,
          },
        }),
        makeMockSummary(legacyB, {
          title: 'Studio: 黑曜港湾',
          virtualismStudioSession: {
            schemaVersion: 1,
            activeProjectId: projLayer.id,
            createdAtMs: 400,
          },
        }),
      );
      await controller.refreshSessions();
      controller.selectSession(legacyA);
      await waitFor(() => {
        const trigger = view.container.querySelector('[data-studio-agent-session-select="true"]');
        expect(trigger?.getAttribute('title')).toBe('Studio: 黑曜港湾 (1111)');
      });
      controller.selectSession(legacyB);
      await waitFor(() => {
        const trigger = view.container.querySelector('[data-studio-agent-session-select="true"]');
        expect(trigger?.getAttribute('title')).toBe('Studio: 黑曜港湾 (2222)');
      });

      view.unmount();
    } finally {
      for (const q of sessionQueues.values()) {
        q.close();
      }
      controller.dispose();
      disposeI18n();
      i18nCtrl.dispose();
    }
  });

  it('tracks sidebar mode from studio_design_frontend tool results and @sidebar mention filtering', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeI18n = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'zh-CN': studioAgentZhCn, 'en-US': studioAgentEnUs },
    });

    const projId = parseLayerId('proj-phone-split');
    const studioSessionId = SessionId('vt-studio-sidebar-mode');
    const sidebarLayer = makeLayer('proj-phone-split', 'Phone Companion World', {
      kind: 'vrecipe',
      sandboxUi: {
        title: 'Phone Sidebar',
        mode: 'sidebar',
        html: '<aside>Phone UI</aside>',
      },
    });

    const mentionMatches = buildAssetMentionCandidates(
      { catalog: [sidebarLayer], mediaAssets: [], activeRootDraft: sidebarLayer },
      'sidebar:phone',
    );
    expect(mentionMatches).toHaveLength(1);
    expect(mentionMatches[0]?.kind).toBe('ui');
    if (mentionMatches[0]?.kind === 'ui') {
      expect(mentionMatches[0].mode).toBe('sidebar');
    }

    const queue = createManualAsyncQueue<FollowFrame>();
    const rpc = createTavernRpcClient({
      call: async () => ({
        ok: false,
        error: { code: 'UNUSED', message: 'unused', details: {} },
      }),
    });
    const remote: StudioAgentRemoteFace = {
      session: {
        list: async () => ({
          ok: true,
          value: {
            items: [
              makeMockSummary(studioSessionId, {
                title: 'Sidebar Design Run',
                virtualismStudioSession: {
                  schemaVersion: 1,
                  activeProjectId: projId,
                  createdAtMs: 1000,
                },
              }),
            ],
            hasMore: false,
          },
        }),
        follow: () => queue.iterable as FollowStream,
        prompt: async () => ({ ok: true, value: { accepted: true } }),
        cancel: async () => ({ ok: true, value: { accepted: true } }),
      },
      models: {
        catalog: async () => ({
          ok: true,
          value: {
            default: { provider: 'deepseek', model: 'deepseek-chat' },
            routableProviders: ['deepseek'],
            groups: [],
            failures: [],
          },
        }),
      },
    };

    const controller = createStudioAgentStore({
      rpc,
      remote,
      initialSessionId: studioSessionId,
      initialWorkspaceFocus: { activeProjectId: projId, focusedLayerId: projId },
    });

    try {
      queue.push({
        type: 'snapshot',
        records: [
          { event: { type: 'turn/start', data: { turn: 1 } } },
          {
            event: {
              type: 'tool/call',
              data: {
                turn: 1,
                step: 1,
                callId: 'ui-sidebar-1',
                name: 'studio_design_frontend',
                arguments: JSON.stringify({ layerId: projId, mode: 'sidebar' }),
              },
            },
          },
          {
            event: {
              type: 'tool/result',
              data: {
                turn: 1,
                step: 1,
                message: {
                  source: { callId: 'ui-sidebar-1' },
                  content: [
                    {
                      type: 'text',
                      text: JSON.stringify({
                        ok: true,
                        layerId: projId,
                        mode: 'sidebar',
                        mutatedLayers: [sidebarLayer],
                      }),
                    },
                  ],
                },
              },
            },
          },
          { event: { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } } },
        ],
      } as unknown as FollowFrame);

      await controller.bootstrap();

      await waitFor(() => {
        const snap = controller.getSnapshot();
        expect(
          snap.turns[0]?.toolCalls.find((c) => c.callId === 'ui-sidebar-1')?.designedFrontendMode,
        ).toBe('sidebar');
      });

      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioAgentPane
            controller={controller}
            catalog={[sidebarLayer]}
            activeRootDraft={sidebarLayer}
            onFocusLayer={() => undefined}
            onPreviewFrontend={() => undefined}
            onClose={() => undefined}
          />
        </LocalizationProvider>,
      );

      await waitFor(() => {
        const card = view.container.querySelector(
          '[data-studio-tool-card="studio_design_frontend"]',
        );
        expect(card?.textContent).toContain('Sidebar Split');
      });

      view.unmount();
    } finally {
      queue.close();
      controller.dispose();
      disposeI18n();
      i18nCtrl.dispose();
    }
  });

  it('supports quick full-stage design starter chip and pendingComposerInject draft population', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeI18n = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'zh-CN': studioAgentZhCn, 'en-US': studioAgentEnUs },
    });

    const projId = parseLayerId('proj-quick-stage');
    const projectWithUi = makeLayer('proj-quick-stage', 'Quick Stage World', {
      sandboxUi: {
        mode: 'sidebar',
        title: 'Old Sidebar',
        html: '<aside>Phone</aside>',
      },
    });
    const folded = foldLayerStack([projectWithUi]);

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint) {
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { media: [] } };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });
    const remote: StudioAgentRemoteFace = {
      session: {
        list: async () => ({ ok: true, value: { items: [], hasMore: false } }),
      },
    };

    const controller = createStudioAgentStore({
      rpc,
      remote,
      initialWorkspaceFocus: { activeProjectId: projId, focusedLayerId: projId },
    });

    try {
      const { container, rerender } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioAgentPane
            controller={controller}
            catalog={[projectWithUi]}
            activeFolded={folded}
            activeRootDraft={projectWithUi}
            focusedLayer={projectWithUi}
            onFocusLayer={() => undefined}
            onPreviewFrontend={() => undefined}
            onClose={() => undefined}
          />
        </LocalizationProvider>,
      );

      // Empty state renders zero-prefill read-only conversational onboarding guide (no starter buttons)
      expect(container.querySelector('[data-copilot-quick-full-stage]')).toBeNull();
      expect(container.querySelector('[data-studio-starter-prompt]')).toBeNull();
      const guide = container.querySelector('[data-studio-onboarding-guide="true"]');
      expect(guide).not.toBeNull();
      const cueIds = Array.from(guide?.querySelectorAll('[data-studio-onboarding-cue]') ?? []).map(
        (el) => el.getAttribute('data-studio-onboarding-cue'),
      );
      expect(cueIds).toEqual(['world', 'opening', 'mechanics', 'ui']);
      expect(guide?.querySelector('button')).toBeNull();
      expect(guide?.textContent ?? '').not.toContain('mode: "stage"');
      expect(guide?.textContent ?? '').not.toContain('snap.turns');
      expect(guide?.textContent ?? '').not.toContain('ctx.dice.roll');

      const textarea = container.querySelector(
        '[data-studio-agent-input="true"]',
      ) as HTMLTextAreaElement;
      expect(textarea.value).toBe('');

      // focusNonce focuses the empty composer cleanly without inserting any prefill text
      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioAgentPane
            controller={controller}
            catalog={[projectWithUi]}
            activeFolded={folded}
            activeRootDraft={projectWithUi}
            focusedLayer={projectWithUi}
            focusNonce={1}
            onFocusLayer={() => undefined}
            onPreviewFrontend={() => undefined}
            onClose={() => undefined}
          />
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(document.activeElement).toBe(textarea);
      });
      expect(textarea.value).toBe('');

      // pendingComposerInject updates composer programmatically whenever nonce increments
      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioAgentPane
            controller={controller}
            catalog={[projectWithUi]}
            activeFolded={folded}
            activeRootDraft={projectWithUi}
            focusedLayer={projectWithUi}
            pendingComposerInject={{
              nonce: 1,
              text: `Custom injected prompt for @project:${projId}`,
            }}
            onFocusLayer={() => undefined}
            onPreviewFrontend={() => undefined}
            onClose={() => undefined}
          />
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(textarea.value).toBe(`Custom injected prompt for @project:${projId}`);
      });

      // append-mention mode preserves pre-existing draft text, inserts spaced mention tokens, and deduplicates repeats
      expect(appendMentionTokenToComposer('', '@section:intro')).toBe('@section:intro ');
      expect(appendMentionTokenToComposer('帮我优化', '@section:intro')).toBe(
        '帮我优化 @section:intro ',
      );
      expect(appendMentionTokenToComposer('帮我优化 ', '@section:intro')).toBe(
        '帮我优化 @section:intro ',
      );
      expect(appendMentionTokenToComposer('帮我优化 @section:intro', '@section:intro')).toBe(
        '帮我优化 @section:intro ',
      );
      expect(appendMentionTokenToComposer('帮我优化 @section:intro 语气', '@section:intro')).toBe(
        '帮我优化 @section:intro 语气',
      );
      expect(appendMentionTokenToComposer('帮我优化 @section:intro2', '@section:intro')).toBe(
        '帮我优化 @section:intro2 @section:intro ',
      );

      fireEvent.change(textarea, { target: { value: '请帮我调整画风' } });

      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioAgentPane
            controller={controller}
            catalog={[projectWithUi]}
            activeFolded={folded}
            activeRootDraft={projectWithUi}
            focusedLayer={projectWithUi}
            pendingComposerInject={{
              nonce: 2,
              text: `@ui:${projId}`,
              mode: 'append-mention',
            }}
            onFocusLayer={() => undefined}
            onPreviewFrontend={() => undefined}
            onClose={() => undefined}
          />
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(textarea.value).toBe(`请帮我调整画风 @ui:${projId} `);
      });

      // Re-injecting the same mention token does not duplicate it
      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioAgentPane
            controller={controller}
            catalog={[projectWithUi]}
            activeFolded={folded}
            activeRootDraft={projectWithUi}
            focusedLayer={projectWithUi}
            pendingComposerInject={{
              nonce: 3,
              text: `@ui:${projId}`,
              mode: 'append-mention',
            }}
            onFocusLayer={() => undefined}
            onPreviewFrontend={() => undefined}
            onClose={() => undefined}
          />
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(textarea.value).toBe(`请帮我调整画风 @ui:${projId} `);
      });

      // Injecting a second distinct token appends cleanly after the first
      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioAgentPane
            controller={controller}
            catalog={[projectWithUi]}
            activeFolded={folded}
            activeRootDraft={projectWithUi}
            focusedLayer={projectWithUi}
            pendingComposerInject={{
              nonce: 4,
              text: '@image-model:google-gemini',
              mode: 'append-mention',
            }}
            onFocusLayer={() => undefined}
            onPreviewFrontend={() => undefined}
            onClose={() => undefined}
          />
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(textarea.value).toBe(`请帮我调整画风 @ui:${projId} @image-model:google-gemini `);
      });
    } finally {
      controller.dispose();
      disposeI18n();
      i18nCtrl.dispose();
    }
  });

  it('emits optimistic pending prompt and creating-session/submitting/waiting-model liveActivity immediately before RPCs resolve and recovers draft on error', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeI18n = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'zh-CN': studioAgentZhCn, 'en-US': studioAgentEnUs },
    });

    const projId = parseLayerId('proj-optimistic');
    const projLayer = makeLayer('proj-optimistic', '晨曦工坊');
    const sessionId = SessionId('vt-studio-opt-1');
    const queue = createManualAsyncQueue<FollowFrame>();

    let resolveCreateSession!: () => void;
    const createSessionGate = new Promise<void>((resolve) => {
      resolveCreateSession = resolve;
    });
    let resolvePrompt!: (outcome: { ok: true } | { ok: false }) => void;
    let promptGate = new Promise<{ ok: true } | { ok: false }>((resolve) => {
      resolvePrompt = resolve;
    });

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint) {
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { media: [] } };
        }
        if (endpoint === 'studio/createSession') {
          await createSessionGate;
          return { ok: true, value: { sessionId, title: 'Studio: 晨曦工坊' } };
        }
        if (endpoint === 'studio/setWorkspaceContext') {
          return { ok: true, value: { updated: true } };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const remote: StudioAgentRemoteFace = {
      session: {
        list: async () => ({ ok: true, value: { items: [], hasMore: false } }),
        follow: () => queue.iterable as unknown as FollowStream,
        prompt: async () => {
          const outcome = await promptGate;
          if (!outcome.ok) {
            return {
              ok: false,
              error: { code: 'UPSTREAM_TIMEOUT', message: 'Gateway timeout' },
            } as unknown as Awaited<ReturnType<ClientRemote['session']['prompt']>>;
          }
          return { ok: true, value: { accepted: true } } as unknown as Awaited<
            ReturnType<ClientRemote['session']['prompt']>
          >;
        },
      },
    };

    const controller = createStudioAgentStore({
      rpc,
      remote,
      initialWorkspaceFocus: { activeProjectId: projId, focusedLayerId: projId },
    });

    try {
      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioAgentPane
            controller={controller}
            catalog={[projLayer]}
            activeRootDraft={projLayer}
            onFocusLayer={() => undefined}
            onPreviewFrontend={() => undefined}
            onClose={() => undefined}
          />
        </LocalizationProvider>,
      );

      expect(view.container.querySelector('[data-studio-agent-empty="true"]')).not.toBeNull();
      expect(view.container.querySelector('[data-studio-live-activity]')).toBeNull();

      const textarea = view.container.querySelector(
        '[data-studio-agent-input="true"]',
      ) as HTMLTextAreaElement;
      const sendBtn = view.container.querySelector(
        '[data-studio-agent-send="true"]',
      ) as HTMLButtonElement;
      const draftText = `帮我升级 @project:${projId} 的状态栏`;

      fireEvent.change(textarea, {
        target: { value: draftText, selectionStart: draftText.length },
      });
      fireEvent.click(sendBtn);

      // Immediately synchronous BEFORE studio/createSession resolves:
      const snapWhileCreating = controller.getSnapshot();
      expect(snapWhileCreating.sendingPrompt).toBe(true);
      expect(snapWhileCreating.pendingPromptText).toBe(draftText);
      expect(snapWhileCreating.liveActivity.kind).toBe('creating-session');
      expect(isStudioAgentBusy(snapWhileCreating)).toBe(true);
      expect(textarea.value).toBe('');
      expect(view.container.querySelector('[data-studio-agent-empty="true"]')).toBeNull();
      expect(view.container.querySelector('[data-studio-optimistic-user="true"]')).not.toBeNull();
      expect(
        view.container.querySelector('[data-studio-live-activity="creating-session"]')?.textContent,
      ).toContain('正在创建工坊会话');
      expect(view.container.querySelector('[data-studio-agent-busy-badge="true"]')).not.toBeNull();

      // Resolve session creation -> transitions to 'submitting', even if follow sends an empty initial snapshot
      resolveCreateSession();
      await waitFor(() => {
        expect(controller.getSnapshot().liveActivity.kind).toBe('submitting');
      });

      queue.push({ type: 'snapshot', records: [] } as unknown as FollowFrame);
      await waitFor(() => {
        expect(controller.getSnapshot().activeSessionId).toBe(sessionId);
      });
      // Empty initial snapshot MUST NOT wipe optimistic prompt or liveActivity while submitting!
      expect(controller.getSnapshot().pendingPromptText).toBe(draftText);
      expect(
        view.container.querySelector('[data-studio-live-activity="submitting"]')?.textContent,
      ).toContain('正在提交指令');

      // Resolve prompt RPC -> transitions seamlessly into 'waiting-model' (step 1) with zero dead gap
      resolvePrompt({ ok: true });
      await waitFor(() => {
        const snap = controller.getSnapshot();
        expect(snap.sendingPrompt).toBe(false);
        expect(snap.liveActivity.kind).toBe('waiting-model');
      });
      expect(
        view.container.querySelector('[data-studio-live-activity="waiting-model"]')?.textContent,
      ).toContain('AI 正在分析上下文并思考');

      // Once live user/message arrives on follow -> pendingPromptText clears without duplicate user bubbles
      queue.push({
        type: 'event',
        event: { type: 'turn/start', data: { turn: 1 } },
      } as unknown as FollowFrame);
      queue.push({
        type: 'event',
        event: {
          type: 'user/message',
          data: {
            source: { kind: 'user' },
            content: [{ type: 'text', text: draftText }],
          },
        },
      } as unknown as FollowFrame);

      await waitFor(() => {
        expect(controller.getSnapshot().pendingPromptText).toBeNull();
        expect(view.container.querySelector('[data-studio-optimistic-user="true"]')).toBeNull();
        expect(view.container.querySelector('[data-studio-turn-user="1"]')).not.toBeNull();
      });

      queue.push({
        type: 'event',
        event: { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
      } as unknown as FollowFrame);
      await waitFor(() => {
        expect(controller.getSnapshot().liveActivity.kind).toBe('idle');
      });

      // Now verify failed prompt restores draft and resets liveActivity cleanly
      promptGate = new Promise<{ ok: true } | { ok: false }>((resolve) => {
        resolvePrompt = resolve;
      });
      const retryDraft = '再补充一组暗黑主题配色';
      fireEvent.change(textarea, {
        target: { value: retryDraft, selectionStart: retryDraft.length },
      });
      const currentSendBtn = view.container.querySelector(
        '[data-studio-agent-send="true"]',
      ) as HTMLButtonElement;
      fireEvent.click(currentSendBtn);

      expect(textarea.value).toBe('');
      expect(controller.getSnapshot().liveActivity.kind).toBe('submitting');

      resolvePrompt({ ok: false });
      await waitFor(() => {
        const snap = controller.getSnapshot();
        expect(snap.sendingPrompt).toBe(false);
        expect(snap.pendingPromptText).toBeNull();
        expect(snap.liveActivity.kind).toBe('idle');
        expect(textarea.value).toBe(retryDraft);
      });

      view.unmount();
    } finally {
      queue.close();
      controller.dispose();
      disposeI18n();
      i18nCtrl.dispose();
    }
  });

  it('tracks live phases across reasoning preview, streaming tool-call-delta char counter, executing tool, step-2 waiting, reply streaming, and turn end', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeI18n = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'zh-CN': studioAgentZhCn, 'en-US': studioAgentEnUs },
    });

    const projId = parseLayerId('proj-live-ui');
    const projLayer = makeLayer('proj-live-ui', '星海剧场');
    const sessionId = SessionId('vt-studio-phases-1');
    const queue = createManualAsyncQueue<FollowFrame>();

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint) {
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { media: [] } };
        }
        if (endpoint === 'studio/setWorkspaceContext') {
          return { ok: true, value: { updated: true } };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const remote: StudioAgentRemoteFace = {
      session: {
        list: async () => ({ ok: true, value: { items: [], hasMore: false } }),
        follow: () => queue.iterable as unknown as FollowStream,
      },
    };

    const controller = createStudioAgentStore({
      rpc,
      remote,
      initialSessionId: sessionId,
      initialWorkspaceFocus: { activeProjectId: projId, focusedLayerId: projId },
    });

    try {
      await controller.bootstrap();
      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioAgentPane
            controller={controller}
            catalog={[projLayer]}
            activeRootDraft={projLayer}
            onFocusLayer={() => undefined}
            onPreviewFrontend={() => undefined}
            onClose={() => undefined}
          />
        </LocalizationProvider>,
      );

      // 1. turn/start -> waiting-model (step 1)
      queue.push({
        type: 'event',
        event: { type: 'turn/start', data: { turn: 1 } },
      } as unknown as FollowFrame);
      queue.push({
        type: 'event',
        event: {
          type: 'user/message',
          data: {
            source: { kind: 'user' },
            content: [{ type: 'text', text: '设计全屏舞台界面' }],
          },
        },
      } as unknown as FollowFrame);
      queue.push({
        type: 'assistant-stream',
        frame: { type: 'start', attemptId: 'att-1', turn: 1, step: 1 },
      } as unknown as FollowFrame);

      await waitFor(() => {
        expect(
          view.container.querySelector('[data-studio-live-activity="waiting-model"]'),
        ).not.toBeNull();
      });

      // 2. reasoning-delta -> reasoning activity + collapsed live tail preview
      queue.push({
        type: 'assistant-stream',
        frame: {
          type: 'chunk',
          attemptId: 'att-1',
          time: 1000,
          chunk: {
            type: 'reasoning-delta',
            index: 0,
            text: '第一步：分析角色状态。\n第二步：布局右侧指令面板。',
          },
        },
      } as unknown as FollowFrame);

      await waitFor(() => {
        const activityEl = view.container.querySelector('[data-studio-live-activity="reasoning"]');
        expect(activityEl).not.toBeNull();
        expect(activityEl?.textContent).toContain('AI 正在深度思考');
        const streamingBadge = view.container.querySelector('[data-ai-reasoning-streaming="true"]');
        expect(streamingBadge?.textContent).toContain('思考中…');
        const previewEl = view.container.querySelector('[data-ai-reasoning-preview="true"]');
        expect(previewEl?.textContent).toContain('第二步：布局右侧指令面板。');
      });

      // 3. tool-call-delta streaming a long partial JSON payload for studio_design_frontend
      const htmlChunk = '<div>'.repeat(240);
      queue.push({
        type: 'assistant-stream',
        frame: {
          type: 'chunk',
          attemptId: 'att-1',
          time: 1100,
          chunk: {
            type: 'tool-call-delta',
            id: 'call-ui-stream',
            name: 'studio_design_frontend',
            argumentsDelta: `{"layerId":"${projId}","mode":"stage","html":"${htmlChunk}`,
          },
        },
      } as unknown as FollowFrame);

      await waitFor(() => {
        const snap = controller.getSnapshot();
        expect(snap.liveActivity.kind).toBe('streaming-tool-args');
        if (snap.liveActivity.kind === 'streaming-tool-args') {
          expect(snap.liveActivity.targetLayerId).toBe(projId);
          expect(snap.liveActivity.streamedChars).toBeGreaterThan(1200);
        }
        const activityEl = view.container.querySelector(
          '[data-studio-live-activity="streaming-tool-args"]',
        );
        expect(activityEl?.textContent).toContain('编辑自定义界面');
        const card = view.container.querySelector(
          '[data-studio-tool-card="studio_design_frontend"]',
        );
        const charBadge = card?.querySelector('[data-studio-tool-stream-chars]');
        expect(charBadge).not.toBeNull();
        expect(charBadge?.textContent).toContain('1.2k');
        expect(card?.textContent).toContain('星海剧场');
      });

      // 4. tool/call -> executing-tool
      queue.push({
        type: 'event',
        event: {
          type: 'tool/call',
          data: {
            turn: 1,
            step: 1,
            callId: 'call-ui-stream',
            name: 'studio_design_frontend',
            arguments: JSON.stringify({ layerId: projId, mode: 'stage', html: '<main />' }),
          },
        },
      } as unknown as FollowFrame);

      await waitFor(() => {
        const activityEl = view.container.querySelector(
          '[data-studio-live-activity="executing-tool"]',
        );
        expect(activityEl?.textContent).toContain('正在执行「编辑自定义界面」');
      });

      // 5. tool/result -> waiting-model Step 2!
      queue.push({
        type: 'event',
        event: {
          type: 'tool/result',
          data: {
            turn: 1,
            step: 1,
            message: {
              source: { callId: 'call-ui-stream' },
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    ok: true,
                    layerId: projId,
                    mode: 'stage',
                    mutatedLayers: [projLayer],
                  }),
                },
              ],
            },
          },
        },
      } as unknown as FollowFrame);

      await waitFor(() => {
        const snap = controller.getSnapshot();
        expect(snap.liveActivity.kind).toBe('waiting-model');
        if (snap.liveActivity.kind === 'waiting-model') {
          expect(snap.liveActivity.step).toBe(2);
        }
        const activityEl = view.container.querySelector(
          '[data-studio-live-activity="waiting-model"]',
        );
        expect(activityEl?.textContent).toContain('第 2 步');
      });

      // 6. Step 2 text-delta -> streaming-reply
      queue.push({
        type: 'assistant-stream',
        frame: { type: 'start', attemptId: 'att-2', turn: 1, step: 2 },
      } as unknown as FollowFrame);
      queue.push({
        type: 'assistant-stream',
        frame: {
          type: 'chunk',
          attemptId: 'att-2',
          time: 2000,
          chunk: { type: 'text-delta', index: 0, text: '全屏舞台界面已经构建完成！' },
        },
      } as unknown as FollowFrame);

      await waitFor(() => {
        const activityEl = view.container.querySelector(
          '[data-studio-live-activity="streaming-reply"]',
        );
        expect(activityEl?.textContent).toContain('AI 正在输出回复');
      });

      // 7. turn/end -> idle, status card and streaming preview clear
      queue.push({
        type: 'event',
        event: { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
      } as unknown as FollowFrame);

      await waitFor(() => {
        expect(controller.getSnapshot().liveActivity.kind).toBe('idle');
        expect(view.container.querySelector('[data-studio-live-activity]')).toBeNull();
        expect(view.container.querySelector('[data-studio-agent-busy-badge="true"]')).toBeNull();
        expect(view.container.querySelector('[data-ai-reasoning-streaming="true"]')).toBeNull();
        expect(view.container.querySelector('[data-ai-reasoning-preview="true"]')).toBeNull();
      });

      view.unmount();
    } finally {
      queue.close();
      controller.dispose();
      disposeI18n();
      i18nCtrl.dispose();
    }
  });

  it('renders studio_generate_image localized label, live prompt preview, image thumbnail on completion, and triggers media refresh', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeI18n = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'zh-CN': studioAgentZhCn, 'en-US': studioAgentEnUs },
    });

    const sessionId = SessionId('vt-studio-img-1');
    const queue = createManualAsyncQueue<FollowFrame>();
    const generatedSha = parseCasSha256('d'.repeat(64));
    const generatedUri = formatCasAssetUri(generatedSha);
    let listMediaCalls = 0;

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint) {
        if (endpoint === 'assets/listMedia') {
          listMediaCalls += 1;
          return { ok: true, value: { media: [] } };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const remote: StudioAgentRemoteFace = {
      session: {
        list: async () => ({ ok: true, value: { items: [], hasMore: false } }),
        follow: () => queue.iterable as unknown as FollowStream,
      },
    };

    const controller = createStudioAgentStore({
      rpc,
      remote,
      initialSessionId: sessionId,
    });

    try {
      await controller.bootstrap();
      const initialListMediaCalls = listMediaCalls;

      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioAgentPane
            controller={controller}
            catalog={[]}
            onFocusLayer={() => undefined}
            onPreviewFrontend={() => undefined}
            onClose={() => undefined}
          />
        </LocalizationProvider>,
      );

      queue.push({
        type: 'event',
        event: { type: 'turn/start', data: { turn: 1 } },
      } as unknown as FollowFrame);
      queue.push({
        type: 'assistant-stream',
        frame: { type: 'start', attemptId: 'att-img', turn: 1, step: 1 },
      } as unknown as FollowFrame);
      queue.push({
        type: 'assistant-stream',
        frame: {
          type: 'chunk',
          attemptId: 'att-img',
          time: 1000,
          chunk: {
            type: 'tool-call-delta',
            id: 'call-img-1',
            name: 'studio_generate_image',
            argumentsDelta: '{"prompt":"月夜下的蒸汽朋克港湾酒馆外观',
          },
        },
      } as unknown as FollowFrame);

      await waitFor(() => {
        const card = view.container.querySelector(
          '[data-studio-tool-card="studio_generate_image"]',
        );
        expect(card?.textContent).toContain('生成图像素材');
        expect(card?.textContent).toContain('月夜下的蒸汽朋克港湾酒馆外观');
      });

      queue.push({
        type: 'event',
        event: {
          type: 'tool/call',
          data: {
            turn: 1,
            step: 1,
            callId: 'call-img-1',
            name: 'studio_generate_image',
            arguments: JSON.stringify({
              prompt: '月夜下的蒸汽朋克港湾酒馆外观',
              aspectRatio: '16:9',
            }),
          },
        },
      } as unknown as FollowFrame);

      await waitFor(() => {
        expect(
          view.container.querySelector('[data-studio-live-activity="executing-tool"]')?.textContent,
        ).toContain('正在调用生图模型绘制素材');
      });

      queue.push({
        type: 'event',
        event: {
          type: 'tool/result',
          data: {
            turn: 1,
            step: 1,
            message: {
              source: { callId: 'call-img-1' },
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    ok: true,
                    uri: generatedUri,
                    sha256: generatedSha,
                    mimeType: 'image/png',
                    byteLength: 4096,
                    aspectRatio: '16:9',
                    routeId: 'google-gemini',
                    model: 'gemini-2.5-flash-image',
                  }),
                },
              ],
            },
          },
        },
      } as unknown as FollowFrame);

      await waitFor(() => {
        const preview = view.container.querySelector(
          `[data-studio-tool-image-preview="${generatedUri}"]`,
        );
        expect(preview).not.toBeNull();
        const img = preview?.querySelector('img');
        expect(img?.getAttribute('src')).toContain(generatedSha);
        expect(
          preview?.querySelector('[data-studio-tool-image-model="gemini-2.5-flash-image"]'),
        ).not.toBeNull();
        expect(listMediaCalls).toBe(initialListMediaCalls + 1);
      });

      view.unmount();
    } finally {
      queue.close();
      controller.dispose();
      disposeI18n();
      i18nCtrl.dispose();
    }
  });

  it('ticks live activity elapsed clock every second during silent waiting windows', async () => {
    vi.useFakeTimers();
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeI18n = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'zh-CN': studioAgentZhCn, 'en-US': studioAgentEnUs },
    });

    const sessionId = SessionId('vt-studio-timer-1');
    const queue = createManualAsyncQueue<FollowFrame>();
    let resolvePrompt!: () => void;
    const promptPending = new Promise<void>((resolve) => {
      resolvePrompt = resolve;
    });

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint) {
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { media: [] } };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const remote: StudioAgentRemoteFace = {
      session: {
        list: async () => ({ ok: true, value: { items: [], hasMore: false } }),
        follow: () => queue.iterable as unknown as FollowStream,
        prompt: async () => {
          await promptPending;
          return { ok: true, value: { accepted: true } } as unknown as Awaited<
            ReturnType<ClientRemote['session']['prompt']>
          >;
        },
      },
    };

    const controller = createStudioAgentStore({
      rpc,
      remote,
      initialSessionId: sessionId,
    });

    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioAgentPane
            controller={controller}
            catalog={[]}
            onFocusLayer={() => undefined}
            onPreviewFrontend={() => undefined}
            onClose={() => undefined}
          />
        </LocalizationProvider>,
      );

      // Start submitting prompt while prompt RPC stays pending (silent waiting window)
      act(() => {
        void controller.sendPrompt('Analyze the entire prompt stack');
      });

      const elapsedEl = view.container.querySelector('[data-studio-activity-elapsed="true"]');
      expect(elapsedEl).not.toBeNull();
      expect(elapsedEl?.textContent).toBe('0s');

      act(() => {
        vi.advanceTimersByTime(5000);
      });
      expect(
        view.container.querySelector('[data-studio-activity-elapsed="true"]')?.textContent,
      ).toBe('5s');

      act(() => {
        vi.advanceTimersByTime(67000);
      });
      expect(
        view.container.querySelector('[data-studio-activity-elapsed="true"]')?.textContent,
      ).toBe('1m 12s');

      resolvePrompt();
      view.unmount();
    } finally {
      queue.close();
      controller.dispose();
      disposeI18n();
      i18nCtrl.dispose();
      vi.useRealTimers();
    }
  });

  it('strictly follows the active project across switches without overwriting previous session ownership, supports explicit blank drafts, and passes projectId on media uploads', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeI18n = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'zh-CN': studioAgentZhCn, 'en-US': studioAgentEnUs },
    });

    const projA = makeLayer('proj-a', '项目甲', { kind: 'vrecipe' });
    const projB = makeLayer('proj-b', '项目乙', { kind: 'vrecipe' });
    const projC = makeLayer('proj-c', '空白项目丙', { kind: 'vrecipe' });
    const sessionA = SessionId('vt-studio-proj-a-1');
    const sessionB = SessionId('vt-studio-proj-b-1');

    const shaA = parseCasSha256('a'.repeat(64));
    const shaB = parseCasSha256('b'.repeat(64));
    const shaUploadB = parseCasSha256('d'.repeat(64));
    const mediaA: MediaAssetSummary = {
      sha256: shaA,
      uri: formatCasAssetUri(shaA),
      mimeType: 'image/png',
      sizeBytes: 128,
      label: 'Alpha Banner',
      tags: [],
      createdAtMs: 1000,
      projectIds: [projA.id],
    };
    const mediaB: MediaAssetSummary = {
      sha256: shaB,
      uri: formatCasAssetUri(shaB),
      mimeType: 'image/png',
      sizeBytes: 128,
      label: 'Beta Map',
      tags: [],
      createdAtMs: 2000,
      projectIds: [projB.id],
    };
    const uploadedMediaB: MediaAssetSummary = {
      sha256: shaUploadB,
      uri: formatCasAssetUri(shaUploadB),
      mimeType: 'image/png',
      sizeBytes: 256,
      label: 'beta-prop.png',
      tags: [],
      createdAtMs: 3000,
      projectIds: [projB.id],
    };

    const setWorkspaceContextCalls: Array<Record<string, unknown>> = [];
    const uploadMediaCalls: Array<Record<string, unknown>> = [];
    const followedSessionIds: SessionId[] = [];
    const projectSessionsSnapshots: Array<Readonly<Record<string, SessionId>>> = [];

    const queueA = createManualAsyncQueue<FollowFrame>();
    const queueB = createManualAsyncQueue<FollowFrame>();
    const serverSummaries = [
      makeMockSummary(sessionA, {
        title: '项目甲对话',
        virtualismStudioSession: {
          schemaVersion: 1,
          activeProjectId: projA.id,
          createdAtMs: 2000,
        },
      }),
      makeMockSummary(sessionB, {
        title: '项目乙对话',
        virtualismStudioSession: {
          schemaVersion: 1,
          activeProjectId: projB.id,
          createdAtMs: 3000,
        },
      }),
    ];

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { media: [mediaA, mediaB] } };
        }
        if (endpoint === 'assets/uploadMedia') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['assets/uploadMedia'].request.parse(payload);
          uploadMediaCalls.push(parsed);
          return { ok: true, value: { asset: uploadedMediaB, deduplicated: false } };
        }
        if (endpoint === 'studio/setWorkspaceContext') {
          const parsed =
            VIRTUALISM_RPC_SCHEMAS['studio/setWorkspaceContext'].request.parse(payload);
          setWorkspaceContextCalls.push(parsed);
          return { ok: true, value: { updated: true } };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const remote: StudioAgentRemoteFace = {
      session: {
        list: async () => ({ ok: true, value: { items: serverSummaries, hasMore: false } }),
        follow: (req) => {
          const sid = req.address.kind === 'session' ? req.address.sessionId : sessionA;
          followedSessionIds.push(sid);
          const q = sid === sessionB ? queueB : queueA;
          return q.iterable as unknown as FollowStream;
        },
      },
    };

    const controller = createStudioAgentStore({
      rpc,
      remote,
      autoSelectProjectSession: true,
      initialWorkspaceFocus: { activeProjectId: projA.id, focusedLayerId: projA.id },
      onProjectSessionsChange: (byProject) => {
        projectSessionsSnapshots.push(byProject);
      },
    });

    try {
      // 1. Bootstrap on Project A -> scopes sessions ONLY to [sessionA], auto-selects & follows sessionA
      queueA.push({
        type: 'snapshot',
        records: [
          { event: { type: 'turn/start', data: { turn: 1 } } },
          {
            event: {
              type: 'user/message',
              data: {
                source: { kind: 'user' },
                content: [{ type: 'text', text: '帮我打磨项目甲设定' }],
              },
            },
          },
          { event: { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } } },
        ],
      } as unknown as FollowFrame);

      await controller.bootstrap();

      await waitFor(() => {
        const snap = controller.getSnapshot();
        expect(snap.activeSessionId).toBe(sessionA);
        expect(snap.sessions.map((s) => s.sessionId)).toEqual([sessionA]);
        expect(snap.turns).toHaveLength(1);
        expect(snap.turns[0]?.userText).toBe('帮我打磨项目甲设定');
      });

      // Render StudioAgentPane with Project A mediaAssetsOverride -> `@` popover shows ONLY Alpha Banner, NOT Beta Map
      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioAgentPane
            controller={controller}
            catalog={[projA, projB, projC]}
            mediaAssetsOverride={[mediaA]}
            activeRootDraft={projA}
            onFocusLayer={() => undefined}
            onPreviewFrontend={() => undefined}
            onClose={() => undefined}
          />
        </LocalizationProvider>,
      );

      const input = view.container.querySelector(
        '[data-studio-agent-input="true"]',
      ) as HTMLTextAreaElement;
      fireEvent.change(input, { target: { value: '@cas:', selectionStart: 5 } });
      await waitFor(() => {
        expect(
          view.container.querySelector(`[data-studio-mention-item="cas:${shaA}"]`),
        ).not.toBeNull();
        expect(view.container.querySelector(`[data-studio-mention-item="cas:${shaB}"]`)).toBeNull();
      });

      // 2. Switch to Project B -> MUST NOT call studio/setWorkspaceContext on sessionA!
      queueB.push({
        type: 'snapshot',
        records: [
          { event: { type: 'turn/start', data: { turn: 1 } } },
          {
            event: {
              type: 'user/message',
              data: {
                source: { kind: 'user' },
                content: [{ type: 'text', text: '构思项目乙剧情' }],
              },
            },
          },
          { event: { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } } },
        ],
      } as unknown as FollowFrame);

      await controller.syncWorkspaceContext({
        activeProjectId: projB.id,
        focusedLayerId: projB.id,
      });

      await waitFor(() => {
        const snap = controller.getSnapshot();
        expect(snap.activeSessionId).toBe(sessionB);
        expect(snap.sessions.map((s) => s.sessionId)).toEqual([sessionB]);
        expect(snap.turns).toHaveLength(1);
        expect(snap.turns[0]?.userText).toBe('构思项目乙剧情');
      });

      // Critical invariant: Project A's session was NEVER overwritten via studio/setWorkspaceContext!
      expect(setWorkspaceContextCalls.filter((c) => c['sessionId'] === sessionA)).toEqual([]);

      // Upload media while on Project B -> attaches `projectId: projB.id`
      const uploadOutcome = await controller.uploadMediaFile({
        fileName: 'beta-prop.png',
        mimeType: 'image/png',
        bytesBase64: 'iVBORw0KGgo=',
      });
      expect(uploadOutcome.ok).toBe(true);
      expect(uploadMediaCalls).toHaveLength(1);
      expect(uploadMediaCalls[0]?.['projectId']).toBe(projB.id);

      // 3. Switch to brand-new Project C (no sessions) -> clean empty conversation
      await controller.syncWorkspaceContext({
        activeProjectId: projC.id,
        focusedLayerId: projC.id,
      });
      const snapC = controller.getSnapshot();
      expect(snapC.activeSessionId).toBeUndefined();
      expect(snapC.sessions).toEqual([]);
      expect(snapC.turns).toEqual([]);
      expect(setWorkspaceContextCalls.filter((c) => c['sessionId'] === sessionA)).toEqual([]);

      // 4. Switch back to Project A -> immediately restores sessionA!
      await controller.syncWorkspaceContext({
        activeProjectId: projA.id,
        focusedLayerId: projA.id,
      });
      expect(controller.getSnapshot().activeSessionId).toBe(sessionA);
      expect(controller.getSnapshot().sessions.map((s) => s.sessionId)).toEqual([sessionA]);

      // 5. Explicit `+ 新建对话` (`startNewConversation()`) inside Project A survives `refreshSessions()`!
      controller.startNewConversation();
      expect(controller.getSnapshot().activeSessionId).toBeUndefined();
      await controller.refreshSessions();
      expect(controller.getSnapshot().activeSessionId).toBeUndefined();
      expect(controller.getSnapshot().sessions.map((s) => s.sessionId)).toEqual([sessionA]);

      // Verify per-project mapping callbacks captured both projects
      expect(
        projectSessionsSnapshots.some(
          (entry) => entry[projA.id] === sessionA && entry[projB.id] === sessionB,
        ),
      ).toBe(true);
      expect(followedSessionIds).toContain(sessionA);
      expect(followedSessionIds).toContain(sessionB);

      view.unmount();
    } finally {
      queueA.close();
      queueB.close();
      controller.dispose();
      disposeI18n();
      i18nCtrl.dispose();
    }
  });

  it('detaches a stale legacy initialSessionId belonging to another project during refreshSessions', async () => {
    const projA = parseLayerId('proj-legacy-a');
    const projB = parseLayerId('proj-current-b');
    const sessionA = SessionId('vt-studio-legacy-a');
    const sessionB = SessionId('vt-studio-current-b');
    const queueB = createManualAsyncQueue<FollowFrame>();
    const setContextCalls: Array<Record<string, unknown>> = [];

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { media: [] } };
        }
        if (endpoint === 'studio/setWorkspaceContext') {
          setContextCalls.push(
            VIRTUALISM_RPC_SCHEMAS['studio/setWorkspaceContext'].request.parse(payload),
          );
          return { ok: true, value: { updated: true } };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const remote: StudioAgentRemoteFace = {
      session: {
        list: async () => ({
          ok: true,
          value: {
            items: [
              makeMockSummary(sessionA, {
                title: 'Old Project A Chat',
                virtualismStudioSession: {
                  schemaVersion: 1,
                  activeProjectId: projA,
                  createdAtMs: 1000,
                },
              }),
              makeMockSummary(sessionB, {
                title: 'Project B Chat',
                virtualismStudioSession: {
                  schemaVersion: 1,
                  activeProjectId: projB,
                  createdAtMs: 2000,
                },
              }),
            ],
            hasMore: false,
          },
        }),
        follow: () => queueB.iterable as unknown as FollowStream,
      },
    };

    const store = createStudioAgentStore({
      rpc,
      remote,
      autoSelectProjectSession: true,
      initialSessionId: sessionA,
      initialWorkspaceFocus: { activeProjectId: projB, focusedLayerId: projB },
    });

    try {
      await store.bootstrap();
      const snap = store.getSnapshot();
      expect(snap.activeSessionId).toBe(sessionB);
      expect(snap.sessions.map((s) => s.sessionId)).toEqual([sessionB]);
      expect(setContextCalls).toEqual([]);
    } finally {
      queueB.close();
      store.dispose();
    }
  });

  it('renders inline unified diffs and 1-click Open-in-IDE jumps on studio_edit_file tool cards while firing onWorkspaceMutated', async () => {
    const projId = parseLayerId('diff-card-project');
    const studioSessionId = SessionId('studio-file-diff-session');
    const queue = createManualAsyncQueue<FollowFrame>();
    const workspaceMutations: Array<{
      readonly toolName: string;
      readonly filePath?: string;
      readonly createdProjectId?: string;
    }> = [];
    const openedIdePaths: string[] = [];

    const projLayer: PromptLayerDef = {
      id: projId,
      version: '1.0.0',
      kind: 'vrecipe',
      title: 'Diff Card Project',
      includes: [],
      sections: {},
      triggers: {},
    };

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint) => {
        if (endpoint === 'settings/getOverview') {
          return {
            ok: true,
            value: {
              defaultModel: { provider: 'deepseek', model: 'deepseek-chat' },
              catalog: [
                {
                  provider: 'deepseek',
                  models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat', reasoning: false }],
                },
              ],
              deepseekAccount: { connected: false },
              providers: [],
            },
          };
        }
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { assets: [] } };
        }
        if (endpoint === 'studio/setSessionContext') {
          return {
            ok: true,
            value: {
              sessionId: studioSessionId,
              lock: { schemaVersion: 1, activeProjectId: projId, createdAtMs: 1000 },
            },
          };
        }
        return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
      },
    });

    const remote: StudioAgentRemoteFace = {
      session: {
        list: async () => ({
          ok: true,
          value: {
            items: [
              makeMockSummary(studioSessionId, {
                title: 'Diff Session',
                virtualismStudioSession: {
                  schemaVersion: 1,
                  activeProjectId: projId,
                  createdAtMs: 1000,
                },
              }),
            ],
            hasMore: false,
          },
        }),
        follow: () => queue.iterable as unknown as FollowStream,
      },
    };

    const controller = createStudioAgentStore({
      rpc,
      remote,
      autoSelectProjectSession: true,
      initialWorkspaceFocus: { activeProjectId: projId, focusedLayerId: projId },
      onWorkspaceMutated: (notice) => {
        workspaceMutations.push(notice);
      },
    });

    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeAgent = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'zh-CN': studioAgentZhCn, 'en-US': studioAgentEnUs },
    });

    try {
      await controller.bootstrap();
      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioAgentPane
            controller={controller}
            catalog={[projLayer]}
            activeRootDraft={projLayer}
            layerTitles={new Map([[projId, projLayer.title]])}
            onFocusLayer={() => undefined}
            onPreviewFrontend={() => undefined}
            onOpenFileInIde={(filePath) => openedIdePaths.push(filePath)}
            onClose={() => undefined}
          />
        </LocalizationProvider>,
      );

      queue.push({
        type: 'event',
        event: { type: 'turn/start', data: { turn: 1 } },
      } as unknown as FollowFrame);
      queue.push({
        type: 'event',
        event: {
          type: 'user/message',
          data: {
            source: { kind: 'user' },
            content: [{ type: 'text', text: 'Update @file:ui/style.css accent' }],
          },
        },
      } as unknown as FollowFrame);
      queue.push({
        type: 'event',
        event: {
          type: 'tool/call',
          data: {
            turn: 1,
            step: 1,
            callId: 'edit-css-1',
            name: 'studio_edit_file',
            arguments: JSON.stringify({ path: 'ui/style.css' }),
          },
        },
      } as unknown as FollowFrame);
      queue.push({
        type: 'event',
        event: {
          type: 'tool/result',
          data: {
            turn: 1,
            step: 1,
            message: {
              source: { callId: 'edit-css-1' },
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    ok: true,
                    path: 'ui/style.css',
                    editsApplied: 1,
                    diffs: [
                      {
                        path: 'ui/style.css',
                        oldText: '.stage {\n  opacity: 0.7;\n}',
                        newText: '.stage {\n  opacity: 1;\n}',
                      },
                    ],
                  }),
                },
              ],
            },
          },
        },
      } as unknown as FollowFrame);
      queue.push({
        type: 'event',
        event: { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
      } as unknown as FollowFrame);

      await waitFor(() => {
        expect(workspaceMutations).toEqual([
          {
            toolName: 'studio_edit_file',
            filePath: 'ui/style.css',
          },
        ]);
        expect(
          view.container.querySelector('[data-studio-open-file-ide="ui/style.css"]'),
        ).not.toBeNull();
      });

      // Diffs are collapsed by default to avoid scaring non-technical creators; clicking expands them
      expect(view.container.querySelector('[data-studio-tool-diff="ui/style.css"]')).toBeNull();
      const toggleDiffBtn = view.container.querySelector(
        '[data-studio-toggle-tool-diff="edit-css-1"]',
      );
      expect(toggleDiffBtn instanceof HTMLButtonElement).toBe(true);
      if (toggleDiffBtn instanceof HTMLButtonElement) {
        fireEvent.click(toggleDiffBtn);
      }
      expect(view.container.querySelector('[data-studio-tool-diff="ui/style.css"]')).not.toBeNull();

      const openIdeBtn = view.container.querySelector('[data-studio-open-file-ide="ui/style.css"]');
      if (openIdeBtn instanceof HTMLButtonElement) {
        fireEvent.click(openIdeBtn);
      }
      expect(openedIdePaths).toEqual(['ui/style.css']);
    } finally {
      queue.close();
      controller.dispose();
      disposeAgent();
      i18nCtrl.dispose();
    }
  });

  it('partitions Studio tool calls deterministically, keeps singletons/errors/settled images standalone, and aggregates category + diff summaries', () => {
    const generatedUri = formatCasAssetUri(parseCasSha256('d'.repeat(64)));
    expect(partitionStudioToolCalls(1, [])).toEqual([]);

    const singleton = partitionStudioToolCalls(1, [
      {
        callId: 'solo-1',
        step: 1,
        name: 'studio_read_file',
        argumentsRaw: '{}',
        status: 'success',
        mutatedLayerIds: [],
        deletedLayerIds: [],
        filePath: 'project.yaml',
      },
    ]);
    expect(singleton).toHaveLength(1);
    expect(singleton[0]?.kind).toBe('standalone');

    const mixed = partitionStudioToolCalls(2, [
      {
        callId: 'r-1',
        step: 1,
        name: 'studio_read_file',
        argumentsRaw: '{}',
        status: 'success',
        mutatedLayerIds: [],
        deletedLayerIds: [],
      },
      {
        callId: 'img-running',
        step: 2,
        name: 'studio_generate_image',
        argumentsRaw: '{}',
        status: 'running',
        mutatedLayerIds: [],
        deletedLayerIds: [],
      },
      {
        callId: 'err-1',
        step: 3,
        name: 'studio_edit_file',
        argumentsRaw: '{}',
        status: 'error',
        mutatedLayerIds: [],
        deletedLayerIds: [],
      },
      {
        callId: 'img-done',
        step: 4,
        name: 'studio_generate_image',
        argumentsRaw: '{}',
        status: 'success',
        mutatedLayerIds: [],
        deletedLayerIds: [],
        generatedAssetUri: generatedUri,
      },
      {
        callId: 'edit-1',
        step: 5,
        name: 'studio_edit_file',
        argumentsRaw: '{}',
        status: 'success',
        mutatedLayerIds: [],
        deletedLayerIds: [],
        addedLines: 7,
        removedLines: 2,
      },
      {
        callId: 'del-1',
        step: 6,
        name: 'studio_delete_file',
        argumentsRaw: '{}',
        status: 'success',
        mutatedLayerIds: [],
        deletedLayerIds: [],
      },
    ]);

    expect(mixed.map((seg) => seg.kind)).toEqual(['group', 'standalone', 'standalone', 'group']);
    const firstGroup = mixed[0];
    expect(firstGroup?.kind).toBe('group');
    if (firstGroup?.kind === 'group') {
      expect(firstGroup.groupId).toBe('turn-2:r-1');
      expect(firstGroup.runningCalls.map((c) => c.callId)).toEqual(['img-running']);
      expect(firstGroup.summary.completedCount).toBe(1);
      expect(firstGroup.summary.totalCount).toBe(2);
      expect(firstGroup.summary.categories).toEqual([
        { category: 'read', count: 1 },
        { category: 'image', count: 1 },
      ]);
    }
    const secondGroup = mixed[3];
    expect(secondGroup?.kind).toBe('group');
    if (secondGroup?.kind === 'group') {
      expect(secondGroup.groupId).toBe('turn-2:edit-1');
      expect(secondGroup.summary.addedLines).toBe(7);
      expect(secondGroup.summary.removedLines).toBe(2);
      expect(secondGroup.summary.categories).toEqual([
        { category: 'edit', count: 1 },
        { category: 'delete', count: 1 },
      ]);
    }
  });

  it('collapses 5+ consecutive Studio tool calls with live active-tool view, aggregated category/diff summary, and expandable inline actions', async () => {
    const projId = parseLayerId('proj-collapse-batch');
    const studioSessionId = SessionId('vt-studio-collapse-1');
    const queue = createManualAsyncQueue<FollowFrame>();
    const openedVisualPaths: string[] = [];

    const projLayer = makeLayer('proj-collapse-batch', 'Collapse Batch Project');

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint) => {
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { media: [] } };
        }
        if (endpoint === 'studio/setWorkspaceContext') {
          return { ok: true, value: { updated: true } };
        }
        return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
      },
    });

    const remote: StudioAgentRemoteFace = {
      session: {
        list: async () => ({
          ok: true,
          value: {
            items: [
              makeMockSummary(studioSessionId, {
                title: 'Batch Session',
                virtualismStudioSession: {
                  schemaVersion: 1,
                  activeProjectId: projId,
                  createdAtMs: 1000,
                },
              }),
            ],
            hasMore: false,
          },
        }),
        follow: () => queue.iterable as unknown as FollowStream,
      },
    };

    const controller = createStudioAgentStore({
      rpc,
      remote,
      autoSelectProjectSession: true,
      initialWorkspaceFocus: { activeProjectId: projId, focusedLayerId: projId },
    });

    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeAgent = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'zh-CN': studioAgentZhCn, 'en-US': studioAgentEnUs },
    });

    const pushToolCall = (
      step: number,
      callId: string,
      name: string,
      args: Record<string, unknown>,
    ) => {
      queue.push({
        type: 'event',
        event: {
          type: 'tool/call',
          data: { turn: 1, step, callId, name, arguments: JSON.stringify(args) },
        },
      } as unknown as FollowFrame);
    };

    const pushToolResult = (step: number, callId: string, result: Record<string, unknown>) => {
      queue.push({
        type: 'event',
        event: {
          type: 'tool/result',
          data: {
            turn: 1,
            step,
            message: {
              source: { callId },
              content: [{ type: 'text', text: JSON.stringify(result) }],
            },
          },
        },
      } as unknown as FollowFrame);
    };

    try {
      await controller.bootstrap();
      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioAgentPane
            controller={controller}
            catalog={[projLayer]}
            activeRootDraft={projLayer}
            layerTitles={new Map([[projId, projLayer.title]])}
            onFocusLayer={() => undefined}
            onPreviewFrontend={() => undefined}
            onOpenFileInVisualCanvas={(filePath) => openedVisualPaths.push(filePath)}
            onClose={() => undefined}
          />
        </LocalizationProvider>,
      );

      queue.push({
        type: 'event',
        event: { type: 'turn/start', data: { turn: 1 } },
      } as unknown as FollowFrame);

      // Tools 1 & 2 settle (studio_read_file x 2), Tool 3 is running (studio_grep_files)
      pushToolCall(1, 'call-read-1', 'studio_read_file', { path: 'project.yaml' });
      pushToolResult(1, 'call-read-1', { ok: true, path: 'project.yaml', content: 'id: proj' });
      pushToolCall(2, 'call-read-2', 'studio_read_file', { path: 'prompts/system.md' });
      pushToolResult(2, 'call-read-2', { ok: true, path: 'prompts/system.md', content: '# Sys' });
      pushToolCall(3, 'call-grep-1', 'studio_grep_files', { query: 'lantern' });

      await waitFor(() => {
        const groupEl = view.container.querySelector('[data-studio-tool-group="true"]');
        expect(groupEl).not.toBeNull();
        expect(groupEl?.getAttribute('data-studio-tool-group-count')).toBe('3');
        const toggleBtn = view.container.querySelector('[data-studio-toggle-tool-group]');
        expect(toggleBtn?.getAttribute('aria-expanded')).toBe('false');
        expect(toggleBtn?.textContent).toContain('2/3');

        // Collapsed while streaming shows ONLY the currently running tool card, not settled reads
        const visibleCards = view.container.querySelectorAll('[data-studio-tool-card]');
        expect(visibleCards).toHaveLength(1);
        expect(visibleCards[0]?.getAttribute('data-studio-tool-card')).toBe('studio_grep_files');
        expect(visibleCards[0]?.getAttribute('data-studio-tool-status')).toBe('running');
      });

      // Settle tool 3, then execute tools 4 & 5 (studio_edit_file x 2 with diffs) & tool 6 (studio_validate_project)
      pushToolResult(3, 'call-grep-1', { ok: true, matches: [] });
      pushToolCall(4, 'call-edit-1', 'studio_edit_file', { path: 'prompts/system.md' });
      pushToolResult(4, 'call-edit-1', {
        ok: true,
        path: 'prompts/system.md',
        editsApplied: 1,
        addedLines: 5,
        removedLines: 2,
        diffs: [
          {
            path: 'prompts/system.md',
            oldText: 'Old tone',
            newText: 'New refined atmospheric tone',
          },
        ],
      });
      pushToolCall(5, 'call-edit-2', 'studio_edit_file', { path: 'ui/style.css' });
      pushToolResult(5, 'call-edit-2', {
        ok: true,
        path: 'ui/style.css',
        editsApplied: 1,
        addedLines: 3,
        removedLines: 1,
        diffs: [
          {
            path: 'ui/style.css',
            oldText: '.root { opacity: 0.8; }',
            newText: '.root { opacity: 1; }',
          },
        ],
      });
      pushToolCall(6, 'call-validate-1', 'studio_validate_project', {});
      pushToolResult(6, 'call-validate-1', { ok: true, valid: true, errors: [] });
      queue.push({
        type: 'event',
        event: { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
      } as unknown as FollowFrame);

      await waitFor(() => {
        expect(controller.getSnapshot().turns[0]?.status).toBe('completed');
        const groupEl = view.container.querySelector('[data-studio-tool-group="true"]');
        expect(groupEl?.getAttribute('data-studio-tool-group-count')).toBe('6');
        // Once settled, all 6 cards fold cleanly into the 1-line summary header
        expect(view.container.querySelectorAll('[data-studio-tool-card]')).toHaveLength(0);
      });

      const toggleBtn = view.container.querySelector(
        '[data-studio-toggle-tool-group="turn-1:call-read-1"]',
      );
      expect(toggleBtn instanceof HTMLButtonElement).toBe(true);
      expect(toggleBtn?.getAttribute('aria-expanded')).toBe('false');
      expect(toggleBtn?.textContent).toContain('6');
      expect(toggleBtn?.textContent).toContain('读取 2');
      expect(toggleBtn?.textContent).toContain('搜索 1');
      expect(toggleBtn?.textContent).toContain('编辑 2');
      expect(toggleBtn?.textContent).toContain('校验 1');
      expect(toggleBtn?.textContent).toContain('+8');
      expect(toggleBtn?.textContent).toContain('-3');

      // Expand the group and verify all 6 cards + inline diff toggle + inline visual open + inline validation badge
      if (toggleBtn instanceof HTMLButtonElement) {
        fireEvent.click(toggleBtn);
      }
      expect(toggleBtn?.getAttribute('aria-expanded')).toBe('true');
      expect(view.container.querySelectorAll('[data-studio-tool-card]')).toHaveLength(6);

      const validateCard = view.container.querySelector(
        '[data-studio-tool-card="studio_validate_project"]',
      );
      expect(validateCard?.textContent).toContain('校验通过');

      expect(view.container.querySelector('[data-studio-tool-diff="ui/style.css"]')).toBeNull();
      const diffToggle = view.container.querySelector(
        '[data-studio-toggle-tool-diff="call-edit-2"]',
      );
      expect(diffToggle instanceof HTMLButtonElement).toBe(true);
      if (diffToggle instanceof HTMLButtonElement) {
        fireEvent.click(diffToggle);
      }
      expect(view.container.querySelector('[data-studio-tool-diff="ui/style.css"]')).not.toBeNull();

      const openVisualBtn = view.container.querySelector(
        '[data-studio-open-file-visual="ui/style.css"]',
      );
      expect(openVisualBtn instanceof HTMLButtonElement).toBe(true);
      if (openVisualBtn instanceof HTMLButtonElement) {
        fireEvent.click(openVisualBtn);
      }
      expect(openedVisualPaths).toEqual(['ui/style.css']);

      // Collapse again -> all 6 cards fold back cleanly
      if (toggleBtn instanceof HTMLButtonElement) {
        fireEvent.click(toggleBtn);
      }
      expect(toggleBtn?.getAttribute('aria-expanded')).toBe('false');
      expect(view.container.querySelectorAll('[data-studio-tool-card]')).toHaveLength(0);
    } finally {
      queue.close();
      controller.dispose();
      disposeAgent();
      i18nCtrl.dispose();
    }
  });

  it('keeps error cards and settled image preview cards surfaced standalone while collapsing adjacent multi-tool batches', async () => {
    const projId = parseLayerId('proj-surface-special');
    const studioSessionId = SessionId('vt-studio-surface-1');
    const generatedUri = formatCasAssetUri(parseCasSha256('e'.repeat(64)));
    const queue = createManualAsyncQueue<FollowFrame>();
    const openedIdePaths: string[] = [];

    const projLayer = makeLayer('proj-surface-special', 'Surface Special Project');

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint) => {
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { media: [] } };
        }
        if (endpoint === 'studio/setWorkspaceContext') {
          return { ok: true, value: { updated: true } };
        }
        return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
      },
    });

    const remote: StudioAgentRemoteFace = {
      session: {
        list: async () => ({
          ok: true,
          value: {
            items: [
              makeMockSummary(studioSessionId, {
                title: 'Surface Special Session',
                virtualismStudioSession: {
                  schemaVersion: 1,
                  activeProjectId: projId,
                  createdAtMs: 1000,
                },
              }),
            ],
            hasMore: false,
          },
        }),
        follow: () => queue.iterable as unknown as FollowStream,
      },
    };

    const controller = createStudioAgentStore({
      rpc,
      remote,
      autoSelectProjectSession: true,
      initialWorkspaceFocus: { activeProjectId: projId, focusedLayerId: projId },
    });

    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeAgent = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'zh-CN': studioAgentZhCn, 'en-US': studioAgentEnUs },
    });

    const pushSettledCall = (
      step: number,
      callId: string,
      name: string,
      args: Record<string, unknown>,
      result: Record<string, unknown>,
    ) => {
      queue.push({
        type: 'event',
        event: {
          type: 'tool/call',
          data: { turn: 1, step, callId, name, arguments: JSON.stringify(args) },
        },
      } as unknown as FollowFrame);
      queue.push({
        type: 'event',
        event: {
          type: 'tool/result',
          data: {
            turn: 1,
            step,
            message: {
              source: { callId },
              content: [{ type: 'text', text: JSON.stringify(result) }],
            },
          },
        },
      } as unknown as FollowFrame);
    };

    try {
      await controller.bootstrap();
      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioAgentPane
            controller={controller}
            catalog={[projLayer]}
            activeRootDraft={projLayer}
            layerTitles={new Map([[projId, projLayer.title]])}
            onFocusLayer={() => undefined}
            onPreviewFrontend={() => undefined}
            onOpenFileInIde={(filePath) => openedIdePaths.push(filePath)}
            onClose={() => undefined}
          />
        </LocalizationProvider>,
      );

      queue.push({
        type: 'event',
        event: { type: 'turn/start', data: { turn: 1 } },
      } as unknown as FollowFrame);

      // Batch 1: 2 consecutive reads -> collapsed group of 2
      pushSettledCall(
        1,
        'pre-read-1',
        'studio_read_file',
        { path: 'project.yaml' },
        { ok: true, path: 'project.yaml', content: 'id: proj' },
      );
      pushSettledCall(
        2,
        'pre-read-2',
        'studio_read_file',
        { path: 'lore/harbor.md' },
        { ok: true, path: 'lore/harbor.md', content: '# Harbor' },
      );

      // Standalone 1: error call -> stays directly visible
      pushSettledCall(
        3,
        'err-edit-1',
        'studio_edit_file',
        { path: 'missing.md' },
        { ok: false, errorCode: 'NOT_FOUND', error: 'File does not exist' },
      );

      // Standalone 2: settled image generation with generatedAssetUri -> stays directly visible
      pushSettledCall(
        4,
        'gen-img-1',
        'studio_generate_image',
        { prompt: 'Moonlit harbor tavern facade', aspectRatio: '16:9' },
        {
          ok: true,
          uri: generatedUri,
          sha256: 'e'.repeat(64),
          mimeType: 'image/png',
          byteLength: 4096,
          aspectRatio: '16:9',
          routeId: 'google-gemini',
          model: 'gemini-2.5-flash-image',
        },
      );

      // Batch 2: 2 consecutive normal calls -> collapsed group of 2
      pushSettledCall(
        5,
        'post-write-1',
        'studio_write_file',
        { path: 'ui/stage.html' },
        { ok: true, path: 'ui/stage.html', addedLines: 10, removedLines: 0 },
      );
      pushSettledCall(
        6,
        'post-validate-1',
        'studio_validate_project',
        {},
        { ok: true, valid: true, errors: [] },
      );

      queue.push({
        type: 'event',
        event: { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
      } as unknown as FollowFrame);

      await waitFor(() => {
        expect(controller.getSnapshot().turns[0]?.status).toBe('completed');
        const groups = view.container.querySelectorAll('[data-studio-tool-group="true"]');
        expect(groups).toHaveLength(2);
        expect(groups[0]?.getAttribute('data-studio-tool-group-count')).toBe('2');
        expect(groups[1]?.getAttribute('data-studio-tool-group-count')).toBe('2');
      });

      // Without clicking expand, ONLY the error card and image preview card are directly visible
      const visibleCards = view.container.querySelectorAll('[data-studio-tool-card]');
      expect(visibleCards).toHaveLength(2);
      expect(
        view.container.querySelector(
          '[data-studio-tool-card="studio_edit_file"][data-studio-tool-status="error"]',
        ),
      ).not.toBeNull();
      expect(
        view.container.querySelector(`[data-studio-tool-image-preview="${generatedUri}"]`),
      ).not.toBeNull();

      // Expanding the second batch exposes its 2 cards & inline IDE button without opening the first batch
      const secondToggle = view.container.querySelector(
        '[data-studio-toggle-tool-group="turn-1:post-write-1"]',
      );
      expect(secondToggle instanceof HTMLButtonElement).toBe(true);
      if (secondToggle instanceof HTMLButtonElement) {
        fireEvent.click(secondToggle);
      }
      expect(view.container.querySelectorAll('[data-studio-tool-card]')).toHaveLength(4);

      const openIdeBtn = view.container.querySelector(
        '[data-studio-open-file-ide="ui/stage.html"]',
      );
      expect(openIdeBtn instanceof HTMLButtonElement).toBe(true);
      if (openIdeBtn instanceof HTMLButtonElement) {
        fireEvent.click(openIdeBtn);
      }
      expect(openedIdePaths).toEqual(['ui/stage.html']);
    } finally {
      queue.close();
      controller.dispose();
      disposeAgent();
      i18nCtrl.dispose();
    }
  });

  it('renders turn Git checkpoint bar with 1-click undo on settled Studio AI turns and invokes callbacks', async () => {
    const queue = createManualAsyncQueue<FollowFrame>();
    const projId = parseLayerId('proj-turn-git-undo');
    const studioSessionId = SessionId('vt-studio-git-undo');
    const projLayer = makeLayer('proj-turn-git-undo', 'Git Undo Studio');
    const settledSessions: SessionId[] = [];
    const undoCalls: Array<{ readonly turn: number; readonly preTurnBaseSha: string }> = [];
    let historyClicks = 0;

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint) => {
        if (endpoint === 'studio/setWorkspaceContext') {
          return { ok: true, value: { updated: true } };
        }
        return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
      },
    });

    const remote: StudioAgentRemoteFace = {
      session: {
        list: async () => ({
          ok: true,
          value: {
            items: [
              makeMockSummary(studioSessionId, {
                title: 'Git Undo Session',
                virtualismStudioSession: {
                  schemaVersion: 1,
                  activeProjectId: projId,
                  createdAtMs: 1000,
                },
              }),
            ],
            hasMore: false,
          },
        }),
        follow: () => queue.iterable as unknown as FollowStream,
      },
    };

    const controller = createStudioAgentStore({
      rpc,
      remote,
      autoSelectProjectSession: true,
      initialWorkspaceFocus: { activeProjectId: projId, focusedLayerId: projId },
      onTurnSettled: (sid) => settledSessions.push(sid),
    });

    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeAgent = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'zh-CN': studioAgentZhCn, 'en-US': studioAgentEnUs },
    });

    const checkpoints = new Map<number, StudioTurnGitCheckpoint>([
      [
        1,
        {
          commitSha: 'aaaaaaa111111111111111111111111111111111',
          shortSha: 'aaaaaaa',
          preTurnBaseSha: 'bbbbbbb222222222222222222222222222222222',
        },
      ],
    ]);

    try {
      await controller.bootstrap();
      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioAgentPane
            controller={controller}
            catalog={[projLayer]}
            activeRootDraft={projLayer}
            layerTitles={new Map([[projId, projLayer.title]])}
            turnGitCheckpoints={checkpoints}
            onUndoTurnGitCheckpoint={(turn, preTurnBaseSha) => {
              undoCalls.push({ turn, preTurnBaseSha });
            }}
            onOpenGitHistory={() => {
              historyClicks += 1;
            }}
            onFocusLayer={() => undefined}
            onPreviewFrontend={() => undefined}
            onClose={() => undefined}
          />
        </LocalizationProvider>,
      );

      // While streaming, checkpoint bar must not render yet
      queue.push({
        type: 'event',
        event: { type: 'turn/start', data: { turn: 1 } },
      } as unknown as FollowFrame);

      await waitFor(() => {
        expect(view.container.querySelector('[data-studio-agent-turn="1"]')).not.toBeNull();
      });
      expect(view.container.querySelector('[data-studio-turn-git-checkpoint="1"]')).toBeNull();

      // Once settled, checkpoint bar + undo + version history buttons appear
      queue.push({
        type: 'event',
        event: { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
      } as unknown as FollowFrame);

      await waitFor(() => {
        expect(settledSessions).toEqual([studioSessionId]);
        expect(
          view.container.querySelector('[data-studio-turn-git-checkpoint="1"]'),
        ).not.toBeNull();
      });

      const checkpointEl = view.container.querySelector('[data-studio-turn-git-checkpoint="1"]');
      expect(checkpointEl?.textContent).toContain('aaaaaaa');

      const undoBtn = view.container.querySelector('[data-studio-undo-turn-git="1"]');
      expect(undoBtn instanceof HTMLButtonElement).toBe(true);
      if (undoBtn instanceof HTMLButtonElement) {
        fireEvent.click(undoBtn);
      }
      expect(undoCalls).toEqual([
        { turn: 1, preTurnBaseSha: 'bbbbbbb222222222222222222222222222222222' },
      ]);

      const historyBtn = view.container.querySelector('[data-studio-open-git-history="1"]');
      expect(historyBtn instanceof HTMLButtonElement).toBe(true);
      if (historyBtn instanceof HTMLButtonElement) {
        fireEvent.click(historyBtn);
      }
      expect(historyClicks).toBe(1);
    } finally {
      queue.close();
      controller.dispose();
      disposeAgent();
      i18nCtrl.dispose();
    }
  });

  it('splices uploaded mention tokens at the caret with stable spacing', () => {
    expect(insertMentionTokensAtCaret('', 0, ['@cas:a', '@cas:b'])).toEqual({
      text: '@cas:a @cas:b ',
      caretOffset: 14,
    });
    expect(insertMentionTokensAtCaret('对比和', 2, ['@cas:a'])).toEqual({
      text: '对比 @cas:a 和',
      caretOffset: 10,
    });
    expect(insertMentionTokensAtCaret('看 图', 2, ['@cas:a'])).toEqual({
      text: '看 @cas:a 图',
      caretOffset: 9,
    });
    expect(insertMentionTokensAtCaret('看图', 1, ['@cas:a'])).toEqual({
      text: '看 @cas:a 图',
      caretOffset: 9,
    });
    expect(insertMentionTokensAtCaret('看 图', 1, ['@cas:a'])).toEqual({
      text: '看 @cas:a 图',
      caretOffset: 9,
    });
    expect(insertMentionTokensAtCaret('草稿', 99, ['  '])).toEqual({
      text: '草稿',
      caretOffset: 2,
    });
  });

  it('uploads every file picked through the multiple file input with live progress and inserts all mentions at the caret without clobbering text typed meanwhile', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeI18n = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'zh-CN': studioAgentZhCn, 'en-US': studioAgentEnUs },
    });

    const projLayer = makeLayer('proj-multi-upload', '多图项目', { kind: 'vrecipe' });
    const shaByLabel: Readonly<Record<string, ReturnType<typeof parseCasSha256>>> = {
      'a.png': parseCasSha256('d'.repeat(64)),
      'b.webp': parseCasSha256('e'.repeat(64)),
    };
    const uploadLabels: string[] = [];
    let releaseFirstUpload: (() => void) | undefined;
    const firstUploadGate = new Promise<void>((resolve) => {
      releaseFirstUpload = resolve;
    });

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { media: [] } };
        }
        if (endpoint === 'assets/uploadMedia') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['assets/uploadMedia'].request.parse(payload);
          const label = parsed.label ?? '';
          uploadLabels.push(label);
          if (uploadLabels.length === 1) {
            await firstUploadGate;
          }
          const sha = shaByLabel[label] ?? parseCasSha256('f'.repeat(64));
          const asset: MediaAssetSummary = {
            sha256: sha,
            uri: formatCasAssetUri(sha),
            mimeType: parsed.mimeType ?? 'image/png',
            sizeBytes: 8,
            label,
            tags: [],
            createdAtMs: 3000,
          };
          return { ok: true, value: { asset, deduplicated: false } };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const queue = createManualAsyncQueue<FollowFrame>();
    const remote: StudioAgentRemoteFace = {
      session: {
        list: async () => ({ ok: true, value: { items: [], hasMore: false } }),
        follow: () => queue.iterable as unknown as FollowStream,
        prompt: async () =>
          ({ ok: true, value: { accepted: true } }) as unknown as Awaited<
            ReturnType<ClientRemote['session']['prompt']>
          >,
        cancel: async () =>
          ({ ok: true, value: { cancelled: true } }) as unknown as Awaited<
            ReturnType<ClientRemote['session']['cancel']>
          >,
      },
    };
    const controller = createStudioAgentStore({
      rpc,
      remote,
      initialWorkspaceFocus: { activeProjectId: projLayer.id, focusedLayerId: projLayer.id },
    });

    try {
      await controller.bootstrap();
      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioAgentPane
            controller={controller}
            catalog={[projLayer]}
            onFocusLayer={() => undefined}
            onPreviewFrontend={() => undefined}
            onClose={() => undefined}
          />
        </LocalizationProvider>,
      );

      const fileInput = view.container.querySelector(
        '[data-studio-upload-media-input="true"]',
      ) as HTMLInputElement;
      expect(fileInput.multiple).toBe(true);

      const input = view.container.querySelector(
        '[data-studio-agent-input="true"]',
      ) as HTMLTextAreaElement;
      const draft = '对比 和 的构图';
      fireEvent.change(input, { target: { value: draft, selectionStart: 3 } });

      const pngFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'a.png', {
        type: 'image/png',
      });
      const webpFile = new File([new Uint8Array([0x52, 0x49, 0x46, 0x46])], 'b.webp', {
        type: 'image/webp',
      });
      fireEvent.change(fileInput, { target: { files: [pngFile, webpFile] } });

      const progressPill = await waitFor(() => {
        const el = view.container.querySelector('[data-studio-upload-progress]');
        expect(el?.getAttribute('data-studio-upload-progress')).toBe('0/2');
        return el;
      });
      expect(progressPill?.textContent?.replace(/[\u2068\u2069]/g, '')).toContain('（1/2）');
      const uploadBtn = view.container.querySelector('[data-studio-upload-media-btn="true"]');
      expect(uploadBtn?.getAttribute('aria-label')?.replace(/[\u2068\u2069]/g, '')).toContain(
        '（1/2）',
      );

      // User keeps typing while uploads are in flight; the caret stays after `对比 `.
      fireEvent.change(input, { target: { value: `${draft}！`, selectionStart: 3 } });
      releaseFirstUpload?.();

      await waitFor(() => {
        expect(uploadLabels).toEqual(['a.png', 'b.webp']);
        expect(input.value).toBe(
          `对比 @cas:${shaByLabel['a.png']} @cas:${shaByLabel['b.webp']} 和 的构图！`,
        );
        expect(view.container.querySelector('[data-studio-upload-progress]')).toBeNull();
      });
    } finally {
      queue.close();
      controller.dispose();
      disposeI18n();
      i18nCtrl.dispose();
    }
  });
});
