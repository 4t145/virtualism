import { useLocalization } from '@fluent/react';
import {
  AUTO_IMAGE_ROUTE_ID,
  assertNever,
  type LayerSectionSlot,
  type StudioMentionCategory,
} from '@virtualism/shared';
import {
  BookOpen,
  Code2,
  Database,
  FileAudio,
  FileText,
  FolderKanban,
  Image as ImageIcon,
  Layers,
  LayoutPanelTop,
  Package,
  Table2,
  Zap,
} from 'lucide-react';
import { useEffect, useRef } from 'react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import { resolveCasAssetUrl } from '../../../shared/rpc-client.ts';
import { Badge, cn } from '../../../shared/ui.ts';
import {
  type AssetMentionCandidate,
  type AssetMentionCandidateActor,
  type AssetMentionCandidateImageModel,
  type AssetMentionCandidateLayer,
  type AssetMentionCandidateMedia,
  type AssetMentionCandidateOpening,
  type AssetMentionCandidateProject,
  type AssetMentionCandidateScript,
  type AssetMentionCandidateSection,
  type AssetMentionCandidateState,
  type AssetMentionCandidateTable,
  type AssetMentionCandidateTrigger,
  type AssetMentionCandidateUi,
  type BuildAssetMentionOptions,
  buildAssetMentionCandidates,
  type MentionLayerCategory,
  type MentionStateValueKind,
  type ParsedMentionQueryPrefix,
  parseMentionQueryPrefix,
  type ResolvedMentionChipMeta,
  resolveMentionChipMeta,
  STUDIO_MENTION_CATEGORY_ORDER,
  type StudioMentionCategorySummary,
  type StudioMentionFilterCategory,
  type StudioMentionWorkspaceContext,
  summarizeMentionCategories,
} from '../model/mention-candidates.ts';

export type { AssetMentionCandidateFile } from '../model/mention-candidates.ts';
export {
  type AssetMentionCandidate,
  type AssetMentionCandidateActor,
  type AssetMentionCandidateImageModel,
  type AssetMentionCandidateLayer,
  type AssetMentionCandidateMedia,
  type AssetMentionCandidateOpening,
  type AssetMentionCandidateProject,
  type AssetMentionCandidateScript,
  type AssetMentionCandidateSection,
  type AssetMentionCandidateState,
  type AssetMentionCandidateTable,
  type AssetMentionCandidateTrigger,
  type AssetMentionCandidateUi,
  type BuildAssetMentionOptions,
  buildAssetMentionCandidates,
  type MentionLayerCategory,
  type MentionStateValueKind,
  type ParsedMentionQueryPrefix,
  parseMentionQueryPrefix,
  type ResolvedMentionChipMeta,
  resolveMentionChipMeta,
  STUDIO_MENTION_CATEGORY_ORDER,
  type StudioMentionCategorySummary,
  type StudioMentionFilterCategory,
  type StudioMentionWorkspaceContext,
  summarizeMentionCategories,
};

function resolveCategoryMessageId(category: StudioMentionCategory): string {
  switch (category) {
    case 'files':
      return 'studio-agent-mention-section-files';
    case 'sections':
      return 'studio-agent-mention-section-sections';
    case 'triggers':
      return 'studio-agent-mention-section-triggers';
    case 'state':
      return 'studio-agent-mention-section-state';
    case 'scripts':
      return 'studio-agent-mention-section-scripts';
    case 'capabilities':
      return 'studio-agent-mention-section-capabilities';
    case 'layers':
      return 'studio-agent-mention-section-layers';
    case 'media':
      return 'studio-agent-mention-section-media';
    case 'image-models':
      return 'studio-agent-mention-section-image-models';
    default:
      return assertNever(category);
  }
}

function resolveSectionSlotMessageId(slot: LayerSectionSlot): string {
  switch (slot) {
    case 'preamble':
      return 'studio-agent-mention-slot-preamble';
    case 'body':
      return 'studio-agent-mention-slot-body';
    case 'postamble':
      return 'studio-agent-mention-slot-postamble';
    default:
      return assertNever(slot);
  }
}

function tryResolveSafeCasUrl(uri: string | undefined): string | undefined {
  if (uri === undefined || (!uri.startsWith('cas://sha256/') && !uri.startsWith('vt-asset://'))) {
    return undefined;
  }
  try {
    return resolveCasAssetUrl(uri);
  } catch {
    return undefined;
  }
}

