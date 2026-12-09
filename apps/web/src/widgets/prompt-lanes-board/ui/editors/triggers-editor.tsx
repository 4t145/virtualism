import { useLocalization } from '@fluent/react';
import {
  characterIdSchema,
  type LayerId,
  type LayerTriggerPatch,
  type PromptLayerDef,
  type ResolvedLayerTrigger,
  type TriggerLifecycleDef,
} from '@virtualism/shared';
import { Ban, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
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
import type { TriggerDiffEntry } from '../../model/tree-diff.ts';
import { TriggerInlineDiff } from '../text-diff-block.tsx';

export interface TriggersEditorProps {
  readonly draft: PromptLayerDef;
  readonly inheritedTriggers: readonly ResolvedLayerTrigger[];
  readonly triggerDiffs?: Readonly<Record<string, TriggerDiffEntry>>;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly onUpsertTrigger: (triggerId: string, patch: Readonly<LayerTriggerPatch>) => void;
  readonly onMaskTrigger: (triggerId: string) => void;
  readonly onRemoveTriggerKey: (triggerId: string) => void;
}

interface TriggerFormState {
  readonly id: string;
  readonly channel: 'lore' | 'rule';
  readonly order: string;
  readonly anchors: string;
  readonly cue: string;
  readonly guard: string;
  readonly stickyTurns: string;
  readonly cooldownTurns: string;
  readonly actor: string;
  readonly content: string;
}

const EMPTY_FORM: TriggerFormState = {
  id: '',
  channel: 'lore',
  order: '500',
  anchors: '',
  cue: '',
  guard: '',
  stickyTurns: '',
  cooldownTurns: '',
  actor: '',
  content: '',
};

export function TriggersEditor({
  draft,
  inheritedTriggers,
  triggerDiffs,
  layerTitles,
  onUpsertTrigger,
  onMaskTrigger,
  onRemoveTriggerKey,
}: TriggersEditorProps) {
  const { l10n } = useLocalization();
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<TriggerFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [maskTargetId, setMaskTargetId] = useState('');

  const triggerEntries = Object.entries(draft.triggers ?? {});
  const maskableInherited = inheritedTriggers.filter(
    (trig) => !(draft.triggers !== undefined && Object.hasOwn(draft.triggers, trig.id)),
  );

  const openNewForm = (): void => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setAdding(true);
  };

  const openEditForm = (trigId: string, patch: LayerTriggerPatch): void => {
    setAdding(false);
    setEditingId(trigId);
    setFormError(null);
    setForm({
      id: trigId,
      channel: patch.channel ?? 'lore',
      order: String(patch.order ?? 500),
      anchors: (patch.anchors ?? []).join(', '),
      cue: patch.cue ?? '',
      guard: patch.guard ?? '',
      stickyTurns:
        patch.lifecycle?.stickyTurns !== undefined ? String(patch.lifecycle.stickyTurns) : '',
      cooldownTurns:
        patch.lifecycle?.cooldownTurns !== undefined ? String(patch.lifecycle.cooldownTurns) : '',
      actor: patch.actor ?? '',
      content: patch.content ?? '',
    });
  };

  const handleSave = (): void => {
    setFormError(null);
    const cleanId = form.id.trim();
    if (cleanId.length === 0 || form.content.trim().length === 0) {
      return;
    }

    const parsedOrder = Number(form.order.trim());
    const validOrder =
      form.order.trim().length > 0 && Number.isFinite(parsedOrder) ? parsedOrder : undefined;

    let parsedActor: LayerTriggerPatch['actor'];
    const trimmedActor = form.actor.trim();
    if (trimmedActor.length > 0) {
      const actorRes = characterIdSchema.safeParse(trimmedActor);
      if (!actorRes.success) {
        setFormError(formatFluentMessage(l10n, 'lanes-editor-invalid-actor-id'));
        return;
      }
      parsedActor = actorRes.data;
    }

    const anchors = form.anchors
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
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

    onUpsertTrigger(cleanId, {
      channel: form.channel,
      ...(validOrder !== undefined ? { order: validOrder } : {}),
      ...(anchors.length > 0 ? { anchors } : {}),
      ...(form.cue.trim().length > 0 ? { cue: form.cue.trim() } : {}),
      ...(form.guard.trim().length > 0 ? { guard: form.guard.trim() } : {}),
      ...(lifecycle !== undefined ? { lifecycle } : {}),
      ...(parsedActor !== undefined ? { actor: parsedActor } : {}),
      content: form.content,
    });

    setAdding(false);
    setEditingId(null);
    setForm(EMPTY_FORM);
  };

  const renderForm = (isNewEntry: boolean) => (
    <div
      data-trigger-editor-form="true"
      className="space-y-2.5 rounded-lg border border-accent-primary/40 bg-surface-canvas p-3 text-xs"
    >
      <div className="grid gap-2 sm:grid-cols-3">
        <Input
          value={form.id}
          disabled={!isNewEntry}
          onChange={(event) => setForm((prev) => ({ ...prev, id: event.target.value }))}
          placeholder={formatFluentAttribute(l10n, 'lanes-trigger-id-input', 'placeholder')}
          aria-label={formatFluentAttribute(l10n, 'lanes-trigger-id-input', 'aria-label')}
          className="font-mono text-xs"
        />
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
            className="h-9 text-xs"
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
        <Input
          type="number"
          value={form.order}
          onChange={(event) => setForm((prev) => ({ ...prev, order: event.target.value }))}
          placeholder={formatFluentAttribute(l10n, 'lanes-editor-order-input', 'placeholder')}
          aria-label={formatFluentAttribute(l10n, 'lanes-editor-order-input', 'aria-label')}
          className="font-mono text-xs"
        />
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <Input
          value={form.anchors}
          onChange={(event) => setForm((prev) => ({ ...prev, anchors: event.target.value }))}
          placeholder={formatFluentAttribute(l10n, 'lanes-trigger-anchors-input', 'placeholder')}
          aria-label={formatFluentAttribute(l10n, 'lanes-trigger-anchors-input', 'aria-label')}
          className="text-xs"
        />
        <Input
          value={form.guard}
          onChange={(event) => setForm((prev) => ({ ...prev, guard: event.target.value }))}
          placeholder={formatFluentAttribute(l10n, 'lanes-trigger-guard-input', 'placeholder')}
          aria-label={formatFluentAttribute(l10n, 'lanes-trigger-guard-input', 'aria-label')}
          className="font-mono text-xs"
        />
      </div>

      <Input
        value={form.cue}
        onChange={(event) => setForm((prev) => ({ ...prev, cue: event.target.value }))}
        placeholder={formatFluentAttribute(l10n, 'lanes-trigger-cue-input', 'placeholder')}
        aria-label={formatFluentAttribute(l10n, 'lanes-trigger-cue-input', 'aria-label')}
        className="text-xs"
      />

      <div className="grid gap-2 sm:grid-cols-3">
        <Input
          type="number"
          min={0}
          value={form.stickyTurns}
          onChange={(event) => setForm((prev) => ({ ...prev, stickyTurns: event.target.value }))}
          placeholder={formatFluentAttribute(l10n, 'lanes-editor-sticky-input', 'placeholder')}
          aria-label={formatFluentAttribute(l10n, 'lanes-editor-sticky-input', 'aria-label')}
          className="font-mono text-xs"
        />
        <Input
          type="number"
          min={0}
          value={form.cooldownTurns}
          onChange={(event) => setForm((prev) => ({ ...prev, cooldownTurns: event.target.value }))}
          placeholder={formatFluentAttribute(l10n, 'lanes-editor-cooldown-input', 'placeholder')}
          aria-label={formatFluentAttribute(l10n, 'lanes-editor-cooldown-input', 'aria-label')}
          className="font-mono text-xs"
        />
        <Input
          value={form.actor}
          onChange={(event) => setForm((prev) => ({ ...prev, actor: event.target.value }))}
          placeholder={formatFluentAttribute(l10n, 'lanes-editor-actor-input', 'placeholder')}
          aria-label={formatFluentAttribute(l10n, 'lanes-editor-actor-input', 'aria-label')}
          className="font-mono text-xs"
        />
      </div>

      <Textarea
        value={form.content}
        onChange={(event) => setForm((prev) => ({ ...prev, content: event.target.value }))}
        placeholder={formatFluentAttribute(l10n, 'lanes-trigger-content-input', 'placeholder')}
        aria-label={formatFluentAttribute(l10n, 'lanes-trigger-content-input', 'aria-label')}
        rows={3}
      />

      {formError !== null && <Badge variant="danger">{formError}</Badge>}

      <div className="flex justify-end gap-1.5">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setAdding(false);
            setEditingId(null);
            setFormError(null);
          }}
        >
          {formatFluentMessage(l10n, 'common-action-cancel')}
        </Button>
        <Button
          variant="default"
          size="sm"
          disabled={form.id.trim().length === 0 || form.content.trim().length === 0}
          onClick={handleSave}
        >
          {formatFluentMessage(l10n, 'common-action-save')}
        </Button>
      </div>
    </div>
  );

  return (
    <div data-editor-panel="triggers" className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-fg-secondary">
          {formatFluentMessage(l10n, 'lanes-editor-triggers-hint')}
        </p>
        <Button variant="secondary" size="sm" onClick={openNewForm}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-triggers-add')}</span>
        </Button>
      </div>

      {adding && renderForm(true)}

      {triggerEntries.length === 0 && !adding ? (
        <p className="rounded-lg border border-dashed border-border-strong bg-surface-canvas/50 p-4 text-center text-fg-muted">
          {formatFluentMessage(l10n, 'lanes-editor-triggers-empty')}
        </p>
      ) : (
        <ul className="space-y-2">
          {triggerEntries.map(([trigId, patch]) => {
            if (patch === null) {
              const removedDiff = triggerDiffs?.[trigId];
              return (
                <li
                  key={trigId}
                  data-draft-trigger={trigId}
                  data-draft-trigger-op="cutout"
                  className="space-y-1.5 rounded-lg border border-status-danger/40 bg-status-danger/10 px-3 py-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <Badge variant="danger" className="font-mono">
                        ✕
                      </Badge>
                      <span className="truncate font-mono text-fg-primary line-through">
                        {trigId}
                      </span>
                      <span className="text-[11px] text-status-danger">
                        {formatFluentMessage(l10n, 'lanes-editor-cutout-trigger-badge')}
                      </span>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2"
                      onClick={() => onRemoveTriggerKey(trigId)}
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      <span>{formatFluentMessage(l10n, 'lanes-action-restore')}</span>
                    </Button>
                  </div>
                  {removedDiff?.previous?.content !== undefined && (
                    <p className="line-clamp-3 rounded border border-status-danger/30 bg-surface-canvas/70 px-2 py-1 font-mono text-[11px] whitespace-pre-wrap text-status-danger line-through">
                      {removedDiff.previous.content}
                    </p>
                  )}
                </li>
              );
            }

            if (editingId === trigId) {
              return <li key={trigId}>{renderForm(false)}</li>;
            }

            const channel = patch.channel ?? 'lore';
            const trigDiff = triggerDiffs?.[trigId];
            return (
              <li
                key={trigId}
                data-draft-trigger={trigId}
                className="space-y-1.5 rounded-lg border border-border-subtle bg-surface-canvas p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="truncate font-mono font-semibold text-fg-primary">
                      {trigId}
                    </span>
                    <Badge variant={channel === 'rule' ? 'warning' : 'accent'}>
                      {formatFluentMessage(
                        l10n,
                        channel === 'rule'
                          ? 'lanes-trigger-channel-rule'
                          : 'lanes-trigger-channel-lore',
                      )}
                    </Badge>
                    <Badge variant="muted" className="font-mono text-[10px]">
                      #{patch.order ?? 500}
                    </Badge>
                    {patch.actor !== undefined && (
                      <Badge variant="muted" className="font-mono text-[10px]">
                        {patch.actor}
                      </Badge>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6"
                      aria-label={formatFluentMessage(l10n, 'common-action-edit')}
                      onClick={() => openEditForm(trigId, patch)}
                    >
                      <Pencil className="h-3 w-3" aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6"
                      aria-label={formatFluentMessage(l10n, 'common-action-remove')}
                      onClick={() => onRemoveTriggerKey(trigId)}
                    >
                      <Trash2 className="h-3 w-3 text-status-danger" aria-hidden="true" />
                    </Button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1">
                  {patch.guard !== undefined && patch.guard !== null && (
                    <Badge variant="warning" className="font-mono text-[11px]">
                      {formatFluentMessage(l10n, 'lanes-tier2-when-badge', { when: patch.guard })}
                    </Badge>
                  )}
                  {patch.anchors !== undefined && patch.anchors.length > 0 && (
                    <Badge variant="muted">
                      {formatFluentMessage(l10n, 'lanes-tier2-keywords-badge', {
                        keywords: patch.anchors.join(', '),
                      })}
                    </Badge>
                  )}
                  {patch.lifecycle?.stickyTurns !== undefined && (
                    <Badge variant="accent">
                      {formatFluentMessage(l10n, 'lanes-tier2-sticky-badge', {
                        sticky: patch.lifecycle.stickyTurns,
                      })}
                    </Badge>
                  )}
                  {patch.lifecycle?.cooldownTurns !== undefined && (
                    <Badge variant="muted">
                      {formatFluentMessage(l10n, 'lanes-tier2-cooldown-badge', {
                        cooldown: patch.lifecycle.cooldownTurns,
                      })}
                    </Badge>
                  )}
                </div>

                {trigDiff !== undefined && trigDiff.status === 'modified' && (
                  <TriggerInlineDiff
                    diff={trigDiff}
                    {...(layerTitles !== undefined ? { layerTitles } : {})}
                  />
                )}

                {patch.cue !== undefined && patch.cue !== null && (
                  <p className="rounded bg-surface-panel/70 px-2 py-1 text-[11px] italic text-fg-muted">
                    {formatFluentMessage(l10n, 'lanes-trigger-cue-preview', { cue: patch.cue })}
                  </p>
                )}

                {patch.content !== undefined && (
                  <p className="line-clamp-3 whitespace-pre-wrap text-fg-secondary">
                    {patch.content}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* Inherited Trigger Cutout Mask */}
      <div className="space-y-2 rounded-lg border border-border-subtle bg-surface-canvas/60 p-3">
        <div className="flex items-center gap-1.5 font-medium text-fg-secondary">
          <Ban className="h-3.5 w-3.5 text-status-danger" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-editor-mask-trigger-heading')}</span>
        </div>

        {maskableInherited.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {maskableInherited.map((trig) => (
              <Button
                key={trig.id}
                variant="outline"
                size="sm"
                className="h-7 px-2 font-mono text-[11px]"
                onClick={() => onMaskTrigger(trig.id)}
              >
                <span>✕</span>
                <span>{trig.id}</span>
              </Button>
            ))}
          </div>
        )}

        <div className="flex items-center gap-2">
          <Input
            value={maskTargetId}
            onChange={(event) => setMaskTargetId(event.target.value)}
            placeholder={formatFluentAttribute(
              l10n,
              'lanes-editor-mask-trigger-input',
              'placeholder',
            )}
            aria-label={formatFluentAttribute(
              l10n,
              'lanes-editor-mask-trigger-input',
              'aria-label',
            )}
            className="h-8 font-mono text-xs"
          />
          <Button
            variant="outline"
            size="sm"
            disabled={maskTargetId.trim().length === 0}
            onClick={() => {
              onMaskTrigger(maskTargetId.trim());
              setMaskTargetId('');
            }}
          >
            <span>{formatFluentMessage(l10n, 'lanes-editor-mask-btn')}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
