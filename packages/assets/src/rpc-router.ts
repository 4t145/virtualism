import { type Context, Service } from '@deepseek-ai/cordis';
import {
  type ConnectionRpcFailure,
  type ConnectionRpcHandlerResult,
  HostConnectionService,
} from '@deepseek-ai/dsh-client-connection';
import {
  compareUtf16,
  DomainError,
  VIRTUALISM_RPC_CHANNEL,
  type VirtualismRpcHandler,
  type VirtualismRpcRegistryFace,
} from '@virtualism/shared';
import { ZodError, type z } from 'zod';

interface RegisteredEndpoint {
  readonly endpoint: string;
  readonly invoke: (payload: unknown, signal: AbortSignal) => Promise<unknown>;
}

function isAbortError(error: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) {
    return true;
  }
  if (error instanceof Error && error.name === 'AbortError') {
    return true;
  }
  return false;
}

function formatZodIssues(error: ZodError): Readonly<{ issues: readonly unknown[] }> {
  return {
    issues: error.issues.map((issue) => ({
      code: issue.code,
      path: issue.path,
      message: issue.message,
    })),
  };
}

function toConnectionRpcFailure(error: unknown, signal: AbortSignal): ConnectionRpcFailure {
  if (error instanceof DomainError) {
    const details = error.cause instanceof ZodError ? formatZodIssues(error.cause) : {};
    return {
      code: error.code,
      message: error.message,
      details,
    };
  }
  if (isAbortError(error, signal)) {
    return {
      code: 'ABORTED',
      message: error instanceof Error ? error.message : 'Request was aborted',
      details: {},
    };
  }
  return {
    code: 'INTERNAL_ERROR',
    message: error instanceof Error ? error.message : String(error),
    details: {},
  };
}

/**
 * Cordis host service providing `ctx.virtualismRpc` — a reversible endpoint registry bound
 * to the dedicated `/virtualism` authenticated Connection RPC channel when `connection` is present,
 * while remaining directly dispatchable in headless test environments.
 */
export class VirtualismRpcRouter extends Service implements VirtualismRpcRegistryFace {
  private readonly routes = new Map<string, RegisteredEndpoint>();

  constructor(ctx: Context) {
    super(ctx, 'virtualismRpc');

    ctx.inject(['connection'], (connCtx) => {
      const bindChannel = (targetCtx: Context): void => {
        targetCtx.effect(() =>
          targetCtx.connection.rpc.handle(VIRTUALISM_RPC_CHANNEL, (endpoint, payload, signal) =>
            this.handleConnectionRpc(endpoint, payload, signal),
          ),
        );
      };

      // HostConnectionService.rpc.handle requires `webServer` to mount HTTP prefix routes;
      // defer mounting until `webServer` is present so CLI/headless runs never throw.
      if (
        connCtx.connection instanceof HostConnectionService &&
        connCtx.get('webServer') === undefined
      ) {
        connCtx.inject(['webServer'], (wsCtx) => {
          bindChannel(wsCtx);
        });
        return;
      }

      bindChannel(connCtx);
    });
  }

  /**
   * Registers an endpoint handler with strict Zod request and response validation.
   * Returns an idempotent disposer that unregisters the endpoint.
   * @throws {DomainError} `INVALID_RPC_ENDPOINT` | `RPC_ENDPOINT_ALREADY_REGISTERED`
   */
  register<Req, Res>(
    endpoint: string,
    reqSchema: z.ZodType<Req>,
    resSchema: z.ZodType<Res>,
    handler: VirtualismRpcHandler<Req, Res>,
  ): () => void {
    const normalized = endpoint.trim();
    if (normalized.length === 0) {
      throw new DomainError('INVALID_RPC_ENDPOINT', 'RPC endpoint name must be non-empty');
    }
    if (this.routes.has(normalized)) {
      throw new DomainError(
        'RPC_ENDPOINT_ALREADY_REGISTERED',
        `RPC endpoint "${normalized}" is already registered on ${VIRTUALISM_RPC_CHANNEL}`,
      );
    }

    const entry: RegisteredEndpoint = {
      endpoint: normalized,
      invoke: async (payload: unknown, signal: AbortSignal): Promise<unknown> => {
        signal.throwIfAborted();
        const parsedReq = reqSchema.safeParse(payload);
        if (!parsedReq.success) {
          throw new DomainError(
            'RPC_INVALID_REQUEST',
            `Invalid request payload for "${normalized}": ${parsedReq.error.message}`,
            { cause: parsedReq.error },
          );
        }

        const rawRes = await handler(parsedReq.data, signal);
        signal.throwIfAborted();

        const parsedRes = resSchema.safeParse(rawRes);
        if (!parsedRes.success) {
          throw new DomainError(
            'RPC_INVALID_RESPONSE',
            `Invalid response payload from "${normalized}": ${parsedRes.error.message}`,
            { cause: parsedRes.error },
          );
        }
        return parsedRes.data;
      },
    };

    this.routes.set(normalized, entry);
    return () => {
      if (this.routes.get(normalized) === entry) {
        this.routes.delete(normalized);
      }
    };
  }

  /**
   * Validates and executes a registered endpoint directly.
   * @throws {DomainError} `RPC_ENDPOINT_NOT_FOUND` | `RPC_INVALID_REQUEST` | `RPC_INVALID_RESPONSE`
   */
  async dispatch(endpoint: string, payload: unknown, signal: AbortSignal): Promise<unknown> {
    signal.throwIfAborted();
    const normalized = endpoint.trim();
    const entry = this.routes.get(normalized);
    if (entry === undefined) {
      throw new DomainError(
        'RPC_ENDPOINT_NOT_FOUND',
        `Unknown RPC endpoint "${normalized}" on ${VIRTUALISM_RPC_CHANNEL}`,
      );
    }
    return entry.invoke(payload, signal);
  }

  /**
   * Connection-facing handler returning structured `ConnectionRpcHandlerResult` envelopes.
   */
  async handleConnectionRpc(
    endpoint: string,
    payload: unknown,
    signal: AbortSignal,
  ): Promise<ConnectionRpcHandlerResult> {
    try {
      const value = await this.dispatch(endpoint, payload, signal);
      return { ok: true, value };
    } catch (error) {
      return {
        ok: false,
        error: toConnectionRpcFailure(error, signal),
      };
    }
  }

  listEndpoints(): readonly string[] {
    return [...this.routes.keys()].sort(compareUtf16);
  }
}
