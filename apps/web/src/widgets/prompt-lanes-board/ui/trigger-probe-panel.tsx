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
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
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
    <Card data-trigger-probe="true" className="border-t-4 border-t-lane-ephemeral">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-lane-ephemeral" aria-hidden="true" />
            <CardTitle>{formatFluentMessage(l10n, 'lanes-probe-title')}</CardTitle>
          </div>
          <Badge variant="muted">
            {formatFluentMessage(l10n, 'lanes-probe-candidate-count', { count: triggers.length })}
          </Badge>
        </div>
        <CardDescription>{formatFluentMessage(l10n, 'lanes-probe-subtitle')}</CardDescription>
      </CardHeader>

      <CardContent className="space-y-4 text-xs">
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,320px)]">
          <div className="space-y-2">
            <Textarea
              value={queryText}
              onChange={(event) => setQueryText(event.target.value)}
              placeholder={formatFluentAttribute(l10n, 'lanes-probe-query-input', 'placeholder')}
              aria-label={formatFluentAttribute(l10n, 'lanes-probe-query-input', 'aria-label')}
              rows={3}
            />
            <div className="flex items-center justify-end">
              <Button
                variant="default"
                size="sm"
                disabled={probing || triggers.length === 0}
                onClick={() => {
                  void handleRunProbe();
                }}
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {probing
                    ? formatFluentMessage(l10n, 'lanes-probe-running')
                    : formatFluentMessage(l10n, 'lanes-probe-run-btn')}
                </span>
              </Button>
            </div>
          </div>

          <CollapsiblePanel
            title={formatFluentMessage(l10n, 'lanes-probe-mock-state-toggle')}
            defaultOpen={false}
          >
            <Textarea
              value={stateJsonText}
              onChange={(event) => setStateJsonText(event.target.value)}
              aria-label={formatFluentAttribute(l10n, 'lanes-probe-mock-state-input', 'aria-label')}
              className="font-mono text-[11px]"
              rows={4}
            />
          </CollapsiblePanel>
        </div>

        {errorMessage !== null && <Badge variant="danger">{errorMessage}</Badge>}

        {result !== null && (
          <div className="space-y-3 border-t border-border-subtle pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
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
              <p className="rounded-lg border border-dashed border-border-subtle p-4 text-center text-fg-muted">
                {formatFluentMessage(l10n, 'lanes-probe-empty-results')}
              </p>
            ) : (
              <ul className="grid gap-2 md:grid-cols-2">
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
                      className="space-y-1.5 rounded-lg border border-border-subtle bg-surface-canvas p-3"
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

                      {item.contentPreview.length > 0 && (
                        <p className="line-clamp-2 text-[11px] text-fg-muted">
                          {item.contentPreview}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
