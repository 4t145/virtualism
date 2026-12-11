import { useLocalization } from '@fluent/react';
import {
  BUILTIN_CAPABILITY_IDS,
  type CharacterDef,
  casSha256Schema,
  characterDefSchema,
  type FoldedLayerComposition,
  type JsonObject,
  jsonObjectSchema,
  type LayerId,
  mergeWorldState,
  type PromptLayerDef,
  parseLayerId,
  type RemoteLayerInputLock,
  readCastCapability,
  readOpeningsCapability,
  type SandboxMechanicScriptDef,
  type SandboxPermissionsDef,
  type SandboxUiLayoutMode,
  type SandboxUiSurfaceDef,
} from '@virtualism/shared';
import {
  Code2,
  Eye,
  EyeOff,
  Globe,
  LayoutPanelTop,
  Link2,
  Loader2,
  Maximize2,
  PanelTop,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type SandboxNarrativeTurnView, SandboxUiFrame } from '../../../../entities/sandbox-hud.ts';
import { formatFluentAttribute, formatFluentMessage } from '../../../../shared/i18n.ts';
import type { StoryLocalActionInput } from '../../../../shared/story-ui.ts';
import {
  Badge,
  Button,
  CollapsiblePanel,
  cn,
  Input,
  Switch,
  TavernJsonTree,
  Textarea,
  useTavernShell,
} from '../../../../shared/ui.ts';

export interface AdvancedSandboxEditorProps {
  readonly draft: PromptLayerDef;
  readonly effectiveFolded: FoldedLayerComposition;
  readonly onUpsertScript: (scriptId: string, script: Readonly<SandboxMechanicScriptDef>) => void;
  readonly onMaskScript: (scriptId: string) => void;
  readonly onRemoveScriptKey: (scriptId: string) => void;
  readonly onSetSandboxUi: (surface: SandboxUiSurfaceDef | null | undefined) => void;
  readonly onSetPermissions: (permissions: SandboxPermissionsDef | null | undefined) => void;
  readonly onSetRemoteInput: (layerId: LayerId, lock: RemoteLayerInputLock | undefined) => void;
}

type ScriptTestRunState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'running' }
  | {
      readonly kind: 'ok';
      readonly data: JsonObject;
      readonly nextWorldState: JsonObject;
      readonly durationMs: number;
    }
  | {
      readonly kind: 'error';
      readonly code: string;
      readonly message: string;
      readonly durationMs?: number;
    };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractPreviewActors(
  capabilities: FoldedLayerComposition['capabilities'],
): Readonly<Record<string, CharacterDef>> {
  const result: Record<string, CharacterDef> = {};

  // First honor any full CharacterDef entries stored directly inside capabilities['cast'].actors.
  const rawCast = capabilities[BUILTIN_CAPABILITY_IDS.cast];
  if (isPlainRecord(rawCast) && isPlainRecord(rawCast['actors'])) {
    for (const rawActor of Object.values(rawCast['actors'])) {
      const parsed = characterDefSchema.safeParse(rawActor);
      if (parsed.success) {
        result[parsed.data.id] = parsed.data;
      }
    }
  }

  // Fill in standard Studio CastActorProfile entries (which omit version/persona) via characterDefSchema.
  const cast = readCastCapability(capabilities);
  for (const actor of Object.values(cast.actors)) {
    if (Object.hasOwn(result, actor.id)) {
      continue;
    }
    const candidate = {
      id: actor.id,
      version: '1.0.0',
      name: actor.name,
      ...(actor.aliases !== undefined && actor.aliases.length > 0
        ? { aliases: actor.aliases }
        : {}),
      persona: { coreIdentity: actor.name },
      presentation: actor.presentation,
    };
    const parsed = characterDefSchema.safeParse(candidate);
    if (parsed.success) {
      result[parsed.data.id] = parsed.data;
    }
  }

  return result;
}

function buildInitialPreviewTurns(
  capabilities: FoldedLayerComposition['capabilities'],
): readonly SandboxNarrativeTurnView[] {
  const openings = readOpeningsCapability(capabilities);
  const firstOpening = openings[0];
  if (firstOpening === undefined) {
    return [];
  }
  return [
    {
      turn: 0,
      status: 'completed',
      openingTitle: firstOpening.title,
      segments: firstOpening.segments,
    },
  ];
}

/**
 * Tab 4 (`脚本与界面`): Domain-agnostic authoring for Tier-1 Sandbox Rule Scripts (+ live tester),
 * Custom HTML HUD (`sandboxUi`), External Permissions (`permissions`), and Remote Dependency Locks (`remoteInputs`).
 */
