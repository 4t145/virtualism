import type { CasAssetUri, CharacterId, JsonObject } from './ids.ts';

export { mergeStateContract, mergeStateContracts } from './manifest/overlay-merge.ts';
export {
  characterDefSchema,
  characterPresentationSchema,
  narrativeSegmentSchema,
  parseCharacterDef,
  parseVirtualismPackageExt,
  rawCharacterPresentationSchema,
  stateContractDefSchema,
  stateContractPatchDefSchema,
  stateFieldSchema,
  virtualismPackageExtSchema,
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
      readonly description?: string;
    };

export interface StateContractPatchDef {
  readonly fieldsPatch?: Readonly<Record<string, StateFieldSchema | null>>;
  readonly initialStateMerge?: JsonObject;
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
  /** On-disk manifests may use relative paths rewritten to CasAssetUri during import; runtime memory strictly uses CasAssetUri when present. */
  readonly avatar?: CasAssetUri;
  readonly sprites?: Readonly<Record<string, CasAssetUri>>;
  readonly accentHue?: number;
  readonly voice?: CharacterVoiceDef;
}

export interface RawCharacterPresentationDef {
  readonly avatar?: string;
  readonly sprites?: Readonly<Record<string, string>>;
  readonly accentHue?: number;
  readonly voice?: CharacterVoiceDef;
}

/** Lightweight runtime character snapshot embedded inside `ScenarioLockPayload.characterSnapshots`. */
export interface CharacterDef {
  readonly id: CharacterId;
  readonly version: string;
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly persona: CharacterPersonaDef;
  readonly stateExtension?: StateContractDef;
  readonly presentation: CharacterPresentationDef;
}

/** Standard top-level `"virtualism"` manifest extension inside `package.json`. */
export interface VirtualismPackageExt {
  readonly schemaVersion: 1;
  readonly layers?: readonly string[];
  /** Pure-data content pack dependencies (distinct from executable npm `dependencies`). */
  readonly contentDependencies?: Readonly<Record<string, string>>;
  readonly sourceUrl?: string;
}
