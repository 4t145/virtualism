import { useLocalization } from '@fluent/react';
import {
  AUTO_IMAGE_ROUTE_ID,
  type CasAssetUri,
  DEFAULT_IMAGE_ASPECT_RATIO,
  filterMediaAssetsForProject,
  IMAGE_ASPECT_RATIOS,
  type ImageAspectRatio,
  type ImageGenConfigSnapshot,
  type ImageGenGenerateOutput,
  type LayerId,
  MAX_IMAGE_GEN_REFERENCE_ASSETS,
  type MediaAssetSummary,
} from '@virtualism/shared';
import { AlertTriangle, Check, Copy, ImagePlus, Loader2, Settings, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { resolveCasAssetUrl, type TavernRpcClient } from '../../../shared/rpc-client.ts';
import { Button } from '../../../shared/ui/button.tsx';
import { cn } from '../../../shared/ui/cn.ts';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../shared/ui/dialog.tsx';
import { Badge, Input, Textarea } from '../../../shared/ui/input.tsx';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../shared/ui/select.tsx';
import { useTavernShell } from '../../../shared/ui/tavern-context.tsx';
import {
  aspectRatioMessageId,
  findReadyImageRoutes,
  isImageMediaAsset,
  protocolLabelMessageId,
} from '../model/route-draft.ts';

export interface ImageGenDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Optional explicit RPC client; defaults to `useTavernShell().rpc` when omitted. */
  readonly rpc?: TavernRpcClient;
  /** Optional callback to jump to Settings -> Models when no image route is ready. */
  readonly onOpenSettings?: () => void;
  readonly initialPrompt?: string;
  readonly initialAspectRatio?: ImageAspectRatio;
  readonly initialLabel?: string;
  readonly defaultTags?: readonly string[];
  /** Optional owning project ID linked onto generated CAS media assets and reference filtering. */
  readonly projectId?: LayerId;
  /** Optional workspace CAS media assets available as reference images (up to 4). */
  readonly availableMediaAssets?: readonly MediaAssetSummary[];
  /** Invoked when the user clicks the primary "Apply / Use Image" button after generation. */
  readonly onGenerated?: (output: ImageGenGenerateOutput) => void;
  /** Invoked immediately after a successful `imageGen/generate` call saves a new CAS asset. */
  readonly onMediaSaved?: (output: ImageGenGenerateOutput) => void;
}

interface ImageGenDialogBodyProps extends Omit<ImageGenDialogProps, 'rpc'> {
  readonly rpc: TavernRpcClient;
}

