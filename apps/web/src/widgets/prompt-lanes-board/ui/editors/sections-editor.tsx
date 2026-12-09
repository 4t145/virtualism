import { useLocalization } from '@fluent/react';
import {
  characterIdSchema,
  type LayerId,
  type LayerSectionMode,
  type LayerSectionPatch,
  type PromptLayerDef,
  type ResolvedLayerSection,
} from '@virtualism/shared';
import { Ban, Pencil, Plus, RotateCcw, ShieldAlert, Trash2 } from 'lucide-react';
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
import { validateTier0Eligibility } from '../../model/layer-algebra-store.ts';
import type { SectionDiffEntry } from '../../model/tree-diff.ts';
import { SectionInlineDiff } from '../text-diff-block.tsx';

export interface SectionsEditorProps {
  readonly draft: PromptLayerDef;
  readonly inheritedSections: readonly ResolvedLayerSection[];
  readonly sectionDiffs?: Readonly<Record<string, SectionDiffEntry>>;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly onUpsertSection: (sectionId: string, patch: Readonly<LayerSectionPatch>) => boolean;
  readonly onMaskSection: (sectionId: string) => void;
  readonly onRemoveSectionKey: (sectionId: string) => void;
}

interface SectionFormState {
  readonly id: string;
  readonly title: string;
  readonly order: string;
  readonly mode: LayerSectionMode;
  readonly actor: string;
  readonly content: string;
}

const EMPTY_FORM: SectionFormState = {
  id: '',
  title: '',
  order: '500',
  mode: 'replace',
  actor: '',
  content: '',
};

