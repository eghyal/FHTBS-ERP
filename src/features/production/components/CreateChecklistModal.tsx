import React, { useState, useEffect } from "react";
import { Modal } from "@/shared/ui/Modal";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import { Select } from "@/shared/ui/Select";
import { Textarea } from "@/shared/ui/Textarea";
import { useToast } from "@/shared/contexts/ToastContext";
import { apiFetch } from "@/utils/api";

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

    apiFetch("/api/production/terminal/projects", {}, user?.username)
      .then((res) => {
        if (res.ok && res.data) {
          const list = res.data.data || res.data.projects || [];
          setProjectsList(Array.isArray(list) ? list : []);
        }
      })
      .catch(() => {});
  }, [isOpen, defaultProjectId, defaultStationId, defaultWotId, defaultProcessId, user?.username]);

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
      showToast("Checklist title is required", "error");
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
        user?.username,
      );

      if (res.ok && res.data?.ok) {
        showToast("SPV checklist created successfully", "success");
        onSuccess();
        onClose();
      } else {
        showToast(res.data?.error || "Failed to create checklist", "error");
      }
    } catch (err: any) {
      console.error(err);
      showToast(err.message || "Failed to create checklist", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Create SPV Daily Checklist"
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-sm text-stone-700">
        <Input
          label="Instruction / Checklist Title *"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="e.g., Calibrate bending press, verify 0.2 mm hole tolerance"
          required
          autoFocus
        />

        <Textarea
          label="Check Procedure & Acceptance Criteria"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Specify verification steps, required PPE, or pass/fail measurement criteria..."
          rows={3}
        />

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Select
            label="Priority"
            value={priority}
            onChange={(e) => setPriority(e.target.value as any)}
          >
            <option value="LOW">Low</option>
            <option value="NORMAL">Normal</option>
            <option value="HIGH">High</option>
            <option value="URGENT">Urgent (Safety / Critical)</option>
          </Select>

          <Select
            label="Scope Level"
            value={scope}
            onChange={(e) => setScope(e.target.value as any)}
          >
            <option value="PROCESS">Process Step (Specific)</option>
            <option value="STATION">Station (Work Area)</option>
            <option value="WOT">WOT (Lot / Batch)</option>
            <option value="PROJECT">Project (General)</option>
          </Select>

          <Select
            label="Frequency"
            value={frequency}
            onChange={(e) => setFrequency(e.target.value)}
          >
            <option value="DAILY">Daily</option>
            <option value="SHIFT">Per Shift</option>
            <option value="ONCE">Once</option>
          </Select>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Select
            label="Related Project"
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
          >
            <option value="">All Projects / General Plant</option>
            {projectsList.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.spk_number || p.id})
              </option>
            ))}
          </Select>

          <Select
            label="Station / Work Center"
            value={stationId}
            onChange={(e) => setStationId(e.target.value)}
          >
            <option value="">All Stations</option>
            {stationsList.map((st) => (
              <option key={st.id} value={st.id}>
                {st.station_name || st.name} ({st.station_code || "STN"})
              </option>
            ))}
          </Select>
        </div>

        {projectId && (
          <Select
            label="Related WOT / Sub-Lot (Optional)"
            value={wotId}
            onChange={(e) => setWotId(e.target.value)}
          >
            <option value="">Not bound to a specific WOT</option>
            {wotsList.map((w) => (
              <option key={w.id} value={w.id}>
                Lot #{w.lot_number} ({w.status}) - Qty: {w.qty || 1}
              </option>
            ))}
          </Select>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Select
            label="Target Assignee Role"
            value={assignedRole}
            onChange={(e) => setAssignedRole(e.target.value)}
          >
            <option value="ALL">All Operators / Floor Staff</option>
            <option value="OPERATOR">Floor Operator</option>
            <option value="SUPERVISOR">Supervisor / Team Lead</option>
            <option value="QC">Quality Control (QC / QA)</option>
            <option value="MAINTENANCE">Maintenance &amp; Tooling</option>
          </Select>

          <Input
            label="Specific Assignee (Optional)"
            value={assignedTo}
            onChange={(e) => setAssignedTo(e.target.value)}
            placeholder="Specific operator or lead username"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Input
            label="Target Date"
            type="date"
            value={targetDate}
            onChange={(e) => setTargetDate(e.target.value)}
          />

          <Input
            label="Due Time"
            type="time"
            value={dueTime}
            onChange={(e) => setDueTime(e.target.value)}
          />

          <Select
            label="Shift"
            value={shift}
            onChange={(e) => setShift(e.target.value)}
          >
            <option value="SHIFT_1">Shift 1 (08:00 - 16:00)</option>
            <option value="SHIFT_2">Shift 2 (16:00 - 00:00)</option>
            <option value="SHIFT_3">Shift 3 (00:00 - 08:00)</option>
          </Select>
        </div>

        <div className="pt-3 border-t border-stone-200 flex items-center justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={onClose}
            disabled={isSubmitting}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            isLoading={isSubmitting}
          >
            {isSubmitting ? "Saving..." : "Create Checklist"}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
