import { useLocalization } from '@fluent/react';
import { type CasAssetUri, IMAGE_ASPECT_RATIOS, type ImageAspectRatio } from '@virtualism/shared';
import { AlertTriangle, Pencil, RefreshCw, Sparkles, X } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { resolveCasAssetUrl } from '../../../shared/rpc-client.ts';
import type {
  RegenerateStoryImageInput,
  StoryGeneratedImageEntry,
} from '../../../shared/story-ui.ts';
import { Badge, Button, cn, Input, SafeMarkdown, Textarea } from '../../../shared/ui.ts';
import { splitMarkdownWithCasImages } from '../model/story-images.ts';

export interface StoryGeneratedImageCardProps {
  readonly uri: CasAssetUri;
  readonly alt?: string;
  readonly turn: number;
  readonly entry?: Readonly<StoryGeneratedImageEntry>;
  readonly onRegenerateImage: (
    input: Readonly<RegenerateStoryImageInput>,
  ) => Promise<StoryGeneratedImageEntry | undefined>;
}

function aspectRatioFtlKey(ratio: ImageAspectRatio): string {
  switch (ratio) {
    case '1:1':
      return 'chat-thread-image-aspect-1-1';
    case '3:4':
      return 'chat-thread-image-aspect-3-4';
    case '4:3':
      return 'chat-thread-image-aspect-4-3';
    case '16:9':
      return 'chat-thread-image-aspect-16-9';
    case '9:16':
      return 'chat-thread-image-aspect-9-16';
  }
}

/**
 * Renders a generated story CAS image (`cas://sha256/...`) inside a crisp figure card with
 * directly attached 1-click same-prompt regeneration and inline prompt/negative/aspect-ratio
 * editing controls.
 */
