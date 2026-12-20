import React from "react";
import { Trash2, ShieldCheck, Package, CheckCircle2, Workflow } from "lucide-react";
import { cn } from "@/utils/format";
import { Button } from "@/shared/ui/Button";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/shared/ui/Table";
import {
  type BoPStepRow,
  resolveBopProductRole,
  parseLegacyQcCriteriaToParameters,
} from "@/features/production/components/bopTypes";

interface BopMatrixViewProps {
  steps: BoPStepRow[];
  stations: any[];
  isEngineering: boolean;
  handleUpdateStep: (id: string, field: keyof BoPStepRow, value: any) => void;
  handleDeleteStep: (id: string) => void;
}

export const BopMatrixView: React.FC<BopMatrixViewProps> = React.memo(({
  steps,
  stations,
  isEngineering,
  handleUpdateStep,
  handleDeleteStep,
}) => {
  return (
    <Table className="min-w-[920px]">
      <TableHeader>
        <TableRow hoverable={false}>
          <TableHead className="w-16 text-center">Seq</TableHead>
          <TableHead>Node / Operation Name</TableHead>
          <TableHead className="min-w-[200px]">Assigned Workstation</TableHead>
          <TableHead className="text-center">Flow Mode</TableHead>
          <TableHead>Node Type &amp; Role</TableHead>
          <TableHead>Predecessors (Inputs)</TableHead>
          <TableHead className="min-w-[240px]">QC Checkpoints</TableHead>
          <TableHead className="text-center">Action</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {steps.map((step, idx) => {
          const preds = steps.filter((s) => (step.predecessor_ids || []).includes(s.id));
          const isParallel = preds.length === 0;
          const isProcess = (step.node_type || "PROCESS") === "PROCESS";
          const productRole = !isProcess
            ? resolveBopProductRole(step.id, steps) || "MATERIAL_INPUT"
            : null;
          const qcParams = !isProcess
            ? Array.isArray(step.qc_parameters) && step.qc_parameters.length > 0
              ? step.qc_parameters
              : step.qc_criteria
              ? parseLegacyQcCriteriaToParameters(step.qc_criteria)
              : []
            : [];

          return (
            <TableRow key={step.id}>
              <TableCell className="text-center font-mono font-black text-stone-800">
                {String(step.step_sequence || idx + 1).padStart(2, "0")}
              </TableCell>

              <TableCell>
                <input
                  type="text"
                  value={step.process_name}
                  disabled={!isEngineering}
                  onChange={(e) => handleUpdateStep(step.id, "process_name", e.target.value)}
                  className={cn(
                    "w-full border rounded-xl px-2.5 py-1.5 text-xs font-bold text-stone-900 focus:bg-white",
                    !isEngineering
                      ? "bg-stone-100 border-stone-200 cursor-default"
                      : "bg-stone-50 border-stone-200"
                  )}
                  placeholder="Process / Product Name..."
                />
              </TableCell>

              <TableCell>
                {isProcess ? (
                  <select
                    value={step.station_id || ""}
                    disabled={!isEngineering}
                    onChange={(e) => handleUpdateStep(step.id, "station_id", e.target.value)}
                    className={cn(
                      "w-full border rounded-xl px-2.5 py-1.5 text-xs font-bold focus:bg-white",
                      !isEngineering
                        ? "bg-stone-100 border-stone-200 text-stone-700 cursor-default"
                        : !step.station_id ||
                          !stations.some(
                            (st) =>
                              st.id === step.station_id || st.station_code === step.station_id
                          )
                        ? "bg-amber-50 border-amber-300 text-amber-900 cursor-pointer"
                        : "bg-stone-50 border-stone-200 text-stone-900 cursor-pointer"
                    )}
                  >
                    <option value="">-- Select Workstation --</option>
                    {stations.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.station_code ? `${st.station_code} — ` : ""}
                        {st.station_name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span
                    className={cn(
                      "text-[11px] font-semibold",
                      productRole === "WIP_SUB_ASSY"
                        ? "text-stone-800 dark:text-stone-200"
                        : productRole === "FINISHED_GOOD"
                        ? "text-emerald-700"
                        : "text-amber-700"
                    )}
                  >
                    {productRole === "WIP_SUB_ASSY"
                      ? "IPQC Inspection Point"
                      : productRole === "FINISHED_GOOD"
                      ? "Final QC Gate"
                      : "Material Staging Point"}
                  </span>
                )}
              </TableCell>

              <TableCell className="text-center">
                <span
                  className={cn(
                    "text-[10px] font-bold uppercase tracking-wider",
                    isParallel ? "text-emerald-700" : "text-stone-700 dark:text-stone-300"
                  )}
                >
                  {isParallel ? "PARALLEL" : "SERIAL"}
                </span>
              </TableCell>

              <TableCell>
                {isProcess ? (
                  <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-stone-100 border border-stone-200 text-[11px] font-bold text-stone-800 whitespace-nowrap">
                    <Workflow className="w-3 h-3 text-stone-600" />
                    <span>Process</span>
                  </span>
                ) : productRole === "WIP_SUB_ASSY" ? (
                  <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-stone-100 border border-stone-300 text-[11px] font-bold text-stone-800 whitespace-nowrap">
                    <ShieldCheck className="w-3 h-3 text-stone-600" />
                    <span>WIP / Sub-Assy</span>
                  </span>
                ) : productRole === "FINISHED_GOOD" ? (
                  <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-800 whitespace-nowrap">
                    <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                    <span>Finished Good</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-800 whitespace-nowrap">
                    <Package className="w-3 h-3 text-amber-600" />
                    <span>Material Input</span>
                  </span>
                )}
              </TableCell>

              <TableCell>
                {preds.length === 0 ? (
                  <span className="text-[11px] text-emerald-700 font-bold">
                    None (Root)
                  </span>
                ) : (
                  <div className="flex flex-wrap gap-1">
                    {preds.map((p) => (
                      <span
                        key={p.id}
                        className="px-2 py-0.5 rounded-md bg-stone-100 border border-stone-200 text-[10px] font-mono font-bold text-stone-800"
                      >
                        #{p.step_sequence} {p.process_name}
                      </span>
                    ))}
                  </div>
                )}
              </TableCell>

              <TableCell>
                {isProcess ? (
                  <span className="text-[11px] text-stone-500">
                    SOP: {step.sop_instruction || "Standard"}
                  </span>
                ) : productRole === "MATERIAL_INPUT" ? (
                  <span className="text-[11px] text-amber-800 font-medium">
                    BOM Allocation ({(step.bom_allocations || []).length} items)
                  </span>
                ) : qcParams.length > 0 ? (
                  <div className="flex flex-col gap-1">
                    {qcParams.map((qp, qIdx) => (
                      <div
                        key={qp.id || qIdx}
                        className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-stone-50 border border-stone-200 text-[10.5px]"
                      >
                        <div className="truncate">
                          <span className="font-bold text-stone-900">{qp.parameter_name}</span>
                          {qp.specification && (
                            <span className="text-stone-700 font-mono ml-1">
                              ({qp.specification})
                            </span>
                          )}
                        </div>
                        <span className="text-[9px] font-mono text-stone-600 shrink-0">
                          {qp.measurement_method}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <span className="text-[11px] text-stone-400 italic">
                    No QC parameters configured
                  </span>
                )}
              </TableCell>

              <TableCell className="text-center">
                {isEngineering ? (
                  <Button
                    type="button"
                    variant="danger_soft"
                    size="icon-xs"
                    onClick={() => handleDeleteStep(step.id)}
                    title="Delete Step"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                ) : (
                  <span className="text-[10px] font-mono text-stone-400">View Only</span>
                )}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
});
