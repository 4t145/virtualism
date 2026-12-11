import { useLocalization } from '@fluent/react';
import {
  formatCasMention,
  formatLayerMention,
  isTopLevelProject,
  type MediaAssetSummary,
  type PromptLayerDef,
} from '@virtualism/shared';
import { FileAudio, FolderKanban, Layers, Package } from 'lucide-react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import { resolveCasAssetUrl } from '../../../shared/rpc-client.ts';
import { Badge, cn } from '../../../shared/ui.ts';

export type MentionLayerCategory = 'project' | 'local' | 'shared';

export interface AssetMentionCandidateLayer {
  readonly kind: 'layer';
  readonly key: string;
  readonly layer: PromptLayerDef;
  readonly category: MentionLayerCategory;
  readonly insertText: string;
}

export interface AssetMentionCandidateMedia {
  readonly kind: 'media';
  readonly key: string;
  readonly asset: MediaAssetSummary;
  readonly insertText: string;
}

export type AssetMentionCandidate = AssetMentionCandidateLayer | AssetMentionCandidateMedia;

function classifyMentionLayer(layer: Readonly<PromptLayerDef>): MentionLayerCategory {
  if (isTopLevelProject(layer)) {
    return 'project';
  }
  if (layer.ownerProjectId !== undefined) {
    return 'local';
  }
  return 'shared';
}

function matchesLayerQuery(layer: Readonly<PromptLayerDef>, rawQuery: string): boolean {
  const normalized = rawQuery.trim().toLowerCase();
  if (normalized.length === 0) {
    return true;
  }
  if (normalized.startsWith('cas:')) {
    return false;
  }
  const needle = normalized.startsWith('layer:') ? normalized.slice('layer:'.length) : normalized;
  if (needle.length === 0) {
    return true;
  }
  return (
    layer.id.toLowerCase().includes(needle) ||
    layer.title.toLowerCase().includes(needle) ||
    (layer.summary?.toLowerCase().includes(needle) ?? false) ||
    (layer.folder?.toLowerCase().includes(needle) ?? false) ||
    (layer.tags?.some((tag) => tag.toLowerCase().includes(needle)) ?? false)
  );
}

function matchesMediaQuery(asset: Readonly<MediaAssetSummary>, rawQuery: string): boolean {
  const normalized = rawQuery.trim().toLowerCase();
  if (normalized.length === 0) {
    return true;
  }
  if (normalized.startsWith('layer:')) {
    return false;
  }
  const needle = normalized.startsWith('cas:') ? normalized.slice('cas:'.length) : normalized;
  if (needle.length === 0) {
    return true;
  }
  return (
    asset.label.toLowerCase().includes(needle) ||
    asset.sha256.toLowerCase().includes(needle) ||
    asset.mimeType.toLowerCase().includes(needle) ||
    asset.tags.some((tag) => tag.toLowerCase().includes(needle))
  );
}

/**
 * Pure deterministic candidate builder shared by `AssetMentionPopover` rendering
 * and `StudioAgentPane` keyboard navigation (`ArrowDown` / `ArrowUp` / `Enter`).
 */
export function buildAssetMentionCandidates(
  catalog: readonly PromptLayerDef[],
  mediaAssets: readonly MediaAssetSummary[],
  query: string,
): readonly AssetMentionCandidate[] {
  const layerCandidates: AssetMentionCandidateLayer[] = catalog
    .filter((layer) => matchesLayerQuery(layer, query))
    .map((layer) => ({
      kind: 'layer',
      key: `layer:${layer.id}`,
      layer,
      category: classifyMentionLayer(layer),
      insertText: `${formatLayerMention(layer.id)} `,
    }));

  const mediaCandidates: AssetMentionCandidateMedia[] = mediaAssets
    .filter((asset) => matchesMediaQuery(asset, query))
    .map((asset) => ({
      kind: 'media',
      key: `cas:${asset.sha256}`,
      asset,
      insertText: `${formatCasMention(asset.sha256)} `,
    }));

  return [...layerCandidates, ...mediaCandidates];
}

