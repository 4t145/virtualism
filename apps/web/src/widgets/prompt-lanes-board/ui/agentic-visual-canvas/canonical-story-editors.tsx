import { useLocalization } from '@fluent/react';
import {
  BUILTIN_CAPABILITY_IDS,
  type CastActorProfile,
  characterIdSchema,
  type FoldedLayerComposition,
  formatFileMention,
  formatWorkspaceAssetUri,
  IMAGE_ASPECT_RATIOS,
  type ImageAspectRatio,
  isPlainObject,
  isTopLevelProject,
  type JsonObject,
  type LayerId,
  type LayerOpeningDef,
  type LayerSectionPatch,
  type LayerSectionSlot,
  type LayerTriggerPatch,
  type MediaAssetSummary,
  type NarrativeSegment,
  type PlayerPersonaDef,
  type PromptLayerDef,
  parseWorkspaceRelPath,
  readCastCapability,
  readImageGenCapability,
  readOpeningsCapability,
  type StateFieldSchema,
  type WorkspaceRelPath,
} from '@virtualism/shared';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Database,
  Eye,
  ImagePlus,
  MessageSquare,
  Pencil,
  Plus,
  SendHorizontal,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  User,
  UserCheck,
  X,
  Zap,
} from 'lucide-react';
import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { ImageGenDialog } from '../../../../entities/image-gen.ts';
import {
  buildImageGenCapabilityConfig,
  setCastPlayerPersonaInConfig,
  upsertCastActorInConfig,
  upsertOpeningInConfig,
} from '../../../../features/rp-capabilities.ts';
import { formatFluentAttribute, formatFluentMessage } from '../../../../shared/i18n.ts';
import { resolveCasAssetUrl } from '../../../../shared/rpc-client.ts';
import {
  Badge,
  Button,
  cn,
  Input,
  SafeMarkdown,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Textarea,
} from '../../../../shared/ui.ts';
import type { LayerAlgebraWorkbenchStore } from '../../model/layer-algebra-store.ts';
import type { WorkspaceFilesStore } from '../../model/workspace-files-store.ts';

async function encodeBrowserFileBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, offset + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

export interface AgenticAiPromptBarProps {
  readonly relPath: WorkspaceRelPath;
  readonly placeholderKey: string;
  readonly onSendAiInstruction: (instruction: string) => void;
}

export function AgenticAiPromptBar({
  relPath,
  placeholderKey,
  onSendAiInstruction,
}: AgenticAiPromptBarProps) {
  const { l10n } = useLocalization();
  const [draft, setDraft] = useState('');

  const handleSubmit = (): void => {
    const trimmed = draft.trim();
    if (trimmed.length === 0) {
      onSendAiInstruction(`${formatFileMention(relPath)} `);
      return;
    }
    onSendAiInstruction(`${formatFileMention(relPath)} ${trimmed}`);
    setDraft('');
  };

  return (
    <div
      data-agentic-ai-prompt-bar={relPath}
      className="flex shrink-0 items-center gap-2 rounded-xl border border-accent-primary/30 bg-accent-primary/5 p-2"
    >
      <Sparkles className="ml-1 h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
      <Input
        data-agentic-ai-prompt-input="true"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSubmit();
          }
        }}
        placeholder={formatFluentAttribute(l10n, placeholderKey, 'placeholder')}
        aria-label={formatFluentAttribute(l10n, placeholderKey, 'aria-label')}
        className="h-8 flex-1 border-border-subtle bg-surface-canvas text-xs"
      />
      <Button
        type="button"
        size="sm"
        data-agentic-ai-prompt-submit="true"
        onClick={handleSubmit}
        className="h-8 shrink-0 gap-1.5 px-3 text-xs"
      >
        <SendHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{formatFluentMessage(l10n, 'lanes-visual-ask-ai-btn')}</span>
      </Button>
    </div>
  );
}

// ── 1. Work Manifest Visual Card (`project.yaml` / `layer.yaml`) ─────────────

export interface VisualManifestEditorProps {
  readonly relPath: WorkspaceRelPath;
  readonly draftLayer: PromptLayerDef;
  readonly folded: FoldedLayerComposition;
  readonly layerTitles: ReadonlyMap<LayerId, string>;
  readonly algebraStore: LayerAlgebraWorkbenchStore;
  readonly onOpenModuleLibrary?: () => void;
  readonly onSendAiInstruction: (instruction: string) => void;
}

function isBlankStoryCardOverview(
  draftLayer: PromptLayerDef,
  folded: FoldedLayerComposition,
): boolean {
  if (!isTopLevelProject(draftLayer)) {
    return false;
  }
  const actorCount = Object.keys(readCastCapability(folded.capabilities).actors).length;
  const openingCount = readOpeningsCapability(folded.capabilities).length;
  return (
    actorCount === 0 &&
    folded.sections.length === 0 &&
    folded.triggers.length === 0 &&
    openingCount === 0 &&
    folded.sandboxUi === undefined &&
    Object.keys(folded.stateContract?.fields ?? {}).length === 0 &&
    Object.keys(folded.scripts).length === 0 &&
    Object.keys(folded.tables).length === 0
  );
}