export function StoryGeneratedImageCard({
  uri,
  alt,
  turn,
  entry,
  onRegenerateImage,
}: StoryGeneratedImageCardProps) {
  const { l10n } = useLocalization();
  const promptFieldId = useId();
  const negativeFieldId = useId();
  const [regenerating, setRegenerating] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftPrompt, setDraftPrompt] = useState(entry?.prompt ?? '');
  const [draftNegativePrompt, setDraftNegativePrompt] = useState(entry?.negativePrompt ?? '');
  const [draftAspectRatio, setDraftAspectRatio] = useState<ImageAspectRatio>(
    entry?.aspectRatio ?? '16:9',
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const knownPrompt = entry?.prompt.trim() ?? '';
  const hasKnownPrompt = knownPrompt.length > 0;
  const resolvedCaption =
    alt !== undefined && alt.trim().length > 0
      ? alt.trim()
      : entry?.label !== undefined && entry.label.trim().length > 0
        ? entry.label.trim()
        : formatFluentMessage(l10n, 'chat-thread-image-default-alt');
  const resolvedLabel =
    entry?.label !== undefined && entry.label.trim().length > 0
      ? entry.label.trim()
      : alt !== undefined && alt.trim().length > 0
        ? alt.trim()
        : undefined;
  const imageSrc = resolveCasAssetUrl(uri);

  const runRegenerate = async (input: Readonly<RegenerateStoryImageInput>): Promise<void> => {
    setRegenerating(true);
    setErrorMessage(null);
    try {
      await onRegenerateImage(input);
      setEditing(false);
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err);
      setErrorMessage(
        detail.trim().length > 0
          ? detail.trim()
          : formatFluentMessage(l10n, 'chat-thread-image-regen-error-unknown'),
      );
    } finally {
      setRegenerating(false);
    }
  };

  const handleSamePromptRegen = (): void => {
    if (regenerating || !hasKnownPrompt) {
      return;
    }
    void runRegenerate({
      targetUri: uri,
      turn,
      prompt: knownPrompt,
      ...(entry?.negativePrompt !== undefined && entry.negativePrompt.trim().length > 0
        ? { negativePrompt: entry.negativePrompt.trim() }
        : {}),
      ...(entry?.aspectRatio !== undefined ? { aspectRatio: entry.aspectRatio } : {}),
      ...(resolvedLabel !== undefined ? { label: resolvedLabel } : {}),
    });
  };

  const handleToggleEditor = (): void => {
    if (editing) {
      setEditing(false);
      setErrorMessage(null);
      return;
    }
    setDraftPrompt(entry?.prompt ?? '');
    setDraftNegativePrompt(entry?.negativePrompt ?? '');
    setDraftAspectRatio(entry?.aspectRatio ?? '16:9');
    setErrorMessage(null);
    setEditing(true);
  };

  const handleConfirmEditedRegen = (): void => {
    const trimmedPrompt = draftPrompt.trim();
    if (regenerating || trimmedPrompt.length === 0) {
      return;
    }
    const trimmedNegative = draftNegativePrompt.trim();
    void runRegenerate({
      targetUri: uri,
      turn,
      prompt: trimmedPrompt,
      ...(trimmedNegative.length > 0 ? { negativePrompt: trimmedNegative } : {}),
      aspectRatio: draftAspectRatio,
      ...(resolvedLabel !== undefined ? { label: resolvedLabel } : {}),
    });
  };

  const samePromptTooltipKey = !hasKnownPrompt
    ? 'chat-thread-image-regen-no-prompt-tip'
    : 'chat-thread-image-regen-same-tip';

  return (
    <figure
      data-story-generated-image={uri}
      data-story-generated-image-root={entry?.rootUri ?? uri}
      className="not-italic my-2.5 overflow-hidden rounded-xl border border-border-subtle bg-surface-panel/75 shadow-xs"
    >
      <div className="relative overflow-hidden bg-surface-canvas">
        <img
          src={imageSrc}
          alt={resolvedCaption}
          loading="lazy"
          className={cn(
            'block max-h-[520px] w-full object-contain transition-opacity duration-200',
            regenerating && 'opacity-60',
          )}
        />
      </div>

      <figcaption className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle px-3 py-2 text-xs">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <span className="truncate text-fg-secondary">{resolvedCaption}</span>
          {entry !== undefined && entry.regenCount > 0 && (
            <Badge variant="muted" data-story-image-regen-count={entry.regenCount}>
              {formatFluentMessage(l10n, 'chat-thread-image-regen-version', {
                version: entry.regenCount + 1,
              })}
            </Badge>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 text-[11px]"
            data-regen-story-image="same"
            data-regen-image-uri={uri}
            disabled={regenerating || !hasKnownPrompt}
            aria-label={formatFluentAttribute(l10n, samePromptTooltipKey, 'aria-label')}
            title={formatFluentAttribute(l10n, samePromptTooltipKey, 'title')}
            onClick={handleSamePromptRegen}
          >
            <RefreshCw
              className={cn('h-3 w-3 shrink-0', regenerating && 'animate-spin')}
              aria-hidden="true"
            />
            <span>
              {formatFluentMessage(
                l10n,
                regenerating ? 'chat-thread-image-regenerating' : 'chat-thread-image-regen-same',
              )}
            </span>
          </Button>

          <Button
            type="button"
            variant={editing ? 'secondary' : 'ghost'}
            size="sm"
            className="h-7 px-2 text-[11px]"
            data-regen-story-image="edit"
            data-regen-image-uri={uri}
            aria-expanded={editing}
            disabled={regenerating}
            aria-label={formatFluentAttribute(
              l10n,
              'chat-thread-image-regen-edit-tip',
              'aria-label',
            )}
            title={formatFluentAttribute(l10n, 'chat-thread-image-regen-edit-tip', 'title')}
            onClick={handleToggleEditor}
          >
            <Pencil className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'chat-thread-image-regen-edit')}</span>
          </Button>
        </div>
      </figcaption>

      {editing && (
        <div
          data-story-image-editor={uri}
          className="space-y-2.5 border-t border-border-subtle bg-surface-canvas/85 p-3 text-xs"
        >
          <div className="space-y-1">
            <label
              htmlFor={promptFieldId}
              className="block text-[11px] font-medium text-fg-secondary"
            >
              {formatFluentMessage(l10n, 'chat-thread-image-prompt-label')}
            </label>
            <Textarea
              id={promptFieldId}
              rows={3}
              value={draftPrompt}
              disabled={regenerating}
              data-story-image-prompt-input="true"
              placeholder={formatFluentAttribute(
                l10n,
                'chat-thread-image-prompt-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(
                l10n,
                'chat-thread-image-prompt-input',
                'aria-label',
              )}
              onChange={(ev) => setDraftPrompt(ev.target.value)}
              className="text-xs"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor={negativeFieldId}
              className="block text-[11px] font-medium text-fg-secondary"
            >
              {formatFluentMessage(l10n, 'chat-thread-image-negative-label')}
            </label>
            <Input
              id={negativeFieldId}
              value={draftNegativePrompt}
              disabled={regenerating}
              data-story-image-negative-input="true"
              placeholder={formatFluentAttribute(
                l10n,
                'chat-thread-image-negative-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(
                l10n,
                'chat-thread-image-negative-input',
                'aria-label',
              )}
              onChange={(ev) => setDraftNegativePrompt(ev.target.value)}
              className="h-8 text-xs"
            />
          </div>

          <div className="space-y-1">
            <div className="text-[11px] font-medium text-fg-secondary">
              {formatFluentMessage(l10n, 'chat-thread-image-aspect-label')}
            </div>
            <fieldset className="m-0 flex flex-wrap gap-1.5 border-0 p-0">
              {IMAGE_ASPECT_RATIOS.map((ratio) => {
                const active = draftAspectRatio === ratio;
                return (
                  <button
                    key={ratio}
                    type="button"
                    data-story-image-aspect={ratio}
                    aria-pressed={active}
                    disabled={regenerating}
                    onClick={() => setDraftAspectRatio(ratio)}
                    className={cn(
                      'inline-flex h-7 cursor-pointer items-center rounded-md border px-2 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                      active
                        ? 'border-accent-primary bg-accent-primary/15 text-accent-primary'
                        : 'border-border-subtle bg-surface-panel text-fg-secondary hover:border-border-strong hover:text-fg-primary',
                    )}
                  >
                    {formatFluentMessage(l10n, aspectRatioFtlKey(ratio))}
                  </button>
                );
              })}
            </fieldset>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-1.5 pt-0.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2.5 text-xs"
              data-cancel-edit-regen-image="true"
              disabled={regenerating}
              onClick={() => {
                setEditing(false);
                setErrorMessage(null);
              }}
            >
              {formatFluentMessage(l10n, 'chat-thread-image-regen-cancel')}
            </Button>
            <Button
              type="button"
              variant="default"
              size="sm"
              className="h-7 px-2.5 text-xs"
              data-confirm-edit-regen-image="true"
              disabled={regenerating || draftPrompt.trim().length === 0}
              onClick={handleConfirmEditedRegen}
            >
              {regenerating ? (
                <RefreshCw className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
              )}
              <span>
                {formatFluentMessage(
                  l10n,
                  regenerating
                    ? 'chat-thread-image-regenerating'
                    : 'chat-thread-image-regen-confirm',
                )}
              </span>
            </Button>
          </div>
        </div>
      )}

      {errorMessage !== null && (
        <div
          role="alert"
          data-story-image-regen-error="true"
          className="flex items-start justify-between gap-2 border-t border-status-danger/35 bg-status-danger/10 px-3 py-2 text-xs text-status-danger"
        >
          <div className="flex min-w-0 items-start gap-1.5">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 leading-relaxed">
              {formatFluentMessage(l10n, 'chat-thread-image-regen-error', {
                detail: errorMessage,
              })}
            </span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-5 w-5 shrink-0 text-status-danger hover:text-status-danger"
            data-dismiss-story-image-error="true"
            aria-label={formatFluentAttribute(
              l10n,
              'chat-thread-image-regen-error-dismiss',
              'aria-label',
            )}
            title={formatFluentAttribute(l10n, 'chat-thread-image-regen-error-dismiss', 'title')}
            onClick={() => setErrorMessage(null)}
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </Button>
        </div>
      )}
    </figure>
  );
}

