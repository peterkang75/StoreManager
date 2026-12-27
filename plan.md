---
## MANDATORY POST-TASK CHECKLIST
This checklist MUST be completed after every coding task before marking done.
Report each item as PASS / FAIL / WARNING with file and line reference.

1. API REGISTRATION: Every new endpoint in storage.ts is registered in routes.ts with correct HTTP method.
2. SCHEMA-STORAGE SYNC: Every new table in schema.ts has methods in IStorage interface AND DatabaseStorage implementation.
3. FRONTEND-BACKEND CONTRACT: Every fetch() or apiRequest() in frontend points to an endpoint that exists in routes.ts.
4. TYPE SAFETY: No TypeScript errors. No undefined field access without null checks.
5. DATE HANDLING: No toISOString().slice(0,10) in new code. Use toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" }).
6. PROTECTED FILES: vite.ts, drizzle.config.ts, package.json were NOT modified.
7. DB MIGRATION: If schema.ts was modified, db:push was executed successfully.
8. PLAN.MD SYNC — update ALL of the following sections that are affected by this task.
   Do not skip any section. Vague or partial updates are not acceptable.

   SECTION 2.x (Database Schema tables):
   - Every new table added to schema.ts MUST appear in the correct Section 2.x table
     with its full field list and a clear Notes description.
   - If the table fits an existing section (e.g. 2.7 Operational Utilities), add it there.
   - If it does not fit, create a new subsection.

   SECTION 3.x (Implemented Modules & Features):
   - Every new feature or module MUST be documented under the correct Phase section.
   - Mark status clearly: ✅ COMPLETE / IN PROGRESS / ❌ NOT IMPLEMENTED.
   - Include enough detail that another developer could understand what was built
     without reading the code.

   SECTION 4 (API Endpoints):
   - Every new API endpoint registered in routes.ts MUST be added to the correct
     table in Section 4 with Method, Path, and Description.
   - This is non-negotiable. Missing endpoints in Section 4 = incomplete task.

   SECTION 5 (Known Constraints & Conventions):
   - If this task introduces a new architectural rule, convention, or constraint,
     add it to Section 5.

   SECTION 6 (Next Steps / Action Plan):
   - Mark completed items with [x] and ✅ COMPLETE.
   - Move newly started items to IN PROGRESS.
   - Add any newly identified follow-up tasks as [ ] items.
---

# Multi-Store Business Management System — Master Plan

> **Business context:** Australian retail/hospitality group operating multiple stores (Sushi, Sandwich, Meat, PYC, Holdings, Head Office).  
> **Roster & Employee Portal** features are scoped to **Sushi + Sandwich stores only**.  
> **Admin UI** labels/buttons in English; guidance/subtitle text in Korean.  
> **Employee Portal (mobile)** is English only.

---

## 1. Tech Stack & Architecture

| Layer | Technology |
|---|---|
| Frontend | React 18, TypeScript, Vite |
| UI Components | Shadcn UI, Tailwind CSS, Lucide React icons |
| Routing (frontend) | Wouter |
| Server State | TanStack Query v5 |
| Forms | React Hook Form + Zod resolver |
| Backend | Node.js, Express, TypeScript (tsx) |
| ORM | Drizzle ORM |
| Database | PostgreSQL (Neon serverless) |
| AI / LLM | OpenAI GPT-4o (invoice parsing) |
| PDF extraction | `pdftotext` CLI (via `spawnSync`) |
| Email inbound | Cloudmailin webhook → Gmail forwarding |
| File uploads | Multer (multipart), base64 for webhook |
| Session (portal) | localStorage key `ep_session_v5` (auto-migrated from legacy `ep_session_v4` sessionStorage) |

### Directory structure (key paths)

```
/
├── client/src/
│   ├── pages/
│   │   ├── admin/          # All admin desktop pages
│   │   └── mobile/         # Employee portal pages
│   ├── components/
│   │   ├── layouts/        # AdminLayout, etc.
│   │   └── ui/             # Shadcn primitives
│   └── lib/
│       └── queryClient.ts  # TanStack Query client + apiRequest helper
├── server/
│   ├── index.ts            # Express bootstrap, API response logger
│   ├── routes.ts           # All API route definitions
│   ├── storage.ts          # IStorage interface + DatabaseStorage implementation
│   ├── invoiceParser.ts    # PDF extraction + OpenAI invoice parsing pipeline
│   └── db.ts               # Drizzle DB connection (Neon)
├── shared/
│   └── schema.ts           # Drizzle table definitions, insert schemas, types
└── plan.md                 # This document
```

### Key architectural rules
- Frontend fetches from same-origin Express server (Vite proxies in dev, same port in prod).
- Business logic lives in `storage.ts`; routes stay thin (validate → call storage → return).
- `pdftotext` CLI used for PDF text extraction (not `pdf-parse`, which is incompatible).
- Webhook body limit set to **20 MB** to handle base64-encoded PDF attachments.
- Date math always uses **AEDT (Australia/Sydney)** local calendar dates via `toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" })` — never `toISOString().slice(0,10)`.
- **Draft State (Payroll):** `sessionStorage` is strictly used for payroll drafts to survive tab/store switching. Keys MUST be formatted as `payrollDrafts_${storeId}_${periodStart}_${periodEnd}` to prevent date collision. Drafts are only purged when a finalized DB record is detected for that specific context.

---

## 2. Database Schema

All tables use `varchar` UUID primary keys (`gen_random_uuid()`).

### 2.1 Core

| Table | Key Fields | Notes |
|---|---|---|
| `stores` | `id`, `name`, `code`, `address`, `active`, `isExternal`, `openTime`, `closeTime`, `globalPayrollNote` | Codes: Sushi=1, Sandwich=2, Meat=3, Holdings=4, PYC=8, HO=6 |
| `users` | `id`, `username`, `password` | Admin authentication (basic) |

### 2.2 People / HR

| Table | Key Fields | Notes |
|---|---|---|
| `candidates` | `id`, `name`, `dob`, `gender`, `nationality`, `visaType`, `visaExpiry`, `hireDecision` | Pre-hire pipeline |
| `employees` | `id`, `firstName`, `lastName`, `nickname`, `storeId`, `status`, `role`, `pin`, `salaryType`, `rate`, `fixedAmount`, `tfn`, `bsb`, `accountNo`, `superCompany`, `superMembershipNo`, `vevoUrl`, `selfieUrl`, `passportUrl`, `canSubmitCloseForm`, `canManageSchedule`, `canApproveTimesheet` | Status: ACTIVE/INACTIVE/TERMINATED |
| `employeeStoreAssignments` | `employeeId`, `storeId`, `rate`, `fixedAmount`, `isFixedSalary`, `salaryDistribute` | Multi-store rate overrides |
| `employeeOnboardingTokens` | `candidateId`, `employeeId`, `token`, `expiresAt`, `usedAt` | One-time link for self-onboarding |
| `employeeDocuments` | `employeeId`, `docType`, `filePath` | Uploaded HR documents |

### 2.3 Roster & Time

| Table | Key Fields | Notes |
|---|---|---|
| `rosters` | `storeId`, `employeeId`, `date`, `startTime`, `endTime`, `notes` | Flat weekly roster grid entries |
| `rosterPublications` | `storeId`, `weekStart`, `publishedAt` | Tracks which weeks have been published |
| `rosterPeriods` | `storeId`, `startDate`, `endDate`, `description` | Legacy period-based roster groups |
| `shifts` | `rosterPeriodId`, `storeId`, `employeeId`, `date`, `startTime`, `endTime`, `role` | Individual shift records under a period |
| `timeLogs` | `employeeId`, `storeId`, `shiftId`, `clockIn`, `clockOut`, `source`, `adjustmentReason` | Raw clock-in/out records |
| `shiftTimesheets` | `storeId`, `employeeId`, `date`, `actualStartTime`, `actualEndTime`, `status`, `isUnscheduled` | Per-shift timesheet submission from portal. Status: PENDING / APPROVED / REJECTED |
| `timesheets` | `employeeId`, `storeId`, `periodStart`, `periodEnd`, `totalHours`, `status`, `managerId`, `approvedAt` | Period-level timesheet aggregates |
| `shift_presets` | `id`, `storeId` (unique FK), `fullDayStart`, `fullDayEnd`, `openShiftStart`, `openShiftEnd`, `closeShiftStart`, `closeShiftEnd` | Per-store preset times for the 3 fixed quick-fill buttons (Full Day / Open Shift / Close Shift). One row per store; upserted on save. |
| `shift_preset_buttons` | `id` (serial PK), `storeId` (FK → stores), `name`, `startTime`, `endTime`, `sortOrder` | User-defined custom quick-fill buttons per store (e.g. "Full Day 2"). Unlimited per store. Displayed in CellEditor + Generate Shifts dialog alongside the 3 fixed presets. |
| `store_trading_hours` | `id` (serial PK), `storeId` (FK), `dayOfWeek` (varchar 3: "mon"–"sun"), `openTime`, `closeTime`, `isClosed` | Per-store, per-day-of-week trading hours. Composite unique index on `(storeId, dayOfWeek)`. Upserted on save. |
| `school_holidays` | `id` (serial PK), `name`, `startDate`, `endDate`, `createdAt` | Global school holiday (break) periods (~4 per year, **NSW**). Not per-store. Drives automatic Term-vs-Holiday season detection for roster hour caps (week = HOLIDAY when ≥4 of 7 days fall in a range). Bundled NSW dataset loadable via `POST /api/store-config/school-holidays/load-nsw`. |
| `public_holidays` | `id` (serial PK), `name`, `date`, `storeClosures` (jsonb: `{ storeId: boolean }`), `createdAt` | Australian public holidays. Each store's closure status stored in JSON map. Assumed open unless explicitly marked closed. |
| `store_recommended_hours` | `storeId` (PK, FK → stores), `termWeeklyHours` (real), `holidayWeeklyHours` (real), `updatedAt` | LEGACY advisory weekly hours (term vs holiday). Superseded at roster time by `store_hour_caps`; retained as the seed source. |
| `store_hour_caps` | `id` (PK), `storeId` (FK), `season` (`'TERM'`\|`'HOLIDAY'`), `weeklyTotalHours` (real), `saturdayHours` (real), `sundayHours` (real), `publicHolidayHours` (real, per PH day), `updatedAt` | **Enforced** per-store, per-season staff-hour caps for rostering. Unique index `(store_id, season)`. Weekday pool = weeklyTotal − sat − sun − phPerDay×#PH (fixed). Seeded from `store_recommended_hours` on migration. Edited via Store Settings "Hour Caps" tab; enforced at roster Publish. |

### 2.4 Payroll & Finance

| Table | Key Fields | Notes |
|---|---|---|
| `payrolls` | `employeeId`, `storeId`, `periodStart`, `periodEnd`, `hours`, `rate`, `fixedAmount`, `calculatedAmount`, `adjustment`, `totalWithAdjustment`, `cashAmount`, `bankDepositAmount`, `taxAmount`, `grossAmount`, `superAmount`, `isBankTransferDone` | Australian ATO Schedule 1 FY2025-26 tax |
| `financialTransactions` | `transactionType`, `fromStoreId`, `toStoreId`, `cashAmount`, `bankAmount`, `referenceNote`, `isBankSettled` | Inter-store cash/bank flows (Convert, Remittance, Manual) |
| `dailyClosings` | `storeId`, `date`, `salesTotal`, `cashSales`, `cashOut`, `nextFloat`, `actualCashCounted`, `differenceAmount`, `creditAmount`, `ubereatsAmount`, `doordashAmount` | Admin-side EOD reconciliation |
| `cashSalesDetails` | `storeId`, `date`, `envelopeAmount`, `countedAmount`, denomination counts × 11 | Detailed coin/note breakdown |
| `dailyCloseForms` | `storeId`, `date`, `submittedBy`, denomination counts × 11, `numberOfReceipts`, `totalCalculated`, `envelopeAmount` | Employee-submitted EOD cash form |

### 2.5 Accounts Payable (AP)

| Table | Key Fields | Notes |
|---|---|---|
| `suppliers` | `name`, `abn`, `contactEmails[]`, `bsb`, `accountNumber`, `contactName`, `address`, `notes`, `active`, `isAutoPay` | `contactEmails` is a text array; `isAutoPay` triggers AUTO_DEBIT payment on invoice creation |
| `supplierInvoices` | `supplierId`, `storeId`, `invoiceNumber`, `invoiceDate`, `dueDate`, `amount`, `status`, `pdfUrl`, `rawExtractedData`, `sourceNote`, `deletedAt` | Status: PENDING / PAID / OVERDUE / QUARANTINE / REVIEW. Unique on `(supplierId, invoiceNumber)`. `deletedAt` enables soft-delete |
| `supplierPayments` | `supplierId`, `invoiceId`, `paymentDate`, `amount`, `method` | Payment records per invoice |
| `quarantinedEmails` | `senderEmail`, `subject`, `hasAttachment`, `rawPayload` | Emails from non-whitelisted senders |
| `rejectedEmails` | `id`, `senderEmail`, `senderName`, `subject`, `body`, `rawPayload` (jsonb), `receivedAt`, `suggestedSupplierId` (nullable), `reviewed` (bool) | Whitelist-only pipeline log — every webhook email whose sender is not in `suppliers.contactEmails` is parked here for manager review. Promoted to a supplier or deleted from the Rejected tab (§3.22). |
| `intercompanySettlements` | `id`, `fromStoreId`, `toStoreId`, `employeeId`, `payrollId`, `amount`, `periodStart`, `periodEnd`, `settledAt`, `settledByTransactionId` | Tracks inter-store salary debts; `settledAt` + `settledByTransactionId` record settlement |

### 2.6 System & Communication Tables

| Table | Key Fields | Notes |
|---|---|---|
| `todos` | `id`, `title`, `description`, `status`, `priority`, `dueDate`, `sourceEmail`, `senderEmail`, `originalSubject`, `originalBody`, `assignedTo` | Status: TODO / IN_PROGRESS / DONE. Email-originated tasks store raw email for AI reply workflow |
| `notices` | `id`, `title`, `content`, `targetStoreId`, `authorId`, `isActive`, `createdAt` | `targetStoreId = null` = global notice shown to all stores |
| `emailRoutingRules` | `email` (PK), `supplierName`, `action`, `createdAt` | Actions: `ROUTE_TO_AP` / `ROUTE_TO_TODO` / `FYI_ARCHIVE` / `SPAM_DROP` (legacy: `ALLOW` / `IGNORE`) |
| `universalInbox` | `id`, `senderEmail`, `senderName`, `subject`, `body`, `hasAttachment`, `rawPayload` (jsonb), `status`, `createdAt` | Status: `NEEDS_ROUTING` / `PROCESSED` / `DROPPED`. Full Cloudmailin payload stored for re-processing |
| `adminPermissions` | `role` + `route` + `label` (composite PK), `allowed` | RBAC permission matrix; seeded with defaults on first load |

### 2.7 Operational Utilities

| Table | Key Fields | Notes |
|---|---|---|
| `shoppingItems` | `id`, `storeId`, `name`, `category`, `unit`, `createdAt` | Catalogue of purchasable items per store |
| `activeShoppingList` | `id`, `storeId`, `itemId`, `quantity`, `addedBy`, `addedAt` | Current active shopping list (cleared once purchased) |
| `storageUnits` | `id`, `name` (unique), `createdAt` | Dynamic unit catalogue. Seeded with: ea, pack, box, ctn. Used as Select options for storageItems. |
| `storageItems` | `id`, `storeId`, `name`, `category`, `unit`, `currentStock`, `lastCheckedAt`, `lastCheckedBy`, `createdAt` | Storage room item catalogue per store. Unit references storageUnits.name. |
| `activeStorageList` | `id`, `storeId`, `itemId`, `addedBy`, `addedAt` | Items an employee plans to fetch from storage today. Cleared after fetching. |
| `automation_rules` | `id`, `title`, `actionType`, `frequency`, `daysOfWeek` (int[]), `targetEmployeeId`, `targetStoreId`, `payload` (jsonb), `description`, `isActive`, `lastExecutedAt`, `createdAt` | Recurring task automation rules. actionType: ROSTER / PAYROLL_ADJUSTMENT / FINANCE_TRANSFER. frequency: WEEKLY / MONTHLY_FIRST_WEEK / MONTHLY. payload shape varies by actionType. Executes via one-click from Dashboard widget. |

---

## 3. Implemented Modules & Features

