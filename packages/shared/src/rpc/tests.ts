import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  formatCasAssetUri,
  parseAssetUri,
  parseCasSha256,
  parseLayerId,
  SessionId,
  SessionSeq,
} from '../ids.ts';
import {
  mediaAssetSummarySchema,
  PLUGIN_RECORD_TYPES,
  type SqliteDatabaseFace,
  storyImageRegenPayloadSchema,
  VIRTUALISM_FETCH_CAS_PATH,
  VIRTUALISM_FETCH_UPLOAD_PATH,
  VIRTUALISM_RPC_CHANNEL,
  VIRTUALISM_RPC_SCHEMAS,
} from '../rpc.ts';

const VALID_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('rpc contracts and structural service faces', () => {
  it('exposes canonical channel, fetch paths, and plugin record constants', () => {
    expect(VIRTUALISM_RPC_CHANNEL).toBe('/virtualism');
    expect(VIRTUALISM_FETCH_CAS_PATH).toBe('/api/virtualism/cas');
    expect(VIRTUALISM_FETCH_UPLOAD_PATH).toBe('/api/virtualism/bundles/upload');
    expect(Object.values(PLUGIN_RECORD_TYPES)).toEqual([
      'plugin:virtualism/scenario-lock',
      'plugin:virtualism/lore-tick',
      'plugin:virtualism/turn-effects',
      'plugin:virtualism/local-action',
      'plugin:virtualism/room-turn',
      'plugin:virtualism/studio-session-lock',
      'plugin:virtualism/image-regen',
    ]);
  });

  it('validates all 58 /virtualism RPC request and response schemas', () => {
    expect(Object.keys(VIRTUALISM_RPC_SCHEMAS)).toHaveLength(58);

    expect(VIRTUALISM_RPC_SCHEMAS['models/getGenerationParams'].request.parse({})).toEqual({});
    expect(
      VIRTUALISM_RPC_SCHEMAS['models/setGenerationParams'].request.parse({
        scope: 'global',
        params: { temperature: 0.8, maxTokens: 8192, stopSequences: ['END'] },
      }),
    ).toEqual({
      scope: 'global',
      params: { temperature: 0.8, maxTokens: 8192, stopSequences: ['END'] },
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['models/setGenerationParams'].request.safeParse({
        scope: 'session',
        params: { temperature: 0.7 },
      }).success,
    ).toBe(false);
    expect(
      VIRTUALISM_RPC_SCHEMAS['models/getGenerationParams'].response.parse({
        globalDefaults: { temperature: 0.8 },
        sessionOverrides: { maxTokens: 4096 },
        effective: { temperature: 0.8, maxTokens: 4096 },
      }),
    ).toEqual({
      globalDefaults: { temperature: 0.8 },
      sessionOverrides: { maxTokens: 4096 },
      effective: { temperature: 0.8, maxTokens: 4096 },
    });

    expect(
      VIRTUALISM_RPC_SCHEMAS['models/setDefault'].request.parse({
        provider: 'google',
        model: 'gemini-2.5-pro',
      }),
    ).toEqual({
      provider: 'google',
      model: 'gemini-2.5-pro',
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['models/setDefault'].response.parse({
        provider: 'google',
        model: 'gemini-2.5-pro',
      }),
    ).toEqual({
      provider: 'google',
      model: 'gemini-2.5-pro',
    });

    expect(VIRTUALISM_RPC_SCHEMAS['assets/list'].request.parse({})).toEqual({});
    expect(
      VIRTUALISM_RPC_SCHEMAS['assets/list'].response.parse({
        packages: [
          {
            packageId: '@demo/pack@1.0.0:0123456789ab',
            packageName: '@demo/pack',
            version: '1.0.0',
            track: 'fast-data',
            archiveSha256: VALID_HEX,
            installedAtMs: 1700000000000,
          },
        ],
        layers: [],
        pendingCodeTrust: [],
      }),
    ).toEqual({
      packages: [
        {
          packageId: '@demo/pack@1.0.0:0123456789ab',
          packageName: '@demo/pack',
          version: '1.0.0',
          track: 'fast-data',
          archiveSha256: parseCasSha256(VALID_HEX),
          installedAtMs: 1700000000000,
        },
      ],
      layers: [],
      pendingCodeTrust: [],
    });

    const sampleMedia = mediaAssetSummarySchema.parse({
      sha256: VALID_HEX,
      uri: `cas://sha256/${VALID_HEX}`,
      mimeType: 'image/png',
      sizeBytes: 256,
      label: 'portrait.png',
      tags: ['portrait'],
      createdAtMs: 1700000000000,
    });
    expect(sampleMedia.uri).toBe(formatCasAssetUri(parseCasSha256(VALID_HEX)));

    expect(
      VIRTUALISM_RPC_SCHEMAS['assets/list'].response.parse({
        packages: [],
        layers: [],
        pendingCodeTrust: [],
        media: [sampleMedia],
      }).media,
    ).toEqual([sampleMedia]);

    const listMediaEmpty = VIRTUALISM_RPC_SCHEMAS['assets/listMedia'].request.parse({});
    expect(listMediaEmpty).toEqual({});
    expect(Object.hasOwn(listMediaEmpty, 'projectId')).toBe(false);
    expect(VIRTUALISM_RPC_SCHEMAS['assets/listMedia'].request.parse(undefined)).toEqual({});
    expect(
      VIRTUALISM_RPC_SCHEMAS['assets/listMedia'].request.parse({ projectId: 'proj-a' }),
    ).toEqual({ projectId: parseLayerId('proj-a') });
    expect(
      VIRTUALISM_RPC_SCHEMAS['assets/listMedia'].response.parse({
        media: [sampleMedia],
      }),
    ).toEqual({ media: [sampleMedia] });

    const uploadReqMinimal = VIRTUALISM_RPC_SCHEMAS['assets/uploadMedia'].request.parse({
      label: '  Hero Avatar  ',
      bytesBase64: 'iVBORw0KGgo=',
    });
    expect(uploadReqMinimal).toEqual({
      label: 'Hero Avatar',
      bytesBase64: 'iVBORw0KGgo=',
    });
    expect(Object.hasOwn(uploadReqMinimal, 'mimeType')).toBe(false);
    expect(Object.hasOwn(uploadReqMinimal, 'tags')).toBe(false);
    expect(Object.hasOwn(uploadReqMinimal, 'projectId')).toBe(false);

    expect(
      VIRTUALISM_RPC_SCHEMAS['assets/uploadMedia'].request.parse({
        label: 'Hero Avatar',
        mimeType: ' image/png ',
        bytesBase64: 'iVBORw0KGgo=',
        tags: [' hero ', 'avatar'],
        projectId: 'proj-a',
      }),
    ).toEqual({
      label: 'Hero Avatar',
      mimeType: 'image/png',
      bytesBase64: 'iVBORw0KGgo=',
      tags: ['hero', 'avatar'],
      projectId: parseLayerId('proj-a'),
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['assets/uploadMedia'].response.parse({
        asset: sampleMedia,
        deduplicated: false,
      }),
    ).toEqual({
      asset: sampleMedia,
      deduplicated: false,
    });

    expect(
      VIRTUALISM_RPC_SCHEMAS['assets/approveCodeTrust'].request.parse({
        stagingId: 'stg-1',
        approved: true,
      }),
    ).toEqual({ stagingId: 'stg-1', approved: true });
    expect(
      VIRTUALISM_RPC_SCHEMAS['assets/approveCodeTrust'].response.parse({
        stagingId: 'stg-1',
        status: 'installed',
        packageName: '@community/dice-pack',
      }),
    ).toEqual({
      stagingId: 'stg-1',
      status: 'installed',
      packageName: '@community/dice-pack',
    });

    expect(
      VIRTUALISM_RPC_SCHEMAS['assets/exportBundle'].request.parse({
        format: 'polyglot-poster',
        targetId: 'elena',
        sourceUrl: 'https://example.com/elena.png',
      }),
    ).toEqual({
      format: 'polyglot-poster',
      targetId: parseLayerId('elena'),
      sourceUrl: 'https://example.com/elena.png',
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['assets/exportBundle'].response.parse({
        fileName: 'layer-elena.png',
        mimeType: 'image/png',
        bytesBase64: 'iVBORw0KGgo=',
        sha256: VALID_HEX,
      }),
    ).toEqual({
      fileName: 'layer-elena.png',
      mimeType: 'image/png',
      bytesBase64: 'iVBORw0KGgo=',
      sha256: parseCasSha256(VALID_HEX),
    });

    expect(
      VIRTUALISM_RPC_SCHEMAS['sessions/submitLocalAction'].request.parse({
        sessionId: 'sess-1',
        surfaceId: 'hud-1',
        actionId: 'toggle-torch',
        stateMerge: { torchLit: true },
        summaryForNextTurn: 'Player lit the torch.',
      }).actionId,
    ).toBe('toggle-torch');

    const listCatalogEmpty = VIRTUALISM_RPC_SCHEMAS['sessions/listCatalogMeta'].request.parse({});
    expect(listCatalogEmpty).toEqual({});
    expect(Object.hasOwn(listCatalogEmpty, 'sessionIds')).toBe(false);
    expect(
      VIRTUALISM_RPC_SCHEMAS['sessions/listCatalogMeta'].request.parse({
        sessionIds: ['sess-1'],
      }),
    ).toEqual({ sessionIds: [SessionId('sess-1')] });
    const listCatalogRes = VIRTUALISM_RPC_SCHEMAS['sessions/listCatalogMeta'].response.parse({
      items: [
        {
          sessionId: 'sess-1',
          pinned: true,
          bookmarked: false,
          archived: false,
          deleted: false,
          customTitle: 'Midnight Run',
          scenarioId: 'fog-mystery',
          updatedAtMs: 1700000000000,
        },
        {
          sessionId: 'sess-2',
          pinned: true,
          bookmarked: false,
          archived: false,
          deleted: false,
          lineageRootId: 'sess-1',
          parentSessionId: 'sess-1',
          updatedAtMs: 1700000000100,
        },
      ],
    });
    expect(listCatalogRes.items[0]).toEqual({
      sessionId: SessionId('sess-1'),
      pinned: true,
      bookmarked: false,
      archived: false,
      deleted: false,
      customTitle: 'Midnight Run',
      scenarioId: 'fog-mystery',
      updatedAtMs: 1700000000000,
    });
    expect(Object.hasOwn(listCatalogRes.items[0] ?? {}, 'clusterLabel')).toBe(false);
    expect(Object.hasOwn(listCatalogRes.items[0] ?? {}, 'lineageRootId')).toBe(false);
    expect(Object.hasOwn(listCatalogRes.items[0] ?? {}, 'parentSessionId')).toBe(false);
    expect(listCatalogRes.items[1]).toEqual({
      sessionId: SessionId('sess-2'),
      pinned: true,
      bookmarked: false,
      archived: false,
      deleted: false,
      lineageRootId: SessionId('sess-1'),
      parentSessionId: SessionId('sess-1'),
      updatedAtMs: 1700000000100,
    });

    const updateCatalogReq = VIRTUALISM_RPC_SCHEMAS['sessions/updateCatalogMeta'].request.parse({
      sessionId: 'sess-1',
      pinned: true,
      customTitle: '  Updated Title  ',
      clusterLabel: '   ',
    });
    expect(updateCatalogReq).toEqual({
      sessionId: SessionId('sess-1'),
      pinned: true,
      customTitle: 'Updated Title',
      clusterLabel: null,
    });
    expect(Object.hasOwn(updateCatalogReq, 'archived')).toBe(false);

    expect(
      VIRTUALISM_RPC_SCHEMAS['sessions/delete'].request.parse({
        sessionIds: ['sess-1', 'sess-2'],
      }),
    ).toEqual({
      sessionIds: [SessionId('sess-1'), SessionId('sess-2')],
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['sessions/delete'].response.parse({
        deletedIds: ['sess-1'],
      }),
    ).toEqual({
      deletedIds: [SessionId('sess-1')],
    });

    const swipeRes = VIRTUALISM_RPC_SCHEMAS['branches/swipeTurn'].response.parse({
      sessionId: 'sess-2',
      parentSessionId: 'sess-1',
      lineageRootId: 'sess-1',
      forkTurn: 3,
      forkAnchorSeq: 12,
    });
    expect(swipeRes.forkAnchorSeq).toBe(SessionSeq(12));

    expect(
      VIRTUALISM_RPC_SCHEMAS['branches/editAndForkTurn'].request.parse({
        sessionId: 'sess-1',
        turn: 2,
        editedPrompt: 'I step back.',
      }).editedPrompt,
    ).toBe('I step back.');

    expect(
      VIRTUALISM_RPC_SCHEMAS['branches/listSiblings'].response.parse({
        lineageRootId: 'sess-1',
        turn: 2,
        activeIndex: 0,
        siblings: [
          {
            sessionId: 'sess-1',
            parentSessionId: null,
            forkTurn: 0,
            forkAnchorSeq: 0,
            createdAtMs: 1700000000000,
          },
        ],
      }).siblings,
    ).toHaveLength(1);

    expect(
      VIRTUALISM_RPC_SCHEMAS['diagnostics/turnCache'].response.parse({
        sessionId: 'sess-1',
        diagnostics: [
          {
            turn: 1,
            step: 1,
            provider: 'deepseek',
            model: 'deepseek-chat',
            inputTokens: 1200,
            cacheReadTokens: 0,
            cacheWriteTokens: 1200,
            outputTokens: 320,
            reasoningTokens: 0,
            missAttribution: 'cold-start',
            activatedLoreIds: ['lore-1'],
            activatedRuleIds: [],
          },
        ],
      }).diagnostics[0]?.missAttribution,
    ).toBe('cold-start');

    const roomReq = VIRTUALISM_RPC_SCHEMAS['rooms/sendTurn'].request.parse({
      sessionId: 'room-1',
      prompt: 'Quiet now.',
      visibility: { whisperTo: 'elena' },
    });
    expect(roomReq.visibility).toEqual({ whisperTo: 'elena' });

    expect(
      VIRTUALISM_RPC_SCHEMAS['assets/exportBundle'].request.parse({
        format: 'vlayer',
        targetId: 'elena',
      }),
    ).toEqual({
      format: 'vlayer',
      targetId: parseLayerId('elena'),
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['assets/exportBundle'].request.parse({
        format: 'vrecipe',
        targetId: 'elena',
      }),
    ).toEqual({
      format: 'vrecipe',
      targetId: parseLayerId('elena'),
    });

    expect(
      VIRTUALISM_RPC_SCHEMAS['assets/importFromUrl'].request.parse({
        url: 'https://example.com/pack.vrecipe.json',
        expectedSha256: VALID_HEX,
        targetFolder: 'community/packs',
      }),
    ).toEqual({
      url: 'https://example.com/pack.vrecipe.json',
      expectedSha256: parseCasSha256(VALID_HEX),
      targetFolder: 'community/packs',
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['assets/importFromUrl'].response.parse({
        kind: 'imported-fast',
        packageId: '@demo/pack@1.0.0:0123456789ab',
        packageName: '@demo/pack',
        version: '1.0.0',
        archiveSha256: VALID_HEX,
        layerIds: ['elena'],
        ingestedMediaCount: 0,
        resolvedRemoteInputsCount: 2,
      }),
    ).toMatchObject({ kind: 'imported-fast', resolvedRemoteInputsCount: 2 });
    expect(
      VIRTUALISM_RPC_SCHEMAS['assets/importFromUrl'].response.parse({
        kind: 'rejected',
        reason: { code: 'SSRF_BLOCKED_URL', message: 'Blocked private host' },
      }),
    ).toEqual({
      kind: 'rejected',
      reason: { code: 'SSRF_BLOCKED_URL', message: 'Blocked private host' },
    });

    expect(
      VIRTUALISM_RPC_SCHEMAS['layers/saveBatch'].request.parse({
        layers: [
          { id: 'proj-a', version: '1.0.0', title: 'Project A', kind: 'vrecipe' },
          {
            id: 'proj-a-local',
            version: '1.0.0',
            title: 'Local Brick',
            kind: 'vlayer',
            ownerProjectId: 'proj-a',
          },
        ],
      }).layers,
    ).toHaveLength(2);
    expect(
      VIRTUALISM_RPC_SCHEMAS['layers/saveBatch'].response.parse({
        layers: [{ id: 'proj-a', version: '1.0.0', title: 'Project A', kind: 'vrecipe' }],
      }).layers[0]?.id,
    ).toBe(parseLayerId('proj-a'));

    expect(
      VIRTUALISM_RPC_SCHEMAS['layers/delete'].request.parse({
        layerId: 'proj-a',
        cascadeProjectLocal: true,
      }),
    ).toEqual({
      layerId: parseLayerId('proj-a'),
      cascadeProjectLocal: true,
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['layers/delete'].response.parse({
        deleted: true,
        layerId: 'proj-a',
        deletedLocalLayerIds: ['proj-a-local'],
      }),
    ).toEqual({
      deleted: true,
      layerId: parseLayerId('proj-a'),
      deletedLocalLayerIds: [parseLayerId('proj-a-local')],
    });

    expect(
      VIRTUALISM_RPC_SCHEMAS['layers/moveFolder'].request.parse({
        layerIds: ['elena'],
        folder: 'mistport/characters',
      }),
    ).toEqual({
      layerIds: [parseLayerId('elena')],
      folder: 'mistport/characters',
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['layers/moveFolder'].response.parse({
        updatedCount: 1,
        folder: 'mistport/characters',
      }),
    ).toEqual({
      updatedCount: 1,
      folder: 'mistport/characters',
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['layers/moveFolder'].response.parse({
        updatedCount: 1,
      }),
    ).toEqual({
      updatedCount: 1,
    });

    expect(
      VIRTUALISM_RPC_SCHEMAS['sandbox/testScript'].request.parse({
        code: 'return { data: { ok: true } };',
        args: { dc: 12 },
        tables: { loot: { gold: 10 } },
        permissions: { storage: true, net: ['API.Example.com'] },
      }),
    ).toEqual({
      code: 'return { data: { ok: true } };',
      args: { dc: 12 },
      tables: { loot: { gold: 10 } },
      permissions: { storage: true, net: ['api.example.com'] },
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['sandbox/testScript'].response.parse({
        ok: true,
        data: { roll: 18 },
        nextWorldState: { hp: 20 },
        durationMs: 4.2,
      }),
    ).toEqual({
      ok: true,
      data: { roll: 18 },
      nextWorldState: { hp: 20 },
      durationMs: 4.2,
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['sandbox/testScript'].response.parse({
        ok: false,
        code: 'SANDBOX_TIMEOUT',
        message: 'Exceeded execution budget',
        durationMs: 100,
      }),
    ).toEqual({
      ok: false,
      code: 'SANDBOX_TIMEOUT',
      message: 'Exceeded execution budget',
      durationMs: 100,
    });

    expect(
      VIRTUALISM_RPC_SCHEMAS['sandbox/getPermissions'].request.parse({ targetId: 'elena' }),
    ).toEqual({ targetId: parseLayerId('elena') });
    expect(
      VIRTUALISM_RPC_SCHEMAS['sandbox/setPermissions'].response.parse({
        targetId: 'elena',
        granted: { storage: true, net: ['Example.COM'], llm: false },
      }),
    ).toEqual({
      targetId: parseLayerId('elena'),
      granted: { storage: true, net: ['example.com'], llm: false },
    });

    const studioCreateEmpty = VIRTUALISM_RPC_SCHEMAS['studio/createSession'].request.parse({});
    expect(studioCreateEmpty).toEqual({});
    expect(Object.hasOwn(studioCreateEmpty, 'activeProjectId')).toBe(false);
    expect(
      VIRTUALISM_RPC_SCHEMAS['studio/createSession'].request.parse({
        activeProjectId: 'proj-a',
        focusedLayerId: 'elena',
        title: '  Studio Workbench  ',
        provider: ' deepseek ',
        model: ' deepseek-chat ',
      }),
    ).toEqual({
      activeProjectId: parseLayerId('proj-a'),
      focusedLayerId: parseLayerId('elena'),
      title: 'Studio Workbench',
      provider: 'deepseek',
      model: 'deepseek-chat',
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['studio/createSession'].response.parse({
        sessionId: 'studio-sess-1',
        title: 'Studio Workbench',
      }),
    ).toEqual({
      sessionId: SessionId('studio-sess-1'),
      title: 'Studio Workbench',
    });

    const studioCtxMinimal = VIRTUALISM_RPC_SCHEMAS['studio/setWorkspaceContext'].request.parse({
      sessionId: 'studio-sess-1',
    });
    expect(studioCtxMinimal).toEqual({ sessionId: SessionId('studio-sess-1') });
    expect(Object.hasOwn(studioCtxMinimal, 'activeProjectId')).toBe(false);
    expect(
      VIRTUALISM_RPC_SCHEMAS['studio/setWorkspaceContext'].request.parse({
        sessionId: 'studio-sess-1',
        activeProjectId: 'proj-a',
        focusedLayerId: 'elena',
      }),
    ).toEqual({
      sessionId: SessionId('studio-sess-1'),
      activeProjectId: parseLayerId('proj-a'),
      focusedLayerId: parseLayerId('elena'),
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['studio/setWorkspaceContext'].response.parse({ updated: true }),
    ).toEqual({ updated: true });

    expect(VIRTUALISM_RPC_SCHEMAS['imageGen/getConfig'].request.parse({})).toEqual({});
    const sampleImageConfig = VIRTUALISM_RPC_SCHEMAS['imageGen/getConfig'].response.parse({
      defaultRouteId: 'auto',
      effectiveRouteId: 'google-gemini',
      routes: [
        {
          route: {
            id: 'google-gemini',
            label: 'Google Gemini Image (Nano Banana)',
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
      ],
    });
    expect(sampleImageConfig.effectiveRouteId).toBe('google-gemini');

    const saveRouteReq = VIRTUALISM_RPC_SCHEMAS['imageGen/saveRoute'].request.parse({
      route: sampleImageConfig.routes[0]?.route,
    });
    expect(Object.hasOwn(saveRouteReq, 'setAsDefault')).toBe(false);
    expect(
      VIRTUALISM_RPC_SCHEMAS['imageGen/deleteRoute'].request.parse({ routeId: 'custom-1' }),
    ).toEqual({ routeId: 'custom-1' });
    expect(
      VIRTUALISM_RPC_SCHEMAS['imageGen/setDefaultRoute'].request.parse({
        defaultRouteId: 'auto',
      }),
    ).toEqual({ defaultRouteId: 'auto' });
    expect(
      VIRTUALISM_RPC_SCHEMAS['imageGen/generate'].response.parse({
        asset: sampleMedia,
        routeId: 'google-gemini',
        protocol: 'google-gemini',
        model: 'gemini-2.5-flash-image',
        aspectRatio: '16:9',
        elapsedMs: 410,
      }).routeId,
    ).toBe('google-gemini');

    const syncStatusMinimal = VIRTUALISM_RPC_SCHEMAS[
      'sessions/getScenarioSyncStatus'
    ].response.parse({
      sessionId: 'sess-sync-1',
      canSync: false,
      isOutdated: false,
    });
    expect(syncStatusMinimal).toEqual({
      sessionId: SessionId('sess-sync-1'),
      canSync: false,
      isOutdated: false,
    });
    expect(Object.hasOwn(syncStatusMinimal, 'scenarioId')).toBe(false);
    expect(Object.hasOwn(syncStatusMinimal, 'missingLayerIds')).toBe(false);

    const syncStatusOutdated = VIRTUALISM_RPC_SCHEMAS[
      'sessions/getScenarioSyncStatus'
    ].response.parse({
      sessionId: 'sess-sync-1',
      canSync: true,
      isOutdated: true,
      scenarioId: 'fog-mystery',
      layerOrder: ['clockwork', 'fog-mystery'],
      lockedFingerprint: 'sha256:aaa',
      latestFingerprint: 'sha256:bbb',
    });
    expect(syncStatusOutdated.layerOrder).toEqual([
      parseLayerId('clockwork'),
      parseLayerId('fog-mystery'),
    ]);

    expect(
      VIRTUALISM_RPC_SCHEMAS['sessions/syncScenarioPrompt'].request.parse({
        sessionId: 'sess-sync-1',
      }),
    ).toEqual({ sessionId: SessionId('sess-sync-1') });

    const syncResult = VIRTUALISM_RPC_SCHEMAS['sessions/syncScenarioPrompt'].response.parse({
      sessionId: 'sess-sync-1',
      updated: true,
      scenarioId: 'fog-mystery',
      layerOrder: ['clockwork', 'fog-mystery'],
      activeToolNames: ['commit_turn_effects', 'resolve_mechanic'],
      fingerprint: 'sha256:bbb',
    });
    expect(syncResult.updated).toBe(true);
    expect(syncResult.activeToolNames).toEqual(['commit_turn_effects', 'resolve_mechanic']);

    const regenHexNext = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
    const rootCasUri = formatCasAssetUri(parseCasSha256(VALID_HEX));
    const nextCasUri = formatCasAssetUri(parseCasSha256(regenHexNext));

    const regenReq = VIRTUALISM_RPC_SCHEMAS['sessions/regenerateStoryImage'].request.parse({
      sessionId: 'sess-regen-1',
      turn: 2,
      targetUri: rootCasUri,
      prompt: '  Rainy harbor lantern glow  ',
      negativePrompt: '   ',
      aspectRatio: '16:9',
      label: '  Harbor CG  ',
    });
    expect(regenReq).toEqual({
      sessionId: SessionId('sess-regen-1'),
      turn: 2,
      targetUri: rootCasUri,
      prompt: 'Rainy harbor lantern glow',
      aspectRatio: '16:9',
      label: 'Harbor CG',
    });
    expect(Object.hasOwn(regenReq, 'negativePrompt')).toBe(false);

    const regenRes = VIRTUALISM_RPC_SCHEMAS['sessions/regenerateStoryImage'].response.parse({
      sessionId: 'sess-regen-1',
      rootUri: rootCasUri,
      previousUri: rootCasUri,
      uri: nextCasUri,
      prompt: 'Rainy harbor lantern glow',
      aspectRatio: '16:9',
      label: 'Harbor CG',
      routeId: 'local-comfyui',
      model: '',
    });
    expect(regenRes).toEqual({
      sessionId: SessionId('sess-regen-1'),
      rootUri: rootCasUri,
      previousUri: rootCasUri,
      uri: nextCasUri,
      prompt: 'Rainy harbor lantern glow',
      aspectRatio: '16:9',
      label: 'Harbor CG',
      routeId: 'local-comfyui',
      model: '',
    });
    expect(Object.hasOwn(regenRes, 'negativePrompt')).toBe(false);

    const regenPayload = storyImageRegenPayloadSchema.parse({
      schemaVersion: 1,
      rootUri: rootCasUri,
      previousUri: rootCasUri,
      uri: nextCasUri,
      prompt: 'Rainy harbor lantern glow',
      negativePrompt: 'blurry',
      aspectRatio: '16:9',
      routeId: 'google-gemini',
      model: 'gemini-2.5-flash-image',
      turn: 2,
      createdAtMs: 1700000000000,
    });
    expect(regenPayload).toEqual({
      schemaVersion: 1,
      rootUri: rootCasUri,
      previousUri: rootCasUri,
      uri: nextCasUri,
      prompt: 'Rainy harbor lantern glow',
      negativePrompt: 'blurry',
      aspectRatio: '16:9',
      routeId: 'google-gemini',
      model: 'gemini-2.5-flash-image',
      turn: 2,
      createdAtMs: 1700000000000,
    });
    expect(Object.hasOwn(regenPayload, 'label')).toBe(false);
    expect(Object.hasOwn(regenPayload, 'actors')).toBe(false);
    expect(Object.hasOwn(regenPayload, 'referenceAssets')).toBe(false);

    const workspaceRefUri = parseAssetUri('vt-asset://project/harbor-story/assets/refs/elena.png');
    const regenReqWithRefs = VIRTUALISM_RPC_SCHEMAS['sessions/regenerateStoryImage'].request.parse({
      sessionId: 'sess-regen-1',
      targetUri: rootCasUri,
      prompt: 'Rainy harbor with Elena',
      actors: ['  elena  ', 'marcus:smile'],
      referenceAssets: [workspaceRefUri, rootCasUri],
    });
    expect(regenReqWithRefs).toEqual({
      sessionId: SessionId('sess-regen-1'),
      targetUri: rootCasUri,
      prompt: 'Rainy harbor with Elena',
      actors: ['elena', 'marcus:smile'],
      referenceAssets: [workspaceRefUri, rootCasUri],
    });

    // Explicit empty arrays are preserved on request & payload so callers can clear inherited refs.
    const regenReqCleared = VIRTUALISM_RPC_SCHEMAS['sessions/regenerateStoryImage'].request.parse({
      sessionId: 'sess-regen-1',
      targetUri: rootCasUri,
      prompt: 'Empty harbor without characters',
      actors: [],
      referenceAssets: [],
    });
    expect(regenReqCleared.actors).toEqual([]);
    expect(regenReqCleared.referenceAssets).toEqual([]);

    const regenResWithRefs = VIRTUALISM_RPC_SCHEMAS['sessions/regenerateStoryImage'].response.parse(
      {
        sessionId: 'sess-regen-1',
        rootUri: rootCasUri,
        previousUri: rootCasUri,
        uri: nextCasUri,
        prompt: 'Rainy harbor with Elena',
        aspectRatio: '16:9',
        actors: ['  elena  '],
        referenceAssets: [workspaceRefUri],
        routeId: 'local-comfyui',
        model: 'qwen-image-2.1',
      },
    );
    expect(regenResWithRefs.actors).toEqual(['elena']);
    expect(regenResWithRefs.referenceAssets).toEqual([workspaceRefUri]);

    // Empty arrays are omitted from response.
    const regenResEmptyRefs = VIRTUALISM_RPC_SCHEMAS[
      'sessions/regenerateStoryImage'
    ].response.parse({
      sessionId: 'sess-regen-1',
      rootUri: rootCasUri,
      previousUri: rootCasUri,
      uri: nextCasUri,
      prompt: 'Empty harbor without characters',
      aspectRatio: '16:9',
      actors: [],
      referenceAssets: [],
      routeId: 'local-comfyui',
      model: 'qwen-image-2.1',
    });
    expect(Object.hasOwn(regenResEmptyRefs, 'actors')).toBe(false);
    expect(Object.hasOwn(regenResEmptyRefs, 'referenceAssets')).toBe(false);

    const regenPayloadWithRefs = storyImageRegenPayloadSchema.parse({
      schemaVersion: 1,
      rootUri: rootCasUri,
      previousUri: rootCasUri,
      uri: nextCasUri,
      prompt: 'Rainy harbor with Elena',
      aspectRatio: '16:9',
      actors: ['  elena  '],
      referenceAssets: [workspaceRefUri],
      routeId: 'local-comfyui',
      model: 'qwen-image-2.1',
      createdAtMs: 1700000000000,
    });
    expect(regenPayloadWithRefs.actors).toEqual(['elena']);
    expect(regenPayloadWithRefs.referenceAssets).toEqual([workspaceRefUri]);

    const regenPayloadCleared = storyImageRegenPayloadSchema.parse({
      schemaVersion: 1,
      rootUri: rootCasUri,
      previousUri: rootCasUri,
      uri: nextCasUri,
      prompt: 'Empty harbor',
      aspectRatio: '16:9',
      actors: [],
      referenceAssets: [],
      routeId: 'local-comfyui',
      model: 'qwen-image-2.1',
      createdAtMs: 1700000000000,
    });
    expect(regenPayloadCleared.actors).toEqual([]);
    expect(regenPayloadCleared.referenceAssets).toEqual([]);

    expect(() =>
      VIRTUALISM_RPC_SCHEMAS['sessions/regenerateStoryImage'].request.parse({
        sessionId: 'sess-regen-1',
        targetUri: rootCasUri,
        prompt: 'Invalid empty actor',
        actors: ['   '],
      }),
    ).toThrow();
    expect(() =>
      VIRTUALISM_RPC_SCHEMAS['sessions/regenerateStoryImage'].request.parse({
        sessionId: 'sess-regen-1',
        targetUri: rootCasUri,
        prompt: 'Too many actors',
        actors: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9'],
      }),
    ).toThrow();
    expect(() =>
      VIRTUALISM_RPC_SCHEMAS['sessions/regenerateStoryImage'].request.parse({
        sessionId: 'sess-regen-1',
        targetUri: rootCasUri,
        prompt: 'Too many reference assets',
        referenceAssets: [rootCasUri, nextCasUri, workspaceRefUri, rootCasUri, nextCasUri],
      }),
    ).toThrow();

    expect(() =>
      VIRTUALISM_RPC_SCHEMAS['branches/swipeTurn'].request.parse({
        sessionId: 'sess-1',
        turn: 0,
      }),
    ).toThrow();

    const sampleWorkspaceSnapshot = {
      scope: 'project' as const,
      ownerId: 'fog-mystery',
      revision: 3,
      tree: [],
      compiledLayers: [],
      sourceMap: {
        scope: 'project' as const,
        ownerId: 'fog-mystery',
        manifestPath: 'project.yaml',
        sections: {},
        triggers: {},
        actors: {},
        openings: {},
        tables: {},
        scripts: {},
        uiFiles: [],
      },
      diagnostics: [],
    };
    const readyGitStatus = {
      kind: 'ready' as const,
      scope: 'project' as const,
      ownerId: 'fog-mystery',
      unitDir: '/tmp/workspace/projects/fog-mystery',
      gitVersion: 'git version 2.45.0',
      headSha: 'abcdef1234567890abcdef1234567890abcdef12',
      currentBranch: 'main',
      detached: false,
      aheadCount: 0,
      behindCount: 0,
      dirty: false,
      changes: [{ path: 'prompts/lore.md', status: 'modified' as const }],
      branches: [{ name: 'main', current: true, upstream: 'origin/main' }],
      remotes: [
        {
          name: 'origin',
          fetchUrl: 'https://github.com/org/repo.git',
          pushUrl: 'https://github.com/org/repo.git',
        },
      ],
      recentCommits: [
        {
          sha: 'abcdef1234567890abcdef1234567890abcdef12',
          shortSha: 'abcdef1',
          subject: '[AI] Refine lore section',
          authorName: 'Virtualism Studio',
          committedAtMs: 1700000000000,
          snapshotKind: 'ai-turn' as const,
          studioSessionId: 'vt-studio-1',
          studioTurn: 2,
          preTurnBaseSha: '1234567890abcdef1234567890abcdef12345678',
        },
      ],
    };

    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/getStatus'].request.parse({
        scope: 'project',
        ownerId: 'fog-mystery',
      }),
    ).toEqual({
      scope: 'project',
      ownerId: parseLayerId('fog-mystery'),
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/getStatus'].request.safeParse({
        scope: 'project',
        ownerId: 'fog-mystery',
        limit: 201,
      }).success,
    ).toBe(false);
    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/getStatus'].response.parse({
        kind: 'git-unavailable',
        scope: 'project',
        ownerId: 'fog-mystery',
        unitDir: '/tmp/workspace/projects/fog-mystery',
        reason: 'git binary not found',
      }).kind,
    ).toBe('git-unavailable');
    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/getStatus'].response.parse({
        kind: 'uninitialized',
        scope: 'project',
        ownerId: 'fog-mystery',
        unitDir: '/tmp/workspace/projects/fog-mystery',
        gitVersion: 'git version 2.45.0',
      }).kind,
    ).toBe('uninitialized');
    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/getStatus'].response.parse(readyGitStatus).kind,
    ).toBe('ready');

    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/init'].request.parse({
        scope: 'project',
        ownerId: 'fog-mystery',
        initialBranch: 'main',
      }),
    ).toEqual({
      scope: 'project',
      ownerId: parseLayerId('fog-mystery'),
      initialBranch: 'main',
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/init'].response.parse({ status: readyGitStatus }).status
        .kind,
    ).toBe('ready');

    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/commit'].request.parse({
        scope: 'project',
        ownerId: 'fog-mystery',
        message: 'Manual snapshot',
      }),
    ).toEqual({
      scope: 'project',
      ownerId: parseLayerId('fog-mystery'),
      message: 'Manual snapshot',
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/commit'].response.parse({
        committed: true,
        commitSha: 'abcdef1234567890abcdef1234567890abcdef12',
        status: readyGitStatus,
      }).committed,
    ).toBe(true);

    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/getDiff'].request.parse({
        scope: 'project',
        ownerId: 'fog-mystery',
        target: { kind: 'commit', sha: 'abcdef1' },
      }).target,
    ).toEqual({ kind: 'commit', sha: 'abcdef1' });
    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/getDiff'].response.parse({
        scope: 'project',
        ownerId: 'fog-mystery',
        target: { kind: 'working-tree' },
        files: [
          {
            path: 'prompts/lore.md',
            status: 'modified',
            isBinary: false,
            addedLines: 2,
            removedLines: 1,
            patch: '@@ -1 +1,2 @@\n-old\n+new\n+more',
          },
        ],
        totalAddedLines: 2,
        totalRemovedLines: 1,
      }).totalAddedLines,
    ).toBe(2);

    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/restore'].request.parse({
        scope: 'project',
        ownerId: 'fog-mystery',
        targetSha: 'abcdef1',
      }),
    ).toEqual({
      scope: 'project',
      ownerId: parseLayerId('fog-mystery'),
      targetSha: 'abcdef1',
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/restore'].response.parse({
        restored: true,
        preRestoreCommitSha: '1111111111111111111111111111111111111111',
        restoreCommitSha: '2222222222222222222222222222222222222222',
        status: readyGitStatus,
        workspaceSnapshot: sampleWorkspaceSnapshot,
        workspaceRevision: 4,
      }).restored,
    ).toBe(true);

    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/discardChanges'].request.parse({
        scope: 'project',
        ownerId: 'fog-mystery',
      }),
    ).toEqual({
      scope: 'project',
      ownerId: parseLayerId('fog-mystery'),
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/discardChanges'].response.parse({
        discarded: true,
        status: readyGitStatus,
        workspaceSnapshot: sampleWorkspaceSnapshot,
        workspaceRevision: 5,
      }).discarded,
    ).toBe(true);

    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/checkoutBranch'].request.parse({
        scope: 'project',
        ownerId: 'fog-mystery',
        branch: 'draft-v2',
        create: true,
      }),
    ).toEqual({
      scope: 'project',
      ownerId: parseLayerId('fog-mystery'),
      branch: 'draft-v2',
      create: true,
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/checkoutBranch'].response.parse({
        preSwitchCommitSha: '1111111111111111111111111111111111111111',
        status: readyGitStatus,
        workspaceSnapshot: sampleWorkspaceSnapshot,
        workspaceRevision: 6,
      }).workspaceRevision,
    ).toBe(6);

    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/setRemote'].request.parse({
        scope: 'project',
        ownerId: 'fog-mystery',
        url: 'https://github.com/org/repo.git',
      }),
    ).toEqual({
      scope: 'project',
      ownerId: parseLayerId('fog-mystery'),
      url: 'https://github.com/org/repo.git',
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/setRemote'].response.parse({
        status: readyGitStatus,
      }).status.kind,
    ).toBe('ready');

    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/pull'].request.parse({
        scope: 'project',
        ownerId: 'fog-mystery',
      }),
    ).toEqual({
      scope: 'project',
      ownerId: parseLayerId('fog-mystery'),
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/pull'].response.parse({
        status: readyGitStatus,
        workspaceSnapshot: sampleWorkspaceSnapshot,
        workspaceRevision: 7,
      }).workspaceRevision,
    ).toBe(7);

    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/push'].request.parse({
        scope: 'project',
        ownerId: 'fog-mystery',
      }),
    ).toEqual({
      scope: 'project',
      ownerId: parseLayerId('fog-mystery'),
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['workspaceGit/push'].response.parse({
        status: readyGitStatus,
      }).status.kind,
    ).toBe('ready');
  });

  it('verifies Node 24 DatabaseSync directly satisfies SqliteDatabaseFace without casts', () => {
    const rawDb = new DatabaseSync(':memory:');
    try {
      const dbFace: SqliteDatabaseFace = rawDb;
      dbFace.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)');
      const insert = dbFace.prepare('INSERT INTO items (name) VALUES (?)');
      const runResult = insert.run('lantern');
      expect(Number(runResult.changes)).toBe(1);

      const select = dbFace.prepare('SELECT id, name FROM items WHERE name = ?');
      const row = select.get('lantern');
      expect(row?.['name']).toBe('lantern');
      expect(select.all('lantern')).toHaveLength(1);
    } finally {
      rawDb.close();
    }
  });
});
