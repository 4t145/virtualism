import { type Context, Service } from '@deepseek-ai/cordis';
import type { Session } from '@deepseek-ai/dsh-session';
import { DomainError, type JsonObject, type StateContractDef } from '@virtualism/shared';
import { DICE_CHECK_MECHANIC_ID, runDiceCheckMechanic } from './mechanics/dice-check.ts';
import {
  DND_ABILITY_CHECK_MECHANIC_ID,
  runDndAbilityCheckMechanic,
} from './mechanics/dnd-ability-check.ts';
import {
  DND_ATTACK_ROLL_MECHANIC_ID,
  runDndAttackRollMechanic,
} from './mechanics/dnd-attack-roll.ts';
import { REVEAL_SECRET_MECHANIC_ID, runRevealSecretMechanic } from './mechanics/reveal-secret.ts';

export {
  DICE_CHECK_MECHANIC_ID,
  type DiceCheckOutcome,
  type DiceRollMode,
  MAX_DICE_COUNT,
  MAX_DICE_SIDES,
  MIN_DICE_COUNT,
  MIN_DICE_SIDES,
  runDiceCheckMechanic,
} from './mechanics/dice-check.ts';
export {
  DEFAULT_DND_ABILITY_SCORE,
  DEFAULT_DND_PROFICIENCY_BONUS,
  DND_ABILITY_CHECK_MECHANIC_ID,
  type DndProficiencyLevel,
  runDndAbilityCheckMechanic,
} from './mechanics/dnd-ability-check.ts';
export {
  DEFAULT_DND_ATTACK_BONUS,
  DND_ATTACK_ABILITIES,
  DND_ATTACK_ROLL_MECHANIC_ID,
  type DndAttackAbility,
  type DndAttackHitOutcome,
  MAX_DAMAGE_DICE_COUNT,
  MAX_DAMAGE_DICE_SIDES,
  MIN_DAMAGE_DICE_COUNT,
  MIN_DAMAGE_DICE_SIDES,
  runDndAttackRollMechanic,
} from './mechanics/dnd-attack-roll.ts';
export { REVEAL_SECRET_MECHANIC_ID, runRevealSecretMechanic } from './mechanics/reveal-secret.ts';
export {
  computeDndAbilityModifier,
  createSeededDiceRoller,
  DND_ABILITIES,
  type DndAbility,
  rollSeededD20,
} from './mechanics/seeded-prng.ts';

export interface MechanicExecutionContext {
  readonly session: Session;
  readonly stateSession: Session;
  readonly turn: number;
  readonly step: number;
  readonly callIndex: number;
  readonly callId: string;
  readonly worldState: Readonly<JsonObject>;
  readonly stateContract?: Readonly<StateContractDef>;
  readonly signal: AbortSignal;
}

export type MechanicHandlerResult = JsonObject;

export type MechanicHandler = (
  params: Readonly<JsonObject>,
  context: Readonly<MechanicExecutionContext>,
) => Promise<MechanicHandlerResult> | MechanicHandlerResult;

export type MechanicInvokeResult =
  | { readonly ok: true; readonly mechanicId: string; readonly data: JsonObject }
  | {
      readonly ok: false;
      readonly mechanicId: string;
      readonly code: string;
      readonly message: string;
    };

declare module '@deepseek-ai/cordis' {
  interface Context {
    virtualismMechanics: VirtualismMechanicsRegistry;
  }
}

/**
 * Reversible Cordis registry (`ctx.virtualismMechanics`) for deterministic host-side
 * rule adjudication invoked by the `resolve_mechanic` tool.
 */
export class VirtualismMechanicsRegistry extends Service {
  private readonly handlers = new Map<string, MechanicHandler>();

  constructor(ctx: Context) {
    super(ctx, 'virtualismMechanics');
    this.handlers.set(DICE_CHECK_MECHANIC_ID, runDiceCheckMechanic);
    this.handlers.set(DND_ABILITY_CHECK_MECHANIC_ID, runDndAbilityCheckMechanic);
    this.handlers.set(DND_ATTACK_ROLL_MECHANIC_ID, runDndAttackRollMechanic);
    this.handlers.set(REVEAL_SECRET_MECHANIC_ID, runRevealSecretMechanic);
  }

  /**
   * Registers a mechanic handler and returns a reversible disposer suitable for `ctx.effect()`.
   * @throws {DomainError} `INVALID_MECHANIC_ID` | `DUPLICATE_MECHANIC`
   */
  register(id: string, handler: MechanicHandler): () => void {
    const trimmed = id.trim();
    if (trimmed.length === 0) {
      throw new DomainError('INVALID_MECHANIC_ID', 'Mechanic id must be a non-empty string');
    }
    if (this.handlers.has(trimmed)) {
      throw new DomainError('DUPLICATE_MECHANIC', `Mechanic "${trimmed}" is already registered`);
    }
    this.handlers.set(trimmed, handler);
    return () => {
      if (this.handlers.get(trimmed) === handler) {
        this.handlers.delete(trimmed);
      }
    };
  }

  has(id: string): boolean {
    return this.handlers.has(id);
  }

  listIds(): readonly string[] {
    return [...this.handlers.keys()];
  }

  async invoke(
    id: string,
    params: Readonly<JsonObject>,
    context: Readonly<MechanicExecutionContext>,
  ): Promise<MechanicInvokeResult> {
    context.signal.throwIfAborted();
    const handler = this.handlers.get(id);
    if (handler === undefined) {
      return {
        ok: false,
        mechanicId: id,
        code: 'UNKNOWN_MECHANIC',
        message: `Mechanic "${id}" is not registered`,
      };
    }

    try {
      const data = await handler(params, context);
      context.signal.throwIfAborted();
      return {
        ok: true,
        mechanicId: id,
        data,
      };
    } catch (err: unknown) {
      if (context.signal.aborted) {
        throw err;
      }
      const code = err instanceof DomainError ? err.code : 'MECHANIC_EXECUTION_ERROR';
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        mechanicId: id,
        code,
        message,
      };
    }
  }
}