export function SectionsEditor({
  draft,
  inheritedSections,
  sectionDiffs,
  layerTitles,
  onUpsertSection,
  onMaskSection,
  onRemoveSectionKey,
}: SectionsEditorProps) {
  const { l10n } = useLocalization();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState<SectionFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [maskTargetId, setMaskTargetId] = useState('');

  const sectionEntries = Object.entries(draft.sections ?? {});
  const maskableInherited = inheritedSections.filter(
    (sec) => !(draft.sections !== undefined && Object.hasOwn(draft.sections, sec.id)),
  );

  const liveGate =
    form.content.length > 0
      ? validateTier0Eligibility(form.id.trim() || 'section', form.content)
      : { ok: true as const };

  const openNewForm = (): void => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setAdding(true);
  };

  const openEditForm = (secId: string, patch: LayerSectionPatch): void => {
    setAdding(false);
    setEditingId(secId);
    setFormError(null);
    setForm({
      id: secId,
      title: patch.title ?? '',
      order: String(patch.order ?? 500),
      mode: patch.mode ?? 'replace',
      actor: patch.actor ?? '',
      content: patch.content,
    });
  };

  const handleSaveForm = (): void => {
    setFormError(null);
    const cleanId = form.id.trim();
    if (cleanId.length === 0 || form.content.trim().length === 0) {
      return;
    }

    const parsedOrder = Number(form.order.trim());
    const validOrder =
      form.order.trim().length > 0 && Number.isFinite(parsedOrder) ? parsedOrder : undefined;

    let parsedActor: LayerSectionPatch['actor'];
    const trimmedActor = form.actor.trim();
    if (trimmedActor.length > 0) {
      const actorRes = characterIdSchema.safeParse(trimmedActor);
      if (!actorRes.success) {
        setFormError(formatFluentMessage(l10n, 'lanes-editor-invalid-actor-id'));
        return;
      }
      parsedActor = actorRes.data;
    }

    const ok = onUpsertSection(cleanId, {
      ...(validOrder !== undefined ? { order: validOrder } : {}),
      ...(form.title.trim().length > 0 ? { title: form.title.trim() } : {}),
      mode: form.mode,
      content: form.content,
      ...(parsedActor !== undefined ? { actor: parsedActor } : {}),
    });
    if (ok) {
      setAdding(false);
      setEditingId(null);
      setForm(EMPTY_FORM);
    }
  };

  const renderForm = (isNewEntry: boolean) => (
    <div
      data-section-editor-form="true"
      className="space-y-2.5 rounded-lg border border-accent-primary/40 bg-surface-canvas p-3 text-xs"
    >
      <div className="grid gap-2 sm:grid-cols-2">
        <Input
          value={form.id}
          disabled={!isNewEntry}
          onChange={(event) => setForm((prev) => ({ ...prev, id: event.target.value }))}
          placeholder={formatFluentAttribute(l10n, 'lanes-tier0-block-id', 'placeholder')}
          aria-label={formatFluentAttribute(l10n, 'lanes-tier0-block-id', 'aria-label')}
          className="font-mono text-xs"
        />
        <Input
          value={form.title}
          onChange={(event) => setForm((prev) => ({ ...prev, title: event.target.value }))}
          placeholder={formatFluentAttribute(l10n, 'lanes-tier0-block-title', 'placeholder')}
          aria-label={formatFluentAttribute(l10n, 'lanes-tier0-block-title', 'aria-label')}
          className="text-xs"
        />
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        <Input
          type="number"
          value={form.order}
          onChange={(event) => setForm((prev) => ({ ...prev, order: event.target.value }))}
          placeholder={formatFluentAttribute(l10n, 'lanes-editor-order-input', 'placeholder')}
          aria-label={formatFluentAttribute(l10n, 'lanes-editor-order-input', 'aria-label')}
          className="font-mono text-xs"
        />
        <Select
          value={form.mode}
          onValueChange={(next) => {
            if (next === 'replace' || next === 'append' || next === 'prepend') {
              setForm((prev) => ({ ...prev, mode: next }));
            }
          }}
        >
          <SelectTrigger
            aria-label={formatFluentMessage(l10n, 'lanes-section-mode-label')}
            className="h-9 text-xs"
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
        placeholder={formatFluentAttribute(l10n, 'lanes-tier0-block-content', 'placeholder')}
        aria-label={formatFluentAttribute(l10n, 'lanes-tier0-block-content', 'aria-label')}
        rows={4}
      />

      {!liveGate.ok && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-md border border-status-warning/50 bg-status-warning/10 px-2.5 py-1.5 text-[11px] text-status-warning"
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
          disabled={form.id.trim().length === 0 || form.content.trim().length === 0 || !liveGate.ok}
          onClick={handleSaveForm}
        >
          {formatFluentMessage(l10n, 'common-action-save')}
        </Button>
      </div>
    </div>
  );

  return (
    <div data-editor-panel="sections" className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-fg-secondary">
          {formatFluentMessage(l10n, 'lanes-editor-sections-hint')}
        </p>
        <Button variant="secondary" size="sm" onClick={openNewForm}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-tier0-add-block')}</span>
        </Button>
      </div>

      {adding && renderForm(true)}

      {sectionEntries.length === 0 && !adding ? (
        <p className="rounded-lg border border-dashed border-border-strong bg-surface-canvas/50 p-4 text-center text-fg-muted">
          {formatFluentMessage(l10n, 'lanes-editor-sections-empty')}
        </p>
      ) : (
        <ul className="space-y-2">
          {sectionEntries.map(([secId, patch]) => {
            if (patch === null) {
              const removedDiff = sectionDiffs?.[secId];
              return (
                <li
                  key={secId}
                  data-draft-section={secId}
                  data-draft-section-op="cutout"
                  className="space-y-1.5 rounded-lg border border-status-danger/40 bg-status-danger/10 px-3 py-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <Badge variant="danger" className="font-mono">
                        ✕
                      </Badge>
                      <span className="truncate font-mono text-fg-primary line-through">
                        {secId}
                      </span>
                      <span className="text-[11px] text-status-danger">
                        {formatFluentMessage(l10n, 'lanes-editor-cutout-section-badge')}
                      </span>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2"
                      onClick={() => onRemoveSectionKey(secId)}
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

            if (editingId === secId) {
              return <li key={secId}>{renderForm(false)}</li>;
            }

            const mode = patch.mode ?? 'replace';
            const secDiff = sectionDiffs?.[secId];
            return (
              <li
                key={secId}
                data-draft-section={secId}
                data-draft-section-op={mode === 'replace' ? 'opaque' : 'blend'}
                className="space-y-1.5 rounded-lg border border-border-subtle bg-surface-canvas p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="truncate font-mono font-semibold text-fg-primary">
                      {patch.title ?? secId}
                    </span>
                    <Badge variant="muted" className="font-mono text-[10px]">
                      #{patch.order ?? 500}
                    </Badge>
                    <Badge
                      variant={mode === 'replace' ? 'accent' : 'warning'}
                      className="text-[10px]"
                    >
                      {formatFluentMessage(
                        l10n,
                        mode === 'append'
                          ? 'lanes-prov-action-append'
                          : mode === 'prepend'
                            ? 'lanes-prov-action-prepend'
                            : 'lanes-prov-action-replace',
                      )}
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
                      onClick={() => openEditForm(secId, patch)}
                    >
                      <Pencil className="h-3 w-3" aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6"
                      aria-label={formatFluentMessage(l10n, 'common-action-remove')}
                      onClick={() => onRemoveSectionKey(secId)}
                    >
                      <Trash2 className="h-3 w-3 text-status-danger" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
                {patch.title !== undefined && patch.title !== secId && (
                  <div className="font-mono text-[11px] text-fg-muted">{secId}</div>
                )}
                {secDiff !== undefined && secDiff.status === 'modified' && (
                  <SectionInlineDiff
                    diff={secDiff}
                    {...(layerTitles !== undefined ? { layerTitles } : {})}
                  />
                )}
                <p className="line-clamp-4 whitespace-pre-wrap text-fg-secondary">
                  {patch.content}
                </p>
              </li>
            );
          })}
        </ul>
      )}

      {/* Inherited Section Cutout Mask (`null` removal) */}
      <div className="space-y-2 rounded-lg border border-border-subtle bg-surface-canvas/60 p-3">
        <div className="flex items-center gap-1.5 font-medium text-fg-secondary">
          <Ban className="h-3.5 w-3.5 text-status-danger" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-editor-mask-section-heading')}</span>
        </div>

        {maskableInherited.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {maskableInherited.map((sec) => (
              <Button
                key={sec.id}
                variant="outline"
                size="sm"
                className="h-7 px-2 font-mono text-[11px]"
                onClick={() => onMaskSection(sec.id)}
              >
                <span>✕</span>
                <span>{sec.id}</span>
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
              'lanes-editor-mask-section-input',
              'placeholder',
            )}
            aria-label={formatFluentAttribute(
              l10n,
              'lanes-editor-mask-section-input',
              'aria-label',
            )}
            className="h-8 font-mono text-xs"
          />
          <Button
            variant="outline"
            size="sm"
            disabled={maskTargetId.trim().length === 0}
            onClick={() => {
              onMaskSection(maskTargetId.trim());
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
