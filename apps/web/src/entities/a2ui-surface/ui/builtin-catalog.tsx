import { type A2UIUserAction, jsonObjectSchema } from '@virtualism/shared';
import { z } from 'zod';
import type { TavernA2UIService } from '../../../shared/a2ui.ts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CollapsiblePanel,
  cn,
  Input,
  Progress,
  SafeMarkdown,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Slider,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../../shared/ui.ts';

const actionPropSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('local'),
    actionId: z.string().min(1),
    stateMerge: jsonObjectSchema.optional(),
    summaryForNextTurn: z.string().min(1),
  }),
  z.object({
    mode: z.literal('turn'),
    actionId: z.string().min(1),
    playerPrompt: z.string().min(1),
    payload: jsonObjectSchema.optional(),
  }),
]);

const cardPropsSchema = z.object({
  title: z.string().optional(),
  description: z.string().optional(),
});

const gapClassMap: Readonly<Record<'sm' | 'md' | 'lg', string>> = {
  sm: 'gap-2',
  md: 'gap-3',
  lg: 'gap-4',
};

const rowPropsSchema = z.object({
  gap: z.enum(['sm', 'md', 'lg']).default('md'),
  wrap: z.boolean().default(true),
  align: z.enum(['start', 'center', 'end', 'stretch']).default('center'),
});

const columnPropsSchema = z.object({
  gap: z.enum(['sm', 'md', 'lg']).default('md'),
});

const gridPropsSchema = z.object({
  columns: z.number().int().min(1).max(4).default(2),
  gap: z.enum(['sm', 'md', 'lg']).default('md'),
});

const tabsPropsSchema = z.object({
  defaultValue: z.string().optional(),
  tabs: z
    .array(
      z.object({
        value: z.string().min(1),
        label: z.string().min(1),
        content: z.string().optional(),
      }),
    )
    .default([]),
});

const collapsiblePropsSchema = z.object({
  title: z.string().min(1),
  defaultOpen: z.boolean().default(false),
});

const separatorPropsSchema = z.object({
  orientation: z.enum(['horizontal', 'vertical']).default('horizontal'),
});

const textPropsSchema = z.object({
  content: z.union([z.string(), z.number(), z.boolean()]).transform((v) => String(v)),
  tone: z.enum(['primary', 'secondary', 'muted']).default('primary'),
});

const badgePropsSchema = z.object({
  label: z.union([z.string(), z.number(), z.boolean()]).transform((v) => String(v)),
  variant: z
    .enum(['default', 'accent', 'muted', 'success', 'warning', 'danger'])
    .default('default'),
});

const statBarPropsSchema = z.object({
  label: z.string().min(1),
  value: z.number().finite(),
  max: z.number().finite().positive().default(100),
  showValue: z.boolean().default(true),
});

const keyValueListPropsSchema = z.object({
  items: z
    .array(
      z.object({
        label: z.string().min(1),
        value: z
          .union([z.string(), z.number(), z.boolean(), z.null()])
          .transform((v) => (v === null ? '—' : String(v))),
      }),
    )
    .default([]),
});

const buttonPropsSchema = z.object({
  label: z.string().min(1),
  variant: z.enum(['default', 'secondary', 'outline', 'ghost', 'destructive']).default('default'),
  disabled: z.boolean().default(false),
  action: actionPropSchema.optional(),
});

const textFieldPropsSchema = z.object({
  label: z.string().optional(),
  value: z
    .union([z.string(), z.number()])
    .optional()
    .transform((v) => (v === undefined ? '' : String(v))),
  placeholder: z.string().optional(),
  disabled: z.boolean().default(false),
});

const sliderPropsSchema = z.object({
  label: z.string().optional(),
  value: z.number().finite().default(0),
  min: z.number().finite().default(0),
  max: z.number().finite().default(100),
  step: z.number().finite().positive().default(1),
  disabled: z.boolean().default(false),
});

const selectPropsSchema = z.object({
  label: z.string().optional(),
  value: z.string().optional(),
  placeholder: z.string().optional(),
  options: z
    .array(
      z.object({
        value: z.string().min(1),
        label: z.string().min(1),
      }),
    )
    .default([]),
  disabled: z.boolean().default(false),
});

const switchPropsSchema = z.object({
  label: z.string().min(1),
  checked: z.boolean().default(false),
  disabled: z.boolean().default(false),
});

const gridColumnsClassMap: Readonly<Record<number, string>> = {
  1: 'grid-cols-1',
  2: 'grid-cols-1 sm:grid-cols-2',
  3: 'grid-cols-1 sm:grid-cols-3',
  4: 'grid-cols-2 sm:grid-cols-4',
};

