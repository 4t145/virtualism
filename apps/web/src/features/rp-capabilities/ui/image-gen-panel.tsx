import { useLocalization } from '@fluent/react';
import {
  assertNever,
  BUILTIN_CAPABILITY_IDS,
  IMAGE_ASPECT_RATIOS,
  type ImageAspectRatio,
  MAX_IMAGE_GEN_MAX_PER_TURN,
  MIN_IMAGE_GEN_MAX_PER_TURN,
  readImageGenCapability,
} from '@virtualism/shared';
import { useMemo } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import type { StudioCapabilityPanelProps } from '../../../shared/studio-extensions.ts';
import {
  Badge,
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
}: StudioCapabilityPanelProps) {
  const { l10n } = useLocalization();

  const resolved = useMemo(
    () => readImageGenCapability({ [BUILTIN_CAPABILITY_IDS.imageGen]: config }),
    [config],
  );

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
          {toolBadge}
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
          <Input
            data-image-gen-cap-route="true"
            value={resolved.routeId ?? ''}
            onChange={(event) => {
              onChangeConfig(
                buildImageGenCapabilityConfig(config, { routeId: event.target.value }),
              );
            }}
            placeholder={formatFluentAttribute(l10n, 'rp-image-gen-route-input', 'placeholder')}
            aria-label={formatFluentAttribute(l10n, 'rp-image-gen-route-input', 'aria-label')}
            className="h-8 font-mono text-xs"
          />
        </div>
      </div>
    </div>
  );
}
