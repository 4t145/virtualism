import { useLocalization } from '@fluent/react';
import {
  AUTO_IMAGE_ROUTE_ID,
  formatImageModelMention,
  IMAGE_ASPECT_RATIOS,
  type ImageAspectRatio,
  type ImageGenConfigSnapshot,
  type ImageGenRouteStatus,
  type ImageProviderProtocol,
} from '@virtualism/shared';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Image as ImageIcon,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import type { TavernRpcClient } from '../../../shared/rpc-client.ts';
import { Button } from '../../../shared/ui/button.tsx';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../../shared/ui/card.tsx';
import { cn } from '../../../shared/ui/cn.ts';
import { Badge, Input, Textarea } from '../../../shared/ui/input.tsx';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../shared/ui/select.tsx';
import { Switch } from '../../../shared/ui/switch.tsx';
import { useTavernShell } from '../../../shared/ui/tavern-context.tsx';
import {
  applyProtocolDefaultsToNewDraft,
  aspectRatioMessageId,
  buildRouteConfigFromDraft,
  COMFYUI_WORKFLOW_PLACEHOLDERS,
  createNewCustomRouteDraft,
  createRouteDraftFromConfig,
  IMAGE_PROTOCOL_METADATA,
  IMAGE_PROVIDER_PROTOCOLS,
  type ImageRouteEditorDraft,
  protocolHintMessageId,
  protocolLabelMessageId,
  validationErrorMessageId,
} from '../model/route-draft.ts';
import { ImageGenDialog } from './image-gen-dialog.tsx';

const UNSET_ASPECT_SENTINEL = '__unset__';

export interface ImageGenSettingsCardProps {
  /** Optional explicit RPC client; defaults to `useTavernShell().rpc` when omitted. */
  readonly rpc?: TavernRpcClient;
  readonly busy?: boolean;
  /** Optional callback writing a credential secret directly into DSH Credential Vault. */
  readonly onSaveCredential?: (ref: string, value: string) => Promise<boolean>;
}

interface ImageGenSettingsCardBodyProps extends Omit<ImageGenSettingsCardProps, 'rpc'> {
  readonly rpc: TavernRpcClient;
}

interface RouteEditorFieldsProps {
  readonly draft: ImageRouteEditorDraft;
  readonly isNewCustom: boolean;
  readonly disabled: boolean;
  readonly canSaveCredential: boolean;
  readonly validationError: string | null;
  readonly onUpdate: (patch: Partial<ImageRouteEditorDraft>) => void;
  readonly onProtocolChange: (protocol: ImageProviderProtocol) => void;
}

