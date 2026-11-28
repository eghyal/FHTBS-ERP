import React, { useState } from 'react';
import {
  Check,
  CheckCircle2,
  MessageSquare,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  DocBlock,
  DocCommentThread,
  DocFootnote,
  DocHeaderFooterColumns,
  DocMarkupDisplayMode,
  DocPageSetup,
  DocTrackedChange,
} from '../../../../types/workspace';
import {
  DYNAMIC_HEADER_FOOTER_FIELDS,
  getNormalizedFooterColumns,
  getNormalizedHeaderColumns,
  getWordcraftTheme,
  resolveDynamicHeaderFooterText,
} from '../../../../services/wordcraftThemes';
import { computeWordDiff } from '../../../../services/workspaceDocumentUtils';

/* ============================================================================
 * 1. INLINE 3-COLUMN HEADER & FOOTER EDITOR
 * ==========================================================================*/
interface InlineHeaderFooterProps {
  zone: 'HEADER' | 'FOOTER';
  pageSetup: DocPageSetup;
  pageNumber: number;
  totalPages: number;
  docTitle: string;
  docCode: string;
  department?: string;
  version?: number;
  isEditing: boolean;
  onStartEdit: () => void;
  onCloseEdit: () => void;
  onUpdatePageSetup: (patch: Partial<DocPageSetup>) => void;
}

export const InlineHeaderFooterEditor: React.FC<InlineHeaderFooterProps> = ({
  zone,
  pageSetup,
  pageNumber,
  totalPages,
  docTitle,
  docCode,
  department,
  version,
  isEditing,
  onStartEdit,
  onCloseEdit,
  onUpdatePageSetup,
}) => {
  const [focusedCol, setFocusedCol] = useState<'left' | 'center' | 'right'>('left');
  const isFirstPageHidden = pageSetup.differentFirstPage && pageNumber === 1;

  const cols: DocHeaderFooterColumns =
    zone === 'HEADER' ? getNormalizedHeaderColumns(pageSetup) : getNormalizedFooterColumns(pageSetup);

  const ctx = {
    pageNumber,
    totalPages,
    docCode,
    docTitle,
    department,
    version,
  };

  const updateCol = (col: 'left' | 'center' | 'right', val: string) => {
    const nextCols: DocHeaderFooterColumns = { ...cols, [col]: val };
    if (zone === 'HEADER') {
      onUpdatePageSetup({
        headerColumns: nextCols,
        headerText: nextCols.left,
      });
    } else {
      onUpdatePageSetup({
        footerColumns: nextCols,
        footerText: nextCols.left,
      });
    }
  };

  const insertToken = (token: string) => {
    const current = cols[focusedCol] || '';
    const next = current ? `${current} ${token}` : token;
    updateCol(focusedCol, next);
  };

  if (isFirstPageHidden && !isEditing) {
    return (
      <div
        onClick={(e) => {
          e.stopPropagation();
          onStartEdit();
        }}
        className={`group px-2 py-1 text-[9px] text-transparent hover:text-stone-400 hover:bg-stone-50/70 rounded cursor-pointer transition-colors text-center select-none print:hidden ${
          zone === 'HEADER' ? 'mb-2' : 'mt-auto pt-2'
        }`}
      >
        {zone === 'HEADER' ? 'First-page header hidden (click to configure)' : 'First-page footer hidden (click to configure)'}
      </div>
    );
  }

  if (isEditing) {
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        data-export-ignore="true"
        className={`rounded-lg border border-stone-400 bg-stone-50 p-2.5 shadow-sm print:hidden ${
          zone === 'HEADER' ? 'mb-3' : 'mt-auto'
        }`}
      >
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-stone-800">
              {zone === 'HEADER' ? 'Running Header (3-Column)' : 'Running Footer (3-Column)'}
            </span>
            <label className="flex items-center gap-1 text-[10px] text-stone-600 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(pageSetup.differentFirstPage)}
                onChange={(e) => onUpdatePageSetup({ differentFirstPage: e.target.checked })}
                className="rounded border-stone-300 text-stone-900"
              />
              Different First Page
            </label>
          </div>
          <button
            type="button"
            onClick={onCloseEdit}
            className="px-2 py-0.5 text-[10px] font-semibold bg-stone-900 text-white rounded hover:bg-stone-800 whitespace-nowrap shrink-0"
          >
            Done
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2 mb-2">
          {(['left', 'center', 'right'] as const).map((col) => (
            <div key={col}>
              <label className="block text-[9px] font-semibold uppercase tracking-wider text-stone-500 mb-0.5">
                {col}
              </label>
              <input
                type="text"
                value={cols[col]}
                onFocus={() => setFocusedCol(col)}
                onChange={(e) => updateCol(col, e.target.value)}
                placeholder={col === 'right' && zone === 'FOOTER' ? 'Page {PAGE} of {NUMPAGES}' : `${col} text...`}
                className={`w-full px-2 py-1 text-[10px] bg-white border rounded focus:outline-none ${
                  focusedCol === col ? 'border-stone-800 ring-1 ring-stone-800/20' : 'border-stone-300'
                }`}
              />
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[9px] font-semibold text-stone-500 mr-1">Insert Field into {focusedCol}:</span>
          {DYNAMIC_HEADER_FOOTER_FIELDS.map((field) => (
            <button
              key={field.token}
              type="button"
              onClick={() => insertToken(field.token)}
              className="px-1.5 py-0.5 text-[9px] font-mono bg-white border border-stone-200 hover:border-stone-400 hover:bg-stone-100 text-stone-700 rounded whitespace-nowrap shrink-0"
            >
              {field.label}
            </button>
          ))}
        </div>
      </div>
    );
  }

  const leftResolved = resolveDynamicHeaderFooterText(cols.left, ctx);
  const centerResolved = resolveDynamicHeaderFooterText(cols.center, ctx);
  const rightResolved = resolveDynamicHeaderFooterText(cols.right, ctx);
  const isEmpty = !leftResolved && !centerResolved && !rightResolved;

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        onStartEdit();
      }}
      title={`Click to edit ${zone.toLowerCase()} (3-column + dynamic fields)`}
      className={`group grid grid-cols-3 items-center gap-2 text-[9px] text-stone-500 cursor-pointer rounded px-1.5 py-1 hover:bg-stone-100/70 transition-colors ${
        zone === 'HEADER'
          ? 'mb-3 pb-1.5 border-b border-stone-200/80'
          : 'mt-auto pt-1.5 border-t border-stone-200/80'
      }`}
    >
      <div className="text-left truncate">
        {leftResolved || (isEmpty ? <span className="opacity-0 group-hover:opacity-60 italic">Click to edit {zone.toLowerCase()}…</span> : '')}
      </div>
      <div className="text-center truncate font-medium">{centerResolved}</div>
      <div className="text-right truncate font-mono tabular-nums">{rightResolved}</div>
    </div>
  );
};

