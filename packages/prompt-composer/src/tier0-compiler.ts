import {
  applyOverlayPatches,
  BUILTIN_CAPABILITY_IDS,
  type CharacterDef,
  type CharacterId,
  compareUtf16,
  type FoldedLayerComposition,
  type JsonObject,
  mergeStateContracts,
  mergeWorldState,
  type NarrativeSegment,
  type OverlayPatchDef,
  type ResolvedLayerSection,
  type ScenarioDef,
  type ScenarioId,
  type ScenarioLockPayload,
  type ScenarioOpeningDef,
  type SessionId,
  type StateContractDef,
  type Tier0BlockDef,
  type WorldDef,
  type WorldId,
} from '@virtualism/shared';

/**
 * Dynamic macros are forbidden anywhere in Tier 0 because they mutate the
 * prefix between turns and shatter Prefix KV Cache reuse.
 */
export const DYNAMIC_MACRO_PATTERN = /\{\{\s*(time|date|random|dice|roll|state\b)[^}]*\}\}/i;

export interface Tier0MacroError {
  readonly code: 'DYNAMIC_MACRO_IN_TIER0';
  readonly blockId: string;
  readonly match: string;
  readonly message: string;
}

export interface MissingCharacterError {
  readonly code: 'MISSING_CHARACTER';
  readonly characterId: CharacterId;
  readonly message: string;
}

export interface MissingOpeningError {
  readonly code: 'MISSING_OPENING';
  readonly openingId: string;
  readonly message: string;
}

export type Tier0CompileError = Tier0MacroError | MissingCharacterError | MissingOpeningError;

export type Tier0MacroValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: Tier0MacroError };

export interface CompileTier0Input {
  readonly scenario: Readonly<ScenarioDef>;
  readonly world?: Readonly<WorldDef>;
  readonly characters: readonly Readonly<CharacterDef>[];
  readonly selectedOpening?: Readonly<ScenarioOpeningDef>;
}

export type CompileTier0Result =
  | { readonly ok: true; readonly compiledTier0: string }
  | { readonly ok: false; readonly error: Tier0MacroError };

export interface CompileScenarioLockInput {
  readonly scenario: Readonly<ScenarioDef>;
  readonly world?: Readonly<WorldDef>;
  readonly characters: Readonly<Record<CharacterId, CharacterDef>>;
  readonly overlays?: readonly OverlayPatchDef[];
  readonly openingId?: string;
  readonly roomParentSessionId?: SessionId;
}

export interface CompileLayerStackLockInput {
  readonly folded: Readonly<FoldedLayerComposition>;
  readonly primaryScenarioId: ScenarioId;
  readonly openingId?: string;
  readonly actorFilter?: CharacterId;
  readonly roomParentSessionId?: SessionId;
}

export type CompileScenarioLockResult =
  | { readonly ok: true; readonly payload: ScenarioLockPayload }
  | { readonly ok: false; readonly error: Tier0CompileError };

function renderNarrativeProtocolBlock(
  enableGenerativeA2UI: boolean,
  options?: Readonly<{
    readonly hasMechanics?: boolean;
    readonly hasCommitTool?: boolean;
    readonly hasRenderA2UITool?: boolean;
  }>,
): string {
  const hasMechanics = options?.hasMechanics ?? true;
  const hasCommitTool = options?.hasCommitTool ?? true;
  const hasRenderA2UITool = options?.hasRenderA2UITool ?? enableGenerativeA2UI;
  const lines: string[] = [
    '<narrative_protocol>',
    'Output immersive interactive narrative using canonical XML segments:',
    '- Use <narration>...</narration> for scene description, action, and environmental storytelling.',
    '- Use <speech char="character_id" emotion="mood">...</speech> for in-character dialogue.',
  ];

  if (hasMechanics || hasCommitTool || hasRenderA2UITool) {
    lines.push('Tool discipline:');
    if (hasMechanics) {
      lines.push(
        '- Call resolve_mechanic BEFORE writing outcome prose whenever a deterministic rule check, seeded dice roll, or secret clue check is needed.',
      );
    }
    if (hasCommitTool) {
      lines.push(
        '- Always write your narrative <narration>/<speech> content FIRST before calling commit_turn_effects in the same response.',
      );
      lines.push(
        '- Call commit_turn_effects at the end of your response ONLY when public world state changed; omit it on pure narrative turns.',
      );
    }
    if (hasRenderA2UITool) {
      lines.push(
        '- Always write your narrative <narration>/<speech> content FIRST before calling render_a2ui in the same response; call render_a2ui ONLY when rendering or updating interactive A2UI surfaces.',
      );
    }
  }

  lines.push('</narrative_protocol>');
  return lines.join('\n');
}

