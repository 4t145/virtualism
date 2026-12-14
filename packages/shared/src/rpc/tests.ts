import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { formatCasAssetUri, parseCasSha256, parseLayerId, SessionId, SessionSeq } from '../ids.ts';
import {
  mediaAssetSummarySchema,
  PLUGIN_RECORD_TYPES,
  type SqliteDatabaseFace,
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
    ]);
  });

  it('validates all 43 /virtualism RPC request and response schemas', () => {
    expect(Object.keys(VIRTUALISM_RPC_SCHEMAS)).toHaveLength(43);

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

    expect(() =>
      VIRTUALISM_RPC_SCHEMAS['branches/swipeTurn'].request.parse({
        sessionId: 'sess-1',
        turn: 0,
      }),
    ).toThrow();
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