/* ============================================================================
 * 2. INLINE REDLINE DIFF ON CANVAS (TRACK CHANGES)
 * ==========================================================================*/
export const InlineRedlineDiffBanner: React.FC<{
  change: DocTrackedChange;
  mode: DocMarkupDisplayMode;
  onAccept: (id: string) => void;
  onReject: (id: string) => void;
}> = ({ change, mode, onAccept, onReject }) => {
  if (mode === 'NONE' || change.status !== 'PENDING') return null;

  if (mode === 'SIMPLE') {
    return (
      <div
        data-export-ignore="true"
        onClick={(e) => e.stopPropagation()}
        className="mt-1 flex items-center justify-between gap-2 px-2 py-0.5 rounded bg-amber-50/90 border border-amber-200 text-[10px] text-amber-900 print:hidden"
      >
        <span className="truncate font-medium">
          Revision by <strong>{change.authorUsername}</strong> ({change.type})
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onAccept(change.id)}
            className="px-1.5 py-0.5 rounded bg-emerald-600 text-white hover:bg-emerald-700 font-semibold text-[9px] whitespace-nowrap"
          >
            Accept
          </button>
          <button
            type="button"
            onClick={() => onReject(change.id)}
            className="px-1.5 py-0.5 rounded bg-rose-600 text-white hover:bg-rose-700 font-semibold text-[9px] whitespace-nowrap"
          >
            Reject
          </button>
        </div>
      </div>
    );
  }

  const diffTokens = computeWordDiff(change.beforeSummary || '', change.afterSummary || '');

  return (
    <div
      data-export-ignore="true"
      onClick={(e) => e.stopPropagation()}
      className="mt-1.5 rounded-md border border-amber-300/90 bg-amber-50/70 px-2.5 py-1.5 text-[11px] print:hidden"
    >
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="text-[9px] font-bold uppercase tracking-wider text-amber-800">
          Tracked {change.type} • {change.authorUsername}
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onAccept(change.id)}
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-700 text-white hover:bg-emerald-800 text-[9px] font-semibold whitespace-nowrap"
          >
            <Check size={10} /> Accept
          </button>
          <button
            type="button"
            onClick={() => onReject(change.id)}
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-700 text-white hover:bg-rose-800 text-[9px] font-semibold whitespace-nowrap"
          >
            <X size={10} /> Reject
          </button>
        </div>
      </div>
      <div className="leading-relaxed text-stone-800 break-words">
        {diffTokens.map((tok, i) => {
          if (tok.kind === 'removed') {
            return (
              <del key={i} className="bg-rose-100 text-rose-800 line-through px-0.5 rounded-sm mr-0.5">
                {tok.text}
              </del>
            );
          }
          if (tok.kind === 'added') {
            return (
              <ins key={i} className="bg-emerald-100 text-emerald-900 underline decoration-emerald-600 px-0.5 rounded-sm mr-0.5">
                {tok.text}
              </ins>
            );
          }
          return <span key={i}>{tok.text}</span>;
        })}
      </div>
    </div>
  );
};

