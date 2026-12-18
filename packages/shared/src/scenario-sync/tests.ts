import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  formatCasAssetUri,
  parseCasSha256,
  parseCharacterId,
  parseLayerId,
  parseScenarioId,
  SessionId,
} from '../ids.ts';
import type { StateContractDef } from '../manifest.ts';
import type { ScenarioLockPayload } from '../rpc.ts';
import { computeScenarioSyncFingerprint } from '../scenario-sync.ts';
import { canonicalJsonStringify, reconcileWorldStateForScenarioUpdate } from '../state-merge.ts';

const SAMPLE_SHA = parseCasSha256('a'.repeat(64));

function makeBaseLock(): ScenarioLockPayload {
  const elenaId = parseCharacterId('elena');
  return {
    schemaVersion: 1,
    scenarioId: parseScenarioId('fog-mystery'),
    compiledTier0: '<section id="world">Clockwork fog 钟楼迷雾 🌫️</section>',
    characterSnapshots: {
      [elenaId]: {
        id: elenaId,
        version: '1.0.0',
        name: 'Elena',
        persona: { coreIdentity: 'Clockwork detective.' },
        presentation: { avatar: formatCasAssetUri(SAMPLE_SHA), accentHue: 24 },
      },
    },
    mergedStateContract: {
      fields: {
        points: { kind: 'integer', min: 0, max: 100 },
        secretClue: { kind: 'string', visibility: 'secret' },
      },
      initialState: { points: 100, secretClue: 'hidden-v1' },
    },
    initialWorldState: { points: 100, secretClue: 'hidden-v1' },
    selectedOpening: {
      id: 'opening-1',
      title: 'Foggy Pier',
      segments: [{ kind: 'narration', id: 'seg-0', markdown: 'Rain falls.', closed: true }],
    },
    layerOrder: [parseLayerId('clockwork'), parseLayerId('fog-mystery')],
    capabilities: { 'drama-xml': true, mechanics: true },
    hasStateTracking: true,
    triggersSnapshot: [
      {
        id: 'lore:clocktower',
        order: 0,
        content: 'The clocktower chimes at midnight.',
        anchors: ['clocktower'],
        channel: 'lore',
      },
    ],
    tablesSnapshot: { loot: { common: ['brass key'] } },
    scriptsSnapshot: {
      roll: {
        id: 'roll',
        description: 'Roll a check',
        code: 'export default () => ({ ok: true });',
      },
    },
    sandboxUiSnapshot: {
      title: 'Fog HUD',
      mode: 'hud',
      html: '<main>v1</main>',
    },
    permissionsSnapshot: { storage: true },
    activeToolNames: ['commit_turn_effects', 'resolve_mechanic'],
    mode: 'dm',
    tailPlacement: 'after-user',
  };
}

