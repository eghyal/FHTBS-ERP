import { safeExec } from "./runner.ts";

export function runFinanceAndAccountingMigrations(db: any) {
  db.exec(`
      CREATE TABLE IF NOT EXISTS journal_entries (
        id TEXT PRIMARY KEY,
        entry_number TEXT UNIQUE NOT NULL,
        entry_date DATETIME DEFAULT CURRENT_TIMESTAMP,
        reference_type TEXT NOT NULL,
        reference_id TEXT,
        reference_number TEXT,
        description TEXT NOT NULL,
        total_debit REAL DEFAULT 0,
        total_credit REAL DEFAULT 0,
        status TEXT DEFAULT 'POSTED',
        created_by TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS journal_entry_lines (
        id TEXT PRIMARY KEY,
        entry_id TEXT NOT NULL,
        account_code TEXT NOT NULL,
        account_name TEXT NOT NULL,
        debit REAL DEFAULT 0,
        credit REAL DEFAULT 0,
        memo TEXT,
        FOREIGN KEY (entry_id) REFERENCES journal_entries(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS project_financial_summaries (
        project_id TEXT PRIMARY KEY,
        total_revenue REAL DEFAULT 0,
        total_bom_cost REAL DEFAULT 0,
        total_labor_cost REAL DEFAULT 0,
        total_overhead_cost REAL DEFAULT 0,
        total_cogs REAL DEFAULT 0,
        gross_profit REAL DEFAULT 0,
        gross_margin_pct REAL DEFAULT 0,
        material_cogs REAL DEFAULT 0,
        full_cogs REAL DEFAULT 0,
        gross_profit_material REAL DEFAULT 0,
        gross_margin_material_pct REAL DEFAULT 0,
        gross_profit_full REAL DEFAULT 0,
        gross_margin_full_pct REAL DEFAULT 0,
        last_updated DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (project_id) REFERENCES projects(id)
      );
      
      CREATE TABLE IF NOT EXISTS finance_monthly_summaries (
        month_year TEXT PRIMARY KEY, -- e.g. "Aug 26"
        revenue REAL DEFAULT 0,
        tax REAL DEFAULT 0,
        cogs REAL DEFAULT 0,
        material_cogs REAL DEFAULT 0,
        labor_cogs REAL DEFAULT 0,
        opex REAL DEFAULT 0,
        profit REAL DEFAULT 0,
        last_updated DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      
      CREATE TABLE IF NOT EXISTS finance_global_summary (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        total_receivable REAL DEFAULT 0,
        total_payable REAL DEFAULT 0,
        total_billed REAL DEFAULT 0,
        total_revenue_realized REAL DEFAULT 0,
        total_tax_collected REAL DEFAULT 0,
        total_cogs REAL DEFAULT 0,
        total_material_cogs REAL DEFAULT 0,
        total_labor_cogs REAL DEFAULT 0,
        total_opex REAL DEFAULT 0,
        gross_margin REAL DEFAULT 0,
        net_profit REAL DEFAULT 0,
        operating_margin REAL DEFAULT 0,
        last_updated DATETIME DEFAULT CURRENT_TIMESTAMP
      );
  `);
    safeExec(db, `
      CREATE TABLE IF NOT EXISTS bank_accounts (
        id TEXT PRIMARY KEY,
        bank_name TEXT NOT NULL,
        account_number TEXT NOT NULL,
        account_holder TEXT NOT NULL,
        branch TEXT,
        account_type TEXT DEFAULT 'OPERATIONAL',
        currency TEXT DEFAULT 'IDR',
        balance REAL DEFAULT 0,
        is_primary INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);

    safeExec(db, "ALTER TABLE notice_to_down_processes ADD COLUMN description TEXT;");
    safeExec(db, "ALTER TABLE notice_to_down_processes ADD COLUMN photo_urls TEXT;");
    safeExec(db, "ALTER TABLE ndps ADD COLUMN bop_id TEXT;");
    safeExec(db, "ALTER TABLE ndps ADD COLUMN station_id TEXT;");
    db.prepare(
      `
      CREATE TABLE IF NOT EXISTS finance_transactions (
        id TEXT PRIMARY KEY,
        transaction_date DATETIME DEFAULT CURRENT_TIMESTAMP,
        type TEXT NOT NULL CHECK(type IN ('IN', 'OUT')),
        category TEXT NOT NULL CHECK(category IN ('RECEIVABLE', 'PAYABLE', 'PAYROLL', 'GENERAL', 'CONSUMABLE', 'OTHERS', 'TRANSPORTATION')),
        reference_id TEXT,
        amount REAL NOT NULL,
        payment_method TEXT,
        notes TEXT,
        created_by TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `,
    ).run();

    db.prepare(
      `
      CREATE TABLE IF NOT EXISTS accounting_periods (
        id TEXT PRIMARY KEY,
        period_key TEXT UNIQUE NOT NULL, -- e.g. "2026-09"
        period_name TEXT NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        status TEXT CHECK(status IN ('OPEN', 'SOFT_LOCKED', 'HARD_CLOSED')) DEFAULT 'OPEN',
        locked_by TEXT,
        locked_at DATETIME,
        closed_by TEXT,
        closed_at DATETIME,
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `,
    ).run();

    db.prepare(
      `
      CREATE TABLE IF NOT EXISTS chart_of_accounts (
        id TEXT PRIMARY KEY,
        code TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        category TEXT NOT NULL CHECK(category IN ('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE')),
        type TEXT DEFAULT 'CURRENT',
        normal_balance TEXT CHECK(normal_balance IN ('DEBIT', 'CREDIT')) DEFAULT 'DEBIT',
        description TEXT,
        is_active INTEGER DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `,
    ).run();

    // Finance Rollup COGS breakdown (Material vs Full)
    safeExec(db, "ALTER TABLE finance_global_summary ADD COLUMN total_material_cogs REAL DEFAULT 0;");
    safeExec(db, "ALTER TABLE finance_global_summary ADD COLUMN total_labor_cogs REAL DEFAULT 0;");
    safeExec(db, "ALTER TABLE finance_monthly_summaries ADD COLUMN material_cogs REAL DEFAULT 0;");
    safeExec(db, "ALTER TABLE finance_monthly_summaries ADD COLUMN labor_cogs REAL DEFAULT 0;");

    // Accounting Period Reopen Governance metadata
    safeExec(db, "ALTER TABLE accounting_periods ADD COLUMN reopened_by TEXT;");
    safeExec(db, "ALTER TABLE accounting_periods ADD COLUMN reopened_at DATETIME;");
    safeExec(db, "ALTER TABLE accounting_periods ADD COLUMN reopen_reason TEXT;");
    safeExec(db, "ALTER TABLE accounting_periods ADD COLUMN reopen_count INTEGER DEFAULT 0;");

    // Required Items Checklist & Evidence Upload Platform per Accounting Period
    db.prepare(`
      CREATE TABLE IF NOT EXISTS closing_required_items (
        id TEXT PRIMARY KEY,
        period_key TEXT NOT NULL,
        item_code TEXT NOT NULL,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT,
        assigned_role TEXT DEFAULT 'FINANCE',
        requirement_type TEXT CHECK(requirement_type IN ('AUTO_GATE', 'UPLOAD_AND_FORM', 'FORM_ONLY')) DEFAULT 'UPLOAD_AND_FORM',
        is_required INTEGER DEFAULT 1,
        due_day INTEGER DEFAULT 24,
        status TEXT CHECK(status IN ('PENDING', 'SUBMITTED', 'VERIFIED', 'REJECTED')) DEFAULT 'PENDING',
        form_schema_json TEXT DEFAULT '[]',
        payload_json TEXT DEFAULT '{}',
        attachment_urls_json TEXT DEFAULT '[]',
        system_diagnostic_json TEXT DEFAULT '{}',
        submitted_by TEXT,
        submitted_at DATETIME,
        verified_by TEXT,
        verified_at DATETIME,
        rejection_reason TEXT,
        sort_order INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(period_key, item_code)
      );
    `).run();

    safeExec(db, "CREATE INDEX IF NOT EXISTS idx_closing_req_period ON closing_required_items(period_key);");

    // Immutable Sealed Closing Snapshots for HARD_CLOSED periods
    db.prepare(`
      CREATE TABLE IF NOT EXISTS closing_snapshots (
        id TEXT PRIMARY KEY,
        period_key TEXT NOT NULL,
        version INTEGER DEFAULT 1,
        status TEXT DEFAULT 'SEALED',
        summary_json TEXT NOT NULL,
        pnl_json TEXT NOT NULL,
        trial_balance_json TEXT NOT NULL,
        prq_summary_json TEXT NOT NULL,
        checklist_manifest_json TEXT NOT NULL,
        tax_bank_summary_json TEXT NOT NULL,
        sealed_by TEXT NOT NULL,
        sealed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        notes TEXT
      );
    `).run();

    safeExec(db, "CREATE INDEX IF NOT EXISTS idx_closing_snap_period ON closing_snapshots(period_key);");

    // Unified Operational Expenses (OPEX) Request & Approval Ledger
    db.prepare(`
      CREATE TABLE IF NOT EXISTS operational_expenses (
        id TEXT PRIMARY KEY,
        expense_number TEXT UNIQUE NOT NULL,
        period_key TEXT NOT NULL,
        expense_date TEXT NOT NULL,
        posting_date TEXT,
        department TEXT NOT NULL DEFAULT 'UMUM',
        category TEXT NOT NULL,
        coa_code TEXT,
        request_mode TEXT DEFAULT 'DIRECT_OPEX',
        payment_source TEXT DEFAULT 'BANK_1101',
        dpp_amount REAL,
        vat_in_amount REAL DEFAULT 0,
        wht_amount REAL DEFAULT 0,
        tax_scheme TEXT DEFAULT 'NON_PKP',
        vendor_name TEXT,
        invoice_number TEXT,
        pr_id TEXT,
        pr_number TEXT,
        title TEXT NOT NULL,
        amount REAL NOT NULL,
        payment_method TEXT DEFAULT 'BANK TRANSFER',
        status TEXT CHECK(status IN ('DRAFTED', 'REVISION', 'PENDING_FINANCE', 'ACCRUED', 'APPROVED_PAID', 'REJECTED', 'VOIDED')) DEFAULT 'PENDING_FINANCE',
        requested_by TEXT NOT NULL,
        requested_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        revision_note TEXT,
        revised_by TEXT,
        revised_at DATETIME,
        dept_authorized_by TEXT,
        dept_authorized_at DATETIME,
        dept_authorized_doc TEXT,
        approved_by TEXT,
        approved_at DATETIME,
        rejection_reason TEXT,
        finance_tx_id TEXT,
        journal_entry_number TEXT,
        settled_tx_id TEXT,
        settled_journal_number TEXT,
        voided_by TEXT,
        voided_at DATETIME,
        void_reason TEXT,
        reversal_journal_number TEXT,
        attachment_url TEXT,
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `).run();

    // Ensure legacy columns exist before table rebuild check
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN coa_code TEXT;");
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN pr_id TEXT;");
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN pr_number TEXT;");

    // Migrate existing operational_expenses table if it lacks DRAFTED / REVISION / ACCRUED / VOIDED in CHECK constraint
    try {
      const tblSqlRow = db
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'operational_expenses'")
        .get() as { sql?: string } | undefined;
      if (
        tblSqlRow?.sql &&
        (tblSqlRow.sql.includes("CHECK(category IN") ||
          !tblSqlRow.sql.includes("'VOIDED'") ||
          !tblSqlRow.sql.includes("'ACCRUED'") ||
          !tblSqlRow.sql.includes("'DRAFTED'") ||
          !tblSqlRow.sql.includes("'REVISION'"))
      ) {
        const existingCols = (
          db.prepare("PRAGMA table_info(operational_expenses)").all() as Array<{ name: string }>
        ).map((c) => c.name);
        const targetCols = [
          "id",
          "expense_number",
          "period_key",
          "expense_date",
          "posting_date",
          "department",
          "category",
          "coa_code",
          "request_mode",
          "payment_source",
          "dpp_amount",
          "vat_in_amount",
          "wht_amount",
          "tax_scheme",
          "vendor_name",
          "invoice_number",
          "pr_id",
          "pr_number",
          "title",
          "amount",
          "payment_method",
          "status",
          "requested_by",
          "requested_at",
          "revision_note",
          "revised_by",
          "revised_at",
          "dept_authorized_by",
          "dept_authorized_at",
          "dept_authorized_doc",
          "approved_by",
          "approved_at",
          "rejection_reason",
          "finance_tx_id",
          "journal_entry_number",
          "settled_tx_id",
          "settled_journal_number",
          "voided_by",
          "voided_at",
          "void_reason",
          "reversal_journal_number",
          "attachment_url",
          "notes",
          "created_at",
          "updated_at",
        ].filter((c) => existingCols.includes(c));

        const colListSql = targetCols.join(", ");

        db.exec(`
          DROP TABLE IF EXISTS operational_expenses_v4;
          CREATE TABLE operational_expenses_v4 (
            id TEXT PRIMARY KEY,
            expense_number TEXT UNIQUE NOT NULL,
            period_key TEXT NOT NULL,
            expense_date TEXT NOT NULL,
            posting_date TEXT,
            department TEXT NOT NULL DEFAULT 'UMUM',
            category TEXT NOT NULL,
            coa_code TEXT,
            request_mode TEXT DEFAULT 'DIRECT_OPEX',
            payment_source TEXT DEFAULT 'BANK_1101',
            dpp_amount REAL,
            vat_in_amount REAL DEFAULT 0,
            wht_amount REAL DEFAULT 0,
            tax_scheme TEXT DEFAULT 'NON_PKP',
            vendor_name TEXT,
            invoice_number TEXT,
            pr_id TEXT,
            pr_number TEXT,
            title TEXT NOT NULL,
            amount REAL NOT NULL,
            payment_method TEXT DEFAULT 'BANK TRANSFER',
            status TEXT CHECK(status IN ('DRAFTED', 'REVISION', 'PENDING_FINANCE', 'ACCRUED', 'APPROVED_PAID', 'REJECTED', 'VOIDED')) DEFAULT 'PENDING_FINANCE',
            requested_by TEXT NOT NULL,
            requested_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            revision_note TEXT,
            revised_by TEXT,
            revised_at DATETIME,
            dept_authorized_by TEXT,
            dept_authorized_at DATETIME,
            dept_authorized_doc TEXT,
            approved_by TEXT,
            approved_at DATETIME,
            rejection_reason TEXT,
            finance_tx_id TEXT,
            journal_entry_number TEXT,
            settled_tx_id TEXT,
            settled_journal_number TEXT,
            voided_by TEXT,
            voided_at DATETIME,
            void_reason TEXT,
            reversal_journal_number TEXT,
            attachment_url TEXT,
            notes TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
          );
          INSERT OR IGNORE INTO operational_expenses_v4 (${colListSql})
          SELECT ${colListSql} FROM operational_expenses;
          DROP TABLE operational_expenses;
          ALTER TABLE operational_expenses_v4 RENAME TO operational_expenses;
        `);
      }
    } catch {
      // Ignore if migration already applied
    }

    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN posting_date TEXT;");
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN request_mode TEXT DEFAULT 'DIRECT_OPEX';");
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN payment_source TEXT DEFAULT 'BANK_1101';");
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN dpp_amount REAL;");
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN vat_in_amount REAL DEFAULT 0;");
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN wht_amount REAL DEFAULT 0;");
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN tax_scheme TEXT DEFAULT 'NON_PKP';");
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN vendor_name TEXT;");
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN invoice_number TEXT;");
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN revision_note TEXT;");
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN revised_by TEXT;");
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN revised_at DATETIME;");
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN dept_authorized_by TEXT;");
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN dept_authorized_at DATETIME;");
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN dept_authorized_doc TEXT;");
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN settled_tx_id TEXT;");
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN settled_journal_number TEXT;");
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN voided_by TEXT;");
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN voided_at DATETIME;");
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN void_reason TEXT;");
    safeExec(db, "ALTER TABLE operational_expenses ADD COLUMN reversal_journal_number TEXT;");
    safeExec(db, "CREATE INDEX IF NOT EXISTS idx_opex_period_status ON operational_expenses(period_key, status);");
    safeExec(db, "CREATE INDEX IF NOT EXISTS idx_opex_pr_id ON operational_expenses(pr_id);");

    // Purchase Order vendor bill verification & non-stock OPEX COA tracking
    safeExec(db, "ALTER TABLE purchase_orders ADD COLUMN bill_verified_at DATETIME;");
    safeExec(db, "ALTER TABLE purchase_orders ADD COLUMN bill_verified_by TEXT;");
    safeExec(db, "ALTER TABLE purchase_orders ADD COLUMN bill_journal_entry_number TEXT;");
    safeExec(db, "ALTER TABLE purchase_orders ADD COLUMN expense_coa_code TEXT;");
    safeExec(db, "ALTER TABLE purchase_orders ADD COLUMN payment_source TEXT DEFAULT 'BANK_1101';");

    // Ensure COA 1109, 2107, 2108, 6104–6107 exist
    safeExec(db, `
      INSERT OR IGNORE INTO chart_of_accounts (id, code, name, category, type, normal_balance, description)
      VALUES
        ('COA-1109', '1109', 'Kas Kecil Operasional (Petty Cash)', 'ASSET', 'CURRENT', 'DEBIT', 'Dana kas kecil tunai untuk pengeluaran harian bernilai kecil'),
        ('COA-2107', '2107', 'Beban Yang Masih Harus Dibayar (Accrued Expenses)', 'LIABILITY', 'CURRENT', 'CREDIT', 'Akrual biaya operasional periode berjalan yang belum dibayar atau tagihan akhir bulan'),
        ('COA-2108', '2108', 'Hutang Pajak Vendor PPh 23 / PPh 4(2) (Vendor WHT Payable)', 'LIABILITY', 'CURRENT', 'CREDIT', 'Potongan PPh 23 / PPh 4(2) atas tagihan jasa/sewa vendor yang wajib disetor ke negara'),
        ('COA-6104', '6104', 'Beban Utilitas Listrik, Air & Internet (Utilities)', 'EXPENSE', 'OPERATING', 'DEBIT', 'Tagihan listrik PLN, PDAM, internet, dan telekomunikasi'),
        ('COA-6105', '6105', 'Beban Operasional Tak Terduga (Unexpected Opex)', 'EXPENSE', 'OPERATING', 'DEBIT', 'Pengeluaran operasional darurat dan biaya tak terduga'),
        ('COA-6106', '6106', 'Beban Pemeliharaan Mesin, Tooling & Pabrik (Maintenance & Plant)', 'EXPENSE', 'OPERATING', 'DEBIT', 'Pemeliharaan mesin, cetakan/mould, tooling, dan fasilitas pabrik'),
        ('COA-6107', '6107', 'Beban Riset, Pengembangan & Uji Lab (R&D & Prototype)', 'EXPENSE', 'OPERATING', 'DEBIT', 'Riset produk, uji laboratorium, dan pengembangan prototipe');
    `);
}
