import { useLocalization } from '@fluent/react';
import type { LayerOpeningDef } from '@virtualism/shared';
import {
  CopyPlus,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  Package,
  Play,
  Save,
} from 'lucide-react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../shared/ui.ts';
import { resolveLayerKind } from '../model/folder-tags.ts';
import type { ActiveLayerEditorState } from '../model/layer-algebra-store.ts';

export interface StudioHeaderBarProps {
  readonly activeWork: ActiveLayerEditorState;
  readonly totalLayerCount: number;
  readonly estimatedPrefixTokens: number;
  readonly activeToolCount: number;
  readonly saving: boolean;
  readonly launchingSession: boolean;
  readonly availableOpenings: readonly LayerOpeningDef[];
  readonly selectedOpeningId: string;
  readonly onSelectOpeningId: (openingId: string) => void;
  readonly onCreateNewWork: () => void;
  readonly onOpenExistingWork: () => void;
  readonly onOpenCompilePreview: () => void;
  readonly onSaveWork: () => void;
  readonly onSaveWorkAsCopy: () => void;
  readonly onStartSession: () => Promise<void>;
}

export function StudioHeaderBar({
  activeWork,
  totalLayerCount,
  estimatedPrefixTokens,
  activeToolCount,
  saving,
  launchingSession,
  availableOpenings,
  selectedOpeningId,
  onSelectOpeningId,
  onCreateNewWork,
  onOpenExistingWork,
  onOpenCompilePreview,
  onSaveWork,
  onSaveWorkAsCopy,
  onStartSession,
}: StudioHeaderBarProps) {
  const { l10n } = useLocalization();
  const { draft, isNew, isDirty } = activeWork;
  const kind = resolveLayerKind(draft);
  const isRecipe = kind === 'vrecipe';

  const displayTitle =
    draft.title.trim().length > 0
      ? draft.title.trim()
      : formatFluentMessage(l10n, 'lanes-studio-untitled-layer');

  const statusKey = isNew
    ? 'lanes-studio-status-draft'
    : isDirty
      ? 'lanes-studio-unsaved-badge'
      : 'lanes-studio-saved-badge';
  const statusVariant = isNew || isDirty ? 'warning' : 'success';

  const effectiveOpeningId =
    selectedOpeningId.length > 0 && availableOpenings.some((o) => o.id === selectedOpeningId)
      ? selectedOpeningId
      : (availableOpenings[0]?.id ?? '');

  return (
    <section
      data-studio-header-bar="true"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface-panel px-4 py-3 shadow-xs"
    >
      {/* Left: Active Work Identity, Playable/Status Badges & Document Switchers */}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div
          data-studio-doc-title="true"
          className="flex min-w-0 max-w-[280px] items-center gap-1.5 rounded-lg border border-accent-primary/40 bg-accent-primary/10 px-2.5 py-1 text-xs"
        >
          <span className="truncate font-semibold text-fg-primary">
            {formatFluentMessage(l10n, 'lanes-studio-doc-title', { title: displayTitle })}
          </span>
        </div>

        <Badge variant={isRecipe ? 'success' : 'muted'} data-studio-kind={kind} className="gap-1">
          {isRecipe ? (
            <Play className="h-3 w-3" aria-hidden="true" />
          ) : (
            <Package className="h-3 w-3" aria-hidden="true" />
          )}
          <span>
            {formatFluentMessage(
              l10n,
              isRecipe ? 'lanes-studio-badge-vrecipe' : 'lanes-studio-badge-vlayer',
            )}
          </span>
        </Badge>

        {draft.folder !== undefined && (
          <Badge variant="muted" data-studio-folder={draft.folder} className="gap-1 font-mono">
            <Folder className="h-3 w-3 text-accent-primary" aria-hidden="true" />
            <span>{draft.folder}</span>
          </Badge>
        )}

        <Badge
          variant={statusVariant}
          data-studio-doc-status={isNew ? 'draft' : isDirty ? 'dirty' : 'saved'}
        >
          {formatFluentMessage(l10n, statusKey)}
        </Badge>

        <div className="flex items-center gap-1 border-border-subtle pl-1 sm:border-l sm:pl-2">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            data-studio-new-doc="true"
            onClick={onCreateNewWork}
          >
            <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-studio-new-doc-btn')}</span>
          </Button>

          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            data-studio-open-doc="true"
            onClick={onOpenExistingWork}
          >
            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-studio-open-doc-btn')}</span>
          </Button>
        </div>
      </div>

      {/* Right: Telemetry + Compile Preview + Unified Save / Save Copy + Direct Test Play */}
      <div className="flex flex-wrap items-center gap-2">
        <div
          data-studio-telemetry="true"
          className="flex flex-wrap items-center gap-1.5 border-border-subtle pr-1 sm:border-r sm:pr-2.5"
        >
          <Badge variant="muted" className="font-mono" data-telemetry-layers={totalLayerCount}>
            {formatFluentMessage(l10n, 'lanes-studio-telemetry-layers', {
              count: totalLayerCount,
            })}
          </Badge>
          <Badge variant="accent" className="font-mono">
            {formatFluentMessage(l10n, 'lanes-studio-telemetry-tokens', {
              tokens: estimatedPrefixTokens,
            })}
          </Badge>
          <Badge variant={activeToolCount === 0 ? 'success' : 'muted'} className="font-mono">
            {formatFluentMessage(l10n, 'lanes-studio-telemetry-tools', {
              count: activeToolCount,
            })}
          </Badge>
        </div>

        <Button
          variant="outline"
          size="sm"
          data-open-compile-preview="true"
          onClick={onOpenCompilePreview}
        >
          <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-studio-compile-preview-btn')}</span>
        </Button>

        <Button
          variant={isNew || isDirty ? 'secondary' : 'outline'}
          size="sm"
          disabled={saving}
          data-studio-save-btn="true"
          onClick={onSaveWork}
        >
          <Save className="h-3.5 w-3.5" aria-hidden="true" />
          <span>
            {saving
              ? formatFluentMessage(l10n, 'lanes-save-submitting')
              : formatFluentMessage(l10n, 'lanes-studio-save-btn')}
          </span>
        </Button>

        {!isNew && (
          <Button
            variant="outline"
            size="sm"
            disabled={saving}
            data-studio-save-copy-btn="true"
            onClick={onSaveWorkAsCopy}
          >
            <CopyPlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-studio-save-copy-btn')}</span>
          </Button>
        )}

        {availableOpenings.length > 1 && (
          <div className="w-44">
            <Select value={effectiveOpeningId} onValueChange={onSelectOpeningId}>
              <SelectTrigger
                aria-label={formatFluentMessage(l10n, 'lanes-studio-opening-select-aria')}
                className="h-8 text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {availableOpenings.map((opening) => (
                  <SelectItem key={opening.id} value={opening.id}>
                    {opening.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <Button
          variant="default"
          size="sm"
          disabled={launchingSession}
          data-studio-test-play="true"
          onClick={() => {
            void onStartSession();
          }}
        >
          <Play className="h-3.5 w-3.5" aria-hidden="true" />
          <span>
            {launchingSession
              ? formatFluentMessage(l10n, 'lanes-stack-launching')
              : formatFluentMessage(l10n, 'lanes-studio-try-run-btn')}
          </span>
        </Button>
      </div>
    </section>
  );
}
