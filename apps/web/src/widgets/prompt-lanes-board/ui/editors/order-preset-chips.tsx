import { useLocalization } from '@fluent/react';
import { formatFluentMessage } from '../../../../shared/i18n.ts';
import { cn } from '../../../../shared/ui.ts';

export const PROMPT_ORDER_PRESETS: readonly {
  readonly value: string;
  readonly labelKey: string;
}[] = [
  { value: '100', labelKey: 'lanes-edit-dialog-order-preset-top' },
  { value: '500', labelKey: 'lanes-edit-dialog-order-preset-normal' },
  { value: '800', labelKey: 'lanes-edit-dialog-order-preset-late' },
];

export interface OrderPresetChipsProps {
  readonly value: string;
  readonly onSelect: (nextOrder: string) => void;
}

/**
 * One-click position presets (`100` / `500` / `800`) paired with the numeric order input
 * in SectionEditDialog and TriggerEditDialog.
 */
export function OrderPresetChips({ value, onSelect }: OrderPresetChipsProps) {
  const { l10n } = useLocalization();
  const normalized = value.trim();

  return (
    <fieldset
      data-order-presets="true"
      className="m-0 flex flex-wrap items-center gap-1 border-0 p-0"
      aria-label={formatFluentMessage(l10n, 'lanes-edit-dialog-order-presets-aria')}
    >
      {PROMPT_ORDER_PRESETS.map((preset) => {
        const isActive = normalized === preset.value;
        return (
          <button
            key={preset.value}
            type="button"
            data-order-preset={preset.value}
            aria-pressed={isActive}
            onClick={() => onSelect(preset.value)}
            className={cn(
              'inline-flex h-7 items-center rounded-md border px-2 font-mono text-[11px] transition-colors cursor-pointer',
              isActive
                ? 'border-accent-primary bg-accent-primary/15 font-medium text-fg-primary'
                : 'border-border-subtle bg-surface-canvas text-fg-secondary hover:border-border-strong hover:text-fg-primary',
            )}
          >
            {formatFluentMessage(l10n, preset.labelKey)}
          </button>
        );
      })}
    </fieldset>
  );
}