> **§3.1–3.9** (완료 모듈 상세): [PLAN_ARCHIVE.md — Sections 3.1–3.9](PLAN_ARCHIVE.md#sections-31-39-core-implemented-modules)에 보관됨.
> **§3.10–3.25** (모두 ✅ 완료): [PLAN_ARCHIVE.md — Sections 3.10–3.25](PLAN_ARCHIVE.md)에 보관됨.


## 4. API Endpoints

> 전체 엔드포인트 목록: [PLAN_ARCHIVE.md — Section 4](PLAN_ARCHIVE.md#section-4-api-endpoints)에 보관됨. 새 엔드포인트 추가 시 아카이브 테이블에도 추가할 것.

---

## 5. Known Constraints & Conventions

- **`pdftotext`** must be available as a system binary (Nix environment has it installed).
- **`pdf-parse` npm package is not used** — incompatible with the ESM/TSX build.
- **Webhook sender**: always use `req.body.headers.from`, not `req.body.envelope.from`.
- **Week date helpers**: use `toYMD(d)` (local calendar fields) — never `toISOString().slice(0,10)`.
- **Payroll tax**: ATO Schedule 1 FY2025-26 weekly tax table.
- **`vite.ts`, `drizzle.config.ts`, `package.json`**: never modify these files.
- **Multi-store salary**: `salaryDistribute` field controls how fixed salary is split across multiple store assignments.
- **Store filter for roster/portal**: only stores where `name.toLowerCase()` includes `"sushi"` or `"sandwich"` show in roster builder and employee portal.
- **PIN storage**: always `bcryptjs` hashed (cost 10). Never store plain text. During migration, existing plain-text PINs continue to work and are auto-upgraded to bcrypt hash on first successful login. The `verifyPin(inputPin, storedPin)` helper in `server/routes.ts` handles both formats transparently.
- **Webhook Basic Auth**: `POST /api/webhooks/inbound-invoices` requires HTTP Basic Authentication. Credentials `CLOUDMAILIN_USER` and `CLOUDMAILIN_PASS` are stored as Replit Secrets (never in code). Auth check runs before all body parsing — unauthenticated requests receive HTTP 401 immediately.
- **Date-string parsing — local midnight**: Whenever a `YYYY-MM-DD` string must be turned into a `Date` for date-arithmetic (week buckets, cycle math, day-of-week, etc.), parse it as `new Date(dateStr + "T00:00:00")` *or* `new Date(y, mo − 1, d)`. Never `new Date(dateStr)` alone — that parses as UTC midnight and silently shifts to the previous calendar day in AEDT, producing off-by-one errors. This rule applies to Payroll period math, AccountsPayable week-grouping (`getMondayStr`), Roster grids, and anywhere similar.
- **Payroll cycle anchor (single source of truth)**: The fortnightly pay cycle grid is anchored to a fixed constant `PAY_CYCLE_ANCHOR = new Date(2026, 2, 23)` — Monday March 23, 2026, local midnight. Every pay period in the system (past or future) must align to this 14-day grid. Any UI that surfaces a pay period MUST validate that `(start − anchor) % 14 === 0` before treating it as a real cycle, and reject / round to the nearest valid cycle otherwise. This anchor MUST NOT be changed — moving it would invalidate every historical payroll record.
- **Mobile portal language**: English only. Admin: subtitle/guidance text in Korean, button/label/heading text in English. Mixing is intentional, not a bug.
- **Director unlock was invisible in the "All stores" view (2026-11-03)**: `cycle-status` returned `overrideActive=false` whenever `storeId=ALL` (the manager default), so after the Director unlocked a store the Approve screen and the review modal still showed the cycle as locked, although the server would have accepted each approval. Fix: `cycle-status` now also returns `unlockedStoreIds` (only when the cycle is closed); the client locks the review modal per employee by the stores of their shifts, and in "All stores" view the page counts as unlocked if any store was re-opened. Auto-Fill stays disabled for managers in "All stores" on a closed cycle (the server needs a store to check the override).
- **Manager-facing screens = English only (2026-06-21)**: Any screen a MANAGER role can see (e.g. Roster Builder `Rosters.tsx`, Pending Approvals `TimesheetApprovals.tsx`) must contain NO Korean — not even guidance/subtitle text. Managers don't read Korean. This overrides the "admin guidance in Korean" rule above FOR shared pages reachable by managers. When a string differs by role, show English to MANAGER (e.g. `currentRole === "MANAGER" ? "English" : "한국어"`). Owner/ADMIN-only screens (e.g. Store Settings) may keep Korean guidance.
- **Brand colours (hard-coded everywhere)**: Sushi `#16a34a` (green-600), Sandwich `#dc2626` (red-600). Used in store badges, payroll headers, AP store toggle buttons, dashboard cards, and roster grid colour-coding.
- **Express route ordering — literal paths before `:param`**: A literal route like `GET /api/payrolls/back-pay-candidates` MUST be registered *before* the parametric `GET /api/payrolls/:id`. Express matches in registration order, so a literal registered after `:id` is shadowed — `:id="back-pay-candidates"`, the param handler runs, `getPayroll()` finds nothing, and the client gets a silent `404`. This shipped broken in the back-pay feature (the endpoint 404'd for ~2 weeks; the banner never rendered for anyone). Fixed 2026-06-16 by moving the candidates route above `/api/payrolls/:id`. When adding any new `/api/<resource>/<literal>` GET, register it above `/api/<resource>/:id`.
- **Back-pay — uniform recording, branch only at payout (2026-06-16)**: Every back-pay item records BOTH `hours` and `amount` (notional = hours×rate) for ALL staff. A `paid_amount` column holds what was actually disbursed: `= amount` for hourly, `0` for fixed-salary (their pay doesn't change with hours — only hours are tracked, e.g. 40h-contract variance). Salary type is resolved per shift via `esa.fixed_amount>0 OR esa.is_fixed_salary IS TRUE OR employee.fixed_amount>0`. So: cost views sum `paid_amount` (fixed = $0), hours views sum `hours` (everyone). `applyBackPay` adds only `paid_amount` to adjustment/cash; fixed-salary apply records hours and pays nothing. Migration backfills existing rows `paid_amount = amount` once (guarded DO block — must NOT re-run, or it would overwrite future fixed-salary $0 rows).
- **Season-based roster hour caps — Phase 1 (2026-06-18)**: Per-store, per-season enforced staff-hour caps for rostering. New table `store_hour_caps(store_id, season['TERM'|'HOLIDAY'], weekly_total_hours, saturday_hours, sunday_hours, public_holiday_hours)`, seeded from the old advisory `store_recommended_hours`. Pure math in `shared/rosterCaps.ts` (season classify = **majority of 7 days vs `schoolHolidays`**; PH precedence over weekend; weekday pool = total − sat − sun − phPerDay×#PH, fixed). Server single-source `getWeekCaps(storeId, weekStart)` (routes.ts) classifies the week, resolves PH days (excl. store closures) + caps; used by both `GET /api/rosters/week-caps` (builder display) and **publish enforcement** (`POST /api/rosters/publish` → 403 `CAP_EXCEEDED` for non-ADMIN when any category over cap; ADMIN bypasses). Cap is **store-total staff-hours**, enforced at **Publish** (drafts free). **A sub-cap of 0 = "no limit for that category" (not "zero allowed")** — so leaving Sat/Sun/PH at 0 enforces only the weekly total across all days (the common case); the weekday pool is enforced only when a weekend/PH carve-out exists (any sub-cap > 0). Weekly total always enforced when > 0. (Updated 2026-06-21 after the original "0 = zero allowed" blocked normal weekend rosters.) Config UI: StoreConfig "Recommended Hours" tab reworked to "Hour Caps" (`GET/PUT /api/store-config/hour-caps`). Season data: NSW school-holiday breaks bundled in `shared/nswSchoolHolidays.ts` (2025–2027, Eastern/Sydney; Autumn-2026 boundary worth re-checking vs official calendar), loaded via `POST /api/store-config/school-holidays/load-nsw` button + manual edit; "Victoria"→"NSW" label fixed. Builder (`Rosters.tsx`) shows season badge + per-category used/cap (red over) and disables Publish when over. Spec: `docs/superpowers/specs/2026-06-18-roster-hour-caps-design.md`; plan: `docs/superpowers/plans/2026-06-18-roster-hour-caps.md`. **Phase 2 (pending):** recommend `weekly_total_hours` from prior-week `dailySales` × target labour% ÷ blended wage.
- **Timesheet-approval deadline + Director override (2026-06-18)**: Formalizes "마감" for *manager timesheet approvals* as an automatic, time-based lock (separate from payroll save-close and employee submission window). Deadline = **end of the Monday following the cycle's Sunday end** ("그 다음 월요일 자정"); cycle locks at `sydneyToday >= shiftDate(cycleEnd, 2)` (helpers `getApprovalDeadlineMonday`/`getApprovalLockDate`/`isCycleApprovalClosed` in `shared/payrollCycle.ts`, all Australia/Sydney). **Server-enforced** (not UI-only): all manager mutations on `/api/admin/approvals/*` (approve, edit-approve, update-times, reject, delete, add-shift, auto-fill, bulk-approve, bulk-revert) call `approvalLockBlock()` → 403 `CYCLE_LOCKED` for MANAGER when closed & no override. **ADMIN (Director) bypasses always** — edits without unlocking. Director override = `timesheet_approval_overrides(store_id, cycle_start)` (row exists = that store+cycle re-opened); manual re-lock deletes it. ADMIN-only endpoints `unlock-cycle`/`relock-cycle`; `GET cycle-status` feeds the Approve-screen banner. Frontend `TimesheetApprovals.tsx` (already cycle-based): deadline banner + red locked-state ("Director에게 연락") + amber override-active + ADMIN unlock/relock toggle; Add Shift / Auto-Fill / Approve All disabled when locked. Landing cycle is conditional: defaults to the previous cycle while its window is still open (finalizing the just-ended fortnight), but once that cycle locks it defaults to the current open cycle so managers don't hit the locked wall by default. The deadline is a cutoff, NOT a one-day window — managers approve freely throughout the fortnight + the buffer Monday; only past it does the lock engage. Spec: `docs/superpowers/specs/2026-06-18-timesheet-approval-deadline-design.md`. Addresses the Susan case (06-01~14 shifts approved 06-17 after 06-16 close): managers now see the deadline and are blocked post-close; late shifts still flow via back-pay.
- **Past-period payroll unlock (2026-06-16)**: Saved past periods are read-only in the UI (`isLocked = selectedRow.payrollId && periodEnd < today`, `Payrolls.tsx`). This protects closed books but had NO escape hatch when a save was wrong (e.g. bad Cash/Gross split). Added an explicit per-period "Unlock to edit" button (state `unlockedCtxKey`, keyed by `${storeId}|${start}|${end}`): admin unlocks → edits → normal `Save All Payroll`. The bulk-save path already re-syncs ALL derived records (CASH_WAGE upsert by ref-note, intercompany settlements, bank deposits) from the payroll rows, so re-saving is the correct fix — never hand-delete the CASH_WAGE cashflow row (it's a derived mirror; deleting only desyncs the ledger and gets recreated on next save). Re-locks automatically on navigate-away (ctxKey mismatch) and on successful save (`onSuccess` resets `unlockedCtxKey`). Frontend-only — the PUT/bulk APIs never enforced the lock. Multi-store corrections: unlock + re-save each affected store separately. NOT YET BUILT: single-click undo/revert (no payroll snapshot/history table exists; updatePayroll overwrites in place).
- **Aggregate revenue reads `daily_sales`, never a SUM over `daily_closings` (2026-08-11)**: `daily_closings` is append-only with **no uniqueness on (store_id, date)** — a re-submitted close form leaves both rows, so any `SUM` double-counts that day. Two such days exist in production (Sandwich 2026-06-08 and 2026-07-30; the 07-30 pair was submitted 70 seconds apart). `daily_sales` carries `daily_sales_store_date_uniq` on (store_id, date) and is upserted by `storage.mirrorClosingToDailySales`, so last-submission-wins is already applied; it also covers POSnet-imported days that never had a close form. `daily_sales.total` = POS sales + Uber Eats + DoorDash — identical to the "Total Income" column on Cash & Close. The P&L (`/api/reports/pnl`) and the Attendance History revenue card both read it via `GET /api/daily-sales`. Verified: the two sources agree on every store-day except the two duplicated ones. **Caveat on the upsert:** last-write-wins can silently drop figures the earlier submission had — the 2026-06-08 re-entry lost an $87.70 Uber Eats amount. The Cash & Close screen's own weekly totals row still sums `daily_closings` and is therefore inflated on those two days.
- **Scheduled times come from `rosters`, never `shifts` (2026-07-28)**: `shifts` is a legacy table (FK-bound to `rosterPeriods`) with **0 rows in production**; the Roster Builder writes only to `rosters` (2,828 rows). `GET /api/admin/approvals` had been enriching every timesheet from `getShifts()`, so the `Scheduled` and `Diff` columns on **both** Attendance History and Pending Approvals rendered `—` for every row, always — not a data gap, a wrong join. Fixed to `getRosters()`, indexed by `employeeId|storeId|date` (the store MUST be in the key — an employee can be rostered at both stores on the same day; verified in production). If any future feature needs a planned-vs-actual comparison, read `rosters`. Do not add rows to `shifts`.
- **Aggregate roster-vs-actual diffs must come from the hour totals, not from summing per-cell diffs (2026-07-28)**: A rostered day with no timesheet (no-show) has no per-cell diff — there is nothing to subtract from. Summing cell diffs therefore silently drops the missed hours: during verification an employee rostered 36h who worked 19h15m reported `+1h 15m` instead of `−16h 45m`, i.e. the view built to catch no-shows hid them. Always compute `hoursDiffMinutes(actualHours, rosterHours)` (`client/src/components/attendance/attendanceModel.ts`) for any row, week, day, or page-level total. Per-cell diffs remain 0 for no-show/unscheduled cells — those cells communicate via their own status treatment instead.
- **Attendance History views (2026-07-28)**: `client/src/pages/admin/Timesheets.tsx` is a shell; the comparison views live in `client/src/components/attendance/` (`attendanceModel.ts` = pure merge logic + the canonical date/time helpers, `AttendanceGridView.tsx`, `AttendanceTimelineView.tsx`). Rows are the **union** of employees with a roster and employees with an approved timesheet — keying off timesheets alone hides the rostered-but-never-worked employee. Store filtering happens at **entry** level before grouping, so a dual-store employee's per-store totals stay correct. Grid is read-only by design: Rosters' `CellEditor` is the write path and is deliberately not reused; approved records are edited only via Revert to Pending.
- **Back-pay — payment vs cost are different periods (2026-06-16)**: A late-approved shift from a closed period is *paid* in the current pay run but is *expensed* in the period the work was done. (1) **Disbursement**: `applyBackPay` adds the amount to `adjustment` AND `cashAmount` (envelope), matching recalcRow's adjustment→cash model — otherwise the payslip/envelope/bank-deposit reports (which read the stored `cashAmount`/`bankDepositAmount`) would exclude it and the employee would not actually be paid. `grossAmount`/tax/super are left unchanged (back-pay is treated like any cash adjustment — no PAYG/super). (2) **Cost reporting**: `/api/dashboard/summary` attributes each `payroll_back_pay_items` amount to its `originalPeriodStart` via `getBackPayItemsForCostReport()`, so May work shows in May labor and June is not inflated. No double-count because `grossAmount` never holds back-pay. CAVEAT: `applyBackPay` records the FULL shift amount, not a delta — correct only for newly-*added* shifts; a modified-existing shift (hours already in the original `grossAmount`) would double-pay and double-count. All current items are newly-added shifts.
- **Envelope pay slips print as fixed A4 thirds (2026-08-11)**: `PaySlips.tsx` no longer lets content decide where the tear line falls. Slips are chunked 3-per-sheet in JS (`chunkIntoSheets`) into a `210mm × 296.9mm` `.payslip-sheet`, each holding three `.payslip-slot`s of fixed `height` (99mm / 99mm / 98.9mm, `box-sizing: border-box`, `overflow: hidden`). The dashed rule therefore always prints at **exactly 99mm and 198mm from the top of the paper**, on every sheet, so a stack can be guillotined in one cut. Load-bearing details, each of which breaks the feature if changed: (1) sheet height is **296.9mm, not 297mm** — Chrome's mm→device-px rounding on an exact-height child otherwise emits a blank page between every sheet (the 0.1mm is absorbed by slot 3 so slots 1–2 stay exact); (2) `height`, never `min-height` — one growing slot would push both lines down; (3) the last sheet is padded with **empty slots** so a partial page still carries the same cut lines; (4) `break-after: page` on every sheet **except `:last-child`**, else a trailing blank page. Free text is the only overflow risk, so the adjustment reason was **taken out of the table entirely** (2026-08-11, same day): the money table is 6 columns (Store/Hours/Gross/Adjustment/Cash/Bank) and the reason renders below the Total line in its own bordered `.payslip-reason` box of fixed two-line height (`height: 2.6em` + `-webkit-line-clamp: 2`), with the Total Cash / Total Bank box beneath it. Fixed height is the point — the summary box sits at the same offset whatever the reason says, and a long reason clamps instead of pushing money rows out of a clipped slot. Reasons are per-store but the box is per-slip, so `renderReasons()` prefixes the store code only when more than one store carries a reason. **Printed wording is deliberately terse and de-identified** (2026-08-11): Store→`Location`, Gross→`Total`, Cash (Env)→`Envelope`, Bank Deposit→`Deposit`, and the two summary labels are just `Envelope` / `Deposit`. Store names print as **codes, not names** — `storeCode()` maps Sushi→`SS`, Sandwich→`SW` and passes any other store through under its own name (an unmapped label beats a wrong one). This mapping exists only on the printed slip; every other screen still shows store names. **Depends on the operator printing at 100% scale with no browser margins/headers** (any "fit to page" scaling shifts every line); the on-screen bar states this. Verified 2026-08-11 by rendering a 4-slip fixture to PDF with headless Chrome and measuring the rasterised pages at 150dpi: 4 slips → 2 pages (no blanks), A4 MediaBox (594.96 × 841.92pt), and full-paper-width dashed rules on **identical pixel rows of both pages** — top-of-border measured at 98.72mm and 197.61mm, i.e. the 1px border occupying the last 0.26mm of each fixed slot, so its bottom edge is the 99mm / 198mm cut position. Cross-sheet registration (identical rows on every page) is the property that matters here, not the absolute figure.
- **Envelope name printing (2026-10-20)**: `PaySlips.tsx` has a `Pay Slips` / `Envelopes` toggle in the toolbar. Envelopes mode prints one DL page (`@page size: 220mm 110mm`, page div 109.9mm for the same Chrome blank-page rounding as the A4 sheets) per slip, from the **same filtered list in the same order** (cash > 0, nickname || name), so the envelope stack pairs 1:1 with the slip stack. Prints the name only (32pt, bottom-right, 20mm/25mm in from the right/bottom edges; date removed 2026-10-20 at owner's request) — no amounts on the outside. **Peter Kang is skipped in Envelopes mode only** (`ENVELOPE_EXCLUDED_NAMES`, name/nickname match, case-insensitive) — he still gets a pay slip, so his slip is the one with no envelope. Owner's envelopes measured 220×100mm but printed as standard DL 220×110 because that is the size the HP Smart Tank 5100 driver offers; the 25mm bottom inset keeps the name on the envelope either way. Verified with headless Chrome: 4 names → 4 pages, MediaBox 624×312pt. NOT verified on the real printer: tray orientation needs one plain-paper test. **Extra envelopes (2026-10-20)**: Envelopes mode has an `인쇄봉투추가` button (Korean label at owner's explicit request, an exception to the English-only rule for this screen) that adds a free-text envelope (bank-deposit details: account name, BSB/number, amount, reference). Stored server-side in single-row `extra_envelopes` (jsonb `[{id,text,enabled}]`, bootstrap migration), via `GET/PUT /api/payrolls/extra-envelopes` (PUT replaces the list; validated ≤50 items, ≤1000 chars). Saved on blur / tick / add / delete. Ticked (default) envelopes with text print **after** all employee envelopes, 14pt centred, line breaks kept — so the slip↔envelope pairing is undisturbed. Amounts are typed text, not linked to payroll: the operator updates them each run. Same access as the other payroll routes (bank details are visible to anyone who can open this screen). Print layout verified with headless Chrome; the edit panel was not exercised in a logged-in browser.
- **Cash Sales Entry 자동저장 — 자기 저장이 유발한 refetch는 그리드를 재구성하지 않는다 (2026-09-08)**: `CashSalesEntry.tsx`는 타이핑 1초 후 `POST /api/cash-sales/bulk`로 자동저장하는데, 이 엔드포인트는 해당 기간을 통째로 삭제 후 재삽입하므로 (1) 저장 성공 → `invalidateQueries` → refetch → populate effect가 그대로 돌면 저장 왕복 중에 친 글자가 날아간다. 그래서 저장 성공 시 `skipRowResetUntilRef = Date.now() + 5000` 윈도우를 세우고, populate effect는 **같은 store|period일 때만** 그 윈도우 안에서 `setRows`를 건너뛴다(전환 시엔 항상 재구성 — 플래그가 영구히 남아 정상 재구성을 잡아먹는 것을 막기 위해 boolean이 아닌 시한부 타임스탬프). void(삭제) 성공 시엔 윈도우를 0으로 리셋해 반드시 재구성한다. (2) in-flight 중에는 새 저장을 시작하지 않는다(삭제/재삽입 인터리브 방지) — 저장 중 들어온 입력은 `editSeq` 비교로 dirty를 유지해 다음 디바운스에 다시 저장된다. (3) 예약된 저장이 전환 후의 다른 가게/기간에 착지하지 않도록 `dirtyCtxRef`(store|periodStart) 키를 타이머 발화 시점에 검증한다. (4) blur 저장은 **포커스가 그리드 밖으로 나갈 때만** — 셀 간 Tab마다 저장하면 기간 전체 재작성이 셀 수만큼 발생한다.

---

## 6. Next Steps / Action Plan

> Single source of truth for all project phases — completed, in-progress, and deferred.
> Cross-references the detailed feature documentation in §3 (Implemented Modules).

### 6.0 Active Issues & Bug Fixes 🚨 (Immediate Priority)

> Open production bugs and stability issues that take precedence over §6.2 feature work.

- [x] **Cash Sales Entry 자동저장 + 메모 저장 버그** ✅ COMPLETE (2026-09-08)
  - **버그**: `POST /api/cash-sales/bulk`가 클라이언트가 보낸 `memo`를 insert payload에서 누락 → 저장 버튼을 눌러도 메모가 DB에 저장되지 않았음 (`server/routes.ts` bulk 핸들러, `MemStorage.createCashSalesDetail`도 동일 누락).
  - **오해 정정**: 숫자칸이 새로고침 후 살아있던 것은 저장돼서가 아니라 `daily_close_forms`에서 매번 재구성되기 때문. 자동저장은 원래 존재하지 않았음.
  - **자동저장 구현** (`client/src/components/CashSalesEntry.tsx`): 타이핑 멈춤 1초 후 디바운스 저장, 그리드 밖으로 포커스 이동/가게·기간 전환 시 즉시 flush. 기존 Save 버튼은 수동 즉시 저장으로 유지(토스트는 수동 저장만).
  - **안전장치**: (1) 자기 자신의 저장이 유발한 refetch가 입력 중인 그리드를 덮어쓰지 않도록 5초 skip 윈도우 — 같은 store/period일 때만 적용, (2) bulk 엔드포인트가 기간 전체를 삭제 후 재삽입하므로 in-flight 중 중복 저장 금지(직렬화), (3) 저장 중 들어온 입력은 editSeq 비교로 dirty 유지 → 재저장, (4) 예약된 저장이 전환된 다른 가게/기간에 착지하지 않도록 컨텍스트 키 가드, (5) 미저장 상태에서 탭 닫기/새로고침 시 beforeunload 경고.
  - **날짜 없는 행 경고**: 저장 payload는 `date`가 있는 행만 보내므로, 데이터만 있고 날짜가 없는 행은 날짜칸 빨간 테두리 + 상단 경고 문구로 표시(기존에는 조용히 유실).
  - 메모만 있고 금액이 0인 행도 reload 시 유지되도록 `isMeaningfulCashSale`에 memo 포함.
  - **검증**: 빌드 통과, memo 라운드트립을 로컬 DB(storage 레이어)에서 확인. 브라우저 E2E는 로컬 admin 계정이 없어 미실시 — Railway 배포 후 실사용 확인 필요.

- [ ] **Platform migration: Replit → Claude Code + Railway** 🚧 (2026-04-21~)
  - Live checklist: `Migration.md` (project root)
  - **Railway production URL**: `https://storemanager-production-103d.up.railway.app`
  - Phase 0~5 완료 (2026-04-21). Phase 6a (feature smoke test) 이관 회귀 없음 확인.
  - **잔여 작업**: Phase 6b (Cloudmailin webhook URL 전환 — 사용자 직접), Phase 6c (1~3일 Railway 관찰), Phase 7 (Replit Archive — 1~2주 관찰 후).
  - On completion: Replit Production 401 bug (below) becomes obsolete — Railway env vars are set explicitly in Phase 4.3.

- [ ] **Production 401 Unauthorized error** — API requests in the deployed environment intermittently return HTTP 401 even for endpoints that succeed in development.
  - **Investigation surface**: API auth middleware in `server/routes.ts` (PIN-protected routes + webhook Basic Auth), plus the production environment-variable set in Replit Secrets.
  - **Likely culprits**: missing or stale `CLOUDMAILIN_USER` / `CLOUDMAILIN_PASS` / `OPENAI_API_KEY` in production, session/cookie middleware behaving differently behind the deploy proxy, or a CORS/credentials mismatch on cross-subdomain requests.
  - **First step**: pull deployment logs around the 401 timestamps + diff the production secrets list against the dev secrets list.


> ✅ 해결된 버그 상세: [PLAN_ARCHIVE.md — Section 6.0](PLAN_ARCHIVE.md#section-60-resolved-bugs)에 보관됨.

---

### 6.1 Completed Phases ✅

| Phase | Title | Detail Section |
|---|---|---|
| Phase 1 | Accounts Payable Fine-Tuning (AI parser, webhook routing, dashboard checkboxes, bulk pay) | §3.8 – §3.16 |
| Phase 2 | Communication & Mobile (Notice Board, PWA install) | §3.12 |
| Phase 3 | Executive Cockpit + RBAC (AI email reply, Smart Inbox widget, permission matrix) | §3.11, §6.4 below |
| Phase 4 | Settings Consolidation (Shift Presets, Store Settings, Automation Rules) | §3.17 – §3.20 |
| Phase 5 | Storage & Shopping Module (storage room inventory, dynamic units, shopping cart) | §3.5.2 below |
| Phase 6 | Payroll Cycle Hardening (fixed-anchor 14-day grid, sessionStorage period persistence, AP week separator, local-midnight date parsing) | §3.6, §3.14, §5 |
| Phase 7 | AP Whitelist-Only Pipeline + Stuck-Invoice Recovery (rejected_emails, 4-way classifier, bulk-reclassify, multi-store supplier resolver, body-text fallback, Xero sender fix) | §3.22 |
| Phase 8 | AP + Payroll UX Polish (week bands, Shift+click range, copy buttons, per-store Bank Transfer Tracker cards) | §3.23, §3.24 |
| Phase 9 | Employee Portal UX Hardening Batch (session persistence v5, PIN safety, timesheet guards, notices dismiss, profile draft) | §3.25 |
| Phase 10 | Timesheet-approval deadline + Director override; Past-period payroll unlock; Back-pay payment-vs-cost (2026-06-18) | §5 notes |
| Phase 11 | Season-based roster hour caps — Phase 1: enforced per-store/season caps, auto NSW-season detection, publish-time enforcement (2026-06-18) | §5 note; `docs/superpowers/plans/2026-06-18-roster-hour-caps.md` |
| Phase 12 | Attendance History: store filter + roster-vs-actual Grid/Timeline views; fixed the dead `shifts`→`rosters` scheduled-time join (2026-07-28) | §5 note; `docs/superpowers/specs/2026-07-28-attendance-roster-comparison-design.md` |


> **§6.1.1–6.1.13** (완료 Phase 상세): [PLAN_ARCHIVE.md — Section 6.1](PLAN_ARCHIVE.md#section-61-completed-phases--detailed-breakdowns)에 보관됨.

---

### 6.2 In Progress 🚧

#### 6.2.1 Manager Reporting Dashboard (High Priority)
> **2026-05-05 업데이트:** 본 항목은 §7.6 Wave 2 (운영 P&L Dashboard)로 흡수되었음. Wave 2 완료 시 본 항목 ✅ COMPLETE 마킹.

- [ ] Combine payroll totals (labour cost) + AP invoice totals (COGS) + daily sales totals per store.
- [ ] Calculate and display:
  - Labor % = Total Payroll ÷ Total Sales × 100
  - COGS % = Total Supplier Invoices ÷ Total Sales × 100
  - Gross Profit % = (Sales − Labor − COGS) ÷ Sales × 100
- [ ] Weekly and monthly trend charts per store.
- [ ] Reuses existing `/api/dashboard/summary` (with the `periodStart > endDate` fix from §3.6) — extend with COGS aggregation.

#### 6.2.2 인보이스 파싱 완성 — 원본 보관 · 품목 추출 · 명세서 교차검증 (2026-10-16 착수)
> 목적: 공급처별 품목 리스트 → 가격조회 → 주문. 진단(2026-10-16, 운영 DB): `invoice_line_items` 0건(AP v2 파서는 `AP_PARSER`/`ANTHROPIC_API_KEY` 미설정으로 한 번도 안 돌았음). Pearl 개별 인보이스 메일 113통(5월~)이 `daniel@pearlseafoods.com.au` 미등록으로 전부 `rejected_emails`에 쌓임(등록 주소는 `accounts@`). Green Star는 정상(명세서 14건 전부 장부·원본 PDF 있음). 근거 문서: `docs/superpowers/specs/2026-08-06-invoice-line-item-extraction-findings.md`.

**덩어리 1 — 원본 보관 · 품목 · 교차검증**
- [x] 1-1a 중복 번호일 때 원본 인보이스 PDF를 버리지 않고 기존 기록에 붙임 (2026-10-16). `server/originalInvoice.ts` `attachOriginalInvoicePdf` — 기존 기록에 서류가 없거나 명세서뿐일 때만 붙이고, 명세서는 `_statementPdfBase64`로 보존, 금액 불일치는 notes에 기록(amount/status는 안 바꿈). 호출: webhook / triage(known supplier) / triage(name match) / reparse-pdf 4곳. 명세서 판별 `looksLikeStatement`는 저장 PDF 848장으로 검증(8월 조사와 일치, `pdftotext -layout`과 운영 `extractPdfText` 결과 차이 0건). 로컬 DB 자체검사 4케이스 통과.
- [x] 1-1c 인보이스 번호 비교를 영문·숫자 키로 통일 (2026-10-16). 발견: pdf-parse가 Pearl의 `INV-72329`를 `INV72329`(하이픈이 사설영역 글리프 U+E088)로, Xero PDF는 `I​NV-…`로 읽어 정확 일치 비교가 깨짐 → 이미 지급된 인보이스가 미지급 새 건으로 재생성될 위험. `invoiceKey()`(originalInvoice.ts)를 routes.ts 중복검사 전 지점(webhook/body-parse/triage×2/reparse×2/bulk-reclassify/approve-group)에 적용. 텍스트 전체에서는 zero-width 문자만 제거(`stripInvisible`), 사설영역 문자는 번호에서만 제거(`cleanInvoiceNumber`) — 본문에선 마이너스 기호일 수 있음. 검증: 거절함 Pearl PDF 113장 키 일치 113/113, 운영 장부 키 충돌 0건.
- [x] 1-1b Pearl `daniel@pearlseafoods.com.au` 등록 (2026-10-16, 사장님이 /admin/suppliers에서 직접 저장 — 확인: contact_emails = {accounts@, daniel@}). accounts@ = 명세서, daniel@ = 개별 인보이스. 1-1a/1-1c는 a3c2b1d로 배포. 메일은 Google Group 경유("via Accounts")지만 실제 발신자(reply-to)로 인식됨.
- [x] 1-2 거절함 원본 회수 (2026-10-16 완료 — 사장님이 운영에서 버튼 실행. 운영 확인: 부착 109건(PAID 102·PENDING 7), 신규 PENDING 2건 INV-72572 $464.24·INV-73059 $232.96(Sushi, 원본 PDF 포함), 기존 152건 금액·상태 변경 0·누락 0, 명세서 사본 보존 109, 거절 메일 113통 reviewed 처리. Pearl 원본 보유 128/154). `recoverRejectedOriginals()`(originalInvoice.ts) + `POST /api/invoices/recover-rejected-originals {apply}` + AP → Rejected 탭 "Recover originals…" 버튼(미리보기 숫자 → 확인 시에만 저장). 조건: 현재 등록된 공급처 주소 + 제목에 invoice(영수증/명세서/송금/크레딧 제외) + PDF 상단 TAX INVOICE + 번호가 제목과 PDF 양쪽에 있음. 기존 기록 → 원본 부착(금액·상태 불변), 없으면 PENDING 신규(AI 금액이 PDF 본문에 있어야 함, 자동지급 공급처 제외). 로컬 실데이터 검증: 부착 109건 $40,506.97 / 신규 2건 $697.20(INV-72572, INV-73059) / 금액·상태 변경 0 / 재실행 시 변경 0. 남는 것: Pearl 43건(5/3 이전)은 메일이 없어 원본 없음 → Pearl에 사본 요청 또는 Xero 포털.
- [x] 1-3 명세서 별도 보관 (2026-10-16 완료 — 46c0d78 배포, 사장님이 ABN 입력 후 버튼 실행. 운영 확인: 105장 보관, 줄 저장 58장/931줄(Pearl 42·Maru 11·Bakery 4·KTC 1), 규칙 없음 42장(Yangzi 18·Escalate 12·Nippon 7·Green Star 2·Cn Paultry 2·Campos 1), 정부 고지 5장, 미판별 0, 인보이스 기록 852건 변경 0. 이후 수신 명세서는 자동 보관.) 새 표 `supplier_statements`(pdf_hash UNIQUE, 공급처는 인쇄된 ABN으로만 판별 — 기록의 공급처 무시) + `supplier_statement_lines`(INVOICE/PAYMENT/CREDIT/OPENING). bootstrap-migrations로 생성(추가만). `server/statementParser.ts`: `pdftotext -layout` 직접 사용, Xero 2종(미결제형: 줄 잔액 합 = BALANCE DUE / 거래내역형: 시작잔액±매줄 = 잔액) 검산 통과 시에만 줄 저장, 괄호 음수 처리. `server/statementStore.ts`: `storeStatementPdf`/`keepStatement`(웹훅·분류함 2곳 명세서 분기에 연결, 텍스트 판별 이중확인)/`backfillStatements` + `POST /api/statements/backfill {apply}` + Paid History 탭 "Keep statements…" 버튼. 로컬(운영 상태 복제) 결과: 105장 — 줄 저장 58장(Pearl 42·Maru 11·Bakery 4·KTC 1, 931줄, 검산 100%), 규칙 없음 22장(Escalate 12·Nippon 7·Green Star 2·Campos 1), 공급처 미판별 20장(Yangzi·Cn Paultry — ABN 미등록), 정부 고지 5장(NumberKeepers ASIC/BAS). 인보이스 변경 0, 재실행 0건. 발견: raw db.execute 타임스탬프가 문자열로 와서 저장이 실패하던 버그를 로컬에서 수정.
  - [x] 사장님: Yangzi River ABN `98 091 159 652`, Cn Paultry ABN `43 642 243 230`을 공급처 설정에 입력(버튼 누르기 전)
  - [ ] 다음: Green Star·Escalate·Nippon·Campos·Yangzi(Aged Receivables)·Cn Paultry 명세서 규칙
- [x] 1-4 기록별 원본 상태 표시 (2026-10-16 완료 — 3b183ae 배포, 사장님 화면 확인). 저장하지 않고 계산: `server/docStatus.ts`가 10분마다(+원본 회수/명세서 보관 실행 직후) 백그라운드로 계산해 메모리에 보관, `/api/invoices` 응답에 `docStatus` 추가. ORIGINAL = PDF가 있고 보관된 명세서가 아님(ASIC/BAS 고지는 원본으로 봄) / STATEMENT_ONLY = 명세서 PDF만 붙었거나, 줄 저장된 명세서에 번호가 있음 / NONE = 서류 없음. 운영 계산 2.4초라 화면 열 때마다 계산하지 않음. 화면: To Pay(모바일·데스크톱)·Paid History 번호 옆 배지("Statement only" 주황 / "No document" 빨강, 원본은 표시 없음) + Paid History 상단 요약. 운영 읽기 전용 측정(2026-10-16): 원본 634 · 명세서만 171 · 없음 259. 없음의 대부분: Cn Paultry 206(명세서에서 만든 기록, 명세서 규칙 없음), Escalate 17, Total Equipment 11(본문 링크 — 덩어리 2), Yangzi 7, Newline 6(수동 입력).
  - 알려진 한계: 새 인보이스는 최대 10분간 배지 없음. 다른 공급처 PDF가 잘못 붙은 경우(예: Pearl 기록의 Bakery PDF)도 "원본"으로 보임 → 1-5 금액 검산에서 걸러냄.
- [x] 버그 수정 (2026-10-16): Paid History가 `updatedAt`으로 지급일을 묶어서, 1-2에서 원본 PDF를 붙인 Pearl PAID 102건이 전부 10/16으로 모임. 수정: `/api/invoices`가 결제 기록 생성 시각(`supplier_payments.created_at`, 최신 1건)을 `paidAt`으로 내려주고, 화면은 그 값을 시드니 날짜로 묶음(결제 기록 없는 PAID만 updatedAt 사용). 운영 검증: 손대지 않은 PAID 757건 중 740건은 기존 화면과 같은 날, 17건은 지급 후 수정으로 이미 밀려 있던 것이 원래 날로 돌아감. `paymentDate`는 쓰지 않음 — 아래 참고.
- [ ] 발견: 수동 지급 처리(`PATCH /api/invoices/:id/status`)가 `paymentDate`를 UTC 날짜(`toISOString`)로 기록 → 시드니 오전 11시 전 처리분은 전날로 저장됨(141건 확인). 지급일 기준 보고서가 하루씩 밀릴 수 있음. 시드니 날짜로 바꾸고 기존분 보정 여부 결정 필요.
- [x] 1-5 규칙 기반 품목 추출 (2026-10-16 완료 — 최종 620/636장·2,919줄, 새 인보이스 15분 자동 처리 동작 중. ad09354 배포, 사장님이 Riverina ABN 입력 후 버튼 실행. 운영 결과: 634장 처리, 590장 통과·2,629줄 — Bakery 170 · Green Star 133 · Pearl 112 · Riverina 86 · Maru 47 · Nippon 23 · KTC 18 · NumberKeepers 1. 실패 줄 0·건수 불일치 0, 인보이스 기록 변경 0. **Campos 28장이 운영에서만 NO_RULE** — 원인: 운영 poppler 22.12(node:20-slim/Debian 12) vs 로컬 26.04, `-raw` 출력의 Campos 머리글이 다르게 나오는 것으로 추정. 운영 컨테이너 안 직접 확인은 안전장치로 막힘.)
  - [~] 보완 (2026-10-16 구현, 배포 승인 대기): `invoice_line_item_runs.detail` 칸 추가(bootstrap ALTER, 서버는 migration 후 routes 등록이라 순서 안전) — 실패 시 막힌 줄/머리글/합계 숫자를 기록해 일반 DB 조회로 원인 확인. Campos 머리글을 `^ITEM NO.`로 시작만 보도록 완화, 끝 표시도 `Total Ex GST`로 시작만 확인. PARSER_VERSION 2 → 15분 자동 처리가 실패 44장(Campos 28 + 기타 16)만 다시 확인, 세 겹 검산 통과분만 저장. 로컬 회귀: 618장/2,905줄 그대로. 80c385e 배포 결과(2026-10-16): Campos 머리글은 인식됐으나 28장 UNPARSED — detail 증거: 운영 poppler 22는 한 품목을 여러 줄로 나눔(`1130030 SUPERIOR 1kg BN 1,415.52` 다음 줄에 나머지 숫자). 새 인보이스 2장(Riverina 11줄, Nippon 3줄)은 자동 처리로 저장됨 → 자동 처리 동작 확인.
  - [x] 수정 (2026-10-16 완료 — 7df36da 배포, 자동 처리로 Campos 28/28 통과·276줄, 로컬과 동일. 운영 합계: 처리 636장 중 620장 통과, 품목 2,919줄, 건수 불일치 0. 남은 실패 16장은 NumberKeepers 11·Foodlink 3·Escalate 1·Total Equipment 1). Campos를 한 줄 처리에서 "품목번호(6~8자리)로 시작 → 세금코드·숫자가 다 모일 때까지 이어 붙이기"로 변경(`rowStart` + `endOnJoined`, 쓰이지 않게 된 `singleLine` 제거). no_lines 실패 기록을 앞 12줄로 확대. PARSER_VERSION 3. 로컬 시험: 운영처럼 두 줄로 쪼갠 텍스트·숫자마다 줄바꿈한 텍스트 모두 28/28, 한 줄 읽기와 품목 동일. 전체 회귀 618장/2,905줄 그대로. `server/lineItemParser.ts`: `pdftotext -raw`(읽기 순서 — 줄바꿈된 품명 다음에 숫자 줄), 양식 7종(ordermentum·greenstar·xero·nippon 2종·campos·riverina). 숫자 줄이 나올 때까지 글자를 모아 한 품목으로 묶음, 쪽 나눔 문자(\f)는 줄바꿈 처리, Campos는 실제 칸 순서와 이름표 위 합계 처리, Pearl 배송 메모 제거. `server/lineItemStore.ts`: 세 겹 검산(품목합=인쇄 합계 / 인쇄 총액=장부 ±5c / 인쇄 ABN=기록 공급처) 통과 시에만 `invoice_line_items` 저장, 실패하면 기존 품목을 지우지 않음. 처리 기록은 새 표 `invoice_line_item_runs`(인보이스 updated_at을 건드리지 않기 위해 분리, PDF md5·parser_version으로 재처리 판단). `POST /api/invoices/line-items/backfill {apply}` + Paid History 탭 "Extract items…" 버튼. 15분 자동 처리는 첫 승인 실행(기록 1건 이상) 전에는 아무것도 쓰지 않음. 로컬(운영 상태 재현) 결과: 원본 634장 중 618장 통과, 2,905줄 — Bakery 170 · Green Star 133 · Pearl 112 · Riverina 86 · Maru 47 · Campos 28 · Nippon 23 · KTC 18 · NumberKeepers 1. 미통과 16장: NumberKeepers 세무·수수료 11, Foodlink 3, Escalate 1, Total Equipment 1(규칙 없음). 인보이스 기록 변경 0(updated_at 포함), 재실행 0건.
  - [ ] 사장님 권장: Riverina ABN `45 614 298 314`를 공급처 설정에 입력(현재 ABN 없음 — 통과는 하지만 공급처 확인을 못 함)
  - [ ] 다음: Foodlink·Escalate 규칙, Pearl 일부 PDF의 띄어쓰기 없는 품명 → 상품 목록 단계에서 공백 무시하고 묶기
- [~] 1-6 명세서↔장부↔원본 교차검증 + AP 화면 탭 (2026-10-16 구현·로컬 검증, 배포 승인 대기). `server/statementRecon.ts` `reconcileStatements()` — 읽기 전용, 장부 미변경. 판정: AMOUNT_DIFF / MISSING_IN_LEDGER / LEDGER_ONLY(거래내역형 명세서 기간 안에서만) / PAID_BEFORE_STATEMENT(최신 미결제형 명세서) / STATEMENT_SHOWS_PAID + 공급처별 명세서 잔액 vs "그 날짜 기준 Crew 미지급". 명세서 날짜 = 인쇄 날짜와 받은 날짜 중 이른 쪽(Pearl "As At"이 미래 날짜). 지급 기록 없는 PAID는 지급으로 간주. 여러 매장에 걸친 공급처(KTC: 매장별 임대계약)는 명세서의 매장을 `stores.bodyAliases`로 판별해 그 매장 장부와만 비교, 별칭이 없으면 매장별 비교 건너뜀("Add store aliases"). 별칭 판별 함수는 `server/storeAliases.ts`로 분리(웹훅도 같은 함수 사용). 명세서 날짜 읽기 수정(빈칸 접기 후 탐색) + 서버 시작 시 날짜 빈 명세서 채우기(`supplier_statements`만 수정). `GET /api/statements/reconciliation`, `GET /api/statements/:id/pdf`. 화면: AP "Statements" 탭(공급처 요약 + 판정별 목록 + 명세서/인보이스 PDF). 일회용 "Keep statements…"/"Extract items…" 버튼 제거(자동 처리로 대체), "Recover originals…"는 유지. 로컬(운영 복제) 결과: 명세서 속 인보이스 270건 중 269건 일치; Maru 잔액 차이 0, Pearl 차이 $271.42; 발견 — Bakery "명세서는 결제됨·Crew 미지급" 23건($4.7k 규모), Bakery 금액 다름 1건(OMI432277 $182.43 vs $224.33), (별칭 입력 시) KTC 스시 계약 명세서에 없는 Crew 스시 KTC 인보이스 7건(이 중 $10,291.25 ×3 — 샌드위치 임대료가 스시로 분류됐을 가능성). 잔액 비교는 Crew에서 늦게 지급 처리한 건 때문에 커질 수 있어 참고용.
  - [ ] 사장님: Stores 화면 "Invoice Body Aliases"에 스시 `Olitin` / `Sushime`, 샌드위치 `Eat'em Sandwiches` / `Eatem Pty` 입력(KTC 매장 구분용; 웹훅의 매장 자동 지정에도 쓰임)
  - [ ] 다음: Green Star·Yangzi·Escalate·Nippon·Campos·Cn Paultry 명세서 규칙 → 대조 대상 확대
  - [~] 발견·수정 (2026-10-16, 배포 승인 대기): 자동이체 공급처인데 Crew에 미지급으로 남은 인보이스 — 인보이스 생성 13곳 중 자동이체 처리는 웹훅·수동 등록 2곳뿐이라, 명세서 가져오기·검토 승인·재분석·분류함 경로로 만든 기록이 PENDING으로 남음(Bakery 23건 전부 해당, 명세서상 결제 확인). `server/autoPay.ts`: 대상 = 자동이체 공급처 + PENDING/OVERDUE + 금액 > 0 + 메모에 credit 없음 + 결제 기록 없음. 처리 = AUTO_DEBIT 결제 기록(지급일 = 만기일, 없으면 인보이스일; 결제 기록 시각도 그날 → Paid History가 그 날짜로 묶음) + PAID. 15분 자동 처리는 최근 24시간에 생긴 인보이스만(과거분은 건드리지 않음). 과거분은 To Pay 탭 "Review…" 확인창에서 사장님이 공급처를 체크해야만 처리(`POST /api/invoices/auto-pay/settle`). 운영 대상(읽기 전용): 40건 $17,107.38 — Bakery 23 $4,756.26 · Campos 4 $8,728.24 · Riverina 11 $2,859.88 · Foodlink 2 $763.00. 제외: Foodlink 크레딧 메모 SC333504(-$87.50), Campos $0 기록 TSBCN-SIN-0340974(확인 필요). 로컬 검증: Bakery만 체크 → 23건 처리, 지급일 = 만기일, 재실행 0건, 24시간 자동 처리 대상 0건.

**상품 장부 (최종 목표: 공급처별 상품 목록 → 가격 조회 → 주문)** — 2026-10-19 사장님 확정: 상품 카드 + 가격 기록장(품목 이력) + 품목 묶음(브랜드·공급처 비교). 자동이체 공급처도 주문은 똑같이.
- [~] A단계 (구현·로컬 검증, 배포 승인 대기): Foodlink 품목 규칙(`foodlink` 계열: 브랜드 줄바꿈, 원산지 접두, 미공급 단일 숫자 줄 무시, 이름표 뒤 합계 3개, 여러 쪽은 합계 줄을 끝으로·반복 머리글/안내문 건너뜀) — 22장 중 21장 통과(크레딧 메모 제외), PARSER_VERSION 4. 새 표 `supplier_products`(공급처+product_key 유일: `SKU:` 또는 영문·숫자만 남긴 `DESC:` — Pearl 띄어쓰기 없는 품명도 같은 카드, 이름 고치면 `name_edited`로 인보이스가 덮어쓰지 않음, kind goods/fee, hidden, source invoice/manual)와 `product_prices`(인보이스 줄마다 1줄 + 직접 입력, 인보이스 재추출 시 그 인보이스 줄들을 통째로 교체). `server/productStore.ts` 동기화(첫 채우기는 미리보기→확인, 이후 15분 자동) + `GET/POST /api/products`, `PATCH /api/products/:id`, `GET/POST /api/products/:id/prices`, `POST /api/products/sync`(ADMIN 전용 기본값). 화면 `/admin/products`(메뉴 Finance → Products): 검색·공급처 필터·비용/숨김 토글, 최근 단가·이전 대비 인상/인하·최근 구매·구매 횟수, 상품 창(단가 변화 그래프·이력 표·이름/브랜드/단위/숨김/비용 수정·단가 직접 기록), 상품 직접 추가. 로컬(운영 복제) 결과: 상품 139개(상품 129 + 비용 10), 가격 기록 2,929줄, 최근 가격 인상 30개, 재실행 0건, 이름 고정·중복 없음·직접 등록 확인. 화면 모양은 미확인(로그인 필요).
- [x] B단계: 품목 묶음 + 포장 크기 읽기 + 단위당 가격 비교 (2026-10-19 배포)
  - `item_groups` 테이블 + `supplier_products.group_id / pack_qty / pack_unit` (bootstrap-migrations)
  - `shared/packSize.ts` parsePack: 상품명에서 포장 크기(kg·L·개) 읽기 — 운영 상품 161개 중 132개 자동 인식. 사장님이 상품 창에서 직접 고치면 그 값 우선, 비우면 자동으로 복귀
  - 단위당 가격 = 최근 단가 ÷ 포장 크기. 목록에 포장·단위당 칸 추가
  - Products 화면 "품목 묶음 · 가격 비교" 탭: 추천 묶음(2곳 이상 공급처에 같은 단어), 묶음별 단위당 싼 순 비교 + "가장 쌈" 표시(단위가 같을 때만), 이름 바꾸기·지우기(상품은 남음)
  - API: GET/POST /api/product-groups, GET /api/product-groups/suggestions, PATCH/DELETE /api/product-groups/:id, PATCH /api/products/:id {groupId, pack}
  - 미완: 추천에 WHITE·PAPER 같은 넓은 단어도 섞임(사장님이 체크 해제) · 포장 미인식 29개는 직접 입력 필요
  - [x] 매장별 보기 (2026-10-19 배포, 사장님 요청: 같은 마요라도 매장마다 다른 걸 씀): Products 맨 위 매장 선택 → 목록·추천·묶음 모두 그 매장 인보이스로 산 상품만. `?storeId=` (products / product-groups / suggestions)
    - 고장 수정: 추천의 "공급처 2곳 이상"을 묶기 전 전체 기준으로 셈 → 일부(Sandwich Mayo)를 묶어도 남은 것(Sushi 마요)이 계속 추천됨. 이미 묶인 상품은 흐리게 "이미 'X' 묶음에 있음"
    - 직접 입력 가격만 있는 상품(매장 정보 없음)은 "모든 매장"에서만 보임
  - [x] 추천 창 보완 (2026-10-19 배포): "어디에 묶을까요?"에서 새 묶음 또는 **기존 묶음에 넣기** · **이 추천 숨기기**(`hidden_group_suggestions` 표, 모든 매장 공통) — 숨긴 추천은 목록 아래 "숨긴 추천 N개"에서 되돌리기
  - [x] 2026-10-19 사장님 지적 수정: 추천 제외 단어에 PIECES/PIECE/SHEETS 추가(캐슈넛+종이봉투가 같이 추천됨) · 포장 개수에서 "200X200" 같은 치수를 개수로 읽지 않고 "500 PIECES"를 읽음 → 종이봉투 200개→500개, 랩 45X600은 미인식(이전 600개는 오답). 161개 중 131개 인식
- [x] 우리 이름(매장 별칭) (2026-11-28 배포, 사장님 요청: 공급처 공식 이름이 직원에게 낯섦 → "Glove Small"처럼 부르는 이름)
  - 묶음은 종류별 가격 비교용(여러 상품이 한 이름)이라 별칭으로 못 씀 → `supplier_products.nickname` 새 칸. 묶음은 그대로
  - Products 목록·상품 창·묶음 탭과 Ordering 화면에 우리 이름을 먼저, 공식 이름은 작게. 검색도 우리 이름 포함. 공급처 주문 메일은 계속 공식 이름(raw_description)
  - 상품 창 저장 시 안 바꾼 상품명을 보내지 않게 고침(전에는 저장만 해도 name_edited가 켜져 인보이스 이름 갱신이 멈춤)
  - 운영 상품 242개에 초안 일괄 입력(비어 있는 것만). 초안 목록은 로컬 `data/product-nicknames-draft.csv`(저장소에 올리지 않음)
  - [x] 초안 확인 (2026-12-03 사장님 결정): 이름은 지금 그대로 받아들이고, 어색한 것은 Products 화면에서 보일 때 직접 고침. 검토 목록 없음
  - [x] 묶음 정리 (2026-12-03 사장님 승인): KOSHIHIKARI 쌀은 이미 "Rice" 묶음에 있었음(변경 없음). "Paper towel" 묶음에서 Wipes Blue·Red를 빼 핸드타월 2개만 남김. 추천 지정 없음
  - [ ] 새로 들어오는 상품은 우리 이름이 비어 있음(목록엔 공식 이름으로 보임) — 필요하면 나중에 자동 초안
- [x] Products 화면 매장·공급처 버튼 (2026-11-28 배포, 사장님 요청): 매장은 Sushi / Sandwich 버튼 둘만(기본 Sushi, "모든 매장" 없앰 — 두 매장 어디에도 안 산 상품 0개 확인), 그 밑에 공급처 버튼(전체 + 그 매장이 산 공급처만, 매장 바꾸면 전체로). 공급처 버튼은 상품 목록 탭에만
- [x] 주문 화면 바로 주문 (2026-11-28 배포, 사장님 요청)
  - Order 탭이 기본. 목록 각 줄에 재고 칸 + 주문 칸, 공급처별 "Send order" → 미리보기 창 바로(확인 한 번, "Edit"로 수정·메모 가능). 보낸 뒤 그 공급처 손입력 초기화
  - 주문 칸 기본값 = 지난주(월~일) 그 매장 인보이스로 받은 양 합계(`lastWeekQty`). 이번 방문에 재고를 넣으면 주당 사용량 추천으로 바뀜, 손으로 고친 값이 최우선. 비우거나 0이면 빠짐
  - 정렬: 그 매장 최근 구매일 순(공급처도 최근 구매 순). "모든 상품 보기" 스위치 없앰(전부 보임)
  - 모바일: Weekly usage 탭 없음(컴퓨터 관리자 화면에서만), 매장 선택은 Sushi·Sandwich만
  - 주의: 무게로 파는 상품(연어 per fish 등)은 kg 수량이 들어감 → 직원이 고쳐야 함
  - [x] 2026-11-28 보완(사장님 요청): Order 탭은 공급처 버튼("지난 주문 날짜" 표시)부터 → 눌러서 그 공급처 목록, "← 공급처 목록"으로 복귀. 기본값을 "지난주"에서 **바로 전 주문**으로 변경 = 그 매장의 그 공급처 마지막 인보이스 날짜 수량(삭제 인보이스 제외), Crew에서 보낸 주문이 같거나 더 최근이면 그 주문 수량. 공급처별 주문 주기 설정은 안 만듦(실제 기록: Green Star 매일이라도 건너뛴 날 있음, Nippon 주 2회인 주도 있음 → 고정 주기보다 바로 전 주문이 정확)
- [x] 추천 수량 자동 계산 (2026-11-28 배포, 사장님 지적: 재고를 넣어도 주문 칸이 안 바뀜 — 원인: 두 매장 모두 주당 사용량 0건이라 계산 불가)
  - 주당 사용량 = 사장님 입력값, 없으면 그 매장 지난 1년 인보이스 주 평균(학기·방학 따로, 해당 계절 2주 이상 기록 있을 때만)
  - 한 번 주문 분량 = 사장님 설정값, 없으면 최근 90일 그 매장 인보이스 날짜 간격의 중앙값(일→주). Sushi 예: Escalate 12일, Green Star 약 2일, Nippon 7일
  - 이번 방문에 재고를 넣으면 주문 칸이 추천 수량으로 바뀌고 칸 이름이 "Suggested"로 표시. 손으로 고친 값이 최우선
  - 예: Salad Bowl 750ml 1년 52박스(주 약 1.4) × 12일분 − 재고 3 = 0 → 바로 전 주문 4 대신 0 제안
  - [x] 배달 요일 (2026-11-28 배포, 사장님 지적: 보통 간격만으론 주기를 모름): 매장·공급처별 배달 요일(`ordering_supplier_settings.order_days`, 0=일). 추천 = 사용량 × (오늘부터 두 번째 다음 배달일까지 날 수) − 재고 — 지금 주문은 다음 배달로 와서 그다음 배달까지 버텨야 하므로. 재고가 충분하면 0 → 그날 건너뜀. 우선순위: 배달 요일 > 주 분량 설정 > 최근 90일 배달 간격 중앙값. 설정 위치: 컴퓨터 Ordering "배달 요일·사용량" 탭(매장마다 다를 수 있어 공급처 화면 대신 여기). `shared/orderQty.check.ts`
    - 처음 값: 최근 13주 중 6번 이상 배달 온 요일 — Sandwich: Bakery 일~금, Campos 수, Foodlink 금, Riverina 화·목·토 / Sushi: Green Star 월~토, Nippon 금, Pearl 월~토, MARU 화·목. Escalate(두 매장)는 불규칙 → 비움(배달 간격 사용)
    - [ ] 사장님: 처음 값 확인(특히 Nippon 금요일만 맞는지)
  - [x] 주문 방식·주문 요일 (2026-11-28 배포): 같은 탭에서 매장·공급처별 주문 방식(문자=번호 / 웹사이트=주소·아이디·비밀번호 / 이메일=주소 / Ordermentum=아이디·비밀번호)과 주문 요일(`place_days`, 배달 요일과 별개, 계산엔 안 씀). 비밀번호는 잠가서 저장(Gmail 토큰과 같은 AES-GCM, `SESSION_SECRET` 키) — 화면엔 다시 안 나오고 '저장됨'만. 목적: 주문 담당 매니저에게 정보를 받아 두고, 나중에 주문 버튼이 방식대로 자동 처리.
    - [ ] (다음) 방식별 보내기: 문자 발송, 이메일(지금은 공급처의 '주문 메일' 하나를 씀 → 매장별 메일로 바꿀지), 웹사이트·Ordermentum은 Aside로 로그인해 주문. 서버에서 `unseal`로 비밀번호를 꺼내 씀.
    - [x] 휴대폰 공급처 버튼에 '오늘 주문' 표시 (주문 요일 기준) — 2026-11-28 '공급처 먼저' 작업 때 만들어짐(Order today).
  - [x] 컴퓨터 Ordering 화면 영어로 (2026-11-28, 사장님 요청: 매니저가 보고 작성) — 휴대폰은 원래 영어. 한국어 문구는 코드에 남아 있어 다시 바꾸기 쉬움.
  - [x] 설정 칸 정리 (2026-11-28, 사장님 휴대폰 화면 보고): 왼쪽 이름표·오른쪽 칸의 표 모양으로 줄맞춤, 주문·배달 요일 버튼이 같은 크기로 위아래 맞음. 공급처 이름 밑 '주문 메일' 칸 없앰(운영에 저장된 값 0개) → Order by: Email의 주소가 그 매장의 주문 메일 받는 곳(예전 공급처 주문 메일은 비어 있을 때만 대신 씀).
  - [x] Ordering 매장 선택: 드롭다운 → Sushi·Sandwich 버튼 (2026-11-28, Products와 같은 모양). 컴퓨터 화면도 두 매장만.
  - [x] 주문 화면 구조: 공급처 먼저 (2026-11-28, 사장님 제안). 첫 화면 = 공급처 버튼(주문 요일이 오늘이면 'Order today' 표시, 맨 앞으로). 들어가면 Order(재고+주문 칸)가 기본, 컴퓨터에서 권한 있는 매니저만 Settings(요일·주문 방식·주당 사용량). Count Stock 탭 없앰 — 주문 줄에 재고 칸이 이미 있고 전체 재고 조사는 안 함(사장님 확인). 주문 권한 없는 직원은 같은 자리에서 재고 칸(±)만.
  - [x] Settings 휴대폰에서도 (2026-11-28, 사장님 요청): 설정 권한(canSetUsage) 있는 매니저면 휴대폰에서도 보임 — 주문 담당 매니저가 주문 방식 정보를 넣게. 권한 없는 직원은 여전히 안 보임.
  - [x] 주문 권한 정리 (2026-11-28, 사장님 결정): 주문은 그 매장에 배정된 직원 누구나. Settings만 Access Control 표의 새 줄 'Ordering – Settings'(`/admin/ordering/settings`, Manager 켜짐·Staff 꺼짐)로. Employees 화면의 사람별 'Can send orders / Can set weekly usage' 칸 없앰(DB 칸은 남았지만 안 읽음). 일반 직원(EMPLOYEE 역할)은 표에 칸이 없어 Settings 못 씀.
  - [x] 공급처 화면 배치 (2026-11-28, 사장님 휴대폰 보고): 맨 윗줄 왼쪽 '← Suppliers'(밖에선 매장 버튼), 오른쪽 학기/방학 배지. 둘째 줄 왼쪽 Order·Settings, 오른쪽 Send order(보내기 아이콘). 휴대폰에서 관리 화면 머리 부분을 조금 내림(브라우저 반투명 주소창에 가려 흐려 보임) — 모든 관리 화면 공통.
  - [x] 주문 줄 다듬기 (2026-11-28, 운영 화면을 직접 열어 확인): Stock·Order 이름표 칸 가운데, Order 칸 옆에 주문 단위. 단위 = 이름의 '(400/CTN)'·'(100/PCK)' 묶음 표시 우선(인보이스엔 EA나 빈칸이어도 실제론 박스: 샐러드 그릇 $58.58/줄), 없으면 인보이스 단위(EACH·UN→ea, CAR→ctn), 없으면 ea — 36/254개가 묶음 단위. Settings 요일 버튼 두 글자(Mo…), 휴대폰에선 요일 줄을 이름표 아래 전체 폭으로. 주문 줄은 이름·Stock·Order·단위 한 줄(입력 칸 조금 좁힘), 'Counted … by …' 표시 없앰(사장님 요청). Settings: 칸 묶음 전체 폭(넓은 폰에서 내용만큼만 차지하던 문제), 품목 목록 위에 'Weekly usage' 제목·설명 줄.
  - [x] 비활성 물품 (2026-11-28, 사장님 요청): Order·Settings 모두 위 '주문 물품' / 아래 '한 달 넘게 주문 안 한 물품'. 기준 = 그 공급처의 마지막 주문일에서 30일(오늘 기준이면 한동안 안 쓴 공급처는 전부 내려가서). 주문일 = 인보이스 또는 Crew에서 보낸 주문. 아래 물품 '+' → `ordering_pins`에 날짜 저장, 30일 동안 위에 있고 그 사이 주문이 없으면 자동으로 다시 내려감. 배포 당시 예: Sushi Nippon 10/10, Escalate 17/9.
  - [x] Cn Paultry(=Primeline Butchery) 인보이스 품목 읽기 (2026-11-28): 두 양식(Xero 짧은 표, TCPDF $·GST 표), 무게로 팔아서 단위 KG. 받은 PDF 42장 중 39장 금액까지 맞음(3장은 미결제 목록 보고서). 공급처 사업자번호 43 642 243 230 → 41 685 957 420(인보이스에 찍힌 Primeline 번호, 사장님 승인). PARSER_VERSION 10. 시험: `server/lineItemParser.primeline.check.ts`. 10/30 이전 239장은 PDF가 없어 품목 없음.
  - [ ] Yangzi River: 품목 인보이스 없이 미수금 명세서만 옴(39장 중 32장이 같은 명세서, 7장 PDF 없음) → 2026-11-28 peter.kang@eatem.com.au에서 품목 인보이스를 accounts@로 보내 달라고 요청. 오기 시작하면 양식 보고 읽기 규칙 추가.
  - [x] 주문 줄 1단계 (2026-11-28, 사장님 제안): Stock 칸 없앰 → 줄마다 '추천(Suggest)' 버튼, 누르면 창에서 지금 재고를 묻고 추천 수량을 주문 칸에 넣음(재고도 저장). 이름 아래 주문 단위 가격(최근 인보이스 단가), 주문 칸 아래 줄 금액, 목록 아래 고정 '예상 합계'(가격 없는 품목 수 표시).
  - [x] 물품 사진 (2026-12-01, 사장님 요청): 주문 화면 물품 줄 왼쪽 사진 칸 — 없으면 카메라/앨범, 있으면 크게 보기+'사진 바꾸기'. 그 가게 직원 누구나 올림(`POST /api/ordering/:storeId/photo`). 물품당 1장(`supplier_products.photo_url`, 가게 공통), 휴대폰에서 1200px JPEG로 줄여 올림, 서버 저장소(uploads 볼륨)에 보관, 이전 파일은 안 지움(되살리기용). 3단계 공개 견적에서 이 사진을 씀.
  - [x] 물품(Products) 페이지에도 사진 (2026-12-01): 목록 줄 왼쪽 작은 사진, 물품 창 위쪽 큰 사진(없으면 '주문 화면에서 올리세요' 안내). 올리기는 주문 화면에서만.
  - [x] 같은 묶음 비교 + 사장님 추천 (2026-12-03, 사장님 요청): 물품 창 아래 '같은 묶음' 칸 — 업체·규격·최근 가격·단위당 가격(같은 단위끼리 최저가 표시). **매장별 추천**(사장님 결정): 위에서 고른 매장 기준으로 [추천] 한 번 누르면 저장, 다시 누르면 해제, 안 골라도 됨(`group_picks`). 주문 화면: 추천 아닌 같은 묶음 물품에 노란 한 줄 '⚠ 추천: 업체의 이름' — 주문은 그대로 가능. 브라우저 화면 확인은 못 함(사이트가 앱 브라우저에서 막힘) — 사장님 휴대폰 확인 필요.
  - [x] 100g·100ml·개당 가격 (2026-12-03, 사장님 결정: 1g당은 숫자가 너무 작아 100g당): 물품 목록·물품 창·같은 묶음·묶음 비교·직원 주문 화면 가격 옆에 '$4.56/100g'. 크기 칸에 인보이스 이름에서 읽은 값이 채워져 보임(안 고치면 자동값 유지), g·ml 단위로도 입력. '(1000/CTN)' 같은 개수도 읽음 → 272개 중 213개 크기 있음, 59개는 인보이스에 크기가 없음(Yangzi '[20]', Nippon '/24' 등 상자 개수만) — 같은 묶음 칸에서 바로 크기 입력. 자동 검사 `shared/packSize.check.ts`.
  - [x] 비추천 물품은 늘 아래 목록 + '그래도 주문' 확인 (2026-12-03, 사장님 승인 — 사장님 제보: Yangzi의 Donburi Ginger가 '안 보임' → 실제론 마지막 구매 10-28이라 아래 목록에 있었고 거기엔 경고가 없었음). 사장님이 그 매장에 다른 물품을 추천한 묶음의 나머지 물품은 최근 주문·예전 '+' 기록(`ordering_pins`)과 상관없이 Order·Settings 모두 아래 목록, 아래에서도 노란 경고 한 줄. '+' → 확인 창(사장님 추천 물품·거래처, 두 물품의 100g당/개당 가격, 그래도 주문/취소) → 그 주문에서만 위로(저장 안 함, 주문 보내거나 화면 다시 열면 다시 아래). 판단은 `shared/orderQty.ts`의 `onOrderList`(검사 `orderQty.check.ts`). 아래 목록 물품은 주문서에 안 들어감(기존 동작) → 직원 모르게 주문되는 일 없음. 추천 물품이 직원 단위(필렛 등)면 확인 창에 가격 비교는 생략.
  - [x] **(위 규칙 뒤집음, 2026-12-03 사장님 지시)** 비추천 물품도 다른 물품과 똑같이 보이고 주문한다 — 주문 날짜 문제나 급할 때 주문해야 하므로. 위/아래 목록은 '한 달 규칙'(+ 올리기, 수량 입력)만으로 정함. 비추천이면 어디에 있든 주황색 안내 한 줄("Owner prefers X from S", 사장님 추천 쪽이 100g/개당 더 싸면 "· $1.48/100g vs $1.50/100g" 덧붙임)만 보임. '그래도 주문?' 확인 창 삭제, 주문을 막지 않음. 보내기 전 확인 화면(웹사이트·문자·메일 모두)에도 같은 안내. 아래 목록 제목은 다시 "Not ordered in a month · N". 규칙 `onOrderList`·안내 `pickNote`(`shared/orderQty.ts`), 검사 `shared/orderQty.check.ts`. 추천 수량은 그대로(물품별로 따로 계산 — 같은 묶음의 두 거래처 물품에 각각 숫자가 나올 수 있음, 바꾸지 않음).
  - [x] 최소 주문 금액 (2026-12-03, 사장님 지시 — Escalate는 $150(GST 제외) 미만이면 사이트 주문 버튼이 꺼지고 $300 미만은 운임 $10). Settings에 매장·거래처별 '최소 주문 금액'과 '운임 $ / 이 금액 미만일 때 $' 칸(`ordering_supplier_settings.min_order · freight_below · freight_fee`, 비우면 전과 같음, 주문 방식과 무관). 주문 목록 예상 합계 아래 '$38.20 more to reach the $150 minimum (ex GST)' / 넘으면 '✓ Over…', 운임 없는 금액까지 남은 돈 한 줄. 확인 창: 확실히 미달이면 빨간 경고(모자란 금액·할 일) + 주 버튼(로봇·사이트 완료·문자·메일) 꺼짐. 판단 `shared/orderQty.ts`의 `minOrderCheck`(검사 `orderQty.check.ts`): 최소 금액 ±3% 안, GST 여부 모르는 품목, 가격 없는 품목이 있으면 막지 않고 '아슬아슬' 경고만.
    - GST 제외 계산: 품목마다 그 가격이 나온 인보이스 줄의 인쇄 단가(GST 제외) ÷ 화면 단가 = 세금 제외 비율(`exRatio`). GST 포함형 양식(Yangzi·Primeline)이나 줄을 못 찾으면 '모름' → 낮게(÷1.1)·높게(그대로) 두 값으로 봄.
    - **발견**: 운영의 상품 가격은 아직 GST 포함으로 바뀌지 않았음 — `product_prices` 줄이 0715b9e 뒤로 다시 만들어지지 않았고(만든 날 12-02 이전, 'GST 미확인' 메모 0건), Escalate·Bakery·Foodlink·Maru 등은 품목 줄 GST 값도 없음. 그래서 지금 Escalate 화면 가격 = GST 제외 그대로(비율 1). [상품] 방이 고치면 비율이 자동으로 따라감.
  - [x] 최소 주문 금액 — GST 정확히 (2026-12-03, 사장님 추가 지시: "GST 포함으론 넘어 보여도 빼면 모자라서 주문 못 한다"가 전달돼야 함). ±3% '아슬아슬' 띠 없앰 → 품목별로 GST 제외 금액을 구해 더함(`minOrderCheck`). 품목마다 서버가 주는 값: `exRatio`(화면 단가 중 GST 제외 비율 = 인보이스 줄의 인쇄 단가 ÷ 화면 단가)와 `gstRate`(그 줄의 GST ÷ 금액, 0 또는 0.1). 화면: 최소 금액이 있는 거래처는 예상 합계에 'incl. GST', 그 아래 '= $144.00 ex GST · $6.00 more (ex GST) to reach the $150 minimum', 운임 줄도 GST 제외 기준. 확인 창 막는 문구: '$158.40 incl. GST is only $144.00 ex GST — $6.00 short of …'. 검사에 'GST 포함으론 넘지만 제외하면 미달'($158.40 → $144.00) 포함.
    - 모르는 품목의 가정: ① GST 포함형 양식(Yangzi·Primeline)이나 인보이스 줄을 못 찾은 품목 = GST 제외 금액을 '÷1.1 ~ 그대로' 범위로 보고, 범위가 최소 금액에 걸치면 막지 않고 'may be under'로 알림. ② 줄의 GST를 못 읽은 품목 = GST 제외 금액은 정확(인쇄 단가), 'incl. GST' 합계에는 GST 0으로 들어감. 둘 다 화면에 'GST not known for N items'. 가격 없는 품목이 있으면 막지 않음.
    - 운영에서 GST 재추출(12판)이 한 번도 안 돌았던 것을 이 작업 중 발견(12판 실행 0건). 진짜 원인은 재추출 조회문의 괄호 오타 — 다른 방이 fa4b388로 고침(이 방이 처음 세운 '잦은 배포로 15분 타이머가 못 돎' 가설은 주원인이 아니었음). 보탬으로, 배포가 15분 안쪽으로 이어져도 돌도록 인보이스 재추출은 켜지고 1분 뒤 한 번 + 15분마다, 상품 정리는 2분 뒤 + 5분마다, 겹쳐 돌지 않게 막음(`server/lineItemStore.ts`, `server/productStore.ts`).
  - 주문 요일 — 사장님 결정 (2026-12-03, 기획방 전달. **아직 만들지 않음**):
    - 주문 요일(`place_days`)이 **정해져 있으면** = 그날 꼭 주문해야 함(빠뜨리면 알림). **비어 있으면** = 필요할 때 아무 때나 주문, 배달은 주문 다음 날. 즉 '비어 있음'은 정상 상태(빈틈 아님). `data/order-days-2026-12-03.md`의 '기록으로 본 추측' 주문 요일은 설정에 넣지 않는다 — 요일이 고정인 거래처는 사장님이 직접 알려 줌.
    - 주문 빠뜨림 알림 시각: 거래처 마감 시각이 메일·인보이스·사이트에 적혀 있으면 그 마감 기준, 없으면 오후 6시. 지금까지: Escalate = 배달 전 영업일 오후 1시 전 / Nippon = 어디에도 없음(`data/nippon-cutoff-2026-12-03.md`) → 오후 6시.
    - [ ] 거래처별 '주문 마감 시각' 설정 칸 (Settings, 매장·거래처별). 알림 보내기는 [문자·알림] 방.
    - [ ] '곧 주문할 때' 알림(사장님 아이디어) — 주문 요일이 없는 거래처용. 지난 주문에서 받은 양 + 예상 사용량으로 언제 떨어질지 어림해 그 무렵 주문을 권함. 직원 WhatsApp 단톡방에 영어·'[Order]' 머리말·로봇 같지 않은 말투로. 계산은 [주문 화면] 방, 보내기는 [문자·알림] 방.
      - 자료 현황(12-03 운영): 손으로 넣은 주당 사용량 0건, 재고 센 기록 11건(최근 7일 2건, 마지막 11-29) → 지금은 **인보이스만으로** 어림해야 함('이 물품은 보통 N일마다 사는데 N일이 지났다' 수준). 재고를 세지 않으면 실제 남은 양은 모름.
      - 꾸준히 사는 물품(최근 26주 중 8주 이상 구매)은 282개 중 98개. Yangzi(인보이스 7장뿐)·Pomona·Cn Paultry·Green Star 대부분은 자료가 얇아 권하기 어려움.
      - 제안한 조건: 하루 한 번 아침, '꾸준히 사는 물품'이 다음 배달 가능일 전에 떨어질 것으로 보이는 거래처만, 같은 거래처는 주문(Crew 주문 또는 새 인보이스)이 들어올 때까지 3일에 한 번, 해당 없으면 아무것도 안 보냄. 거의 매일 오는 거래처(Bakery·Green Star·Pearl·Riverina·Maru)는 제외.
  - [x] 주문 글·메일 주문 흐름 (2026-12-03 사장님 지시): 사장님이 Maru와 통화 후 Maru 정식 주문은 메일로 받기로 함(일상 문의는 Crew 밖 WhatsApp 단톡방).
    - 설정 바로잡음(운영 Settings 화면): 메일 설정이 실수로 Green Star 칸에 들어가 있었음 → Sushi–Maru = email `order@maru-food.com`(전: sms 0407 084 763), Sushi–Green Star = sms 0406262343(전: email order@maru-food.com). Maru 요일(주문 월·수/배달 화·목) 그대로.
    - 주문 글 형식(메일·문자 공통, `shared/orderText.ts`, 검사 `shared/orderText.check.ts`): 첫 줄 "매장 표시 이름 (Acc 고객번호)"(번호 있을 때만 괄호) → 주문 줄 → "Note: …"(있을 때만) → "No need to reply. If there is any problem with this order, please reply to this email."(문자는 "…reply here."). 인사말·서명 없음. 메일 제목 "Order - 매장 표시 이름 - 날짜".
    - 설정 칸 2개(Settings): 매장의 '거래처에 보일 이름'(`stores.order_name`, 매장 공통), 매장·거래처별 '우리 고객번호'(`ordering_supplier_settings.account_no`). 값: Sushi = Sushime Kogarah, Sushi–Maru 00040, Sushi–Green Star SUIME. Sandwich는 비워 둠(사장님이 입력), Pomona는 넣지 않음.
    - 메일 주문도 웹사이트 주문과 같은 확인 목록 → Send email 화면(옛 To/Subject/본문 창 없음). 메모 칸은 확인 화면에 있음. 사장님만 보이는 "Send a test email to me"(회사 메일함으로 같은 메일, 주문 기록 없음).
    - 실패한 메일·문자 주문은 맨 위 빨간 띠에 뜨고 "Send again"(저장된 글 그대로 다시 보냄) / "Dismiss". 
    - 문의는 WhatsApp으로 (같은 날 사장님 추가 지시): Settings에 매장·거래처별 '문의용 WhatsApp 링크' 칸(`ordering_supplier_settings.whatsapp_link`, https + `chat.whatsapp.com` 또는 `wa.me`만 받음). 링크가 있으면 주문 글 마지막 줄이 "No need to reply. If you have any question about this order, please message us on WhatsApp: <링크>"로 바뀜(메일·문자 공통). 비어 있으면 기본 문구. 모든 거래처 비워 둠 — 사장님이 Maru 단톡방을 만든 뒤 직접 붙여 넣음. 이것으로 Maru의 '답장이 갈 곳'은 정리됨(Reply-To 변경 없음).
    - 사장님 원칙(12-03): 주문은 어떤 방법이든 Crew의 보내기 버튼 하나로, 거래처와의 대화는 WhatsApp에서. → (a) 문자 주문 글은 답장을 청하지 않는다: 링크 있으면 "This number cannot receive replies. Questions about this order: WhatsApp <링크>", 없으면 "This number cannot receive replies. If there is any problem with this order, please contact <매장 이름> directly."(Crew 문자 번호로 온 답장은 Guni 사이트에만 쌓이고 Crew는 못 읽음). 화면 문구·사장님 시험 문자 문구도 같은 뜻으로 고침. (b) 거래처 화면 머리와 보낸 주문 상세에 "Contact supplier" 버튼 — WhatsApp 링크 → 없으면 문자 주문 번호(전화) → 없으면 주문 메일. 아무것도 없으면 꺼진 버튼 + 사장님께 링크 넣으라는 안내. 앱만 열고 Crew는 아무것도 보내지 않음. 웹사이트 주문의 사이트 메모에는 링크를 넣지 않음.
    - 문자 글 빈 줄 (12-03 사장님이 시험 문자를 받아 보고 지시): 이름 다음, 주문 줄 다음, (메모 다음), WhatsApp 안내 앞에 빈 줄 하나씩. 링크는 혼자 한 줄. 미리보기와 실제 발송 글은 같은 함수라 똑같음. 길이: 물품 3개 2통, 7개 3통 분량(전과 같음). 메일 글은 그대로.
    - 주문 글 속 WhatsApp 초대 링크는 뒤꼬리(?mode=… 같은 것)를 떼고 넣음 (12-03, 사장님: 더 짧게). wa.me 링크와 Contact supplier 버튼은 저장된 그대로.
    - 주문 기록의 "Supplier cancelled this order" 버튼을 화면에서 뺌 (12-03, 사장님: 공급처가 취소하는 일은 거의 없고, 잘못 누르면 진짜 주문이 취소로 바뀜). 서버 쪽 처리와 글자는 남겨 둠 — 다시 필요하면 버튼 한 줄만 되살리면 됨.
    - 주문↔인보이스 자동 짝짓기 규칙 고침 (12-03, 사장님 승인: "금액이 제일 중요"). ① 인보이스 날짜는 주문한 날 ~ 7일 뒤(주문 전날 것은 안 됨) ② 금액이 Crew 예상 주문 금액의 ±20% 안 ③ 주문 줄의 60% 이상이 인보이스에 있음 — 셋 다 맞아야 자동. 금액이 멀면 자동으로 안 붙이고 'Use another invoice' 목록에 "(likely this one)"으로만 표시. 예상 금액을 못 내는 주문(가격 없는 줄·무게로 파는 것)은 ①③만. 규칙은 `shared/orderMatch.ts`, 점검 `npx tsx shared/orderMatch.check.ts`.
    - 모바일(Staff Portal) 주문 화면 개편 (12-03, 사장님 승인 "이대로 가자"): 첫 화면 = 고정 헤더(Order + School term 칩 + Sushi/Sandwich 스위치), 거래처 큰 카드를 Every day / Order today / Other suppliers로 묶음, 맨 아래 회색 띠에 Recent orders 3건 + See all. 주문서 = 고정 헤더(뒤로·이름·Contact·Settings 아이콘), 줄마다 스테퍼(+ → − n +), Last order 카드 + Same again, 맨 아래 고정 줄(N items·합계·Send order), 주문서 안에서는 하단 메뉴 숨김. 전송·서버·로봇은 그대로. PC 화면은 그대로.
    - 모바일 거래처 Settings도 같은 모양으로 (12-03): 묶음별 둥근 카드(주문·배달 요일 / 최소 주문·배송비 / 주문 방법 / 로봇 / 주간 사용량), 요일은 칩, 로봇 두 스위치는 따로 떨어진 카드에 경고 문구 그대로, 칸마다 바로 저장되고 헤더에 "✓ Saved"가 잠깐 뜸. 주문서 헤더의 긴 거래처 이름은 두 줄까지, 묶음 제목은 보통 글씨.
    - 모바일 주문서의 "Not ordered lately (N)" 묶음은 접힌 것이 기본, 머리줄을 누르면 펼침 (12-03). 수량이 들어간 물품은 이 묶음에 있을 수 없음(입력·Suggest·Same again으로 수량이 생기면 위 주문 목록으로 올라감).
    - 모바일 "최근 주문"에 지난 인보이스도 표시 (12-03): Recent orders 띠와 Last order 카드에 Crew 주문 + 짝지어지지 않은 인보이스를 섞어 최근 3건(카드는 그 거래처 것만). 인보이스 줄은 초록 점 + 번호, 누르면 물품 목록. 인보이스·짝짓기 데이터는 읽기만. PC 그대로.
    - 아이폰에서 주문서 아래 고정 줄이 화면 끝에 붙어 잘려 보이던 것 (12-03): 화면 설정에 viewport-fit=cover 추가(한 줄). 이미 있던 아래 여백 코드가 이제 실제로 먹는다 — 포털 하단 메뉴도 같이. 실제 아이폰 확인 필요.
    - 모바일 주문 기록 정리 (12-03): 표·회색 상자 대신 "수량 + 우리 이름" 한 줄씩, 받은 수량은 다를 때만 빨간 "Got N", 청구서에만 있는 물품은 "Not ordered", 캡처 링크·청구서 짝짓기는 사장님만 보이는 More 안으로. 실패 사유와 조치 버튼은 그대로 보임. PC 그대로.
    - 모바일 거래처 카드에 색 마크·짧은 이름·취급 품목 한마디 (12-03): 거래처 표에 short_name·tagline 칸 추가, 모바일 Settings 맨 위에서 고침. 표시에만 쓰이고 주문 문자·메일·로봇·청구서는 정식 이름 그대로. PC 그대로.
    - 모바일 주문 기록의 More 접기 삭제 (12-03): 캡처는 알약 버튼 두 개(Cart / Confirmation), 청구서 선택 상자는 모바일에서 빼고 PC에만. 확신 없는 후보 청구서가 있을 때만 "is this the one?" + Yes 한 줄. 모두 사장님 계정에만.
    - 모바일에서 주문 날짜와 청구서 날짜 구분 (12-03): 카드에 "last order"(Crew 주문 날짜) / "last invoice"(청구서 날짜), 주문서 카드 제목 "Last order" / "Last invoice", 청구서 줄은 "Invoice 3 Dec". PC 거래처 목록과 물품별 "Last order"는 아직 그대로(미결).
    - Staff Portal 홈 화면 새 모양 (12-03): 근무시간을 카드 안에서 바로 입력(시간표 시간 미리 채움, ±15분, 바꾸면 사유 직접 쓰기, 더 일하면 매니저 허가 체크·이름), 오늘 보낼 주문 묶음(누르면 그 거래처 주문서), 마감 보고 제출 여부, Shopping·Storage·투표는 아래 작은 타일. 급여·승인 계산은 그대로. 규칙은 docs/rooms/order-screen.md 36번.
    - Staff Portal Schedule 탭 새 모양 (12-04): 디자인만 — 날마다 따로 카드, 쉬는 날은 회색 한 줄, 오늘은 검은 테두리, 상태는 홈과 같은 배지, 주 넘기기·요약은 카드 하나. 기능·규칙은 그대로. 규칙은 docs/rooms/order-screen.md 37번.
    - Staff Portal 홈: 근무 없는 날 시간 입력 칸을 버튼 뒤로 접음 (12-04): 기본은 "No shift rostered today" + "Add hours I worked" 버튼만, 누르면 예전 입력 칸이 열리고 Cancel로 다시 접힘. 규칙은 docs/rooms/order-screen.md 38번.
    - Staff Portal 타임시트 상태 글자 "Pending" → "Submitted" (12-04): 홈·Schedule 배지 글자만. 상태값·PC 승인 화면은 그대로. 규칙은 docs/rooms/order-screen.md 39번.
    - 관리 화면을 휴대폰 화면으로 (사장님 승인 12-04): 0단계 완료 — 휴대폰 "Manage" 탭(사장님·관리자만, 줄은 Access Control 표를 따름) + 권한 값을 사장님 목록대로 + 휴대폰 승인 화면. 남은 단계: [ ] 1단계 Roster · Attendance history, [ ] 2단계 Suppliers · Products · Invoices · Cash & close, [ ] 3단계 Employees · Candidates · Notices · Store settings, [ ] PC 화면 새 모양은 그 뒤 별도. [ ] 서버 권한 점검 결과에 대한 사장님 결정 대기. 규칙은 docs/rooms/order-screen.md 40번.
    - 로그인 없이 뚫리던 길 막음 (12-04): 대문자 `/API/...` 주소가 로그인 검사를 건너뛰던 것. 검사를 주소 표기와 무관하게 걸도록 한 군데에서 고침 + 자동 시험(`npm test`). 규칙은 docs/rooms/order-screen.md 41번.
    - 휴대폰 Roster 화면 (12-04): 1단계 둘째 화면 완료 — By day / By person, "Copy last week" 카드(덮어쓰기 전 확인), 근무 창(빠른 시간 버튼 + 15분 단위), Shift buttons 편집(관리자도 가능하게 `/api/preset-buttons` 권한을 Roster와 같게), This week(시간·근무 수·예상 인건비·공개). PC 배치는 그대로. 남은 1단계: [ ] Attendance history. 규칙은 docs/rooms/order-screen.md 42번.
    - 휴대폰 Attendance history 화면 (12-04): 1단계 셋째 화면 완료 — 1단계(승인·Roster·출근 기록) 끝. By day / By person, 한 사람 기록과 "Send back to pending", 매출·급여 두 줄은 사장님만. PC 배치는 그대로. [x] 진행 중인 주기의 Difference — 로스터를 오늘까지만 세도록 고침 (12-04, 사장님 "오늘까지만 계산", 규칙 46번). 휴대폰·PC 같은 숫자, 주기 전체 로스터는 옆에 따로 표시. 규칙은 docs/rooms/order-screen.md 43번.
    - 주문서 "Deliver on"(받는 날) (12-04): 주문 확인 창에서 배송일을 고르고(사이트 주문은 가장 가까운 배송일, 문자·이메일은 "Any day"가 기본 — 사장님 정정), 주문에 저장, 문자·이메일에 "Delivery: Sat 5 Dec" 한 줄, 로봇 작업에 `deliverOn`. [ ] 로봇이 이 값을 쓰게 하는 것은 주문 로봇 방. [ ] 늦은 날을 고르면 추천 수량이 모자라게 나오는 것 — 사장님 결정 대기. 규칙은 docs/rooms/order-screen.md 44번.
    - 주문이 끝나면 공급처 목록으로 (12-04): 주문이 받아들여지면 공급처 화면을 닫고 목록으로. 실패하면 그대로. 휴대폰·PC 같음. 규칙은 docs/rooms/order-screen.md 45번.
    - 화면에서 "robot" 단어 빼기 + 주문 확인 창 새 디자인 (12-04): 버튼 "Confirm order", 상태 "Processing"/"Ordered", 확인 창은 흰 카드·꽉 찬 알약 버튼·빨간 주 버튼 맨 아래. [ ] 로봇이 적어 보내는 문구의 옛 버튼 이름("Try robot again") — 주문 로봇 방. [ ] 설정의 Robot 문구 — 사장님께 여쭤보기. 규칙은 docs/rooms/order-screen.md 47·48번.
    - 받는 날 접기 + 빨간 띠 새 디자인 (12-04 저녁): 받는 날은 "Delivery · Usual day" 한 줄로 접혀 있고, 고르지 않으면 로봇 포함 어디에도 날짜를 보내지 않는다. "Action needed" 띠는 흰 카드·알약 버튼으로. 규칙은 docs/rooms/order-screen.md 49·50번.
    - 빨간 띠 주 버튼을 "Try again"으로 (12-04 저녁): "Ordered on site"는 밝은 버튼으로 내리고 누르면 한 번 묻는다. 다시 시도가 없는 상태에는 빨간 버튼 없음. 규칙은 docs/rooms/order-screen.md 51번.
    - 주문 기다리는 화면 (12-04 밤): 사이트 주문은 확정 뒤 "Placing your order" 전체 화면에서 실제 완료까지 본다(완료 / 날짜 바꾸기 / 문제). 3분 넘으면 나가기 버튼. "Ordered on site"는 사장님만. 규칙은 docs/rooms/order-screen.md 52번.
    - 기다리는 화면 보강 (12-04 밤): 멈춘 이유를 정해진 모양(`stop`)으로 읽고 누가 고치나(`who`)에 따라 버튼이 달라진다. 배달일은 "No particular day" 포함해 같은 주문으로 다시 보냄. 품절은 "Order complete" + 주황 알림. 서버가 `stop`을 실어 주는 일은 남음. 규칙은 docs/rooms/order-screen.md 53번.
    - "Same again" 위치 (12-04 밤): 접힌 지난 주문 카드에서 빼서, 펼친 안의 지난 품목 아래로. 규칙은 docs/rooms/order-screen.md 54번.
    - 배달일 줄을 주문 화면으로 (12-04 밤): 확인 창에서 빼서 아래 막대 바로 위 "Delivery · Usual day" 한 줄로. 확인 창은 읽기 전용 한 줄, "Edit"은 주문 화면으로 돌아감. 규칙은 docs/rooms/order-screen.md 55번.
    - "Same again"을 인보이스·주문 한 건마다 (12-04 밤): 목록에서 한 건을 열면 그 건의 품목과 그 건의 "Same again". 전에는 최근 날짜 인보이스 합계를 채웠다. 누르면 카드가 접힘. 규칙은 docs/rooms/order-screen.md 56번.
    - 주문 금액 규칙 통일 + 최근 주문 목록 (12-04 밤): 인보이스 → (무게 품목 없을 때만) 공급처 합계 → Crew 예상(≈). 기다리는 화면은 "2 × 품목"과 Crew 예상만. 취소 주문은 짧은 목록에서 빠지고 "See all"에 흐리게. 줄의 시각은 실제 주문 시각. 규칙은 docs/rooms/order-screen.md 57·58번.
    - [x] "다음 배달만 가능" 공급처 (12-06): 공급처 설정에 스위치 + 주문 마감 시각. 주문 화면·확인 창은 날짜 고르기 대신 "Arrives Mon 7 Dec". 로봇 일감에 `expectDay`. Pearl(Sushi)은 마감 03:00으로 한 번 설정. 규칙은 docs/rooms/order-screen.md 59번. 남은 일: 로봇이 `expectDay`와 사이트 날짜를 비교해 멈추기(로봇방), Green Star 마감 시각 확인.
    - [x] 함께 쓰는 주문 바구니 1단계 (12-06): 수량을 Crew에 저장(매장+공급처별 바구니, 품목마다 숫자 하나, 누가·언제 표시와 변경 기록), "Who can send orders" 매장별 목록(설정 전에는 모두 가능), 보낸 뒤 바구니 비움·주문 전 취소 시 되돌림, 지난 주문보다 훨씬 많으면 노란 줄. 규칙은 docs/rooms/order-screen.md 60번. 남은 단계: 확인 알림, 자동 발송 시각, 고정 주문, 날짜별 바구니, PC 화면의 표시·설정.
    - [x] 함께 쓰는 주문 바구니 2단계 (12-06): 공급처별 확인 알림 시각·자동 발송 시각과 스위치(기본 꺼짐), 취소 불가 공급처는 노란 줄이 있으면 보류, 결과 문자, "Sends at 8:00 pm today"·"Goes in the next order" 표시, 주문 카드 "sent automatically". 1분마다 확인 + 하루 한 번만 실행되는 기록표(order_auto_log). 규칙은 docs/rooms/order-screen.md 61번. 남은 단계: 고정 주문, 날짜별 바구니, PC 화면 설정. 운영에서 실제 발송은 아직 한 번도 돌지 않았다 — 사장님이 처음 켤 때 지켜볼 것.
    - [x] 함께 쓰는 주문 바구니 3단계 — 고정 주문 (12-06): 품목별 기본 수량 + 배달 요일, 배달일마다 바구니가 그 수량으로 시작(하루 한 번만 채움, "Standing order · every day" 표시), 손대지 않은 고정 수량은 노란 줄 아님. 규칙은 docs/rooms/order-screen.md 62번. 미결: 공휴일에 건너뛸지.
    - [x] 함께 쓰는 주문 바구니 4단계 — 미리 담아 두기 (12-06): 나중 배송일 바구니를 따로 담아 Crew가 보관, 보내는 날(배송일 전 마지막 주문일)에 평소 바구니가 되어 알림·자동 발송이 평소대로. 자동 발송이 꺼진 공급처는 "must be sent today" 표시 + 알림 문자. 목록에 "Mon 14 Dec · 3 items". 규칙은 docs/rooms/order-screen.md 63번. 미결: 공휴일, 마감 모르는 공급처, 오후 3시 기본 알림.
    - [x] 고정 주문 다듬기 (12-06): Pearl Seafoods(Sushi)에만 보임(공급처별 표시), 고정 주문이 있는 품목만 + "Add an item", 배달 요일마다 숫자 하나(월~수 4 · 목~금 6). 규칙은 docs/rooms/order-screen.md 64번.
    - [x] Pearl 연어를 마리(Fish)로 센다 (12-06, 사장님 "마리로 바꿔"): 품목 단위 Fish × 1, 이름 "Salmon Whole", 안내 한 줄 "1 fish = 2 fillets", 저장된 필렛 숫자를 한 번에 반으로(바구니 4 → 2, 고정 주문 4·4·4·6·6 → 2·2·2·3·3). 규칙은 docs/rooms/order-screen.md 65번.
    - [x] 나중 배송일 바구니 화면 다듬기 (12-06, 사장님 "시안대로 바꿔"): 날짜 칩("This delivery" / "Later"), 빨강 = 오늘 보내는 주문 · 파랑 = 나중 주문, 나중 날짜에도 버튼 유지(파란 "Done" + 안내), 목록에 배송일마다 한 줄. 규칙은 docs/rooms/order-screen.md 66번.
    - [x] 날짜 고르는 곳을 하나로 (12-06, 사장님 "날짜를 하나로 합쳐"): 주문지·확인 창의 "Delivery · Usual day" 고르기 제거, 다른 날은 "Order for another day"로만. Pearl은 맨 위 "Arrives …" + 마감 한 줄. 규칙은 docs/rooms/order-screen.md 67번.
    - [x] "Supplier cancelled this order" 되살림(사장님만, 들어간 주문·인보이스 없음) + 정리된 주문의 옛 빨간 멈춤 글 숨김 (12-06). 규칙은 docs/rooms/order-screen.md 68번.
    - [x] 지급 목록 배지 "Cancelled order" / "No order in Crew" + 사이트가 알려 준 주문↔인보이스 연결을 짝짓기에서 우선 (12-06). 규칙은 docs/rooms/order-screen.md 69번.
    - [ ] 로봇방: Pearl 주문 목록의 인보이스 번호("PSF_69195 /- INV-84281"의 INV-…)를 결과의 orders[].invoice로 보내기 — 이게 있어야 "Cancelled order" 배지가 작동한다.
    - [x] 주문지: "Last order" 카드를 조용한 접힌 줄로 낮춤 — 품목이 주인공 (12-06). 규칙은 docs/rooms/order-screen.md 70번.
    - [x] 공급처 취소 기록: Crew가 공급처 주문번호를 이미 알면 묻지 않는다 — 모를 때만 선택 질문 (12-06, 25476a8).
    - [x] 알림 1단계: 앱 안 알림함(종) + 휴대폰 알림(켜기 카드, iPhone 안내, 시험 보내기), 주문 문자는 그대로 (12-06). 규칙은 docs/rooms/order-screen.md 71번. 남은 것: 실제 휴대폰 확인, 2단계(문자 줄이기·재촉·조용한 시간).
    - [x] 알림 2단계: 설정 → Notifications (상황별 누구·어떻게·얼마나 자주, 조용한 시간, 하루 문자 한도), 주문 알림이 그 규칙을 따름, WhatsApp 보관함 (12-06). 규칙은 docs/rooms/order-screen.md 72번. 남은 것: Mac 쪽 WhatsApp 올리는 프로그램 연결(다른 방), 회색 상황들 만들기.
    - [x] 알림 3~6단계 — 나머지 상황 (12-06, 사장님 "알림 나머지 단계 모두 진행해"): 회색 16줄 중 11줄 살림 — 근무표 게시·내 근무 변경·내일 근무(644839a), 대기 타임시트·내 타임시트 변경·새 공지(fb0c626), 마감 안 됨·현금 차액·이번 주 만기 인보이스·검토함·사장님 아침 요약(b5dc88a). 회색 유지 5줄(8843b2b, 화면에 이유 표시): 출근/퇴근 안 찍음(찍기를 안 씀), 급여명세서(직원 화면 없음), 새 지원자(관리자만 입력), 내일 면접(날짜 저장 없음). 일상 알림은 휴대폰 알림이 없어도 문자로 대신 보내지 않음(`noText`). 코드 `server/notifyMore.ts`·`shared/notifyTexts.ts`, 상세는 문자방 노트 22번. 남은 것: 실제 발송은 아직 눈으로 못 봄, 묶음 도구(Generate shifts·Copy week)로 바꾼 근무는 안 알림.
    - [x] 머리 한 줄 통일(휴대폰 모든 화면: 뒤로 가기 하나·제목·종 맨 오른쪽, 흰 바탕) + 홈 화면 앱 범위 `/` (12-07). 규칙은 docs/rooms/order-screen.md 73번. 남은 것: 실제 아이폰 확인, 직원 포털 안쪽 화면을 브라우저 기록에 남길지(가장자리 밀기).
    - [x] Cash & close 새 단장(주간 목록·현금 상태 꼬리표·하루 화면) + 직원 마감 화면 한 화면 + 이름 교정 + 하루 두 번 마감 중복 합산 고침(가장 나중 것만 셈) (12-07). 규칙은 docs/rooms/order-screen.md 74번.
    - [x] 아이폰 홈 화면 앱 머리 줄 흐림(iOS 26 시스템 흐림): 맨 위 고정 띠로 고침, 사장님 아이폰 확인(12-07). 비교 화면 삭제, 종 숫자 잘림 고침, 주된 추가 버튼은 머리 줄 안으로(Products, Automation Rules). 규칙은 docs/rooms/order-screen.md 75번.
    - [x] 휴대폰은 휴대폰 앱 안에(12-07): 뒤로 가기가 컴퓨터 대시보드로 안 나감, 휴대폰용 화면만 열림(목록 shared/phonePages.ts), 아래 메뉴 모든 화면, 뒤로·밀기로 창과 안쪽 화면 닫힘. 규칙은 docs/rooms/order-screen.md 76번. 남은 것: 실제 아이폰에서 가장자리 밀기 확인, 안 되면 작은 손가락 동작 추가. 휴대폰에서 못 여는 화면(Dashboard·Suppliers·Invoices·Notices·Store settings·Payroll 등)은 휴대폰 화면을 만들면 목록에 한 줄 추가.
    - [x] 주문 고르기: 오늘 주문한 공급처는 빨간 "Order today" 대신 초록 "Ordered 2:19 pm" (12-07). 규칙은 docs/rooms/order-screen.md 77번.
    - [x] 채용 새로 만들기: 지원자 목록·지원자 화면·채용 시트(문자 확인)·환영 문구 설정·입사 양식 한 페이지·"Office use only" (12-07). 규칙은 docs/rooms/order-screen.md 78번.
    - [x] 지원자 자료(면접 메모·말한 시급 포함)는 사장님·매니저만: 서버에서 그 외 역할은 403 (12-07). docs/rooms/order-screen.md 78번 끝.
    - [x] 입사 양식 빈틈 6가지: 올린 사진이 직원 화면에 보임, 국적·여권번호, 규칙 동의(시각 저장), 손가락 서명, 사진·여권·서명 항상 필수, 위생 수료증 올리기 (12-07). docs/rooms/order-screen.md 79번.
    - [x] 올린 개인 서류(여권·서명·VEVO·수료증)는 사장님·매니저·본인만, 셀카는 로그인한 사람만, 상품 사진은 전처럼 (12-07). docs/rooms/order-screen.md 80번.
    - [x] 직원 화면 새로 만들기: 목록(챙길 것만 표시)·한 명 화면(접힌 구역)·항목 설정(Required / Only me, 서버에서 가림)·PIN 값 안 보냄 (12-07). 규칙은 docs/rooms/order-screen.md 81번. 남은 결정: 매니저에게 시급이 보이는 다른 화면(근무표 비용·급여·근태 인건비).
    - [x] 고정 주문 자체를 끄고 켜는 스위치: 주문서·설정 두 곳, 끄면 손 안 댄 고정 주문 줄만 빠지고 꺼진 동안에도 알림은 감, 켜면 조건 맞을 때만 바로 채움 (12-08). 규칙은 docs/rooms/order-screen.md 82번. 운영의 Pearl 스위치는 사장님이 직접 누름.
    - [x] 배달 하루만 건너뛰기: 주문서의 Skip this delivery·호박색 띠와 Undo·앞날 스위치, 건너뛴 날은 안 채움, 알림 종류 order_skipped 추가 (12-08). 규칙은 docs/rooms/order-screen.md 83번. 운영에서 실제 날을 건너뛰는 것은 사장님이 직접.
    - [x] 주문 그림(Cart·Confirmation)이 설치 앱에서 안 닫히던 것: 새 창 링크 → 닫기 버튼 있는 공용 그림 창 ShotLink, 뒤로 가기로도 닫힘 (12-08). 규칙은 docs/rooms/order-screen.md 84번. 직원 서류 링크(EmployeeDetail·EmployeePortal)는 같은 종류로 남음.
    - [x] 직원 서류 링크(직원 상세·직원 포털)도 닫을 수 있는 공용 창 ShotLink 로: 그림·PDF(내려받기 버튼)·못 여는 파일 안내, 바깥 주소는 링크 그대로 (12-08). 규칙은 docs/rooms/order-screen.md 85번. 아이폰 시뮬레이터 설치 앱에서 닫기 버튼 위치 확인, 옆으로 밀기는 미확인.
    - [x] 앱 첫 열기 속도·안 열림: 화면별 나눠 받기, /assets 장기 보관, 없는 파일 404+한 번 자동 새로고침, 10초 뒤 "Try again", 읽기 요청 12초 제한·자동 재시도, 안 쓰는 Google 글꼴 링크 삭제 (12-09). 포털 첫 화면 592KB→242KB. 규칙·증거는 docs/rooms/order-screen.md 86번. 남은 결정: 오프라인 보관(sw.js), Railway 무중단 배포 설정, 포털 로그인 하루 만료.
    - [ ] 무중단 배포: 조사만 함 (12-09). 올린 파일 볼륨(/app/uploads)이 붙어 있어 Railway 가 새·옛 서버를 동시에 켜지 않는다 → 파일을 볼륨 밖으로 옮기기 전에는 불가. 사장님 결정 대기. docs/rooms/order-screen.md 87번.
    - [x] 페이지 이동 속도 ②③: 홈·관리 화면 요청을 한 단계로 묶기, 다음 화면 파일 미리 받기, 배포해도 안 바뀌는 공통 파일 분리(화면 하나 고치면 69개 → 2개만 다시 받음) (12-09). docs/rooms/order-screen.md 90번. 남은 결정: 서버 지역 이전, 직전 자료 먼저 보여 주기, 주문표 즉시 반영, 로그인 만료.
    - [x] 주문 버튼 안전 A: 거절될 버튼은 이유와 함께 꺼짐, 같은 버튼 두 번·두 휴대폰은 무해 (12-10). docs/rooms/order-screen.md 91번. 남음: C(주문 하나로 합치기) E B D F.
    - [x] 주문 버튼 C (12-10): 같은 공급처·같은 배송일에 주문이 이미 있으면 전송 때 묻는다 — 대기 중이면 합치기/이걸로 교체/대기 것 유지, 이미 갔으면 추가 주문/새 품목만/보내지 않음. 답 없이 닫으면 바구니에 남고 "N items not sent" 띠, 저녁 8시 자동 전송도 보내지 않고 알림 한 번. 두 휴대폰 동시 누름은 한 번만 실행(임시 DB 시험). F(다시 돌 때 도착일 재계산) 포함. 남음: E → B → D
    - [x] 주문 버튼 B (12-13, 사장님 "캡처대로 올려"): 공급처 사이트가 안 열리는 경우(원인이 Crew 밖)엔 3번 실패해도 사람을 부르지 않고 12분마다 스스로 다시 시도 — 띠가 회색으로 "Trying again by itself until 2:30 pm"(마감 30분 전, 마감 없으면 2시간), 버튼은 Cancel만. 그 시각이 지나면 "Contact the supplier" + Contact supplier / Ordered by phone / Cancel. 임시 DB 시험. E(공급처 목록으로 주문 확인)는 만들어 뒀으나 사장님 결정 전이라 올리지 않음(작업 폴더에만 있음).
    - [x] 주문 기록에 보낸 사람 이름 (12-14, 사장님 "주문 기록에 주문자 이름 표시해"): 휴대폰 공급처 화면의 지난 주문 목록과 최근 주문 목록의 각 줄에 시각 옆으로 이름("Fri, 11 Dec, 5:12 pm · Puspa"). 자동 전송은 이름 대신 기존 "sent automatically" 표시, 모르면 아무것도 안 붙임. 긴 이름은 잘리고 금액은 안 잘림. 표시만 바꿈(컴퓨터 화면 목록은 이미 표시 중).
    - [x] 고정 주문 꺼짐 알림 없앰 (12-14, 사장님 "스탠딩 오더 껐을때는 껐다고 메세지를 보낼 필요 없어"): 꺼져 있고 아무도 안 담았으면 그 공급처 알림은 아예 안 감. 사람이 담은 게 있으면 평소 알림만 가고 "Standing order is OFF…" 꼬리말은 없음. 화면의 꺼짐 표시, 꼭 보내야 하는 주문·보류·하루 건너뛰기·결과 알림은 그대로.
    - [x] 주문 문자가 길이·글자 때문에 거절되지 않게 (12-15, 긴급: Yangzi River 주문이 메모의 이모지 하나 때문에 898자 "유니코드 문자"가 되어 Guni에서 거절됨): 보내기 직전에 휴대폰식 따옴표·줄표를 보통 글자로 바꾸고 이모지는 빼며, 765자를 넘으면 "(1/2) 가게 이름"으로 표시한 여러 통으로 줄 단위로 나눠 보냄(한글 등 다른 글자가 있으면 536자). 저장된 주문·화면의 메모는 입력한 그대로. 일부만 나간 뒤 Send again을 누르면 안 나간 통만 감. 실패 이유는 쉬운 말로 표시. Guni 한도: 유니코드 851자(실제 거절 문구), 일반 문자는 문서상 1224자이나 실제 값은 확인 못 함. 규칙은 docs/rooms/order-screen.md 95번. 검사: shared/smsText.check.ts, server/smsOrder.dbcheck.ts.
    - [x] 주문 메모에 이모지 금지 안내 (12-15, 사장님 "메모에 이모지가 입력이 되면 이모지는 입력이 허용되지 않는다는 메시지 띄워"): 주문 메모 칸(휴대폰·컴퓨터, 모든 주문 방식)에 이모지를 치거나 붙여 넣으면 이모지만 빠지고 칸 바로 아래 "Emoji can't be used in the note." 표시. 나머지 글과 휴대폰식 따옴표·줄표는 그대로 받음(문자를 만들 때 조용히 보통 글자로). 서버 쪽 보호(95번)는 그대로. 캡처 data/order-screen-check/note-no-emoji-PREVIEW.jpg.
    - [x] 주문 버튼 E — "Ordered on site"는 공급처 주문 목록으로 확인 (12-18 올림, 사장님 "올려"; 캡처 data/order-screen-check/onsite-E1~E3): 버튼을 눌러도 바로 "주문됨"이 되지 않고 Crew가 공급처의 주문 목록을 읽음. 목록에 있으면 그쪽 주문번호와 함께 주문됨. 없으면 5분 뒤 한 번 더 읽고, 그래도 없으면 "Not on their order list"로 남아 Try again / Cancel. 읽을 수 없으면(10분 안에 답 없음 포함) "Crew can't check their order list" — 사장님만 직접 확인 후 "Mark as ordered". 확인하는 동안 그 주문의 버튼은 이유와 함께 꺼짐. 규칙은 docs/rooms/order-screen.md 97번. 미확인: 실제 공급처 사이트를 상대로는 아직 한 번도 돌지 않음.
    - [x] 자동 전송이 대기 중인 앞 주문을 만나면 자동으로 합침 (12-18, 사장님 "자동으로합쳐. … 그날짜에 담았다면 그날 보내고싶은거야"): 같은 공급처·같은 배송일의 앞 주문이 아직 대기 중(공급처에 아무것도 안 간 것이 확실)이면 남은 바구니를 그 주문에 합쳐 한 건으로 보냄. 수량 규칙은 "Combine into one order" 버튼과 같음(같은 물품은 수량을 더함). 이 경우 "N items not sent" 띠·알림 없음 — 전송 시각 전 화면 띠는 "N items go at 8:00 pm … added to it"로 바뀜. 평소보다 훨씬 많음 보류는 합친 수량으로 판단. 앞 주문이 이미 갔거나 불확실하면 지금처럼 보내지 않고 띠+알림 1회(사장님께 따로 여쭐 예정). 그 순간 주문이 처리 중이거나 사람이 방금 눌렀으면 아무것도 안 하고 다음 1분에 다시 봄. 규칙 98번, 검사 server/oneOrder.dbcheck.ts.
    - [x] 자동 전송: 이미 간 주문 뒤에 담긴 것은 추가 주문으로 (12-18, 사장님 "추가주문으로 자동전송해"): 같은 공급처·배송일의 앞 주문이 공급처에 간 것이 확실하면, 전송 시각에 남은 바구니를 "Send as an extra order"와 똑같이 두 번째 주문으로 보냄(바구니 그대로 — 앞 주문에도 있던 물품은 바구니에 담긴 수량만큼 다시 감). 띠·"보내지 않음" 알림 없음, 결과 알림은 "an extra order was sent automatically (3 x …)". 예외: 추가 주문만으로 최소 주문 금액에 확실히 못 미치거나(가격 모르는 줄 포함) 앞 주문이 갔는지 불확실하면 보내지 않고 띠+알림 1회. 평소보다 훨씬 많음 보류는 그대로. 같이 고침: 앞 커밋(e6427d7)에서 "불확실" 경우에 알림 없이 매분 다시 보기만 하던 문제. 규칙 99번.
    - [x] 주문 버튼 D — 공급처 목록에 Crew가 넣지 않은 주문이 보이면 사장님께 한 번 묻기 (12-18): 열린 주문 카드에 "Is this the order? … shows an order Crew did not send: 번호, 날짜, 금액. Is it this order?"와 그 주문의 품목, 버튼 "Yes, this is it" / "No". Yes(한 번 더 확인) → 이 주문이 그쪽 번호로 주문됨. No → 그 번호는 다시 묻지 않고 주문은 그대로 진행. 사장님에게만 보임. 두 번·두 휴대폰·순서 뒤바뀜 모두 안전(같은 답은 통과, 반대 답은 이유와 함께 거절). 캡처 data/order-screen-check/candidate-D1~D3. 규칙 100번. 미확인: 실제 공급처 사이트에서 이런 주문이 잡힌 적은 아직 없음. 미결: 답하기 전까지 Try again 등 다른 버튼을 막을지(지금은 안 막음).
    - [x] 주문 버튼 D 보완 — 답하기 전에는 다시 보내지 않음 (12-18, 사장님 "막아"): "Is this the order?" 질문이 열려 있는 동안 그 주문은 누구도·무엇도 다시 보내지 않음 — Try again(꺼지고 이유 표시: 직원 "Waiting for the owner to check an order on the supplier's list", 사장님 "Answer the question above first…"), Crew의 자동 재시도, 같은 배송의 새 전송·합치기, 8시 자동 전송(매분 다시 보다가 답이 나오면 진행). 서버가 막으므로 옛 화면·다른 휴대폰에서 눌러도 같은 이유가 돌아옴. Cancel·Contact supplier는 그대로. 질문이 처음 뜰 때 사장님께 알림 1회 — 새 알림 규칙 "An order needs your answer"(사장님만, 기본 켜짐, 휴대폰 알림). 캡처 candidate-D4·D5.
    - 문자 길이: 물품 3개 + 링크 ≈ 270자(2통 분량), 7개 ≈ 400자(3통 분량). 링크 유무로는 거의 차이 없음.
    - [ ] 매장 자체 연락처(전화·메일) 칸은 Crew에 없음 — 링크 없는 문자 글은 매장 이름만 댐. 필요하면 사장님 결정 후 칸 추가.
    - [ ] 미정(사장님 결정 대기): 거래처 답장이 어디로 갈지(지금은 보내는 메일함 `SMTP_USER`으로 감, Reply-To 안 건드림) / 문자 답장은 Crew가 아직 못 읽음 — 문자 글에도 "reply here"가 들어가므로 주의.
  - [x] 주문 칸은 비어서 시작 (2026-12-03 사장님 지시): 주문서를 열면 모든 수량 칸이 비어 있고 "0 to order". 전에는 '바로 전 주문(또는 인보이스) 수량'이 미리 들어가 있어 중복·실수 주문을 부름(Yangzi 17줄, Nippon은 보낸 직후에도 "4 to order"). 이제 숫자는 직접 넣거나 Suggest(계산기 버튼 → 재고 입력)를 썼을 때만 들어감. 지난 수량은 칸 아래 회색 글 "last N"으로만 보임. 보낸 뒤에는 Suggest로 채운 것도 비워짐. 저장되는 임시 주문(초안)은 원래 없음 — 입력한 수량은 그 화면에 있는 동안만 유지. 추천 계산 자체는 그대로.
  - [x] 아침 주문 알림 계산 (2026-12-03, 사장님 승인·기획방 전달. **아직 아무 데도 올리지 않음 — 견본 승인 대기**): 인보이스 이력만으로 '보통 이맘때 주문하던 물품'을 매장별 영어 글 한 통으로 만든다(재고·사용량 설정 안 씀. 주문 화면의 추천 수량과는 별개). 규칙(`shared/orderReminder.ts`, 검사 `shared/orderReminder.check.ts`): 꾸준한 물품 = 최근 26주 중 8주 이상 구매 / 보통 간격·수량 = 가운데 값 / 알림 날 = 마지막 인보이스 날 + 간격 − 1, 하루만 / 주문 요일이 정해진 거래처는 가장 가까운 주문 요일 / 4일보다 자주 오는 물품·이미 Crew 주문에 든 물품·숨긴 물품·사장님이 고르지 않은 묶음 상품 제외 / 거래처당 5개 + '+N more' / 해당 없으면 글 없음. 받는 주소 `GET /api/robot/order-reminder`(로봇 열쇠, 읽기만) — 보내기는 [문자·알림] 방. 지난 7일 견본 `data/order-reminder-sample-2026-12-03.md`.
    - [x] Sushi 요일 설정 (2026-12-03 사장님 지시, 운영 Settings 화면에서 변경): Yangzi River 주문 화 / 배달 수 (전에는 설정 없음). NIPPON 주문 목·금 / 배달 월·금 (전에는 주문 요일 없음, 배달 월·화·수·금) — 목 주문→금 배달, 금 주문→월 배달. 방법·최소 금액·로그인은 그대로. Sushi의 나머지 거래처는 '주문 요일 없음(필요할 때 주문)' 유지. Sandwich 요일은 사장님이 나중에 한 번에 정함 — 그때까지 손대지 않음.
    - 아침 알림 첫 적용은 **Sushi만**: 주소에 `?store=Sushi`. 견본도 Sushi만으로 다시 만듦(새 요일 반영).
    - [x] 알림 글 모양 (2026-12-03 사장님이 직접 정함): 첫 줄 `[Order]`, 둘째 줄 `Guys, we usually ordered around now`(문구 그대로), 매장 이름 없음, 거래처 이름 한 줄, 물품은 한 줄에 하나씩 쉼표로 끝내고 마지막 줄에 `+N more`, 거래처 사이 빈 줄.
    - [ ] 사장님 견본 확인 후 조정 후보: 물품별이 아니라 거래처별로 묶기(지금은 글이 1~2개씩 흩어짐) / 주말 알림을 금요일로 당기기 / 거래처당 개수 한도.
  - [x] Products 목록도 오래된 물품은 아래로 (2026-12-03, 사장님 요청: 주문 페이지처럼): 주문 화면과 같은 규칙(`onOrderList`) — 그 공급처의 가장 최근 주문일에서 30일 안에 주문·인보이스가 없으면 '한 달 넘게 주문 안 한 물품 · N' 구분선 아래. 날짜는 두 매장 합친 것(`listProducts`의 `lastOrdered`·`supplierLatest`, 인보이스 + Crew에서 보낸 주문). 위아래 각각 최근 구매순, 검색·공급처 버튼은 양쪽에 그대로. 고정(+)·설정 없음. 배포 시점: Sushi 위 72·아래 33, Sandwich 위 86·아래 91.
  - [x] Products 화면 새 디자인 (2026-12-07, 사장님 승인 시안 `data/mockups/products.png`, "영어로해"): 휴대폰 먼저, 전부 영어. 목록 = 사진·우리 이름·'공급처 짧은 이름 · 크기'·최근 가격(100g당/개당, 오르내림 %); 매장·공급처는 선택 상자, 비용 항목·숨김 포함은 필터 버튼 안; '한 달 넘게 주문 안 한 물품'은 접힘(검색 중엔 자동으로 펼침). 상품 하나 = 옆에서 나오는 창, 가격 먼저(그래프·마지막 구매·횟수) → 접힌 다섯 줄(이름·직원 주문 단위·가격 기록·비슷한 것 비교·숨기기). 가격 비교 = 묶음마다 카드, Cheapest 표시, 아이디어는 맨 아래 카드 하나. 묶음 이름 바꾸기·지우기는 진짜 창. 10센트 미만은 센트로(4.5c each). 계산·자료 변경 없음(목록 응답에 공급처 짧은 이름만 추가). 커밋 2e8130e·98c31b5·02eb3dd. 캡처 `data/order-screen-check/products-new-*`.
  - [x] Products 사진: 앱 안에서 보기 + 사진 바꾸기 (2026-12-07, 사장님: "사진을 교체할수없어… 사진을 눌러서 본 후에 나갈 방법이 없어"). 원인: 새 디자인에서 사진을 '사진 주소를 새 창으로 여는 링크'로 만들어, 홈 화면 앱에서는 주소창·뒤로 버튼 없는 사진만 떴음(주문 화면은 처음부터 앱 안 창이라 문제 없음). 이제 앱 안 창(X·Close·바깥 누르기·휴대폰 뒤로 가기로 닫힘; 뒤로 가기는 사진 → 상품 창 순서로 닫고 페이지를 떠나지 않음). 이름 아래 'Change photo'/'Add photo' — 주문 화면과 같은 올리기 길·1200px 줄이기. 사진 지우기는 서버에 길이 없어 안 넣음. 커밋 6123db8. 실제 올리기는 운영 사진을 바꾸게 돼 시험 안 함.
  - [x] Products 상품 창 안쪽 정리 (2026-12-07, 사장님: "Product details 화면 정리해"; 모양만, 칸·저장 그대로). 가격 기록은 표 대신 한 줄에 한 건(날짜+출처 / 가격+수량·매장), 'Prices include GST.' 한 번. 손으로 가격 추가는 조용한 버튼 → Price·Date 나란히(오늘 날짜 미리 채움)·Note·'Add price'. 직원 주문 단위는 한 문장처럼('Staff order in' / 'Supplier sells in' / '1 Fish = [2] Fillet' / 'Billed by weight (kg)' / 평균 무게는 체크했거나 값이 있을 때만). 입력 칸은 창 전체 한 가지(채워진 모양, 48px, 글자 16px). 묶음 목록의 Recommend는 글 아래로. 위·아래 안전 구역 반영. 커밋 401f42a. 확인: 390 폭에서 가로 넘침 없음, 칸 15개 모두 48px/16px.
  - [x] Products: 손으로 추가한 상품이 목록에 안 뜨던 것 (2026-12-09, 사장님: "새로운 물품을 추가했는데 리스트에 안떠"; 20f7840). 원인: 목록은 "그 매장 인보이스로 산 상품"만 고르는데 손으로 추가하면 가격에 매장이 안 붙음. 어느 매장에도 안 붙은 상품은 모든 매장 목록에 뜨게 하고, 추가 창이 지금 고른 매장을 가격에 붙여 그 매장 주문 화면에도 뜨게 함. 남은 것: 이미 만든 Takeaway Ginger는 주문 화면에 아직 없음(매장 붙이기는 사장님 확인 뒤), 가격 없이 추가한 상품은 주문 화면에 안 뜸.
  - [x] Products: Compare prices에서 묶음 만들기 (2026-12-09, 사장님: "묶음을 생성하고 묶는 기능이 Product 페이지에 있어야할거같은데 어디있지?", 시안 `data/mockups/new-group.png` 승인; 772f33b). 검은 "New group" 버튼과 카드마다 "Add products" 줄 → 이름·검색·체크하는 창. 새 묶음은 맨 위에 테두리로, 알림에 Undo(10초). 기존 두 방법(상품 안, 아이디어 카드)은 그대로. 남은 것: 진짜 iPhone 확인, 사진 있는 상품으로 확인.
  - [x] Products: 접힌 "Not ordered for over a month" 줄에 "+" (2026-12-18, 사장님: "+가 없어" → "넣어"; 209a0d3). 주문 화면의 "+"와 같은 호출(`PUT /api/ordering/:storeId/pin`)·같은 30일 규칙. Products 목록도 이제 고정 날짜를 읽어 고정한 상품이 위 목록으로 올라감. 남은 것: 운영에서 "+"를 실제로 눌러 보는 시험은 안 함(주문 목록이 바뀜).
  - [x] Nippon·Escalate 크기 빈칸 사이트 조사 (2026-12-03): 실제 4개뿐 — 김발 CB30002 1개로 입력, 마사고 BE10008(그램 불명)·랩 TP-CW33/45는 인보이스 대조로 롤 1개 확정 → 1개로 입력(6줄 모두 수량 1, $19.60=33cm·$26.13=45cm, 사이트 정가의 80%; 길이 단위는 없음). 마사고만 확인 필요. `data/pack-sizes-2026-12-03.csv`(저장소 밖).
  - [x] 나머지 거래처 크기 조사 (2026-12-03): 3개 입력(Bakery 베이글·크루아상 1개씩, Pirovic 달걀 상자 180개). 활성 중 모르는 것 26개(Yangzi 20 — 사이트가 위험 사이트로 차단돼 조사 불가, Bakery 5, Pace Farm 달걀 1) → 사장님께 선반 확인 목록 전달. `data/pack-sizes-remaining-2026-12-03.csv`(저장소 밖).
  - [ ] 크기 없는 활성 26개 + 마사고 2개 사장님이 포장 보고 입력. 나중에: 공급처 사이트(Nippon 등) 상품 정보에서 크기 읽어오기 검토.
  - [x] 웹사이트 주문 로봇 1단계 뼈대 (2026-12-02, 사장님 승인): 공급처 설정 '웹사이트' + 주문 링크가 로봇 대본 있는 사이트(Nippon, Escalate 업체용 Unleashed, Pearl — `shared/orderRobot.ts`)면 주문서 창에 '로봇이 장바구니에 담기'. purchase_orders에 channel robot, 상태 queued → working → in_cart | failed → (직원이 사이트에서 주문 후 '사이트에서 주문 완료했어요') sent. 모든 줄에 공급처 코드가 있어야 맡겨짐(이름으로 추측 안 함). 로봇은 이 맥(나중에 맥미니)의 `robot/` — 크롬 별도 프로필(~/.crew-robot), 30초마다 `/api/robot/next`(비밀표 ORDER_ROBOT_TOKEN), 장바구니 캡처·대조 결과를 돌려줌, 20분 넘게 안 끝나면 실패 처리(다시 돌리지 않음 — 반쯤 담겼을 수 있어서). 주문서 창 미리보기에서도 메모 칸 보임.
  - [x] 로봇 '끝까지 책임' 사다리 (2026-12-02, 사장님 원칙: 못 했다고 끝나면 안 됨): 로봇은 '장바구니를 주문과 똑같이 맞추기'(모자란 것만 채움 → 다시 돌려도 두 번 안 담김), 실패하면 3분 뒤 다시(총 3번), 20분 넘게 안 끝나면 다시 대기열로. 그래도 안 되면 / 장바구니에 담긴 채 15분 / 로봇이 10분 넘게 응답 없음 → 주문 화면 맨 위 빨간 '조치 필요' 띠(다시 로봇에게 / 사이트에서 주문 완료 / 취소+이유) + 보낸 사람·사장님께 30분마다 메일, 닫힐 때까지. 품절은 빼고 담고 알림. 공급처별 '자동 주문' 스위치(사장님만, 기본 꺼짐) — 켜면 로봇이 마지막 주문 버튼까지(대본에 place 단계가 있을 때). 로봇은 창 없이 주문 때만 켜짐(재 보니 약 0.7GB, 끝나면 0), 공급처 사이트 외 주소는 못 엶, 로그인은 Crew에 저장된 정보를 그 주문 처리 중에만 받아 스스로 함.
  - [x] 로봇 대본 3곳 담기·장바구니 읽기 (2026-12-02, 이 컴퓨터가 맥미니): 로그인은 Crew 저장 정보로(사장님이 연 ROBOT_SETUP_UNTIL 동안만 주문 밖에서도), Nippon은 창 없는 크롬을 403으로 막아 창 보이는 크롬으로 실행. Nippon·Pearl은 브라우저 닫으면 로그인 풀림 → 주문마다 다시 로그인. 세 곳 모두 장바구니가 계정에 저장됨(사장님 크롬에서도 보임). Nippon = '코드,수량' 붙여넣기(/cart/upload-order-csv), Escalate = Unleashed 코드 검색 카드에 수량 한 글자씩 → Add, Pearl = /Main/SearchProducts?key=코드, 재고 Not Available이면 품절. 시험(trial)으로 1개씩 담고 읽기 ✓, 시험 물건 빼기(untrial) ✓ — Escalate는 휴지통이 안 먹어 Clear Cart + Yes(시험 물건만 있을 때만).
  - [x] 로봇 늘 켜 두기 + 첫 실제 주문 (2026-12-02): LaunchAgent `com.crew.order-robot`(로그인 시 자동, 꺼지면 다시 켬, 기록 robot/out/robot.log). 대본 있는 사이트는 사장님(ADMIN)만 로봇 버튼 — 휴대폰 직원 화면에서도. 사장님 휴대폰에서 Nippon 장어소스 1개 → 13초 만에 장바구니 담김·대조 통과·사진 → 취소(test)·장바구니 비움 ✓. (휴대폰 홈 화면 앱은 완전히 껐다 켜야 새 화면이 뜸)
  - [x] Escalate·Pearl 실제 로봇 주문 (2026-12-02): 21초·34초 만에 담김·대조 통과, Pearl은 2필렛 → 1 Fish로 담김.
  - [x] 빨간 띠 '취소' = 로봇이 그 주문 물건만 사이트 장바구니에서 빼기 (2026-12-02, 사장님 요청): 상태 cancelling → clearing → cancelled, 실패 3번이면 cancel_failed(빨간 띠 '장바구니 직접 비웠어요' + 30분마다 메일). Escalate는 휴지통이 안 먹어 장바구니가 전부 그 주문 물건일 때만 Clear Cart, 아니면 사람에게.
  - [x] 문자 1단계 (2026-12-02): 사장님께 가는 메일 알림은 끔(바로 못 봄). Guni SMS — DSMall과 같은 계정이지만 Crew 전용 번호 61485834235·전용 App Token(Railway StoreManager `GUNI_API_KEY`). 기본 발신 번호(DSMall 61425375370)와 계정 답장 주소(dsmall.com.au)는 손대지 않음. `server/sms.ts`: 보낼 때마다 발신 번호 지정, 하루 60건 한도(공유 충전금 보호), sms_log 기록. 로봇 알림 = 문자(보낸 직원 + 사장님, 30분마다, 밤 10시~아침 6시 쉼). 문자 주문 공급처(Pomona·Maru·Green Star)는 주문서 창 '문자로 보내기'. 사장님 화면 맨 아래 문자 상태 + 시험 문자 버튼.
  - [x] Guni 403 차단 임시 복구 + 고정 주소 (2026-12-03): 11-27쯤부터 Guni 입구(AWS)가 Railway(유럽) 요청을 403으로 막아 Crew·DSMall 문자 불통 → 12-02 문의, 12-03 항의 메일 → 12:23 Guni(Ruben) 사과·임시 개방·500건 크레딧 약속 → 12:42 Crew 번호 61485834235로 첫 실제 문자 발송 성공(Guni 기록 DELIVERED, 사장님 수신). Railway Pro로 올리고(사용량이 이미 월 $19~24라 추가 비용 $0~1) 고정 나가는 주소를 켬: Crew 12:54(208.77.244.242 · 152.55.184.241 · 152.55.185.189), DSMall 13:04(208.77.244.240 · 152.55.184.240 · 152.55.184.241) — 모두 공유 주소, 지역을 바꾸면 주소가 바뀜. 13:12 주소를 담은 회신 발송. 코드 변경 없음. 자세한 기록은 `docs/rooms/sms.md`.
  - [x] (2026-12-03 Guni가 주소 5개 등록 회신, 시험 문자 DELIVERED. 실제 나가는 주소 직접 측정은 미완 — 문자방 노트 20번) Guni 허용 목록 등록 확인 대기(임시 개방이 언제까지인지 모름). 다시 막히면 주문 화면 맨 아래 문자 상태 줄이 `key not working`으로 바뀜. 답 없는 질문(차단 시점·이유, 사전 공지), 번호 두 줄 청구, 500건 크레딧 입금, DSMall 실제 발송 확인도 남음. 예약 작업 `guni-reply-watch`는 사건이 끝나면 끌 것.
  - [ ] 문자 막힘 조기 경보(제안, 미착수): 한 시간에 한 번 Guni 키 확인 → 막히는 순간 사장님에게 이메일. 지금은 로봇 경고 문자가 조용히 실패함. Railway 고정 주소는 Shared라 바뀔 수 있음.
  - [ ] 아침 주문 알림 올리기 (2026-12-03): 계산은 주문 화면 방(`GET /api/robot/order-reminder?store=Sushi`), 올리기는 맥미니의 `robot/remind.mjs` → Aside → WhatsApp. 하루 한 번(처리 표시 `robot/out/remind-sent.json`, 불분명해도 재시도 없음), 올릴 것 없으면 안 올림. 12-03 사장님 본인 방 "Peter Kang (나)"에 11-30 글을 두 번 시험(옛 모양 13:59, 새 모양 14:04) — 한 메시지·줄바꿈 그대로 확인. **매일 11:00 자동 실행 등록됨(12-03 14:07, 맥미니 `com.crew.order-reminder`, 본인 방만; 설치 직후 가동 확인 "nothing due"). 첫 실제 글은 12-04 11:00 Nippon 예상.** 단톡방 "sushime"으로 바꾸는 것은 사장님의 별도 승인 필요. 남은 것: 이틀 연속 못 올리면 사장님께 문자(서버 연결 필요). 기대는 것: 맥미니 켜짐, Aside, WhatsApp Web 로그인. `docs/rooms/sms.md` 18번.
  - [ ] 단톡방 글 올리기 — Crew 대기함 연결 (2026-12-06, 알림 2단계의 맥 쪽): `robot/remind.mjs --outbox`가 대기함 글을 한 번에 1개씩 Aside로 올림(먼저 잡고 올림, 하루 6개, 3시간 넘으면 버림, 실패 시 1시간 쉼). 자체 점검 통과, 본인 방 `test` 게시 확인. 12-06 저녁 사장님 직접 지시로 5분 자동 실행 등록(`com.crew.whatsapp-outbox`) + 대상 방 `sushime` 전환 완료(등록 때 대기함 0건). 아침 11시 주문 알림은 아직 본인 방. **남은 것:** 첫 실제 게시 확인, 서버에 "못 올렸다" 신고 길 없음(기획방 전달). 문자방 노트 21번.
  - [ ] Telegram 예비 알림: 보류 (2026-12-03 사장님 결정 — 전용 봇이 필요해 간단하지 않고, 문자가 되고 있고, 급하지 않음). 문자가 다시 막힐 때만 다시 검토. 지금 사장님 알림 = 문자만. 조사 내용(Aside로는 못 보냄, Crew 전용 봇이면 서버가 직접 보낼 수 있음, 약 20분 작업)은 `docs/rooms/sms.md` 16~17번.
  - [ ] 문자 답장 받기: Guni 답장 주소는 계정 하나(DSMall 것)라 못 씀 → Guni Reply Settings에서 61485834235 답장만 Crew가 읽는 메일로 보내 받기(번호별 설정 가능). 또는 Guni 하위 계정(지원팀 권한 필요)으로 완전 분리. 61485834235가 Sender IDs에 두 줄(청구는 1건) — Guni에 문의.
  - [x] 웹사이트 주문 확인 화면 개편 (2026-12-03, 사장님 승인·기획방 전달): 웹사이트로 주문하는 거래처는 Send 때 메일 형식 대신 확인 목록(사진·우리 이름·수량·줄 금액·예상 합계·메모). 경고(막지 않음): 지난번의 2배 이상, 사장님 비추천, 같은 묶음에 5% 넘게 싼 것(`shared/orderQty.ts` `muchMore`·`cheaperMate`). 버튼은 Edit + 주 버튼 하나 — 로봇 있는 사람 "Add to supplier cart"(아직 주문 아님 안내), 없는 사람 "I ordered on the site"(기록만). Copy는 작은 링크. 운영 화면 Nippon·Escalate, 휴대폰 폭 확인.
  - [ ] 새 주문 흐름 (2026-12-03 사장님 확정, 자세한 설계·조사·순서는 `docs/rooms/order-robot.md` 10~13장): 로봇이 처음부터 마지막 주문 버튼까지 + 강한 감시. 주문 버튼은 한 주문에 한 번만, 불분명하면 사이트 주문 기록으로 판단. 주문번호·합계·배달일·완료 캡처 보관. 감시 1(몇 분 뒤 기록 대조 + 하루 한 번 역방향). 만들 순서: 주문 기록 읽기(Escalate → Nippon → Pearl) → Crew 칸·잠금 → 사이트별 메모·주문 버튼·완료 읽기(Escalate → Nippon → Pearl). 실제 주문 버튼 시험은 사장님이 진짜 주문 넣을 때만.
  - [x] 새 주문 흐름 공통 준비 1~4 (2026-12-03, 커밋 0f8a4c7·5e25ea8): 로봇이 서버가 내준 일에 한해 스스로 로그인, 2번 연속 실패하면 그 사이트 정지. 세 사이트 주문 내역 읽기(하루 한 번 + 주문 5분 뒤). 주문번호·합계·배달일·캡처 칸, `placing`, 한 번만 누름 잠금, 대조 규칙(`shared/orderWatch.ts`), 사장님 화면 `/admin/order-watch`, 10% 가격 차이·품절 메모. 운영에서 세 곳 읽기 확인. 자세히는 노트 14장.
  - [x] Pearl 첫 실제 주문 시험 준비 (2026-12-03, 커밋 8aa6f25): 한 단계씩 진행(로봇이 단계마다 사진을 빨간 띠에 띄우고 사장님이 Continue를 눌러야 다음으로), 한 번만 누름은 첫 Place Order 직전에 기록, 결제·처음 보는 화면은 스스로 누르지 않음, 메모 30자 영문 규칙, 주문번호 읽기, '누르는 중' 상태와 사람 마무리 버튼, Auto-order 스위치를 켜면 직원에게도 로봇 버튼(Pearl만). 실제 사이트에서는 한 번도 안 돌려 봄 — 시험 날 순서표·뒷처리는 `docs/rooms/order-robot.md` 15장.
  - [x] Nippon 시험 주문 준비 (2026-12-03): Nippon이 시험 주문 1건(코멘트 `Test order, Please cancel`)을 요청. 결제 화면 확인, 메모 넣기·주문 단계 대본 작성(시험 메모가 아니면 안 누르는 잠금, 한 단계씩 확인), 버튼 직전까지 예행연습 2회 성공. 장어소스 1개가 Nippon 장바구니·Crew 빨간 띠에 남아 있음 — 사장님 승인 뒤 그 주문으로 시험. 순서는 `docs/rooms/order-robot.md` 17장.
  - [x] Nippon 시험 주문 성공 + 뒷정리 (2026-12-03): Order #537559(15:11, 사장님이 직접). 고친 것: 주문 시각 11시간 어긋남(서버가 시간대 없이 보내던 것), 공급처 합계·Crew 예상 표시, '공급처가 취소' 처리, 멈춤 안내문, 시험 메모 느슨한 비교(`NIPPON_TEST_ONLY` 스위치), 장바구니·완료 사진 둘 다 보관. `docs/rooms/order-robot.md` 18장.
  - [x] 시험용 장치·Continue 단계 제거 (2026-12-03, 사장님 결정): Nippon '시험 주문만' 잠금 완전 삭제, 한 단계씩 확인(Continue) 삭제 — Crew에서 한 번 보내면 로봇이 장바구니·메모 대조 후 주문 버튼을 한 번 누름. 안 맞으면 안 누르고 빨간 띠에 이유. `docs/rooms/order-robot.md` 19장. Pearl 주문 단계는 실전 미검증.
  - [x] Green Star 로봇 대본 (2026-12-03, 사장님 결정 — 개발자 메일 보류, 니뽄 방식 먼저): 앱의 웹 화면 `98260693.com`으로 로그인(비밀번호 화면만, Send·Register 금지)·코드 정확 일치 담기·장바구니 비교·Remark 메모·주문 작성 화면 비교·맨 아래 버튼 한 번·주문번호 읽기·주문 기록 읽기. Crew 주문 없이 예행연습 통과(버튼 안 누름). 첫 실제 주문은 사장님이 Auto-order를 켜고 넣는 진짜 주문. `docs/rooms/order-robot.md` 20장.
  - [x] 로봇 창이 키보드를 뺏지 않게 (2026-12-03, 사장님 신고): 로봇 Chrome을 창 없이 뒤에서 시작하고 창·탭을 뒤쪽에 만듦(`robot/run.mjs` `browser()`). 네 사이트 읽기·담기 동안 앞 앱이 한 번도 안 바뀜(0.08초 간격 기록). Nippon은 창 없는 방식(headless)을 403으로 거절해 진짜 창이 필요. 사장님 직접 로그인 창만 앞으로 나옴. `docs/rooms/order-robot.md` 21장.
  - [x] Green Star "배송일 확인" 창 (2026-12-04, 사장님 "로봇 고쳐"): 주문 버튼 뒤 매번 뜨는 "Please confirm the delivery time: <날>" 창의 Confirm을 한 번 누름 — 문구가 글자 그대로이고 주문 화면의 배송일과 같을 때만. 다른 문구·다른 날·두 번째 창은 누르지 않고 멈춤, Cancel은 안 누름. 실제 Confirm은 다음 실제 주문이 첫 실행 (docs/rooms/order-robot.md 22)
  - [x] 공급처 장바구니에 남은 물건은 먼저 비움 (2026-12-04, 사장님 결정 — 장바구니는 로봇 것): 이 주문 것이 아닌 물건이 있으면 사진·기록 한 줄 남기고 통째로 비운 뒤 담음, 안 비워지면 멈춤. 네 사이트 공통 (docs/rooms/order-robot.md 23)
  - [x] Green Star 첫 실제 로봇 주문 통과 (2026-12-04 6:59 pm): SNB17×12, 배송일 확인 창 Confirm 1번, 배송 12/5, $797.40 (docs/rooms/order-robot.md 24)
  - [x] Crew에서 고른 배송일(deliverOn)을 사이트에 맞춤 (2026-12-04): Pearl·Nippon은 사이트 달력에서 그 날을 고르고 확인, Green Star는 비교만(다르면 주문 전 멈춤), 안 되는 날이면 주문하지 않음. Pearl의 "Is … correct?" 날짜 확인 창도 처리. 실제 사이트 첫 실행은 다음 실제 주문 (docs/rooms/order-robot.md 25)
  - [ ] Green Star 배송일 선택기(굴리는 선택기)를 로봇이 직접 고르게 — 실제 화면을 읽기 전용으로 본 뒤. Escalate 결제 화면의 배송일도 미확인
  - [x] 직원에게 보이는 로봇 문구에서 "robot" 빼기 (2026-12-04, 사장님 결정): 카드에 뜨는 실패·안내 문구를 Crew가 말하는 것처럼, 버튼 이름은 화면과 같게("Try again"). 사장님 경고 문자 문구는 그대로 (docs/rooms/order-robot.md 26)
  - [x] 주문 버튼 뒤 결과 불명확 → 자동 확인 (2026-12-04, 사장님 "자동 확인 만들어"): 공급처 주문 기록을 읽어 찾으면 주문됨, 두 번 읽고 없으면 "NOT ordered"로 다시 시도 허용, 애매하면 빨간 띠로 사람에게. 그동안은 "처리 중". 사이트에서는 읽기만 함 (docs/rooms/order-robot.md 27)
  - [x] 멈춘 이유를 자료로도 남김 (2026-12-04, 사장님 원칙: 직원은 공급처 사이트에 안 들어간다): 주문 목록의 `stop` = `{reason, who, ordered, items?, day?, note?, said?}` — 배송일(`delivery_day`)은 요청한 날·사이트가 주는 날까지. Pearl 달력에서 멈추면 바로 "주문 안 됨"으로 돌려줌. 직원 문구에서 "사이트에서 하라" 삭제. 일 받아 가는 간격 30초→10초. 품절·장바구니 막힘 처리는 결정 대기 (docs/rooms/order-robot.md §28)
  - [x] 품절 처리 확정 (2026-12-04, 사장님 "지금처럼 나머지만 주문"): 일부 품절이면 나머지를 주문하고 빠진 줄을 주문 목록의 `leftOut`으로 전달, 전부 품절이면 버튼을 누르지 않고 "주문 안 됨"(`stop.reason = out_of_stock`) (docs/rooms/order-robot.md §28)
  - [x] Pearl 첫 실제 주문 실패 수습 (2026-12-04 밤): "Your Delivery Address" 창 처리(확인된 주소 하나·선택됨일 때만 OK), 열린 창을 "끝"으로 착각하지 않게, 자동 확인이 버튼 전에 읽어 둔 옛 주문을 후보로 잡지 않게(`first_seen_at`), 사람에게 넘긴 뒤 계속 읽던 것 중단, 확실히 안 들어간 멈춤은 바로 "주문 안 됨" (docs/rooms/order-robot.md §29)
  - [x] 사장님 전용 "공급처가 배달일을 바꿨어요" (2026-12-04 밤, 사장님 "둘다해"): 주문됨 주문의 배달일을 Crew 기록에서만 바꿈(사이트는 안 건드림), 주문 때 사이트 날짜와 누가·언제 바꿨는지 보관, 카드에 "changed by owner". 주문 직후 읽기는 하루 한도에서 제외 (docs/rooms/order-robot.md §30)
  - [x] 두 번째 눈 1단계 — 보고 진단만 (2026-12-04 밤, 사장님 승인): 스크립트가 설명 못 한 멈춤을 사장님 알림 전에 Claude가 한 번 봄(`server/secondLook.ts`, 사이트엔 아무것도 안 함). `ANTHROPIC_API_KEY` + `SECOND_LOOK=on` 둘 다 있어야 켜짐 — 저장 화면 시험은 열쇠가 없어 아직 못 함. 2단계는 미착수 (docs/rooms/order-robot.md §31)
  - [x] Pearl "다음 배송만" (2026-12-06, 사장님 "시작해"): 일감에 `expectDay`가 있으면 달력에서 가장 빠른 초록 날만 고르고, 그 날이 Crew가 알려 준 도착일과 다르면 날짜 확인 전에 멈춤(주문 안 됨, `delivery_day`/`retry`). 더 늦은 날을 맞춰 고르지 않음. 조사: Pearl은 배송일을 따로 기록함(상세의 접힌 칸), 정기 주문 기능 없음. 실제 사이트에서는 아직 안 돌았음. 남은 것: "Try again" 때 `expect_day` 재계산 여부(주문 화면 방). docs/rooms/order-robot.md §32
  - [x] Pearl 주문 시간 줄이기 (2026-12-06, 사장님 승인 "달력 확인은 그대로"): 로그인·장바구니 쪽의 정해진 기다림을 "나타날 때까지, 길어도 예전 시간까지"로 바꿈(담기 뒤 2초, 장바구니 읽기 1.5초×3, 지우기·메모), 연달아 두 번 읽던 장바구니를 한 번으로, 로그인 화면 두 번 열기 한 번으로. "Place Order" 뒤(주소·달력·날짜 확인·번호 읽기)는 그대로. 로그인 이어 쓰기는 안 함(브라우저를 계속 켜 두거나 로그인표를 따로 저장해야 함). `robot.log`에 일감마다 단계별 `+초` 줄. 실제 주문에서 줄어든 초는 다음 실제 주문 로그에서 확인 → `docs/rooms/order-robot.md` §33
  - [x] 주문 목록 읽기에 송장 번호 (2026-12-06, AP "Cancelled order" 배지용): Pearl 목록의 `PSF_69195 /- INV-84281`에서 `invoice`를 따로 보냄(`no`는 그대로). Nippon·Unleashed·Green Star는 목록에 송장 번호가 없어 그대로 → `docs/rooms/order-robot.md` §34
  - [x] **임시** Pearl 만료 인증서 예외 (2026-12-10, 사장님 직접 승인): 인증서가 12월 10일 11:05 am 만료 — Pearl 일감으로 연 브라우저에서만, 그 인증서(공개키 지문) 하나만, 12월 17일 0시까지 통과. 다른 사이트는 전부 검사 그대로. **Pearl이 갱신하면 `expiredCert` 삭제** → `docs/rooms/order-robot.md` §35
  - [x] Escalate(Unleashed) 주문 버튼 누르기 (2026-12-10, 사장님 직접 승인): 마지막 화면에서 아는 주소 하나만 고르고, 품목·메모·날짜를 다시 읽은 뒤 "Place Order Now"를 한 번 누름. 그 뒤는 아무것도 안 누르고 새 `SO-` 번호를 화면·주문 목록에서 찾음. 가짜 화면 시험만 됨 — 누른 뒤 화면은 실제로 본 적 없음 → `docs/rooms/order-robot.md` §36
  - [x] Escalate 첫 실제 주문 뒤 마무리 (2026-12-10): 새 주문이 번호 없이 "Pending"으로 올라오는 것을 읽게 함(안 읽으면 "주문 안 됨"으로 오판). 로봇이 "Thank You" 화면 + 새 Pending 줄을 완료로 인정. 서버가 Pending 줄에 `SO-` 번호가 붙으면 같은 주문으로 이어 줌(합계·품목이 같고 후보가 하나일 때만) → §36
  - [x] "눌러도 문제가 없어야 한다" 1차 (2026-12-10, 사장님 규칙): 다시 돌리는 주문은 누르기 전에 거래처 주문 목록부터 확인 — 이미 있으면 그 번호로 "주문됨", 다시 주문 안 함. 확인 중인 주문은 취소 불가. 감사 표·제안(버튼 끄기와 이유, Crew가 스스로 재시도, 열린 주문에 합치기, 손 주문, "Ordered on site" 증거)은 기획방으로 → §37
  - [x] 버튼 제안 B·D·E 로봇 쪽 (2026-12-10, 사장님 "모두 진행"): Crew 밖 원인 표시(`outside`·`cause`), "주문 목록에 있나" 확인(`askOnList` → `site_check`), Crew가 모르는 주문 후보(`site_candidate`). 계약서 `docs/rooms/order-robot-contract.md`. 화면·재시도 시간표·합치기는 주문 화면 방 → §38
  - [x] Pearl 만료 인증서 임시 예외 삭제 (2026-12-18, 사장님 "지워"): Pearl이 인증서를 갱신(2027-06-27까지)해 예외 코드를 통째로 지움. Pearl도 다른 사이트와 똑같이 검사 → §39
  - [ ] 남은 것: 주문 화면에 `placing`·주문번호·증거·가격 경고·대조 패널 붙이기([주문 화면] 방 커밋 뒤), 메뉴 링크, 알림 연결(`watchProblems`, [문자·알림] 방), 사이트별 메모·주문 버튼·완료 읽기(Escalate부터, 실제 주문 날).
  - [ ] 조사에서 남은 것 (2026-12-03): Nippon·Pearl은 Aside 로그인이 풀려 주문 기록·상세 화면 구조를 못 봄. 세 곳 결제·완료 화면 못 봄. 주문 확인 메일은 개인 Gmail엔 없음(회사 메일함·Crew 받은 메일은 미확인). Nippon 약관에 로봇 금지 문구 — 사장님 결정 필요. 직원 계정의 새 확인 화면은 직접 못 봄.
  - [ ] 다음: Escalate·Pearl도 Crew에서 실제 로봇 주문 시험 → 통과하면 ROBOT_READY에 켜서 직원 화면에 버튼. '조치 필요' 메일이 실제로 오는지 확인(15분 둬 보기). 배송 메모 넣기, 자동 주문(place) 단계. 휴대폰에서 수량 칸 키보드가 안 뜬 곳 확인(사장님 제보, 어느 칸인지 미확인).
  - [ ] 주의: 사장님이 맥미니에서 trial/untrial 같은 명령을 돌리는 동안 로봇 주문이 들어오면 같은 브라우저 프로필을 동시에 열려다 그 주문이 한 번 실패할 수 있음(재시도로 넘어감).
  - [x] Pearl 연어 단위 (2026-12-02, 사장님 설명): 직원은 필렛으로 세고·주문(Fillet), Pearl에는 마리로(필렛 2 = 1마리, 홀수는 올림), 인보이스는 kg × $28. 물품마다 '직원 단위 / 공급처 1개 = 직원 단위 몇 개 / 공급처 단위 / 무게로 청구 / 1개 평균 kg' 칸(`shared/orderUnits.ts`, Products 창에서 설정). 주문 화면 가격·지난번 주문·사용량 힌트를 필렛으로 바꿔 보여 주고(평균 4.5kg/마리 → 필렛당 약 $63), 주문서·로봇엔 마리 수, 인보이스 대조는 무게 물건이면 개수 비교 안 함. 연어(Per/Fish)에 코드 FWASCUTTX1·값 넣고 Per/Kg 중복(인보이스 1줄)을 합쳐 숨김.
  - [ ] (나중) 연어 평균 무게 자동 보정: Crew 주문 마리 수 ↔ 인보이스 kg으로 unit_kg 갱신.
  - [ ] (다음) 사다리 3단계: 대본이 막히면 Claude가 로봇 브라우저 안에서 해결(허용 사이트만, 장바구니 대조 통과해야 인정). 문자 알림(SMS API) 붙이기, 매니저 홈에도 빨간 띠, 공급처 마감 시각 1시간 전 긴급 알림.
  - [ ] (나중) 맥미니로 옮기기 + 자동 실행(launchd), 로봇 꺼짐 알림, 검증된 공급처는 마지막 주문 버튼까지.
  - [x] 추천 기간 계산 바꿈 (2026-11-30, 사장님 승인): 배달 요일 = '배달 가능한 날'(주문하는 날 아님). 추천 = 다음 배달까지 남은 날 + 주문 간격(설정값, 없으면 지난 90일 인보이스 평소 간격). 설정의 '주문 간격 N일마다' 칸 항상 보임(전엔 배달 요일 고르면 숨음). 예: Escalate(월~금 배달, 12일 간격) 2일→13일, Nippon(월·금, 7일) 월요일 주문 7일→11일. Sushi Nippon 배달 요일에 월요일 추가(금만 있었음, 운영 DB).
  - [ ] 2단계: 다른 공급처가 더 싸면 안내 — 묶음은 넓어서(용량 섞임) 1L/1kg/1개당으로 비교, '같은 물건' 짝은 자동 제안 + 사장님 확인. 급한지(지금 재고가 그쪽 다음 배달일까지 버티는지) 보고 '그쪽 주문으로 옮기기'.
  - [ ] 3단계: 공개 견적 — 물품 사진 칸, 공급처별 로그인 없는 견적 링크(사진·규격·주당 사용량만, **지금 공급처 이름·가격은 안 보여 줌** — 사장님 결정 2026-11-28), 비교표에서 채택 → 그 공급처 주문 목록에 등록, 비싼 쪽 '비추천'. 견적 유효기간, 채택 후 인보이스 가격이 견적보다 높으면 알림. 견적 메일은 보낼 때마다 사장님 확인.
- [ ] C단계: 주문(공급처별 주문서) — 2026-10-19 사장님 답: 주문은 매장 매니저가 · Ordermentum 앱/문자/이메일 혼용 · 수량은 학기/방학 주당 사용량 − 남은 재고 · 보낸 주문은 인보이스와 대조
  - Ordermentum 직접 주문 연동: 매장(venue)용 공개 API 없음(회계 연동만) → 주문 목록 보여주고 매니저가 앱에서 입력. 필요하면 사장님이 Ordermentum에 venue API 문의
  - [x] C-1·2 주당 사용량·재고·추천 주문량 (2026-10-19 배포): `/admin/ordering` (Operations → Ordering, 매니저 첫 화면에도)
    - `ordering_usage`(매장×상품: 학기/방학 주당, 인보이스 단위) · `ordering_supplier_settings`(매장×공급처: 한 번 주문이 몇 주 분량, 기본 1)
    - 이번 주 학기/방학은 school_holidays 표 + classifyWeekSeason(근무표와 같은 기준). 추천 = ceil(주당×주 분량 − 재고), 0 미만 없음 (`shared/orderQty.ts`)
    - 회색 힌트: 지난 1년 이 매장 구매량의 시즌별 주 평균(저장 안 함)
    - 권한: `/api/ordering*` → 라우트 키 `/admin/ordering`, admin_permissions에 ADMIN/MANAGER 허용·STAFF 불가 행 자동 추가. 매니저는 자기 매장만(allowedStoreIds). 가격은 이 화면에 안 보임
    - 미완: 재고는 아직 저장 안 됨(C-3에서 주문과 함께 저장) · 기존 Storage 화면(12개 품목)과는 별개
  - [x] C-3 주문 보내기 — 이메일 먼저 (2026-10-19 배포). 원래 메모: 이메일(server/mailer.ts, 공급처 주문 메일 주소 필요) / 문자 — 사장님 의견: 매니저 폰 말고 **하나의 고정 번호** → 유료 문자 서비스(Twilio 등) 가입·번호 대여 필요(사장님이 직접 가입), 공급처 답장 받는 곳도 필요 / Ordermentum은 목록 보여주기
    - 공급처별 `suppliers.order_email`(인보이스 발신 주소와 별개, 사장님만 Ordering 화면에서 입력) · "주문서 만들기" → 수량 고치기·메모 → 미리보기 → 메일 보내기(회사 Gmail SMTP_USER에서, 답장도 그 메일함)
    - "복사해서 직접 보내기": Ordermentum·문자용. 복사 후 확인하면 channel=manual로 기록
    - `purchase_orders`(sent/failed, email/manual) + `purchase_order_lines`(수량·당시 재고) — 메일 실패해도 기록 남김. 화면 아래 "최근 보낸 주문"
    - 메일은 영어(공급처용), 매장명 + 첫 별칭(Eat'em Sandwiches) + 매장 주소 + SKU. 상품명은 인보이스 원문(raw_description) — 사장님이 바꾼 이름(한국어 등)은 안 나감. 서명은 보낸 사람 first_name
    - 보내는 주소 = SMTP_USER = 사장님 개인 업무 메일(peter.kang@…) → 답장도 사장님 메일함. 공용 답장함을 쓰려면 Railway에 ORDER_REPLY_TO 설정(선택). 사장님 메일함이 Cloudmailin(인보이스 수집)으로 전달되는지 확인 필요
    - 미확인: 운영 SMTP로 실제 발송은 아직 안 해 봄 → 배포 후 사장님 본인 메일을 한 공급처 주문 메일로 넣고 시험 발송 권장
    - 미완: 고정 번호 문자(유료 서비스) · 실패 주문 다시 보내기 버튼 없음(새로 보내면 됨)
  - [x] 직원 포털 주문 (2026-10-19 배포) — 사장님 요청: 주문은 매장 직원이 모바일로
    - 포털 홈에 "Order" 탭(영어): Count stock / Order / Weekly usage. 사장님 Ordering 화면과 같은 부품(OrderingPanel, ko/en)
    - 직원 카드 Portal Access에 체크 2개: Can send orders(`employees.can_order`) · Can set weekly usage(`can_set_order_usage`). 기본 꺼짐, ADMIN만 바꿀 수 있음(PUT /api/employees/:id에서 비ADMIN이 보내면 버림)
    - 재고는 매장 배정 직원 누구나, 즉시 저장(`ordering_stock`: 마지막 값·센 사람·시각). 주문 추천은 마지막으로 센 재고 사용
    - `/api/ordering*` → EMPLOYEE_OK, 처리기에서 매장 범위 + 권한 검사(store / order / usage). 주문 메일 주소는 ADMIN만
    - 로컬 서버로 직원 4종(권한 없음/주문/매니저/사장) 권한 표 전부 확인, 모바일 화면 확인
  - [~] C-4 주문 ↔ 인보이스 대조 (2026-10-19 구현·로컬 검증, 배포 승인 대기)
    - `purchase_orders.invoice_id / match_mode`(auto|manual). 자동 짝: 같은 공급처·매장, 주문일 -1 ~ +7일 인보이스 중 겹치는 상품 최다 → 날짜 가까운 순, 인보이스 1장 = 주문 1건. 품목 못 읽는 인보이스는 후보가 하나일 때만
    - 비교(상품 목록 기준): 일치 / 덜 옴·안 옴 / 더 옴·주문 안 함 / 가격 오름(이전 단가 대비, 사장님만) / 인보이스 대기 / 품목 정보 없음
    - Ordering "최근 보낸 주문": 차이 있는 주문 먼저, 누르면 품목별 표, "다른 인보이스로"·"이 주문은 인보이스 없음"(직접 지정은 자동이 다시 안 바꿈)
    - 시험: Bakery OMI470927로 가짜 주문 → 일치·덜 옴·안 옴·주문 안 함·대기·직원 가격 숨김·직접 지정 모두 확인
    - 한계: 한 주문이 인보이스 2장으로 나뉘어 오면 1장만 짝. 상품 정리(15분) 뒤에 결과가 나옴

**덩어리 2 — 미인식 공급처**
- [~] Total Equipment (2026-10-19 구현, 배포 승인 대기): `server/linkedPdf.ts` — 첨부가 없는 등록 공급처 메일이면 본문의 PDF 링크를 받아 첨부처럼 기존 흐름에 넣음(웹훅). 안전장치: https만, IP·localhost·내부 도메인 거부(리다이렉트 후에도), 15초, 10MB, `%PDF-` 확인. 과거분: 본문만 저장된 기록에서 링크를 다시 받아 PDF 부착 + 매장 비어 있으면 PDF "Bill To"를 매장 별칭으로 판별, 장부 금액이 PDF에 있어야만 사용 — To Pay 탭 "Fetch PDFs…"(버튼 누를 때만 다운로드, 확인 시 저장). 운영 대상 8건. 매장 지정은 별칭 저장이 전제(Bill To: Olitin Pty Ltd = Sushi). 10건 $4,800 PENDING 실제 지급 여부는 여전히 사장님 확인 필요. 시험: 링크 찾기·거부 규칙·PDF 판별·크기 제한·내부 리다이렉트 거부 통과(가짜 응답, 외부 다운로드 없음).
  - 59df4b2 배포(2026-10-19) 후 "Fetch PDFs…" 미리보기에서 8건 모두 "link no longer works" → 증거: 링크는 살아 있음(HEAD 200, application/pdf), 크기 10,703,259바이트 > 한도 10MB. 수정(배포 승인 대기): 한도 25MB.
  - 9a78f3c 배포 후 미리보기: 8건 모두 받아졌으나 "amount not on PDF" → 증거(사장님 허락 후 1장 내려받음): jsPDF 3.0.4로 만든 그림 한 장짜리 PDF(1588×2246 RGB, 10.2MB), 글자 0자. 4월 PDF는 글자 PDF였음. 수정(배포 승인 대기): PDF에 글자가 없을 때만, 링크가 있던 이메일 본문에 그 기록의 번호와 금액이 둘 다 있어야 부착. 매장은 글자 PDF면 본문 텍스트, 그림 PDF면 파일 이름(`…Generated_olitin_…` → 별칭 Olitin → Sushi)으로만 판별, 본문은 사용 안 함. 샌드위치(`eatem`) 건은 "eatem" 별칭이 모든 메일 제목의 `[accounts@eatem.com.au]`에 걸릴 위험이 있어 사장님이 To Pay에서 직접 지정. 로컬 검증(내려받은 PDF 사용): 번호·금액 일치 → 부착, olitin → Sushi, 번호 다름/금액 다름 → 부착 안 함, 미리보기는 쓰지 않음.
  - 75376c0 배포 후 운영 확인(2026-10-19): Total Equipment 링크 PDF 8건 부착, 스시 4건(olitin) 자동 지정. 샌드위치 4건(REF-UOHQ·441I·KQLX·A1BK)은 매장 미지정 상태 — 사장님 지정이 저장되지 않음(배포 후 매장 변경 요청 기록 없음). REF-DMIS·REF-0ADU(6월)는 메일에 PDF 링크가 없어 대상 아님 → paytrack 포털에서 받거나 업체 요청.
  - [x] Foodlink 회수 완료(2026-10-19, b27dc3b 이후 사장님 실행): Tax Invoice 19건($10,004.30, 4/23~10/9) 새로 추가 — 전부 원본 PDF·Sandwich·자동이체 처리로 PAID(만기일자). 거절함 19통 정리, 남은 20통은 결제 영수증 19 + 크레딧 노트 1(정상 제외). 남은 Foodlink PENDING 3건($675.50, 4월)은 자동이체 검토 창 대상. Foodlink 품목 규칙은 아직 없음(NO_RULE).
  - Foodlink 원본 회수 0건 → 원인: `recoverRejectedOriginals`가 자동이체 공급처의 새 기록 생성을 건너뜀(`skip_autopay`, 자동이체 처리 기능이 없던 때 넣은 조건). 수정(배포 승인 대기): 조건 제거 — 새 PENDING 기록은 autoPay 24시간 처리로 만기일자 PAID. Foodlink Tax Invoice PDF로 나머지 조건(머리글·명세서 아님·번호·금액) 통과 확인.
  - 함께 발견·수정: `/api/invoices`가 목록마다 PDF base64 전체를 내려보내 AP 화면 1회 로딩이 약 153MB(기존 문제, 1-2/1-3에서 더 커짐). 목록 응답에서 `pdfBase64`를 `true` 표시로 바꾸고 `_statementPdfBase64`는 제외 — 화면은 존재 여부만 쓰고 PDF는 `/api/supplier-invoices/:id/pdf`로 따로 받음. 화면이 기록을 통째로 되돌려 보내는 수정 요청이 없음을 확인(덮어쓰기 위험 없음).
- [x] NumberKeepers 가게 미지정 3건 (2026-10-19): 모두 PYC HOLDINGS PTY LTD 서류 — 국세청 체납 독촉(퇴직연금 보장 부담금 $10,826.73, BAS $4,211.31), ASIC $342 → 사장님 지시로 PYC 매장 지정 + PYC 별칭 'PYC HOLDINGS' 추가.
- [x] KTC 대조(1-6, 별칭 입력 후, 2026-10-19): 스시 계약 명세서에 없는 Crew 스시 KTC 7건 중 $10,291.25 ×5(샌드위치 월 임대료)를 사장님 지시로 Sandwich로 이동. INV-0184($9,831.42)·INV-0497($616)은 사장님 확인 대기. KTC 명세서(8/31) 스시 계약 잔액 $61,313.89 — 실제 체납액 확인 필요. Bakery OMI467464 $131.44 → $129.24(명세서 기준, 사장님 지시).
- [~] 등록 공급처 도메인 경보 (구현, 배포 승인 대기): `GET /api/rejected-emails/supplier-domain-alerts` + Rejected 탭 상단 빨간 안내 — 미검토 거절 메일 중 등록 공급처의 회사 도메인(무료 메일 도메인 제외)에서 온 PDF 첨부 메일. 운영 현재: Foodlink `noreply3@` 39통, Escalate `salesnsw@` 4통.
- [x] 확인: Foodlink Payment Receipt — `noreply3@foodlinkaustralia.com.au`가 영수증 19통과 **Tax Invoice 19통**(제목 "FOODLINK Inv SI… Cust No …", 4/22~10/8), 크레딧 노트 1통을 보냄. 등록 주소는 `orders@`뿐이라 6개월간 전부 거절됨(Pearl과 같은 문제). 원본 회수 제목 규칙에 "Inv" 추가(영수증·크레딧은 계속 제외). 사장님이 `noreply3@`를 Foodlink에 추가 후 "Recover originals…" 실행 필요. Foodlink는 자동이체 공급처라 새로 생긴 기록은 15분 자동이체 처리로 PAID(영수증이 결제 증거).
- [ ] 확인 필요: Melrina Sydney(명세서 26통, 미등록)
- [x] AP 화면 안내 문구 한국어화 (2026-10-19 d4b4ff6 배포): `AccountsPayable.tsx` 약 260개 문구(안내 상자·확인창·알림·빈 화면·툴팁·상태 표시·안내문이 가리키는 버튼) 번역. 탭 이름·표 열 제목·요약 카드·매장 필터·"Add Invoice"·공급처 승인 창의 입력칸 이름은 그대로. 동작에 쓰이는 문자열("Unknown Supplier", NEW:, 상태 코드, API·키)은 유지 확인. 함께 수정: `Badge` import 누락(원래 있던 버그 — 검토함에서 명세서 표시가 나오면 화면이 멈출 수 있었음). 타입 검사 새 오류 없음, vite 빌드 통과.
- [x] 자동이체 규칙 확정 (f6b93cd 배포, 서버 시작 직후 40건 처리 확인 — 전부 PAID·지급일 = 만기일. 남은 미지급: Campos $0 기록 1(사장님 삭제 예정), Foodlink 크레딧 메모 SC333504 -$87.50 1(지급 대상 아님). 2026-10-19 사장님: "자동이체 공급처는 그때그때 빠져나가므로 결제됨으로 표시"): autoPay 처리의 24시간 제한 제거 → 나이와 무관하게 자동이체 공급처 미지급 전부 PAID(만기일자), 서버 시작 시 + 15분마다. To Pay "검토…" 상자와 `POST /api/invoices/auto-pay/settle` 삭제. 배포 시 즉시 처리 대상: 40건 $17,107.40(Bakery 23 · Campos 4 · Riverina 11 · Foodlink 2). 배포 승인 대기.
- 사장님 확인(2026-10-19): Total Equipment 미지급 $4,800은 실제 미지급 맞음. Campos $0 기록(TSBCN-SIN-0340974)은 같은 날 금액 있는 인보이스가 있어 실수로 생긴 것 → 사장님이 삭제. Bakery OMI432277: 원본 PDF $224.33(Crew 기록·지급 완료) vs Bakery 명세서 $182.43(인보이스 금액·결제 금액 모두) — 인보이스 발행 후 $41.90 감액된 것으로 보임 → 사장님 지시로 수정 완료(2026-10-19): 인보이스·자동이체 결제 금액 $182.43, 메모 추가, 원본 PDF·품목은 그대로.
- [ ] 후속: Rejected 탭 로딩 17.8초(거절 메일 2,653통을 첨부까지 통째로 받음) — 목록 응답 경량화 필요
- [~] 보안: 직원 정보 수정 권한 구멍 막기 (2026-10-19 구현·로컬 검증, 배포 승인 대기). 직원 PIN 로그인만으로 아무 직원의 역할(ADMIN 승격)·시급·계좌·PIN을 바꿀 수 있었고, 동료 전원의 TFN·계좌·여권·비자·시급을 볼 수 있었음
  - `server/employeeAccess.ts` 한곳에 규칙: ADMIN 전부(passwordHash·id 제외 — 비밀번호는 set-password로만) · 본인 기록은 누구든 포털 프로필 21개 항목만 · EMPLOYEE가 남의 기록 수정 403 · MANAGER/STAFF는 권한표 `/admin/employees` 있어야 남 수정, ADMIN 기록 수정 403, role·can* 스위치는 조용히 무시 · 자체 점검 `npx tsx server/employeeAccess.check.ts`
  - `apiToRouteKey`: `/api/employees`, `/api/employees/:id`만 포털 허용. interview·vevo-upload·store-assignments·import·import-photos는 권한표(`/admin/employees`)로
  - 조회: 권한표에 `/admin/employees`가 없는 사람(포털 직원, 로컬 사본 기준 STAFF)이 보는 동료 정보는 id·이름·닉네임·상태·매장·역할·사진만 (`coworkerView`). STAFF 대시보드의 비자 만료 알림은 이제 안 보임. 매니저 조회는 그대로(사장님 결정 대기)
  - 이메일(=비밀번호 로그인 ID)을 다른 직원이 이미 쓰는 값으로 바꾸면 409 — DB에 이메일 중복 금지가 없어 남의 로그인을 가로막을 수 있었음
  - EmployeeDetail Role 선택칸: ADMIN 아니면 비활성
  - 주의: 주문 기능 브랜치의 canOrder/canSetOrderUsage 제거 코드와 같은 PUT 핸들러라 병합 시 충돌 — can* 규칙이 이미 막으므로 그쪽 제거 코드는 빼도 됨
  - [ ] 사장님 결정: 매니저도 직원 계좌·TFN을 봐야 하나? (지금은 봄)
  - [ ] 후속: `/api/rosters/employees` 등 다른 목록도 직원 전체 기록(계좌·TFN)을 그대로 내보내는지 점검 · 매니저가 다른 매장 직원도 수정 가능(매장 범위 검사 없음)

---

### 6.3 Deferred / Future Backlog 📋

> Items intentionally postponed. Each entry includes the reason it was deferred and any prerequisite work.

#### 6.3.-1 Roster Hour Caps — Phase 2: sales-based recommendation 📋
- **Status:** Deferred (Phase 1 shipped 2026-06-18). 
- **What:** Recommend each store's `weekly_total_hours` cap from the prior week's `dailySales` × a target labour-cost % ÷ the store's blended hourly wage (`employee_store_assignments.rate`), surfaced as a one-click "apply" into `store_hour_caps`.
- **Prereq:** Phase 1 (`store_hour_caps` table + `getWeekCaps`) — done. Needs a target labour-% setting (per store) and a compute endpoint.

#### 6.3.0 Mobile Portal: Manager Personal-vs-Team View 📱
- **Status:** Phase 0 완료 (2026-04-30). Phase 1+ 대기.
- **Scope:** OWNER/MANAGER가 포털에서 본인 데이터 + 팀 시프트/타임시트 동시 열람. 현재 포털은 `session.id`로 하드 스코프.
- **Phase 1:** `usePortalScope` 훅 + `<ScopeToggle>` (My/Team), `GET /api/portal/team-week`, Schedule 탭 토글 (OWNER→Team default). 권한 가드: 미들웨어가 storeIds 검증.
- **Phase 2:** Timesheets + Home 탭 Team 모드. `GET /api/portal/team-history`, `/api/portal/team-today`.
- **Phase 3:** MobileClock Team 모드 (공유 기기 위협 모델 별도 검토).
- **Plan 파일**: `/Users/peter/.claude/plans/peppy-splashing-thompson.md`

#### 6.3.0a Admin/Non-Portal API Authentication (Phase B) 🚨
- **Status:** Critical security gap — see §6.0. Phase 0 fixed only `/api/portal/*`.
- **Scope:** Wire `express-session` + `connect-pg-simple` (already installed; `SESSION_SECRET` env var exists). Add admin login flow (현재 어드민 페이지는 PIN 인증 없이 직접 접근 가능). Apply role-based gate middleware to all `/api/*` (non-portal) routes: `/api/employees`, `/api/payrolls`, `/api/daily-closings`, `/api/suppliers`, `/api/invoices`, `/api/timesheets`, `/api/rosters`, `/api/finance/*`, `/api/cash-sales`, etc.
- **Effort:** 1–2 days. Risk: every existing admin page must continue to work after gate lands — careful enumeration of routes vs missed routes.
- **Why deferred from Phase 0:** Sized to half-day quick fix originally, ballooned to multi-day once the missing session infra was discovered. User opted for narrow Phase 0 (portal only) with this followup.

#### 6.3.1 PWA Service Worker (offline + push)
- **Status:** Deferred from Phase 2.
- **Scope:** Register a service worker for offline shell caching, background sync for timesheet submissions, and Web Push notifications for shift reminders.
- **Prereq:** None — `manifest.json` and theme-color are already in place.

#### 6.3.2 AI Executive Assistant — Smart Inbox v2
- **Status:** Logged for later (originally Phase 4).
- **Scope:** Beyond the existing Triage Inbox + AI translation, add: per-email AI categorisation (Action / FYI / Spam) with confidence score, one-click "smart reply" suggestions, and a daily Korean digest email summarising overnight inbound mail.
- **Prereq:** Existing `POST /api/ai/email-translate-summarize` endpoint can be reused.

#### 6.3.3 Auto To-Do Extraction & Time-Based Reminders
- **Status:** Logged for later (originally Phase 4).
- **Scope:** GPT pipeline that reads inbound emails, extracts actionable tasks + implicit due dates, and creates `todos` rows automatically. Background scheduler fires reminders ("Invoice from X due in 3 days") via `mailer.ts` or in-app notification.
- **Prereq:** None — `todos` schema already supports `dueDate` and `senderEmail`.

#### 6.3.4 B2B Catering & Delivery App (separate project)
- **Status:** Future, separate codebase.
- **Scope:** Standalone web app for Sushi + Sandwich corporate catering orders (menu browsing, quote requests, advance ordering). Reuses existing Stripe e-commerce code from a sister project.
- **Prereq:** None — independent repo.

#### 6.3.5 DoorDash Drive Integration (in catering app)
- **Status:** Future, dependent on §6.3.4.
- **Scope:** White-label flat-fee last-mile delivery via DoorDash Drive API. Replaces consumer-facing DoorDash for catering orders to retain brand control.

#### 6.3.6 Sales Sync Webhook (catering → management)
- **Status:** Future, dependent on §6.3.4.
- **Scope:** Catering app POSTs completed order/sales data to this management system's `/api/dashboard/summary` in real-time, eliminating manual sales entry for catering revenue.

#### 6.3.7 Automated Notification Logic (Cron Jobs)
- **Status:** Logged for later — companion to the deferred PWA Service Worker (§6.3.1).
- **Scope:** Server-side cron / scheduled jobs that fire automatic notifications without manager intervention:
  - **Clock-in reminder** — N minutes before a rostered shift start, push to the rostered employee.
  - **Clock-out reminder** — N minutes after shift end if no clock-out recorded, push to the employee.
  - **Daily Close Form reminder** — fire to closing-shift employees of Sushi/Sandwich at the store's `closeTime` if no form submitted.
- **Prereq:** Push subscription pipeline from §6.3.1 + `Notification.requestPermission()` UI (already shipped per §3.21) + a job runner (`node-cron` or similar, registered in `server/index.ts`).
- **Design rule:** Same opt-in principle as §6.4 — notifications are reminders, never silent state mutations.

#### 6.3.8 Full Storage List Implementation
- **Status:** ⚠️ Already shipped — see §6.1.6 + §3 (`storageItems`, `activeStorageList`, `storageUnits` tables, `/admin/storage` admin page, `StorageListView` portal component, dynamic units management).
- **Listed here for traceability** because it appeared on the original future-roadmap discussion. If the request was for *additional* storage features (e.g. low-stock alerts, automatic reorder suggestions, supplier link from stock items), file those as new sub-items.

#### 6.3.9 Custom Domain & SSL Setup
- **Status:** Logged for later (post-launch).
- **Scope:** Move the production deployment off the default `*.replit.app` URL onto a custom Australian domain (e.g. `.com.au`). Configure DNS (A/CNAME), point at Replit's deployment, verify automatic SSL provisioning, update PWA `manifest.json` `start_url`, update Cloudmailin webhook URL, update any hard-coded URLs in mailer templates.
- **Prereq:** Domain purchase + DNS access. Coordinate with §6.0 401 fix so the auth/cookie config is solid before introducing a new origin.

#### 6.3.10 Shopping List Optimisation
- **Status:** Partially complete — sort-by-`selectionCount` already shipped (§6.1.6). Remaining work below.
- **Scope:**
  - **"Frequently Bought Items" surface** — promote the top-N items per store to a dedicated "Quick Add" row at the top of `ShoppingListView`, separate from the category-grouped catalogue. Computed from `selectionCount` over a rolling time window (last 30 days) rather than all-time.
  - **Mobile swipe-to-complete** — currently items are ticked off via tap. Add native-feeling left-swipe-to-remove gesture (e.g. via Framer Motion drag) so finger-only operation while shopping is faster.
- **Prereq:** None.

#### 6.3.11 Gmail API Direct Integration — Replace Cloudmailin
- **Status:** 결정 완료, AP 안정화 후 시작 예정.
- **동기:** Cloudmailin이 대용량 첨부 메일을 무음으로 드롭 (2026-04-23 첫 사례: Newline Beverages EStatement.pdf "Message too large"). Gmail API 직접 폴링으로 25MB 제한까지 커버 + Cloudmailin 의존성 제거.
- **결정:** Cloudmailin 완전 대체 (병행 X). Gmail `gmail.readonly` 스코프, 5분 폴링, messageId dedup.
- **구현 플랜 (~1.5일):** Phase 1 OAuth 셋업 → Phase 2 폴링 워커 → Phase 3 DB 스키마(`gmail_config`, `gmail_processed_messages`) → Phase 4 모니터링 위젯. 상세: [PLAN_ARCHIVE.md 미작성 — 시작 세션에 작성].
- **Cut-over:** Gmail 폴러 ≥3일 병행 관찰 → Cloudmailin 비활성화 → Railway env 제거.
- **Prereq:** 없음. AP 수동 정리 안정화 후 시작.

#### 6.3.12 Post-Payroll Back-Pay Workflow (Late-Approval Recovery) ✅
- **Status:** 구현 완료 (2026-06-04). 5/4~5/17 누락분 시범 처리 대기.
- **동기 / 실제 사례:** 2026-05-04~05-17 페이롤 마감(2026-05-19) 이후 매니저가 2026-05-21에 7개 시프트를 사후 일괄 입력 → Anjali 4건(36h raw), Dawa 2건(22h raw), Swaraj 1건(9h raw) 미지급 상태로 표류. 시스템은 누락 사실을 알리지도, 처리 경로를 제공하지도 않음.
- **목표:** (1) 페이롤 마감 후 status/시간 변경된 시프트 자동 검출 (2) 다음 페이롤에 한 클릭으로 back-pay 반영 (3) 중복 반영 원천 차단 (4) 마감 전 PENDING 잔존 시 경고.
- **결정 사항 (사용자 확정 2026-06-04):**
  - **Q1=B**: 5/4~5/17 누락 7건은 이 기능의 첫 사용 케이스로 처리 (수동 SQL 없음).
  - **Q2=A**: 한 클릭으로 `payrolls.adjustment` 자동 가산 + `adjustmentReason` 자동 입력.
  - **Q3=A**: 페이롤 저장 시 PENDING 시프트 잔존 경고 같이 구현.
- **마감 정의:** 별도 `lockedAt` 도입 없이 기존 `payrolls.created_at` = 마감 시점. 검출 조건: `shift_timesheets.updated_at > 그 기간 payroll.created_at` & `status=APPROVED` & `payroll_back_pay_items`에 미등록.
- **시급 한계:** 시프트 시점 시급 별도 저장 없음 → **현재 직원 시급**으로 back-pay 계산 (인상 후엔 인상 시급 적용됨, 운영상 받아들임).
- **REJECTED 처리 (1차 보류):** 마감 후 REJECTED 전환은 1차에서 검출 표시만, 마이너스 adjustment는 오너 수동.
- **신규 테이블 (단 하나):** `payroll_back_pay_items(id, shift_timesheet_id UNIQUE, applied_to_payroll_id, original_period_start, original_period_end, hours, rate, amount, reason, created_at)`. UNIQUE 제약이 중복 반영 차단의 핵심.
- **구현 순서:**
  | Step | 작업 | 상태 |
  |---|---|---|
  | 1 | DB schema + storage 메서드 (`detectBackPayCandidates`, `applyBackPay`) | ✅ |
  | 2 | `GET /api/payrolls/back-pay-candidates` + `POST /api/payrolls/:id/back-pay-apply` + `GET .../back-pay-items` | ✅ |
  | 3 | Payrolls.tsx 상단 알림 배너 + 상세 모달 (체크박스 + Apply) | ✅ |
  | 4 | 페이롤 Save 시 PENDING 잔존 경고 dialog | ✅ |
  | 5 | PaySlips.tsx에 "Back Pay" 별도 라인 표시 (amber 강조 + 라벨) | ✅ |
  | 6 | 5/4~5/17 누락 시범 처리 + 타입체크 + 배포 | 🚧 prod 검증 대기 |
- **검출 검증 결과 (prod 데이터, 2026-06-04):** Sushi 8건 (Anjali 4 + Dawa 2 + Karma Yonjan 2 신규 발견) + Sandwich 1건 (Swaraj Ghising 5/16) = 총 9건. 사용자가 처음 알려준 7건 외에 Karma Yonjan 2건 추가 발견 — 검출 로직이 의도대로 wider net.
- **위험 / 회복:** Migration 추가형 → 코드 롤백만으로 회복 가능. 기존 페이롤 계산 로직(adjustment, totalWithAdjustment) 재사용 — 기존 페이롤 변경 없음. UNIQUE 위반 시 transaction 롤백.
- **Prereq:** 없음.

---

### 6.4 Architectural Principles (Maintained)

- **Automation Rules — no fully-automatic execution.** Every recurring task always requires a human "Execute" click on the Dashboard widget, except Payroll Adjustment rules (Monthly First Week): they prefill Adjustment + Reason in the unsaved Payroll draft for the fortnight ending 5 days before to 8 days after the 1st, on the store where the employee worked most hours (or the rule's target store); saving still needs "Save All Payroll". Reminders only — never silent background mutations to payroll, finance, or rosters. Reuse existing storage/API methods inside `executeAutomationRule()` rather than building parallel logic paths.
- **Sydney timezone everywhere.** All "today" / "this week" / "this cycle" calculations use `Australia/Sydney` via `toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" })`. Never `toISOString()` for date strings.
- **Anchor-based cycles.** The fortnightly payroll grid is anchored to a fixed constant (§5) and must never drift. Adding new cycle-aware UI must validate against the anchor before treating any period as legitimate.
- **Session vs database boundary.** Drafts (payroll inputs, selected period, etc.) live in `sessionStorage` keyed by context. The DB only ever sees finalised, validated data. On commit, the matching session key is purged to prevent ghost re-hydration.
파일 분리 리팩토링 완료 이후 구현 예정

---

## 7. Crew × Xero Payroll + 운영 회계 통합 (New Initiative)

> **Status (2026-05-05):** Planning complete. Wave 1 ready to start.
> **Conversation source:** 2026-05-05 brainstorming session with user (kept in this section verbatim where decisions were made — implementation may happen weeks/months later, every detail must be self-contained here).
> **Master goal:** 회계사 비용 절감 + 중복 입력 제거. Crew는 사장이 자체 처리할 수 있는 모든 영역을 처리, 회계사는 판단·신고(BAS, EOFY, Income Tax)만 담당.

### 7.1–7.4 배경·결정 (아카이브됨)

> 전체 배경, 원칙, 확정 결정 사항 (D1~D21), Wave 전략 상세: [PLAN_ARCHIVE.md — Section 7.1–7.4](PLAN_ARCHIVE.md#section-71-74-xero-initiative--background--decisions)에 보관됨.

**핵심 요약:**
- **Crew = 운영 P&L**, **Xero = 회계신고** — 데이터 이중 입력 없음, 목적별 분리
- **Wave 1** (~6일): Supplier GST + Cash Expense | **Wave 2** (~3일): 운영 P&L Dashboard | **Wave 3** (~8일): Xero OAuth + Pay Run + BAS Export
- **STP 추가 필드** (Wave 3 전 필요): `employmentStartDate`, `superFundAbnOrUsi`, `residencyStatus`, `tfnDeclarationStatus`, `helpStslDebt`
- 21개 결정 (D1~D21) 확정 완료 (2026-05-05)

### 7.5 Wave 1 — Cash Expense + Supplier GST

**범위:** Supplier에 GST 비율 추가 + Cash Expense 입력/검토 시스템 + AP 인보이스 GST 자동 계산 표시
**예상 기간:** ~6일 (Auto mode wall-clock)
**위험도:** 낮음 (외부 API 연동 없음, 기존 모듈 확장만)
**의존성:** 없음

> **§7.5.1–7.5.4 (DB/Schema/Storage/API 구현 스펙):** Wave 1 Day 1~2 커밋으로 구현 완료. 상세: [PLAN_ARCHIVE.md — Section 7.5.1–7.5.4](PLAN_ARCHIVE.md#section-7514-wave-1-dbstorageapi-구현-스펙-day-12-완료)

#### 7.5.5 UI 변경

**1. Supplier 등록/수정 폼 (admin) — `/admin/suppliers`**
- 기존 폼 (§3.9)에 "GST 적용 비율" 필드 추가
- 입력: 슬라이더 (0~100) 또는 number input
- 짧은 설명 라벨: "0=GST 없음 (신선식품 위주), 50=Woolworths처럼 혼합, 100=전액 GST 적용"
- Sandwich 매장 가이드 예시 (helper text):
  - Woolworths/Coles → 50%
  - 야채 도매상 → 0%
  - Drink wholesaler → 100%
- Sushi 매장 가이드 예시:
  - Chicken Shop → 0%
  - 야채/생선 도매상 → 0%
  - Drink wholesaler → 100%
  - Utensil/Daiso → 100%

**2. Cash Expense 입력 — Daily Close form 안에 섹션 추가 (D12)**
- 위치: `client/src/pages/mobile/DailyCloseForm.tsx` (또는 동등 파일)
- 새 섹션 "현금 지출 (Cash Expenses)" — Daily Close 마감 화면 안 카드
- 입력 row 컴포넌트:
  - Supplier 드롭다운 (autocomplete from suppliers list, **select-only — D13**)
    - 신규 supplier 추가는 admin만 가능 → 직원이 모르는 곳에서 사면 다른 처리
  - Amount input (numeric, AUD)
  - Memo input (optional)
  - "Add" 버튼 → row 추가 + 화면에 "GST 추정: $X" 표시
- 한 Daily Close에 여러 cash expense 가능 (반복 추가)
- "Other"/신규 vendor 처리 (D14):
  - 직원이 supplier 드롭다운에서 "Other / Unknown" 옵션 선택
  - Memo 입력 강제 (3자 이상 검증) — 어떤 곳에서 어떤 항목 샀는지 짧게
  - 시스템: 임시 supplier 마커 또는 "Unknown" supplier (single record per store)에 매핑 + review_status='PENDING'
  - 사장 검토 화면에서 이 항목들을 별도 강조 → 사장이 (a) 기존 supplier로 재할당 + GST 비율 적용, (b) 신규 supplier 등록 + 매핑, (c) 그대로 유지하되 GST 비율 수동 지정

**3. Cash Expense 검토 화면 (admin) — 새 페이지 또는 기존 페이지 확장**
- 위치 후보 1: `/admin/accounts-payable` 페이지에 새 탭 ("Cash Expenses")
- 위치 후보 2: `/admin/cash` (Finance / Cash) 페이지에 섹션 추가
- → 1차 권장: AccountsPayable 안에 탭. AP 모듈과 데이터 모델 공유 (suppliers).
- 표시:
  - 기간 토글: 주간 / 월간 / 분기 (D19에 맞춰 동일 컴포넌트로)
  - 매장 필터 (기존 store toggle 재사용)
  - 합계: 총 지출 / GST 추정 합계 / PENDING 건수
  - Supplier 그룹 (collapsible) — supplier 별 합계 + GST 추정 + 항목 list
  - PENDING ("Other"/신규 vendor) 항목 별도 섹션 강조 → 사장이 처리
  - Row 액션: Edit (수정), Delete, Approve (PENDING → APPROVED)
- 합계 카드: "이번 주 현금 지출: 25건 / 합계 $487 / GST 추정 환급가능 $24.30 / PENDING 처리 필요: 7건"

**4. AP Invoice GST 자동 계산 표시**
- `/admin/accounts-payable` 화면에서 invoice row에 GST 표시
- 계산: `invoice.amount × supplier.defaultGstRate / 100 / 11`
- DB 저장 X — UI 표시만 (Wave 3에서 supplier_invoices에 정식 컬럼 추가)
- Tooltip: "Supplier defaults to {N}% GST applicable. Override on Wave 3+"

#### 7.5.6 Wave 1 작업 순서 (TDD, 일별 commit)

| Day | 작업 | 상태 |
|---|---|---|
| 1 | DB migration + supplier API 확장 + supplier 폼 UI (`defaultGstRate` 필드) | ✅ 완료 (47dddf8) |
| 2 | `cash_expenses` 테이블 + storage methods + POST/GET API | ✅ 완료 (ddf5bd8) |
| 3 | Daily Close form에 cash expense 섹션 + 입력 row 컴포넌트 + `/api/cash-expenses/suppliers` 직원용 picker | ✅ 완료 (8cba571) |
| 4 | Cash expense 검토 탭 (AP 페이지 안, 주간/월간/분기 토글, PENDING 강조, supplier 그룹, edit/delete/approve) | ✅ 완료 (085cf15) |
| 5 | AP 인보이스 GST 추정 표시 (To Pay 행/그룹헤더 + Paid History 행) + Other/Unknown sentinel을 AP supplier picker 3곳에서 숨김 | ✅ 완료 (feffa91) |
| 6 | 버그 fix + 사장 직접 시범 사용 + 작은 UX 조정 | 🚧 사장 시범 사용 대기 |

각 day 끝에 `git add ... && git commit && git push` (Railway 자동 배포 → 사장이 실제 매장에서 시도).

#### 7.5.7 Wave 1 회복 / 롤백

- 모든 DB migration은 additive — 문제 발생 시 컬럼/테이블 그대로 두고 코드만 롤백 가능
- 기존 AccountsPayable, Daily Close, Suppliers 모듈 동작 변경 없음 (UI 추가만)
- 직원 portal에 새 입력 섹션 추가 — 안 쓰면 그만, 기존 흐름 영향 없음

#### 7.5.8 Wave 1 결과물 (사용자 가시 변화)

- Supplier 등록 시 GST 비율 입력 가능
- 직원이 Daily Close 마감 시 그날 현금으로 산 항목 입력 가능
- 사장이 매주/매월 cash expense 합계와 GST 추정치 확인 가능
- AP 인보이스에 GST 추정치 표시 (운영 P&L 정확성 향상)
- 데이터가 쌓이기 시작 → Wave 2의 운영 P&L 입력 데이터 확보

### 7.6 Wave 2 — 운영 P&L Dashboard

> **참고:** §6.2.1 "Manager Reporting Dashboard"가 이 Wave의 일부로 흡수됨. §6.2.1의 항목은 Wave 2 완료 시 ✅로 마킹.

**범위:** 매장별 운영 P&L을 기존 Dashboard에 통합. Daily Close 매출 + AP 결제 + Cash Expense + Payroll 합산 → 매장별 실시간 수익.
**예상 기간:** ~3일 (Auto mode wall-clock)
**위험도:** 낮음 (UI 추가만, 데이터는 모두 존재)
**의존성:** Wave 1 완료 (cash_expenses 데이터 + supplier GST 비율)

#### 7.6.1 데이터 소스 (모두 기존 Crew DB)

| 항목 | 소스 테이블 | 비고 |
|---|---|---|
| 매출 | `dailyClosings.salesTotal`, `dailyClosings.cashSales` 등 | EFTPOS / Cash 분리 |
| COGS (paid invoices) | `supplierPayments` JOIN `supplierInvoices` JOIN `suppliers` | supplier별 그룹, GST 추정 |
| Cash Expenses | `cash_expenses` (Wave 1 신규) | supplier별 그룹, GST 스냅샷 |
| Payroll | `payrolls.cashAmount + bankDepositAmount + taxAmount + superAmount` | 항목별 분리 |

#### 7.6.2 새 API endpoint

`GET /api/operational-pnl`
- Query: `storeId`, `from`, `to`, `granularity` (week|month|quarter)
- 응답:
```json
{
  "period": { "from": "2026-04-21", "to": "2026-04-27" },
  "store": { "id": "...", "name": "Sandwich Shop" },
  "sales": {
    "total": 14250.00,
    "eftpos": 11820.00,
    "cash": 2430.00
  },
  "cogs": {
    "total": 3840.00,
    "gstEstimate": 245.00,
    "bySupplier": [
      { "supplierId": "...", "name": "Bidfood", "amount": 2100.00, "gst": 95.45 },
      ...
    ]
  },
  "cashExpenses": {
    "total": 340.00,
    "gstEstimate": 18.00,
    "bySupplier": [...]
  },
  "payroll": {
    "total": 5420.00,
    "bankDeposit": 4800.00,
    "cashWages": 420.00,
    "taxAndSuper": 200.00
  },
  "operatingProfit": 4650.00,
  "operatingProfitPct": 32.6
}
```

#### 7.6.3 UI 변경 (D18 — 기존 Dashboard 그래프 활용)

- 위치: `client/src/pages/admin/Dashboard.tsx` (또는 ManagerDashboard.tsx)
- 신규 위젯/섹션 추가, 기존 그래프 패턴 재사용
- 기간 토글: Week / Month / Quarter (D19) — 기존 store toggle 옆에 배치
- 표시: 매장별 카드 또는 테이블 (위 §7.6.2 응답 구조 그대로)
- 그래프: 매출/COGS/Payroll 추세 (existing chart 컴포넌트 재사용)

#### 7.6.4 Wave 2 작업 순서

| Day | 작업 |
|---|---|
| 1 | `/api/operational-pnl` endpoint + 데이터 집계 로직 (sales + cogs + cash + payroll) |
| 2 | Dashboard에 위젯 추가 + 기간/매장 토글 + 합계 카드 |
| 3 | 그래프 추가 (추세 시각화) + 사장 검토 + UX 조정 |

#### 7.6.5 Wave 2 결과물

- 사장이 Dashboard에서 "이번 주/월/분기 매장 운영 수익"을 한눈에 확인
- COGS·Cash·Payroll 비중 즉시 파악
- §6.2.1 Manager Reporting Dashboard 기능 완성

### 7.7 Wave 3 — Xero Pay Run 푸시 + BAS Export

**범위:** 매장별 Xero OAuth + Employee 매핑 + STP 데이터 보완 + Pay Run Draft 푸시 + 분기 BAS Export PDF
**예상 기간:** ~8일 | **위험도:** 중 (OAuth + STP 컴플라이언스) | **의존성:** Wave 1 완료

**신규 테이블:** `xero_connections`, `xero_oauth_states`, `employee_xero_links`, `xero_pay_runs`
**employees 추가 필드:** `employmentStartDate`, `superFundAbnOrUsi`, `residencyStatus`, `tfnDeclarationStatus`, `helpStslDebt`
**supplier_invoices 추가 필드:** `gstAmount`, `gstRateSnapshot`
**NPM:** `xero-node` | **Railway env:** `XERO_CLIENT_ID`, `XERO_CLIENT_SECRET`, `XERO_REDIRECT_URI`, `XERO_TOKEN_ENCRYPTION_KEY`
**Pay Run 흐름:** bankDepositAmount > 0 행만 Draft 푸시 → 사장이 Xero에서 검토 후 Post(STP 자동 ATO 제출) → Auto Super
**BAS Export:** Summary.pdf (매출/COGS/Cash Expenses/Payroll + GST 분리) + Invoices/ ZIP

> 상세 구현 스펙 (DB SQL, 폴더 구조, API 전체 목록, 작업 순서): [PLAN_ARCHIVE.md — Section 7.7](PLAN_ARCHIVE.md#section-77-wave-3--xero-pay-run-푸시--bas-export-상세-구현)

### 7.8–7.11 Phase 2+ Backlog / 운영 패턴 / 분담표 / 업데이트 규칙

> 상세: [PLAN_ARCHIVE.md — Section 7.8–7.11](PLAN_ARCHIVE.md#section-7811-xero-phase-2-backlog--operational-notes)

### 7.12 진행 추적 (Tracker)

| Wave | 상태 | 시작일 | 완료일 | 비고 |
|---|---|---|---|---|
| Planning | ✅ COMPLETE | 2026-05-05 | 2026-05-05 | D1~D21 확정 |
| Wave 1 | 🚧 IN PROGRESS | 2026-05-05 | – | Day 1~5 완료. Day 6 (사장 시범 사용 + 버그 fix) 대기 |
| Wave 2 | 📋 PLANNED | – | – | Wave 1 운영 검증 후 |
| Wave 3 | 📋 PLANNED | – | – | Wave 2 완료 후 |
| Phase 2+ | 📋 BACKLOG | – | – | PLAN_ARCHIVE.md §7.8 |

### 2026-10-19 상품 목록에서 빠진 공급처 조사
- 빠진 물품 공급처: Cn Paultry(208건 중 원본 1건 — 금액만 2주마다 몰아 입력, 원본 받는 방법 사장님 확인 대기) · Yangzi(파일 25건 모두 명세서) · Newline(파일 0) · Total Equipment(그림 PDF, 글자 없음) · Escalate
- [x] Escalate 읽기 규칙 `escalate`(열 순서가 거꾸로: GST% Amount Price Qty Description Code). v5 → 운영 poppler 22.12는 칸마다 한 줄이라 NO_RULE → v6에서 NO_RULE 실패 기록에 표 글자 남김(운영 글자 확보) → v7 두 모양 모두 처리, 여러 줄 머리글 지원. 2026-10-19 운영: 되살린 원본 20건 OK, 상품 44개·가격 188줄. PDF 850개 회귀 차이 없음
  - 발견: Escalate 파일 32개 중 진짜 인보이스는 1개뿐(명세서 23·연체 안내 8) → 원본 인보이스 대부분 없음
  - 발견: INV-00042950 장부 금액 $38.43(첫 줄 금액을 잘못 읽음), 실제 $513.58. 2026-05-29 $38.43 '수동 결제'로 표시됨 → 사장님 확인 후 금액 수정 필요. 고치기 전까지는 장부 금액 불일치로 품목 저장 안 됨

### 2026-10-19 인보이스가 앱에 안 들어오던 공급처
- 원인 1: 실제 발신 주소가 공급처에 미등록 → 거절됨. Escalate는 Unleashed(`noreply@unleashedsoftware.com`)로 보냄, Pomona는 Xero 경유(`info@sweetpomona.com.au`, 연체 안내에 인보이스 PDF 첨부), MULTIZ(QonUS POS 구독), Melrina(명세서)
- [x] 운영 반영(사장님 승인): Escalate 주소 추가, Pomona (Kaffa Group)·MULTIZ CORP PTY LTD·Melrina Sydney 등록, 해당 FYI_ARCHIVE 규칙 → ROUTE_TO_AP. 정육(Primeline, All That Meat)·쓰레기(JJ's)·일회성은 사장님 지시로 제외
- [x] 되살리기: 제목에 번호가 없으면 첨부 PDF 이름("Invoice KF2455729.pdf")에서 번호 (`invoiceNumberFrom`)
- [x] 사장님이 AP "거절된 원본 되살리기" 적용(Escalate 원본 20건 붙음). 되살리기 매장은 PDF 별칭 먼저(Pomona → Sandwich). 예상: Escalate 21 원본 붙이기, Pomona 2건 생성($150.96·$308.13), MULTIZ 6건 생성(4~8월 $198, 9월 $246.40)
- [ ] 원인 2: 2026-05-29 이후 Escalate 메일이 앱에 아예 도착 안 함(거절 기록도 없음) → Gmail/Google 전달 설정 확인 필요(Gmail 커넥터 권한 재연결 필요)
- [ ] Pomona 2건 결제 여부(배달 때 현금?) 사장님 확인 · Escalate INV-00042950 $38.43→$513.58 확인

### 2026-10-19 메일을 Gmail에서 직접 받기 (Cloudmailin 512KB 한도 우회)
- 원인 확정: Cloudmailin 무료 요금제는 메일 1통 512KB 초과 시 "Size"로 거절 → Escalate(첨부 468KB, 인코딩 후 ~640KB) 6월 이후 앱에 미도착
- [~] `server/gmailInbox.ts`: 사장님 Gmail(peter.kang@) 읽기 전용 OAuth(Internal 앱, GOOGLE_CLIENT_ID/SECRET는 Railway), refresh token은 SESSION_SECRET로 AES-GCM 암호화(`gmail_connection`)
  - 5분마다 `to/deliveredto/cc:accounts@` + 등록 공급처 발신 메일만, 최근 3일. Gmail 메시지 → Cloudmailin JSON 모양 → 자체 웹훅에 그대로 전달(규칙 한 곳)
  - `inbound_messages`(Message-ID) 영구 중복 방지: Cloudmailin·Gmail 둘 다 와도 1번 처리, 처리 중 오류면 기록 해제
  - "놓친 메일 찾기": 기간 지정, 등록 공급처 + 크기 480KB 이상(Cloudmailin이 거절했을 메일)만, 장부에 같은 번호 있으면 건너뜀. 미리보기 → 가져오기
  - AP To Pay 상단 "Gmail 직접 받기" 칸: 연결/지금 확인/놓친 메일 찾기/연결 끊기, 오류 시 경고
  - 로컬 검증: 변환·중복·보호(콜백 state, 로그인 필요) 확인. 실제 Gmail 연결은 배포 후 사장님이 버튼으로
- [ ] 1~2주 병행 후 Cloudmailin 전달 끄기(사장님 Gmail 자동전달 필터 또는 accounts@ 그룹 회원 c923…@cloudmailin.net 제거)
- [x] 2026-10-19 실수 되돌림: Melrina Sydney는 정육(사장님 제외 지시) → 등록 때문에 명세서에서 생긴 인보이스 6건($15,768.41) DELETED, 공급처 비활성·메일 주소 제거, 규칙 FYI_ARCHIVE로 복구
- [x] Gmail: 번호 중복 오류(23505)는 재시도 안 함(5분마다 반복 처리되던 문제), Gmail 호출 속도 조절·제한 시 대기 후 재시도, 놓친 메일 찾기는 `larger:480K` 검색만. 자동 확인 범위 7일, 상태 시간 UTC 표기 수정
- [x] 2026-10-19 Pomona(Kaffa Group/Cafemall) 품목 읽기 규칙 `pomona`(parser v8): "코드, 이름[줄바꿈]" + "수량 단가 [할인%] 금액", 배송 추적번호 $0 줄 제외. 운영·로컬 글자 동일 확인, PDF 850개 회귀 차이 없음. Pomona 2건은 2026-10-19 사장님이 AP에서 결제됨 처리. Newline Beverage는 메일 원본 없음(종이 수령 추정) → 상품은 수동 추가 필요
- [x] 2026-10-19 Maru $0 메모 줄("AE10040, KOSHIHIKARI 20KG 3.00 0.00 0.00")이 다음 품목에 붙던 문제: xero 규칙에 rowStart(코드로 시작) 추가(parser v9). 해당은 INV-7918 1건 1줄 → 재읽기, 쌀 상품 가격에서 $22.70 제거, 이름 "KOSHIHIKARI 20KG"로 복구(저장 눌러 name_edited였던 것 해제). Pomona 상품 6개 반영
- [ ] 아이디어: Products 화면 "지금 정리" 버튼(상품 정리를 15분 기다리지 않게)
- [x] 2026-10-19 포털 아래 메뉴: Timesheets 숨김(기능은 남김, ?dest=timesheets로 열림) → 그 자리에 Order. Home 안 Order 탭 제거. 사장님: Timesheets는 나중에 보강해서 다시 보여줌
- [x] 2026-10-22 송금 표(Bank Transfer Tracker)가 지난 기간 수정·재저장 후에도 예전 금액을 보여 주던 문제(화면 캐시, 저장 시 새로 고침 안 함) 수정 — Kabita $1,292 → $1,270
- [x] 2026-10-22 Newline: 실제 발신은 MYOB(accountright@apps.myob.com, 답장 주소 accounts@newlinebeverages.com.au). 공급처에 주소 등록 + 회계 프로그램 판정을 하위 도메인까지(apps.myob.com) → 답장 주소를 보낸 사람으로 봄. Newline은 메일로 명세서(EStatement)만 보냄, 인보이스는 종이
- [ ] 2026-10-22 Railway 자동 배포가 10/20 이후 멈춤(푸시는 GitHub에 있음) — 원인 확인 필요
- [x] 2026-10-29 Primeline Butchery 받기(사장님 요청, 정육 제외의 예외): invoicemaker.au를 회계 프로그램 목록에 추가(답장 주소 primelinebutchery@gmail.com이 보낸 사람), 공급처 등록, 거절함 7월 4통 발신 주소 정정 → AP "원본 회수"로 되살리기. Gmail에 Primeline 메일은 7월 4통뿐
- [x] 2026-10-29 AP "선택 항목 지급"이 다른 매장 탭에서 선택해 둔 인보이스까지 지급 처리하던 문제: 10/29 17:29 Sushi 27건 + 안 보이던 Sandwich 11건($2,394.04)이 함께 PAID → 11건 결제 기록 삭제·PENDING 복구(사장님 승인). 재발 방지: 지급 전 확인 창(매장별 건수·금액, 지금 탭에 없는 선택 건수 경고). 선택 유지 기능은 그대로
- [x] 2026-10-29 Cn Paultry = Primeline Butchery(사장님 확인): primelinebutchery@gmail.com을 Cn Paultry 주소로 옮김, "Primeline Butchery" 공급처 비활성(인보이스 0건). 7월 4건은 이미 Cn Paultry 장부에 PAID → 원본 회수 시 PDF만 붙음
- [x] 2026-10-29 AP 지급·삭제는 지금 보고 있는 매장 탭에 보이는 선택 항목만 처리(사장님 지시: Sushi 화면에서 누르면 Sushi만). 다른 탭 선택은 그대로 남김, 확인 창에 안내. 로컬 확인: Sushi 2 + Sandwich 3 선택 → Sushi 탭 지급 → Sushi 2건만 PAID, Sandwich 3건 PENDING·선택 유지
- [x] 2026-10-29 중복 점검(사장님 요청): 결제됨 ↔ 미결제 중복 없음(Total 6월 Sushi/Sandwich는 매장별 정상). 미결제끼리 진짜 중복 1건 — Number Keepers ASIC Olitin $342(7/19) 같은 PDF가 번호 2개로 2건 → `22 152179916` 휴지통(DELETED, 되살리기 가능), `5X4165597480B` 유지. MULTIZ(QonUS POS 구독) 자동이체 공급처로 변경
- [ ] 아이디어: 같은 PDF(파일 지문 같음)로 인보이스가 두 건 만들어지면 막거나 경고

- [x] 2026-11-06 Green Star 11/6 명세서 대조(읽기 전용): 인보이스 10건 번호·금액 일치, 잔액만 $3.00 차이(명세서 $6,452.40 / Crew $6,455.40). $3는 2025-12 정산 때 사장님 계산 $457.70과 Green Star 잔액 $454.70의 차이로 생긴 초과 입금 추정(명세서 잔액 역산 기준, 은행 내역 미확인). 데이터 수정 없음.
- [ ] Crew Green Star 기한일 문제: 미결제 10건 중 5건은 기한일 비어 있고 5건은 인보이스 날짜와 같음(조건은 14일) → 연체 표시 $3,128.40, 명세서 연체 $1,793.40. 입력 경로 미확인.

### 2026-11-27 Yangzi 결제 리스트 정리
- [x] 원인: 2026-11-11 메일(ETM261111) 첨부 `FDS261110.pdf`가 우리 인보이스가 아니라 Yangzi의 그날 전체 판매 목록(Sales Register — Sushi Naya·Tomoko 등 다른 가게 25곳)이었는데, 웹훅이 25줄을 전부 Sushi 인보이스로 등록(26111001~26111025, $38,560.45, 결제·품목 기록 없음).
- [x] 운영 조치: 25건 soft-delete(DELETED, previous_status 보존 → Deleted 탭에서 복원 가능, 메모에 사유 기록). 결과 미지급 8건 $3,935.50 = 2026-11-24 기준 Aged Receivables 명세서와 번호·금액 모두 일치.
- [x] 재발 방지 (2026-11-27): `looksLikeSalesReport()`(originalInvoice.ts — PDF 앞부분에 SALES REGISTER / SALES JOURNAL / SALES BY CUSTOMER) → 웹훅이 그 첨부는 인보이스를 하나도 만들지 않고 건너뜀(로그만). 시험: 문제 파일 FDS261110 걸림, Yangzi 명세서·Escalate 인보이스 통과. 한계: 웹훅 경로만 막음(분류함·재분석 경로는 미적용), 거래처명 검사는 안 함.

### 2026-11-27 Primeline Butchery → Cn Paultry 정리 (사장님 지시: 스시·샌드위치 모두)
- [x] 원인: 웹훅이 메일 주소로 Cn Paultry를 맞게 찾은 뒤, PDF 공급처명 "Primeline Butchery"로 교차확인하면서 **비활성** 공급처 행으로 갈아탐(`findSupplierByName`이 비활성도 반환). 수정: 교차확인 재지정은 활성 공급처일 때만(routes.ts 웹훅 Step 6).
- [x] 운영 조치: Primeline 이름 미지급 40건 → 29건 Cn Paultry로 이동(매장은 PDF 받는 곳과 모두 일치), 11건은 Cn Paultry에 같은 번호가 이미 있어 Primeline 사본 DELETED + Cn 기록에 원본 PDF 부착(금액·상태 불변). Cn 기록 매장 정정: INV-20261106-0017·1108-0017·1110-0001·1110-0013·1112-0009·1112-0019 스시→샌드위치, INV-0006 빈칸→샌드위치. 결과 Cn Paultry 미지급 36건 $1,605.58, Primeline 잔여 0.
- [x] 은행 대조 (2026-11-27, Aside): INV-20261106-0017($57.78)·INV-20261108-0017($66.66)은 **결제됨** — 11/15 스시 계좌(ANZ OLITIN) 이체 $315.96 = Crew 스시 4건 $191.52 + 이 2건 $124.44. 샌드위치 인보이스를 스시 계좌에서 낸 것이라 Primeline은 샌드위치 미지급으로 보고 있음. 11/7 스시 $333.00·샌드위치 $326.26, 11/15 샌드위치 $220.20도 Crew 지급 기록과 센트 단위 일치. 2026-11-27 사장님이 Primeline에 메일로 통보함. Crew 반영: 두 건 PAID·샌드위치·11/15 그대로, 결제 기록과 인보이스 메모에 "스시 계좌(ANZ $315.96)에서 출금, Primeline 통보" 기록. 남은 일: Primeline 다음 미지급 내역에서 두 건이 빠졌는지 확인.

- [x] 직원 회식 날짜 투표 (2026-12-01, 사장님 요청): 직원 포털 링크 `/m/portal?dest=poll` → PIN 로그인 → 12/6·13·20(일) 중 가능한 날 모두 체크, 언제든 수정. 날짜별 인원·이름, 가장 많은 날 "Most popular". 질문은 `shared/polls.ts` 코드에 정의(새 투표는 코드 수정), 표 `poll_votes`. 시험: `shared/polls.check.ts`.
  - [x] 2026-12-01 추가: 포털 홈 Quick Actions 아래 진한 투표 카드, 마감 12/4(금) 오후 9시(시드니) 안내 + 마감 후 저장 막음(서버), 네팔 음식점 추천 칸(`poll_votes.restaurant`), 결과(날짜별 인원·이름·최다·음식점 추천)는 매니저·사장만 "View results"로 봄(직원은 자기 표만).
  - [ ] (필요하면) 관리자 화면에서 투표 만들기

- [x] Convert·송금 화면에 Meat 복구 (2026-12-01, 사장님 요청): 11/28 밤 Meat·HO·Trading·Holdings·PYC가 '사용 안 함'으로 꺼지면서 Convert/Remittance 목록에서 사라졌음. 다른 화면에선 계속 숨기고, 돈 옮기는 두 화면(`ConvertForm`, `Finance.tsx` RemittanceForm)만 꺼진 가게도 보여줌(Test Store만 제외). 가게 데이터는 그대로.
  - [x] 2026-12-01 추가: Payroll 가게 버튼과 위쪽 현금 잔액 카드(Payroll·Finance 공용), Adjust Cash Balance 창에도 HO 복구(꺼져 있어도 HO만 예외로 표시).
- [x] Payroll 초과/부족 근무 표시 (2026-12-01, 사장님 요청): 직원 목록 시간 옆과 Hours 칸 제목 옆에 로스터 대비 승인 근무 차이(주황 `+2h 30m` / 파랑 `-2h`, 2주 합계, 차이 0이면 숨김). 누르면 Attendance History 상세 창(같은 매장·기간, Revert to Pending 포함, 송금 끝난 직원은 잠김)이 급여 화면 위에 뜸. `Timesheets.tsx`의 상세 창·계산을 그대로 가져다 씀. 로스터 없는 근무는 비교에서 빠짐.
  - [ ] 휴대폰 폭(390px)에서 Payroll 오른쪽 입력 패널이 옆으로 눌려 잘림(이번 변경 전부터 있던 배치 문제) — 좁은 화면에선 목록 아래로 내려야 함.

### 2026-12-03 Yangzi 원본 인보이스 수신 → 대조·품목 규칙
- [x] 대조: 2026-12-02 Yangzi가 원본 인보이스 6장(26102823·26110419·26110623·26111120·26111821·26112518) + 새 인보이스 26120211($800.00, 품목 합계 검산 일치) + 명세서(12/2 기준 미지급 7건 $3,567.85)를 보냄. Crew 미지급 7건 = 명세서 7건(번호·금액 일치), 6장은 웹훅이 기존 기록에 원본 PDF로 부착(금액·상태 불변). 10/14·10/21 두 건은 명세서에서 빠졌고 Crew도 11/27 지급 처리됨. 장부 수정 필요 없음.
- [x] 빠진 부분 = 품목: Yangzi 양식 규칙이 없어 7장 모두 NO_RULE(상품 0개). `yangzi-myob` 규칙 추가(머리글 없음 → `Comment:` 줄부터, "수량 코드 품명 $단가 [단위] $금액 GST|FRE", 금액은 GST 포함, 합계 = FRE/GST 세금 요약 줄 합). 일반적인 머리글이라 맨 뒤에 둠. 단가는 소수 여러 자리 허용($16.898333), 마지막 줄 쪽 나눔 문자 처리. PARSER_VERSION 11. 로컬: 7/7 통과, 99줄. 운영(5d22505 배포 후 자동 처리): 7/7 OK, 품목 99줄 저장, Yangzi 상품 26개·가격 기록 99줄.

### 2026-12-03 상품 가격 GST 포함으로 통일 (사장님 지시)
- [x] 조사: 이미 포함/GST 없음 — Pearl·Green Star·Cn Paultry·Yangzi / GST 제외 — Bakery·Campos·Escalate·Foodlink·Nippon·Pomona·Riverina·Maru·KTC·MULTIZ.
- [x] 구현(0715b9e): 품목 줄마다 "위에 붙는 GST"를 `invoice_line_items.gst_amount`에 저장 — 금액(Campos·Nippon·Riverina) / 세율·세금코드(Xero·Escalate) / 표시(Bakery `*`, Foodlink `GST`) / 표시 없음(Pomona·Green Star)은 인쇄된 GST 총액과 10%가 정확히 맞는 품목 조합이 하나일 때만. 포함형 양식(`inclusive`: Yangzi·Primeline 2종)은 변환 없음. 안전장치: 읽은 GST > (총액 − 품목합)이면 미확인. `product_prices`는 GST 포함 단가·금액으로 저장, 미확인은 GST 제외 금액 + 메모 "GST 미확인"(목록에 `*`). 화면 가격 칸·직접 입력 칸에 "GST 포함" 표기. PARSER_VERSION 12로 모든 인보이스 1회 재추출 → 상품 가격 자동 재계산.
- [x] 로컬 검증(운영 원본 900장): 품목 900/900 동일, GST = 인쇄 GST(Maru·KTC·Riverina·Nippon·Foodlink·Pomona·MULTIZ 센트 일치, Campos 반올림 7c), Bakery·Escalate는 배송비 GST만큼 차이(정상). 미확인 1장: NumberKeepers(GST 포함형 Xero, 물품 아님).
- [x] 운영 반영 (2026-12-03): 0715b9e 배포 후 15분 자동 처리가 매번 실패 — 재추출 조회에 닫는 괄호가 하나 더 있었음(운영 기록 `[lineItems] sweep failed: syntax error at or near ")"`). 10:55~12:53 동안 새 인보이스 품목 추출도 멈춤. fa4b388로 수정(파일의 조회를 그대로 운영에서 실행해 확인). 이후 운영: 898장 OK, 상품 가격 기록 GST 포함으로 재계산 — 공급처별 가격 합계 = 인보이스 총액(KTC $203,658 · Maru $52,947.80 · Riverina $36,823.40 · Pomona $909.15 등), GST 미확인 1줄(NumberKeepers). 예: Bakery 크루아상 $3.05 → $3.355. 실패 19장은 모두 기존 실패(Bakery OMI432277 장부 금액 불일치 · Escalate INV-00042950 · Foodlink 크레딧 · MULTIZ 할인 3 · NumberKeepers 4 · Total Equipment 그림 PDF 8).
  - 교훈: SQL을 바꾸면 파일에 적힌 조회를 그대로 꺼내 운영에서 실행해 볼 것(손으로 다시 쓴 조회로 시험하지 말 것).
  - [ ] 남은 것: Bakery OMI432277은 예전 품목 5줄이 GST 제외 가격으로 남음(장부 $182.43 vs 인보이스 $224.33 — 사장님 확인 후 장부 금액 고치면 자동으로 GST 포함 재계산).

### Total Equipment — 10~12월 인보이스가 0원 검토함에 멈춤 (2026-12-27, 기획방 요청·사장님 "맡겨")
- [x] 원인: 59df4b2(2026-10-19)가 "본문에 PDF 링크만 있는 메일"이면 링크의 PDF를 받아 첨부처럼 처리하게 바꿈. Total Equipment PDF는 글자 없는 그림 한 장(jsPDF) — 운영은 글자 추출 판독기(`AP_PARSER`≠claude)라 추출이 비어 "could not be read" 0원 REVIEW 행이 생기고, 9월까지 잘 되던 본문 읽기로는 넘어가지 않음. 증거: 9/17까지 본문으로 PENDING, 10/21부터 6건 모두 REVIEW·파일명이 링크 PDF 이름.
- [x] 수정: 본문 읽기를 `tryBodyInvoice()`로 묶어, 첨부가 하나뿐인데 못 읽으면 먼저 본문으로 인보이스를 만듦(금액>0 + 번호나 납기일 있을 때만, 공급처+번호 중복 검사 그대로). 본문도 안 되면 예전처럼 REVIEW 행.
- [x] 원본 확보: Aside로 accounts@ 그룹 메일 6통 확인(`data/total_equipment_emails.json`, 커밋 안 함). 파일명 6개가 멈춘 6건 메모와 정확히 일치. 받는 사람 EATEM Sandwich→Sandwich, Olitin Pty Ltd→Sushi. 모두 $480.00 — 10월 REF-ABVG(Sandwich)·REF-IJ40(Sushi) 납기 10/23, 11월 REF-VND3·REF-1F07 납기 11/20, 12월 REF-F7NI·REF-3N8U 납기 12/14.
- [ ] 6건 운영 복구(REVIEW·0원 → PENDING, 위 번호·가게·금액·납기일, 결제 표시 안 함): SQL 준비됨, 자동 검사가 운영 쓰기를 막아 사장님 허락 대기.
- 다른 공급처 같은 증상("could not be read" REVIEW): 0건.
- 확인 안 한 것: 은행 결제 여부(Aside가 "12월 18일 결제"를 언급했으나 확인 안 함), 다음 달 메일이 실제로 본문으로 들어오는지(1월 중순 첫 메일에서 확인).