export function AdvancedSandboxEditor({
  draft,
  effectiveFolded,
  onUpsertScript,
  onMaskScript,
  onRemoveScriptKey,
  onSetSandboxUi,
  onSetPermissions,
  onSetRemoteInput,
}: AdvancedSandboxEditorProps) {
  const { l10n } = useLocalization();
  const { rpc } = useTavernShell();

  // --- Section A: Sandbox Rule Scripts (`scripts`) ---
  const [editingScriptId, setEditingScriptId] = useState<string | null>(null);
  const [addingScript, setAddingScript] = useState(false);
  const [scriptIdInput, setScriptIdInput] = useState('');
  const [scriptDescInput, setScriptDescInput] = useState('');
  const [scriptCodeInput, setScriptCodeInput] = useState('');
  const [scriptArgsInput, setScriptArgsInput] = useState('{}');
  const [scriptFormError, setScriptFormError] = useState<string | null>(null);
  const [testRunState, setTestRunState] = useState<ScriptTestRunState>({ kind: 'idle' });

  // --- Section B: Custom HTML HUD / Stage (`sandboxUi`) & Live Preview ---
  const hasSandboxUi = draft.sandboxUi !== undefined && draft.sandboxUi !== null;
  const [configuringSandboxUi, setConfiguringSandboxUi] = useState(false);
  const [uiTitleInput, setUiTitleInput] = useState(
    hasSandboxUi ? (draft.sandboxUi.title ?? '') : '',
  );
  const [uiModeInput, setUiModeInput] = useState<SandboxUiLayoutMode>(
    hasSandboxUi && draft.sandboxUi.mode !== undefined ? draft.sandboxUi.mode : 'hud',
  );
  const [uiHeightInput, setUiHeightInput] = useState(
    hasSandboxUi && draft.sandboxUi.heightPx !== undefined
      ? String(draft.sandboxUi.heightPx)
      : '280',
  );
  const [uiHtmlInput, setUiHtmlInput] = useState(hasSandboxUi ? draft.sandboxUi.html : '');

  useEffect(() => {
    const surface = draft.sandboxUi;
    if (surface !== undefined && surface !== null) {
      setUiTitleInput(surface.title ?? '');
      setUiModeInput(surface.mode ?? 'hud');
      setUiHeightInput(surface.heightPx !== undefined ? String(surface.heightPx) : '280');
      setUiHtmlInput(surface.html);
    } else {
      setUiTitleInput('');
      setUiModeInput('hud');
      setUiHeightInput('280');
      setUiHtmlInput('');
      setConfiguringSandboxUi(false);
    }
  }, [draft.id, draft.sandboxUi]);

  const initialPreviewTurns = useMemo(
    () => buildInitialPreviewTurns(effectiveFolded.capabilities),
    [effectiveFolded.capabilities],
  );
  const previewActors = useMemo(
    () => extractPreviewActors(effectiveFolded.capabilities),
    [effectiveFolded.capabilities],
  );
  const [previewWorldState, setPreviewWorldState] = useState<JsonObject>(
    effectiveFolded.initialWorldState,
  );
  const [previewTurns, setPreviewTurns] =
    useState<readonly SandboxNarrativeTurnView[]>(initialPreviewTurns);
  const [previewOpen, setPreviewOpen] = useState<boolean>(effectiveFolded.sandboxUi !== undefined);
  const hadFoldedSandboxUiRef = useRef<boolean>(effectiveFolded.sandboxUi !== undefined);

  useEffect(() => {
    setPreviewWorldState(effectiveFolded.initialWorldState);
  }, [draft.id, effectiveFolded.initialWorldState]);

  useEffect(() => {
    setPreviewTurns(initialPreviewTurns);
  }, [draft.id, initialPreviewTurns]);

  useEffect(() => {
    const hasFoldedSurface = effectiveFolded.sandboxUi !== undefined;
    if (hasFoldedSurface && !hadFoldedSandboxUiRef.current) {
      setPreviewOpen(true);
    } else if (!hasFoldedSurface && uiHtmlInput.trim().length === 0) {
      setPreviewOpen(false);
    }
    hadFoldedSandboxUiRef.current = hasFoldedSurface;
  }, [effectiveFolded.sandboxUi, uiHtmlInput]);

  // --- Section C: External Permissions (`permissions`) & Host Grant ---
  const [netDomainInput, setNetDomainInput] = useState('');
  const [grantedPermissions, setGrantedPermissions] = useState<SandboxPermissionsDef | null>(null);
  const [grantBusy, setGrantBusy] = useState(false);
  const [grantNotice, setGrantNotice] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setGrantNotice(null);
    void (async () => {
      const res = await rpc.call(
        'sandbox/getPermissions',
        { targetId: draft.id },
        controller.signal,
      );
      if (!controller.signal.aborted && res.ok) {
        setGrantedPermissions(res.value.granted);
      }
    })();
    return () => {
      controller.abort();
    };
  }, [draft.id, rpc]);

  // --- Remote Dependency Locks (`remoteInputs`) ---
  const [remoteLayerIdInput, setRemoteLayerIdInput] = useState('');
  const [remoteUrlInput, setRemoteUrlInput] = useState('');
  const [remoteShaInput, setRemoteShaInput] = useState('');
  const [remoteError, setRemoteError] = useState<string | null>(null);

  const ownScripts = Object.entries(draft.scripts ?? {});
  const ownRemoteInputs = Object.entries(draft.remoteInputs ?? {});

  const effectivePerm: SandboxPermissionsDef =
    draft.permissions !== undefined && draft.permissions !== null ? draft.permissions : {};
  const allowedDomains = effectivePerm.net ?? [];
  const hasDeclaredPermissions =
    effectivePerm.storage === true || allowedDomains.length > 0 || effectivePerm.llm === true;

  const handleSaveScript = (): void => {
    setScriptFormError(null);
    const cleanId = scriptIdInput.trim();
    if (cleanId.length === 0) {
      setScriptFormError(formatFluentMessage(l10n, 'lanes-sandbox-script-id-required'));
      return;
    }
    const cleanDesc = scriptDescInput.trim();
    onUpsertScript(cleanId, {
      id: cleanId,
      ...(cleanDesc.length > 0 ? { description: cleanDesc } : {}),
      code: scriptCodeInput,
    });
    setAddingScript(false);
    setEditingScriptId(null);
  };

  const handleRunScriptTest = async (codeToRun: string): Promise<void> => {
    setScriptFormError(null);
    const trimmedCode = codeToRun.trim();
    if (trimmedCode.length === 0) {
      setScriptFormError(formatFluentMessage(l10n, 'lanes-sandbox-script-code-required'));
      return;
    }

    let parsedArgs: JsonObject = {};
    const trimmedArgs = scriptArgsInput.trim();
    if (trimmedArgs.length > 0) {
      try {
        const raw: unknown = JSON.parse(trimmedArgs);
        const res = jsonObjectSchema.safeParse(raw);
        if (!res.success) {
          setScriptFormError(formatFluentMessage(l10n, 'lanes-editor-state-json-invalid'));
          return;
        }
        parsedArgs = res.data;
      } catch {
        setScriptFormError(formatFluentMessage(l10n, 'lanes-editor-state-json-invalid'));
        return;
      }
    }

    setTestRunState({ kind: 'running' });
    const res = await rpc.call('sandbox/testScript', {
      code: trimmedCode,
      args: parsedArgs,
      worldState: effectiveFolded.initialWorldState,
      ...(effectiveFolded.stateContract !== undefined
        ? { stateContract: effectiveFolded.stateContract }
        : {}),
      tables: effectiveFolded.tables,
      ...(effectiveFolded.permissions !== undefined
        ? { permissions: effectiveFolded.permissions }
        : {}),
      ...(grantedPermissions !== null ? { grantedPermissions } : {}),
    });

    if (!res.ok) {
      setTestRunState({
        kind: 'error',
        code: res.error.code,
        message: res.error.message,
      });
      return;
    }

    if (res.value.ok) {
      setTestRunState({
        kind: 'ok',
        data: res.value.data,
        nextWorldState: res.value.nextWorldState,
        durationMs: res.value.durationMs,
      });
    } else {
      setTestRunState({
        kind: 'error',
        code: res.value.code,
        message: res.value.message,
        durationMs: res.value.durationMs,
      });
    }
  };

  const handleApplySandboxUi = (): void => {
    const trimmedHtml = uiHtmlInput.trim();
    if (trimmedHtml.length === 0) {
      onSetSandboxUi(undefined);
      setConfiguringSandboxUi(false);
      return;
    }
    const trimmedTitle = uiTitleInput.trim();
    const parsedHeight = Number(uiHeightInput.trim());
    const validHeight =
      uiHeightInput.trim().length > 0 && Number.isInteger(parsedHeight) && parsedHeight > 0
        ? parsedHeight
        : undefined;
    onSetSandboxUi({
      ...(trimmedTitle.length > 0 ? { title: trimmedTitle } : {}),
      html: uiHtmlInput,
      mode: uiModeInput,
      ...(validHeight !== undefined ? { heightPx: validHeight } : {}),
    });
  };

  const handleResetPreviewState = useCallback((): void => {
    setPreviewWorldState(effectiveFolded.initialWorldState);
    setPreviewTurns(initialPreviewTurns);
  }, [effectiveFolded.initialWorldState, initialPreviewTurns]);

  const handlePreviewLocalAction = useCallback(
    (input: Readonly<StoryLocalActionInput>): void => {
      if (input.stateMerge === undefined) {
        return;
      }
      const patch = input.stateMerge;
      setPreviewWorldState(
        (prev) => mergeWorldState(prev, patch, effectiveFolded.stateContract).nextState,
      );
    },
    [effectiveFolded.stateContract],
  );

  const handlePreviewSendPrompt = useCallback(
    (promptText: string): void => {
      const trimmedPrompt = promptText.trim();
      if (trimmedPrompt.length === 0) {
        return;
      }
      setPreviewTurns((prev) => {
        const nextTurn = prev.reduce((max, item) => Math.max(max, item.turn), 0) + 1;
        return [
          ...prev,
          {
            turn: nextTurn,
            status: 'completed',
            userText: trimmedPrompt,
            segments: [
              {
                kind: 'narration',
                id: `preview-turn-${nextTurn}`,
                markdown: formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-echo-narration', {
                  prompt: trimmedPrompt,
                }),
                closed: true,
              },
            ],
          },
        ];
      });
    },
    [l10n],
  );

  const updatePermissions = (next: SandboxPermissionsDef): void => {
    const cleanNet = (next.net ?? [])
      .map((host) => host.trim().toLowerCase())
      .filter((host) => host.length > 0);
    const normalized: SandboxPermissionsDef = {
      ...(next.storage === true ? { storage: true } : {}),
      ...(cleanNet.length > 0 ? { net: [...new Set(cleanNet)] } : {}),
      ...(next.llm === true ? { llm: true } : {}),
    };
    const isEmpty =
      normalized.storage !== true &&
      (normalized.net === undefined || normalized.net.length === 0) &&
      normalized.llm !== true;
    onSetPermissions(isEmpty ? undefined : normalized);
  };

  const handleAddNetDomain = (): void => {
    const cleanHost = netDomainInput
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .split('/')[0];
    if (cleanHost === undefined || cleanHost.length === 0) {
      return;
    }
    updatePermissions({
      ...effectivePerm,
      net: [...allowedDomains, cleanHost],
    });
    setNetDomainInput('');
  };

  const handleGrantDeclaredPermissions = async (grant: boolean): Promise<void> => {
    setGrantBusy(true);
    setGrantNotice(null);
    try {
      const nextGranted: SandboxPermissionsDef = grant ? effectivePerm : {};
      const res = await rpc.call('sandbox/setPermissions', {
        targetId: draft.id,
        granted: nextGranted,
      });
      if (res.ok) {
        setGrantedPermissions(res.value.granted);
        setGrantNotice(
          formatFluentMessage(
            l10n,
            grant ? 'lanes-sandbox-perm-granted-notice' : 'lanes-sandbox-perm-revoked-notice',
          ),
        );
      }
    } finally {
      setGrantBusy(false);
    }
  };

  const handleAddRemoteInput = (): void => {
    setRemoteError(null);
    let parsedId: LayerId;
    try {
      parsedId = parseLayerId(remoteLayerIdInput.trim());
    } catch {
      setRemoteError(formatFluentMessage(l10n, 'lanes-editor-invalid-layer-id'));
      return;
    }

    let validUrl: string;
    try {
      const url = new URL(remoteUrlInput.trim());
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        setRemoteError(formatFluentMessage(l10n, 'lanes-sandbox-remote-invalid-url'));
        return;
      }
      validUrl = url.toString();
    } catch {
      setRemoteError(formatFluentMessage(l10n, 'lanes-sandbox-remote-invalid-url'));
      return;
    }

    const trimmedSha = remoteShaInput.trim().toLowerCase();
    let validSha: ReturnType<typeof casSha256Schema.parse> | undefined;
    if (trimmedSha.length > 0) {
      const res = casSha256Schema.safeParse(trimmedSha);
      if (!res.success) {
        setRemoteError(formatFluentMessage(l10n, 'lanes-sandbox-remote-invalid-sha'));
        return;
      }
      validSha = res.data;
    }

    onSetRemoteInput(parsedId, {
      url: validUrl,
      ...(validSha !== undefined ? { sha256: validSha } : {}),
    });
    setRemoteLayerIdInput('');
    setRemoteUrlInput('');
    setRemoteShaInput('');
  };

  const inheritedScripts = Object.values(effectiveFolded.scripts).filter(
    (script) => draft.scripts === undefined || !Object.hasOwn(draft.scripts, script.id),
  );
  const showSandboxUiEditor = hasSandboxUi || configuringSandboxUi;

  const previewSurface = useMemo<SandboxUiSurfaceDef | undefined>(() => {
    if (showSandboxUiEditor && uiHtmlInput.trim().length > 0) {
      const trimmedTitle = uiTitleInput.trim();
      const parsedHeight = Number(uiHeightInput.trim());
      const validHeight =
        uiHeightInput.trim().length > 0 && Number.isInteger(parsedHeight) && parsedHeight > 0
          ? parsedHeight
          : undefined;
      return {
        ...(trimmedTitle.length > 0 ? { title: trimmedTitle } : {}),
        html: uiHtmlInput,
        mode: uiModeInput,
        ...(validHeight !== undefined ? { heightPx: validHeight } : {}),
      };
    }
    return effectiveFolded.sandboxUi;
  }, [
    showSandboxUiEditor,
    uiHtmlInput,
    uiTitleInput,
    uiHeightInput,
    uiModeInput,
    effectiveFolded.sandboxUi,
  ]);

  const canPreviewSandboxUi = previewSurface !== undefined;
  const previewMode: SandboxUiLayoutMode = previewSurface?.mode ?? 'hud';
  const previewCurrentTurn = useMemo(
    () => previewTurns.reduce((max, item) => Math.max(max, item.turn), 0),
    [previewTurns],
  );
  const previewWorldTitle = draft.title.trim().length > 0 ? draft.title.trim() : undefined;

  return (
    <div data-editor-panel="scripts" className="space-y-4 text-xs">
      {/* Section A: Sandbox Rule Scripts (`scripts`) + Live Tester */}
      <section
        data-sandbox-scripts-section="true"
        className="space-y-2.5 rounded-lg border border-border-subtle bg-surface-canvas p-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
            <Code2 className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-sandbox-scripts-heading')}</span>
            {Object.keys(effectiveFolded.scripts).length > 0 && (
              <Badge variant="muted" className="font-mono text-[10px]">
                {Object.keys(effectiveFolded.scripts).length}
              </Badge>
            )}
          </div>
          <Button
            variant="secondary"
            size="sm"
            data-add-sandbox-script="true"
            onClick={() => {
              setEditingScriptId(null);
              setScriptIdInput('');
              setScriptDescInput('');
              setScriptCodeInput('');
              setScriptFormError(null);
              setTestRunState({ kind: 'idle' });
              setAddingScript(true);
            }}
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-sandbox-scripts-add')}</span>
          </Button>
        </div>

        {(addingScript || editingScriptId !== null) && (
          <div
            data-sandbox-script-editor="true"
            className="space-y-2.5 rounded-md border border-accent-primary/40 bg-surface-panel p-3"
          >
            <div className="grid gap-2 sm:grid-cols-2">
              <Input
                value={scriptIdInput}
                disabled={editingScriptId !== null}
                data-sandbox-script-id="true"
                onChange={(event) => setScriptIdInput(event.target.value)}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-sandbox-script-id-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(
                  l10n,
                  'lanes-sandbox-script-id-input',
                  'aria-label',
                )}
                className="font-mono text-xs"
              />
              <Input
                value={scriptDescInput}
                data-sandbox-script-desc="true"
                onChange={(event) => setScriptDescInput(event.target.value)}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-sandbox-script-desc-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(
                  l10n,
                  'lanes-sandbox-script-desc-input',
                  'aria-label',
                )}
                className="text-xs"
              />
            </div>

            <Textarea
              value={scriptCodeInput}
              data-sandbox-script-code="true"
              onChange={(event) => setScriptCodeInput(event.target.value)}
              placeholder={formatFluentAttribute(
                l10n,
                'lanes-sandbox-script-code-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(
                l10n,
                'lanes-sandbox-script-code-input',
                'aria-label',
              )}
              rows={6}
              className="font-mono text-[11px]"
            />

            <div className="space-y-1.5 rounded-md border border-border-subtle bg-surface-canvas p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-fg-secondary">
                  {formatFluentMessage(l10n, 'lanes-sandbox-test-args-label')}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  data-test-sandbox-script="true"
                  disabled={testRunState.kind === 'running' || scriptCodeInput.trim().length === 0}
                  onClick={() => {
                    void handleRunScriptTest(scriptCodeInput);
                  }}
                >
                  {testRunState.kind === 'running' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{formatFluentMessage(l10n, 'lanes-sandbox-test-run-btn')}</span>
                </Button>
              </div>
              <Input
                value={scriptArgsInput}
                data-sandbox-test-args="true"
                onChange={(event) => setScriptArgsInput(event.target.value)}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-sandbox-test-args-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(
                  l10n,
                  'lanes-sandbox-test-args-input',
                  'aria-label',
                )}
                className="h-8 font-mono text-[11px]"
              />

              {testRunState.kind === 'ok' && (
                <div data-sandbox-test-result="ok" className="space-y-2 pt-1">
                  <Badge variant="success" className="font-mono text-[10px]">
                    {formatFluentMessage(l10n, 'lanes-sandbox-test-ok-badge', {
                      ms: Math.round(testRunState.durationMs),
                    })}
                  </Badge>
                  <div className="max-h-52 overflow-auto rounded border border-border-subtle bg-surface-panel p-2">
                    <TavernJsonTree
                      data={testRunState.data}
                      label={formatFluentMessage(l10n, 'lanes-sandbox-test-output-label')}
                      copyable={true}
                      expandTopLevel={true}
                    />
                  </div>
                  {Object.keys(testRunState.nextWorldState).length > 0 && (
                    <div className="max-h-52 overflow-auto rounded border border-border-subtle bg-surface-panel p-2">
                      <TavernJsonTree
                        data={testRunState.nextWorldState}
                        label={formatFluentMessage(l10n, 'lanes-sandbox-test-state-label')}
                        copyable={true}
                        expandTopLevel={true}
                      />
                    </div>
                  )}
                </div>
              )}

              {testRunState.kind === 'error' && (
                <Badge
                  variant="danger"
                  data-sandbox-test-result="error"
                  className="w-full justify-start"
                >
                  {formatFluentMessage(l10n, 'lanes-sandbox-test-error-badge', {
                    code: testRunState.code,
                    message: testRunState.message,
                  })}
                </Badge>
              )}
            </div>

            {scriptFormError !== null && <Badge variant="danger">{scriptFormError}</Badge>}

            <div className="flex justify-end gap-1.5">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setAddingScript(false);
                  setEditingScriptId(null);
                  setScriptFormError(null);
                }}
              >
                {formatFluentMessage(l10n, 'common-action-cancel')}
              </Button>
              <Button
                variant="default"
                size="sm"
                data-save-sandbox-script="true"
                disabled={scriptIdInput.trim().length === 0 || scriptCodeInput.trim().length === 0}
                onClick={handleSaveScript}
              >
                {formatFluentMessage(l10n, 'common-action-save')}
              </Button>
            </div>
          </div>
        )}

        {ownScripts.length === 0 && !addingScript && editingScriptId === null ? (
          <p className="text-[11px] text-fg-muted">
            {formatFluentMessage(l10n, 'lanes-sandbox-scripts-desc')}
          </p>
        ) : (
          ownScripts.length > 0 && (
            <ul className="space-y-1.5">
              {ownScripts.map(([scriptId, def]) => (
                <li
                  key={scriptId}
                  data-sandbox-script-row={scriptId}
                  className="flex items-start justify-between gap-2 rounded-md border border-border-subtle bg-surface-panel px-2.5 py-2"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-semibold text-fg-primary">{scriptId}</span>
                      {def === null && (
                        <Badge variant="danger" className="text-[10px]">
                          {formatFluentMessage(l10n, 'lanes-sandbox-masked-badge')}
                        </Badge>
                      )}
                    </div>
                    {def !== null && def.description !== undefined && (
                      <p className="text-[11px] text-fg-muted">{def.description}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    {def !== null && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6"
                        aria-label={formatFluentMessage(l10n, 'common-action-edit')}
                        onClick={() => {
                          setAddingScript(false);
                          setEditingScriptId(scriptId);
                          setScriptIdInput(scriptId);
                          setScriptDescInput(def.description ?? '');
                          setScriptCodeInput(def.code);
                          setScriptFormError(null);
                          setTestRunState({ kind: 'idle' });
                        }}
                      >
                        <Pencil className="h-3 w-3" aria-hidden="true" />
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6"
                      aria-label={formatFluentMessage(l10n, 'common-action-remove')}
                      onClick={() => onRemoveScriptKey(scriptId)}
                    >
                      <Trash2 className="h-3 w-3 text-status-danger" aria-hidden="true" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )
        )}

        {inheritedScripts.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-border-subtle pt-2 text-[11px]">
            <span className="text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-sandbox-inherited-scripts-label')}
            </span>
            {inheritedScripts.map((script) => (
              <div key={script.id} className="inline-flex items-center gap-1">
                <Badge variant="muted" className="font-mono text-[10px]">
                  {script.id}
                </Badge>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-5 px-1.5 text-[10px]"
                  onClick={() => onMaskScript(script.id)}
                >
                  {formatFluentMessage(l10n, 'lanes-editor-mask-btn')}
                </Button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Section B: Custom HTML HUD / Full-Viewport Stage (`sandboxUi`) + Live Preview */}
      <section
        data-sandbox-ui-section="true"
        className="space-y-2.5 rounded-lg border border-border-subtle bg-surface-canvas p-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 font-semibold text-fg-primary">
            <LayoutPanelTop
              className="h-3.5 w-3.5 shrink-0 text-accent-primary"
              aria-hidden="true"
            />
            <span>{formatFluentMessage(l10n, 'lanes-sandbox-ui-heading')}</span>
            {effectiveFolded.sandboxUi !== undefined && (
              <Badge variant="muted" className="text-[10px]">
                {formatFluentMessage(
                  l10n,
                  effectiveFolded.sandboxUi.mode === 'stage'
                    ? 'lanes-sandbox-ui-mode-stage-title'
                    : 'lanes-sandbox-ui-mode-hud-title',
                )}
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {canPreviewSandboxUi && (
              <Button
                variant={previewOpen ? 'secondary' : 'outline'}
                size="sm"
                className="h-7 px-2 text-xs"
                data-toggle-sandbox-preview="true"
                aria-expanded={previewOpen}
                onClick={() => setPreviewOpen((prev) => !prev)}
              >
                {previewOpen ? (
                  <EyeOff className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <Eye className="h-3 w-3" aria-hidden="true" />
                )}
                <span>
                  {formatFluentMessage(
                    l10n,
                    previewOpen
                      ? 'lanes-sandbox-ui-preview-toggle-close'
                      : 'lanes-sandbox-ui-preview-toggle-open',
                  )}
                </span>
              </Button>
            )}

            {!showSandboxUiEditor && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs"
                data-configure-sandbox-ui="true"
                onClick={() => setConfiguringSandboxUi(true)}
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-sandbox-ui-configure-btn')}</span>
              </Button>
            )}
          </div>
        </div>

        {showSandboxUiEditor && (
          <div className="space-y-2.5">
            <p className="text-[11px] text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-sandbox-ui-desc')}
            </p>

            {/* 2-option Layout Mode Selector (`hud` vs `stage`) */}
            <fieldset className="space-y-1.5">
              <legend className="text-[11px] font-medium text-fg-secondary">
                {formatFluentMessage(l10n, 'lanes-sandbox-ui-mode-label')}
              </legend>
              <div className="grid gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  aria-pressed={uiModeInput === 'hud'}
                  data-sandbox-ui-mode="hud"
                  onClick={() => setUiModeInput('hud')}
                  className={cn(
                    'flex cursor-pointer items-start gap-2 rounded-md border p-2.5 text-left transition-colors',
                    uiModeInput === 'hud'
                      ? 'border-accent-primary bg-accent-primary/10 text-fg-primary'
                      : 'border-border-subtle bg-surface-panel text-fg-secondary hover:border-border-strong',
                  )}
                >
                  <PanelTop
                    className={cn(
                      'mt-0.5 h-3.5 w-3.5 shrink-0',
                      uiModeInput === 'hud' ? 'text-accent-primary' : 'text-fg-muted',
                    )}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-semibold text-fg-primary">
                      {formatFluentMessage(l10n, 'lanes-sandbox-ui-mode-hud-title')}
                    </div>
                    <p className="text-[11px] text-fg-muted">
                      {formatFluentMessage(l10n, 'lanes-sandbox-ui-mode-hud-desc')}
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  aria-pressed={uiModeInput === 'stage'}
                  data-sandbox-ui-mode="stage"
                  onClick={() => setUiModeInput('stage')}
                  className={cn(
                    'flex cursor-pointer items-start gap-2 rounded-md border p-2.5 text-left transition-colors',
                    uiModeInput === 'stage'
                      ? 'border-accent-primary bg-accent-primary/10 text-fg-primary'
                      : 'border-border-subtle bg-surface-panel text-fg-secondary hover:border-border-strong',
                  )}
                >
                  <Maximize2
                    className={cn(
                      'mt-0.5 h-3.5 w-3.5 shrink-0',
                      uiModeInput === 'stage' ? 'text-accent-primary' : 'text-fg-muted',
                    )}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-semibold text-fg-primary">
                      {formatFluentMessage(l10n, 'lanes-sandbox-ui-mode-stage-title')}
                    </div>
                    <p className="text-[11px] text-fg-muted">
                      {formatFluentMessage(l10n, 'lanes-sandbox-ui-mode-stage-desc')}
                    </p>
                  </div>
                </button>
              </div>
            </fieldset>

            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_140px]">
              <Input
                value={uiTitleInput}
                data-sandbox-ui-title="true"
                onChange={(event) => setUiTitleInput(event.target.value)}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-sandbox-ui-title-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(
                  l10n,
                  'lanes-sandbox-ui-title-input',
                  'aria-label',
                )}
                className="h-8 text-xs"
              />
              <Input
                type="number"
                min={120}
                max={720}
                disabled={uiModeInput === 'stage'}
                value={uiHeightInput}
                data-sandbox-ui-height="true"
                onChange={(event) => setUiHeightInput(event.target.value)}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-sandbox-ui-height-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(
                  l10n,
                  'lanes-sandbox-ui-height-input',
                  'aria-label',
                )}
                className={cn('h-8 font-mono text-xs', uiModeInput === 'stage' && 'opacity-50')}
              />
            </div>

            {uiModeInput === 'stage' && (
              <div data-sandbox-ui-stage-height-hint="true">
                <Badge variant="muted" className="text-[10px]">
                  {formatFluentMessage(l10n, 'lanes-sandbox-ui-stage-height-hint')}
                </Badge>
              </div>
            )}

            <Textarea
              value={uiHtmlInput}
              data-sandbox-ui-html="true"
              onChange={(event) => setUiHtmlInput(event.target.value)}
              placeholder={formatFluentAttribute(
                l10n,
                'lanes-sandbox-ui-html-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(l10n, 'lanes-sandbox-ui-html-input', 'aria-label')}
              rows={5}
              className="font-mono text-[11px]"
            />

            <div className="flex flex-wrap justify-end gap-1.5">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  onSetSandboxUi(undefined);
                  setConfiguringSandboxUi(false);
                }}
              >
                {formatFluentMessage(l10n, 'lanes-sandbox-ui-clear')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                data-apply-sandbox-ui="true"
                onClick={handleApplySandboxUi}
              >
                {formatFluentMessage(l10n, 'lanes-sandbox-ui-apply')}
              </Button>
            </div>
          </div>
        )}

        {previewOpen && previewSurface !== undefined && (
          <div
            data-sandbox-ui-live-preview="true"
            className="space-y-2 rounded-md border border-border-subtle bg-surface-panel p-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-medium text-fg-primary">
                <Eye className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-heading')}</span>
                {previewTurns.length > 0 && (
                  <Badge variant="muted" className="font-mono text-[10px]">
                    {formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-turns-badge', {
                      count: previewTurns.length,
                    })}
                  </Badge>
                )}
              </div>

              <Button
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[11px]"
                data-reset-sandbox-preview="true"
                onClick={handleResetPreviewState}
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-reset-btn')}</span>
              </Button>
            </div>

            {previewMode === 'stage' ? (
              <div
                data-sandbox-preview-stage-viewport="true"
                className="flex h-[460px] flex-col overflow-hidden rounded-lg border border-border-subtle"
              >
                <SandboxUiFrame
                  surface={previewSurface}
                  layoutMode="stage"
                  publicWorldState={previewWorldState}
                  turn={previewCurrentTurn}
                  actors={previewActors}
                  turns={previewTurns}
                  isStreaming={false}
                  {...(previewWorldTitle !== undefined ? { worldTitle: previewWorldTitle } : {})}
                  onLocalAction={handlePreviewLocalAction}
                  onSendPrompt={handlePreviewSendPrompt}
                />
              </div>
            ) : (
              <SandboxUiFrame
                surface={previewSurface}
                layoutMode="hud"
                publicWorldState={previewWorldState}
                turn={previewCurrentTurn}
                actors={previewActors}
                turns={previewTurns}
                isStreaming={false}
                {...(previewWorldTitle !== undefined ? { worldTitle: previewWorldTitle } : {})}
                onLocalAction={handlePreviewLocalAction}
                onSendPrompt={handlePreviewSendPrompt}
              />
            )}
          </div>
        )}
      </section>

      {/* Section C: Collapsed Disclosures for External Permissions (`permissions`) & Remote Dependency Locks (`remoteInputs`) */}
      <section data-sandbox-advanced-disclosures="true" className="space-y-2.5">
        {/* Collapsed Disclosure 1: External Permissions (`permissions`) */}
        <CollapsiblePanel
          title={formatFluentMessage(l10n, 'lanes-sandbox-perm-heading')}
          defaultOpen={false}
        >
          <div data-sandbox-permissions-section="true" className="space-y-2.5">
            <p className="text-[11px] text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-sandbox-perm-desc')}
            </p>

            <div className="flex items-center justify-between gap-2 rounded-md border border-border-subtle bg-surface-panel px-2.5 py-2">
              <div className="min-w-0">
                <div className="font-medium text-fg-primary">
                  {formatFluentMessage(l10n, 'lanes-sandbox-perm-storage-label')}
                </div>
                <p className="text-[11px] text-fg-muted">
                  {formatFluentMessage(l10n, 'lanes-sandbox-perm-storage-desc')}
                </p>
              </div>
              <Switch
                checked={effectivePerm.storage === true}
                data-sandbox-perm-storage="true"
                aria-label={formatFluentMessage(l10n, 'lanes-sandbox-perm-storage-label')}
                onCheckedChange={(checked) =>
                  updatePermissions({ ...effectivePerm, storage: checked })
                }
              />
            </div>

            <div className="space-y-1.5 rounded-md border border-border-subtle bg-surface-panel p-2.5">
              <div className="flex items-center gap-1.5 font-medium text-fg-primary">
                <Globe className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-sandbox-perm-net-label')}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Input
                  value={netDomainInput}
                  data-sandbox-perm-net-input="true"
                  onChange={(event) => setNetDomainInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      handleAddNetDomain();
                    }
                  }}
                  placeholder={formatFluentAttribute(
                    l10n,
                    'lanes-sandbox-perm-net-input',
                    'placeholder',
                  )}
                  aria-label={formatFluentAttribute(
                    l10n,
                    'lanes-sandbox-perm-net-input',
                    'aria-label',
                  )}
                  className="h-8 font-mono text-xs"
                />
                <Button
                  variant="secondary"
                  size="sm"
                  className="h-8 shrink-0"
                  onClick={handleAddNetDomain}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'lanes-sandbox-perm-net-add')}</span>
                </Button>
              </div>

              {allowedDomains.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {allowedDomains.map((domain) => (
                    <Badge
                      key={domain}
                      variant="muted"
                      className="gap-1 pr-1 font-mono text-[11px]"
                    >
                      <span>{domain}</span>
                      <button
                        type="button"
                        aria-label={formatFluentAttribute(
                          l10n,
                          'lanes-sandbox-perm-net-remove-aria',
                          'aria-label',
                          { domain },
                        )}
                        onClick={() =>
                          updatePermissions({
                            ...effectivePerm,
                            net: allowedDomains.filter((item) => item !== domain),
                          })
                        }
                        className="rounded p-0.5 hover:bg-surface-elevated cursor-pointer"
                      >
                        <X className="h-2.5 w-2.5" aria-hidden="true" />
                      </button>
                    </Badge>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-surface-panel px-2.5 py-2">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-fg-secondary">
                  {formatFluentMessage(l10n, 'lanes-sandbox-perm-status-label')}
                </span>
                {grantedPermissions?.storage === true && (
                  <Badge variant="success" className="text-[10px]">
                    {formatFluentMessage(l10n, 'lanes-sandbox-perm-granted-storage')}
                  </Badge>
                )}
                {(grantedPermissions?.net?.length ?? 0) > 0 && (
                  <Badge variant="success" className="font-mono text-[10px]">
                    {formatFluentMessage(l10n, 'lanes-sandbox-perm-granted-net', {
                      count: grantedPermissions?.net?.length ?? 0,
                    })}
                  </Badge>
                )}
                {grantedPermissions?.storage !== true &&
                  (grantedPermissions?.net?.length ?? 0) === 0 && (
                    <Badge variant="muted" className="text-[10px]">
                      {formatFluentMessage(l10n, 'lanes-sandbox-perm-granted-none')}
                    </Badge>
                  )}
              </div>

              <div className="flex items-center gap-1.5">
                <Button
                  variant="secondary"
                  size="sm"
                  data-sandbox-grant-permissions="true"
                  disabled={grantBusy || !hasDeclaredPermissions}
                  onClick={() => {
                    void handleGrantDeclaredPermissions(true);
                  }}
                >
                  {formatFluentMessage(l10n, 'lanes-sandbox-perm-grant-btn')}
                </Button>
                {(grantedPermissions?.storage === true ||
                  (grantedPermissions?.net?.length ?? 0) > 0) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={grantBusy}
                    onClick={() => {
                      void handleGrantDeclaredPermissions(false);
                    }}
                  >
                    {formatFluentMessage(l10n, 'lanes-sandbox-perm-revoke-btn')}
                  </Button>
                )}
              </div>
            </div>

            {grantNotice !== null && <Badge variant="success">{grantNotice}</Badge>}
          </div>
        </CollapsiblePanel>

        {/* Collapsed Disclosure 2: Remote Dependency URL Locks (`remoteInputs`) */}
        <CollapsiblePanel
          title={formatFluentMessage(l10n, 'lanes-sandbox-remote-inputs-heading', {
            count: ownRemoteInputs.length,
          })}
          defaultOpen={false}
        >
          <div data-sandbox-remote-inputs-section="true" className="space-y-2.5">
            <p className="text-[11px] text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-sandbox-remote-inputs-desc')}
            </p>

            <div className="grid gap-1.5 sm:grid-cols-3">
              <Input
                value={remoteLayerIdInput}
                onChange={(event) => setRemoteLayerIdInput(event.target.value)}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-sandbox-remote-id-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(
                  l10n,
                  'lanes-sandbox-remote-id-input',
                  'aria-label',
                )}
                className="h-8 font-mono text-xs"
              />
              <Input
                value={remoteUrlInput}
                onChange={(event) => setRemoteUrlInput(event.target.value)}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-sandbox-remote-url-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(
                  l10n,
                  'lanes-sandbox-remote-url-input',
                  'aria-label',
                )}
                className="h-8 font-mono text-xs"
              />
              <Input
                value={remoteShaInput}
                onChange={(event) => setRemoteShaInput(event.target.value)}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-sandbox-remote-sha-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(
                  l10n,
                  'lanes-sandbox-remote-sha-input',
                  'aria-label',
                )}
                className="h-8 font-mono text-xs"
              />
            </div>

            {remoteError !== null && <Badge variant="danger">{remoteError}</Badge>}

            <div className="flex justify-end">
              <Button
                variant="secondary"
                size="sm"
                disabled={
                  remoteLayerIdInput.trim().length === 0 || remoteUrlInput.trim().length === 0
                }
                onClick={handleAddRemoteInput}
              >
                <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-sandbox-remote-add-btn')}</span>
              </Button>
            </div>

            {ownRemoteInputs.length > 0 && (
              <ul className="space-y-1.5">
                {ownRemoteInputs.map(([depId, lock]) => (
                  <li
                    key={depId}
                    className="flex items-center justify-between gap-2 rounded-md border border-border-subtle bg-surface-panel px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-mono font-semibold text-fg-primary">{depId}</div>
                      <div className="truncate font-mono text-fg-muted">{lock.url}</div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6 shrink-0"
                      aria-label={formatFluentMessage(l10n, 'common-action-remove')}
                      onClick={() => onSetRemoteInput(parseLayerId(depId), undefined)}
                    >
                      <Trash2 className="h-3 w-3 text-status-danger" aria-hidden="true" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </CollapsiblePanel>
      </section>
    </div>
  );
}
