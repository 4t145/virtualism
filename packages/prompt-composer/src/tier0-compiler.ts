import {
  applyOverlayPatches,
  type CharacterDef,
  type CharacterId,
  compareUtf16,
  type JsonObject,
  mergeStateContracts,
  mergeWorldState,
  type NarrativeSegment,
  type OverlayPatchDef,
  type ScenarioDef,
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

export type CompileScenarioLockResult =
  | { readonly ok: true; readonly payload: ScenarioLockPayload }
  | { readonly ok: false; readonly error: Tier0CompileError };

const NARRATIVE_PROTOCOL_BLOCK = `<narrative_protocol>
Output immersive interactive narrative using canonical XML segments:
- Use <narration>...</narration> for scene description, action, and environmental storytelling.
- Use <speech char="character_id" emotion="mood">...</speech> for in-character dialogue.
Tool discipline:
- Call resolve_mechanic BEFORE writing outcome prose whenever a deterministic rule check, seeded dice roll, or secret clue check is needed.
- Always write your narrative <narration>/<speech> content FIRST before calling commit_turn_effects in the same response.
- Call commit_turn_effects at the end of your response ONLY when public world state or A2UI surfaces changed; omit it on pure narrative turns.
</narrative_protocol>`;

const A2UI_CATALOG_BLOCK = `<a2ui_catalog>
When dynamic interactive UI is helpful, emit A2UI protocol messages (createSurface, updateComponents, updateDataModel, deleteSurface) via commit_turn_effects.a2ui.
Allowed components:
- Layout: Card, Row, Column, Grid, Tabs, Collapsible, Separator
- Display: Text, Badge, StatBar, KeyValueList
- Interactive: Button, TextField, Slider, Select, Switch
Bindings:
- Use {"$bind": "/pointer"} to read surface-local dataModel values.
- Use {"$state": "/pointer"} to read public WorldState values (secret fields are never exposed).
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

function renderOpeningScene(opening: Readonly<ScenarioOpeningDef>): string | undefined {
  if (opening.segments.length === 0) {
    return undefined;
  }
  const rendered = opening.segments.map(renderNarrativeSegment);
  return `<opening_scene id="${escapeXmlAttr(opening.id)}" title="${escapeXmlAttr(opening.title)}">\n${rendered.join('\n')}\n</opening_scene>`;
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

  const sections: string[] = [NARRATIVE_PROTOCOL_BLOCK];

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

  if (input.scenario.options?.enableGenerativeA2UI === true) {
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
    mode: effectiveScenario.mode,
    tailPlacement: effectiveScenario.options?.tailPlacement ?? 'after-user',
  };

  return { ok: true, payload };
}
