import {
  BUILTIN_CAPABILITY_IDS,
  type CharacterDef,
  type CharacterId,
  collectPublicStateContractTexts,
  compareUtf16,
  type FoldedLayerComposition,
  formatPublicStateContractLines,
  type JsonObject,
  type LayerOpeningDef,
  mergeWorldState,
  type NarrativeSegment,
  type PlayerPersonaDef,
  type ResolvedLayerSection,
  readCastCapability,
  readOpeningsCapability,
  type SandboxMechanicScriptDef,
  type SandboxUiSurfaceDef,
  type ScenarioId,
  type ScenarioLockPayload,
  type SessionId,
  type StateContractDef,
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

export interface MissingOpeningError {
  readonly code: 'MISSING_OPENING';
  readonly openingId: string;
  readonly message: string;
}

export type Tier0CompileError = Tier0MacroError | MissingOpeningError;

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
    readonly hasGenerateImageTool?: boolean;
  }>,
): string {
  const hasMechanics = options?.hasMechanics ?? true;
  const hasCommitTool = options?.hasCommitTool ?? true;
  const hasRenderA2UITool = options?.hasRenderA2UITool ?? enableGenerativeA2UI;
  const hasGenerateImageTool = options?.hasGenerateImageTool ?? false;
  const lines: string[] = [
    '<narrative_protocol>',
    'Output immersive interactive narrative using canonical XML segments:',
    '- Use <narration>...</narration> for scene description, action, and environmental storytelling.',
    '- Use <speech char="character_id" emotion="mood">...</speech> for in-character dialogue.',
  ];

  if (hasMechanics || hasCommitTool || hasRenderA2UITool || hasGenerateImageTool) {
    lines.push('Tool discipline:');
    if (hasMechanics) {
      lines.push(
        '- Call resolve_mechanic BEFORE writing outcome prose whenever a deterministic rule check, seeded dice roll, or secret clue check is needed.',
      );
    }
    if (hasCommitTool) {
      lines.push(
        '- Whenever public world/UI state changes or a new tracked entity debuts on this turn, call commit_turn_effects FIRST (before writing <narration>/<speech> prose) so the live UI updates synchronously, then write your narrative segments in the next step; omit commit_turn_effects only when zero public state fields changed.',
      );
    }
    if (hasGenerateImageTool) {
      lines.push(
        '- When a dramatic visual CG or scene illustration is warranted, call generate_image BEFORE writing prose (passing actors: ["<character_id>", ...] for any cast members appearing in the frame so their canonical portraits guide visual consistency) and embed the returned cas://sha256/... URI via Markdown ![caption](cas://sha256/...) inside <narration> (or commit the URI into public world state for custom stage UIs).',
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

function escapeXmlText(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function renderWorldStateContractBlock(
  input: Readonly<{
    readonly stateContract?: Readonly<StateContractDef>;
    readonly initialWorldState: Readonly<JsonObject>;
    readonly sandboxUi?: Readonly<SandboxUiSurfaceDef>;
  }>,
): string {
  const trimmedTitle = input.sandboxUi?.title?.trim();
  const uiBindingTarget =
    input.sandboxUi !== undefined
      ? `active custom UI "${escapeXmlText(trimmedTitle !== undefined && trimmedTitle.length > 0 ? trimmedTitle : 'Custom UI')}"`
      : 'live stage state UI';

  const lines: string[] = [
    '<world_state_contract>',
    `Live UI Binding: The player's ${uiBindingTarget} reads &lt;current_state&gt; directly in real time. Describing state, stat, inventory, or profile changes in narrative prose alone NEVER updates the UI.`,
  ];

  const schemaLines = formatPublicStateContractLines(input.stateContract, input.initialWorldState);
  if (schemaLines.length > 0) {
    lines.push('');
    lines.push('Public World State Schema:');
    for (const schemaLine of schemaLines) {
      lines.push(`  ${escapeXmlText(schemaLine)}`);
    }
  }

  lines.push(
    '',
    'Mandatory Synchronized Commit Protocol (commit_turn_effects):',
    '1. Step 1 (Sync UI State First): Whenever the current turn introduces a new tracked character/item/entry into a collection, locks in player onboarding/choices, or modifies any tracked stat, gauge, resource, relationship, attire, status, or flag, call commit_turn_effects({ stateMerge: { ... } }) FIRST (before writing narrative prose).',
    '2. Step 2 (Write Narrative Prose): Immediately after commit_turn_effects returns &lt;state_synced status="ok" ... awaiting_narrative="true"&gt;, write the full immersive response for this turn (do NOT call commit_turn_effects a second time unless another distinct state mutation occurs).',
    '3. Patch Semantics: Objects and collection maps merge recursively ({"&lt;collectionKey&gt;":{"&lt;entryId&gt;":{...completeItemFieldsOnCreateOrPartialOnUpdate}}}), null deletes a key/collection entry, and {"$delta":N} adds/subtracts numbers with automatic clamping.',
    '4. Omit commit_turn_effects ONLY on pure dialogue/narrative turns where zero tracked public state fields changed.',
    '</world_state_contract>',
  );

  return lines.join('\n');
}

function renderSandboxMechanicsBlock(scripts: readonly SandboxMechanicScriptDef[]): string {
  const lines: string[] = [
    '<sandbox_mechanics>',
    'Custom deterministic mechanics registered for this scenario (callable via resolve_mechanic):',
  ];
  for (const script of scripts) {
    const idAttr = escapeXmlAttr(script.id);
    const desc = script.description?.trim();
    if (desc !== undefined && desc.length > 0) {
      lines.push(`  <mechanic id="${idAttr}">${escapeXmlText(desc)}</mechanic>`);
    } else {
      lines.push(`  <mechanic id="${idAttr}" />`);
    }
  }
  lines.push('</sandbox_mechanics>');
  return lines.join('\n');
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

function renderPlayerPersona(persona: Readonly<PlayerPersonaDef>): string {
  const nameAttr = escapeXmlAttr(persona.name);
  if (persona.description === undefined || persona.description.length === 0) {
    return `<player_persona name="${nameAttr}" />`;
  }
  return `<player_persona name="${nameAttr}">\n${persona.description}\n</player_persona>`;
}

function renderVisualReferenceRosterBlock(
  characters: Readonly<Record<CharacterId, CharacterDef>>,
): string | undefined {
  const sortedActors = Object.values(characters).sort((a, b) => compareUtf16(a.id, b.id));
  const actorLines: string[] = [];

  for (const actor of sortedActors) {
    const avatar = actor.presentation.avatar;
    const spriteEntries = Object.entries(actor.presentation.sprites ?? {}).sort(([kA], [kB]) =>
      compareUtf16(kA, kB),
    );
    if (avatar === undefined && spriteEntries.length === 0) {
      continue;
    }
    const attrs = [
      `id="${escapeXmlAttr(actor.id)}"`,
      `name="${escapeXmlAttr(actor.name)}"`,
      ...(avatar !== undefined ? [`avatar="${escapeXmlAttr(avatar)}"`] : []),
    ];
    if (spriteEntries.length === 0) {
      actorLines.push(`- <actor ${attrs.join(' ')} />`);
    } else {
      const spriteTags = spriteEntries
        .map(([key, uri]) => `  <sprite key="${escapeXmlAttr(key)}" uri="${escapeXmlAttr(uri)}" />`)
        .join('\n');
      actorLines.push(`- <actor ${attrs.join(' ')}>\n${spriteTags}\n  </actor>`);
    }
  }

  if (actorLines.length === 0) {
    return undefined;
  }

  return [
    '<visual_reference_roster>',
    'Cast members with canonical visual reference portraits (pass matching character id(s) in generate_image({ actors: [...] }) whenever generating a scene featuring them to preserve visual appearance consistency):',
    ...actorLines,
    '</visual_reference_roster>',
  ].join('\n');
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
  opening: Readonly<LayerOpeningDef>,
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
 * Compiles a folded 4-primitive `FoldedLayerComposition` into an immutable `ScenarioLockPayload`:
 * - Extracts cast (`actors` & `playerPersona`) via `readCastCapability(folded.capabilities)` and
 *   openings via `readOpeningsCapability(folded.capabilities)`;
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

  const cast = readCastCapability(folded.capabilities);
  const openings = readOpeningsCapability(folded.capabilities);

  const filteredSections =
    actorFilter !== undefined
      ? folded.sections.filter((sec) => sec.actor === undefined || sec.actor === actorFilter)
      : folded.sections;

  const filteredTriggers =
    actorFilter !== undefined
      ? folded.triggers.filter((trig) => trig.actor === undefined || trig.actor === actorFilter)
      : folded.triggers;

  let selectedOpening: LayerOpeningDef | undefined;
  if (input.openingId !== undefined) {
    selectedOpening = openings.find((opening) => opening.id === input.openingId);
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
  } else if (openings.length > 0) {
    selectedOpening = openings[0];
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

  if (cast.playerPersona !== undefined) {
    const nameErr = scanText('player_persona:name', cast.playerPersona.name);
    if (nameErr !== undefined) {
      return { ok: false, error: nameErr };
    }
    const descErr = scanText('player_persona:description', cast.playerPersona.description);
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

  const sortedSandboxScripts: readonly SandboxMechanicScriptDef[] = Object.entries(folded.scripts)
    .sort(([keyA, scriptA], [keyB, scriptB]) => {
      const idCmp = compareUtf16(scriptA.id, scriptB.id);
      return idCmp !== 0 ? idCmp : compareUtf16(keyA, keyB);
    })
    .map(([, script]) => script);

  for (const script of sortedSandboxScripts) {
    const idErr = scanText(`sandbox_mechanic:${script.id}:id`, script.id);
    if (idErr !== undefined) {
      return { ok: false, error: idErr };
    }
    const descErr = scanText(`sandbox_mechanic:${script.id}:description`, script.description);
    if (descErr !== undefined) {
      return { ok: false, error: descErr };
    }
  }

  const hasDramaXml = Object.hasOwn(folded.capabilities, BUILTIN_CAPABILITY_IDS.dramaXml);
  const hasA2UI = Object.hasOwn(folded.capabilities, BUILTIN_CAPABILITY_IDS.a2ui);
  const hasSandboxScripts = sortedSandboxScripts.length > 0;
  const hasMechanics =
    Object.hasOwn(folded.capabilities, BUILTIN_CAPABILITY_IDS.mechanics) || hasSandboxScripts;
  const hasMultiActor = Object.hasOwn(folded.capabilities, BUILTIN_CAPABILITY_IDS.multiActor);
  const hasCommitTool = folded.activeToolNames.includes('commit_turn_effects');
  const hasRenderA2UITool = folded.activeToolNames.includes('render_a2ui');
  const hasGenerateImageTool = folded.activeToolNames.includes('generate_image');
  const hasExplicitProtocolSection = filteredSections.some(
    (section) => section.id === 'protocol:expression',
  );
  const hasExplicitStateSyncSection = filteredSections.some(
    (section) => section.id === 'protocol:state-sync',
  );

  const initialWorldState: JsonObject =
    selectedOpening?.stateOverrides !== undefined
      ? mergeWorldState(
          folded.initialWorldState,
          selectedOpening.stateOverrides,
          folded.stateContract,
          { allowSecretWrites: true },
        ).nextState
      : folded.initialWorldState;

  if (hasCommitTool && !hasExplicitStateSyncSection) {
    const uiTitleErr = scanText('sandbox_ui:title', folded.sandboxUi?.title);
    if (uiTitleErr !== undefined) {
      return { ok: false, error: uiTitleErr };
    }
    for (const entry of collectPublicStateContractTexts(folded.stateContract)) {
      const fieldErr = scanText(`state_contract:${entry.path}`, entry.text);
      if (fieldErr !== undefined) {
        return { ok: false, error: fieldErr };
      }
    }
  }

  const tier0Parts: string[] = [];
  if (hasDramaXml && !hasExplicitProtocolSection) {
    tier0Parts.push(
      renderNarrativeProtocolBlock(hasA2UI, {
        hasMechanics,
        hasCommitTool,
        hasRenderA2UITool,
        hasGenerateImageTool,
      }),
    );
  }

  for (const section of filteredSections) {
    tier0Parts.push(renderLayerSection(section));
  }

  if (hasCommitTool && !hasExplicitStateSyncSection) {
    tier0Parts.push(
      renderWorldStateContractBlock({
        ...(folded.stateContract !== undefined ? { stateContract: folded.stateContract } : {}),
        initialWorldState,
        ...(folded.sandboxUi !== undefined ? { sandboxUi: folded.sandboxUi } : {}),
      }),
    );
  }

  if (hasA2UI) {
    tier0Parts.push(A2UI_CATALOG_BLOCK);
  }

  if (hasSandboxScripts) {
    tier0Parts.push(renderSandboxMechanicsBlock(sortedSandboxScripts));
  }

  if (cast.playerPersona !== undefined) {
    tier0Parts.push(renderPlayerPersona(cast.playerPersona));
  }

  if (selectedOpening !== undefined) {
    const openingXml = renderOpeningScene(selectedOpening, hasDramaXml);
    if (openingXml !== undefined) {
      tier0Parts.push(openingXml);
    }
  }

  // Synthesize lightweight CharacterDef snapshots from cast.actors for UI avatar/alias resolution & multi-actor rosters
  const characterSnapshots: Record<CharacterId, CharacterDef> = {};
  for (const [, actorProfile] of Object.entries(cast.actors)) {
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

  if (hasGenerateImageTool) {
    const visualRosterXml = renderVisualReferenceRosterBlock(characterSnapshots);
    if (visualRosterXml !== undefined) {
      tier0Parts.push(visualRosterXml);
    }
  }

  const hasTables = Object.keys(folded.tables).length > 0;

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
    ...(hasTables ? { tablesSnapshot: folded.tables } : {}),
    ...(hasSandboxScripts ? { scriptsSnapshot: folded.scripts } : {}),
    ...(folded.sandboxUi !== undefined ? { sandboxUiSnapshot: folded.sandboxUi } : {}),
    ...(folded.permissions !== undefined ? { permissionsSnapshot: folded.permissions } : {}),
    activeToolNames: folded.activeToolNames,
    mode: hasMultiActor ? 'multi-agent' : 'dm',
    tailPlacement: 'after-user',
  };

  return { ok: true, payload };
}