export function VisualManifestEditor({
  relPath,
  draftLayer,
  folded,
  layerTitles,
  algebraStore,
  onOpenModuleLibrary,
  onSendAiInstruction,
}: VisualManifestEditorProps) {
  const { l10n } = useLocalization();
  const [tagInput, setTagInput] = useState('');

  const showBlankCardCallout = useMemo(
    () => isBlankStoryCardOverview(draftLayer, folded),
    [draftLayer, folded],
  );

  const imageGenCap = useMemo(
    () => readImageGenCapability(folded.capabilities),
    [folded.capabilities],
  );
  const currentTags = draftLayer.tags ?? [];
  const includes = draftLayer.includes ?? [];

  const handleAddTag = (): void => {
    const clean = tagInput.trim().replace(/^#+/, '').trim();
    if (clean.length === 0 || currentTags.includes(clean)) {
      setTagInput('');
      return;
    }
    algebraStore.updateDraftMeta({ tags: [...currentTags, clean] });
    setTagInput('');
  };

  const handleRemoveTag = (tag: string): void => {
    algebraStore.updateDraftMeta({
      tags: currentTags.filter((t) => t !== tag),
    });
  };

  const handleUpdateArtStyle = (nextStylePrompt: string, nextAspect: ImageAspectRatio): void => {
    const existingConfig = draftLayer.capabilities?.[BUILTIN_CAPABILITY_IDS.imageGen];
    const nextConfig = buildImageGenCapabilityConfig(existingConfig, {
      stylePrompt: nextStylePrompt,
      defaultAspectRatio: nextAspect,
    });
    algebraStore.setDraftCapabilityConfig(BUILTIN_CAPABILITY_IDS.imageGen, nextConfig);
  };

  return (
    <div
      data-visual-editor="manifest"
      className="mx-auto flex w-full max-w-3xl flex-col gap-5 py-2"
    >
      {showBlankCardCallout && (
        <aside
          data-agentic-blank-card-callout="true"
          className="flex items-start gap-3 rounded-2xl border border-accent-primary/35 bg-accent-primary/5 p-4 shadow-2xs"
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-primary/15 text-accent-primary">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 space-y-1">
            <h3 className="text-sm font-semibold text-fg-primary">
              {formatFluentMessage(l10n, 'lanes-agentic-blank-card-callout-title')}
            </h3>
            <p className="text-xs leading-relaxed text-fg-secondary">
              {formatFluentMessage(l10n, 'lanes-agentic-blank-card-callout-desc')}
            </p>
          </div>
        </aside>
      )}

      <div className="flex items-center gap-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-primary/15 text-accent-primary">
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
        </div>
        <div>
          <h2 className="text-sm font-semibold text-fg-primary">
            {formatFluentMessage(l10n, 'lanes-semantic-file-manifest')}
          </h2>
          <p className="text-xs text-fg-muted">
            {formatFluentMessage(l10n, 'lanes-visual-manifest-subtitle')}
          </p>
        </div>
      </div>

      <section className="space-y-4 rounded-2xl border border-border-subtle bg-surface-panel p-5 shadow-2xs">
        <div className="space-y-1.5">
          <label
            htmlFor="vt-visual-manifest-title"
            className="block text-xs font-semibold text-fg-primary"
          >
            {formatFluentMessage(l10n, 'lanes-visual-manifest-title-label')}
          </label>
          <Input
            id="vt-visual-manifest-title"
            data-visual-manifest-title="true"
            value={draftLayer.title}
            onChange={(e) => algebraStore.updateDraftMeta({ title: e.target.value })}
            placeholder={formatFluentAttribute(l10n, 'lanes-editor-title-input', 'placeholder')}
            aria-label={formatFluentAttribute(l10n, 'lanes-editor-title-input', 'aria-label')}
            className="text-sm font-medium"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="vt-visual-manifest-summary"
            className="block text-xs font-semibold text-fg-primary"
          >
            {formatFluentMessage(l10n, 'lanes-visual-manifest-summary-label')}
          </label>
          <Textarea
            id="vt-visual-manifest-summary"
            data-visual-manifest-summary="true"
            value={draftLayer.summary ?? ''}
            onChange={(e) => algebraStore.updateDraftMeta({ summary: e.target.value })}
            placeholder={formatFluentAttribute(
              l10n,
              'lanes-visual-manifest-summary-input',
              'placeholder',
            )}
            aria-label={formatFluentAttribute(
              l10n,
              'lanes-visual-manifest-summary-input',
              'aria-label',
            )}
            rows={3}
            className="text-xs leading-relaxed"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="vt-visual-manifest-tag-input"
            className="block text-xs font-semibold text-fg-primary"
          >
            {formatFluentMessage(l10n, 'lanes-visual-manifest-tags-label')}
          </label>
          <div className="flex flex-wrap items-center gap-1.5">
            {currentTags.map((tag) => (
              <Badge key={tag} variant="muted" className="gap-1 px-2 py-0.5 text-xs">
                <span>#{tag}</span>
                <button
                  type="button"
                  aria-label={formatFluentMessage(l10n, 'common-action-close')}
                  onClick={() => handleRemoveTag(tag)}
                  className="rounded hover:text-status-danger cursor-pointer"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </Badge>
            ))}
            <div className="flex items-center gap-1">
              <Input
                id="vt-visual-manifest-tag-input"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddTag();
                  }
                }}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-visual-manifest-tag-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(
                  l10n,
                  'lanes-visual-manifest-tag-input',
                  'aria-label',
                )}
                className="h-7 w-36 text-xs"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={handleAddTag}
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
              </Button>
            </div>
          </div>
        </div>
      </section>

      <section className="space-y-3.5 rounded-2xl border border-border-subtle bg-surface-panel p-5 shadow-2xs">
        <div className="space-y-0.5">
          <h3 className="text-xs font-semibold text-fg-primary">
            {formatFluentMessage(l10n, 'lanes-visual-art-direction-heading')}
          </h3>
          <p className="text-[11px] text-fg-muted">
            {formatFluentMessage(l10n, 'lanes-visual-art-direction-desc')}
          </p>
        </div>

        <Textarea
          data-visual-art-style="true"
          value={imageGenCap.stylePrompt ?? ''}
          onChange={(e) =>
            handleUpdateArtStyle(e.target.value, imageGenCap.defaultAspectRatio ?? '16:9')
          }
          placeholder={formatFluentAttribute(l10n, 'lanes-visual-art-style-input', 'placeholder')}
          aria-label={formatFluentAttribute(l10n, 'lanes-visual-art-style-input', 'aria-label')}
          rows={2}
          className="text-xs leading-relaxed"
        />

        <div className="flex flex-wrap items-center gap-1.5">
          {IMAGE_ASPECT_RATIOS.map((ratio) => {
            const active = (imageGenCap.defaultAspectRatio ?? '16:9') === ratio;
            return (
              <button
                key={ratio}
                type="button"
                onClick={() => handleUpdateArtStyle(imageGenCap.stylePrompt ?? '', ratio)}
                className={cn(
                  'rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                  active
                    ? 'border-accent-primary bg-accent-primary/15 text-fg-primary'
                    : 'border-border-subtle bg-surface-canvas text-fg-secondary hover:text-fg-primary',
                )}
              >
                {ratio}
              </button>
            );
          })}
        </div>
      </section>

      {(includes.length > 0 || onOpenModuleLibrary !== undefined) && (
        <section className="space-y-2.5 rounded-2xl border border-border-subtle bg-surface-panel p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-fg-primary">
              {formatFluentMessage(l10n, 'lanes-visual-includes-heading')}
            </h3>
            {onOpenModuleLibrary !== undefined && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-visual-open-module-library="true"
                onClick={onOpenModuleLibrary}
                className="h-7 gap-1 px-2 text-xs"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-visual-includes-add-btn')}</span>
              </Button>
            )}
          </div>
          {includes.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {includes.map((incId) => (
                <Badge key={incId} variant="muted" className="gap-1 px-2.5 py-1 text-xs">
                  <span>{layerTitles.get(incId) ?? incId}</span>
                  <button
                    type="button"
                    aria-label={formatFluentMessage(l10n, 'common-action-close')}
                    onClick={() => algebraStore.removeBaseLayer(incId)}
                    className="rounded hover:text-status-danger cursor-pointer"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </Badge>
              ))}
            </div>
          ) : (
            <p className="text-xs text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-visual-includes-empty')}
            </p>
          )}
        </section>
      )}

      <AgenticAiPromptBar
        relPath={relPath}
        placeholderKey="lanes-visual-ai-manifest-input"
        onSendAiInstruction={onSendAiInstruction}
      />
    </div>
  );
}

// ── 2. Core Prompt Section Visual Card (`prompts/*.md`) ──────────────────────

