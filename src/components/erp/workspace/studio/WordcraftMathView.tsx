import React from 'react';
import { MathAstNode, parseLatexToAst } from '../../../../services/wordcraftThemes';

function renderMathNodes(nodes: MathAstNode[], keyPrefix = 'm'): React.ReactNode {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (node.kind === 'text') {
      return (
        <span key={key} className="whitespace-pre-wrap">
          {node.value}
        </span>
      );
    }
    if (node.kind === 'frac') {
      return (
        <span
          key={key}
          className="inline-flex flex-col items-center justify-center align-middle mx-1 leading-tight"
        >
          <span className="px-1 text-[0.85em] border-b border-stone-800">
            {renderMathNodes(node.num, `${key}-n`)}
          </span>
          <span className="px-1 text-[0.85em]">
            {renderMathNodes(node.den, `${key}-d`)}
          </span>
        </span>
      );
    }
    if (node.kind === 'sqrt') {
      return (
        <span key={key} className="inline-flex items-stretch align-middle mx-0.5">
          <span className="font-serif text-[1.1em] leading-none pr-0.5 select-none">√</span>
          <span className="border-t border-stone-800 px-1 pt-0.5">
            {renderMathNodes(node.body, `${key}-r`)}
          </span>
        </span>
      );
    }
    if (node.kind === 'sup') {
      return (
        <span key={key} className="inline-flex items-baseline">
          {renderMathNodes([node.base], `${key}-b`)}
          <sup className="text-[0.72em] leading-none ml-0.5">
            {renderMathNodes(node.exp, `${key}-sup`)}
          </sup>
        </span>
      );
    }
    if (node.kind === 'sub') {
      return (
        <span key={key} className="inline-flex items-baseline">
          {renderMathNodes([node.base], `${key}-b`)}
          <sub className="text-[0.72em] leading-none ml-0.5">
            {renderMathNodes(node.sub, `${key}-sub`)}
          </sub>
        </span>
      );
    }
    if (node.kind === 'subsup') {
      return (
        <span key={key} className="inline-flex items-baseline">
          {renderMathNodes([node.base], `${key}-b`)}
          <span className="inline-flex flex-col leading-none text-[0.68em] ml-0.5 align-middle">
            <span>{renderMathNodes(node.exp, `${key}-exp`)}</span>
            <span>{renderMathNodes(node.sub, `${key}-sub`)}</span>
          </span>
        </span>
      );
    }
    return null;
  });
}

export const LATEX_QUICK_PALETTE: Array<{ label: string; snippet: string; title: string }> = [
  { label: 'a/b', snippet: '\\frac{a}{b}', title: 'Fraction' },
  { label: '√x', snippet: '\\sqrt{x}', title: 'Square Root' },
  { label: 'x²', snippet: '^{2}', title: 'Superscript' },
  { label: 'xᵢ', snippet: '_{i}', title: 'Subscript' },
  { label: 'Σ', snippet: '\\sum_{i=1}^{n} ', title: 'Summation' },
  { label: '∫', snippet: '\\int_{0}^{1} ', title: 'Integral' },
  { label: '±', snippet: ' \\pm ', title: 'Plus-Minus' },
  { label: '≤', snippet: ' \\leq ', title: 'Less or Equal' },
  { label: '≥', snippet: ' \\geq ', title: 'Greater or Equal' },
  { label: '×', snippet: ' \\times ', title: 'Multiply' },
  { label: 'π', snippet: '\\pi', title: 'Pi' },
  { label: 'Δ', snippet: '\\Delta', title: 'Delta' },
  { label: 'α', snippet: '\\alpha', title: 'Alpha' },
  { label: 'β', snippet: '\\beta', title: 'Beta' },
];

export const WordcraftMathView: React.FC<{
  latex: string;
  equationNumber?: number;
  numbered?: boolean;
  label?: string;
  isSelected?: boolean;
  onChangeLatex?: (next: string) => void;
  onChangeLabel?: (next: string) => void;
  onToggleNumbered?: (next: boolean) => void;
}> = ({
  latex,
  equationNumber,
  numbered = true,
  label,
  isSelected,
  onChangeLatex,
  onChangeLabel,
  onToggleNumbered,
}) => {
  const ast = React.useMemo(() => parseLatexToAst(latex || ''), [latex]);

  return (
    <div className="my-2 rounded-lg border border-stone-200 bg-stone-50/70 px-4 py-3">
      <div className="flex items-center justify-between gap-4">
        <div className="flex-1 text-center font-serif text-[16px] text-stone-900 overflow-x-auto py-1">
          {label && (
            <span className="mr-2 font-sans text-[10px] font-semibold uppercase tracking-wider text-stone-500">
              {label}:
            </span>
          )}
          {latex.trim() ? (
            <span className="italic">{renderMathNodes(ast)}</span>
          ) : (
            <span className="text-stone-400 italic text-xs font-sans">
              Enter LaTeX expression (e.g. \sigma = \frac{'{F}'}{'{A}'})
            </span>
          )}
        </div>
        {numbered && equationNumber !== undefined && (
          <span className="shrink-0 font-mono tabular-nums text-[11px] font-semibold text-stone-500">
            ({equationNumber})
          </span>
        )}
      </div>

      {isSelected && onChangeLatex && (
        <div
          className="mt-2.5 pt-2.5 border-t border-stone-200 space-y-2 print:hidden"
          data-export-ignore="true"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex flex-wrap items-center gap-1">
            {LATEX_QUICK_PALETTE.map((item) => (
              <button
                key={item.title}
                type="button"
                title={`Insert ${item.title}`}
                onClick={() => onChangeLatex(`${latex || ''}${item.snippet}`)}
                className="px-1.5 py-0.5 text-[10px] font-mono bg-white border border-stone-200 hover:border-stone-400 hover:bg-stone-100 text-stone-700 rounded transition-colors whitespace-nowrap shrink-0"
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
            <input
              type="text"
              value={latex}
              onChange={(e) => onChangeLatex(e.target.value)}
              placeholder="LaTeX formula, e.g. f'_c = \frac{P}{A} \times 1.25"
              className="sm:col-span-7 px-2.5 py-1.5 text-[11px] font-mono bg-white border border-stone-300 rounded-md focus:outline-none focus:ring-1 focus:ring-stone-700 text-stone-900"
            />
            {onChangeLabel && (
              <input
                type="text"
                value={label || ''}
                onChange={(e) => onChangeLabel(e.target.value)}
                placeholder="Label (optional)"
                className="sm:col-span-3 px-2 py-1.5 text-[11px] bg-white border border-stone-300 rounded-md focus:outline-none focus:ring-1 focus:ring-stone-700 text-stone-800"
              />
            )}
            {onToggleNumbered && (
              <label className="sm:col-span-2 flex items-center gap-1.5 text-[10px] font-semibold text-stone-600 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={numbered}
                  onChange={(e) => onToggleNumbered(e.target.checked)}
                  className="rounded border-stone-300 text-stone-900 focus:ring-stone-700"
                />
                Numbered
              </label>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
