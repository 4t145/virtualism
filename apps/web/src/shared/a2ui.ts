import type { A2UIUserAction, JsonValue } from '@virtualism/shared';
import type { ReactNode } from 'react';
import type { z } from 'zod';
import type { ObservableSnapshot } from './store.ts';

export interface A2UIComponentRenderContext {
  readonly surfaceId: string;
  readonly nodeId: string;
  readonly children: ReactNode;
  readonly bindPointers: Readonly<Record<string, string>>;
  readonly onBindChange: (pointer: string, nextValue: JsonValue) => void;
  readonly onAction: (action: A2UIUserAction) => void;
}

export type A2UICatalogComponent<Props = Record<string, unknown>> = (
  props: Props,
  ctx: Readonly<A2UIComponentRenderContext>,
) => ReactNode;

export interface A2UICatalogEntry<Props = Record<string, unknown>> {
  readonly name: string;
  readonly propsSchema: z.ZodType<Props>;
  readonly component: A2UICatalogComponent<Props>;
}

export interface TavernA2UISnapshot {
  readonly revision: number;
  readonly componentNames: readonly string[];
}

/**
 * Dynamic client-side A2UI component catalog service exposed as `ctx.tavernA2UI`.
 * Plugins register custom primitives with Zod prop schemas and receive a reversible disposer.
 */
export interface TavernA2UIService extends ObservableSnapshot<TavernA2UISnapshot> {
  registerCatalogComponent<Props>(
    name: string,
    propsSchema: z.ZodType<Props>,
    component: A2UICatalogComponent<Props>,
  ): () => void;
  getComponent(name: string): A2UICatalogEntry<unknown> | undefined;
  listComponentNames(): readonly string[];
}
