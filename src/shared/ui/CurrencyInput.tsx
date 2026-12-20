import React from "react";
import { cn } from "@/utils/format";

export interface CurrencyInputProps {
  id?: string;
  value: number | string;
  onChange: (val: number) => void;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  wrapperClassName?: string;
  prefix?: string;
  disabled?: boolean;
  label?: React.ReactNode;
  error?: string;
  helperText?: string;
}

export const formatThousand = (num: number | string | undefined | null): string => {
  if (num === undefined || num === null || num === "") return "";
  const cleanStr = String(num).replace(/\D/g, "");
  if (!cleanStr) return "";
  return new Intl.NumberFormat("id-ID").format(Number(cleanStr));
};

export const parseThousand = (formattedStr: string): number => {
  if (typeof formattedStr === "number") return formattedStr;
  const cleanStr = String(formattedStr).replace(/\D/g, "");
  return cleanStr ? Number(cleanStr) : 0;
};

export const CurrencyInput = React.memo(
  React.forwardRef<HTMLInputElement, CurrencyInputProps>(function CurrencyInput(
    {
      id,
      value,
      onChange,
      placeholder = "0",
      className,
      inputClassName,
      wrapperClassName,
      prefix = "Rp ",
      disabled = false,
      label,
      error,
      helperText,
    },
    ref,
  ) {
    const generatedId = React.useId();
    const inputId = id || generatedId;
    const displayValue = formatThousand(value);

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const parsedNum = parseThousand(e.target.value);
      onChange(parsedNum);
    };

    return (
      <div
        className={cn(
          "w-full flex flex-col justify-end space-y-1.5 text-left",
          wrapperClassName,
          className,
        )}
      >
        {label && (
          <label
            htmlFor={inputId}
            className="block text-[10px] font-bold uppercase tracking-wider text-stone-600 leading-snug select-none"
          >
            {label}
          </label>
        )}
        <div className="relative flex items-center w-full">
          {prefix && (
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400 font-mono text-[11px] font-bold pointer-events-none select-none">
              {prefix}
            </span>
          )}
          <input
            id={inputId}
            ref={ref}
            type="text"
            inputMode="numeric"
            disabled={disabled}
            value={displayValue}
            onChange={handleChange}
            placeholder={placeholder}
            className={cn(
              "input-elegant w-full h-9 py-1.5 rounded-xl text-xs font-mono tabular-nums font-bold text-stone-900 disabled:opacity-50",
              prefix ? "!pl-9 pr-3.5" : "px-3.5",
              error && "border-rose-400 focus:border-rose-500 focus:ring-rose-500/10",
              inputClassName,
            )}
          />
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
      </div>
    );
  }),
);
CurrencyInput.displayName = "CurrencyInput";