const alignClassMap: Readonly<Record<'start' | 'center' | 'end' | 'stretch', string>> = {
  start: 'items-start',
  center: 'items-center',
  end: 'items-end',
  stretch: 'items-stretch',
};

/**
 * Registers all 16 controlled built-in A2UI primitives 1:1 onto `shared/ui.ts`
 * primitives with Zod runtime validation and zero hardcoded colors.
 */
export function registerBuiltInA2UICatalog(service: TavernA2UIService): () => void {
  const disposers: Array<() => void> = [];

  disposers.push(
    service.registerCatalogComponent('Card', cardPropsSchema, (props, ctx) => (
      <Card>
        {(props.title !== undefined || props.description !== undefined) && (
          <CardHeader className="p-3.5">
            {props.title !== undefined && <CardTitle>{props.title}</CardTitle>}
            {props.description !== undefined && (
              <CardDescription>{props.description}</CardDescription>
            )}
          </CardHeader>
        )}
        <CardContent className="space-y-2.5 px-3.5 pb-3.5">{ctx.children}</CardContent>
      </Card>
    )),
  );

  disposers.push(
    service.registerCatalogComponent('Row', rowPropsSchema, (props, ctx) => (
      <div
        className={cn(
          'flex flex-row',
          props.wrap && 'flex-wrap',
          gapClassMap[props.gap],
          alignClassMap[props.align],
        )}
      >
        {ctx.children}
      </div>
    )),
  );

  disposers.push(
    service.registerCatalogComponent('Column', columnPropsSchema, (props, ctx) => (
      <div className={cn('flex flex-col', gapClassMap[props.gap])}>{ctx.children}</div>
    )),
  );

  disposers.push(
    service.registerCatalogComponent('Grid', gridPropsSchema, (props, ctx) => (
      <div className={cn('grid', gridColumnsClassMap[props.columns], gapClassMap[props.gap])}>
        {ctx.children}
      </div>
    )),
  );

  disposers.push(
    service.registerCatalogComponent('Tabs', tabsPropsSchema, (props, ctx) => {
      const initialTab = props.defaultValue ?? props.tabs[0]?.value ?? '';
      return (
        <Tabs defaultValue={initialTab}>
          {props.tabs.length > 0 && (
            <TabsList>
              {props.tabs.map((tab) => (
                <TabsTrigger key={tab.value} value={tab.value}>
                  {tab.label}
                </TabsTrigger>
              ))}
            </TabsList>
          )}
          {props.tabs.map((tab) => (
            <TabsContent key={tab.value} value={tab.value}>
              {tab.content !== undefined && <SafeMarkdown content={tab.content} />}
            </TabsContent>
          ))}
          {ctx.children}
        </Tabs>
      );
    }),
  );

  disposers.push(
    service.registerCatalogComponent('Collapsible', collapsiblePropsSchema, (props, ctx) => (
      <CollapsiblePanel title={props.title} defaultOpen={props.defaultOpen}>
        {ctx.children}
      </CollapsiblePanel>
    )),
  );

  disposers.push(
    service.registerCatalogComponent('Separator', separatorPropsSchema, (props) => (
      <Separator orientation={props.orientation} />
    )),
  );

  disposers.push(
    service.registerCatalogComponent('Text', textPropsSchema, (props) => {
      const toneClass =
        props.tone === 'muted'
          ? 'text-fg-muted'
          : props.tone === 'secondary'
            ? 'text-fg-secondary'
            : 'text-fg-primary';
      return <SafeMarkdown content={props.content} className={cn('text-sm', toneClass)} />;
    }),
  );

  disposers.push(
    service.registerCatalogComponent('Badge', badgePropsSchema, (props) => (
      <Badge variant={props.variant}>{props.label}</Badge>
    )),
  );

  disposers.push(
    service.registerCatalogComponent('StatBar', statBarPropsSchema, (props) => (
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-medium text-fg-secondary">{props.label}</span>
          {props.showValue && (
            <span className="font-mono text-fg-primary">
              {props.value} / {props.max}
            </span>
          )}
        </div>
        <Progress value={props.value} max={props.max} />
      </div>
    )),
  );

  disposers.push(
    service.registerCatalogComponent('KeyValueList', keyValueListPropsSchema, (props) => (
      <dl className="divide-y divide-border-subtle rounded-lg border border-border-subtle bg-surface-canvas text-xs">
        {props.items.map((item, idx) => (
          <div
            key={`${item.label}-${idx}`}
            className="flex items-center justify-between gap-3 px-3 py-1.5"
          >
            <dt className="text-fg-secondary">{item.label}</dt>
            <dd className="font-mono font-medium text-fg-primary">{item.value}</dd>
          </div>
        ))}
      </dl>
    )),
  );

  disposers.push(
    service.registerCatalogComponent('Button', buttonPropsSchema, (props, ctx) => (
      <Button
        variant={props.variant}
        size="sm"
        disabled={props.disabled}
        onClick={() => {
          if (props.action === undefined) {
            return;
          }
          const resolvedAction: A2UIUserAction =
            props.action.mode === 'local'
              ? {
                  mode: 'local',
                  surfaceId: ctx.surfaceId,
                  actionId: props.action.actionId,
                  ...(props.action.stateMerge !== undefined
                    ? { stateMerge: props.action.stateMerge }
                    : {}),
                  summaryForNextTurn: props.action.summaryForNextTurn,
                }
              : {
                  mode: 'turn',
                  surfaceId: ctx.surfaceId,
                  actionId: props.action.actionId,
                  playerPrompt: props.action.playerPrompt,
                  ...(props.action.payload !== undefined ? { payload: props.action.payload } : {}),
                };
          ctx.onAction(resolvedAction);
        }}
      >
        {props.label}
      </Button>
    )),
  );

  disposers.push(
    service.registerCatalogComponent('TextField', textFieldPropsSchema, (props, ctx) => {
      const pointer = ctx.bindPointers['value'];
      return (
        <div className="space-y-1">
          {props.label !== undefined && (
            <span className="block text-xs font-medium text-fg-secondary">{props.label}</span>
          )}
          <Input
            value={props.value}
            disabled={props.disabled}
            {...(props.placeholder !== undefined ? { placeholder: props.placeholder } : {})}
            {...(props.label !== undefined ? { 'aria-label': props.label } : {})}
            onChange={(event) => {
              if (pointer !== undefined) {
                ctx.onBindChange(pointer, event.target.value);
              }
            }}
          />
        </div>
      );
    }),
  );

  disposers.push(
    service.registerCatalogComponent('Slider', sliderPropsSchema, (props, ctx) => {
      const pointer = ctx.bindPointers['value'];
      return (
        <div className="space-y-1.5">
          {props.label !== undefined && (
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-fg-secondary">{props.label}</span>
              <span className="font-mono text-fg-primary">{props.value}</span>
            </div>
          )}
          <Slider
            value={[props.value]}
            min={props.min}
            max={props.max}
            step={props.step}
            disabled={props.disabled}
            onValueChange={(vals) => {
              const nextVal = vals[0];
              if (pointer !== undefined && nextVal !== undefined) {
                ctx.onBindChange(pointer, nextVal);
              }
            }}
          />
        </div>
      );
    }),
  );

  disposers.push(
    service.registerCatalogComponent('Select', selectPropsSchema, (props, ctx) => {
      const pointer = ctx.bindPointers['value'];
      return (
        <div className="space-y-1">
          {props.label !== undefined && (
            <span className="block text-xs font-medium text-fg-secondary">{props.label}</span>
          )}
          <Select
            {...(props.value !== undefined ? { value: props.value } : {})}
            disabled={props.disabled}
            onValueChange={(nextVal) => {
              if (pointer !== undefined) {
                ctx.onBindChange(pointer, nextVal);
              }
            }}
          >
            <SelectTrigger {...(props.label !== undefined ? { 'aria-label': props.label } : {})}>
              <SelectValue
                {...(props.placeholder !== undefined ? { placeholder: props.placeholder } : {})}
              />
            </SelectTrigger>
            <SelectContent>
              {props.options.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      );
    }),
  );

  disposers.push(
    service.registerCatalogComponent('Switch', switchPropsSchema, (props, ctx) => {
      const pointer = ctx.bindPointers['checked'];
      return (
        <div className="flex items-center justify-between gap-3 py-1">
          <span className="text-xs font-medium text-fg-primary">{props.label}</span>
          <Switch
            checked={props.checked}
            disabled={props.disabled}
            aria-label={props.label}
            onCheckedChange={(checked) => {
              if (pointer !== undefined) {
                ctx.onBindChange(pointer, checked);
              }
            }}
          />
        </div>
      );
    }),
  );

  return () => {
    for (let i = disposers.length - 1; i >= 0; i -= 1) {
      disposers[i]?.();
    }
  };
}
