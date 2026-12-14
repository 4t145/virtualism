import { useLocalization } from '@fluent/react';
import {
  formatLayerMention,
  formatProjectMention,
  isTopLevelProject,
  type LayerKind,
  type LayerOpeningDef,
  type PromptLayerDef,
} from '@virtualism/shared';
import {
  ChevronDown,
  ChevronRight,
  Code2,
  FileCode2,
  FolderKanban,
  LayoutPanelTop,
  Package,
  Play,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  cn,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../shared/ui.ts';
import { resolveLayerKind } from '../model/folder-tags.ts';
import type { ActiveLayerEditorState, StudioStackFocus } from '../model/layer-algebra-store.ts';
import type { StudioViewMode } from '../model/workspace-files-store.ts';
import { AiReferenceButton } from './ai-reference-button.tsx';

export interface StudioHeaderBarProps {
  readonly activeWork: ActiveLayerEditorState;
  readonly focus: StudioStackFocus;
  readonly focusedLocalLayer?: PromptLayerDef;
  readonly catalogOpen?: boolean;
  readonly docPropsOpen: boolean;
  readonly launchingSession: boolean;
  readonly availableOpenings: readonly LayerOpeningDef[];
  readonly selectedOpeningId: string;
  readonly onToggleWorkspaceCatalog?: () => void;
  readonly onToggleDocProps: () => void;
  readonly onSelectProjectRoot: () => void;
  readonly onUpdateTitle: (title: string) => void;
  readonly onUpdateKind: (kind: LayerKind) => void;
  readonly onSelectOpeningId: (openingId: string) => void;
  readonly onOpenCompilePreview: () => void;
  readonly hasSandboxUi?: boolean;
  readonly studioViewMode?: StudioViewMode;
  readonly onChangeStudioViewMode?: (mode: StudioViewMode) => void;
  readonly onOpenFrontendPreview?: () => void;
  readonly onReferenceInAiChat?: (mention: string) => void;
  readonly onStartSession: () => Promise<void>;
}

/**
 * Single sleek 48px IDE top bar: grounded inline breadcrumb & title editor (targeting the active
 * Project root or focused Project-Local Layer), Document Properties trigger, and focused right
 * action hierarchy (Preview companion + #1 Primary CTA Test Play).
 */
export function StudioHeaderBar({
  activeWork,
  focus,
  focusedLocalLayer,
  catalogOpen = false,
  docPropsOpen,
  launchingSession,
  availableOpenings,
  selectedOpeningId,
  onToggleWorkspaceCatalog,
  onToggleDocProps,
  onSelectProjectRoot,
  onUpdateTitle,
  onUpdateKind,
  onSelectOpeningId,
  onOpenCompilePreview,
  hasSandboxUi = false,
  studioViewMode = 'engineering',
  onChangeStudioViewMode,
  onOpenFrontendPreview,
  onReferenceInAiChat,
  onStartSession,
}: StudioHeaderBarProps) {
  const { l10n } = useLocalization();
  const { draft } = activeWork;
  const kind = resolveLayerKind(draft);
  const editingLocalLayer = focus.kind === 'local-layer' && focusedLocalLayer !== undefined;
  const activeTargetLayer =
    editingLocalLayer && focusedLocalLayer !== undefined ? focusedLocalLayer : draft;
  const tagCount = activeTargetLayer.tags?.length ?? 0;

  const projectDisplayTitle =
    draft.title.trim().length > 0
      ? draft.title.trim()
      : formatFluentMessage(l10n, 'lanes-studio-untitled-layer');

  const effectiveOpeningId =
    selectedOpeningId.length > 0 && availableOpenings.some((o) => o.id === selectedOpeningId)
      ? selectedOpeningId
      : (availableOpenings[0]?.id ?? '');
  const effectiveOpeningTitle = availableOpenings.find((o) => o.id === effectiveOpeningId)?.title;
  const showFrontendPreview = hasSandboxUi && onOpenFrontendPreview !== undefined;

  const activeRootMention = isTopLevelProject(draft)
    ? formatProjectMention(draft.id)
    : formatLayerMention(draft.id);

  return (
    <header
      data-studio-header-bar="true"
      className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-surface-panel px-3"
    >
      {/* Left: Workspace Catalog Popup Trigger, Kind switcher or Local Layer breadcrumb, grounded Inline title, Properties button */}
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {onToggleWorkspaceCatalog !== undefined && (
          <Button
            variant={catalogOpen ? 'secondary' : 'outline'}
            size="sm"
            className={cn(
              'h-8 shrink-0 gap-1.5 border-border-subtle bg-surface-canvas px-2.5 text-xs font-medium text-fg-primary shadow-2xs hover:border-border-strong hover:bg-surface-elevated',
              catalogOpen && 'border-border-strong bg-surface-elevated',
            )}
            data-open-workspace-catalog="true"
            aria-haspopup="dialog"
            aria-expanded={catalogOpen}
            aria-label={formatFluentAttribute(l10n, 'lanes-catalog-popup-btn', 'aria-label')}
            title={formatFluentAttribute(l10n, 'lanes-catalog-popup-btn', 'title')}
            onClick={onToggleWorkspaceCatalog}
          >
            <FolderKanban className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-catalog-popup-btn')}</span>
            <ChevronDown
              className={cn(
                'h-3 w-3 shrink-0 text-fg-muted transition-transform',
                catalogOpen && 'rotate-180',
              )}
              aria-hidden="true"
            />
          </Button>
        )}

        {editingLocalLayer && focusedLocalLayer !== undefined ? (
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              data-studio-breadcrumb-project="true"
              onClick={onSelectProjectRoot}
              className="max-w-[160px] shrink-0 truncate rounded px-1.5 py-1 text-xs font-medium text-fg-secondary transition-colors hover:bg-surface-elevated hover:text-fg-primary cursor-pointer"
            >
              {projectDisplayTitle}
            </button>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
            <Badge variant="accent" className="shrink-0 px-1.5 py-0 text-[10px]">
              {formatFluentMessage(l10n, 'lanes-stack-local-badge')}
            </Badge>
            <Input
              data-studio-inline-title="true"
              value={focusedLocalLayer.title}
              onChange={(event) => onUpdateTitle(event.target.value)}
              placeholder={formatFluentAttribute(l10n, 'lanes-editor-title-input', 'placeholder')}
              aria-label={formatFluentAttribute(l10n, 'lanes-editor-title-input', 'aria-label')}
              className="h-8 w-52 sm:w-72 rounded-md border border-border-subtle bg-surface-canvas px-2.5 text-sm font-semibold text-fg-primary shadow-2xs transition-colors placeholder:font-normal placeholder:text-fg-muted hover:border-border-strong focus-visible:border-accent-primary"
            />
          </div>
        ) : (
          <>
            <fieldset
              data-layer-kind-toggle="true"
              aria-label={formatFluentMessage(l10n, 'lanes-editor-kind-label')}
              className="m-0 inline-flex shrink-0 items-center rounded-lg border border-border-subtle bg-surface-canvas p-0.5"
            >
              <button
                type="button"
                data-kind-option="vlayer"
                aria-pressed={kind === 'vlayer'}
                onClick={() => onUpdateKind('vlayer')}
                className={cn(
                  'flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors cursor-pointer',
                  kind === 'vlayer'
                    ? 'bg-accent-primary text-accent-foreground shadow-xs'
                    : 'text-fg-secondary hover:text-fg-primary',
                )}
              >
                <Package className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-studio-kind-short-vlayer')}</span>
              </button>
              <button
                type="button"
                data-kind-option="vrecipe"
                aria-pressed={kind === 'vrecipe'}
                onClick={() => onUpdateKind('vrecipe')}
                className={cn(
                  'flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors cursor-pointer',
                  kind === 'vrecipe'
                    ? 'bg-status-success text-accent-foreground shadow-xs'
                    : 'text-fg-secondary hover:text-fg-primary',
                )}
              >
                <Play className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-studio-kind-short-vrecipe')}</span>
              </button>
            </fieldset>

            <Input
              data-studio-inline-title="true"
              value={draft.title}
              onChange={(event) => onUpdateTitle(event.target.value)}
              placeholder={formatFluentAttribute(l10n, 'lanes-editor-title-input', 'placeholder')}
              aria-label={formatFluentAttribute(l10n, 'lanes-editor-title-input', 'aria-label')}
              className="h-8 w-52 sm:w-72 rounded-md border border-border-subtle bg-surface-canvas px-2.5 text-sm font-semibold text-fg-primary shadow-2xs transition-colors placeholder:font-normal placeholder:text-fg-muted hover:border-border-strong focus-visible:border-accent-primary"
            />
          </>
        )}

        <Button
          variant={docPropsOpen ? 'secondary' : 'outline'}
          size="sm"
          className={cn(
            'h-8 shrink-0 gap-1.5 border-border-subtle bg-surface-canvas px-2.5 text-xs font-medium text-fg-secondary shadow-2xs hover:border-border-strong hover:bg-surface-elevated hover:text-fg-primary',
            docPropsOpen && 'border-border-strong bg-surface-elevated text-fg-primary',
          )}
          data-toggle-doc-properties="true"
          aria-haspopup="dialog"
          aria-expanded={docPropsOpen}
          onClick={onToggleDocProps}
        >
          <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-studio-doc-props-btn')}</span>
          {tagCount > 0 && (
            <span
              data-doc-props-tag-count={tagCount}
              className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-surface-elevated px-1 font-mono text-[10px] leading-none text-fg-muted ring-1 ring-inset ring-border-subtle"
            >
              {tagCount}
            </span>
          )}
        </Button>

        {onReferenceInAiChat !== undefined && (
          <AiReferenceButton
            variant="labeled"
            mention={activeRootMention}
            onReference={onReferenceInAiChat}
            className="h-8 px-2.5 shadow-2xs"
          />
        )}
      </div>

      {/* Center: Top-Level Dual-Mode Studio Switcher (Agentic View vs Engineering IDE) */}
      {onChangeStudioViewMode !== undefined && (
        <fieldset
          data-studio-view-mode-toggle="true"
          aria-label={formatFluentMessage(l10n, 'lanes-studio-view-mode-aria')}
          className="m-0 inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-border-subtle bg-surface-canvas p-0.5 shadow-2xs"
        >
          <button
            type="button"
            data-studio-view-mode="agentic"
            aria-pressed={studioViewMode === 'agentic'}
            onClick={() => onChangeStudioViewMode('agentic')}
            className={cn(
              'flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors cursor-pointer',
              studioViewMode === 'agentic'
                ? 'bg-accent-primary text-accent-foreground shadow-xs'
                : 'text-fg-secondary hover:text-fg-primary',
            )}
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-studio-view-agentic')}</span>
          </button>

          <button
            type="button"
            data-studio-view-mode="engineering"
            aria-pressed={studioViewMode === 'engineering'}
            onClick={() => onChangeStudioViewMode('engineering')}
            className={cn(
              'flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors cursor-pointer',
              studioViewMode === 'engineering'
                ? 'bg-accent-primary text-accent-foreground shadow-xs'
                : 'text-fg-secondary hover:text-fg-primary',
            )}
          >
            <Code2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-studio-view-engineering')}</span>
          </button>
        </fieldset>
      )}

      {/* Right: Focused 2-Button Hierarchy (Preview Companion + #1 Primary CTA Test Play) */}
      <div className="flex shrink-0 items-center gap-1.5">
        {showFrontendPreview ? (
          <>
            <Button
              variant="ghost"
              size="sm"
              className="h-8 shrink-0 gap-1 px-2 text-xs text-fg-muted hover:bg-surface-elevated/60 hover:text-fg-primary"
              data-open-compile-preview="true"
              onClick={onOpenCompilePreview}
            >
              <FileCode2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-studio-compile-preview-btn')}</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              className="h-8 shrink-0 gap-1.5 border-border-strong/75 bg-surface-canvas px-3 text-xs font-medium text-fg-primary shadow-2xs hover:bg-surface-elevated"
              data-open-frontend-preview="true"
              onClick={onOpenFrontendPreview}
            >
              <LayoutPanelTop
                className="h-3.5 w-3.5 shrink-0 text-fg-secondary"
                aria-hidden="true"
              />
              <span>{formatFluentMessage(l10n, 'lanes-studio-frontend-preview-btn')}</span>
            </Button>
          </>
        ) : (
          <Button
            variant="outline"
            size="sm"
            className="h-8 shrink-0 gap-1.5 border-border-strong/75 bg-surface-canvas px-3 text-xs font-medium text-fg-primary shadow-2xs hover:bg-surface-elevated"
            data-open-compile-preview="true"
            onClick={onOpenCompilePreview}
          >
            <FileCode2 className="h-3.5 w-3.5 shrink-0 text-fg-secondary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-studio-compile-preview-btn')}</span>
          </Button>
        )}

        {availableOpenings.length > 1 && (
          <div className="min-w-0 w-40 max-w-[180px]">
            <Select value={effectiveOpeningId} onValueChange={onSelectOpeningId}>
              <SelectTrigger
                data-studio-opening-select="true"
                aria-label={formatFluentMessage(l10n, 'lanes-studio-opening-select-aria')}
                {...(effectiveOpeningTitle !== undefined ? { title: effectiveOpeningTitle } : {})}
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
          className="h-8 shrink-0 gap-1.5 px-4 text-xs font-semibold shadow-sm"
          disabled={launchingSession}
          data-studio-test-play="true"
          onClick={() => {
            void onStartSession();
          }}
        >
          <Play className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            {launchingSession
              ? formatFluentMessage(l10n, 'lanes-stack-launching')
              : formatFluentMessage(l10n, 'lanes-studio-try-run-btn')}
          </span>
        </Button>
      </div>
    </header>
  );
}