describe('scenario-sync fingerprint and world-state reconciliation', () => {
  it('computes a deterministic FIPS 180-4 SHA-256 fingerprint independent of key order and transport flags', () => {
    const base = makeBaseLock();
    const fp1 = computeScenarioSyncFingerprint(base);
    expect(fp1).toMatch(/^sha256:[0-9a-f]{64}$/);

    // Identical content with preserveWorldState / roomParentSessionId / different key insertion order matches!
    const withTransportFlags: ScenarioLockPayload = {
      ...base,
      preserveWorldState: true,
      roomParentSessionId: SessionId('parent-room-1'),
      capabilities: { mechanics: true, 'drama-xml': true },
      initialWorldState: { secretClue: 'hidden-v1', points: 100 },
    };
    expect(computeScenarioSyncFingerprint(withTransportFlags)).toBe(fp1);

    // Cross-check SHA-256 implementation directly against node:crypto on canonical JSON.
    const expectedHash = createHash('sha256')
      .update(
        canonicalJsonStringify({
          activeToolNames: ['commit_turn_effects', 'resolve_mechanic'],
          capabilities: { 'drama-xml': true, mechanics: true },
          characterSnapshots: {
            elena: {
              id: 'elena',
              name: 'Elena',
              persona: { coreIdentity: 'Clockwork detective.' },
              presentation: { accentHue: 24, avatar: `cas://sha256/${'a'.repeat(64)}` },
              version: '1.0.0',
            },
          },
          compiledTier0: base.compiledTier0,
          hasStateTracking: true,
          initialWorldState: { points: 100, secretClue: 'hidden-v1' },
          layerOrder: ['clockwork', 'fog-mystery'],
          mergedStateContract: {
            fields: {
              points: { kind: 'integer', max: 100, min: 0 },
              secretClue: { kind: 'string', visibility: 'secret' },
            },
            initialState: { points: 100, secretClue: 'hidden-v1' },
          },
          mode: 'dm',
          permissionsSnapshot: { storage: true },
          sandboxUiSnapshot: { html: '<main>v1</main>', mode: 'hud', title: 'Fog HUD' },
          scriptsSnapshot: {
            roll: {
              code: 'export default () => ({ ok: true });',
              description: 'Roll a check',
              id: 'roll',
            },
          },
          tablesSnapshot: { loot: { common: ['brass key'] } },
          triggersSnapshot: [
            {
              anchors: ['clocktower'],
              channel: 'lore',
              content: 'The clocktower chimes at midnight.',
              id: 'lore:clocktower',
              order: 0,
            },
          ],
        }),
      )
      .digest('hex');
    expect(fp1).toBe(`sha256:${expectedHash}`);

    // Changing any tracked prompt, trigger, state, UI, script, capability, or mode field changes the fingerprint.
    expect(
      computeScenarioSyncFingerprint({ ...base, compiledTier0: `${base.compiledTier0}\nExtra` }),
    ).not.toBe(fp1);
    expect(
      computeScenarioSyncFingerprint({
        ...base,
        sandboxUiSnapshot: { title: 'Fog HUD', mode: 'stage', html: '<main>v2</main>' },
      }),
    ).not.toBe(fp1);
    expect(
      computeScenarioSyncFingerprint({
        ...base,
        triggersSnapshot: [],
      }),
    ).not.toBe(fp1);
    expect(computeScenarioSyncFingerprint({ ...base, mode: 'multi-agent' })).not.toBe(fp1);
    expect(
      computeScenarioSyncFingerprint({
        ...base,
        activeToolNames: ['commit_turn_effects'],
      }),
    ).not.toBe(fp1);
  });

  it('reconciles existing worldState by preserving player mutations, never resurrecting deleted collection items, backfilling new defaults, and clamping against updated bounds', () => {
    const v2Contract: StateContractDef = {
      fields: {
        points: { kind: 'integer', min: 0, max: 90 },
        reputation: { kind: 'integer', min: 0, max: 100 },
        profile: {
          kind: 'object',
          properties: {
            name: { kind: 'string' },
            title: { kind: 'string' },
          },
        },
        inventory: {
          kind: 'collection',
          itemFields: {
            qty: { kind: 'integer', min: 0 },
            durability: { kind: 'integer', min: 0, max: 100 },
          },
        },
        secretKey: { kind: 'string', visibility: 'secret' },
      },
      initialState: {
        points: 100,
        reputation: 50,
        profile: { name: 'Unnamed', title: 'Novice' },
        inventory: {
          lantern: { qty: 1, durability: 100 },
          cloak: { qty: 1, durability: 80 },
        },
        secretKey: 'default-secret',
      },
    };

    const existingState = {
      points: 95,
      onboardingDone: true,
      activeTarget: null,
      profile: { name: 'Detective Lin' },
      // Player consumed `lantern`, kept `cloak` (mutated qty=2), and acquired `brass_key`.
      inventory: {
        cloak: { qty: 2 },
        brass_key: { qty: 1 },
      },
      secretKey: 'mutated-secret-from-turn-1',
    };

    const reconciled = reconcileWorldStateForScenarioUpdate(
      existingState,
      v2Contract.initialState,
      v2Contract,
    );

    expect(reconciled).toEqual({
      // Clamped against v2 max=90 while preserving player progress (not reset to initial 100).
      points: 90,
      // Newly added top-level default backfilled.
      reputation: 50,
      // Existing extra flag & explicit null preserved.
      onboardingDone: true,
      activeTarget: null,
      // Existing nested property preserved, new nested default backfilled.
      profile: { name: 'Detective Lin', title: 'Novice' },
      // Deleted `lantern` NOT resurrected; existing `cloak` backfilled with new `durability` default; acquired `brass_key` kept.
      inventory: {
        cloak: { qty: 2, durability: 80 },
        brass_key: { qty: 1 },
      },
      // Existing secret preserved.
      secretKey: 'mutated-secret-from-turn-1',
    });
  });
});
