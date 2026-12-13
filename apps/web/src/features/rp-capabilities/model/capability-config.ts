import {
  BUILTIN_CAPABILITY_IDS,
  type CapabilityConfigValue,
  type CastActorProfile,
  type CharacterId,
  DEFAULT_IMAGE_GEN_MAX_PER_TURN,
  type ImageAspectRatio,
  isPlainObject,
  type JsonObject,
  type JsonValue,
  jsonObjectSchema,
  type LayerOpeningDef,
  MAX_IMAGE_GEN_MAX_PER_TURN,
  MIN_IMAGE_GEN_MAX_PER_TURN,
  type PlayerPersonaDef,
} from '@virtualism/shared';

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

export function readMultiActorMaxTurns(config: CapabilityConfigValue | null | undefined): number {
  if (isPlainObject(config)) {
    const val = config['maxActorsPerTurn'];
    if (typeof val === 'number' && Number.isFinite(val)) {
      return Math.min(MAX_MULTI_ACTOR_TURNS, Math.max(MIN_MULTI_ACTOR_TURNS, Math.round(val)));
    }
  }
  return DEFAULT_MULTI_ACTOR_TURNS;
}

export function readMultiActorMaxTurnsFromMap(
  capabilities: Readonly<Record<string, CapabilityConfigValue | null>> | undefined,
): number {
  return readMultiActorMaxTurns(capabilities?.[BUILTIN_CAPABILITY_IDS.multiActor]);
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

export interface ImageGenCapabilityPatch {
  readonly stylePrompt?: string;
  readonly defaultAspectRatio?: ImageAspectRatio | '';
  readonly maxImagesPerTurn?: number;
  readonly routeId?: string;
}

export function buildImageGenCapabilityConfig(
  currentValue: CapabilityConfigValue | null | undefined,
  patch: Readonly<ImageGenCapabilityPatch>,
): JsonObject {
  const base = cloneJsonObjectOrEmpty(currentValue);
  delete base['enabled'];

  if (patch.stylePrompt !== undefined) {
    const trimmed = patch.stylePrompt.trim();
    if (trimmed.length > 0) {
      base['stylePrompt'] = trimmed;
    } else {
      delete base['stylePrompt'];
    }
  }

  if (patch.defaultAspectRatio !== undefined) {
    if (patch.defaultAspectRatio === '') {
      delete base['defaultAspectRatio'];
    } else {
      base['defaultAspectRatio'] = patch.defaultAspectRatio;
    }
  }

  if (patch.maxImagesPerTurn !== undefined) {
    const raw = Number.isFinite(patch.maxImagesPerTurn)
      ? Math.trunc(patch.maxImagesPerTurn)
      : DEFAULT_IMAGE_GEN_MAX_PER_TURN;
    base['maxImagesPerTurn'] = Math.min(
      MAX_IMAGE_GEN_MAX_PER_TURN,
      Math.max(MIN_IMAGE_GEN_MAX_PER_TURN, raw),
    );
  }

  if (patch.routeId !== undefined) {
    const trimmed = patch.routeId.trim();
    if (trimmed.length > 0) {
      base['routeId'] = trimmed;
    } else {
      delete base['routeId'];
    }
  }

  return base;
}