/* ============================================================================
 * 3. RIGHT-MARGIN COMMENT BALLOONS (PER PAGE)
 * ==========================================================================*/
interface MarginCommentBalloonsProps {
  pageBlocks: DocBlock[];
  comments: DocCommentThread[];
  selectedBlockId: string | null;
  onSelectBlock: (blockId: string) => void;
  onReplyComment: (commentId: string, content: string) => void;
  onToggleResolveComment: (commentId: string) => void;
  onDeleteComment: (commentId: string) => void;
}

export const MarginCommentBalloons: React.FC<MarginCommentBalloonsProps> = ({
  pageBlocks,
  comments,
  selectedBlockId,
  onSelectBlock,
  onReplyComment,
  onToggleResolveComment,
  onDeleteComment,
}) => {
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const blockIds = new Set(pageBlocks.map((b) => b.id));
  const pageComments = comments.filter((c) => blockIds.has(c.blockId));

  if (pageComments.length === 0) return null;

  return (
    <div
      data-export-ignore="true"
      className="w-[230px] shrink-0 hidden xl:flex flex-col gap-2.5 pt-8 print:hidden"
    >
      <div className="text-[10px] font-bold uppercase tracking-wider text-stone-500 flex items-center gap-1.5 px-1">
        <MessageSquare size={11} />
        Margin Comments ({pageComments.length})
      </div>
      {pageComments.map((c) => {
        const isActive = c.blockId === selectedBlockId;
        const draft = replyDrafts[c.id] || '';
        return (
          <div
            key={c.id}
            onClick={() => onSelectBlock(c.blockId)}
            className={`rounded-lg border bg-white p-2.5 shadow-sm transition-all cursor-pointer ${
              c.resolved
                ? 'border-stone-200 opacity-65'
                : isActive
                ? 'border-stone-800 ring-1 ring-stone-800/15'
                : 'border-stone-200 hover:border-stone-400'
            }`}
          >
            <div className="flex items-start justify-between gap-1.5 mb-1">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-stone-900 truncate">{c.authorUsername}</div>
                <div className="text-[9px] text-stone-400 font-mono">
                  {new Date(c.createdAt).toLocaleDateString()}
                </div>
              </div>
              <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  title={c.resolved ? 'Reopen thread' : 'Resolve thread'}
                  onClick={() => onToggleResolveComment(c.id)}
                  className={`p-1 rounded hover:bg-stone-100 ${
                    c.resolved ? 'text-emerald-700' : 'text-stone-500'
                  }`}
                >
                  <CheckCircle2 size={12} />
                </button>
                <button
                  type="button"
                  title="Delete comment"
                  onClick={() => onDeleteComment(c.id)}
                  className="p-1 rounded text-stone-400 hover:text-rose-600 hover:bg-rose-50"
                >
                  <Trash2 size={11} />
                </button>
              </div>
            </div>
            <p className={`text-[11px] text-stone-700 leading-snug ${c.resolved ? 'line-through' : ''}`}>
              {c.text}
            </p>

            {(c.replies || []).length > 0 && (
              <div className="mt-2 pt-1.5 border-t border-stone-100 space-y-1.5">
                {c.replies.map((rep) => (
                  <div key={rep.id} className="text-[10px] bg-stone-50 rounded px-2 py-1">
                    <span className="font-semibold text-stone-800">{rep.authorUsername}: </span>
                    <span className="text-stone-600">{rep.text}</span>
                  </div>
                ))}
              </div>
            )}

            {!c.resolved && (
              <div
                className="mt-2 flex items-center gap-1"
                onClick={(e) => e.stopPropagation()}
              >
                <input
                  type="text"
                  value={draft}
                  onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [c.id]: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && draft.trim()) {
                      onReplyComment(c.id, draft.trim());
                      setReplyDrafts((prev) => ({ ...prev, [c.id]: '' }));
                    }
                  }}
                  placeholder="Reply…"
                  className="flex-1 min-w-0 px-2 py-1 text-[10px] border border-stone-200 rounded focus:outline-none focus:border-stone-500"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!draft.trim()) return;
                    onReplyComment(c.id, draft.trim());
                    setReplyDrafts((prev) => ({ ...prev, [c.id]: '' }));
                  }}
                  className="p-1 rounded bg-stone-900 text-white hover:bg-stone-800 shrink-0"
                  title="Send reply"
                >
                  <Send size={10} />
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

/* ============================================================================
 * 4. PAGE-BOTTOM FOOTNOTES & FINAL-PAGE ENDNOTES
 * ==========================================================================*/
export const PageFootnotesArea: React.FC<{
  footnotes: DocFootnote[];
  onSelectBlock: (blockId: string) => void;
  onUpdateFootnote: (id: string, text: string) => void;
  onDeleteFootnote: (id: string) => void;
}> = ({ footnotes, onSelectBlock, onUpdateFootnote, onDeleteFootnote }) => {
  if (footnotes.length === 0) return null;
  return (
    <div className="mt-4 pt-2 border-t border-stone-300 space-y-1">
      <div className="w-24 h-px bg-stone-700 mb-1.5" />
      {footnotes.map((fn) => (
        <div key={fn.id} className="group flex items-start gap-1.5 text-[9.5px] text-stone-600 leading-snug">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelectBlock(fn.referenceBlockId);
            }}
            className="font-mono font-bold text-stone-800 hover:underline shrink-0"
            title="Jump to referenced block"
          >
            [{fn.number}]
          </button>
          <input
            type="text"
            value={fn.text}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => onUpdateFootnote(fn.id, e.target.value)}
            className="flex-1 min-w-0 bg-transparent border-b border-transparent focus:border-stone-300 focus:outline-none text-stone-700"
          />
          <button
            type="button"
            data-export-ignore="true"
            onClick={(e) => {
              e.stopPropagation();
              onDeleteFootnote(fn.id);
            }}
            className="opacity-0 group-hover:opacity-100 text-stone-400 hover:text-rose-600 print:hidden"
            title="Delete footnote"
          >
            <Trash2 size={10} />
          </button>
        </div>
      ))}
    </div>
  );
};

