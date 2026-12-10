// Idempotent, fire-and-forget schema additions run at server startup.
// Uses the same `pool` the rest of the app uses, so it bypasses the flaky
// public Railway proxy (Railway's internal DNS works fine for the app).
//
// Every statement is `IF NOT EXISTS`, so running this on every boot is safe
// — the first boot after a deploy applies the change, subsequent boots
// no-op. Remove individual statements here once they're known-applied in
// every environment you care about.

import { pool } from "./db";
import bcrypt from "bcryptjs";

const STATEMENTS: string[] = [
  // §6.1.13 Interview → Hire → Onboarding handoff
  `ALTER TABLE candidates ADD COLUMN IF NOT EXISTS phone text`,
  `ALTER TABLE candidates ADD COLUMN IF NOT EXISTS birth_year integer`,
  `ALTER TABLE candidates ADD COLUMN IF NOT EXISTS has_experience boolean DEFAULT false NOT NULL`,
  `ALTER TABLE candidates ADD COLUMN IF NOT EXISTS availability_days jsonb`,
  `ALTER TABLE candidates ADD COLUMN IF NOT EXISTS availability_commitment text`,
  `ALTER TABLE candidates ADD COLUMN IF NOT EXISTS visa_expiry_month text`,
  `ALTER TABLE employees ADD COLUMN IF NOT EXISTS candidate_id varchar REFERENCES candidates(id)`,
  // hiring (2026-12-07): when "Hire" was pressed and for which store — read by server/hiring.ts only, not in the drizzle schema
  `ALTER TABLE employees ADD COLUMN IF NOT EXISTS rules_agreed_at timestamptz`,
  `ALTER TABLE candidates ADD COLUMN IF NOT EXISTS hired_at timestamptz`,
  `ALTER TABLE candidates ADD COLUMN IF NOT EXISTS hire_store_id varchar`,

  // Per-day per-store sales ledger (POSnet imports + future integrations)
  `CREATE TABLE IF NOT EXISTS daily_sales (
     id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
     store_id varchar NOT NULL REFERENCES stores(id),
     date text NOT NULL,
     cash real NOT NULL DEFAULT 0,
     credit real NOT NULL DEFAULT 0,
     eftpos real NOT NULL DEFAULT 0,
     others real NOT NULL DEFAULT 0,
     total real NOT NULL DEFAULT 0,
     source text NOT NULL DEFAULT 'manual',
     imported_at timestamp NOT NULL DEFAULT now()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS daily_sales_store_date_uniq ON daily_sales (store_id, date)`,

  // Portal Bearer-token sessions — auth gate for /api/portal/* routes
  `CREATE TABLE IF NOT EXISTS portal_sessions (
     token text PRIMARY KEY,
     employee_id varchar NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
     created_at timestamp NOT NULL DEFAULT now(),
     expires_at timestamp NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS portal_sessions_employee_idx ON portal_sessions (employee_id)`,

  // Phase B: admin/manager/staff login support
  `ALTER TABLE employees ADD COLUMN IF NOT EXISTS password_hash text`,
  `ALTER TABLE employees ADD COLUMN IF NOT EXISTS last_login_at timestamp`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_email_lower ON employees (LOWER(email)) WHERE email IS NOT NULL`,

  // Phase B: distinguish PIN vs PASSWORD sessions in same table
  `ALTER TABLE portal_sessions ADD COLUMN IF NOT EXISTS login_type text`,
  `UPDATE portal_sessions SET login_type = 'PIN' WHERE login_type IS NULL`,
  `DO $$ BEGIN
     IF EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_name = 'portal_sessions' AND column_name = 'login_type' AND is_nullable = 'YES'
     ) THEN
       ALTER TABLE portal_sessions ALTER COLUMN login_type SET NOT NULL;
       ALTER TABLE portal_sessions ALTER COLUMN login_type SET DEFAULT 'PIN';
     END IF;
   END $$`,

  // §7.5 Wave 1: supplier GST default + cash_expenses table
  `ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS default_gst_rate integer NOT NULL DEFAULT 0`,
  // Global "Other / Unknown" sentinel supplier — D14 fallback target so cash_expenses.supplier_id can stay NOT NULL.
  // Owners reassign these rows to a real supplier (or register a new one) during weekly review.
  `INSERT INTO suppliers (name, default_gst_rate, active, is_auto_pay)
   SELECT 'Other / Unknown', 0, true, false
   WHERE NOT EXISTS (SELECT 1 FROM suppliers WHERE name = 'Other / Unknown')`,
  `CREATE TABLE IF NOT EXISTS cash_expenses (
     id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
     store_id varchar NOT NULL REFERENCES stores(id),
     supplier_id varchar NOT NULL REFERENCES suppliers(id),
     amount real NOT NULL DEFAULT 0,
     gst_amount real NOT NULL DEFAULT 0,
     gst_rate_snapshot integer NOT NULL DEFAULT 0,
     expense_date text NOT NULL,
     memo text,
     entered_by varchar REFERENCES employees(id),
     review_status text NOT NULL DEFAULT 'PENDING',
     created_at timestamp NOT NULL DEFAULT now(),
     updated_at timestamp NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_cash_expenses_store_date ON cash_expenses(store_id, expense_date DESC)`,

  // §7 Wave 1 Day 6: gate the Daily Close cash-expense picker by an admin-
  // controlled per-supplier flag. New column defaults to false so existing
  // bank-paid suppliers stay hidden from the mobile picker; the sentinel is
  // forced to true so the Other/Unknown fallback always reaches employees.
  `ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS cash_expense_eligible boolean NOT NULL DEFAULT false`,
  `UPDATE suppliers SET cash_expense_eligible = true WHERE name = 'Other / Unknown' AND cash_expense_eligible = false`,

  // Body-text fragments that identify a store on inbound invoices (utility
  // account numbers, supply addresses, doing-business-as names, etc.). Used
  // by the AP webhook to auto-assign storeId when a match is found in the
  // email body or parsed PDF text. Nullable text array, no default.
  `ALTER TABLE stores ADD COLUMN IF NOT EXISTS body_aliases text[]`,

  // Backfill daily_sales from any existing daily_closings rows so the unified
  // ledger contains both POSnet historical imports and previously-submitted
  // close forms. Idempotent via the (store_id, date) unique index — historical
  // POSnet rows (source='posnet') are preserved by the WHERE-not-exists guard.
  `INSERT INTO daily_sales (id, store_id, date, cash, credit, eftpos, others, total, source, imported_at)
   SELECT
     gen_random_uuid(),
     dc.store_id,
     dc.date,
     COALESCE(dc.cash_sales, 0)        AS cash,
     COALESCE(dc.credit_amount, 0)     AS credit,
     GREATEST(0, COALESCE(dc.sales_total, 0) - COALESCE(dc.cash_sales, 0) - COALESCE(dc.credit_amount, 0)) AS eftpos,
     COALESCE(dc.ubereats_amount, 0) + COALESCE(dc.doordash_amount, 0) AS others,
     COALESCE(dc.sales_total, 0) + COALESCE(dc.ubereats_amount, 0) + COALESCE(dc.doordash_amount, 0) AS total,
     'daily-close' AS source,
     COALESCE(dc.created_at, now()) AS imported_at
   FROM daily_closings dc
   WHERE NOT EXISTS (
     SELECT 1 FROM daily_sales ds
     WHERE ds.store_id = dc.store_id AND ds.date = dc.date
   )`,

  // §6.3.12 Post-Payroll Back-Pay Workflow — tracks which shift_timesheets have been
  // applied as back-pay to which payroll. UNIQUE(shift_timesheet_id) blocks double-pay.
  `CREATE TABLE IF NOT EXISTS payroll_back_pay_items (
     id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
     shift_timesheet_id varchar NOT NULL UNIQUE REFERENCES shift_timesheets(id),
     applied_to_payroll_id varchar NOT NULL REFERENCES payrolls(id),
     original_period_start text NOT NULL,
     original_period_end text NOT NULL,
     hours real NOT NULL DEFAULT 0,
     rate real NOT NULL DEFAULT 0,
     amount real NOT NULL DEFAULT 0,
     reason text,
     created_at timestamp NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_back_pay_items_payroll ON payroll_back_pay_items (applied_to_payroll_id)`,
  // §6.3.12 paid_amount: actual disbursed $ (0 for fixed-salary). One-time backfill
  // inside the guard so it runs ONLY when the column is first added — re-running on
  // every boot would wrongly overwrite future fixed-salary rows (paid_amount=0).
  `DO $$
   BEGIN
     IF NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_name = 'payroll_back_pay_items' AND column_name = 'paid_amount'
     ) THEN
       ALTER TABLE payroll_back_pay_items ADD COLUMN paid_amount real NOT NULL DEFAULT 0;
       UPDATE payroll_back_pay_items SET paid_amount = amount;
     END IF;
   END $$`,

  // §6.3.13 Singleton settings: required-field list for the employee detail form.
  `CREATE TABLE IF NOT EXISTS employee_field_requirements (
     id integer PRIMARY KEY,
     required_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
     updated_at timestamp NOT NULL DEFAULT now()
   )`,
  `INSERT INTO employee_field_requirements (id, required_fields) VALUES (1, '[]'::jsonb)
   ON CONFLICT (id) DO NOTHING`,
  // the owner's "Only me" fields: not sent to a manager (shared/employeeFields.ts)
  `ALTER TABLE employee_field_requirements ADD COLUMN IF NOT EXISTS owner_only_fields jsonb NOT NULL DEFAULT '[]'::jsonb`,

  // Extra envelopes printed with every Envelopes run (bank-deposit envelopes etc).
  // One row; envelopes = [{ id, text, enabled }].
  `CREATE TABLE IF NOT EXISTS extra_envelopes (
     id integer PRIMARY KEY,
     envelopes jsonb NOT NULL DEFAULT '[]'::jsonb,
     updated_at timestamp NOT NULL DEFAULT now()
   )`,
  `INSERT INTO extra_envelopes (id) VALUES (1) ON CONFLICT (id) DO NOTHING`,

  // §6.3.14 Bank account name — Australian payroll requires Account Name in
  // addition to BSB + Account Number.
  `ALTER TABLE employees ADD COLUMN IF NOT EXISTS account_name text`,

  // Timesheet-approval deadline: Director override (presence of row = store+cycle
  // temporarily re-opened for manager approvals after the auto-close).
  `CREATE TABLE IF NOT EXISTS timesheet_approval_overrides (
     id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
     store_id varchar NOT NULL REFERENCES stores(id),
     cycle_start text NOT NULL,
     unlocked_by varchar,
     unlocked_at timestamp NOT NULL DEFAULT now()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS tao_store_cycle_uniq ON timesheet_approval_overrides (store_id, cycle_start)`,

  // Season-based roster hour caps (per store, per season).
  `CREATE TABLE IF NOT EXISTS store_hour_caps (
     id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
     store_id varchar NOT NULL REFERENCES stores(id),
     season text NOT NULL,
     weekly_total_hours real NOT NULL DEFAULT 38,
     saturday_hours real NOT NULL DEFAULT 0,
     sunday_hours real NOT NULL DEFAULT 0,
     public_holiday_hours real NOT NULL DEFAULT 0,
     updated_at timestamp NOT NULL DEFAULT now()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS shc_store_season_uniq ON store_hour_caps (store_id, season)`,
  // Seed TERM/HOLIDAY rows from the advisory recommended-hours table (idempotent:
  // skips stores that already have a cap row for that season).
  `INSERT INTO store_hour_caps (store_id, season, weekly_total_hours)
     SELECT store_id, 'TERM', term_weekly_hours FROM store_recommended_hours
   ON CONFLICT (store_id, season) DO NOTHING`,
  `INSERT INTO store_hour_caps (store_id, season, weekly_total_hours)
     SELECT store_id, 'HOLIDAY', holiday_weekly_hours FROM store_recommended_hours
   ON CONFLICT (store_id, season) DO NOTHING`,

  // PLAN 6.2.2 1-3: statements kept apart from invoices. One row per distinct PDF
  // (pdf_hash UNIQUE); lines only when the arithmetic reconciled to the printed balance.
  `CREATE TABLE IF NOT EXISTS supplier_statements (
     id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
     supplier_id varchar REFERENCES suppliers(id),
     pdf_hash text NOT NULL UNIQUE,
     pdf_base64 text NOT NULL,
     statement_date text,
     closing_balance real,
     family text,
     parse_status text NOT NULL,
     source text,
     received_at timestamp,
     created_at timestamp NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS supplier_statement_lines (
     id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
     statement_id varchar NOT NULL REFERENCES supplier_statements(id) ON DELETE CASCADE,
     line_type text NOT NULL,
     invoice_number text,
     line_date text,
     due_date text,
     amount real NOT NULL DEFAULT 0,
     balance real
   )`,
  `CREATE INDEX IF NOT EXISTS idx_statement_lines_statement ON supplier_statement_lines (statement_id)`,

  // PLAN 1-5: one row per invoice the line-item extractor has looked at, kept
  // apart from supplier_invoices so a run never bumps the invoice's updated_at.
  `CREATE TABLE IF NOT EXISTS invoice_line_item_runs (
     invoice_id varchar PRIMARY KEY REFERENCES supplier_invoices(id) ON DELETE CASCADE,
     pdf_md5 text NOT NULL,
     status text NOT NULL,
     family text,
     line_count integer NOT NULL DEFAULT 0,
     parser_version integer NOT NULL,
     created_at timestamp NOT NULL DEFAULT now()
   )`,
  // why a run failed (the line it stopped on), readable with a plain DB query
  `ALTER TABLE invoice_line_item_runs ADD COLUMN IF NOT EXISTS detail text`,

  // Product catalogue (stage A): one card per supplier product, plus its price
  // history. Filled from invoice line items; the owner can add, rename, hide.
  `CREATE TABLE IF NOT EXISTS supplier_products (
     id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
     supplier_id varchar NOT NULL REFERENCES suppliers(id),
     product_key text NOT NULL,
     name text NOT NULL,
     name_edited boolean NOT NULL DEFAULT false,
     raw_description text,
     sku text,
     brand text,
     unit text,
     kind text NOT NULL DEFAULT 'goods',
     hidden boolean NOT NULL DEFAULT false,
     source text NOT NULL DEFAULT 'invoice',
     created_at timestamp NOT NULL DEFAULT now(),
     updated_at timestamp NOT NULL DEFAULT now()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS supplier_products_key_uniq ON supplier_products (supplier_id, product_key)`,
  `CREATE TABLE IF NOT EXISTS product_prices (
     id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
     product_id varchar NOT NULL REFERENCES supplier_products(id) ON DELETE CASCADE,
     price_date text NOT NULL,
     unit_price real,
     qty real,
     unit text,
     line_total real,
     invoice_id varchar REFERENCES supplier_invoices(id) ON DELETE SET NULL,
     store_id varchar REFERENCES stores(id),
     source text NOT NULL DEFAULT 'invoice',
     note text,
     created_at timestamp NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_product_prices_product ON product_prices (product_id, price_date)`,
  `CREATE INDEX IF NOT EXISTS idx_product_prices_invoice ON product_prices (invoice_id)`,

  // Product catalogue stage B: item groups (same item across brands/suppliers) and
  // the owner's pack size override. Auto pack sizes are computed, never stored.
  `CREATE TABLE IF NOT EXISTS item_groups (
     id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
     name text NOT NULL UNIQUE,
     created_at timestamp NOT NULL DEFAULT now()
   )`,
  `ALTER TABLE supplier_products ADD COLUMN IF NOT EXISTS group_id varchar REFERENCES item_groups(id) ON DELETE SET NULL`,
  `ALTER TABLE supplier_products ADD COLUMN IF NOT EXISTS pack_qty real`,
  `ALTER TABLE supplier_products ADD COLUMN IF NOT EXISTS pack_unit text`,
  `ALTER TABLE supplier_products ADD COLUMN IF NOT EXISTS nickname text`,
  // product photo any staff can add from the order screen; old files stay in uploads/
  `ALTER TABLE supplier_products ADD COLUMN IF NOT EXISTS photo_url text`,
  // the owner's pick in a group, per store: staff ordering another member see a warning
  `CREATE TABLE IF NOT EXISTS group_picks (
     group_id varchar NOT NULL REFERENCES item_groups(id) ON DELETE CASCADE,
     store_id varchar NOT NULL,
     product_id varchar NOT NULL REFERENCES supplier_products(id) ON DELETE CASCADE,
     PRIMARY KEY (group_id, store_id)
   )`,
  // staff unit ≠ supplier unit ≠ invoice unit (Pearl salmon: fillet / whole fish / kg) — see shared/orderUnits.ts
  `ALTER TABLE supplier_products ADD COLUMN IF NOT EXISTS staff_unit text`,
  `ALTER TABLE supplier_products ADD COLUMN IF NOT EXISTS staff_per real`,
  `ALTER TABLE supplier_products ADD COLUMN IF NOT EXISTS order_unit text`,
  `ALTER TABLE supplier_products ADD COLUMN IF NOT EXISTS weighed boolean NOT NULL DEFAULT false`,
  `ALTER TABLE supplier_products ADD COLUMN IF NOT EXISTS unit_kg real`,
  // suggested-group words the owner dismissed ("WHITE", "PAPER")
  `CREATE TABLE IF NOT EXISTS hidden_group_suggestions (
     word text PRIMARY KEY,
     created_at timestamp NOT NULL DEFAULT now()
   )`,
  // Ordering C-1/2: weekly usage per store x product (term / school holidays), in
  // the product's invoice unit, and how many weeks one order covers per supplier.
  `CREATE TABLE IF NOT EXISTS ordering_usage (
     store_id varchar NOT NULL REFERENCES stores(id),
     product_id varchar NOT NULL REFERENCES supplier_products(id) ON DELETE CASCADE,
     term_weekly real,
     holiday_weekly real,
     updated_at timestamp NOT NULL DEFAULT now(),
     PRIMARY KEY (store_id, product_id)
   )`,
  `CREATE TABLE IF NOT EXISTS ordering_supplier_settings (
     store_id varchar NOT NULL REFERENCES stores(id),
     supplier_id varchar NOT NULL REFERENCES suppliers(id),
     cover_weeks real NOT NULL DEFAULT 1,
     PRIMARY KEY (store_id, supplier_id)
   )`,
  // weekdays the supplier delivers to this store (0 = Sun); a row may hold only these, so cover can be empty
  `ALTER TABLE ordering_supplier_settings ADD COLUMN IF NOT EXISTS order_days int[]`,
  `ALTER TABLE ordering_supplier_settings ALTER COLUMN cover_weeks DROP NOT NULL`,
  // how this store orders from the supplier: sms | website | email | ordermentum, the number/address/URL,
  // the login, the password sealed (AES-GCM, never sent back to a screen), and the weekdays orders are placed
  `ALTER TABLE ordering_supplier_settings ADD COLUMN IF NOT EXISTS order_method text`,
  `ALTER TABLE ordering_supplier_settings ADD COLUMN IF NOT EXISTS order_target text`,
  `ALTER TABLE ordering_supplier_settings ADD COLUMN IF NOT EXISTS order_login text`,
  `ALTER TABLE ordering_supplier_settings ADD COLUMN IF NOT EXISTS order_password text`,
  `ALTER TABLE ordering_supplier_settings ADD COLUMN IF NOT EXISTS place_days int[]`,
  // an item not ordered for a month sits in the lower "inactive" list; "+" brings it up for another month
  // Staff polls (shared/polls.ts): one row per employee per poll, the options they ticked
  `CREATE TABLE IF NOT EXISTS poll_votes (
     poll_id text NOT NULL,
     employee_id varchar NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
     choices text[] NOT NULL DEFAULT '{}',
     updated_at timestamptz NOT NULL DEFAULT now(),
     PRIMARY KEY (poll_id, employee_id)
   )`,
  `ALTER TABLE poll_votes ADD COLUMN IF NOT EXISTS restaurant text`, // a restaurant they'd recommend
  `CREATE TABLE IF NOT EXISTS ordering_pins (
     store_id varchar NOT NULL REFERENCES stores(id),
     product_id varchar NOT NULL REFERENCES supplier_products(id) ON DELETE CASCADE,
     pinned_at timestamptz NOT NULL DEFAULT now(),
     PRIMARY KEY (store_id, product_id)
   )`,
  // Ordering C-3: where a supplier takes orders (kept apart from the invoice sender
  // addresses), and every order sent, with its lines and the stock counted then.
  `ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS order_email text`,
  `CREATE TABLE IF NOT EXISTS purchase_orders (
     id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
     store_id varchar NOT NULL REFERENCES stores(id),
     supplier_id varchar NOT NULL REFERENCES suppliers(id),
     status text NOT NULL,
     channel text NOT NULL,
     to_email text,
     subject text NOT NULL,
     body text NOT NULL,
     note text,
     error text,
     sent_by varchar,
     sent_at timestamp,
     created_at timestamp NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS purchase_order_lines (
     id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
     order_id varchar NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
     product_id varchar REFERENCES supplier_products(id) ON DELETE SET NULL,
     name text NOT NULL,
     sku text,
     unit text,
     qty real NOT NULL,
     stock real
   )`,
  // Ordering from the staff portal: per-employee switches (all off until the owner turns them on) and the latest stock count
  `ALTER TABLE employees ADD COLUMN IF NOT EXISTS can_order boolean NOT NULL DEFAULT false`,
  `ALTER TABLE employees ADD COLUMN IF NOT EXISTS can_set_order_usage boolean NOT NULL DEFAULT false`,
  `CREATE TABLE IF NOT EXISTS ordering_stock (
     store_id varchar NOT NULL REFERENCES stores(id),
     product_id varchar NOT NULL REFERENCES supplier_products(id) ON DELETE CASCADE,
     qty real NOT NULL,
     counted_by varchar,
     counted_at timestamp NOT NULL DEFAULT now(),
     PRIMARY KEY (store_id, product_id)
   )`,
  // Inbound mail from Gmail directly (Cloudmailin's free plan drops mail over 512 KB)
  `CREATE TABLE IF NOT EXISTS gmail_connection (
     id text PRIMARY KEY,
     email text,
     refresh_token text NOT NULL,
     connected_at timestamp NOT NULL DEFAULT now(),
     last_poll_at timestamp,
     last_error text,
     delivered integer NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS inbound_messages (
     message_id text PRIMARY KEY,
     source text NOT NULL,
     seen_at timestamp NOT NULL DEFAULT now()
   )`,
  // C-4: the invoice each order was paired with (auto, or set by hand)
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS invoice_id varchar REFERENCES supplier_invoices(id) ON DELETE SET NULL`,
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS match_mode text`,
  // website orders the Mac order robot puts in the supplier's cart (status queued → working → in_cart | failed → sent)
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS robot_site text`,
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS deliver_on date`, // the delivery day staff asked for on the order sheet
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS robot_claimed_at timestamp`,
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS robot_shot text`,
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS attempts int NOT NULL DEFAULT 0`,
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS next_try_at timestamp`,
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS last_alert_at timestamp`,
  // why the robot could not take a cancelled order back out of the cart (error keeps the cancel reason)
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS robot_note text`,
  // every text Crew sends or receives (Guni, Crew's own number)
  `CREATE TABLE IF NOT EXISTS sms_log (id varchar PRIMARY KEY DEFAULT gen_random_uuid(), direction text NOT NULL, phone text NOT NULL, body text NOT NULL,
     kind text, ref varchar, status text, error text, provider_id text, created_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS sms_log_created ON sms_log (created_at DESC)`,
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS to_phone text`,
  // owner switch per supplier: the robot also presses the supplier's order button (off until the script has proved itself)
  `ALTER TABLE ordering_supplier_settings ADD COLUMN IF NOT EXISTS robot_auto_place boolean NOT NULL DEFAULT false`,
  // the owner opens the robot button to staff, supplier by supplier, once that supplier's first real order went through
  `ALTER TABLE ordering_supplier_settings ADD COLUMN IF NOT EXISTS robot_staff boolean NOT NULL DEFAULT false`,
  // "next delivery only" suppliers: the delivery day cannot be chosen; Crew says when the order arrives from the cut-off time of day ("HH:MM", Sydney) and the delivery days (order_days)
  `ALTER TABLE ordering_supplier_settings ADD COLUMN IF NOT EXISTS next_only boolean NOT NULL DEFAULT false`,
  `ALTER TABLE ordering_supplier_settings ADD COLUMN IF NOT EXISTS cutoff text`,
  // Pearl Seafoods at Sushi (owner, 2026-12-06): next delivery only, cut-off 3:00 am (their checkout: cut-off 03:00, dispatch 09:00, no Sunday). Applies once — the owner's later choice is never overwritten (a saved cut-off is never NULL again)
  `UPDATE ordering_supplier_settings x SET next_only = true, cutoff = '03:00' FROM suppliers s, stores st
   WHERE s.id = x.supplier_id AND st.id = x.store_id AND s.name = 'Pearl Seafoods' AND st.name = 'Sushi' AND x.cutoff IS NULL`,
  // the shared order basket (stage 1): one number per item per store, saved in Crew; every change is kept in the log
  `CREATE TABLE IF NOT EXISTS order_basket (store_id varchar NOT NULL, product_id varchar NOT NULL, supplier_id varchar NOT NULL, qty numeric NOT NULL, prev_qty numeric,
     set_by varchar, set_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (store_id, product_id))`,
  `CREATE TABLE IF NOT EXISTS order_basket_log (id bigserial PRIMARY KEY, store_id varchar NOT NULL, supplier_id varchar, product_id varchar, qty numeric, prev_qty numeric,
     set_by varchar, at timestamptz NOT NULL DEFAULT now(), order_id varchar)`, // product_id NULL + order_id = the basket went out as that order
  `ALTER TABLE stores ADD COLUMN IF NOT EXISTS order_senders text[]`, // who may send orders at this store (employee ids). NULL = not set yet: everyone, as before
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS basket jsonb`, // what the basket held when this order left it: goes back if the order is cancelled unplaced
  // basket stage 2: the reminder to check and the automatic send, per supplier. Nothing is on until the owner turns it on.
  `ALTER TABLE ordering_supplier_settings ADD COLUMN IF NOT EXISTS remind_at text`,   // "HH:MM" Sydney
  `ALTER TABLE ordering_supplier_settings ADD COLUMN IF NOT EXISTS auto_at text`,
  `ALTER TABLE ordering_supplier_settings ADD COLUMN IF NOT EXISTS auto_on boolean NOT NULL DEFAULT false`,
  `ALTER TABLE ordering_supplier_settings ADD COLUMN IF NOT EXISTS no_cancel boolean`, // placed orders cannot be cancelled; NULL = not said: follows next_only
  `ALTER TABLE ordering_supplier_settings ADD COLUMN IF NOT EXISTS sched_set_at timestamptz`, // a time set after it has passed waits for tomorrow
  // once-only: one row per store + supplier + day + kind (+ person for texts); see server/orderAuto.ts
  `CREATE TABLE IF NOT EXISTS order_auto_log (store_id varchar NOT NULL, supplier_id varchar NOT NULL, day date NOT NULL, kind text NOT NULL, person varchar NOT NULL DEFAULT '',
     at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (store_id, supplier_id, day, kind, person))`,
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS auto boolean NOT NULL DEFAULT false`, // sent automatically at the set time
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS auto_note text`,   // the amounts far above the last order it went with
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS auto_result text`, // the outcome people were told: placed | stopped | waiting
  // basket stage 3: standing order — default amounts per item, on the delivery days they apply (days NULL = every delivery day)
  `CREATE TABLE IF NOT EXISTS order_standing (store_id varchar NOT NULL, product_id varchar NOT NULL, supplier_id varchar NOT NULL, qty numeric NOT NULL, days int[], PRIMARY KEY (store_id, product_id))`,
  // standing order, per delivery day (owner, 2026-12-06 "Mon–Wed 4, Thu–Fri 6"): amounts {"1": 4, "4": 6} by weekday (0 = Sun). The first shape
  // (one qty + days; no days = every delivery day) is carried over once; qty / days are not read any more
  `ALTER TABLE order_standing ADD COLUMN IF NOT EXISTS amounts jsonb`,
  `ALTER TABLE order_standing ALTER COLUMN qty DROP NOT NULL`,
  `UPDATE order_standing o SET amounts = (SELECT jsonb_object_agg(d::text, o.qty) FROM unnest(coalesce(o.days,
       (SELECT nullif(x.order_days, '{}') FROM ordering_supplier_settings x WHERE x.store_id = o.store_id AND x.supplier_id = o.supplier_id), ARRAY[0,1,2,3,4,5,6])) d)
   WHERE o.amounts IS NULL AND o.qty IS NOT NULL`,
  // a quiet line for the kitchen under an item on the order sheet ("1 fish = 2 fillets") — text only, never in the numbers
  `ALTER TABLE supplier_products ADD COLUMN IF NOT EXISTS order_hint text`,
  // Pearl salmon is counted in FISH, not fillets (owner, 2026-12-06 "마리로 바꿔": staff type fish on the supplier's site and on invoices; an odd fillet
  // number is half a fish). ONE block = one transaction, and it runs once (only while the product still says Fillet × 2): every amount saved in fillets
  // is halved — the basket (current and held), what it was before, the standing order, weekly usage, stock — and the product's own unit becomes Fish × 1.
  // Fish × 1 and not "no unit": invoices for it are in kg, and the unit keeps "last order", the price and the weekly average in fish (without it they
  // would read in kg). What goes to Pearl does not change: 4 fillets was 2 fish, and 2 is 2 fish. An odd fillet amount in a basket or the standing
  // order stops the whole block (nothing is rounded, nothing half-converted). order_basket_log is history and is left as written (fillets before this day).
  `DO $$
   DECLARE pid varchar := '733ba3a8-629a-44bd-a524-93b0078ec6ef';
   BEGIN
     IF NOT EXISTS (SELECT 1 FROM supplier_products WHERE id = pid AND staff_per = 2 AND staff_unit = 'Fillet') THEN RETURN; END IF;
     IF EXISTS (SELECT 1 FROM order_basket WHERE product_id = pid AND mod(qty, 2) <> 0)
        OR EXISTS (SELECT 1 FROM order_standing s, jsonb_each_text(s.amounts) a WHERE s.product_id = pid AND mod(a.value::numeric, 2) <> 0)
        OR EXISTS (SELECT 1 FROM purchase_orders WHERE basket::text LIKE '%' || pid || '%')
     THEN RAISE EXCEPTION 'salmon to fish: an odd fillet amount (or an order that may put fillets back) is saved - nothing converted'; END IF;
     UPDATE order_basket SET qty = trim_scale(qty / 2), prev_qty = trim_scale(prev_qty / 2) WHERE product_id = pid;
     UPDATE order_standing SET amounts = (SELECT jsonb_object_agg(a.key, (a.value::numeric / 2)::float8) FROM jsonb_each_text(amounts) a) WHERE product_id = pid AND amounts IS NOT NULL;
     UPDATE ordering_usage SET term_weekly = term_weekly / 2, holiday_weekly = holiday_weekly / 2 WHERE product_id = pid;
     UPDATE ordering_stock SET qty = qty / 2 WHERE product_id = pid;
     UPDATE supplier_products SET staff_unit = 'Fish', staff_per = 1, nickname = 'Salmon Whole', order_hint = '1 fish = 2 fillets' WHERE id = pid;
   END $$`,
  // the standing order shows (and fills) only where it is used: a per-supplier flag, NULL / false = off. On for Pearl Seafoods at Sushi (the salmon order) —
  // set once: a value someone saved later is never overwritten
  `ALTER TABLE ordering_supplier_settings ADD COLUMN IF NOT EXISTS standing_on boolean`,
  `UPDATE ordering_supplier_settings x SET standing_on = true FROM suppliers s, stores st
   WHERE s.id = x.supplier_id AND st.id = x.store_id AND s.name = 'Pearl Seafoods' AND st.name = 'Sushi' AND x.standing_on IS NULL`,
  // the standing order switched off for a while (owner, 2026-12-08): standing_on still says the supplier HAS one, and the saved amounts stay.
  // _day = the delivery day whose untouched standing lines the switch took out (so switching back on can put them back)
  `ALTER TABLE ordering_supplier_settings ADD COLUMN IF NOT EXISTS standing_paused boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS standing_paused_by varchar,
     ADD COLUMN IF NOT EXISTS standing_paused_at timestamptz, ADD COLUMN IF NOT EXISTS standing_paused_day date`,
  // one delivery day's standing order skipped (owner, 2026-12-08): that day is not filled; a row of a day gone by is cleaned on the next skip
  `CREATE TABLE IF NOT EXISTS order_standing_skip (store_id varchar NOT NULL, supplier_id varchar NOT NULL, day date NOT NULL, by varchar, at timestamptz NOT NULL DEFAULT now(),
     PRIMARY KEY (store_id, supplier_id, day))`,
  `ALTER TABLE order_basket ADD COLUMN IF NOT EXISTS standing boolean NOT NULL DEFAULT false`, // put there by the standing order and not touched since
  // basket stage 4: a basket belongs to a delivery day. day '' = the current basket (as before); 'YYYY-MM-DD' = held for that later delivery day
  `ALTER TABLE order_basket ADD COLUMN IF NOT EXISTS day text NOT NULL DEFAULT ''`,
  `ALTER TABLE order_basket DROP CONSTRAINT IF EXISTS order_basket_pkey`,
  `ALTER TABLE order_basket ADD PRIMARY KEY (store_id, product_id, day)`,
  `ALTER TABLE order_basket_log ADD COLUMN IF NOT EXISTS day text`,
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS expect_day date`, // the arrival day Crew told the person (next-delivery-only suppliers); the robot stops before the order button if the site's day differs
  // the supplier's minimum order and freight rule (ex GST), per store
  `ALTER TABLE ordering_supplier_settings ADD COLUMN IF NOT EXISTS min_order real`,
  `ALTER TABLE ordering_supplier_settings ADD COLUMN IF NOT EXISTS freight_below real`,
  `ALTER TABLE ordering_supplier_settings ADD COLUMN IF NOT EXISTS freight_fee real`,
  // who we are to suppliers: the store's name on orders, and our customer number at each supplier
  `ALTER TABLE stores ADD COLUMN IF NOT EXISTS order_name text`,
  `ALTER TABLE ordering_supplier_settings ADD COLUMN IF NOT EXISTS account_no text`,
  `ALTER TABLE ordering_supplier_settings ADD COLUMN IF NOT EXISTS whatsapp_link text`, // where the supplier should ask about an order, when the owner gave one
  // the phone order screen only: the name the shop calls a supplier, and a word on what they supply. Never on an order, invoice or robot
  `ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS short_name text`,
  `ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS tagline text`,
  `CREATE TABLE IF NOT EXISTS order_robot_heartbeat (id text PRIMARY KEY, seen_at timestamptz NOT NULL DEFAULT now(), info text)`,
  // the supplier's order button: pressed once per order (place_pressed_at), and the proof it went through
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS place_pressed_at timestamptz`,
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS press_note text`,
  // notifications, stage 1: the inbox (the ledger), the phones that turned notifications on, and the server's own sealed secrets (the push key pair)
  `CREATE TABLE IF NOT EXISTS notifications (id varchar PRIMARY KEY DEFAULT gen_random_uuid(), employee_id varchar NOT NULL, store_id varchar, kind text NOT NULL, title text NOT NULL, body text NOT NULL DEFAULT '',
     link text, urgent boolean NOT NULL DEFAULT false, channels text[] NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(), read_at timestamptz)`,
  `CREATE INDEX IF NOT EXISTS notifications_person ON notifications (employee_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS push_subscriptions (endpoint text PRIMARY KEY, employee_id varchar NOT NULL, p256dh text NOT NULL, auth text NOT NULL, ua text, created_at timestamptz NOT NULL DEFAULT now(), last_ok_at timestamptz)`,
  `CREATE TABLE IF NOT EXISTS server_secrets (name text PRIMARY KEY, value text NOT NULL)`,
  // notifications, stage 2: the owner's rule per store and situation (kind '_store' = quiet hours and the daily text cap); a notice's text waits
  // on the notice itself (due time, sent time, "may break quiet hours until"); and the outbox of messages for the team's WhatsApp group
  `CREATE TABLE IF NOT EXISTS notify_rules (store_id varchar NOT NULL, kind text NOT NULL, rule jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (store_id, kind))`,
  `ALTER TABLE notifications ADD COLUMN IF NOT EXISTS ref text, ADD COLUMN IF NOT EXISTS sms_text text, ADD COLUMN IF NOT EXISTS sms_due_at timestamptz, ADD COLUMN IF NOT EXISTS sms_at timestamptz, ADD COLUMN IF NOT EXISTS sms_until timestamptz`,
  `CREATE INDEX IF NOT EXISTS notifications_sms_due ON notifications (sms_due_at) WHERE sms_due_at IS NOT NULL AND sms_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS notify_claims (key text PRIMARY KEY, at timestamptz NOT NULL DEFAULT now())`, // told once: "roster_out:<store>:<week>", "shift_tomorrow:<person>:<day>" …
  `CREATE TABLE IF NOT EXISTS whatsapp_outbox (id varchar PRIMARY KEY DEFAULT gen_random_uuid(), store_id varchar NOT NULL, kind text NOT NULL, text text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), posted_at timestamptz)`,
  `ALTER TABLE supplier_site_orders ADD COLUMN IF NOT EXISTS invoice_no text`, // the site's own tie between an order and its invoice (Pearl: "PSF_69195 /- INV-84281")
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS supplier_cancelled_at timestamptz`, // when the owner recorded that the supplier cancelled it
  `ALTER TABLE supplier_site_orders ADD COLUMN IF NOT EXISTS first_seen_at timestamptz NOT NULL DEFAULT now()`, // when Crew first read the order on their list: one read before a press is not that press
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS site_check jsonb`, // "is this order on their order list?" asked and answered (robotWatch askOnList; docs/rooms/order-robot-contract.md E)
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS site_candidate jsonb`, // an order on their list Crew did not place, seen while this order was open (contract D)
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS delivery_change jsonb`, // the owner recorded that the supplier moved the delivery day: { was (the day their site gave, or null), by, at }; supplier_delivery then holds the new day
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS second_look jsonb`, // server/secondLook.ts: { state: running|done|unknown, reason, who, confidence, sentence, model, was, at } — once per order
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS left_out jsonb`, // sold-out lines the order went without: [{ code, name }]
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS stop_reason jsonb`, // why the order stopped, as data the order screen acts on: { reason, who, ordered, items?, day?, note?, min?, said? } (robot/sites/why.mjs); NULL once it is ordered or sent again // what was seen after the order button when the result was unclear (kept while the supplier's order list is being read)
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS supplier_order_no text`,
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS supplier_total numeric`,
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS supplier_delivery text`,
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS placed_shot text`,
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS watch_at timestamptz`,
  `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS price_over boolean NOT NULL DEFAULT false`,
  // robot logins: two failures in a row pause a site until a person resumes it
  `CREATE TABLE IF NOT EXISTS robot_sites (site text PRIMARY KEY, login_fails int NOT NULL DEFAULT 0, locked_at timestamptz)`,
  // reads of a supplier's own order history (queued by the server, done by the robot) and what they found
  `CREATE TABLE IF NOT EXISTS robot_checks (id varchar PRIMARY KEY DEFAULT gen_random_uuid(), site text NOT NULL, reason text NOT NULL, status text NOT NULL DEFAULT 'queued',
     created_at timestamptz NOT NULL DEFAULT now(), claimed_at timestamptz, done_at timestamptz, error text, found int, covers_from date)`,
  `CREATE TABLE IF NOT EXISTS supplier_site_orders (site text NOT NULL, order_no text NOT NULL, order_date date NOT NULL, total numeric, status text, delivery text, lines jsonb,
     seen_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (site, order_no))`,
  // managers place the orders: give the new screen a row in the Access Control matrix
  `INSERT INTO admin_permissions (role, route, label, allowed) VALUES
     ('ADMIN', '/admin/ordering', 'Ordering', true),
     ('MANAGER', '/admin/ordering', 'Ordering', true),
     ('STAFF', '/admin/ordering', 'Ordering', false)
   ON CONFLICT (role, route) DO NOTHING`,
  // Ordering Settings (delivery/order days, order method, weekly usage): managers; everyone else just orders
  `INSERT INTO admin_permissions (role, route, label, allowed) VALUES
     ('ADMIN', '/admin/ordering/settings', 'Ordering – Settings', true),
     ('MANAGER', '/admin/ordering/settings', 'Ordering – Settings', true),
     ('STAFF', '/admin/ordering/settings', 'Ordering – Settings', false)
   ON CONFLICT (role, route) DO NOTHING`,
  // The owner's who-sees-what list (2026-12-04), applied ONCE: the Storage rows added last are the marker,
  // so later boots leave whatever the owner ticks in Access Control alone.
  // Before: MANAGER had Cash & Close = true, Suppliers = false; Products and Storage had no rows.
  `UPDATE admin_permissions SET allowed = false WHERE role = 'MANAGER' AND route = '/admin/cash'
     AND NOT EXISTS (SELECT 1 FROM admin_permissions WHERE route = '/admin/storage')`,
  `UPDATE admin_permissions SET allowed = true WHERE role = 'MANAGER' AND route = '/admin/suppliers'
     AND NOT EXISTS (SELECT 1 FROM admin_permissions WHERE route = '/admin/storage')`,
  `INSERT INTO admin_permissions (role, route, label, allowed) VALUES
     ('ADMIN', '/admin/products', 'Products', true),
     ('MANAGER', '/admin/products', 'Products', true),
     ('STAFF', '/admin/products', 'Products', false)
   ON CONFLICT (role, route) DO NOTHING`,
  `INSERT INTO admin_permissions (role, route, label, allowed) VALUES
     ('ADMIN', '/admin/storage', 'Storage', true),
     ('MANAGER', '/admin/storage', 'Storage', false),
     ('STAFF', '/admin/storage', 'Storage', false)
   ON CONFLICT (role, route) DO NOTHING`,
];

// Phase B: seed the OWNER's password from environment variables on first deploy.
// Env vars OWNER_EMAIL + OWNER_INITIAL_PASS are one-time setup; remove after first
// successful login. If OWNER_EMAIL doesn't match an existing employee, throw to halt
// boot — better than letting Auto-mode discover this at the login checkpoint.
async function seedOwnerPassword(): Promise<void> {
  const ownerEmail = process.env.OWNER_EMAIL?.trim().toLowerCase();
  const ownerPass = process.env.OWNER_INITIAL_PASS;

  if (!ownerEmail && !ownerPass) return; // both unset — nothing to do (normal steady-state)

  if (ownerEmail && !ownerPass) {
    console.warn(`[auth-seed] OWNER_EMAIL set but OWNER_INITIAL_PASS missing — owner not seeded`);
    return;
  }
  if (!ownerEmail && ownerPass) {
    console.warn(`[auth-seed] OWNER_INITIAL_PASS set but OWNER_EMAIL missing — owner not seeded`);
    return;
  }

  // Both set — try to seed
  const candidate = await pool.query(
    `SELECT id FROM employees WHERE LOWER(email) = $1 AND password_hash IS NULL LIMIT 1`,
    [ownerEmail],
  );

  if (candidate.rows.length > 0) {
    const hash = await bcrypt.hash(ownerPass!, 10);
    await pool.query(
      `UPDATE employees SET password_hash = $1, role = 'ADMIN' WHERE id = $2`,
      [hash, candidate.rows[0].id],
    );
    console.log(`[auth-seed] OWNER 비번 시드 완료: ${ownerEmail} (env에서 OWNER_INITIAL_PASS 제거 권장)`);
    return;
  }

  // No matching employee with NULL hash — figure out why
  const exists = await pool.query(
    `SELECT id, password_hash IS NOT NULL AS has_pass FROM employees WHERE LOWER(email) = $1 LIMIT 1`,
    [ownerEmail],
  );

  if (exists.rows.length === 0) {
    const msg = `OWNER_EMAIL='${ownerEmail}' not found in employees table. Add employee with that email or fix env var.`;
    console.error(`[auth-seed] ❌ ${msg}`);
    throw new Error(`auth-seed: ${msg}`);
  }

  // Employee exists but already has password — leave alone
  console.log(`[auth-seed] OWNER 비번 이미 설정됨 (${ownerEmail}) — skip`);
}

export async function runBootstrapMigrations(): Promise<void> {
  for (const sql of STATEMENTS) {
    try {
      await pool.query(sql);
    } catch (err) {
      // Log and continue — we never want a migration blip to block startup.
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[bootstrap-migrations] failed: ${sql.slice(0, 80)} — ${msg}`);
    }
  }
  await seedOwnerPassword();
  console.log("[bootstrap-migrations] done");
}
