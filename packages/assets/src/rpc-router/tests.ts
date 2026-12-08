import { Context } from '@deepseek-ai/cordis';
import type { ConnectionRpcHandler } from '@deepseek-ai/dsh-client-connection';
import * as clientConnectionPlugin from '@deepseek-ai/dsh-client-connection';
import { DomainError, VIRTUALISM_RPC_CHANNEL } from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { VirtualismRpcRouter } from '../rpc-router.ts';

describe('VirtualismRpcRouter', () => {
  it('dispatches headless requests with strict request/response schema validation and reversible unregister', async () => {
    const ctx = new Context();
    let router: VirtualismRpcRouter | undefined;
    const fiber = ctx.plugin((c) => {
      router = new VirtualismRpcRouter(c);
    });
    await fiber;
    expect(router).toBeDefined();

    const unregister = router?.register(
      'echo/ping',
      z.object({ count: z.number().int().positive() }),
      z.object({ doubled: z.number().int() }),
      (req) => ({ doubled: req.count * 2 }),
    );
    expect(router?.listEndpoints()).toEqual(['echo/ping']);

    const ac = new AbortController();
    const okRes = await router?.dispatch('echo/ping', { count: 21 }, ac.signal);
    expect(okRes).toEqual({ doubled: 42 });

    await expect(router?.dispatch('echo/ping', { count: -1 }, ac.signal)).rejects.toMatchObject({
      code: 'RPC_INVALID_REQUEST',
    });

    await expect(router?.dispatch('echo/missing', {}, ac.signal)).rejects.toMatchObject({
      code: 'RPC_ENDPOINT_NOT_FOUND',
    });

    // Reject duplicate registration
    expect(() => router?.register('echo/ping', z.object({}), z.object({}), () => ({}))).toThrow(
      DomainError,
    );

    unregister?.();
    expect(router?.listEndpoints()).toEqual([]);

    await fiber.dispose();
  });

  it('binds to ctx.connection.rpc.handle("/virtualism") and wraps errors into ConnectionRpcHandlerResult', async () => {
    const registeredChannels: string[] = [];
    let capturedHandler: ConnectionRpcHandler | undefined;
    let disposed = false;

    const isoCtx = new Context();
    const baseConnFiber = isoCtx.plugin(clientConnectionPlugin);
    await baseConnFiber;
    const baseConn = isoCtx.get('connection');
    expect(baseConn).toBeDefined();
    if (baseConn === undefined) {
      return;
    }

    const wrappedCtx = isoCtx.isolate('connection');
    const wrapFiber = wrappedCtx.plugin((c) => {
      c.provide('connection', {
        rpc: {
          handle: (channel: string, handler: ConnectionRpcHandler) => {
            registeredChannels.push(channel);
            capturedHandler = handler;
            return async () => {
              disposed = true;
              capturedHandler = undefined;
            };
          },
          intercept: baseConn.rpc.intercept.bind(baseConn.rpc),
        },
        fetch: baseConn.fetch,
        browserPeer: baseConn.browserPeer,
        allowsRemoteAuthorities: baseConn.allowsRemoteAuthorities,
        createSharedFetchHandler: baseConn.createSharedFetchHandler.bind(baseConn),
        admit: baseConn.admit.bind(baseConn),
        createPeer: baseConn.createPeer.bind(baseConn),
      });
    });
    await wrapFiber;

    let router: VirtualismRpcRouter | undefined;
    const routerFiber = wrappedCtx.plugin((c) => {
      router = new VirtualismRpcRouter(c);
    });
    await routerFiber;

    expect(registeredChannels).toEqual([VIRTUALISM_RPC_CHANNEL]);
    expect(capturedHandler).toBeDefined();

    router?.register(
      'test/broken-output',
      z.object({ failDomain: z.boolean() }),
      z.object({ expected: z.string().min(5) }),
      (req) => {
        if (req.failDomain) {
          throw new DomainError('CUSTOM_FAILURE', 'domain broke');
        }
        // Fails outgoing min(5) response validation without any unsafe casts
        return { expected: 'hi' };
      },
    );

    const ac = new AbortController();
    const peer = baseConn.browserPeer;

    const domainFail = await capturedHandler?.(
      'test/broken-output',
      { failDomain: true },
      ac.signal,
      peer,
    );
    expect(domainFail).toEqual({
      ok: false,
      error: {
        code: 'CUSTOM_FAILURE',
        message: 'domain broke',
        details: {},
      },
    });

    const badOutput = await capturedHandler?.(
      'test/broken-output',
      { failDomain: false },
      ac.signal,
      peer,
    );
    expect(badOutput?.ok).toBe(false);
    if (badOutput && !badOutput.ok) {
      expect(badOutput.error.code).toBe('RPC_INVALID_RESPONSE');
    }

    const badInput = await capturedHandler?.(
      'test/broken-output',
      { failDomain: 'nope' },
      ac.signal,
      peer,
    );
    expect(badInput?.ok).toBe(false);
    if (badInput && !badInput.ok) {
      expect(badInput.error.code).toBe('RPC_INVALID_REQUEST');
      expect('issues' in badInput.error.details).toBe(true);
    }

    const abortedController = new AbortController();
    abortedController.abort(new Error('cancelled by client'));
    const abortedRes = await capturedHandler?.(
      'test/broken-output',
      { failDomain: false },
      abortedController.signal,
      peer,
    );
    expect(abortedRes?.ok).toBe(false);
    if (abortedRes && !abortedRes.ok) {
      expect(abortedRes.error.code).toBe('ABORTED');
    }

    await routerFiber.dispose();
    expect(disposed).toBe(true);
    await wrapFiber.dispose();
    await baseConnFiber.dispose();
  });

  it('defers HostConnectionService channel binding until webServer is mounted and cleans up on disposal', async () => {
    const ctx = new Context();
    const connFiber = ctx.plugin(clientConnectionPlugin);
    await connFiber;

    const routerFiber = ctx.plugin((c) => {
      new VirtualismRpcRouter(c);
    });
    await routerFiber;

    const registeredPaths: string[] = [];
    const disposedPaths: string[] = [];

    const wsFiber = ctx.plugin((c) => {
      c.reflect.provide('webServer', {
        host: '127.0.0.1',
        protocol: 'http:',
        register: (route: { readonly path: string }) => {
          registeredPaths.push(route.path);
          return () => {
            disposedPaths.push(route.path);
          };
        },
      });
    });
    await wsFiber;

    expect(registeredPaths).toContain(VIRTUALISM_RPC_CHANNEL);

    await routerFiber.dispose();
    expect(disposedPaths).toEqual([VIRTUALISM_RPC_CHANNEL]);
    await wsFiber.dispose();
    await connFiber.dispose();
  });
});
