import { useLocalization } from '@fluent/react';
import type { LlmGenerationParams } from '@virtualism/shared';
import { Check, Globe, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, Button, cn, Popover, PopoverContent, PopoverTrigger } from '../../../shared/ui.ts';
import {
  areGenerationParamsEqual,
  buildGenerationParamsFromDraft,
  createRequestParamsDraft,
  formatCompactTokenCount,
  formatTemperatureDisplay,
  hasActiveGenerationParams,
  type RequestParamsDraft,
  validationErrorMessageId,
} from '../model/params-draft.ts';
import { RequestParamsEditor } from './request-params-editor.tsx';

export interface RequestParamsPopoverProps {
  readonly scope: 'global' | 'session';
  readonly globalDefaults: Readonly<LlmGenerationParams>;
  readonly sessionOverrides?: Readonly<LlmGenerationParams>;
  readonly effective: Readonly<LlmGenerationParams>;
  readonly disabled?: boolean;
  readonly saving?: boolean;
  readonly errorMessage?: string | null;
  readonly onSaveParams: (
    scope: 'global' | 'session',
    params: LlmGenerationParams | null,
  ) => Promise<boolean>;
  readonly onPromoteToGlobal?: (params: LlmGenerationParams) => Promise<boolean>;
}

export function RequestParamsPopover({
  scope,
  globalDefaults,
  sessionOverrides,
  effective,
  disabled = false,
  saving = false,
  errorMessage = null,
  onSaveParams,
  onPromoteToGlobal,
}: RequestParamsPopoverProps) {
  const { l10n } = useLocalization();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<RequestParamsDraft>(() => createRequestParamsDraft(effective));
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(createRequestParamsDraft(effective));
    setValidationError(null);
  }, [effective]);

  const isActive = hasActiveGenerationParams(effective);
  const hasSessionOverrides =
    sessionOverrides !== undefined && hasActiveGenerationParams(sessionOverrides);
  const hasGlobalDefaults = hasActiveGenerationParams(globalDefaults);

  const summaryBadge = useMemo(() => {
    const parts: string[] = [];
    if (effective.temperature !== undefined) {
      parts.push(
        formatFluentMessage(l10n, 'request-params-badge-temp', {
          value: formatTemperatureDisplay(effective.temperature),
        }),
      );
    }
    if (effective.maxTokens !== undefined) {
      parts.push(formatCompactTokenCount(effective.maxTokens));
    }
    if (
      parts.length === 0 &&
      effective.stopSequences !== undefined &&
      effective.stopSequences.length > 0
    ) {
      parts.push(
        formatFluentMessage(l10n, 'request-params-badge-stop', {
          count: effective.stopSequences.length,
        }),
      );
    }
    return parts.length > 0 ? parts.join(' · ') : null;
  }, [l10n, effective]);

  const draftPreview = useMemo(() => buildGenerationParamsFromDraft(draft), [draft]);
  const isDirty = useMemo(() => {
    if (!draftPreview.ok) {
      return true;
    }
    return !areGenerationParamsEqual(draftPreview.params, effective);
  }, [draftPreview, effective]);

  const commitDraft = async (nextDraft: RequestParamsDraft): Promise<void> => {
    const built = buildGenerationParamsFromDraft(nextDraft);
    if (!built.ok) {
      setValidationError(formatFluentMessage(l10n, validationErrorMessageId(built.errorCode)));
      return;
    }
    setValidationError(null);
    await onSaveParams(scope, hasActiveGenerationParams(built.params) ? built.params : null);
  };

  const handlePromoteToGlobal = async (): Promise<void> => {
    if (onPromoteToGlobal === undefined) {
      return;
    }
    const built = buildGenerationParamsFromDraft(draft);
    if (!built.ok) {
      setValidationError(formatFluentMessage(l10n, validationErrorMessageId(built.errorCode)));
      return;
    }
    setValidationError(null);
    await onPromoteToGlobal(built.params);
  };

  const busy = disabled || saving;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger>
        {({ open: isOpen, toggle }) => (
          <Button
            type="button"
            variant={isActive ? 'secondary' : 'outline'}
            size="sm"
            disabled={disabled}
            data-chat-request-params-trigger="true"
            data-request-params-active={isActive ? 'true' : 'false'}
            aria-expanded={isOpen}
            aria-label={formatFluentMessage(l10n, 'request-params-trigger-aria')}
            title={formatFluentMessage(l10n, 'request-params-trigger-title')}
            onClick={toggle}
            className={cn(
              'h-8 shrink-0 gap-1.5 px-2.5 text-xs',
              isActive &&
                'border-accent-primary/45 bg-accent-primary/10 text-accent-primary hover:bg-accent-primary/15',
            )}
          >
            <SlidersHorizontal
              className={cn('h-3.5 w-3.5 shrink-0', isActive && 'text-accent-primary')}
              aria-hidden="true"
            />
            {summaryBadge !== null ? (
              <span data-chat-request-params-summary="true" className="font-mono text-[11px]">
                {summaryBadge}
              </span>
            ) : (
              <span className="hidden sm:inline">
                {formatFluentMessage(l10n, 'request-params-trigger-label')}
              </span>
            )}
          </Button>
        )}
      </PopoverTrigger>

      <PopoverContent
        align="end"
        className="w-88 max-w-[calc(100vw-2rem)] space-y-3"
        aria-label={formatFluentMessage(l10n, 'request-params-trigger-aria')}
      >
        <div
          data-chat-request-params-popover="true"
          data-request-params-scope={scope}
          className="space-y-3"
        >
          {/* Scope Header */}
          <div className="space-y-2 border-b border-border-subtle pb-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-primary">
                <SlidersHorizontal
                  className="h-3.5 w-3.5 shrink-0 text-accent-primary"
                  aria-hidden="true"
                />
                <span>
                  {formatFluentMessage(
                    l10n,
                    scope === 'session'
                      ? 'request-params-scope-session-title'
                      : 'request-params-scope-global-title',
                  )}
                </span>
              </div>
              <Badge variant={hasSessionOverrides || isActive ? 'accent' : 'muted'}>
                {formatFluentMessage(
                  l10n,
                  scope === 'session'
                    ? hasSessionOverrides
                      ? 'request-params-status-overridden'
                      : 'request-params-status-following-global'
                    : hasGlobalDefaults
                      ? 'request-params-status-custom-global'
                      : 'request-params-status-model-default',
                )}
              </Badge>
            </div>

            {scope === 'session' ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy || !hasSessionOverrides}
                  data-request-params-reset-global="true"
                  className="h-6 px-2 text-[11px]"
                  onClick={() => {
                    setValidationError(null);
                    void onSaveParams('session', null);
                  }}
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'request-params-reset-to-global')}</span>
                </Button>
                {onPromoteToGlobal !== undefined && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    data-request-params-promote-global="true"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => {
                      void handlePromoteToGlobal();
                    }}
                  >
                    <Globe className="h-3 w-3" aria-hidden="true" />
                    <span>{formatFluentMessage(l10n, 'request-params-promote-to-global')}</span>
                  </Button>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy || !hasGlobalDefaults}
                  data-request-params-reset-model="true"
                  className="h-6 px-2 text-[11px]"
                  onClick={() => {
                    setValidationError(null);
                    void onSaveParams('global', null);
                  }}
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'request-params-reset-model-default')}</span>
                </Button>
              </div>
            )}
          </div>

          <RequestParamsEditor
            draft={draft}
            disabled={busy}
            compact
            validationError={validationError ?? errorMessage}
            onChangeDraft={(next) => {
              setDraft(next);
              setValidationError(null);
            }}
            onCommitDraft={(next) => {
              void commitDraft(next);
            }}
          />

          <div className="flex items-center justify-end gap-1.5 border-t border-border-subtle pt-2.5">
            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={busy || !isDirty}
              data-request-params-apply="true"
              className="h-7 px-3 text-xs"
              onClick={() => {
                void commitDraft(draft);
              }}
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'request-params-apply-btn')}</span>
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
