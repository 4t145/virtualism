import { useLocalization } from '@fluent/react';
import {
  characterIdSchema,
  type LayerSectionMode,
  type LayerSectionPatch,
} from '@virtualism/shared';
import { Eye, FileEdit, GitCompare, ShieldAlert } from 'lucide-react';
import { type KeyboardEvent, useEffect, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../../shared/i18n.ts';
import {
  Badge,
  Button,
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
import { OrderPresetChips } from './order-preset-chips.tsx';

export type SectionEditScope = 'layer' | 'stack-override';

export interface SectionEditInitialValue {
  readonly id: string;
  readonly isNew: boolean;
  readonly title: string;
  readonly order: number;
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
  /** True when an active mounted capability enables per-actor scoping (`enablesActorScoping`). */
  readonly allowActorScoping?: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSubmit: (sectionId: string, patch: Readonly<LayerSectionPatch>) => boolean;
}

interface SectionDraftForm {
  readonly id: string;
  readonly title: string;
  readonly order: string;
  readonly mode: LayerSectionMode;
  readonly actor: string;
  readonly content: string;
}

type EditorPreviewTab = 'write' | 'preview' | 'diff';

const EMPTY_DRAFT: SectionDraftForm = {
  id: '',
  title: '',
  order: '500',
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
    order: String(initial.order),
    mode: initial.mode,
    actor: initial.actor,
    content: initial.content,
  };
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
 * system prompt section without shifting surrounding cards on the page.
 */
export function SectionEditDialog({
  open,
  scope,
  initial,
  allowActorScoping = false,
  onOpenChange,
  onSubmit,
}: SectionEditDialogProps) {
  const { l10n } = useLocalization();
  const [form, setForm] = useState<SectionDraftForm>(() => toDraftForm(initial));
  const [activeTab, setActiveTab] = useState<EditorPreviewTab>('write');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setForm(toDraftForm(initial));
      setActiveTab('write');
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

  const handleSave = (): void => {
    setFormError(null);
    if (!canSave) {
      return;
    }

    const trimmedOrder = form.order.trim();
    const parsedOrder = Number(trimmedOrder);
    const validOrder =
      trimmedOrder.length > 0 && Number.isFinite(parsedOrder) ? parsedOrder : undefined;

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

    const ok = onSubmit(cleanId, {
      ...(validOrder !== undefined ? { order: validOrder } : {}),
      ...(form.title.trim().length > 0 ? { title: form.title.trim() } : {}),
      mode: form.mode,
      content: form.content,
      ...(parsedActor !== undefined ? { actor: parsedActor } : {}),
    });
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
          {/* Metadata Grid */}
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

          <div
            className={
              showActorField
                ? 'grid gap-2.5 sm:grid-cols-2'
                : 'grid gap-2.5 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]'
            }
          >
            <div className={showActorField ? 'space-y-1 sm:col-span-2' : 'space-y-1'}>
              <label
                htmlFor="vt-section-dialog-order"
                className="block text-[11px] font-medium text-fg-secondary"
              >
                {formatFluentMessage(l10n, 'lanes-edit-dialog-field-section-order')}
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                <Input
                  id="vt-section-dialog-order"
                  type="number"
                  value={form.order}
                  onChange={(event) => setForm((prev) => ({ ...prev, order: event.target.value }))}
                  placeholder={formatFluentAttribute(
                    l10n,
                    'lanes-editor-order-input',
                    'placeholder',
                  )}
                  aria-label={formatFluentAttribute(l10n, 'lanes-editor-order-input', 'aria-label')}
                  className="h-8 w-24 shrink-0 font-mono text-xs"
                />
                <OrderPresetChips
                  value={form.order}
                  onSelect={(nextOrder) => setForm((prev) => ({ ...prev, order: nextOrder }))}
                />
              </div>
            </div>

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