export interface StorySegmentMarkdownProps {
  readonly content: string;
  readonly turn: number;
  readonly generatedImages?: Readonly<Record<string, StoryGeneratedImageEntry>>;
  readonly onRegenerateImage?: (
    input: Readonly<RegenerateStoryImageInput>,
  ) => Promise<StoryGeneratedImageEntry | undefined>;
  readonly className?: string;
}

/**
 * Renders narrative Markdown while upgrading embedded `cas://sha256/...` generated story images
 * into interactive `StoryGeneratedImageCard` figures whenever `onRegenerateImage` is available.
 */
export function StorySegmentMarkdown({
  content,
  turn,
  generatedImages,
  onRegenerateImage,
  className,
}: StorySegmentMarkdownProps) {
  const blocks = useMemo(() => splitMarkdownWithCasImages(content), [content]);
  const hasCasImage = blocks.some((block) => block.kind === 'cas-image');

  if (!hasCasImage || onRegenerateImage === undefined) {
    return <SafeMarkdown content={content} {...(className !== undefined ? { className } : {})} />;
  }

  return (
    <div className="space-y-1.5">
      {blocks.map((block, idx) => {
        if (block.kind === 'markdown') {
          if (block.content.trim().length === 0) {
            return null;
          }
          return (
            <SafeMarkdown
              key={`md-${idx}`}
              content={block.content}
              {...(className !== undefined ? { className } : {})}
            />
          );
        }
        const entry = generatedImages?.[block.uri];
        const cardKey = `${entry?.rootUri ?? block.uri}-${idx}`;
        return (
          <StoryGeneratedImageCard
            key={cardKey}
            uri={block.uri}
            alt={block.alt}
            turn={turn}
            {...(entry !== undefined ? { entry } : {})}
            onRegenerateImage={onRegenerateImage}
          />
        );
      })}
    </div>
  );
}