const A2UI_CATALOG_BLOCK = `<a2ui_catalog>
When dynamic interactive UI (choice cards, HUD trackers, inspection modals) enhances the scene, call render_a2ui({ a2ui: [...] }) at the end of your response (always write your reply text first).

1. Protocol Messages (emit createSurface before updateComponents/updateDataModel):
- Create/replace surface:
  {"type":"createSurface","surfaceId":"<id>","slot":"inline"|"hud"|"modal","anchorTurn"?:<turnInt>}
  Slots: "inline" embeds inside the current narrative turn; "hud" pins to the right inspector sidebar; "modal" opens an overlay dialog.
- Set component DAG (every node MUST use "id", "component", optional "props" object, optional "children" id array — NEVER "type" or flat props):
  {"type":"updateComponents","surfaceId":"<id>","rootId":"<rootNodeId>","components":[{"id":"<nodeId>","component":"<ComponentName>","props":{...},"children":["<childId>"]}]}
- Merge surface-local state:
  {"type":"updateDataModel","surfaceId":"<id>","mergeData":{...}}
- Remove surface:
  {"type":"deleteSurface","surfaceId":"<id>"}

2. Allowed Components & Exact "props" Schemas:
Layout (render "children"):
- Card: {"title"?:string,"description"?:string}
- Row: {"gap"?:"sm"|"md"|"lg","wrap"?:boolean,"align"?:"start"|"center"|"end"|"stretch"}
- Column: {"gap"?:"sm"|"md"|"lg"}
- Grid: {"columns"?:1|2|3|4,"gap"?:"sm"|"md"|"lg"}
- Tabs: {"defaultValue"?:string,"tabs"?:[{"value":string,"label":string,"content"?:string}]}
- Collapsible: {"title":string,"defaultOpen"?:boolean}
- Separator: {"orientation"?:"horizontal"|"vertical"} (leaf)
Display (leaf):
- Text: {"content":string|number|boolean,"tone"?:"primary"|"secondary"|"muted"}
- Badge: {"label":string|number|boolean,"variant"?:"default"|"accent"|"muted"|"success"|"warning"|"danger"}
- StatBar: {"label":string,"value":number,"max"?:number,"showValue"?:boolean}
- KeyValueList: {"items":[{"label":string,"value":string|number|boolean|null}]}
Interactive (leaf):
- Button: {"label":string,"variant"?:"default"|"secondary"|"outline"|"ghost"|"destructive","disabled"?:boolean,"action"?:<ButtonAction>}
  where <ButtonAction> MUST be one of:
  * Dispatch next narrative turn: {"mode":"turn","actionId":"<id>","playerPrompt":"<first-person player action text>","payload"?:{...}}
  * Silent local state update (no LLM call): {"mode":"local","actionId":"<id>","stateMerge"?:{...},"summaryForNextTurn":"<1-line log>"}
- TextField: {"label"?:string,"value"?:string|number,"placeholder"?:string,"disabled"?:boolean}
- Slider: {"label"?:string,"value"?:number,"min"?:number,"max"?:number,"step"?:number,"disabled"?:boolean}
- Select: {"label"?:string,"value"?:string,"placeholder"?:string,"options"?:[{"value":string,"label":string}],"disabled"?:boolean}
- Switch: {"label":string,"checked"?:boolean,"disabled"?:boolean}

3. Reactive Data Bindings (usable as any prop value):
- {"$bind":"/jsonPointer"} reads/writes surface-local dataModel (e.g. TextField/Slider/Select "value", Switch "checked").
- {"$state":"/jsonPointer"} reads public WorldState (e.g. {"$state":"/stats/sanity"}); secret fields are never exposed.

4. Minimal Valid Inline Choice Card Example:
[
  {"type":"createSurface","surfaceId":"door-choice","slot":"inline"},
  {"type":"updateComponents","surfaceId":"door-choice","rootId":"root","components":[
    {"id":"root","component":"Card","props":{"title":"门外传来敲门声"},"children":["desc","actions"]},
    {"id":"desc","component":"Text","props":{"content":"巡夜卫队的提灯光晕扫过花窗。","tone":"secondary"}},
    {"id":"actions","component":"Row","props":{"gap":"sm"},"children":["btn-open","btn-hide"]},
    {"id":"btn-open","component":"Button","props":{"label":"上前应门","variant":"default","action":{"mode":"turn","actionId":"answer_door","playerPrompt":"我整理衣襟上前打开酒馆前门，冷静应对巡夜队。"}}},
    {"id":"btn-hide","component":"Button","props":{"label":"掩护藏匿","variant":"secondary","action":{"mode":"turn","actionId":"hide_shard","playerPrompt":"我示意凯斯特退入吧台暗影，先把发光残片藏好。"}}}
  ]}
]
</a2ui_catalog>`;

function escapeXmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

/**
 * Scans a string for any Tier 0 forbidden dynamic macro (time, date, random, dice, roll, state).
 */
export function findDynamicMacroMatch(text: string): string | undefined {
  const match = DYNAMIC_MACRO_PATTERN.exec(text);
  return match !== null ? match[0] : undefined;
}

function makeMacroError(blockId: string, match: string): Tier0MacroError {
  return {
    code: 'DYNAMIC_MACRO_IN_TIER0',
    blockId,
    match,
    message: `Forbidden dynamic macro "${match}" found in Tier 0 block "${blockId}". Move dynamic rules to Tier 2.`,
  };
}

function scanText(blockId: string, text: string | undefined): Tier0MacroError | undefined {
  if (text === undefined || text.length === 0) {
    return undefined;
  }
  const match = findDynamicMacroMatch(text);
  return match !== undefined ? makeMacroError(blockId, match) : undefined;
}

function sortTier0Blocks(blocks: readonly Tier0BlockDef[]): readonly Tier0BlockDef[] {
  return [...blocks].sort((a, b) => {
    if (a.order !== b.order) {
      return a.order - b.order;
    }
    return compareUtf16(a.id, b.id);
  });
}

/**
 * Validates that no Tier 0 world block, character persona/dialogue example,
 * player persona, or opening segment contains forbidden dynamic macros.
 */
export function validateTier0StaticMacros(
  input: Readonly<CompileTier0Input>,
): Tier0MacroValidationResult {
  if (input.world !== undefined) {
    for (const block of sortTier0Blocks(input.world.tier0Blocks)) {
      const titleErr = scanText(block.id, block.title);
      if (titleErr !== undefined) {
        return { ok: false, error: titleErr };
      }
      const contentErr = scanText(block.id, block.content);
      if (contentErr !== undefined) {
        return { ok: false, error: contentErr };
      }
    }
  }

  for (const character of input.characters) {
    const coreErr = scanText(
      `character:${character.id}:coreIdentity`,
      character.persona.coreIdentity,
    );
    if (coreErr !== undefined) {
      return { ok: false, error: coreErr };
    }
    const styleErr = scanText(
      `character:${character.id}:speechStyle`,
      character.persona.speechStyle,
    );
    if (styleErr !== undefined) {
      return { ok: false, error: styleErr };
    }
    if (character.persona.dialogueExamples !== undefined) {
      for (let exIdx = 0; exIdx < character.persona.dialogueExamples.length; exIdx += 1) {
        const example = character.persona.dialogueExamples[exIdx];
        if (example === undefined) {
          continue;
        }
        for (let lineIdx = 0; lineIdx < example.length; lineIdx += 1) {
          const line = example[lineIdx];
          if (line === undefined) {
            continue;
          }
          const lineErr = scanText(
            `character:${character.id}:dialogueExample:${exIdx}:${lineIdx}`,
            line.text,
          );
          if (lineErr !== undefined) {
            return { ok: false, error: lineErr };
          }
        }
      }
    }
  }

  if (input.scenario.playerPersona !== undefined) {
    const nameErr = scanText('player_persona:name', input.scenario.playerPersona.name);
    if (nameErr !== undefined) {
      return { ok: false, error: nameErr };
    }
    const descErr = scanText(
      'player_persona:description',
      input.scenario.playerPersona.description,
    );
    if (descErr !== undefined) {
      return { ok: false, error: descErr };
    }
  }

  if (input.selectedOpening !== undefined) {
    for (const segment of input.selectedOpening.segments) {
      const segErr = scanText(
        `opening:${input.selectedOpening.id}:${segment.id}`,
        segment.markdown,
      );
      if (segErr !== undefined) {
        return { ok: false, error: segErr };
      }
    }
  }

  return { ok: true };
}

