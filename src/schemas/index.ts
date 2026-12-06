import { z } from "zod";

// --- FINANCIAL TRANSACTION SCHEMAS ---

export const JournalLineSchema = z.object({
  id: z.string().optional(),
  account_code: z.string().min(1, "Account code is required"),
  account_name: z.string().min(1, "Account name is required"),
  debit: z.number().min(0, "Debit cannot be negative"),
  credit: z.number().min(0, "Credit cannot be negative"),
  memo: z.string().optional().default(""),
});

export const CreateJournalEntrySchema = z.object({
  entry_date: z.string().min(1, "Journal date is required"),
  reference_number: z.string().optional().default(""),
  description: z.string().min(1, "Journal description is required"),
  category: z.string().optional().default("GENERAL"),
  allow_soft_lock_adjustment: z.boolean().optional().default(false),
  lines: z.array(JournalLineSchema).min(2, "Journal must have at least 2 lines (Debit & Credit)"),
}).refine((data) => {
  const totalDebit = data.lines.reduce((sum, line) => sum + (Number(line.debit) || 0), 0);
  const totalCredit = data.lines.reduce((sum, line) => sum + (Number(line.credit) || 0), 0);
  return Math.abs(totalDebit - totalCredit) < 0.01;
}, {
  message: "Total Debit must balance with Total Credit",
  path: ["lines"],
});

export const InvoicePaymentSchema = z.object({
  invoice_id: z.string().optional(),
  pin: z.string().min(1, "Daily authorization PIN is required"),
  amount: z.number().positive("Payment amount must be greater than 0").optional(),
  payment_method: z.string().optional().default("BANK TRANSFER"),
  bank_account_code: z.string().optional(),
  payment_date: z.string().optional(),
  reference_number: z.string().optional(),
  notes: z.string().optional(),
});

export const ExpenseTransactionSchema = z.object({
  pin: z.string().min(1, "Daily authorization PIN is required"),
  amount: z.number().positive("Expense amount must be greater than 0"),
  category: z.enum(
    ["UTILITIES", "UNEXPECTED", "CONSUMABLE", "TRANSPORTATION", "MAINTENANCE", "RND", "OTHERS"],
    {
      message:
        "Expense category must be UTILITIES, UNEXPECTED, CONSUMABLE, TRANSPORTATION, MAINTENANCE, RND, or OTHERS",
    }
  ),
  coa_code: z.string().optional(),
  department: z.string().optional().default("FINANCE"),
  title: z.string().optional().default(""),
  expense_date: z.string().optional(),
  posting_date: z.string().optional(),
  payment_method: z.string().optional().default("BANK TRANSFER"),
  payment_source: z.enum(["BANK_1101", "PETTY_CASH_1109", "ACCRUAL_2107"]).optional().default("BANK_1101"),
  settlement_mode: z.enum(["IMMEDIATE_CASH", "ACCRUE_2107"]).optional().default("IMMEDIATE_CASH"),
  dpp_amount: z.number().min(0).optional(),
  vat_in_amount: z.number().min(0).optional().default(0),
  wht_amount: z.number().min(0).optional().default(0),
  tax_scheme: z.string().optional().default("NON_PKP"),
  vendor_name: z.string().optional().default(""),
  invoice_number: z.string().optional().default(""),
  attachment_url: z.string().optional().default(""),
  notes: z.string().optional().default(""),
});

export const COAAccountSchema = z.object({
  code: z.string().min(1, "Account code is required").max(30),
  name: z.string().min(1, "Account name is required").max(100),
  category: z.enum(["ASSET", "LIABILITY", "EQUITY", "REVENUE", "EXPENSE"], {
    message: "Account category must be ASSET, LIABILITY, EQUITY, REVENUE, or EXPENSE",
  }),
  type: z.string().min(1, "Account type is required"),
  normal_balance: z.enum(["DEBIT", "CREDIT"]).default("DEBIT"),
  description: z.string().optional().default(""),
  parent_code: z.string().nullable().optional(),
});

export const FinanceDisbursementSchema = z.object({
  recipient_name: z.string().min(1, "Recipient name is required"),
  amount: z.number().positive("Disbursement amount must be greater than 0"),
  category: z.string().min(1, "Category is required"),
  account_code: z.string().min(1, "Source cash/bank account is required"),
  expense_account_code: z.string().min(1, "Target expense account is required"),
  payment_date: z.string().min(1, "Payment date is required"),
  notes: z.string().optional().default(""),
});

// --- INVENTORY TRANSACTION SCHEMAS ---

export const StockAdjustmentSchema = z.object({
  item_id: z.string().min(1, "Item ID is required"),
  warehouse_id: z.string().optional().default("MAIN"),
  adjustment_type: z.enum(["INCREASE", "DECREASE", "SET"], {
    message: "Adjustment type must be INCREASE, DECREASE, or SET",
  }),
  quantity: z.number().positive("Adjustment quantity must be greater than 0"),
  reason: z.string().min(1, "Stock adjustment reason is required"),
  cost_per_unit: z.number().min(0).optional().default(0),
});

