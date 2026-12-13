import type { Context } from '@deepseek-ai/cordis';
import {
  VIRTUALISM_RPC_SCHEMAS,
  type VirtualismImageGenFace,
  type VirtualismRpcRegistryFace,
} from '@virtualism/shared';

/**
 * Reversibly mounts all `imageGen/*` endpoints onto `ctx.virtualismRpc`.
 */
export function registerImageGenRpcHandlers(
  ctx: Context,
  rpc: VirtualismRpcRegistryFace,
  service: VirtualismImageGenFace,
): void {
  ctx.effect(() => {
    const disposers: Array<() => void> = [
      rpc.register(
        'imageGen/getConfig',
        VIRTUALISM_RPC_SCHEMAS['imageGen/getConfig'].request,
        VIRTUALISM_RPC_SCHEMAS['imageGen/getConfig'].response,
        (_req, signal) => service.getConfig(signal),
      ),
      rpc.register(
        'imageGen/saveRoute',
        VIRTUALISM_RPC_SCHEMAS['imageGen/saveRoute'].request,
        VIRTUALISM_RPC_SCHEMAS['imageGen/saveRoute'].response,
        (req, signal) =>
          service.saveRoute(
            req.route,
            req.setAsDefault !== undefined ? { setAsDefault: req.setAsDefault } : undefined,
            signal,
          ),
      ),
      rpc.register(
        'imageGen/deleteRoute',
        VIRTUALISM_RPC_SCHEMAS['imageGen/deleteRoute'].request,
        VIRTUALISM_RPC_SCHEMAS['imageGen/deleteRoute'].response,
        (req, signal) => service.deleteRoute(req.routeId, signal),
      ),
      rpc.register(
        'imageGen/setDefaultRoute',
        VIRTUALISM_RPC_SCHEMAS['imageGen/setDefaultRoute'].request,
        VIRTUALISM_RPC_SCHEMAS['imageGen/setDefaultRoute'].response,
        (req, signal) => service.setDefaultRoute(req.defaultRouteId, signal),
      ),
      rpc.register(
        'imageGen/generate',
        VIRTUALISM_RPC_SCHEMAS['imageGen/generate'].request,
        VIRTUALISM_RPC_SCHEMAS['imageGen/generate'].response,
        (req, signal) => service.generate(req, signal),
      ),
    ];

    return () => {
      while (disposers.length > 0) {
        disposers.pop()?.();
      }
    };
  });
}
