import { useLocalization } from '@fluent/react';
import {
  characterIdSchema,
  type LayerTriggerPatch,
  type TriggerLifecycleDef,
} from '@virtualism/shared';
import { Eye, FileEdit, GitCompare } from 'lucide-react';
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
import { OrderPresetChips } from './order-preset-chips.tsx';

export type TriggerEditScope = 'layer' | 'stack-override';

export interface TriggerEditInitialValue {
  readonly id: string;
  readonly isNew: boolean;
  readonly channel: 'lore' | 'rule';
  readonly order: number;
  readonly anchors: string;
  readonly guard: string;
  readonly cue: string;
  readonly stickyTurns: string;
  readonly cooldownTurns: string;
  readonly actor: string;
  readonly content: string;
  readonly baseContent?: string;
  readonly baseLabel?: string;
}

export interface TriggerEditDialogProps {
  readonly open: boolean;
  readonly scope: TriggerEditScope;
  readonly initial: TriggerEditInitialValue | null;
  /** True when an active mounted capability enables per-actor scoping (`enablesActorScoping`). */
  readonly allowActorScoping?: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSubmit: (triggerId: string, patch: Readonly<LayerTriggerPatch>) => void;
}

interface TriggerDraftForm {
  readonly id: string;
  readonly channel: 'lore' | 'rule';
  readonly order: string;
  readonly anchors: string;
  readonly guard: string;
  readonly cue: string;
  readonly stickyTurns: string;
  readonly cooldownTurns: string;
  readonly actor: string;
  readonly content: string;
}

type EditorPreviewTab = 'write' | 'preview' | 'diff';

const EMPTY_DRAFT: TriggerDraftForm = {
  id: '',
  channel: 'lore',
  order: '500',
  anchors: '',
  guard: '',
  cue: '',
  stickyTurns: '',
  cooldownTurns: '',
  actor: '',
  content: '',
};

function toDraftForm(initial: TriggerEditInitialValue | null): TriggerDraftForm {
  if (initial === null) {
    return EMPTY_DRAFT;
  }
  return {
    id: initial.id,
    channel: initial.channel,
    order: String(initial.order),
    anchors: initial.anchors,
    guard: initial.guard,
    cue: initial.cue,
    stickyTurns: initial.stickyTurns,
    cooldownTurns: initial.cooldownTurns,
    actor: initial.actor,
    content: initial.content,
  };
}

/**
 * Dedicated modal dialog for creating, editing, or stack-top overriding a triggered
 * lore or rule entry without shifting surrounding cards on the page.
 */
