import React from "react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/Table";
import { Printer } from "lucide-react";
import { formatRupiah } from "@/utils/format";
import { printPrqSummaryReport } from "@/utils/hrDocuments";

interface PrqViewModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedPrqView: any;
  handleOpenCancelPrqModal: (prq: any) => void;
  handleOpenDeletePrqModal: (prq: any) => void;
}

export const PrqViewModal: React.FC<PrqViewModalProps> = ({
  isOpen,
  onClose,
  selectedPrqView,
  handleOpenCancelPrqModal,
  handleOpenDeletePrqModal,
}) => {
  if (!selectedPrqView) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="HR Payroll Requisition Document Details (PRq)"
      description="Detailed sheet of HR cost requisition submitted to the Finance Division."
      maxWidth="5xl"
      uiTheme="hris"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3 w-full">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => printPrqSummaryReport(selectedPrqView)}
              leftIcon={<Printer className="w-3.5 h-3.5" />}
            >
              Print / Export PRq PDF
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(selectedPrqView.status === "DRAFT" ||
              selectedPrqView.status === "SUBMITTED") && (
              <Button
                type="button"
                variant="danger_soft"
                size="sm"
                onClick={() => handleOpenCancelPrqModal(selectedPrqView)}
              >
                Cancel PRq
              </Button>
            )}

            {(selectedPrqView.status === "DRAFT" ||
              selectedPrqView.status === "CANCELLED" ||
              selectedPrqView.status === "REJECTED") && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => handleOpenDeletePrqModal(selectedPrqView)}
              >
                Delete Draft
              </Button>
            )}

            <Button type="button" variant="primary" size="sm" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-6 text-left">
        <div className="bg-stone-50 p-6 rounded-[2rem] border border-stone-200 flex flex-col md:flex-row justify-between gap-4">
          <div>
            <span className="text-[10px] font-black uppercase tracking-widest text-stone-400">
              Requisition Number
            </span>
            <p className="text-xl font-mono font-black text-stone-900 mt-0.5">
              {selectedPrqView.requisition_no}
            </p>
            <span className="text-xs font-bold text-stone-500 block mt-1">
              Submitted By: @{selectedPrqView.prepared_by}
            </span>
          </div>

          <div className="md:text-right">
            <span className="text-[10px] font-black uppercase tracking-widest text-stone-400">
              Total Disbursement Amount
            </span>
            <p className="text-2xl font-mono font-black text-stone-900 mt-0.5">
              {formatRupiah(selectedPrqView.total_net_pay)}
            </p>
            <div className="mt-2">
              {selectedPrqView.status === "DRAFT" && (
                <Badge variant="warning">Status: DRAFT</Badge>
              )}
              {selectedPrqView.status === "SUBMITTED" && (
                <Badge variant="info">Status: AWAITING FINANCE APPROVAL</Badge>
              )}
              {selectedPrqView.status === "CONVERTED" && (
                <Badge variant="success">Status: APPROVED & DISBURSED BY FINANCE</Badge>
              )}
              {selectedPrqView.status === "REJECTED" && (
                <Badge variant="danger">Status: REJECTED BY FINANCE</Badge>
              )}
            </div>
          </div>
        </div>

        {selectedPrqView.rejection_reason && (
          <div className="bg-rose-50 border border-rose-200 text-rose-900 p-4 rounded-2xl text-xs font-bold">
            <span className="font-black block uppercase text-[10px] text-rose-600 mb-1">
              Finance Rejection Reason:
            </span>
            {selectedPrqView.rejection_reason}
          </div>
        )}

        <div className="space-y-2">
          <h4 className="text-xs font-black uppercase tracking-wider text-stone-600">
            Per-Employee Breakdown ({selectedPrqView.details?.length || 0}{" "}
            Staff)
          </h4>
          <Table className="min-w-[600px]" wrapperClassName="rounded-2xl">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4">Employee</TableHead>
                <TableHead className="text-right">Basic Salary</TableHead>
                <TableHead className="text-right">
                  Overtime/Travel/Reimburse
                </TableHead>
                <TableHead className="text-right">Deductions</TableHead>
                <TableHead className="pr-4 text-right">Net Salary</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(selectedPrqView.details || []).map((det: any) => (
                <TableRow key={det.id || det.employee_username}>
                  <TableCell className="pl-4">
                    <div className="font-extrabold text-stone-900">
                      {det.employee_name || det.employee_username}
                    </div>
                    <div className="text-[10px] text-stone-400">
                      @{det.employee_username}
                    </div>
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums">
                    {formatRupiah(det.basic_salary)}
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums text-emerald-600">
                    +
                    {formatRupiah(
                      Number(det.overtime_pay || 0) +
                        Number(det.travel_allowance || 0) +
                        Number(det.reimbursement_amount || 0)
                    )}
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums text-rose-600">
                    -{formatRupiah(det.total_deductions)}
                  </TableCell>
                  <TableCell className="pr-4 text-right font-mono tabular-nums font-black text-stone-900">
                    {formatRupiah(det.net_pay)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        {selectedPrqView.notes && (
          <div className="bg-stone-50 p-4 rounded-2xl border border-stone-200 text-xs font-bold text-stone-700">
            <span className="text-[10px] font-black uppercase tracking-widest text-stone-400 block mb-1">
              HR Notes:
            </span>
            {selectedPrqView.notes}
          </div>
        )}

      </div>
    </Modal>
  );
};