export interface VisualPromptSectionEditorProps {
  readonly relPath: WorkspaceRelPath;
  readonly sectionId: string;
  readonly section: LayerSectionPatch;
  readonly algebraStore: LayerAlgebraWorkbenchStore;
  readonly onSendAiInstruction: (instruction: string) => void;
}

const PROMPT_SLOTS: readonly LayerSectionSlot[] = ['preamble', 'body', 'postamble'];

export function VisualPromptSectionEditor({
  relPath,
  sectionId,
  section,
  algebraStore,
  onSendAiInstruction,
}: VisualPromptSectionEditorProps) {
  const { l10n } = useLocalization();
  const [previewMode, setPreviewMode] = useState(false);

  const activeSlot: LayerSectionSlot = section.slot ?? 'body';

  const commitPatch = (patch: Partial<LayerSectionPatch>): void => {
    algebraStore.upsertDraftSection(sectionId, {
      ...section,
      ...patch,
      content: patch.content ?? section.content,
    });
  };

  return (
    <div
      data-visual-editor="prompt-section"
      className="mx-auto flex w-full max-w-3xl flex-col gap-4 py-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-primary/15 text-accent-primary">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-fg-primary">{section.title ?? sectionId}</h2>
            <p className="text-xs text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-visual-prompt-subtitle')}
            </p>
          </div>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setPreviewMode((prev) => !prev)}
          className="h-8 gap-1.5 text-xs"
        >
          {previewMode ? (
            <>
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-edit-dialog-tab-write')}</span>
            </>
          ) : (
            <>
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-edit-dialog-tab-preview')}</span>
            </>
          )}
        </Button>
      </div>

      <section className="space-y-4 rounded-2xl border border-border-subtle bg-surface-panel p-5 shadow-2xs">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="vt-visual-prompt-title"
              className="block text-xs font-semibold text-fg-primary"
            >
              {formatFluentMessage(l10n, 'lanes-edit-dialog-field-title')}
            </label>
            <Input
              id="vt-visual-prompt-title"
              data-visual-prompt-title="true"
              value={section.title ?? ''}
              onChange={(e) => commitPatch({ title: e.target.value })}
              aria-label={formatFluentMessage(l10n, 'lanes-edit-dialog-field-title')}
              className="h-8 text-xs font-medium"
            />
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-fg-primary">
              {formatFluentMessage(l10n, 'lanes-edit-dialog-field-slot')}
            </span>
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-border-subtle bg-surface-canvas p-0.5">
              {PROMPT_SLOTS.map((slot) => (
                <button
                  key={slot}
                  type="button"
                  onClick={() => commitPatch({ slot })}
                  className={cn(
                    'h-7 rounded-md text-xs font-medium transition-colors cursor-pointer',
                    activeSlot === slot
                      ? 'bg-accent-primary text-accent-foreground shadow-2xs'
                      : 'text-fg-secondary hover:text-fg-primary',
                  )}
                >
                  {formatFluentMessage(l10n, `lanes-section-slot-badge-${slot}`)}
                </button>
              ))}
            </div>
          </div>
        </div>

        {previewMode ? (
          <div className="min-h-[260px] rounded-xl border border-border-subtle bg-surface-canvas p-4 text-xs leading-relaxed text-fg-primary">
            {section.content.trim().length > 0 ? (
              <SafeMarkdown content={section.content} />
            ) : (
              <p className="text-fg-muted">
                {formatFluentMessage(l10n, 'lanes-edit-dialog-preview-empty')}
              </p>
            )}
          </div>
        ) : (
          <Textarea
            data-visual-prompt-content="true"
            value={section.content}
            onChange={(e) => commitPatch({ content: e.target.value })}
            aria-label={formatFluentMessage(l10n, 'lanes-visual-prompt-content-aria')}
            rows={14}
            className="min-h-[260px] text-xs leading-relaxed"
          />
        )}
      </section>

      <AgenticAiPromptBar
        relPath={relPath}
        placeholderKey="lanes-visual-ai-prompt-input"
        onSendAiInstruction={onSendAiInstruction}
      />
    </div>
  );
}

// ── 3. World Lore & Trigger Rule Visual Card (`lore/*.md` / `triggers/*.md`) ─

export interface VisualLoreTriggerEditorProps {
  readonly relPath: WorkspaceRelPath;
  readonly triggerId: string;
  readonly trigger: LayerTriggerPatch;
  readonly isRuleTrigger: boolean;
  readonly algebraStore: LayerAlgebraWorkbenchStore;
  readonly onSendAiInstruction: (instruction: string) => void;
}