export interface AssetMentionPopoverProps {
  readonly candidates: readonly AssetMentionCandidate[];
  readonly activeIndex: number;
  readonly onHoverIndex: (index: number) => void;
  readonly onSelect: (candidate: AssetMentionCandidate) => void;
}

export function AssetMentionPopover({
  candidates,
  activeIndex,
  onHoverIndex,
  onSelect,
}: AssetMentionPopoverProps) {
  const { l10n } = useLocalization();

  const indexedLayerItems: Array<{
    readonly index: number;
    readonly item: AssetMentionCandidateLayer;
  }> = [];
  const indexedMediaItems: Array<{
    readonly index: number;
    readonly item: AssetMentionCandidateMedia;
  }> = [];

  candidates.forEach((candidate, index) => {
    if (candidate.kind === 'layer') {
      indexedLayerItems.push({ index, item: candidate });
    } else {
      indexedMediaItems.push({ index, item: candidate });
    }
  });

  const renderCategoryBadge = (category: MentionLayerCategory): string => {
    switch (category) {
      case 'project':
        return formatFluentMessage(l10n, 'studio-agent-mention-kind-project');
      case 'local':
        return formatFluentMessage(l10n, 'studio-agent-mention-kind-local');
      case 'shared':
        return formatFluentMessage(l10n, 'studio-agent-mention-kind-shared');
    }
  };

  return (
    <div
      role="listbox"
      data-studio-mention-popover="true"
      aria-label={formatFluentMessage(l10n, 'studio-agent-mention-popover-aria')}
      className="absolute right-0 bottom-full left-0 z-30 mb-1.5 max-h-72 overflow-y-auto rounded-xl border border-border-strong bg-surface-elevated p-1.5 shadow-lg"
    >
      {candidates.length === 0 ? (
        <div
          data-studio-mention-empty="true"
          className="px-2.5 py-3 text-center text-xs text-fg-muted"
        >
          {formatFluentMessage(l10n, 'studio-agent-mention-empty')}
        </div>
      ) : (
        <div className="space-y-1.5">
          {indexedLayerItems.length > 0 && (
            <div data-studio-mention-section="layers">
              <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-fg-muted">
                {formatFluentMessage(l10n, 'studio-agent-mention-section-layers')}
              </div>
              <div className="space-y-0.5">
                {indexedLayerItems.map(({ index, item }) => {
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
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-surface-canvas text-accent-primary">
                        {item.category === 'project' ? (
                          <FolderKanban className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : item.category === 'local' ? (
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
                          <Badge
                            variant={item.category === 'project' ? 'accent' : 'muted'}
                            className="shrink-0 px-1.5 py-0 text-[10px]"
                          >
                            {renderCategoryBadge(item.category)}
                          </Badge>
                        </div>
                        <div className="truncate font-mono text-[10px] text-fg-muted">
                          {item.layer.id}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {indexedMediaItems.length > 0 && (
            <div data-studio-mention-section="media">
              <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-fg-muted">
                {formatFluentMessage(l10n, 'studio-agent-mention-section-media')}
              </div>
              <div className="space-y-0.5">
                {indexedMediaItems.map(({ index, item }) => {
                  const active = index === activeIndex;
                  const isImage = item.asset.mimeType.startsWith('image/');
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
                      {isImage ? (
                        <img
                          src={resolveCasAssetUrl(item.asset.uri)}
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
                          <span className="truncate font-medium text-fg-primary">
                            {item.asset.label}
                          </span>
                          <Badge variant="muted" className="shrink-0 px-1.5 py-0 text-[10px]">
                            {item.asset.mimeType}
                          </Badge>
                        </div>
                        <div className="truncate font-mono text-[10px] text-fg-muted">
                          {item.asset.sha256.slice(0, 10)}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
