import { useLocalization } from '@fluent/react';
import { assertNever, type LayerId } from '@virtualism/shared';
import { ChevronDown, ChevronRight, GitCompare, Minus, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, Button, cn } from '../../../shared/ui.ts';
import {
  resolveLayerDisplayTitle,
  type SectionDiffEntry,
  type SectionMetaDiff,
  type TextDiffLine,
  type TriggerDiffEntry,
  type TriggerFieldDiff,
} from '../model/tree-diff.ts';

function sectionMetaFieldLabelId(field: SectionMetaDiff['field']): string {
  switch (field) {
    case 'title':
      return 'lanes-diff-field-title';
    case 'order':
      return 'lanes-diff-field-order';
    case 'actor':
      return 'lanes-diff-field-actor';
    default:
      return assertNever(field);
  }
}

function triggerFieldLabelId(field: TriggerFieldDiff['field']): string {
  switch (field) {
    case 'channel':
      return 'lanes-diff-field-channel';
    case 'order':
      return 'lanes-diff-field-order';
    case 'guard':
      return 'lanes-diff-field-guard';
    case 'anchors':
      return 'lanes-diff-field-anchors';
    case 'cue':
      return 'lanes-diff-field-cue';
    case 'lifecycle':
      return 'lanes-diff-field-lifecycle';
    case 'actor':
      return 'lanes-diff-field-actor';
    default:
      return assertNever(field);
  }
}

function LineDiffBox({ lines }: Readonly<{ lines: readonly TextDiffLine[] }>) {
  if (lines.length === 0) {
    return null;
  }
  return (
    <div
      data-git-line-diff="true"
      className="max-h-56 overflow-y-auto rounded-md border border-border-subtle bg-surface-panel font-mono text-[11px] leading-relaxed"
    >
      {lines.map((line, idx) => (
        <div
          key={`${line.kind}-${idx}`}
          data-diff-line-kind={line.kind}
          className={cn(
            'flex gap-2 px-2.5 py-0.5 whitespace-pre-wrap break-words',
            line.kind === 'removed' && 'bg-status-danger/10 text-status-danger line-through',
            line.kind === 'added' && 'bg-status-success/10 text-status-success',
            line.kind === 'context' && 'text-fg-muted',
          )}
        >
          <span className="w-3 shrink-0 select-none font-bold">
            {line.kind === 'removed' ? '-' : line.kind === 'added' ? '+' : ' '}
          </span>
          <span className="min-w-0 flex-1">{line.text}</span>
        </div>
      ))}
    </div>
  );
}

export interface SectionInlineDiffProps {
  readonly diff: SectionDiffEntry;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly defaultOpen?: boolean;
}

