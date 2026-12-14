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
  readonly onUpdateKind?: (kind: LayerKind) => void;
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
 * Symmetric 3-zone 48px Studio Top Bar:
 * - Left (`flex-1`): Projects & Modules popup trigger + quiet document identity (kind badge, seamless inline title, compact icon actions)
 * - Center (`shrink-0`): True centered view-mode switcher (`Agentic 视图` | `IDE 视图`) with neutral elevated highlight
 * - Right (`flex-1 justify-end`): Compact preview controls + single accent-filled primary CTA (`运行测试`)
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
  const docPropsLabel = formatFluentMessage(l10n, 'lanes-studio-doc-props-btn');
  const compilePreviewLabel = formatFluentMessage(l10n, 'lanes-studio-compile-preview-btn');

  return (
    <header
      data-studio-header-bar="true"
      className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border-subtle bg-surface-panel px-3"
    >
      {/* ① Left Zone: Projects & Modules Popup Trigger + Cohesive Document Identity */}
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {onToggleWorkspaceCatalog !== undefined && (
          <>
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
              <FolderKanban
                className="h-3.5 w-3.5 shrink-0 text-accent-primary"
                aria-hidden="true"
              />
              <span>{formatFluentMessage(l10n, 'lanes-catalog-popup-btn')}</span>
              <ChevronDown
                className={cn(
                  'h-3 w-3 shrink-0 text-fg-muted transition-transform',
                  catalogOpen && 'rotate-180',
                )}
                aria-hidden="true"
              />
            </Button>

            <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-border-subtle" />
          </>
        )}

        {editingLocalLayer && focusedLocalLayer !== undefined ? (
          <div className="flex min-w-0 items-center gap-1">
            <button
              type="button"
              data-studio-breadcrumb-project="true"
              onClick={onSelectProjectRoot}
              className="max-w-[140px] shrink-0 truncate rounded-md px-1.5 py-1 text-xs font-medium text-fg-secondary transition-colors hover:bg-surface-elevated hover:text-fg-primary cursor-pointer"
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
              className="h-7 min-w-[110px] w-40 sm:w-52 rounded-md border border-transparent bg-transparent px-2 text-sm font-semibold text-fg-primary shadow-none transition-colors placeholder:font-normal placeholder:text-fg-muted hover:bg-surface-elevated/70 focus-visible:border-border-strong focus-visible:bg-surface-canvas"
            />
          </div>
        ) : (
          <div className="flex min-w-0 items-center gap-1">
            <button
              type="button"
              data-studio-kind-badge={kind}
              title={docPropsLabel}
              onClick={onToggleDocProps}
              className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-border-subtle/80 bg-surface-canvas/80 px-1.5 text-[11px] font-medium text-fg-secondary transition-colors hover:border-border-strong hover:bg-surface-elevated hover:text-fg-primary cursor-pointer"
            >
              {kind === 'vrecipe' ? (
                <Play className="h-2.5 w-2.5 shrink-0 text-status-success" aria-hidden="true" />
              ) : (
                <Package className="h-2.5 w-2.5 shrink-0 text-accent-primary" aria-hidden="true" />
              )}
              <span>
                {formatFluentMessage(
                  l10n,
                  kind === 'vrecipe'
                    ? 'lanes-studio-kind-short-vrecipe'
                    : 'lanes-studio-kind-short-vlayer',
                )}
              </span>
            </button>

            <Input
              data-studio-inline-title="true"
              value={draft.title}
              onChange={(event) => onUpdateTitle(event.target.value)}
              placeholder={formatFluentAttribute(l10n, 'lanes-editor-title-input', 'placeholder')}
              aria-label={formatFluentAttribute(l10n, 'lanes-editor-title-input', 'aria-label')}
              className="h-7 min-w-[120px] w-44 sm:w-56 rounded-md border border-transparent bg-transparent px-2 text-sm font-semibold text-fg-primary shadow-none transition-colors placeholder:font-normal placeholder:text-fg-muted hover:bg-surface-elevated/70 focus-visible:border-border-strong focus-visible:bg-surface-canvas"
            />
          </div>
        )}

        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn(
              'h-7 shrink-0 gap-1 rounded-md px-1.5 text-xs text-fg-muted hover:bg-surface-elevated hover:text-fg-primary',
              docPropsOpen && 'bg-surface-elevated text-fg-primary',
            )}
            data-toggle-doc-properties="true"
            aria-haspopup="dialog"
            aria-expanded={docPropsOpen}
            aria-label={docPropsLabel}
            title={docPropsLabel}
            onClick={onToggleDocProps}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {tagCount > 0 && (
              <span
                data-doc-props-tag-count={tagCount}
                className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-surface-canvas px-1 font-mono text-[10px] leading-none text-fg-secondary ring-1 ring-inset ring-border-subtle"
              >
                {tagCount}
              </span>
            )}
          </Button>

          {onReferenceInAiChat !== undefined && (
            <AiReferenceButton
              variant="compact"
              mention={activeRootMention}
              onReference={onReferenceInAiChat}
              className="h-7 w-7 rounded-md"
            />
          )}
        </div>
      </div>

      {/* ② Center Zone: True Centered Dual-Mode Studio Switcher (`Agentic 视图` | `IDE 视图`) */}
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
                ? 'bg-surface-elevated text-fg-primary shadow-2xs ring-1 ring-inset ring-border-strong/70'
                : 'text-fg-secondary hover:text-fg-primary',
            )}
          >
            <Sparkles
              className={cn(
                'h-3.5 w-3.5 shrink-0',
                studioViewMode === 'agentic' ? 'text-accent-primary' : 'text-fg-muted',
              )}
              aria-hidden="true"
            />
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
                ? 'bg-surface-elevated text-fg-primary shadow-2xs ring-1 ring-inset ring-border-strong/70'
                : 'text-fg-secondary hover:text-fg-primary',
            )}
          >
            <Code2
              className={cn(
                'h-3.5 w-3.5 shrink-0',
                studioViewMode === 'engineering' ? 'text-accent-primary' : 'text-fg-muted',
              )}
              aria-hidden="true"
            />
            <span>{formatFluentMessage(l10n, 'lanes-studio-view-engineering')}</span>
          </button>
        </fieldset>
      )}

      {/* ③ Right Zone: Compact Preview Controls + #1 Primary CTA (`运行测试`) */}
      <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8 shrink-0 text-fg-muted hover:bg-surface-elevated hover:text-fg-primary"
          data-open-compile-preview="true"
          aria-label={compilePreviewLabel}
          title={compilePreviewLabel}
          onClick={onOpenCompilePreview}
        >
          <FileCode2 className="h-4 w-4 shrink-0" aria-hidden="true" />
        </Button>

        {showFrontendPreview && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 shrink-0 gap-1.5 border-border-subtle bg-surface-canvas px-2.5 text-xs font-medium text-fg-primary shadow-2xs hover:border-border-strong hover:bg-surface-elevated"
            data-open-frontend-preview="true"
            onClick={onOpenFrontendPreview}
          >
            <LayoutPanelTop className="h-3.5 w-3.5 shrink-0 text-fg-secondary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-studio-frontend-preview-btn')}</span>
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
          type="button"
          variant="default"
          size="sm"
          className="h-8 shrink-0 gap-1.5 px-3.5 text-xs font-semibold shadow-sm"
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
