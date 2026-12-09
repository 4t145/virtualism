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
import {
  ArrowDown,
  ArrowUp,
  Ban,
  BookOpen,
  GitCompare,
  Link2,
  Pencil,
  Plus,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../../shared/i18n.ts';
import {
  Badge,
  Button,
  cn,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from '../../../../shared/ui.ts';
import {
  buildMultiActorCapabilityConfig,
  type CapabilityTriState,
  MAX_MULTI_ACTOR_TURNS,
  MIN_MULTI_ACTOR_TURNS,
  readCapabilityTriState,
  readMultiActorMaxTurns,
  removeCastActorFromConfig,
  removeOpeningFromConfig,
  setCastPlayerPersonaInConfig,
  upsertCastActorInConfig,
  upsertOpeningInConfig,
} from '../../model/capability-editors.ts';
import { wouldCreateIncludeCycle } from '../../model/geometric-matrix.ts';
import { type CapabilityDiffEntry, resolveLayerDisplayTitle } from '../../model/tree-diff.ts';
import { StateTreeDiffExplorer } from '../state-tree-diff-explorer.tsx';

export interface CapabilitiesEditorProps {
  readonly draft: PromptLayerDef;
  readonly catalog: readonly PromptLayerDef[];
  readonly inheritedCapabilities: Readonly<Record<string, true | JsonObject>>;
  readonly capabilityDiffs?: readonly CapabilityDiffEntry[];
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly onAddInclude: (depId: LayerId) => boolean;
  readonly onRemoveInclude: (depId: LayerId) => void;
  readonly onMoveInclude: (depId: LayerId, direction: 'up' | 'down') => void;
  readonly onSetCapabilityMode: (capId: string, mode: CapabilityTriState) => void;
  readonly onSetCapabilityConfig: (capId: string, value: CapabilityConfigValue | null) => void;
}

const BUILTIN_CAPABILITY_CARDS = [
  {
    id: BUILTIN_CAPABILITY_IDS.dramaXml,
    labelKey: 'lanes-cap-drama-xml-label',
    descKey: 'lanes-cap-drama-xml-desc',
    toolBadge: null,
  },
  {
    id: BUILTIN_CAPABILITY_IDS.mechanics,
    labelKey: 'lanes-cap-mechanics-label',
    descKey: 'lanes-cap-mechanics-desc',
    toolBadge: 'resolve_mechanic',
  },
  {
    id: BUILTIN_CAPABILITY_IDS.a2ui,
    labelKey: 'lanes-cap-a2ui-label',
    descKey: 'lanes-cap-a2ui-desc',
    toolBadge: 'render_a2ui',
  },
  {
    id: BUILTIN_CAPABILITY_IDS.multiActor,
    labelKey: 'lanes-cap-multi-actor-label',
    descKey: 'lanes-cap-multi-actor-desc',
    toolBadge: null,
  },
  {
    id: BUILTIN_CAPABILITY_IDS.cast,
    labelKey: 'lanes-cap-cast-label',
    descKey: 'lanes-cap-cast-desc',
    toolBadge: null,
  },
  {
    id: BUILTIN_CAPABILITY_IDS.openings,
    labelKey: 'lanes-cap-openings-label',
    descKey: 'lanes-cap-openings-desc',
    toolBadge: null,
  },
] as const;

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

export function CapabilitiesEditor({
  draft,
  catalog,
  inheritedCapabilities,
  capabilityDiffs,
  layerTitles,
  onAddInclude,
  onRemoveInclude,
  onMoveInclude,
  onSetCapabilityMode,
  onSetCapabilityConfig,
}: CapabilitiesEditorProps) {
  const { l10n } = useLocalization();
  const [selectedIncludeId, setSelectedIncludeId] = useState<string>('');

  // Cast editor local state
  const [addingActor, setAddingActor] = useState(false);
  const [editingActorId, setEditingActorId] = useState<string | null>(null);
  const [actorForm, setActorForm] = useState<ActorFormState>(EMPTY_ACTOR_FORM);
  const [actorError, setActorError] = useState<string | null>(null);

  // Openings editor local state
  const [addingOpening, setAddingOpening] = useState(false);
  const [editingOpeningId, setEditingOpeningId] = useState<string | null>(null);
  const [openingForm, setOpeningForm] = useState<OpeningFormState>(() => makeDefaultOpeningForm(1));
  const [openingError, setOpeningError] = useState<string | null>(null);

  const byId = useMemo(() => {
    const map = new Map<LayerId, PromptLayerDef>();
    for (const layer of catalog) {
      map.set(layer.id, layer);
    }
    map.set(draft.id, draft);
    return map;
  }, [catalog, draft]);

  const currentIncludes = draft.includes ?? [];
  const availableIncludeCandidates = useMemo(
    () =>
      catalog.filter(
        (candidate) =>
          !currentIncludes.includes(candidate.id) &&
          !wouldCreateIncludeCycle(draft.id, candidate.id, byId),
      ),
    [catalog, currentIncludes, draft.id, byId],
  );

  const effectiveIncludeSelect =
    selectedIncludeId.length > 0 &&
    availableIncludeCandidates.some((c) => c.id === selectedIncludeId)
      ? selectedIncludeId
      : (availableIncludeCandidates[0]?.id ?? '');

  const capDiffById = useMemo(() => {
    const map = new Map<string, CapabilityDiffEntry>();
    for (const item of capabilityDiffs ?? []) {
      map.set(item.capabilityId, item);
    }
    return map;
  }, [capabilityDiffs]);

  const activeChangedCapDiffs = useMemo(
    () =>
      (capabilityDiffs ?? []).filter(
        (item) =>
          item.status === 'removed' ||
          (item.configTreeDiff !== undefined && item.configTreeDiff.counts.totalChanges > 0),
      ),
    [capabilityDiffs],
  );

  const castMode = readCapabilityTriState(draft.capabilities, BUILTIN_CAPABILITY_IDS.cast);
  const openingsMode = readCapabilityTriState(draft.capabilities, BUILTIN_CAPABILITY_IDS.openings);
  const multiActorMode = readCapabilityTriState(
    draft.capabilities,
    BUILTIN_CAPABILITY_IDS.multiActor,
  );

  const castData = useMemo(() => readCastCapability(draft.capabilities), [draft.capabilities]);
  const castActors = Object.values(castData.actors);
  const openingsList = useMemo(
    () => readOpeningsCapability(draft.capabilities),
    [draft.capabilities],
  );
  const multiActorMax = readMultiActorMaxTurns(draft.capabilities);

  // --- Cast Actor handlers ---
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

  // --- Openings handlers ---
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
    <div data-editor-panel="capabilities" className="space-y-4 text-xs">
      {/* 1. Includes DAG Dependency Editor */}
      <section
        data-includes-editor="true"
        className="space-y-2.5 rounded-lg border border-border-subtle bg-surface-canvas p-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
            <Link2 className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-editor-includes-heading')}</span>
          </div>
          <Badge variant="muted" className="font-mono">
            {currentIncludes.length}
          </Badge>
        </div>

        <p className="text-[11px] text-fg-muted">
          {formatFluentMessage(l10n, 'lanes-editor-includes-hint')}
        </p>

        {currentIncludes.length > 0 && (
          <ul className="space-y-1.5">
            {currentIncludes.map((depId, idx) => {
              const depLayer = byId.get(depId);
              return (
                <li
                  key={depId}
                  data-draft-include-id={depId}
                  className="flex items-center justify-between gap-2 rounded-md border border-border-subtle bg-surface-panel px-2.5 py-1.5"
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <Badge variant="muted" className="font-mono text-[10px]">
                      #{idx + 1}
                    </Badge>
                    <span className="truncate font-medium text-fg-primary">
                      {depLayer?.title ?? depId}
                    </span>
                    <span className="truncate font-mono text-[10px] text-fg-muted">{depId}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6"
                      disabled={idx === currentIncludes.length - 1}
                      aria-label={formatFluentAttribute(
                        l10n,
                        'lanes-stack-move-higher',
                        'aria-label',
                      )}
                      onClick={() => onMoveInclude(depId, 'up')}
                    >
                      <ArrowUp className="h-3 w-3" aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6"
                      disabled={idx === 0}
                      aria-label={formatFluentAttribute(
                        l10n,
                        'lanes-stack-move-lower',
                        'aria-label',
                      )}
                      onClick={() => onMoveInclude(depId, 'down')}
                    >
                      <ArrowDown className="h-3 w-3" aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6"
                      aria-label={formatFluentMessage(l10n, 'common-action-remove')}
                      onClick={() => onRemoveInclude(depId)}
                    >
                      <X className="h-3 w-3 text-status-danger" aria-hidden="true" />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {availableIncludeCandidates.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-[200px] flex-1">
              <Select value={effectiveIncludeSelect} onValueChange={setSelectedIncludeId}>
                <SelectTrigger
                  aria-label={formatFluentMessage(l10n, 'lanes-editor-includes-select-aria')}
                  className="h-8 text-xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {availableIncludeCandidates.map((candidate) => (
                    <SelectItem key={candidate.id} value={candidate.id}>
                      {`${candidate.title} (${candidate.id})`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              variant="secondary"
              size="sm"
              disabled={effectiveIncludeSelect.length === 0}
              onClick={() => {
                const match = availableIncludeCandidates.find(
                  (c) => c.id === effectiveIncludeSelect,
                );
                if (match !== undefined) {
                  onAddInclude(match.id);
                }
              }}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-editor-includes-add-btn')}</span>
            </Button>
          </div>
        )}
      </section>

      {/* 1.5 Live Capability Config Tree Diff Preview vs Lower Base */}
      {activeChangedCapDiffs.length > 0 && (
        <section
          data-capabilities-editor-tree-diff="true"
          className="space-y-2.5 rounded-lg border border-accent-primary/30 bg-surface-canvas p-3"
        >
          <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
            <GitCompare className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-diff-single-layer-cap-heading')}</span>
          </div>
          <div className="space-y-2">
            {activeChangedCapDiffs.map((capDiff) => {
              const removerTitle =
                capDiff.removedByLayerId !== undefined
                  ? resolveLayerDisplayTitle(
                      capDiff.removedByLayerId,
                      layerTitles,
                      capDiff.removedByLayerTitle,
                    )
                  : undefined;
              const prevTitle =
                capDiff.previousLayerId !== undefined
                  ? resolveLayerDisplayTitle(
                      capDiff.previousLayerId,
                      layerTitles,
                      capDiff.previousLayerTitle,
                    )
                  : resolveLayerDisplayTitle(
                      capDiff.originLayerId,
                      layerTitles,
                      capDiff.originLayerTitle,
                    );

              return (
                <div
                  key={capDiff.capabilityId}
                  data-editor-cap-diff={capDiff.capabilityId}
                  className="space-y-1.5 rounded-md border border-border-subtle bg-surface-panel p-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="font-mono font-semibold text-fg-primary">
                      {capDiff.capabilityId}
                    </span>
                    {capDiff.status === 'removed' && removerTitle !== undefined && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-status-danger">
                        <Ban className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>
                          {formatFluentMessage(l10n, 'lanes-diff-cap-disabled-notice', {
                            remover: removerTitle,
                            origin: prevTitle,
                          })}
                        </span>
                      </span>
                    )}
                  </div>
                  {capDiff.configTreeDiff !== undefined && (
                    <StateTreeDiffExplorer
                      diff={capDiff.configTreeDiff}
                      {...(layerTitles !== undefined ? { layerTitles } : {})}
                      scope={`editor-cap:${capDiff.capabilityId}`}
                      compact={true}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 2. 6 Built-in Capability Cards with 3-State Controls */}
      <section className="space-y-2">
        <div className="font-semibold text-fg-primary">
          {formatFluentMessage(l10n, 'lanes-cap-section-title')}
        </div>

        <div className="space-y-2">
          {BUILTIN_CAPABILITY_CARDS.map((cap) => {
            const triState = readCapabilityTriState(draft.capabilities, cap.id);
            const capDiff = capDiffById.get(cap.id);
            const inheritedOn =
              Object.hasOwn(inheritedCapabilities, cap.id) ||
              (capDiff !== undefined && capDiff.previousLayerId !== undefined);

            return (
              <div
                key={cap.id}
                data-draft-capability={cap.id}
                data-draft-capability-mode={triState}
                className="space-y-2.5 rounded-lg border border-border-subtle bg-surface-canvas p-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-fg-primary">
                        {formatFluentMessage(l10n, cap.labelKey)}
                      </span>
                      {cap.toolBadge !== null && (
                        <Badge variant="accent" className="font-mono text-[10px]">
                          {cap.toolBadge}
                        </Badge>
                      )}
                      {inheritedOn && triState === 'inherit' && (
                        <Badge variant="success" className="text-[10px]">
                          {formatFluentMessage(l10n, 'lanes-cap-inherited-on')}
                        </Badge>
                      )}
                    </div>
                    <p className="text-[11px] text-fg-muted">
                      {formatFluentMessage(l10n, cap.descKey)}
                    </p>
                  </div>

                  {/* 3-State Selector: Inherit (·) | Enable (●) | Disable (✕) */}
                  <fieldset
                    aria-label={formatFluentMessage(l10n, cap.labelKey)}
                    className="m-0 inline-flex shrink-0 items-center rounded-md border border-border-subtle bg-surface-panel p-0.5"
                  >
                    {(
                      [
                        { mode: 'inherit' as const, labelKey: 'lanes-cap-tri-inherit' },
                        { mode: 'enable' as const, labelKey: 'lanes-cap-tri-enable' },
                        { mode: 'disable' as const, labelKey: 'lanes-cap-tri-disable' },
                      ] as const
                    ).map((opt) => {
                      const selected = triState === opt.mode;
                      return (
                        <button
                          key={opt.mode}
                          type="button"
                          data-cap-tri={`${cap.id}:${opt.mode}`}
                          aria-pressed={selected}
                          onClick={() => onSetCapabilityMode(cap.id, opt.mode)}
                          className={cn(
                            'rounded px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer',
                            selected
                              ? opt.mode === 'enable'
                                ? 'bg-accent-primary text-accent-foreground'
                                : opt.mode === 'disable'
                                  ? 'bg-status-danger/20 text-status-danger'
                                  : 'bg-surface-elevated text-fg-primary'
                              : 'text-fg-muted hover:text-fg-primary',
                          )}
                        >
                          {formatFluentMessage(l10n, opt.labelKey)}
                        </button>
                      );
                    })}
                  </fieldset>
                </div>

                {/* Dynamic Panel A: Multi-Actor maxActorsPerTurn (1..4) */}
                {cap.id === BUILTIN_CAPABILITY_IDS.multiActor && multiActorMode === 'enable' && (
                  <div
                    data-capability-panel="multi-actor"
                    className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-2.5"
                  >
                    <span className="text-fg-secondary">
                      {formatFluentMessage(l10n, 'lanes-multi-actor-max-label')}
                    </span>
                    <div className="flex items-center gap-1">
                      {[1, 2, 3, 4].map((count) => (
                        <Button
                          key={count}
                          variant={multiActorMax === count ? 'default' : 'outline'}
                          size="sm"
                          className="h-7 w-8 px-0 font-mono"
                          aria-pressed={multiActorMax === count}
                          onClick={() =>
                            onSetCapabilityConfig(
                              BUILTIN_CAPABILITY_IDS.multiActor,
                              buildMultiActorCapabilityConfig(
                                draft.capabilities?.[BUILTIN_CAPABILITY_IDS.multiActor],
                                Math.min(
                                  MAX_MULTI_ACTOR_TURNS,
                                  Math.max(MIN_MULTI_ACTOR_TURNS, count),
                                ),
                              ),
                            )
                          }
                        >
                          {count}
                        </Button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Dynamic Panel B: Cast Actors & Player Persona */}
                {cap.id === BUILTIN_CAPABILITY_IDS.cast && castMode === 'enable' && (
                  <div
                    data-capability-panel="cast"
                    className="space-y-3 border-t border-border-subtle pt-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
                        <Users className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
                        <span>{formatFluentMessage(l10n, 'lanes-cast-panel-heading')}</span>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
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

                    {(addingActor || editingActorId !== null) && (
                      <div
                        data-cast-actor-form="true"
                        className="space-y-2 rounded-md border border-accent-primary/40 bg-surface-panel p-2.5"
                      >
                        <div className="grid gap-2 sm:grid-cols-2">
                          <Input
                            value={actorForm.id}
                            disabled={editingActorId !== null}
                            onChange={(event) =>
                              setActorForm((prev) => ({ ...prev, id: event.target.value }))
                            }
                            placeholder={formatFluentAttribute(
                              l10n,
                              'lanes-cast-actor-id-input',
                              'placeholder',
                            )}
                            aria-label={formatFluentAttribute(
                              l10n,
                              'lanes-cast-actor-id-input',
                              'aria-label',
                            )}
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
                            aria-label={formatFluentAttribute(
                              l10n,
                              'lanes-cast-actor-hue-input',
                              'aria-label',
                            )}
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
                            disabled={
                              actorForm.id.trim().length === 0 || actorForm.name.trim().length === 0
                            }
                            onClick={handleSaveActor}
                          >
                            {formatFluentMessage(l10n, 'common-action-save')}
                          </Button>
                        </div>
                      </div>
                    )}

                    {castActors.length === 0 ? (
                      <p className="text-[11px] text-fg-muted">
                        {formatFluentMessage(l10n, 'lanes-cast-actors-empty')}
                      </p>
                    ) : (
                      <ul className="space-y-1.5">
                        {castActors.map((actor) => (
                          <li
                            key={actor.id}
                            data-cast-actor-row={actor.id}
                            className="flex items-center justify-between gap-2 rounded-md border border-border-subtle bg-surface-panel px-2.5 py-1.5"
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
                                <div className="text-[10px] text-fg-muted">
                                  {actor.aliases.join(' · ')}
                                </div>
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
                                onClick={() =>
                                  onSetCapabilityConfig(
                                    BUILTIN_CAPABILITY_IDS.cast,
                                    removeCastActorFromConfig(
                                      draft.capabilities?.[BUILTIN_CAPABILITY_IDS.cast],
                                      actor.id,
                                    ),
                                  )
                                }
                              >
                                <Trash2 className="h-3 w-3 text-status-danger" aria-hidden="true" />
                              </Button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}

                    {/* Optional Player Persona */}
                    <div className="space-y-1.5 rounded-md border border-border-subtle bg-surface-panel p-2.5">
                      <div className="font-medium text-fg-secondary">
                        {formatFluentMessage(l10n, 'lanes-cast-player-persona-heading')}
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <Input
                          value={castData.playerPersona?.name ?? ''}
                          onChange={(event) => {
                            const nextName = event.target.value;
                            const nextDesc = castData.playerPersona?.description;
                            onSetCapabilityConfig(
                              BUILTIN_CAPABILITY_IDS.cast,
                              setCastPlayerPersonaInConfig(
                                draft.capabilities?.[BUILTIN_CAPABILITY_IDS.cast],
                                nextName.trim().length > 0
                                  ? {
                                      name: nextName,
                                      ...(nextDesc !== undefined ? { description: nextDesc } : {}),
                                    }
                                  : undefined,
                              ),
                            );
                          }}
                          placeholder={formatFluentAttribute(
                            l10n,
                            'lanes-cast-player-name-input',
                            'placeholder',
                          )}
                          aria-label={formatFluentAttribute(
                            l10n,
                            'lanes-cast-player-name-input',
                            'aria-label',
                          )}
                          className="text-xs"
                        />
                        <Input
                          value={castData.playerPersona?.description ?? ''}
                          onChange={(event) => {
                            const nextName = castData.playerPersona?.name ?? '';
                            if (nextName.trim().length === 0) {
                              return;
                            }
                            onSetCapabilityConfig(
                              BUILTIN_CAPABILITY_IDS.cast,
                              setCastPlayerPersonaInConfig(
                                draft.capabilities?.[BUILTIN_CAPABILITY_IDS.cast],
                                {
                                  name: nextName,
                                  description: event.target.value,
                                },
                              ),
                            );
                          }}
                          disabled={(castData.playerPersona?.name ?? '').trim().length === 0}
                          placeholder={formatFluentAttribute(
                            l10n,
                            'lanes-cast-player-desc-input',
                            'placeholder',
                          )}
                          aria-label={formatFluentAttribute(
                            l10n,
                            'lanes-cast-player-desc-input',
                            'aria-label',
                          )}
                          className="text-xs"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Dynamic Panel C: Openings Branches & Segments */}
                {cap.id === BUILTIN_CAPABILITY_IDS.openings && openingsMode === 'enable' && (
                  <div
                    data-capability-panel="openings"
                    className="space-y-3 border-t border-border-subtle pt-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
                        <BookOpen className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
                        <span>{formatFluentMessage(l10n, 'lanes-openings-panel-heading')}</span>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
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

                    {(addingOpening || editingOpeningId !== null) && (
                      <div
                        data-opening-editor-form="true"
                        className="space-y-2.5 rounded-md border border-accent-primary/40 bg-surface-panel p-2.5"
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
                              className="space-y-1.5 rounded border border-border-subtle bg-surface-canvas p-2"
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
                                      {formatFluentMessage(
                                        l10n,
                                        'lanes-openings-segment-narration',
                                      )}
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
                                            i === idx
                                              ? { ...item, characterId: event.target.value }
                                              : item,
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
                                            i === idx
                                              ? { ...item, emotion: event.target.value }
                                              : item,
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
                              openingForm.id.trim().length === 0 ||
                              openingForm.title.trim().length === 0
                            }
                            onClick={handleSaveOpening}
                          >
                            {formatFluentMessage(l10n, 'common-action-save')}
                          </Button>
                        </div>
                      </div>
                    )}

                    {openingsList.length === 0 ? (
                      <p className="text-[11px] text-fg-muted">
                        {formatFluentMessage(l10n, 'lanes-openings-empty')}
                      </p>
                    ) : (
                      <ul className="space-y-1.5">
                        {openingsList.map((opening) => (
                          <li
                            key={opening.id}
                            data-opening-row={opening.id}
                            className="flex items-start justify-between gap-2 rounded-md border border-border-subtle bg-surface-panel px-2.5 py-2"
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
                                onClick={() =>
                                  onSetCapabilityConfig(
                                    BUILTIN_CAPABILITY_IDS.openings,
                                    removeOpeningFromConfig(
                                      draft.capabilities?.[BUILTIN_CAPABILITY_IDS.openings],
                                      opening.id,
                                    ),
                                  )
                                }
                              >
                                <Trash2 className="h-3 w-3 text-status-danger" aria-hidden="true" />
                              </Button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