function ImageGenDialogBody({
  open,
  onOpenChange,
  rpc,
  onOpenSettings,
  initialPrompt,
  initialAspectRatio,
  initialLabel,
  defaultTags,
  projectId,
  availableMediaAssets,
  onGenerated,
  onMediaSaved,
}: ImageGenDialogBodyProps) {
  const { l10n } = useLocalization();

  const [config, setConfig] = useState<ImageGenConfigSnapshot | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(false);
  const [fetchedMediaAssets, setFetchedMediaAssets] = useState<readonly MediaAssetSummary[]>([]);

  const [routeId, setRouteId] = useState<string>(AUTO_IMAGE_ROUTE_ID);
  const [prompt, setPrompt] = useState<string>(initialPrompt ?? '');
  const [negativePrompt, setNegativePrompt] = useState<string>('');
  const [aspectRatio, setAspectRatio] = useState<ImageAspectRatio>(
    initialAspectRatio ?? DEFAULT_IMAGE_ASPECT_RATIO,
  );
  const [selectedRefUris, setSelectedRefUris] = useState<readonly CasAssetUri[]>([]);
  const [generating, setGenerating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [result, setResult] = useState<ImageGenGenerateOutput | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);

  const generateAbortRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelInFlightGeneration = useCallback((): void => {
    if (generateAbortRef.current !== null) {
      generateAbortRef.current.abort();
      generateAbortRef.current = null;
    }
  }, []);

  useEffect(
    () => () => {
      cancelInFlightGeneration();
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    },
    [cancelInFlightGeneration],
  );

  // Reset modal form and load fresh image route status (+ optional media list) on open.
  useEffect(() => {
    if (!open) {
      cancelInFlightGeneration();
      setGenerating(false);
      return undefined;
    }

    setPrompt(initialPrompt ?? '');
    setNegativePrompt('');
    setAspectRatio(initialAspectRatio ?? DEFAULT_IMAGE_ASPECT_RATIO);
    setSelectedRefUris([]);
    setRouteId(AUTO_IMAGE_ROUTE_ID);
    setErrorMessage(null);
    setResult(null);
    setCopiedUri(false);

    const controller = new AbortController();
    setLoadingConfig(true);

    const loadPromises: Promise<void>[] = [
      rpc
        .call('imageGen/getConfig', {}, controller.signal)
        .then((res) => {
          if (controller.signal.aborted) {
            return;
          }
          if (res.ok) {
            setConfig(res.value);
          } else {
            setConfig(null);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setConfig(null);
          }
        }),
    ];

    if (availableMediaAssets === undefined) {
      loadPromises.push(
        rpc
          .call('assets/listMedia', {}, controller.signal)
          .then((res) => {
            if (!controller.signal.aborted && res.ok) {
              setFetchedMediaAssets(res.value.media);
            }
          })
          .catch(() => undefined),
      );
    }

    void Promise.all(loadPromises).finally(() => {
      if (!controller.signal.aborted) {
        setLoadingConfig(false);
      }
    });

    return () => {
      controller.abort();
    };
  }, [
    open,
    rpc,
    initialPrompt,
    initialAspectRatio,
    availableMediaAssets,
    cancelInFlightGeneration,
  ]);

  const readyRoutes = useMemo(() => findReadyImageRoutes(config), [config]);
  const scopedFetchedMediaAssets = useMemo(
    () =>
      projectId !== undefined
        ? filterMediaAssetsForProject(fetchedMediaAssets, { activeRootId: projectId })
        : fetchedMediaAssets,
    [fetchedMediaAssets, projectId],
  );
  const imageCandidates = useMemo(
    () => (availableMediaAssets ?? scopedFetchedMediaAssets).filter(isImageMediaAsset),
    [availableMediaAssets, scopedFetchedMediaAssets],
  );

  const effectiveAutoLabel = useMemo(() => {
    if (config?.effectiveRouteId !== undefined) {
      const match = config.routes.find((entry) => entry.route.id === config.effectiveRouteId);
      const name = match?.route.label ?? config.effectiveRouteId;
      return formatFluentMessage(l10n, 'image-gen-dialog-route-auto-resolved', { route: name });
    }
    return formatFluentMessage(l10n, 'image-gen-dialog-route-auto');
  }, [config, l10n]);

  const toggleReferenceAsset = (uri: CasAssetUri): void => {
    setSelectedRefUris((prev) => {
      if (prev.includes(uri)) {
        return prev.filter((item) => item !== uri);
      }
      if (prev.length >= MAX_IMAGE_GEN_REFERENCE_ASSETS) {
        return prev;
      }
      return [...prev, uri];
    });
  };

  const handleGenerate = async (): Promise<void> => {
    const trimmedPrompt = prompt.trim();
    if (trimmedPrompt.length === 0 || generating) {
      return;
    }

    cancelInFlightGeneration();
    const controller = new AbortController();
    generateAbortRef.current = controller;

    setGenerating(true);
    setErrorMessage(null);
    setCopiedUri(false);

    try {
      const trimmedNegative = negativePrompt.trim();
      const trimmedLabel = initialLabel?.trim();
      const res = await rpc.call(
        'imageGen/generate',
        {
          prompt: trimmedPrompt,
          ...(trimmedNegative.length > 0 ? { negativePrompt: trimmedNegative } : {}),
          aspectRatio,
          ...(selectedRefUris.length > 0 ? { referenceAssets: [...selectedRefUris] } : {}),
          ...(routeId !== AUTO_IMAGE_ROUTE_ID ? { routeId } : {}),
          ...(trimmedLabel !== undefined && trimmedLabel.length > 0 ? { label: trimmedLabel } : {}),
          ...(defaultTags !== undefined && defaultTags.length > 0
            ? { tags: [...defaultTags] }
            : {}),
          ...(projectId !== undefined ? { projectId } : {}),
        },
        controller.signal,
      );

      if (controller.signal.aborted) {
        return;
      }

      if (!res.ok) {
        if (res.error.code !== 'RPC_ABORTED') {
          setErrorMessage(res.error.message || res.error.code);
        }
        return;
      }

      setResult(res.value);
      onMediaSaved?.(res.value);
    } finally {
      if (generateAbortRef.current === controller) {
        generateAbortRef.current = null;
      }
      if (!controller.signal.aborted) {
        setGenerating(false);
      }
    }
  };

  const handleCopyUri = async (): Promise<void> => {
    if (result === null || typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(result.asset.uri);
      setCopiedUri(true);
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        setCopiedUri(false);
      }, 2000);
    } catch {
      // Clipboard API may be unavailable in restricted contexts; ignore silently.
    }
  };

  const handleApplyResult = (): void => {
    if (result === null || onGenerated === undefined) {
      return;
    }
    onGenerated(result);
    onOpenChange(false);
  };

  const handleDialogOpenChange = (nextOpen: boolean): void => {
    if (!nextOpen) {
      cancelInFlightGeneration();
    }
    onOpenChange(nextOpen);
  };

  const hasReadyRoute = readyRoutes.length > 0;
  const previewSrc = result !== null ? resolveCasAssetUrl(result.asset.uri) : null;

  return (
    <Dialog open={open} onOpenChange={handleDialogOpenChange}>
      <DialogContent
        data-image-gen-dialog="true"
        className="max-h-[90vh] max-w-2xl overflow-y-auto"
      >
        <DialogHeader>
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
            <DialogTitle>{formatFluentMessage(l10n, 'image-gen-dialog-title')}</DialogTitle>
          </div>
          <DialogDescription>
            {formatFluentMessage(l10n, 'image-gen-dialog-desc')}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* No ready route warning */}
          {!loadingConfig && config !== null && !hasReadyRoute && (
            <div
              data-image-gen-no-route-banner="true"
              className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-status-warning/40 bg-status-warning/10 px-3 py-2.5 text-xs text-fg-secondary"
            >
              <div className="flex min-w-0 flex-1 items-start gap-2">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-status-warning"
                  aria-hidden="true"
                />
                <span className="leading-relaxed">
                  {formatFluentMessage(l10n, 'image-gen-dialog-no-ready-banner')}
                </span>
              </div>
              {onOpenSettings !== undefined && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-image-gen-open-settings-btn="true"
                  className="shrink-0 whitespace-nowrap"
                  onClick={() => {
                    handleDialogOpenChange(false);
                    onOpenSettings();
                  }}
                >
                  <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'image-gen-dialog-open-settings-btn')}</span>
                </Button>
              )}
            </div>
          )}

          {/* Route selector */}
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-fg-secondary">
              {formatFluentMessage(l10n, 'image-gen-dialog-route-label')}
            </div>
            <Select
              value={routeId}
              disabled={generating || loadingConfig}
              onValueChange={setRouteId}
            >
              <SelectTrigger
                data-image-gen-route-select="true"
                aria-label={formatFluentMessage(l10n, 'image-gen-dialog-route-aria')}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={AUTO_IMAGE_ROUTE_ID}>{effectiveAutoLabel}</SelectItem>
                {readyRoutes.map((entry) => (
                  <SelectItem key={entry.route.id} value={entry.route.id}>
                    {entry.route.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Prompt textarea */}
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-fg-secondary">
              {formatFluentMessage(l10n, 'image-gen-dialog-prompt-label')}
            </div>
            <Textarea
              data-image-gen-prompt-input="true"
              rows={3}
              value={prompt}
              disabled={generating}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder={formatFluentAttribute(
                l10n,
                'image-gen-dialog-prompt-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(
                l10n,
                'image-gen-dialog-prompt-input',
                'aria-label',
              )}
              className="text-sm"
            />
          </div>

          {/* Optional negative prompt */}
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-fg-secondary">
              {formatFluentMessage(l10n, 'image-gen-dialog-negative-label')}
            </div>
            <Input
              data-image-gen-negative-input="true"
              value={negativePrompt}
              disabled={generating}
              onChange={(event) => setNegativePrompt(event.target.value)}
              placeholder={formatFluentAttribute(
                l10n,
                'image-gen-dialog-negative-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(
                l10n,
                'image-gen-dialog-negative-input',
                'aria-label',
              )}
              className="text-xs"
            />
          </div>

          {/* Aspect ratio pills */}
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-fg-secondary">
              {formatFluentMessage(l10n, 'image-gen-dialog-aspect-label')}
            </div>
            <fieldset className="m-0 flex flex-wrap gap-1.5 border-0 p-0">
              {IMAGE_ASPECT_RATIOS.map((ratio) => {
                const active = aspectRatio === ratio;
                return (
                  <button
                    key={ratio}
                    type="button"
                    data-image-gen-aspect={ratio}
                    aria-pressed={active}
                    disabled={generating}
                    onClick={() => setAspectRatio(ratio)}
                    className={cn(
                      'inline-flex h-8 cursor-pointer items-center rounded-lg border px-2.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                      active
                        ? 'border-accent-primary bg-accent-primary/15 text-accent-primary'
                        : 'border-border-subtle bg-surface-canvas text-fg-secondary hover:border-border-strong hover:text-fg-primary',
                    )}
                  >
                    {formatFluentMessage(l10n, aspectRatioMessageId(ratio))}
                  </button>
                );
              })}
            </fieldset>
          </div>

          {/* Optional Reference Image Chips */}
          {imageCandidates.length > 0 && (
            <div className="space-y-1.5" data-image-gen-refs-section="true">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-fg-secondary">
                  {formatFluentMessage(l10n, 'image-gen-dialog-refs-label', {
                    count: selectedRefUris.length,
                    max: MAX_IMAGE_GEN_REFERENCE_ASSETS,
                  })}
                </span>
              </div>
              <p className="text-[11px] text-fg-muted">
                {formatFluentMessage(l10n, 'image-gen-dialog-refs-hint')}
              </p>
              <div className="flex flex-wrap gap-2">
                {imageCandidates.slice(0, 16).map((asset) => {
                  const selected = selectedRefUris.includes(asset.uri);
                  const limitReached =
                    !selected && selectedRefUris.length >= MAX_IMAGE_GEN_REFERENCE_ASSETS;
                  const chipLabel =
                    asset.label.trim().length > 0 ? asset.label.trim() : asset.sha256.slice(0, 8);
                  return (
                    <button
                      key={asset.sha256}
                      type="button"
                      data-image-gen-ref-chip={asset.sha256}
                      aria-pressed={selected}
                      aria-label={formatFluentMessage(l10n, 'image-gen-dialog-ref-toggle-aria', {
                        label: chipLabel,
                      })}
                      disabled={generating || limitReached}
                      onClick={() => toggleReferenceAsset(asset.uri)}
                      className={cn(
                        'inline-flex max-w-44 cursor-pointer items-center gap-1.5 rounded-lg border p-1 pr-2 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-45',
                        selected
                          ? 'border-accent-primary bg-accent-primary/15 text-fg-primary'
                          : 'border-border-subtle bg-surface-canvas text-fg-secondary hover:border-border-strong',
                      )}
                    >
                      <img
                        src={resolveCasAssetUrl(asset.uri)}
                        alt={chipLabel}
                        className="h-7 w-7 shrink-0 rounded object-cover"
                        loading="lazy"
                      />
                      <span className="truncate">{chipLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Error banner */}
          {errorMessage !== null && (
            <div
              role="alert"
              data-image-gen-error="true"
              className="rounded-lg border border-status-danger/40 bg-status-danger/10 px-3 py-2 text-xs text-status-danger"
            >
              {formatFluentMessage(l10n, 'image-gen-dialog-error-banner', {
                message: errorMessage,
              })}
            </div>
          )}

          {/* Generated Result Live Preview */}
          {result !== null && previewSrc !== null && (
            <div
              data-image-gen-result="true"
              className="space-y-3 rounded-xl border border-border-subtle bg-surface-panel p-3"
            >
              <div className="flex justify-center overflow-hidden rounded-lg border border-border-subtle bg-surface-canvas p-2">
                <img
                  src={previewSrc}
                  data-image-gen-preview-img="true"
                  alt={formatFluentMessage(l10n, 'image-gen-dialog-preview-alt')}
                  className="max-h-72 w-auto rounded-md object-contain"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <Badge variant="success">
                  {formatFluentMessage(l10n, 'image-gen-dialog-saved-notice')}
                </Badge>
                <Badge variant="muted">{result.routeId}</Badge>
                <Badge variant="muted">
                  {formatFluentMessage(l10n, protocolLabelMessageId(result.protocol))}
                </Badge>
                {result.model.length > 0 && (
                  <Badge variant="muted" className="font-mono">
                    {result.model}
                  </Badge>
                )}
                <Badge variant="muted">{result.aspectRatio}</Badge>
                <Badge variant="muted">
                  {formatFluentMessage(l10n, 'image-gen-dialog-meta-elapsed', {
                    ms: Math.round(result.elapsedMs),
                  })}
                </Badge>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-canvas px-2.5 py-1.5">
                <code
                  data-image-gen-result-uri="true"
                  className="min-w-0 flex-1 truncate font-mono text-[11px] text-fg-secondary"
                >
                  {result.asset.uri}
                </code>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-image-gen-copy-uri-btn="true"
                  className="h-7 shrink-0 px-2 text-xs whitespace-nowrap"
                  onClick={() => {
                    void handleCopyUri();
                  }}
                >
                  {copiedUri ? (
                    <Check className="h-3.5 w-3.5 text-status-success" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {formatFluentMessage(
                      l10n,
                      copiedUri
                        ? 'image-gen-dialog-copied-uri-btn'
                        : 'image-gen-dialog-copy-uri-btn',
                    )}
                  </span>
                </Button>
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => handleDialogOpenChange(false)}
          >
            {formatFluentMessage(l10n, 'common-action-close')}
          </Button>
          <Button
            type="button"
            variant={result !== null && onGenerated !== undefined ? 'outline' : 'default'}
            size="sm"
            data-image-gen-submit-btn="true"
            disabled={generating || prompt.trim().length === 0}
            onClick={() => {
              void handleGenerate();
            }}
          >
            {generating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {formatFluentMessage(
                l10n,
                generating
                  ? 'image-gen-dialog-generating-btn'
                  : result !== null
                    ? 'image-gen-dialog-regenerate-btn'
                    : 'image-gen-dialog-generate-btn',
              )}
            </span>
          </Button>
          {result !== null && onGenerated !== undefined && (
            <Button
              type="button"
              variant="default"
              size="sm"
              data-image-gen-apply-btn="true"
              onClick={handleApplyResult}
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'image-gen-dialog-apply-btn')}</span>
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ShellBoundImageGenDialog(props: Omit<ImageGenDialogProps, 'rpc'>) {
  const { rpc, openSettings } = useTavernShell();
  const handleOpenSettings = props.onOpenSettings ?? (() => openSettings('models'));
  return <ImageGenDialogBody {...props} rpc={rpc} onOpenSettings={handleOpenSettings} />;
}

/**
 * Reusable AI Image Generation modal dialog (`imageGen/generate`).
 * Supports route selection (`auto` + ready routes), prompt/negative prompt, 5 aspect ratios,
 * up to 4 CAS reference images, AbortController cancellation, live CAS preview, and optional
 * apply callback.
 */
export function ImageGenDialog({ rpc, ...rest }: ImageGenDialogProps) {
  if (!rest.open) {
    return null;
  }
  if (rpc !== undefined) {
    return <ImageGenDialogBody {...rest} rpc={rpc} />;
  }
  return <ShellBoundImageGenDialog {...rest} />;
}