export const StockTransferSchema = z.object({
  item_id: z.string().min(1, "Item ID is required"),
  source_warehouse_id: z.string().min(1, "Source warehouse is required"),
  target_warehouse_id: z.string().min(1, "Target warehouse is required"),
  quantity: z.number().positive("Transfer quantity must be greater than 0"),
  notes: z.string().optional().default(""),
}).refine((data) => data.source_warehouse_id !== data.target_warehouse_id, {
  message: "Target warehouse cannot be the same as source warehouse",
  path: ["target_warehouse_id"],
});

export const CreateInventoryItemSchema = z.object({
  item_code: z.string().min(1, "Item code is required").max(50),
  name: z.string().min(1, "Item name is required").max(200),
  type: z.enum(["RAW", "WIP", "FG", "CONSUMABLE", "ASSET"]).default("RAW"),
  uom: z.string().min(1, "Unit of Measure (UOM) is required").default("PCS"),
  dimension: z.string().optional().nullable(),
  spec: z.string().optional().nullable(),
  unit_price: z.number().min(0, "Unit price cannot be negative").default(0),
  min_stock: z.number().min(0).default(0),
  reorder_point: z.number().min(0).default(0),
  lead_time_days: z.number().min(0).default(0),
  warehouse_id: z.string().optional().default("MAIN"),
  initial_stock: z.number().min(0).optional().default(0),
});

export const UpdateInventoryItemSchema = CreateInventoryItemSchema.partial();

// --- WAREHOUSE LOCATION & ASSET TRACKING SCHEMAS ---

export const WarehouseLocationTypeEnum = z.enum([
  "warehouse",
  "zone",
  "rack",
  "bin",
  "staging",
  "quarantine",
  "wip",
  "incoming",
]);

export const CreateWarehouseLocationSchema = z.object({
  parent_id: z.string().trim().min(1).nullable().optional(),
  code: z.string().trim().min(1, "Location code is required").max(50),
  name: z.string().trim().min(1, "Location name is required").max(120),
  location_type: WarehouseLocationTypeEnum,
  capacity_notes: z.string().max(500).nullable().optional(),
});

export const UpdateWarehouseLocationSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  parent_id: z.string().trim().min(1).nullable().optional(),
  is_active: z.union([z.boolean(), z.number().int().min(0).max(1)]).optional(),
  capacity_notes: z.string().max(500).nullable().optional(),
  location_type: WarehouseLocationTypeEnum.optional(),
});

export const LocationStockTransferSchema = z
  .object({
    item_id: z.string().trim().min(1, "Item ID is required"),
    from_location_id: z.string().trim().min(1, "Source location is required"),
    to_location_id: z.string().trim().min(1, "Destination location is required"),
    qty: z.number().positive("Transfer quantity must be greater than 0"),
    serial_or_lot_id: z.string().trim().min(1).nullable().optional(),
    reference_no: z.string().trim().min(1, "Reference number is required"),
    reason_code: z.string().trim().max(100).nullable().optional(),
    grn_id: z.string().trim().min(1).nullable().optional(),
  })
  .refine((data) => data.from_location_id !== data.to_location_id, {
    message: "Destination location cannot be the same as source location",
    path: ["to_location_id"],
  });

export const StockDisposeSchema = z.object({
  item_id: z.string().trim().min(1, "Item ID is required"),
  location_id: z.string().trim().min(1, "Location ID is required"),
  qty: z.number().positive("Disposal quantity must be greater than 0"),
  instance_id: z.string().trim().min(1).nullable().optional(),
  movement_type: z.enum(["SCRAP", "DISPOSE"]),
  reason_code: z.string().trim().min(1, "Reason code is required").max(100),
  reference_no: z.string().trim().min(1, "Reference number is required").max(100),
});

export const RegisterItemInstanceSchema = z.object({
  item_id: z.string().trim().min(1, "Item ID is required"),
  serial_number: z.string().trim().min(1, "Serial number is required").max(120),
  asset_code: z.string().trim().max(80).nullable().optional(),
  location_id: z.string().trim().min(1).default("LOC-MAIN-STORAGE"),
  status: z
    .enum(["available", "reserved", "quarantine", "in_transit", "consumed", "scrapped", "disposed"])
    .optional()
    .default("available"),
  reference_no: z.string().trim().max(120).nullable().optional(),
});

export const WarehouseLayoutCellInputSchema = z.object({
  col_x: z.number().int().min(0).max(31),
  row_y: z.number().int().min(0).max(31),
  cell_type: z.enum([
    "empty",
    "aisle",
    "pathway",
    "rack",
    "incoming",
    "serviceable",
    "custom",
    "gate",
    "quarantine",
    "wip",
    "staging",
  ]),
  label: z.string().trim().max(40).nullable().optional(),
  zone_color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable()
    .optional(),
  rack_levels: z.number().int().min(1).max(6).optional().default(4),
  orientation: z.enum(["NS", "EW"]).optional().default("NS"),
});

export const SaveWarehouseLayoutSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  grid_cols: z.number().int().min(4).max(32),
  grid_rows: z.number().int().min(4).max(32),
  cell_size_m: z.number().min(1.2).max(8).optional().default(2.4),
  default_rack_levels: z.number().int().min(1).max(6).optional().default(4),
  cells: z.array(WarehouseLayoutCellInputSchema).max(1024),
});