function renderWorldAxioms(blocks: readonly Tier0BlockDef[]): string | undefined {
  if (blocks.length === 0) {
    return undefined;
  }
  const sorted = sortTier0Blocks(blocks);
  const rendered = sorted.map((block) => {
    const titleAttr = block.title !== undefined ? ` title="${escapeXmlAttr(block.title)}"` : '';
    return `  <axiom id="${escapeXmlAttr(block.id)}"${titleAttr}>\n${block.content}\n  </axiom>`;
  });
  return `<world_axioms>\n${rendered.join('\n')}\n</world_axioms>`;
}

function renderCharacter(character: Readonly<CharacterDef>): string {
  const parts: string[] = [`    <core_identity>${character.persona.coreIdentity}</core_identity>`];
  if (character.persona.speechStyle !== undefined && character.persona.speechStyle.length > 0) {
    parts.push(`    <speech_style>${character.persona.speechStyle}</speech_style>`);
  }
  if (
    character.persona.dialogueExamples !== undefined &&
    character.persona.dialogueExamples.length > 0
  ) {
    const examples = character.persona.dialogueExamples.map((example) => {
      const lines = example.map(
        (line) => `        <line speaker="${escapeXmlAttr(line.speaker)}">${line.text}</line>`,
      );
      return `      <example>\n${lines.join('\n')}\n      </example>`;
    });
    parts.push(`    <dialogue_examples>\n${examples.join('\n')}\n    </dialogue_examples>`);
  }
  return `  <character id="${escapeXmlAttr(character.id)}" name="${escapeXmlAttr(character.name)}">\n${parts.join('\n')}\n  </character>`;
}

function renderCharacters(characters: readonly Readonly<CharacterDef>[]): string | undefined {
  if (characters.length === 0) {
    return undefined;
  }
  const rendered = characters.map(renderCharacter);
  return `<characters>\n${rendered.join('\n')}\n</characters>`;
}

function renderPlayerPersona(persona: NonNullable<ScenarioDef['playerPersona']>): string {
  const nameAttr = escapeXmlAttr(persona.name);
  if (persona.description === undefined || persona.description.length === 0) {
    return `<player_persona name="${nameAttr}" />`;
  }
  return `<player_persona name="${nameAttr}">\n${persona.description}\n</player_persona>`;
}

function renderNarrativeSegment(segment: Readonly<NarrativeSegment>): string {
  if (segment.kind === 'narration') {
    return `  <narration>${segment.markdown}</narration>`;
  }
  const attrKeys = Object.keys(segment.attributes)
    .filter((k) => k !== 'char' && Object.hasOwn(segment.attributes, k))
    .sort(compareUtf16);
  const attrs: string[] = [`char="${escapeXmlAttr(segment.characterId)}"`];
  for (const key of attrKeys) {
    const value = segment.attributes[key];
    if (value !== undefined) {
      attrs.push(`${key}="${escapeXmlAttr(value)}"`);
    }
  }
  return `  <speech ${attrs.join(' ')}>${segment.markdown}</speech>`;
}

function renderOpeningScene(
  opening: Readonly<ScenarioOpeningDef>,
  useDramaXml = true,
): string | undefined {
  if (opening.segments.length === 0) {
    return undefined;
  }
  if (!useDramaXml) {
    const prose = opening.segments.map((segment) => segment.markdown).join('\n\n');
    return `<opening_scene id="${escapeXmlAttr(opening.id)}" title="${escapeXmlAttr(opening.title)}">\n${prose}\n</opening_scene>`;
  }
  const rendered = opening.segments.map(renderNarrativeSegment);
  return `<opening_scene id="${escapeXmlAttr(opening.id)}" title="${escapeXmlAttr(opening.title)}">\n${rendered.join('\n')}\n</opening_scene>`;
}

function renderLayerSection(section: Readonly<ResolvedLayerSection>): string {
  const attrs: string[] = [`id="${escapeXmlAttr(section.id)}"`];
  if (section.title !== undefined && section.title.length > 0) {
    attrs.push(`title="${escapeXmlAttr(section.title)}"`);
  }
  if (section.actor !== undefined) {
    attrs.push(`actor="${escapeXmlAttr(section.actor)}"`);
  }
  return `<section ${attrs.join(' ')}>\n${section.content}\n</section>`;
}