export function SectionInlineDiff({
  diff,
  layerTitles,
  defaultOpen = true,
}: SectionInlineDiffProps) {
  const { l10n } = useLocalization();
  const [open, setOpen] = useState(defaultOpen);

  if (diff.status !== 'modified') {
    return null;
  }

  const prevTitle =
    diff.previousLayerId !== undefined
      ? resolveLayerDisplayTitle(diff.previousLayerId, layerTitles, diff.previousLayerTitle)
      : resolveLayerDisplayTitle(diff.originLayerId, layerTitles, diff.originLayerTitle);
  const winnerTitle = resolveLayerDisplayTitle(
    diff.winningLayerId,
    layerTitles,
    diff.winningLayerTitle,
  );

  return (
    <div
      data-section-inline-diff={diff.id}
      className="space-y-1.5 rounded-md border border-accent-primary/30 bg-surface-panel/70 p-2"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 text-left text-[11px] font-medium text-fg-primary cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5">
          <GitCompare className="h-3 w-3 shrink-0 text-accent-primary" aria-hidden="true" />
          <span>
            {formatFluentMessage(l10n, 'lanes-diff-toggle-text-diff', {
              origin: prevTitle,
              winner: winnerTitle,
            })}
          </span>
        </span>
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
        )}
      </button>

      {open && (
        <div className="space-y-2 pt-0.5">
          {diff.changedMetaFields.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {diff.changedMetaFields.map((meta) => (
                <span
                  key={meta.field}
                  className="inline-flex flex-wrap items-center gap-1 rounded border border-border-subtle bg-surface-canvas px-1.5 py-0.5 text-[10px]"
                >
                  <span className="font-semibold text-fg-secondary">
                    {formatFluentMessage(l10n, sectionMetaFieldLabelId(meta.field))}
                  </span>
                  <span className="font-mono text-status-danger line-through">
                    -{' '}
                    {meta.before !== undefined
                      ? String(meta.before)
                      : formatFluentMessage(l10n, 'lanes-diff-field-empty')}
                  </span>
                  <span className="text-fg-muted" aria-hidden="true">
                    →
                  </span>
                  <span className="font-mono text-status-success">
                    +{' '}
                    {meta.after !== undefined
                      ? String(meta.after)
                      : formatFluentMessage(l10n, 'lanes-diff-field-empty')}
                  </span>
                </span>
              ))}
            </div>
          )}

          {(diff.lastAction === 'append' || diff.lastAction === 'prepend') &&
          diff.addedSnippet !== undefined ? (
            <div className="space-y-1.5">
              {diff.lastAction === 'prepend' && (
                <div className="rounded border border-status-success/40 bg-status-success/10 p-2">
                  <div className="mb-0.5 text-[10px] font-semibold text-status-success">
                    +{' '}
                    {formatFluentMessage(l10n, 'lanes-diff-prepended-from', {
                      layer: winnerTitle,
                    })}
                  </div>
                  <p className="whitespace-pre-wrap font-mono text-[11px] text-status-success">
                    {diff.addedSnippet}
                  </p>
                </div>
              )}

              {diff.previous !== undefined && (
                <div className="rounded border border-border-subtle bg-surface-canvas p-2">
                  <div className="mb-0.5 text-[10px] font-medium text-fg-muted">
                    {formatFluentMessage(l10n, 'lanes-diff-old-from', { layer: prevTitle })}
                  </div>
                  <p className="line-clamp-3 whitespace-pre-wrap text-[11px] text-fg-secondary">
                    {diff.previous.content}
                  </p>
                </div>
              )}

              {diff.lastAction === 'append' && (
                <div className="rounded border border-status-success/40 bg-status-success/10 p-2">
                  <div className="mb-0.5 text-[10px] font-semibold text-status-success">
                    +{' '}
                    {formatFluentMessage(l10n, 'lanes-diff-appended-from', {
                      layer: winnerTitle,
                    })}
                  </div>
                  <p className="whitespace-pre-wrap font-mono text-[11px] text-status-success">
                    {diff.addedSnippet}
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-[10px]">
                <span className="text-status-danger">
                  - {formatFluentMessage(l10n, 'lanes-diff-old-from', { layer: prevTitle })}
                </span>
                <span className="text-fg-muted">→</span>
                <span className="text-status-success">
                  + {formatFluentMessage(l10n, 'lanes-diff-new-from', { layer: winnerTitle })}
                </span>
              </div>
              <LineDiffBox lines={diff.lineDiff} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export interface TriggerInlineDiffProps {
  readonly diff: TriggerDiffEntry;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly defaultOpen?: boolean;
}

export function TriggerInlineDiff({
  diff,
  layerTitles,
  defaultOpen = true,
}: TriggerInlineDiffProps) {
  const { l10n } = useLocalization();
  const [open, setOpen] = useState(defaultOpen);

  if (diff.status !== 'modified' || (diff.fieldDiffs.length === 0 && !diff.contentChanged)) {
    return null;
  }

  const prevTitle =
    diff.previousLayerId !== undefined
      ? resolveLayerDisplayTitle(diff.previousLayerId, layerTitles, diff.previousLayerTitle)
      : resolveLayerDisplayTitle(diff.originLayerId, layerTitles, diff.originLayerTitle);
  const winnerTitle = resolveLayerDisplayTitle(
    diff.winningLayerId,
    layerTitles,
    diff.winningLayerTitle,
  );

  return (
    <div
      data-trigger-inline-diff={diff.id}
      className="space-y-1.5 rounded-md border border-accent-primary/30 bg-surface-panel/70 p-2"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 text-left text-[11px] font-medium text-fg-primary cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5">
          <GitCompare className="h-3 w-3 shrink-0 text-accent-primary" aria-hidden="true" />
          <span>
            {formatFluentMessage(l10n, 'lanes-diff-toggle-text-diff', {
              origin: prevTitle,
              winner: winnerTitle,
            })}
          </span>
        </span>
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
        )}
      </button>

      {open && (
        <div className="space-y-2 pt-0.5">
          {diff.fieldDiffs.length > 0 && (
            <div className="space-y-1">
              {diff.fieldDiffs.map((fieldDiff) => (
                <div
                  key={fieldDiff.field}
                  data-trigger-field-diff={fieldDiff.field}
                  className="flex flex-wrap items-center gap-1.5 rounded border border-border-subtle bg-surface-canvas px-2 py-1 text-[11px]"
                >
                  <span className="font-semibold text-fg-secondary">
                    {formatFluentMessage(l10n, triggerFieldLabelId(fieldDiff.field))}
                  </span>
                  <span className="rounded bg-status-danger/10 px-1.5 py-0.5 font-mono text-[10px] text-status-danger line-through">
                    - {fieldDiff.before ?? formatFluentMessage(l10n, 'lanes-diff-field-empty')}
                  </span>
                  <span className="text-fg-muted" aria-hidden="true">
                    →
                  </span>
                  <span className="rounded bg-status-success/10 px-1.5 py-0.5 font-mono text-[10px] text-status-success">
                    + {fieldDiff.after ?? formatFluentMessage(l10n, 'lanes-diff-field-empty')}
                  </span>
                </div>
              ))}
            </div>
          )}

          {diff.contentChanged && (
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-[10px]">
                <span className="text-status-danger">
                  - {formatFluentMessage(l10n, 'lanes-diff-old-from', { layer: prevTitle })}
                </span>
                <span className="text-fg-muted">→</span>
                <span className="text-status-success">
                  + {formatFluentMessage(l10n, 'lanes-diff-new-from', { layer: winnerTitle })}
                </span>
              </div>
              <LineDiffBox lines={diff.contentLineDiff} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export interface DeletedDiffCardProps {
  readonly kind: 'section' | 'trigger';
  readonly itemId: string;
  readonly itemTitle?: string;
  readonly deletedContent?: string;
  readonly deletedMetaSummary?: string;
  readonly removedByLayerId: LayerId;
  readonly removedByLayerTitle: string;
  readonly previousLayerId?: LayerId;
  readonly previousLayerTitle?: string;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly canRestore?: boolean;
  readonly onRestore?: () => void;
}

export function DeletedDiffCard({
  kind,
  itemId,
  itemTitle,
  deletedContent,
  deletedMetaSummary,
  removedByLayerId,
  removedByLayerTitle,
  previousLayerId,
  previousLayerTitle,
  layerTitles,
  canRestore = false,
  onRestore,
}: DeletedDiffCardProps) {
  const { l10n } = useLocalization();
  const removerTitle = resolveLayerDisplayTitle(removedByLayerId, layerTitles, removedByLayerTitle);
  const originTitle =
    previousLayerId !== undefined
      ? resolveLayerDisplayTitle(previousLayerId, layerTitles, previousLayerTitle)
      : undefined;

  return (
    <div
      data-deleted-diff-card={`${kind}:${itemId}`}
      className="space-y-2 rounded-lg border border-status-danger/45 bg-status-danger/10 p-3 text-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="danger" className="gap-0.5 px-1.5 py-0 font-mono text-[10px]">
              <Minus className="h-2.5 w-2.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-diff-deleted-card-badge')}</span>
            </Badge>
            <span className="truncate font-mono font-semibold text-status-danger line-through">
              {itemTitle ?? itemId}
            </span>
            {itemTitle !== undefined && itemTitle !== itemId && (
              <span className="truncate font-mono text-[11px] text-status-danger/80 line-through">
                {itemId}
              </span>
            )}
          </div>
          <div className="text-[11px] text-status-danger">
            {originTitle !== undefined
              ? formatFluentMessage(l10n, 'lanes-diff-deleted-by', {
                  remover: removerTitle,
                  origin: originTitle,
                })
              : formatFluentMessage(l10n, 'lanes-diff-removed-by-only', {
                  remover: removerTitle,
                })}
          </div>
        </div>

        {canRestore && onRestore !== undefined && (
          <Button
            variant="outline"
            size="sm"
            className="h-7 shrink-0 px-2 text-xs"
            onClick={onRestore}
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-action-restore')}</span>
          </Button>
        )}
      </div>

      {deletedMetaSummary !== undefined && deletedMetaSummary.length > 0 && (
        <div className="font-mono text-[11px] text-status-danger/85 line-through">
          {deletedMetaSummary}
        </div>
      )}

      {deletedContent !== undefined && deletedContent.length > 0 && (
        <div className="rounded border border-status-danger/30 bg-surface-canvas/70 px-2.5 py-1.5 font-mono text-[11px] whitespace-pre-wrap text-status-danger line-through line-clamp-4">
          {deletedContent}
        </div>
      )}
    </div>
  );
}
