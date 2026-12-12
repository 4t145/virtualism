import { type ReactLocalization, useLocalization } from '@fluent/react';
import type { ThemeId } from '@virtualism/shared';
import { Check, ChevronDown, Search } from 'lucide-react';
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import {
  BUILT_IN_THEME_IDS,
  type ResolvedColorScheme,
  THEME_SEMANTIC_TOKEN_ENTRIES,
  type ThemePresetDefinition,
} from '../../../shared/theme.ts';
import { cn, Input } from '../../../shared/ui.ts';

const POPOVER_MIN_WIDTH_PX = 272;
const POPOVER_MAX_FALLBACK_WIDTH_PX = 416;
const POPOVER_OFFSET_PX = 6;
const POPOVER_VIEWPORT_MARGIN_PX = 8;
const POPOVER_ESTIMATED_MAX_HEIGHT_PX = 320;

export interface DynamicThemePreviewStyle extends CSSProperties {
  [key: `--vt-${string}`]: string | undefined;
}

export function buildDynamicPresetPreviewStyle(
  preset: ThemePresetDefinition | undefined,
  scheme: ResolvedColorScheme,
): DynamicThemePreviewStyle | undefined {
  if (preset === undefined || BUILT_IN_THEME_IDS.has(preset.id)) {
    return undefined;
  }
  const tokens = preset.schemes[scheme];
  const vars: DynamicThemePreviewStyle = {
    '--vt-radius-base': preset.radiusBase,
  };
  for (const [tokenKey, cssVar] of THEME_SEMANTIC_TOKEN_ENTRIES) {
    vars[cssVar] = tokens[tokenKey];
  }
  return vars;
}

export function resolveThemePresetLabel(
  l10n: ReactLocalization,
  preset: ThemePresetDefinition,
): string {
  const bundle = l10n.getBundle(preset.labelMessageId);
  const message = bundle?.getMessage(preset.labelMessageId);
  if (bundle === null || message?.value === null || message?.value === undefined) {
    return preset.id;
  }
  return l10n.getString(preset.labelMessageId, undefined, preset.id);
}

interface PopoverPlacement {
  readonly left: number;
  readonly minWidth: number;
  readonly maxWidth: number;
  readonly vertical:
    | { readonly side: 'bottom'; readonly top: number }
    | { readonly side: 'top'; readonly bottom: number };
}

function computePopoverPlacement(triggerEl: HTMLElement): PopoverPlacement {
  const rect = triggerEl.getBoundingClientRect();
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 0;
  const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 0;

  const desiredMinWidth = Math.max(rect.width, POPOVER_MIN_WIDTH_PX);
  const maxWidth =
    viewportWidth > POPOVER_VIEWPORT_MARGIN_PX * 2
      ? viewportWidth - POPOVER_VIEWPORT_MARGIN_PX * 2
      : POPOVER_MAX_FALLBACK_WIDTH_PX;
  const clampedMinWidth = Math.min(desiredMinWidth, maxWidth);

  const left =
    viewportWidth > POPOVER_VIEWPORT_MARGIN_PX * 2
      ? Math.min(
          Math.max(POPOVER_VIEWPORT_MARGIN_PX, rect.left),
          Math.max(
            POPOVER_VIEWPORT_MARGIN_PX,
            viewportWidth - clampedMinWidth - POPOVER_VIEWPORT_MARGIN_PX,
          ),
        )
      : Math.max(POPOVER_VIEWPORT_MARGIN_PX, rect.left);

  const spaceBelow = viewportHeight - rect.bottom - POPOVER_OFFSET_PX - POPOVER_VIEWPORT_MARGIN_PX;
  const spaceAbove = rect.top - POPOVER_OFFSET_PX - POPOVER_VIEWPORT_MARGIN_PX;

  const vertical: PopoverPlacement['vertical'] =
    viewportHeight > 0 && spaceBelow < POPOVER_ESTIMATED_MAX_HEIGHT_PX && spaceAbove > spaceBelow
      ? {
          side: 'top',
          bottom: Math.max(
            POPOVER_VIEWPORT_MARGIN_PX,
            viewportHeight - rect.top + POPOVER_OFFSET_PX,
          ),
        }
      : {
          side: 'bottom',
          top: rect.bottom + POPOVER_OFFSET_PX,
        };

  return {
    left,
    minWidth: clampedMinWidth,
    maxWidth,
    vertical,
  };
}

interface ThemePaletteDotsProps {
  readonly themeId: string;
  readonly preset: ThemePresetDefinition | undefined;
  readonly scheme: ResolvedColorScheme;
}

