import React from "react";
import { Lock, ShieldAlert, ShieldCheck, Unlock } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  TableEmpty,
} from "@/components/ui/Table";
import type { ClosingWorkspaceState } from "./types";

interface BookClosingGovernanceTabProps {
  periodKey: string;
  workspace: ClosingWorkspaceState;
  isHardClosed: boolean;
  isReopenAuthorized: boolean;
  userRole: string;
  renderPeriodBadge: (status?: "OPEN" | "SOFT_LOCKED" | "HARD_CLOSED") => React.ReactNode;
  softLockNotes: string;
  setSoftLockNotes: (v: string) => void;
  isSoftLocking: boolean;
  onSoftLock: () => void;
  hardClosePin: string;
  setHardClosePin: (v: string) => void;
  hardCloseNotes: string;
  setHardCloseNotes: (v: string) => void;
  isHardClosing: boolean;
  onHardClose: (e: React.FormEvent) => void;
  reopenReason: string;
  setReopenReason: (v: string) => void;
  reopenPin: string;
  setReopenPin: (v: string) => void;
  isReopening: boolean;
  onReopenPeriod: (e: React.FormEvent) => void;
}

export const BookClosingGovernanceTab: React.FC<BookClosingGovernanceTabProps> = React.memo(
  ({
    periodKey,
    workspace: ws,
    isHardClosed,
    isReopenAuthorized,
    userRole,
    renderPeriodBadge,
    softLockNotes,
    setSoftLockNotes,
    isSoftLocking,
    onSoftLock,
    hardClosePin,
    setHardClosePin,
    hardCloseNotes,
    setHardCloseNotes,
    isHardClosing,
    onHardClose,
    reopenReason,
    setReopenReason,
    reopenPin,
    setReopenPin,
    isReopening,
    onReopenPeriod,
  }) => {
    const period = ws.period;
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
          {/* STAGE 1 & 2: SOFT-LOCK & HARD-CLOSE */}
          <div className="bg-white border border-stone-200/80 rounded-2xl p-5 shadow-2xs space-y-5">
            <div className="border-b border-stone-100 pb-3 flex items-center justify-between gap-3">
              <h3 className="text-xs sm:text-sm font-bold text-stone-900">
                Period Lock &amp; Seal ({periodKey})
              </h3>
              {renderPeriodBadge(period?.status)}
            </div>

            {/* SOFT LOCK */}
            <div className="space-y-3 pb-4 border-b border-stone-100">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-stone-800">Stage 1 · Soft-Lock</span>
                <span className="text-[11px] font-mono text-stone-500">
                  {ws.gates.can_soft_lock ? "Available" : "Unavailable"}
                </span>
              </div>
              <Input
                label="Soft-Lock Note"
                value={softLockNotes}
                onChange={(e) => setSoftLockNotes(e.target.value)}
                placeholder="Optional operational cut-off note..."
                disabled={!ws.gates.can_soft_lock}
              />
              <Button
                size="sm"
                variant="secondary"
                disabled={!ws.gates.can_soft_lock}
                isLoading={isSoftLocking}
                onClick={onSoftLock}
                leftIcon={<Lock className="w-3.5 h-3.5" />}
              >
                Soft-Lock Period
              </Button>
            </div>

            {/* HARD CLOSE */}
            <form onSubmit={onHardClose} className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-stone-900">
                  Stage 2 · Hard-Close &amp; Snapshot
                </span>
                <span className="text-[11px] font-mono text-stone-500">
                  {ws.gates.can_hard_close ? "Ready" : "Gated"}
                </span>
              </div>
              {!ws.checklist_summary.all_required_satisfied && !isHardClosed && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200/80 text-xs text-rose-700 font-medium">
                  {ws.checklist_summary.required_pending} required checklist item(s) still pending verification.
                </div>
              )}
              <Input
                label="Daily Authorization PIN"
                type="password"
                required
                disabled={!ws.gates.can_hard_close}
                value={hardClosePin}
                onChange={(e) => setHardClosePin(e.target.value)}
                placeholder="Enter daily PIN"
                className="font-mono"
              />
              <Textarea
                label="Closing Notes"
                rows={2}
                disabled={!ws.gates.can_hard_close}
                value={hardCloseNotes}
                onChange={(e) => setHardCloseNotes(e.target.value)}
                placeholder="Final sign-off notes..."
              />
              <Button
                type="submit"
                size="sm"
                disabled={!ws.gates.can_hard_close}
                isLoading={isHardClosing}
                leftIcon={<ShieldCheck className="w-3.5 h-3.5" />}
              >
                Seal HARD_CLOSED
              </Button>
            </form>
          </div>

          {/* STAGE 3: BOD / FC REOPEN GOVERNANCE */}
          <div className="bg-white border border-stone-200/80 rounded-2xl p-5 shadow-2xs space-y-5">
            <div className="border-b border-stone-100 pb-3">
              <h3 className="text-xs sm:text-sm font-bold text-stone-900 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                <span>Audit Reopen (BOD / FC)</span>
              </h3>
            </div>

            {!isHardClosed ? (
              <div className="p-4 bg-stone-50/80 border border-stone-200/80 rounded-xl text-xs text-stone-600">
                Period {periodKey} is currently{" "}
                <strong className="font-mono text-stone-900">{period?.status}</strong>. Reopen controls apply only to HARD_CLOSED periods.
              </div>
            ) : !isReopenAuthorized ? (
              <div className="p-4 bg-rose-50/60 border border-rose-200/80 rounded-xl text-xs text-rose-800 space-y-1">
                <div className="font-bold">Restricted Role ({userRole || "GUEST"})</div>
                <p>Only BOD, Director, or Finance Controller (FC) may reopen a sealed period.</p>
              </div>
            ) : (
              <form onSubmit={onReopenPeriod} className="space-y-3">
                <Textarea
                  label="Audit Reason (min. 10 characters)"
                  rows={3}
                  required
                  value={reopenReason}
                  onChange={(e) => setReopenReason(e.target.value)}
                  placeholder="Specify external audit or tax adjustment reason..."
                />
                <Input
                  label="BOD / FC Authorization PIN"
                  type="password"
                  required
                  value={reopenPin}
                  onChange={(e) => setReopenPin(e.target.value)}
                  placeholder="Enter daily PIN"
                  className="font-mono"
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="danger"
                  isLoading={isReopening}
                  leftIcon={<Unlock className="w-3.5 h-3.5" />}
                >
                  Reopen to SOFT_LOCKED
                </Button>
              </form>
            )}

            {(period?.reopen_count || 0) > 0 && (
              <div className="p-3.5 bg-amber-50/60 border border-amber-200/80 rounded-xl text-xs space-y-1">
                <div className="font-bold text-amber-900">
                  Reopen History ({period.reopen_count}x)
                </div>
                <div className="text-stone-700">
                  Last reopened by{" "}
                  <span className="font-mono font-semibold">@{period.reopened_by}</span>
                  {period.reopened_at
                    ? ` on ${new Date(period.reopened_at).toLocaleString("en-US")}`
                    : ""}
                </div>
                {period.reopen_reason && (
                  <div className="text-stone-700">Reason: {period.reopen_reason}</div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* SEALED SNAPSHOTS TABLE */}
        <div className="bg-white border border-stone-200/80 rounded-2xl shadow-2xs overflow-hidden">
          <div className="px-4 sm:px-5 py-3 border-b border-stone-200/80 flex items-center justify-between bg-stone-50/40">
            <h4 className="text-[11px] font-bold text-stone-900 uppercase tracking-wider">
              Sealed Snapshots
            </h4>
            <span className="text-[11px] font-mono text-stone-500">
              {ws.snapshots.length} Version(s)
            </span>
          </div>
          <Table unbordered>
            <TableHeader>
              <TableRow>
                <TableHead>Version</TableHead>
                <TableHead>Snapshot ID</TableHead>
                <TableHead>Sealed By</TableHead>
                <TableHead>Sealed At</TableHead>
                <TableHead>Notes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ws.snapshots.length === 0 ? (
                <TableEmpty
                  colSpan={5}
                  icon={<Lock />}
                  message="No sealed snapshots archived for this period."
                />
              ) : (
                ws.snapshots.map((snap) => (
                  <TableRow key={snap.id}>
                    <TableCell className="font-mono text-xs font-semibold text-stone-700">
                      v{snap.version}
                    </TableCell>
                    <TableCell className="font-mono text-xs font-semibold text-stone-800">
                      {snap.id}
                    </TableCell>
                    <TableCell className="text-xs font-mono text-stone-700">
                      @{snap.sealed_by}
                    </TableCell>
                    <TableCell className="text-xs font-mono text-stone-600 tabular-nums">
                      {new Date(snap.sealed_at).toLocaleString("en-US")}
                    </TableCell>
                    <TableCell className="text-xs text-stone-600">
                      {snap.notes || "-"}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    );
  }
);

BookClosingGovernanceTab.displayName = "BookClosingGovernanceTab";
