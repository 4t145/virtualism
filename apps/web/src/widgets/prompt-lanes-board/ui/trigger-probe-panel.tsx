import { useLocalization } from '@fluent/react';
import {
  type JsonObject,
  jsonObjectSchema,
  type ResolvedLayerTrigger,
  type VirtualismRpcResponse,
} from '@virtualism/shared';
import { FlaskConical, Play, ShieldCheck, ShieldOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  CollapsiblePanel,
  Progress,
  Textarea,
  useTavernShell,
} from '../../../shared/ui.ts';

export interface TriggerProbePanelProps {
  readonly triggers: readonly ResolvedLayerTrigger[];
  readonly initialWorldState: Readonly<JsonObject>;
}

type ProbeResponse = VirtualismRpcResponse<'triggers/probe'>;

export function TriggerProbePanel({ triggers, initialWorldState }: TriggerProbePanelProps) {
  const { l10n } = useLocalization();
  const { rpc } = useTavernShell();

  const [queryText, setQueryText] = useState('');
  const [stateJsonText, setStateJsonText] = useState(() =>
    Object.keys(initialWorldState).length > 0 ? JSON.stringify(initialWorldState, null, 2) : '{}',
  );
  const [probing, setProbing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [result, setResult] = useState<ProbeResponse | null>(null);

  useEffect(() => {
    setStateJsonText(
      Object.keys(initialWorldState).length > 0 ? JSON.stringify(initialWorldState, null, 2) : '{}',
    );
  }, [initialWorldState]);

  const handleRunProbe = async (): Promise<void> => {
    setErrorMessage(null);
    let parsedWorldState: JsonObject = {};
    const trimmedState = stateJsonText.trim();
    if (trimmedState.length > 0) {
      try {
        const raw: unknown = JSON.parse(trimmedState);
        const parsed = jsonObjectSchema.safeParse(raw);
        if (!parsed.success) {
          setErrorMessage(formatFluentMessage(l10n, 'lanes-probe-invalid-state'));
          return;
        }
        parsedWorldState = parsed.data;
      } catch {
        setErrorMessage(formatFluentMessage(l10n, 'lanes-probe-invalid-state'));
        return;
      }
    }

    setProbing(true);
    try {
      const res = await rpc.call('triggers/probe', {
        triggers: [...triggers],
        queryText,
        worldState: parsedWorldState,
      });
      if (res.ok) {
        setResult(res.value);
      } else {
        setErrorMessage(res.error.message);
      }
    } finally {
      setProbing(false);
    }
  };

  return (
    <div
      data-trigger-probe="true"
      className="space-y-2.5 rounded-lg border border-lane-ephemeral/40 bg-surface-canvas p-3 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
          <FlaskConical className="h-3.5 w-3.5 text-lane-ephemeral" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-probe-title')}</span>
        </div>
        <Badge variant="muted">
          {formatFluentMessage(l10n, 'lanes-probe-candidate-count', { count: triggers.length })}
        </Badge>
      </div>

      <Textarea
        value={queryText}
        onChange={(event) => setQueryText(event.target.value)}
        placeholder={formatFluentAttribute(l10n, 'lanes-probe-query-input', 'placeholder')}
        aria-label={formatFluentAttribute(l10n, 'lanes-probe-query-input', 'aria-label')}
        rows={2}
      />

      <CollapsiblePanel
        title={formatFluentMessage(l10n, 'lanes-probe-mock-state-toggle')}
        defaultOpen={false}
      >
        <Textarea
          value={stateJsonText}
          onChange={(event) => setStateJsonText(event.target.value)}
          aria-label={formatFluentAttribute(l10n, 'lanes-probe-mock-state-input', 'aria-label')}
          className="font-mono text-[11px]"
          rows={3}
        />
      </CollapsiblePanel>

      <div className="flex items-center justify-end gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={probing || triggers.length === 0}
          onClick={() => {
            void handleRunProbe();
          }}
        >
          <Play className="h-3 w-3" aria-hidden="true" />
          <span>
            {probing
              ? formatFluentMessage(l10n, 'lanes-probe-running')
              : formatFluentMessage(l10n, 'lanes-probe-run-btn')}
          </span>
        </Button>
      </div>

      {errorMessage !== null && <Badge variant="danger">{errorMessage}</Badge>}

      {result !== null && (
        <div className="space-y-2 border-t border-border-subtle pt-2.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-fg-muted">
                {formatFluentMessage(l10n, 'lanes-probe-scorers-label')}
              </span>
              {result.activeScorerIds.map((scorerId) => (
                <Badge key={scorerId} variant="accent" className="font-mono text-[11px]">
                  {scorerId}
                </Badge>
              ))}
            </div>
            <span className="font-mono text-[11px] text-fg-secondary">
              {formatFluentMessage(l10n, 'lanes-probe-budget', {
                used: result.budgetUsedTokens,
                limit: result.budgetLimitTokens,
              })}
            </span>
          </div>

          <Progress value={result.budgetUsedTokens} max={result.budgetLimitTokens} />

          {result.items.length === 0 ? (
            <p className="text-center text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-probe-empty-results')}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {result.items.map((item) => {
                const statusBadge = !item.guardPassed ? (
                  <Badge variant="danger">
                    <ShieldOff className="h-3 w-3" aria-hidden="true" />
                    <span>{formatFluentMessage(l10n, 'lanes-probe-status-vetoed')}</span>
                  </Badge>
                ) : item.inCooldown ? (
                  <Badge variant="muted">
                    {formatFluentMessage(l10n, 'lanes-probe-status-cooldown')}
                  </Badge>
                ) : item.droppedByBudget ? (
                  <Badge variant="warning">
                    {formatFluentMessage(l10n, 'lanes-probe-status-budget-dropped')}
                  </Badge>
                ) : item.selected ? (
                  <Badge variant="success">
                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                    <span>{formatFluentMessage(l10n, 'lanes-probe-status-selected')}</span>
                  </Badge>
                ) : (
                  <Badge variant="muted">
                    {formatFluentMessage(l10n, 'lanes-probe-status-skipped')}
                  </Badge>
                );

                return (
                  <li
                    key={item.id}
                    data-probe-item={item.id}
                    className="space-y-1 rounded-md border border-border-subtle bg-surface-panel p-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-semibold text-fg-primary">{item.id}</span>
                        {statusBadge}
                      </div>
                      <span className="font-mono text-[11px] text-fg-secondary">
                        {formatFluentMessage(l10n, 'lanes-probe-score-tokens', {
                          score: item.score.toFixed(2),
                          tokens: item.estimatedTokens,
                        })}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1">
                      {item.pinned && (
                        <Badge variant="accent">
                          {formatFluentMessage(l10n, 'lanes-probe-pinned')}
                        </Badge>
                      )}
                      {item.matchedBy.map((source) => (
                        <Badge key={source} variant="muted" className="font-mono text-[10px]">
                          {source}
                        </Badge>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
