import { useLocalization } from '@fluent/react';
import type {
  LayerId,
  LayerSectionPatch,
  PromptLayerDef,
  ResolvedLayerSection,
} from '@virtualism/shared';
import { Ban, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../../shared/i18n.ts';
import { Badge, Button, Input } from '../../../../shared/ui.ts';
import { resolveLayerDisplayTitle, type SectionDiffEntry } from '../../model/tree-diff.ts';
import { ExpandablePromptBody } from '../expandable-prompt-body.tsx';
import { SectionInlineDiff } from '../text-diff-block.tsx';
import { SectionEditDialog, type SectionEditInitialValue } from './section-edit-dialog.tsx';

export interface SectionsEditorProps {
  readonly draft: PromptLayerDef;
  readonly inheritedSections: readonly ResolvedLayerSection[];
  readonly sectionDiffs?: Readonly<Record<string, SectionDiffEntry>>;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly allowActorScoping?: boolean;
  readonly onUpsertSection: (sectionId: string, patch: Readonly<LayerSectionPatch>) => boolean;
  readonly onMaskSection: (sectionId: string) => void;
  readonly onRemoveSectionKey: (sectionId: string) => void;
}

export function SectionsEditor({
  draft,
  inheritedSections,
  sectionDiffs,
  layerTitles,
  allowActorScoping = false,
  onUpsertSection,
  onMaskSection,
  onRemoveSectionKey,
}: SectionsEditorProps) {
  const { l10n } = useLocalization();
  const [dialogInitial, setDialogInitial] = useState<SectionEditInitialValue | null>(null);
  const [maskTargetId, setMaskTargetId] = useState('');

  const sectionEntries = Object.entries(draft.sections ?? {});
  const inheritedById = useMemo(() => {
    const map = new Map<string, ResolvedLayerSection>();
    for (const sec of inheritedSections) {
      map.set(sec.id, sec);
    }
    return map;
  }, [inheritedSections]);

  const maskableInherited = inheritedSections.filter(
    (sec) => !(draft.sections !== undefined && Object.hasOwn(draft.sections, sec.id)),
  );

  const openNewDialog = (): void => {
    setDialogInitial({
      id: '',
      isNew: true,
      title: '',
      order: 500,
      mode: 'replace',
      actor: '',
      content: '',
    });
  };

  const openEditDialog = (secId: string, patch: LayerSectionPatch): void => {
    const inherited = inheritedById.get(secId);
    const diff = sectionDiffs?.[secId];
    const baseContent = diff?.previous?.content ?? inherited?.content;
    const baseLabel =
      diff?.previousLayerId !== undefined
        ? resolveLayerDisplayTitle(diff.previousLayerId, layerTitles, diff.previousLayerTitle)
        : undefined;

    setDialogInitial({
      id: secId,
      isNew: false,
      title: patch.title ?? '',
      order: patch.order ?? 500,
      mode: patch.mode ?? 'replace',
      actor: patch.actor ?? '',
      content: patch.content,
      ...(baseContent !== undefined ? { baseContent } : {}),
      ...(baseLabel !== undefined ? { baseLabel } : {}),
    });
  };

  return (
    <div data-editor-panel="sections" className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-fg-secondary">
          {formatFluentMessage(l10n, 'lanes-editor-sections-hint')}
        </p>
        <Button variant="secondary" size="sm" onClick={openNewDialog}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-tier0-add-block')}</span>
        </Button>
      </div>

      <SectionEditDialog
        open={dialogInitial !== null}
        scope="layer"
        initial={dialogInitial}
        allowActorScoping={allowActorScoping}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setDialogInitial(null);
          }
        }}
        onSubmit={onUpsertSection}
      />

      {sectionEntries.length === 0 ? (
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
                    <ExpandablePromptBody
                      content={removedDiff.previous.content}
                      tone="deleted"
                      allowMarkdownToggle={false}
                    />
                  )}
                </li>
              );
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
                      onClick={() => openEditDialog(secId, patch)}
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
                <ExpandablePromptBody content={patch.content} />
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