function joinSubtitles(parts: readonly (string | undefined)[]): string {
  return parts
    .filter((part): part is string => part !== undefined && part.trim().length > 0)
    .join(' · ');
}

export interface AssetMentionPopoverProps {
  readonly candidates: readonly AssetMentionCandidate[];
  readonly categorySummary: StudioMentionCategorySummary;
  readonly selectedCategory: StudioMentionFilterCategory;
  readonly activeIndex: number;
  readonly onSelectCategory: (category: StudioMentionFilterCategory) => void;
  readonly onHoverIndex: (index: number) => void;
  readonly onSelect: (candidate: AssetMentionCandidate) => void;
}

interface IndexedCandidate {
  readonly index: number;
  readonly item: AssetMentionCandidate;
}

export function AssetMentionPopover({
  candidates,
  categorySummary,
  selectedCategory,
  activeIndex,
  onSelectCategory,
  onHoverIndex,
  onSelect,
}: AssetMentionPopoverProps) {
  const { l10n } = useLocalization();
  const listContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = listContainerRef.current;
    if (container === null) {
      return;
    }
    const activeOption = container.querySelector('[role="option"][aria-selected="true"]');
    if (activeOption !== null && typeof activeOption.scrollIntoView === 'function') {
      activeOption.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex, selectedCategory, candidates.length]);

  const groupedByCategory = new Map<StudioMentionCategory, IndexedCandidate[]>();
  candidates.forEach((item, index) => {
    const bucket = groupedByCategory.get(item.category);
    if (bucket !== undefined) {
      bucket.push({ index, item });
    } else {
      groupedByCategory.set(item.category, [{ index, item }]);
    }
  });

  const renderCandidateBody = (item: AssetMentionCandidate) => {
    switch (item.kind) {
      case 'file': {
        return (
          <>
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-surface-canvas text-accent-primary">
              <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-mono font-medium text-fg-primary">
                  {item.relPath}
                </span>
                <Badge variant="muted" className="shrink-0 px-1.5 py-0.5 text-[10px] leading-none">
                  {item.role}
                </Badge>
              </div>
              <div className="truncate font-mono text-[10px] text-fg-muted">
                {`@file:${item.relPath}`}
              </div>
            </div>
          </>
        );
      }

      case 'section': {
        const subtitle = joinSubtitles([item.sourceLayerTitle, item.sectionId]);
        return (
          <>
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-surface-canvas text-accent-primary">
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-medium text-fg-primary">
                  {item.title ?? item.sectionId}
                </span>
                <Badge
                  variant={item.slot === 'body' ? 'muted' : 'accent'}
                  className="shrink-0 px-1.5 py-0.5 text-[10px] leading-none"
                >
                  {formatFluentMessage(l10n, resolveSectionSlotMessageId(item.slot))}
                </Badge>
              </div>
              <div className="truncate font-mono text-[10px] text-fg-muted">{subtitle}</div>
            </div>
          </>
        );
      }

      case 'trigger': {
        const anchorPreview = item.anchors.slice(0, 3).join(', ');
        const subtitle = joinSubtitles([
          anchorPreview.length > 0 ? anchorPreview : (item.cue ?? item.guard),
          item.sourceLayerTitle,
        ]);
        return (
          <>
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-surface-canvas text-accent-primary">
              <Zap className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-mono font-medium text-fg-primary">
                  {item.triggerId}
                </span>
                <Badge
                  variant={item.channel === 'rule' ? 'accent' : 'muted'}
                  className="shrink-0 px-1.5 py-0.5 text-[10px] leading-none"
                >
                  {formatFluentMessage(
                    l10n,
                    item.channel === 'rule'
                      ? 'studio-agent-mention-channel-rule'
                      : 'studio-agent-mention-channel-lore',
                  )}
                </Badge>
              </div>
              {subtitle.length > 0 && (
                <div className="truncate text-[10px] text-fg-muted">{subtitle}</div>
              )}
            </div>
          </>
        );
      }

      case 'state': {
        const subtitle = joinSubtitles([item.description, item.sourceLayerTitle]);
        return (
          <>
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-surface-canvas text-accent-primary">
              <Database className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-mono font-medium text-fg-primary">
                  {item.fieldPath}
                </span>
                <Badge
                  variant="muted"
                  className="shrink-0 px-1.5 py-0.5 font-mono text-[10px] leading-none"
                >
                  {item.valueKind}
                </Badge>
                {item.visibility === 'secret' && (
                  <Badge
                    variant="warning"
                    className="shrink-0 px-1.5 py-0.5 text-[10px] leading-none"
                  >
                    {formatFluentMessage(l10n, 'studio-agent-mention-state-secret')}
                  </Badge>
                )}
              </div>
              {subtitle.length > 0 && (
                <div className="truncate text-[10px] text-fg-muted">{subtitle}</div>
              )}
            </div>
          </>
        );
      }

      case 'table': {
        const entryLabel = formatFluentMessage(l10n, 'studio-agent-mention-table-entries', {
          count: item.entryCount,
        });
        const subtitle = joinSubtitles([entryLabel, item.sourceLayerTitle]);
        return (
          <>
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-surface-canvas text-accent-primary">
              <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-mono font-medium text-fg-primary">
                  {item.tableKey}
                </span>
                <Badge variant="accent" className="shrink-0 px-1.5 py-0.5 text-[10px] leading-none">
                  {formatFluentMessage(l10n, 'studio-agent-mention-kind-table')}
                </Badge>
              </div>
              {subtitle.length > 0 && (
                <div className="truncate text-[10px] text-fg-muted">{subtitle}</div>
              )}
            </div>
          </>
        );
      }

      case 'ui': {
        const primaryTitle = item.surfaceTitle ?? item.layerTitle;
        return (
          <>
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-surface-canvas text-accent-primary">
              <LayoutPanelTop className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-medium text-fg-primary">{primaryTitle}</span>
                <Badge
                  variant={
                    item.mode === 'stage' ? 'accent' : item.mode === 'sidebar' ? 'default' : 'muted'
                  }
                  className="shrink-0 px-1.5 py-0.5 text-[10px] leading-none"
                >
                  {formatFluentMessage(
                    l10n,
                    item.mode === 'stage'
                      ? 'studio-agent-mention-ui-stage'
                      : item.mode === 'sidebar'
                        ? 'studio-agent-mention-ui-sidebar'
                        : 'studio-agent-mention-ui-hud',
                  )}
                </Badge>
              </div>
              <div className="truncate font-mono text-[10px] text-fg-muted">
                {`@ui:${item.layerId}`}
              </div>
            </div>
          </>
        );
      }

      case 'script': {
        const subtitle = joinSubtitles([item.description, item.sourceLayerTitle]);
        return (
          <>
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-surface-canvas text-accent-primary">
              <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-mono font-medium text-fg-primary">
                  {item.scriptId}
                </span>
                <Badge variant="muted" className="shrink-0 px-1.5 py-0.5 text-[10px] leading-none">
                  {formatFluentMessage(l10n, 'studio-agent-mention-kind-script')}
                </Badge>
              </div>
              {subtitle.length > 0 && (
                <div className="truncate text-[10px] text-fg-muted">{subtitle}</div>
              )}
            </div>
          </>
        );
      }

      case 'actor': {
        const avatarUrl = tryResolveSafeCasUrl(item.actor.presentation.avatar);
        const initial = (
          item.actor.name.trim().slice(0, 1) || item.actor.id.slice(0, 1)
        ).toUpperCase();
        const subtitle = joinSubtitles([item.actor.id, item.roleSubtitle]);
        return (
          <>
            {avatarUrl !== undefined ? (
              <img
                src={avatarUrl}
                alt={item.actor.name}
                className="h-6 w-6 shrink-0 rounded-full border border-border-subtle bg-surface-canvas object-cover"
              />
            ) : (
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border-subtle bg-accent-primary/15 text-[11px] font-semibold text-accent-primary">
                {initial}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-medium text-fg-primary">{item.actor.name}</span>
                <Badge variant="accent" className="shrink-0 px-1.5 py-0.5 text-[10px] leading-none">
                  {formatFluentMessage(l10n, 'studio-agent-mention-kind-actor')}
                </Badge>
              </div>
              <div className="truncate font-mono text-[10px] text-fg-muted">{subtitle}</div>
            </div>
          </>
        );
      }

      case 'opening': {
        const subtitle = joinSubtitles([item.opening.id, item.sourceLayerTitle]);
        return (
          <>
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-surface-canvas text-accent-primary">
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-medium text-fg-primary">{item.opening.title}</span>
                <Badge variant="muted" className="shrink-0 px-1.5 py-0.5 text-[10px] leading-none">
                  {formatFluentMessage(l10n, 'studio-agent-mention-kind-opening')}
                </Badge>
              </div>
              <div className="truncate font-mono text-[10px] text-fg-muted">{subtitle}</div>
            </div>
          </>
        );
      }

      case 'project':
        return (
          <>
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-surface-canvas text-accent-primary">
              <FolderKanban className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-medium text-fg-primary">
                  {item.layer.title || item.layer.id}
                </span>
                <Badge variant="accent" className="shrink-0 px-1.5 py-0.5 text-[10px] leading-none">
                  {formatFluentMessage(l10n, 'studio-agent-mention-kind-project')}
                </Badge>
              </div>
              <div className="truncate font-mono text-[10px] text-fg-muted">{item.layer.id}</div>
            </div>
          </>
        );

      case 'layer':
        return (
          <>
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-surface-canvas text-accent-primary">
              {item.layerCategory === 'local' ? (
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Package className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-medium text-fg-primary">
                  {item.layer.title || item.layer.id}
                </span>
                <Badge variant="muted" className="shrink-0 px-1.5 py-0.5 text-[10px] leading-none">
                  {formatFluentMessage(
                    l10n,
                    item.layerCategory === 'local'
                      ? 'studio-agent-mention-kind-local'
                      : 'studio-agent-mention-kind-shared',
                  )}
                </Badge>
              </div>
              <div className="truncate font-mono text-[10px] text-fg-muted">{item.layer.id}</div>
            </div>
          </>
        );

      case 'media': {
        const isImage = item.asset.mimeType.startsWith('image/');
        const imageUrl = isImage ? tryResolveSafeCasUrl(item.asset.uri) : undefined;
        return (
          <>
            {imageUrl !== undefined ? (
              <img
                src={imageUrl}
                alt={item.asset.label}
                className="h-7 w-7 shrink-0 rounded border border-border-subtle bg-surface-canvas object-cover"
              />
            ) : (
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-border-subtle bg-surface-canvas text-accent-primary">
                <FileAudio className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-medium text-fg-primary">{item.asset.label}</span>
                <Badge variant="muted" className="shrink-0 px-1.5 py-0.5 text-[10px] leading-none">
                  {item.asset.mimeType}
                </Badge>
              </div>
              <div className="truncate font-mono text-[10px] text-fg-muted">
                {item.asset.relPath ?? item.asset.sha256.slice(0, 10)}
              </div>
            </div>
          </>
        );
      }

      case 'image-model': {
        const displayLabel =
          item.routeId === AUTO_IMAGE_ROUTE_ID
            ? formatFluentMessage(l10n, 'studio-agent-mention-image-model-auto')
            : item.label;
        return (
          <>
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-surface-canvas text-accent-primary">
              <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-medium text-fg-primary">{displayLabel}</span>
                {item.model !== undefined && item.model.trim().length > 0 && (
                  <Badge
                    variant="muted"
                    className="max-w-[112px] shrink-0 truncate px-1.5 py-0.5 font-mono text-[10px] leading-none"
                  >
                    {item.model}
                  </Badge>
                )}
                <Badge
                  variant={item.ready ? 'success' : 'muted'}
                  className="shrink-0 px-1.5 py-0.5 text-[10px] leading-none"
                >
                  {formatFluentMessage(
                    l10n,
                    item.ready
                      ? 'studio-agent-mention-image-model-ready'
                      : 'studio-agent-mention-image-model-unconfigured',
                  )}
                </Badge>
              </div>
              <div className="truncate font-mono text-[10px] text-fg-muted">
                {`@image-model:${item.routeId}`}
              </div>
            </div>
          </>
        );
      }

      default:
        return assertNever(item);
    }
  };

  const renderOptionButton = ({ index, item }: IndexedCandidate) => {
    const active = index === activeIndex;
    return (
      <button
        key={item.key}
        type="button"
        role="option"
        aria-selected={active}
        data-studio-mention-item={item.key}
        onMouseDown={(event) => {
          event.preventDefault();
        }}
        onMouseEnter={() => onHoverIndex(index)}
        onClick={() => onSelect(item)}
        className={cn(
          'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors cursor-pointer',
          active
            ? 'bg-accent-primary/15 text-fg-primary'
            : 'text-fg-secondary hover:bg-surface-panel hover:text-fg-primary',
        )}
      >
        {renderCandidateBody(item)}
      </button>
    );
  };

  const orderedVisibleSections = STUDIO_MENTION_CATEGORY_ORDER.filter((category) => {
    const items = groupedByCategory.get(category);
    return items !== undefined && items.length > 0;
  });

  return (
    <div
      data-studio-mention-popover="true"
      className="absolute right-0 bottom-full left-0 z-30 mb-1.5 flex max-h-80 flex-col overflow-hidden rounded-xl border border-border-strong bg-surface-elevated shadow-lg"
    >
      {/* Pinned Horizontal Category Filter Pill Bar */}
      {categorySummary.totalCount > 0 && (
        <div
          role="tablist"
          data-studio-mention-categories="true"
          aria-label={formatFluentMessage(l10n, 'studio-agent-mention-categories-aria')}
          className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border-subtle bg-surface-panel/70 px-2 py-1.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={selectedCategory === 'all'}
            data-studio-mention-category-tab="all"
            onMouseDown={(event) => {
              event.preventDefault();
            }}
            onClick={() => onSelectCategory('all')}
            className={cn(
              'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer',
              selectedCategory === 'all'
                ? 'border-accent-primary/60 bg-accent-primary/15 text-accent-primary'
                : 'border-border-subtle bg-surface-canvas text-fg-secondary hover:border-border-strong hover:text-fg-primary',
            )}
          >
            <span>{formatFluentMessage(l10n, 'studio-agent-mention-cat-all')}</span>
            <span className="rounded-full bg-surface-panel px-1 font-mono text-[10px] text-fg-muted">
              {categorySummary.totalCount}
            </span>
          </button>

          {categorySummary.nonEmptyCategories.map((category) => {
            const active = selectedCategory === category;
            return (
              <button
                key={category}
                type="button"
                role="tab"
                aria-selected={active}
                data-studio-mention-category-tab={category}
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() => onSelectCategory(category)}
                className={cn(
                  'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer',
                  active
                    ? 'border-accent-primary/60 bg-accent-primary/15 text-accent-primary'
                    : 'border-border-subtle bg-surface-canvas text-fg-secondary hover:border-border-strong hover:text-fg-primary',
                )}
              >
                <span>{formatFluentMessage(l10n, resolveCategoryMessageId(category))}</span>
                <span className="rounded-full bg-surface-panel px-1 font-mono text-[10px] text-fg-muted">
                  {categorySummary.counts[category]}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Scrollable Categorized Candidate List */}
      <div
        ref={listContainerRef}
        role="listbox"
        aria-label={formatFluentMessage(l10n, 'studio-agent-mention-popover-aria')}
        className="min-h-0 flex-1 overflow-y-auto p-1.5"
      >
        {candidates.length === 0 ? (
          <div
            data-studio-mention-empty="true"
            className="px-2.5 py-4 text-center text-xs text-fg-muted"
          >
            {formatFluentMessage(l10n, 'studio-agent-mention-empty')}
          </div>
        ) : (
          <div className="space-y-2">
            {orderedVisibleSections.map((category) => {
              const items = groupedByCategory.get(category) ?? [];
              return (
                <div key={category} data-studio-mention-section={category}>
                  {selectedCategory === 'all' && (
                    <div className="sticky top-0 z-10 flex items-center justify-between rounded-md bg-surface-elevated/95 px-2 py-1 text-[10px] font-semibold tracking-wide text-fg-muted backdrop-blur-xs">
                      <span>{formatFluentMessage(l10n, resolveCategoryMessageId(category))}</span>
                      <span className="font-mono text-[10px]">{items.length}</span>
                    </div>
                  )}
                  <div className="space-y-0.5">{items.map(renderOptionButton)}</div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Subtle Keyboard Navigation Hint */}
      {categorySummary.totalCount > 0 && (
        <div className="shrink-0 border-t border-border-subtle bg-surface-panel/50 px-2.5 py-1 text-[10px] text-fg-muted">
          {formatFluentMessage(l10n, 'studio-agent-mention-tab-hint')}
        </div>
      )}
    </div>
  );
}