export function VisualLoreTriggerEditor({
  relPath,
  triggerId,
  trigger,
  isRuleTrigger,
  algebraStore,
  onSendAiInstruction,
}: VisualLoreTriggerEditorProps) {
  const { l10n } = useLocalization();
  const [anchorInput, setAnchorInput] = useState('');

  const anchors = trigger.anchors ?? [];
  const channel = trigger.channel ?? (isRuleTrigger ? 'rule' : 'lore');
  const stickyTurns = trigger.lifecycle?.stickyTurns ?? 0;
  const cooldownTurns = trigger.lifecycle?.cooldownTurns ?? 0;

  const commitTrigger = (patch: Partial<LayerTriggerPatch>): void => {
    algebraStore.upsertDraftTrigger(triggerId, {
      ...trigger,
      ...patch,
    });
  };

  const handleAddAnchor = (): void => {
    const clean = anchorInput.trim();
    if (clean.length === 0 || anchors.includes(clean)) {
      setAnchorInput('');
      return;
    }
    commitTrigger({ anchors: [...anchors, clean] });
    setAnchorInput('');
  };

  const handleRemoveAnchor = (target: string): void => {
    commitTrigger({ anchors: anchors.filter((a) => a !== target) });
  };

  return (
    <div
      data-visual-editor="lore-trigger"
      className="mx-auto flex w-full max-w-3xl flex-col gap-4 py-2"
    >
      <div className="flex items-center gap-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-primary/15 text-accent-primary">
          {channel === 'rule' ? (
            <Zap className="h-4 w-4" aria-hidden="true" />
          ) : (
            <BookOpen className="h-4 w-4" aria-hidden="true" />
          )}
        </div>
        <div>
          <h2 className="text-sm font-semibold text-fg-primary">
            {typeof trigger.cue === 'string' && trigger.cue.trim().length > 0
              ? trigger.cue
              : triggerId}
          </h2>
          <p className="text-xs text-fg-muted">
            {formatFluentMessage(
              l10n,
              channel === 'rule'
                ? 'lanes-visual-trigger-rule-subtitle'
                : 'lanes-visual-lore-subtitle',
            )}
          </p>
        </div>
      </div>

      <section className="space-y-4 rounded-2xl border border-border-subtle bg-surface-panel p-5 shadow-2xs">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="vt-visual-lore-cue"
              className="block text-xs font-semibold text-fg-primary"
            >
              {formatFluentMessage(l10n, 'lanes-edit-dialog-field-cue')}
            </label>
            <Input
              id="vt-visual-lore-cue"
              data-visual-lore-cue="true"
              value={typeof trigger.cue === 'string' ? trigger.cue : ''}
              onChange={(e) =>
                commitTrigger({ cue: e.target.value.length > 0 ? e.target.value : null })
              }
              aria-label={formatFluentMessage(l10n, 'lanes-edit-dialog-field-cue')}
              className="h-8 text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-fg-primary">
              {formatFluentMessage(l10n, 'lanes-edit-dialog-field-channel')}
            </span>
            <div className="grid grid-cols-2 gap-1 rounded-lg border border-border-subtle bg-surface-canvas p-0.5">
              <button
                type="button"
                onClick={() => commitTrigger({ channel: 'lore' })}
                className={cn(
                  'h-7 rounded-md text-xs font-medium transition-colors cursor-pointer',
                  channel === 'lore'
                    ? 'bg-accent-primary text-accent-foreground shadow-2xs'
                    : 'text-fg-secondary hover:text-fg-primary',
                )}
              >
                {formatFluentMessage(l10n, 'lanes-visual-channel-lore')}
              </button>
              <button
                type="button"
                onClick={() => commitTrigger({ channel: 'rule' })}
                className={cn(
                  'h-7 rounded-md text-xs font-medium transition-colors cursor-pointer',
                  channel === 'rule'
                    ? 'bg-accent-primary text-accent-foreground shadow-2xs'
                    : 'text-fg-secondary hover:text-fg-primary',
                )}
              >
                {formatFluentMessage(l10n, 'lanes-visual-channel-rule')}
              </button>
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="vt-visual-lore-anchor-input"
            className="block text-xs font-semibold text-fg-primary"
          >
            {formatFluentMessage(l10n, 'lanes-edit-dialog-field-anchors')}
          </label>
          <div className="flex flex-wrap items-center gap-1.5">
            {anchors.map((kw) => (
              <Badge key={kw} variant="accent" className="gap-1 px-2 py-0.5 text-xs">
                <span>{kw}</span>
                <button
                  type="button"
                  aria-label={formatFluentMessage(l10n, 'common-action-close')}
                  onClick={() => handleRemoveAnchor(kw)}
                  className="rounded hover:text-status-danger cursor-pointer"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </Badge>
            ))}
            <div className="flex items-center gap-1">
              <Input
                id="vt-visual-lore-anchor-input"
                value={anchorInput}
                onChange={(e) => setAnchorInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddAnchor();
                  }
                }}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-visual-anchor-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(l10n, 'lanes-visual-anchor-input', 'aria-label')}
                className="h-7 w-44 text-xs"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={handleAddAnchor}
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
              </Button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <label
              htmlFor="vt-visual-lore-sticky"
              className="block text-xs font-medium text-fg-secondary"
            >
              {formatFluentMessage(l10n, 'lanes-edit-dialog-field-sticky')}
            </label>
            <Input
              id="vt-visual-lore-sticky"
              type="number"
              min={0}
              max={50}
              value={String(stickyTurns)}
              onChange={(e) => {
                const val = Math.max(0, Number.parseInt(e.target.value || '0', 10) || 0);
                commitTrigger({
                  lifecycle: {
                    ...trigger.lifecycle,
                    stickyTurns: val,
                    cooldownTurns,
                  },
                });
              }}
              aria-label={formatFluentMessage(l10n, 'lanes-edit-dialog-field-sticky')}
              className="h-8 text-xs"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="vt-visual-lore-cooldown"
              className="block text-xs font-medium text-fg-secondary"
            >
              {formatFluentMessage(l10n, 'lanes-edit-dialog-field-cooldown')}
            </label>
            <Input
              id="vt-visual-lore-cooldown"
              type="number"
              min={0}
              max={50}
              value={String(cooldownTurns)}
              onChange={(e) => {
                const val = Math.max(0, Number.parseInt(e.target.value || '0', 10) || 0);
                commitTrigger({
                  lifecycle: {
                    ...trigger.lifecycle,
                    stickyTurns,
                    cooldownTurns: val,
                  },
                });
              }}
              aria-label={formatFluentMessage(l10n, 'lanes-edit-dialog-field-cooldown')}
              className="h-8 text-xs"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="vt-visual-lore-content"
            className="block text-xs font-semibold text-fg-primary"
          >
            {formatFluentMessage(l10n, 'lanes-visual-lore-content-label')}
          </label>
          <Textarea
            id="vt-visual-lore-content"
            data-visual-lore-content="true"
            value={trigger.content ?? ''}
            onChange={(e) => commitTrigger({ content: e.target.value })}
            aria-label={formatFluentMessage(l10n, 'lanes-visual-lore-content-label')}
            rows={10}
            className="text-xs leading-relaxed"
          />
        </div>
      </section>

      <AgenticAiPromptBar
        relPath={relPath}
        placeholderKey="lanes-visual-ai-lore-input"
        onSendAiInstruction={onSendAiInstruction}
      />
    </div>
  );
}

// ── 4. Cast Character & Player Persona Visual Cards (`cast/*.yaml`) ──────────

export interface VisualCastActorEditorProps {
  readonly relPath: WorkspaceRelPath;
  readonly actor: CastActorProfile;
  readonly inlinePersonaSection?: LayerSectionPatch;
  readonly draftLayer: PromptLayerDef;
  readonly projectMediaAssets: readonly MediaAssetSummary[];
  readonly algebraStore: LayerAlgebraWorkbenchStore;
  readonly filesStore: WorkspaceFilesStore;
  readonly onOpenSettings: () => void;
  readonly onMediaChanged: () => void;
  readonly onSendAiInstruction: (instruction: string) => void;
}

