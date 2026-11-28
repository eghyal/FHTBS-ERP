/**
 * Shared accounting/operational period and funding-source helpers.
 */

export function getCurrentPeriodKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getPeriodOptions(): Array<{ value: string; label: string }> {
  const now = new Date();
  const options: Array<{ value: string; label: string }> = [];
  const formatter = new Intl.DateTimeFormat("en-US", {
    month: "short",
    year: "numeric",
  });
  for (let offset = -4; offset <= 1; offset++) {
    const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    options.push({ value: key, label: `${formatter.format(d)} (${key})` });
  }
  return options;
}

export function getSourceLabel(source?: string): string {
  const s = String(source || "").toUpperCase();
  if (s === "PETTY_CASH_1109") return "Petty Cash (1109)";
  if (s === "ACCRUAL_2107") return "Accrual (2107)";
  return "Bank (1101)";
}
