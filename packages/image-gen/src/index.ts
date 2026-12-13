import type { Context } from '@deepseek-ai/cordis';
import { registerImageGenRpcHandlers } from './rpc-handlers.ts';
import { VirtualismImageGenService } from './service.ts';

export const PACKAGE_NAME = '@virtualism/image-gen' as const;
export const name = 'virtualism-image-gen' as const;
export const inject: string[] = ['virtualismDb', 'virtualismRpc', 'virtualismAssets'];
export const provide: string[] = ['virtualismImageGen'];

/**
 * Cordis host plugin entrypoint providing `ctx.virtualismImageGen` and mounting
 * `/virtualism` `imageGen/*` RPC endpoints with reversible lifecycle cleanup.
 */
export function apply(ctx: Context): void {
  const service = new VirtualismImageGenService(ctx, {
    db: ctx.virtualismDb,
    assets: ctx.virtualismAssets,
  });
  registerImageGenRpcHandlers(ctx, ctx.virtualismRpc, service);
}

export {
  type ComfyWorkflowVars,
  comfyUiAdapter,
  DEFAULT_COMFYUI_POLL_INTERVAL_MS,
  DEFAULT_COMFYUI_POLL_TIMEOUT_MS,
  DEFAULT_COMFYUI_WORKFLOW_TEMPLATE,
  renderComfyWorkflowGraph,
} from './adapters/comfyui.ts';
export {
  aspectRatioToDashScopeSize,
  DEFAULT_DASHSCOPE_POLL_INTERVAL_MS,
  DEFAULT_DASHSCOPE_POLL_TIMEOUT_MS,
  dashScopeAsyncAdapter,
} from './adapters/dashscope-async.ts';
export { googleGeminiAdapter } from './adapters/google-gemini.ts';
export { openAiImagesAdapter } from './adapters/openai-images.ts';
export { sdWebUiAdapter } from './adapters/sd-webui.ts';
export {
  BUILTIN_IMAGE_PROTOCOL_ADAPTERS,
  decodeImageBase64,
  downloadGeneratedImageBytes,
  type ImageProtocolAdapter,
  type ImageProtocolRequest,
  type ImageProtocolResult,
  type ReferenceImageBlob,
  sleepWithSignal,
} from './adapters.ts';
export { registerImageGenRpcHandlers } from './rpc-handlers.ts';
export {
  type ImageGenCredentialResolver,
  VirtualismImageGenService,
  type VirtualismImageGenServiceOptions,
} from './service.ts';
export {
  BUILTIN_IMAGE_ROUTES,
  IMAGE_GEN_SCHEMA_MODULE_ID,
  IMAGE_GEN_SCHEMA_V1_SQL,
  IMAGE_GEN_SCHEMA_VERSION,
  ImageGenRouteStore,
  type StoredImageRouteRecord,
} from './store.ts';