/**
 * Deterministically compiles Tier 0 XML in canonical section order:
 * `<narrative_protocol>` -> `<world_axioms>` -> `<characters>` -> optional `<a2ui_catalog>`
 * -> optional `<player_persona>` -> optional `<opening_scene>`.
 */
export function compileTier0Xml(input: Readonly<CompileTier0Input>): CompileTier0Result {
  const gate = validateTier0StaticMacros(input);
  if (!gate.ok) {
    return gate;
  }

  const enableGenerativeA2UI = input.scenario.options?.enableGenerativeA2UI === true;
  const sections: string[] = [renderNarrativeProtocolBlock(enableGenerativeA2UI)];

  if (input.world !== undefined) {
    const worldSection = renderWorldAxioms(input.world.tier0Blocks);
    if (worldSection !== undefined) {
      sections.push(worldSection);
    }
  }

  const charactersSection = renderCharacters(input.characters);
  if (charactersSection !== undefined) {
    sections.push(charactersSection);
  }

  if (enableGenerativeA2UI) {
    sections.push(A2UI_CATALOG_BLOCK);
  }

  if (input.scenario.playerPersona !== undefined) {
    sections.push(renderPlayerPersona(input.scenario.playerPersona));
  }

  if (input.selectedOpening !== undefined) {
    const openingSection = renderOpeningScene(input.selectedOpening);
    if (openingSection !== undefined) {
      sections.push(openingSection);
    }
  }

  return {
    ok: true,
    compiledTier0: sections.join('\n\n'),
  };
}

/**
 * Merges base World/Characters/Scenario with ordered `OverlayPatchDef[]`, enforces the
 * Tier 0 static macro gate, computes `mergedStateContract` + `initialWorldState` (with
 * `selectedOpening.stateOverrides` applied with `{ allowSecretWrites: true }`), and
 * constructs the immutable `ScenarioLockPayload` persisted at seq 0.
 */
export function compileScenarioLock(
  input: Readonly<CompileScenarioLockInput>,
): CompileScenarioLockResult {
  const worldsRecord: Record<WorldId, WorldDef> = {};
  if (input.world !== undefined) {
    worldsRecord[input.world.id] = input.world;
  }
  const scenariosRecord: Record<ScenarioDef['id'], ScenarioDef> = {
    [input.scenario.id]: input.scenario,
  };

  const patched = applyOverlayPatches(
    {
      worlds: worldsRecord,
      characters: input.characters,
      scenarios: scenariosRecord,
    },
    input.overlays ?? [],
  );

  const effectiveScenario = patched.scenarios[input.scenario.id] ?? input.scenario;
  const effectiveWorld =
    effectiveScenario.worldId !== undefined ? patched.worlds[effectiveScenario.worldId] : undefined;

  const orderedCharacters: CharacterDef[] = [];
  const characterSnapshots: Record<CharacterId, CharacterDef> = {};
  for (const charId of effectiveScenario.characterIds) {
    const character = patched.characters[charId];
    if (character === undefined) {
      return {
        ok: false,
        error: {
          code: 'MISSING_CHARACTER',
          characterId: charId,
          message: `Scenario "${effectiveScenario.id}" references missing character "${charId}"`,
        },
      };
    }
    orderedCharacters.push(character);
    characterSnapshots[charId] = character;
  }

  let selectedOpening: ScenarioOpeningDef | undefined;
  if (input.openingId !== undefined) {
    selectedOpening = effectiveScenario.openings.find((opening) => opening.id === input.openingId);
    if (selectedOpening === undefined) {
      return {
        ok: false,
        error: {
          code: 'MISSING_OPENING',
          openingId: input.openingId,
          message: `Scenario "${effectiveScenario.id}" has no opening "${input.openingId}"`,
        },
      };
    }
  } else if (effectiveScenario.openings.length > 0) {
    selectedOpening = effectiveScenario.openings[0];
  }

  const tier0Result = compileTier0Xml({
    scenario: effectiveScenario,
    ...(effectiveWorld !== undefined ? { world: effectiveWorld } : {}),
    characters: orderedCharacters,
    ...(selectedOpening !== undefined ? { selectedOpening } : {}),
  });
  if (!tier0Result.ok) {
    return tier0Result;
  }

  const contracts: readonly (Readonly<StateContractDef> | undefined)[] = [
    effectiveWorld?.stateContract,
    ...orderedCharacters.map((c) => c.stateExtension),
  ];
  const mergedStateContract = mergeStateContracts(contracts);
  const baseInitialState: JsonObject = mergedStateContract?.initialState ?? {};
  const initialWorldState: JsonObject =
    selectedOpening?.stateOverrides !== undefined
      ? mergeWorldState(baseInitialState, selectedOpening.stateOverrides, mergedStateContract, {
          allowSecretWrites: true,
        }).nextState
      : baseInitialState;

  const payload: ScenarioLockPayload = {
    schemaVersion: 1,
    scenarioId: effectiveScenario.id,
    compiledTier0: tier0Result.compiledTier0,
    ...(effectiveWorld !== undefined ? { worldSnapshot: effectiveWorld } : {}),
    characterSnapshots,
    ...(mergedStateContract !== undefined ? { mergedStateContract } : {}),
    initialWorldState,
    ...(selectedOpening !== undefined
      ? {
          selectedOpening: {
            id: selectedOpening.id,
            title: selectedOpening.title,
            segments: selectedOpening.segments,
          },
        }
      : {}),
    ...(input.roomParentSessionId !== undefined
      ? { roomParentSessionId: input.roomParentSessionId }
      : {}),
    ...(effectiveScenario.options?.enableGenerativeA2UI !== undefined
      ? { enableGenerativeA2UI: effectiveScenario.options.enableGenerativeA2UI }
      : {}),
    mode: effectiveScenario.mode,
    tailPlacement: effectiveScenario.options?.tailPlacement ?? 'after-user',
  };

  return { ok: true, payload };
}

