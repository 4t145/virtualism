import { useLocalization } from '@fluent/react';
import { Brain, Cpu } from 'lucide-react';
import {
  RequestParamsPopover,
  type RequestParamsPopoverProps,
} from '../../../features/request-params.ts';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import type { SelectedModelRoute } from '../../../shared/story-ui.ts';
import {
  Button,
  cn,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '../../../shared/ui.ts';

const MODEL_OPTION_SEPARATOR = '\u001f';

export interface ChatModelReasoningEffort {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
}

export interface ChatModelReasoningMeta {
  readonly efforts: readonly ChatModelReasoningEffort[];
  readonly defaultEffort?: string;
}

export interface ChatModelCatalogModel {
  readonly id: string;
  readonly name: string;
  readonly reasoning?: ChatModelReasoningMeta;
}

export interface ChatModelCatalogGroup {
  readonly id: string;
  readonly name: string;
  readonly models: readonly ChatModelCatalogModel[];
}

export interface ChatModelCatalogSnapshot {
  readonly defaultProvider: string;
  readonly defaultModel: string;
  readonly defaultReasoningEffort?: string;
  readonly groups: readonly ChatModelCatalogGroup[];
}

export function encodeModelOptionValue(provider: string, model: string): string {
  return `${provider}${MODEL_OPTION_SEPARATOR}${model}`;
}

export function decodeModelOptionValue(
  encoded: string,
): { readonly provider: string; readonly model: string } | null {
  const sepIdx = encoded.indexOf(MODEL_OPTION_SEPARATOR);
  if (sepIdx <= 0 || sepIdx >= encoded.length - 1) {
    return null;
  }
  return {
    provider: encoded.slice(0, sepIdx),
    model: encoded.slice(sepIdx + 1),
  };
}

export function findCatalogModel(
  catalog: Readonly<ChatModelCatalogSnapshot>,
  providerId: string,
  modelId: string,
): {
  readonly group: ChatModelCatalogGroup;
  readonly model: ChatModelCatalogModel;
} | null {
  const group = catalog.groups.find((g) => g.id === providerId);
  if (group === undefined) {
    return null;
  }
  const model = group.models.find((m) => m.id === modelId);
  if (model === undefined) {
    return null;
  }
  return { group, model };
}

/**
 * Validates a preferred reasoning effort against the target model's declared efforts.
 * Returns `undefined` when the model does not expose configurable reasoning efforts so
 * the host never receives an unsupported `reasoningEffort`.
 */
export function resolveEffortForModel(
  modelInfo: Readonly<ChatModelCatalogModel> | undefined,
  preferredEffort: string | undefined,
): string | undefined {
  const reasoning = modelInfo?.reasoning;
  if (reasoning === undefined || reasoning.efforts.length === 0) {
    return undefined;
  }
  if (
    preferredEffort !== undefined &&
    reasoning.efforts.some((effort) => effort.id === preferredEffort)
  ) {
    return preferredEffort;
  }
  if (
    reasoning.defaultEffort !== undefined &&
    reasoning.efforts.some((effort) => effort.id === reasoning.defaultEffort)
  ) {
    return reasoning.defaultEffort;
  }
  return reasoning.efforts[0]?.id;
}

export function resolveActiveModelSelection(
  catalog: Readonly<ChatModelCatalogSnapshot>,
  optimistic: Readonly<SelectedModelRoute> | undefined,
  sessionModel: Readonly<SelectedModelRoute> | undefined,
): SelectedModelRoute | null {
  const candidates: SelectedModelRoute[] = [];
  if (optimistic !== undefined) {
    candidates.push(optimistic);
  }
  if (sessionModel !== undefined) {
    candidates.push(sessionModel);
  }
  if (catalog.defaultProvider.length > 0 && catalog.defaultModel.length > 0) {
    candidates.push({
      provider: catalog.defaultProvider,
      model: catalog.defaultModel,
      ...(catalog.defaultReasoningEffort !== undefined
        ? { reasoningEffort: catalog.defaultReasoningEffort }
        : {}),
    });
  }

  for (const candidate of candidates) {
    const matched = findCatalogModel(catalog, candidate.provider, candidate.model);
    if (matched !== null) {
      const effort = resolveEffortForModel(matched.model, candidate.reasoningEffort);
      return {
        provider: matched.group.id,
        model: matched.model.id,
        ...(effort !== undefined ? { reasoningEffort: effort } : {}),
      };
    }
  }

  for (const group of catalog.groups) {
    const firstModel = group.models[0];
    if (firstModel !== undefined) {
      const effort = resolveEffortForModel(firstModel, undefined);
      return {
        provider: group.id,
        model: firstModel.id,
        ...(effort !== undefined ? { reasoningEffort: effort } : {}),
      };
    }
  }

  return null;
}

export interface ChatModelToolbarProps {
  readonly catalog: Readonly<ChatModelCatalogSnapshot> | null;
  readonly activeSelection: Readonly<SelectedModelRoute> | null;
  readonly disabled?: boolean;
  readonly onSelectModel: (provider: string, model: string) => void;
  readonly onSelectEffort: (effortId: string) => void;
  readonly onOpenModelSettings: () => void;
  readonly requestParams?: RequestParamsPopoverProps;
  readonly className?: string;
}

/**
 * Compact top-bar live Model + Thinking Effort (`思考强度`) + Request Parameters toolbar
 * shared by active conversation headers and the Story Launcher header.
 */
export function ChatModelToolbar({
  catalog,
  activeSelection,
  disabled = false,
  onSelectModel,
  onSelectEffort,
  onOpenModelSettings,
  requestParams,
  className,
}: ChatModelToolbarProps) {
  const { l10n } = useLocalization();

  if (catalog === null) {
    return null;
  }

  const routableGroups = catalog.groups.filter((group) => group.models.length > 0);
  if (routableGroups.length === 0) {
    return (
      <Button variant="outline" size="sm" className="h-8 text-xs" onClick={onOpenModelSettings}>
        <Cpu className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
        <span>{formatFluentMessage(l10n, 'chat-page-configure-models')}</span>
      </Button>
    );
  }

  if (activeSelection === null) {
    return null;
  }

  const activeEntry = findCatalogModel(catalog, activeSelection.provider, activeSelection.model);
  const encodedActiveModel = encodeModelOptionValue(
    activeSelection.provider,
    activeSelection.model,
  );
  const efforts = activeEntry?.model.reasoning?.efforts ?? [];
  const hasConfigurableReasoning = efforts.length > 0;
  const activeEffort = resolveEffortForModel(activeEntry?.model, activeSelection.reasoningEffort);
  const activeTriggerTitle =
    activeEntry !== null ? `${activeEntry.group.name} · ${activeEntry.model.name}` : undefined;

  return (
    <div data-chat-model-toolbar="true" className={cn('flex items-center gap-1.5', className)}>
      <Select
        value={encodedActiveModel}
        disabled={disabled}
        onValueChange={(value) => {
          const decoded = decodeModelOptionValue(value);
          if (decoded !== null) {
            onSelectModel(decoded.provider, decoded.model);
          }
        }}
      >
        <SelectTrigger
          data-chat-model-select="true"
          aria-label={formatFluentMessage(l10n, 'chat-model-select-aria')}
          {...(activeTriggerTitle !== undefined ? { title: activeTriggerTitle } : {})}
          className="h-8 w-auto min-w-28 max-w-52 gap-1.5 px-2.5 text-xs"
        >
          <Cpu className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
          <SelectValue placeholder={formatFluentMessage(l10n, 'chat-model-select-placeholder')} />
        </SelectTrigger>
        <SelectContent>
          {routableGroups.map((group) => (
            <SelectGroup key={group.id}>
              <SelectLabel>{group.name}</SelectLabel>
              {group.models.map((model) => {
                const optionValue = encodeModelOptionValue(group.id, model.id);
                return (
                  <SelectItem
                    key={optionValue}
                    value={optionValue}
                    title={`${group.name} · ${model.name}`}
                  >
                    {model.name}
                  </SelectItem>
                );
              })}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>

      {hasConfigurableReasoning && activeEffort !== undefined ? (
        <Select
          value={activeEffort}
          disabled={disabled}
          onValueChange={(nextEffort) => {
            if (nextEffort.length > 0) {
              onSelectEffort(nextEffort);
            }
          }}
        >
          <SelectTrigger
            data-chat-thinking-select="true"
            data-thinking-configurable="true"
            aria-label={formatFluentMessage(l10n, 'chat-thinking-select-aria')}
            title={formatFluentMessage(l10n, 'chat-thinking-select-title')}
            className="h-8 w-auto min-w-22 max-w-36 gap-1.5 px-2.5 text-xs"
          >
            <Brain className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {efforts.map((effort) => (
              <SelectItem
                key={effort.id}
                value={effort.id}
                {...(effort.description !== undefined ? { title: effort.description } : {})}
              >
                {effort.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <button
          type="button"
          disabled
          data-chat-thinking-select="true"
          data-thinking-configurable="false"
          aria-label={formatFluentMessage(l10n, 'chat-thinking-select-aria')}
          title={formatFluentMessage(l10n, 'chat-thinking-effort-fixed-hint')}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-canvas/60 px-2.5 text-xs text-fg-muted opacity-65 cursor-not-allowed"
        >
          <Brain className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
          <span className="truncate">
            {formatFluentMessage(l10n, 'chat-thinking-effort-fixed')}
          </span>
        </button>
      )}

      {requestParams !== undefined && (
        <RequestParamsPopover
          {...requestParams}
          disabled={disabled || requestParams.disabled === true}
        />
      )}
    </div>
  );
}
