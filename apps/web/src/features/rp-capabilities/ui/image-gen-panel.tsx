import { useLocalization } from '@fluent/react';
import {
  AUTO_IMAGE_ROUTE_ID,
  assertNever,
  BUILTIN_CAPABILITY_IDS,
  formatImageModelMention,
  IMAGE_ASPECT_RATIOS,
  type ImageAspectRatio,
  type ImageGenConfigSnapshot,
  MAX_IMAGE_GEN_MAX_PER_TURN,
  MIN_IMAGE_GEN_MAX_PER_TURN,
  readImageGenCapability,
} from '@virtualism/shared';
import { AtSign } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import type { StudioCapabilityPanelProps } from '../../../shared/studio-extensions.ts';
import { useOptionalTavernShell } from '../../../shared/ui/tavern-context.tsx';
import {
  Badge,
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from '../../../shared/ui.ts';
import { buildImageGenCapabilityConfig } from '../model/capability-config.ts';

const AUTO_ASPECT_SENTINEL = '__auto__';

function rpAspectRatioMessageId(ratio: ImageAspectRatio): string {
  switch (ratio) {
    case '1:1':
      return 'rp-image-gen-aspect-1-1';
    case '3:4':
      return 'rp-image-gen-aspect-3-4';
    case '4:3':
      return 'rp-image-gen-aspect-4-3';
    case '16:9':
      return 'rp-image-gen-aspect-16-9';
    case '9:16':
      return 'rp-image-gen-aspect-9-16';
    default:
      return assertNever(ratio);
  }
}

/**
 * Built-in `image-gen` secondary capability panel: configures runtime art style anchor
 * (`stylePrompt`), default aspect ratio, per-turn generation cap (`1..8`), and optional
 * route override while surfacing the emergent `generate_image` tool badge.
 */
export function ImageGenCapabilityPanel({
  config,
  readOnly = false,
  onChangeConfig,
  onReferenceInAiChat,
}: StudioCapabilityPanelProps) {
  const { l10n } = useLocalization();
  const shell = useOptionalTavernShell();
  const rpc = shell?.rpc;
  const [imageGenConfig, setImageGenConfig] = useState<ImageGenConfigSnapshot | undefined>(
    undefined,
  );

  useEffect(() => {
    if (rpc === undefined) {
      return undefined;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        const res = await rpc.call('imageGen/getConfig', {}, controller.signal);
        if (!controller.signal.aborted && res.ok) {
          setImageGenConfig(res.value);
        }
      } catch {
        // Gracefully fall back to auto + configured route ID when host RPC is unavailable.
      }
    })();
    return () => {
      controller.abort();
    };
  }, [rpc]);

  const resolved = useMemo(
    () => readImageGenCapability({ [BUILTIN_CAPABILITY_IDS.imageGen]: config }),
    [config],
  );

  const selectedRouteId = resolved.routeId ?? AUTO_IMAGE_ROUTE_ID;
  const routeMention = formatImageModelMention(selectedRouteId);
  const fetchedRoutes = imageGenConfig?.routes ?? [];
  const effectiveRouteEntry = useMemo(
    () =>
      imageGenConfig?.effectiveRouteId !== undefined
        ? fetchedRoutes.find((entry) => entry.route.id === imageGenConfig.effectiveRouteId)
        : undefined,
    [fetchedRoutes, imageGenConfig?.effectiveRouteId],
  );
  const hasUnlistedRouteOverride =
    resolved.routeId !== undefined &&
    !fetchedRoutes.some((entry) => entry.route.id === resolved.routeId);

  const toolBadge = (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge variant="accent" className="font-mono text-[10px]">
        {formatFluentMessage(l10n, 'rp-cap-toggle-tool-mounted', {
          tool: 'generate_image',
        })}
      </Badge>
      <Badge variant="success" className="text-[10px]">
        {formatFluentMessage(l10n, 'rp-cap-toggle-active-badge')}
      </Badge>
    </div>
  );

  if (readOnly) {
    return (
      <div data-capability-panel="image-gen" className="space-y-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="muted" className="text-[10px]">
              {formatFluentMessage(l10n, 'rp-image-gen-readonly-max', {
                max: resolved.maxImagesPerTurn,
              })}
            </Badge>
            {resolved.defaultAspectRatio !== undefined && (
              <Badge variant="muted" className="text-[10px]">
                {formatFluentMessage(l10n, 'rp-image-gen-readonly-aspect', {
                  ratio: resolved.defaultAspectRatio,
                })}
              </Badge>
            )}
            {resolved.routeId !== undefined && (
              <Badge variant="muted" className="font-mono text-[10px]">
                {formatFluentMessage(l10n, 'rp-image-gen-readonly-route', {
                  route: resolved.routeId,
                })}
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {toolBadge}
            {onReferenceInAiChat !== undefined && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-6 shrink-0 gap-1 px-2 text-[11px] text-fg-secondary hover:border-accent-primary/50 hover:text-accent-primary"
                data-reference-mention={routeMention}
                aria-label={formatFluentMessage(l10n, 'common-action-reference-in-ai-aria', {
                  mention: routeMention,
                })}
                title={formatFluentMessage(l10n, 'common-action-reference-in-ai-aria', {
                  mention: routeMention,
                })}
                onClick={(event) => {
                  event.stopPropagation();
                  onReferenceInAiChat(routeMention);
                }}
              >
                <AtSign className="h-3 w-3 text-accent-primary" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'common-action-reference-in-ai')}</span>
              </Button>
            )}
          </div>
        </div>
        {resolved.stylePrompt !== undefined && (
          <p className="rounded-md border border-border-subtle bg-surface-panel px-2.5 py-1.5 text-[11px] text-fg-secondary">
            {formatFluentMessage(l10n, 'rp-image-gen-readonly-style', {
              style: resolved.stylePrompt,
            })}
          </p>
        )}
      </div>
    );
  }

  return (
    <div data-capability-panel="image-gen" className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-1 text-[11px] leading-relaxed text-fg-secondary">
          {formatFluentMessage(l10n, 'rp-cap-image-gen-desc')}
        </p>
        {toolBadge}
      </div>

      <div className="space-y-1.5">
        <div className="text-[11px] font-medium text-fg-secondary">
          {formatFluentMessage(l10n, 'rp-image-gen-style-label')}
        </div>
        <Textarea
          data-image-gen-cap-style-prompt="true"
          rows={2}
          value={resolved.stylePrompt ?? ''}
          onChange={(event) => {
            onChangeConfig(
              buildImageGenCapabilityConfig(config, { stylePrompt: event.target.value }),
            );
          }}
          placeholder={formatFluentAttribute(l10n, 'rp-image-gen-style-input', 'placeholder')}
          aria-label={formatFluentAttribute(l10n, 'rp-image-gen-style-input', 'aria-label')}
          className="text-xs"
        />
      </div>

      <div className="grid gap-2.5 sm:grid-cols-3">
        <div className="flex min-w-0 flex-col justify-end gap-1">
          <div className="text-[11px] font-medium text-fg-secondary">
            {formatFluentMessage(l10n, 'rp-image-gen-aspect-label')}
          </div>
          <Select
            value={resolved.defaultAspectRatio ?? AUTO_ASPECT_SENTINEL}
            onValueChange={(nextVal) => {
              if (nextVal === AUTO_ASPECT_SENTINEL) {
                onChangeConfig(buildImageGenCapabilityConfig(config, { defaultAspectRatio: '' }));
                return;
              }
              const matched = IMAGE_ASPECT_RATIOS.find((ratio) => ratio === nextVal);
              if (matched !== undefined) {
                onChangeConfig(
                  buildImageGenCapabilityConfig(config, { defaultAspectRatio: matched }),
                );
              }
            }}
          >
            <SelectTrigger
              data-image-gen-cap-aspect="true"
              className="h-8 text-xs"
              aria-label={formatFluentMessage(l10n, 'rp-image-gen-aspect-aria')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={AUTO_ASPECT_SENTINEL}>
                {formatFluentMessage(l10n, 'rp-image-gen-aspect-auto')}
              </SelectItem>
              {IMAGE_ASPECT_RATIOS.map((ratio) => (
                <SelectItem key={ratio} value={ratio}>
                  {formatFluentMessage(l10n, rpAspectRatioMessageId(ratio))}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex min-w-0 flex-col justify-end gap-1">
          <div className="text-[11px] font-medium text-fg-secondary">
            {formatFluentMessage(l10n, 'rp-image-gen-max-label')}
          </div>
          <Input
            type="number"
            data-image-gen-cap-max="true"
            min={MIN_IMAGE_GEN_MAX_PER_TURN}
            max={MAX_IMAGE_GEN_MAX_PER_TURN}
            value={resolved.maxImagesPerTurn}
            aria-label={formatFluentAttribute(l10n, 'rp-image-gen-max-input', 'aria-label')}
            className="h-8 font-mono text-xs"
            onChange={(event) => {
              const parsed = Number(event.target.value);
              if (Number.isFinite(parsed)) {
                onChangeConfig(buildImageGenCapabilityConfig(config, { maxImagesPerTurn: parsed }));
              }
            }}
          />
        </div>

        <div className="flex min-w-0 flex-col justify-end gap-1">
          <div className="text-[11px] font-medium text-fg-secondary">
            {formatFluentMessage(l10n, 'rp-image-gen-route-label')}
          </div>
          <div className="flex min-w-0 items-center gap-1.5">
            <div className="min-w-0 flex-1">
              <Select
                value={selectedRouteId}
                onValueChange={(nextVal) => {
                  onChangeConfig(
                    buildImageGenCapabilityConfig(config, {
                      routeId: nextVal === AUTO_IMAGE_ROUTE_ID ? '' : nextVal,
                    }),
                  );
                }}
              >
                <SelectTrigger
                  data-image-gen-cap-route="true"
                  className="h-8 text-xs"
                  aria-label={formatFluentAttribute(l10n, 'rp-image-gen-route-input', 'aria-label')}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={AUTO_IMAGE_ROUTE_ID}>
                    {effectiveRouteEntry !== undefined
                      ? formatFluentMessage(l10n, 'rp-image-gen-route-auto-resolved', {
                          route: effectiveRouteEntry.route.label,
                        })
                      : formatFluentMessage(l10n, 'rp-image-gen-route-auto')}
                  </SelectItem>
                  {fetchedRoutes.map((entry) => {
                    const statusLabel = formatFluentMessage(
                      l10n,
                      entry.ready
                        ? 'rp-image-gen-route-status-ready'
                        : 'rp-image-gen-route-status-unconfigured',
                    );
                    const cleanModel = entry.route.model.trim();
                    const itemText =
                      cleanModel.length > 0
                        ? formatFluentMessage(l10n, 'rp-image-gen-route-option-with-model', {
                            label: entry.route.label,
                            id: entry.route.id,
                            model: cleanModel,
                            status: statusLabel,
                          })
                        : formatFluentMessage(l10n, 'rp-image-gen-route-option', {
                            label: entry.route.label,
                            id: entry.route.id,
                            status: statusLabel,
                          });
                    return (
                      <SelectItem key={entry.route.id} value={entry.route.id}>
                        {itemText}
                      </SelectItem>
                    );
                  })}
                  {hasUnlistedRouteOverride && resolved.routeId !== undefined && (
                    <SelectItem value={resolved.routeId}>
                      {formatFluentMessage(l10n, 'rp-image-gen-route-custom-option', {
                        route: resolved.routeId,
                      })}
                    </SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
            {onReferenceInAiChat !== undefined && (
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-8 w-8 shrink-0 text-fg-secondary hover:border-accent-primary/50 hover:text-accent-primary"
                data-reference-mention={routeMention}
                aria-label={formatFluentMessage(l10n, 'common-action-reference-in-ai-aria', {
                  mention: routeMention,
                })}
                title={formatFluentMessage(l10n, 'common-action-reference-in-ai-aria', {
                  mention: routeMention,
                })}
                onClick={(event) => {
                  event.stopPropagation();
                  onReferenceInAiChat(routeMention);
                }}
              >
                <AtSign className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