function ThemePaletteDots({ themeId, preset, scheme }: ThemePaletteDotsProps) {
  const previewStyle = buildDynamicPresetPreviewStyle(preset, scheme);
  return (
    <span
      data-vt-theme={preset?.id ?? themeId}
      data-vt-scheme={scheme}
      {...(previewStyle !== undefined ? { style: previewStyle } : {})}
      aria-hidden="true"
      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border-subtle bg-surface-elevated px-1.5 py-1"
    >
      <span className="h-2.5 w-2.5 rounded-full border border-border-strong/60 bg-surface-canvas" />
      <span className="h-2.5 w-2.5 rounded-full border border-border-strong/60 bg-surface-panel" />
      <span className="h-2.5 w-2.5 rounded-full bg-accent-primary" />
      <span className="h-2.5 w-2.5 rounded-full bg-bubble-user" />
    </span>
  );
}

export interface ThemePresetComboboxProps {
  readonly presets: ReadonlyArray<ThemePresetDefinition>;
  readonly activeThemeId: ThemeId;
  readonly resolvedScheme: ResolvedColorScheme;
  readonly onSelectTheme: (themeId: ThemeId) => void;
}

export function ThemePresetCombobox({
  presets,
  activeThemeId,
  resolvedScheme,
  onSelectTheme,
}: ThemePresetComboboxProps) {
  const { l10n } = useLocalization();
  const listboxId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [placement, setPlacement] = useState<PopoverPlacement | null>(null);

  const presetItems = useMemo(
    () =>
      presets.map((preset) => ({
        preset,
        label: resolveThemePresetLabel(l10n, preset),
      })),
    [l10n, presets],
  );

  const activeItem = presetItems.find((item) => item.preset.id === activeThemeId);
  const activePreset = activeItem?.preset;
  const activeThemeLabel = activeItem?.label ?? activeThemeId;

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredPresets = useMemo(
    () =>
      normalizedQuery.length === 0
        ? presetItems
        : presetItems.filter(
            ({ preset, label }) =>
              label.toLowerCase().includes(normalizedQuery) ||
              preset.id.toLowerCase().includes(normalizedQuery),
          ),
    [normalizedQuery, presetItems],
  );

  const safeHighlightedIndex =
    filteredPresets.length === 0 ? -1 : Math.min(highlightedIndex, filteredPresets.length - 1);
  const highlightedEntry =
    safeHighlightedIndex >= 0 ? filteredPresets[safeHighlightedIndex] : undefined;
  const activeDescendantId =
    highlightedEntry !== undefined
      ? `${listboxId}-option-${highlightedEntry.preset.id}`
      : undefined;

  const closePopover = useCallback((restoreFocus: boolean): void => {
    setOpen(false);
    setSearchQuery('');
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  const openPopover = useCallback((): void => {
    const activeIdx = presetItems.findIndex((item) => item.preset.id === activeThemeId);
    setHighlightedIndex(Math.max(activeIdx, 0));
    setSearchQuery('');
    if (triggerRef.current !== null) {
      setPlacement(computePopoverPlacement(triggerRef.current));
    }
    setOpen(true);
  }, [activeThemeId, presetItems]);

  const handleSelect = useCallback(
    (themeId: ThemeId): void => {
      onSelectTheme(themeId);
      closePopover(true);
    },
    [closePopover, onSelectTheme],
  );

  useLayoutEffect(() => {
    if (!open || triggerRef.current === null) {
      return;
    }
    const updatePosition = (): void => {
      if (triggerRef.current !== null) {
        setPlacement(computePopoverPlacement(triggerRef.current));
      }
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    searchInputRef.current?.focus();

    const handlePointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) {
        return;
      }
      if (
        triggerRef.current?.contains(target) === true ||
        popoverRef.current?.contains(target) === true
      ) {
        return;
      }
      closePopover(false);
    };

    const handleDocumentKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closePopover(true);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleDocumentKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleDocumentKeyDown);
    };
  }, [closePopover, open]);

  useEffect(() => {
    if (!open || highlightedEntry === undefined) {
      return;
    }
    const optionEl = optionRefs.current.get(highlightedEntry.preset.id);
    if (optionEl !== undefined && typeof optionEl.scrollIntoView === 'function') {
      optionEl.scrollIntoView({ block: 'nearest' });
    }
  }, [highlightedEntry, open]);

  const handleTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        openPopover();
      }
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      closePopover(true);
    }
  };

  const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closePopover(true);
      return;
    }
    if (filteredPresets.length === 0) {
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlightedIndex((prev) => {
        const clamped = Math.min(prev, filteredPresets.length - 1);
        return (clamped + 1) % filteredPresets.length;
      });
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlightedIndex((prev) => {
        const clamped = Math.min(prev, filteredPresets.length - 1);
        return (clamped - 1 + filteredPresets.length) % filteredPresets.length;
      });
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      setHighlightedIndex(0);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      setHighlightedIndex(filteredPresets.length - 1);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (highlightedEntry !== undefined) {
        handleSelect(highlightedEntry.preset.id);
      }
    }
  };

  const popoverStyle: CSSProperties | undefined =
    placement !== null
      ? {
          position: 'fixed',
          left: placement.left,
          minWidth: placement.minWidth,
          maxWidth: placement.maxWidth,
          ...(placement.vertical.side === 'bottom'
            ? { top: placement.vertical.top }
            : { bottom: placement.vertical.bottom }),
        }
      : undefined;

  const themeLabel = formatFluentMessage(l10n, 'prefs-theme-label');

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        data-theme-combobox-trigger="true"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={listboxId}
        aria-label={themeLabel}
        onClick={() => {
          if (open) {
            closePopover(false);
          } else {
            openPopover();
          }
        }}
        onKeyDown={handleTriggerKeyDown}
        className="flex h-9 w-full min-w-0 cursor-pointer items-center justify-between gap-2 overflow-hidden rounded-lg border border-border-strong bg-surface-canvas px-3 py-1.5 text-left text-sm text-fg-primary transition-colors hover:border-accent-primary/60 focus:outline-none focus:ring-2 focus:ring-ring"
      >
        <span className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
          <ThemePaletteDots themeId={activeThemeId} preset={activePreset} scheme={resolvedScheme} />
          <span className="flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden">
            <span className="truncate font-medium text-fg-primary">{activeThemeLabel}</span>
            {activeThemeLabel !== activeThemeId ? (
              <span className="shrink-0 font-mono text-[11px] text-fg-muted">{activeThemeId}</span>
            ) : null}
          </span>
        </span>
        <ChevronDown
          className={cn(
            'h-4 w-4 shrink-0 text-fg-muted transition-transform',
            open && 'rotate-180',
          )}
          aria-hidden="true"
        />
      </button>

      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={popoverRef}
              data-theme-combobox-popover="true"
              {...(popoverStyle !== undefined ? { style: popoverStyle } : {})}
              className="z-50 overflow-hidden rounded-lg border border-border-strong bg-surface-elevated text-fg-primary shadow-lg"
            >
              <div className="sticky top-0 border-b border-border-subtle bg-surface-elevated p-2">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted"
                    aria-hidden="true"
                  />
                  <Input
                    ref={searchInputRef}
                    data-theme-search="true"
                    type="search"
                    value={searchQuery}
                    onChange={(event) => {
                      setSearchQuery(event.target.value);
                      setHighlightedIndex(0);
                    }}
                    onKeyDown={handleSearchKeyDown}
                    placeholder={formatFluentAttribute(l10n, 'prefs-theme-search', 'placeholder')}
                    aria-label={formatFluentAttribute(l10n, 'prefs-theme-search', 'aria-label')}
                    aria-controls={listboxId}
                    {...(activeDescendantId !== undefined
                      ? { 'aria-activedescendant': activeDescendantId }
                      : {})}
                    className="h-8 pl-8 text-xs"
                  />
                </div>
              </div>

              <div
                id={listboxId}
                role="listbox"
                aria-label={themeLabel}
                className="max-h-64 overflow-y-auto p-1"
              >
                {filteredPresets.length === 0 ? (
                  <div
                    data-theme-search-empty="true"
                    className="px-3 py-5 text-center text-xs text-fg-muted"
                  >
                    {formatFluentMessage(l10n, 'prefs-theme-search-empty', {
                      query: searchQuery.trim(),
                    })}
                  </div>
                ) : (
                  filteredPresets.map(({ preset, label }, index) => {
                    const active = activeThemeId === preset.id;
                    const highlighted = index === safeHighlightedIndex;
                    return (
                      <button
                        key={preset.id}
                        ref={(el) => {
                          if (el !== null) {
                            optionRefs.current.set(preset.id, el);
                          } else {
                            optionRefs.current.delete(preset.id);
                          }
                        }}
                        id={`${listboxId}-option-${preset.id}`}
                        type="button"
                        role="option"
                        data-theme-option={preset.id}
                        {...(highlighted ? { 'data-highlighted': 'true' } : {})}
                        aria-selected={active}
                        onMouseEnter={() => setHighlightedIndex(index)}
                        onClick={() => handleSelect(preset.id)}
                        className={cn(
                          'flex w-full min-w-0 cursor-pointer items-center justify-between gap-2.5 rounded-md px-2.5 py-2 text-left text-sm transition-colors',
                          active
                            ? 'bg-accent-primary/12 text-fg-primary'
                            : highlighted
                              ? 'bg-surface-panel text-fg-primary'
                              : 'text-fg-primary hover:bg-surface-panel/70',
                        )}
                      >
                        <span className="flex min-w-0 flex-1 items-center gap-2.5 overflow-hidden">
                          <ThemePaletteDots
                            themeId={preset.id}
                            preset={preset}
                            scheme={resolvedScheme}
                          />
                          <span className="flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden">
                            <span className="truncate text-xs font-medium text-fg-primary">
                              {label}
                            </span>
                            {label !== preset.id ? (
                              <span className="truncate font-mono text-[11px] text-fg-muted">
                                {preset.id}
                              </span>
                            ) : null}
                          </span>
                        </span>
                        <Check
                          className={cn(
                            'h-3.5 w-3.5 shrink-0 text-accent-primary transition-opacity',
                            active ? 'opacity-100' : 'opacity-0',
                          )}
                          aria-hidden="true"
                        />
                      </button>
                    );
                  })
                )}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
