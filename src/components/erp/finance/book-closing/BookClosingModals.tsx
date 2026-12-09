import React from "react";
import { Upload, Paperclip, Send } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Select } from "@/components/ui/Select";
import { formatIDR, cn } from "@/utils/format";
import type { ClosingItem, ClosingWorkspaceState } from "./types";

interface BookClosingModalsProps {
  periodKey: string;
  ws: ClosingWorkspaceState | null;
  isVerifierAuthorized: boolean;
  // Submit item modal
  editingItem: ClosingItem | null;
  onCloseEdit: () => void;
  formValues: Record<string, any>;
  setFormValues: React.Dispatch<React.SetStateAction<Record<string, any>>>;
  attachments: string[];
  setAttachments: React.Dispatch<React.SetStateAction<string[]>>;
  isUploadingFile: boolean;
  isSubmittingItem: boolean;
  closingActionPin: string;
  setClosingActionPin: (val: string) => void;
  onFileUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onSubmitRequiredItem: (e: React.FormEvent) => void;
  // Reject item modal
  rejectingItem: ClosingItem | null;
  onCloseReject: () => void;
  rejectReason: string;
  setRejectReason: (val: string) => void;
  verifyingId: string | null;
  onConfirmRejectItem: (e: React.FormEvent) => void;
  // Add custom item modal
  showAddCustomModal: boolean;
  onCloseAddCustom: () => void;
  customTitle: string;
  setCustomTitle: (val: string) => void;
  customDesc: string;
  setCustomDesc: (val: string) => void;
  customRole: string;
  setCustomRole: (val: string) => void;
  customType: "UPLOAD_AND_FORM" | "FORM_ONLY";
  setCustomType: (val: "UPLOAD_AND_FORM" | "FORM_ONLY") => void;
  customDueDay: string;
  setCustomDueDay: (val: string) => void;
  isCreatingCustom: boolean;
  onAddCustomItem: (e: React.FormEvent) => void;
}