export function VisualCastActorEditor({
  relPath,
  actor,
  inlinePersonaSection,
  draftLayer,
  projectMediaAssets,
  algebraStore,
  filesStore,
  onOpenSettings,
  onMediaChanged,
  onSendAiInstruction,
}: VisualCastActorEditorProps) {
  const { l10n } = useLocalization();
  const [imageGenOpen, setImageGenOpen] = useState(false);
  const uploadRef = useRef<HTMLInputElement | null>(null);

  const avatarSrc =
    actor.presentation.avatar !== undefined
      ? resolveCasAssetUrl(actor.presentation.avatar)
      : undefined;

  const commitActor = (nextProfile: CastActorProfile): void => {
    const existingCast = draftLayer.capabilities?.[BUILTIN_CAPABILITY_IDS.cast];
    const nextCast = upsertCastActorInConfig(existingCast, nextProfile);
    algebraStore.setDraftCapabilityConfig(BUILTIN_CAPABILITY_IDS.cast, nextCast);
  };

  const handleUploadAvatar = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file === undefined) {
      return;
    }
    const extMatch = /\.(png|jpe?g|webp|gif|svg)$/i.exec(file.name);
    const ext = extMatch?.[1]?.toLowerCase() ?? 'png';
    const portraitRel = parseWorkspaceRelPath(`assets/portraits/${actor.id}.${ext}`);
    const base64 = await encodeBrowserFileBase64(file);
    const ok = await filesStore.uploadBinaryFile(portraitRel, base64, file.type);
    if (ok) {
      const snap = filesStore.getSnapshot();
      const scope = snap.scope ?? 'project';
      const ownerId = snap.ownerId ?? draftLayer.id;
      const nextUri = formatWorkspaceAssetUri(scope, ownerId, portraitRel);
      commitActor({
        ...actor,
        presentation: {
          ...actor.presentation,
          avatar: nextUri,
        },
      });
      onMediaChanged();
    }
  };

  const personaSectionId = `persona:${actor.id}`;
  const personaText = inlinePersonaSection?.content ?? '';

  return (
    <div
      data-visual-editor="cast-actor"
      className="mx-auto flex w-full max-w-3xl flex-col gap-4 py-2"
    >
      <section className="flex flex-col gap-5 rounded-2xl border border-border-subtle bg-surface-panel p-5 shadow-2xs sm:flex-row">
        <div className="flex shrink-0 flex-col items-center gap-2.5 sm:w-44">
          <div className="flex h-40 w-40 items-center justify-center overflow-hidden rounded-2xl border border-border-subtle bg-surface-canvas shadow-xs">
            {avatarSrc !== undefined ? (
              <img src={avatarSrc} alt={actor.name} className="h-full w-full object-cover" />
            ) : (
              <div className="flex flex-col items-center gap-1 text-fg-muted">
                <User className="h-10 w-10 text-accent-primary/60" aria-hidden="true" />
                <span className="text-xs font-semibold">{actor.name.slice(0, 2)}</span>
              </div>
            )}
          </div>

          <div className="flex w-full flex-col gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 w-full gap-1.5 text-xs"
              onClick={() => uploadRef.current?.click()}
            >
              <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-visual-cast-upload-avatar')}</span>
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="h-7 w-full gap-1.5 text-xs"
              onClick={() => setImageGenOpen(true)}
            >
              <Sparkles className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-visual-cast-ai-avatar')}</span>
            </Button>
            <input
              ref={uploadRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
              className="hidden"
              onChange={(e) => {
                void handleUploadAvatar(e);
              }}
            />
          </div>
        </div>

        <div className="min-w-0 flex-1 space-y-3.5">
          <div className="space-y-1.5">
            <label
              htmlFor="vt-visual-cast-name"
              className="block text-xs font-semibold text-fg-primary"
            >
              {formatFluentMessage(l10n, 'lanes-visual-cast-name-label')}
            </label>
            <Input
              id="vt-visual-cast-name"
              data-visual-cast-name="true"
              value={actor.name}
              onChange={(e) =>
                commitActor({
                  ...actor,
                  name: e.target.value,
                })
              }
              aria-label={formatFluentMessage(l10n, 'lanes-visual-cast-name-label')}
              className="h-8 text-sm font-semibold"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="vt-visual-cast-aliases"
              className="block text-xs font-semibold text-fg-primary"
            >
              {formatFluentMessage(l10n, 'lanes-visual-cast-aliases-label')}
            </label>
            <Input
              id="vt-visual-cast-aliases"
              value={(actor.aliases ?? []).join(', ')}
              onChange={(e) => {
                const nextAliases = e.target.value
                  .split(/[,，]/)
                  .map((s) => s.trim())
                  .filter((s) => s.length > 0);
                const { aliases: _prev, ...rest } = actor;
                commitActor(nextAliases.length > 0 ? { ...rest, aliases: nextAliases } : rest);
              }}
              placeholder={formatFluentAttribute(
                l10n,
                'lanes-visual-cast-aliases-input',
                'placeholder',
              )}
              aria-label={formatFluentMessage(l10n, 'lanes-visual-cast-aliases-label')}
              className="h-8 text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="vt-visual-cast-persona"
              className="block text-xs font-semibold text-fg-primary"
            >
              {formatFluentMessage(l10n, 'lanes-visual-cast-persona-label')}
            </label>
            <Textarea
              id="vt-visual-cast-persona"
              data-visual-cast-persona="true"
              value={personaText}
              onChange={(e) =>
                algebraStore.upsertDraftSection(personaSectionId, {
                  title: inlinePersonaSection?.title ?? actor.name,
                  actor: actor.id,
                  content: e.target.value,
                })
              }
              placeholder={formatFluentAttribute(
                l10n,
                'lanes-visual-cast-persona-input',
                'placeholder',
              )}
              aria-label={formatFluentMessage(l10n, 'lanes-visual-cast-persona-label')}
              rows={7}
              className="text-xs leading-relaxed"
            />
          </div>
        </div>
      </section>

      <AgenticAiPromptBar
        relPath={relPath}
        placeholderKey="lanes-visual-ai-cast-input"
        onSendAiInstruction={onSendAiInstruction}
      />

      <ImageGenDialog
        open={imageGenOpen}
        onOpenChange={setImageGenOpen}
        projectId={draftLayer.id}
        availableMediaAssets={projectMediaAssets}
        onOpenSettings={onOpenSettings}
        onMediaSaved={(result) => {
          commitActor({
            ...actor,
            presentation: {
              ...actor.presentation,
              avatar: result.asset.uri,
            },
          });
          onMediaChanged();
        }}
      />
    </div>
  );
}

export interface VisualCastPlayerEditorProps {
  readonly relPath: WorkspaceRelPath;
  readonly persona?: PlayerPersonaDef;
  readonly draftLayer: PromptLayerDef;
  readonly algebraStore: LayerAlgebraWorkbenchStore;
  readonly onSendAiInstruction: (instruction: string) => void;
}

export function VisualCastPlayerEditor({
  relPath,
  persona,
  draftLayer,
  algebraStore,
  onSendAiInstruction,
}: VisualCastPlayerEditorProps) {
  const { l10n } = useLocalization();
  const name = persona?.name ?? '';
  const description = persona?.description ?? '';

  const commitPersona = (nextName: string, nextDesc: string): void => {
    const existingCast = draftLayer.capabilities?.[BUILTIN_CAPABILITY_IDS.cast];
    const cleanName = nextName.trim().length > 0 ? nextName : '玩家';
    const nextConfig = setCastPlayerPersonaInConfig(existingCast, {
      name: cleanName,
      ...(nextDesc.trim().length > 0 ? { description: nextDesc } : {}),
    });
    algebraStore.setDraftCapabilityConfig(BUILTIN_CAPABILITY_IDS.cast, nextConfig);
  };

  return (
    <div
      data-visual-editor="cast-player"
      className="mx-auto flex w-full max-w-3xl flex-col gap-4 py-2"
    >
      <div className="flex items-center gap-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-primary/15 text-accent-primary">
          <UserCheck className="h-4 w-4" aria-hidden="true" />
        </div>
        <div>
          <h2 className="text-sm font-semibold text-fg-primary">
            {formatFluentMessage(l10n, 'lanes-semantic-file-player')}
          </h2>
          <p className="text-xs text-fg-muted">
            {formatFluentMessage(l10n, 'lanes-visual-player-subtitle')}
          </p>
        </div>
      </div>

      <section className="space-y-4 rounded-2xl border border-border-subtle bg-surface-panel p-5 shadow-2xs">
        <div className="space-y-1.5">
          <label
            htmlFor="vt-visual-player-name"
            className="block text-xs font-semibold text-fg-primary"
          >
            {formatFluentMessage(l10n, 'lanes-visual-player-name-label')}
          </label>
          <Input
            id="vt-visual-player-name"
            data-visual-player-name="true"
            value={name}
            onChange={(e) => commitPersona(e.target.value, description)}
            aria-label={formatFluentMessage(l10n, 'lanes-visual-player-name-label')}
            className="h-8 text-xs font-medium"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="vt-visual-player-desc"
            className="block text-xs font-semibold text-fg-primary"
          >
            {formatFluentMessage(l10n, 'lanes-visual-player-desc-label')}
          </label>
          <Textarea
            id="vt-visual-player-desc"
            data-visual-player-desc="true"
            value={description}
            onChange={(e) => commitPersona(name, e.target.value)}
            aria-label={formatFluentMessage(l10n, 'lanes-visual-player-desc-label')}
            rows={6}
            className="text-xs leading-relaxed"
          />
        </div>
      </section>

      <AgenticAiPromptBar
        relPath={relPath}
        placeholderKey="lanes-visual-ai-cast-input"
        onSendAiInstruction={onSendAiInstruction}
      />
    </div>
  );
}

