/**
 * Shared HRIS taxonomy constants (PTKP tax brackets & manufacturing work centers).
 */

export const PTKP_OPTIONS: readonly string[] = [
  "TK/0",
  "TK/1",
  "TK/2",
  "TK/3",
  "K/0",
  "K/1",
  "K/2",
  "K/3",
];

export interface WorkCenterOption {
  id: string;
  label: string;
}

export const WORK_CENTERS: readonly WorkCenterOption[] = [
  { id: "", label: "Non-Production / Office" },
  { id: "WC-CUT", label: "WC-CUT — Cutting & Batching" },
  { id: "WC-FAB", label: "WC-FAB — Molding & Vibro Press" },
  { id: "WC-FIN", label: "WC-FIN — Curing & Finishing" },
  { id: "WC-ASSY", label: "WC-ASSY — Palletizing & Yard" },
  { id: "WC-QC", label: "WC-QC — Quality Control Lab" },
];

export const PRODUCTION_WORK_CENTERS: readonly WorkCenterOption[] = WORK_CENTERS.filter(
  (wc) => wc.id !== ""
);
