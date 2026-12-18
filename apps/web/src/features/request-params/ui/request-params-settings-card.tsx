import { useLocalization } from '@fluent/react';
import type { LlmGenerationParams } from '@virtualism/shared';
import { Check, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import type { TavernRpcClient } from '../../../shared/rpc-client.ts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../../shared/ui.ts';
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

export interface RequestParamsSettingsCardProps {
  readonly rpc: TavernRpcClient;
  readonly busy?: boolean;
}

/**
 * Global Default Request Parameters card mounted inside Settings -> Models & Providers.
 */
export function RequestParamsSettingsCard({
  rpc,
  busy: externalBusy = false,
}: RequestParamsSettingsCardProps) {
  const { l10n } = useLocalization();
  const [globalDefaults, setGlobalDefaults] = useState<LlmGenerationParams>({});
  const [draft, setDraft] = useState<RequestParamsDraft>(() => createRequestParamsDraft({}));
  const [saving, setSaving] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  const loadDefaults = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      const res = await rpc.call('models/getGenerationParams', {}, signal);
      if (signal?.aborted) {
        return;
      }
      if (res.ok) {
        setGlobalDefaults(res.value.globalDefaults);
        setDraft(createRequestParamsDraft(res.value.globalDefaults));
      }
    },
    [rpc],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadDefaults(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadDefaults]);

  const busy = externalBusy || saving;
  const hasGlobal = hasActiveGenerationParams(globalDefaults);

  const activeBadgeLabel = useMemo(() => {
    const parts: string[] = [];
    if (globalDefaults.temperature !== undefined) {
      parts.push(
        formatFluentMessage(l10n, 'request-params-badge-temp', {
          value: formatTemperatureDisplay(globalDefaults.temperature),
        }),
      );
    }
    if (globalDefaults.maxTokens !== undefined) {
      parts.push(formatCompactTokenCount(globalDefaults.maxTokens));
    }
    if (
      globalDefaults.stopSequences !== undefined &&
      globalDefaults.stopSequences.length > 0 &&
      parts.length === 0
    ) {
      parts.push(
        formatFluentMessage(l10n, 'request-params-badge-stop', {
          count: globalDefaults.stopSequences.length,
        }),
      );
    }
    return parts.length > 0 ? parts.join(' · ') : null;
  }, [l10n, globalDefaults]);

  const draftPreview = useMemo(() => buildGenerationParamsFromDraft(draft), [draft]);
  const isDirty = useMemo(() => {
    if (!draftPreview.ok) {
      return true;
    }
    return !areGenerationParamsEqual(draftPreview.params, globalDefaults);
  }, [draftPreview, globalDefaults]);

  const handleSave = async (): Promise<void> => {
    const built = buildGenerationParamsFromDraft(draft);
    if (!built.ok) {
      setValidationError(formatFluentMessage(l10n, validationErrorMessageId(built.errorCode)));
      return;
    }
    setSaving(true);
    setValidationError(null);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const res = await rpc.call('models/setGenerationParams', {
        scope: 'global',
        params: hasActiveGenerationParams(built.params) ? built.params : null,
      });
      if (!res.ok) {
        setErrorMessage(
          formatFluentMessage(l10n, 'request-params-settings-error', {
            message: res.error.message || res.error.code,
          }),
        );
        return;
      }
      setGlobalDefaults(res.value.globalDefaults);
      setDraft(createRequestParamsDraft(res.value.globalDefaults));
      setNoticeMessage(formatFluentMessage(l10n, 'request-params-settings-saved'));
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async (): Promise<void> => {
    setSaving(true);
    setValidationError(null);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const res = await rpc.call('models/setGenerationParams', {
        scope: 'global',
        params: null,
      });
      if (!res.ok) {
        setErrorMessage(
          formatFluentMessage(l10n, 'request-params-settings-error', {
            message: res.error.message || res.error.code,
          }),
        );
        return;
      }
      setGlobalDefaults(res.value.globalDefaults);
      setDraft(createRequestParamsDraft(res.value.globalDefaults));
      setNoticeMessage(formatFluentMessage(l10n, 'request-params-settings-reset-saved'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card data-request-params-settings-card="true">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2">
              <SlidersHorizontal
                className="h-4 w-4 shrink-0 text-accent-primary"
                aria-hidden="true"
              />
              <CardTitle>{formatFluentMessage(l10n, 'request-params-settings-title')}</CardTitle>
            </div>
            <CardDescription>
              {formatFluentMessage(l10n, 'request-params-settings-desc')}
            </CardDescription>
          </div>
          <Badge variant={activeBadgeLabel !== null ? 'accent' : 'muted'} className="font-mono">
            {activeBadgeLabel ?? formatFluentMessage(l10n, 'request-params-status-model-default')}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {errorMessage !== null && (
          <div
            role="alert"
            data-request-params-settings-error="true"
            className="rounded-lg border border-status-danger/40 bg-status-danger/10 px-3 py-2 text-xs text-status-danger"
          >
            {errorMessage}
          </div>
        )}

        {noticeMessage !== null && (
          <div
            data-request-params-settings-notice="true"
            className="rounded-lg border border-status-success/40 bg-status-success/10 px-3 py-2 text-xs text-status-success"
          >
            {noticeMessage}
          </div>
        )}

        <RequestParamsEditor
          draft={draft}
          disabled={busy}
          validationError={validationError}
          onChangeDraft={(next) => {
            setDraft(next);
            setValidationError(null);
            setNoticeMessage(null);
          }}
        />

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy || !hasGlobal}
            data-request-params-settings-reset="true"
            onClick={() => {
              void handleReset();
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'request-params-reset-model-default')}</span>
          </Button>

          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={busy || !isDirty}
            data-request-params-settings-save="true"
            onClick={() => {
              void handleSave();
            }}
          >
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'request-params-settings-save')}</span>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
