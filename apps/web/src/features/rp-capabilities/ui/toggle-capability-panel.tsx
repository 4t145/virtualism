import { useLocalization } from '@fluent/react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import type { StudioCapabilityPanelProps } from '../../../shared/studio-extensions.ts';
import { Badge } from '../../../shared/ui.ts';

interface TogglePanelOptions {
  readonly descriptionMessageId: string;
  readonly toolName?: string;
}

/**
 * Factory creating a compact status panel for boolean protocol capabilities
 * (`drama-xml`, `mechanics`, `a2ui`).
 */
export function createToggleCapabilityPanel(options: Readonly<TogglePanelOptions>) {
  return function ToggleCapabilityPanel({ capabilityId }: StudioCapabilityPanelProps) {
    const { l10n } = useLocalization();
    return (
      <div
        data-capability-panel={capabilityId}
        className="flex flex-wrap items-center justify-between gap-2 text-xs"
      >
        <p className="min-w-0 flex-1 text-[11px] leading-relaxed text-fg-secondary">
          {formatFluentMessage(l10n, options.descriptionMessageId)}
        </p>
        <div className="flex shrink-0 items-center gap-1.5">
          {options.toolName !== undefined && (
            <Badge variant="accent" className="font-mono text-[10px]">
              {formatFluentMessage(l10n, 'rp-cap-toggle-tool-mounted', {
                tool: options.toolName,
              })}
            </Badge>
          )}
          <Badge variant="success" className="text-[10px]">
            {formatFluentMessage(l10n, 'rp-cap-toggle-active-badge')}
          </Badge>
        </div>
      </div>
    );
  };
}
