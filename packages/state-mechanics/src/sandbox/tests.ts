import { DatabaseSync } from 'node:sqlite';
import {
  DomainError,
  type JsonObject,
  parseLayerId,
  type SqliteDatabaseFace,
  type StateContractDef,
  type VirtualismDbServiceFace,
} from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import {
  computeEffectiveSandboxCapabilities,
  createSandboxDice,
  createSandboxRng,
  MAX_SANDBOX_DICE_COUNT,
  MAX_SANDBOX_DICE_SIDES,
  MAX_SANDBOX_KV_KEY_LENGTH,
  MAX_SANDBOX_KV_KEYS_PER_NAMESPACE,
  MAX_SANDBOX_KV_VALUE_BYTES,
  SandboxPermissionsStore,
  SandboxRuntime,
  SandboxScriptRunner,
} from '../sandbox.ts';

function createInMemoryVirtualismDb(): {
  readonly service: VirtualismDbServiceFace;
  readonly close: () => void;
} {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      module_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      applied_at_ms INTEGER NOT NULL,
      PRIMARY KEY (module_id, version)
    ) STRICT;
  `);

  const dbFace: SqliteDatabaseFace = {
    exec(sql: string): void {
      sqlite.exec(sql);
    },
    prepare(sql: string) {
      const stmt = sqlite.prepare(sql);
      return {
        run: (...params: unknown[]) => stmt.run(...(params as Parameters<typeof stmt.run>)),
        get: (...params: unknown[]) =>
          stmt.get(...(params as Parameters<typeof stmt.get>)) as
            | Record<string, unknown>
            | undefined,
        all: (...params: unknown[]) =>
          stmt.all(...(params as Parameters<typeof stmt.all>)) as Record<string, unknown>[],
      };
    },
  };

  return {
    service: {
      dbPath: ':memory:',
      db: dbFace,
      migrate(moduleId: string, version: number, sql: string): void {
        const existing = sqlite
          .prepare('SELECT 1 FROM schema_migrations WHERE module_id = ? AND version = ?')
          .get(moduleId, version);
        if (existing !== undefined) {
          return;
        }
        sqlite.exec('BEGIN IMMEDIATE');
        try {
          sqlite.exec(sql);
          sqlite
            .prepare(
              'INSERT INTO schema_migrations (module_id, version, applied_at_ms) VALUES (?, ?, ?)',
            )
            .run(moduleId, version, Date.now());
          sqlite.exec('COMMIT');
        } catch (err: unknown) {
          if (sqlite.isTransaction) {
            sqlite.exec('ROLLBACK');
          }
          throw err;
        }
      },
      withTransaction<T>(fn: (db: SqliteDatabaseFace) => T): T {
        sqlite.exec('BEGIN IMMEDIATE');
        try {
          const result = fn(dbFace);
          sqlite.exec('COMMIT');
          return result;
        } catch (err: unknown) {
          if (sqlite.isTransaction) {
            sqlite.exec('ROLLBACK');
          }
          throw err;
        }
      },
    },
    close: () => sqlite.close(),
  };
}

describe('Tier-1 sandbox deterministic PRNG & TRPG dice engine', () => {
  it('produces identical sequences for the same seed and diverges for different seeds', () => {
    const rngA = createSandboxRng('session-1:turn-2:call-0');
    const rngB = createSandboxRng('session-1:turn-2:call-0');
    const rngC = createSandboxRng('session-2:turn-2:call-0');

    const seqA = Array.from({ length: 8 }, () => rngA.int(1, 20));
    const seqB = Array.from({ length: 8 }, () => rngB.int(1, 20));
    const seqC = Array.from({ length: 8 }, () => rngC.int(1, 20));

    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
    for (const val of seqA) {
      expect(val).toBeGreaterThanOrEqual(1);
      expect(val).toBeLessThanOrEqual(20);
    }

    const items = Object.freeze(['north', 'south', 'east', 'west'] as const);
    expect(rngA.pick([])).toBeUndefined();
    const shuffled = rngA.shuffle(items);
    expect([...shuffled].sort()).toEqual([...items].sort());
    expect(items).toEqual(['north', 'south', 'east', 'west']);
  });

  it('parses and evaluates kh, kl, dl, dh, multi-term expressions, and clamps bounds', () => {
    const diceA = createSandboxDice(createSandboxRng('dice-seed-alpha'));
    const diceB = createSandboxDice(createSandboxRng('dice-seed-alpha'));

    const adv = diceA.roll('2d20kh1 + 5');
    const advRepeat = diceB.roll('2d20kh1 + 5');
    expect(adv).toEqual(advRepeat);
    expect(adv.rolls).toHaveLength(2);
    expect(adv.kept).toHaveLength(1);
    expect(adv.kept[0]).toBe(Math.max(...adv.rolls));
    expect(adv.modifier).toBe(5);
    expect(adv.total).toBe((adv.kept[0] ?? 0) + 5);

    const disadv = diceA.roll('2d20kl1 - 1');
    expect(disadv.rolls).toHaveLength(2);
    expect(disadv.kept).toHaveLength(1);
    expect(disadv.kept[0]).toBe(Math.min(...disadv.rolls));
    expect(disadv.modifier).toBe(-1);
    expect(disadv.total).toBe((disadv.kept[0] ?? 0) - 1);

    const statRoll = diceA.roll('4d6dl1');
    expect(statRoll.rolls).toHaveLength(4);
    expect(statRoll.kept).toHaveLength(3);
    const minStat = Math.min(...statRoll.rolls);
    const sumAll = statRoll.rolls.reduce((acc, v) => acc + v, 0);
    expect(statRoll.total).toBe(sumAll - minStat);

    const dropHigh = diceA.roll('4d6dh1');
    expect(dropHigh.rolls).toHaveLength(4);
    expect(dropHigh.kept).toHaveLength(3);
    const maxHigh = Math.max(...dropHigh.rolls);
    expect(dropHigh.total).toBe(dropHigh.rolls.reduce((acc, v) => acc + v, 0) - maxHigh);

    const multi = diceA.roll('2d8 + 1d6 + 3');
    expect(multi.rolls).toHaveLength(3);
    expect(multi.kept).toHaveLength(3);
    expect(multi.modifier).toBe(3);
    expect(multi.total).toBe(multi.kept.reduce((acc, v) => acc + v, 0) + 3);

    const clampedHigh = diceA.roll('500d5000');
    expect(clampedHigh.rolls).toHaveLength(MAX_SANDBOX_DICE_COUNT);
    for (const face of clampedHigh.rolls) {
      expect(face).toBeGreaterThanOrEqual(1);
      expect(face).toBeLessThanOrEqual(MAX_SANDBOX_DICE_SIDES);
    }

    const clampedLow = diceA.roll('0d1');
    expect(clampedLow.rolls).toHaveLength(1);
    expect(clampedLow.rolls[0]).toBeGreaterThanOrEqual(1);
    expect(clampedLow.rolls[0]).toBeLessThanOrEqual(2);

    expect(() => diceA.roll('')).toThrow(DomainError);
    expect(() => diceA.roll('2d20kx1')).toThrow(DomainError);
    expect(() => diceA.roll('1d20 +')).toThrow(DomainError);
  });
});

describe('Tier-1 Worker-Thread OCap Script Sandbox', () => {
  it('exposes frozen ctx.state (with secrets), redacted ctx.publicState, ctx.tables, ctx.actors, ctx.turn, ctx.memory, and bit-identical ctx.dice', async () => {
    const runner = new SandboxScriptRunner();
    const seed = 'worker-eq-seed-42';
    const expectedAdv = createSandboxDice(createSandboxRng(seed)).roll('2d20kh1 + 5');
    const stateContract: StateContractDef = {
      fields: {
        hp: { kind: 'integer', min: 0, max: 20 },
        vaultCode: { kind: 'string', visibility: 'secret' },
      },
      initialState: { hp: 14, vaultCode: 'SIGIL-9' },
    };

    const outcome = await runner.run({
      code: `
        const adv = ctx.dice.roll('2d20kh1 + 5');
        const mem = ctx.memory.search('clockwork lantern', 3);
        let stateMutated = false;
        try {
          ctx.state.hp = 999;
        } catch {
          stateMutated = true;
        }
        return {
          adv,
          secretVisibleInState: ctx.state.vaultCode,
          secretRedactedInPublic: ctx.publicState.vaultCode === undefined,
          publicHp: ctx.publicState.hp,
          swordDamage: ctx.tables.weapons.longsword.damage,
          actorName: ctx.actors.elena.name,
          turnInfo: ctx.turn,
          memoryMatches: mem,
          stateFrozen: Object.isFrozen(ctx.state) && stateMutated,
          tablesFrozen: Object.isFrozen(ctx.tables),
          storagePresent: ctx.storage !== undefined,
          netPresent: ctx.net !== undefined,
        };
      `,
      args: { bonus: 5 },
      worldState: { hp: 14, vaultCode: 'SIGIL-9' },
      stateContract,
      tables: {
        weapons: {
          longsword: { damage: '1d8', weight: 3 },
        },
      },
      seed,
      turn: { turn: 3, step: 2, callId: 'call-abc' },
      actors: {
        elena: { id: 'elena', name: 'Elena Vance', aliases: ['Watchmaker'] },
      },
      memoryEntries: [
        { turn: 1, role: 'user', text: 'I inspect the rusty dock pilings.' },
        {
          turn: 2,
          role: 'assistant',
          text: 'Elena lifts a brass clockwork lantern that reveals an inscription.',
        },
        { turn: 3, role: 'user', text: 'Ask Elena about the clockwork lantern.' },
      ],
      signal: new AbortController().signal,
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    expect(outcome.data['adv']).toEqual(expectedAdv);
    expect(outcome.data['secretVisibleInState']).toBe('SIGIL-9');
    expect(outcome.data['secretRedactedInPublic']).toBe(true);
    expect(outcome.data['publicHp']).toBe(14);
    expect(outcome.data['swordDamage']).toBe('1d8');
    expect(outcome.data['actorName']).toBe('Elena Vance');
    expect(outcome.data['turnInfo']).toEqual({ turn: 3, step: 2, callId: 'call-abc' });
    expect(outcome.data['stateFrozen']).toBe(true);
    expect(outcome.data['tablesFrozen']).toBe(true);
    expect(outcome.data['storagePresent']).toBe(false);
    expect(outcome.data['netPresent']).toBe(false);

    const matches = outcome.data['memoryMatches'] as ReadonlyArray<JsonObject>;
    expect(matches.length).toBe(2);
    expect(matches[0]?.['turn']).toBe(3);
    expect(matches[1]?.['turn']).toBe(2);
  });

  it('supports arrow expression, async arrow expression, statement body, and primitive return normalization', async () => {
    const runner = new SandboxScriptRunner();
    const signal = new AbortController().signal;

    const arrowRes = await runner.run({
      code: '(ctx, args) => ({ doubled: args.n * 2, roll: ctx.dice.roll("4d6dl1").total });',
      args: { n: 7 },
      seed: 'style-1',
      signal,
    });
    expect(arrowRes.ok).toBe(true);
    if (arrowRes.ok) {
      expect(arrowRes.data['doubled']).toBe(14);
      expect(typeof arrowRes.data['roll']).toBe('number');
    }

    const asyncArrowRes = await runner.run({
      code: 'async (ctx, args) => { return { greeting: "hi " + args.who }; }',
      args: { who: 'voyager' },
      seed: 'style-2',
      signal,
    });
    expect(asyncArrowRes.ok).toBe(true);
    if (asyncArrowRes.ok) {
      expect(asyncArrowRes.data).toEqual({ greeting: 'hi voyager' });
    }

    const primitiveRes = await runner.run({
      code: 'return 42;',
      seed: 'style-3',
      signal,
    });
    expect(primitiveRes.ok).toBe(true);
    if (primitiveRes.ok) {
      expect(primitiveRes.data).toEqual({ result: 42 });
    }
  });

  it('enforces zero ambient authority and blocks eval / Function / prototype-chain escape', async () => {
    const runner = new SandboxScriptRunner();
    const outcome = await runner.run({
      code: `
        let evalBlocked = false;
        try {
          eval('1 + 1');
        } catch {
          evalBlocked = true;
        }
        let ctorEscapeBlocked = false;
        try {
          ({}).constructor.constructor('return 1')();
        } catch {
          ctorEscapeBlocked = true;
        }
        return {
          processType: typeof process,
          requireType: typeof require,
          bufferType: typeof Buffer,
          fetchType: typeof fetch,
          wsType: typeof WebSocket,
          workerType: typeof Worker,
          sabType: typeof SharedArrayBuffer,
          fnType: typeof Function,
          globalProcess: typeof globalThis.process,
          globalFetch: typeof global.fetch,
          globalFrozen: Object.isFrozen(globalThis),
          evalBlocked,
          ctorEscapeBlocked,
        };
      `,
      seed: 'zero-ambient',
      signal: new AbortController().signal,
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    expect(outcome.data).toEqual({
      processType: 'undefined',
      requireType: 'undefined',
      bufferType: 'undefined',
      fetchType: 'undefined',
      wsType: 'undefined',
      workerType: 'undefined',
      sabType: 'undefined',
      fnType: 'undefined',
      globalProcess: 'undefined',
      globalFetch: 'undefined',
      globalFrozen: true,
      evalBlocked: true,
      ctorEscapeBlocked: true,
    });
  });

  it('terminates infinite while(true){} loops cleanly with SANDBOX_TIMEOUT without freezing the host event loop', async () => {
    const runner = new SandboxScriptRunner();
    let hostTicks = 0;
    const tickTimer = setInterval(() => {
      hostTicks += 1;
    }, 20);

    try {
      const outcome = await runner.run({
        code: 'while (true) {}',
        seed: 'inf-loop',
        timeoutMs: 120,
        signal: new AbortController().signal,
      });

      expect(outcome.ok).toBe(false);
      if (!outcome.ok) {
        expect(outcome.code).toBe('SANDBOX_TIMEOUT');
        expect(outcome.durationMs).toBeLessThan(1500);
      }
      expect(hostTicks).toBeGreaterThanOrEqual(2);
    } finally {
      clearInterval(tickTimer);
    }
  });

  it('terminates running worker promptly when AbortSignal aborts', async () => {
    const runner = new SandboxScriptRunner();
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 80);

    const outcome = await runner.run({
      code: 'while (true) {}',
      seed: 'abort-loop',
      timeoutMs: 5000,
      signal: ac.signal,
    });

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.code).toBe('SANDBOX_TIMEOUT');
      expect(outcome.durationMs).toBeLessThan(1500);
    }
  });
});

describe('SQLite SandboxPermissionsStore & strict OCap ctx.storage / ctx.net gating', () => {
  it('persists normalized permissions, enforces storage OCap isolation and quotas', async () => {
    const db = createInMemoryVirtualismDb();
    try {
      // Idempotent migration check
      const store = new SandboxPermissionsStore(db.service);
      const store2 = new SandboxPermissionsStore(db.service);
      const targetId = parseLayerId('clockwork-ruleset');

      expect(store.getPermissions(targetId)).toEqual({});
      const saved = store.setPermissions(targetId, {
        storage: true,
        net: ['  API.Example.COM. ', 'api.example.com', 'lore.example.org'],
      });
      expect(saved).toEqual({
        storage: true,
        net: ['api.example.com', 'lore.example.org'],
      });
      expect(store2.getPermissions(targetId)).toEqual(saved);

      // OCap capability intersection check
      const effEmpty = computeEffectiveSandboxCapabilities({ storage: true }, {});
      expect(effEmpty.storage).toBe(false);
      expect(effEmpty.net).toBe(false);

      const runner = new SandboxScriptRunner({ kvStore: store });
      const signal = new AbortController().signal;

      // Ungranted storage -> ctx.storage is undefined
      const deniedRes = await runner.run({
        code: 'return { hasStorage: ctx.storage !== undefined };',
        seed: 'ocap-storage-1',
        declaredPermissions: { storage: true },
        grantedPermissions: {},
        storageNamespace: 'ns-alpha',
        signal,
      });
      expect(deniedRes.ok).toBe(true);
      if (deniedRes.ok) {
        expect(deniedRes.data['hasStorage']).toBe(false);
      }

      // Granted storage persists across runs in same namespace
      const writeRes = await runner.run({
        code: `
          const prev = (await ctx.storage.get('visits')) ?? 0;
          await ctx.storage.set('visits', prev + 1);
          await ctx.storage.set('tag', 'brass');
          return { visits: prev + 1, keys: await ctx.storage.keys() };
        `,
        seed: 'ocap-storage-2',
        declaredPermissions: { storage: true },
        grantedPermissions: { storage: true },
        storageNamespace: 'ns-alpha',
        signal,
      });
      expect(writeRes.ok).toBe(true);
      if (writeRes.ok) {
        expect(writeRes.data).toEqual({ visits: 1, keys: ['tag', 'visits'] });
      }

      const secondRunRes = await runner.run({
        code: `
          const visits = await ctx.storage.get('visits');
          await ctx.storage.set('visits', visits + 1);
          const deleted = await ctx.storage.delete('tag');
          return { visits: await ctx.storage.get('visits'), deleted, keys: await ctx.storage.keys() };
        `,
        seed: 'ocap-storage-3',
        declaredPermissions: { storage: true },
        grantedPermissions: { storage: true },
        storageNamespace: 'ns-alpha',
        signal,
      });
      expect(secondRunRes.ok).toBe(true);
      if (secondRunRes.ok) {
        expect(secondRunRes.data).toEqual({ visits: 2, deleted: true, keys: ['visits'] });
      }

      // Namespace isolation: ns-beta cannot see ns-alpha keys
      const otherNsRes = await runner.run({
        code: 'return { visits: await ctx.storage.get("visits") ?? null, keys: await ctx.storage.keys() };',
        seed: 'ocap-storage-4',
        declaredPermissions: { storage: true },
        grantedPermissions: { storage: true },
        storageNamespace: 'ns-beta',
        signal,
      });
      expect(otherNsRes.ok).toBe(true);
      if (otherNsRes.ok) {
        expect(otherNsRes.data).toEqual({ visits: null, keys: [] });
      }

      // Storage quotas: key length, value size, and max 128 keys per namespace
      expect(() => store.setKv('quota-ns', 'k'.repeat(MAX_SANDBOX_KV_KEY_LENGTH + 1), 1)).toThrow(
        DomainError,
      );
      expect(() =>
        store.setKv('quota-ns', 'big', 'x'.repeat(MAX_SANDBOX_KV_VALUE_BYTES + 10)),
      ).toThrow(DomainError);

      for (let i = 0; i < MAX_SANDBOX_KV_KEYS_PER_NAMESPACE; i += 1) {
        store.setKv('quota-ns', `key-${i}`, i);
      }
      // Updating existing key at 128 keys succeeds
      store.setKv('quota-ns', 'key-0', 999);
      expect(store.getKv('quota-ns', 'key-0')).toBe(999);
      // Inserting 129th distinct key fails
      expect(() => store.setKv('quota-ns', 'key-overflow', 1)).toThrow(/maximum of 128 keys/);
    } finally {
      db.close();
    }
  });

  it('enforces OCap ctx.net intersection, allows granted host, and blocks unlisted hosts / SSRF / redirects', async () => {
    const fetchedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      fetchedUrls.push(url);
      if (url === 'https://api.allowed.test/weather') {
        return new Response(JSON.stringify({ weather: 'foggy', wind: 14 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === 'https://api.allowed.test/redirect-evil') {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://evil.example/steal' },
        });
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    };

    const runner = new SandboxScriptRunner({ fetchImpl: mockFetch });
    const signal = new AbortController().signal;

    // Disjoint declared vs granted -> ctx.net is undefined
    const noIntersection = await runner.run({
      code: 'return { hasNet: ctx.net !== undefined };',
      seed: 'net-0',
      declaredPermissions: { net: ['api.allowed.test'] },
      grantedPermissions: { net: ['other.example.com'] },
      signal,
    });
    expect(noIntersection.ok).toBe(true);
    if (noIntersection.ok) {
      expect(noIntersection.data['hasNet']).toBe(false);
    }

    // Granted host succeeds
    const allowedRes = await runner.run({
      code: 'return await ctx.net.fetchJson("https://api.allowed.test/weather");',
      seed: 'net-1',
      declaredPermissions: { net: ['api.allowed.test', 'extra.example.com'] },
      grantedPermissions: { net: ['API.ALLOWED.TEST'] },
      signal,
    });
    expect(allowedRes.ok).toBe(true);
    if (allowedRes.ok) {
      expect(allowedRes.data).toEqual({ weather: 'foggy', wind: 14 });
    }
    expect(fetchedUrls).toEqual(['https://api.allowed.test/weather']);

    // Unlisted domain rejected with SANDBOX_NET_DENIED
    const unlistedRes = await runner.run({
      code: 'return await ctx.net.fetchJson("https://extra.example.com/secret");',
      seed: 'net-2',
      declaredPermissions: { net: ['api.allowed.test', 'extra.example.com'] },
      grantedPermissions: { net: ['api.allowed.test'] },
      signal,
    });
    expect(unlistedRes.ok).toBe(false);
    if (!unlistedRes.ok) {
      expect(unlistedRes.code).toBe('SANDBOX_NET_DENIED');
    }

    // SSRF loopback IP blocked even if listed in permissions (production mode)
    const ssrfRes = await runner.run({
      code: 'return await ctx.net.fetchJson("https://127.0.0.1/admin");',
      seed: 'net-3',
      declaredPermissions: { net: ['127.0.0.1'] },
      grantedPermissions: { net: ['127.0.0.1'] },
      signal,
    });
    expect(ssrfRes.ok).toBe(false);
    if (!ssrfRes.ok) {
      expect(ssrfRes.code).toBe('SANDBOX_NET_DENIED');
    }

    // Redirect from allowed domain to unlisted domain is blocked
    const redirectRes = await runner.run({
      code: 'return await ctx.net.fetchJson("https://api.allowed.test/redirect-evil");',
      seed: 'net-4',
      declaredPermissions: { net: ['api.allowed.test'] },
      grantedPermissions: { net: ['api.allowed.test'] },
      signal,
    });
    expect(redirectRes.ok).toBe(false);
    if (!redirectRes.ok) {
      expect(redirectRes.code).toBe('SANDBOX_NET_DENIED');
    }
  });

  it('reconciles statePatch in SandboxRuntime.handleTestScript including secret fields', async () => {
    const db = createInMemoryVirtualismDb();
    try {
      const runtime = new SandboxRuntime({ db: db.service });
      const contract: StateContractDef = {
        fields: {
          hp: { kind: 'integer', min: 0, max: 20 },
          trapArmed: { kind: 'boolean', visibility: 'secret' },
        },
        initialState: { hp: 10, trapArmed: true },
      };

      const res = await runtime.handleTestScript(
        {
          code: `
            const roll = ctx.dice.roll('2d20kh1 + 3');
            return {
              total: roll.total,
              wasArmed: ctx.state.trapArmed,
              statePatch: { hp: { $delta: 15 }, trapArmed: false },
            };
          `,
          worldState: { hp: 10, trapArmed: true },
          stateContract: contract,
        },
        new AbortController().signal,
      );

      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.data['wasArmed']).toBe(true);
      // Clamped to max 20 while allowing secret write to trapArmed!
      expect(res.nextWorldState).toEqual({ hp: 20, trapArmed: false });
      expect(res.durationMs).toBeGreaterThanOrEqual(0);
    } finally {
      db.close();
    }
  });
});
