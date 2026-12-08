import type {
  CasAssetUri,
  CharacterId,
  JsonObject,
  OverlayId,
  ScenarioId,
  WorldId,
} from './ids.ts';
import type { NarrativeSegment } from './narrative-xml.ts';

export {
  applyCharacterOverlays,
  applyKeyedListPatch,
  applyOrderedKeyedListPatch,
  applyOverlayPatches,
  applyScenarioOverlays,
  applyWorldOverlays,
  mergeStateContract,
  mergeStateContracts,
  type OverlayableAssetBundle,
  sortOverlayPatches,
} from './manifest/overlay-merge.ts';
export {
  characterDefSchema,
  loreEntryDefSchema,
  overlayPatchDefSchema,
  overlayTargetPatchSchema,
  parseCharacterDef,
  parseOverlayPatchDef,
  parseRawCharacterDef,
  parseScenarioDef,
  parseVirtualismPackageExt,
  parseWorldDef,
  rawCharacterDefSchema,
  ruleBlockDefSchema,
  scenarioDefSchema,
  scenarioOpeningDefSchema,
  stateContractDefSchema,
  stateContractPatchDefSchema,
  stateFieldSchema,
  tier0BlockDefSchema,
  virtualismPackageExtSchema,
  worldDefSchema,
} from './manifest/schemas.ts';

export interface StateContractDef {
  readonly fields: Readonly<Record<string, StateFieldSchema>>;
  readonly initialState: JsonObject;
}

export type StateFieldSchema =
  | {
      readonly kind: 'number' | 'integer';
      readonly visibility?: 'public' | 'secret';
      readonly min?: number;
      readonly max?: number;
      /** Sibling key (e.g. "maxHp") or dot-separated path from state root (e.g. "stats.maxHp"). */
      readonly maxRef?: string;
      readonly description?: string;
    }
  | {
      readonly kind: 'string' | 'boolean';
      readonly visibility?: 'public' | 'secret';
      readonly enumValues?: readonly string[];
      readonly description?: string;
    }
  | {
      /** Serialized as Record<ItemId, JsonObject> keyed map for homomorphic recursive merge. */
      readonly kind: 'collection';
      readonly visibility?: 'public' | 'secret';
      readonly itemFields: Readonly<Record<string, StateFieldSchema>>;
      readonly description?: string;
    }
  | {
      readonly kind: 'object';
      readonly visibility?: 'public' | 'secret';
      readonly properties: Readonly<Record<string, StateFieldSchema>>;
    };

export interface Tier0BlockDef {
  readonly id: string;
  readonly order: number;
  readonly title?: string;
  readonly content: string;
}

export interface LoreEntryDef {
  readonly id: string;
  readonly order: number;
  readonly content: string;
  readonly trigger: {
    readonly keywords?: readonly string[];
    readonly secondary?: { readonly mode: 'all' | 'none'; readonly keywords: readonly string[] };
    readonly when?: string;
    readonly scanWindowTurns?: number;
    readonly allowRecursion?: boolean;
  };
  readonly lifecycle?: {
    readonly stickyTurns?: number;
    readonly cooldownTurns?: number;
    readonly inclusionGroup?: { readonly group: string; readonly priority: number };
  };
}

export interface RuleBlockDef {
  readonly id: string;
  readonly order: number;
  readonly when: string;
  readonly content: string;
}

export interface WorldDef {
  readonly id: WorldId;
  readonly version: string;
  readonly title: string;
  readonly summary?: string;
  readonly tier0Blocks: readonly Tier0BlockDef[];
  readonly loreEntries: readonly LoreEntryDef[];
  readonly ruleBlocks: readonly RuleBlockDef[];
  readonly stateContract?: StateContractDef;
}

export interface CharacterPersonaDef {
  readonly coreIdentity: string;
  readonly speechStyle?: string;
  readonly dialogueExamples?: ReadonlyArray<
    ReadonlyArray<{ readonly speaker: string; readonly text: string }>
  >;
}

export interface CharacterVoiceDef {
  readonly providerId?: string;
  readonly voiceId?: string;
}

export interface CharacterPresentationDef {
  /** On-disk manifests may use relative paths rewritten to CasAssetUri during import; runtime memory strictly uses CasAssetUri. */
  readonly avatar: CasAssetUri;
  readonly sprites?: Readonly<Record<string, CasAssetUri>>;
  readonly accentHue?: number;
  readonly voice?: CharacterVoiceDef;
}

