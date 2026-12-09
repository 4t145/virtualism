import {
  BUILTIN_CAPABILITY_IDS,
  type CapabilityConfigValue,
  type CastActorProfile,
  type CharacterId,
  isPlainObject,
  type JsonObject,
  type JsonValue,
  jsonObjectSchema,
  type LayerOpeningDef,
  type PlayerPersonaDef,
  type StateContractDef,
} from '@virtualism/shared';

export type CapabilityTriState = 'inherit' | 'enable' | 'disable';

export const MAX_MULTI_ACTOR_TURNS = 4;
export const MIN_MULTI_ACTOR_TURNS = 1;
export const DEFAULT_MULTI_ACTOR_TURNS = 2;

function cloneJsonObjectOrEmpty(value: unknown): Record<string, JsonValue> {
  if (!isPlainObject(value)) {
    return {};
  }
  const parsed = jsonObjectSchema.safeParse(value);
  return parsed.success ? { ...parsed.data } : {};
}

export function readCapabilityTriState(
  capabilities: Readonly<Record<string, CapabilityConfigValue | null>> | undefined,
  capId: string,
): CapabilityTriState {
  if (capabilities === undefined || !Object.hasOwn(capabilities, capId)) {
    return 'inherit';
  }
  const value = capabilities[capId];
  if (value === false || value === null) {
    return 'disable';
  }
  return 'enable';
}

export function defaultEnabledCapabilityValue(capId: string): CapabilityConfigValue {
  if (capId === BUILTIN_CAPABILITY_IDS.cast) {
    return { actors: {} };
  }
  if (capId === BUILTIN_CAPABILITY_IDS.openings) {
    return { items: {} };
  }
  if (capId === BUILTIN_CAPABILITY_IDS.multiActor) {
    return { maxActorsPerTurn: DEFAULT_MULTI_ACTOR_TURNS };
  }
  return true;
}

export function readMultiActorMaxTurns(
  capabilities: Readonly<Record<string, CapabilityConfigValue | null>> | undefined,
): number {
  const raw = capabilities?.[BUILTIN_CAPABILITY_IDS.multiActor];
  if (isPlainObject(raw)) {
    const val = raw['maxActorsPerTurn'];
    if (typeof val === 'number' && Number.isFinite(val)) {
      return Math.min(MAX_MULTI_ACTOR_TURNS, Math.max(MIN_MULTI_ACTOR_TURNS, Math.round(val)));
    }
  }
  return DEFAULT_MULTI_ACTOR_TURNS;
}

export function buildMultiActorCapabilityConfig(
  currentValue: CapabilityConfigValue | null | undefined,
  maxActorsPerTurn: number,
): JsonObject {
  const clamped = Math.min(
    MAX_MULTI_ACTOR_TURNS,
    Math.max(MIN_MULTI_ACTOR_TURNS, Math.round(maxActorsPerTurn)),
  );
  const base = cloneJsonObjectOrEmpty(currentValue);
  return {
    ...base,
    maxActorsPerTurn: clamped,
  };
}

function serializeActorProfile(actor: Readonly<CastActorProfile>): JsonObject {
  const pres: Record<string, JsonValue> = {};
  if (actor.presentation.avatar !== undefined) {
    pres['avatar'] = actor.presentation.avatar;
  }
  if (
    actor.presentation.sprites !== undefined &&
    Object.keys(actor.presentation.sprites).length > 0
  ) {
    pres['sprites'] = { ...actor.presentation.sprites };
  }
  if (actor.presentation.accentHue !== undefined) {
    pres['accentHue'] = actor.presentation.accentHue;
  }
  if (actor.presentation.voice !== undefined) {
    const voice: Record<string, JsonValue> = {};
    if (actor.presentation.voice.providerId !== undefined) {
      voice['providerId'] = actor.presentation.voice.providerId;
    }
    if (actor.presentation.voice.voiceId !== undefined) {
      voice['voiceId'] = actor.presentation.voice.voiceId;
    }
    if (Object.keys(voice).length > 0) {
      pres['voice'] = voice;
    }
  }

  return {
    id: actor.id,
    name: actor.name,
    ...(actor.aliases !== undefined && actor.aliases.length > 0
      ? { aliases: [...actor.aliases] }
      : {}),
    presentation: pres,
  };
}

