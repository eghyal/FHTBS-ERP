import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  ClipboardCheck,
  CheckCircle2,
  AlertOctagon,
  Clock,
  Plus,
  RefreshCw,
  Search,
  Filter,
  Check,
  Trash2,
  AlertTriangle,
  UserCheck,
  Layers,
  ArrowUpRight,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Badge } from "@/components/ui/Badge";
import { StatCard } from "@/components/ui/StatCard";
import { Modal } from "@/components/ui/Modal";
import { Textarea } from "@/components/ui/Textarea";
import { useToast } from "@/contexts/ToastContext";
import { apiFetch } from "@/utils/api";
import { cn } from "@/utils/format";
import { CreateChecklistModal } from "./CreateChecklistModal";

interface SpvChecklistTabProps {
  user: any;
  defaultProjectId?: string;
  defaultStationId?: string;
}

export const SpvChecklistTab: React.FC<SpvChecklistTabProps> = ({
  user,
  defaultProjectId,
  defaultStationId,
}) => {
  const { showToast } = useToast();

  const [checklists, setChecklists] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>({
    total: 0,
    done: 0,
    missed: 0,
    open: 0,
    escalated: 0,
    compliance_pct: 100,
  });
  const [isLoading, setIsLoading] = useState(false);

  // Filters
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [priorityFilter, setPriorityFilter] = useState<string>("ALL");
  const [shiftFilter, setShiftFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");

  // Modals
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [completingChecklist, setCompletingChecklist] = useState<any | null>(null);
  const [completionNotes, setCompletionNotes] = useState("");
  const [isSubmittingComplete, setIsSubmittingComplete] = useState(false);

  const fetchChecklists = useCallback(async () => {
    setIsLoading(true);
    try {
      const params = new URLSearchParams();
      if (defaultProjectId) params.append("project_id", defaultProjectId);
      if (defaultStationId) params.append("station_id", defaultStationId);
      if (statusFilter !== "ALL") params.append("status", statusFilter);
      if (priorityFilter !== "ALL") params.append("priority", priorityFilter);
      if (shiftFilter !== "ALL") params.append("shift", shiftFilter);
      if (searchQuery.trim()) params.append("search", searchQuery.trim());

      const res = await apiFetch(
        `/api/production/checklists?${params.toString()}`,
        {},
        user?.username
      );
      if (res.ok && res.data) {
        setChecklists(res.data.checklists || res.data.data || []);
        if (res.data.summary) {
          setSummary(res.data.summary);
        }
      }
    } catch (err: any) {
      console.error(err);
      showToast("Gagal memuat daftar checklist SPV", "error");
    } finally {
      setIsLoading(false);
    }
  }, [
    defaultProjectId,
    defaultStationId,
    statusFilter,
    priorityFilter,
    shiftFilter,
    searchQuery,
    user?.username,
    showToast,
  ]);

  useEffect(() => {
    fetchChecklists();
  }, [fetchChecklists]);

  const handleCompleteChecklist = async () => {
    if (!completingChecklist) return;
    setIsSubmittingComplete(true);
    try {
      const res = await apiFetch(
        `/api/production/checklists/${completingChecklist.id}/complete`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ notes: completionNotes }),
        },
        user?.username
      );
      if (res.ok) {
        showToast("Checklist berhasil ditandai selesai", "success");
        setCompletingChecklist(null);
        setCompletionNotes("");
        fetchChecklists();
      } else {
        showToast(res.data?.error || "Gagal menyelesaikan checklist", "error");
      }
    } catch (err: any) {
      showToast(err.message || "Gagal menyelesaikan checklist", "error");
    } finally {
      setIsSubmittingComplete(false);
    }
  };

  const handleDeleteChecklist = async (id: string) => {
    if (!window.confirm("Apakah Anda yakin ingin menghapus checklist ini?")) return;
    try {
      const res = await apiFetch(
        `/api/production/checklists/${id}`,
        { method: "DELETE" },
        user?.username
      );
      if (res.ok) {
        showToast("Checklist berhasil dihapus", "success");
        fetchChecklists();
      } else {
        showToast(res.data?.error || "Gagal menghapus checklist", "error");
      }
    } catch (err: any) {
      showToast(err.message || "Gagal menghapus checklist", "error");
    }
  };

  const isSupervisorOrAbove = useMemo(() => {
    const role = String(user?.role || "").toUpperCase();
    return [
      "SUPERVISOR",
      "MANAGER",
      "ADMIN",
      "SUPERADMIN",
      "PPIC",
      "PRODUCTION",
      "BOD",
    ].includes(role);
  }, [user?.role]);

  return (
    <div className="space-y-6">
      {/* 4 Top KPI Cards for Checklists */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <StatCard
          label="Total Checklist"
          value={summary.total || 0}
          subtitle="Tugas terdaftar"
          icon={<ClipboardCheck className="w-4 h-4 text-slate-700" />}
        />
        <StatCard
          label="Selesai (Done)"
          value={summary.done || 0}
          subtitle={`${summary.compliance_pct}% compliance`}
          icon={<CheckCircle2 className="w-4 h-4 text-emerald-600" />}
        />
        <StatCard
          label="Pending / Open"
          value={summary.open || 0}
          subtitle="Menunggu pengerjaan"
          icon={<Clock className="w-4 h-4 text-blue-600" />}
        />
        <StatCard
          label="Terlewat (Missed)"
          value={summary.missed || 0}
          subtitle="Melewati batas waktu"
          icon={<AlertOctagon className="w-4 h-4 text-rose-600" />}
        />
        <StatCard
          label="Eskalasi > 24 Jam"
          value={summary.escalated || 0}
          subtitle="Memerlukan tindakan manajer"
          icon={<AlertTriangle className="w-4 h-4 text-amber-600" />}
        />
      </div>

      {/* Escalation Warning Banner */}
      {(summary.missed > 0 || summary.escalated > 0) && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-rose-900 shadow-2xs">
          <div className="flex items-start sm:items-center gap-3">
            <AlertOctagon className="w-5 h-5 text-rose-600 shrink-0 mt-0.5 sm:mt-0" />
            <div>
              <strong className="font-bold text-rose-900 block">
                Peringatan Kepatuhan: {summary.missed} Checklist Berstatus MISSED
                {summary.escalated > 0 ? ` (Termasuk ${summary.escalated} Eskalasi > 24 Jam)` : ""}
              </strong>
              <span className="text-rose-700">
                Lantai produksi mendeteksi instruksi SPV yang belum diverifikasi melewati batas waktu shift. Segera tindak lanjuti sebelum audit harian ditutup.
              </span>
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="border-rose-300 text-rose-700 hover:bg-rose-100 shrink-0"
            onClick={() => setStatusFilter("MISSED")}
          >
            Tampilkan Yang Terlewat
          </Button>
        </div>
      )}

      {/* Control Bar: Filters & Actions */}
      <div className="bg-white border border-stone-200/80 rounded-2xl p-4 shadow-2xs flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {/* Status Tabs */}
          <div className="inline-flex items-center bg-stone-100 rounded-lg p-0.5 text-xs font-semibold">
            {[
              { id: "ALL", label: "Semua" },
              { id: "TODAY", label: "Hari Ini" },
              { id: "OPEN", label: "Pending" },
              { id: "MISSED", label: "Terlewat" },
              { id: "DONE", label: "Selesai" },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={cn(
                  "px-3 py-1.5 rounded-md transition-all cursor-pointer",
                  statusFilter === tab.id
                    ? "bg-white text-stone-900 shadow-xs font-bold"
                    : "text-stone-600 hover:text-stone-900"
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <Select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="text-xs h-8 w-32"
          >
            <option value="ALL">Semua Prioritas</option>
            <option value="URGENT">Urgent</option>
            <option value="HIGH">High</option>
            <option value="NORMAL">Normal</option>
            <option value="LOW">Low</option>
          </Select>

          <Select
            value={shiftFilter}
            onChange={(e) => setShiftFilter(e.target.value)}
            className="text-xs h-8 w-28"
          >
            <option value="ALL">Semua Shift</option>
            <option value="SHIFT_1">Shift 1</option>
            <option value="SHIFT_2">Shift 2</option>
            <option value="SHIFT_3">Shift 3</option>
          </Select>

          <div className="relative min-w-[200px]">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-stone-400" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari instruksi / SPV..."
              className="text-xs pl-8 h-8"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={fetchChecklists}
            disabled={isLoading}
            title="Refresh Checklists"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", isLoading && "animate-spin")} />
          </Button>

          {isSupervisorOrAbove && (
            <Button
              type="button"
              size="sm"
              className="bg-indigo-600 hover:bg-indigo-700 text-white gap-1.5"
              onClick={() => setIsCreateModalOpen(true)}
            >
              <Plus className="w-4 h-4" />
              <span>Buat Checklist SPV</span>
            </Button>
          )}
        </div>
      </div>

      {/* Checklist Cards Grid / List */}
      {checklists.length === 0 ? (
        <div className="bg-white border border-stone-200/80 rounded-2xl p-12 text-center text-stone-500 shadow-2xs">
          <ClipboardCheck className="w-12 h-12 mx-auto text-stone-300 mb-3" />
          <h4 className="font-semibold text-slate-800 text-base">Tidak ada checklist yang cocok</h4>
          <p className="text-xs text-stone-500 mt-1 max-w-md mx-auto">
            Semua panduan shift telah diselesaikan atau tidak ada instruksi pending sesuai filter yang dipilih.
          </p>
          {isSupervisorOrAbove && (
            <Button
              size="sm"
              className="mt-4 bg-indigo-600 hover:bg-indigo-700 text-white gap-1.5"
              onClick={() => setIsCreateModalOpen(true)}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Buat Instruksi SPV Baru</span>
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {checklists.map((chk) => {
            const isDone = chk.status === "DONE";
            const isMissed = chk.status === "MISSED";
            const isEscalated = Boolean(chk.escalated_at);

            return (
              <div
                key={chk.id}
                className={cn(
                  "p-5 rounded-2xl border transition-all shadow-2xs flex flex-col justify-between gap-4",
                  isDone
                    ? "bg-stone-50/60 border-stone-200/60 opacity-90"
                    : isMissed
                    ? "bg-rose-50/40 border-rose-200"
                    : "bg-white border-stone-200 hover:border-indigo-300"
                )}
              >
                <div className="space-y-3">
                  {/* Top Badges Row */}
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5">
                      {/* Priority */}
                      <span
                        className={cn(
                          "px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider",
                          chk.priority === "URGENT"
                            ? "bg-rose-100 text-rose-800 border border-rose-300"
                            : chk.priority === "HIGH"
                            ? "bg-amber-100 text-amber-800 border border-amber-300"
                            : chk.priority === "LOW"
                            ? "bg-stone-100 text-stone-700 border border-stone-300"
                            : "bg-blue-50 text-blue-800 border border-blue-200"
                        )}
                      >
                        {chk.priority}
                      </span>

                      {/* Status */}
                      <span
                        className={cn(
                          "px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider flex items-center gap-1",
                          isDone
                            ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                            : isMissed
                            ? "bg-rose-100 text-rose-800 border border-rose-300"
                            : "bg-indigo-50 text-indigo-700 border border-indigo-200"
                        )}
                      >
                        {isDone ? (
                          <>
                            <CheckCircle2 className="w-3 h-3" />
                            <span>SELESAI</span>
                          </>
                        ) : isMissed ? (
                          <>
                            <AlertOctagon className="w-3 h-3" />
                            <span>TERLEWAT (MISSED)</span>
                          </>
                        ) : (
                          <>
                            <Clock className="w-3 h-3" />
                            <span>PENDING</span>
                          </>
                        )}
                      </span>

                      {isEscalated && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-rose-600 text-white animate-pulse">
                          ESKALASI &gt; 24H
                        </span>
                      )}
                    </div>

                    <div className="text-[11px] text-stone-500 font-mono">
                      Shift: {chk.shift || "SHIFT_1"}
                    </div>
                  </div>

                  {/* Title & Description */}
                  <div>
                    <h4
                      className={cn(
                        "text-sm font-semibold text-slate-900 leading-snug",
                        isDone && "line-through text-stone-500"
                      )}
                    >
                      {chk.title}
                    </h4>
                    {chk.description && (
                      <p className="text-xs text-stone-600 mt-1 leading-relaxed">
                        {chk.description}
                      </p>
                    )}
                  </div>

                  {/* Context Hierarchy Meta: Project -> WOT -> Station -> Process */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-stone-600 bg-stone-100/70 p-2 rounded-xl">
                    <span className="font-semibold text-slate-800">
                      {chk.project_name || chk.project_id || "Umum Pabrik"}
                    </span>
                    {chk.wot_lot_number && (
                      <>
                        <span className="text-stone-400">▸</span>
                        <span className="font-mono text-indigo-700">Lot #{chk.wot_lot_number}</span>
                      </>
                    )}
                    {chk.station_name && (
                      <>
                        <span className="text-stone-400">▸</span>
                        <span className="text-emerald-700 font-medium">{chk.station_name}</span>
                      </>
                    )}
                    {chk.process_step_name && (
                      <>
                        <span className="text-stone-400">▸</span>
                        <span className="text-slate-700">{chk.process_step_name}</span>
                      </>
                    )}
                  </div>

                  {/* Target role, Due Date & Author */}
                  <div className="grid grid-cols-2 gap-2 text-xs text-stone-500 pt-1">
                    <div>
                      <span className="text-[10px] block text-stone-400">Role Target / PIC:</span>
                      <span className="font-medium text-slate-800">
                        {chk.assigned_role}
                        {chk.assigned_to ? ` (${chk.assigned_to})` : ""}
                      </span>
                    </div>

                    <div>
                      <span className="text-[10px] block text-stone-400">Batas Waktu (Due):</span>
                      <span
                        className={cn(
                          "font-mono font-medium",
                          isMissed ? "text-rose-600 font-bold" : "text-slate-800"
                        )}
                      >
                        {chk.due_at
                          ? new Date(chk.due_at).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            }) + ` · ${chk.target_date || ""}`
                          : chk.target_date || "Hari Ini"}
                      </span>
                    </div>
                  </div>

                  {/* Completion Note if Done */}
                  {isDone && (
                    <div className="p-2.5 bg-emerald-50/80 border border-emerald-200/80 rounded-xl text-xs text-emerald-900 space-y-0.5">
                      <div className="flex items-center gap-1 font-semibold text-[11px] text-emerald-800">
                        <Check className="w-3.5 h-3.5" />
                        <span>
                          Diverifikasi oleh {chk.completed_by || "Petugas"} pada{" "}
                          {chk.completed_at
                            ? new Date(chk.completed_at).toLocaleString([], {
                                dateStyle: "short",
                                timeStyle: "short",
                              })
                            : ""}
                        </span>
                      </div>
                      {chk.notes && (
                        <p className="text-emerald-700 italic pl-4.5 text-[11px]">
                          "{chk.notes}"
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Card Actions Bottom */}
                <div className="pt-3 border-t border-stone-200/70 flex items-center justify-between gap-2">
                  <div className="text-[10px] text-stone-400">
                    Dibuat oleh: <span className="text-stone-600 font-medium">{chk.created_by}</span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {isSupervisorOrAbove && (
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        className="text-stone-400 hover:text-rose-600"
                        title="Hapus Checklist"
                        onClick={() => handleDeleteChecklist(chk.id)}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    )}

                    {!isDone ? (
                      <Button
                        size="sm"
                        className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1 text-xs px-3"
                        onClick={() => {
                          setCompletingChecklist(chk);
                          setCompletionNotes("");
                        }}
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Selesaikan (Done)</span>
                      </Button>
                    ) : (
                      <span className="text-xs text-emerald-700 font-semibold flex items-center gap-1">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Lolos Verifikasi</span>
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Authoring Checklist */}
      <CreateChecklistModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        onSuccess={fetchChecklists}
        defaultProjectId={defaultProjectId}
        defaultStationId={defaultStationId}
        user={user}
      />

      {/* Modal Completion Notes */}
      {completingChecklist && (
        <Modal
          isOpen={Boolean(completingChecklist)}
          onClose={() => setCompletingChecklist(null)}
          title={
            <div className="flex items-center gap-2 text-slate-900 font-semibold text-base">
              <CheckCircle2 className="w-5 h-5 text-emerald-600" />
              <span>Konfirmasi Penyelesaian Checklist</span>
            </div>
          }
          size="md"
        >
          <div className="space-y-4 text-sm text-slate-700">
            <div className="p-3 bg-stone-50 border border-stone-200 rounded-xl">
              <div className="text-xs text-stone-500">Tugas Checklist:</div>
              <div className="font-semibold text-slate-900 mt-0.5">
                {completingChecklist.title}
              </div>
              {completingChecklist.description && (
                <div className="text-xs text-stone-600 mt-1">
                  {completingChecklist.description}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Catatan Hasil Pengecekan / Nilai Ukur (Opsional)
              </label>
              <Textarea
                value={completionNotes}
                onChange={(e) => setCompletionNotes(e.target.value)}
                placeholder="Contoh: Tekanan oli normal 4.5 bar, sudut tekuk sesuai gambar kerja tanpa retak..."
                rows={3}
                autoFocus
              />
            </div>

            <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCompletingChecklist(null)}
                disabled={isSubmittingComplete}
              >
                Batal
              </Button>
              <Button
                type="button"
                className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5"
                onClick={handleCompleteChecklist}
                disabled={isSubmittingComplete}
              >
                <Check className="w-4 h-4" />
                <span>{isSubmittingComplete ? "Memproses..." : "Tandai Selesai"}</span>
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};
