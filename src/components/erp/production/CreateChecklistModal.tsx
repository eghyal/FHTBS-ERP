import React, { useState, useEffect } from "react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { useToast } from "@/contexts/ToastContext";
import { apiFetch } from "@/utils/api";
import { ClipboardCheck, Calendar, Clock, AlertTriangle, Layers } from "lucide-react";

interface CreateChecklistModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  defaultProjectId?: string;
  defaultStationId?: string;
  defaultWotId?: string;
  defaultProcessId?: string;
  user?: any;
}

export const CreateChecklistModal: React.FC<CreateChecklistModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  defaultProjectId = "",
  defaultStationId = "",
  defaultWotId = "",
  defaultProcessId = "",
  user,
}) => {
  const { showToast } = useToast();
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<"LOW" | "NORMAL" | "HIGH" | "URGENT">("NORMAL");
  const [scope, setScope] = useState<"PROJECT" | "WOT" | "STATION" | "PROCESS">("PROCESS");
  const [projectId, setProjectId] = useState(defaultProjectId);
  const [stationId, setStationId] = useState(defaultStationId);
  const [wotId, setWotId] = useState(defaultWotId);
  const [processStepId, setProcessStepId] = useState(defaultProcessId);
  const [assignedRole, setAssignedRole] = useState("ALL");
  const [assignedTo, setAssignedTo] = useState("");
  const [shift, setShift] = useState("SHIFT_1");
  const [frequency, setFrequency] = useState("DAILY");
  const [targetDate, setTargetDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [dueTime, setDueTime] = useState("17:00");

  const [projectsList, setProjectsList] = useState<any[]>([]);
  const [stationsList, setStationsList] = useState<any[]>([]);
  const [wotsList, setWotsList] = useState<any[]>([]);

  useEffect(() => {
    if (!isOpen) return;
    setProjectId(defaultProjectId);
    setStationId(defaultStationId);
    setWotId(defaultWotId);
    setProcessStepId(defaultProcessId);
    setTitle("");
    setDescription("");
    setPriority("NORMAL");
    setAssignedRole("ALL");
    setAssignedTo("");
    setShift("SHIFT_1");
    setFrequency("DAILY");
    setTargetDate(new Date().toISOString().slice(0, 10));
    setDueTime("17:00");

    // Load available projects
    apiFetch("/api/production/terminal/projects", {}, user?.username)
      .then((res) => {
        if (res.ok && res.data) {
          const list = res.data.data || res.data.projects || [];
          setProjectsList(Array.isArray(list) ? list : []);
        }
      })
      .catch(() => {});
  }, [isOpen, defaultProjectId, defaultStationId, defaultWotId, defaultProcessId, user?.username]);

  // Load stations & WOTs if project selected
  useEffect(() => {
    if (!projectId) {
      setStationsList([]);
      setWotsList([]);
      return;
    }

    apiFetch(`/api/production/projects/${projectId}/stations`, {}, user?.username)
      .then((res) => {
        if (res.ok && res.data) {
          const list = res.data.stations || res.data || [];
          setStationsList(Array.isArray(list) ? list : []);
        }
      })
      .catch(() => {});

    apiFetch(`/api/production/terminal/projects/${projectId}/wots`, {}, user?.username)
      .then((res) => {
        if (res.ok && res.data) {
          const list = res.data.wots || res.data.data || [];
          setWotsList(Array.isArray(list) ? list : []);
        }
      })
      .catch(() => {});
  }, [projectId, user?.username]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      showToast("Judul checklist wajib diisi", "error");
      return;
    }

    setIsSubmitting(true);
    try {
      const dueAt = targetDate && dueTime ? `${targetDate}T${dueTime}:00` : null;

      const payload = {
        title: title.trim(),
        description: description.trim() || undefined,
        priority,
        scope,
        project_id: projectId || undefined,
        station_id: stationId || undefined,
        wot_id: wotId || undefined,
        process_step_id: processStepId || undefined,
        assigned_role: assignedRole,
        assigned_to: assignedTo.trim() || undefined,
        due_at: dueAt,
        shift,
        frequency,
        target_date: targetDate,
      };

      const res = await apiFetch(
        "/api/production/checklists",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
        user?.username
      );

      if (res.ok && res.data?.ok) {
        showToast("Checklist SPV berhasil dibuat", "success");
        onSuccess();
        onClose();
      } else {
        showToast(res.data?.error || "Gagal membuat checklist", "error");
      }
    } catch (err: any) {
      console.error(err);
      showToast(err.message || "Gagal membuat checklist", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <div className="flex items-center gap-2 text-slate-900 font-semibold text-lg">
          <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600">
            <ClipboardCheck className="w-5 h-5" />
          </div>
          <span>Buat Panduan & Checklist Harian SPV</span>
        </div>
      }
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-sm text-slate-700">
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Judul Instruksi / Checklist <span className="text-rose-500">*</span>
          </label>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Contoh: Kalibrasi mesin bending, verifikasi toleransi lubang 0.2mm"
            required
            autoFocus
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Detail Deskripsi & Prosedur Pengecekan
          </label>
          <Textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Jelaskan langkah pengecekan spesifik, APD yang wajib dipakai, atau kriteria lolos/gagal..."
            rows={3}
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Prioritas
            </label>
            <Select
              value={priority}
              onChange={(e) => setPriority(e.target.value as any)}
            >
              <option value="LOW">Low (Rendah)</option>
              <option value="NORMAL">Normal</option>
              <option value="HIGH">High (Tinggi)</option>
              <option value="URGENT">Urgent (Kritis / Safety)</option>
            </Select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Scope Tingkat
            </label>
            <Select
              value={scope}
              onChange={(e) => setScope(e.target.value as any)}
            >
              <option value="PROCESS">Process Step (Spesifik)</option>
              <option value="STATION">Station (Area Kerja)</option>
              <option value="WOT">WOT (Lot / Batch)</option>
              <option value="PROJECT">Project (Umum)</option>
            </Select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Frekuensi
            </label>
            <Select
              value={frequency}
              onChange={(e) => setFrequency(e.target.value)}
            >
              <option value="DAILY">Daily (Harian)</option>
              <option value="SHIFT">Per Shift</option>
              <option value="ONCE">Once (Sekali Pakai)</option>
            </Select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Proyek Terkait
            </label>
            <Select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
            >
              <option value="">-- Semua Proyek / General Factory --</option>
              {projectsList.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.spk_number || p.id})
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Stasiun / Area Kerja
            </label>
            <Select
              value={stationId}
              onChange={(e) => setStationId(e.target.value)}
            >
              <option value="">-- Seluruh Stasiun --</option>
              {stationsList.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.station_name || st.name} ({st.station_code || "STN"})
                </option>
              ))}
            </Select>
          </div>
        </div>

        {projectId && (
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              WOT / Lot Terkait (Opsional)
            </label>
            <Select
              value={wotId}
              onChange={(e) => setWotId(e.target.value)}
            >
              <option value="">-- Tidak Terikat WOT Tertentu --</option>
              {wotsList.map((w) => (
                <option key={w.id} value={w.id}>
                  Lot #{w.lot_number} ({w.status}) - Qty: {w.qty || 1}
                </option>
              ))}
            </Select>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Target Role Penerima
            </label>
            <Select
              value={assignedRole}
              onChange={(e) => setAssignedRole(e.target.value)}
            >
              <option value="ALL">Semua Operator / Personel Terkait</option>
              <option value="OPERATOR">Operator Lantai Produksi</option>
              <option value="SUPERVISOR">Supervisor / Team Leader</option>
              <option value="QC">Quality Control (QC / QA)</option>
              <option value="MAINTENANCE">Maintenance & Tooling</option>
            </Select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Spesifik Petugas (Opsional)
            </label>
            <Input
              value={assignedTo}
              onChange={(e) => setAssignedTo(e.target.value)}
              placeholder="Username operator/lead khusus (jika ada)"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Tanggal Target
            </label>
            <Input
              type="date"
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Batas Waktu (Due Time)
            </label>
            <Input
              type="time"
              value={dueTime}
              onChange={(e) => setDueTime(e.target.value)}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Shift
            </label>
            <Select
              value={shift}
              onChange={(e) => setShift(e.target.value)}
            >
              <option value="SHIFT_1">Shift 1 (Pagi 08:00 - 16:00)</option>
              <option value="SHIFT_2">Shift 2 (Sore 16:00 - 00:00)</option>
              <option value="SHIFT_3">Shift 3 (Malam 00:00 - 08:00)</option>
            </Select>
          </div>
        </div>

        <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={isSubmitting}
          >
            Batal
          </Button>
          <Button
            type="submit"
            className="bg-indigo-600 hover:bg-indigo-700 text-white"
            disabled={isSubmitting}
          >
            {isSubmitting ? "Menyimpan..." : "Buat Checklist"}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