export interface RawCharacterPresentationDef {
  readonly avatar: string;
  readonly sprites?: Readonly<Record<string, string>>;
  readonly accentHue?: number;
  readonly voice?: CharacterVoiceDef;
}

export interface CharacterDef {
  readonly id: CharacterId;
  readonly version: string;
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly persona: CharacterPersonaDef;
  readonly dynamicTraits?: readonly RuleBlockDef[];
  readonly stateExtension?: StateContractDef;
  readonly presentation: CharacterPresentationDef;
}

/** Pre-CAS on-disk character representation before relative media paths are rewritten to `CasAssetUri`. */
export interface RawCharacterDef {
  readonly id: CharacterId;
  readonly version: string;
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly persona: CharacterPersonaDef;
  readonly dynamicTraits?: readonly RuleBlockDef[];
  readonly stateExtension?: StateContractDef;
  readonly presentation: RawCharacterPresentationDef;
}

export interface ScenarioOpeningDef {
  readonly id: string;
  readonly title: string;
  readonly segments: readonly NarrativeSegment[];
  readonly stateOverrides?: JsonObject;
}

export interface ScenarioOptionsDef {
  readonly tailPlacement?: 'after-user';
  readonly enableGenerativeA2UI?: boolean;
  readonly maxActorsPerPlayerTurn?: number;
}

export interface ScenarioDef {
  readonly id: ScenarioId;
  readonly version: string;
  readonly title: string;
  readonly mode: 'dm' | 'multi-agent';
  readonly worldId?: WorldId;
  readonly characterIds: readonly CharacterId[];
  readonly playerPersona?: { readonly name: string; readonly description?: string };
  readonly openings: readonly ScenarioOpeningDef[];
  readonly options?: ScenarioOptionsDef;
}

/** Conflict-free incremental upsert/delete patch over ordered keyed block lists. */
export interface KeyedListPatch<T extends { readonly id: string }> {
  readonly upsert?: readonly T[];
  readonly removeIds?: readonly string[];
}

export interface StateContractPatchDef {
  readonly fieldsPatch?: Readonly<Record<string, StateFieldSchema | null>>;
  readonly initialStateMerge?: JsonObject;
}

export type OverlayTargetPatch =
  | {
      readonly targetKind: 'world';
      readonly targetId: WorldId;
      readonly title?: string;
      readonly summary?: string;
      readonly tier0Blocks?: KeyedListPatch<Tier0BlockDef>;
      readonly loreEntries?: KeyedListPatch<LoreEntryDef>;
      readonly ruleBlocks?: KeyedListPatch<RuleBlockDef>;
      readonly stateContract?: StateContractPatchDef;
    }
  | {
      readonly targetKind: 'character';
      readonly targetId: CharacterId;
      readonly name?: string;
      readonly personaPatch?: Partial<CharacterPersonaDef>;
      readonly dynamicTraits?: KeyedListPatch<RuleBlockDef>;
      readonly stateExtension?: StateContractPatchDef;
      readonly presentationPatch?: Partial<CharacterPresentationDef>;
    }
  | {
      readonly targetKind: 'scenario';
      readonly targetId: ScenarioId;
      readonly title?: string;
      readonly characterIds?: readonly CharacterId[];
      readonly playerPersona?: ScenarioDef['playerPersona'];
      readonly openings?: KeyedListPatch<ScenarioOpeningDef>;
      readonly optionsPatch?: ScenarioOptionsDef;
    };

/** Unified model for local user headcanon overlays and conflict-free DLC patch packs. */
export interface OverlayPatchDef {
  readonly id: OverlayId;
  readonly version: string;
  readonly title: string;
  /** Multiple active overlays fold deterministically in `(priority ASC, id ASC)` order. */
  readonly priority: number;
  readonly patches: readonly OverlayTargetPatch[];
}

/** Standard top-level `"virtualism"` manifest extension inside `package.json`. */
export interface VirtualismPackageExt {
  readonly schemaVersion: 1;
  readonly layers?: readonly string[];
  readonly worlds?: readonly string[];
  readonly characters?: readonly string[];
  readonly scenarios?: readonly string[];
  readonly overlays?: readonly string[];
  /** Pure-data content pack dependencies (distinct from executable npm `dependencies`). */
  readonly contentDependencies?: Readonly<Record<string, string>>;
  readonly sourceUrl?: string;
}
