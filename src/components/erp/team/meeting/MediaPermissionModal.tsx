import React, { memo } from "react";
import { Video, ShieldCheck, Check, Volume2 } from "lucide-react";
import { Modal } from "@/components/ui/Modal";

interface MediaPermissionModalProps {
  isOpen: boolean;
  onGrant: () => void;
  onListenOnly: () => void;
}

export const MediaPermissionModal = memo(function MediaPermissionModal({
  isOpen,
  onGrant,
  onListenOnly,
}: MediaPermissionModalProps) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onListenOnly}
      maxWidth="md"
      contentClassName="p-6 font-sans"
    >
      <div className="flex items-start gap-4 mb-4">
        <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center flex-shrink-0 text-indigo-600">
          <Video className="w-6 h-6" />
        </div>
        <div>
          <div className="flex items-center gap-2">
            <h3 className="font-bold text-stone-900 text-lg leading-snug">
              Izin Akses Kamera &amp; Mikrofon
            </h3>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
              <ShieldCheck className="w-3 h-3" /> Privasi Terjamin
            </span>
          </div>
          <p className="text-xs text-stone-500 mt-1 leading-relaxed">
            Paving Joss memerlukan izin browser untuk menggunakan kamera dan mikrofon perangkat Anda agar dapat mengikuti video meeting atau panggilan suara tim.
          </p>
        </div>
      </div>

      <div className="bg-stone-50 rounded-xl p-3.5 mb-5 space-y-2 border border-stone-200/70 text-xs text-stone-600">
        <div className="flex items-center gap-2.5">
          <Check className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>Kamera dan mic dapat dimatikan kapan saja selama percakapan.</span>
        </div>
        <div className="flex items-center gap-2.5">
          <Check className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>Izin hanya diminta saat Anda aktif bergabung ke meeting/panggilan, bukan di halaman publik.</span>
        </div>
        <div className="flex items-center gap-2.5">
          <Check className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>Fitur virtual background &amp; posture check diproses secara lokal di perangkat.</span>
        </div>
      </div>

      <div className="flex flex-col-reverse sm:flex-row gap-2.5">
        <button
          type="button"
          onClick={onListenOnly}
          className="flex-1 py-3 px-4 rounded-xl border border-stone-200 text-stone-600 hover:bg-stone-100 font-semibold transition-all text-xs text-center cursor-pointer inline-flex items-center justify-center gap-2"
        >
          <Volume2 className="w-4 h-4 text-stone-500" />
          Mode Dengar Saja (Listen-Only)
        </button>
        <button
          type="button"
          onClick={onGrant}
          className="flex-2 bg-stone-900 hover:bg-stone-800 text-white font-bold py-3 px-4 rounded-xl shadow-md transition-all text-sm flex items-center justify-center gap-2 cursor-pointer"
        >
          <Video className="w-4 h-4 text-white" />
          Izinkan Akses Kamera &amp; Mic
        </button>
      </div>
    </Modal>
  );
});
