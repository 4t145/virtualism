import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import {
  evaluateWhen,
  extractCasSha256,
  foldLayerStack,
  linearizeLayerIncludes,
  mergeWorldState,
  parseLayerId,
  projectPublicStateView,
} from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import { VirtualismDbService } from '../db.ts';
import { VirtualismAssetsService } from '../service.ts';
import {
  buildStarterPackArchiveBytes,
  ensureStarterPackSeeded,
  STARTER_COMPANION_LAYER_ID,
  STARTER_DM_SCENARIO_ID,
  STARTER_DND_CAMPAIGN_RECIPE_ID,
  STARTER_DND_PALADIN_LAYER_ID,
  STARTER_DND_RULES_LAYER_ID,
  STARTER_DND_SERAPHINA_LAYER_ID,
  STARTER_DND_WIZARD_LAYER_ID,
  STARTER_DND_WORLD_LAYER_ID,
  STARTER_ELENA_ID,
  STARTER_KESTER_ID,
  STARTER_LIN_WAN_ID,
  STARTER_ROOM_SCENARIO_ID,
  STARTER_SERAPHINA_ID,
  STARTER_WORLD_ID,
} from '../starter-pack.ts';

describe('built-in Mistport & D&D 5e starter pack (packages/assets/src/starter-pack.ts)', () => {
  it('admits fast-data starter bundle with Mistport, Lin Wan, and modular 5-layer + recipe D&D 5e campaign, and is idempotent', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vt-starter-pack-'));
    const ctx = new Context();
    try {
      const db = new VirtualismDbService(ctx, { dbPath: join(dir, 'starter.sqlite') });
      const assets = new VirtualismAssetsService(ctx, { db, rootDir: dir });
      const signal = new AbortController().signal;

      expect(buildStarterPackArchiveBytes().byteLength).toBeGreaterThan(500);

      const firstOutcome = await ensureStarterPackSeeded(assets, signal);
      expect(firstOutcome).not.toBeNull();
      expect(firstOutcome?.kind).toBe('imported-fast');

      const catalog = assets.listAssets();
      expect(catalog.worlds.map((w) => w.id)).toEqual([STARTER_WORLD_ID]);
      expect(catalog.characters.map((c) => c.id)).toEqual([STARTER_ELENA_ID, STARTER_KESTER_ID]);
      expect(catalog.scenarios.map((s) => s.id)).toEqual([
        STARTER_DM_SCENARIO_ID,
        STARTER_ROOM_SCENARIO_ID,
      ]);

      const elena = assets.getCharacter(STARTER_ELENA_ID);
      expect(elena).toBeDefined();
      if (elena === undefined) {
        throw new Error('Expected starter character elena to exist');
      }
      const elenaAvatarSha = extractCasSha256(elena.presentation.avatar);
      const casRead = await assets.readCasAsset(elenaAvatarSha, signal);
      expect(casRead?.mimeType).toBe('image/svg+xml');

      // Built-in 1v1 Companion layer lin-wan-companion seeded with 0 capabilities, sanitized avatar, and natural-language cue triggers
      const companion = assets.getLayer(STARTER_COMPANION_LAYER_ID);
      expect(companion).toBeDefined();
      expect(companion?.archetype).toBe('persona');
      expect(companion?.capabilities).toEqual({});
      expect(companion?.state).toBeUndefined();
      expect(companion?.triggers?.['memory:rainy-bus-stop']?.cue).toBeTruthy();
      expect(companion?.triggers?.['memory:rainy-bus-stop']?.anchors).toBeUndefined();
      expect(companion?.triggers?.['memory:hot-cocoa']?.cue).toBeTruthy();
      const linWanActor = companion?.actors?.[STARTER_LIN_WAN_ID];
      expect(linWanActor).toBeDefined();
      if (linWanActor !== undefined && linWanActor !== null) {
        const linWanCas = await assets.readCasAsset(
          extractCasSha256(linWanActor.presentation.avatar),
          signal,
        );
        expect(linWanCas?.mimeType).toBe('image/svg+xml');
      }
      expect(catalog.layers?.some((l) => l.id === STARTER_COMPANION_LAYER_ID)).toBe(true);
      expect(catalog.layers?.some((l) => l.id === parseLayerId(STARTER_DM_SCENARIO_ID))).toBe(true);

      // Verify all 6 D&D 5e layers + recipe exist with expected archetypes
      const dndRules = assets.getLayer(STARTER_DND_RULES_LAYER_ID);
      const dndPaladin = assets.getLayer(STARTER_DND_PALADIN_LAYER_ID);
      const dndWizard = assets.getLayer(STARTER_DND_WIZARD_LAYER_ID);
      const dndSeraphina = assets.getLayer(STARTER_DND_SERAPHINA_LAYER_ID);
      const dndWorld = assets.getLayer(STARTER_DND_WORLD_LAYER_ID);
      const dndRecipe = assets.getLayer(STARTER_DND_CAMPAIGN_RECIPE_ID);

      expect(dndRules?.archetype).toBe('rules');
      expect(dndPaladin?.archetype).toBe('preset');
      expect(dndWizard?.archetype).toBe('preset');
      expect(dndSeraphina?.archetype).toBe('persona');
      expect(dndWorld?.archetype).toBe('lore');
      expect(dndRecipe?.archetype).toBe('recipe');

      // Verify Seraphina sanitized SVG avatar ingested into CAS
      const seraphinaActor = dndSeraphina?.actors?.[STARTER_SERAPHINA_ID];
      expect(seraphinaActor).toBeDefined();
      if (seraphinaActor !== undefined && seraphinaActor !== null) {
        expect(seraphinaActor.presentation.accentHue).toBe(152);
        const seraphinaCas = await assets.readCasAsset(
          extractCasSha256(seraphinaActor.presentation.avatar),
          signal,
        );
        expect(seraphinaCas?.mimeType).toBe('image/svg+xml');
      }

      // Linearize and fold the ready-to-play D&D 5e recipe (defaults to Valen Paladin)
      const orderedPaladin = linearizeLayerIncludes([STARTER_DND_CAMPAIGN_RECIPE_ID], (id) =>
        assets.getLayer(id),
      );
      expect(orderedPaladin.map((l) => l.id)).toEqual([
        STARTER_DND_RULES_LAYER_ID,
        STARTER_DND_WORLD_LAYER_ID,
        STARTER_DND_SERAPHINA_LAYER_ID,
        STARTER_DND_PALADIN_LAYER_ID,
        STARTER_DND_CAMPAIGN_RECIPE_ID,
      ]);

      const foldedPaladin = foldLayerStack(orderedPaladin);
      expect(foldedPaladin.hasStateTracking).toBe(true);
      expect(foldedPaladin.activeToolNames).toEqual([
        'commit_turn_effects',
        'render_a2ui',
        'resolve_mechanic',
      ]);
      expect(foldedPaladin.openings.map((o) => o.id)).toEqual([
        'opening-citadel-gate',
        'opening-bridge-ambush',
      ]);
      expect(foldedPaladin.playerPersona?.name).toContain('瓦伦');
      expect(foldedPaladin.initialWorldState['pc']).toMatchObject({
        name: '瓦伦',
        hp: 28,
        maxHp: 28,
        ac: 18,
        spellSlots1: 3,
        maxSpellSlots1: 3,
      });

      // Verify secret fields are stripped from public worldState view
      const publicView = projectPublicStateView(
        foldedPaladin.initialWorldState,
        foldedPaladin.stateContract,
      );
      expect(Object.hasOwn(publicView, 'secrets')).toBe(false);
      expect(foldedPaladin.initialWorldState['secrets']).toMatchObject({
        starRuneWord: 'ASTRAL-DAWN-7',
        bossPhylacteryCracked: false,
      });

      // Verify all trigger guards parse cleanly via evaluateWhen, and ambush opening activates combat loop
      for (const trigger of foldedPaladin.triggers) {
        if (trigger.guard !== undefined) {
          const evalRes = evaluateWhen(trigger.guard, {
            state: foldedPaladin.initialWorldState,
            turn: 1,
          });
          expect(evalRes.ok, `Guard "${trigger.guard}" on ${trigger.id} must be valid`).toBe(true);
        }
      }
      const ambushOpening = foldedPaladin.openings.find((o) => o.id === 'opening-bridge-ambush');
      expect(ambushOpening?.stateOverrides).toBeDefined();
      if (ambushOpening?.stateOverrides !== undefined) {
        const ambushState = mergeWorldState(
          foldedPaladin.initialWorldState,
          ambushOpening.stateOverrides,
          foldedPaladin.stateContract,
          { allowSecretWrites: true },
        ).nextState;
        const combatRule = foldedPaladin.triggers.find((t) => t.id === 'rule:dnd-combat-loop');
        expect(combatRule?.guard).toBeDefined();
        if (combatRule?.guard !== undefined) {
          expect(evaluateWhen(combatRule.guard, { state: ambushState, turn: 1 })).toEqual({
            ok: true,
            matched: true,
          });
        }
        expect(ambushState['combat']).toMatchObject({
          active: true,
          round: 1,
          zone: '坍塌吊桥',
        });
      }

      // Swapping Valen Paladin -> Lyra Wizard cleanly replaces playerPersona, pc:sheet, and pc stats!
      const orderedWizard = linearizeLayerIncludes(
        [
          STARTER_DND_RULES_LAYER_ID,
          STARTER_DND_WORLD_LAYER_ID,
          STARTER_DND_SERAPHINA_LAYER_ID,
          STARTER_DND_WIZARD_LAYER_ID,
        ],
        (id) => assets.getLayer(id),
      );
      const foldedWizard = foldLayerStack(orderedWizard);
      expect(foldedWizard.playerPersona?.name).toContain('莱拉');
      expect(foldedWizard.initialWorldState['pc']).toMatchObject({
        name: '莱拉',
        hp: 20,
        maxHp: 20,
        ac: 15,
        spellSlots1: 4,
        maxSpellSlots1: 4,
        abilities: { str: 8, dex: 14, con: 14, int: 17, wis: 13, cha: 12 },
      });
      const wizardSheet = foldedWizard.sections.find((s) => s.id === 'pc:sheet');
      expect(wizardSheet?.content).toContain('莱拉');
      expect(wizardSheet?.content).toContain('火焰箭');

      // Second invocation must be a no-op once seeded
      const secondOutcome = await ensureStarterPackSeeded(assets, signal);
      expect(secondOutcome).toBeNull();

      // Deleting only the D&D recipe while Mistport remains simulates an older installation -> incremental upgrade!
      expect(assets.deleteLayer(STARTER_DND_CAMPAIGN_RECIPE_ID)).toBe(true);
      expect(assets.getLayer(STARTER_DND_CAMPAIGN_RECIPE_ID)).toBeUndefined();
      const upgradeOutcome = await ensureStarterPackSeeded(assets, signal);
      expect(upgradeOutcome?.kind).toBe('imported-fast');
      expect(assets.getLayer(STARTER_DND_CAMPAIGN_RECIPE_ID)?.archetype).toBe('recipe');
      expect(await ensureStarterPackSeeded(assets, signal)).toBeNull();

      db.close();
    } finally {
      await ctx.fiber.dispose();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('does not overwrite a non-starter custom user catalog', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vt-starter-custom-'));
    const ctx = new Context();
    try {
      const db = new VirtualismDbService(ctx, { dbPath: join(dir, 'custom.sqlite') });
      const assets = new VirtualismAssetsService(ctx, { db, rootDir: dir });
      const signal = new AbortController().signal;

      assets.saveLayer({
        id: parseLayerId('custom-user-layer'),
        version: '1.0.0',
        title: 'Custom User Layer',
        archetype: 'persona',
      });

      const outcome = await ensureStarterPackSeeded(assets, signal);
      expect(outcome).toBeNull();
      expect(assets.getLayer(STARTER_DND_CAMPAIGN_RECIPE_ID)).toBeUndefined();

      db.close();
    } finally {
      await ctx.fiber.dispose();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
