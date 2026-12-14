import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Script } from 'node:vm';
import { Context } from '@deepseek-ai/cordis';
import { VirtualismAssetsService, VirtualismDbService } from '@virtualism/assets';
import {
  buildNarrativeImmunityLayer,
  NARRATIVE_IMMUNITY_LAYER_ID,
  seedFrameLayer,
} from '@virtualism/layer-frame';
import {
  type AssetUri,
  BUILTIN_CAPABILITY_IDS,
  evaluateWhen,
  type FoldedLayerComposition,
  foldLayerStack,
  hasStageNarrativeBridge,
  isPlainObject,
  isPlayableLayer,
  type JsonObject,
  type JsonValue,
  jsonObjectSchema,
  type LayerId,
  linearizeLayerIncludes,
  type PromptLayerDef,
  parseCasAssetUri,
  parseLayerId,
  parseWorkspaceRelPath,
  projectPublicStateView,
  readCastCapability,
  readOpeningsCapability,
  type StateContractDef,
} from '@virtualism/shared';
import { SandboxRuntime } from '@virtualism/state-mechanics';
import { Window } from 'happy-dom';
import { describe, expect, it } from 'vitest';
import * as showcasePlugin from './index.ts';
import {
  buildShowcaseLayers,
  buildStageHtml,
  CAST_LAYER_ID,
  ENGINE_LAYER_ID,
  loadShowcaseArtBytes,
  MECHANIC_IDS,
  type PortraitUris,
  RECIPE_LAYER_ID,
  SHOWCASE_LAYER_IDS,
  SHOWCASE_MODULE_FOLDER,
  SHOWCASE_PORTRAITS,
  SHOWCASE_RECIPE_FOLDER,
  SHOWCASE_STAGE_ART,
  SHOWCASE_VERSION,
  STAGE_HTML,
  type StageArtUris,
  seedShowcase,
  WORLD_LAYER_ID,
} from './index.ts';

const FAKE_PORTRAITS: PortraitUris = {
  peizhao: parseCasAssetUri(`cas://sha256/${'a'.repeat(64)}`),
  alou: parseCasAssetUri(`cas://sha256/${'b'.repeat(64)}`),
  xieyun: parseCasAssetUri(`cas://sha256/${'c'.repeat(64)}`),
};

const FAKE_STAGE_ART: StageArtUris = {
  changanMap: parseCasAssetUri(`cas://sha256/${'d'.repeat(64)}`),
  lanternScroll: parseCasAssetUri(`cas://sha256/${'e'.repeat(64)}`),
};

function assertWebpMagicBytes(bytes: Uint8Array | undefined): void {
  expect(bytes).toBeDefined();
  if (bytes === undefined) {
    return;
  }
  expect(bytes.byteLength).toBeGreaterThan(12);
  const riff = new TextDecoder().decode(bytes.subarray(0, 4));
  const webp = new TextDecoder().decode(bytes.subarray(8, 12));
  expect(riff).toBe('RIFF');
  expect(webp).toBe('WEBP');
}

function at(value: JsonValue | undefined, ...path: readonly string[]): JsonValue | undefined {
  let cursor = value;
  for (const key of path) {
    if (!isPlainObject(cursor) || !Object.hasOwn(cursor, key)) {
      return undefined;
    }
    cursor = cursor[key];
  }
  return cursor;
}

function requireContract(folded: FoldedLayerComposition): StateContractDef {
  if (folded.stateContract === undefined) {
    throw new Error('showcase must declare a state contract');
  }
  return folded.stateContract;
}

function foldInMemory(): FoldedLayerComposition {
  const byId = new Map<LayerId, PromptLayerDef>();
  for (const layer of [
    buildNarrativeImmunityLayer(),
    ...buildShowcaseLayers(FAKE_PORTRAITS, FAKE_STAGE_ART),
  ]) {
    byId.set(layer.id, layer);
  }
  return foldLayerStack(linearizeLayerIncludes([RECIPE_LAYER_ID], (id) => byId.get(id)));
}

