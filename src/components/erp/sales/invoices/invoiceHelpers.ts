import { calculateFinancialBreakdown } from "@/services/financialCalculationService";

export interface InvoiceFinancialDetails {
  gross_amount: number;
  discount_rate: number;
  discount_amount: number;
  rounding_factor: number;
  dpp: number;
  ppn: number;
  pph: number;
  ppn_rate: number;
  pph_rate: number;
  total_amount: number;
  grand_total: number;
  net_payable: number;
  amount_paid: number;
  remaining: number;
}

/**
 * Computes consistent commercial invoice financial totals (gross, discount, DPP, PPN, PPh,
 * net payable, and remaining AR balance) using the canonical financialEngine breakdown.
 */
export function getInvoiceDetails(inv: any): InvoiceFinancialDetails {
  if (!inv) {
    return {
      gross_amount: 0,
      discount_rate: 0,
      discount_amount: 0,
      rounding_factor: 0,
      dpp: 0,
      ppn: 0,
      pph: 0,
      ppn_rate: 12,
      pph_rate: 0,
      total_amount: 0,
      grand_total: 0,
      net_payable: 0,
      amount_paid: 0,
      remaining: 0,
    };
  }

  const breakdown = calculateFinancialBreakdown({
    items: inv.items?.map((it: any) => ({
      qty: Number(it.qty || 1),
      unit_price: Number(it.unit_price || 0),
      subtotal: Number(it.subtotal),
    })),
    grossAmount:
      Number(inv.gross_amount) ||
      Number(inv.quotation_gross_amount) ||
      Number(inv.amount || 0),
    discountRate:
      inv.discount_rate !== undefined && inv.discount_rate !== null
        ? Number(inv.discount_rate)
        : Number(inv.quotation_discount_rate || 0),
    discountAmount:
      inv.discount_amount !== undefined &&
      inv.discount_amount !== null &&
      Number(inv.discount_amount) > 0
        ? Number(inv.discount_amount)
        : undefined,
    taxRate:
      inv.ppn_rate !== undefined && inv.ppn_rate !== null
        ? Number(inv.ppn_rate)
        : inv.quotation_tax_rate !== undefined
        ? Number(inv.quotation_tax_rate)
        : 12,
    pphRate:
      inv.pph_rate !== undefined && inv.pph_rate !== null
        ? Number(inv.pph_rate)
        : Number(inv.quotation_pph_rate || 0),
    dpp:
      inv.dpp !== undefined && Number(inv.dpp) > 0
        ? Number(inv.dpp)
        : Number(inv.quotation_dpp || 0),
    roundingFactor:
      inv.rounding_factor !== undefined &&
      inv.rounding_factor !== null &&
      Number(inv.rounding_factor) !== 0
        ? Number(inv.rounding_factor)
        : Number(inv.quotation_rounding_factor || 0),
    grandTotal:
      Number(inv.grand_total) ||
      Number(inv.total_amount) ||
      Number(inv.quotation_grand_total),
  });

  const amountPaid = Number(inv.amount_paid) || 0;
  const targetPaymentTotal =
    breakdown.pphRate > 0 ? breakdown.netPayable : breakdown.grandTotal;
  const remaining = Math.max(0, targetPaymentTotal - amountPaid);

  return {
    gross_amount: breakdown.grossAmount,
    discount_rate: breakdown.discountRate,
    discount_amount: breakdown.discountAmount,
    rounding_factor: breakdown.roundingFactor,
    dpp: breakdown.dpp,
    ppn: breakdown.ppnAmount,
    pph: breakdown.pphAmount,
    ppn_rate: breakdown.taxRate,
    pph_rate: breakdown.pphRate,
    total_amount: breakdown.grandTotal,
    grand_total: breakdown.grandTotal,
    net_payable: breakdown.netPayable,
    amount_paid: amountPaid,
    remaining,
  };
}