export function TriggerEditDialog({
  open,
  scope,
  initial,
  allowActorScoping = false,
  onOpenChange,
  onSubmit,
}: TriggerEditDialogProps) {
  const { l10n } = useLocalization();
  const [form, setForm] = useState<TriggerDraftForm>(() => toDraftForm(initial));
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
  const canSave = cleanId.length > 0 && form.content.trim().length > 0;

  const handleSave = (): void => {
    setFormError(null);
    if (!canSave) {
      return;
    }

    const trimmedOrder = form.order.trim();
    const parsedOrder = Number(trimmedOrder);
    const validOrder =
      trimmedOrder.length > 0 && Number.isFinite(parsedOrder) ? parsedOrder : undefined;

    let parsedActor: LayerTriggerPatch['actor'];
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

    const anchors = form.anchors
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
    const trimmedGuard = form.guard.trim();
    const trimmedCue = form.cue.trim();

    const stickyNum = Number(form.stickyTurns.trim());
    const cooldownNum = Number(form.cooldownTurns.trim());
    const hasSticky =
      form.stickyTurns.trim().length > 0 && Number.isInteger(stickyNum) && stickyNum >= 0;
    const hasCooldown =
      form.cooldownTurns.trim().length > 0 && Number.isInteger(cooldownNum) && cooldownNum >= 0;

    const lifecycle: TriggerLifecycleDef | undefined =
      hasSticky || hasCooldown
        ? {
            ...(hasSticky ? { stickyTurns: stickyNum } : {}),
            ...(hasCooldown ? { cooldownTurns: cooldownNum } : {}),
          }
        : undefined;

    const isStackOverrideExisting = scope === 'stack-override' && !isNew;
    const patch: LayerTriggerPatch = {
      channel: form.channel,
      ...(validOrder !== undefined ? { order: validOrder } : {}),
      ...(isStackOverrideExisting
        ? {
            anchors,
            guard: trimmedGuard.length > 0 ? trimmedGuard : null,
            cue: trimmedCue.length > 0 ? trimmedCue : null,
          }
        : {
            ...(anchors.length > 0 ? { anchors } : {}),
            ...(trimmedGuard.length > 0 ? { guard: trimmedGuard } : {}),
            ...(trimmedCue.length > 0 ? { cue: trimmedCue } : {}),
          }),
      ...(lifecycle !== undefined ? { lifecycle } : {}),
      ...(parsedActor !== undefined ? { actor: parsedActor } : {}),
      content: form.content,
    };

    onSubmit(cleanId, patch);
    onOpenChange(false);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      handleSave();
    }
  };

  const dialogTitleKey = isNew
    ? 'lanes-trigger-dialog-title-new'
    : scope === 'stack-override'
      ? 'lanes-trigger-dialog-title-override'
      : 'lanes-trigger-dialog-title-edit';
  const dialogDescKey =
    scope === 'stack-override'
      ? 'lanes-trigger-dialog-desc-override'
      : 'lanes-trigger-dialog-desc-layer';

  const baseContent = initial?.baseContent;
  const diffBaseLabel =
    initial?.baseLabel ?? formatFluentMessage(l10n, 'lanes-edit-dialog-diff-base-label');
  const diffDraftLabel = formatFluentMessage(l10n, 'lanes-edit-dialog-diff-draft-label');
  const diffPath = `${diffBaseLabel} → ${diffDraftLabel}`;
  const isDiffUnchanged = baseContent !== undefined && baseContent === form.content;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-trigger-editor-dialog="true"
        data-trigger-editor-form="true"
        className="flex max-h-[90vh] max-w-2xl flex-col gap-3.5 overflow-hidden"
      >
        <DialogHeader>
          <DialogTitle>{formatFluentMessage(l10n, dialogTitleKey)}</DialogTitle>
          <DialogDescription>{formatFluentMessage(l10n, dialogDescKey)}</DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1 text-xs">
          {/* Row 1: ID, Channel */}
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div className="space-y-1">
              <label
                htmlFor="vt-trigger-dialog-id"
                className="block text-[11px] font-medium text-fg-secondary"
              >
                {formatFluentMessage(l10n, 'lanes-edit-dialog-field-trigger-id')}
              </label>
              <Input
                id="vt-trigger-dialog-id"
                value={form.id}
                disabled={!isNew}
                onChange={(event) => setForm((prev) => ({ ...prev, id: event.target.value }))}
                placeholder={formatFluentAttribute(l10n, 'lanes-trigger-id-input', 'placeholder')}
                aria-label={formatFluentAttribute(l10n, 'lanes-trigger-id-input', 'aria-label')}
                className="h-8 font-mono text-xs"
              />
            </div>

            <div className="space-y-1">
              <span className="block text-[11px] font-medium text-fg-secondary">
                {formatFluentMessage(l10n, 'lanes-edit-dialog-field-channel')}
              </span>
              <Select
                value={form.channel}
                onValueChange={(next) => {
                  if (next === 'lore' || next === 'rule') {
                    setForm((prev) => ({ ...prev, channel: next }));
                  }
                }}
              >
                <SelectTrigger
                  aria-label={formatFluentMessage(l10n, 'lanes-editor-trigger-channel-label')}
                  className="h-8 text-xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="lore">
                    {formatFluentMessage(l10n, 'lanes-trigger-channel-lore')}
                  </SelectItem>
                  <SelectItem value="rule">
                    {formatFluentMessage(l10n, 'lanes-trigger-channel-rule')}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Injection Order + Quick Position Presets */}
          <div className="space-y-1">
            <label
              htmlFor="vt-trigger-dialog-order"
              className="block text-[11px] font-medium text-fg-secondary"
            >
              {formatFluentMessage(l10n, 'lanes-edit-dialog-field-trigger-order')}
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              <Input
                id="vt-trigger-dialog-order"
                type="number"
                value={form.order}
                onChange={(event) => setForm((prev) => ({ ...prev, order: event.target.value }))}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-editor-trigger-order-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(
                  l10n,
                  'lanes-editor-trigger-order-input',
                  'aria-label',
                )}
                className="h-8 w-28 shrink-0 font-mono text-xs"
              />
              <OrderPresetChips
                value={form.order}
                onSelect={(nextOrder) => setForm((prev) => ({ ...prev, order: nextOrder }))}
              />
            </div>
          </div>

          {/* Row 2: Anchors, Guard */}
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div className="space-y-1">
              <label
                htmlFor="vt-trigger-dialog-anchors"
                className="block text-[11px] font-medium text-fg-secondary"
              >
                {formatFluentMessage(l10n, 'lanes-edit-dialog-field-anchors')}
              </label>
              <Input
                id="vt-trigger-dialog-anchors"
                value={form.anchors}
                onChange={(event) => setForm((prev) => ({ ...prev, anchors: event.target.value }))}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-trigger-anchors-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(
                  l10n,
                  'lanes-trigger-anchors-input',
                  'aria-label',
                )}
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="vt-trigger-dialog-guard"
                className="block text-[11px] font-medium text-fg-secondary"
              >
                {formatFluentMessage(l10n, 'lanes-edit-dialog-field-guard')}
              </label>
              <Input
                id="vt-trigger-dialog-guard"
                value={form.guard}
                onChange={(event) => setForm((prev) => ({ ...prev, guard: event.target.value }))}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-trigger-guard-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(l10n, 'lanes-trigger-guard-input', 'aria-label')}
                className="h-8 font-mono text-xs"
              />
            </div>
          </div>

          {/* Row 3: Semantic Cue */}
          <div className="space-y-1">
            <label
              htmlFor="vt-trigger-dialog-cue"
              className="block text-[11px] font-medium text-fg-secondary"
            >
              {formatFluentMessage(l10n, 'lanes-edit-dialog-field-cue')}
            </label>
            <Input
              id="vt-trigger-dialog-cue"
              value={form.cue}
              onChange={(event) => setForm((prev) => ({ ...prev, cue: event.target.value }))}
              placeholder={formatFluentAttribute(l10n, 'lanes-trigger-cue-input', 'placeholder')}
              aria-label={formatFluentAttribute(l10n, 'lanes-trigger-cue-input', 'aria-label')}
              className="h-8 text-xs"
            />
          </div>

          {/* Row 4: Lifecycle & Optional Actor Scope */}
          <div
            className={
              showActorField ? 'grid gap-2.5 sm:grid-cols-3' : 'grid gap-2.5 sm:grid-cols-2'
            }
          >
            <div className="space-y-1">
              <label
                htmlFor="vt-trigger-dialog-sticky"
                className="block text-[11px] font-medium text-fg-secondary"
              >
                {formatFluentMessage(l10n, 'lanes-edit-dialog-field-sticky')}
              </label>
              <Input
                id="vt-trigger-dialog-sticky"
                type="number"
                min={0}
                value={form.stickyTurns}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, stickyTurns: event.target.value }))
                }
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-editor-sticky-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(l10n, 'lanes-editor-sticky-input', 'aria-label')}
                className="h-8 font-mono text-xs"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="vt-trigger-dialog-cooldown"
                className="block text-[11px] font-medium text-fg-secondary"
              >
                {formatFluentMessage(l10n, 'lanes-edit-dialog-field-cooldown')}
              </label>
              <Input
                id="vt-trigger-dialog-cooldown"
                type="number"
                min={0}
                value={form.cooldownTurns}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, cooldownTurns: event.target.value }))
                }
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-editor-cooldown-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(
                  l10n,
                  'lanes-editor-cooldown-input',
                  'aria-label',
                )}
                className="h-8 font-mono text-xs"
              />
            </div>

            {showActorField && (
              <div className="space-y-1">
                <label
                  htmlFor="vt-trigger-dialog-actor"
                  className="block text-[11px] font-medium text-fg-secondary"
                >
                  {formatFluentMessage(l10n, 'lanes-edit-dialog-field-actor')}
                </label>
                <Input
                  id="vt-trigger-dialog-actor"
                  data-trigger-actor-input="true"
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
                  'lanes-trigger-content-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(
                  l10n,
                  'lanes-trigger-content-input',
                  'aria-label',
                )}
                rows={10}
                className="min-h-[200px] font-mono text-xs leading-relaxed"
              />
            </TabsContent>

            <TabsContent value="preview" className="pt-2">
              <div className="min-h-[200px] max-h-[360px] overflow-y-auto rounded-lg border border-border-subtle bg-surface-canvas p-3.5">
                {form.content.trim().length === 0 ? (
                  <p className="text-fg-muted">
                    {formatFluentMessage(l10n, 'lanes-edit-dialog-preview-empty')}
                  </p>
                ) : (
                  <SafeMarkdown content={form.content} variant="compact" />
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
                <div className="max-h-[360px] overflow-y-auto">
                  <TavernDiffBlock
                    diffs={[
                      {
                        path: diffPath,
                        oldText: baseContent ?? null,
                        newText: form.content,
                      },
                    ]}
                    maxLines={40}
                  />
                </div>
              )}
            </TabsContent>
          </Tabs>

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
