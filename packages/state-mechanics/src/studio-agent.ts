import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import type { Context } from '@deepseek-ai/cordis';
import {
  type AgentOptions,
  type AgentRegistry,
  installModelSelection,
} from '@deepseek-ai/dsh-agent';
import type AgentDefaultModelConfig from '@deepseek-ai/dsh-agent-default-model';
import { dshHomePath } from '@deepseek-ai/dsh-home-paths';
import {
  type ContentBlock,
  createUserMessage,
  type ImageBlock,
  type UserMessage,
} from '@deepseek-ai/dsh-llm';
import { extractTextContent } from '@deepseek-ai/dsh-llm/message';
import { type Session, SessionId, type SessionStore } from '@deepseek-ai/dsh-session';
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store';
import type { ToolRegistry } from '@deepseek-ai/dsh-tools';
import type {
  StudioAgentLifecycleHooks,
  StudioAgentPreStepInput,
  VirtualismPromptsService,
} from '@virtualism/prompt-composer';
import {
  type CasSha256,
  DomainError,
  extractStudioAssetMentions,
  foldLayerStack,
  formatCasAssetUri,
  inspectLayerPrimitives,
  isTopLevelProject,
  linearizeLayerIncludes,
  type MediaAssetSummary,
  PLUGIN_RECORD_TYPES,
  type PromptLayerDef,
  type StudioSessionLockPayload,
  type VirtualismAssetsServiceFace,
  type VirtualismRpcRequest,
  type VirtualismRpcResponse,
} from '@virtualism/shared';
import type { SandboxScriptRunner } from './sandbox.ts';
import { buildStudioArchitectSystemPrompt } from './studio-agent/prompt.ts';
import {
  createStudioTools,
  type StudioToolsBundle,
  summarizeFoldedComposition,
} from './studio-agent/tools.ts';

export { buildStudioArchitectSystemPrompt } from './studio-agent/prompt.ts';
export {
  createStudioTools,
  type FoldedCompositionSummary,
  STUDIO_DELETE_LAYER_TOOL_NAME,
  STUDIO_DESIGN_FRONTEND_TOOL_NAME,
  STUDIO_INSPECT_WORKSPACE_TOOL_NAME,
  STUDIO_READ_LAYER_TOOL_NAME,
  STUDIO_TEST_MECHANIC_TOOL_NAME,
  STUDIO_TOOL_NAMES,
  STUDIO_UPSERT_LAYER_TOOL_NAME,
  type StudioToolName,
  type StudioToolsBundle,
  type StudioToolsDeps,
  summarizeFoldedComposition,
} from './studio-agent/tools.ts';

export const MAX_HYDRATED_LAYERS_PER_TURN = 8;
export const MAX_HYDRATED_CAS_ASSETS_PER_TURN = 6;
export const MAX_INLINE_SVG_BYTES = 8192;

type StudioImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

export interface StudioAttachmentsFace {
  saveImages(
    inputs: readonly {
      readonly data: Uint8Array;
      readonly mediaType: StudioImageMediaType;
      readonly name?: string;
    }[],
  ): Promise<readonly ImageBlock['attachment'][]>;
}

interface SessionTitleFace {
  rename(session: Session, title: string): unknown;
}

export interface StudioAgentDeps {
  readonly assets: VirtualismAssetsServiceFace;
  readonly prompts: VirtualismPromptsService;
  readonly sessions: SessionStore;
  readonly agents: AgentRegistry;
  readonly sandboxRunner: SandboxScriptRunner;
  readonly agentDefaultModel?: AgentDefaultModelConfig;
  readonly getAgentDefaultModel?: () => AgentDefaultModelConfig | undefined;
  readonly getAttachments?: () => unknown;
  readonly getSessionTitle?: () => unknown;
  readonly validateModelSelection?: (selection: {
    readonly provider: string;
    readonly model: string;
  }) => Promise<void>;
  readonly sessionCwd?: string;
}

function escapeXmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function escapeXmlText(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function isRasterImageMediaType(mimeType: string): mimeType is StudioImageMediaType {
  return (
    mimeType === 'image/png' ||
    mimeType === 'image/jpeg' ||
    mimeType === 'image/webp' ||
    mimeType === 'image/gif'
  );
}

function resolveAttachmentsFace(raw: unknown): StudioAttachmentsFace | undefined {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const saveImagesFn: unknown = Reflect.get(raw, 'saveImages');
  if (typeof saveImagesFn !== 'function') {
    return undefined;
  }
  return {
    async saveImages(inputs) {
      const result: unknown = await Reflect.apply(saveImagesFn, raw, [inputs]);
      if (!Array.isArray(result)) {
        return [];
      }
      const refs: ImageBlock['attachment'][] = [];
      for (const item of result) {
        if (
          typeof item === 'object' &&
          item !== null &&
          typeof Reflect.get(item, 'attachmentId') === 'string' &&
          typeof Reflect.get(item, 'mediaType') === 'string'
        ) {
          refs.push(item as ImageBlock['attachment']);
        }
      }
      return refs;
    },
  };
}

function resolveSessionTitleFace(raw: unknown): SessionTitleFace | undefined {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const renameFn: unknown = Reflect.get(raw, 'rename');
  if (typeof renameFn !== 'function') {
    return undefined;
  }
  return {
    rename(session, title) {
      return Reflect.apply(renameFn, raw, [session, title]);
    },
  };
}

function maybeInstallModelSelection(agentCtx: Context): void {
  if (
    typeof agentCtx === 'object' &&
    agentCtx !== null &&
    typeof Reflect.get(agentCtx, 'on') === 'function'
  ) {
    installModelSelection(agentCtx);
  }
}

function formatFocusedLayerSummaryXml(layer: Readonly<PromptLayerDef>): string {
  const inspection = inspectLayerPrimitives(layer);
  const kind = layer.kind ?? (isTopLevelProject(layer) ? 'vrecipe' : 'vlayer');
  const attrs = [
    `id="${escapeXmlAttr(layer.id)}"`,
    `title="${escapeXmlAttr(layer.title)}"`,
    `kind="${escapeXmlAttr(kind)}"`,
    ...(layer.ownerProjectId !== undefined
      ? [`ownerProjectId="${escapeXmlAttr(layer.ownerProjectId)}"`]
      : []),
  ];

  const detailObj = {
    version: layer.version,
    ...(layer.includes !== undefined && layer.includes.length > 0
      ? { includes: [...layer.includes] }
      : {}),
    sections: layer.sections !== undefined ? Object.keys(layer.sections) : [],
    triggers: layer.triggers !== undefined ? Object.keys(layer.triggers) : [],
    stateFields: layer.state?.fieldsPatch !== undefined ? Object.keys(layer.state.fieldsPatch) : [],
    capabilities: layer.capabilities !== undefined ? Object.keys(layer.capabilities) : [],
    tables: layer.tables !== undefined ? Object.keys(layer.tables) : [],
    scripts: layer.scripts !== undefined ? Object.keys(layer.scripts) : [],
    hasSandboxUi: inspection.hasSandboxUi,
  };

  return `  <focused_layer ${attrs.join(' ')}>${escapeXmlText(JSON.stringify(detailObj))}</focused_layer>`;
}

/**
 * Orchestrates Virtualism Studio Agent sessions (`studio/createSession`,
 * `studio/setWorkspaceContext`), scoped Studio tools, and multimodal `@layer` / `@cas`
 * pre-step hydration for DSH agents.
 */
export class VirtualismStudioAgent {
  private readonly deps: Readonly<StudioAgentDeps>;
  readonly tools: StudioToolsBundle;
  readonly toolRegistry: Pick<ToolRegistry, 'get' | 'getAll'>;
  readonly lifecycleHooks: StudioAgentLifecycleHooks;

  constructor(deps: Readonly<StudioAgentDeps>) {
    this.deps = deps;
    this.tools = createStudioTools({
      assets: deps.assets,
      prompts: deps.prompts,
      sandboxRunner: deps.sandboxRunner,
    });
    this.toolRegistry = this.tools.toolRegistry;
    this.lifecycleHooks = {
      buildSystemPrompt: () => buildStudioArchitectSystemPrompt(),
      augmentPreStepMessages: (input) => this.augmentPreStepMessages(input),
    };
  }

  private currentModelSelection():
    | ReturnType<AgentDefaultModelConfig['currentSelection']>
    | undefined {
    const modelConfig = this.deps.getAgentDefaultModel?.() ?? this.deps.agentDefaultModel;
    return modelConfig?.currentSelection();
  }

  private buildLiveAgentOptions(): AgentOptions | undefined {
    const fallback = this.currentModelSelection();
    if (fallback === undefined) {
      return undefined;
    }
    const readCurrent = () => this.currentModelSelection() ?? fallback;
    return {
      get provider() {
        return readCurrent().provider;
      },
      get model() {
        return readCurrent().model;
      },
      get reasoningEffort() {
        return readCurrent().reasoningEffort;
      },
    };
  }

  private resolveDefaultSessionCwd(): string {
    return this.deps.sessionCwd ?? dshHomePath('virtualism', 'studio');
  }

  private resolveInitialSessionTitle(
    request: VirtualismRpcRequest<'studio/createSession'>,
  ): string {
    if (request.title !== undefined && request.title.trim().length > 0) {
      return request.title.trim();
    }
    if (request.activeProjectId !== undefined) {
      const project = this.deps.assets.getLayer(request.activeProjectId);
      return project !== undefined
        ? `Studio: ${project.title}`
        : `Studio: ${request.activeProjectId}`;
    }
    if (request.focusedLayerId !== undefined) {
      const focused = this.deps.assets.getLayer(request.focusedLayerId);
      return focused !== undefined
        ? `Studio: ${focused.title}`
        : `Studio: ${request.focusedLayerId}`;
    }
    return 'Studio Workspace';
  }

  /**
   * Creates a dedicated Studio Agent session tagged with `plugin:virtualism/studio-session-lock`
   * so the host mounts `virtualism:studio-architect`, isolates story tools, and partitions
   * Studio sessions cleanly from Story Play sessions in `remote.session.list()`.
   *
   * @throws {DomainError} `INVALID_MODEL_SELECTION`
   */
  async createSession(
    request: VirtualismRpcRequest<'studio/createSession'>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'studio/createSession'>> {
    signal.throwIfAborted();

    const hasProvider = request.provider !== undefined;
    const hasModel = request.model !== undefined;
    if (hasProvider !== hasModel) {
      throw new DomainError(
        'INVALID_MODEL_SELECTION',
        'Both provider and model must be specified together when overriding the Studio model',
      );
    }
    if (
      request.provider !== undefined &&
      request.model !== undefined &&
      this.deps.validateModelSelection !== undefined
    ) {
      await this.deps.validateModelSelection({
        provider: request.provider,
        model: request.model,
      });
      signal.throwIfAborted();
    }

    const sessionId = SessionId(`vt-studio-${randomUUID()}`);
    const title = this.resolveInitialSessionTitle(request);
    const sessionCwd = this.resolveDefaultSessionCwd();
    await mkdir(sessionCwd, { recursive: true });
    signal.throwIfAborted();

    const lockPayload: StudioSessionLockPayload = {
      schemaVersion: 1,
      ...(request.activeProjectId !== undefined
        ? { activeProjectId: request.activeProjectId }
        : {}),
      ...(request.focusedLayerId !== undefined ? { focusedLayerId: request.focusedLayerId } : {}),
      createdAtMs: Date.now(),
    };

    const agentOptions = this.buildLiveAgentOptions();
    const handle = await this.deps.agents.create({
      sessionId,
      ...(agentOptions !== undefined ? { agentOptions } : {}),
      meta: { cwd: sessionCwd },
      signal,
      setup: (agentCtx, agent) => {
        maybeInstallModelSelection(agentCtx);
        appendPluginRecord(agent.session, PLUGIN_RECORD_TYPES.studioSessionLock, lockPayload);
        if (request.provider !== undefined && request.model !== undefined) {
          agent.model.select({
            provider: request.provider,
            model: request.model,
          });
        }
      },
    });

    const sessionTitleService = resolveSessionTitleFace(this.deps.getSessionTitle?.());
    if (sessionTitleService !== undefined) {
      try {
        sessionTitleService.rename(handle.agent.session, title);
      } catch {
        // Optional title persistence must never break Studio session creation.
      }
    }

    return {
      sessionId,
      title,
    };
  }

  /**
   * Updates the active project and/or focused layer recorded on an existing Studio session.
   *
   * @throws {DomainError} `SESSION_NOT_FOUND` | `NOT_STUDIO_SESSION`
   */
  async setWorkspaceContext(
    request: VirtualismRpcRequest<'studio/setWorkspaceContext'>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'studio/setWorkspaceContext'>> {
    signal.throwIfAborted();

    let session = this.deps.sessions.get(request.sessionId);
    if (session === undefined) {
      const agentOptions = this.buildLiveAgentOptions();
      try {
        const resumed = await this.deps.agents.resume({
          resumeSessionId: request.sessionId,
          ...(agentOptions !== undefined ? { agentOptions } : {}),
          setup: (agentCtx) => {
            maybeInstallModelSelection(agentCtx);
          },
          signal,
        });
        session = resumed.agent.session;
      } catch (err: unknown) {
        if (signal.aborted) {
          throw err;
        }
        throw new DomainError(
          'SESSION_NOT_FOUND',
          `Studio session "${request.sessionId}" was not found`,
          { cause: err },
        );
      }
    }

    if (!this.deps.prompts.isStudioSession(session)) {
      throw new DomainError(
        'NOT_STUDIO_SESSION',
        `Session "${request.sessionId}" is not a Studio Agent session`,
      );
    }

    const prev = this.deps.prompts.studioSessionStateOf(session);
    const nextPayload: StudioSessionLockPayload = {
      schemaVersion: 1,
      ...(request.activeProjectId !== undefined
        ? { activeProjectId: request.activeProjectId }
        : {}),
      ...(request.focusedLayerId !== undefined ? { focusedLayerId: request.focusedLayerId } : {}),
      createdAtMs: prev?.createdAtMs ?? Date.now(),
    };

    appendPluginRecord(session, PLUGIN_RECORD_TYPES.studioSessionLock, nextPayload);

    return { updated: true };
  }

  /**
   * Pre-step hydration hook appending `<studio_workspace_focus>` plus hydrated `@layer:<id>`
   * definitions and `@cas:<sha256>` / `cas://sha256/<sha256>` media metadata + raster `ImageBlock`s.
   */
  async augmentPreStepMessages(
    input: Readonly<StudioAgentPreStepInput>,
  ): Promise<readonly UserMessage[]> {
    input.signal.throwIfAborted();

    const studioLock = this.deps.prompts.studioSessionStateOf(input.session);
    const focusLines: string[] = [];

    if (studioLock?.activeProjectId !== undefined) {
      const project = this.deps.assets.getLayer(studioLock.activeProjectId);
      if (project !== undefined) {
        try {
          const linearized = linearizeLayerIncludes([project.id], (id) =>
            this.deps.assets.getLayer(id),
          );
          const foldedSummary = summarizeFoldedComposition(foldLayerStack(linearized));
          focusLines.push(
            `  <active_project id="${escapeXmlAttr(project.id)}" title="${escapeXmlAttr(project.title)}">${escapeXmlText(
              JSON.stringify({
                version: project.version,
                includes: [...(project.includes ?? [])],
                ...foldedSummary,
              }),
            )}</active_project>`,
          );
        } catch (err: unknown) {
          const errMessage = err instanceof Error ? err.message : String(err);
          focusLines.push(
            `  <active_project id="${escapeXmlAttr(project.id)}" title="${escapeXmlAttr(project.title)}" foldError="${escapeXmlAttr(errMessage)}" />`,
          );
        }
      } else {
        focusLines.push(
          `  <missing_active_project id="${escapeXmlAttr(studioLock.activeProjectId)}" />`,
        );
      }
    }

    if (
      studioLock?.focusedLayerId !== undefined &&
      studioLock.focusedLayerId !== studioLock.activeProjectId
    ) {
      const focused = this.deps.assets.getLayer(studioLock.focusedLayerId);
      if (focused !== undefined) {
        focusLines.push(formatFocusedLayerSummaryXml(focused));
      } else {
        focusLines.push(
          `  <missing_focused_layer id="${escapeXmlAttr(studioLock.focusedLayerId)}" />`,
        );
      }
    }

    const focusXml =
      focusLines.length > 0
        ? `<studio_workspace_focus>\n${focusLines.join('\n')}\n</studio_workspace_focus>`
        : '<studio_workspace_focus empty="true" />';

    // Collect user prompt text from current turn messages to hydrate @layer and @cas references
    const textChunks: string[] = [];
    for (const msg of input.messages) {
      if (msg.source.kind === 'virtualism:studio-context') {
        continue;
      }
      const chunk = extractTextContent(msg.content, { separator: '\n' }).trim();
      if (chunk.length > 0) {
        textChunks.push(chunk);
      }
    }

    const mentions = extractStudioAssetMentions(textChunks.join('\n'));
    const assetLines: string[] = [];
    const imageBlocks: ImageBlock[] = [];

    const hydratedLayerIds = mentions.layerIds.slice(0, MAX_HYDRATED_LAYERS_PER_TURN);
    for (const layerId of hydratedLayerIds) {
      const layer = this.deps.assets.getLayer(layerId);
      if (layer === undefined) {
        assetLines.push(`  <missing_layer id="${escapeXmlAttr(layerId)}" />`);
      } else {
        assetLines.push(
          `  <referenced_layer id="${escapeXmlAttr(layer.id)}">${escapeXmlText(JSON.stringify(layer))}</referenced_layer>`,
        );
      }
    }
    if (mentions.layerIds.length > MAX_HYDRATED_LAYERS_PER_TURN) {
      assetLines.push(
        `  <truncated_layers omittedCount="${mentions.layerIds.length - MAX_HYDRATED_LAYERS_PER_TURN}" />`,
      );
    }

    const hydratedCasShas = mentions.casSha256s.slice(0, MAX_HYDRATED_CAS_ASSETS_PER_TURN);
    if (hydratedCasShas.length > 0) {
      const mediaBySha = new Map<CasSha256, MediaAssetSummary>();
      if (this.deps.assets.listMediaAssets !== undefined) {
        try {
          const list = await this.deps.assets.listMediaAssets(input.signal);
          for (const item of list) {
            mediaBySha.set(item.sha256, item);
          }
        } catch (err: unknown) {
          if (input.signal.aborted) {
            throw err;
          }
          // Fall back to raw CAS mime/size metadata if index lookup fails.
        }
      }
      input.signal.throwIfAborted();

      const attachments = resolveAttachmentsFace(this.deps.getAttachments?.());
      const decoder = new TextDecoder('utf-8');

      for (const sha256 of hydratedCasShas) {
        const uri = formatCasAssetUri(sha256);
        const blob = await this.deps.assets.readCasAsset(sha256);
        input.signal.throwIfAborted();

        if (blob === undefined) {
          assetLines.push(`  <missing_cas_asset uri="${escapeXmlAttr(uri)}" />`);
          continue;
        }

        const meta = mediaBySha.get(sha256);
        const mimeType = meta?.mimeType ?? blob.mimeType;
        const byteSize = blob.bytes.byteLength;
        const label = meta?.label ?? '';
        let attachedAsImage = false;

        if (isRasterImageMediaType(mimeType) && attachments !== undefined) {
          try {
            const savedRefs = await attachments.saveImages([
              {
                data: blob.bytes,
                mediaType: mimeType,
                name: label.length > 0 ? label : sha256.slice(0, 12),
              },
            ]);
            input.signal.throwIfAborted();
            const firstRef = savedRefs[0];
            if (firstRef !== undefined) {
              imageBlocks.push({
                type: 'image',
                attachment: firstRef,
              });
              attachedAsImage = true;
            }
          } catch (err: unknown) {
            if (input.signal.aborted) {
              throw err;
            }
            // Degrade gracefully to text metadata when attachment admission rejects bytes or is unavailable.
          }
        }

        const attrs = [
          `uri="${escapeXmlAttr(uri)}"`,
          `mimeType="${escapeXmlAttr(mimeType)}"`,
          `byteSize="${byteSize}"`,
          `label="${escapeXmlAttr(label)}"`,
          ...(attachedAsImage ? ['attachedAsImage="true"'] : []),
        ].join(' ');

        if (mimeType === 'image/svg+xml' && byteSize <= MAX_INLINE_SVG_BYTES) {
          const svgSource = decoder.decode(blob.bytes);
          assetLines.push(
            `  <referenced_cas_asset ${attrs}>\n    <svg_source>${escapeXmlText(svgSource)}</svg_source>\n  </referenced_cas_asset>`,
          );
        } else {
          assetLines.push(`  <referenced_cas_asset ${attrs} />`);
        }
      }
    }
    if (mentions.casSha256s.length > MAX_HYDRATED_CAS_ASSETS_PER_TURN) {
      assetLines.push(
        `  <truncated_cas_assets omittedCount="${mentions.casSha256s.length - MAX_HYDRATED_CAS_ASSETS_PER_TURN}" />`,
      );
    }

    const xmlParts = [focusXml];
    if (assetLines.length > 0) {
      xmlParts.push(`<referenced_assets>\n${assetLines.join('\n')}\n</referenced_assets>`);
    }
    const contextXml = `<studio_context>\n${xmlParts.join('\n')}\n</studio_context>`;

    const content: ContentBlock[] = [{ type: 'text', text: contextXml }, ...imageBlocks];
    const contextMessage = createUserMessage({
      content,
      source: {
        kind: 'virtualism:studio-context',
        turn: input.turn,
      },
    });

    return [...input.messages, contextMessage];
  }
}
