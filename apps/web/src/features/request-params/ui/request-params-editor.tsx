import { useLocalization } from '@fluent/react';
import {
  MAX_LLM_MAX_TOKENS,
  MAX_LLM_TEMPERATURE,
  MIN_LLM_MAX_TOKENS,
  MIN_LLM_TEMPERATURE,
} from '@virtualism/shared';
import { RotateCcw } from 'lucide-react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { Button, cn, Input, Slider, Switch, Textarea } from '../../../shared/ui.ts';
import {
  formatCompactTokenCount,
  MAX_TOKENS_PRESETS,
  type RequestParamsDraft,
  TEMPERATURE_STEP,
} from '../model/params-draft.ts';

export interface RequestParamsEditorProps {
  readonly draft: Readonly<RequestParamsDraft>;
  readonly disabled?: boolean;
  readonly compact?: boolean;
  readonly validationError?: string | null;
  readonly onChangeDraft: (next: RequestParamsDraft) => void;
  /** Optional immediate commit callback triggered on discrete actions (switch, preset pill, slider release, Enter). */
  readonly onCommitDraft?: (next: RequestParamsDraft) => void;
}

export function RequestParamsEditor({
  draft,
  disabled = false,
  compact = false,
  validationError = null,
  onChangeDraft,
  onCommitDraft,
}: RequestParamsEditorProps) {
  const { l10n } = useLocalization();

  const updateAndMaybeCommit = (next: RequestParamsDraft, commit: boolean): void => {
    onChangeDraft(next);
    if (commit && onCommitDraft !== undefined) {
      onCommitDraft(next);
    }
  };

  const activePreset =
    draft.maxTokensText.trim().length === 0
      ? 'default'
      : MAX_TOKENS_PRESETS.find((preset) => String(preset) === draft.maxTokensText.trim());

  return (
    <div className={cn('space-y-3.5', compact && 'space-y-3')}>
      {/* 1. Temperature */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-fg-primary">
              {formatFluentMessage(l10n, 'request-params-temp-label')}
            </span>
            <span className="text-[11px] text-fg-muted">
              {formatFluentMessage(
                l10n,
                draft.temperatureEnabled
                  ? 'request-params-temp-custom'
                  : 'request-params-temp-follow-default',
              )}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {draft.temperatureEnabled && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled}
                data-request-params-temp-reset="true"
                className="h-6 px-1.5 text-[11px] text-fg-muted hover:text-fg-primary"
                onClick={() => {
                  updateAndMaybeCommit({ ...draft, temperatureEnabled: false }, true);
                }}
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'request-params-temp-reset-btn')}</span>
              </Button>
            )}
            <Switch
              checked={draft.temperatureEnabled}
              disabled={disabled}
              data-request-params-temp-switch="true"
              aria-label={formatFluentMessage(l10n, 'request-params-temp-switch-aria')}
              onCheckedChange={(checked) => {
                updateAndMaybeCommit(
                  {
                    ...draft,
                    temperatureEnabled: checked,
                    temperatureText: draft.temperatureValue.toFixed(2),
                  },
                  true,
                );
              }}
            />
          </div>
        </div>

        {draft.temperatureEnabled && (
          <div className="flex items-center gap-2.5">
            <Slider
              min={MIN_LLM_TEMPERATURE}
              max={MAX_LLM_TEMPERATURE}
              step={TEMPERATURE_STEP}
              value={[draft.temperatureValue]}
              disabled={disabled}
              data-request-params-temp-slider="true"
              aria-label={formatFluentMessage(l10n, 'request-params-temp-slider-aria')}
              className="flex-1"
              onValueChange={(values) => {
                const nextVal = values[0];
                if (nextVal !== undefined && Number.isFinite(nextVal)) {
                  const rounded = Math.round(nextVal * 100) / 100;
                  onChangeDraft({
                    ...draft,
                    temperatureEnabled: true,
                    temperatureValue: rounded,
                    temperatureText: rounded.toFixed(2),
                  });
                }
              }}
              onValueCommit={(values) => {
                const nextVal = values[0];
                if (nextVal !== undefined && Number.isFinite(nextVal)) {
                  const rounded = Math.round(nextVal * 100) / 100;
                  updateAndMaybeCommit(
                    {
                      ...draft,
                      temperatureEnabled: true,
                      temperatureValue: rounded,
                      temperatureText: rounded.toFixed(2),
                    },
                    true,
                  );
                }
              }}
            />
            <Input
              type="number"
              min={MIN_LLM_TEMPERATURE}
              max={MAX_LLM_TEMPERATURE}
              step={TEMPERATURE_STEP}
              disabled={disabled}
              data-request-params-temp-input="true"
              aria-label={formatFluentMessage(l10n, 'request-params-temp-input-aria')}
              value={draft.temperatureText}
              onChange={(event) => {
                const raw = event.target.value;
                const parsed = Number(raw);
                const clamped =
                  raw.trim().length > 0 && Number.isFinite(parsed)
                    ? Math.min(MAX_LLM_TEMPERATURE, Math.max(MIN_LLM_TEMPERATURE, parsed))
                    : draft.temperatureValue;
                onChangeDraft({
                  ...draft,
                  temperatureEnabled: true,
                  temperatureValue: Math.round(clamped * 100) / 100,
                  temperatureText: raw,
                });
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && onCommitDraft !== undefined) {
                  event.preventDefault();
                  onCommitDraft(draft);
                }
              }}
              className="h-8 w-20 shrink-0 text-right font-mono text-xs"
            />
          </div>
        )}

        <p className="text-[11px] leading-relaxed text-fg-muted">
          {formatFluentMessage(l10n, 'request-params-temp-hint')}
        </p>
      </div>

      {/* 2. Max Output Tokens */}
      <div className="space-y-2 border-t border-border-subtle pt-3">
        <div className="text-xs font-medium text-fg-primary">
          {formatFluentMessage(l10n, 'request-params-max-tokens-label')}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            disabled={disabled}
            data-request-params-max-preset="default"
            aria-pressed={activePreset === 'default'}
            onClick={() => {
              updateAndMaybeCommit({ ...draft, maxTokensText: '' }, true);
            }}
            className={cn(
              'rounded-md border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50',
              activePreset === 'default'
                ? 'border-accent-primary bg-accent-primary/15 text-accent-primary'
                : 'border-border-subtle bg-surface-canvas text-fg-secondary hover:border-border-strong hover:text-fg-primary',
            )}
          >
            {formatFluentMessage(l10n, 'request-params-max-tokens-preset-default')}
          </button>

          {MAX_TOKENS_PRESETS.map((preset) => {
            const isSelected = activePreset === preset;
            return (
              <button
                key={preset}
                type="button"
                disabled={disabled}
                data-request-params-max-preset={String(preset)}
                aria-pressed={isSelected}
                onClick={() => {
                  updateAndMaybeCommit({ ...draft, maxTokensText: String(preset) }, true);
                }}
                className={cn(
                  'rounded-md border px-2 py-1 font-mono text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50',
                  isSelected
                    ? 'border-accent-primary bg-accent-primary/15 text-accent-primary'
                    : 'border-border-subtle bg-surface-canvas text-fg-secondary hover:border-border-strong hover:text-fg-primary',
                )}
              >
                {formatCompactTokenCount(preset)}
              </button>
            );
          })}
        </div>

        <Input
          type="number"
          min={MIN_LLM_MAX_TOKENS}
          max={MAX_LLM_MAX_TOKENS}
          step={256}
          disabled={disabled}
          data-request-params-max-input="true"
          value={draft.maxTokensText}
          placeholder={formatFluentAttribute(
            l10n,
            'request-params-max-tokens-input',
            'placeholder',
          )}
          aria-label={formatFluentAttribute(l10n, 'request-params-max-tokens-input', 'aria-label')}
          onChange={(event) => {
            onChangeDraft({ ...draft, maxTokensText: event.target.value });
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && onCommitDraft !== undefined) {
              event.preventDefault();
              onCommitDraft(draft);
            }
          }}
          className="h-8 font-mono text-xs"
        />

        <p className="text-[11px] leading-relaxed text-fg-muted">
          {formatFluentMessage(l10n, 'request-params-max-tokens-hint')}
        </p>
      </div>

      {/* 3. Stop Sequences */}
      <div className="space-y-1.5 border-t border-border-subtle pt-3">
        <div className="text-xs font-medium text-fg-primary">
          {formatFluentMessage(l10n, 'request-params-stop-label')}
        </div>
        <Textarea
          rows={2}
          disabled={disabled}
          data-request-params-stop-input="true"
          value={draft.stopSequencesText}
          placeholder={formatFluentAttribute(l10n, 'request-params-stop-input', 'placeholder')}
          aria-label={formatFluentAttribute(l10n, 'request-params-stop-input', 'aria-label')}
          onChange={(event) => {
            onChangeDraft({ ...draft, stopSequencesText: event.target.value });
          }}
          className="min-h-14 resize-none font-mono text-xs"
        />
        <p className="text-[11px] leading-relaxed text-fg-muted">
          {formatFluentMessage(l10n, 'request-params-stop-hint')}
        </p>
      </div>

      {validationError !== null && (
        <div
          role="alert"
          data-request-params-validation-error="true"
          className="rounded-lg border border-status-danger/40 bg-status-danger/10 px-2.5 py-1.5 text-[11px] text-status-danger"
        >
          {validationError}
        </div>
      )}
    </div>
  );
}
