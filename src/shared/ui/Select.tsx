import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { cn } from "@/utils/format";

export type SelectBadgeTone =
  | "neutral"
  | "success"
  | "warning"
  | "danger"
  | "info";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
  description?: string;
  badge?: string;
  badgeTone?: SelectBadgeTone;
  group?: string;
}

export interface SelectProps
  extends Omit<
    React.SelectHTMLAttributes<HTMLSelectElement>,
    "placeholder"
  > {
  icon?: React.ReactNode;
  leftIcon?: React.ReactNode;
  label?: React.ReactNode;
  error?: string;
  helperText?: string;
  wrapperClassName?: string;
  options?: SelectOption[];
  placeholder?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyMessage?: string;
  onValueChange?: (value: string) => void;
}

const BADGE_TONE_CLASSES: Record<SelectBadgeTone, string> = {
  neutral:
    "bg-stone-100 text-stone-600 border-stone-200/80 dark:bg-stone-800 dark:text-stone-300 dark:border-stone-700",
  success:
    "bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70",
  warning:
    "bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/70",
  danger:
    "bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/70",
  info:
    "bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/70",
};

function extractTextFromNode(node: React.ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractTextFromNode).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractTextFromNode(node.props.children);
  }
  return "";
}

function parseChildrenOptions(
  children: React.ReactNode,
  groupName?: string,
): SelectOption[] {
  const result: SelectOption[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;

    if (child.type === React.Fragment) {
      const fragProps = child.props as { children?: React.ReactNode };
      result.push(...parseChildrenOptions(fragProps.children, groupName));
      return;
    }

    if (typeof child.type === "string" && child.type === "optgroup") {
      const grpProps = child.props as {
        label?: string;
        children?: React.ReactNode;
      };
      result.push(...parseChildrenOptions(grpProps.children, grpProps.label));
      return;
    }

    if (typeof child.type === "string" && child.type === "option") {
      const optProps = child.props as {
        value?: string | number;
        disabled?: boolean;
        children?: React.ReactNode;
      };
      const text = extractTextFromNode(optProps.children).trim();
      const val =
        optProps.value !== undefined ? String(optProps.value) : text;
      result.push({
        value: val,
        label: text || val,
        disabled: Boolean(optProps.disabled),
        group: groupName,
      });
    }
  });
  return result;
}

function createSyntheticChangeEvent(
  nextValue: string,
  name: string,
  id: string,
): React.ChangeEvent<HTMLSelectElement> {
  const syntheticTarget = {
    value: nextValue,
    name,
    id,
    type: "select-one",
  } as HTMLSelectElement;

  return {
    target: syntheticTarget,
    currentTarget: syntheticTarget,
    type: "change",
    bubbles: true,
    cancelable: false,
    defaultPrevented: false,
    eventPhase: 0,
    isTrusted: false,
    timeStamp: Date.now(),
    preventDefault: () => {},
    stopPropagation: () => {},
    persist: () => {},
    isDefaultPrevented: () => false,
    isPropagationStopped: () => false,
    nativeEvent: new Event("change", { bubbles: true }),
  } as unknown as React.ChangeEvent<HTMLSelectElement>;
}

