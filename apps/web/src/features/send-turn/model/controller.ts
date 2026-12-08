import type { ClientRemote, SessionRequestId } from '@deepseek-ai/dsh-api-remotes/client';
import type { RoomVisibility, SessionId } from '@virtualism/shared';
import type { TavernRpcClient } from '../../../shared/rpc-client.ts';
import { createObservableStore, type ObservableSnapshot } from '../../../shared/store.ts';

export type SendTurnPhase =
  | { readonly kind: 'idle' }
  | { readonly kind: 'sending' }
  | { readonly kind: 'cancelling' }
  | { readonly kind: 'error'; readonly code: string; readonly message: string };

export interface SendTurnOutcome {
  readonly ok: boolean;
  readonly code?: string;
  readonly message?: string;
}

export interface SendTurnController extends ObservableSnapshot<SendTurnPhase> {
  send(
    sessionId: SessionId,
    text: string,
    options?: Readonly<{ mode?: 'queue' | 'steer'; signal?: AbortSignal }>,
  ): Promise<SendTurnOutcome>;
  sendRoomTurn(
    sessionId: SessionId,
    text: string,
    options?: Readonly<{ visibility?: RoomVisibility; signal?: AbortSignal }>,
  ): Promise<SendTurnOutcome>;
  cancel(sessionId: SessionId): Promise<SendTurnOutcome>;
  clearError(): void;
}

function mintRequestId(): SessionRequestId {
  const raw =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `req-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return raw as SessionRequestId;
}

function readClientTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

/**
 * React-free controller dispatching user prompts and cancellations to the active
 * DSH session via `ctx.remote.session`, and multi-actor room turns / whispers
 * via `/virtualism` RPC `rooms/sendTurn`.
 */
export function createSendTurnController(
  sessionRemote: Pick<ClientRemote['session'], 'prompt' | 'cancel'>,
  rpc?: Pick<TavernRpcClient, 'call'>,
): SendTurnController {
  const store = createObservableStore<SendTurnPhase>({ kind: 'idle' });

  return {
    getSnapshot(): SendTurnPhase {
      return store.getSnapshot();
    },

    subscribe(listener: () => void): () => void {
      return store.subscribe(listener);
    },

    async send(
      sessionId: SessionId,
      text: string,
      options?: Readonly<{ mode?: 'queue' | 'steer'; signal?: AbortSignal }>,
    ): Promise<SendTurnOutcome> {
      const trimmed = text.trim();
      if (trimmed.length === 0) {
        return { ok: false, code: 'EMPTY_PROMPT', message: 'Prompt cannot be empty' };
      }
      options?.signal?.throwIfAborted();
      store.set({ kind: 'sending' });

      const tz = readClientTimeZone();
      const result = await sessionRemote.prompt(
        {
          requestId: mintRequestId(),
          sessionId,
          mode: options?.mode ?? 'queue',
          content: [{ type: 'text', text: trimmed }],
          ...(tz !== undefined ? { clientTimeZone: tz } : {}),
        },
        options?.signal,
      );

      if (!result.ok) {
        const message = result.error.message;
        const code = result.error.code;
        store.set({ kind: 'error', code, message });
        return { ok: false, code, message };
      }

      store.set({ kind: 'idle' });
      return { ok: true };
    },

    async sendRoomTurn(
      sessionId: SessionId,
      text: string,
      options?: Readonly<{ visibility?: RoomVisibility; signal?: AbortSignal }>,
    ): Promise<SendTurnOutcome> {
      const trimmed = text.trim();
      if (trimmed.length === 0) {
        return { ok: false, code: 'EMPTY_PROMPT', message: 'Prompt cannot be empty' };
      }
      options?.signal?.throwIfAborted();
      if (rpc === undefined) {
        const error = {
          code: 'ROOM_RPC_UNAVAILABLE',
          message: 'Multi-actor room RPC client is unavailable',
        };
        store.set({ kind: 'error', ...error });
        return { ok: false, ...error };
      }

      store.set({ kind: 'sending' });
      const result = await rpc.call(
        'rooms/sendTurn',
        {
          sessionId,
          prompt: trimmed,
          ...(options?.visibility !== undefined ? { visibility: options.visibility } : {}),
        },
        options?.signal,
      );

      if (!result.ok) {
        const code = result.error.code;
        const message = result.error.message;
        store.set({ kind: 'error', code, message });
        return { ok: false, code, message };
      }

      store.set({ kind: 'idle' });
      return { ok: true };
    },

    async cancel(sessionId: SessionId): Promise<SendTurnOutcome> {
      store.set({ kind: 'cancelling' });
      const result = await sessionRemote.cancel({ sessionId });
      if (!result.ok) {
        const message = result.error.message;
        const code = result.error.code;
        store.set({ kind: 'error', code, message });
        return { ok: false, code, message };
      }
      store.set({ kind: 'idle' });
      return { ok: true };
    },

    clearError(): void {
      if (store.getSnapshot().kind === 'error') {
        store.set({ kind: 'idle' });
      }
    },
  };
}