// ── 5. Opening Scene Visual Card (`openings/*.yaml`) ─────────────────────────

export interface VisualOpeningEditorProps {
  readonly relPath: WorkspaceRelPath;
  readonly opening: LayerOpeningDef;
  readonly draftLayer: PromptLayerDef;
  readonly folded: FoldedLayerComposition;
  readonly algebraStore: LayerAlgebraWorkbenchStore;
  readonly onSendAiInstruction: (instruction: string) => void;
}

export function VisualOpeningEditor({
  relPath,
  opening,
  draftLayer,
  folded,
  algebraStore,
  onSendAiInstruction,
}: VisualOpeningEditorProps) {
  const { l10n } = useLocalization();
  const actors = useMemo(
    () => Object.values(readCastCapability(folded.capabilities).actors),
    [folded.capabilities],
  );
  const hasMultiSpeakerSegments =
    opening.segments.length > 1 || opening.segments.some((seg) => seg.kind === 'speech');
  const [segmentedMode, setSegmentedMode] = useState<boolean>(hasMultiSpeakerSegments);
  const [previewProse, setPreviewProse] = useState<boolean>(false);

  useEffect(() => {
    setSegmentedMode(
      opening.segments.length > 1 || opening.segments.some((seg) => seg.kind === 'speech'),
    );
    setPreviewProse(false);
  }, [opening.id, opening.segments.length, opening.segments]);

  const commitOpening = (nextOpening: LayerOpeningDef): void => {
    const existingOpenings = draftLayer.capabilities?.[BUILTIN_CAPABILITY_IDS.openings];
    const nextConfig = upsertOpeningInConfig(existingOpenings, nextOpening);
    algebraStore.setDraftCapabilityConfig(BUILTIN_CAPABILITY_IDS.openings, nextConfig);
  };

  const singleProseValue = useMemo(() => {
    if (opening.segments.length === 0) {
      return '';
    }
    return opening.segments
      .map((seg) => {
        if (seg.kind === 'speech') {
          const speaker = actors.find((a) => a.id === seg.characterId)?.name ?? seg.characterId;
          return `${speaker}：${seg.markdown}`;
        }
        return seg.markdown;
      })
      .join('\n\n');
  }, [opening.segments, actors]);

  const commitSingleProse = (nextMarkdown: string): void => {
    const segId = opening.segments[0]?.id ?? `${opening.id}-0`;
    commitOpening({
      ...opening,
      segments: [
        {
          kind: 'narration',
          id: segId,
          markdown: nextMarkdown,
          closed: true,
        },
      ],
    });
  };

  const updateSegmentAt = (idx: number, nextSeg: NarrativeSegment): void => {
    const nextSegments = opening.segments.map((s, i) => (i === idx ? nextSeg : s));
    commitOpening({ ...opening, segments: nextSegments });
  };

  const moveSegment = (idx: number, dir: -1 | 1): void => {
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= opening.segments.length) {
      return;
    }
    const copy = [...opening.segments];
    const a = copy[idx];
    const b = copy[targetIdx];
    if (a === undefined || b === undefined) {
      return;
    }
    copy[idx] = b;
    copy[targetIdx] = a;
    commitOpening({ ...opening, segments: copy });
  };

  const removeSegment = (idx: number): void => {
    if (opening.segments.length <= 1) {
      return;
    }
    commitOpening({
      ...opening,
      segments: opening.segments.filter((_, i) => i !== idx),
    });
  };

  const addSegment = (kind: 'narration' | 'speech'): void => {
    const nextId = `seg-${opening.segments.length + 1}`;
    const defaultActor = actors[0]?.id;
    const created: NarrativeSegment =
      kind === 'speech' && defaultActor !== undefined
        ? {
            kind: 'speech',
            id: nextId,
            characterId: defaultActor,
            attributes: {},
            markdown: '',
            closed: true,
          }
        : {
            kind: 'narration',
            id: nextId,
            markdown: '',
            closed: true,
          };
    commitOpening({
      ...opening,
      segments: [...opening.segments, created],
    });
  };

  return (
    <div
      data-visual-editor="opening-scene"
      className="mx-auto flex w-full max-w-3xl flex-col gap-4 py-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-primary/15 text-accent-primary">
            <BookOpen className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-fg-primary">{opening.title}</h2>
            <p className="text-xs text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-visual-opening-subtitle')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {!segmentedMode && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPreviewProse((prev) => !prev)}
              className="h-8 gap-1.5 text-xs"
            >
              {previewProse ? (
                <>
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'lanes-edit-dialog-tab-write')}</span>
                </>
              ) : (
                <>
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'lanes-edit-dialog-tab-preview')}</span>
                </>
              )}
            </Button>
          )}

          {segmentedMode ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-visual-opening-switch-prose="true"
              onClick={() => {
                commitSingleProse(singleProseValue);
                setSegmentedMode(false);
              }}
              className="h-8 text-xs text-fg-secondary"
            >
              {formatFluentMessage(l10n, 'lanes-visual-opening-mode-prose-btn')}
            </Button>
          ) : (
            actors.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-visual-opening-switch-segments="true"
                onClick={() => setSegmentedMode(true)}
                className="h-8 text-xs text-fg-secondary"
              >
                {formatFluentMessage(l10n, 'lanes-visual-opening-mode-segments-btn')}
              </Button>
            )
          )}
        </div>
      </div>

      <section className="space-y-4 rounded-2xl border border-border-subtle bg-surface-panel p-5 shadow-2xs">
        <div className="space-y-1.5">
          <label
            htmlFor="vt-visual-opening-title"
            className="block text-xs font-semibold text-fg-primary"
          >
            {formatFluentMessage(l10n, 'lanes-visual-opening-title-label')}
          </label>
          <Input
            id="vt-visual-opening-title"
            data-visual-opening-title="true"
            value={opening.title}
            onChange={(e) => commitOpening({ ...opening, title: e.target.value })}
            aria-label={formatFluentMessage(l10n, 'lanes-visual-opening-title-label')}
            className="h-8 text-sm font-semibold"
          />
        </div>

        {!segmentedMode ? (
          previewProse ? (
            <div className="min-h-[240px] rounded-xl border border-border-subtle bg-surface-canvas p-4 text-xs leading-relaxed text-fg-primary">
              {singleProseValue.trim().length > 0 ? (
                <SafeMarkdown content={singleProseValue} />
              ) : (
                <p className="text-fg-muted">
                  {formatFluentMessage(l10n, 'lanes-edit-dialog-preview-empty')}
                </p>
              )}
            </div>
          ) : (
            <Textarea
              data-visual-opening-prose="true"
              value={singleProseValue}
              onChange={(e) => commitSingleProse(e.target.value)}
              aria-label={formatFluentMessage(l10n, 'lanes-visual-seg-text-aria')}
              rows={12}
              className="min-h-[240px] text-xs leading-relaxed"
            />
          )
        ) : (
          <>
            <div className="space-y-3">
              {opening.segments.map((seg, idx) => (
                <div
                  key={seg.id}
                  className="space-y-2.5 rounded-xl border border-border-subtle bg-surface-canvas p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="inline-flex rounded-lg border border-border-subtle bg-surface-panel p-0.5">
                        <button
                          type="button"
                          onClick={() =>
                            updateSegmentAt(idx, {
                              kind: 'narration',
                              id: seg.id,
                              markdown: seg.markdown,
                              closed: true,
                            })
                          }
                          className={cn(
                            'flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium cursor-pointer',
                            seg.kind === 'narration'
                              ? 'bg-accent-primary text-accent-foreground'
                              : 'text-fg-secondary hover:text-fg-primary',
                          )}
                        >
                          <BookOpen className="h-3 w-3" aria-hidden="true" />
                          <span>{formatFluentMessage(l10n, 'lanes-visual-seg-narration')}</span>
                        </button>
                        <button
                          type="button"
                          disabled={actors.length === 0}
                          onClick={() => {
                            const firstActor = actors[0]?.id;
                            if (firstActor === undefined) return;
                            updateSegmentAt(idx, {
                              kind: 'speech',
                              id: seg.id,
                              characterId: seg.kind === 'speech' ? seg.characterId : firstActor,
                              attributes: seg.kind === 'speech' ? seg.attributes : {},
                              markdown: seg.markdown,
                              closed: true,
                            });
                          }}
                          className={cn(
                            'flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium cursor-pointer disabled:opacity-40',
                            seg.kind === 'speech'
                              ? 'bg-accent-primary text-accent-foreground'
                              : 'text-fg-secondary hover:text-fg-primary',
                          )}
                        >
                          <MessageSquare className="h-3 w-3" aria-hidden="true" />
                          <span>{formatFluentMessage(l10n, 'lanes-visual-seg-speech')}</span>
                        </button>
                      </div>

                      {seg.kind === 'speech' && actors.length > 0 && (
                        <div className="w-36">
                          <Select
                            value={seg.characterId}
                            onValueChange={(nextChar) => {
                              const parsed = characterIdSchema.safeParse(nextChar);
                              if (parsed.success) {
                                updateSegmentAt(idx, {
                                  ...seg,
                                  characterId: parsed.data,
                                });
                              }
                            }}
                          >
                            <SelectTrigger
                              aria-label={formatFluentMessage(
                                l10n,
                                'lanes-visual-seg-speaker-aria',
                              )}
                              className="h-7 text-xs"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {actors.map((a) => (
                                <SelectItem key={a.id} value={a.id}>
                                  {a.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-0.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={idx === 0}
                        aria-label={formatFluentAttribute(l10n, 'lanes-card-move-up', 'aria-label')}
                        onClick={() => moveSegment(idx, -1)}
                        className="h-6 w-6"
                      >
                        <ArrowUp className="h-3 w-3" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={idx === opening.segments.length - 1}
                        aria-label={formatFluentAttribute(
                          l10n,
                          'lanes-card-move-down',
                          'aria-label',
                        )}
                        onClick={() => moveSegment(idx, 1)}
                        className="h-6 w-6"
                      >
                        <ArrowDown className="h-3 w-3" aria-hidden="true" />
                      </Button>
                      {opening.segments.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={formatFluentMessage(l10n, 'common-action-close')}
                          onClick={() => removeSegment(idx)}
                          className="h-6 w-6 text-fg-muted hover:text-status-danger"
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </div>

                  <Textarea
                    value={seg.markdown}
                    onChange={(e) => updateSegmentAt(idx, { ...seg, markdown: e.target.value })}
                    aria-label={formatFluentMessage(l10n, 'lanes-visual-seg-text-aria')}
                    rows={4}
                    className="text-xs leading-relaxed"
                  />
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => addSegment('narration')}
                className="h-7 gap-1 text-xs"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-visual-add-narration-btn')}</span>
              </Button>
              {actors.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => addSegment('speech')}
                  className="h-7 gap-1 text-xs"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'lanes-visual-add-speech-btn')}</span>
                </Button>
              )}
            </div>
          </>
        )}
      </section>

      <AgenticAiPromptBar
        relPath={relPath}
        placeholderKey="lanes-visual-ai-opening-input"
        onSendAiInstruction={onSendAiInstruction}
      />
    </div>
  );
}

// ── 6. Zero-JSON World State Variables Visual Card (`state.yaml`) ────────────

export interface VisualStateContractEditorProps {
  readonly relPath: WorkspaceRelPath;
  readonly draftLayer: PromptLayerDef;
  readonly folded: FoldedLayerComposition;
  readonly algebraStore: LayerAlgebraWorkbenchStore;
  readonly onSendAiInstruction: (instruction: string) => void;
}

type SimpleStateKind = 'integer' | 'number' | 'string' | 'boolean';

export function VisualStateContractEditor({
  relPath,
  draftLayer,
  folded,
  algebraStore,
  onSendAiInstruction,
}: VisualStateContractEditorProps) {
  const { l10n } = useLocalization();
  const [newKey, setNewKey] = useState('');
  const [newKind, setNewKind] = useState<SimpleStateKind>('integer');
  const [newDesc, setNewDesc] = useState('');

  const fields = folded.stateContract?.fields ?? {};
  const fieldEntries = Object.entries(fields);
  const initialState: JsonObject = {
    ...(folded.stateContract?.initialState ?? {}),
    ...(draftLayer.state?.initialStateMerge ?? {}),
  };

  const updateInitialFieldValue = (fieldKey: string, nextVal: string | number | boolean): void => {
    const prevMerge = draftLayer.state?.initialStateMerge ?? {};
    algebraStore.setDraftInitialStateMerge({
      ...prevMerge,
      [fieldKey]: nextVal,
    });
  };

  const handleAddField = (): void => {
    const cleanKey = newKey.trim().replace(/[^A-Za-z0-9_]/g, '_');
    if (cleanKey.length === 0) {
      return;
    }
    const schema: StateFieldSchema = {
      kind: newKind,
      visibility: 'public',
      ...(newDesc.trim().length > 0 ? { description: newDesc.trim() } : {}),
    };
    algebraStore.upsertDraftStateField(cleanKey, schema);
    const defaultVal =
      newKind === 'integer' || newKind === 'number' ? 0 : newKind === 'boolean' ? false : '';
    updateInitialFieldValue(cleanKey, defaultVal);
    setNewKey('');
    setNewDesc('');
  };

  return (
    <div data-visual-editor="state" className="mx-auto flex w-full max-w-3xl flex-col gap-4 py-2">
      <div className="flex items-center gap-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-primary/15 text-accent-primary">
          <Database className="h-4 w-4" aria-hidden="true" />
        </div>
        <div>
          <h2 className="text-sm font-semibold text-fg-primary">
            {formatFluentMessage(l10n, 'lanes-semantic-file-state')}
          </h2>
          <p className="text-xs text-fg-muted">
            {formatFluentMessage(l10n, 'lanes-visual-state-subtitle')}
          </p>
        </div>
      </div>

      <section className="space-y-3 rounded-2xl border border-border-subtle bg-surface-panel p-5 shadow-2xs">
        {fieldEntries.length === 0 ? (
          <p className="py-4 text-center text-xs text-fg-muted">
            {formatFluentMessage(l10n, 'lanes-visual-state-empty')}
          </p>
        ) : (
          <div className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-surface-canvas">
            {fieldEntries.map(([fieldKey, schema]) => {
              const currentInit = initialState[fieldKey];
              const isOwn =
                draftLayer.state?.fieldsPatch !== undefined &&
                Object.hasOwn(draftLayer.state.fieldsPatch, fieldKey);
              return (
                <div
                  key={fieldKey}
                  data-visual-state-row={fieldKey}
                  className="flex flex-col gap-2.5 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-xs text-fg-primary">{fieldKey}</span>
                      <Badge variant="muted" className="text-[10px]">
                        {formatFluentMessage(l10n, `lanes-visual-state-kind-${schema.kind}`)}
                      </Badge>
                    </div>
                    <Input
                      value={schema.description ?? ''}
                      onChange={(e) =>
                        algebraStore.upsertDraftStateField(fieldKey, {
                          ...schema,
                          description: e.target.value,
                        })
                      }
                      placeholder={formatFluentAttribute(
                        l10n,
                        'lanes-visual-state-desc-input',
                        'placeholder',
                      )}
                      aria-label={formatFluentAttribute(
                        l10n,
                        'lanes-visual-state-desc-input',
                        'aria-label',
                      )}
                      className="h-7 border-transparent bg-transparent px-1.5 text-xs text-fg-secondary hover:border-border-subtle focus-visible:border-accent-primary focus-visible:bg-surface-panel"
                    />
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {(schema.kind === 'integer' || schema.kind === 'number') && (
                      <Input
                        type="number"
                        value={typeof currentInit === 'number' ? String(currentInit) : '0'}
                        onChange={(e) => {
                          const parsed = Number(e.target.value);
                          updateInitialFieldValue(
                            fieldKey,
                            Number.isFinite(parsed)
                              ? schema.kind === 'integer'
                                ? Math.trunc(parsed)
                                : parsed
                              : 0,
                          );
                        }}
                        aria-label={fieldKey}
                        className="h-8 w-28 text-xs"
                      />
                    )}

                    {schema.kind === 'string' && (
                      <Input
                        value={typeof currentInit === 'string' ? currentInit : ''}
                        onChange={(e) => updateInitialFieldValue(fieldKey, e.target.value)}
                        aria-label={fieldKey}
                        className="h-8 w-40 text-xs"
                      />
                    )}

                    {schema.kind === 'boolean' && (
                      <Switch
                        checked={currentInit === true}
                        onCheckedChange={(checked) => updateInitialFieldValue(fieldKey, checked)}
                        aria-label={fieldKey}
                      />
                    )}

                    {(schema.kind === 'collection' || schema.kind === 'object') && (
                      <Badge variant="muted" className="text-[11px]">
                        {formatFluentMessage(l10n, 'lanes-visual-state-complex-count', {
                          count: isPlainObject(currentInit) ? Object.keys(currentInit).length : 0,
                        })}
                      </Badge>
                    )}

                    {isOwn && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={formatFluentMessage(l10n, 'common-action-close')}
                        onClick={() => algebraStore.removeDraftStateFieldKey(fieldKey)}
                        className="h-7 w-7 text-fg-muted hover:text-status-danger"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Friendly Zero-Code Add Variable Bar */}
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-border-strong/70 bg-surface-canvas/60 p-3">
          <Input
            data-visual-state-new-key="true"
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
            placeholder={formatFluentAttribute(
              l10n,
              'lanes-visual-state-new-key-input',
              'placeholder',
            )}
            aria-label={formatFluentAttribute(
              l10n,
              'lanes-visual-state-new-key-input',
              'aria-label',
            )}
            className="h-8 w-36 text-xs"
          />
          <div className="w-28">
            <Select
              value={newKind}
              onValueChange={(v) => {
                if (v === 'integer' || v === 'number' || v === 'string' || v === 'boolean') {
                  setNewKind(v);
                }
              }}
            >
              <SelectTrigger
                aria-label={formatFluentMessage(l10n, 'lanes-visual-state-new-kind-aria')}
                className="h-8 text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="integer">
                  {formatFluentMessage(l10n, 'lanes-visual-state-kind-integer')}
                </SelectItem>
                <SelectItem value="number">
                  {formatFluentMessage(l10n, 'lanes-visual-state-kind-number')}
                </SelectItem>
                <SelectItem value="string">
                  {formatFluentMessage(l10n, 'lanes-visual-state-kind-string')}
                </SelectItem>
                <SelectItem value="boolean">
                  {formatFluentMessage(l10n, 'lanes-visual-state-kind-boolean')}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Input
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddField();
              }
            }}
            placeholder={formatFluentAttribute(
              l10n,
              'lanes-visual-state-desc-input',
              'placeholder',
            )}
            aria-label={formatFluentAttribute(l10n, 'lanes-visual-state-desc-input', 'aria-label')}
            className="h-8 min-w-[140px] flex-1 text-xs"
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            data-visual-state-add-btn="true"
            onClick={handleAddField}
            className="h-8 gap-1 px-3 text-xs"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-visual-state-add-btn')}</span>
          </Button>
        </div>
      </section>

      <AgenticAiPromptBar
        relPath={relPath}
        placeholderKey="lanes-visual-ai-state-input"
        onSendAiInstruction={onSendAiInstruction}
      />
    </div>
  );
}
