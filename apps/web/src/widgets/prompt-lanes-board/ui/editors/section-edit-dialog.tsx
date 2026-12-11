import { useLocalization } from '@fluent/react';
import {
  characterIdSchema,
  DEFAULT_LAYER_SECTION_SLOT,
  type LayerSectionMode,
  type LayerSectionPatch,
  type LayerSectionSlot,
  normalizeSectionAnchors,
} from '@virtualism/shared';
import {
  ChevronDown,
  ChevronRight,
  Eye,
  FileEdit,
  GitCompare,
  Plus,
  ShieldAlert,
  X,
} from 'lucide-react';
import { type KeyboardEvent, useEffect, useMemo, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../../shared/i18n.ts';
import {
  Badge,
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  SafeMarkdown,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TavernDiffBlock,
  Textarea,
} from '../../../../shared/ui.ts';
import { validateTier0Eligibility } from '../../model/layer-algebra-store.ts';

export type SectionEditScope = 'layer' | 'stack-override';

export interface SectionAnchorOption {
  readonly id: string;
  readonly title?: string;
}

export interface SectionEditInitialValue {
  readonly id: string;
  readonly isNew: boolean;
  readonly title: string;
  readonly slot: LayerSectionSlot;
  readonly before: readonly string[];
  readonly after: readonly string[];
  readonly inheritedHasBefore?: boolean;
  readonly inheritedHasAfter?: boolean;
  readonly mode: LayerSectionMode;
  readonly actor: string;
  readonly content: string;
  /** Inherited lower-layer content used to preview live diffs while authoring. */
  readonly baseContent?: string;
  readonly baseLabel?: string;
}

export interface SectionEditDialogProps {
  readonly open: boolean;
  readonly scope: SectionEditScope;
  readonly initial: SectionEditInitialValue | null;
  /** Available sections in the current layer/stack for relative anchor pickers. */
  readonly availableSections?: readonly SectionAnchorOption[];
  /** True when an active mounted capability enables per-actor scoping (`enablesActorScoping`). */
  readonly allowActorScoping?: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSubmit: (sectionId: string, patch: Readonly<LayerSectionPatch>) => boolean;
}

interface SectionDraftForm {
  readonly id: string;
  readonly title: string;
  readonly slot: LayerSectionSlot;
  readonly before: readonly string[];
  readonly after: readonly string[];
  readonly mode: LayerSectionMode;
  readonly actor: string;
  readonly content: string;
}

type EditorPreviewTab = 'write' | 'preview' | 'diff';

const SECTION_SLOT_OPTIONS: readonly {
  readonly value: LayerSectionSlot;
  readonly labelKey: string;
}[] = [
  { value: 'preamble', labelKey: 'lanes-section-slot-option-preamble' },
  { value: 'body', labelKey: 'lanes-section-slot-option-body' },
  { value: 'postamble', labelKey: 'lanes-section-slot-option-postamble' },
];

const EMPTY_DRAFT: SectionDraftForm = {
  id: '',
  title: '',
  slot: DEFAULT_LAYER_SECTION_SLOT,
  before: [],
  after: [],
  mode: 'replace',
  actor: '',
  content: '',
};

function toDraftForm(initial: SectionEditInitialValue | null): SectionDraftForm {
  if (initial === null) {
    return EMPTY_DRAFT;
  }
  return {
    id: initial.id,
    title: initial.title,
    slot: initial.slot,
    before: [...initial.before],
    after: [...initial.after],
    mode: initial.mode,
    actor: initial.actor,
    content: initial.content,
  };
}

function mergeAnchorInputs(
  existing: readonly string[],
  rawInput: string,
  selfId: string,
): readonly string[] {
  const parts = rawInput
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  return normalizeSectionAnchors([...existing, ...parts], selfId || undefined) ?? [];
}

function composePreviewAfterMode(
  mode: LayerSectionMode,
  baseContent: string | undefined,
  draftContent: string,
): string {
  if (baseContent === undefined || baseContent.length === 0 || mode === 'replace') {
    return draftContent;
  }
  if (mode === 'append') {
    return draftContent.length > 0 ? `${baseContent}\n${draftContent}` : baseContent;
  }
  return draftContent.length > 0 ? `${draftContent}\n${baseContent}` : baseContent;
}

/**
 * Dedicated modal dialog for creating, editing, or stack-top overriding a Tier 0
 * system prompt section using semantic slots and optional relative position anchors.
 */
export function SectionEditDialog({
  open,
  scope,
  initial,
  availableSections = [],
  allowActorScoping = false,
  onOpenChange,
  onSubmit,
}: SectionEditDialogProps) {
  const { l10n } = useLocalization();
  const [form, setForm] = useState<SectionDraftForm>(() => toDraftForm(initial));
  const [activeTab, setActiveTab] = useState<EditorPreviewTab>('write');
  const [anchorsOpen, setAnchorsOpen] = useState<boolean>(
    () => (initial?.before.length ?? 0) > 0 || (initial?.after.length ?? 0) > 0,
  );
  const [afterDraft, setAfterDraft] = useState('');
  const [beforeDraft, setBeforeDraft] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setForm(toDraftForm(initial));
      setActiveTab('write');
      setAnchorsOpen((initial?.before.length ?? 0) > 0 || (initial?.after.length ?? 0) > 0);
      setAfterDraft('');
      setBeforeDraft('');
      setFormError(null);
    }
  }, [open, initial]);

  const isNew = initial?.isNew ?? true;
  const showActorField = allowActorScoping || (initial?.actor.trim().length ?? 0) > 0;
  const cleanId = form.id.trim();
  const liveGate =
    form.content.length > 0
      ? validateTier0Eligibility(cleanId || 'section', form.content)
      : { ok: true as const };
  const canSave = cleanId.length > 0 && form.content.trim().length > 0 && liveGate.ok;

  const afterCandidates = useMemo(
    () => availableSections.filter((sec) => sec.id !== cleanId && !form.after.includes(sec.id)),
    [availableSections, cleanId, form.after],
  );

  const beforeCandidates = useMemo(
    () => availableSections.filter((sec) => sec.id !== cleanId && !form.before.includes(sec.id)),
    [availableSections, cleanId, form.before],
  );

  const totalAnchorsCount = form.after.length + form.before.length;

  const handleModeChange = (next: string): void => {
    if (next !== 'replace' && next !== 'append' && next !== 'prepend') {
      return;
    }
    setForm((prev) => {
      let nextContent = prev.content;
      if (scope === 'stack-override' && !isNew && initial !== null) {
        if (next !== 'replace' && prev.mode === 'replace' && prev.content === initial.content) {
          nextContent = '';
        } else if (next === 'replace' && prev.content.trim().length === 0) {
          nextContent = initial.content;
        }
      }
      return { ...prev, mode: next, content: nextContent };
    });
  };

  const commitAfterAnchors = (raw: string): void => {
    const nextAfter = mergeAnchorInputs(form.after, raw, cleanId);
    setForm((prev) => ({ ...prev, after: nextAfter }));
    setAfterDraft('');
  };

  const commitBeforeAnchors = (raw: string): void => {
    const nextBefore = mergeAnchorInputs(form.before, raw, cleanId);
    setForm((prev) => ({ ...prev, before: nextBefore }));
    setBeforeDraft('');
  };

  const removeAfterAnchor = (targetId: string): void => {
    setForm((prev) => ({ ...prev, after: prev.after.filter((id) => id !== targetId) }));
  };

  const removeBeforeAnchor = (targetId: string): void => {
    setForm((prev) => ({ ...prev, before: prev.before.filter((id) => id !== targetId) }));
  };

  const handleSave = (): void => {
    setFormError(null);
    if (!canSave) {
      return;
    }

    let parsedActor: LayerSectionPatch['actor'];
    if (showActorField) {
      const trimmedActor = form.actor.trim();
      if (trimmedActor.length > 0) {
        const actorRes = characterIdSchema.safeParse(trimmedActor);
        if (!actorRes.success) {
          setFormError(formatFluentMessage(l10n, 'lanes-editor-invalid-actor-id'));
          return;
        }
        parsedActor = actorRes.data;
      }
    }

    const finalAfter =
      afterDraft.trim().length > 0
        ? mergeAnchorInputs(form.after, afterDraft, cleanId)
        : (normalizeSectionAnchors(form.after, cleanId) ?? []);
    const finalBefore =
      beforeDraft.trim().length > 0
        ? mergeAnchorInputs(form.before, beforeDraft, cleanId)
        : (normalizeSectionAnchors(form.before, cleanId) ?? []);

    const shouldEmitSlot = !isNew || form.slot !== DEFAULT_LAYER_SECTION_SLOT;
    const shouldClearAfter =
      finalAfter.length === 0 &&
      (initial?.inheritedHasAfter === true ||
        (scope === 'stack-override' && (initial?.after.length ?? 0) > 0));
    const shouldClearBefore =
      finalBefore.length === 0 &&
      (initial?.inheritedHasBefore === true ||
        (scope === 'stack-override' && (initial?.before.length ?? 0) > 0));

    const patch: LayerSectionPatch = {
      ...(shouldEmitSlot ? { slot: form.slot } : {}),
      ...(finalBefore.length > 0
        ? { before: finalBefore }
        : shouldClearBefore
          ? { before: null }
          : {}),
      ...(finalAfter.length > 0 ? { after: finalAfter } : shouldClearAfter ? { after: null } : {}),
      ...(form.title.trim().length > 0 ? { title: form.title.trim() } : {}),
      mode: form.mode,
      content: form.content,
      ...(parsedActor !== undefined ? { actor: parsedActor } : {}),
    };

    const ok = onSubmit(cleanId, patch);
    if (ok) {
      onOpenChange(false);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      handleSave();
    }
  };

  const dialogTitleKey = isNew
    ? 'lanes-section-dialog-title-new'
    : scope === 'stack-override'
      ? 'lanes-section-dialog-title-override'
      : 'lanes-section-dialog-title-edit';
  const dialogDescKey =
    scope === 'stack-override'
      ? 'lanes-section-dialog-desc-override'
      : 'lanes-section-dialog-desc-layer';

  const baseContent = initial?.baseContent;
  const effectivePreviewText = composePreviewAfterMode(form.mode, baseContent, form.content);
  const diffBaseLabel =
    initial?.baseLabel ?? formatFluentMessage(l10n, 'lanes-edit-dialog-diff-base-label');
  const diffDraftLabel = formatFluentMessage(l10n, 'lanes-edit-dialog-diff-draft-label');
  const diffPath = `${diffBaseLabel} → ${diffDraftLabel}`;
  const isDiffUnchanged = baseContent !== undefined && baseContent === effectivePreviewText;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-section-editor-dialog="true"
        data-section-editor-form="true"
        className="flex max-h-[90vh] max-w-2xl flex-col gap-3.5 overflow-hidden"
      >
        <DialogHeader>
          <DialogTitle>{formatFluentMessage(l10n, dialogTitleKey)}</DialogTitle>
          <DialogDescription>{formatFluentMessage(l10n, dialogDescKey)}</DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1 text-xs">
          {/* Metadata Row 1: ID & Title */}
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div className="space-y-1">
              <label
                htmlFor="vt-section-dialog-id"
                className="block text-[11px] font-medium text-fg-secondary"
              >
                {formatFluentMessage(l10n, 'lanes-edit-dialog-field-id')}
              </label>
              <Input
                id="vt-section-dialog-id"
                value={form.id}
                disabled={!isNew}
                onChange={(event) => setForm((prev) => ({ ...prev, id: event.target.value }))}
                placeholder={formatFluentAttribute(l10n, 'lanes-tier0-block-id', 'placeholder')}
                aria-label={formatFluentAttribute(l10n, 'lanes-tier0-block-id', 'aria-label')}
                className="h-8 font-mono text-xs"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="vt-section-dialog-title"
                className="block text-[11px] font-medium text-fg-secondary"
              >
                {formatFluentMessage(l10n, 'lanes-edit-dialog-field-title')}
              </label>
              <Input
                id="vt-section-dialog-title"
                value={form.title}
                onChange={(event) => setForm((prev) => ({ ...prev, title: event.target.value }))}
                placeholder={formatFluentAttribute(l10n, 'lanes-tier0-block-title', 'placeholder')}
                aria-label={formatFluentAttribute(l10n, 'lanes-tier0-block-title', 'aria-label')}
                className="h-8 text-xs"
              />
            </div>
          </div>

          {/* Semantic Section Slot 3-Way Segmented Control */}
          <div className="space-y-1">
            <span className="block text-[11px] font-medium text-fg-secondary">
              {formatFluentMessage(l10n, 'lanes-edit-dialog-field-slot')}
            </span>
            <div
              role="radiogroup"
              aria-label={formatFluentMessage(l10n, 'lanes-edit-dialog-field-slot')}
              data-section-slot-picker="true"
              className="grid grid-cols-3 gap-1.5"
            >
              {SECTION_SLOT_OPTIONS.map((option) => {
                const isSelected = form.slot === option.value;
                return (
                  <label
                    key={option.value}
                    data-slot-option={option.value}
                    data-selected={isSelected ? 'true' : 'false'}
                    className={cn(
                      'flex h-8 items-center justify-center rounded-md border px-2 text-xs transition-colors cursor-pointer has-[:focus-visible]:outline-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                      isSelected
                        ? 'border-accent-primary bg-accent-primary/15 font-medium text-fg-primary'
                        : 'border-border-subtle bg-surface-canvas text-fg-secondary hover:border-border-strong hover:text-fg-primary',
                    )}
                  >
                    <input
                      type="radio"
                      name="vt-section-slot"
                      value={option.value}
                      checked={isSelected}
                      onChange={() => setForm((prev) => ({ ...prev, slot: option.value }))}
                      className="sr-only"
                    />
                    <span>{formatFluentMessage(l10n, option.labelKey)}</span>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Patch Mode & Optional Actor Scope */}
          <div className={showActorField ? 'grid gap-2.5 sm:grid-cols-2' : 'space-y-1'}>
            <div className="space-y-1">
              <span className="block text-[11px] font-medium text-fg-secondary">
                {formatFluentMessage(l10n, 'lanes-edit-dialog-field-mode')}
              </span>
              <Select value={form.mode} onValueChange={handleModeChange}>
                <SelectTrigger
                  aria-label={formatFluentMessage(l10n, 'lanes-section-mode-label')}
                  className="h-8 text-xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="replace">
                    {formatFluentMessage(l10n, 'lanes-prov-action-replace')}
                  </SelectItem>
                  <SelectItem value="append">
                    {formatFluentMessage(l10n, 'lanes-prov-action-append')}
                  </SelectItem>
                  <SelectItem value="prepend">
                    {formatFluentMessage(l10n, 'lanes-prov-action-prepend')}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            {showActorField && (
              <div className="space-y-1">
                <label
                  htmlFor="vt-section-dialog-actor"
                  className="block text-[11px] font-medium text-fg-secondary"
                >
                  {formatFluentMessage(l10n, 'lanes-edit-dialog-field-actor')}
                </label>
                <Input
                  id="vt-section-dialog-actor"
                  data-section-actor-input="true"
                  value={form.actor}
                  onChange={(event) => setForm((prev) => ({ ...prev, actor: event.target.value }))}
                  placeholder={formatFluentAttribute(
                    l10n,
                    'lanes-editor-actor-input',
                    'placeholder',
                  )}
                  aria-label={formatFluentAttribute(l10n, 'lanes-editor-actor-input', 'aria-label')}
                  className="h-8 font-mono text-xs"
                />
              </div>
            )}
          </div>

          {/* Quiet Collapsible Relative Position Anchors (after / before) */}
          <div className="rounded-lg border border-border-subtle bg-surface-canvas/55 px-2.5 py-2">
            <button
              type="button"
              data-toggle-relative-anchors="true"
              aria-expanded={anchorsOpen}
              onClick={() => setAnchorsOpen((prev) => !prev)}
              className="flex w-full items-center justify-between gap-2 text-left text-[11px] font-medium text-fg-secondary hover:text-fg-primary cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                {anchorsOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
                )}
                <span>
                  {formatFluentMessage(l10n, 'lanes-edit-dialog-relative-anchors-toggle')}
                </span>
              </span>
              {totalAnchorsCount > 0 && (
                <Badge variant="muted" className="font-mono text-[10px]">
                  {totalAnchorsCount}
                </Badge>
              )}
            </button>

            {anchorsOpen && (
              <div className="mt-2.5 space-y-2.5 border-t border-border-subtle/70 pt-2.5">
                {/* After Anchors */}
                <div className="space-y-1.5">
                  <span className="block text-[11px] font-medium text-fg-secondary">
                    {formatFluentMessage(l10n, 'lanes-edit-dialog-field-after')}
                  </span>
                  {form.after.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {form.after.map((anchorId) => (
                        <span
                          key={anchorId}
                          className="inline-flex items-center gap-1 rounded-md border border-border-subtle bg-surface-panel px-2 py-0.5 font-mono text-[11px] text-fg-primary"
                        >
                          <span>{anchorId}</span>
                          <button
                            type="button"
                            data-remove-after-anchor={anchorId}
                            aria-label={formatFluentAttribute(
                              l10n,
                              'lanes-edit-dialog-remove-anchor-aria',
                              'aria-label',
                              { id: anchorId },
                            )}
                            onClick={() => removeAfterAnchor(anchorId)}
                            className="inline-flex h-4 w-4 items-center justify-center rounded text-fg-muted hover:bg-surface-elevated hover:text-status-danger cursor-pointer"
                          >
                            <X className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {afterCandidates.length > 0 && (
                      <div className="min-w-[160px] flex-1">
                        <Select
                          value=""
                          onValueChange={(nextId) => {
                            if (nextId.length > 0) {
                              commitAfterAnchors(nextId);
                            }
                          }}
                        >
                          <SelectTrigger
                            data-select-after-anchor="true"
                            aria-label={formatFluentAttribute(
                              l10n,
                              'lanes-edit-dialog-select-after-anchor',
                              'aria-label',
                            )}
                            className="h-7 text-[11px]"
                          >
                            <SelectValue
                              placeholder={formatFluentAttribute(
                                l10n,
                                'lanes-edit-dialog-select-after-anchor',
                                'placeholder',
                              )}
                            />
                          </SelectTrigger>
                          <SelectContent>
                            {afterCandidates.map((sec) => (
                              <SelectItem key={sec.id} value={sec.id}>
                                {sec.title !== undefined && sec.title.trim().length > 0
                                  ? `${sec.title} (${sec.id})`
                                  : sec.id}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                    <div className="flex min-w-[160px] flex-1 items-center gap-1">
                      <Input
                        data-input-after-anchor="true"
                        value={afterDraft}
                        onChange={(event) => setAfterDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            if (afterDraft.trim().length > 0) {
                              commitAfterAnchors(afterDraft);
                            }
                          }
                        }}
                        placeholder={formatFluentAttribute(
                          l10n,
                          'lanes-edit-dialog-anchor-input',
                          'placeholder',
                        )}
                        aria-label={formatFluentAttribute(
                          l10n,
                          'lanes-edit-dialog-after-input-aria',
                          'aria-label',
                        )}
                        className="h-7 font-mono text-[11px]"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 shrink-0 px-2 text-[11px]"
                        data-add-after-anchor-btn="true"
                        disabled={afterDraft.trim().length === 0}
                        aria-label={formatFluentAttribute(
                          l10n,
                          'lanes-edit-dialog-add-anchor-btn',
                          'aria-label',
                        )}
                        onClick={() => commitAfterAnchors(afterDraft)}
                      >
                        <Plus className="h-3 w-3" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                </div>

                {/* Before Anchors */}
                <div className="space-y-1.5">
                  <span className="block text-[11px] font-medium text-fg-secondary">
                    {formatFluentMessage(l10n, 'lanes-edit-dialog-field-before')}
                  </span>
                  {form.before.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {form.before.map((anchorId) => (
                        <span
                          key={anchorId}
                          className="inline-flex items-center gap-1 rounded-md border border-border-subtle bg-surface-panel px-2 py-0.5 font-mono text-[11px] text-fg-primary"
                        >
                          <span>{anchorId}</span>
                          <button
                            type="button"
                            data-remove-before-anchor={anchorId}
                            aria-label={formatFluentAttribute(
                              l10n,
                              'lanes-edit-dialog-remove-anchor-aria',
                              'aria-label',
                              { id: anchorId },
                            )}
                            onClick={() => removeBeforeAnchor(anchorId)}
                            className="inline-flex h-4 w-4 items-center justify-center rounded text-fg-muted hover:bg-surface-elevated hover:text-status-danger cursor-pointer"
                          >
                            <X className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {beforeCandidates.length > 0 && (
                      <div className="min-w-[160px] flex-1">
                        <Select
                          value=""
                          onValueChange={(nextId) => {
                            if (nextId.length > 0) {
                              commitBeforeAnchors(nextId);
                            }
                          }}
                        >
                          <SelectTrigger
                            data-select-before-anchor="true"
                            aria-label={formatFluentAttribute(
                              l10n,
                              'lanes-edit-dialog-select-before-anchor',
                              'aria-label',
                            )}
                            className="h-7 text-[11px]"
                          >
                            <SelectValue
                              placeholder={formatFluentAttribute(
                                l10n,
                                'lanes-edit-dialog-select-before-anchor',
                                'placeholder',
                              )}
                            />
                          </SelectTrigger>
                          <SelectContent>
                            {beforeCandidates.map((sec) => (
                              <SelectItem key={sec.id} value={sec.id}>
                                {sec.title !== undefined && sec.title.trim().length > 0
                                  ? `${sec.title} (${sec.id})`
                                  : sec.id}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                    <div className="flex min-w-[160px] flex-1 items-center gap-1">
                      <Input
                        data-input-before-anchor="true"
                        value={beforeDraft}
                        onChange={(event) => setBeforeDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            if (beforeDraft.trim().length > 0) {
                              commitBeforeAnchors(beforeDraft);
                            }
                          }
                        }}
                        placeholder={formatFluentAttribute(
                          l10n,
                          'lanes-edit-dialog-anchor-input',
                          'placeholder',
                        )}
                        aria-label={formatFluentAttribute(
                          l10n,
                          'lanes-edit-dialog-before-input-aria',
                          'aria-label',
                        )}
                        className="h-7 font-mono text-[11px]"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 shrink-0 px-2 text-[11px]"
                        data-add-before-anchor-btn="true"
                        disabled={beforeDraft.trim().length === 0}
                        aria-label={formatFluentAttribute(
                          l10n,
                          'lanes-edit-dialog-add-anchor-btn',
                          'aria-label',
                        )}
                        onClick={() => commitBeforeAnchors(beforeDraft)}
                      >
                        <Plus className="h-3 w-3" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Segmented Author / Preview / Diff Tabs */}
          <Tabs
            value={activeTab}
            onValueChange={(next) => {
              if (next === 'write' || next === 'preview' || next === 'diff') {
                setActiveTab(next);
              }
            }}
          >
            <TabsList className="w-full justify-start">
              <TabsTrigger value="write" data-edit-tab="write">
                <FileEdit className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-edit-dialog-tab-write')}</span>
              </TabsTrigger>
              <TabsTrigger value="preview" data-edit-tab="preview">
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-edit-dialog-tab-preview')}</span>
              </TabsTrigger>
              <TabsTrigger value="diff" data-edit-tab="diff">
                <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-edit-dialog-tab-diff')}</span>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="write" className="pt-2">
              <Textarea
                value={form.content}
                onChange={(event) => setForm((prev) => ({ ...prev, content: event.target.value }))}
                onKeyDown={handleKeyDown}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-tier0-block-content',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(l10n, 'lanes-tier0-block-content', 'aria-label')}
                rows={12}
                className="min-h-[240px] font-mono text-xs leading-relaxed"
              />
            </TabsContent>

            <TabsContent value="preview" className="pt-2">
              <div className="min-h-[240px] max-h-[380px] overflow-y-auto rounded-lg border border-border-subtle bg-surface-canvas p-3.5">
                {effectivePreviewText.trim().length === 0 ? (
                  <p className="text-fg-muted">
                    {formatFluentMessage(l10n, 'lanes-edit-dialog-preview-empty')}
                  </p>
                ) : (
                  <SafeMarkdown content={effectivePreviewText} variant="compact" />
                )}
              </div>
            </TabsContent>

            <TabsContent value="diff" className="space-y-2 pt-2">
              {baseContent === undefined && (
                <p className="text-[11px] text-fg-muted">
                  {formatFluentMessage(l10n, 'lanes-edit-dialog-diff-no-base')}
                </p>
              )}
              {isDiffUnchanged ? (
                <div className="rounded-lg border border-border-subtle bg-surface-canvas p-4 text-center text-fg-muted">
                  {formatFluentMessage(l10n, 'lanes-edit-dialog-diff-unchanged')}
                </div>
              ) : (
                <div className="max-h-[380px] overflow-y-auto">
                  <TavernDiffBlock
                    diffs={[
                      {
                        path: diffPath,
                        oldText: baseContent ?? null,
                        newText: effectivePreviewText,
                      },
                    ]}
                    maxLines={40}
                  />
                </div>
              )}
            </TabsContent>
          </Tabs>

          {/* Live Tier 0 Dynamic-Macro Gate Banner */}
          {!liveGate.ok && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-md border border-status-warning/50 bg-status-warning/10 px-3 py-2 text-[11px] text-status-warning"
            >
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {liveGate.violation.kind === 'has-dynamic-macro'
                  ? formatFluentMessage(l10n, 'lanes-gate-macro-blocked', {
                      blockId: liveGate.violation.blockId,
                      macro: liveGate.violation.matchedMacro,
                    })
                  : formatFluentMessage(l10n, 'lanes-gate-when-blocked', {
                      blockId: liveGate.violation.blockId,
                      when: liveGate.violation.when,
                    })}
              </span>
            </div>
          )}

          {formError !== null && <Badge variant="danger">{formError}</Badge>}
        </div>

        <DialogFooter className="items-center sm:justify-between">
          <span className="text-[11px] text-fg-muted">
            {formatFluentMessage(l10n, 'lanes-edit-dialog-shortcut-hint')}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              {formatFluentMessage(l10n, 'common-action-cancel')}
            </Button>
            <Button variant="default" size="sm" disabled={!canSave} onClick={handleSave}>
              {formatFluentMessage(l10n, 'common-action-save')}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