export const DocumentEndnotesSection: React.FC<{
  endnotes: DocFootnote[];
  onSelectBlock: (blockId: string) => void;
  onUpdateEndnote: (id: string, text: string) => void;
  onDeleteEndnote: (id: string) => void;
}> = ({ endnotes, onSelectBlock, onUpdateEndnote, onDeleteEndnote }) => {
  if (endnotes.length === 0) return null;
  return (
    <div className="mt-6 pt-3 border-t-2 border-stone-300 space-y-1.5">
      <div className="text-[10px] font-bold uppercase tracking-wider text-stone-700">
        Endnotes &amp; Citations
      </div>
      {endnotes.map((en) => (
        <div key={en.id} className="group flex items-start gap-2 text-[10px] text-stone-600 leading-snug">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelectBlock(en.referenceBlockId);
            }}
            className="font-mono font-bold text-stone-800 hover:underline shrink-0"
            title="Jump to referenced block"
          >
            [e{en.number}]
          </button>
          <input
            type="text"
            value={en.text}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => onUpdateEndnote(en.id, e.target.value)}
            className="flex-1 min-w-0 bg-transparent border-b border-transparent focus:border-stone-300 focus:outline-none text-stone-700"
          />
          <button
            type="button"
            data-export-ignore="true"
            onClick={(e) => {
              e.stopPropagation();
              onDeleteEndnote(en.id);
            }}
            className="opacity-0 group-hover:opacity-100 text-stone-400 hover:text-rose-600 print:hidden"
            title="Delete endnote"
          >
            <Trash2 size={10} />
          </button>
        </div>
      ))}
    </div>
  );
};