async function withAssets(
  run: (
    assets: VirtualismAssetsService,
    ctx: Context,
    signal: AbortSignal,
    db: VirtualismDbService,
  ) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'vt-showcase-changan-'));
  const ctx = new Context();
  const db = new VirtualismDbService(ctx, { dbPath: join(dir, 'showcase.sqlite') });
  try {
    const assets = new VirtualismAssetsService(ctx, { db, rootDir: dir });
    await run(assets, ctx, new AbortController().signal, db);
  } finally {
    db.close();
    await ctx.fiber.dispose();
    await rm(dir, { recursive: true, force: true });
  }
}

describe('@virtualism/showcase-changan seeding & composition', () => {
  it('loads all 5 bundled WebP assets from disk with valid RIFF/WEBP magic headers', async () => {
    const signal = new AbortController().signal;
    const allSources = [
      SHOWCASE_PORTRAITS.peizhao,
      SHOWCASE_PORTRAITS.alou,
      SHOWCASE_PORTRAITS.xieyun,
      SHOWCASE_STAGE_ART.changanMap,
      SHOWCASE_STAGE_ART.lanternScroll,
    ];
    for (const source of allSources) {
      const bytes = await loadShowcaseArtBytes(source, signal);
      assertWebpMagicBytes(bytes);
    }
  });

  it('seeds 3 vlayer modules, 1 vrecipe, and 5 CAS WebP assets idempotently and upgrades 1.0.0 seeds', async () => {
    expect(SHOWCASE_VERSION).toBe('2.0.0');
    await withAssets(async (assets, _ctx, signal) => {
      seedFrameLayer(assets);
      const first = await seedShowcase(assets, signal);
      expect(first.kind).toBe('seeded');
      if (first.kind !== 'seeded') {
        return;
      }

      for (const id of [ENGINE_LAYER_ID, WORLD_LAYER_ID, CAST_LAYER_ID]) {
        const layer = assets.getLayer(id);
        expect(layer?.kind).toBe('vlayer');
        expect(layer?.folder).toBe(SHOWCASE_MODULE_FOLDER);
        expect(layer?.version).toBe(SHOWCASE_VERSION);
        expect(layer !== undefined && isPlayableLayer(layer)).toBe(false);
      }
      const recipe = assets.getLayer(RECIPE_LAYER_ID);
      expect(recipe?.kind).toBe('vrecipe');
      expect(recipe?.folder).toBe(SHOWCASE_RECIPE_FOLDER);
      expect(recipe?.title).toBe('长安十二刻 · 上元灯劫');
      expect(recipe?.includes).toEqual([
        NARRATIVE_IMMUNITY_LAYER_ID,
        ENGINE_LAYER_ID,
        WORLD_LAYER_ID,
        CAST_LAYER_ID,
      ]);
      expect(recipe !== undefined && isPlayableLayer(recipe)).toBe(true);
      expect(recipe?.sandboxUi?.entryPath).toBe('ui/index.html');
      expect(recipe?.sandboxUi?.assetAliases?.['../assets/stage/changan-map.webp']).toBe(
        first.stageArt.changanMap,
      );
      expect(recipe?.sandboxUi?.assetAliases?.['../assets/stage/lantern-scroll.webp']).toBe(
        first.stageArt.lanternScroll,
      );
      expect(recipe?.sandboxUi?.html).toContain('data-vt-source="ui/style.css"');
      expect(recipe?.sandboxUi?.html).toContain('data-vt-source="ui/stage.js"');

      // Verify true multi-file `ui/{index.html,style.css,stage.js}` layout on disk!
      const rawIndexFile = await assets.readWorkspaceFile(
        'project',
        RECIPE_LAYER_ID,
        parseWorkspaceRelPath('ui/index.html'),
        signal,
      );
      expect(rawIndexFile.kind).toBe('text');
      if (rawIndexFile.kind === 'text') {
        expect(rawIndexFile.content).toContain('<link rel="stylesheet" href="./style.css">');
        expect(rawIndexFile.content).toContain('<script src="./stage.js"></script>');
      }

      const cast = readCastCapability(assets.getLayer(CAST_LAYER_ID)?.capabilities);
      expect(Object.keys(cast.actors).sort()).toEqual(['alou', 'peizhao', 'xieyun']);
      for (const actor of Object.values(cast.actors)) {
        const avatar = actor?.presentation.avatar;
        expect(avatar).toMatch(
          /^vt-asset:\/\/module\/changan-cast-suspects\/assets\/portraits\/[a-z]+\.webp$/,
        );
        if (avatar !== undefined) {
          const stored = await assets.readAsset(avatar, signal);
          expect(stored?.mimeType).toBe('image/webp');
          assertWebpMagicBytes(stored?.bytes);
        }
      }
      for (const stageUri of [first.stageArt.changanMap, first.stageArt.lanternScroll]) {
        expect(stageUri).toMatch(
          /^vt-asset:\/\/project\/changan-shichen-lantern-case\/assets\/stage\/[a-z-]+\.webp$/,
        );
        const stored = await assets.readAsset(stageUri, signal);
        expect(stored?.mimeType).toBe('image/webp');
        assertWebpMagicBytes(stored?.bytes);
      }

      const media = await assets.listMediaAssets(signal);
      expect(media.filter((m) => m.mimeType === 'image/webp')).toHaveLength(5);
      for (const item of media) {
        expect(item.projectIds).toContain(RECIPE_LAYER_ID);
      }
      expect(await assets.listMediaAssets(signal, { projectId: RECIPE_LAYER_ID })).toHaveLength(5);
      expect(
        await assets.listMediaAssets(signal, { projectId: parseLayerId('unrelated-project') }),
      ).toEqual([]);

      expect(await seedShowcase(assets, signal)).toEqual({ kind: 'current' });
      const forced = await seedShowcase(assets, signal, { force: true });
      expect(forced.kind).toBe('seeded');
      expect(await assets.listMediaAssets(signal)).toHaveLength(5);

      // Upgrading an older 1.0.0 seed re-seeds all 4 layers to 2.0.0 idempotently.
      for (const id of SHOWCASE_LAYER_IDS) {
        const existing = assets.getLayer(id);
        if (existing !== undefined) {
          assets.saveLayer({ ...existing, version: '1.0.0' });
        }
      }
      const upgraded = await seedShowcase(assets, signal);
      expect(upgraded.kind).toBe('seeded');
      for (const id of SHOWCASE_LAYER_IDS) {
        expect(assets.getLayer(id)?.version).toBe('2.0.0');
      }
      expect(await seedShowcase(assets, signal)).toEqual({ kind: 'current' });
      expect(await assets.listMediaAssets(signal)).toHaveLength(5);

      // The stored stack folds cleanly on top of the stdlib narrative frame.
      const folded = foldLayerStack(
        linearizeLayerIncludes([RECIPE_LAYER_ID], (id) => assets.getLayer(id)),
      );
      expect(folded.layerOrder).toEqual([
        NARRATIVE_IMMUNITY_LAYER_ID,
        ENGINE_LAYER_ID,
        WORLD_LAYER_ID,
        CAST_LAYER_ID,
        RECIPE_LAYER_ID,
      ]);
      expect(folded.activeToolNames).toEqual(['commit_turn_effects', 'resolve_mechanic']);
      expect(Object.keys(folded.scripts).sort()).toEqual(
        [MECHANIC_IDS.closeCase, MECHANIC_IDS.confront, MECHANIC_IDS.investigate].sort(),
      );
      expect(Object.keys(folded.tables).sort()).toEqual([
        'shichen_timeline',
        'ward_investigation_catalog',
      ]);
      expect(folded.sandboxUi?.mode).toBe('stage');
      expect(folded.sandboxUi?.title).toBe('靖安司案牍沙盘');
      expect(folded.capabilities[BUILTIN_CAPABILITY_IDS.dramaXml]).toBe(true);
      expect(readOpeningsCapability(folded.capabilities).map((o) => o.id)).toEqual([
        'opening_jingansi_urgent',
        'opening_xishi_rain',
      ]);
      expect(Object.keys(readCastCapability(folded.capabilities).actors).sort()).toEqual([
        'alou',
        'peizhao',
        'xieyun',
      ]);
      expect(folded.triggers.filter((t) => t.channel === 'lore')).toHaveLength(8);
      for (const trigger of folded.triggers) {
        if (trigger.guard !== undefined) {
          expect(evaluateWhen(trigger.guard, { state: folded.initialWorldState, turn: 1 }).ok).toBe(
            true,
          );
        }
      }
      expect(folded.sections.some((s) => s.id === 'changan:tool-protocol')).toBe(true);
    });
  });

  it('seeds on Cordis mount and honours disposal', async () => {
    await withAssets(async (assets, ctx) => {
      const fork = ctx.plugin(showcasePlugin, {});
      await fork.await();
      for (let attempt = 0; attempt < 80; attempt += 1) {
        if (SHOWCASE_LAYER_IDS.every((id) => assets.getLayer(id) !== undefined)) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(assets.getLayer(RECIPE_LAYER_ID)?.kind).toBe('vrecipe');
      expect(assets.getLayer(RECIPE_LAYER_ID)?.version).toBe(SHOWCASE_VERSION);
      await fork.dispose();
    });
  });

  it('keeps the dark-box caseTruth out of every public projection', () => {
    const folded = foldInMemory();
    const contract = folded.stateContract;
    expect(contract?.fields['caseTruth']?.visibility).toBe('secret');
    const publicView = projectPublicStateView(folded.initialWorldState, contract);
    expect(Object.keys(publicView).sort()).toEqual([
      'clues',
      'dossier',
      'shichen',
      'suspects',
      'wards',
    ]);
    expect(JSON.stringify(publicView)).not.toContain('陇右烽燧孤军案的遗孤');
    expect(at(folded.initialWorldState, 'caseTruth', 'culpritId')).toBe('peizhao');
    expect(Object.keys(at(publicView, 'wards') ?? {})).toHaveLength(5);
    expect(Object.keys(at(publicView, 'clues') ?? {}).sort()).toEqual([
      'clue_manifest',
      'clue_tally',
    ]);
  });
});

describe('@virtualism/showcase-changan sandbox mechanics', () => {
  const folded = foldInMemory();
  const contract: StateContractDef = requireContract(folded);
  const scriptCode = (id: string): string => {
    const script = folded.scripts[id];
    if (script === undefined) {
      throw new Error(`missing script ${id}`);
    }
    return script.code;
  };

  async function withRuntime(
    run: (
      call: (id: string, args: JsonObject, state: JsonObject) => Promise<Step>,
    ) => Promise<void>,
  ): Promise<void> {
    const dir = await mkdtemp(join(tmpdir(), 'vt-showcase-sandbox-'));
    const ctx = new Context();
    const db = new VirtualismDbService(ctx, { dbPath: join(dir, 'sandbox.sqlite') });
    try {
      const runtime = new SandboxRuntime({ db });
      const signal = new AbortController().signal;
      await run(async (id, args, state) => {
        const res = await runtime.handleTestScript(
          {
            code: scriptCode(id),
            args,
            worldState: state,
            stateContract: contract,
            tables: folded.tables,
            seed: `showcase-${id}`,
          },
          signal,
        );
        if (!res.ok) {
          throw new Error(`${id} failed: ${res.code} ${res.message}`);
        }
        return { data: res.data, next: res.nextWorldState };
      });
    } finally {
      db.close();
      await ctx.fiber.dispose();
      await rm(dir, { recursive: true, force: true });
    }
  }

  interface Step {
    readonly data: JsonObject;
    readonly next: JsonObject;
  }

  it('shichen_investigate advances the water-clock and unlocks the ward clue', async () => {
    await withRuntime(async (call) => {
      const { data, next } = await call(
        MECHANIC_IDS.investigate,
        { wardId: 'huaiyuan', method: 'search' },
        folded.initialWorldState,
      );
      expect(data['ok']).toBe(true);
      expect(at(data, 'roll', 'dice')).toBe('2d6');
      expect(at(data, 'clue', 'id')).toBe('clue_canal_sluice');
      expect(at(next, 'shichen', 'remainingQuarters')).toBe(11);
      expect(at(next, 'shichen', 'quarterName')).toBe('戌初初刻');
      expect(at(next, 'shichen', 'currentWard')).toBe('huaiyuan');
      expect(at(next, 'wards', 'huaiyuan', 'inspected')).toBe(true);
      expect(at(next, 'clues', 'clue_canal_sluice', 'sourceWard')).toBe('huaiyuan');
      expect(JSON.stringify(data)).not.toContain('caseTruth');

      const revisit = await call(MECHANIC_IDS.investigate, { wardId: 'huaiyuan' }, next);
      expect(revisit.data['repeatVisit']).toBe(true);
      expect(at(revisit.next, 'shichen', 'remainingQuarters')).toBe(10);

      const unknown = await call(MECHANIC_IDS.investigate, { wardId: 'daminggong' }, next);
      expect(unknown.data['ok']).toBe(false);
      expect(unknown.data['reason']).toBe('unknown_ward');
    });
  });

  it('shichen_confront breaks lies from the dark box and gates the tally against peizhao', async () => {
    await withRuntime(async (call) => {
      const early = await call(
        MECHANIC_IDS.confront,
        { suspectId: 'peizhao', clueId: 'clue_tally' },
        folded.initialWorldState,
      );
      expect(early.data['matched']).toBe(false);
      expect(at(early.next, 'shichen', 'remainingQuarters')).toBe(11);
      expect(at(early.next, 'dossier', 'composure')).toBe(90);

      const alou = await call(
        MECHANIC_IDS.confront,
        { suspectId: 'alou', clueId: 'clue_manifest' },
        early.next,
      );
      expect(alou.data['matched']).toBe(true);
      expect(String(alou.data['secretTruthUnlocked'])).toContain('怀远坊');
      expect(at(alou.next, 'suspects', 'alou', 'contradictionBroken')).toBe(true);
      expect(at(alou.next, 'dossier', 'breakthroughs')).toBe(1);
      expect(at(alou.next, 'clues', 'clue_nitre_seal', 'verified')).toBe(true);
      expect(at(alou.next, 'wards', 'huaiyuan', 'status')).toBe('新线索指向此处');
      expect(at(alou.next, 'shichen', 'remainingQuarters')).toBe(11);

      const peizhao = await call(
        MECHANIC_IDS.confront,
        { suspectId: 'peizhao', clueId: 'clue_tally' },
        alou.next,
      );
      expect(peizhao.data['matched']).toBe(true);
      expect(at(peizhao.next, 'suspects', 'peizhao', 'contradictionBroken')).toBe(true);
      expect(at(peizhao.next, 'suspects', 'peizhao', 'suspicion')).toBe(100);
      expect(at(peizhao.next, 'dossier', 'breakthroughs')).toBe(2);

      const publicView = projectPublicStateView(peizhao.next, contract);
      expect(publicView['caseTruth']).toBeUndefined();
      expect(at(peizhao.next, 'caseTruth', 'culpritId')).toBe('peizhao');

      const missing = await call(
        MECHANIC_IDS.confront,
        { suspectId: 'xieyun', clueId: 'clue_pipa_score' },
        peizhao.next,
      );
      expect(missing.data['reason']).toBe('clue_not_in_hand');
    });
  });

  it('shichen_close_case returns each of the four canonical endings', async () => {
    await withRuntime(async (call) => {
      const xieyun = await call(
        MECHANIC_IDS.confront,
        { suspectId: 'xieyun', clueId: 'clue_tally' },
        folded.initialWorldState,
      );
      expect(at(xieyun.next, 'clues', 'clue_longyou_roster', 'title')).toBe('陇右烽燧戍卒名册抄本');
      const alou = await call(
        MECHANIC_IDS.confront,
        { suspectId: 'alou', clueId: 'clue_manifest' },
        xieyun.next,
      );
      const solved = await call(
        MECHANIC_IDS.confront,
        { suspectId: 'peizhao', clueId: 'clue_longyou_roster' },
        alou.next,
      );
      expect(at(solved.next, 'dossier', 'breakthroughs')).toBe(3);

      const close = (args: JsonObject, state: JsonObject) =>
        call(MECHANIC_IDS.closeCase, args, state);

      const best = await close(
        { accusedSuspectId: 'peizhao', interceptWardId: 'huaiyuan', preserveLongyouLedger: true },
        solved.next,
      );
      expect(at(best.data, 'ending', 'title')).toBe('明镜高悬·灯楼无恙且陇右沉冤得雪');
      expect(at(best.next, 'dossier', 'caseClosed')).toBe(true);
      expect(String(at(best.next, 'dossier', 'verdictSummary'))).toContain('明镜高悬');
      expect(String(at(best.data, 'fullTruth', 'motive'))).toContain('陇右');

      const again = await close(
        { accusedSuspectId: 'peizhao', interceptWardId: 'denglou' },
        best.next,
      );
      expect(again.data['reason']).toBe('already_closed');

      const averted = await close(
        { accusedSuspectId: 'peizhao', interceptWardId: 'denglou', preserveLongyouLedger: false },
        solved.next,
      );
      expect(at(averted.data, 'ending', 'title')).toBe('力挽狂澜·止住火劫而旧案留憾');

      const scapegoat = await close(
        { accusedSuspectId: 'alou', interceptWardId: 'huaiyuan', preserveLongyouLedger: true },
        solved.next,
      );
      expect(at(scapegoat.data, 'ending', 'title')).toBe('急拿替罪·子正灯楼惊变');

      const expiredState = projectExpired(solved.next);
      const expired = await close(
        { accusedSuspectId: 'peizhao', interceptWardId: 'huaiyuan', preserveLongyouLedger: true },
        expiredState,
      );
      expect(at(expired.data, 'ending', 'title')).toBe('滴漏尽涸·错失良机');
    });
  });
});

function projectExpired(state: JsonObject): JsonObject {
  const shichen = at(state, 'shichen');
  return {
    ...state,
    shichen: { ...(isPlainObject(shichen) ? shichen : {}), remainingQuarters: 0 },
  };
}

interface BridgeCalls {
  readonly prompts: string[];
  readonly localActions: JsonValue[];
  cancels: number;
  readonly regenerated: number[];
  readonly resolvedAssets: string[];
  listener: ((snap: unknown) => void) | undefined;
}

function extractInlineScript(html: string): string {
  const start = html.lastIndexOf('<script>');
  const end = html.lastIndexOf('</script>');
  expect(start).toBeGreaterThan(0);
  return html.slice(start + '<script>'.length, end);
}

describe('@virtualism/showcase-changan stage', () => {
  it('declares a self-contained light palette and the full window.Virtualism bridge', () => {
    const htmlWithArt = buildStageHtml(FAKE_STAGE_ART);
    for (const html of [STAGE_HTML, htmlWithArt]) {
      expect(html).toMatch(/:root\s*\{\s*color-scheme:\s*light;/);
      expect(html).not.toContain('data-vt-theme-sync');
      expect(html).toMatch(/button, input, textarea, select \{/);
      expect(html).not.toMatch(/<(?:script|link)[^>]+(?:src|href)=["']https?:/);
      for (const api of [
        'V.onState(',
        'V.sendPrompt(',
        'V.commitLocalAction(',
        'V.cancelTurn(',
        'V.regenerateTurn(',
        'V.resolveAsset(',
      ]) {
        expect(html).toContain(api);
      }
      expect(hasStageNarrativeBridge(html)).toBe(true);
      expect(() => new Script(extractInlineScript(html))).not.toThrow();
    }
    expect(htmlWithArt).toContain(FAKE_STAGE_ART.changanMap);
    expect(htmlWithArt).toContain(FAKE_STAGE_ART.lanternScroll);
  });

  it('hydrates map and lantern art via resolveAsset, localizes speaker emotions, and drives every bridge call', async () => {
    const folded = foldInMemory();
    const publicWorldState = projectPublicStateView(folded.initialWorldState, folded.stateContract);
    const stageHtml = folded.sandboxUi?.html ?? buildStageHtml(FAKE_STAGE_ART);
    const calls: BridgeCalls = {
      prompts: [],
      localActions: [],
      cancels: 0,
      regenerated: [],
      resolvedAssets: [],
      listener: undefined,
    };
    const window = new Window({
      settings: {
        enableJavaScriptEvaluation: true,
        // The evaluated document is this package's own stage fixture.
        suppressInsecureJavaScriptEnvironmentWarning: true,
      },
    });
    Object.defineProperty(window, 'Virtualism', {
      value: {
        onState(cb: (snap: unknown) => void) {
          calls.listener = cb;
          return () => undefined;
        },
        sendPrompt(prompt: string) {
          calls.prompts.push(prompt);
        },
        commitLocalAction(input: unknown) {
          // Re-home the payload from the DOM realm so plain-object checks apply.
          calls.localActions.push(jsonObjectSchema.parse(JSON.parse(JSON.stringify(input))));
        },
        cancelTurn() {
          calls.cancels += 1;
        },
        regenerateTurn(turn: number) {
          calls.regenerated.push(turn);
        },
        resolveAsset(uri: string) {
          calls.resolvedAssets.push(uri);
          return Promise.resolve(`data:image/webp;base64,${btoa(uri)}`);
        },
      },
    });
    try {
      window.document.write(stageHtml);
      await window.happyDOM.waitUntilComplete();
      const doc = window.document;
      const fire = (selector: string): void => {
        const el = doc.querySelector(selector);
        if (el === null) {
          throw new Error(`missing ${selector}`);
        }
        el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      };
      const listener = calls.listener;
      expect(listener).toBeDefined();
      if (listener === undefined) {
        return;
      }

      // Stage art CAS URIs resolve immediately via window.Virtualism.resolveAsset.
      expect(calls.resolvedAssets).toContain(FAKE_STAGE_ART.changanMap);
      expect(calls.resolvedAssets).toContain(FAKE_STAGE_ART.lanternScroll);
      expect(doc.getElementById('map-art')?.getAttribute('href')).toMatch(/^data:image\/webp/);
      expect(doc.getElementById('map')?.classList.contains('has-art')).toBe(true);
      expect(doc.getElementById('lantern-art')?.getAttribute('src')).toMatch(/^data:image\/webp/);
      expect(doc.getElementById('lantern-art')?.classList.contains('is-loaded')).toBe(true);

      const avatar = (uri: AssetUri) => `data:image/webp;base64,${btoa(uri)}`;
      const actors = {
        peizhao: {
          id: 'peizhao',
          name: '裴昭',
          presentation: { avatar: avatar(FAKE_PORTRAITS.peizhao) },
        },
        alou: { id: 'alou', name: '阿罗憾', presentation: { avatar: avatar(FAKE_PORTRAITS.alou) } },
        xieyun: {
          id: 'xieyun',
          name: '谢云娘',
          presentation: { avatar: avatar(FAKE_PORTRAITS.xieyun) },
        },
      };
      const opening = {
        turn: 0,
        status: 'completed',
        openingTitle: '酉正急递 · 靖安司开堂',
        segments: [
          { kind: 'narration', id: 'n1', markdown: '铜壶滴水。', closed: true },
          {
            kind: 'speech',
            id: 's1',
            characterId: 'peizhao',
            attributes: { emotion: 'cold' },
            markdown: '快些问。',
            closed: true,
          },
        ],
      };
      const turnOne = {
        turn: 1,
        status: 'completed',
        userText: '〔质证｜alou｜clue_manifest〕我将残页置于案上。',
        segments: [
          { kind: 'narration', id: 'n2', markdown: '阿罗憾面色煞白。', closed: true },
          {
            kind: 'speech',
            id: 's2',
            characterId: 'alou',
            attributes: { emotion: 'nervous' },
            markdown: '大人明鉴！',
            closed: true,
          },
        ],
      };
      listener({
        publicWorldState,
        turn: 1,
        actors,
        turns: [opening, turnOne],
        isStreaming: false,
        worldTitle: '长安十二刻 · 上元灯劫',
      });

      expect(doc.querySelectorAll('.tick.on')).toHaveLength(12);
      expect(doc.querySelectorAll('.tick.is-pointer')).toHaveLength(1);
      expect(doc.getElementById('quarter-name')?.textContent).toBe('酉正二刻');
      expect(doc.querySelectorAll('.suspect')).toHaveLength(3);
      expect(doc.querySelectorAll('.clue')).toHaveLength(2);
      expect(doc.querySelector('.opening-title')?.textContent).toContain('酉正急递');
      expect(doc.querySelector('.speech img')?.getAttribute('src')).toMatch(/^data:image\/webp/);
      const speakers = Array.from(doc.querySelectorAll('.speech .speaker')).map(
        (el) => el.textContent ?? '',
      );
      expect(speakers[0]).toContain('裴昭');
      expect(speakers[0]).toContain('冷峻');
      expect(speakers[0]).not.toContain('cold');
      expect(speakers[1]).toContain('阿罗憾');
      expect(speakers[1]).toContain('惊惶');
      expect(speakers[1]).not.toContain('nervous');
      expect(doc.querySelector('.marker')?.textContent).toContain('质证 · 阿罗憾');

      fire('[data-clue="clue_manifest"]');
      expect(doc.querySelector('[data-present="alou"]')?.textContent).toContain(
        '西市波斯邸店猛火油入库残页',
      );
      fire('[data-present="alou"]');
      expect(calls.prompts.at(-1)).toMatch(/^〔质证｜alou｜clue_manifest〕/);

      fire('.ward-node[data-ward="huaiyuan"]');
      fire('#go-inspect');
      expect(calls.prompts.at(-1)).toMatch(/^〔勘验｜huaiyuan｜search〕/);

      const composer = doc.getElementById('composer');
      if (composer instanceof window.HTMLTextAreaElement) {
        composer.value = '盯紧怀远坊暗渠';
      }
      fire('[data-quick="focus"]');
      expect(at(calls.localActions.at(-1), 'stateMerge', 'dossier', 'currentFocus')).toBe(
        '盯紧怀远坊暗渠',
      );

      fire('[data-regen="1"]');
      expect(calls.regenerated).toEqual([1]);

      fire('#verdict-open');
      fire('[data-accuse="peizhao"]');
      fire('[data-intercept="huaiyuan"]');
      fire('#verdict-submit');
      expect(calls.prompts.at(-1)).toMatch(/^〔结案｜peizhao｜huaiyuan｜存档〕/);

      listener({
        publicWorldState,
        turn: 2,
        actors,
        turns: [opening, turnOne, { turn: 2, status: 'streaming', userText: '继续', segments: [] }],
        isStreaming: true,
      });
      expect(doc.querySelector('.ink-stream')).not.toBeNull();
      expect(doc.getElementById('send-btn')?.hasAttribute('disabled')).toBe(true);
      expect(doc.querySelector('[data-regen]')).toBeNull();
      fire('#stop-btn');
      expect(calls.cancels).toBe(1);
    } finally {
      await window.happyDOM.close();
    }
  });
});