export function upsertCastActorInConfig(
  currentValue: CapabilityConfigValue | null | undefined,
  actor: Readonly<CastActorProfile>,
): JsonObject {
  const base = cloneJsonObjectOrEmpty(currentValue);
  const prevActors = cloneJsonObjectOrEmpty(base['actors']);
  prevActors[actor.id] = serializeActorProfile(actor);
  return {
    ...base,
    actors: prevActors,
  };
}

export function removeCastActorFromConfig(
  currentValue: CapabilityConfigValue | null | undefined,
  actorId: CharacterId,
): JsonObject {
  const base = cloneJsonObjectOrEmpty(currentValue);
  const prevActors = cloneJsonObjectOrEmpty(base['actors']);
  delete prevActors[actorId];
  return {
    ...base,
    actors: prevActors,
  };
}

export function setCastPlayerPersonaInConfig(
  currentValue: CapabilityConfigValue | null | undefined,
  persona: Readonly<PlayerPersonaDef> | undefined,
): JsonObject {
  const base = cloneJsonObjectOrEmpty(currentValue);
  if (persona === undefined || persona.name.trim().length === 0) {
    delete base['playerPersona'];
    return base;
  }
  const desc = persona.description?.trim();
  return {
    ...base,
    playerPersona: {
      name: persona.name.trim(),
      ...(desc !== undefined && desc.length > 0 ? { description: desc } : {}),
    },
  };
}

function serializeOpeningDef(opening: Readonly<LayerOpeningDef>): JsonObject {
  const serializedSegments: JsonValue[] = opening.segments.map((seg) =>
    seg.kind === 'narration'
      ? {
          kind: 'narration',
          id: seg.id,
          markdown: seg.markdown,
          closed: seg.closed,
        }
      : {
          kind: 'speech',
          id: seg.id,
          characterId: seg.characterId,
          attributes: { ...seg.attributes },
          markdown: seg.markdown,
          closed: seg.closed,
        },
  );
  return {
    id: opening.id,
    ...(opening.order !== undefined ? { order: opening.order } : {}),
    title: opening.title,
    segments: serializedSegments,
    ...(opening.stateOverrides !== undefined ? { stateOverrides: opening.stateOverrides } : {}),
  };
}

export function upsertOpeningInConfig(
  currentValue: CapabilityConfigValue | null | undefined,
  opening: Readonly<LayerOpeningDef>,
): JsonObject {
  const base = cloneJsonObjectOrEmpty(currentValue);
  const prevItems = cloneJsonObjectOrEmpty(base['items']);
  prevItems[opening.id] = serializeOpeningDef(opening);
  return {
    ...base,
    items: prevItems,
  };
}

export function removeOpeningFromConfig(
  currentValue: CapabilityConfigValue | null | undefined,
  openingId: string,
): JsonObject {
  const base = cloneJsonObjectOrEmpty(currentValue);
  const prevItems = cloneJsonObjectOrEmpty(base['items']);
  delete prevItems[openingId];
  return {
    ...base,
    items: prevItems,
  };
}

/**
 * Strips `visibility: 'secret'` fields recursively for accurate Lane 2 public `<current_state>` preview.
 */
export function filterPublicWorldState(
  worldState: Readonly<JsonObject>,
  stateContract?: Readonly<StateContractDef>,
): JsonObject {
  if (stateContract === undefined) {
    return worldState;
  }
  const filterByFields = (
    obj: Readonly<JsonObject>,
    fields: Readonly<Record<string, StateContractDef['fields'][string]>>,
  ): JsonObject => {
    const out: Record<string, JsonValue> = {};
    for (const [key, val] of Object.entries(obj)) {
      if (!Object.hasOwn(obj, key)) {
        continue;
      }
      const schema = fields[key];
      if (schema?.visibility === 'secret') {
        continue;
      }
      if (schema?.kind === 'object' && isPlainObject(val)) {
        const parsedObj = jsonObjectSchema.safeParse(val);
        out[key] = parsedObj.success ? filterByFields(parsedObj.data, schema.properties) : val;
      } else {
        out[key] = val;
      }
    }
    return out;
  };
  return filterByFields(worldState, stateContract.fields);
}