/* ============================================================================
 * 5. STYLE INSPECTOR PANEL CARD
 * ==========================================================================*/
export const StyleInspectorCard: React.FC<{
  selectedBlock: DocBlock | null;
  pageSetup: DocPageSetup;
  onResetBlockStyle: () => void;
  onClose?: () => void;
}> = ({ selectedBlock, pageSetup, onResetBlockStyle, onClose }) => {
  const theme = getWordcraftTheme(pageSetup.themeId);
  return (
    <div className="rounded-lg border border-stone-200 bg-white p-3 space-y-2.5 text-[11px]">
      <div className="flex items-center justify-between gap-2 border-b border-stone-100 pb-2">
        <span className="font-bold text-stone-900 uppercase tracking-wider text-[10px]">
          Style Inspector
        </span>
        <div className="flex items-center gap-1">
          {selectedBlock && (
            <button
              type="button"
              onClick={onResetBlockStyle}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold text-stone-600 hover:text-stone-900 hover:bg-stone-100 rounded"
              title="Reset block formatting to Normal"
            >
              <RotateCcw size={10} /> Reset
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-0.5 text-stone-400 hover:text-stone-700 rounded"
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      <div className="space-y-1.5 font-mono text-[10px]">
        <div className="flex justify-between gap-2">
          <span className="text-stone-500">Theme</span>
          <span className="font-semibold text-stone-800">{theme.name}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-stone-500">Columns</span>
          <span className="font-semibold text-stone-800">
            {pageSetup.columnsCount || 1} col ({pageSetup.columnGapMm ?? 8}mm gap)
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-stone-500">Margins (T/R/B/L)</span>
          <span className="font-semibold text-stone-800 tabular-nums">
            {pageSetup.marginTopMm}/{pageSetup.marginRightMm}/{pageSetup.marginBottomMm}/{pageSetup.marginLeftMm}mm
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-stone-500">Tab Stops</span>
          <span className="font-semibold text-stone-800 truncate">
            {(pageSetup.tabStopsMm || []).map((t) => `${t}mm`).join(', ') || 'None'}
          </span>
        </div>
      </div>

      {selectedBlock ? (
        <div className="pt-2 border-t border-stone-100 space-y-1.5 font-mono text-[10px]">
          <div className="flex justify-between gap-2">
            <span className="text-stone-500">Block Type</span>
            <span className="font-semibold text-stone-800">{selectedBlock.type}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-stone-500">Style Preset</span>
            <span className="font-semibold text-stone-800">{selectedBlock.stylePreset || 'NORMAL'}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-stone-500">Typography</span>
            <span className="font-semibold text-stone-800">
              {selectedBlock.fontFamily || theme.bodyFont} / {selectedBlock.fontSize || 11}pt
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-stone-500">Indent / 1st Line</span>
            <span className="font-semibold text-stone-800 tabular-nums">
              {selectedBlock.indentLeftMm || 0}mm / {selectedBlock.firstLineIndentMm || 0}mm
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-stone-500">Line Height</span>
            <span className="font-semibold text-stone-800 tabular-nums">
              {selectedBlock.lineHeight || 1.5}
            </span>
          </div>
        </div>
      ) : (
        <div className="pt-2 border-t border-stone-100 text-[10px] text-stone-400 italic">
          Select a block on the canvas to inspect its paragraph &amp; character styles.
        </div>
      )}
    </div>
  );
};
