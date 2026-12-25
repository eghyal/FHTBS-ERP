import React, { useMemo, useState } from "react";
import { FileText, Printer, Search } from "lucide-react";
import {
  Button,
  Input,
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
  TableSkeletonRows,
} from "@/shared/ui/index";
import type { UnifiedProject } from "./types";

interface FinishedFgrArchiveViewProps {
  finishedProjects: UnifiedProject[];
  isLoading: boolean;
  isOpeningFgrId: string | null;
  onOpenFgr: (proj: UnifiedProject) => void;
  onOpenDocument: (projectId: string) => void;
}

export function FinishedFgrArchiveView({
  finishedProjects,
  isLoading,
  isOpeningFgrId,
  onOpenFgr,
  onOpenDocument,
}: FinishedFgrArchiveViewProps) {
  const [searchQuery, setSearchQuery] = useState("");

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return finishedProjects;
    return finishedProjects.filter(
      (p) =>
        p.id.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.spk_number.toLowerCase().includes(q) ||
        p.customer_name.toLowerCase().includes(q) ||
        String(p.fgr_number || "").toLowerCase().includes(q),
    );
  }, [finishedProjects, searchQuery]);

  return (
    <div className="space-y-4">
      <div className="bg-white border border-stone-200 rounded-xl p-4 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-stone-900">
            Completed Work Orders &amp; Finished Goods Receipt (FGR) Archive
          </h2>
          <p className="text-xs text-stone-500">
            View and export official A4 FGR certificates for finished production runs.
          </p>
        </div>
        <div className="w-full sm:w-64">
          <Input
            type="text"
            placeholder="Search FGR No., WO, project..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            leftIcon={<Search className="w-3.5 h-3.5" />}
          />
        </div>
      </div>

      <div className="bg-white border border-stone-200 rounded-xl shadow-2xs overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow hoverable={false}>
              <TableHead>FGR Document No.</TableHead>
              <TableHead>Project &amp; WO / NTP</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead className="text-right">Finished Qty</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && filtered.length === 0 ? (
              <TableSkeletonRows colSpan={5} columns={5} rows={4} />
            ) : filtered.length === 0 ? (
              <TableEmpty
                colSpan={5}
                message="No completed manufacturing projects found yet."
              />
            ) : (
              filtered.map((proj) => {
                const fgrNo = proj.fgr_number || `FGR-${proj.spk_number || proj.id}`;
                return (
                  <TableRow key={proj.id}>
                    <TableCell>
                      <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200">
                        {fgrNo}
                      </span>
                    </TableCell>
                    <TableCell>
                      <div className="font-bold text-stone-900 text-xs">{proj.name}</div>
                      <div className="font-mono text-[11px] text-stone-500">
                        {proj.spk_number || proj.id}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-stone-700">
                      {proj.customer_name}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs font-bold text-stone-900 tabular-nums">
                      {proj.qty.toLocaleString()} {proj.uom || "PCS"}
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-2">
                        <Button
                          type="button"
                          variant="primary"
                          size="xs"
                          onClick={() => onOpenFgr(proj)}
                          disabled={isOpeningFgrId === proj.id}
                          leftIcon={<Printer className="w-3.5 h-3.5" />}
                        >
                          Export FGR
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="xs"
                          onClick={() => onOpenDocument(proj.id)}
                          leftIcon={<FileText className="w-3 h-3" />}
                        >
                          Record
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
