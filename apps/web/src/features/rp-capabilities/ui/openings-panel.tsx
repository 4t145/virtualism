import { useLocalization } from '@fluent/react';
import {
  formatOpeningMention,
  type JsonObject,
  jsonObjectSchema,
  type LayerOpeningDef,
  type NarrativeSegment,
  readOpeningsCapability,
} from '@virtualism/shared';
import { AtSign, Pencil, Play, Plus, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import type { StudioCapabilityPanelProps } from '../../../shared/studio-extensions.ts';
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
} from '../../../shared/ui.ts';
import { removeOpeningFromConfig, upsertOpeningInConfig } from '../model/capability-config.ts';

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
 * Pluggable `openings` secondary capability panel: manages Turn 0 opening branches for
 * playable projects (`vrecipe`), showing a 1-click promote callout when mounted on a `vlayer`.
 */
export function OpeningsCapabilityPanel({
  layerKind,
  layerId,
  config,
  readOnly = false,
  onChangeConfig,
  onPromoteToRecipe,
  onReferenceInAiChat,
}: StudioCapabilityPanelProps) {
  const { l10n } = useLocalization();
  const [addingOpening, setAddingOpening] = useState(false);
  const [editingOpeningId, setEditingOpeningId] = useState<string | null>(null);
  const [openingForm, setOpeningForm] = useState<OpeningFormState>(() => makeDefaultOpeningForm(1));
  const [openingError, setOpeningError] = useState<string | null>(null);

  const openingsList = useMemo(() => readOpeningsCapability({ openings: config }), [config]);

  if (readOnly) {
    return (
      <div data-capability-panel="openings" className="space-y-2 text-xs">
        {openingsList.length === 0 ? (
          <p className="text-[11px] text-fg-muted">
            {formatFluentMessage(l10n, 'rp-openings-empty')}
          </p>
        ) : (
          <ul className="space-y-1.5">
            {openingsList.map((opening) => {
              const openingMention = formatOpeningMention(opening.id, layerId);
              return (
                <li
                  key={opening.id}
                  data-opening-row={opening.id}
                  className="rounded border border-border-subtle bg-surface-panel px-2.5 py-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 truncate font-medium text-fg-primary">
                      {opening.title}
                    </div>
                    {onReferenceInAiChat !== undefined && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6 shrink-0 text-fg-muted hover:text-accent-primary"
                        data-reference-mention={openingMention}
                        aria-label={formatFluentMessage(
                          l10n,
                          'common-action-reference-in-ai-aria',
                          { mention: openingMention },
                        )}
                        title={formatFluentMessage(l10n, 'common-action-reference-in-ai-aria', {
                          mention: openingMention,
                        })}
                        onClick={(event) => {
                          event.stopPropagation();
                          onReferenceInAiChat(openingMention);
                        }}
                      >
                        <AtSign className="h-3 w-3" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                  <p className="line-clamp-2 text-[11px] text-fg-muted">
                    {opening.segments.map((seg) => seg.markdown).join(' ')}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    );
  }

  if (layerKind === 'vlayer') {
    return (
      <div
        data-openings-vrecipe-gate="true"
        className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-accent-primary/35 bg-accent-primary/10 px-3 py-2.5 text-xs"
      >
        <p className="min-w-0 flex-1 text-[11px] leading-relaxed text-fg-secondary">
          {formatFluentMessage(l10n, 'rp-openings-vrecipe-gate-desc')}
        </p>
        {onPromoteToRecipe !== undefined && (
          <Button
            variant="default"
            size="sm"
            data-promote-to-vrecipe-openings="true"
            onClick={onPromoteToRecipe}
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'rp-openings-vrecipe-gate-btn')}</span>
          </Button>
        )}
      </div>
    );
  }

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
          setOpeningError(formatFluentMessage(l10n, 'rp-openings-json-invalid'));
          return;
        }
        stateOverrides = parsed.data;
      } catch {
        setOpeningError(formatFluentMessage(l10n, 'rp-openings-json-invalid'));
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
          setOpeningError(formatFluentMessage(l10n, 'rp-openings-speech-char-required'));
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

    onChangeConfig(upsertOpeningInConfig(config, openingDef));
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
    <div data-capability-panel="openings" className="space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-end gap-1.5">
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
          <span>{formatFluentMessage(l10n, 'rp-openings-add-btn')}</span>
        </Button>
      </div>

      {(addingOpening || editingOpeningId !== null) && (
        <div
          data-opening-editor-form="true"
          className="space-y-2.5 rounded-lg border border-accent-primary/40 bg-surface-panel p-3"
        >
          <div className="grid gap-2 sm:grid-cols-3">
            <Input
              value={openingForm.id}
              disabled={editingOpeningId !== null}
              onChange={(event) => setOpeningForm((prev) => ({ ...prev, id: event.target.value }))}
              placeholder={formatFluentAttribute(l10n, 'rp-openings-id-input', 'placeholder')}
              aria-label={formatFluentAttribute(l10n, 'rp-openings-id-input', 'aria-label')}
              className="font-mono text-xs"
            />
            <Input
              value={openingForm.title}
              onChange={(event) =>
                setOpeningForm((prev) => ({ ...prev, title: event.target.value }))
              }
              placeholder={formatFluentAttribute(l10n, 'rp-openings-title-input', 'placeholder')}
              aria-label={formatFluentAttribute(l10n, 'rp-openings-title-input', 'aria-label')}
              className="text-xs"
            />
            <Input
              type="number"
              value={openingForm.order}
              onChange={(event) =>
                setOpeningForm((prev) => ({ ...prev, order: event.target.value }))
              }
              placeholder={formatFluentAttribute(l10n, 'rp-openings-order-input', 'placeholder')}
              aria-label={formatFluentAttribute(l10n, 'rp-openings-order-input', 'aria-label')}
              className="font-mono text-xs"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-fg-secondary">
                {formatFluentMessage(l10n, 'rp-openings-segments-heading')}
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
                <span>{formatFluentMessage(l10n, 'rp-openings-add-segment')}</span>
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
                      aria-label={formatFluentMessage(l10n, 'rp-openings-segment-kind-label')}
                      className="h-7 w-36 text-xs"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="narration">
                        {formatFluentMessage(l10n, 'rp-openings-segment-narration')}
                      </SelectItem>
                      <SelectItem value="speech">
                        {formatFluentMessage(l10n, 'rp-openings-segment-speech')}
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
                          'rp-openings-segment-char-input',
                          'placeholder',
                        )}
                        aria-label={formatFluentAttribute(
                          l10n,
                          'rp-openings-segment-char-input',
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
                          'rp-openings-segment-emotion-input',
                          'placeholder',
                        )}
                        aria-label={formatFluentAttribute(
                          l10n,
                          'rp-openings-segment-emotion-input',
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
                    'rp-openings-segment-text-input',
                    'placeholder',
                  )}
                  aria-label={formatFluentAttribute(
                    l10n,
                    'rp-openings-segment-text-input',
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
            placeholder={formatFluentAttribute(l10n, 'rp-openings-overrides-input', 'placeholder')}
            aria-label={formatFluentAttribute(l10n, 'rp-openings-overrides-input', 'aria-label')}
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
              disabled={openingForm.id.trim().length === 0 || openingForm.title.trim().length === 0}
              onClick={handleSaveOpening}
            >
              {formatFluentMessage(l10n, 'common-action-save')}
            </Button>
          </div>
        </div>
      )}

      {openingsList.length === 0 && !addingOpening ? (
        <p className="rounded-lg border border-dashed border-border-subtle bg-surface-panel/50 px-3 py-2.5 text-[11px] text-fg-muted">
          {formatFluentMessage(l10n, 'rp-openings-empty')}
        </p>
      ) : (
        <ul className="space-y-1.5">
          {openingsList.map((opening) => (
            <li
              key={opening.id}
              data-opening-row={opening.id}
              className="flex items-start justify-between gap-2 rounded-lg border border-border-subtle bg-surface-panel px-3 py-2"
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
                {onReferenceInAiChat !== undefined && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 text-fg-muted hover:text-accent-primary"
                    data-reference-mention={formatOpeningMention(opening.id, layerId)}
                    aria-label={formatFluentMessage(l10n, 'common-action-reference-in-ai-aria', {
                      mention: formatOpeningMention(opening.id, layerId),
                    })}
                    title={formatFluentMessage(l10n, 'common-action-reference-in-ai-aria', {
                      mention: formatOpeningMention(opening.id, layerId),
                    })}
                    onClick={(event) => {
                      event.stopPropagation();
                      onReferenceInAiChat(formatOpeningMention(opening.id, layerId));
                    }}
                  >
                    <AtSign className="h-3 w-3" aria-hidden="true" />
                  </Button>
                )}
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
                  onClick={() => onChangeConfig(removeOpeningFromConfig(config, opening.id))}
                >
                  <Trash2 className="h-3 w-3 text-status-danger" aria-hidden="true" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