export const Select = React.memo(
  React.forwardRef<HTMLSelectElement, SelectProps>(
    (
      {
        className,
        icon,
        leftIcon,
        label,
        error,
        helperText,
        wrapperClassName,
        options,
        children,
        placeholder,
        searchable,
        searchPlaceholder = "Filter options...",
        emptyMessage = "No matching options",
        value,
        defaultValue,
        disabled,
        required,
        name,
        id,
        onChange,
        onValueChange,
        onFocus,
        onBlur,
        "aria-label": ariaLabel,
        ...restProps
      },
      ref,
    ) => {
      const generatedId = React.useId();
      const selectId = id || generatedId;
      const listboxId = `${selectId}-listbox`;
      const effectiveIcon = leftIcon ?? icon;

      const triggerRef = useRef<HTMLButtonElement | null>(null);
      const popoverRef = useRef<HTMLDivElement | null>(null);
      const searchInputRef = useRef<HTMLInputElement | null>(null);
      const hiddenSelectRef = useRef<HTMLSelectElement | null>(null);

      const parsedOptions = useMemo(() => {
        if (options && options.length > 0) return options;
        if (options && options.length === 0 && !children) return [];
        return parseChildrenOptions(children);
      }, [options, children]);

      const isControlled = value !== undefined;
      const [internalValue, setInternalValue] = useState<string>(() => {
        if (defaultValue !== undefined) return String(defaultValue);
        return "";
      });

      const currentValue = isControlled
        ? value == null
          ? ""
          : String(value)
        : internalValue;

      const selectedOption = useMemo(
        () => parsedOptions.find((opt) => opt.value === currentValue),
        [parsedOptions, currentValue],
      );

      // Treat value === "" with a generic "-- Select ... --" option as placeholder state
      const emptyValueOption = useMemo(
        () => parsedOptions.find((opt) => opt.value === ""),
        [parsedOptions],
      );

      const resolvedPlaceholder = useMemo(() => {
        if (placeholder && placeholder.trim().length > 0) {
          return placeholder;
        }
        if (emptyValueOption?.label) {
          return emptyValueOption.label;
        }
        return "Select an option...";
      }, [placeholder, emptyValueOption]);

      const isPlaceholderShown =
        currentValue === "" || !selectedOption;

      const displayText = isPlaceholderShown
        ? selectedOption?.value === "" && selectedOption.label
          ? placeholder || selectedOption.label
          : resolvedPlaceholder
        : selectedOption?.label || currentValue;

      const [isOpen, setIsOpen] = useState(false);
      const [searchTerm, setSearchTerm] = useState("");
      const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
      const [popoverCoords, setPopoverCoords] = useState<{
        top?: number;
        bottom?: number;
        left: number;
        width: number;
        placement: "bottom" | "top";
        maxHeight: number;
      }>({
        left: 0,
        width: 240,
        placement: "bottom",
        maxHeight: 280,
      });

      const showSearch =
        searchable !== undefined ? searchable : parsedOptions.length >= 7;

      const filteredOptions = useMemo(() => {
        const q = searchTerm.trim().toLowerCase();
        if (!q) return parsedOptions;
        return parsedOptions.filter((opt) => {
          const hay = `${opt.label} ${opt.description || ""} ${opt.badge || ""} ${opt.value}`.toLowerCase();
          return hay.includes(q);
        });
      }, [parsedOptions, searchTerm]);

      const updatePopoverPosition = useCallback(() => {
        const el = triggerRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const viewportH = window.innerHeight;
        const viewportW = window.innerWidth;
        const margin = 8;

        const spaceBelow = viewportH - rect.bottom - margin;
        const spaceAbove = rect.top - margin;
        const openUpward = spaceBelow < 230 && spaceAbove > spaceBelow;

        const desiredWidth = Math.max(rect.width, 240);
        const clampedWidth = Math.min(desiredWidth, viewportW - 24);
        let left = rect.left;
        if (left + clampedWidth > viewportW - 12) {
          left = Math.max(12, viewportW - clampedWidth - 12);
        }

        const maxHeight = Math.max(
          160,
          Math.min(320, (openUpward ? spaceAbove : spaceBelow) - 8),
        );

        setPopoverCoords({
          top: openUpward ? undefined : rect.bottom + 6,
          bottom: openUpward ? viewportH - rect.top + 6 : undefined,
          left,
          width: clampedWidth,
          placement: openUpward ? "top" : "bottom",
          maxHeight,
        });
      }, []);

      const closeMenu = useCallback(() => {
        setIsOpen(false);
        setSearchTerm("");
        setHighlightedIndex(-1);
      }, []);

      const openMenu = useCallback(() => {
        if (disabled) return;
        updatePopoverPosition();
        setIsOpen(true);
        const activeIdx = parsedOptions.findIndex(
          (o) => o.value === currentValue && !o.disabled,
        );
        setHighlightedIndex(activeIdx >= 0 ? activeIdx : 0);
      }, [disabled, updatePopoverPosition, parsedOptions, currentValue]);

      const commitSelection = useCallback(
        (opt: SelectOption) => {
          if (opt.disabled) return;
          if (!isControlled) {
            setInternalValue(opt.value);
          }
          if (hiddenSelectRef.current) {
            hiddenSelectRef.current.value = opt.value;
          }
          onValueChange?.(opt.value);
          if (onChange) {
            onChange(
              createSyntheticChangeEvent(opt.value, name || "", selectId),
            );
          }
          closeMenu();
          triggerRef.current?.focus();
        },
        [isControlled, onValueChange, onChange, name, selectId, closeMenu],
      );

      // Reposition on scroll / resize while open
      useEffect(() => {
        if (!isOpen) return;
        updatePopoverPosition();
        const handleReposition = () => updatePopoverPosition();
        window.addEventListener("resize", handleReposition);
        window.addEventListener("scroll", handleReposition, true);
        return () => {
          window.removeEventListener("resize", handleReposition);
          window.removeEventListener("scroll", handleReposition, true);
        };
      }, [isOpen, updatePopoverPosition]);

      // Auto-focus search bar when opened
      useEffect(() => {
        if (!isOpen || !showSearch) return;
        const timer = window.setTimeout(() => {
          searchInputRef.current?.focus();
        }, 20);
        return () => window.clearTimeout(timer);
      }, [isOpen, showSearch]);

      // Close on outside click or Escape
      useEffect(() => {
        if (!isOpen) return;
        const handlePointerDown = (e: MouseEvent) => {
          const target = e.target as Node;
          if (
            triggerRef.current?.contains(target) ||
            popoverRef.current?.contains(target)
          ) {
            return;
          }
          closeMenu();
        };
        const handleKeyDown = (e: KeyboardEvent) => {
          if (e.key === "Escape") {
            e.preventDefault();
            closeMenu();
            triggerRef.current?.focus();
          }
        };
        document.addEventListener("mousedown", handlePointerDown);
        document.addEventListener("keydown", handleKeyDown);
        return () => {
          document.removeEventListener("mousedown", handlePointerDown);
          document.removeEventListener("keydown", handleKeyDown);
        };
      }, [isOpen, closeMenu]);

      const moveHighlight = useCallback(
        (delta: 1 | -1) => {
          if (filteredOptions.length === 0) return;
          let nextIdx = highlightedIndex;
          for (let i = 0; i < filteredOptions.length; i++) {
            nextIdx =
              (nextIdx + delta + filteredOptions.length) %
              filteredOptions.length;
            if (!filteredOptions[nextIdx].disabled) {
              setHighlightedIndex(nextIdx);
              return;
            }
          }
        },
        [filteredOptions, highlightedIndex],
      );

      const handleKeyNavigation = (e: React.KeyboardEvent) => {
        if (disabled) return;
        if (!isOpen) {
          if (
            e.key === "Enter" ||
            e.key === " " ||
            e.key === "ArrowDown" ||
            e.key === "ArrowUp"
          ) {
            e.preventDefault();
            openMenu();
          }
          return;
        }

        if (e.key === "ArrowDown") {
          e.preventDefault();
          moveHighlight(1);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          moveHighlight(-1);
        } else if (e.key === "Enter") {
          e.preventDefault();
          const chosen = filteredOptions[highlightedIndex];
          if (chosen && !chosen.disabled) {
            commitSelection(chosen);
          }
        } else if (e.key === "Tab") {
          closeMenu();
        }
      };

      // Forward ref to hidden <select> for native validation / focus compatibility
      const assignHiddenSelectRef = useCallback(
        (node: HTMLSelectElement | null) => {
          hiddenSelectRef.current = node;
          if (typeof ref === "function") {
            ref(node);
          } else if (ref) {
            (ref as React.MutableRefObject<HTMLSelectElement | null>).current =
              node;
          }
        },
        [ref],
      );

      return (
        <div
          className={cn(
            "w-full flex flex-col justify-end space-y-1.5 text-left",
            wrapperClassName,
          )}
        >
          {label && (
            <label
              htmlFor={selectId}
              className="block text-[10px] font-bold text-stone-600 dark:text-stone-400 uppercase tracking-wider leading-snug select-none"
            >
              {label}
            </label>
          )}

          <div className="relative flex items-center w-full">
            {/* Hidden native select for form submission / ref compatibility */}
            <select
              ref={assignHiddenSelectRef}
              tabIndex={-1}
              aria-hidden="true"
              name={name}
              value={currentValue}
              required={required}
              disabled={disabled}
              onChange={(e) => {
                if (!isControlled) setInternalValue(e.target.value);
                onValueChange?.(e.target.value);
                onChange?.(e);
              }}
              className="no-base-style sr-only pointer-events-none"
              {...restProps}
            >
              {parsedOptions.map((opt, idx) => (
                <option
                  key={`${opt.value}-${idx}`}
                  value={opt.value}
                  disabled={opt.disabled}
                >
                  {opt.label}
                </option>
              ))}
            </select>

            {/* Sleek Custom Trigger */}
            <button
              id={selectId}
              ref={triggerRef}
              type="button"
              role="combobox"
              aria-haspopup="listbox"
              aria-expanded={isOpen}
              aria-controls={listboxId}
              aria-label={ariaLabel}
              disabled={disabled}
              onClick={() => (isOpen ? closeMenu() : openMenu())}
              onKeyDown={handleKeyNavigation}
              onFocus={(e) => {
                onFocus?.(
                  e as unknown as React.FocusEvent<HTMLSelectElement>,
                );
              }}
              onBlur={(e) => {
                onBlur?.(
                  e as unknown as React.FocusEvent<HTMLSelectElement>,
                );
              }}
              className={cn(
                "group relative w-full min-w-0 h-9 px-3 rounded-xl border text-xs flex items-center justify-between gap-2 text-left transition-all duration-150 select-none",
                "bg-white dark:bg-[#101216] border-stone-200/90 dark:border-[#262b36] shadow-[0_1px_2px_rgba(0,0,0,0.03)]",
                !disabled &&
                  "cursor-pointer hover:border-stone-300 dark:hover:border-stone-600 hover:bg-stone-50/40 dark:hover:bg-[#14171d]",
                disabled &&
                  "opacity-55 cursor-not-allowed bg-stone-50 dark:bg-stone-900/50",
                isOpen &&
                  "border-stone-400 dark:border-stone-500 ring-3 ring-stone-900/6 dark:ring-stone-100/10 bg-white dark:bg-[#14171d]",
                error &&
                  "border-rose-400 focus-visible:border-rose-500 ring-3 ring-rose-500/10",
                "focus-visible:outline-none focus-visible:border-stone-400 focus-visible:ring-3 focus-visible:ring-stone-900/6",
                className,
              )}
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                {effectiveIcon && (
                  <span
                    className={cn(
                      "shrink-0 flex items-center justify-center [&>svg]:w-3.5 [&>svg]:h-3.5 transition-colors",
                      isPlaceholderShown
                        ? "text-stone-400 dark:text-stone-500"
                        : "text-stone-500 dark:text-stone-400",
                    )}
                  >
                    {effectiveIcon}
                  </span>
                )}

                <span
                  className={cn(
                    "truncate leading-snug",
                    isPlaceholderShown
                      ? "text-stone-400 dark:text-stone-500 font-normal"
                      : "text-stone-800 dark:text-stone-100 font-medium",
                  )}
                >
                  {displayText}
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {!isPlaceholderShown && selectedOption?.badge && (
                  <span
                    className={cn(
                      "hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-md border text-[9.5px] font-semibold leading-none whitespace-nowrap",
                      BADGE_TONE_CLASSES[
                        selectedOption.badgeTone || "neutral"
                      ],
                    )}
                  >
                    {selectedOption.badge}
                  </span>
                )}
                <ChevronDown
                  className={cn(
                    "w-3.5 h-3.5 text-stone-400 dark:text-stone-500 transition-transform duration-200 group-hover:text-stone-600 dark:group-hover:text-stone-300",
                    isOpen && "rotate-180 text-stone-700 dark:text-stone-200",
                  )}
                />
              </div>
            </button>
          </div>

          {error ? (
            <p className="text-[10.5px] font-medium text-rose-600 tracking-tight">
              {error}
            </p>
          ) : helperText ? (
            <p className="text-[10.5px] font-medium text-stone-400 tracking-tight">
              {helperText}
            </p>
          ) : null}

          {/* Floating Elegant Droplist Portal */}
          {isOpen &&
            typeof document !== "undefined" &&
            createPortal(
              <div
                ref={popoverRef}
                role="listbox"
                id={listboxId}
                aria-label={
                  typeof label === "string" ? label : ariaLabel || "Options"
                }
                style={{
                  position: "fixed",
                  top: popoverCoords.top,
                  bottom: popoverCoords.bottom,
                  left: popoverCoords.left,
                  width: popoverCoords.width,
                  zIndex: 9999,
                }}
                onKeyDown={handleKeyNavigation}
                className={cn(
                  "rounded-2xl border border-stone-200/90 dark:border-stone-700/80",
                  "bg-white/98 dark:bg-[#151820]/98 backdrop-blur-xl",
                  "shadow-[0_14px_40px_-8px_rgba(28,25,23,0.16),0_4px_12px_-2px_rgba(28,25,23,0.06)] dark:shadow-[0_16px_44px_-8px_rgba(0,0,0,0.65)]",
                  "overflow-hidden animate-in fade-in duration-150",
                  popoverCoords.placement === "bottom"
                    ? "slide-in-from-top-1"
                    : "slide-in-from-bottom-1",
                )}
              >
                {showSearch && (
                  <div className="p-2 border-b border-stone-100 dark:border-stone-800/80 bg-stone-50/60 dark:bg-stone-900/50">
                    <div className="relative flex items-center">
                      <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 pointer-events-none" />
                      <input
                        ref={searchInputRef}
                        type="text"
                        value={searchTerm}
                        onChange={(e) => {
                          setSearchTerm(e.target.value);
                          setHighlightedIndex(0);
                        }}
                        placeholder={searchPlaceholder}
                        className="no-base-style w-full h-8 pl-8 pr-7 rounded-lg bg-white dark:bg-stone-950 border border-stone-200/80 dark:border-stone-700/80 text-xs text-stone-800 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-stone-400 dark:focus:border-stone-500"
                      />
                      {searchTerm && (
                        <button
                          type="button"
                          onClick={() => {
                            setSearchTerm("");
                            searchInputRef.current?.focus();
                          }}
                          aria-label="Clear filter"
                          className="absolute right-2 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div
                  style={{ maxHeight: popoverCoords.maxHeight }}
                  className="p-1.5 overflow-y-auto space-y-0.5 scrollbar-thin"
                >
                  {filteredOptions.length === 0 ? (
                    <div className="px-3 py-6 text-center text-xs text-stone-400 dark:text-stone-500">
                      {emptyMessage}
                    </div>
                  ) : (
                    filteredOptions.map((opt, idx) => {
                      const isSelected = opt.value === currentValue;
                      const isHighlighted = idx === highlightedIndex;
                      const isPlaceholderOption = opt.value === "";

                      return (
                        <button
                          key={`${opt.value}-${idx}`}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          disabled={opt.disabled}
                          onMouseEnter={() => setHighlightedIndex(idx)}
                          onClick={() => commitSelection(opt)}
                          className={cn(
                            "w-full text-left px-2.5 py-2 rounded-xl flex items-center justify-between gap-2.5 transition-colors duration-100",
                            opt.disabled
                              ? "opacity-45 cursor-not-allowed"
                              : "cursor-pointer",
                            isSelected
                              ? "bg-stone-900/5 dark:bg-stone-100/10 text-stone-900 dark:text-stone-50"
                              : isHighlighted && !opt.disabled
                                ? "bg-stone-100/80 dark:bg-stone-800/70 text-stone-900 dark:text-stone-100"
                                : "text-stone-700 dark:text-stone-300",
                          )}
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={cn(
                                  "text-xs truncate leading-snug",
                                  isPlaceholderOption
                                    ? "text-stone-400 dark:text-stone-500 font-normal"
                                    : isSelected
                                      ? "font-semibold"
                                      : "font-medium",
                                )}
                              >
                                {opt.label}
                              </span>
                              {opt.badge && (
                                <span
                                  className={cn(
                                    "px-1.5 py-0.5 rounded-md border text-[9.5px] font-semibold leading-none shrink-0",
                                    BADGE_TONE_CLASSES[
                                      opt.badgeTone || "neutral"
                                    ],
                                  )}
                                >
                                  {opt.badge}
                                </span>
                              )}
                            </div>
                            {opt.description && (
                              <p className="text-[10.5px] text-stone-400 dark:text-stone-500 truncate leading-tight">
                                {opt.description}
                              </p>
                            )}
                          </div>

                          <span className="w-4 h-4 flex items-center justify-center shrink-0">
                            {isSelected && (
                              <Check className="w-3.5 h-3.5 text-stone-900 dark:text-stone-100 stroke-[2.25]" />
                            )}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>,
              document.body,
            )}
        </div>
      );
    },
  ),
);
Select.displayName = "Select";
