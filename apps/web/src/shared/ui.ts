export {
  createTavernStudioService,
  type StudioCapabilityPanelProps,
  type StudioCapabilityRegistration,
  type TavernStudioService,
  type TavernStudioSnapshot,
} from './studio-extensions.ts';
export { AIBranchSelector, type AIBranchSelectorProps } from './ui/ai-branch.tsx';
export {
  AIMessageBubble,
  type AIMessageBubbleProps,
  type AIMessageVariant,
} from './ui/ai-message.tsx';
export {
  AIPromptInput,
  type AIPromptInputProps,
} from './ui/ai-prompt-input.tsx';
export {
  AIReasoningCollapsible,
  type AIReasoningCollapsibleProps,
} from './ui/ai-reasoning.tsx';
export {
  AIToolResultCard,
  type AIToolResultCardProps,
  type AIToolStatus,
} from './ui/ai-tool.tsx';
export {
  type BrandFaviconOptions,
  BrandMark,
  type BrandMarkProps,
  type BrandMarkVariant,
  buildBrandFaviconDataUrl,
} from './ui/brand-mark.tsx';
export { Button, type ButtonProps, buttonVariants } from './ui/button.tsx';
export {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from './ui/card.tsx';
export { cn } from './ui/cn.ts';
export {
  Collapsible,
  CollapsibleContent,
  CollapsiblePanel,
  type CollapsiblePanelProps,
  CollapsibleTrigger,
} from './ui/collapsible.tsx';
export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
} from './ui/dialog.tsx';
export {
  type DiffHunk,
  TavernCodeBlock,
  type TavernCodeBlockProps,
  TavernDiffBlock,
  type TavernDiffBlockProps,
  TavernJsonTree,
  type TavernJsonTreeProps,
} from './ui/dsh-code-primitives.tsx';
export {
  Badge,
  type BadgeProps,
  badgeVariants,
  Input,
  type InputProps,
  Separator,
  Textarea,
  type TextareaProps,
} from './ui/input.tsx';
export {
  Popover,
  PopoverContent,
  type PopoverContentProps,
  type PopoverProps,
  PopoverTrigger,
  type PopoverTriggerProps,
} from './ui/popover.tsx';
export { Progress, type ProgressProps } from './ui/progress.tsx';
export { SafeMarkdown, type SafeMarkdownProps } from './ui/safe-markdown.tsx';
export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from './ui/select.tsx';
export { Slider } from './ui/slider.tsx';
export { Switch } from './ui/switch.tsx';
export { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs.tsx';
export {
  type CanvasNavigationIntent,
  type SetActiveSessionOptions,
  type TavernRenderSlotFn,
  type TavernSessionScopeTarget,
  type TavernShellContextValue,
  TavernShellProvider,
  type TavernShellProviderProps,
  useOptionalTavernShell,
  useOptionalTavernStoryUI,
  useOptionalTavernStudio,
  useTavernI18nState,
  useTavernLiveSessionState,
  useTavernShell,
  useTavernStoryUIState,
  useTavernStudioState,
  useTavernThemeState,
} from './ui/tavern-context.tsx';
