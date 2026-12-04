import { sql } from "drizzle-orm";
import { pgTable, text, varchar, boolean, date, integer, timestamp, real, uniqueIndex, jsonb, primaryKey, serial } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const stores = pgTable("stores", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  code: text("code").notNull().unique(),
  address: text("address"),
  active: boolean("active").default(true).notNull(),
  isExternal: boolean("is_external").default(false).notNull(),
  globalPayrollNote: text("global_payroll_note"),
  openTime: text("open_time").default("06:00").notNull(),
  closeTime: text("close_time").default("22:00").notNull(),
  // Free-form body fragments that uniquely identify this store on inbound
  // invoices: utility account numbers, supply/delivery addresses, doing-
  // business-as names, etc. AP webhook scans the email body + parsed PDF
  // text for any of these strings and auto-assigns the matching storeId.
  // One-line-per-alias in the admin UI; stored as a postgres text array.
  bodyAliases: text("body_aliases").array(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertStoreSchema = createInsertSchema(stores).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertStore = z.infer<typeof insertStoreSchema>;
export type Store = typeof stores.$inferSelect;

export const candidates = pgTable("candidates", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  phone: text("phone"),
  dob: text("dob"),
  birthYear: integer("birth_year"),
  gender: text("gender"),
  nationality: text("nationality"),
  hasExperience: boolean("has_experience").default(false).notNull(),
  experience: text("experience"),
  availability: text("availability"),
  // availabilityDays: { mon: "NONE"|"MORNING"|"AFTERNOON"|"ALLDAY", tue: ..., ..., sun: ... }
  availabilityDays: jsonb("availability_days"),
  availabilityCommitment: text("availability_commitment"),
  desiredRate: text("desired_rate"),
  visaType: text("visa_type"),
  visaExpiry: text("visa_expiry"),
  visaExpiryMonth: text("visa_expiry_month"),
  interviewNotes: text("interview_notes"),
  hireDecision: text("hire_decision").default("PENDING").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertCandidateSchema = createInsertSchema(candidates).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertCandidate = z.infer<typeof insertCandidateSchema>;
export type Candidate = typeof candidates.$inferSelect;

export const employees = pgTable("employees", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  nickname: text("nickname"),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  email: text("email"),
  phone: text("phone"),
  streetAddress: text("street_address"),
  streetAddress2: text("street_address2"),
  suburb: text("suburb"),
  state: text("state"),
  postCode: text("post_code"),
  dob: text("dob"),
  gender: text("gender"),
  maritalStatus: text("marital_status"),
  visaType: text("visa_type"),
  visaSubclass: text("visa_subclass"),
  visaExpiry: text("visa_expiry"),
  workEntitlements: text("work_entitlements"),
  passportNo: text("passport_no"),
  nationality: text("nationality"),
  lastVevoCheckDate: text("last_vevo_check_date"),
  vevoUrl: text("vevo_url"),
  vevoVerifiedAt: text("vevo_verified_at"),
  vevoVerifiedBy: text("vevo_verified_by"),
  lineId: text("line_id"),
  typeOfContact: text("type_of_contact"),
  rate: text("rate"),
  contractPosition: text("contract_position"),
  fhc: text("fhc"),
  selfieUrl: text("selfie_url"),
  passportUrl: text("passport_url"),
  salaryType: text("salary_type"),
  annualLeave: text("annual_leave"),
  storeId: varchar("store_id").references(() => stores.id),
  fixedAmount: text("fixed_amount"),
  tfn: text("tfn"),
  accountName: text("account_name"),
  bsb: text("bsb"),
  accountNo: text("account_no"),
  superCompany: text("super_company"),
  superMembershipNo: text("super_membership_no"),
  persistentMemo: text("persistent_memo"),
  // Links back to the interview record that produced this employee, if any.
  candidateId: varchar("candidate_id").references(() => candidates.id),
  status: text("status").default("ACTIVE").notNull(),
  pin: text("pin"),
  role: text("role").default("EMPLOYEE").notNull(),
  canSubmitCloseForm: boolean("can_submit_close_form").default(false).notNull(),
  canManageSchedule: boolean("can_manage_schedule").default(false).notNull(),
  canApproveTimesheet: boolean("can_approve_timesheet").default(false).notNull(),
  // Ordering (set on the employee card, ADMIN only): send orders / set weekly usage. Stock counts are open to everyone in the store.
  canOrder: boolean("can_order").default(false).notNull(),
  canSetOrderUsage: boolean("can_set_order_usage").default(false).notNull(),
  // Phase B: admin/manager/staff login (email + password). EMPLOYEE-role users have null hash.
  passwordHash: text("password_hash"),
  lastLoginAt: timestamp("last_login_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertEmployeeSchema = createInsertSchema(employees).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertEmployee = z.infer<typeof insertEmployeeSchema>;
export type Employee = typeof employees.$inferSelect;

export const employeeStoreAssignments = pgTable("employee_store_assignments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  employeeId: varchar("employee_id").references(() => employees.id).notNull(),
  storeId: varchar("store_id").references(() => stores.id).notNull(),
  rate: text("rate"),
  fixedAmount: text("fixed_amount"),
  isFixedSalary: boolean("is_fixed_salary").default(false).notNull(),
  salaryDistribute: text("salary_distribute"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertEmployeeStoreAssignmentSchema = createInsertSchema(employeeStoreAssignments).omit({
  id: true,
  createdAt: true,
});

export type InsertEmployeeStoreAssignment = z.infer<typeof insertEmployeeStoreAssignmentSchema>;
export type EmployeeStoreAssignment = typeof employeeStoreAssignments.$inferSelect;

export const employeeOnboardingTokens = pgTable("employee_onboarding_tokens", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  candidateId: varchar("candidate_id").references(() => candidates.id).notNull(),
  employeeId: varchar("employee_id").references(() => employees.id),
  token: text("token").notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  usedAt: timestamp("used_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertOnboardingTokenSchema = createInsertSchema(employeeOnboardingTokens).omit({
  id: true,
  createdAt: true,
});

export type InsertOnboardingToken = z.infer<typeof insertOnboardingTokenSchema>;
export type OnboardingToken = typeof employeeOnboardingTokens.$inferSelect;

export const employeeDocuments = pgTable("employee_documents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  employeeId: varchar("employee_id").references(() => employees.id).notNull(),
  docType: text("doc_type").notNull(),
  filePath: text("file_path").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertEmployeeDocumentSchema = createInsertSchema(employeeDocuments).omit({
  id: true,
  createdAt: true,
});

export type InsertEmployeeDocument = z.infer<typeof insertEmployeeDocumentSchema>;
export type EmployeeDocument = typeof employeeDocuments.$inferSelect;

export const rosterPeriods = pgTable("roster_periods", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  storeId: varchar("store_id").references(() => stores.id).notNull(),
  startDate: text("start_date").notNull(),
  endDate: text("end_date").notNull(),
  description: text("description"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertRosterPeriodSchema = createInsertSchema(rosterPeriods).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertRosterPeriod = z.infer<typeof insertRosterPeriodSchema>;
export type RosterPeriod = typeof rosterPeriods.$inferSelect;

export const shifts = pgTable("shifts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  rosterPeriodId: varchar("roster_period_id").references(() => rosterPeriods.id).notNull(),
  storeId: varchar("store_id").references(() => stores.id).notNull(),
  employeeId: varchar("employee_id").references(() => employees.id).notNull(),
  date: text("date").notNull(),
  startTime: text("start_time").notNull(),
  endTime: text("end_time").notNull(),
  role: text("role"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertShiftSchema = createInsertSchema(shifts).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertShift = z.infer<typeof insertShiftSchema>;
export type Shift = typeof shifts.$inferSelect;

// Simple flat roster table for the Weekly Grid Roster Builder
export const rosters = pgTable("rosters", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  storeId: varchar("store_id").references(() => stores.id).notNull(),
  employeeId: varchar("employee_id").references(() => employees.id).notNull(),
  date: text("date").notNull(),
  startTime: text("start_time").notNull(),
  endTime: text("end_time").notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertRosterSchema = createInsertSchema(rosters).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertRoster = z.infer<typeof insertRosterSchema>;
export type Roster = typeof rosters.$inferSelect;

// Tracks which store+week combinations have been published to employees
export const rosterPublications = pgTable("roster_publications", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  storeId: varchar("store_id").references(() => stores.id).notNull(),
  weekStart: text("week_start").notNull(),
  publishedAt: timestamp("published_at").defaultNow().notNull(),
});

export type RosterPublication = typeof rosterPublications.$inferSelect;

export const timeLogs = pgTable("time_logs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  employeeId: varchar("employee_id").references(() => employees.id).notNull(),
  storeId: varchar("store_id").references(() => stores.id).notNull(),
  shiftId: varchar("shift_id").references(() => shifts.id),
  clockIn: timestamp("clock_in").notNull(),
  clockOut: timestamp("clock_out"),
  source: text("source").default("MANUAL").notNull(),
  adjustmentReason: text("adjustment_reason"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertTimeLogSchema = createInsertSchema(timeLogs).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertTimeLog = z.infer<typeof insertTimeLogSchema>;
export type TimeLog = typeof timeLogs.$inferSelect;

export const timesheets = pgTable("timesheets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  employeeId: varchar("employee_id").references(() => employees.id).notNull(),
  storeId: varchar("store_id").references(() => stores.id),
  periodStart: text("period_start").notNull(),
  periodEnd: text("period_end").notNull(),
  totalHours: real("total_hours").default(0).notNull(),
  status: text("status").default("PENDING").notNull(),
  managerId: varchar("manager_id"),
  approvedAt: timestamp("approved_at"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertTimesheetSchema = createInsertSchema(timesheets).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertTimesheet = z.infer<typeof insertTimesheetSchema>;
export type Timesheet = typeof timesheets.$inferSelect;

export const payrolls = pgTable("payrolls", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  employeeId: varchar("employee_id").references(() => employees.id).notNull(),
  storeId: varchar("store_id").references(() => stores.id),
  periodStart: text("period_start").notNull(),
  periodEnd: text("period_end").notNull(),
  hours: real("hours").default(0).notNull(),
  rate: real("rate").default(0).notNull(),
  fixedAmount: real("fixed_amount").default(0).notNull(),
  calculatedAmount: real("calculated_amount").default(0).notNull(),
  adjustment: real("adjustment").default(0).notNull(),
  adjustmentReason: text("adjustment_reason"),
  totalWithAdjustment: real("total_with_adjustment").default(0).notNull(),
  cashAmount: real("cash_amount").default(0).notNull(),
  bankDepositAmount: real("bank_deposit_amount").default(0).notNull(),
  taxAmount: real("tax_amount").default(0).notNull(),
  grossAmount: real("gross_amount").default(0).notNull(),
  superAmount: real("super_amount").default(0).notNull(),
  memo: text("memo"),
  isBankTransferDone: boolean("is_bank_transfer_done").default(false).notNull(),
  bankTransferDate: text("bank_transfer_date"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertPayrollSchema = createInsertSchema(payrolls).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertPayroll = z.infer<typeof insertPayrollSchema>;
export type Payroll = typeof payrolls.$inferSelect;

export const dailyClosings = pgTable("daily_closings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  storeId: varchar("store_id").references(() => stores.id).notNull(),
  date: text("date").notNull(),
  staffNames: text("staff_names"),
  previousFloat: real("previous_float").default(0).notNull(),
  salesTotal: real("sales_total").default(0).notNull(),
  cashSales: real("cash_sales").default(0).notNull(),
  cashOut: real("cash_out").default(0).notNull(),
  nextFloat: real("next_float").default(0).notNull(),
  actualCashCounted: real("actual_cash_counted").default(0).notNull(),
  differenceAmount: real("difference_amount").default(0).notNull(),
  creditAmount: real("credit_amount").default(0).notNull(),
  ubereatsAmount: real("ubereats_amount").default(0).notNull(),
  doordashAmount: real("doordash_amount").default(0).notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertDailyClosingSchema = createInsertSchema(dailyClosings).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertDailyClosing = z.infer<typeof insertDailyClosingSchema>;
export type DailyClosing = typeof dailyClosings.$inferSelect;

export const cashSalesDetails = pgTable("cash_sales_details", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  storeId: varchar("store_id").references(() => stores.id).notNull(),
  date: text("date").notNull(),
  envelopeAmount: real("envelope_amount").default(0).notNull(),
  countedAmount: real("counted_amount").default(0).notNull(),
  note100Count: integer("note_100_count").default(0).notNull(),
  note50Count: integer("note_50_count").default(0).notNull(),
  note20Count: integer("note_20_count").default(0).notNull(),
  note10Count: integer("note_10_count").default(0).notNull(),
  note5Count: integer("note_5_count").default(0).notNull(),
  coin2Count: integer("coin_2_count").default(0).notNull(),
  coin1Count: integer("coin_1_count").default(0).notNull(),
  coin050Count: integer("coin_050_count").default(0).notNull(),
  coin020Count: integer("coin_020_count").default(0).notNull(),
  coin010Count: integer("coin_010_count").default(0).notNull(),
  coin005Count: integer("coin_005_count").default(0).notNull(),
  differenceAmount: real("difference_amount").default(0).notNull(),
  memo: text("memo"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertCashSalesDetailSchema = createInsertSchema(cashSalesDetails).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertCashSalesDetail = z.infer<typeof insertCashSalesDetailSchema>;
export type CashSalesDetail = typeof cashSalesDetails.$inferSelect;

export const dailyCloseForms = pgTable("daily_close_forms", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  storeId: varchar("store_id").references(() => stores.id).notNull(),
  date: text("date").notNull(),
  submittedBy: varchar("submitted_by").references(() => employees.id),
  submitterName: text("submitter_name"),
  note100Count: integer("note_100_count").default(0).notNull(),
  note50Count: integer("note_50_count").default(0).notNull(),
  note20Count: integer("note_20_count").default(0).notNull(),
  note10Count: integer("note_10_count").default(0).notNull(),
  note5Count: integer("note_5_count").default(0).notNull(),
  coin2Count: integer("coin_2_count").default(0).notNull(),
  coin1Count: integer("coin_1_count").default(0).notNull(),
  coin050Count: integer("coin_050_count").default(0).notNull(),
  coin020Count: integer("coin_020_count").default(0).notNull(),
  coin010Count: integer("coin_010_count").default(0).notNull(),
  coin005Count: integer("coin_005_count").default(0).notNull(),
  numberOfReceipts: integer("number_of_receipts").default(0).notNull(),
  totalCalculated: real("total_calculated").default(0).notNull(),
  envelopeAmount: real("envelope_amount").default(0).notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertDailyCloseFormSchema = createInsertSchema(dailyCloseForms).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertDailyCloseForm = z.infer<typeof insertDailyCloseFormSchema>;
export type DailyCloseForm = typeof dailyCloseForms.$inferSelect;

export const suppliers = pgTable("suppliers", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull().unique(),
  abn: text("abn"),
  contactName: text("contact_name"),
  contactEmails: text("contact_emails").array(),
  email: text("email"),
  orderEmail: text("order_email"), // where orders go (Ordering screen); not an invoice sender
  phone: text("phone"),
  address: text("address"),
  bsb: text("bsb"),
  accountNumber: text("account_number"),
  notes: text("notes"),
  active: boolean("active").default(true).notNull(),
  isAutoPay: boolean("is_auto_pay").default(false).notNull(),
  // AP v2: supplier delivers to MULTIPLE stores (e.g. Escalate Hospitality Supplies).
  // When true, store detection must come from the document itself ("Invoice To"),
  // never from this supplier's invoice history. Replaces the old hardcoded
  // MULTI_STORE_SUPPLIER_IDS set in routes.ts.
  isMultiStore: boolean("is_multi_store").default(false).notNull(),
  // §7 Wave 1: default GST rate (0~100). Snapshot copied to cash_expenses + AP at entry time.
  // 0=GST-free (fresh produce, chicken shop), 50=mixed (Woolworths/Coles), 100=fully GST-applicable (drinks, Daiso).
  defaultGstRate: integer("default_gst_rate").default(0).notNull(),
  // §7 Wave 1 Day 6: gate the Daily Close cash-expense supplier picker.
  // Most suppliers are paid by bank (AP), so they shouldn't clutter the
  // mobile picker. Owner flips this on only for vendors employees actually
  // pay with till cash (Woolworths, vegetable stalls, chicken shop). The
  // "Other / Unknown" sentinel is force-seeded true.
  cashExpenseEligible: boolean("cash_expense_eligible").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertSupplierSchema = createInsertSchema(suppliers, {
  defaultGstRate: z.number().int().min(0).max(100),
}).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertSupplier = z.infer<typeof insertSupplierSchema>;
export type Supplier = typeof suppliers.$inferSelect;

export const supplierInvoices = pgTable("supplier_invoices", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  supplierId: varchar("supplier_id").references(() => suppliers.id),  // nullable: REVIEW invoices from unknown senders have no supplierId yet
  storeId: varchar("store_id").references(() => stores.id),
  invoiceNumber: text("invoice_number").notNull(),
  invoiceDate: text("invoice_date").notNull(),
  dueDate: text("due_date"),
  amount: real("amount").default(0).notNull(),
  status: text("status").default("PENDING").notNull(), // PENDING | PAID | OVERDUE | QUARANTINE | REVIEW | DELETED
  previousStatus: text("previous_status"),             // Stores original status before soft-delete (for restore)
  pdfUrl: text("pdf_url"),
  notes: text("notes"),
  // Stores extracted supplier + invoice data for REVIEW-state invoices (unknown senders)
  rawExtractedData: jsonb("raw_extracted_data"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  // NULL supplierId values don't conflict in unique indexes (PostgreSQL treats NULLs as distinct)
  supplierInvoiceUniq: uniqueIndex("supplier_invoice_supplier_number_uniq").on(table.supplierId, table.invoiceNumber),
}));

export const insertSupplierInvoiceSchema = createInsertSchema(supplierInvoices).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertSupplierInvoice = z.infer<typeof insertSupplierInvoiceSchema>;
export type SupplierInvoice = typeof supplierInvoices.$inferSelect;

export const supplierPayments = pgTable("supplier_payments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  supplierId: varchar("supplier_id").references(() => suppliers.id).notNull(),
  invoiceId: varchar("invoice_id").references(() => supplierInvoices.id).notNull(),
  paymentDate: text("payment_date").notNull(),
  amount: real("amount").default(0).notNull(),
  method: text("method"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertSupplierPaymentSchema = createInsertSchema(supplierPayments).omit({
  id: true,
  createdAt: true,
});

export type InsertSupplierPayment = z.infer<typeof insertSupplierPaymentSchema>;
export type SupplierPayment = typeof supplierPayments.$inferSelect;

// AP v2: product line items extracted from invoice PDFs (feeds future price tracking).
export const invoiceLineItems = pgTable("invoice_line_items", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  invoiceId: varchar("invoice_id").references(() => supplierInvoices.id, { onDelete: "cascade" }).notNull(),
  description: text("description").notNull(),
  sku: text("sku"),
  qty: real("qty"),
  unit: text("unit"),
  unitPrice: real("unit_price"),
  lineTotal: real("line_total").default(0).notNull(),
  gstAmount: real("gst_amount"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertInvoiceLineItemSchema = createInsertSchema(invoiceLineItems).omit({
  id: true,
  createdAt: true,
});

export type InsertInvoiceLineItem = z.infer<typeof insertInvoiceLineItemSchema>;
export type InvoiceLineItem = typeof invoiceLineItems.$inferSelect;

// PLAN 1-5: extractor bookkeeping (created in bootstrap-migrations). status: OK |
// NO_RULE | UNPARSED | ITEMS_MISMATCH | LEDGER_MISMATCH | ABN_OTHER_SUPPLIER | ABN_MISSING | NO_TEXT
export const invoiceLineItemRuns = pgTable("invoice_line_item_runs", {
  invoiceId: varchar("invoice_id").primaryKey().references(() => supplierInvoices.id, { onDelete: "cascade" }),
  pdfMd5: text("pdf_md5").notNull(),
  status: text("status").notNull(),
  family: text("family"),
  lineCount: integer("line_count").default(0).notNull(),
  parserVersion: integer("parser_version").notNull(),
  detail: text("detail"),                    // failure context: the line the parser stopped on
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Product catalogue (created in bootstrap-migrations). product_key identifies a
// supplier's product across invoices: "SKU:<code>" or "DESC:<letters+digits>".
// kind: goods | fee (surcharges, freight, rent…). source: invoice | manual.
// Same item across brands/suppliers ("Mayonnaise"), compared per kg / L / each.
export const itemGroups = pgTable("item_groups", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull().unique(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
export type ItemGroup = typeof itemGroups.$inferSelect;
// Ordering: weekly usage per store x product, and order cover per store x supplier.
export const orderingUsage = pgTable("ordering_usage", {
  storeId: varchar("store_id").references(() => stores.id).notNull(),
  productId: varchar("product_id").references(() => supplierProducts.id, { onDelete: "cascade" }).notNull(),
  termWeekly: real("term_weekly"),
  holidayWeekly: real("holiday_weekly"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => ({ pk: primaryKey({ columns: [t.storeId, t.productId] }) }));
export const orderingSupplierSettings = pgTable("ordering_supplier_settings", {
  storeId: varchar("store_id").references(() => stores.id).notNull(),
  supplierId: varchar("supplier_id").references(() => suppliers.id).notNull(),
  coverWeeks: real("cover_weeks").default(1).notNull(),
}, (t) => ({ pk: primaryKey({ columns: [t.storeId, t.supplierId] }) }));
// Ordering: latest stock count per store x product (anyone in the store may count).
export const orderingStock = pgTable("ordering_stock", {
  storeId: varchar("store_id").references(() => stores.id).notNull(),
  productId: varchar("product_id").references(() => supplierProducts.id, { onDelete: "cascade" }).notNull(),
  qty: real("qty").notNull(),
  countedBy: varchar("counted_by"),
  countedAt: timestamp("counted_at").defaultNow().notNull(),
}, (t) => ({ pk: primaryKey({ columns: [t.storeId, t.productId] }) }));
// Ordering C-3: orders sent to suppliers (status sent | failed; channel email).
export const purchaseOrders = pgTable("purchase_orders", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  storeId: varchar("store_id").references(() => stores.id).notNull(),
  supplierId: varchar("supplier_id").references(() => suppliers.id).notNull(),
  status: text("status").notNull(),
  channel: text("channel").notNull(),
  toEmail: text("to_email"),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  note: text("note"),
  error: text("error"),
  sentBy: varchar("sent_by"),
  sentAt: timestamp("sent_at"),
  invoiceId: varchar("invoice_id").references(() => supplierInvoices.id, { onDelete: "set null" }), // C-4 pairing
  matchMode: text("match_mode"), // auto | manual (manual with no invoice = "none for this order")
  deliverOn: date("deliver_on"), // the delivery day staff asked for on the order sheet
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
export const purchaseOrderLines = pgTable("purchase_order_lines", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  orderId: varchar("order_id").references(() => purchaseOrders.id, { onDelete: "cascade" }).notNull(),
  productId: varchar("product_id").references(() => supplierProducts.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  sku: text("sku"),
  unit: text("unit"),
  qty: real("qty").notNull(),
  stock: real("stock"),
});
// Inbound mail read straight from the owner's Gmail (refresh token sealed with the server secret).
export const gmailConnection = pgTable("gmail_connection", {
  id: text("id").primaryKey(),
  email: text("email"),
  refreshToken: text("refresh_token").notNull(),
  connectedAt: timestamp("connected_at").defaultNow().notNull(),
  lastPollAt: timestamp("last_poll_at"),
  lastError: text("last_error"),
  delivered: integer("delivered").default(0).notNull(),
});
// Message-IDs already taken in (Cloudmailin or Gmail), so one mail is processed once.
export const inboundMessages = pgTable("inbound_messages", {
  messageId: text("message_id").primaryKey(),
  source: text("source").notNull(),
  seenAt: timestamp("seen_at").defaultNow().notNull(),
});
// Suggested-group words the owner dismissed.
export const hiddenGroupSuggestions = pgTable("hidden_group_suggestions", {
  word: text("word").primaryKey(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const supplierProducts = pgTable("supplier_products", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  supplierId: varchar("supplier_id").references(() => suppliers.id).notNull(),
  productKey: text("product_key").notNull(),
  name: text("name").notNull(),
  nameEdited: boolean("name_edited").default(false).notNull(), // owner renamed it: invoices no longer overwrite
  nickname: text("nickname"), // what store staff call it ("Glove Small"); the supplier's name stays for orders
  rawDescription: text("raw_description"),
  sku: text("sku"),
  brand: text("brand"),
  unit: text("unit"),
  kind: text("kind").default("goods").notNull(),
  hidden: boolean("hidden").default(false).notNull(),
  source: text("source").default("invoice").notNull(),
  groupId: varchar("group_id").references(() => itemGroups.id, { onDelete: "set null" }),
  packQty: real("pack_qty"),   // owner's override; otherwise read from the name (server/packSize.ts)
  packUnit: text("pack_unit"), // kg | L | ea
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});
export type SupplierProduct = typeof supplierProducts.$inferSelect;

// Price history per product: one row per invoice line (source=invoice) or a
// price the owner entered (source=manual).
export const productPrices = pgTable("product_prices", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  productId: varchar("product_id").references(() => supplierProducts.id, { onDelete: "cascade" }).notNull(),
  priceDate: text("price_date").notNull(),
  unitPrice: real("unit_price"),
  qty: real("qty"),
  unit: text("unit"),
  lineTotal: real("line_total"),
  invoiceId: varchar("invoice_id").references(() => supplierInvoices.id, { onDelete: "set null" }),
  storeId: varchar("store_id").references(() => stores.id),
  source: text("source").default("invoice").notNull(),
  note: text("note"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
export type ProductPrice = typeof productPrices.$inferSelect;

// PLAN 6.2.2 1-3: supplier statements stored apart from invoices (created in
// bootstrap-migrations). parse_status: PARSED | NO_RULE | UNASSIGNED | GOVERNMENT.
export const supplierStatements = pgTable("supplier_statements", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  supplierId: varchar("supplier_id").references(() => suppliers.id),
  pdfHash: text("pdf_hash").notNull().unique(),
  pdfBase64: text("pdf_base64").notNull(),
  statementDate: text("statement_date"),     // printed date (can be in the future — Xero "As At")
  closingBalance: real("closing_balance"),
  family: text("family"),
  parseStatus: text("parse_status").notNull(),
  source: text("source"),
  receivedAt: timestamp("received_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
export type SupplierStatement = typeof supplierStatements.$inferSelect;

export const supplierStatementLines = pgTable("supplier_statement_lines", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  statementId: varchar("statement_id").references(() => supplierStatements.id, { onDelete: "cascade" }).notNull(),
  lineType: text("line_type").notNull(),      // INVOICE | PAYMENT | CREDIT | OPENING
  invoiceNumber: text("invoice_number"),
  lineDate: text("line_date"),
  dueDate: text("due_date"),
  amount: real("amount").default(0).notNull(),
  balance: real("balance"),
});
export type SupplierStatementLine = typeof supplierStatementLines.$inferSelect;

// §7 Wave 1: Cash expense ledger. Employees enter what they bought with petty cash;
// owner reviews and approves. GST snapshot is frozen at entry — supplier rate edits don't rewrite history (D10).
// supplier_id is always set; the D14 "Other / Unknown" flow points at a sentinel supplier seeded in bootstrap-migrations,
// so JOIN suppliers stays trivial in the §7.6 P&L bySupplier aggregation.
export const cashExpenses = pgTable("cash_expenses", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  storeId: varchar("store_id").references(() => stores.id).notNull(),
  supplierId: varchar("supplier_id").references(() => suppliers.id).notNull(),
  amount: real("amount").default(0).notNull(),
  gstAmount: real("gst_amount").default(0).notNull(),
  gstRateSnapshot: integer("gst_rate_snapshot").default(0).notNull(),
  expenseDate: text("expense_date").notNull(),
  memo: text("memo"),
  enteredBy: varchar("entered_by").references(() => employees.id),
  reviewStatus: text("review_status").default("PENDING").notNull(), // PENDING | APPROVED
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertCashExpenseSchema = createInsertSchema(cashExpenses, {
  amount: z.number().nonnegative(),
  gstAmount: z.number().nonnegative(),
  gstRateSnapshot: z.number().int().min(0).max(100),
}).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertCashExpense = z.infer<typeof insertCashExpenseSchema>;
export type CashExpense = typeof cashExpenses.$inferSelect;

// Emails from unknown senders with attachments — quarantined for manager review
export const quarantinedEmails = pgTable("quarantined_emails", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  senderEmail: text("sender_email").notNull(),
  subject: text("subject").notNull(),
  hasAttachment: boolean("has_attachment").default(false).notNull(),
  rawPayload: text("raw_payload"), // full JSON for debugging
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertQuarantinedEmailSchema = createInsertSchema(quarantinedEmails).omit({
  id: true,
  createdAt: true,
});

export type InsertQuarantinedEmail = z.infer<typeof insertQuarantinedEmailSchema>;
export type QuarantinedEmail = typeof quarantinedEmails.$inferSelect;

// Email routing rules — human-trained deterministic rules engine
// Actions: ROUTE_TO_AP | ROUTE_TO_TODO | FYI_ARCHIVE | SPAM_DROP
// Legacy: ALLOW (treated as ROUTE_TO_AP) | IGNORE (treated as SPAM_DROP)
// matchType:
//   EXACT (default)  — sender must equal `email` (full address match)
//   DOMAIN           — sender's address ends in `email` (stored as domain, e.g. "kogan.com")
//   SUBSTRING        — sender's address contains `email` anywhere (most aggressive)
// Only SPAM_DROP rules are allowed to use DOMAIN / SUBSTRING; other actions
// stay on EXACT to avoid accidentally auto-processing unrelated senders.
export const emailRoutingRules = pgTable("email_routing_rules", {
  email: text("email").primaryKey(), // normalized lowercase pattern
  action: text("action").notNull(),
  matchType: text("match_type").default("EXACT").notNull(),
  supplierName: text("supplier_name"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Rejected emails — senders not on any supplier's contact_emails whitelist.
// Whitelist-only pipeline: new emails from unknown senders are logged here so
// the admin can review who was rejected and, if a real supplier was missed,
// promote the sender's email onto a supplier record.
export const rejectedEmails = pgTable("rejected_emails", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  senderEmail: text("sender_email").notNull(),
  senderName: text("sender_name"),
  subject: text("subject").notNull(),
  body: text("body"),
  hasAttachment: boolean("has_attachment").default(false).notNull(),
  rawPayload: jsonb("raw_payload"),
  receivedAt: timestamp("received_at").defaultNow().notNull(),
  reviewed: boolean("reviewed").default(false).notNull(),
});

export const insertRejectedEmailSchema = createInsertSchema(rejectedEmails).omit({ id: true, receivedAt: true });
export type InsertRejectedEmail = z.infer<typeof insertRejectedEmailSchema>;
export type RejectedEmail = typeof rejectedEmails.$inferSelect;

// Universal Inbox — raw emails from unknown senders awaiting human routing decision
export const universalInbox = pgTable("universal_inbox", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  senderEmail: text("sender_email").notNull(),
  senderName: text("sender_name"),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  hasAttachment: boolean("has_attachment").default(false).notNull(),
  rawPayload: jsonb("raw_payload"),  // Full Cloudmailin payload — stored for re-processing
  status: text("status").default("NEEDS_ROUTING").notNull(), // 'NEEDS_ROUTING' | 'PROCESSED' | 'DROPPED'
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertUniversalInboxSchema = createInsertSchema(universalInbox).omit({ id: true, createdAt: true });
export type InsertUniversalInbox = z.infer<typeof insertUniversalInboxSchema>;
export type UniversalInboxItem = typeof universalInbox.$inferSelect;

export const insertEmailRoutingRuleSchema = createInsertSchema(emailRoutingRules).omit({
  createdAt: true,
});

export type InsertEmailRoutingRule = z.infer<typeof insertEmailRoutingRuleSchema>;
export type EmailRoutingRule = typeof emailRoutingRules.$inferSelect;

// ── AI Executive Assistant: To-Do items extracted from emails ────────────────
export const todos = pgTable("todos", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  title: text("title").notNull(),
  description: text("description"),
  sourceEmail: varchar("source_email"),
  originalSubject: varchar("original_subject"),
  originalBody: text("original_body"),
  senderEmail: varchar("sender_email"),
  dueDate: timestamp("due_date"),
  status: text("status").default("TODO").notNull(), // 'REVIEW' | 'TODO' | 'IN_PROGRESS' | 'DONE'
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertTodoSchema = createInsertSchema(todos).omit({
  id: true,
  createdAt: true,
});

export type InsertTodo = z.infer<typeof insertTodoSchema>;
export type Todo = typeof todos.$inferSelect;

export const financialTransactions = pgTable("financial_transactions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  transactionType: text("transaction_type").notNull(),
  fromStoreId: varchar("from_store_id").references(() => stores.id),
  toStoreId: varchar("to_store_id").references(() => stores.id),
  cashAmount: real("cash_amount").default(0).notNull(),
  bankAmount: real("bank_amount").default(0).notNull(),
  referenceNote: text("reference_note"),
  category: text("category"),
  executedAt: timestamp("executed_at").defaultNow().notNull(),
  executedBy: text("executed_by"),
  isBankSettled: boolean("is_bank_settled").default(false).notNull(),
});

export const insertFinancialTransactionSchema = createInsertSchema(financialTransactions).omit({
  id: true,
  executedAt: true,
});

export type InsertFinancialTransaction = z.infer<typeof insertFinancialTransactionSchema>;
export type FinancialTransaction = typeof financialTransactions.$inferSelect;

// Per-day shift timesheet submitted by employee via portal
export const shiftTimesheets = pgTable("shift_timesheets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  storeId: varchar("store_id").references(() => stores.id).notNull(),
  employeeId: varchar("employee_id").references(() => employees.id).notNull(),
  date: text("date").notNull(),
  actualStartTime: text("actual_start_time").notNull(),
  actualEndTime: text("actual_end_time").notNull(),
  status: text("status").default("PENDING").notNull(), // PENDING | APPROVED | REJECTED
  adjustmentReason: text("adjustment_reason"),
  isUnscheduled: boolean("is_unscheduled").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertShiftTimesheetSchema = createInsertSchema(shiftTimesheets).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertShiftTimesheet = z.infer<typeof insertShiftTimesheetSchema>;
export type ShiftTimesheet = typeof shiftTimesheets.$inferSelect;

// Back-pay tracking: which shift_timesheets have been applied as back-pay to which payroll.
// UNIQUE(shift_timesheet_id) prevents the same shift from being paid twice.
export const payrollBackPayItems = pgTable("payroll_back_pay_items", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  shiftTimesheetId: varchar("shift_timesheet_id").references(() => shiftTimesheets.id).notNull().unique(),
  appliedToPayrollId: varchar("applied_to_payroll_id").references(() => payrolls.id).notNull(),
  originalPeriodStart: text("original_period_start").notNull(),
  originalPeriodEnd: text("original_period_end").notNull(),
  hours: real("hours").default(0).notNull(),
  rate: real("rate").default(0).notNull(),
  // amount = notional value of the work (hours × rate), recorded for EVERY employee.
  // paidAmount = what was actually disbursed: equals amount for hourly staff, 0 for
  // fixed-salary staff (their pay doesn't change with hours — only hours are tracked).
  amount: real("amount").default(0).notNull(),
  paidAmount: real("paid_amount").default(0).notNull(),
  reason: text("reason"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertPayrollBackPayItemSchema = createInsertSchema(payrollBackPayItems).omit({
  id: true,
  createdAt: true,
});

export type InsertPayrollBackPayItem = z.infer<typeof insertPayrollBackPayItemSchema>;
export type PayrollBackPayItem = typeof payrollBackPayItems.$inferSelect;

// Director override for the timesheet-approval deadline. A cycle's approval window
// auto-closes the day after its buffer Monday (see shared/payrollCycle.ts). The
// PRESENCE of a row here = the Director has temporarily re-opened that store+cycle
// for manager approvals. Re-locking deletes the row. UNIQUE(store_id, cycle_start).
export const timesheetApprovalOverrides = pgTable("timesheet_approval_overrides", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  storeId: varchar("store_id").references(() => stores.id).notNull(),
  cycleStart: text("cycle_start").notNull(),
  unlockedBy: varchar("unlocked_by"),
  unlockedAt: timestamp("unlocked_at").defaultNow().notNull(),
}, (table) => ({
  storeCycleUniq: uniqueIndex("tao_store_cycle_uniq").on(table.storeId, table.cycleStart),
}));

export const insertTimesheetApprovalOverrideSchema = createInsertSchema(timesheetApprovalOverrides).omit({
  id: true,
  unlockedAt: true,
});

export type InsertTimesheetApprovalOverride = z.infer<typeof insertTimesheetApprovalOverrideSchema>;
export type TimesheetApprovalOverride = typeof timesheetApprovalOverrides.$inferSelect;

// §6.3.13 Singleton settings row: which employee form fields are mandatory.
// ID is fixed to 1 — application code only ever reads/writes this single row.
export const employeeFieldRequirements = pgTable("employee_field_requirements", {
  id: integer("id").primaryKey().default(1),
  requiredFields: jsonb("required_fields").$type<string[]>().notNull().default([]),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type EmployeeFieldRequirements = typeof employeeFieldRequirements.$inferSelect;

export const notices = pgTable("notices", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  title: text("title").notNull(),
  content: text("content").notNull(),
  targetStoreId: varchar("target_store_id").references(() => stores.id),
  authorId: varchar("author_id"),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertNoticeSchema = createInsertSchema(notices).omit({
  id: true,
  createdAt: true,
});

export type InsertNotice = z.infer<typeof insertNoticeSchema>;
export type Notice = typeof notices.$inferSelect;

// ─── Intercompany Settlements ──────────────────────────────────────────────
// Tracks cost-sharing obligations when a fixed-salary employee works across
// multiple stores. The "to" store paid the employee; the "from" store owes.
export const intercompanySettlements = pgTable("intercompany_settlements", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  payrollId: varchar("payroll_id").references(() => payrolls.id).notNull(),
  employeeId: varchar("employee_id").references(() => employees.id).notNull(),
  fromStoreId: varchar("from_store_id").references(() => stores.id).notNull(),
  toStoreId: varchar("to_store_id").references(() => stores.id).notNull(),
  totalAmountDue: real("total_amount_due").default(0).notNull(),
  paidInCash: real("paid_in_cash").default(0).notNull(),
  paidInBank: real("paid_in_bank").default(0).notNull(),
  status: varchar("status", { length: 20 }).default("PENDING").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  settledAt: timestamp("settled_at"),
});

export const insertIntercompanySettlementSchema = createInsertSchema(intercompanySettlements).omit({
  id: true,
  createdAt: true,
  settledAt: true,
});

export type InsertIntercompanySettlement = z.infer<typeof insertIntercompanySettlementSchema>;
export type IntercompanySettlement = typeof intercompanySettlements.$inferSelect;

export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  username: text("username").notNull().unique(),
  password: text("password").notNull(),
});

export const insertUserSchema = createInsertSchema(users).pick({
  username: true,
  password: true,
});

export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;

// ── Role-Based Access Control ─────────────────────────────────────────────────
// Roles: ADMIN | MANAGER | STAFF
export const adminPermissions = pgTable("admin_permissions", {
  role: varchar("role", { length: 20 }).notNull(),
  route: varchar("route", { length: 200 }).notNull(),
  label: text("label").notNull(),
  allowed: boolean("allowed").notNull().default(false),
}, (table) => ({
  pk: primaryKey({ columns: [table.role, table.route] }),
}));

export type AdminPermission = typeof adminPermissions.$inferSelect;
export type InsertAdminPermission = typeof adminPermissions.$inferInsert;

// ── Shopping List ──────────────────────────────────────────────────────────────

export const shoppingItems = pgTable("shopping_items", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  name: text("name").notNull(),
  category: text("category").notNull(),
  storeId: varchar("store_id").references(() => stores.id),
  selectionCount: integer("selection_count").notNull().default(0),
});

export const insertShoppingItemSchema = createInsertSchema(shoppingItems).omit({ id: true });
export type InsertShoppingItem = z.infer<typeof insertShoppingItemSchema>;
export type ShoppingItem = typeof shoppingItems.$inferSelect;

export const activeShoppingList = pgTable("active_shopping_list", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  itemId: integer("item_id").notNull().references(() => shoppingItems.id),
  storeId: varchar("store_id").references(() => stores.id),
  isCompleted: boolean("is_completed").notNull().default(false),
});

export const insertActiveShoppingListSchema = createInsertSchema(activeShoppingList).omit({ id: true });
export type InsertActiveShoppingList = z.infer<typeof insertActiveShoppingListSchema>;
export type ActiveShoppingListItem = typeof activeShoppingList.$inferSelect;

// ── Storage List ──────────────────────────────────────────────────────────────

export const storageItems = pgTable("storage_items", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  storeId: varchar("store_id").references(() => stores.id),
  name: varchar("name", { length: 255 }).notNull(),
  category: varchar("category", { length: 100 }).notNull(),
  unit: varchar("unit", { length: 50 }).default("ea"),
  currentStock: integer("current_stock"),
  lastCheckedAt: timestamp("last_checked_at"),
  lastCheckedBy: varchar("last_checked_by"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertStorageItemSchema = createInsertSchema(storageItems).omit({ id: true, createdAt: true });
export type InsertStorageItem = z.infer<typeof insertStorageItemSchema>;
export type StorageItem = typeof storageItems.$inferSelect;

export const activeStorageList = pgTable("active_storage_list", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  storeId: varchar("store_id").references(() => stores.id),
  itemId: integer("item_id").references(() => storageItems.id),
  addedBy: varchar("added_by"),
  addedAt: timestamp("added_at").defaultNow(),
});

export const insertActiveStorageListSchema = createInsertSchema(activeStorageList).omit({ id: true, addedAt: true });
export type InsertActiveStorageList = z.infer<typeof insertActiveStorageListSchema>;
export type ActiveStorageListItem = typeof activeStorageList.$inferSelect;

// ─── Shift Presets ─────────────────────────────────────────────────────────
// Per-store preset times shown as quick-fill buttons in the Roster cell editor.
export const shiftPresets = pgTable("shift_presets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  storeId: varchar("store_id").references(() => stores.id).notNull().unique(),
  fullDayStart:    text("full_day_start").notNull().default("06:30"),
  fullDayEnd:      text("full_day_end").notNull().default("18:30"),
  openShiftStart:  text("open_shift_start").notNull().default("06:30"),
  openShiftEnd:    text("open_shift_end").notNull().default("12:30"),
  closeShiftStart: text("close_shift_start").notNull().default("12:30"),
  closeShiftEnd:   text("close_shift_end").notNull().default("18:30"),
});

export const insertShiftPresetSchema = createInsertSchema(shiftPresets).omit({ id: true });
export type InsertShiftPreset = z.infer<typeof insertShiftPresetSchema>;
export type ShiftPreset = typeof shiftPresets.$inferSelect;

// Custom quick-fill buttons per store (user-defined, unlimited)
export const shiftPresetButtons = pgTable("shift_preset_buttons", {
  id: serial("id").primaryKey(),
  storeId: varchar("store_id").references(() => stores.id).notNull(),
  name: varchar("name", { length: 50 }).notNull(),
  startTime: text("start_time").notNull().default("09:00"),
  endTime: text("end_time").notNull().default("17:00"),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const insertShiftPresetButtonSchema = createInsertSchema(shiftPresetButtons).omit({ id: true });
export type InsertShiftPresetButton = z.infer<typeof insertShiftPresetButtonSchema>;
export type ShiftPresetButton = typeof shiftPresetButtons.$inferSelect;

export const storageUnits = pgTable("storage_units", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 50 }).notNull().unique(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertStorageUnitSchema = createInsertSchema(storageUnits).omit({ id: true, createdAt: true });
export type InsertStorageUnit = z.infer<typeof insertStorageUnitSchema>;
export type StorageUnit = typeof storageUnits.$inferSelect;

// ─── Store Configuration ─────────────────────────────────────────────────────

// Per-store, per-day-of-week trading hours
// dayOfWeek: "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun"
export const storeTradingHours = pgTable("store_trading_hours", {
  id: serial("id").primaryKey(),
  storeId: varchar("store_id").references(() => stores.id).notNull(),
  dayOfWeek: varchar("day_of_week", { length: 3 }).notNull(),
  openTime: text("open_time").notNull().default("09:00"),
  closeTime: text("close_time").notNull().default("21:00"),
  isClosed: boolean("is_closed").notNull().default(false),
}, (t) => [uniqueIndex("store_trading_hours_store_day_idx").on(t.storeId, t.dayOfWeek)]);

export const insertStoreTradingHoursSchema = createInsertSchema(storeTradingHours).omit({ id: true });
export type InsertStoreTradingHours = z.infer<typeof insertStoreTradingHoursSchema>;
export type StoreTradingHours = typeof storeTradingHours.$inferSelect;

// School holiday periods (global, ~4 per year in Australia)
export const schoolHolidays = pgTable("school_holidays", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 100 }).notNull(),
  startDate: text("start_date").notNull(),
  endDate: text("end_date").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertSchoolHolidaySchema = createInsertSchema(schoolHolidays).omit({ id: true, createdAt: true });
export type InsertSchoolHoliday = z.infer<typeof insertSchoolHolidaySchema>;
export type SchoolHoliday = typeof schoolHolidays.$inferSelect;

// Public holidays — storeClosures is a JSON map of { storeId: boolean }
// A store is assumed open unless explicitly set to true (closed)
export const publicHolidays = pgTable("public_holidays", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 150 }).notNull(),
  date: text("date").notNull(),
  storeClosures: jsonb("store_closures").default({}).notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertPublicHolidaySchema = createInsertSchema(publicHolidays).omit({ id: true, createdAt: true });
export type InsertPublicHoliday = z.infer<typeof insertPublicHolidaySchema>;
export type PublicHoliday = typeof publicHolidays.$inferSelect;

// Per-store recommended weekly work hours (school term vs school holidays)
export const storeRecommendedHours = pgTable("store_recommended_hours", {
  storeId: varchar("store_id").primaryKey().references(() => stores.id),
  termWeeklyHours: real("term_weekly_hours").notNull().default(38),
  holidayWeeklyHours: real("holiday_weekly_hours").notNull().default(38),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertStoreRecommendedHoursSchema = createInsertSchema(storeRecommendedHours).omit({ updatedAt: true });
export type InsertStoreRecommendedHours = z.infer<typeof insertStoreRecommendedHoursSchema>;
export type StoreRecommendedHours = typeof storeRecommendedHours.$inferSelect;

// Enforced per-store, per-season staff-hour caps for rostering. One row per
// (store, season). Replaces the advisory storeRecommendedHours at roster time;
// weekly_total_hours is seeded from storeRecommendedHours on migration.
export const storeHourCaps = pgTable("store_hour_caps", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  storeId: varchar("store_id").references(() => stores.id).notNull(),
  season: text("season").notNull(), // 'TERM' | 'HOLIDAY'
  weeklyTotalHours: real("weekly_total_hours").default(38).notNull(),
  saturdayHours: real("saturday_hours").default(0).notNull(),
  sundayHours: real("sunday_hours").default(0).notNull(),
  publicHolidayHours: real("public_holiday_hours").default(0).notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  storeSeasonUniq: uniqueIndex("shc_store_season_uniq").on(table.storeId, table.season),
}));

export const insertStoreHourCapSchema = createInsertSchema(storeHourCaps).omit({
  id: true,
  updatedAt: true,
});

export type InsertStoreHourCap = z.infer<typeof insertStoreHourCapSchema>;
export type StoreHourCap = typeof storeHourCaps.$inferSelect;

// Automation rules — recurring tasks that managers can execute with one click
// actionType: ROSTER | PAYROLL_ADJUSTMENT | FINANCE_TRANSFER
// frequency:  WEEKLY | MONTHLY_FIRST_WEEK | MONTHLY
// payload shapes:
//   ROSTER:              { storeId, startTime, endTime }
//   PAYROLL_ADJUSTMENT:  { amount, reason }
//   FINANCE_TRANSFER:    { fromStoreId, toStoreId, amount, transferType: "convert"|"remittance" }
export const automationRules = pgTable("automation_rules", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  title: varchar("title", { length: 255 }).notNull(),
  actionType: varchar("action_type", { length: 50 }).notNull(),
  frequency: varchar("frequency", { length: 50 }).notNull(),
  daysOfWeek: integer("days_of_week").array(),
  targetEmployeeId: varchar("target_employee_id").references(() => employees.id),
  targetStoreId: varchar("target_store_id").references(() => stores.id),
  payload: jsonb("payload").notNull(),
  description: text("description"),
  isActive: boolean("is_active").notNull().default(true),
  lastExecutedAt: timestamp("last_executed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertAutomationRuleSchema = createInsertSchema(automationRules).omit({ id: true, createdAt: true });
export type InsertAutomationRule = z.infer<typeof insertAutomationRuleSchema>;
export type AutomationRule = typeof automationRules.$inferSelect;

// Per-day per-store sales ledger — historical analytics surface, separate
// from `dailyClosings` (operational cash-close workflow). Imported from
// POSnet exports or future integrations; ongoing daily entries flow via
// dailyClosings and may be mirrored here later.
export const dailySales = pgTable("daily_sales", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  storeId: varchar("store_id").references(() => stores.id).notNull(),
  date: text("date").notNull(),
  cash: real("cash").default(0).notNull(),
  credit: real("credit").default(0).notNull(),
  eftpos: real("eftpos").default(0).notNull(),
  others: real("others").default(0).notNull(),
  total: real("total").default(0).notNull(),
  source: text("source").default("manual").notNull(),
  importedAt: timestamp("imported_at").defaultNow().notNull(),
}, (table) => ({
  uniqStoreDate: uniqueIndex("daily_sales_store_date_uniq").on(table.storeId, table.date),
}));

export const insertDailySalesSchema = createInsertSchema(dailySales).omit({ id: true, importedAt: true });
export type InsertDailySales = z.infer<typeof insertDailySalesSchema>;
export type DailySales = typeof dailySales.$inferSelect;

// Bearer-token sessions for both the mobile portal (PIN login, 1-day TTL) and
// the admin login (email/password, 30-day TTL). One row per active login.
// Token sent in Authorization: Bearer <token> header. login_type='PIN' for
// portal employees, 'PASSWORD' for admin/manager/staff. Rows are deleted on
// logout, on password change (force logout), or expire by expiresAt.
// Table name kept as portal_sessions for backwards compatibility (data migrated in place).
export const portalSessions = pgTable("portal_sessions", {
  token: text("token").primaryKey(),
  employeeId: varchar("employee_id").references(() => employees.id, { onDelete: "cascade" }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  loginType: text("login_type").default("PIN").notNull(),
});

export type PortalSession = typeof portalSessions.$inferSelect;