function ImageRouteEditorFields({
  draft,
  isNewCustom,
  disabled,
  canSaveCredential,
  validationError,
  onUpdate,
  onProtocolChange,
}: RouteEditorFieldsProps) {
  const { l10n } = useLocalization();
  const meta = IMAGE_PROTOCOL_METADATA[draft.protocol];
  const guideFileInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);
  const [guideImportError, setGuideImportError] = useState<string | null>(null);
  const trimmedGuideLength = draft.promptGuide.trim().length;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleImportPromptGuideFile = async (file: File): Promise<void> => {
    try {
      const text = await file.text();
      if (!mountedRef.current) {
        return;
      }
      setGuideImportError(null);
      onUpdate({ promptGuide: text });
    } catch {
      if (!mountedRef.current) {
        return;
      }
      setGuideImportError(formatFluentMessage(l10n, 'image-gen-field-prompt-guide-import-error'));
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-[11px] leading-relaxed text-fg-muted">
        {formatFluentMessage(l10n, protocolHintMessageId(draft.protocol))}
      </p>

      <div className="grid gap-3 sm:grid-cols-2">
        {isNewCustom && (
          <div className="flex min-w-0 flex-col justify-end gap-1.5">
            <div className="text-xs font-medium text-fg-secondary">
              {formatFluentMessage(l10n, 'image-gen-field-id-label')}
            </div>
            <Input
              data-image-gen-draft-id="true"
              value={draft.id}
              disabled={disabled}
              onChange={(event) => onUpdate({ id: event.target.value })}
              placeholder={formatFluentAttribute(l10n, 'image-gen-field-id-input', 'placeholder')}
              aria-label={formatFluentAttribute(l10n, 'image-gen-field-id-input', 'aria-label')}
              className="font-mono text-xs"
            />
          </div>
        )}

        <div className="flex min-w-0 flex-col justify-end gap-1.5">
          <div className="text-xs font-medium text-fg-secondary">
            {formatFluentMessage(l10n, 'image-gen-field-label-label')}
          </div>
          <Input
            data-image-gen-draft-label="true"
            value={draft.label}
            disabled={disabled}
            onChange={(event) => onUpdate({ label: event.target.value })}
            placeholder={formatFluentAttribute(l10n, 'image-gen-field-label-input', 'placeholder')}
            aria-label={formatFluentAttribute(l10n, 'image-gen-field-label-input', 'aria-label')}
            className="text-xs"
          />
        </div>

        <div className="flex min-w-0 flex-col justify-end gap-1.5">
          <div className="text-xs font-medium text-fg-secondary">
            {formatFluentMessage(l10n, 'image-gen-field-protocol-label')}
          </div>
          <Select
            value={draft.protocol}
            disabled={disabled}
            onValueChange={(nextVal) => {
              const matched = IMAGE_PROVIDER_PROTOCOLS.find((p) => p === nextVal);
              if (matched !== undefined) {
                onProtocolChange(matched);
              }
            }}
          >
            <SelectTrigger
              data-image-gen-draft-protocol="true"
              aria-label={formatFluentMessage(l10n, 'image-gen-field-protocol-aria')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {IMAGE_PROVIDER_PROTOCOLS.map((protocol) => (
                <SelectItem key={protocol} value={protocol}>
                  {formatFluentMessage(l10n, protocolLabelMessageId(protocol))}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex min-w-0 flex-col justify-end gap-1.5">
          <div className="text-xs font-medium text-fg-secondary">
            {formatFluentMessage(l10n, 'image-gen-field-base-url-label')}
          </div>
          <Input
            data-image-gen-draft-base-url="true"
            value={draft.baseUrl}
            disabled={disabled}
            onChange={(event) => onUpdate({ baseUrl: event.target.value })}
            placeholder={formatFluentAttribute(
              l10n,
              'image-gen-field-base-url-input',
              'placeholder',
            )}
            aria-label={formatFluentAttribute(l10n, 'image-gen-field-base-url-input', 'aria-label')}
            className="font-mono text-xs"
          />
        </div>

        <div className="flex min-w-0 flex-col justify-end gap-1.5">
          <div className="text-xs font-medium text-fg-secondary">
            {formatFluentMessage(l10n, 'image-gen-field-model-label')}
          </div>
          <Input
            data-image-gen-draft-model="true"
            value={draft.model}
            disabled={disabled}
            onChange={(event) => onUpdate({ model: event.target.value })}
            placeholder={formatFluentAttribute(l10n, 'image-gen-field-model-input', 'placeholder')}
            aria-label={formatFluentAttribute(l10n, 'image-gen-field-model-input', 'aria-label')}
            className="font-mono text-xs"
          />
        </div>

        <div className="flex min-w-0 flex-col justify-end gap-1.5">
          <div className="text-xs font-medium text-fg-secondary">
            {formatFluentMessage(l10n, 'image-gen-field-api-key-env-label')}
          </div>
          <Input
            data-image-gen-draft-api-key-env="true"
            value={draft.apiKeyEnv}
            disabled={disabled}
            onChange={(event) => onUpdate({ apiKeyEnv: event.target.value })}
            placeholder={formatFluentAttribute(
              l10n,
              'image-gen-field-api-key-env-input',
              'placeholder',
            )}
            aria-label={formatFluentAttribute(
              l10n,
              'image-gen-field-api-key-env-input',
              'aria-label',
            )}
            className="font-mono text-xs"
          />
        </div>

        {canSaveCredential && (
          <div className="flex min-w-0 flex-col justify-end gap-1.5">
            <div className="text-xs font-medium text-fg-secondary">
              {formatFluentMessage(l10n, 'image-gen-field-secret-label')}
            </div>
            <Input
              type="password"
              data-image-gen-draft-secret="true"
              value={draft.secretValue}
              disabled={disabled || draft.apiKeyEnv.trim().length === 0}
              onChange={(event) => onUpdate({ secretValue: event.target.value })}
              placeholder={formatFluentAttribute(
                l10n,
                'image-gen-field-secret-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(l10n, 'image-gen-field-secret-input', 'aria-label')}
              className="font-mono text-xs"
            />
          </div>
        )}

        <div className="flex min-w-0 flex-col justify-end gap-1.5">
          <div className="text-xs font-medium text-fg-secondary">
            {formatFluentMessage(l10n, 'image-gen-field-aspect-label')}
          </div>
          <Select
            value={
              draft.defaultAspectRatio === '' ? UNSET_ASPECT_SENTINEL : draft.defaultAspectRatio
            }
            disabled={disabled}
            onValueChange={(nextVal) => {
              if (nextVal === UNSET_ASPECT_SENTINEL) {
                onUpdate({ defaultAspectRatio: '' });
                return;
              }
              const matched = IMAGE_ASPECT_RATIOS.find((ratio) => ratio === nextVal);
              if (matched !== undefined) {
                onUpdate({ defaultAspectRatio: matched });
              }
            }}
          >
            <SelectTrigger
              data-image-gen-draft-aspect="true"
              aria-label={formatFluentMessage(l10n, 'image-gen-field-aspect-aria')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={UNSET_ASPECT_SENTINEL}>
                {formatFluentMessage(l10n, 'image-gen-field-aspect-unset')}
              </SelectItem>
              {IMAGE_ASPECT_RATIOS.map((ratio: ImageAspectRatio) => (
                <SelectItem key={ratio} value={ratio}>
                  {formatFluentMessage(l10n, aspectRatioMessageId(ratio))}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {meta.supportsWorkflowTemplate && (
        <div className="space-y-3">
          <div className="space-y-1.5" data-image-gen-workflow-section="true">
            <div className="text-xs font-medium text-fg-secondary">
              {formatFluentMessage(l10n, 'image-gen-field-workflow-label')}
            </div>
            <p className="text-[11px] text-fg-muted">
              {formatFluentMessage(l10n, 'image-gen-field-workflow-hint')}
            </p>
            <div className="flex flex-wrap gap-1">
              {COMFYUI_WORKFLOW_PLACEHOLDERS.map((token) => (
                <Badge key={token} variant="muted" className="font-mono text-[10px]">
                  {token}
                </Badge>
              ))}
            </div>
            <Textarea
              data-image-gen-draft-workflow="true"
              rows={5}
              value={draft.workflowTemplateJson}
              disabled={disabled}
              onChange={(event) => onUpdate({ workflowTemplateJson: event.target.value })}
              placeholder={formatFluentAttribute(
                l10n,
                'image-gen-field-workflow-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(
                l10n,
                'image-gen-field-workflow-input',
                'aria-label',
              )}
              className="font-mono text-xs"
            />
          </div>

          <div className="space-y-1.5" data-image-gen-reference-workflow-section="true">
            <div className="text-xs font-medium text-fg-secondary">
              {formatFluentMessage(l10n, 'image-gen-field-ref-workflow-label')}
            </div>
            <p className="text-[11px] text-fg-muted">
              {formatFluentMessage(l10n, 'image-gen-field-ref-workflow-hint')}
            </p>
            <Textarea
              data-image-gen-draft-reference-workflow="true"
              rows={5}
              value={draft.referenceWorkflowTemplateJson}
              disabled={disabled}
              onChange={(event) => onUpdate({ referenceWorkflowTemplateJson: event.target.value })}
              placeholder={formatFluentAttribute(
                l10n,
                'image-gen-field-ref-workflow-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(
                l10n,
                'image-gen-field-ref-workflow-input',
                'aria-label',
              )}
              className="font-mono text-xs"
            />
          </div>
        </div>
      )}

      <div className="space-y-1.5" data-image-gen-prompt-guide-section="true">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="text-xs font-medium text-fg-secondary">
              {formatFluentMessage(l10n, 'image-gen-field-prompt-guide-label')}
            </div>
            {trimmedGuideLength > 0 && (
              <Badge
                variant="muted"
                data-image-gen-prompt-guide-count="true"
                className="font-mono text-[10px]"
              >
                {formatFluentMessage(l10n, 'image-gen-field-prompt-guide-char-count', {
                  count: trimmedGuideLength,
                })}
              </Badge>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <input
              ref={guideFileInputRef}
              type="file"
              accept=".md,.markdown,.txt,text/markdown,text/plain"
              data-image-gen-import-guide-input="true"
              className="sr-only"
              disabled={disabled}
              aria-label={formatFluentMessage(l10n, 'image-gen-field-prompt-guide-import-aria')}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file === undefined) {
                  return;
                }
                void handleImportPromptGuideFile(file);
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-image-gen-import-guide-btn="true"
              disabled={disabled}
              onClick={() => {
                guideFileInputRef.current?.click();
              }}
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'image-gen-field-prompt-guide-import-btn')}</span>
            </Button>
            {draft.promptGuide.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-image-gen-clear-guide-btn="true"
                disabled={disabled}
                onClick={() => {
                  setGuideImportError(null);
                  onUpdate({ promptGuide: '' });
                }}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'image-gen-field-prompt-guide-clear-btn')}</span>
              </Button>
            )}
          </div>
        </div>
        <p className="text-[11px] leading-relaxed text-fg-muted">
          {formatFluentMessage(l10n, 'image-gen-field-prompt-guide-hint')}
        </p>
        <Textarea
          data-image-gen-draft-prompt-guide="true"
          rows={5}
          value={draft.promptGuide}
          disabled={disabled}
          onChange={(event) => {
            setGuideImportError(null);
            onUpdate({ promptGuide: event.target.value });
          }}
          placeholder={formatFluentAttribute(
            l10n,
            'image-gen-field-prompt-guide-input',
            'placeholder',
          )}
          aria-label={formatFluentAttribute(
            l10n,
            'image-gen-field-prompt-guide-input',
            'aria-label',
          )}
          className="font-mono text-xs"
        />
        {guideImportError !== null && (
          <div
            role="alert"
            data-image-gen-import-guide-error="true"
            className="rounded-lg border border-status-danger/40 bg-status-danger/10 px-3 py-2 text-xs text-status-danger"
          >
            {guideImportError}
          </div>
        )}
      </div>

      {validationError !== null && (
        <div
          role="alert"
          data-image-gen-validation-error="true"
          className="rounded-lg border border-status-danger/40 bg-status-danger/10 px-3 py-2 text-xs text-status-danger"
        >
          {validationError}
        </div>
      )}
    </div>
  );
}

function ImageGenSettingsCardBody({
  rpc,
  busy: externalBusy = false,
  onSaveCredential,
}: ImageGenSettingsCardBodyProps) {
  const { l10n } = useLocalization();

  const [snapshot, setSnapshot] = useState<ImageGenConfigSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  const [expandedRouteId, setExpandedRouteId] = useState<string | null>(null);
  const [routeDrafts, setRouteDrafts] = useState<Readonly<Record<string, ImageRouteEditorDraft>>>(
    {},
  );
  const [routeValidationErrors, setRouteValidationErrors] = useState<
    Readonly<Record<string, string | null>>
  >({});

  const [customFormOpen, setCustomFormOpen] = useState(false);
  const [customDraft, setCustomDraft] = useState<ImageRouteEditorDraft>(() =>
    createNewCustomRouteDraft('openai-images'),
  );
  const [customValidationError, setCustomValidationError] = useState<string | null>(null);

  const [testDialogOpen, setTestDialogOpen] = useState(false);
  const [copiedMentionRouteId, setCopiedMentionRouteId] = useState<string | null>(null);
  const copyResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (copyResetTimerRef.current !== null) {
        clearTimeout(copyResetTimerRef.current);
      }
    },
    [],
  );

  const handleCopyImageModelMention = useCallback((routeId: string): void => {
    const mention = formatImageModelMention(routeId);
    if (typeof navigator !== 'undefined' && navigator.clipboard !== undefined) {
      void navigator.clipboard.writeText(mention).catch(() => undefined);
    }
    setCopiedMentionRouteId(routeId);
    if (copyResetTimerRef.current !== null) {
      clearTimeout(copyResetTimerRef.current);
    }
    copyResetTimerRef.current = setTimeout(() => {
      copyResetTimerRef.current = null;
      setCopiedMentionRouteId((prev) => (prev === routeId ? null : prev));
    }, 2000);
  }, []);

  const loadConfig = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      setLoading(true);
      try {
        const res = await rpc.call('imageGen/getConfig', {}, signal);
        if (signal?.aborted) {
          return;
        }
        if (res.ok) {
          setSnapshot(res.value);
          setErrorMessage(null);
        } else if (res.error.code !== 'RPC_ABORTED') {
          setErrorMessage(res.error.message || res.error.code);
        }
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [rpc],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadConfig(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadConfig]);

  const busy = externalBusy || mutating;

  const effectiveRouteEntry = useMemo(() => {
    if (snapshot?.effectiveRouteId === undefined) {
      return undefined;
    }
    return snapshot.routes.find((entry) => entry.route.id === snapshot.effectiveRouteId);
  }, [snapshot]);

  const handleDefaultRouteChange = async (nextDefaultId: string): Promise<void> => {
    setMutating(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const res = await rpc.call('imageGen/setDefaultRoute', { defaultRouteId: nextDefaultId });
      if (!res.ok) {
        setErrorMessage(res.error.message || res.error.code);
        return;
      }
      setSnapshot(res.value);
      const targetLabel =
        nextDefaultId === AUTO_IMAGE_ROUTE_ID
          ? formatFluentMessage(l10n, 'image-gen-dialog-route-auto')
          : (res.value.routes.find((r) => r.route.id === nextDefaultId)?.route.label ??
            nextDefaultId);
      setNoticeMessage(
        formatFluentMessage(l10n, 'image-gen-settings-notice-default', { target: targetLabel }),
      );
    } finally {
      setMutating(false);
    }
  };

  const handleToggleRouteEnabled = async (
    entry: ImageGenRouteStatus,
    nextEnabled: boolean,
  ): Promise<void> => {
    setMutating(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const res = await rpc.call('imageGen/saveRoute', {
        route: {
          ...entry.route,
          enabled: nextEnabled,
        },
      });
      if (!res.ok) {
        setErrorMessage(res.error.message || res.error.code);
        return;
      }
      setSnapshot(res.value);
      setRouteDrafts((prev) => {
        const existing = prev[entry.route.id];
        if (existing === undefined) {
          return prev;
        }
        return {
          ...prev,
          [entry.route.id]: { ...existing, enabled: nextEnabled },
        };
      });
      setNoticeMessage(
        formatFluentMessage(l10n, 'image-gen-settings-notice-saved', {
          target: entry.route.label,
        }),
      );
    } finally {
      setMutating(false);
    }
  };

  const toggleExpandRoute = (entry: ImageGenRouteStatus): void => {
    const id = entry.route.id;
    if (expandedRouteId === id) {
      setExpandedRouteId(null);
      return;
    }
    setExpandedRouteId(id);
    setRouteDrafts((prev) => ({
      ...prev,
      [id]: createRouteDraftFromConfig(entry.route),
    }));
    setRouteValidationErrors((prev) => ({ ...prev, [id]: null }));
  };

  const updateRouteDraft = (
    entry: ImageGenRouteStatus,
    patch: Partial<ImageRouteEditorDraft>,
  ): void => {
    const id = entry.route.id;
    setRouteDrafts((prev) => {
      const current = prev[id] ?? createRouteDraftFromConfig(entry.route);
      return {
        ...prev,
        [id]: { ...current, ...patch },
      };
    });
    setRouteValidationErrors((prev) => ({ ...prev, [id]: null }));
  };

  const handleSaveExistingRoute = async (
    entry: ImageGenRouteStatus,
    setAsDefault = false,
  ): Promise<void> => {
    const id = entry.route.id;
    const draft = routeDrafts[id] ?? createRouteDraftFromConfig(entry.route);
    const built = buildRouteConfigFromDraft(draft);
    if (!built.ok) {
      setRouteValidationErrors((prev) => ({
        ...prev,
        [id]: formatFluentMessage(l10n, validationErrorMessageId(built.errorCode)),
      }));
      return;
    }

    setMutating(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const trimmedSecret = draft.secretValue.trim();
      const targetEnv = built.value.apiKeyEnv;
      if (trimmedSecret.length > 0 && targetEnv !== undefined && onSaveCredential !== undefined) {
        const credSaved = await onSaveCredential(targetEnv, trimmedSecret);
        if (!credSaved) {
          return;
        }
      }

      const res = await rpc.call('imageGen/saveRoute', {
        route: built.value,
        ...(setAsDefault ? { setAsDefault: true } : {}),
      });
      if (!res.ok) {
        setErrorMessage(res.error.message || res.error.code);
        return;
      }

      setSnapshot(res.value);
      const updated = res.value.routes.find((r) => r.route.id === id);
      if (updated !== undefined) {
        setRouteDrafts((prev) => ({
          ...prev,
          [id]: createRouteDraftFromConfig(updated.route),
        }));
      }
      setNoticeMessage(
        formatFluentMessage(l10n, 'image-gen-settings-notice-saved', {
          target: built.value.label,
        }),
      );
    } finally {
      setMutating(false);
    }
  };

  const handleDeleteOrResetRoute = async (entry: ImageGenRouteStatus): Promise<void> => {
    setMutating(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const res = await rpc.call('imageGen/deleteRoute', { routeId: entry.route.id });
      if (!res.ok) {
        setErrorMessage(res.error.message || res.error.code);
        return;
      }
      setSnapshot(res.value);
      if (!entry.builtin && expandedRouteId === entry.route.id) {
        setExpandedRouteId(null);
      } else {
        const refreshed = res.value.routes.find((r) => r.route.id === entry.route.id);
        if (refreshed !== undefined) {
          setRouteDrafts((prev) => ({
            ...prev,
            [entry.route.id]: createRouteDraftFromConfig(refreshed.route),
          }));
        }
      }
      setNoticeMessage(
        formatFluentMessage(
          l10n,
          entry.builtin ? 'image-gen-settings-notice-reset' : 'image-gen-settings-notice-deleted',
          { target: entry.route.label },
        ),
      );
    } finally {
      setMutating(false);
    }
  };

  const handleSaveCustomRoute = async (): Promise<void> => {
    const built = buildRouteConfigFromDraft(customDraft);
    if (!built.ok) {
      setCustomValidationError(
        formatFluentMessage(l10n, validationErrorMessageId(built.errorCode)),
      );
      return;
    }

    setMutating(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    setCustomValidationError(null);
    try {
      const trimmedSecret = customDraft.secretValue.trim();
      const targetEnv = built.value.apiKeyEnv;
      if (trimmedSecret.length > 0 && targetEnv !== undefined && onSaveCredential !== undefined) {
        const credSaved = await onSaveCredential(targetEnv, trimmedSecret);
        if (!credSaved) {
          return;
        }
      }

      const res = await rpc.call('imageGen/saveRoute', { route: built.value });
      if (!res.ok) {
        setErrorMessage(res.error.message || res.error.code);
        return;
      }
      setSnapshot(res.value);
      setCustomFormOpen(false);
      setCustomDraft(createNewCustomRouteDraft('openai-images'));
      setNoticeMessage(
        formatFluentMessage(l10n, 'image-gen-settings-notice-saved', {
          target: built.value.label,
        }),
      );
    } finally {
      setMutating(false);
    }
  };

  return (
    <Card data-image-gen-settings-card="true">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2">
              <ImageIcon className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
              <CardTitle>{formatFluentMessage(l10n, 'image-gen-settings-title')}</CardTitle>
            </div>
            <CardDescription>
              {formatFluentMessage(l10n, 'image-gen-settings-desc')}
            </CardDescription>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-image-gen-open-test="true"
              className="shrink-0 whitespace-nowrap"
              onClick={() => setTestDialogOpen(true)}
            >
              <Sparkles className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'image-gen-settings-test-btn')}</span>
            </Button>
            <Button
              type="button"
              variant={customFormOpen ? 'secondary' : 'default'}
              size="sm"
              data-image-gen-open-custom="true"
              className="shrink-0 whitespace-nowrap"
              onClick={() => {
                setCustomFormOpen((prev) => !prev);
                setCustomValidationError(null);
              }}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'image-gen-settings-add-route-btn')}</span>
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {errorMessage !== null && (
          <div
            role="alert"
            data-image-gen-settings-error="true"
            className="rounded-lg border border-status-danger/40 bg-status-danger/10 px-3 py-2 text-xs text-status-danger"
          >
            {formatFluentMessage(l10n, 'image-gen-settings-error-banner', {
              message: errorMessage,
            })}
          </div>
        )}

        {noticeMessage !== null && (
          <div
            data-image-gen-settings-notice="true"
            className="rounded-lg border border-status-success/40 bg-status-success/10 px-3 py-2 text-xs text-status-success"
          >
            {noticeMessage}
          </div>
        )}

        {/* Default route selector */}
        {snapshot !== null && (
          <div className="flex flex-col gap-2 rounded-lg border border-border-subtle bg-surface-canvas p-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="text-xs font-medium text-fg-secondary">
                {formatFluentMessage(l10n, 'image-gen-settings-default-route-label')}
              </div>
              <Select
                value={snapshot.defaultRouteId}
                disabled={busy}
                onValueChange={(nextId) => {
                  void handleDefaultRouteChange(nextId);
                }}
              >
                <SelectTrigger
                  data-image-gen-default-route="true"
                  aria-label={formatFluentMessage(l10n, 'image-gen-settings-default-route-aria')}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={AUTO_IMAGE_ROUTE_ID}>
                    {formatFluentMessage(l10n, 'image-gen-dialog-route-auto')}
                  </SelectItem>
                  {snapshot.routes.map((entry) => (
                    <SelectItem key={entry.route.id} value={entry.route.id}>
                      {entry.route.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex shrink-0 items-center pb-1">
              {effectiveRouteEntry !== undefined ? (
                <Badge variant="success" data-image-gen-effective-badge="true">
                  {formatFluentMessage(l10n, 'image-gen-settings-effective-badge', {
                    route: effectiveRouteEntry.route.label,
                  })}
                </Badge>
              ) : (
                <Badge variant="warning" data-image-gen-effective-badge="true">
                  {formatFluentMessage(l10n, 'image-gen-settings-no-effective-badge')}
                </Badge>
              )}
            </div>
          </div>
        )}

        {/* Collapsible "+ Add Custom Route" form */}
        {customFormOpen && (
          <div
            data-image-gen-custom-form="true"
            className="space-y-3 rounded-xl border border-accent-primary/40 bg-surface-panel/70 p-4"
          >
            <div className="space-y-0.5">
              <div className="text-sm font-semibold text-fg-primary">
                {formatFluentMessage(l10n, 'image-gen-custom-form-title')}
              </div>
              <p className="text-xs text-fg-secondary">
                {formatFluentMessage(l10n, 'image-gen-custom-form-desc')}
              </p>
            </div>

            <ImageRouteEditorFields
              draft={customDraft}
              isNewCustom={true}
              disabled={busy}
              canSaveCredential={onSaveCredential !== undefined}
              validationError={customValidationError}
              onUpdate={(patch) => {
                setCustomDraft((prev) => ({ ...prev, ...patch }));
                setCustomValidationError(null);
              }}
              onProtocolChange={(nextProtocol) => {
                setCustomDraft((prev) => applyProtocolDefaultsToNewDraft(prev, nextProtocol));
                setCustomValidationError(null);
              }}
            />

            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => {
                  setCustomFormOpen(false);
                  setCustomValidationError(null);
                }}
              >
                {formatFluentMessage(l10n, 'common-action-cancel')}
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                data-image-gen-custom-save-btn="true"
                disabled={busy}
                onClick={() => {
                  void handleSaveCustomRoute();
                }}
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'image-gen-route-save-btn')}</span>
              </Button>
            </div>
          </div>
        )}

        {/* Route List */}
        {loading && snapshot === null ? (
          <p className="rounded-lg border border-border-subtle bg-surface-canvas px-4 py-3 text-xs text-fg-muted">
            {formatFluentMessage(l10n, 'image-gen-settings-loading')}
          </p>
        ) : snapshot === null || snapshot.routes.length === 0 ? (
          <p className="rounded-lg border border-border-subtle bg-surface-canvas px-4 py-3 text-xs text-fg-muted">
            {formatFluentMessage(l10n, 'image-gen-settings-empty')}
          </p>
        ) : (
          <div className="space-y-2">
            {snapshot.routes.map((entry) => {
              const id = entry.route.id;
              const expanded = expandedRouteId === id;
              const draft = routeDrafts[id] ?? createRouteDraftFromConfig(entry.route);
              const validationError = routeValidationErrors[id] ?? null;
              const isSelectedDefault = snapshot.defaultRouteId === id;
              const isEffective = snapshot.effectiveRouteId === id;
              const mentionHandle = formatImageModelMention(id);
              const isMentionCopied = copiedMentionRouteId === id;

              return (
                <div
                  key={id}
                  data-image-gen-route-row={id}
                  className={cn(
                    'rounded-lg border bg-surface-canvas transition-colors',
                    entry.ready ? 'border-accent-primary/40' : 'border-border-subtle',
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-fg-primary">
                        {entry.route.label}
                      </span>
                      <button
                        type="button"
                        data-copy-image-model-mention={id}
                        aria-label={formatFluentMessage(
                          l10n,
                          isMentionCopied
                            ? 'image-gen-route-mention-copied-aria'
                            : 'image-gen-route-mention-copy-aria',
                          { mention: mentionHandle },
                        )}
                        title={formatFluentMessage(
                          l10n,
                          isMentionCopied
                            ? 'image-gen-route-mention-copied-title'
                            : 'image-gen-route-mention-copy-title',
                          { mention: mentionHandle },
                        )}
                        onClick={() => handleCopyImageModelMention(id)}
                        className={cn(
                          'inline-flex max-w-full items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[11px] transition-colors cursor-pointer',
                          isMentionCopied
                            ? 'border-status-success/50 bg-status-success/10 text-status-success'
                            : 'border-border-subtle bg-surface-panel text-fg-secondary hover:border-accent-primary/50 hover:text-accent-primary',
                        )}
                      >
                        <span className="truncate">{mentionHandle}</span>
                        {isMentionCopied ? (
                          <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3 w-3 shrink-0 opacity-75" aria-hidden="true" />
                        )}
                      </button>
                      <Badge variant="muted">
                        {formatFluentMessage(l10n, protocolLabelMessageId(entry.route.protocol))}
                      </Badge>
                      {!entry.route.enabled ? (
                        <Badge variant="muted">
                          {formatFluentMessage(l10n, 'image-gen-badge-disabled')}
                        </Badge>
                      ) : entry.ready ? (
                        <Badge variant="success">
                          {formatFluentMessage(l10n, 'image-gen-badge-ready')}
                        </Badge>
                      ) : (
                        <Badge variant="warning">
                          {formatFluentMessage(l10n, 'image-gen-badge-missing-cred')}
                        </Badge>
                      )}
                      {entry.route.apiKeyEnv !== undefined ? (
                        <Badge variant={entry.credentialConfigured ? 'accent' : 'muted'}>
                          {entry.route.apiKeyEnv}
                        </Badge>
                      ) : (
                        <Badge variant="muted">
                          {formatFluentMessage(l10n, 'image-gen-badge-keyless')}
                        </Badge>
                      )}
                      {!entry.builtin && (
                        <Badge variant="accent">
                          {formatFluentMessage(l10n, 'image-gen-badge-custom')}
                        </Badge>
                      )}
                      {(isSelectedDefault || isEffective) && (
                        <Badge variant="accent">
                          {formatFluentMessage(l10n, 'image-gen-badge-default')}
                        </Badge>
                      )}
                      {entry.route.promptGuide !== undefined &&
                        entry.route.promptGuide.length > 0 && (
                          <Badge variant="muted" data-image-route-has-prompt-guide={id}>
                            {formatFluentMessage(l10n, 'image-gen-badge-prompt-guide')}
                          </Badge>
                        )}
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <Switch
                        data-image-gen-route-toggle={id}
                        checked={entry.route.enabled}
                        disabled={busy}
                        aria-label={formatFluentMessage(l10n, 'image-gen-route-toggle-aria', {
                          label: entry.route.label,
                        })}
                        onCheckedChange={(checked) => {
                          void handleToggleRouteEnabled(entry, checked);
                        }}
                      />
                      <Button
                        type="button"
                        variant={expanded ? 'secondary' : 'outline'}
                        size="sm"
                        data-image-gen-route-edit={id}
                        className="shrink-0 whitespace-nowrap"
                        onClick={() => toggleExpandRoute(entry)}
                      >
                        {expanded ? (
                          <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {formatFluentMessage(
                            l10n,
                            expanded ? 'image-gen-route-collapse-btn' : 'image-gen-route-edit-btn',
                          )}
                        </span>
                      </Button>
                    </div>
                  </div>

                  {expanded && (
                    <div
                      data-image-gen-route-editor={id}
                      className="space-y-3.5 border-t border-border-subtle bg-surface-panel/60 p-3.5"
                    >
                      <ImageRouteEditorFields
                        draft={draft}
                        isNewCustom={false}
                        disabled={busy}
                        canSaveCredential={onSaveCredential !== undefined}
                        validationError={validationError}
                        onUpdate={(patch) => updateRouteDraft(entry, patch)}
                        onProtocolChange={(nextProtocol) =>
                          updateRouteDraft(entry, {
                            protocol: nextProtocol,
                            ...(nextProtocol !== 'comfyui' ? { workflowTemplateJson: '' } : {}),
                          })
                        }
                      />

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            variant="default"
                            size="sm"
                            data-image-gen-route-save={id}
                            className="shrink-0 whitespace-nowrap"
                            disabled={busy}
                            onClick={() => {
                              void handleSaveExistingRoute(entry, false);
                            }}
                          >
                            {formatFluentMessage(l10n, 'image-gen-route-save-btn')}
                          </Button>
                          {!isSelectedDefault && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              data-image-gen-route-set-default={id}
                              className="shrink-0 whitespace-nowrap"
                              disabled={busy}
                              onClick={() => {
                                void handleSaveExistingRoute(entry, true);
                              }}
                            >
                              {formatFluentMessage(l10n, 'image-gen-route-set-default-btn')}
                            </Button>
                          )}
                        </div>

                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          data-image-gen-route-delete={id}
                          className="shrink-0 whitespace-nowrap"
                          disabled={busy}
                          onClick={() => {
                            void handleDeleteOrResetRoute(entry);
                          }}
                        >
                          {entry.builtin ? (
                            <RotateCcw
                              className="h-3.5 w-3.5 text-fg-secondary"
                              aria-hidden="true"
                            />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5 text-status-danger" aria-hidden="true" />
                          )}
                          <span>
                            {formatFluentMessage(
                              l10n,
                              entry.builtin
                                ? 'image-gen-route-reset-btn'
                                : 'image-gen-route-delete-btn',
                            )}
                          </span>
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>

      <ImageGenDialog
        open={testDialogOpen}
        onOpenChange={setTestDialogOpen}
        rpc={rpc}
        defaultTags={['settings-test']}
      />
    </Card>
  );
}

function ShellBoundImageGenSettingsCard(props: Omit<ImageGenSettingsCardProps, 'rpc'>) {
  const { rpc } = useTavernShell();
  return <ImageGenSettingsCardBody {...props} rpc={rpc} />;
}

/**
 * Settings management card for Virtualism's universal image generation routes across
 * all 5 protocols (`google-gemini`, `openai-images`, `dashscope-async`, `sd-webui`, `comfyui`).
 */
export function ImageGenSettingsCard({ rpc, ...rest }: ImageGenSettingsCardProps) {
  if (rpc !== undefined) {
    return <ImageGenSettingsCardBody {...rest} rpc={rpc} />;
  }
  return <ShellBoundImageGenSettingsCard {...rest} />;
}