/**
 * Compiles a folded Phase 5 `FoldedLayerComposition` into an immutable `ScenarioLockPayload`:
 * - Enforces the Tier 0 static macro gate across all folded sections, player persona, and opening;
 * - Applies Expression Protocol Layering: injects `<narrative_protocol>` ONLY when `drama-xml`
 *   capability is active (unless overridden by an explicit `protocol:expression` section), keeping
 *   1v1 Companion / natural Markdown stacks completely free of XML ceremony;
 * - Filters sections, triggers, and actor snapshots when `actorFilter` is set for multi-actor child scopes.
 */
export function compileLayerStackLock(
  input: Readonly<CompileLayerStackLockInput>,
): CompileScenarioLockResult {
  const { folded, primaryScenarioId, actorFilter } = input;

  const filteredSections =
    actorFilter !== undefined
      ? folded.sections.filter((sec) => sec.actor === undefined || sec.actor === actorFilter)
      : folded.sections;

  const filteredTriggers =
    actorFilter !== undefined
      ? folded.triggers.filter((trig) => trig.actor === undefined || trig.actor === actorFilter)
      : folded.triggers;

  let selectedOpening: ScenarioOpeningDef | undefined;
  if (input.openingId !== undefined) {
    selectedOpening = folded.openings.find((opening) => opening.id === input.openingId);
    if (selectedOpening === undefined) {
      return {
        ok: false,
        error: {
          code: 'MISSING_OPENING',
          openingId: input.openingId,
          message: `Layer stack "${primaryScenarioId}" has no opening "${input.openingId}"`,
        },
      };
    }
  } else if (folded.openings.length > 0) {
    selectedOpening = folded.openings[0];
  }

  // Enforce Tier 0 static macro gate across folded sections, playerPersona, and selectedOpening
  for (const section of filteredSections) {
    const titleErr = scanText(section.id, section.title);
    if (titleErr !== undefined) {
      return { ok: false, error: titleErr };
    }
    const contentErr = scanText(section.id, section.content);
    if (contentErr !== undefined) {
      return { ok: false, error: contentErr };
    }
  }

  if (folded.playerPersona !== undefined) {
    const nameErr = scanText('player_persona:name', folded.playerPersona.name);
    if (nameErr !== undefined) {
      return { ok: false, error: nameErr };
    }
    const descErr = scanText('player_persona:description', folded.playerPersona.description);
    if (descErr !== undefined) {
      return { ok: false, error: descErr };
    }
  }

  if (selectedOpening !== undefined) {
    for (const segment of selectedOpening.segments) {
      const segErr = scanText(`opening:${selectedOpening.id}:${segment.id}`, segment.markdown);
      if (segErr !== undefined) {
        return { ok: false, error: segErr };
      }
    }
  }

  const hasDramaXml = Object.hasOwn(folded.capabilities, BUILTIN_CAPABILITY_IDS.dramaXml);
  const hasA2UI = Object.hasOwn(folded.capabilities, BUILTIN_CAPABILITY_IDS.a2ui);
  const hasMechanics = Object.hasOwn(folded.capabilities, BUILTIN_CAPABILITY_IDS.mechanics);
  const hasMultiActor = Object.hasOwn(folded.capabilities, BUILTIN_CAPABILITY_IDS.multiActor);
  const hasCommitTool = folded.activeToolNames.includes('commit_turn_effects');
  const hasRenderA2UITool = folded.activeToolNames.includes('render_a2ui');
  const hasExplicitProtocolSection = filteredSections.some(
    (section) => section.id === 'protocol:expression',
  );

  const tier0Parts: string[] = [];
  if (hasDramaXml && !hasExplicitProtocolSection) {
    tier0Parts.push(
      renderNarrativeProtocolBlock(hasA2UI, {
        hasMechanics,
        hasCommitTool,
        hasRenderA2UITool,
      }),
    );
  }

  for (const section of filteredSections) {
    tier0Parts.push(renderLayerSection(section));
  }

  if (hasA2UI) {
    tier0Parts.push(A2UI_CATALOG_BLOCK);
  }

  if (folded.playerPersona !== undefined) {
    tier0Parts.push(renderPlayerPersona(folded.playerPersona));
  }

  if (selectedOpening !== undefined) {
    const openingXml = renderOpeningScene(selectedOpening, hasDramaXml);
    if (openingXml !== undefined) {
      tier0Parts.push(openingXml);
    }
  }

  // Synthesize CharacterDef snapshots from folded actors for UI avatar/alias resolution & multi-actor rosters
  const characterSnapshots: Record<CharacterId, CharacterDef> = {};
  for (const [, actorProfile] of Object.entries(folded.actors)) {
    if (actorProfile === undefined) {
      continue;
    }
    if (actorFilter !== undefined && actorProfile.id !== actorFilter) {
      continue;
    }
    const actorSections = filteredSections
      .filter((sec) => sec.actor === actorProfile.id)
      .map((sec) => sec.content.trim())
      .filter((text) => text.length > 0);
    const coreIdentity = actorSections.length > 0 ? actorSections.join('\n\n') : actorProfile.name;

    characterSnapshots[actorProfile.id] = {
      id: actorProfile.id,
      version: '1.0.0',
      name: actorProfile.name,
      ...(actorProfile.aliases !== undefined ? { aliases: actorProfile.aliases } : {}),
      persona: { coreIdentity },
      presentation: actorProfile.presentation,
    };
  }

  const initialWorldState: JsonObject =
    selectedOpening?.stateOverrides !== undefined
      ? mergeWorldState(
          folded.initialWorldState,
          selectedOpening.stateOverrides,
          folded.stateContract,
          { allowSecretWrites: true },
        ).nextState
      : folded.initialWorldState;

  const payload: ScenarioLockPayload = {
    schemaVersion: 1,
    scenarioId: primaryScenarioId,
    compiledTier0: tier0Parts.join('\n\n'),
    characterSnapshots,
    ...(folded.stateContract !== undefined ? { mergedStateContract: folded.stateContract } : {}),
    initialWorldState,
    ...(selectedOpening !== undefined
      ? {
          selectedOpening: {
            id: selectedOpening.id,
            title: selectedOpening.title,
            segments: selectedOpening.segments,
          },
        }
      : {}),
    ...(input.roomParentSessionId !== undefined
      ? { roomParentSessionId: input.roomParentSessionId }
      : {}),
    ...(hasA2UI ? { enableGenerativeA2UI: true } : {}),
    layerOrder: folded.layerOrder,
    capabilities: folded.capabilities,
    hasStateTracking: folded.hasStateTracking,
    triggersSnapshot: filteredTriggers,
    activeToolNames: folded.activeToolNames,
    mode: hasMultiActor ? 'multi-agent' : 'dm',
    tailPlacement: 'after-user',
  };

  return { ok: true, payload };
}
