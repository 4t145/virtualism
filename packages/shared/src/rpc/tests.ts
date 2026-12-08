import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { parseCasSha256, SessionId, SessionSeq } from '../ids.ts';
import {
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
    ]);
  });

  it('validates all 20 /virtualism RPC request and response schemas', () => {
    expect(Object.keys(VIRTUALISM_RPC_SCHEMAS)).toHaveLength(20);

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
        worlds: [],
        characters: [],
        scenarios: [],
        overlays: [],
        pendingCodeTrust: [],
      }),
    ).toEqual({
      worlds: [],
      characters: [],
      scenarios: [],
      overlays: [],
      pendingCodeTrust: [],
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
        targetKind: 'character',
        targetId: 'elena',
        sourceUrl: 'https://example.com/elena.png',
      }),
    ).toEqual({
      format: 'polyglot-poster',
      targetKind: 'character',
      targetId: 'elena',
      sourceUrl: 'https://example.com/elena.png',
    });
    expect(
      VIRTUALISM_RPC_SCHEMAS['assets/exportBundle'].response.parse({
        fileName: 'elena.png',
        mimeType: 'image/png',
        bytesBase64: 'iVBORw0KGgo=',
        sha256: VALID_HEX,
      }),
    ).toEqual({
      fileName: 'elena.png',
      mimeType: 'image/png',
      bytesBase64: 'iVBORw0KGgo=',
      sha256: parseCasSha256(VALID_HEX),
    });

    expect(VIRTUALISM_RPC_SCHEMAS['overlays/list'].request.parse({})).toEqual({});
    expect(VIRTUALISM_RPC_SCHEMAS['overlays/list'].response.parse({ overlays: [] })).toEqual({
      overlays: [],
    });

    const sampleOverlay = {
      id: 'local-1',
      version: '1.0.0',
      title: 'Local',
      priority: 1,
      patches: [],
    };
    expect(
      VIRTUALISM_RPC_SCHEMAS['overlays/save'].request.parse({ overlay: sampleOverlay }).overlay.id,
    ).toBe('local-1');
    expect(
      VIRTUALISM_RPC_SCHEMAS['overlays/delete'].request.parse({ overlayId: 'local-1' }).overlayId,
    ).toBe('local-1');

    const createReq = VIRTUALISM_RPC_SCHEMAS['sessions/createFromScenario'].request.parse({
      scenarioId: 'spire-arrival',
      overlayIds: ['local-1'],
    });
    expect(createReq.scenarioId).toBe('spire-arrival');
    expect(
      VIRTUALISM_RPC_SCHEMAS['sessions/createFromScenario'].response.parse({
        sessionId: 'sess-1',
        scenarioId: 'spire-arrival',
        mode: 'dm',
      }).sessionId,
    ).toBe(SessionId('sess-1'));

    expect(
      VIRTUALISM_RPC_SCHEMAS['sessions/submitLocalAction'].request.parse({
        sessionId: 'sess-1',
        surfaceId: 'hud-1',
        actionId: 'toggle-torch',
        stateMerge: { torchLit: true },
        summaryForNextTurn: 'Player lit the torch.',
      }).actionId,
    ).toBe('toggle-torch');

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
