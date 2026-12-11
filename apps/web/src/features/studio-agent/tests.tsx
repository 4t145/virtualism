// @vitest-environment happy-dom
import type { ClientRemote, SessionSummary } from '@deepseek-ai/dsh-api-remotes/client';
import { LocalizationProvider } from '@fluent/react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  formatCasAssetUri,
  type LayerId,
  type MediaAssetSummary,
  type PromptLayerDef,
  parseCasSha256,
  parseLayerId,
  SessionId,
  VIRTUALISM_RPC_SCHEMAS,
} from '@virtualism/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTavernI18nService } from '../../shared/i18n.ts';
import { createTavernRpcClient } from '../../shared/rpc-client.ts';
import {
  buildAssetMentionCandidates,
  createStudioAgentStore,
  isStudioAgentSessionSummary,
  StudioAgentPane,
  type StudioAgentRemoteFace,
} from '../studio-agent.ts';
import studioAgentEnUs from './i18n/en-US.ftl';
import studioAgentZhCn from './i18n/zh-CN.ftl';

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
    const filteredCandidates = buildAssetMentionCandidates(catalog, [existingMedia], 'cover');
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
      expect(screen.getByText('设计自定义前端界面')).toBeTruthy();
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
});
