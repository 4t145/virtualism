import { useLocalization } from '@fluent/react';
import {
  BUILTIN_CAPABILITY_IDS,
  type CapabilityConfigValue,
  type CastActorProfile,
  casAssetUriSchema,
  characterIdSchema,
  type JsonObject,
  jsonObjectSchema,
  type LayerId,
  type LayerOpeningDef,
  type NarrativeSegment,
  type PromptLayerDef,
  readCastCapability,
  readOpeningsCapability,
} from '@virtualism/shared';
import { Ban, BookOpen, Pencil, Play, Plus, RotateCcw, Trash2, Users, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../../shared/i18n.ts';
import {
  Badge,
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from '../../../../shared/ui.ts';
import {
  type CapabilityTriState,
  readCapabilityTriState,
  removeCastActorFromConfig,
  removeOpeningFromConfig,
  setCastPlayerPersonaInConfig,
  upsertCastActorInConfig,
  upsertOpeningInConfig,
} from '../../model/capability-editors.ts';
import { resolveLayerKind } from '../../model/folder-tags.ts';
import type { CapabilityDiffEntry } from '../../model/tree-diff.ts';
import { StateTreeDiffExplorer } from '../state-tree-diff-explorer.tsx';

export interface CastOpeningsEditorProps {
  readonly draft: PromptLayerDef;
  readonly inheritedCapabilities: Readonly<Record<string, true | JsonObject>>;
  readonly capabilityDiffs?: readonly CapabilityDiffEntry[];
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly onSetCapabilityMode: (capId: string, mode: CapabilityTriState) => void;
  readonly onSetCapabilityConfig: (capId: string, value: CapabilityConfigValue | null) => void;
  readonly onPromoteToRecipe: () => void;
}

interface ActorFormState {
  readonly id: string;
  readonly name: string;
  readonly aliases: string;
  readonly accentHue: string;
  readonly avatar: string;
}

const EMPTY_ACTOR_FORM: ActorFormState = {
  id: '',
  name: '',
  aliases: '',
  accentHue: '210',
  avatar: '',
};

interface OpeningSegmentDraft {
  readonly id: string;
  readonly kind: 'narration' | 'speech';
  readonly characterId: string;
  readonly emotion: string;
  readonly markdown: string;
}

interface OpeningFormState {
  readonly id: string;
  readonly order: string;
  readonly title: string;
  readonly stateOverridesJson: string;
  readonly segments: readonly OpeningSegmentDraft[];
}

function makeDefaultOpeningForm(nextIndex: number): OpeningFormState {
  return {
    id: `opening-${nextIndex}`,
    order: String(nextIndex * 10),
    title: '',
    stateOverridesJson: '',
    segments: [
      {
        id: 'seg-1',
        kind: 'narration',
        characterId: '',
        emotion: '',
        markdown: '',
      },
    ],
  };
}

/**
 * Tab 4 (`角色与开场`): Clean narrative-first authoring for Cast Actors, Player Persona,
 * and Opening Branches — no confusing technical tri-state cards. Automatically maintains
 * `capabilities.cast` and `capabilities.openings` when items are added or edited.
 */
export function CastOpeningsEditor({
  draft,
  inheritedCapabilities,
  capabilityDiffs,
  layerTitles,
  onSetCapabilityMode,
  onSetCapabilityConfig,
  onPromoteToRecipe,
}: CastOpeningsEditorProps) {
  const { l10n } = useLocalization();
  const draftKind = resolveLayerKind(draft);
  const isVlayerOpeningsGated = draftKind === 'vlayer';

  const [addingActor, setAddingActor] = useState(false);
  const [editingActorId, setEditingActorId] = useState<string | null>(null);
  const [actorForm, setActorForm] = useState<ActorFormState>(EMPTY_ACTOR_FORM);
  const [actorError, setActorError] = useState<string | null>(null);

  const [addingOpening, setAddingOpening] = useState(false);
  const [editingOpeningId, setEditingOpeningId] = useState<string | null>(null);
  const [openingForm, setOpeningForm] = useState<OpeningFormState>(() => makeDefaultOpeningForm(1));
  const [openingError, setOpeningError] = useState<string | null>(null);

  const castMode = readCapabilityTriState(draft.capabilities, BUILTIN_CAPABILITY_IDS.cast);
  const openingsMode = readCapabilityTriState(draft.capabilities, BUILTIN_CAPABILITY_IDS.openings);
  const hasInheritedCast = Object.hasOwn(inheritedCapabilities, BUILTIN_CAPABILITY_IDS.cast);
  const hasInheritedOpenings = Object.hasOwn(
    inheritedCapabilities,
    BUILTIN_CAPABILITY_IDS.openings,
  );

  const castData = useMemo(() => readCastCapability(draft.capabilities), [draft.capabilities]);
  const castActors = Object.values(castData.actors);
  const openingsList = useMemo(
    () => readOpeningsCapability(draft.capabilities),
    [draft.capabilities],
  );

  const castDiff = useMemo(
    () => capabilityDiffs?.find((item) => item.capabilityId === BUILTIN_CAPABILITY_IDS.cast),
    [capabilityDiffs],
  );
  const openingsDiff = useMemo(
    () => capabilityDiffs?.find((item) => item.capabilityId === BUILTIN_CAPABILITY_IDS.openings),
    [capabilityDiffs],
  );

  const handleSaveActor = (): void => {
    setActorError(null);
    const idRes = characterIdSchema.safeParse(actorForm.id.trim());
    if (!idRes.success) {
      setActorError(formatFluentMessage(l10n, 'lanes-editor-invalid-actor-id'));
      return;
    }
    const cleanName = actorForm.name.trim();
    if (cleanName.length === 0) {
      return;
    }

    const parsedHue = Number(actorForm.accentHue.trim());
    const validHue =
      actorForm.accentHue.trim().length > 0 &&
      Number.isFinite(parsedHue) &&
      parsedHue >= 0 &&
      parsedHue <= 360
        ? parsedHue
        : undefined;

    let validAvatar: CastActorProfile['presentation']['avatar'];
    const trimmedAvatar = actorForm.avatar.trim();
    if (trimmedAvatar.length > 0) {
      const avatarRes = casAssetUriSchema.safeParse(trimmedAvatar);
      if (!avatarRes.success) {
        setActorError(formatFluentMessage(l10n, 'lanes-cast-invalid-avatar'));
        return;
      }
      validAvatar = avatarRes.data;
    }

    const aliases = actorForm.aliases
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);

    const profile: CastActorProfile = {
      id: idRes.data,
      name: cleanName,
      ...(aliases.length > 0 ? { aliases } : {}),
      presentation: {
        ...(validAvatar !== undefined ? { avatar: validAvatar } : {}),
        ...(validHue !== undefined ? { accentHue: validHue } : {}),
      },
    };

    const nextConfig = upsertCastActorInConfig(
      draft.capabilities?.[BUILTIN_CAPABILITY_IDS.cast],
      profile,
    );
    onSetCapabilityConfig(BUILTIN_CAPABILITY_IDS.cast, nextConfig);
    setAddingActor(false);
    setEditingActorId(null);
    setActorForm(EMPTY_ACTOR_FORM);
  };

  const handleRemoveActor = (actorId: CastActorProfile['id']): void => {
    const nextConfig = removeCastActorFromConfig(
      draft.capabilities?.[BUILTIN_CAPABILITY_IDS.cast],
      actorId,
    );
    const remainingActors = Object.keys(readCastCapability({ cast: nextConfig }).actors).length;
    const hasPersona = (castData.playerPersona?.name.trim().length ?? 0) > 0;
    if (remainingActors === 0 && !hasPersona) {
      onSetCapabilityMode(BUILTIN_CAPABILITY_IDS.cast, 'inherit');
    } else {
      onSetCapabilityConfig(BUILTIN_CAPABILITY_IDS.cast, nextConfig);
    }
  };

  const handleUpdatePlayerPersona = (nextName: string, nextDesc?: string): void => {
    const nextConfig = setCastPlayerPersonaInConfig(
      draft.capabilities?.[BUILTIN_CAPABILITY_IDS.cast],
      nextName.trim().length > 0
        ? {
            name: nextName,
            ...(nextDesc !== undefined ? { description: nextDesc } : {}),
          }
        : undefined,
    );
    if (castActors.length === 0 && nextName.trim().length === 0) {
      onSetCapabilityMode(BUILTIN_CAPABILITY_IDS.cast, 'inherit');
    } else {
      onSetCapabilityConfig(BUILTIN_CAPABILITY_IDS.cast, nextConfig);
    }
  };

  const handleSaveOpening = (): void => {
    setOpeningError(null);
    const cleanId = openingForm.id.trim();
    const cleanTitle = openingForm.title.trim();
    if (cleanId.length === 0 || cleanTitle.length === 0) {
      return;
    }

    const parsedOrder = Number(openingForm.order.trim());
    const validOrder =
      openingForm.order.trim().length > 0 && Number.isFinite(parsedOrder) ? parsedOrder : undefined;

    let stateOverrides: JsonObject | undefined;
    const trimmedOverrides = openingForm.stateOverridesJson.trim();
    if (trimmedOverrides.length > 0) {
      try {
        const raw: unknown = JSON.parse(trimmedOverrides);
        const parsed = jsonObjectSchema.safeParse(raw);
        if (!parsed.success) {
          setOpeningError(formatFluentMessage(l10n, 'lanes-editor-state-json-invalid'));
          return;
        }
        stateOverrides = parsed.data;
      } catch {
        setOpeningError(formatFluentMessage(l10n, 'lanes-editor-state-json-invalid'));
        return;
      }
    }

    const segments: NarrativeSegment[] = [];
    for (let i = 0; i < openingForm.segments.length; i += 1) {
      const seg = openingForm.segments[i];
      if (seg === undefined || seg.markdown.trim().length === 0) {
        continue;
      }
      const segId = seg.id.trim() || `seg-${i + 1}`;
      if (seg.kind === 'speech') {
        const charId = seg.characterId.trim();
        if (charId.length === 0) {
          setOpeningError(formatFluentMessage(l10n, 'lanes-openings-speech-char-required'));
          return;
        }
        segments.push({
          kind: 'speech',
          id: segId,
          characterId: charId,
          attributes: seg.emotion.trim().length > 0 ? { emotion: seg.emotion.trim() } : {},
          markdown: seg.markdown,
          closed: true,
        });
      } else {
        segments.push({
          kind: 'narration',
          id: segId,
          markdown: seg.markdown,
          closed: true,
        });
      }
    }

    const openingDef: LayerOpeningDef = {
      id: cleanId,
      ...(validOrder !== undefined ? { order: validOrder } : {}),
      title: cleanTitle,
      segments,
      ...(stateOverrides !== undefined ? { stateOverrides } : {}),
    };

    const nextConfig = upsertOpeningInConfig(
      draft.capabilities?.[BUILTIN_CAPABILITY_IDS.openings],
      openingDef,
    );
    onSetCapabilityConfig(BUILTIN_CAPABILITY_IDS.openings, nextConfig);
    setAddingOpening(false);
    setEditingOpeningId(null);
    setOpeningForm(makeDefaultOpeningForm(openingsList.length + 2));
  };

  const handleRemoveOpening = (openingId: string): void => {
    const nextConfig = removeOpeningFromConfig(
      draft.capabilities?.[BUILTIN_CAPABILITY_IDS.openings],
      openingId,
    );
    const remaining = readOpeningsCapability({ openings: nextConfig }).length;
    if (remaining === 0) {
      onSetCapabilityMode(BUILTIN_CAPABILITY_IDS.openings, 'inherit');
    } else {
      onSetCapabilityConfig(BUILTIN_CAPABILITY_IDS.openings, nextConfig);
    }
  };

  const openEditOpening = (opening: LayerOpeningDef): void => {
    setAddingOpening(false);
    setEditingOpeningId(opening.id);
    setOpeningError(null);
    setOpeningForm({
      id: opening.id,
      order: String(opening.order ?? 500),
      title: opening.title,
      stateOverridesJson:
        opening.stateOverrides !== undefined ? JSON.stringify(opening.stateOverrides, null, 2) : '',
      segments:
        opening.segments.length > 0
          ? opening.segments.map((seg) =>
              seg.kind === 'speech'
                ? {
                    id: seg.id,
                    kind: 'speech',
                    characterId: seg.characterId,
                    emotion: seg.attributes['emotion'] ?? '',
                    markdown: seg.markdown,
                  }
                : {
                    id: seg.id,
                    kind: 'narration',
                    characterId: '',
                    emotion: '',
                    markdown: seg.markdown,
                  },
            )
          : [
              {
                id: 'seg-1',
                kind: 'narration',
                characterId: '',
                emotion: '',
                markdown: '',
              },
            ],
    });
  };

  return (
    <div data-editor-panel="cast" className="space-y-5 text-xs">
      {/* Section A: Cast Actors & Player Persona */}
      <section data-capability-panel="cast" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
            <Users className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-cast-panel-heading')}</span>
            {castActors.length > 0 && (
              <Badge variant="muted" className="font-mono text-[10px]">
                {castActors.length}
              </Badge>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {hasInheritedCast && castMode !== 'disable' && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-[11px] text-fg-muted hover:text-status-danger"
                data-mask-inherited-cast="true"
                onClick={() => onSetCapabilityMode(BUILTIN_CAPABILITY_IDS.cast, 'disable')}
              >
                <Ban className="h-3 w-3" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-cast-mask-inherited-btn')}</span>
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              data-cast-add-actor-btn="true"
              onClick={() => {
                setEditingActorId(null);
                setActorForm(EMPTY_ACTOR_FORM);
                setActorError(null);
                setAddingActor(true);
              }}
            >
              <Plus className="h-3 w-3" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-cast-add-actor-btn')}</span>
            </Button>
          </div>
        </div>

        {castMode === 'disable' && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-danger/40 bg-status-danger/10 px-3 py-2 text-[11px] text-status-danger">
            <span>{formatFluentMessage(l10n, 'lanes-cast-masked-notice')}</span>
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[11px]"
              onClick={() => onSetCapabilityMode(BUILTIN_CAPABILITY_IDS.cast, 'inherit')}
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-action-restore')}</span>
            </Button>
          </div>
        )}

        {(addingActor || editingActorId !== null) && (
          <div
            data-cast-actor-form="true"
            className="space-y-2 rounded-lg border border-accent-primary/40 bg-surface-canvas p-3"
          >
            <div className="grid gap-2 sm:grid-cols-2">
              <Input
                value={actorForm.id}
                disabled={editingActorId !== null}
                onChange={(event) => setActorForm((prev) => ({ ...prev, id: event.target.value }))}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-cast-actor-id-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(l10n, 'lanes-cast-actor-id-input', 'aria-label')}
                className="font-mono text-xs"
              />
              <Input
                value={actorForm.name}
                onChange={(event) =>
                  setActorForm((prev) => ({ ...prev, name: event.target.value }))
                }
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-cast-actor-name-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(
                  l10n,
                  'lanes-cast-actor-name-input',
                  'aria-label',
                )}
                className="text-xs"
              />
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <Input
                value={actorForm.aliases}
                onChange={(event) =>
                  setActorForm((prev) => ({ ...prev, aliases: event.target.value }))
                }
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-cast-actor-aliases-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(
                  l10n,
                  'lanes-cast-actor-aliases-input',
                  'aria-label',
                )}
                className="text-xs"
              />
              <Input
                type="number"
                min={0}
                max={360}
                value={actorForm.accentHue}
                onChange={(event) =>
                  setActorForm((prev) => ({ ...prev, accentHue: event.target.value }))
                }
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-cast-actor-hue-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(l10n, 'lanes-cast-actor-hue-input', 'aria-label')}
                className="font-mono text-xs"
              />
            </div>

            <Input
              value={actorForm.avatar}
              onChange={(event) =>
                setActorForm((prev) => ({ ...prev, avatar: event.target.value }))
              }
              placeholder={formatFluentAttribute(
                l10n,
                'lanes-cast-actor-avatar-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(
                l10n,
                'lanes-cast-actor-avatar-input',
                'aria-label',
              )}
              className="font-mono text-xs"
            />

            {actorError !== null && <Badge variant="danger">{actorError}</Badge>}

            <div className="flex justify-end gap-1.5">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setAddingActor(false);
                  setEditingActorId(null);
                  setActorError(null);
                }}
              >
                {formatFluentMessage(l10n, 'common-action-cancel')}
              </Button>
              <Button
                variant="default"
                size="sm"
                disabled={actorForm.id.trim().length === 0 || actorForm.name.trim().length === 0}
                onClick={handleSaveActor}
              >
                {formatFluentMessage(l10n, 'common-action-save')}
              </Button>
            </div>
          </div>
        )}

        {castActors.length === 0 && !addingActor ? (
          <p className="rounded-lg border border-dashed border-border-subtle bg-surface-canvas/50 px-3 py-2.5 text-[11px] text-fg-muted">
            {formatFluentMessage(l10n, 'lanes-cast-actors-empty')}
          </p>
        ) : (
          <ul className="space-y-1.5">
            {castActors.map((actor) => (
              <li
                key={actor.id}
                data-cast-actor-row={actor.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-canvas px-3 py-2"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-fg-primary">{actor.name}</span>
                    <Badge variant="muted" className="font-mono text-[10px]">
                      {actor.id}
                    </Badge>
                    {actor.presentation.accentHue !== undefined && (
                      <Badge variant="muted" className="font-mono text-[10px]">
                        {formatFluentMessage(l10n, 'lanes-cast-hue-badge', {
                          hue: actor.presentation.accentHue,
                        })}
                      </Badge>
                    )}
                  </div>
                  {actor.aliases !== undefined && actor.aliases.length > 0 && (
                    <div className="text-[10px] text-fg-muted">{actor.aliases.join(' · ')}</div>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-0.5">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6"
                    aria-label={formatFluentMessage(l10n, 'common-action-edit')}
                    onClick={() => {
                      setAddingActor(false);
                      setEditingActorId(actor.id);
                      setActorError(null);
                      setActorForm({
                        id: actor.id,
                        name: actor.name,
                        aliases: (actor.aliases ?? []).join(', '),
                        accentHue:
                          actor.presentation.accentHue !== undefined
                            ? String(actor.presentation.accentHue)
                            : '',
                        avatar: actor.presentation.avatar ?? '',
                      });
                    }}
                  >
                    <Pencil className="h-3 w-3" aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6"
                    aria-label={formatFluentMessage(l10n, 'common-action-remove')}
                    onClick={() => handleRemoveActor(actor.id)}
                  >
                    <Trash2 className="h-3 w-3 text-status-danger" aria-hidden="true" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {/* Optional Player Persona */}
        <div className="space-y-1.5 rounded-lg border border-border-subtle bg-surface-canvas p-3">
          <div className="font-medium text-fg-secondary">
            {formatFluentMessage(l10n, 'lanes-cast-player-persona-heading')}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Input
              value={castData.playerPersona?.name ?? ''}
              onChange={(event) =>
                handleUpdatePlayerPersona(event.target.value, castData.playerPersona?.description)
              }
              placeholder={formatFluentAttribute(
                l10n,
                'lanes-cast-player-name-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(l10n, 'lanes-cast-player-name-input', 'aria-label')}
              className="h-8 text-xs"
            />
            <Input
              value={castData.playerPersona?.description ?? ''}
              onChange={(event) => {
                const nextName = castData.playerPersona?.name ?? '';
                if (nextName.trim().length === 0) {
                  return;
                }
                handleUpdatePlayerPersona(nextName, event.target.value);
              }}
              disabled={(castData.playerPersona?.name ?? '').trim().length === 0}
              placeholder={formatFluentAttribute(
                l10n,
                'lanes-cast-player-desc-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(l10n, 'lanes-cast-player-desc-input', 'aria-label')}
              className="h-8 text-xs"
            />
          </div>
        </div>

        {castDiff?.configTreeDiff !== undefined &&
          castDiff.configTreeDiff.counts.totalChanges > 0 && (
            <StateTreeDiffExplorer
              diff={castDiff.configTreeDiff}
              {...(layerTitles !== undefined ? { layerTitles } : {})}
              scope="editor-cap:cast"
              compact={true}
            />
          )}
      </section>

      {/* Section B: Opening Branches (`vrecipe` direct editor vs `vlayer` 1-click promote callout) */}
      <section className="space-y-3 border-t border-border-subtle pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
            <BookOpen className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-openings-panel-heading')}</span>
            {!isVlayerOpeningsGated && openingsList.length > 0 && (
              <Badge variant="muted" className="font-mono text-[10px]">
                {openingsList.length}
              </Badge>
            )}
          </div>

          {!isVlayerOpeningsGated && (
            <div className="flex items-center gap-1.5">
              {hasInheritedOpenings && openingsMode !== 'disable' && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-[11px] text-fg-muted hover:text-status-danger"
                  onClick={() => onSetCapabilityMode(BUILTIN_CAPABILITY_IDS.openings, 'disable')}
                >
                  <Ban className="h-3 w-3" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'lanes-openings-mask-inherited-btn')}</span>
                </Button>
              )}
              <Button
                variant="secondary"
                size="sm"
                data-openings-add-btn="true"
                onClick={() => {
                  setEditingOpeningId(null);
                  setOpeningError(null);
                  setOpeningForm(makeDefaultOpeningForm(openingsList.length + 1));
                  setAddingOpening(true);
                }}
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-openings-add-btn')}</span>
              </Button>
            </div>
          )}
        </div>

        {isVlayerOpeningsGated ? (
          <div
            data-openings-vrecipe-gate="true"
            className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-accent-primary/35 bg-accent-primary/10 px-3 py-2.5"
          >
            <p className="min-w-0 flex-1 text-[11px] leading-relaxed text-fg-secondary">
              {formatFluentMessage(l10n, 'lanes-openings-vrecipe-gate-desc')}
            </p>
            <Button
              variant="default"
              size="sm"
              data-promote-to-vrecipe-openings="true"
              onClick={onPromoteToRecipe}
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-openings-vrecipe-gate-btn')}</span>
            </Button>
          </div>
        ) : (
          <div data-capability-panel="openings" className="space-y-2.5">
            {openingsMode === 'disable' && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-danger/40 bg-status-danger/10 px-3 py-2 text-[11px] text-status-danger">
                <span>{formatFluentMessage(l10n, 'lanes-openings-masked-notice')}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-[11px]"
                  onClick={() => onSetCapabilityMode(BUILTIN_CAPABILITY_IDS.openings, 'inherit')}
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'lanes-action-restore')}</span>
                </Button>
              </div>
            )}

            {(addingOpening || editingOpeningId !== null) && (
              <div
                data-opening-editor-form="true"
                className="space-y-2.5 rounded-lg border border-accent-primary/40 bg-surface-canvas p-3"
              >
                <div className="grid gap-2 sm:grid-cols-3">
                  <Input
                    value={openingForm.id}
                    disabled={editingOpeningId !== null}
                    onChange={(event) =>
                      setOpeningForm((prev) => ({ ...prev, id: event.target.value }))
                    }
                    placeholder={formatFluentAttribute(
                      l10n,
                      'lanes-openings-id-input',
                      'placeholder',
                    )}
                    aria-label={formatFluentAttribute(
                      l10n,
                      'lanes-openings-id-input',
                      'aria-label',
                    )}
                    className="font-mono text-xs"
                  />
                  <Input
                    value={openingForm.title}
                    onChange={(event) =>
                      setOpeningForm((prev) => ({ ...prev, title: event.target.value }))
                    }
                    placeholder={formatFluentAttribute(
                      l10n,
                      'lanes-openings-title-input',
                      'placeholder',
                    )}
                    aria-label={formatFluentAttribute(
                      l10n,
                      'lanes-openings-title-input',
                      'aria-label',
                    )}
                    className="text-xs"
                  />
                  <Input
                    type="number"
                    value={openingForm.order}
                    onChange={(event) =>
                      setOpeningForm((prev) => ({ ...prev, order: event.target.value }))
                    }
                    placeholder={formatFluentAttribute(
                      l10n,
                      'lanes-editor-order-input',
                      'placeholder',
                    )}
                    aria-label={formatFluentAttribute(
                      l10n,
                      'lanes-editor-order-input',
                      'aria-label',
                    )}
                    className="font-mono text-xs"
                  />
                </div>

                {/* Segments Builder */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-fg-secondary">
                      {formatFluentMessage(l10n, 'lanes-openings-segments-heading')}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-[11px]"
                      onClick={() =>
                        setOpeningForm((prev) => ({
                          ...prev,
                          segments: [
                            ...prev.segments,
                            {
                              id: `seg-${prev.segments.length + 1}`,
                              kind: 'narration',
                              characterId: '',
                              emotion: '',
                              markdown: '',
                            },
                          ],
                        }))
                      }
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" />
                      <span>{formatFluentMessage(l10n, 'lanes-openings-add-segment')}</span>
                    </Button>
                  </div>

                  {openingForm.segments.map((seg, idx) => (
                    <div
                      key={`${seg.id}-${idx}`}
                      className="space-y-1.5 rounded border border-border-subtle bg-surface-panel p-2"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <Select
                          value={seg.kind}
                          onValueChange={(next) => {
                            if (next !== 'narration' && next !== 'speech') {
                              return;
                            }
                            setOpeningForm((prev) => ({
                              ...prev,
                              segments: prev.segments.map((item, i) =>
                                i === idx ? { ...item, kind: next } : item,
                              ),
                            }));
                          }}
                        >
                          <SelectTrigger
                            aria-label={formatFluentMessage(
                              l10n,
                              'lanes-openings-segment-kind-label',
                            )}
                            className="h-7 w-36 text-xs"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="narration">
                              {formatFluentMessage(l10n, 'lanes-openings-segment-narration')}
                            </SelectItem>
                            <SelectItem value="speech">
                              {formatFluentMessage(l10n, 'lanes-openings-segment-speech')}
                            </SelectItem>
                          </SelectContent>
                        </Select>

                        {seg.kind === 'speech' && (
                          <>
                            <Input
                              value={seg.characterId}
                              onChange={(event) =>
                                setOpeningForm((prev) => ({
                                  ...prev,
                                  segments: prev.segments.map((item, i) =>
                                    i === idx ? { ...item, characterId: event.target.value } : item,
                                  ),
                                }))
                              }
                              placeholder={formatFluentAttribute(
                                l10n,
                                'lanes-openings-segment-char-input',
                                'placeholder',
                              )}
                              aria-label={formatFluentAttribute(
                                l10n,
                                'lanes-openings-segment-char-input',
                                'aria-label',
                              )}
                              className="h-7 w-28 font-mono text-xs"
                            />
                            <Input
                              value={seg.emotion}
                              onChange={(event) =>
                                setOpeningForm((prev) => ({
                                  ...prev,
                                  segments: prev.segments.map((item, i) =>
                                    i === idx ? { ...item, emotion: event.target.value } : item,
                                  ),
                                }))
                              }
                              placeholder={formatFluentAttribute(
                                l10n,
                                'lanes-openings-segment-emotion-input',
                                'placeholder',
                              )}
                              aria-label={formatFluentAttribute(
                                l10n,
                                'lanes-openings-segment-emotion-input',
                                'aria-label',
                              )}
                              className="h-7 w-24 text-xs"
                            />
                          </>
                        )}

                        {openingForm.segments.length > 1 && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="ml-auto h-6 w-6"
                            aria-label={formatFluentMessage(l10n, 'common-action-remove')}
                            onClick={() =>
                              setOpeningForm((prev) => ({
                                ...prev,
                                segments: prev.segments.filter((_, i) => i !== idx),
                              }))
                            }
                          >
                            <X className="h-3 w-3 text-status-danger" aria-hidden="true" />
                          </Button>
                        )}
                      </div>

                      <Textarea
                        value={seg.markdown}
                        onChange={(event) =>
                          setOpeningForm((prev) => ({
                            ...prev,
                            segments: prev.segments.map((item, i) =>
                              i === idx ? { ...item, markdown: event.target.value } : item,
                            ),
                          }))
                        }
                        placeholder={formatFluentAttribute(
                          l10n,
                          'lanes-openings-segment-text-input',
                          'placeholder',
                        )}
                        aria-label={formatFluentAttribute(
                          l10n,
                          'lanes-openings-segment-text-input',
                          'aria-label',
                        )}
                        rows={2}
                      />
                    </div>
                  ))}
                </div>

                <Textarea
                  value={openingForm.stateOverridesJson}
                  onChange={(event) =>
                    setOpeningForm((prev) => ({
                      ...prev,
                      stateOverridesJson: event.target.value,
                    }))
                  }
                  placeholder={formatFluentAttribute(
                    l10n,
                    'lanes-openings-overrides-input',
                    'placeholder',
                  )}
                  aria-label={formatFluentAttribute(
                    l10n,
                    'lanes-openings-overrides-input',
                    'aria-label',
                  )}
                  className="font-mono text-[11px]"
                  rows={2}
                />

                {openingError !== null && <Badge variant="danger">{openingError}</Badge>}

                <div className="flex justify-end gap-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setAddingOpening(false);
                      setEditingOpeningId(null);
                      setOpeningError(null);
                    }}
                  >
                    {formatFluentMessage(l10n, 'common-action-cancel')}
                  </Button>
                  <Button
                    variant="default"
                    size="sm"
                    disabled={
                      openingForm.id.trim().length === 0 || openingForm.title.trim().length === 0
                    }
                    onClick={handleSaveOpening}
                  >
                    {formatFluentMessage(l10n, 'common-action-save')}
                  </Button>
                </div>
              </div>
            )}

            {openingsList.length === 0 && !addingOpening ? (
              <p className="rounded-lg border border-dashed border-border-subtle bg-surface-canvas/50 px-3 py-2.5 text-[11px] text-fg-muted">
                {formatFluentMessage(l10n, 'lanes-openings-empty')}
              </p>
            ) : (
              <ul className="space-y-1.5">
                {openingsList.map((opening) => (
                  <li
                    key={opening.id}
                    data-opening-row={opening.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-border-subtle bg-surface-canvas px-3 py-2"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-fg-primary">{opening.title}</span>
                        <Badge variant="muted" className="font-mono text-[10px]">
                          {opening.id}
                        </Badge>
                        <Badge variant="muted" className="font-mono text-[10px]">
                          #{opening.order ?? 500}
                        </Badge>
                      </div>
                      <p className="line-clamp-2 text-[11px] text-fg-muted">
                        {opening.segments.map((seg) => seg.markdown).join(' ')}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6"
                        aria-label={formatFluentMessage(l10n, 'common-action-edit')}
                        onClick={() => openEditOpening(opening)}
                      >
                        <Pencil className="h-3 w-3" aria-hidden="true" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6"
                        aria-label={formatFluentMessage(l10n, 'common-action-remove')}
                        onClick={() => handleRemoveOpening(opening.id)}
                      >
                        <Trash2 className="h-3 w-3 text-status-danger" aria-hidden="true" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {openingsDiff?.configTreeDiff !== undefined &&
              openingsDiff.configTreeDiff.counts.totalChanges > 0 && (
                <StateTreeDiffExplorer
                  diff={openingsDiff.configTreeDiff}
                  {...(layerTitles !== undefined ? { layerTitles } : {})}
                  scope="editor-cap:openings"
                  compact={true}
                />
              )}
          </div>
        )}
      </section>
    </div>
  );
}