export const BookClosingModals = React.memo(function BookClosingModals({
  periodKey,
  ws,
  isVerifierAuthorized,
  editingItem,
  onCloseEdit,
  formValues,
  setFormValues,
  attachments,
  setAttachments,
  isUploadingFile,
  isSubmittingItem,
  closingActionPin,
  setClosingActionPin,
  onFileUpload,
  onSubmitRequiredItem,
  rejectingItem,
  onCloseReject,
  rejectReason,
  setRejectReason,
  verifyingId,
  onConfirmRejectItem,
  showAddCustomModal,
  onCloseAddCustom,
  customTitle,
  setCustomTitle,
  customDesc,
  setCustomDesc,
  customRole,
  setCustomRole,
  customType,
  setCustomType,
  customDueDay,
  setCustomDueDay,
  isCreatingCustom,
  onAddCustomItem,
}: BookClosingModalsProps) {
  return (
    <>
      {/* MODAL: SUBMIT CLOSING ITEM */}
      <Modal
        isOpen={!!editingItem}
        onClose={onCloseEdit}
        title={editingItem ? `Submit Item: ${editingItem.title}` : "Submit Item"}
        maxWidth="2xl"
        footer={
          editingItem ? (
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onCloseEdit}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                form="submit-closing-item-form"
                size="sm"
                isLoading={isSubmittingItem}
                disabled={isUploadingFile}
                leftIcon={<Send className="w-3.5 h-3.5" />}
              >
                Submit for Review
              </Button>
            </div>
          ) : undefined
        }
      >
        {editingItem && (
          <form
            id="submit-closing-item-form"
            onSubmit={onSubmitRequiredItem}
            className="space-y-4 text-left"
          >
            <p className="text-xs text-stone-600">{editingItem.description}</p>

            {editingItem.item_code === "REQ_BANK_RECONCILIATION" && ws && (
              <div className="p-3.5 bg-stone-50/80 border border-stone-200/80 rounded-xl text-xs space-y-1.5">
                <div className="flex justify-between gap-2">
                  <span className="text-stone-500">GL Cash &amp; Bank (1101):</span>
                  <span className="font-mono font-bold text-stone-900 tabular-nums">
                    {formatIDR(ws.financial_preview.tax_bank_summary.gl_cash_bank_1101)}
                  </span>
                </div>
                {formValues.bank_statement_balance !== "" &&
                  !isNaN(Number(formValues.bank_statement_balance)) && (
                    <div className="flex justify-between gap-2 border-t border-stone-200/80 pt-1.5">
                      <span className="text-stone-500">Variance (Statement vs GL):</span>
                      <span
                        className={cn(
                          "font-mono font-bold tabular-nums",
                          Math.abs(
                            Number(formValues.bank_statement_balance) -
                              ws.financial_preview.tax_bank_summary.gl_cash_bank_1101,
                          ) < 1
                            ? "text-emerald-700"
                            : "text-amber-700",
                        )}
                      >
                        {formatIDR(
                          Number(formValues.bank_statement_balance) -
                            ws.financial_preview.tax_bank_summary.gl_cash_bank_1101,
                        )}
                      </span>
                    </div>
                  )}
              </div>
            )}

            {editingItem.item_code === "REQ_PETTY_CASH_OPNAME" && ws && (
              <div className="p-3.5 bg-stone-50/80 border border-stone-200/80 rounded-xl text-xs space-y-2">
                <div className="flex justify-between gap-2">
                  <span className="text-stone-500">GL Petty Cash (1109):</span>
                  <span className="font-mono font-bold text-stone-900 tabular-nums">
                    {formatIDR(
                      ws.financial_preview.tax_bank_summary.gl_petty_cash_1109 ??
                        ws.financial_preview.balance_sheet.petty_cash_1109 ??
                        0,
                    )}
                  </span>
                </div>
                {formValues.physical_cash_count !== "" &&
                  !isNaN(Number(formValues.physical_cash_count)) &&
                  (() => {
                    const gl1109 =
                      ws.financial_preview.tax_bank_summary.gl_petty_cash_1109 ??
                      ws.financial_preview.balance_sheet.petty_cash_1109 ??
                      0;
                    const diff = Number(formValues.physical_cash_count) - gl1109;
                    return (
                      <div className="flex justify-between gap-2 border-t border-stone-200/80 pt-1.5">
                        <span className="text-stone-500">Variance (Physical - GL 1109):</span>
                        <span
                          className={cn(
                            "font-mono font-bold tabular-nums",
                            Math.abs(diff) < 1 ? "text-emerald-700" : "text-amber-700",
                          )}
                        >
                          {diff > 0 ? "+" : ""}
                          {formatIDR(diff)}
                        </span>
                      </div>
                    );
                  })()}
                {formValues.journal_entry_number && (
                  <div className="text-[11px] font-mono text-emerald-700 font-semibold border-t border-stone-200/80 pt-1.5">
                    Adjustment Posted: {formValues.journal_entry_number}
                  </div>
                )}
                {isVerifierAuthorized && !formValues.journal_entry_number && (
                  <div className="pt-2 border-t border-stone-200/80 space-y-2">
                    <label className="flex items-start gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(formValues.post_to_gl)}
                        onChange={(e) =>
                          setFormValues((prev) => ({
                            ...prev,
                            post_to_gl: e.target.checked,
                          }))
                        }
                        className="mt-0.5 rounded border-stone-300 text-stone-900 focus:ring-stone-500"
                      />
                      <span className="font-semibold text-stone-800">
                        Auto-post Petty Cash variance (1109 vs 6105/6102) to General Ledger
                      </span>
                    </label>
                    {formValues.post_to_gl && (
                      <Input
                        label="Daily Authorization PIN *"
                        type="password"
                        required
                        maxLength={6}
                        value={closingActionPin}
                        onChange={(e) => setClosingActionPin(e.target.value.toUpperCase())}
                        placeholder="Enter 6-digit PIN"
                        className="font-mono"
                      />
                    )}
                  </div>
                )}
              </div>
            )}

            {editingItem.item_code === "REQ_ACCRUAL_DEPRECIATION" && ws && (
              <div className="p-3.5 bg-stone-50/80 border border-stone-200/80 rounded-xl text-xs space-y-2">
                <div className="flex justify-between gap-2">
                  <span className="text-stone-500">Current Accrued Expenses Balance (2107):</span>
                  <span className="font-mono font-bold text-stone-900 tabular-nums">
                    {formatIDR(
                      ws.financial_preview.balance_sheet.accrued_expenses_2107 ??
                        ws.financial_preview.tax_bank_summary.accrued_expenses_2107 ??
                        0,
                    )}
                  </span>
                </div>
                {formValues.journal_entry_number && (
                  <div className="text-[11px] font-mono text-emerald-700 font-semibold border-t border-stone-200/80 pt-1.5">
                    Accrual Journal Posted: {formValues.journal_entry_number}
                  </div>
                )}
                {isVerifierAuthorized && !formValues.journal_entry_number && (
                  <div className="pt-2 border-t border-stone-200/80 space-y-2.5">
                    <Select
                      label="Target Accrual Expense Account (Dr 610x / Cr 2107)"
                      value={formValues.accrual_coa_code || "6104"}
                      onChange={(e) =>
                        setFormValues((prev) => ({
                          ...prev,
                          accrual_coa_code: e.target.value,
                        }))
                      }
                    >
                      <option value="6104">
                        6104 · Utilities (Electricity, Water &amp; Internet)
                      </option>
                      <option value="6106">
                        6106 · Machinery Maintenance, Tooling &amp; Depreciation
                      </option>
                      <option value="6102">6102 · General Operational &amp; GA Expense</option>
                      <option value="6103">6103 · Logistics &amp; Transportation Expense</option>
                      <option value="6105">6105 · Contingency Operational Expense</option>
                      <option value="6107">
                        6107 · Research &amp; Development (R&amp;D) Expense
                      </option>
                    </Select>
                    <label className="flex items-start gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(formValues.post_to_gl)}
                        onChange={(e) =>
                          setFormValues((prev) => ({
                            ...prev,
                            post_to_gl: e.target.checked,
                          }))
                        }
                        className="mt-0.5 rounded border-stone-300 text-stone-900 focus:ring-stone-500"
                      />
                      <span className="font-semibold text-stone-800">
                        Post Month-End Accrual Journal (Dr 610x / Cr 2107) to General Ledger
                      </span>
                    </label>
                    {formValues.post_to_gl && (
                      <Input
                        label="Daily Authorization PIN *"
                        type="password"
                        required
                        maxLength={6}
                        value={closingActionPin}
                        onChange={(e) => setClosingActionPin(e.target.value.toUpperCase())}
                        placeholder="Enter 6-digit PIN"
                        className="font-mono"
                      />
                    )}
                  </div>
                )}
              </div>
            )}

            {(editingItem.form_schema || []).map((field) => {
              if (field.type === "boolean") {
                return (
                  <label
                    key={field.key}
                    className="flex items-start gap-2.5 p-3 bg-stone-50/80 border border-stone-200/80 rounded-xl cursor-pointer text-xs"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(formValues[field.key])}
                      onChange={(e) =>
                        setFormValues((prev) => ({
                          ...prev,
                          [field.key]: e.target.checked,
                        }))
                      }
                      className="mt-0.5 rounded border-stone-300 text-stone-900 focus:ring-stone-500"
                    />
                    <span className="font-medium text-stone-800">
                      {field.label} {field.required && <span className="text-rose-600">*</span>}
                    </span>
                  </label>
                );
              }
              if (field.type === "textarea") {
                return (
                  <Textarea
                    key={field.key}
                    label={`${field.label}${field.required ? " *" : ""}`}
                    rows={3}
                    required={field.required}
                    value={formValues[field.key] ?? ""}
                    onChange={(e) =>
                      setFormValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                    placeholder={field.placeholder || ""}
                  />
                );
              }
              return (
                <Input
                  key={field.key}
                  label={`${field.label}${field.required ? " *" : ""}`}
                  type={field.type === "currency" || field.type === "number" ? "number" : "text"}
                  step={field.type === "currency" || field.type === "number" ? "any" : undefined}
                  required={field.required}
                  value={formValues[field.key] ?? ""}
                  onChange={(e) =>
                    setFormValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                  }
                  placeholder={field.placeholder || ""}
                  className={
                    field.type === "currency" || field.type === "number" ? "font-mono" : undefined
                  }
                />
              );
            })}

            {editingItem.requirement_type === "UPLOAD_AND_FORM" && (
              <div className="space-y-2.5 pt-2.5 border-t border-stone-100">
                <label className="text-[10px] font-bold uppercase tracking-wider text-stone-600 block">
                  Supporting Evidence (Min. 1 File) *
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-2 px-3.5 py-2 bg-stone-100 hover:bg-stone-200/80 border border-stone-200/80 rounded-xl text-xs font-bold text-stone-800 cursor-pointer transition-colors">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{isUploadingFile ? "Uploading..." : "Select File (PDF / Image)"}</span>
                    <input
                      type="file"
                      multiple
                      accept="image/*,.pdf,.csv,.xlsx,.xls"
                      disabled={isUploadingFile}
                      onChange={onFileUpload}
                      className="hidden"
                    />
                  </label>
                </div>

                {attachments.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    {attachments.map((url, idx) => (
                      <div
                        key={`${url}-${idx}`}
                        className="flex items-center justify-between px-3 py-2 bg-stone-50/80 border border-stone-200/80 rounded-xl text-xs"
                      >
                        <a
                          href={url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 text-stone-800 hover:underline truncate max-w-sm font-medium"
                        >
                          <Paperclip className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">Attachment #{idx + 1}</span>
                        </a>
                        <button
                          type="button"
                          onClick={() =>
                            setAttachments((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-rose-600 hover:text-rose-800 text-[11px] font-bold cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </form>
        )}
      </Modal>

      {/* MODAL: REQUEST REVISION */}
      <Modal
        isOpen={!!rejectingItem}
        onClose={onCloseReject}
        title={`Request Revision: ${rejectingItem?.title || ""}`}
        maxWidth="xl"
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={onCloseReject}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="reject-closing-item-form"
              size="sm"
              variant="danger"
              isLoading={verifyingId === rejectingItem?.id}
            >
              Return Item
            </Button>
          </div>
        }
      >
        <form id="reject-closing-item-form" onSubmit={onConfirmRejectItem} className="space-y-4">
          <Textarea
            label="Revision Note *"
            rows={3}
            required
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Specify missing documents or amount discrepancy..."
          />
        </form>
      </Modal>

      {/* MODAL: ADD CLOSING ITEM */}
      <Modal
        isOpen={showAddCustomModal}
        onClose={onCloseAddCustom}
        title={`Add Closing Item (${periodKey})`}
        maxWidth="3xl"
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={onCloseAddCustom}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="add-closing-item-form"
              size="sm"
              isLoading={isCreatingCustom}
            >
              Save Item
            </Button>
          </div>
        }
      >
        <form id="add-closing-item-form" onSubmit={onAddCustomItem} className="space-y-4">
          <Input
            label="Item Title *"
            required
            value={customTitle}
            onChange={(e) => setCustomTitle(e.target.value)}
            placeholder="e.g., Petty Cash Count Sign-Off"
          />
          <Textarea
            label="Description"
            rows={2}
            value={customDesc}
            onChange={(e) => setCustomDesc(e.target.value)}
            placeholder="Concise requirement details..."
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Select
              label="Assigned Role"
              value={customRole}
              onChange={(e: any) => setCustomRole(e.target.value)}
            >
              <option value="FINANCE">FINANCE</option>
              <option value="HR">HR</option>
              <option value="WAREHOUSE">WAREHOUSE</option>
            </Select>
            <Select
              label="Type"
              value={customType}
              onChange={(e: any) => setCustomType(e.target.value)}
            >
              <option value="UPLOAD_AND_FORM">Upload &amp; Form</option>
              <option value="FORM_ONLY">Form Only</option>
            </Select>
            <Input
              label="Due Day (15–24)"
              type="number"
              min={15}
              max={24}
              value={customDueDay}
              onChange={(e) => setCustomDueDay(e.target.value)}
              className="font-mono"
            />
          </div>
        </form>
      </Modal>
    </>
  );
});
