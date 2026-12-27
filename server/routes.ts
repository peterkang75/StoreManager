import express from "express";
import type { Express, Request, Response, NextFunction } from "express";
import { createServer, type Server } from "http";
import { storage, generateSecureToken } from "./storage";
import { db } from "./db";
import * as tell from "./notifyMore";
import { CURRENT_POLL, leaders, pollClosed } from "@shared/polls";
import { sql } from "drizzle-orm";
import { supplierInvoices } from "@shared/schema";
import { PAYROLL_CYCLE_ANCHOR, getPayrollCycleStart, getPayrollCycleEnd, shiftDate, getApprovalDeadlineMonday, isCycleApprovalClosed } from "../shared/payrollCycle";
import { classifyWeekSeason, resolveWeekCaps, sumByCategory, findBreaches, type Season, type ResolvedWeekCaps } from "../shared/rosterCaps";
import { NSW_SCHOOL_HOLIDAYS } from "../shared/nswSchoolHolidays";
import { storeColorFor } from "../shared/storeColors";
import { extractPdfText, parseInvoiceWithAI, parseUploadedFile, parseInvoiceFromUnknownSender, triageEmail, summarizeTaskFromEmail, translateSummarizeEmail, classifyDocumentForAP } from "./invoiceParser";
import { parseApDocument, type ApParseResult, type ApStoreProfile } from "./apDocumentParser";
import { attachOriginalInvoicePdf, invoiceKey, looksLikeSalesReport, recoverRejectedOriginals } from "./originalInvoice";
import { keepStatement, backfillStatements } from "./statementStore";
import { getDocStatus, refreshDocStatus, startDocStatusRefresh } from "./docStatus";
import { sweepLineItems, startLineItemSweep } from "./lineItemStore";
import { reconcileStatements, fillMissingStatementDates } from "./statementRecon";
import { resolveStoreFromAliases } from "./storeAliases";
import { startAutoPaySweep } from "./autoPay";
import { syncProducts, startProductSync, listProducts, productHistory, createManualProduct, addManualPrice, updateProduct, listGroups, createGroup, moveToGroups, renameGroup, deleteGroup, suggestGroups, hiddenSuggestions, setSuggestionHidden, groupSiblings, setGroupPick } from "./productStore";
import { fetchLinkedPdfs, backfillLinkedPdfs } from "./linkedPdf";
import { gmailConfigured, gmailAuthUrl, gmailCallback, gmailDisconnect, gmailStatus, pollGmail, startGmailPoll, backfillGmail, claimMessageId } from "./gmailInbox";
import { registerRobotWatch, claimCheck, siteLocked, siteOfOrder, cartNotes, resumeLogin } from "./robotWatch";
import { robotSiteOf } from "@shared/orderRobot";
import { orderingSheet, recentInvoices, orderingPerms, pinItem, setPhoto, queueRobotOrder, previewOrderSms, sendOrderSms, claimRobotJob, robotResult, robotLogin, robotSetupLogin, resolveRobotOrder, supplierCancelled, invoiceOrderFlags, setDeliveryDay, setAutoPlace, setRobotStaff, setDeliveryRule, setAutoRule, setStanding, setStandingPaused, setStandingSkip, openBasket, setBasket, basketSent, canSendOrders, senderList, setSender, alertRobotOrders, setStock, setUsage, setCoverWeeks, setOrderDays, setOrderMethod, setOrderMin, setOrderIdent, retryOrder, orderReminder, ORDER_METHODS, setOrderEmail, matchCandidates, setOrderInvoice, buildOrderEmail, sendOrder, recentOrders, validEmail, orderMeets, OrderHeld, type OrderLineInput } from "./orderingStore";
import type { Answer } from "@shared/orderLive";
import { sendPlainEmail } from "./mailer";
import { orderAutoTick, autoJustSent } from "./orderAuto";
import { inbox, markRead, subscribe, unsubscribe, testPush, storeRules, saveRule, testRule, whatsappLive, outboxWaiting, outboxPosted, sendDueTexts, deps as notifyDeps } from "./notify";
import { whatsappLink } from "@shared/orderText";
import {
  insertStoreSchema,
  insertCandidateSchema,
  insertEmployeeSchema,
  insertRosterPeriodSchema,
  insertShiftSchema,
  insertTimeLogSchema,
  insertTimesheetSchema,
  insertPayrollSchema,
  insertDailyClosingSchema,
  insertCashSalesDetailSchema,
  insertDailyCloseFormSchema,
  insertSupplierSchema,
  insertCashExpenseSchema,
  type InsertCashExpense,
  insertSupplierInvoiceSchema,
  insertSupplierPaymentSchema,
  insertFinancialTransactionSchema,
  insertAutomationRuleSchema,
} from "@shared/schema";

// ── Roster hour-cap utilities (module scope) ──────────────────────────────────
function hoursBetween(start: string, end: string): number {
  const [sh, sm] = (start || "0:0").split(":").map(Number);
  const [eh, em] = (end || "0:0").split(":").map(Number);
  const mins = (eh * 60 + em) - (sh * 60 + sm);
  if (mins <= 0) return 0;
  return Math.round((mins / 60) * 100) / 100;
}

// §7 Wave 1: clamp supplier-defined GST rate (defensive — server-side trust boundary).
function clampGstRate(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}
import multer from "multer";
import crypto from "crypto";
import { sendSms, smsConfigured, checkSmsKey, quietHours, CREW_SMS_NUMBER } from "./sms";
import { registerHiring, hireStore, formFilled, officeFor, rulesAgreed } from "./hiring";
import { rememberLogin, uploadGuard } from "./uploadGuard";
import path from "path";
import fs from "fs";
import bcrypt from "bcryptjs";
import { filterEmployeeUpdate, coworkerView } from "./employeeAccess";
import { forViewer, keptFrom, loadOwnerOnly, ownerOnlyNow, saveOwnerOnly } from "./fieldRules";
import { cleanFieldRules, withoutOwnerOnly } from "@shared/employeeFields";

// ── PIN rate limiting (in-memory) ─────────────────────────────────────────────
const pinAttempts = new Map<string, { count: number; lockedUntil: number | null }>();
const MAX_PIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes

function checkPinRateLimit(identifier: string): { allowed: boolean; minutesLeft?: number } {
  const now = Date.now();
  const record = pinAttempts.get(identifier);
  if (!record) return { allowed: true };
  if (record.lockedUntil && now < record.lockedUntil) {
    const minutesLeft = Math.ceil((record.lockedUntil - now) / 60000);
    return { allowed: false, minutesLeft };
  }
  if (record.lockedUntil && now >= record.lockedUntil) {
    pinAttempts.delete(identifier);
    return { allowed: true };
  }
  return { allowed: true };
}

function recordPinFailure(identifier: string): void {
  const now = Date.now();
  const record = pinAttempts.get(identifier) ?? { count: 0, lockedUntil: null };
  record.count += 1;
  if (record.count >= MAX_PIN_ATTEMPTS) {
    record.lockedUntil = now + LOCKOUT_DURATION_MS;
  }
  pinAttempts.set(identifier, record);
}

function clearPinAttempts(identifier: string): void {
  pinAttempts.delete(identifier);
}

// Helper: verify a PIN against stored value (supports plain-text migration → bcrypt)
async function verifyPin(inputPin: string, storedPin: string | null | undefined): Promise<boolean> {
  if (!storedPin) return false;
  if (storedPin.startsWith("$2")) {
    return bcrypt.compare(inputPin, storedPin);
  }
  return storedPin === inputPin;
}

// ── HTML → plain text (strips <style>/<script> blocks before tag removal) ────
function htmlToPlainText(html: string): string {
  return html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s{2,}/g, " ")
    .trim();
}

const uploadDir = path.join(process.cwd(), "uploads");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const multerStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    cb(null, uniqueSuffix + "-" + file.originalname);
  },
});

const allowedMimeTypes = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const upload = multer({
  storage: multerStorage,
  limits: { fileSize: 10 * 1024 * 1024, files: 4 }, // the joining form sends four: selfie, passport, signature, food handler certificate
  fileFilter: (_req, file, cb) => {
    if (allowedMimeTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Invalid file type. Only JPEG, PNG, WebP and PDF are allowed."));
    }
  },
});

// Captured once when the module is first loaded — used as the build/deploy
// "version" stamp surfaced in the admin sidebar. On Railway each deploy boots
// a fresh container so this naturally bumps per release; locally it bumps on
// every dev restart.
const BOOT_TIME = new Date().toISOString();

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {

  await loadOwnerOnly(); // the owner's "Only me" fields, before any answer can be sent

  // staff personal files are not open to whoever has the address: server/uploadGuard.ts decides, per file
  app.use(rememberLogin);
  app.use("/uploads", uploadGuard, (_req, res, next) => {
    if (!res.getHeader("Cache-Control")) res.setHeader("Cache-Control", "public, max-age=31536000"); // product photos, as before
    next();
  }, express.static(uploadDir));

  // Public — no auth gate. Returns ISO boot timestamp; the client formats
  // it in Sydney time for the sidebar build label.
  app.get("/api/build-info", (_req: Request, res: Response) => {
    res.json({ bootAt: BOOT_TIME });
  });

  // ─── Portal auth middleware ──────────────────────────────────────────
  // Bearer-token gate for /api/portal/* data routes. The token is created
  // on POST /api/portal/login-pin and stored in the portal_sessions table.
  // Self-only access for now: any employeeId in the request must match the
  // authenticated user. Manager/owner override comes in Phase 1 (team-week
  // endpoint).
  async function requirePortalAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
    const auth = req.header("authorization") ?? "";
    const m = auth.match(/^Bearer\s+(.+)$/i);
    if (!m) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    const session = await storage.getPortalSession(m[1].trim());
    if (!session) {
      res.status(401).json({ error: "Session expired or invalid — please log in again" });
      return;
    }
    const emp = await storage.getEmployee(session.employeeId);
    if (!emp) {
      res.status(401).json({ error: "Account not found" });
      return;
    }
    (req as any).portalUser = {
      id: emp.id,
      role: (emp.role ?? "").toUpperCase() || null,
      nickname: emp.nickname,
    };
    // Reject if request specifies a different employeeId than the caller's.
    const queriedId =
      (req.query.employeeId as string | undefined) ??
      (req.query.employee_id as string | undefined) ??
      (req.body && (req.body.employeeId || req.body.employee_id));
    if (queriedId && queriedId !== emp.id) {
      res.status(403).json({ error: "Cannot access another employee's data" });
      return;
    }
    next();
  }

  app.post("/api/upload", upload.single("file"), async (req: Request, res: Response) => {
    try {
      if (!req.file) return res.status(400).json({ error: "No file uploaded" });
      const protocol = req.protocol;
      const host = req.get("host");
      const url = `${protocol}://${host}/uploads/${req.file.filename}`;
      res.json({ url, filename: req.file.filename, originalName: req.file.originalname, size: req.file.size });
    } catch (error) {
      res.status(500).json({ error: "Upload failed" });
    }
  });

  // VEVO result document upload with text parsing
  app.post("/api/employees/:id/vevo-upload", upload.single("file"), async (req: Request, res: Response) => {
    try {
      if (!req.file) return res.status(400).json({ error: "No file uploaded" });
      const protocol = req.protocol;
      const host = req.get("host");
      const url = `${protocol}://${host}/uploads/${req.file.filename}`;

      // Attempt to extract VEVO data from the file text (works for text-based PDFs and HTML exports)
      let parsedData: Record<string, string | null> = {};
      try {
        let text = "";

        const ext = req.file.originalname.toLowerCase();
        if (ext.endsWith(".pdf")) {
          // Use pdftotext CLI for clean text extraction from PDF
          const { spawnSync } = await import("child_process");
          const result = spawnSync("pdftotext", [req.file.path, "-"], { encoding: "utf-8", timeout: 15000 });
          if (result.status === 0 && result.stdout) {
            text = result.stdout;
          } else {
            // Fallback: read raw bytes
            const raw = fs.readFileSync(req.file.path);
            text = raw.toString("utf-8");
          }
        } else {
          // Image or HTML: read raw
          const raw = fs.readFileSync(req.file.path);
          text = raw.toString("utf-8");
        }

        const parseDate = (raw: string | undefined | null): string | null => {
          if (!raw) return null;
          const s = raw.trim().replace(/\|/g, "").trim();
          if (!s || /^no\s+fixed\s+date$/i.test(s)) return null;
          const months: Record<string, string> = {
            january: "01", february: "02", march: "03", april: "04",
            may: "05", june: "06", july: "07", august: "08",
            september: "09", october: "10", november: "11", december: "12",
            jan: "01", feb: "02", mar: "03", apr: "04",
            jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
          };
          // "30 September 2026" or "30 Sep 2026"
          const wordy = s.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
          if (wordy) {
            const m = months[wordy[2].toLowerCase()];
            if (m) return `${wordy[3]}-${m}-${wordy[1].padStart(2, "0")}`;
          }
          // DD/MM/YYYY
          const slash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
          if (slash) return `${slash[3]}-${slash[2].padStart(2, "0")}-${slash[1].padStart(2, "0")}`;
          // YYYY-MM-DD already
          if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
          return null;
        };

        // Match a field: "Label\n\n\nValue" OR "Label: Value" OR "Label Value" formats
        const get = (pattern: RegExp): string | null => {
          const m = text.match(pattern);
          return m ? m[1]?.trim().replace(/\s+/g, " ") || null : null;
        };

        // Detect work entitlements from the full document (handles condition codes)
        const detectWorkEntitlements = (): string | null => {
          // Check Restricted FIRST — "cannot work more than 48 hours" is Restricted, not No Work Rights
          // Condition 8105 = Student visa work limitation (48 hrs/fortnight)
          // Condition 8104 = Working holiday (limited hours)
          if (/8105|8104|48\s+hours?\s+(a|per)\s+fortnight|work\s+limitation|limited\s+hours/i.test(text)) return "Restricted";
          // Absolute no-work restriction (no hours mentioned)
          if (/not\s+permitted\s+to\s+work|no\s+work\s+right|\bcannot\s+work\s+in\s+australia\b/i.test(text)) return "No Work Rights";
          if (/8101|8108|may\s+work|full\s+work|unlimited|no\s+restriction|unrestricted/i.test(text)) return "Full Work Rights";
          // Fallback: look at the "Work entitlements" section label value
          const inline = get(/[Ww]ork\s+[Ee]ntitlements?\s*:\s*([^\n\r|]+)/i)
            ?? get(/[Ww]ork\s+[Cc]onditions?\s*:\s*([^\n\r|]+)/i);
          if (inline) {
            const s = inline.toLowerCase();
            if (/cannot|no\s+work/.test(s)) return "No Work Rights";
            if (/40\s+hour|fortnight|limited|restricted/.test(s)) return "Restricted";
            if (/may\s+work|full|unlimited/.test(s)) return "Full Work Rights";
          }
          return null;
        };

        parsedData = {
          // VEVO PDF format: "Visa expiry date\n\n30 September 2026"
          visaExpiry: parseDate(
            get(/[Vv]isa\s+expiry\s+date\s*\n[\s\n]*([^\n]+)/i)
            ?? get(/[Ee]xpiry\s+[Dd]ate\s*[:\s]\s*([^\n\r|]+)/i)
            ?? get(/[Ee]xpires?\s*[:\s]\s*([^\n\r|]+)/i)
          ),
          // VEVO PDF format: "Visa class / subclass\n\nTU / 500" → extract "500"
          visaSubclass:
            get(/[Vv]isa\s+class\s*\/\s*subclass\s*\n[\s\n]*[A-Z]+\s*\/\s*(\d+)/i)
            ?? get(/[Vv]isa\s+[Ss]ubclass\s*\n[\s\n]*(\d+)/i)
            ?? get(/[Ss]ubclass\s*[:\s]\s*(\d+)/i)
            ?? get(/\/\s*(\d{3})\b/),
          workEntitlements: detectWorkEntitlements(),
          // VEVO PDF uses "Document number" for passport number
          passportNo:
            get(/[Dd]ocument\s+number\s*\n[\s\n]*([A-Z0-9]+)/i)
            ?? get(/[Pp]assport\s+[Nn]o\s*[:\s]\s*([A-Z0-9]+)/i)
            ?? get(/[Pp]assport\s+[Nn]umber\s*[:\s]\s*([A-Z0-9]+)/i),
          nationality:
            get(/[Nn]ationality\s*\n[\s\n]*([^\n]+)/i)
            ?? get(/[Nn]ationality\s*[:\s]\s*([^\n\r|]+)/i)
            ?? get(/[Cc]ountry\s+of\s+[Pp]assport\s*[:\s]\s*([^\n\r|]+)/i),
        };
      } catch {
        // Parsing failed — return empty parsedData, still save the file
      }

      res.json({ url, filename: req.file.filename, originalName: req.file.originalname, size: req.file.size, parsedData });
    } catch (error) {
      console.error("VEVO upload error:", error);
      res.status(500).json({ error: "Upload failed" });
    }
  });

  app.get("/api/stores", async (req: Request, res: Response) => {
    try {
      const stores = await storage.getStores();
      res.json(stores);
    } catch (error) {
      console.error("Error fetching stores:", error);
      res.status(500).json({ error: "Failed to fetch stores" });
    }
  });

  app.post("/api/stores", async (req: Request, res: Response) => {
    try {
      const parsed = insertStoreSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.message });
      }
      const store = await storage.createStore(parsed.data);
      res.status(201).json(store);
    } catch (error) {
      console.error("Error creating store:", error);
      res.status(500).json({ error: "Failed to create store" });
    }
  });

  app.put("/api/stores/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const store = await storage.updateStore(id, req.body);
      if (!store) {
        return res.status(404).json({ error: "Store not found" });
      }
      res.json(store);
    } catch (error) {
      console.error("Error updating store:", error);
      res.status(500).json({ error: "Failed to update store" });
    }
  });

  registerHiring(app); // /api/hiring/*: the candidates list with where each one is, hire + text, welcome text, delete (server/hiring.ts)

  app.get("/api/candidates", async (req: Request, res: Response) => {
    try {
      const candidates = await storage.getCandidates();
      res.json(candidates);
    } catch (error) {
      console.error("Error fetching candidates:", error);
      res.status(500).json({ error: "Failed to fetch candidates" });
    }
  });

  app.get("/api/candidates/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const candidate = await storage.getCandidate(id);
      if (!candidate) {
        return res.status(404).json({ error: "Candidate not found" });
      }
      res.json(candidate);
    } catch (error) {
      console.error("Error fetching candidate:", error);
      res.status(500).json({ error: "Failed to fetch candidate" });
    }
  });

  app.post("/api/candidates", async (req: Request, res: Response) => {
    try {
      const parsed = insertCandidateSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.message });
      }
      const candidate = await storage.createCandidate(parsed.data);
      res.status(201).json(candidate);
    } catch (error) {
      console.error("Error creating candidate:", error);
      res.status(500).json({ error: "Failed to create candidate" });
    }
  });

  app.put("/api/candidates/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const candidate = await storage.updateCandidate(id, req.body);
      if (!candidate) {
        return res.status(404).json({ error: "Candidate not found" });
      }
      res.json(candidate);
    } catch (error) {
      console.error("Error updating candidate:", error);
      res.status(500).json({ error: "Failed to update candidate" });
    }
  });

  app.post("/api/candidates/:id/hire", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const candidate = await storage.getCandidate(id);
      if (!candidate) {
        return res.status(404).json({ error: "Candidate not found" });
      }

      await storage.updateCandidate(id, { hireDecision: "HIRE" });

      const token = generateSecureToken();
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 14);

      await storage.createOnboardingToken({
        candidateId: id,
        token,
        expiresAt,
        employeeId: null,
        usedAt: null,
      });

      const onboardingUrl = `/m/onboarding/${token}`;
      res.json({ onboardingUrl, token });
    } catch (error) {
      console.error("Error hiring candidate:", error);
      res.status(500).json({ error: "Failed to process hire" });
    }
  });

  // Send the onboarding-form link to the candidate's phone via GuniSMS.
  // Reuses an active token if one exists; mints a new one otherwise.
  app.post("/api/candidates/:id/send-form-sms", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const candidate = await storage.getCandidate(id);
      if (!candidate) return res.status(404).json({ error: "Candidate not found" });
      if (!candidate.phone) {
        return res.status(400).json({ error: "Candidate has no phone number on file" });
      }

      let active = await storage.getActiveOnboardingTokenForCandidate(id);
      if (!active) {
        // No live token yet — mint one now (and mark the candidate HIRE for consistency).
        if (candidate.hireDecision !== "HIRE") {
          await storage.updateCandidate(id, { hireDecision: "HIRE" });
        }
        const tokenStr = generateSecureToken();
        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + 14);
        active = await storage.createOnboardingToken({
          candidateId: id,
          token: tokenStr,
          expiresAt,
          employeeId: null,
          usedAt: null,
        });
      }

      const origin = `${req.protocol}://${req.get("host")}`;
      const url = `${origin}/m/onboarding/${active.token}`;

      const body = `Hi ${candidate.name}, welcome aboard! Complete your onboarding here: ${url} (expires in 14 days).`;
      const smsResult = await sendSms(candidate.phone, body, "onboarding", null);

      res.json({
        ok: smsResult.ok,
        url,
        token: active.token,
        ...(smsResult.ok ? { smsId: smsResult.id } : { error: smsResult.error }),
      });
    } catch (error) {
      console.error("Error sending onboarding SMS:", error);
      res.status(500).json({ error: "Failed to send onboarding SMS" });
    }
  });

  app.get("/api/onboarding/:token", async (req: Request, res: Response) => {
    try {
      const { token } = req.params;
      const onboardingToken = await storage.getOnboardingToken(token);

      if (!onboardingToken) {
        return res.status(404).json({ error: "Invalid token" });
      }

      if (onboardingToken.usedAt) {
        return res.status(400).json({ error: "Token already used" });
      }

      if (new Date(onboardingToken.expiresAt) < new Date()) {
        return res.status(400).json({ error: "Token expired" });
      }

      const candidate = await storage.getCandidate(onboardingToken.candidateId);
      if (!candidate) {
        return res.status(404).json({ error: "Candidate not found" });
      }

      const stores = await storage.getStores();
      // Only what the interview and the joining form share travels to the form. What was noted at the interview for
      // the owner (experience, availability, pay talked about, memo) is never sent to the new starter's phone.
      const { name, phone, dob, birthYear, gender, nationality, visaType, visaExpiry, visaExpiryMonth } = candidate;
      res.json({ candidate: { name, phone, dob, birthYear, gender, nationality, visaType, visaExpiry, visaExpiryMonth }, stores, store: await hireStore(candidate.id), office: await officeFor(req, candidate),
        // what the owner marked "Required": sent with the form itself, because a new starter has no sign-in to ask the settings with
        requiredFields: await storage.getEmployeeFieldRequirements() });
    } catch (error) {
      console.error("Error fetching onboarding data:", error);
      res.status(500).json({ error: "Failed to fetch onboarding data" });
    }
  });

  const onboardingUpload = upload.fields([
    { name: "selfie", maxCount: 1 },
    { name: "passport", maxCount: 1 },
    { name: "signature", maxCount: 1 },
    { name: "fhc", maxCount: 1 },
  ]);

  app.post("/api/onboarding/:token", onboardingUpload, async (req: Request, res: Response) => {
    try {
      const { token } = req.params;
      const onboardingToken = await storage.getOnboardingToken(token);

      if (!onboardingToken) {
        return res.status(404).json({ error: "Invalid token" });
      }

      if (onboardingToken.usedAt) {
        return res.status(400).json({ error: "Token already used" });
      }

      if (new Date(onboardingToken.expiresAt) < new Date()) {
        return res.status(400).json({ error: "Token expired" });
      }

      // Owner, 2026-12-07: the photo, the passport and the signature are always needed, and so is agreeing to the house
      // rules — whatever the admin's required-field setting says. Checked here, not only on the form.
      const files = (req.files ?? {}) as { [fieldname: string]: Express.Multer.File[] };
      if (!files.selfie?.[0] || !files.passport?.[0] || !files.signature?.[0]) return res.status(400).json({ error: "Your photo, your passport and your signature are all needed" });
      if (req.body.rulesAgreed !== "true") return res.status(400).json({ error: "Please read and agree to the house rules" });
      // the staff record shows a document by its address, so each upload is saved there too (the file itself is in uploads/, kept across deploys)
      const urlOf = (f?: Express.Multer.File) => (f ? `/uploads/${f.filename}` : null);

      const employeeData = {
        firstName: req.body.firstName,
        lastName: req.body.lastName,
        nickname: req.body.nickname || null,
        email: req.body.email || null,
        phone: req.body.phone || null,
        streetAddress: req.body.streetAddress || null,
        streetAddress2: req.body.streetAddress2 || null,
        suburb: req.body.suburb || null,
        state: req.body.state || null,
        postCode: req.body.postCode || null,
        dob: req.body.dob || null,
        gender: req.body.gender || null,
        maritalStatus: req.body.maritalStatus || null,
        visaType: req.body.visaType || null,
        visaExpiry: req.body.visaExpiry || null,
        lineId: req.body.lineId || null,
        typeOfContact: req.body.typeOfContact || null,
        rate: req.body.rate || null,
        contractPosition: req.body.contractPosition || null,
        fhc: urlOf(files.fhc?.[0]), // the food handler certificate: a file, shown as the staff record's FHC document
        selfieUrl: urlOf(files.selfie[0]),
        passportUrl: urlOf(files.passport[0]),
        nationality: req.body.nationality || null,
        passportNo: req.body.passportNo || null,
        salaryType: req.body.salaryType || null,
        annualLeave: req.body.annualLeave || null,
        storeId: req.body.storeId || null,
        fixedAmount: req.body.fixedAmount || null,
        tfn: req.body.tfn || null,
        accountName: req.body.accountName || null, // was posted by the form and never saved
        bsb: req.body.bsb || null,
        accountNo: req.body.accountNo || null,
        superCompany: req.body.superCompany || null,
        superMembershipNo: req.body.superMembershipNo || null,
        candidateId: onboardingToken.candidateId,
        status: "ACTIVE",
      };

      const employee = await storage.createEmployee(employeeData);
      await rulesAgreed(employee.id);

      if (files?.selfie?.[0]) {
        await storage.createEmployeeDocument({
          employeeId: employee.id,
          docType: "SELFIE",
          filePath: files.selfie[0].path,
        });
      }

      if (files?.passport?.[0]) {
        await storage.createEmployeeDocument({
          employeeId: employee.id,
          docType: "PASSPORT_COVER",
          filePath: files.passport[0].path,
        });
      }

      if (files?.signature?.[0]) {
        await storage.createEmployeeDocument({
          employeeId: employee.id,
          docType: "SIGNATURE",
          filePath: files.signature[0].path,
        });
      }

      await storage.markOnboardingTokenUsed(token, employee.id);
      // tell the owner (and whoever the store's rule names); the store is the one they were hired for, else the one they chose
      const told = (await hireStore(onboardingToken.candidateId))?.id ?? employee.storeId;
      if (told) void formFilled(told, onboardingToken.candidateId);

      res.status(201).json(employee);
    } catch (error) {
      console.error("Error completing onboarding:", error);
      res.status(500).json({ error: "Failed to complete onboarding" });
    }
  });

  app.post("/api/direct-register", onboardingUpload, async (req: Request, res: Response) => {
    try {
      const employeeData = {
        firstName: req.body.firstName,
        lastName: req.body.lastName,
        nickname: req.body.nickname || null,
        email: req.body.email || null,
        phone: req.body.phone || null,
        streetAddress: req.body.streetAddress || null,
        streetAddress2: req.body.streetAddress2 || null,
        suburb: req.body.suburb || null,
        state: req.body.state || null,
        postCode: req.body.postCode || null,
        dob: req.body.dob || null,
        gender: req.body.gender || null,
        maritalStatus: req.body.maritalStatus || null,
        visaType: req.body.visaType || null,
        visaExpiry: req.body.visaExpiry || null,
        lineId: req.body.lineId || null,
        typeOfContact: req.body.typeOfContact || null,
        rate: req.body.rate || null,
        contractPosition: req.body.contractPosition || null,
        fhc: req.body.fhc || null,
        salaryType: req.body.salaryType || null,
        annualLeave: req.body.annualLeave || null,
        storeId: req.body.storeId || null,
        fixedAmount: req.body.fixedAmount || null,
        tfn: req.body.tfn || null,
        bsb: req.body.bsb || null,
        accountNo: req.body.accountNo || null,
        superCompany: req.body.superCompany || null,
        superMembershipNo: req.body.superMembershipNo || null,
        status: "ACTIVE",
      };

      if (!employeeData.firstName || !employeeData.lastName) {
        return res.status(400).json({ error: "First name and last name are required" });
      }

      const employee = await storage.createEmployee(employeeData);

      const files = req.files as { [fieldname: string]: Express.Multer.File[] };

      if (files?.selfie?.[0]) {
        await storage.createEmployeeDocument({
          employeeId: employee.id,
          docType: "SELFIE",
          filePath: files.selfie[0].path,
        });
      }

      if (files?.passport?.[0]) {
        await storage.createEmployeeDocument({
          employeeId: employee.id,
          docType: "PASSPORT_COVER",
          filePath: files.passport[0].path,
        });
      }

      if (files?.signature?.[0]) {
        await storage.createEmployeeDocument({
          employeeId: employee.id,
          docType: "SIGNATURE",
          filePath: files.signature[0].path,
        });
      }

      res.status(201).json({ success: true, id: employee.id, name: `${employee.firstName} ${employee.lastName}` });
    } catch (error) {
      console.error("Error completing direct registration:", error);
      res.status(500).json({ error: "Failed to complete registration" });
    }
  });

  app.post("/api/mobile/auth", async (req: Request, res: Response) => {
    try {
      const { pin } = req.body;
      if (!pin || typeof pin !== "string" || !/^\d{4}$/.test(pin)) {
        return res.status(400).json({ error: "Valid 4-digit PIN required" });
      }
      // Rate limit by PIN
      const mobileLimit = checkPinRateLimit(`mobile:${pin}`);
      if (!mobileLimit.allowed) {
        return res.status(429).json({ error: `Too many failed attempts. Try again in ${mobileLimit.minutesLeft} minutes.` });
      }

      const employees = await storage.getEmployees({ status: "ACTIVE" });
      let match: (typeof employees)[0] | undefined;
      for (const e of employees) {
        if (await verifyPin(pin, e.pin)) { match = e; break; }
      }
      if (!match) {
        recordPinFailure(`mobile:${pin}`);
        return res.status(401).json({ error: "PIN not recognised" });
      }
      // Auto-upgrade plain-text PIN to bcrypt on successful login
      if (match.pin && !match.pin.startsWith("$2")) {
        const hashed = await bcrypt.hash(pin, 10);
        await storage.updateEmployee(match.id, { pin: hashed });
      }
      clearPinAttempts(`mobile:${pin}`);
      const assignments = await storage.getEmployeeStoreAssignments({ employeeId: match.id });
      const storeIds = assignments.map((a: any) => a.storeId);
      res.json({
        id: match.id,
        name: match.nickname || `${match.firstName} ${match.lastName}`,
        role: match.role ?? "EMPLOYEE",
        storeId: match.storeId ?? null,
        storeIds,
      });
    } catch (error) {
      console.error("Error in mobile auth:", error);
      res.status(500).json({ error: "Authentication failed" });
    }
  });

  // Phase B: never expose password_hash through any /api/employees* response.
  // (bcrypt is one-way but we shouldn't leak it.) PIN is omitted for non-ADMIN
  // viewers EXCEPT when the user is fetching their own record — they already
  // know their PIN and the portal "Edit my profile" page reads its own row.
  // Bank/TFN scoping stays Phase B.1.
  function sanitizeEmployee(emp: any, viewerRole: string | undefined, viewerId?: string, viewerRoutes: string[] = []) {
    if (!emp) return emp;
    // The stored PIN is scrambled and is nobody's to read (owner, 2026-12-07: his PIN box showed it): only whether one is set.
    const { passwordHash, pin, ...rest } = emp;
    rest.pinSet = !!pin;
    const isSelf = viewerId && emp.id === viewerId;
    const isAdmin = (viewerRole ?? "").toUpperCase() === "ADMIN";
    if (!isAdmin && !isSelf) {
      // Without Employees-page access (portal, most STAFF) a coworker is just a name — never bank/TFN/visa/pay.
      if (!viewerRoutes.includes("/admin/employees")) return coworkerView(rest);
      return withoutOwnerOnly(rest, ownerOnlyNow()); // the owner's "Only me" fields are not sent to a manager at all
    }
    return rest;
  }
  // Wrapper for callers that have a Request handy (most common case).
  function sanitizeForReq(emp: any, req: Request) {
    return sanitizeEmployee(emp, req.user?.role, req.user?.id, req.user?.allowedRoutes);
  }

  app.get("/api/employees", async (req: Request, res: Response) => {
    try {
      const filters: { storeId?: string; status?: string; keyword?: string } = {};

      if (req.query.store_id && typeof req.query.store_id === "string") {
        filters.storeId = req.query.store_id;
      }
      if (req.query.status && typeof req.query.status === "string") {
        filters.status = req.query.status;
      }
      if (req.query.keyword && typeof req.query.keyword === "string") {
        filters.keyword = req.query.keyword;
      }

      const employees = await storage.getEmployees(filters);
      res.json(employees.map((e) => sanitizeForReq(e, req)));
    } catch (error) {
      console.error("Error fetching employees:", error);
      res.status(500).json({ error: "Failed to fetch employees" });
    }
  });

  app.get("/api/employees/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const employee = await storage.getEmployee(id);
      if (!employee) {
        return res.status(404).json({ error: "Employee not found" });
      }
      res.json(sanitizeForReq(employee, req));
    } catch (error) {
      console.error("Error fetching employee:", error);
      res.status(500).json({ error: "Failed to fetch employee" });
    }
  });

  // Returns the candidate record linked via employees.candidateId, so the
  // employee detail page can show the original interview answers.
  app.get("/api/employees/:id/interview", async (req: Request, res: Response) => {
    try {
      const candidate = keptFrom(req, "office") ? null : await storage.getCandidateByEmployeeId(req.params.id); // "Only me": as if there were none
      if (!candidate) return res.status(404).json({ error: "No interview on file" });
      res.json(candidate);
    } catch (error) {
      console.error("Error fetching interview:", error);
      res.status(500).json({ error: "Failed to fetch interview" });
    }
  });

  app.put("/api/employees/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const target = await storage.getEmployee(id);
      if (!target) {
        return res.status(404).json({ error: "Employee not found" });
      }
      const decision = filterEmployeeUpdate(req.user!, target, req.body);
      if (!decision.ok) return res.status(decision.status).json({ error: decision.error });
      // a manager's save neither changes nor blanks an "Only me" field: it is dropped from what is written
      const body: any = target.id === req.user!.id ? decision.body : forViewer(req, decision.body);
      // Email is the password-login ID and isn't unique in the DB: refuse a duplicate so nobody can shadow another login.
      if (body.email && body.email !== target.email) {
        const owner = await storage.findEmployeeByEmail(String(body.email));
        if (owner && owner.id !== id) return res.status(409).json({ error: "EMAIL_IN_USE", message: "Another employee already uses this email" });
      }
      // Hash PIN if a new plain-text value is being set by admin
      if (body.pin && !String(body.pin).startsWith("$2")) {
        body.pin = await bcrypt.hash(String(body.pin), 10);
      }
      const employee = await storage.updateEmployee(id, body);
      if (!employee) {
        return res.status(404).json({ error: "Employee not found" });
      }
      const assignments = await storage.getEmployeeStoreAssignments({ employeeId: id });
      if (assignments.length <= 1) {
        if (body.rate !== undefined) {
          for (const a of assignments) {
            await storage.updateStoreAssignmentFields(a.id, { rate: body.rate });
          }
        }
        if (body.fixedAmount !== undefined) {
          for (const a of assignments) {
            await storage.updateStoreAssignmentFields(a.id, { fixedAmount: body.fixedAmount });
          }
        }
      }
      res.json(sanitizeForReq(employee, req));
    } catch (error) {
      console.error("Error updating employee:", error);
      res.status(500).json({ error: "Failed to update employee" });
    }
  });

  // Phase B Step 9 (옵션 1): ADMIN sets/resets a manager/staff/employee password.
  // Used when onboarding new managers or resetting forgotten passwords.
  // Force-logs out all of that employee's active sessions as a side-effect of
  // setEmployeePassword (defense against stolen tokens or surprise re-issue).
  app.post("/api/admin/employees/:id/set-password", async (req: Request, res: Response) => {
    try {
      if ((req.user?.role ?? "").toUpperCase() !== "ADMIN") {
        return res.status(403).json({ error: "FORBIDDEN_ADMIN_ONLY", message: "Only ADMIN can set another user's password" });
      }
      const { id } = req.params;
      const password = (req.body?.password ?? "").toString();
      if (!password) {
        return res.status(400).json({ error: "INVALID_INPUT", message: "Password required" });
      }
      if (password.length < 8) {
        return res.status(400).json({ error: "WEAK_PASSWORD", message: "Password must be at least 8 characters" });
      }
      const target = await storage.getEmployee(id);
      if (!target) {
        return res.status(404).json({ error: "NOT_FOUND", message: "Employee not found" });
      }
      if (!target.email) {
        return res.status(400).json({
          error: "EMAIL_MISSING",
          message: "Employee has no email on file. Add an email first — that becomes their login ID.",
        });
      }
      await storage.setEmployeePassword(id, password);
      res.json({ ok: true, email: target.email });
    } catch (err: any) {
      const msg = err?.message ?? "Failed to set password";
      if (msg.includes("at least 8 characters")) {
        return res.status(400).json({ error: "WEAK_PASSWORD", message: msg });
      }
      console.error("[/api/admin/employees/:id/set-password] error:", err);
      res.status(500).json({ error: "INTERNAL", message: "Failed to set password" });
    }
  });

  app.get("/api/roster-periods", async (req: Request, res: Response) => {
    try {
      const filters: { storeId?: string } = {};
      if (req.query.store_id && typeof req.query.store_id === "string") {
        filters.storeId = req.query.store_id;
      }
      const periods = await storage.getRosterPeriods(filters);
      res.json(periods);
    } catch (error) {
      console.error("Error fetching roster periods:", error);
      res.status(500).json({ error: "Failed to fetch roster periods" });
    }
  });

  app.post("/api/roster-periods", async (req: Request, res: Response) => {
    try {
      const parsed = insertRosterPeriodSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.message });
      }
      const period = await storage.createRosterPeriod(parsed.data);
      res.status(201).json(period);
    } catch (error) {
      console.error("Error creating roster period:", error);
      res.status(500).json({ error: "Failed to create roster period" });
    }
  });

  app.put("/api/roster-periods/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const period = await storage.updateRosterPeriod(id, req.body);
      if (!period) {
        return res.status(404).json({ error: "Roster period not found" });
      }
      res.json(period);
    } catch (error) {
      console.error("Error updating roster period:", error);
      res.status(500).json({ error: "Failed to update roster period" });
    }
  });

  app.get("/api/shifts", async (req: Request, res: Response) => {
    try {
      const filters: { storeId?: string; periodId?: string; employeeId?: string; startDate?: string; endDate?: string } = {};
      if (req.query.store_id && typeof req.query.store_id === "string") {
        filters.storeId = req.query.store_id;
      }
      if (req.query.period_id && typeof req.query.period_id === "string") {
        filters.periodId = req.query.period_id;
      }
      if (req.query.employee_id && typeof req.query.employee_id === "string") {
        filters.employeeId = req.query.employee_id;
      }
      if (req.query.start_date && typeof req.query.start_date === "string") {
        filters.startDate = req.query.start_date;
      }
      if (req.query.end_date && typeof req.query.end_date === "string") {
        filters.endDate = req.query.end_date;
      }
      const shifts = await storage.getShifts(filters);
      res.json(shifts);
    } catch (error) {
      console.error("Error fetching shifts:", error);
      res.status(500).json({ error: "Failed to fetch shifts" });
    }
  });

  app.post("/api/shifts", async (req: Request, res: Response) => {
    try {
      const parsed = insertShiftSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.message });
      }
      const shift = await storage.createShift(parsed.data);
      res.status(201).json(shift);
    } catch (error) {
      console.error("Error creating shift:", error);
      res.status(500).json({ error: "Failed to create shift" });
    }
  });

  app.put("/api/shifts/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const shift = await storage.updateShift(id, req.body);
      if (!shift) {
        return res.status(404).json({ error: "Shift not found" });
      }
      res.json(shift);
    } catch (error) {
      console.error("Error updating shift:", error);
      res.status(500).json({ error: "Failed to update shift" });
    }
  });

  app.delete("/api/shifts/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const deleted = await storage.deleteShift(id);
      if (!deleted) {
        return res.status(404).json({ error: "Shift not found" });
      }
      res.status(204).send();
    } catch (error) {
      console.error("Error deleting shift:", error);
      res.status(500).json({ error: "Failed to delete shift" });
    }
  });

  // ===== ROSTER BUILDER ROUTES =====

  // ── Season-based roster hour caps ──────────────────────────────────────────
  // Single source of truth: used by the builder display AND publish validation.
  async function getWeekCaps(storeId: string, weekStart: string): Promise<{
    season: Season; caps: ResolvedWeekCaps; configMissing: boolean;
  }> {
    const [holidays, caps, publicHols] = await Promise.all([
      storage.getSchoolHolidays(),
      storage.getStoreHourCaps(storeId),
      storage.getPublicHolidays(),
    ]);
    const season = classifyWeekSeason(weekStart, holidays.map(h => ({ startDate: h.startDate, endDate: h.endDate })));
    const cfgRow = caps.find(c => c.season === season);
    const config = {
      weeklyTotalHours: cfgRow?.weeklyTotalHours ?? 0,
      saturdayHours: cfgRow?.saturdayHours ?? 0,
      sundayHours: cfgRow?.sundayHours ?? 0,
      publicHolidayHours: cfgRow?.publicHolidayHours ?? 0,
    };
    // PH dates within the Mon..Sun week, where this store is NOT closed.
    const weekEnd = shiftDate(weekStart, 6);
    const phDays = publicHols
      .filter(p => p.date >= weekStart && p.date <= weekEnd)
      .filter(p => {
        const closures = (p.storeClosures ?? {}) as Record<string, boolean>;
        return closures[storeId] !== true;
      })
      .map(p => p.date);
    return { season, caps: resolveWeekCaps(season, config, phDays), configMissing: !cfgRow };
  }

  app.get("/api/rosters/week-caps", async (req: Request, res: Response) => {
    try {
      const { storeId, weekStart } = req.query as Record<string, string>;
      if (!storeId || !weekStart) return res.status(400).json({ error: "storeId and weekStart are required" });
      const { season, caps, configMissing } = await getWeekCaps(storeId, weekStart);
      // Actual usage from the flat rosters table for this store+week.
      const rosters = await storage.getRosters({ storeId, startDate: weekStart, endDate: shiftDate(weekStart, 6) });
      const shifts = rosters.map(r => ({ date: r.date, hours: hoursBetween(r.startTime, r.endTime) }));
      const used = sumByCategory(shifts, caps.phDays);
      const breaches = findBreaches(caps, used);
      res.json({ season, caps, used, breaches, configMissing, weekStart });
    } catch (err) {
      console.error("Error computing week caps:", err);
      res.status(500).json({ error: "Failed to compute week caps" });
    }
  });

  // Get employees assigned to a store (for roster grid)
  app.get("/api/rosters/employees", async (req: Request, res: Response) => {
    try {
      const { store_id } = req.query as Record<string, string>;
      if (!store_id) return res.status(400).json({ error: "store_id is required" });
      const assignedEmps = await storage.getEmployeesByStoreAssignment(store_id, "ACTIVE");
      // Never the password or the PIN, and not the owner's "Only me" fields — except the pay, which the roster's cost is
      // worked out from on the screen (left as it is; reported to the owner as a place a manager still sees the rate).
      const hide = ownerOnlyNow().filter(n => n !== "rate" && n !== "fixedAmount");
      const owner = String(req.user?.role ?? "").toUpperCase() === "ADMIN";
      res.json(assignedEmps.map(({ employee: { passwordHash, pin, ...employee }, ...row }: any) => ({ ...row, employee: owner ? employee : withoutOwnerOnly(employee, hide) })));
    } catch (error) {
      console.error("Error fetching roster employees:", error);
      res.status(500).json({ error: "Failed to fetch roster employees" });
    }
  });

  app.get("/api/rosters", async (req: Request, res: Response) => {
    try {
      const { storeId, startDate, endDate, employeeId } = req.query as Record<string, string>;
      const items = await storage.getRosters({ storeId, startDate, endDate, employeeId });
      res.json(items);
    } catch (error) {
      console.error("Error fetching rosters:", error);
      res.status(500).json({ error: "Failed to fetch rosters" });
    }
  });

  // Copy previous week's roster into current week for a store
  app.post("/api/rosters/copy-week", async (req: Request, res: Response) => {
    try {
      const { storeId, fromStart, fromEnd, toStart, toEnd } = req.body;
      if (!storeId || !fromStart || !fromEnd || !toStart || !toEnd) {
        return res.status(400).json({ error: "storeId, fromStart, fromEnd, toStart, toEnd are required" });
      }
      const sourceRosters = await storage.getRosters({ storeId, startDate: fromStart, endDate: fromEnd });
      if (sourceRosters.length === 0) {
        return res.json({ copied: 0 });
      }
      const dayDiff = Math.round((new Date(toStart).getTime() - new Date(fromStart).getTime()) / (1000 * 60 * 60 * 24));
      const created = [];
      for (const r of sourceRosters) {
        const srcDate = new Date(r.date);
        srcDate.setDate(srcDate.getDate() + dayDiff);
        const newDate = srcDate.toISOString().split("T")[0];
        if (newDate >= toStart && newDate <= toEnd) {
          const roster = await storage.upsertRoster(r.storeId, r.employeeId, newDate, {
            startTime: r.startTime,
            endTime: r.endTime,
            notes: r.notes,
          });
          created.push(roster);
        }
      }
      res.json({ copied: created.length });
    } catch (error) {
      console.error("Error copying week:", error);
      res.status(500).json({ error: "Failed to copy week" });
    }
  });

  // Bulk-create/update roster entries (used by the Generate Shifts dialog)
  app.post("/api/rosters/bulk-create", async (req: Request, res: Response) => {
    try {
      const { entries, overwrite = true } = req.body as {
        entries: Array<{ storeId: string; employeeId: string; date: string; startTime: string; endTime: string }>;
        overwrite?: boolean;
      };
      if (!Array.isArray(entries) || entries.length === 0) {
        return res.status(400).json({ error: "entries array is required" });
      }
      const result = await storage.bulkUpsertRosters(entries, overwrite);
      res.json(result);
    } catch (error) {
      console.error("Error bulk-creating rosters:", error);
      res.status(500).json({ error: "Failed to bulk-create rosters" });
    }
  });

  // Upsert a single roster entry (with cross-store overlap check)
  app.post("/api/rosters", async (req: Request, res: Response) => {
    try {
      const { storeId, employeeId, date, startTime, endTime, notes } = req.body;
      if (!storeId || !employeeId || !date || !startTime || !endTime) {
        return res.status(400).json({ error: "storeId, employeeId, date, startTime, endTime are required" });
      }

      // Cross-store overlap check
      const existing = await storage.getRostersByEmployeeAndDateRange(employeeId, date, date);
      const toMins = (t: string) => {
        const [h, m] = t.split(":").map(Number);
        return h * 60 + m;
      };
      const newStart = toMins(startTime);
      const newEnd = toMins(endTime);
      for (const r of existing) {
        if (r.storeId !== storeId) {
          const exStart = toMins(r.startTime);
          const exEnd = toMins(r.endTime);
          if (newStart < exEnd && newEnd > exStart) {
            const store = await storage.getStore(r.storeId);
            return res.status(409).json({
              error: `Overlap Error: Employee is already scheduled at ${store?.name ?? r.storeId} from ${r.startTime} to ${r.endTime} on ${date}`,
            });
          }
        }
      }

      const roster = await storage.upsertRoster(storeId, employeeId, date, { startTime, endTime, notes: notes ?? null });
      const was = existing.find(r => r.storeId === storeId);
      tell.shiftChanged(storeId, employeeId, date, was ? { start: was.startTime, end: was.endTime } : null, { start: startTime, end: endTime }, req.user?.id);
      res.json(roster);
    } catch (error) {
      console.error("Error upserting roster:", error);
      res.status(500).json({ error: "Failed to save roster" });
    }
  });

  app.delete("/api/rosters/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const gone = await storage.getRoster(id);
      const deleted = await storage.deleteRoster(id);
      if (!deleted) return res.status(404).json({ error: "Roster not found" });
      if (gone) tell.shiftChanged(gone.storeId, gone.employeeId, gone.date, { start: gone.startTime, end: gone.endTime }, null, req.user?.id);
      res.status(204).send();
    } catch (error) {
      console.error("Error deleting roster:", error);
      res.status(500).json({ error: "Failed to delete roster" });
    }
  });

  // GET published status for a store+week
  app.get("/api/rosters/published", async (req: Request, res: Response) => {
    try {
      const { storeId, weekStart } = req.query as { storeId?: string; weekStart?: string };
      if (!storeId || !weekStart) return res.status(400).json({ error: "storeId and weekStart are required" });
      const published = await storage.isRosterWeekPublished(storeId, weekStart);
      res.json({ published });
    } catch (error) {
      console.error("Error checking roster publish status:", error);
      res.status(500).json({ error: "Failed to check publish status" });
    }
  });

  // Toggle publish/unpublish for a store+week
  app.post("/api/rosters/publish", async (req: Request, res: Response) => {
    try {
      const { storeId, weekStart } = req.body;
      if (!storeId || !weekStart) return res.status(400).json({ error: "storeId and weekStart are required" });
      // Enforce season hour caps before publishing (ADMIN bypasses — Director override).
      // Only enforce when: non-ADMIN, currently unpublished (this call publishes), and cap is configured.
      const isCurrentlyPublished = await storage.isRosterWeekPublished(storeId, weekStart);
      if ((req.user?.role ?? "").toUpperCase() !== "ADMIN" && !isCurrentlyPublished) {
        const { caps, configMissing } = await getWeekCaps(storeId, weekStart);
        if (!configMissing) {
          const rosters = await storage.getRosters({ storeId, startDate: weekStart, endDate: shiftDate(weekStart, 6) });
          const used = sumByCategory(
            rosters.map(r => ({ date: r.date, hours: hoursBetween(r.startTime, r.endTime) })),
            caps.phDays,
          );
          const breaches = findBreaches(caps, used);
          if (breaches.length > 0) {
            const catLabel: Record<string, string> = {
              WEEKLY: "Week total", SATURDAY: "Saturday", SUNDAY: "Sunday",
              PUBLIC_HOLIDAY: "Public holiday", WEEKDAY: "Weekday",
            };
            const detail = breaches.map(b => `${catLabel[b.category] ?? b.category} ${b.used}/${b.cap}h`).join(", ");
            return res.status(403).json({
              error: "CAP_EXCEEDED",
              message: `Can't publish — over hours cap: ${detail}. Reduce the hours or adjust the cap in Store Settings.`,
              breaches,
            });
          }
        }
      }
      const published = await storage.toggleRosterWeekPublished(storeId, weekStart);
      if (published) tell.rosterPublished(storeId, weekStart);
      res.json({ published });
    } catch (error) {
      console.error("Error toggling roster publish status:", error);
      res.status(500).json({ error: "Failed to toggle publish status" });
    }
  });
  // ===== END ROSTER BUILDER ROUTES =====

  app.post("/api/time-logs/clock-in", async (req: Request, res: Response) => {
    try {
      const { employee_id, store_id, shift_id } = req.body;
      
      if (!employee_id || !store_id) {
        return res.status(400).json({ error: "employee_id and store_id are required" });
      }

      const existingOpen = await storage.getOpenTimeLog(employee_id, store_id);
      if (existingOpen) {
        return res.status(400).json({ error: "Already clocked in" });
      }

      const log = await storage.createTimeLog({
        employeeId: employee_id,
        storeId: store_id,
        shiftId: shift_id || null,
        clockIn: new Date(),
        clockOut: null,
        source: "MANUAL",
        adjustmentReason: null,
      });
      res.status(201).json(log);
    } catch (error) {
      console.error("Error clocking in:", error);
      res.status(500).json({ error: "Failed to clock in" });
    }
  });

  app.post("/api/time-logs/clock-out", async (req: Request, res: Response) => {
    try {
      const { employee_id, store_id } = req.body;
      
      if (!employee_id || !store_id) {
        return res.status(400).json({ error: "employee_id and store_id are required" });
      }

      const openLog = await storage.getOpenTimeLog(employee_id, store_id);
      if (!openLog) {
        return res.status(400).json({ error: "No active clock-in found" });
      }

      const updated = await storage.updateTimeLog(openLog.id, { clockOut: new Date() });
      res.json(updated);
    } catch (error) {
      console.error("Error clocking out:", error);
      res.status(500).json({ error: "Failed to clock out" });
    }
  });

  app.get("/api/time-logs", async (req: Request, res: Response) => {
    try {
      const filters: { employeeId?: string; storeId?: string; startDate?: string; endDate?: string } = {};
      if (req.query.employee_id && typeof req.query.employee_id === "string") {
        filters.employeeId = req.query.employee_id;
      }
      if (req.query.store_id && typeof req.query.store_id === "string") {
        filters.storeId = req.query.store_id;
      }
      if (req.query.start_date && typeof req.query.start_date === "string") {
        filters.startDate = req.query.start_date;
      }
      if (req.query.end_date && typeof req.query.end_date === "string") {
        filters.endDate = req.query.end_date;
      }
      const logs = await storage.getTimeLogs(filters);
      res.json(logs);
    } catch (error) {
      console.error("Error fetching time logs:", error);
      res.status(500).json({ error: "Failed to fetch time logs" });
    }
  });

  app.put("/api/time-logs/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const log = await storage.updateTimeLog(id, req.body);
      if (!log) {
        return res.status(404).json({ error: "Time log not found" });
      }
      res.json(log);
    } catch (error) {
      console.error("Error updating time log:", error);
      res.status(500).json({ error: "Failed to update time log" });
    }
  });

  app.post("/api/timesheets/generate", async (req: Request, res: Response) => {
    try {
      const { period_start, period_end, store_id } = req.body;
      
      if (!period_start || !period_end) {
        return res.status(400).json({ error: "period_start and period_end are required" });
      }

      const logs = await storage.getTimeLogs({
        storeId: store_id,
        startDate: period_start,
        endDate: period_end,
      });

      const employeeHours: Map<string, { hours: number; storeId: string | null }> = new Map();

      for (const log of logs) {
        if (log.clockIn && log.clockOut) {
          const hours = (new Date(log.clockOut).getTime() - new Date(log.clockIn).getTime()) / (1000 * 60 * 60);
          const existing = employeeHours.get(log.employeeId);
          if (existing) {
            existing.hours += hours;
          } else {
            employeeHours.set(log.employeeId, { hours, storeId: log.storeId });
          }
        }
      }

      const timesheets = [];
      for (const [employeeId, data] of employeeHours) {
        const sheet = await storage.createTimesheet({
          employeeId,
          storeId: data.storeId,
          periodStart: period_start,
          periodEnd: period_end,
          totalHours: Math.round(data.hours * 100) / 100,
          status: "PENDING",
          managerId: null,
          approvedAt: null,
          notes: null,
        });
        timesheets.push(sheet);
      }

      res.status(201).json(timesheets);
    } catch (error) {
      console.error("Error generating timesheets:", error);
      res.status(500).json({ error: "Failed to generate timesheets" });
    }
  });

  app.get("/api/timesheets", async (req: Request, res: Response) => {
    try {
      const filters: { status?: string; storeId?: string; periodStart?: string; periodEnd?: string } = {};
      if (req.query.status && typeof req.query.status === "string") {
        filters.status = req.query.status;
      }
      if (req.query.store_id && typeof req.query.store_id === "string") {
        filters.storeId = req.query.store_id;
      }
      if (req.query.period_start && typeof req.query.period_start === "string") {
        filters.periodStart = req.query.period_start;
      }
      if (req.query.period_end && typeof req.query.period_end === "string") {
        filters.periodEnd = req.query.period_end;
      }
      const sheets = await storage.getTimesheets(filters);
      res.json(sheets);
    } catch (error) {
      console.error("Error fetching timesheets:", error);
      res.status(500).json({ error: "Failed to fetch timesheets" });
    }
  });

  app.get("/api/timesheets/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const sheet = await storage.getTimesheet(id);
      if (!sheet) {
        return res.status(404).json({ error: "Timesheet not found" });
      }
      res.json(sheet);
    } catch (error) {
      console.error("Error fetching timesheet:", error);
      res.status(500).json({ error: "Failed to fetch timesheet" });
    }
  });

  app.put("/api/timesheets/:id/approve", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { manager_id } = req.body;
      const sheet = await storage.updateTimesheet(id, {
        status: "APPROVED",
        managerId: manager_id || null,
        approvedAt: new Date(),
      });
      if (!sheet) {
        return res.status(404).json({ error: "Timesheet not found" });
      }
      res.json(sheet);
    } catch (error) {
      console.error("Error approving timesheet:", error);
      res.status(500).json({ error: "Failed to approve timesheet" });
    }
  });

  app.put("/api/timesheets/:id/reject", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { notes } = req.body;
      const sheet = await storage.updateTimesheet(id, {
        status: "REJECTED",
        notes: notes || null,
      });
      if (!sheet) {
        return res.status(404).json({ error: "Timesheet not found" });
      }
      res.json(sheet);
    } catch (error) {
      console.error("Error rejecting timesheet:", error);
      res.status(500).json({ error: "Failed to reject timesheet" });
    }
  });

  app.post("/api/payrolls/generate", async (req: Request, res: Response) => {
    try {
      const { period_start, period_end } = req.body;
      
      if (!period_start || !period_end) {
        return res.status(400).json({ error: "period_start and period_end are required" });
      }

      const timesheets = await storage.getTimesheets({
        status: "APPROVED",
        periodStart: period_start,
        periodEnd: period_end,
      });

      const payrolls = [];
      for (const sheet of timesheets) {
        const employee = await storage.getEmployee(sheet.employeeId);
        if (!employee) continue;

        const rate = parseFloat(employee.rate || "0");
        const fixedAmount = parseFloat(employee.fixedAmount || "0");
        const hours = sheet.totalHours;
        const calculatedAmount = hours * rate + fixedAmount;

        const payroll = await storage.createPayroll({
          employeeId: sheet.employeeId,
          periodStart: period_start,
          periodEnd: period_end,
          hours,
          rate,
          fixedAmount,
          calculatedAmount,
          adjustment: 0,
          adjustmentReason: null,
          totalWithAdjustment: calculatedAmount,
          cashAmount: 0,
          bankDepositAmount: calculatedAmount,
          taxAmount: 0,
          superAmount: 0,
          memo: null,
        });
        payrolls.push(payroll);
      }

      res.status(201).json(payrolls);
    } catch (error) {
      console.error("Error generating payrolls:", error);
      res.status(500).json({ error: "Failed to generate payrolls" });
    }
  });

  app.get("/api/payrolls", async (req: Request, res: Response) => {
    try {
      const filters: { employeeId?: string; periodStart?: string; periodEnd?: string } = {};
      if (req.query.employee_id && typeof req.query.employee_id === "string") {
        filters.employeeId = req.query.employee_id;
      }
      if (req.query.period_start && typeof req.query.period_start === "string") {
        filters.periodStart = req.query.period_start;
      }
      if (req.query.period_end && typeof req.query.period_end === "string") {
        filters.periodEnd = req.query.period_end;
      }
      const payrolls = await storage.getPayrolls(filters);
      res.json(payrolls);
    } catch (error) {
      console.error("Error fetching payrolls:", error);
      res.status(500).json({ error: "Failed to fetch payrolls" });
    }
  });

  app.get("/api/payrolls/latest-period", async (req: Request, res: Response) => {
    try {
      const { store_id } = req.query as Record<string, string>;
      if (!store_id) {
        return res.status(400).json({ error: "store_id is required" });
      }
      const assignedEmps = await storage.getEmployeesByStoreAssignment(store_id, "ACTIVE");
      if (assignedEmps.length === 0) {
        return res.json({ periodStart: null, periodEnd: null });
      }
      const empIds = new Set(assignedEmps.map(({ employee }) => employee.id));
      const allPayrolls = await storage.getPayrolls({});
      const storePayrolls = allPayrolls.filter(p => empIds.has(p.employeeId));
      if (storePayrolls.length === 0) {
        return res.json({ periodStart: null, periodEnd: null });
      }
      storePayrolls.sort((a, b) => (b.periodEnd > a.periodEnd ? 1 : -1));
      res.json({ periodStart: storePayrolls[0].periodStart, periodEnd: storePayrolls[0].periodEnd });
    } catch (error) {
      console.error("Error fetching latest period:", error);
      res.status(500).json({ error: "Failed to fetch latest period" });
    }
  });

  app.get("/api/payrolls/current", async (req: Request, res: Response) => {
    try {
      const { store_id, period_start, period_end } = req.query as Record<string, string>;
      if (!store_id || !period_start || !period_end) {
        return res.status(400).json({ error: "store_id, period_start, period_end are required" });
      }

      const assignedEmps = await storage.getEmployeesByStoreAssignment(store_id, "ACTIVE");
      const empMap = new Map<string, { employee: any; assignmentRate?: string; assignmentFixed?: string; assignmentIsFixedSalary?: boolean }>();
      for (const { employee, assignment } of assignedEmps) {
        empMap.set(employee.id, {
          employee,
          assignmentRate: assignment.rate || undefined,
          assignmentFixed: assignment.fixedAmount || undefined,
          assignmentIsFixedSalary: assignment.isFixedSalary ?? false,
        });
      }

      // Pull in any employee who has an APPROVED timesheet for this store in the period
      // even if they are not officially assigned here (cross-store coverage)
      const approvedTimesheets = await storage.getShiftTimesheets({ storeId: store_id, status: "APPROVED" });
      const periodTimesheets = approvedTimesheets.filter(
        (ts) => ts.date >= period_start && ts.date <= period_end
      );
      const coverEmployeeIds = new Set<string>();
      for (const ts of periodTimesheets) {
        if (!empMap.has(ts.employeeId)) {
          coverEmployeeIds.add(ts.employeeId);
        }
      }
      for (const coverId of coverEmployeeIds) {
        const emp = await storage.getEmployee(coverId);
        if (emp) {
          empMap.set(coverId, { employee: { ...emp, isCover: true } });
        }
      }

      const existingPayrolls = await storage.getPayrolls({ periodStart: period_start, periodEnd: period_end });
      const empPayrollMap = new Map<string, any>();
      for (const p of existingPayrolls) {
        if (p.storeId === store_id) {
          empPayrollMap.set(p.employeeId, p);
          if (!empMap.has(p.employeeId)) {
            const emp = await storage.getEmployee(p.employeeId);
            if (emp) {
              empMap.set(p.employeeId, { employee: emp });
            }
          }
        } else if (!p.storeId && empMap.has(p.employeeId) && !empPayrollMap.has(p.employeeId)) {
          empPayrollMap.set(p.employeeId, p);
        }
      }

      // Build a map of totalEmployeeFixed: the maximum fixedAmount found across ALL store
      // assignments for each employee. This is needed so secondary stores (where
      // assignmentFixed = 0) can still detect the employee as a fixed-salary worker.
      const allAssignments = await storage.getEmployeeStoreAssignments();
      const empTotalFixedMap = new Map<string, number>();
      for (const a of allAssignments) {
        if (!empMap.has(a.employeeId)) continue;
        const fixed = parseFloat(a.fixedAmount || "0");
        if (fixed > 0) {
          empTotalFixedMap.set(a.employeeId, Math.max(empTotalFixedMap.get(a.employeeId) ?? 0, fixed));
        }
      }
      // Also include the global employee.fixedAmount as a fallback
      for (const [empId, { employee }] of empMap) {
        const globalFixed = parseFloat(employee.fixedAmount || "0");
        if (globalFixed > 0) {
          empTotalFixedMap.set(empId, Math.max(empTotalFixedMap.get(empId) ?? 0, globalFixed));
        }
      }

      // Build a map of which store is the PRIMARY payer for each fixed-salary employee.
      // Pass 1: explicit — the assignment that has fixedAmount > 0 is primary.
      // Pass 2: fallback — if no assignment has fixedAmount set but the employee's
      //         global fixedAmount > 0, treat the FIRST assignment as primary.
      //         This handles legacy data where fixedAmount was only on the employee record.
      const empPrimaryStoreIdMap = new Map<string, string>();
      for (const a of allAssignments) {
        if (!empMap.has(a.employeeId)) continue;
        const fixed = parseFloat(a.fixedAmount || "0");
        if (fixed > 0 && !empPrimaryStoreIdMap.has(a.employeeId)) {
          empPrimaryStoreIdMap.set(a.employeeId, a.storeId);
        }
      }
      for (const [empId, { employee }] of empMap) {
        if (empPrimaryStoreIdMap.has(empId)) continue;
        const globalFixed = parseFloat(employee.fixedAmount || "0");
        if (globalFixed > 0) {
          // No per-assignment fixed set — fall back to first assignment for this employee
          const firstAssignment = allAssignments.find(a => a.employeeId === empId);
          if (firstAssignment) {
            empPrimaryStoreIdMap.set(empId, firstAssignment.storeId);
          }
        }
      }

      const rows = Array.from(empMap.values()).map(({ employee, assignmentRate, assignmentFixed }) => {
        const currentStoreFixed = parseFloat(String(assignmentFixed ?? "0") || "0");
        const currentStoreRate  = parseFloat(String(assignmentRate  ?? "0") || "0");
        const totalFixed = empTotalFixedMap.get(employee.id) ?? 0;
        // isPrimaryStore: true if THIS store's assignment has fixedAmount > 0,
        // OR as a fallback, if no assignment has fixedAmount but this store is the
        // designated primary (first assignment) for the employee.
        const isPrimaryStore = currentStoreFixed > 0
          || (totalFixed > 0 && currentStoreFixed === 0
              && empPrimaryStoreIdMap.get(employee.id) === store_id);
        return {
          employee: {
            ...employee,
            rate: assignmentRate || employee.rate,
            fixedAmount: assignmentFixed || employee.fixedAmount,
            // isPrimaryStore: true  = this store has fixedAmount on its assignment (primary payer)
            // isPrimaryStore: false = secondary store
            isPrimaryStore,
            // totalEmployeeFixed: max fixedAmount across all assignments (for intercompany calc)
            totalEmployeeFixed: totalFixed,
            // currentStoreRate: the assignment-specific rate for THIS store.
            // > 0 means "Dual Role" — paid directly hourly here, NOT intercompany.
            currentStoreRate,
          },
          payroll: empPayrollMap.get(employee.id) || null,
        };
      });
      res.json(rows);
    } catch (error) {
      console.error("Error fetching current payroll:", error);
      res.status(500).json({ error: "Failed to fetch current payroll data" });
    }
  });

  // Extra envelopes (bank-deposit etc) printed after the employee envelopes.
  app.get("/api/payrolls/extra-envelopes", async (_req: Request, res: Response) => {
    try {
      const r = ((await db.execute(sql`SELECT envelopes FROM extra_envelopes WHERE id = 1`)) as any).rows[0];
      res.json({ envelopes: r?.envelopes ?? [] });
    } catch (error) {
      console.error("Error fetching extra envelopes:", error);
      res.status(500).json({ error: "Failed to fetch extra envelopes" });
    }
  });

  // PUT { envelopes: [{ id, text, enabled }] } — replaces the list wholesale.
  app.put("/api/payrolls/extra-envelopes", async (req: Request, res: Response) => {
    try {
      const { envelopes } = req.body as { envelopes?: unknown };
      const valid = Array.isArray(envelopes) && envelopes.length <= 50 && envelopes.every((e: any) =>
        e && typeof e.id === "string" && typeof e.text === "string" && e.text.length <= 1000 && typeof e.enabled === "boolean");
      if (!valid) return res.status(400).json({ error: "envelopes must be [{ id, text, enabled }]" });
      const clean = (envelopes as any[]).map(({ id, text, enabled }) => ({ id, text, enabled }));
      await db.execute(sql`INSERT INTO extra_envelopes (id, envelopes, updated_at) VALUES (1, ${JSON.stringify(clean)}::jsonb, now())
        ON CONFLICT (id) DO UPDATE SET envelopes = EXCLUDED.envelopes, updated_at = now()`);
      res.json({ envelopes: clean });
    } catch (error) {
      console.error("Error saving extra envelopes:", error);
      res.status(500).json({ error: "Failed to save extra envelopes" });
    }
  });

  app.get("/api/payrolls/envelope-slips", async (req: Request, res: Response) => {
    try {
      const { period_start, period_end, store_id } = req.query as Record<string, string>;
      if (!period_start || !period_end) {
        return res.status(400).json({ error: "period_start and period_end are required" });
      }
      const allPayrolls = await storage.getPayrolls({ periodStart: period_start, periodEnd: period_end });
      const allStores = await storage.getStores();
      const storeMap = new Map(allStores.map(s => [s.id, s]));

      const byEmployee = new Map<string, { employee: any; entries: any[] }>();
      for (const p of allPayrolls) {
        if (store_id && p.storeId !== store_id) continue;
        if (!byEmployee.has(p.employeeId)) {
          const emp = await storage.getEmployee(p.employeeId);
          if (!emp) continue;
          byEmployee.set(p.employeeId, { employee: emp, entries: [] });
        }
        byEmployee.get(p.employeeId)!.entries.push({
          ...p,
          storeName: p.storeId ? storeMap.get(p.storeId)?.name || "Unknown" : "N/A",
        });
      }

      const slips = Array.from(byEmployee.values()).map(({ employee, entries }) => {
        const grandTotals = {
          hours: 0, grossAmount: 0, cashAmount: 0, taxAmount: 0,
          superAmount: 0, bankDepositAmount: 0, totalWithAdjustment: 0,
        };
        for (const e of entries) {
          grandTotals.hours += e.hours;
          grandTotals.grossAmount += e.grossAmount;
          grandTotals.cashAmount += e.cashAmount;
          grandTotals.taxAmount += e.taxAmount;
          grandTotals.superAmount += e.superAmount;
          grandTotals.bankDepositAmount += e.bankDepositAmount;
          grandTotals.totalWithAdjustment += e.totalWithAdjustment;
        }
        return {
          employee: {
            id: employee.id,
            name: `${employee.firstName} ${employee.lastName}`,
            nickname: employee.nickname,
            bsb: employee.bsb,
            accountNo: employee.accountNo,
            superCompany: employee.superCompany,
            superMembershipNo: employee.superMembershipNo,
          },
          entries,
          grandTotals,
          periodStart: period_start,
          periodEnd: period_end,
        };
      });

      slips.sort((a, b) => a.employee.name.localeCompare(b.employee.name));
      res.json(slips);
    } catch (error) {
      console.error("Error generating envelope slips:", error);
      res.status(500).json({ error: "Failed to generate envelope slips" });
    }
  });

  app.get("/api/payrolls/bank-deposits", async (req: Request, res: Response) => {
    try {
      const { period_start, period_end } = req.query as Record<string, string>;
      if (!period_start || !period_end) {
        return res.status(400).json({ error: "period_start and period_end are required" });
      }
      const allPayrolls = await storage.getPayrolls({ periodStart: period_start, periodEnd: period_end });
      const allStores = await storage.getStores();
      const storeMap = new Map(allStores.map(s => [s.id, s]));

      const result: any[] = [];

      // List A: Direct employee bank deposits
      for (const p of allPayrolls) {
        if (!p.bankDepositAmount || p.bankDepositAmount <= 0) continue;
        const emp = await storage.getEmployee(p.employeeId);
        if (!emp) continue;
        result.push({
          payrollId: p.id,
          employeeName: emp.nickname || `${emp.firstName} ${emp.lastName}`,
          bsb: emp.bsb || "",
          accountNo: emp.accountNo || "",
          storeName: p.storeId ? (storeMap.get(p.storeId)?.name || "Unknown") : "N/A",
          storeId: p.storeId || null,
          bankDepositAmount: p.bankDepositAmount,
          isBankTransferDone: (p as any).isBankTransferDone ?? false,
          bankTransferDate: (p as any).bankTransferDate ?? null,
          isIntercompany: false,
          destinationStoreName: null,
        });
      }

      // List B: Intercompany settlements where fromStore has a payroll in this period
      const periodPayrollIds = new Set(allPayrolls.map(p => p.id));
      let allSettlements = await storage.getIntercompanySettlements();
      let periodSettlements = allSettlements.filter(
        s => periodPayrollIds.has(s.payrollId) && s.status !== "CANCELLED"
      );

      // ── Auto-generate settlements if they are missing for this period ─────
      // This handles payrolls that were saved before the settlement generation fix.
      const fixedPayrollsInPeriod = allPayrolls.filter(
        p => p.fixedAmount && parseFloat(String(p.fixedAmount)) > 0
      );
      if (periodSettlements.length === 0 && fixedPayrollsInPeriod.length > 0) {
        for (const savedPayroll of fixedPayrollsInPeriod) {
          const { employeeId, storeId: payingStoreId } = savedPayroll;
          const fixedAmt = parseFloat(String(savedPayroll.fixedAmount));

          const allSheets = await storage.getShiftTimesheets({
            employeeId,
            startDate: period_start,
            endDate: period_end,
            status: "APPROVED",
          });

          const hoursByStore: Record<string, number> = {};
          for (const sheet of allSheets) {
            const [sh, sm] = (sheet.actualStartTime || "0:0").split(":").map(Number);
            const [eh, em] = (sheet.actualEndTime || "0:0").split(":").map(Number);
            const diffMins = eh * 60 + em - (sh * 60 + sm);
            const hrs = (diffMins < 0 ? diffMins + 1440 : diffMins) / 60;
            hoursByStore[sheet.storeId] = Math.round(((hoursByStore[sheet.storeId] || 0) + hrs) * 100) / 100;
          }

          const totalHours = Object.values(hoursByStore).reduce((a, b) => a + b, 0);
          if (totalHours <= 0) continue;

          const allAssignments = await storage.getEmployeeStoreAssignments({ employeeId });
          const dualRoleStoreIds = new Set(
            allAssignments
              .filter((a) => {
                const aRate  = parseFloat(String(a.rate  ?? "0") || "0");
                const aFixed = parseFloat(String(a.fixedAmount ?? "0") || "0");
                return aRate > 0 && aFixed === 0 && a.storeId !== payingStoreId;
              })
              .map((a) => a.storeId)
          );

          for (const [storeId, hours] of Object.entries(hoursByStore)) {
            if (storeId === payingStoreId) continue;
            if (hours <= 0) continue;
            if (dualRoleStoreIds.has(storeId)) continue;
            const portion = hours / totalHours;
            const amountDue = Math.round(fixedAmt * portion * 100) / 100;
            await storage.createIntercompanySettlement({
              payrollId: savedPayroll.id,
              employeeId,
              fromStoreId: storeId,
              toStoreId: payingStoreId,
              totalAmountDue: amountDue,
              paidInCash: 0,
              paidInBank: 0,
              status: "PENDING",
            });
          }
        }
        // Reload after auto-generation
        allSettlements = await storage.getIntercompanySettlements();
        periodSettlements = allSettlements.filter(
          s => periodPayrollIds.has(s.payrollId) && s.status !== "CANCELLED"
        );
      }

      for (const s of periodSettlements) {
        if (s.totalAmountDue <= 0) continue;
        const emp = await storage.getEmployee(s.employeeId);
        const fromStore = storeMap.get(s.fromStoreId);
        const toStore = storeMap.get(s.toStoreId);
        result.push({
          payrollId: `ics_${s.id}`,
          employeeName: emp ? (emp.nickname || `${emp.firstName} ${emp.lastName}`) : "Unknown",
          bsb: "",
          accountNo: "",
          storeName: fromStore?.name ?? "Unknown",
          storeId: s.fromStoreId,
          bankDepositAmount: s.totalAmountDue,
          isBankTransferDone: s.status === "SETTLED",
          bankTransferDate: s.settledAt ? new Date(s.settledAt).toISOString().split("T")[0] : null,
          isIntercompany: true,
          destinationStoreName: toStore?.name ?? "Unknown",
        });
      }

      result.sort((a, b) => a.storeName.localeCompare(b.storeName) || a.employeeName.localeCompare(b.employeeName));
      res.json(result);
    } catch (error) {
      console.error("Error fetching bank deposits:", error);
      res.status(500).json({ error: "Failed to fetch bank deposits" });
    }
  });

  // Toggle intercompany settlement bank-transfer done status
  app.patch("/api/settlements/:id/bank-transfer-status", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { isBankTransferDone } = req.body as { isBankTransferDone: boolean };
      const allSettlements = await storage.getIntercompanySettlements();
      const settlement = allSettlements.find(s => s.id === id);
      if (!settlement) return res.status(404).json({ error: "Settlement not found" });
      const updated = await storage.updateIntercompanySettlement(id,
        isBankTransferDone
          ? { status: "SETTLED", settledAt: new Date(), paidInBank: settlement.totalAmountDue }
          : { status: "PENDING", settledAt: null, paidInBank: 0 }
      );
      if (!updated) return res.status(404).json({ error: "Settlement not found" });
      res.json(updated);
    } catch (err) {
      console.error("Error updating settlement bank-transfer status:", err);
      res.status(500).json({ error: "Failed to update settlement status" });
    }
  });

  app.post("/api/payrolls/import-archive", upload.single("file"), async (req: Request, res: Response) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: "No file uploaded" });
      }
      const content = fs.readFileSync(req.file.path, "utf-8");
      fs.unlinkSync(req.file.path);

      const lines = content.split("\n").filter(l => l.trim());
      if (lines.length < 2) {
        return res.status(400).json({ error: "File is empty or has no data rows" });
      }

      const allStores = await storage.getStores();
      const allEmployees = await storage.getEmployees({});

      const storeMap: Record<string, string> = {};
      const storeAliases: Record<string, string> = {
        "eatem sandwiches": "sandwich", "butcher shop": "meat",
        "head office": "ho", "sushime": "sushi", "cafe": "trading", "ck": "trading",
      };
      for (const s of allStores) {
        storeMap[s.name.toLowerCase()] = s.id;
        storeMap[s.code.toLowerCase()] = s.id;
      }
      const resolveStore = (val: string): string | undefined => {
        const lower = val.toLowerCase().trim();
        if (storeMap[lower]) return storeMap[lower];
        const alias = storeAliases[lower];
        if (alias && storeMap[alias]) return storeMap[alias];
        for (const s of allStores) {
          if (s.name.toLowerCase().includes(lower) || lower.includes(s.name.toLowerCase())) return s.id;
        }
        return undefined;
      };

      const empByNickname: Record<string, typeof allEmployees[0]> = {};
      const empByFullName: Record<string, typeof allEmployees[0]> = {};
      const empByFirstName: Record<string, typeof allEmployees[0]> = {};
      for (const emp of allEmployees) {
        if (emp.nickname) empByNickname[emp.nickname.toLowerCase()] = emp;
        empByFullName[`${emp.firstName} ${emp.lastName}`.toLowerCase()] = emp;
        empByFirstName[emp.firstName.toLowerCase()] = emp;
      }
      const resolveEmployee = (name: string): typeof allEmployees[0] | undefined => {
        const lower = name.toLowerCase().trim();
        return empByNickname[lower] || empByFullName[lower] || empByFirstName[lower];
      };

      const parseDDMMYYYY = (val: string): string => {
        const parts = val.trim().split("/");
        if (parts.length !== 3) return val;
        const [d, m, y] = parts;
        const year = y.length === 2 ? `20${y}` : y;
        return `${year}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
      };

      const parseNum = (val: string): number => {
        if (!val || val.trim() === "" || val.trim() === "-") return 0;
        const cleaned = val.replace(/[$,]/g, "").trim();
        if (cleaned === "" || /[\/a-zA-Z]/.test(cleaned)) return 0;
        const num = parseFloat(cleaned);
        return isNaN(num) ? 0 : num;
      };

      const existingPayrolls = await storage.getPayrolls({});
      const existingKey = new Set(
        existingPayrolls.map(p =>
          `${p.employeeId}|${p.storeId || ""}|${p.periodStart}|${p.periodEnd}|${p.hours}|${p.rate}|${p.grossAmount}|${p.cashAmount}`
        )
      );

      const results = { imported: 0, skipped: 0, errors: [] as string[] };

      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split("\t");
        if (cols.length < 19) { results.skipped++; continue; }

        const storeName = (cols[5] || "").trim();
        const employeeName = (cols[6] || "").trim();
        const dateFrom = (cols[3] || "").trim();
        const dateTo = (cols[4] || "").trim();

        if (!storeName || !employeeName || !dateFrom || !dateTo) {
          results.errors.push(`Row ${i + 1}: Missing required fields`);
          results.skipped++;
          continue;
        }

        const storeId = resolveStore(storeName);
        if (!storeId) {
          results.errors.push(`Row ${i + 1}: Store "${storeName}" not found`);
          results.skipped++;
          continue;
        }

        const employee = resolveEmployee(employeeName);
        if (!employee) {
          results.errors.push(`Row ${i + 1}: Employee "${employeeName}" not found`);
          results.skipped++;
          continue;
        }

        const periodStart = parseDDMMYYYY(dateFrom);
        const periodEnd = parseDDMMYYYY(dateTo);

        const hours = parseNum(cols[7]);
        const rate = parseNum(cols[8]);
        const fixedAmount = parseNum(cols[9]);
        const calculatedAmount = parseNum(cols[10]);
        const adjustment = parseNum(cols[11]);
        const adjustmentReason = (cols[12] || "").trim() || null;
        const totalWithAdjustment = parseNum(cols[13]);
        const cashAmount = parseNum(cols[14]);
        const grossAmount = parseNum(cols[15]);
        const taxAmount = parseNum(cols[16]);
        const bankDepositAmount = parseNum(cols[17]);
        const superAmount = parseNum(cols[18]);
        const memo = (cols[19] || "").trim() || null;

        const key = `${employee.id}|${storeId}|${periodStart}|${periodEnd}|${hours}|${rate}|${grossAmount}|${cashAmount}`;

        if (existingKey.has(key)) {
          results.skipped++;
          continue;
        }

        try {
          await storage.createPayroll({
            employeeId: employee.id,
            storeId,
            periodStart,
            periodEnd,
            hours, rate, fixedAmount, calculatedAmount, adjustment,
            adjustmentReason, totalWithAdjustment,
            cashAmount, grossAmount, taxAmount, bankDepositAmount, superAmount,
            memo,
          });
          existingKey.add(key);
          results.imported++;
        } catch (err: any) {
          results.errors.push(`Row ${i + 1}: ${err.message}`);
        }
      }

      res.json(results);
    } catch (error) {
      console.error("Error importing payroll archive:", error);
      res.status(500).json({ error: "Failed to import payroll archive" });
    }
  });

  app.patch("/api/payrolls/:id/bank-transfer-status", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { isBankTransferDone } = req.body;
      if (typeof isBankTransferDone !== "boolean") {
        return res.status(400).json({ error: "isBankTransferDone (boolean) is required" });
      }
      const bankTransferDate = isBankTransferDone
        ? (req.body.bankTransferDate || new Date().toISOString().slice(0, 10))
        : null;
      const updated = await storage.updatePayroll(id, { isBankTransferDone, bankTransferDate } as any);
      if (!updated) return res.status(404).json({ error: "Payroll not found" });
      res.json(updated);
    } catch (error) {
      console.error("Error updating bank transfer status:", error);
      res.status(500).json({ error: "Failed to update bank transfer status" });
    }
  });

  // §6.3.12 Post-payroll back-pay workflow — GET candidates.
  // MUST be registered before "/api/payrolls/:id" below, otherwise Express matches
  // :id="back-pay-candidates" and returns 404 (the route would never be reached).
  app.get("/api/payrolls/back-pay-candidates", async (req: Request, res: Response) => {
    try {
      const { store_id, for_period_start, for_period_end } = req.query as Record<string, string>;
      if (!store_id || !for_period_start || !for_period_end) {
        return res.status(400).json({ error: "store_id, for_period_start, for_period_end are required" });
      }
      const candidates = await storage.detectBackPayCandidates({
        storeId: store_id,
        forPeriodStart: for_period_start,
        forPeriodEnd: for_period_end,
      });
      res.json(candidates);
    } catch (error) {
      console.error("Error detecting back-pay candidates:", error);
      res.status(500).json({ error: "Failed to detect back-pay candidates" });
    }
  });

  app.get("/api/payrolls/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const payroll = await storage.getPayroll(id);
      if (!payroll) {
        return res.status(404).json({ error: "Payroll not found" });
      }
      res.json(payroll);
    } catch (error) {
      console.error("Error fetching payroll:", error);
      res.status(500).json({ error: "Failed to fetch payroll" });
    }
  });

  app.put("/api/payrolls/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const payroll = await storage.updatePayroll(id, req.body);
      if (!payroll) {
        return res.status(404).json({ error: "Payroll not found" });
      }
      res.json(payroll);
    } catch (error) {
      console.error("Error updating payroll:", error);
      res.status(500).json({ error: "Failed to update payroll" });
    }
  });

  // §6.3.12 Post-payroll back-pay workflow ─────────────────────────────────────
  // GET candidates route is registered ABOVE /api/payrolls/:id (it would otherwise be
  // shadowed by the :id route and 404). Apply/items routes below have extra path
  // segments, so they don't collide with /:id.

  // POST apply: add selected shifts to a payroll as back-pay (adjustment increment + tracking row).
  app.post("/api/payrolls/:id/back-pay-apply", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { shiftTimesheetIds } = req.body as { shiftTimesheetIds?: string[] };
      if (!Array.isArray(shiftTimesheetIds) || shiftTimesheetIds.length === 0) {
        return res.status(400).json({ error: "shiftTimesheetIds (non-empty array) is required" });
      }
      const result = await storage.applyBackPay({ payrollId: id, shiftTimesheetIds });
      const updatedPayroll = await storage.getPayroll(id);

      // Re-sync the CASH_WAGE ledger so the store's cash balance reflects the back-pay
      // cash immediately (mirrors the upsert in POST /api/payrolls/bulk). Back-pay is
      // disbursed as cash, so this period's total cash wages just went up.
      if (updatedPayroll?.storeId && updatedPayroll.periodStart && updatedPayroll.periodEnd) {
        const wStore = updatedPayroll.storeId;
        const wStart = updatedPayroll.periodStart;
        const wEnd = updatedPayroll.periodEnd;
        const refNote = `CASH_WAGE:${wStore}:${wStart}~${wEnd}`;
        const periodPayrolls = await storage.getPayrolls({ periodStart: wStart, periodEnd: wEnd });
        const totalCash = Math.round(
          periodPayrolls
            .filter((p) => p.storeId === wStore)
            .reduce((sum, p) => sum + (Number(p.cashAmount) || 0), 0) * 100
        ) / 100;
        const existingTx = await storage.getFinancialTransactionsByRef(refNote);
        if (existingTx.length > 1) {
          for (const tx of existingTx.slice(1)) await storage.deleteFinancialTransaction(tx.id);
        }
        if (totalCash > 0) {
          await storage.upsertFinancialTransactionByRef(refNote, {
            transactionType: "CASH_WAGE",
            fromStoreId: wStore,
            toStoreId: null,
            cashAmount: totalCash,
            bankAmount: 0,
            referenceNote: refNote,
            executedBy: null,
            isBankSettled: false,
          });
        } else if (existingTx.length > 0) {
          await storage.deleteFinancialTransaction(existingTx[0].id);
        }
      }

      res.json({ ...result, payroll: updatedPayroll });
    } catch (error) {
      console.error("Error applying back-pay:", error);
      res.status(500).json({ error: error instanceof Error ? error.message : "Failed to apply back-pay" });
    }
  });

  // GET back-pay items already applied to a specific payroll (for payslip rendering).
  app.get("/api/payrolls/:id/back-pay-items", async (req: Request, res: Response) => {
    try {
      const items = await storage.getBackPayItemsByPayroll(req.params.id);
      res.json(items);
    } catch (error) {
      console.error("Error fetching back-pay items:", error);
      res.status(500).json({ error: "Failed to fetch back-pay items" });
    }
  });

  app.post("/api/payrolls/bulk", async (req: Request, res: Response) => {
    try {
      const { rows } = req.body;
      if (!Array.isArray(rows)) {
        return res.status(400).json({ error: "rows array is required" });
      }

      // ── Intercompany guard: zero out direct-pay fields for true intercompany rows.
      // A row is TRUE intercompany only when ALL three conditions hold:
      //   1. The employee has a fixed salary at some other store (primaryStores.size > 0)
      //   2. The store being saved is NOT that primary store
      //   3. The employee has NO direct hourly rate at this store (not a Dual Role employee)
      // Dual Role employees (rate > 0 at this store) must be saved normally.
      const uniqueEmpIds = [...new Set(rows.map((r: any) => r.employeeId).filter(Boolean))];
      // Per employee: track primary stores (fixedAmount > 0) and direct-rate stores (rate > 0)
      const assignmentsByEmp = new Map<string, { primaryStores: Set<string>; directRateStores: Set<string> }>();
      for (const empId of uniqueEmpIds) {
        const assignments = await storage.getEmployeeStoreAssignments({ employeeId: empId });
        const primaryStores = new Set(
          assignments
            .filter(a => parseFloat(String(a.fixedAmount ?? "0") || "0") > 0)
            .map(a => a.storeId)
        );
        const directRateStores = new Set(
          assignments
            .filter(a => parseFloat(String(a.rate ?? "0") || "0") > 0)
            .map(a => a.storeId)
        );
        assignmentsByEmp.set(empId, { primaryStores, directRateStores });
      }
      // Helper: returns true ONLY for true intercompany rows (not Dual Role)
      const isIntercompanyRow = (row: any): boolean => {
        const info = assignmentsByEmp.get(row.employeeId);
        if (!info || info.primaryStores.size === 0) return false; // no fixed salary → not intercompany
        if (info.primaryStores.has(row.storeId)) return false;    // this IS the primary store → not intercompany
        if (info.directRateStores.has(row.storeId)) return false; // Dual Role: has hourly rate here → save normally
        return true; // fixed salary elsewhere, no direct rate here → true intercompany
      };
      // Zero-out enforcer for intercompany rows
      const enforceIntercompanyZero = (row: any) => ({
        ...row,
        calculatedAmount: 0,
        grossAmount: 0,
        cashAmount: 0,
        bankDepositAmount: 0,
        taxAmount: 0,
        superAmount: 0,
        totalWithAdjustment: row.totalWithAdjustment, // keep the intercompany transfer amount
      });

      const results = [];
      for (const rawRow of rows) {
        const row = isIntercompanyRow(rawRow) ? enforceIntercompanyZero(rawRow) : rawRow;
        if (row.id) {
          const { id, ...updateData } = row;
          const updated = await storage.updatePayroll(id, updateData);
          if (updated) results.push(updated);
        } else {
          const parsed = insertPayrollSchema.safeParse(row);
          if (!parsed.success) {
            console.error("Payroll validation error:", parsed.error.message);
            continue;
          }
          const created = await storage.createPayroll(parsed.data);
          results.push(created);
        }
      }

      if (rows.length > 0 && rows[0].storeId && rows[0].periodStart && rows[0].periodEnd) {
        const storeId = rows[0].storeId;
        const periodStart = rows[0].periodStart;
        const periodEnd = rows[0].periodEnd;
        const refNote = `CASH_WAGE:${storeId}:${periodStart}~${periodEnd}`;

        const totalCash = Math.round(
          results.reduce((sum: number, r: any) => sum + (parseFloat(r.cashAmount) || 0), 0) * 100
        ) / 100;

        // Clean up any duplicate orphaned transactions (safety measure)
        const existingTx = await storage.getFinancialTransactionsByRef(refNote);
        if (existingTx.length > 1) {
          for (const tx of existingTx.slice(1)) {
            await storage.deleteFinancialTransaction(tx.id);
          }
        }

        if (totalCash > 0) {
          // UPSERT: update existing or create new — never double-count
          await storage.upsertFinancialTransactionByRef(refNote, {
            transactionType: "CASH_WAGE",
            fromStoreId: storeId,
            toStoreId: null,
            cashAmount: totalCash,
            bankAmount: 0,
            referenceNote: refNote,
            executedBy: null,
            isBankSettled: false,
          });
        } else if (existingTx.length > 0) {
          // Cash total became 0 — remove the ledger entry entirely
          await storage.deleteFinancialTransaction(existingTx[0].id);
        }
      }

      // ── Intercompany Settlement Generation ───────────────────────────────
      // For any payroll row that has a fixedAmount > 0, check if this employee
      // also logged hours at OTHER stores in this period. If so, create/update
      // settlements so the secondary store reimburses the primary (paying) store.
      const primaryStoreId = rows.length > 0 ? rows[0].storeId : null;
      const periodStart = rows.length > 0 ? rows[0].periodStart : null;
      const periodEnd = rows.length > 0 ? rows[0].periodEnd : null;

      if (primaryStoreId && periodStart && periodEnd) {
        for (const savedPayroll of results) {
          if (!savedPayroll.fixedAmount || parseFloat(String(savedPayroll.fixedAmount)) <= 0) continue;

          const employeeId = savedPayroll.employeeId;
          const payingStoreId = savedPayroll.storeId;
          const fixedAmt = parseFloat(String(savedPayroll.fixedAmount));

          // Get ALL approved shiftTimesheets for this employee in this period (across all stores)
          const allSheets = await storage.getShiftTimesheets({
            employeeId,
            startDate: periodStart,
            endDate: periodEnd,
            status: "APPROVED",
          });

          // Group hours by storeId — compute from actualStartTime/actualEndTime
          // (ShiftTimesheet schema has no pre-computed totalHours field)
          const hoursByStore: Record<string, number> = {};
          for (const sheet of allSheets) {
            const [sh, sm] = (sheet.actualStartTime || "0:0").split(":").map(Number);
            const [eh, em] = (sheet.actualEndTime || "0:0").split(":").map(Number);
            const diffMins = eh * 60 + em - (sh * 60 + sm);
            const hrs = (diffMins < 0 ? diffMins + 1440 : diffMins) / 60;
            hoursByStore[sheet.storeId] = Math.round(((hoursByStore[sheet.storeId] || 0) + hrs) * 100) / 100;
          }

          const totalHours = Object.values(hoursByStore).reduce((a, b) => a + b, 0);
          if (totalHours <= 0) continue;

          // Remove existing settlements for this payroll (regenerate fresh)
          const existing = await storage.getIntercompanySettlements({ payrollId: savedPayroll.id });
          for (const old of existing) {
            await storage.updateIntercompanySettlement(old.id, { status: "CANCELLED" });
          }

          // Load all store assignments for this employee once (for dual-role detection)
          const allAssignments = await storage.getEmployeeStoreAssignments({ employeeId });
          // Build a set of storeIds where the employee has a direct hourly rate (Dual Role).
          // Dual Role = secondary store assignment that has rate > 0 but no fixedAmount.
          // These stores pay the employee directly; they do NOT owe an intercompany settlement.
          const dualRoleStoreIds = new Set(
            allAssignments
              .filter((a) => {
                const aRate  = parseFloat(String(a.rate  ?? "0") || "0");
                const aFixed = parseFloat(String(a.fixedAmount ?? "0") || "0");
                return aRate > 0 && aFixed === 0 && a.storeId !== payingStoreId;
              })
              .map((a) => a.storeId)
          );

          // Create a settlement for each OTHER store that benefited from the employee,
          // EXCEPT stores where the employee is paid directly by hourly rate (Dual Role).
          for (const [storeId, hours] of Object.entries(hoursByStore)) {
            if (storeId === payingStoreId) continue;
            if (hours <= 0) continue;
            // Dual Role override: this store pays the employee directly — no intercompany owed
            if (dualRoleStoreIds.has(storeId)) continue;
            const portion = hours / totalHours;
            const amountDue = Math.round(fixedAmt * portion * 100) / 100;
            await storage.createIntercompanySettlement({
              payrollId: savedPayroll.id,
              employeeId,
              fromStoreId: storeId,        // store that benefited (owes)
              toStoreId: payingStoreId,     // store that paid the salary
              totalAmountDue: amountDue,
              paidInCash: 0,
              paidInBank: 0,
              status: "PENDING",
            });
          }
        }
      }

      res.json(results);
    } catch (error) {
      console.error("Error bulk saving payrolls:", error);
      res.status(500).json({ error: "Failed to bulk save payrolls" });
    }
  });

  app.get("/api/employee-store-assignments", async (req: Request, res: Response) => {
    try {
      const { employee_id, store_id } = req.query as Record<string, string>;
      const filters: { employeeId?: string; storeId?: string } = {};
      if (employee_id) filters.employeeId = employee_id;
      if (store_id) filters.storeId = store_id;
      const assignments = await storage.getEmployeeStoreAssignments(filters);
      res.json(assignments.map(a => forViewer(req, a))); // the pay per store follows the "Only me" switch of Rate / Fixed amount
    } catch (error) {
      console.error("Error fetching store assignments:", error);
      res.status(500).json({ error: "Failed to fetch store assignments" });
    }
  });

  app.put("/api/employees/:id/store-assignments", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { storeIds } = req.body as { storeIds: string[] };
      if (!Array.isArray(storeIds)) {
        return res.status(400).json({ error: "storeIds must be an array" });
      }
      const employee = await storage.getEmployee(id);
      if (!employee) {
        return res.status(404).json({ error: "Employee not found" });
      }
      // a store that stays keeps its own pay: changing which stores someone works at used to wipe every per-store rate
      const before = await storage.getEmployeeStoreAssignments({ employeeId: id });
      await storage.deleteEmployeeStoreAssignments(id);
      const created = [];
      for (const storeId of storeIds) {
        const was = before.find(a => a.storeId === storeId);
        const assignment = await storage.createEmployeeStoreAssignment({
          employeeId: id,
          storeId,
          ...(was ? { rate: was.rate, fixedAmount: was.fixedAmount } : {}),
        });
        created.push(assignment);
      }
      res.json(created.map(a => forViewer(req, a)));
    } catch (error) {
      console.error("Error updating store assignments:", error);
      res.status(500).json({ error: "Failed to update store assignments" });
    }
  });

  app.patch("/api/employee-store-assignments/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { rate, fixedAmount } = req.body;
      let fields: { rate?: string; fixedAmount?: string } = {};
      if (rate !== undefined) fields.rate = rate;
      if (fixedAmount !== undefined) fields.fixedAmount = fixedAmount;
      fields = forViewer(req, fields); // "Only me" pay is not a manager's to change
      if (Object.keys(fields).length) await storage.updateStoreAssignmentFields(id, fields);
      res.json({ success: true });
    } catch (error) {
      console.error("Error updating store assignment:", error);
      res.status(500).json({ error: "Failed to update store assignment" });
    }
  });

  app.put("/api/stores/:id/payroll-note", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { globalPayrollNote } = req.body;
      const store = await storage.updateStore(id, { globalPayrollNote: globalPayrollNote ?? null });
      if (!store) {
        return res.status(404).json({ error: "Store not found" });
      }
      res.json(store);
    } catch (error) {
      console.error("Error updating payroll note:", error);
      res.status(500).json({ error: "Failed to update payroll note" });
    }
  });

  const csvUpload = multer({ storage: multer.memoryStorage() });
  app.post("/api/employees/import", csvUpload.single("file"), async (req: Request, res: Response) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: "No file uploaded" });
      }
      const content = req.file.buffer.toString("utf-8");
      const lines = content.split(/\r?\n/).filter(l => l.trim());
      if (lines.length < 2) {
        return res.status(400).json({ error: "File must have a header row and at least one data row" });
      }
      const delimiter = lines[0].includes("\t") ? "\t" : ",";
      const headers = lines[0].split(delimiter).map(h => h.trim().toLowerCase());

      const col = (name: string, ...aliases: string[]) => {
        const all = [name, ...aliases];
        return headers.findIndex(h => all.some(a => h === a || h.replace(/[\s_]/g, "") === a.replace(/[\s_]/g, "")));
      };

      const nickIdx = col("nick name", "nickname");
      const firstNameIdx = col("first name", "firstname");
      const lastNameIdx = col("last name", "lastname");
      const nameIdx = col("name", "employee", "employee name", "full name");
      const emailIdx = col("email");
      const phoneIdx = col("phone number", "phone");
      const streetIdx = col("street address");
      const street2Idx = col("street address line 2");
      const cityIdx = col("city", "suburb");
      const stateIdx = col("state");
      const zipIdx = col("zip code", "postcode", "post code");
      const dobIdx = col("dob", "date of birth");
      const genderIdx = col("gender");
      const visaIdx = col("visa");
      const maritalIdx = col("marital status");
      const lineIdx = col("line id", "lineid");
      const disableIdx = col("disable", "disabled");
      const typeIdx = col("type of contact", "typeofcontact");
      const rateIdx = col("rate", "hourly rate");
      const contractIdx = col("contractposition", "contract position");
      const fhcIdx = col("fhc");
      const selfieUrlIdx = col("selfie url", "selfieurl", "selfie", "profile photo", "profile image", "photo url", "photourl");
      const passportUrlIdx = col("passport url", "passporturl", "passport photo", "passport image", "passport");
      const visaExpIdx = col("visa expire date", "visaexpiredate", "visa expiry");
      const tfnIdx = col("tfn", "tax file number");
      const bsbIdx = col("bsb");
      const accountIdx = col("account no.", "account no", "accountno", "account number");
      const superCompIdx = col("superannuation company name", "super company", "supercompany");
      const superMemIdx = col("superannuation membership number", "super membership no", "supermembershipno");
      const salaryIdx = col("salary");
      const annualLeaveIdx = col("annual leave", "annualleave");
      const storeColIdx = col("store", "store_id", "storeid");
      const fixedSalaryIdx = col("fixed salary", "fixedsalary");
      const fixedAmtIdx = col("fixed amount", "fixedamount");
      const salDistIdx = col("salary distribute", "salarydistribute");

      const allStores = await storage.getStores();
      const allEmployees = await storage.getEmployees({});

      const storeNameMap: Record<string, string> = {};
      const storeAliases: Record<string, string> = {
        "eatem sandwiches": "sandwich",
        "butcher shop": "meat",
        "head office": "ho",
        "sushime": "sushi",
        "cafe": "trading",
        "ck": "trading",
      };
      for (const s of allStores) {
        storeNameMap[s.name.toLowerCase()] = s.id;
        storeNameMap[s.code.toLowerCase()] = s.id;
      }

      const resolveStore = (val: string): string | undefined => {
        if (!val) return undefined;
        const lower = val.toLowerCase().trim();
        if (storeNameMap[lower]) return storeNameMap[lower];
        const alias = storeAliases[lower];
        if (alias && storeNameMap[alias]) return storeNameMap[alias];
        for (const s of allStores) {
          if (s.name.toLowerCase().includes(lower) || lower.includes(s.name.toLowerCase())) return s.id;
        }
        return undefined;
      };

      const g = (cols: string[], idx: number) => (idx >= 0 ? (cols[idx] || "").trim() : "");

      const employeeMap = new Map<string, { employee: any; storeAssignments: { storeId: string; rate: string; fixedAmount: string; isFixedSalary: boolean; salaryDistribute: string }[] }>();

      let imported = 0;
      let skipped = 0;
      let assignmentsCreated = 0;
      const errors: string[] = [];

      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(delimiter).map(c => c.trim());
        let firstName = g(cols, firstNameIdx);
        let lastName = g(cols, lastNameIdx);
        if (!firstName && nameIdx >= 0 && g(cols, nameIdx)) {
          const parts = g(cols, nameIdx).split(/\s+/);
          firstName = parts[0] || "";
          lastName = parts.slice(1).join(" ") || "";
        }
        if (!firstName) {
          skipped++;
          continue;
        }

        const fullKey = `${firstName.toLowerCase()}|${lastName.toLowerCase()}`;
        const disabled = g(cols, disableIdx).toUpperCase() === "TRUE";
        const rate = g(cols, rateIdx);
        const fixedAmount = g(cols, fixedAmtIdx);
        const storeVal = g(cols, storeColIdx);
        const storeId = resolveStore(storeVal);
        const isFixedSalary = g(cols, fixedSalaryIdx).toUpperCase() === "TRUE";
        const salaryDistribute = g(cols, salDistIdx);

        if (!employeeMap.has(fullKey)) {
          employeeMap.set(fullKey, {
            employee: {
              nickname: g(cols, nickIdx) || undefined,
              firstName,
              lastName: lastName || "",
              email: g(cols, emailIdx) || undefined,
              phone: g(cols, phoneIdx) || undefined,
              streetAddress: g(cols, streetIdx) || undefined,
              streetAddress2: g(cols, street2Idx) || undefined,
              suburb: g(cols, cityIdx) || undefined,
              state: g(cols, stateIdx) || undefined,
              postCode: g(cols, zipIdx) || undefined,
              dob: g(cols, dobIdx) || undefined,
              gender: g(cols, genderIdx) || undefined,
              maritalStatus: g(cols, maritalIdx) || undefined,
              visaType: g(cols, visaIdx) || undefined,
              visaExpiry: g(cols, visaExpIdx) || undefined,
              lineId: g(cols, lineIdx) || undefined,
              typeOfContact: g(cols, typeIdx) || undefined,
              rate: rate || undefined,
              contractPosition: g(cols, contractIdx) || undefined,
              fhc: g(cols, fhcIdx) || undefined,
              selfieUrl: g(cols, selfieUrlIdx) || undefined,
              passportUrl: g(cols, passportUrlIdx) || undefined,
              salaryType: g(cols, salaryIdx) || undefined,
              annualLeave: g(cols, annualLeaveIdx) || undefined,
              fixedAmount: fixedAmount || undefined,
              tfn: g(cols, tfnIdx) || undefined,
              bsb: g(cols, bsbIdx) || undefined,
              accountNo: g(cols, accountIdx) || undefined,
              superCompany: g(cols, superCompIdx) || undefined,
              superMembershipNo: g(cols, superMemIdx) || undefined,
              status: disabled ? "INACTIVE" : "ACTIVE",
            },
            storeAssignments: [],
          });
        }

        const entry = employeeMap.get(fullKey)!;
        if (!disabled) entry.employee.status = "ACTIVE";
        if (storeId) {
          const exists = entry.storeAssignments.some(a => a.storeId === storeId);
          if (!exists) {
            entry.storeAssignments.push({
              storeId,
              rate: rate || "",
              fixedAmount: fixedAmount || "",
              isFixedSalary,
              salaryDistribute,
            });
          }
        }
      }

      for (const [, { employee, storeAssignments }] of employeeMap) {
        const existing = allEmployees.find(
          e => e.firstName.toLowerCase() === employee.firstName.toLowerCase() &&
               e.lastName.toLowerCase() === (employee.lastName || "").toLowerCase()
        );

        let empId: string;

        if (existing) {
          const updateData: Record<string, any> = {};
          for (const [key, val] of Object.entries(employee)) {
            if (val !== undefined && val !== "" && key !== "status") {
              updateData[key] = val;
            }
          }
          if (employee.status === "ACTIVE") updateData.status = "ACTIVE";
          await storage.updateEmployee(existing.id, updateData);
          empId = existing.id;
        } else {
          const created = await storage.createEmployee(employee);
          empId = created.id;
        }

        if (storeAssignments.length > 0) {
          const existingAssignments = await storage.getEmployeeStoreAssignments({ employeeId: empId });
          for (const sa of storeAssignments) {
            const existingForStore = existingAssignments.find(a => a.storeId === sa.storeId);
            if (!existingForStore) {
              await storage.createEmployeeStoreAssignment({
                employeeId: empId,
                storeId: sa.storeId,
                rate: sa.rate || null,
                fixedAmount: sa.fixedAmount || null,
                isFixedSalary: sa.isFixedSalary,
                salaryDistribute: sa.salaryDistribute || null,
              });
              assignmentsCreated++;
            }
          }
        }
        imported++;
      }

      res.json({ imported, skipped, assignmentsCreated, errors });
    } catch (error) {
      console.error("Error importing employees:", error);
      res.status(500).json({ error: "Failed to import employees" });
    }
  });

  // Photo-only import: only updates selfieUrl / passportUrl for existing employees
  app.post("/api/employees/import-photos", csvUpload.single("file"), async (req: Request, res: Response) => {
    try {
      if (!req.file) return res.status(400).json({ error: "No file uploaded" });

      const raw = req.file.buffer.toString("utf-8").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
      const lines = raw.split("\n").filter(l => l.trim());
      if (lines.length < 2) return res.status(400).json({ error: "File has no data rows" });

      // ── delimiter & headers ─────────────────────────────────────────────────
      const firstLine = lines[0];
      const delimiter = firstLine.includes("\t") ? "\t" : ",";
      // Strip surrounding quotes from each header
      const headers = firstLine.split(delimiter).map(h => h.trim().replace(/^"|"$/g, "").toLowerCase());

      // Flexible column finder: normalize spaces / underscores / hyphens
      const normStr = (s: string) => s.replace(/[\s_\-]/g, "");
      const findCol = (name: string, ...aliases: string[]) => {
        const all = [name, ...aliases];
        return headers.findIndex(h => all.some(a => h === a || normStr(h) === normStr(a)));
      };

      // ── column detection ────────────────────────────────────────────────────
      const phoneIdx    = findCol("phone number", "phone", "mobile", "mobile number", "contact number", "phonenumber");
      const nickIdx     = findCol("nick name", "nickname", "nick", "preferred name");
      const firstIdx    = findCol("first name", "firstname", "given name");
      const lastIdx     = findCol("last name", "lastname", "surname", "family name");
      const nameIdx     = findCol("name", "full name", "fullname", "employee", "employee name");

      // ── photo column detection – includes the EXACT Glide column names ──────
      const selfieIdx   = findCol(
        "please show your selfie",                         // exact Glide column
        "selfie url", "selfieurl", "selfie",
        "profile photo", "profile image",
        "photo url", "photourl", "photo",
        "image", "avatar", "pic", "picture",
        "profile pic", "profile picture", "headshot"
      );
      const passportIdx = findCol(
        "passport cover page",                             // exact Glide column
        "passport url", "passporturl",
        "passport photo", "passport image", "passport",
        "visa photo", "id photo", "document", "visa image"
      );

      console.log("[import-photos] headers:", headers);
      console.log("[import-photos] col idx:", { phoneIdx, nickIdx, firstIdx, lastIdx, nameIdx, selfieIdx, passportIdx });

      if (selfieIdx < 0 && passportIdx < 0) {
        return res.status(400).json({
          error: "No selfie or passport photo column found in file",
          hint: 'Expected column names: "Please show your selfie" or "Passport Cover page"',
          detectedHeaders: headers,
        });
      }

      // ── helpers ─────────────────────────────────────────────────────────────

      // Get a cell value, stripping surrounding quotes
      const cell = (cols: string[], idx: number): string =>
        idx >= 0 ? (cols[idx] ?? "").trim().replace(/^"|"$/g, "") : "";

      // Normalize phone → last 9 digits only (handles 0406…, +61406…, 406…)
      const normPhone = (p: string): string => p.replace(/\D/g, "").slice(-9);

      // Extract URL from strings like "filename: ds1.png url: https://…"
      // Also handles plain URLs
      const extractUrl = (val: string): string => {
        const m = val.match(/https?:\/\/\S+/i);
        return m ? m[0].replace(/[,;'")\]]+$/, "") : "";
      };

      // ── load all employees once ─────────────────────────────────────────────
      const allEmployees = await storage.getEmployees({});

      // Build phone-lookup map (last-9 → employee) for O(1) lookup
      const phoneMap = new Map<string, typeof allEmployees[0]>();
      for (const e of allEmployees) {
        if (e.phone) {
          const key = normPhone(e.phone);
          if (key.length >= 7) phoneMap.set(key, e);
        }
      }

      // ── process rows ────────────────────────────────────────────────────────
      let updated = 0;
      let skipped = 0;
      const errors:  string[] = [];
      const matched: string[] = [];
      // Track IDs already updated so duplicate CSV rows (multi-store) don't double-count
      const updatedIds = new Set<string>();

      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(delimiter);

        const rawSelfie   = cell(cols, selfieIdx);
        const rawPassport = cell(cols, passportIdx);
        const selfieUrl   = extractUrl(rawSelfie);
        const passportUrl = extractUrl(rawPassport);

        // Skip rows with no photo data at all
        if (!selfieUrl && !passportUrl) { skipped++; continue; }

        // ── find matching employee ─────────────────────────────────────────
        const phoneRaw = cell(cols, phoneIdx);
        const phoneKey = normPhone(phoneRaw);

        let existing = phoneKey.length >= 7 ? phoneMap.get(phoneKey) : undefined;

        // Fallback: name matching
        if (!existing) {
          const nick = cell(cols, nickIdx).toLowerCase();
          let first  = cell(cols, firstIdx).toLowerCase();
          let last   = cell(cols, lastIdx).toLowerCase();
          if (!first && nameIdx >= 0) {
            const parts = cell(cols, nameIdx).split(/\s+/);
            first = parts[0]?.toLowerCase() ?? "";
            last  = parts.slice(1).join(" ").toLowerCase();
          }
          existing = allEmployees.find(e => {
            if (nick && e.nickname?.toLowerCase() === nick) return true;
            if (first && e.firstName.toLowerCase() === first && e.lastName.toLowerCase() === last) return true;
            if (first && e.nickname?.toLowerCase() === first) return true;
            return false;
          });
        }

        if (!existing) {
          const label = phoneRaw || cell(cols, nickIdx) || cell(cols, firstIdx);
          console.log(`[import-photos] row ${i + 1}: no match – phone="${phoneRaw}"`);
          errors.push(`Row ${i + 1}: no employee matched (phone: "${phoneRaw}")`);
          skipped++;
          continue;
        }

        // Build patch – ONLY touch photo fields, never names/stores/rates
        const patch: Record<string, string> = {};
        if (selfieUrl)   patch.selfieUrl   = selfieUrl;
        if (passportUrl) patch.passportUrl = passportUrl;

        await storage.updateEmployee(existing.id, patch);
        if (!updatedIds.has(existing.id)) {
          updatedIds.add(existing.id);
          matched.push(`${existing.nickname ?? existing.firstName} (${phoneRaw})`);
          updated++;
        }
      }

      console.log("[import-photos] done – updated:", updated, "skipped:", skipped);
      res.json({ updated, skipped, errors, matched });
    } catch (error) {
      console.error("Error importing employee photos:", error);
      res.status(500).json({ error: "Failed to import photos" });
    }
  });

  app.get("/api/daily-closings", async (req: Request, res: Response) => {
    try {
      const filters: { storeId?: string; startDate?: string; endDate?: string } = {};
      if (req.query.store_id && typeof req.query.store_id === "string") {
        filters.storeId = req.query.store_id;
      }
      if (req.query.start_date && typeof req.query.start_date === "string") {
        filters.startDate = req.query.start_date;
      }
      if (req.query.end_date && typeof req.query.end_date === "string") {
        filters.endDate = req.query.end_date;
      }
      const closings = await storage.getDailyClosings(filters);
      res.json(closings);
    } catch (error) {
      console.error("Error fetching daily closings:", error);
      res.status(500).json({ error: "Failed to fetch daily closings" });
    }
  });

  // GET /api/daily-sales — the unified per-store-per-day sales ledger.
  //
  // Prefer this over /api/daily-closings for any AGGREGATE revenue figure.
  // `daily_closings` is append-only with no uniqueness on (store, date), so a
  // re-submitted close form leaves two rows and summing them double-counts the
  // day. `daily_sales` carries a unique index on (store_id, date) and is upserted
  // by mirrorClosingToDailySales, so last-submission-wins is applied for you.
  // It also covers POSnet-imported days that never had a close form.
  // The P&L (/api/reports/pnl) already reads from here.
  app.get("/api/daily-sales", async (req: Request, res: Response) => {
    try {
      const filters: { storeId?: string; startDate?: string; endDate?: string } = {};
      if (typeof req.query.store_id === "string" && req.query.store_id && req.query.store_id !== "ALL") {
        filters.storeId = req.query.store_id;
      }
      if (typeof req.query.start_date === "string" && req.query.start_date) {
        filters.startDate = req.query.start_date;
      }
      if (typeof req.query.end_date === "string" && req.query.end_date) {
        filters.endDate = req.query.end_date;
      }
      res.json(await storage.getDailySales(filters));
    } catch (error) {
      console.error("Error fetching daily sales:", error);
      res.status(500).json({ error: "Failed to fetch daily sales" });
    }
  });

  app.post("/api/daily-closings", async (req: Request, res: Response) => {
    try {
      const parsed = insertDailyClosingSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.message });
      }
      const closing = await storage.createDailyClosing(parsed.data);
      tell.cashDifference(closing.storeId, closing.date, closing.differenceAmount);
      res.status(201).json(closing);
    } catch (error) {
      console.error("Error creating daily closing:", error);
      res.status(500).json({ error: "Failed to create daily closing" });
    }
  });

  app.delete("/api/daily-closings/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const closing = await storage.getDailyClosing(id);
      if (!closing) {
        return res.status(404).json({ error: "Daily closing not found" });
      }
      // Cascade: also remove the matching daily-close form for the same
      // (storeId, date) so the admin Cash Details tab no longer shows the
      // orphan denomination row.
      await storage.deleteDailyCloseFormByStoreAndDate(closing.storeId, closing.date);
      const ok = await storage.deleteDailyClosing(id);
      if (!ok) return res.status(404).json({ error: "Daily closing not found" });
      res.json({ ok: true });
    } catch (error) {
      console.error("Error deleting daily closing:", error);
      res.status(500).json({ error: "Failed to delete daily closing" });
    }
  });

  app.put("/api/daily-closings/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const closing = await storage.updateDailyClosing(id, req.body);
      if (!closing) {
        return res.status(404).json({ error: "Daily closing not found" });
      }
      res.json(closing);
    } catch (error) {
      console.error("Error updating daily closing:", error);
      res.status(500).json({ error: "Failed to update daily closing" });
    }
  });

  app.get("/api/daily-close-forms", async (req: Request, res: Response) => {
    try {
      const filters: { storeId?: string; startDate?: string; endDate?: string } = {};
      if (req.query.store_id && typeof req.query.store_id === "string") filters.storeId = req.query.store_id;
      if (req.query.start_date && typeof req.query.start_date === "string") filters.startDate = req.query.start_date;
      if (req.query.end_date && typeof req.query.end_date === "string") filters.endDate = req.query.end_date;
      const forms = await storage.getDailyCloseForms(filters);
      res.json(forms);
    } catch (error) {
      console.error("Error fetching daily close forms:", error);
      res.status(500).json({ error: "Failed to fetch daily close forms" });
    }
  });

  app.post("/api/daily-close-forms", async (req: Request, res: Response) => {
    try {
      const parsed = insertDailyCloseFormSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.message });
      }
      const form = await storage.upsertDailyCloseForm(parsed.data.storeId, parsed.data.date, parsed.data);
      res.status(201).json(form);
    } catch (error) {
      console.error("Error creating daily close form:", error);
      res.status(500).json({ error: "Failed to create daily close form" });
    }
  });

  app.get("/api/cash-sales/latest-date", async (req: Request, res: Response) => {
    try {
      const storeId = req.query.store_id as string;
      if (!storeId) return res.status(400).json({ error: "store_id required" });
      const details = await storage.getCashSalesDetails({ storeId });
      if (!details.length) return res.json({ latestDate: null });
      const sorted = details.sort((a, b) => (a.date > b.date ? -1 : 1));
      res.json({ latestDate: sorted[0].date });
    } catch (error) {
      console.error("Error fetching latest cash sales date:", error);
      res.status(500).json({ error: "Failed to fetch latest date" });
    }
  });

  app.get("/api/cash-sales", async (req: Request, res: Response) => {
    try {
      const filters: { storeId?: string; startDate?: string; endDate?: string } = {};
      if (req.query.store_id && typeof req.query.store_id === "string") {
        filters.storeId = req.query.store_id;
      }
      if (req.query.start_date && typeof req.query.start_date === "string") {
        filters.startDate = req.query.start_date;
      }
      if (req.query.end_date && typeof req.query.end_date === "string") {
        filters.endDate = req.query.end_date;
      }
      const details = await storage.getCashSalesDetails(filters);
      res.json(details);
    } catch (error) {
      console.error("Error fetching cash sales:", error);
      res.status(500).json({ error: "Failed to fetch cash sales" });
    }
  });

  app.post("/api/cash-sales", async (req: Request, res: Response) => {
    try {
      const parsed = insertCashSalesDetailSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.message });
      }
      const detail = await storage.createCashSalesDetail(parsed.data);
      res.status(201).json(detail);
    } catch (error) {
      console.error("Error creating cash sales:", error);
      res.status(500).json({ error: "Failed to create cash sales" });
    }
  });

  app.put("/api/cash-sales/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const detail = await storage.updateCashSalesDetail(id, req.body);
      if (!detail) {
        return res.status(404).json({ error: "Cash sales not found" });
      }
      res.json(detail);
    } catch (error) {
      console.error("Error updating cash sales:", error);
      res.status(500).json({ error: "Failed to update cash sales" });
    }
  });

  app.post("/api/cash-sales/bulk", async (req: Request, res: Response) => {
    try {
      const { storeId, startDate, endDate, rows } = req.body;
      if (!storeId || !startDate || !endDate || !Array.isArray(rows)) {
        return res.status(400).json({ error: "storeId, startDate, endDate, and rows are required" });
      }

      await storage.deleteCashSalesDetailsByStoreAndDateRange(storeId, startDate, endDate);

      const savedRows: any[] = [];
      for (const row of rows) {
        const detail = await storage.createCashSalesDetail({
          storeId,
          date: row.date,
          envelopeAmount: row.envelopeAmount ?? 0,
          countedAmount: row.countedAmount ?? 0,
          note100Count: row.note100Count ?? 0,
          note50Count: row.note50Count ?? 0,
          note20Count: row.note20Count ?? 0,
          note10Count: row.note10Count ?? 0,
          note5Count: row.note5Count ?? 0,
          coin2Count: row.coin2Count ?? 0,
          coin1Count: row.coin1Count ?? 0,
          coin050Count: row.coin050Count ?? 0,
          coin020Count: row.coin020Count ?? 0,
          coin010Count: row.coin010Count ?? 0,
          coin005Count: row.coin005Count ?? 0,
          differenceAmount: row.differenceAmount ?? 0,
          memo: row.memo ?? null,
        });
        savedRows.push(detail);
      }

      const totalCounted = savedRows.reduce((sum, r) => sum + (r.countedAmount || 0), 0);

      const store = await storage.getStore(storeId);
      const storeName = store?.name || storeId;
      const refNote = `Cash Sales: ${storeName} (${startDate} ~ ${endDate})`;
      const existingTx = await storage.getFinancialTransactionsByRef(refNote);
      for (const tx of existingTx) {
        if (tx.toStoreId === storeId && tx.transactionType === "CASH_SALES") {
          await storage.deleteFinancialTransaction(tx.id);
        }
      }

      if (totalCounted > 0) {
        await storage.createFinancialTransaction({
          transactionType: "CASH_SALES",
          fromStoreId: null,
          toStoreId: storeId,
          cashAmount: Math.round(totalCounted * 100) / 100,
          bankAmount: 0,
          referenceNote: refNote,
          executedBy: null,
          isBankSettled: false,
        });
      }

      res.json({ saved: savedRows.length, totalCounted: Math.round(totalCounted * 100) / 100 });
    } catch (error) {
      console.error("Error bulk saving cash sales:", error);
      res.status(500).json({ error: "Failed to bulk save cash sales" });
    }
  });

  // Void/delete a single day's cash sales entry (cascading: cashSalesDetails + dailyCloseForms + ledger update)
  app.delete("/api/cash-sales/void-day", async (req: Request, res: Response) => {
    try {
      const { storeId, date, periodStart, periodEnd } = req.body;
      if (!storeId || !date) {
        return res.status(400).json({ error: "storeId and date are required" });
      }

      // 1. Delete any cash sales detail record for this exact date
      const cashDeleted = await storage.deleteCashSalesDetailsByStoreAndDateRange(storeId, date, date);

      // 2. Delete the daily close form for this date
      const closeDeleted = await storage.deleteDailyCloseFormByStoreAndDate(storeId, date);

      // 3. Recalculate the period ledger transaction
      if (periodStart && periodEnd) {
        const store = await storage.getStore(storeId);
        const storeName = store?.name || storeId;
        const refNote = `Cash Sales: ${storeName} (${periodStart} ~ ${periodEnd})`;

        // Recalculate remaining total from still-existing cash sales records in this period
        const remaining = await storage.getCashSalesDetails({ storeId, startDate: periodStart, endDate: periodEnd });
        const remainingTotal = remaining.reduce((sum, r) => {
          const amt = typeof r.countedAmount === "string" ? parseFloat(r.countedAmount) : (r.countedAmount ?? 0);
          return sum + amt;
        }, 0);

        // Remove old CASH_SALES transaction for this period
        const existingTx = await storage.getFinancialTransactionsByRef(refNote);
        for (const tx of existingTx) {
          if (tx.toStoreId === storeId && tx.transactionType === "CASH_SALES") {
            await storage.deleteFinancialTransaction(tx.id);
          }
        }

        // Recreate transaction only if there is still data in this period
        if (remainingTotal > 0) {
          await storage.createFinancialTransaction({
            transactionType: "CASH_SALES",
            fromStoreId: null,
            toStoreId: storeId,
            cashAmount: Math.round(remainingTotal * 100) / 100,
            bankAmount: 0,
            referenceNote: refNote,
            executedBy: null,
            isBankSettled: false,
          });
        }
      }

      res.json({ cashDeleted, closeDeleted, message: `Entry for ${date} has been voided.` });
    } catch (error) {
      console.error("Error voiding cash sales day:", error);
      res.status(500).json({ error: "Failed to void entry" });
    }
  });

  app.get("/api/suppliers", async (req: Request, res: Response) => {
    try {
      const includeInactive = req.query.includeInactive === "1" || req.query.includeInactive === "true";
      // Default is active-only (picker-friendly). Pass ?includeInactive=1
      // to surface deactivated suppliers too — used by the AP Review Inbox
      // so rows linked to a now-inactive vendor still resolve to the
      // registered name on screen.
      const suppliers = includeInactive
        ? await storage.getAllSuppliersIncludingInactive()
        : await storage.getSuppliers();
      res.json(suppliers);
    } catch (error) {
      console.error("Error fetching suppliers:", error);
      res.status(500).json({ error: "Failed to fetch suppliers" });
    }
  });

  app.post("/api/suppliers", async (req: Request, res: Response) => {
    try {
      const parsed = insertSupplierSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.message });
      }
      const supplier = await storage.createSupplier(parsed.data);
      res.status(201).json(supplier);
    } catch (error) {
      console.error("Error creating supplier:", error);
      res.status(500).json({ error: "Failed to create supplier" });
    }
  });

  app.put("/api/suppliers/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      // §7.5: validate defaultGstRate range when provided (other fields are tolerated as-is for now).
      if (req.body && req.body.defaultGstRate !== undefined) {
        const rate = Number(req.body.defaultGstRate);
        if (!Number.isInteger(rate) || rate < 0 || rate > 100) {
          return res.status(400).json({ error: "defaultGstRate must be an integer between 0 and 100" });
        }
        req.body.defaultGstRate = rate;
      }
      // §7 Wave 1 Day 6: lock the Other/Unknown sentinel — accidentally turning
      // it off would silently break the employee Daily Close fallback.
      if (req.body && req.body.cashExpenseEligible === false) {
        const existing = await storage.getSupplier(id);
        if (existing?.name === "Other / Unknown") {
          return res.status(400).json({
            error: "The 'Other / Unknown' sentinel must remain visible to employees and cannot be hidden.",
          });
        }
      }
      const supplier = await storage.updateSupplier(id, req.body);
      if (!supplier) {
        return res.status(404).json({ error: "Supplier not found" });
      }
      res.json(supplier);
    } catch (error) {
      console.error("Error updating supplier:", error);
      res.status(500).json({ error: "Failed to update supplier" });
    }
  });

  app.delete("/api/suppliers/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const deleted = await storage.deleteSupplier(id);
      if (!deleted) {
        return res.status(404).json({ error: "Supplier not found" });
      }
      res.json({ deleted: true });
    } catch (error) {
      console.error("Error deleting supplier:", error);
      res.status(500).json({ error: "Failed to delete supplier" });
    }
  });

  // ── §7 Wave 1: Cash Expenses ────────────────────────────────────────────────
  // Lightweight supplier picker for the mobile Daily Close cash-expense entry —
  // returns only the fields the picker needs, avoiding a leak of bsb/account_number
  // through the admin-gated /api/suppliers list. Filtered to active +
  // cashExpenseEligible suppliers so the mobile picker only shows the few
  // vendors employees actually pay with till cash. Mounted ahead of /:id routes.
  app.get("/api/cash-expenses/suppliers", async (_req: Request, res: Response) => {
    try {
      const all = await storage.getSuppliers();
      const minimal = all
        .filter(s => s.active !== false && s.cashExpenseEligible === true)
        .map(s => ({ id: s.id, name: s.name, defaultGstRate: s.defaultGstRate ?? 0 }));
      res.json(minimal);
    } catch (error) {
      console.error("Error listing supplier picker:", error);
      res.status(500).json({ error: "Failed to load suppliers" });
    }
  });

  // GET summary placed before /:id-style routes so /summary doesn't get matched as an id.
  app.get("/api/cash-expenses/summary", async (req: Request, res: Response) => {
    try {
      const filters: { storeId?: string; storeIds?: string[]; from?: string; to?: string } = {};
      if (typeof req.query.storeId === "string" && req.query.storeId.length > 0) {
        filters.storeId = req.query.storeId;
      }
      if (typeof req.query.from === "string") filters.from = req.query.from;
      if (typeof req.query.to === "string") filters.to = req.query.to;
      // Non-admin: scope to allowed stores when no specific storeId is asked for.
      if (req.user && req.user.role !== "ADMIN" && !filters.storeId) {
        filters.storeIds = req.user.allowedStoreIds ?? [];
      }
      const summary = await storage.getCashExpenseSummary(filters);
      res.json(summary);
    } catch (error) {
      console.error("Error computing cash expense summary:", error);
      res.status(500).json({ error: "Failed to load cash expense summary" });
    }
  });

  app.get("/api/cash-expenses", async (req: Request, res: Response) => {
    try {
      const filters: { storeId?: string; storeIds?: string[]; from?: string; to?: string; reviewStatus?: string } = {};
      if (typeof req.query.storeId === "string" && req.query.storeId.length > 0) {
        filters.storeId = req.query.storeId;
      }
      if (typeof req.query.from === "string") filters.from = req.query.from;
      if (typeof req.query.to === "string") filters.to = req.query.to;
      if (typeof req.query.reviewStatus === "string") filters.reviewStatus = req.query.reviewStatus;
      if (req.user && req.user.role !== "ADMIN" && !filters.storeId) {
        filters.storeIds = req.user.allowedStoreIds ?? [];
      }
      const rows = await storage.listCashExpenses(filters);
      res.json(rows);
    } catch (error) {
      console.error("Error listing cash expenses:", error);
      res.status(500).json({ error: "Failed to list cash expenses" });
    }
  });

  app.post("/api/cash-expenses", async (req: Request, res: Response) => {
    try {
      // Snapshot GST from supplier rate at entry time (D10).
      // Caller provides storeId + supplierId + amount + expenseDate + memo (+ enteredBy).
      const body = req.body ?? {};

      // Resolve supplierId: either explicit or "Other / Unknown" sentinel.
      let supplierId: string | undefined = typeof body.supplierId === "string" ? body.supplierId : undefined;
      if (!supplierId || body.supplierId === "OTHER") {
        supplierId = await storage.getOtherUnknownSupplierId();
        if (!supplierId) {
          return res.status(500).json({ error: "Sentinel 'Other / Unknown' supplier missing — bootstrap migration may not have run" });
        }
      }

      const supplier = await storage.getSupplier(supplierId);
      if (!supplier) {
        return res.status(400).json({ error: "Supplier not found" });
      }

      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || amount < 0) {
        return res.status(400).json({ error: "amount must be a non-negative number" });
      }

      const isOtherSentinel = supplier.name === "Other / Unknown";
      // Memo required for "Other" vendor (D14) so owner can triage later.
      const memo = typeof body.memo === "string" ? body.memo.trim() : "";
      if (isOtherSentinel && memo.length < 3) {
        return res.status(400).json({ error: "memo required (3+ chars) for Other/Unknown vendor entries" });
      }

      const gstRateSnapshot = clampGstRate(supplier.defaultGstRate ?? 0);
      const gstAmount = gstRateSnapshot > 0
        ? Math.round((amount * gstRateSnapshot / 100 / 11) * 100) / 100
        : 0;

      const enteredBy = typeof body.enteredBy === "string" ? body.enteredBy : (req.user?.id ?? null);

      const parsed = insertCashExpenseSchema.safeParse({
        storeId: body.storeId,
        supplierId,
        amount,
        gstAmount,
        gstRateSnapshot,
        expenseDate: body.expenseDate,
        memo: memo.length > 0 ? memo : null,
        enteredBy,
        reviewStatus: isOtherSentinel ? "PENDING" : (body.reviewStatus ?? "PENDING"),
      });
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.message });
      }

      const created = await storage.createCashExpense(parsed.data);
      res.status(201).json(created);
    } catch (error) {
      console.error("Error creating cash expense:", error);
      res.status(500).json({ error: "Failed to create cash expense" });
    }
  });

  app.patch("/api/cash-expenses/:id", async (req: Request, res: Response) => {
    try {
      if (req.user && req.user.role === "EMPLOYEE") {
        return res.status(403).json({ error: "FORBIDDEN_ROLE", message: "Editing cash expenses requires admin/manager" });
      }
      const { id } = req.params;
      const existing = await storage.getCashExpense(id);
      if (!existing) return res.status(404).json({ error: "Cash expense not found" });

      const patch: Partial<InsertCashExpense> = {};
      const body = req.body ?? {};

      if (body.supplierId !== undefined) {
        const newSupplier = await storage.getSupplier(body.supplierId);
        if (!newSupplier) return res.status(400).json({ error: "Supplier not found" });
        patch.supplierId = body.supplierId;
        // Re-snapshot GST when supplier changes (owner override during review).
        const newRate = clampGstRate(newSupplier.defaultGstRate ?? 0);
        patch.gstRateSnapshot = newRate;
        const baseAmount = body.amount !== undefined ? Number(body.amount) : existing.amount;
        patch.gstAmount = newRate > 0
          ? Math.round((baseAmount * newRate / 100 / 11) * 100) / 100
          : 0;
      }
      if (body.amount !== undefined) {
        const amount = Number(body.amount);
        if (!Number.isFinite(amount) || amount < 0) {
          return res.status(400).json({ error: "amount must be a non-negative number" });
        }
        patch.amount = amount;
        // If supplier didn't change, re-derive gstAmount from existing snapshot.
        if (patch.gstRateSnapshot === undefined) {
          const rate = existing.gstRateSnapshot;
          patch.gstAmount = rate > 0 ? Math.round((amount * rate / 100 / 11) * 100) / 100 : 0;
        }
      }
      if (body.gstRateSnapshot !== undefined) {
        const rate = clampGstRate(Number(body.gstRateSnapshot));
        patch.gstRateSnapshot = rate;
        const baseAmount = patch.amount ?? existing.amount;
        patch.gstAmount = rate > 0 ? Math.round((baseAmount * rate / 100 / 11) * 100) / 100 : 0;
      }
      if (body.expenseDate !== undefined) patch.expenseDate = body.expenseDate;
      if (body.memo !== undefined) patch.memo = body.memo;
      if (body.reviewStatus !== undefined) {
        if (body.reviewStatus !== "PENDING" && body.reviewStatus !== "APPROVED") {
          return res.status(400).json({ error: "reviewStatus must be PENDING or APPROVED" });
        }
        patch.reviewStatus = body.reviewStatus;
      }
      if (body.storeId !== undefined) patch.storeId = body.storeId;

      const updated = await storage.updateCashExpense(id, patch);
      res.json(updated);
    } catch (error) {
      console.error("Error updating cash expense:", error);
      res.status(500).json({ error: "Failed to update cash expense" });
    }
  });

  app.delete("/api/cash-expenses/:id", async (req: Request, res: Response) => {
    try {
      if (req.user && req.user.role === "EMPLOYEE") {
        return res.status(403).json({ error: "FORBIDDEN_ROLE", message: "Deleting cash expenses requires admin/manager" });
      }
      const { id } = req.params;
      const ok = await storage.deleteCashExpense(id);
      if (!ok) return res.status(404).json({ error: "Cash expense not found" });
      res.json({ deleted: true });
    } catch (error) {
      console.error("Error deleting cash expense:", error);
      res.status(500).json({ error: "Failed to delete cash expense" });
    }
  });

  // ── AP: Invoices with enriched supplier data ─────────────────────────────────
  startDocStatusRefresh();
  startLineItemSweep();
  startAutoPaySweep();
  startProductSync();
  startGmailPoll();
  fillMissingStatementDates().catch(err => console.warn("[statementRecon] date fill failed:", err?.message ?? err));

  app.get("/api/invoices", async (req: Request, res: Response) => {
    try {
      const filters: { supplierId?: string; storeId?: string; status?: string } = {};
      if (typeof req.query.supplierId === "string") filters.supplierId = req.query.supplierId;
      if (typeof req.query.storeId === "string") filters.storeId = req.query.storeId;
      if (typeof req.query.status === "string" && req.query.status !== "ALL") filters.status = req.query.status;

      const [invoices, allSuppliers, payments] = await Promise.all([
        storage.getSupplierInvoices(filters),
        storage.getSuppliers(),
        storage.getSupplierPayments(),
      ]);

      const supplierMap = new Map(allSuppliers.map(s => [s.id, s]));
      // Paid History groups by when the payment was recorded. updatedAt moves on
      // any later edit (e.g. attaching an original PDF), and paymentDate is a UTC
      // date (a Sydney-morning mark lands on the previous day), so neither is safe.
      const paidAtByInvoice = new Map<string, Date>();
      for (const p of payments) {
        const prev = paidAtByInvoice.get(p.invoiceId);
        if (!prev || p.createdAt > prev) paidAtByInvoice.set(p.invoiceId, p.createdAt);
      }
      // The list only needs to know a PDF exists (the viewer fetches it from
      // /api/supplier-invoices/:id/pdf). Shipping the base64 made every AP load
      // ~150 MB; replace it with a flag and drop the kept statement copy.
      const slim = (raw: any) => {
        if (!raw || typeof raw !== "object") return raw;
        const { pdfBase64, _statementPdfBase64, ...rest } = raw;
        return pdfBase64 ? { ...rest, pdfBase64: true } : rest;
      };
      // a badge only: the payment list must load even if this fails
      const orderFlags = await invoiceOrderFlags().catch(err => { console.warn("[invoices] order flags failed:", err?.message ?? err); return new Map(); });
      const enriched = invoices.map(inv => ({
        ...inv,
        rawExtractedData: slim(inv.rawExtractedData),
        supplier: supplierMap.get(inv.supplierId) ?? null,
        docStatus: getDocStatus(inv.id) ?? null,
        orderFlag: orderFlags.get(inv.id) ?? null,
        paidAt: paidAtByInvoice.get(inv.id) ?? null,
      }));

      // Sort: PENDING first (by dueDate asc), then others
      enriched.sort((a, b) => {
        const dateA = a.dueDate ?? a.invoiceDate ?? "";
        const dateB = b.dueDate ?? b.invoiceDate ?? "";
        return dateA.localeCompare(dateB);
      });

      res.json(enriched);
    } catch (err) {
      console.error("Error fetching invoices:", err);
      res.status(500).json({ error: "Failed to fetch invoices" });
    }
  });

  app.patch("/api/invoices/:id/status", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { status } = req.body;
      const VALID = ["PENDING", "PAID", "OVERDUE", "QUARANTINE"];
      if (!status || !VALID.includes(status)) {
        return res.status(400).json({ error: `Invalid status. Must be one of: ${VALID.join(", ")}` });
      }

      // ── Backend safety net: block manual PAID marking of Auto-Pay invoices ──
      // Auto-Pay (Direct Debit) invoices are settled automatically via the webhook.
      // Manually marking them as PAID risks creating a false double-payment record.
      // The frontend already prevents selection, but this guard catches any bypass.
      // Exception: PENDING / OVERDUE / QUARANTINE transitions are still allowed
      // (needed for bounced direct debit workflows).
      if (status === "PAID") {
        const invoice = await storage.getSupplierInvoice(id);
        if (invoice?.supplierId) {
          const supplier = await storage.getSupplier(invoice.supplierId);
          if (supplier?.isAutoPay === true) {
            console.warn(`[Safety] Blocked manual PAID on auto-pay invoice ${id} (supplier: ${supplier.name})`);
            return res.status(409).json({
              error: "This invoice belongs to a Direct Debit supplier and cannot be manually marked as paid.",
              code: "AUTO_PAY_PROTECTED",
            });
          }
        }
      }

      // Capture previous status BEFORE updating so we can detect transitions.
      const before = await storage.getSupplierInvoice(id);
      if (!before) return res.status(404).json({ error: "Invoice not found" });

      const updated = await storage.updateSupplierInvoice(id, { status });
      if (!updated) return res.status(404).json({ error: "Invoice not found" });

      // Manual PAID transition → write a supplier_payments audit row so the
      // Paid History always has a who/when/how-much record. Auto-pay paths
      // have already done this at webhook time, so we only log manual marks.
      const becamePaid = status === "PAID" && before.status !== "PAID";
      if (becamePaid && updated.supplierId) {
        try {
          const todayStr = new Date().toISOString().split("T")[0];
          await storage.createSupplierPayment({
            supplierId: updated.supplierId,
            invoiceId: updated.id,
            paymentDate: todayStr,
            amount: updated.amount ?? 0,
            method: "MANUAL",
            notes: "Manually marked paid via AP UI",
          } as any);
        } catch (e) {
          console.error(`[AP] Audit supplier_payments insert failed for ${updated.id}:`, e);
        }
      }

      res.json(updated);
    } catch (err) {
      console.error("Error updating invoice status:", err);
      res.status(500).json({ error: "Failed to update invoice status" });
    }
  });

  // ── Invoice: assign/reassign store ─────────────────────────────────────────
  // Small dedicated endpoint for clicking a Store chip on an Unassigned
  // invoice in the To Pay tab. storeId may be null to un-assign.
  app.patch("/api/invoices/:id/store", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { storeId } = req.body as { storeId: string | null };
      if (storeId !== null && typeof storeId !== "string") {
        return res.status(400).json({ error: "storeId must be a string or null" });
      }
      const updated = await storage.updateSupplierInvoice(id, { storeId: (storeId ?? null) as any });
      if (!updated) return res.status(404).json({ error: "Invoice not found" });
      res.json(updated);
    } catch (err) {
      console.error("Error updating invoice store:", err);
      res.status(500).json({ error: "Failed to update invoice store" });
    }
  });

  // ── Invoice: AI parse upload ──────────────────────────────────────────────
  const invoiceUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      const ok = ["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(file.mimetype);
      cb(null, ok);
    },
  });

  app.post("/api/invoices/parse-upload", invoiceUpload.single("file"), async (req: Request, res: Response) => {
    try {
      if (!req.file) return res.status(400).json({ error: "No file uploaded" });

      const results = await parseUploadedFile(req.file.buffer, req.file.mimetype);
      if (!results || results.length === 0) return res.status(422).json({ error: "Could not extract invoice data from file" });

      // Try to fuzzy-match supplier name to an existing supplier (use first item's supplier name)
      const allSuppliers = await storage.getSuppliers();
      const nameLower = (results[0].supplierName ?? "").toLowerCase();
      const matched = nameLower
        ? allSuppliers.find(s =>
            s.name.toLowerCase().includes(nameLower) ||
            nameLower.includes(s.name.toLowerCase())
          )
        : undefined;

      const isStatement = results.length > 1;
      res.json({
        items: results,
        matchedSupplierId: matched?.id ?? null,
        isStatement,
      });
    } catch (err) {
      console.error("[parse-upload] error:", err);
      res.status(500).json({ error: "Failed to parse invoice" });
    }
  });

  // ── Invoice: create (AP dashboard) ───────────────────────────────────────
  app.post("/api/invoices", async (req: Request, res: Response) => {
    // Determine invoice status before try/catch so it's accessible in catch (ghost re-animation)
    let invoiceStatus = "PENDING";
    let supplierForAutoPay: Supplier | undefined;
    if (req.body.supplierId) {
      try {
        supplierForAutoPay = await storage.getSupplier(req.body.supplierId);
        if (supplierForAutoPay?.isAutoPay) invoiceStatus = "PAID";
      } catch { /* leave as PENDING if lookup fails */ }
    }
    try {
      const parsed = insertSupplierInvoiceSchema.safeParse({ ...req.body, status: invoiceStatus });
      if (!parsed.success) return res.status(400).json({ error: parsed.error.message });
      const invoice = await storage.createSupplierInvoice(parsed.data);

      // Auto-pay: create payment record immediately
      if (supplierForAutoPay?.isAutoPay && invoice.supplierId) {
        const today = new Date().toISOString().split("T")[0];
        await storage.createSupplierPayment({
          supplierId: invoice.supplierId,
          invoiceId: invoice.id,
          paymentDate: invoice.invoiceDate ?? today,
          amount: invoice.amount ?? 0,
          method: "AUTO_DEBIT",
          notes: "Automatic direct debit — manual entry",
        });
      }

      res.status(201).json(invoice);
    } catch (err: any) {
      // Unique constraint violation → try ghost re-animation first, then 409
      const isUniqueViolation =
        err?.code === "23505" ||
        err?.message?.includes("unique") ||
        err?.message?.includes("duplicate") ||
        err?.message?.includes("already exists");
      if (isUniqueViolation) {
        const invoiceNumber = req.body?.invoiceNumber ?? "unknown";
        const supplierId = req.body?.supplierId;
        // If the conflicting row is a DELETED ghost, re-animate it instead of rejecting.
        if (supplierId && invoiceNumber !== "unknown") {
          try {
            const reanimResult = await db.execute(sql`
              UPDATE supplier_invoices
              SET status     = ${invoiceStatus},
                  supplier_id = ${supplierId},
                  amount      = ${req.body.amount ?? null},
                  invoice_date = ${req.body.invoiceDate ?? null},
                  due_date    = ${req.body.dueDate ?? null},
                  store_id    = ${req.body.storeId ?? null}
              WHERE invoice_number = ${invoiceNumber}
                AND (supplier_id IS NULL OR supplier_id = ${supplierId})
                AND status = 'DELETED'
              RETURNING *
            `);
            const reanimRows = (reanimResult as any).rows ?? [];
            if (reanimRows.length > 0) {
              console.log(`[POST /api/invoices] Ghost re-animated: ${invoiceNumber} → ${invoiceStatus}`);
              return res.status(200).json(reanimRows[0]);
            }
          } catch (reanimErr) {
            console.error("[POST /api/invoices] Ghost re-animation failed:", reanimErr);
          }
        }
        console.warn(`[POST /api/invoices] duplicate invoice: ${invoiceNumber}`);
        return res.status(409).json({ error: "DUPLICATE_INVOICE", invoiceNumber });
      }
      console.error("[POST /api/invoices] error:", err);
      res.status(500).json({ error: "Failed to create invoice" });
    }
  });

  // ── Invoice: revert PAID → PENDING (escape hatch for bounced auto-debits) ──
  app.post("/api/invoices/:id/revert", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const invoice = await storage.getSupplierInvoice(id);
      if (!invoice) return res.status(404).json({ error: "Invoice not found" });
      if (invoice.status !== "PAID") {
        return res.status(400).json({ error: "Only PAID invoices can be reverted" });
      }
      // Delete ALL payment records for this invoice
      await storage.deleteSupplierPaymentsByInvoiceId(id);
      // Revert invoice back to PENDING
      const updated = await storage.updateSupplierInvoice(id, { status: "PENDING" });
      res.json(updated);
    } catch (err) {
      console.error("[POST /api/invoices/:id/revert] error:", err);
      res.status(500).json({ error: "Failed to revert invoice" });
    }
  });

  // ── Manager Dashboard Summary ─────────────────────────────────────────────
  app.get("/api/dashboard/summary", async (req: Request, res: Response) => {
    try {
      const startDate = req.query.startDate as string | undefined;
      const endDate   = req.query.endDate   as string | undefined;
      const storeId   = req.query.storeId   as string | undefined;

      // Sales now read from daily_sales — the unified ledger that contains both
      // POSnet historical imports and the close-form mirror. Closings are
      // mirrored on every create/update via storage.mirrorClosingToDailySales,
      // and the bootstrap migration backfills any pre-existing closings so this
      // is correct for both legacy and ongoing data.
      const [salesRows, allPayrolls, allInvoices, allBackPay] = await Promise.all([
        storage.getDailySales({ storeId, startDate, endDate }),
        storage.getPayrolls({}),
        storage.getSupplierInvoices({ storeId, startDate, endDate }),
        storage.getBackPayItemsForCostReport(),
      ]);

      // Payrolls that overlap the requested date range
      const filteredPayrolls = allPayrolls.filter(p => {
        if (storeId && p.storeId !== storeId) return false;
        if (startDate && p.periodEnd < startDate) return false;
        if (endDate   && p.periodStart > endDate)  return false;
        return true;
      });

      // Back-pay attributed to the ORIGINAL period (accrual): the work was done then,
      // even though the money is disbursed in a later pay run. Back-pay lives in
      // payroll.adjustment, never in grossAmount, so adding it here does not double-count
      // newly-added shifts. (Modified-existing shifts could double-count — see
      // getBackPayItemsForCostReport; not triggered by current data.)
      const filteredBackPay = allBackPay.filter(b => {
        if (storeId && b.storeId !== storeId) return false;
        if (startDate && b.originalPeriodEnd < startDate) return false;
        if (endDate   && b.originalPeriodStart > endDate)  return false;
        return true;
      });

      // Exclude quarantined invoices
      const filteredInvoices = allInvoices.filter(inv => inv.status !== "QUARANTINE");

      const salesTotal  = salesRows.reduce((s, r) => s + (r.total ?? 0), 0);
      const laborTotal  = filteredPayrolls.reduce((s, p) => s + (p.grossAmount ?? 0), 0)
                        + filteredBackPay.reduce((s, b) => s + (b.paidAmount ?? 0), 0);
      const cogsTotal   = filteredInvoices.reduce((s, i) => s + (i.amount ?? 0), 0);
      const grossProfit = salesTotal - laborTotal - cogsTotal;

      const pct = (v: number) =>
        salesTotal > 0 ? Math.round((v / salesTotal) * 1000) / 10 : 0;

      // Daily trend: merge daily_sales (sales), invoices (cogs), and payrolls (labor) by date
      const dateMap = new Map<string, { date: string; sales: number; cogs: number; labor: number }>();
      for (const r of salesRows) {
        const row = dateMap.get(r.date) ?? { date: r.date, sales: 0, cogs: 0, labor: 0 };
        row.sales += r.total ?? 0;
        dateMap.set(r.date, row);
      }
      for (const inv of filteredInvoices) {
        const row = dateMap.get(inv.invoiceDate) ?? { date: inv.invoiceDate, sales: 0, cogs: 0, labor: 0 };
        row.cogs += inv.amount ?? 0;
        dateMap.set(inv.invoiceDate, row);
      }
      // Allocate each payroll's gross amount to its periodStart date so it groups into the correct cycle
      for (const p of filteredPayrolls) {
        const key = p.periodStart;
        if (!key) continue;
        const row = dateMap.get(key) ?? { date: key, sales: 0, cogs: 0, labor: 0 };
        row.labor += p.grossAmount ?? 0;
        dateMap.set(key, row);
      }
      // Back-pay labor → bucketed at its ORIGINAL period start (accrual, same as payrolls above).
      // Uses paidAmount so fixed-salary back-pay (hours-only, $0) doesn't inflate cost.
      for (const b of filteredBackPay) {
        const key = b.originalPeriodStart;
        if (!key) continue;
        const row = dateMap.get(key) ?? { date: key, sales: 0, cogs: 0, labor: 0 };
        row.labor += b.paidAmount ?? 0;
        dateMap.set(key, row);
      }
      const dailyTrend = Array.from(dateMap.values()).sort((a, b) =>
        a.date.localeCompare(b.date)
      );

      res.json({
        salesTotal,
        laborTotal,
        cogsTotal,
        grossProfit,
        laborPercent:       pct(laborTotal),
        cogsPercent:        pct(cogsTotal),
        grossProfitPercent: pct(grossProfit),
        dailyTrend,
      });
    } catch (err) {
      console.error("Error fetching dashboard summary:", err);
      res.status(500).json({ error: "Failed to fetch dashboard summary" });
    }
  });

  app.get("/api/supplier-invoices", async (req: Request, res: Response) => {
    try {
      const filters: { supplierId?: string; storeId?: string; status?: string; startDate?: string; endDate?: string } = {};
      if (req.query.supplier_id && typeof req.query.supplier_id === "string") {
        filters.supplierId = req.query.supplier_id;
      }
      if (req.query.store_id && typeof req.query.store_id === "string") {
        filters.storeId = req.query.store_id;
      }
      if (req.query.status && typeof req.query.status === "string") {
        filters.status = req.query.status;
      }
      if (req.query.start_date && typeof req.query.start_date === "string") {
        filters.startDate = req.query.start_date;
      }
      if (req.query.end_date && typeof req.query.end_date === "string") {
        filters.endDate = req.query.end_date;
      }
      const invoices = await storage.getSupplierInvoices(filters);
      res.json(invoices);
    } catch (error) {
      console.error("Error fetching supplier invoices:", error);
      res.status(500).json({ error: "Failed to fetch supplier invoices" });
    }
  });

  app.post("/api/supplier-invoices", async (req: Request, res: Response) => {
    try {
      const parsed = insertSupplierInvoiceSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.message });
      }
      const invoice = await storage.createSupplierInvoice(parsed.data);
      res.status(201).json(invoice);
    } catch (error) {
      console.error("Error creating supplier invoice:", error);
      res.status(500).json({ error: "Failed to create supplier invoice" });
    }
  });

  // Serve stored PDF (base64 from rawExtractedData.pdfBase64)
  app.get("/api/supplier-invoices/:id/pdf", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const invoice = await storage.getSupplierInvoice(id);
      if (!invoice) return res.status(404).json({ error: "Invoice not found" });

      const raw = invoice.rawExtractedData as any;
      const b64 = raw?.pdfBase64 as string | undefined;
      if (!b64) return res.status(404).json({ error: "No PDF stored for this invoice" });

      const buf = Buffer.from(b64, "base64");
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="invoice-${invoice.invoiceNumber ?? id}.pdf"`);
      res.setHeader("Content-Length", buf.length);
      return res.send(buf);
    } catch (err) {
      console.error("Error serving invoice PDF:", err);
      return res.status(500).json({ error: "Failed to serve PDF" });
    }
  });

  app.put("/api/supplier-invoices/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const invoice = await storage.updateSupplierInvoice(id, req.body);
      if (!invoice) {
        return res.status(404).json({ error: "Supplier invoice not found" });
      }
      res.json(invoice);
    } catch (error) {
      console.error("Error updating supplier invoice:", error);
      res.status(500).json({ error: "Failed to update supplier invoice" });
    }
  });

  app.get("/api/supplier-invoices/deleted", async (req: Request, res: Response) => {
    try {
      const deleted = await storage.getSupplierInvoices({ status: "DELETED" });
      const allSuppliers = await storage.getSuppliers();
      const supplierMap = new Map(allSuppliers.map(s => [s.id, s]));
      const enriched = deleted.map(inv => ({ ...inv, supplier: supplierMap.get(inv.supplierId ?? "") ?? null }));
      res.json(enriched);
    } catch (error) {
      console.error("Error fetching deleted invoices:", error);
      res.status(500).json({ error: "Failed to fetch deleted invoices" });
    }
  });

  // Limited-field update for quick inline edits (amount, invoiceNumber, dueDate).
  // Full supplier-invoice updates go through /api/invoices/:id/status etc.
  app.patch("/api/supplier-invoices/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const allowed: Record<string, any> = {};
      const body = req.body as any;
      if (body.amount !== undefined) allowed.amount = Number(body.amount);
      if (body.invoiceNumber !== undefined) allowed.invoiceNumber = String(body.invoiceNumber);
      if (body.dueDate !== undefined) allowed.dueDate = body.dueDate;
      if (body.invoiceDate !== undefined) allowed.invoiceDate = body.invoiceDate;
      if (Object.keys(allowed).length === 0) {
        return res.status(400).json({ error: "No updatable fields provided" });
      }
      const updated = await storage.updateSupplierInvoice(id, allowed);
      if (!updated) return res.status(404).json({ error: "Invoice not found" });
      res.json(updated);
    } catch (err) {
      console.error("Error updating supplier invoice:", err);
      res.status(500).json({ error: "Failed to update invoice" });
    }
  });

  app.get("/api/supplier-invoices/quarantined", async (req: Request, res: Response) => {
    try {
      const rows = await storage.getSupplierInvoices({ status: "QUARANTINE" });
      const allSuppliers = await storage.getSuppliers();
      const supplierMap = new Map(allSuppliers.map(s => [s.id, s]));
      const enriched = rows.map(inv => ({ ...inv, supplier: supplierMap.get(inv.supplierId ?? "") ?? null }));
      res.json(enriched);
    } catch (error) {
      console.error("Error fetching quarantined invoices:", error);
      res.status(500).json({ error: "Failed to fetch quarantined invoices" });
    }
  });

  // One-shot back-fill: reclassify every stuck REVIEW / QUARANTINE invoice
  // through the new 4-way classifier. Used after the whitelist pipeline goes
  // live to clean out the backlog.
  //   INVOICE / STATEMENT  → promote to PENDING (fill amount from PDF parse)
  //   REMITTANCE / OTHER   → soft-delete
  //   no PDF / parse fails → stay as REVIEW (needs manual entry)
  // ── Store-ID resolution for newly-parsed invoice rows ──────────────────────
  // Priority: PDF-extracted storeCode → parent row's storeId → supplier history
  // (only for single-store suppliers) → null. Suppliers flagged
  // `isMultiStore` in the DB serve BOTH Sushi & Sandwich, so we refuse to guess
  // from history and leave storeId=null when the PDF doesn't say — the manager
  // assigns it. (Was a hardcoded ID set; now DB-driven via suppliers.isMultiStore.)

  async function resolveStoreIdForInvoice(opts: {
    parsedStoreCode?: string | null;
    parentStoreId?: string | null;
    supplierId?: string | null;
    storesCache?: Array<{ id: string; name: string }>;
  }): Promise<string | null> {
    const stores = opts.storesCache ?? (await storage.getStores());
    // Step 1: PDF-extracted storeCode (most authoritative)
    const code = (opts.parsedStoreCode ?? "").toString().toUpperCase();
    if (code && code !== "UNKNOWN") {
      const match = stores.find(s => (s.name ?? "").toUpperCase() === code);
      if (match) return match.id;
    }
    // Step 2: inherit parent REVIEW row's storeId
    if (opts.parentStoreId) return opts.parentStoreId;
    // Step 3: supplier history — only safe for single-store suppliers
    if (opts.supplierId) {
      const sup = await storage.getSupplier(opts.supplierId);
      if (!sup?.isMultiStore) {
        const history = await storage.getSupplierInvoices({ supplierId: opts.supplierId });
        const counts = new Map<string, number>();
        for (const h of history) {
          if (h.storeId && h.status !== "DELETED") {
            counts.set(h.storeId, (counts.get(h.storeId) ?? 0) + 1);
          }
        }
        // Only trust history if a clear majority (≥80%) points to one store.
        const total = Array.from(counts.values()).reduce((a, b) => a + b, 0);
        if (total >= 3) {
          const [topId, topCount] = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
          if (topId && topCount / total >= 0.8) return topId;
        }
      }
    }
    return null;
  }

  app.post("/api/invoices/bulk-reclassify", async (_req: Request, res: Response) => {
    try {
      const [reviews, quarantined] = await Promise.all([
        storage.getSupplierInvoices({ status: "REVIEW" }),
        storage.getSupplierInvoices({ status: "QUARANTINE" }),
      ]);
      const rows = [...reviews, ...quarantined];
      const summary = {
        total: rows.length,
        promoted: 0,
        statementExpanded: 0,
        dropped: 0,
        // Soft-deleted because the same (supplier_id, invoice_number) was
        // already in the table — these REVIEW rows are duplicate placeholders
        // for invoices that came in via multiple forwarder hops. Cleaning
        // them up clears the inbox without losing data (real row stays).
        duplicates: 0,
        needsManual: 0,
        errors: 0,
        // Diagnostic counters for auto-linked supplier resolution. Helps the
        // owner see how many of the previously-stuck rows were rescued by
        // the AI-extracted email/name fallbacks vs. needed manual link.
        linkedByName: 0,
        linkedByEmail: 0,
        // Breakdown of why rows landed in "needsManual" — useful for diagnosis
        reasons: { noPdf: 0, pdfTextEmpty: 0, aiReturnedNothing: 0, parsedButEmpty: 0, noSupplierMatch: 0 } as Record<string, number>,
      };
      const todayStr = new Date().toISOString().split("T")[0];

      // Cache suppliers once so we don't re-query per row
      const allSuppliers = await storage.getSuppliers();
      const supplierMap = new Map(allSuppliers.map(s => [s.id, s]));

      // Wraps storage.updateSupplierInvoice with the unique-constraint catch
      // that the bulk path needs. When two REVIEW rows exist for the same
      // (supplier_id, invoice_number) — typical when a single invoice was
      // forwarded multiple times — Postgres throws 23505 on the second
      // update. We soft-delete the conflicting REVIEW row (the canonical
      // PENDING/PAID/REVIEW with the same key already lives in the table)
      // and bump summary.duplicates so the toast shows a clear count.
      const tryUpdate = async (
        invId: string,
        invStatus: string,
        patch: any,
      ): Promise<"ok" | "duplicate" | "error"> => {
        try {
          await storage.updateSupplierInvoice(invId, patch);
          return "ok";
        } catch (e: any) {
          if (e?.code === "23505") {
            await storage.updateSupplierInvoice(invId, {
              status: "DELETED",
              previousStatus: invStatus,
              notes: `Duplicate of an existing invoice — auto-removed during backfill. (${e?.detail ?? "23505"})`,
            });
            console.warn(`[bulk-reclassify] ${invId}: 23505 duplicate — soft-deleted (${e?.detail ?? ""})`);
            summary.duplicates++;
            return "duplicate";
          }
          throw e;
        }
      };

      // Hint-based supplier resolver — used both as the early no-PDF rescue
      // and as the per-row resolver after parse. Pulls email/name candidates
      // from any combination of the fresh parse, the previously-stored
      // rawExtractedData, and the raw senderEmail field. Tries email matches
      // first because the AI commonly mixes seller and buyer fields, and the
      // email side is the seller's authoritative address.
      const linkSupplierFromHints = async (
        inv: { id: string; supplierId: string | null },
        raw: any,
        parsedSupplier: any,
      ): Promise<string | null> => {
        if (inv.supplierId) return inv.supplierId;
        const emailHints = [
          parsedSupplier?.supplierEmail,
          raw?.supplier?.supplierEmail,
          raw?.senderEmail,
        ].filter((e): e is string => typeof e === "string" && e.trim().length > 0);
        const nameHints = [
          parsedSupplier?.supplierName,
          raw?.supplier?.supplierName,
        ].filter((n): n is string => typeof n === "string" && n.trim().length > 0 && n !== "Unknown Supplier");
        for (const e of emailHints) {
          const m = await storage.findSupplierByEmail(e);
          if (m) {
            console.log(`[bulk-reclassify] ${inv.id}: linked by email "${e}" → ${m.name}`);
            return m.id;
          }
        }
        for (const n of nameHints) {
          const m = await storage.findSupplierByName(n);
          if (m) {
            console.log(`[bulk-reclassify] ${inv.id}: linked by name "${n}" → ${m.name}`);
            return m.id;
          }
        }
        return null;
      };

      for (const inv of rows) {
        try {
          const raw = inv.rawExtractedData as any;
          const pdfBase64: string | undefined = raw?.pdfBase64;
          if (!pdfBase64) {
            // No PDF stored — typical for forwarded notification emails
            // ("Invoice X is due" body, no attachment). Promote-to-PENDING
            // requires an amount, which we don't have here, so the row stays
            // in REVIEW. But we can still re-attach the right supplier from
            // the stored rawExtractedData hints so the row at least groups
            // under the actual seller in the inbox instead of the buyer-
            // mislabel that the original capture wrote.
            const linked = await linkSupplierFromHints(inv, raw, null);
            const patch: any = { status: "REVIEW" };
            if (linked && linked !== inv.supplierId) patch.supplierId = linked;
            const tu = await tryUpdate(inv.id, inv.status, patch);
            if (tu === "ok") {
              if (linked && linked !== inv.supplierId) summary.linkedByEmail++;
              summary.needsManual++;
              summary.reasons.noPdf++;
            }
            continue;
          }
          const buf = Buffer.from(pdfBase64, "base64");
          const pdfText = await extractPdfText(buf);
          if (!pdfText.trim()) {
            const linked = await linkSupplierFromHints(inv, raw, null);
            const patch: any = { status: "REVIEW" };
            if (linked && linked !== inv.supplierId) patch.supplierId = linked;
            const tu = await tryUpdate(inv.id, inv.status, patch);
            if (tu === "ok") {
              if (linked && linked !== inv.supplierId) summary.linkedByEmail++;
              summary.needsManual++;
              summary.reasons.pdfTextEmpty++;
            }
            continue;
          }

          const docType = await classifyDocumentForAP(pdfText);

          // Parse first, then decide — gives us a safety check against a wrong
          // classifier. If the parser finds a valid invoice with a positive
          // total, we trust the invoice data even if the classifier says
          // REMITTANCE/OTHER (this happened with Pearl Seafoods Xero invoices
          // that include a tear-off "Payment Advice" slip at the bottom).
          const supplier = inv.supplierId ? supplierMap.get(inv.supplierId) : undefined;
          const subject = raw?.subject ?? "";
          let parsedInvoices: any[] = [];
          let parsedSupplier: any = null;
          if (supplier) {
            const items = await parseInvoiceWithAI(pdfText, supplier.name, subject);
            parsedInvoices = items ?? [];
            parsedSupplier = { supplierName: supplier.name };
          } else {
            const generic = await parseInvoiceFromUnknownSender(pdfText);
            parsedInvoices = generic?.invoices ?? [];
            parsedSupplier = generic?.supplier ?? null;
          }

          const firstParsed = parsedInvoices[0];
          const parserFoundInvoice = firstParsed && (firstParsed.totalAmount > 0 || !!firstParsed.invoiceNumber);

          if ((docType === "REMITTANCE" || docType === "OTHER") && !parserFoundInvoice) {
            await storage.updateSupplierInvoice(inv.id, { status: "DELETED", previousStatus: inv.status, notes: `Reclassified as ${docType} — auto-dropped during backfill.` });
            summary.dropped++;
            continue;
          }

          if (parsedInvoices.length === 0) {
            const linked = await linkSupplierFromHints(inv, raw, parsedSupplier);
            const patch: any = { status: "REVIEW" };
            if (linked && linked !== inv.supplierId) patch.supplierId = linked;
            const tu = await tryUpdate(inv.id, inv.status, patch);
            console.warn(`[bulk-reclassify] ${inv.id} (${supplier?.name ?? "unknown"}): AI returned no invoices from ${pdfText.length} chars of text${linked ? ` — linked supplier ${linked}` : ""}`);
            if (tu === "ok") {
              if (linked && linked !== inv.supplierId) summary.linkedByEmail++;
              summary.needsManual++;
              summary.reasons.aiReturnedNothing++;
            }
            continue;
          }

          const first = parsedInvoices[0];
          if (!first || (!first.totalAmount && !first.invoiceNumber)) {
            const linked = await linkSupplierFromHints(inv, raw, parsedSupplier);
            const patch: any = { status: "REVIEW" };
            if (linked && linked !== inv.supplierId) patch.supplierId = linked;
            const tu = await tryUpdate(inv.id, inv.status, patch);
            if (tu === "ok") {
              if (linked && linked !== inv.supplierId) summary.linkedByEmail++;
              summary.needsManual++;
              summary.reasons.parsedButEmpty++;
            }
            continue;
          }

          // Resolve supplier for the happy path (item parsed, ready to
          // promote to PENDING). Same hint-pool helper.
          const resolvedSupplierId = await linkSupplierFromHints(inv, raw, parsedSupplier);

          // No supplier resolved → keep as REVIEW so the owner can attach
          // one manually instead of writing an orphaned PENDING.
          if (!resolvedSupplierId) {
            if (inv.status !== "REVIEW") await storage.updateSupplierInvoice(inv.id, { status: "REVIEW" });
            summary.needsManual++;
            summary.reasons.noSupplierMatch++;
            continue;
          }
          if (resolvedSupplierId !== inv.supplierId) {
            // Helper logged "linked by email/name" already; just bump the
            // counter so the toast adds up. A pre-existing inv.supplierId
            // is a no-op (helper short-circuits).
            if (!inv.supplierId) summary.linkedByEmail++;
          }

          // Resolve storeId from parsed PDF (or fallbacks) before patching
          const firstStoreId = await resolveStoreIdForInvoice({
            parsedStoreCode: first.storeCode,
            parentStoreId: inv.storeId,
            supplierId: resolvedSupplierId,
          });
          const patch: any = {
            status: "PENDING",
            amount: first.totalAmount ?? inv.amount,
            invoiceNumber: first.invoiceNumber || inv.invoiceNumber,
            invoiceDate: first.issueDate || inv.invoiceDate,
            dueDate: first.dueDate ?? undefined,
            rawExtractedData: { ...raw, supplier: parsedSupplier, invoices: parsedInvoices, _aiParsed: true, _reclassified: docType },
          };
          if (firstStoreId) patch.storeId = firstStoreId;
          if (resolvedSupplierId !== inv.supplierId) patch.supplierId = resolvedSupplierId;
          const tu = await tryUpdate(inv.id, inv.status, patch);
          if (tu === "ok") {
            summary.promoted++;
            console.log(`[bulk-reclassify] ${inv.id} → PENDING (amount=${first.totalAmount}, #=${first.invoiceNumber}, store=${firstStoreId ?? "unassigned"}, supplier=${resolvedSupplierId})`);
          }

          if (docType === "STATEMENT" && parsedInvoices.length > 1 && inv.supplierId) {
            const existing = await storage.getSupplierInvoices({ supplierId: inv.supplierId });
            const existingNums = new Set(existing.map(e => invoiceKey(e.invoiceNumber)));
            for (let i = 1; i < parsedInvoices.length; i++) {
              const item = parsedInvoices[i];
              if (!item.invoiceNumber || existingNums.has(invoiceKey(item.invoiceNumber))) continue;
              const itemStoreId = await resolveStoreIdForInvoice({
                parsedStoreCode: item.storeCode,
                parentStoreId: inv.storeId,
                supplierId: inv.supplierId,
              });
              try {
                await storage.createSupplierInvoice({
                  supplierId: inv.supplierId,
                  storeId: itemStoreId,
                  invoiceNumber: item.invoiceNumber,
                  invoiceDate: item.issueDate || todayStr,
                  dueDate: item.dueDate ?? undefined,
                  amount: item.totalAmount ?? 0,
                  status: "PENDING",
                  notes: `Expanded from statement during backfill reclassification.`,
                } as any);
                summary.statementExpanded++;
              } catch (e) { /* unique constraint — skip */ }
            }
          }
        } catch (e) {
          console.error(`[bulk-reclassify] ${inv.id} failed:`, e);
          summary.errors++;
        }
      }
      console.log(`[bulk-reclassify] ${JSON.stringify(summary)}`);
      res.json(summary);
    } catch (err) {
      console.error("Error bulk-reclassifying invoices:", err);
      res.status(500).json({ error: "Failed to bulk reclassify" });
    }
  });

  // ── Rejected emails (whitelist misses) ─────────────────────────────────────
  app.get("/api/rejected-emails", async (req: Request, res: Response) => {
    try {
      const reviewedParam = req.query.reviewed as string | undefined;
      const filters = reviewedParam === "true" ? { reviewed: true }
                    : reviewedParam === "false" ? { reviewed: false }
                    : undefined;
      const rows = await storage.getRejectedEmails(filters);
      res.json(rows);
    } catch (err) {
      console.error("Error fetching rejected emails:", err);
      res.status(500).json({ error: "Failed to fetch rejected emails" });
    }
  });

  // Promote a rejected email → add the sender to an existing supplier
  // (or create a new supplier) so future emails pass the whitelist.
  app.post("/api/rejected-emails/:id/promote", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const body = req.body as {
        existingSupplierId?: string;
        newSupplier?: { name: string; abn?: string; contactName?: string; address?: string; notes?: string };
      };
      const rej = await storage.getRejectedEmail(id);
      if (!rej) return res.status(404).json({ error: "Rejected email not found" });

      const email = rej.senderEmail.trim().toLowerCase();
      let supplier: any;

      if (body.existingSupplierId) {
        const existing = await storage.getSupplier(body.existingSupplierId);
        if (!existing) return res.status(404).json({ error: "Supplier not found" });
        const merged = Array.from(new Set([...(existing.contactEmails ?? []), email]));
        supplier = await storage.updateSupplier(existing.id, { contactEmails: merged, active: true });
      } else if (body.newSupplier?.name) {
        supplier = await storage.createSupplier({
          name: body.newSupplier.name,
          abn: body.newSupplier.abn || null,
          contactName: body.newSupplier.contactName || null,
          contactEmails: [email],
          address: body.newSupplier.address || null,
          notes: body.newSupplier.notes || null,
          active: true,
          isAutoPay: false,
        } as any);
      } else {
        return res.status(400).json({ error: "Provide existingSupplierId or newSupplier.name" });
      }

      await storage.markRejectedReviewed(id, true);
      console.log(`[RejectedEmails] Promoted ${email} → supplier "${supplier.name}" (${supplier.id})`);
      res.json({ supplier, rejectedId: id });
    } catch (err) {
      console.error("Error promoting rejected email:", err);
      res.status(500).json({ error: "Failed to promote rejected email" });
    }
  });

  // Recover invoice originals that were rejected because the sender wasn't
  // whitelisted yet (e.g. Pearl's daniel@ address, May–Oct 2026). Only emails
  // from senders that NOW match a supplier, with an invoice-like subject and a
  // TAX INVOICE PDF. Number must appear in both subject and PDF. Existing record
  // → attach original (amount/status untouched); no record → new PENDING invoice.
  // apply=false is a read-only preview; the UI shows it and asks to confirm.
  // Rejected inbox → recover originals (see recoverRejectedOriginals). The UI
  // always calls apply=false first, shows the numbers, then apply=true on confirm.
  app.post("/api/invoices/recover-rejected-originals", async (req: Request, res: Response) => {
    try {
      const result = await recoverRejectedOriginals(req.body?.apply === true, resolveStoreIdForInvoice);
      if (result.apply) void refreshDocStatus();
      res.json(result);
    } catch (err: any) {
      console.error("Error recovering rejected originals:", err);
      res.status(500).json({ error: err?.message ?? "Failed to recover rejected originals" });
    }
  });

  // PLAN 1-3: copy existing statement PDFs into supplier_statements. The UI
  // previews (apply=false) and writes only after the owner confirms.
  app.post("/api/statements/backfill", async (req: Request, res: Response) => {
    try {
      const result = await backfillStatements(req.body?.apply === true);
      if (result.apply) void refreshDocStatus();
      res.json(result);
    } catch (err: any) {
      console.error("Error backfilling statements:", err);
      res.status(500).json({ error: err?.message ?? "Failed to backfill statements" });
    }
  });

  // PLAN 1-5: extract invoice line items. The UI previews (apply=false) and
  // writes only after the owner confirms; after that first run the 15-minute
  // sweep keeps new invoices up to date on its own.
  app.post("/api/invoices/line-items/backfill", async (req: Request, res: Response) => {
    try {
      res.json(await sweepLineItems(req.body?.apply === true));
    } catch (err: any) {
      console.error("Error extracting line items:", err);
      res.status(500).json({ error: err?.message ?? "Failed to extract line items" });
    }
  });

  // PLAN 1-6: statement ↔ ledger cross-check (read-only)
  app.get("/api/statements/reconciliation", async (_req: Request, res: Response) => {
    try {
      res.json(await reconcileStatements());
    } catch (err: any) {
      console.error("Error reconciling statements:", err);
      res.status(500).json({ error: err?.message ?? "Failed to reconcile statements" });
    }
  });

  app.get("/api/statements/:id/pdf", async (req: Request, res: Response) => {
    try {
      const r = ((await db.execute(sql`SELECT pdf_base64 FROM supplier_statements WHERE id = ${req.params.id}`)) as any).rows[0];
      if (!r) return res.status(404).json({ error: "Statement not found" });
      const buf = Buffer.from(r.pdf_base64, "base64");
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="statement-${req.params.id}.pdf"`);
      res.setHeader("Content-Length", buf.length);
      return res.send(buf);
    } catch (err) {
      console.error("Error serving statement PDF:", err);
      return res.status(500).json({ error: "Failed to serve PDF" });
    }
  });

  // Invoices that arrived as a body link only (Total Equipment): fetch the PDF,
  // attach it, set the store from "Bill To". GET counts (no download); POST
  // previews (apply=false, downloads) or applies after the owner confirms.
  app.get("/api/invoices/linked-pdf/backfill", async (_req: Request, res: Response) => {
    try {
      const r = await db.execute(sql`SELECT count(*)::int n FROM supplier_invoices
        WHERE status <> 'DELETED' AND coalesce(length(raw_extracted_data->>'pdfBase64'), 0) < 100
          AND raw_extracted_data->>'body' ~* 'https://[^[:space:]]+\.pdf'`);
      res.json({ count: (r as any).rows[0].n });
    } catch (err: any) {
      res.status(500).json({ error: err?.message ?? "Failed" });
    }
  });
  app.post("/api/invoices/linked-pdf/backfill", async (req: Request, res: Response) => {
    try {
      const stores = await storage.getStores();
      res.json(await backfillLinkedPdfs(req.body?.apply === true, {
        db, sql, extractText: extractPdfText,
        resolveStore: (t) => resolveStoreFromAliases(t, stores as any),
        storeName: (id) => stores.find(s => s.id === id)?.name ?? null,
        update: (id, patch) => storage.updateSupplierInvoice(id, patch),
      }));
    } catch (err: any) {
      console.error("Error backfilling linked PDFs:", err);
      res.status(500).json({ error: err?.message ?? "Failed to fetch linked PDFs" });
    }
  });

  // Rejected mail with a PDF from a known supplier's company domain — the Pearl
  // case (invoices from daniel@ while only accounts@ was whitelisted, unseen for
  // five months). Free-mail domains are ignored: they say nothing about the company.
  app.get("/api/rejected-emails/supplier-domain-alerts", async (_req: Request, res: Response) => {
    try {
      const r = await db.execute(sql`
        WITH dom AS (
          SELECT DISTINCT s.id, s.name, lower(split_part(e, '@', 2)) d
          FROM suppliers s, unnest(s.contact_emails) e
          WHERE s.active AND split_part(e, '@', 2) <> ''
            AND lower(split_part(e, '@', 2)) NOT IN ('gmail.com','hotmail.com','outlook.com','yahoo.com','icloud.com','live.com','bigpond.com','xero.com','post.xero.com'))
        SELECT dom.id AS supplier_id, dom.name AS supplier_name, r.sender_email, count(*)::int n,
               max(r.received_at) last_at, (array_agg(r.subject ORDER BY r.received_at DESC))[1] last_subject
        FROM rejected_emails r JOIN dom ON lower(split_part(r.sender_email, '@', 2)) = dom.d
        WHERE NOT r.reviewed AND r.raw_payload::text ILIKE '%application/pdf%'
        GROUP BY 1, 2, 3 ORDER BY n DESC`);
      res.json((r as any).rows);
    } catch (err: any) {
      console.error("Error building supplier-domain alerts:", err);
      res.status(500).json({ error: err?.message ?? "Failed" });
    }
  });

  // ── Product catalogue (stage A) — ADMIN-only by default (no route-key mapping) ──
  app.get("/api/products", async (req: Request, res: Response) => {
    try {
      res.json(await listProducts({
        supplierId: typeof req.query.supplierId === "string" && req.query.supplierId ? req.query.supplierId : undefined,
        q: typeof req.query.q === "string" ? req.query.q : undefined,
        includeHidden: req.query.includeHidden === "true",
        includeFees: req.query.includeFees === "true",
        storeId: typeof req.query.storeId === "string" && req.query.storeId ? req.query.storeId : undefined,
      }));
    } catch (err: any) { console.error("Error listing products:", err); res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.get("/api/products/:id/prices", async (req: Request, res: Response) => {
    try { res.json(await productHistory(req.params.id)); }
    catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  // first fill is previewed (apply=false) and confirmed by the owner; afterwards the 15-min sync keeps it current
  app.post("/api/products/sync", async (req: Request, res: Response) => {
    try { res.json(await syncProducts(req.body?.apply === true)); }
    catch (err: any) { console.error("Error syncing products:", err); res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.post("/api/products", async (req: Request, res: Response) => {
    try {
      const b = req.body ?? {};
      if (typeof b.supplierId !== "string" || typeof b.name !== "string" || !b.name.trim()) return res.status(400).json({ error: "supplierId and name are required" });
      const price = b.price === "" || b.price == null ? null : Number(b.price);
      if (price != null && !(price >= 0)) return res.status(400).json({ error: "price must be a number ≥ 0" });
      const id = await createManualProduct({ supplierId: b.supplierId, name: b.name.trim(), unit: b.unit || null, brand: b.brand || null, price, priceDate: b.priceDate || null, note: b.note || null, storeId: typeof b.storeId === "string" && b.storeId ? b.storeId : null });
      res.json({ id });
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed" }); }
  });
  app.patch("/api/products/:id", async (req: Request, res: Response) => {
    try {
      const b = req.body ?? {};
      if (b.kind !== undefined && b.kind !== "goods" && b.kind !== "fee") return res.status(400).json({ error: "kind must be goods or fee" });
      // conv: staff unit vs supplier unit vs invoice unit (all or nothing; staffPer empty = off)
      const pos = (v: any) => (v === null || v === "" || v === undefined ? null : Number(v) > 0 && Number(v) < 1000 ? Number(v) : NaN);
      const conv = b.conv === undefined ? undefined : {
        staffUnit: String(b.conv?.staffUnit ?? "").trim().slice(0, 30) || null, staffPer: pos(b.conv?.staffPer),
        orderUnit: String(b.conv?.orderUnit ?? "").trim().slice(0, 30) || null, weighed: b.conv?.weighed === true, unitKg: pos(b.conv?.unitKg) };
      if (conv && (Number.isNaN(conv.staffPer) || Number.isNaN(conv.unitKg) || (conv.staffPer && !conv.staffUnit) || (conv.weighed && conv.staffPer && !conv.unitKg)))
        return res.status(400).json({ error: "Staff unit needs a name and a number above 0; weighed items need the usual kg" });
      await updateProduct(req.params.id, {
        sku: b.sku === undefined ? undefined : (String(b.sku ?? "").trim().slice(0, 60) || null),
        conv: conv as any,
        name: typeof b.name === "string" && b.name.trim() ? b.name.trim() : undefined,
        nickname: b.nickname === undefined ? undefined : (String(b.nickname ?? "").trim() || null),
        brand: b.brand === undefined ? undefined : (b.brand || null),
        unit: b.unit === undefined ? undefined : (b.unit || null),
        hidden: typeof b.hidden === "boolean" ? b.hidden : undefined,
        kind: b.kind,
        groupId: b.groupId === undefined ? undefined : (b.groupId || null),
        // pack: {qty, unit} sets the owner's size; null goes back to the size read from the name
        pack: b.pack === undefined ? undefined
          : b.pack === null ? null
          : (Number(b.pack.qty) > 0 && ["kg", "L", "ea"].includes(b.pack.unit) ? { qty: Number(b.pack.qty), unit: b.pack.unit } : undefined),
      });
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.get("/api/product-groups", async (req: Request, res: Response) => {
    try { res.json(await listGroups(typeof req.query.storeId === "string" && req.query.storeId ? req.query.storeId : undefined)); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.get("/api/product-groups/suggestions", async (req: Request, res: Response) => {
    try { res.json(await suggestGroups(typeof req.query.storeId === "string" && req.query.storeId ? req.query.storeId : undefined)); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  // Gmail inbox (owner only): connect, status, poll now, backfill mail Cloudmailin dropped as too big
  const ownerOnly = (req: Request, res: Response) => { if (req.user?.role !== "ADMIN") { res.status(403).json({ error: "FORBIDDEN_ADMIN_ONLY" }); return false; } return true; };
  app.get("/api/gmail/status", async (req: Request, res: Response) => {
    if (!ownerOnly(req, res)) return;
    try { res.json(await gmailStatus()); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.post("/api/gmail/connect", async (req: Request, res: Response) => {
    if (!ownerOnly(req, res)) return;
    if (!gmailConfigured()) return res.status(400).json({ error: "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are not set on the server" });
    res.json({ url: gmailAuthUrl() });
  });
  app.post("/api/gmail/disconnect", async (req: Request, res: Response) => {
    if (!ownerOnly(req, res)) return;
    try { await gmailDisconnect(); res.json({ ok: true }); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.post("/api/gmail/poll", async (req: Request, res: Response) => {
    if (!ownerOnly(req, res)) return;
    try { res.json(await pollGmail()); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.post("/api/gmail/backfill", async (req: Request, res: Response) => {
    if (!ownerOnly(req, res)) return;
    const since = typeof req.body?.since === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.body.since) ? req.body.since : "2026-05-01";
    try { res.json(await backfillGmail(since, req.body?.apply === true)); } catch (err: any) { console.error("Gmail backfill failed:", err); res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  // Google sends the owner back here after "allow" (no app login on this hop: the one-time state proves it came from our button)
  app.get("/api/auth/gmail/callback", async (req: Request, res: Response) => {
    const back = (q: string) => res.redirect(`/admin/accounts-payable?${q}`);
    if (typeof req.query.error === "string") return back(`gmail=denied`);
    try { const email = await gmailCallback(String(req.query.code ?? ""), String(req.query.state ?? "")); back(`gmail=connected&email=${encodeURIComponent(email)}`); }
    catch (err: any) { console.error("Gmail connect failed:", err); back(`gmail=failed&reason=${encodeURIComponent(err?.message ?? "failed")}`); }
  });

  // Ordering (C-1/2). Managers only for their own stores.
  // store / order: anyone working there · usage (Settings): Access Control row "Ordering – Settings". ADMIN passes all.
  const orderGate = async (req: Request, need: "store" | "order" | "usage" | "send"): Promise<string | null> => {
    if (req.user?.role === "ADMIN") return null;
    if (!req.user || !(req.user.allowedStoreIds ?? []).includes(req.params.storeId)) return "FORBIDDEN_STORE";
    if (need === "store") return null;
    const p = orderingPerms(req.user);
    if (need === "send") return p.canOrder && (await canSendOrders(req.user, req.params.storeId)) ? null : "NO_SEND_PERMISSION"; // the store's "Who can send" list
    return (need === "order" ? p.canOrder : p.canSetUsage) ? null : need === "order" ? "NO_ORDER_PERMISSION" : "NO_USAGE_PERMISSION";
  };
  const optNum = (v: any) => (v === null || v === "" || v === undefined ? null : Number(v));
  app.get("/api/ordering/:storeId", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "store"); if (deny) return res.status(403).json({ error: deny });
    try { res.json({ ...(await orderingSheet(req.params.storeId)), perms: { ...orderingPerms(req.user!), canSend: await canSendOrders(req.user!, req.params.storeId) } }); } catch (err: any) { console.error("Error building ordering sheet:", err); res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.put("/api/ordering/:storeId/usage", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "usage"); if (deny) return res.status(403).json({ error: deny });
    const term = optNum(req.body?.termWeekly), hol = optNum(req.body?.holidayWeekly);
    if (typeof req.body?.productId !== "string" || [term, hol].some(v => v !== null && !(v >= 0 && v < 100000))) return res.status(400).json({ error: "productId and weekly amounts ≥ 0 are required" });
    try { await setUsage(req.params.storeId, req.body.productId, term, hol); res.json({ ok: true }); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.put("/api/ordering/:storeId/stock", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "store"); if (deny) return res.status(403).json({ error: deny });
    const qty = optNum(req.body?.qty);
    if (typeof req.body?.productId !== "string" || (qty !== null && !(qty >= 0 && qty < 100000))) return res.status(400).json({ error: "productId and qty ≥ 0 (or null to clear) are required" });
    try { res.json(await setStock(req.params.storeId, req.body.productId, qty, req.user?.id ?? null)); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.put("/api/ordering/:storeId/pin", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "store"); if (deny) return res.status(403).json({ error: deny });
    if (typeof req.body?.productId !== "string") return res.status(400).json({ error: "productId is required" });
    try { await pinItem(req.params.storeId, req.body.productId); res.json({ ok: true }); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  // product photo: anyone working at the store (phone shrinks it first)
  const photoUpload = multer({ storage: multer.diskStorage({ destination: uploadDir,
      filename: (_req, file, cb) => cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}-product.${file.mimetype.split("/")[1]}`) }), limits: { fileSize: 8 * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) => cb(null, ["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) });
  app.post("/api/ordering/:storeId/photo", (req, res, next) => photoUpload.single("file")(req, res, err => err ? res.status(400).json({ error: err.message }) : next()), async (req: Request, res: Response) => {
    const drop = () => { if (req.file) fs.promises.unlink(req.file.path).catch(() => {}); };
    const deny = await orderGate(req, "store"); if (deny) { drop(); return res.status(403).json({ error: deny }); }
    if (!req.file || typeof req.body?.productId !== "string") { drop(); return res.status(400).json({ error: "productId and a JPEG/PNG/WebP photo are required" }); }
    const url = `/uploads/${req.file.filename}`;
    try { if (!(await setPhoto(req.body.productId, url))) { drop(); return res.status(404).json({ error: "No such product" }); } res.json({ photoUrl: url }); }
    catch (err: any) { drop(); res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.put("/api/ordering/:storeId/cover", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "usage"); if (deny) return res.status(403).json({ error: deny });
    const weeks = Number(req.body?.coverWeeks);
    if (typeof req.body?.supplierId !== "string" || !(weeks > 0 && weeks <= 12)) return res.status(400).json({ error: "supplierId and coverWeeks (0-12] are required" });
    try { await setCoverWeeks(req.params.storeId, req.body.supplierId, weeks); res.json({ ok: true }); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.put("/api/ordering/:storeId/order-days", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "usage"); if (deny) return res.status(403).json({ error: deny });
    const days = req.body?.days;
    if (typeof req.body?.supplierId !== "string" || !Array.isArray(days) || !days.every((d: any) => Number.isInteger(d) && d >= 0 && d <= 6))
      return res.status(400).json({ error: "supplierId and days (weekday numbers 0-6) are required" });
    try { await setOrderDays(req.params.storeId, req.body.supplierId, Array.from(new Set<number>(days)).sort(), req.body?.kind === "order" ? "order" : "delivery"); res.json({ ok: true }); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  // the store's name on orders (no supplierId), or at a supplier our customer number / WhatsApp link for questions (field: "whatsapp"); empty clears
  app.put("/api/ordering/:storeId/order-ident", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "usage"); if (deny) return res.status(403).json({ error: deny });
    const b = req.body ?? {}, v = typeof b.value === "string" ? b.value.trim().slice(0, 200) : "";
    if (b.supplierId != null && typeof b.supplierId !== "string") return res.status(400).json({ error: "supplierId must be text" });
    const wa = b.field === "whatsapp", link = wa && v ? whatsappLink(v) : null;
    if (wa && (!b.supplierId || (v && !link))) return res.status(400).json({ error: "A WhatsApp link must start with https://chat.whatsapp.com/ or https://wa.me/" });
    const show = b.field === "short" || b.field === "about"; // how the phone order screen shows this supplier
    if (show && !b.supplierId) return res.status(400).json({ error: "supplierId is required" });
    try { await setOrderIdent(req.params.storeId, b.supplierId ?? null, wa ? link : (show ? v.slice(0, 40) : v) || null, wa ? "whatsapp" : show ? b.field : "account"); res.json({ ok: true }); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  // how this store orders from a supplier; the password is write-only
  app.put("/api/ordering/:storeId/order-method", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "usage"); if (deny) return res.status(403).json({ error: deny });
    const b = req.body ?? {};
    const str = (v: any) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 300) : null);
    const method = b.method == null || b.method === "" ? null : String(b.method);
    if (typeof b.supplierId !== "string" || (method && !(ORDER_METHODS as readonly string[]).includes(method)))
      return res.status(400).json({ error: "supplierId and a method (sms, website, email, ordermentum) are required" });
    const target = method === "sms" || method === "email" || method === "website" ? str(b.target) : null;
    if (target && method === "email" && !validEmail(target)) return res.status(400).json({ error: "Not an email address" });
    if (target && method === "sms" && !/^\+?[\d\s()-]{8,20}$/.test(target)) return res.status(400).json({ error: "Not a phone number" });
    const login = method === "website" || method === "ordermentum" ? str(b.login) : null;
    const password = method === "website" || method === "ordermentum" ? (typeof b.password === "string" ? b.password.slice(0, 200) : undefined) : "";
    try {
      await setOrderMethod(req.params.storeId, b.supplierId, { method, target, login, password });
      if (password && robotSiteOf(target)) await resumeLogin(robotSiteOf(target)!); // a new password lifts the pause after failed logins
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  // the supplier's minimum order and freight rule (ex GST); empty clears
  app.put("/api/ordering/:storeId/order-min", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "usage"); if (deny) return res.status(403).json({ error: deny });
    const b = req.body ?? {};
    const amt = (v: any) => (v == null || v === "" ? null : Number(v));
    const m = { minOrder: amt(b.minOrder), freightBelow: amt(b.freightBelow), freightFee: amt(b.freightFee) };
    if (typeof b.supplierId !== "string" || Object.values(m).some(v => v != null && !(v >= 0 && v <= 100000)))
      return res.status(400).json({ error: "supplierId and amounts (0 or more) are required" });
    try { await setOrderMin(req.params.storeId, b.supplierId, m); res.json({ ok: true }); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  // C-3: order email per supplier (owner sets it), preview, send, history
  app.put("/api/ordering/supplier/:supplierId/email", async (req: Request, res: Response) => {
    if (req.user?.role !== "ADMIN") return res.status(403).json({ error: "FORBIDDEN_ADMIN_ONLY" });
    const email = typeof req.body?.email === "string" ? req.body.email.trim() : "";
    if (email && !validEmail(email)) return res.status(400).json({ error: "Not an email address" });
    try { await setOrderEmail(req.params.supplierId, email || null); res.json({ ok: true }); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  // C: a send Crew holds back (busy, or an order for the same delivery exists and the person has not chosen for the state as it is) answers 409 with the verdict; the screen shows it and nothing was saved
  const sendFail = (res: Response, err: any) => res.status(err instanceof OrderHeld ? 409 : 400).json({ error: err?.message ?? "Failed", ...(err instanceof OrderHeld ? { live: err.live } : {}) });
  const liveOf = (req: Request, input: { supplierId: string; deliverOn: string | null }) => orderMeets(req.params.storeId, input.supplierId, input.deliverOn);
  const orderInput = (b: any): { supplierId: string; lines: OrderLineInput[]; note: string | null; deliverOn: string | null; /** an order for the same delivery exists: what the person chose, and the state they were shown (shared/orderLive) */ answer: Answer | null } | null => {
    if (typeof b?.supplierId !== "string" || !Array.isArray(b?.lines) || b.lines.length > 300) return null;
    const lines: OrderLineInput[] = [];
    for (const l of b.lines) {
      const qty = Number(l?.qty), stock = optNum(l?.stock);
      if (typeof l?.productId !== "string" || !(qty >= 0 && qty < 100000) || (stock !== null && !(stock >= 0 && stock < 100000))) return null;
      lines.push({ productId: l.productId, qty, stock });
    }
    // "Deliver on": a real day from today to three weeks ahead, or none
    const day = b.deliverOn == null || b.deliverOn === "" ? null : String(b.deliverOn);
    if (day !== null) {
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(new Date()), t = Date.parse(`${day}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(t) || day < today || t - Date.parse(`${today}T00:00:00Z`) > 21 * 86400000) return null;
    }
    return { supplierId: b.supplierId, lines, note: typeof b.note === "string" ? b.note.slice(0, 2000) : null, deliverOn: day,
      answer: ["combine", "replace", "extra"].includes(b.answer?.how) && typeof b.answer.id === "string" && typeof b.answer.stamp === "string" ? { how: b.answer.how, id: b.answer.id, stamp: b.answer.stamp } : null };
  };
  // an order now exists in Crew (sent, waiting, or failed with "Try again"): its supplier's basket empties. A cancelled-unplaced order puts it back
  const left = async <T,>(req: Request, input: { supplierId: string; lines: OrderLineInput[] }, run: () => Promise<T>): Promise<T> => {
    if (await autoJustSent(req.params.storeId, input.supplierId)) throw new Error("This basket was sent automatically a moment ago — look under Recent orders before sending again"); // never two orders in the same minute
    const r = await run();
    const id = (r as any)?.id; if (typeof id === "string") await basketSent(req.params.storeId, input.supplierId, id, input.lines, req.user?.id ?? null).catch(e => console.error("basket not cleared:", e));
    return r;
  };
  // the shared basket: anyone working at the store sets an item's amount (one number per item, last write wins)
  app.put("/api/ordering/:storeId/basket", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "order"); if (deny) return res.status(403).json({ error: deny });
    const qty = optNum(req.body?.qty);
    if (typeof req.body?.productId !== "string" || (qty !== null && !(qty >= 0 && qty < 100000))) return res.status(400).json({ error: "productId and qty ≥ 0 are required" });
    try { res.json(await setBasket(req.params.storeId, req.body.productId, qty, req.user?.id ?? null, typeof req.body?.day === "string" ? req.body.day : "")); } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed" }); }
  });
  // send ahead: open the basket of a later delivery day (the standing order goes into it)
  app.put("/api/ordering/:storeId/basket/open", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "order"); if (deny) return res.status(403).json({ error: deny });
    if (typeof req.body?.supplierId !== "string" || typeof req.body?.day !== "string") return res.status(400).json({ error: "supplierId and day are required" });
    try { res.json(await openBasket(req.params.storeId, req.body.supplierId, req.body.day)); } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed" }); }
  });
  // standing order: an item's amount per delivery weekday {amounts: {"1": 4, "4": 6}} — the owner and the store's senders
  app.put("/api/ordering/:storeId/standing", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "send"); if (deny) return res.status(403).json({ error: deny });
    if (typeof req.body?.productId !== "string" || !req.body?.amounts || typeof req.body.amounts !== "object") return res.status(400).json({ error: "productId and amounts are required" });
    try { res.json(await setStanding(req.params.storeId, req.body.productId, req.body.amounts)); } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed" }); }
  });
  // the standing order itself off / on again {supplierId, paused} — the same people as its amounts
  app.put("/api/ordering/:storeId/standing/paused", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "send"); if (deny) return res.status(403).json({ error: deny });
    if (typeof req.body?.supplierId !== "string" || typeof req.body?.paused !== "boolean") return res.status(400).json({ error: "supplierId and paused are required" });
    try { res.json(await setStandingPaused(req.params.storeId, req.body.supplierId, req.body.paused, req.user?.id ?? null)); } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed" }); }
  });
  // one delivery day of the standing order skipped / put back {supplierId, day, skip} — the same people
  app.put("/api/ordering/:storeId/standing/skip", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "send"); if (deny) return res.status(403).json({ error: deny });
    if (typeof req.body?.supplierId !== "string" || typeof req.body?.day !== "string" || typeof req.body?.skip !== "boolean") return res.status(400).json({ error: "supplierId, day and skip are required" });
    try { res.json(await setStandingSkip(req.params.storeId, req.body.supplierId, req.body.day, req.body.skip, req.user?.id ?? null)); } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed" }); }
  });
  // who can send orders at this store — the owner's list
  // ── notifications: a person's own inbox and their own phones (the login decides whose) ──
  app.get("/api/notify", async (req: Request, res: Response) => {
    if (!req.user) return res.status(401).json({ error: "AUTH_REQUIRED" });
    try { res.json(await inbox(req.user.id)); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.post("/api/notify/read", async (req: Request, res: Response) => {
    if (!req.user) return res.status(401).json({ error: "AUTH_REQUIRED" });
    try { await markRead(req.user.id, typeof req.body?.id === "string" ? req.body.id : undefined); res.json({ ok: true }); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.post("/api/notify/subscribe", async (req: Request, res: Response) => {
    if (!req.user) return res.status(401).json({ error: "AUTH_REQUIRED" });
    try { (await subscribe(req.user.id, req.body, typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : null)) ? res.json({ ok: true }) : res.status(400).json({ error: "Not a push subscription" }); }
    catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.post("/api/notify/unsubscribe", async (req: Request, res: Response) => {
    if (!req.user) return res.status(401).json({ error: "AUTH_REQUIRED" });
    try { if (typeof req.body?.endpoint === "string") await unsubscribe(req.user.id, req.body.endpoint); res.json({ ok: true }); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.post("/api/notify/test", async (req: Request, res: Response) => {
    if (!req.user) return res.status(401).json({ error: "AUTH_REQUIRED" });
    try { res.json(await testPush(req.user.id, String(req.body?.endpoint ?? ""))); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  // ── notification settings (owner only — /api/notify is open to every signed-in person, so each of these checks) ──
  app.get("/api/notify/rules/:storeId", async (req: Request, res: Response) => {
    if (req.user?.role !== "ADMIN") return res.status(403).json({ error: "FORBIDDEN_ADMIN_ONLY" });
    try { res.json({ ...(await storeRules(req.params.storeId)), whatsappLive: await whatsappLive() }); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  // one situation's rule, or kind "_store" for the quiet hours and the daily cap. Only what the situation allows is saved.
  app.put("/api/notify/rules/:storeId/:kind", async (req: Request, res: Response) => {
    if (req.user?.role !== "ADMIN") return res.status(403).json({ error: "FORBIDDEN_ADMIN_ONLY" });
    try { (await saveRule(req.params.storeId, req.params.kind, req.body)) ? res.json({ ok: true }) : res.status(400).json({ error: "This choice is not allowed for this notification" }); }
    catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  // "Send me a test": to the owner's own phones / mobile only
  app.post("/api/notify/rules-test", async (req: Request, res: Response) => {
    if (req.user?.role !== "ADMIN") return res.status(403).json({ error: "FORBIDDEN_ADMIN_ONLY" });
    try { res.json(await testRule(req.user.id, req.body?.how)); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.get("/api/ordering/:storeId/senders", async (req: Request, res: Response) => {
    if (req.user?.role !== "ADMIN") return res.status(403).json({ error: "FORBIDDEN_ADMIN_ONLY" });
    try { res.json(await senderList(req.params.storeId)); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.put("/api/ordering/:storeId/senders", async (req: Request, res: Response) => {
    if (req.user?.role !== "ADMIN") return res.status(403).json({ error: "FORBIDDEN_ADMIN_ONLY" });
    if (typeof req.body?.employeeId !== "string" || typeof req.body?.on !== "boolean") return res.status(400).json({ error: "employeeId and on are required" });
    try { await setSender(req.params.storeId, req.body.employeeId, req.body.on); res.json({ ok: true }); } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed" }); }
  });
  app.post("/api/ordering/:storeId/preview", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "order"); if (deny) return res.status(403).json({ error: deny });
    const input = orderInput(req.body); if (!input) return res.status(400).json({ error: "supplierId and lines [{productId, qty ≥ 0}] are required" });
    try { const m = await buildOrderEmail(req.params.storeId, input.supplierId, input.lines, input.note, req.user?.id ?? null, input.deliverOn); res.json({ to: m.to, subject: m.subject, body: m.body, live: await liveOf(req, input) }); }
    catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed" }); }
  });
  app.post("/api/ordering/:storeId/send", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "send"); if (deny) return res.status(403).json({ error: deny });
    const input = orderInput(req.body); if (!input) return res.status(400).json({ error: "supplierId and lines [{productId, qty ≥ 0}] are required" });
    try { res.json(await left(req, input, () => sendOrder(req.params.storeId, input.supplierId, input.lines, input.note, req.user?.id ?? null, sendPlainEmail, input.deliverOn, input.answer))); }
    catch (err: any) { sendFail(res, err); }
  });
  // owner only: the same email, to the company mailbox instead of the supplier; no order is recorded
  app.post("/api/ordering/:storeId/test-email", async (req: Request, res: Response) => {
    if (req.user?.role !== "ADMIN") return res.status(403).json({ error: "FORBIDDEN_ADMIN_ONLY" });
    const input = orderInput(req.body); if (!input) return res.status(400).json({ error: "supplierId and lines [{productId, qty ≥ 0}] are required" });
    try {
      const m = await buildOrderEmail(req.params.storeId, input.supplierId, input.lines, input.note, req.user?.id ?? null, input.deliverOn), to = process.env.SMTP_USER;
      if (!to) throw new Error("SMTP_USER is not configured");
      await sendPlainEmail({ to, subject: `[TEST] ${m.subject}`, text: m.body }); res.json({ to });
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed" }); }
  });
  // a failed email / text order: send the same text again, or drop it
  app.post("/api/ordering/:storeId/orders/:orderId/again", async (req: Request, res: Response) => {
    const deny = await orderGate(req, req.body?.drop === true ? "order" : "send"); if (deny) return res.status(403).json({ error: deny });
    try {
      const r = await retryOrder(req.params.storeId, req.params.orderId, req.body?.drop === true, sendPlainEmail, (to, text, ref) => sendSms(to, text, "order", ref));
      r ? res.json(r) : res.status(409).json({ error: "This order can't be sent again now" });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  // text-message orders from Crew's own number
  app.post("/api/ordering/:storeId/preview-sms", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "order"); if (deny) return res.status(403).json({ error: deny });
    const input = orderInput(req.body); if (!input) return res.status(400).json({ error: "supplierId and lines [{productId, qty ≥ 0}] are required" });
    try { res.json({ ...(await previewOrderSms(req.params.storeId, input.supplierId, input.lines, input.note, req.user?.id ?? null, input.deliverOn)), live: await liveOf(req, input) }); }
    catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed" }); }
  });
  app.post("/api/ordering/:storeId/send-sms", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "send"); if (deny) return res.status(403).json({ error: deny });
    const input = orderInput(req.body); if (!input) return res.status(400).json({ error: "supplierId and lines [{productId, qty ≥ 0}] are required" });
    try { res.json(await left(req, input, () => sendOrderSms(req.params.storeId, input.supplierId, input.lines, input.note, req.user?.id ?? null, (to, text, ref) => sendSms(to, text, "order", ref), input.deliverOn, input.answer))); }
    catch (err: any) { sendFail(res, err); }
  });
  // the manager copied the order into Ordermentum / a text: keep it for invoice matching
  app.post("/api/ordering/:storeId/record", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "send"); if (deny) return res.status(403).json({ error: deny });
    const input = orderInput(req.body); if (!input) return res.status(400).json({ error: "supplierId and lines [{productId, qty ≥ 0}] are required" });
    try { res.json(await left(req, input, () => sendOrder(req.params.storeId, input.supplierId, input.lines, input.note, req.user?.id ?? null, null, input.deliverOn, input.answer))); }
    catch (err: any) { sendFail(res, err); }
  });
  // website orders: staff queue it, the Mac order robot fills the supplier's cart, staff place it after checking
  app.post("/api/ordering/:storeId/robot", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "send"); if (deny) return res.status(403).json({ error: deny });
    const input = orderInput(req.body); if (!input) return res.status(400).json({ error: "supplierId and lines [{productId, qty ≥ 0}] are required" });
    try { res.json(await left(req, input, () => queueRobotOrder(req.params.storeId, input.supplierId, input.lines, input.note, req.user?.id ?? null, req.user?.role === "ADMIN", input.deliverOn, input.answer))); }
    catch (err: any) { sendFail(res, err); }
  });
  // a person closes a robot order: placed on the site / back to the robot / cancel (reason required)
  app.put("/api/ordering/:storeId/orders/:orderId/resolve", async (req: Request, res: Response) => {
    const deny = await orderGate(req, ["retry", "placed_phone"].includes(req.body?.action) ? "send" : "order"); if (deny) return res.status(403).json({ error: deny }); // "Ordered by phone" records an order as placed: the store's senders
    const action = req.body?.action, reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 300) : "";
    // "Ordered on site" is the owner's: staff do not go into supplier sites (owner, 2026-12-04)
    if (["placed", "placed_sure", "candidate_yes", "candidate_no"].includes(action) && req.user?.role !== "ADMIN") // D: "is this the order?" is the owner's question too return res.status(403).json({ error: "Only the owner can mark an order as placed on the supplier's site" });
    if (action === "supplier_cancelled" && req.user?.role !== "ADMIN") return res.status(403).json({ error: "Only the owner can record that the supplier cancelled an order" });
    // a retry may name another delivery day: a real day from today on
    const day = action === "retry" && typeof req.body?.deliverOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.body.deliverOn) && !Number.isNaN(Date.parse(req.body.deliverOn))
      && req.body.deliverOn >= new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(new Date()) ? req.body.deliverOn as string
      : action === "retry" && req.body?.deliverOn === null ? null : undefined; // null = send again with no day ("No particular day"); absent = keep the order's day
    if (!["placed", "placed_sure", "placed_phone", "retry", "cancel", "cleared", "supplier_cancelled", "candidate_yes", "candidate_no"].includes(action) || (["cancel", "supplier_cancelled"].includes(action) && !reason)) return res.status(400).json({ error: "action placed|retry|cancel|cleared|supplier_cancelled (cancelling needs a reason)" });
    try { const r = action === "supplier_cancelled" ? await supplierCancelled(req.params.storeId, req.params.orderId, reason, typeof req.body?.orderNo === "string" ? req.body.orderNo.trim().slice(0, 60) : "") : await resolveRobotOrder(req.params.storeId, req.params.orderId, action, reason || null, day, typeof req.body?.candidateNo === "string" ? req.body.candidateNo.slice(0, 60) : undefined); r === true ? res.json({ ok: true }) : res.status(409).json({ error: r || "This order can't be changed now" }); }
    catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  // the owner records that the supplier moved a placed order's delivery day — Crew's record only
  app.put("/api/ordering/:storeId/orders/:orderId/delivery-day", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "order"); if (deny) return res.status(403).json({ error: deny });
    if (req.user?.role !== "ADMIN") return res.status(403).json({ error: "Only the owner can change an order's delivery day" });
    const day = req.body?.day;
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) return res.status(400).json({ error: "day must be YYYY-MM-DD" });
    try { (await setDeliveryDay(req.params.storeId, req.params.orderId, day, "owner")) ? res.json({ ok: true }) : res.status(409).json({ error: "Only a placed order's delivery day can be changed" }); }
    catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.put("/api/ordering/:storeId/robot-staff", async (req: Request, res: Response) => {
    if (req.user?.role !== "ADMIN") return res.status(403).json({ error: "FORBIDDEN_ADMIN_ONLY" });
    if (typeof req.body?.supplierId !== "string" || typeof req.body?.on !== "boolean") return res.status(400).json({ error: "supplierId and on are required" });
    try { await setRobotStaff(req.params.storeId, req.body.supplierId, req.body.on); res.json({ ok: true }); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.put("/api/ordering/:storeId/delivery-rule", async (req: Request, res: Response) => {
    if (req.user?.role !== "ADMIN") return res.status(403).json({ error: "FORBIDDEN_ADMIN_ONLY" });
    const cutoff = req.body?.cutoff == null || req.body.cutoff === "" ? null : String(req.body.cutoff);
    if (typeof req.body?.supplierId !== "string" || typeof req.body?.nextOnly !== "boolean" || (cutoff !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(cutoff))) return res.status(400).json({ error: "supplierId, nextOnly and an HH:MM cutoff are required" });
    try { await setDeliveryRule(req.params.storeId, req.body.supplierId, req.body.nextOnly, cutoff); res.json({ ok: true }); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  // basket stage 2 — owner: reminder time, automatic-send time and switch, "placed orders cannot be cancelled"
  app.put("/api/ordering/:storeId/auto-rule", async (req: Request, res: Response) => {
    if (req.user?.role !== "ADMIN") return res.status(403).json({ error: "FORBIDDEN_ADMIN_ONLY" });
    const hm = (v: any) => (v == null || v === "" ? null : /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v)) ? String(v) : undefined);
    const b = req.body ?? {}, remindAt = hm(b.remindAt), autoAt = hm(b.autoAt);
    if (typeof b.supplierId !== "string" || remindAt === undefined || autoAt === undefined || typeof b.autoOn !== "boolean" || (b.autoOn && !autoAt) || !(b.noCancel == null || typeof b.noCancel === "boolean"))
      return res.status(400).json({ error: "supplierId, HH:MM times, autoOn (needs a send time) and noCancel are required" });
    try { await setAutoRule(req.params.storeId, b.supplierId, { remindAt, autoAt, autoOn: b.autoOn, noCancel: b.noCancel ?? null }); res.json({ ok: true }); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.put("/api/ordering/:storeId/auto-place", async (req: Request, res: Response) => {
    if (req.user?.role !== "ADMIN") return res.status(403).json({ error: "FORBIDDEN_ADMIN_ONLY" });
    if (typeof req.body?.supplierId !== "string" || typeof req.body?.on !== "boolean") return res.status(400).json({ error: "supplierId and on are required" });
    try { await setAutoPlace(req.params.storeId, req.body.supplierId, req.body.on); res.json({ ok: true }); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  // robot orders a person must act on: the red band in Crew + a text (Crew's Guni number) every 30 min until sorted
  // basket stage 2: every minute, the reminder to check and the automatic send (server/orderAuto.ts — once-only by its own log, so a restart neither skips nor doubles).
  // Nothing happens until the owner sets a time for a supplier. ORDER_AUTO=off stops it altogether.
  let autoBusy = false;
  setInterval(() => {
    if (autoBusy || process.env.ORDER_AUTO === "off") return;
    autoBusy = true;
    orderAutoTick({ orderSms: (to, text, ref) => sendSms(to, text, "order", ref), orderMail: sendPlainEmail })
      .catch(e => console.error("order auto failed", e)).finally(() => { autoBusy = false; });
  }, 60_000).unref();
  // notifications: every text to our own people leaves through here (Crew's own sender), when its notice says it is due
  notifyDeps.text = (to, text, ref) => sendSms(to, text, "notify", ref);
  setInterval(() => { sendDueTexts().catch(e => console.error("notify texts failed", e)); }, 60_000).unref();
  // the daily looks of the situations beyond ordering (tomorrow's shift, …): once-only by their own claims
  let moreBusy = false;
  setInterval(() => { if (moreBusy) return; moreBusy = true; tell.notifyTick().catch(e => console.error("notify looks failed", e)).finally(() => { moreBusy = false; }); }, 60_000).unref();
  setInterval(() => { alertRobotOrders().catch(e => console.error("robot alerts failed", e)); }, 5 * 60_000).unref();
  // owner: is the Guni key accepted, and how many texts today (no text is sent)
  app.get("/api/sms/status", async (req: Request, res: Response) => {
    if (req.user?.role !== "ADMIN") return res.status(403).json({ error: "FORBIDDEN_ADMIN_ONLY" });
    const [n] = ((await db.execute(sql`SELECT count(*) FILTER (WHERE status = 'sent')::int AS sent, count(*) FILTER (WHERE status = 'failed')::int AS failed
      FROM sms_log WHERE direction = 'out' AND created_at > now() - interval '24 hours'`)) as any).rows;
    res.json({ number: CREW_SMS_NUMBER, key: await checkSmsKey(), last24h: n });
  });
  // owner: one test text to their own phone
  app.post("/api/sms/test", async (req: Request, res: Response) => {
    if (req.user?.role !== "ADMIN") return res.status(403).json({ error: "FORBIDDEN_ADMIN_ONLY" });
    const [me] = ((await db.execute(sql`SELECT phone FROM employees WHERE id = ${req.user.id}`)) as any).rows;
    if (!me?.phone) return res.status(400).json({ error: "No phone on your employee record" });
    res.json(await sendSms(me.phone, "[Crew] Test text from Crew's own number. This number cannot receive replies.", "test", null));
  });
  // the robot itself (no login: ORDER_ROBOT_TOKEN in the Authorization header)
  const robotOk = (req: Request) => {
    const want = process.env.ORDER_ROBOT_TOKEN ?? "", got = (req.headers.authorization ?? "").replace(/^Bearer /, "");
    return want.length >= 32 && got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
  };
  const saveRobotShot = async (b64: unknown, tag: string) => {
    if (typeof b64 !== "string" || !b64 || b64.length >= 8_000_000) return null;
    const name = `${Date.now()}-${Math.round(Math.random() * 1e9)}-${tag}.png`;
    await fs.promises.writeFile(path.join(uploadDir, name), Buffer.from(b64, "base64"));
    return `/uploads/${name}`;
  };
  registerRobotWatch(app, robotOk, saveRobotShot);
  // the morning "[Order] usually ordered around now" text; reads only, "" when nothing is due (?date=YYYY-MM-DD for another day, ?store=Sushi for one store)
  app.get("/api/robot/order-reminder", async (req: Request, res: Response) => {
    if (!robotOk(req)) return res.status(401).json({ error: "Bad robot token" });
    try { res.json(await orderReminder(typeof req.query.date === "string" ? req.query.date : undefined, typeof req.query.store === "string" ? req.query.store : undefined)); }
    catch (err: any) { res.status(/YYYY-MM-DD/.test(err?.message ?? "") ? 400 : 500).json({ error: err?.message ?? "Failed" }); }
  });
  // the team's WhatsApp group: this server never posts. Messages wait here; the poster (on the Mac) reads them and marks each one posted.
  // GET → { messages: [{ id, storeId, store, kind, text, createdAt }] } — not yet posted, at most 12 hours old, oldest first. Asking is the poster's
  // sign of life: ask at least every 15 minutes, or WhatsApp rules fall back to phone notifications.
  app.get("/api/robot/whatsapp-outbox", async (req: Request, res: Response) => {
    if (!robotOk(req)) return res.status(401).json({ error: "Bad robot token" });
    try { res.json({ messages: await outboxWaiting() }); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  // POST after the message is in the group → { ok: true }; 404 when it is unknown or was already marked
  app.post("/api/robot/whatsapp-outbox/:id/posted", async (req: Request, res: Response) => {
    if (!robotOk(req)) return res.status(401).json({ error: "Bad robot token" });
    try { (await outboxPosted(req.params.id)) ? res.json({ ok: true }) : res.status(404).json({ error: "No such waiting message" }); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.post("/api/robot/next", async (req: Request, res: Response) => {
    if (!robotOk(req)) return res.status(401).json({ error: "Bad robot token" });
    // an order first; with none waiting, a read of a supplier's order history when one is due
    try { res.json({ job: (await claimRobotJob(typeof req.body?.info === "string" ? req.body.info.slice(0, 200) : null)) ?? (await claimCheck()) }); }
    catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.post("/api/robot/orders/:id/login", async (req: Request, res: Response) => {
    if (!robotOk(req)) return res.status(401).json({ error: "Bad robot token" });
    try {
      if (await siteLocked(await siteOfOrder(req.params.id))) return res.json({ locked: true }); // paused after two failed logins
      const l = await robotLogin(req.params.id); l ? res.json(l) : res.status(404).json({ error: "No saved login for this order" });
    }
    catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  // first sign-in of the robot browser: only while ROBOT_SETUP_UNTIL (a time the owner sets) has not passed
  app.post("/api/robot/setup-login", async (req: Request, res: Response) => {
    if (!robotOk(req)) return res.status(401).json({ error: "Bad robot token" });
    if (!(Date.parse(process.env.ROBOT_SETUP_UNTIL ?? "") > Date.now())) return res.status(403).json({ error: "Robot setup window is closed" });
    try { const l = await robotSetupLogin(String(req.body?.site ?? "")); l ? res.json(l) : res.status(404).json({ error: "No saved login for this site" }); }
    catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.post("/api/robot/orders/:id/result", async (req: Request, res: Response) => {
    if (!robotOk(req)) return res.status(401).json({ error: "Bad robot token" });
    const b = req.body ?? {};
    try {
      const shot = await saveRobotShot(b.screenshot, "robot-cart");
      // the cart is in: say (never stop) when prices are over 10% off or something is sold out
      if (b.ok === true && (Array.isArray(b.cart) || Array.isArray(b.unavailable))) setTimeout(() => cartNotes(req.params.id, b.cart, b.unavailable).catch(e => console.error("cart notes failed", e)), 0);
      const status = await robotResult(req.params.id, { ok: b.ok === true, placed: b.placed === true, final: b.final === true, message: typeof b.message === "string" ? b.message : null, shot, why: b.why, leftOut: b.leftOut });
      // a stop the scripts could not explain gets one look by Claude before the owner is told (off unless SECOND_LOOK=on and a key is set)
      if (status === "failed") setTimeout(() => import("./secondLook").then(m => m.secondLook(req.params.id, { shotB64: b.screenshot, pageText: b.pageText })).catch(e => console.error("second look failed", e)), 0);
      status ? res.json({ status }) : res.status(409).json({ error: "Not a running robot job" });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.get("/api/ordering/:storeId/orders/:orderId/candidates", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "order"); if (deny) return res.status(403).json({ error: deny });
    try { res.json(await matchCandidates(req.params.storeId, req.params.orderId, req.user?.role === "ADMIN")); } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed" }); }
  });
  app.put("/api/ordering/:storeId/orders/:orderId/invoice", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "order"); if (deny) return res.status(403).json({ error: deny });
    const invoiceId = typeof req.body?.invoiceId === "string" && req.body.invoiceId ? req.body.invoiceId : null;
    try { await setOrderInvoice(req.params.storeId, req.params.orderId, invoiceId); res.json({ ok: true }); } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed" }); }
  });
  app.get("/api/ordering/:storeId/invoices", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "order"); if (deny) return res.status(403).json({ error: deny });
    try { res.json(await recentInvoices(req.params.storeId, req.user?.role === "ADMIN")); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.get("/api/ordering/:storeId/orders", async (req: Request, res: Response) => {
    const deny = await orderGate(req, "order"); if (deny) return res.status(403).json({ error: deny });
    try { res.json(await recentOrders(req.params.storeId, req.user?.role === "ADMIN")); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.get("/api/product-groups/suggestions/hidden", async (_req: Request, res: Response) => {
    try { res.json(await hiddenSuggestions()); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.post("/api/product-groups/suggestions/hidden", async (req: Request, res: Response) => {
    try {
      const word = typeof req.body?.word === "string" ? req.body.word.trim().toUpperCase() : "";
      if (!word) return res.status(400).json({ error: "word is required" });
      await setSuggestionHidden(word, req.body?.hidden !== false); res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.post("/api/product-groups", async (req: Request, res: Response) => {
    try {
      const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
      if (!name) return res.status(400).json({ error: "name is required" });
      const ids = Array.isArray(req.body?.productIds) ? req.body.productIds.filter((x: any) => typeof x === "string") : [];
      res.json({ id: await createGroup(name, ids) });
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed" }); }
  });
  // several products into (or back into) groups at once: "Add products" and Undo on the Products page
  app.put("/api/product-groups/members", async (req: Request, res: Response) => {
    try {
      const moves = (Array.isArray(req.body?.moves) ? req.body.moves : [])
        .filter((m: any) => typeof m?.id === "string" && (m.groupId === null || typeof m.groupId === "string"))
        .map((m: any) => ({ id: m.id as string, groupId: (m.groupId || null) as string | null }));
      if (!moves.length) return res.status(400).json({ error: "moves is required" });
      await moveToGroups(moves, typeof req.body?.dropGroupId === "string" && req.body.dropGroupId ? req.body.dropGroupId : null);
      res.json({ ok: true });
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed" }); }
  });
  app.patch("/api/product-groups/:id", async (req: Request, res: Response) => {
    try {
      const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
      if (!name) return res.status(400).json({ error: "name is required" });
      await renameGroup(req.params.id, name); res.json({ ok: true });
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed" }); }
  });
  // same-group goods + this store's pick, for the product dialog
  app.get("/api/products/:id/group", async (req: Request, res: Response) => {
    try {
      const storeId = typeof req.query.storeId === "string" ? req.query.storeId : "";
      if (!storeId) return res.status(400).json({ error: "storeId is required" });
      res.json(await groupSiblings(req.params.id, storeId));
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.put("/api/product-groups/:id/pick", async (req: Request, res: Response) => {
    try {
      const storeId = typeof req.body?.storeId === "string" ? req.body.storeId : "";
      if (!storeId) return res.status(400).json({ error: "storeId is required" });
      const productId = typeof req.body?.productId === "string" && req.body.productId ? req.body.productId : null;
      await setGroupPick(req.params.id, storeId, productId); res.json({ ok: true });
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed" }); }
  });
  app.delete("/api/product-groups/:id", async (req: Request, res: Response) => {
    try { await deleteGroup(req.params.id); res.json({ ok: true }); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.post("/api/products/:id/prices", async (req: Request, res: Response) => {
    try {
      const price = Number(req.body?.price);
      if (!(price >= 0)) return res.status(400).json({ error: "price must be a number ≥ 0" });
      const qty = req.body?.qty === "" || req.body?.qty == null ? null : Number(req.body.qty);
      await addManualPrice(req.params.id, { price, date: req.body?.date || null, qty, unit: req.body?.unit || null, note: req.body?.note || null });
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });

  app.delete("/api/rejected-emails/:id", async (req: Request, res: Response) => {
    try {
      const ok = await storage.deleteRejectedEmail(req.params.id);
      if (!ok) return res.status(404).json({ error: "Rejected email not found" });
      res.json({ success: true });
    } catch (err) {
      console.error("Error deleting rejected email:", err);
      res.status(500).json({ error: "Failed to delete rejected email" });
    }
  });

  app.patch("/api/supplier-invoices/:id/soft-delete", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const current = await storage.getSupplierInvoice(id);
      if (!current) return res.status(404).json({ error: "Supplier invoice not found" });
      const updated = await storage.updateSupplierInvoice(id, {
        status: "DELETED",
        previousStatus: current.status,
      });
      res.json(updated);
    } catch (error) {
      console.error("Error soft-deleting invoice:", error);
      res.status(500).json({ error: "Failed to delete invoice" });
    }
  });

  app.patch("/api/supplier-invoices/:id/restore", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const current = await storage.getSupplierInvoice(id);
      if (!current) return res.status(404).json({ error: "Supplier invoice not found" });
      const restoreStatus = current.previousStatus ?? "PENDING";
      const updated = await storage.updateSupplierInvoice(id, {
        status: restoreStatus,
        previousStatus: null,
      });
      res.json(updated);
    } catch (error) {
      console.error("Error restoring invoice:", error);
      res.status(500).json({ error: "Failed to restore invoice" });
    }
  });

  // PATCH /api/supplier-invoices/:id/reassign
  // Reassigns an invoice to a different supplier. Used to fix misclassified invoices.
  app.patch("/api/supplier-invoices/:id/reassign", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { supplierId } = req.body as { supplierId: string };
      if (!supplierId) return res.status(400).json({ error: "supplierId is required" });

      const inv = await storage.getSupplierInvoice(id);
      if (!inv) return res.status(404).json({ error: "Invoice not found" });

      const supplier = await storage.getSupplier(supplierId);
      if (!supplier) return res.status(404).json({ error: "Supplier not found" });

      const updated = await storage.updateSupplierInvoice(id, { supplierId });
      console.log(`[Reassign] Invoice ${id} (${inv.invoiceNumber}) → supplier "${supplier.name}" (${supplierId})`);
      res.json(updated);
    } catch (error) {
      console.error("Error reassigning invoice:", error);
      res.status(500).json({ error: "Failed to reassign invoice" });
    }
  });

  // POST /api/supplier-invoices/:id/reparse-pdf
  // Re-runs AI extraction on the stored pdfBase64.
  // Works for REVIEW and QUARANTINE status. When the parse succeeds, the
  // first invoice's amount/number/dates are written back to the row itself
  // so the manager can immediately approve it to PENDING.
  // Picks the parser based on available supplier hint:
  //   • supplier_id linked OR raw.supplier.supplierName present → parseInvoiceWithAI (stronger prompt, supplier context)
  //   • otherwise → parseInvoiceFromUnknownSender (generic)
  app.post("/api/supplier-invoices/:id/reparse-pdf", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const inv = await storage.getSupplierInvoice(id);
      if (!inv) return res.status(404).json({ error: "Invoice not found" });
      // Allow REVIEW, QUARANTINE, and PENDING statement-placeholder rows.
      // A "statement placeholder" PENDING is a row promoted from a statement
      // PDF where only the first line's fields were written onto the row
      // itself, and the remaining N-1 items were never expanded. We detect
      // these by rawExtractedData.invoices[] having multiple items.
      const rawMaybe = inv.rawExtractedData as any;
      const parsedItemsCount = Array.isArray(rawMaybe?.invoices) ? rawMaybe.invoices.length : 0;
      const isUnexpandedStatementPlaceholder = inv.status === "PENDING" && parsedItemsCount > 1 && !!rawMaybe?.pdfBase64;
      if (inv.status !== "REVIEW" && inv.status !== "QUARANTINE" && !isUnexpandedStatementPlaceholder) {
        return res.status(400).json({ error: "Invoice must be in REVIEW, QUARANTINE, or an unexpanded statement PENDING" });
      }

      const raw = inv.rawExtractedData as any;
      const pdfBase64: string | undefined = raw?.pdfBase64;
      if (!pdfBase64) return res.status(400).json({ error: "No PDF stored for this invoice" });

      const buf = Buffer.from(pdfBase64, "base64");
      const pdfText = await extractPdfText(buf);
      if (!pdfText.trim()) return res.status(400).json({ error: "Could not extract text from stored PDF" });

      const subjectHint: string | undefined = raw?.subject;
      let supplierHint: string | undefined;
      if (inv.supplierId) {
        const sup = await storage.getSupplier(inv.supplierId);
        if (sup?.name) supplierHint = sup.name;
      }
      if (!supplierHint && typeof raw?.supplier?.supplierName === "string" && raw.supplier.supplierName.trim() && raw.supplier.supplierName !== "Unknown Supplier") {
        supplierHint = raw.supplier.supplierName;
      }

      // Try the strong parser first when we have a supplier hint.
      // Fall back to the unknown-sender parser if the strong parser returns
      // nothing OR if no supplier hint is available.
      let invoices: Array<{ invoiceNumber: string; issueDate: string; dueDate?: string | null; totalAmount: number; storeCode?: string; isStatement?: boolean }> = [];
      let supplierExtracted: any = raw?.supplier ?? undefined;
      let parserUsed: "withAI" | "unknown" = "unknown";

      if (supplierHint) {
        const items = await parseInvoiceWithAI(pdfText, supplierHint, subjectHint);
        if (items && items.length > 0) {
          invoices = items.map((it: any) => ({
            invoiceNumber: String(it.invoiceNumber ?? ""),
            issueDate: String(it.issueDate ?? new Date().toISOString().split("T")[0]),
            dueDate: it.dueDate ? String(it.dueDate) : null,
            totalAmount: Number(it.totalAmount ?? 0),
            storeCode: it.storeCode,
            isStatement: it.isStatement === true,
          }));
          parserUsed = "withAI";
        }
      }

      if (invoices.length === 0) {
        const generic = await parseInvoiceFromUnknownSender(pdfText, subjectHint);
        if (generic?.invoices?.length) {
          invoices = generic.invoices.map((it) => ({
            invoiceNumber: it.invoiceNumber,
            issueDate: it.issueDate,
            dueDate: it.dueDate,
            totalAmount: it.totalAmount,
            storeCode: it.storeCode,
            isStatement: generic.isStatement,
          }));
          supplierExtracted = generic.supplier;
        }
      }

      if (invoices.length === 0) {
        return res.status(422).json({ error: "AI parser returned no invoice items. The PDF may be unreadable or the layout is not recognised." });
      }

      const isStatement = invoices.length > 1 || invoices.some(i => i.isStatement);
      const todayStr = new Date().toISOString().split("T")[0];

      // ── STATEMENT branch: expand to multiple PENDING invoices ──
      if (isStatement) {
        // Resolve a supplier to attach the expanded rows to
        let targetSupplierId: string | null = inv.supplierId ?? null;
        if (!targetSupplierId && typeof supplierExtracted?.supplierName === "string" && supplierExtracted.supplierName.trim()) {
          const match = await storage.findSupplierByNameAny(supplierExtracted.supplierName) ?? await storage.findSupplierByName(supplierExtracted.supplierName);
          if (match) targetSupplierId = match.id;
        }
        if (!targetSupplierId && typeof raw?.senderEmail === "string" && raw.senderEmail.trim()) {
          const match = await storage.findSupplierByEmail(raw.senderEmail);
          if (match) targetSupplierId = match.id;
        }

        if (!targetSupplierId) {
          // Can't expand without a supplier. Save parsed data so manager can
          // inspect + manually assign supplier from the UI. Leave in REVIEW.
          await storage.updateSupplierInvoice(id, {
            rawExtractedData: { ...raw, supplier: supplierExtracted, invoices, _aiParsed: true, _parserUsed: parserUsed, _needsSupplierAssignment: true },
          });
          console.log(`[reparse-pdf] Invoice ${id}: STATEMENT with ${invoices.length} items — no supplier match, left in REVIEW`);
          return res.json({ invoiceCount: invoices.length, isStatement: true, needsSupplierAssignment: true, supplier: supplierExtracted, parserUsed });
        }

        // existingNums excludes the current row so we don't dupe-detect
        // against ourselves (statement placeholder rows carry the first
        // item's invoice_number).
        const existing = await storage.getSupplierInvoices({ supplierId: targetSupplierId });
        const existingNums = new Set(existing.filter(e => e.id !== id).map(e => invoiceKey(e.invoiceNumber)));
        const storesCache = await storage.getStores();
        let expanded = 0, skipped = 0;
        let currentRowHandled = false;

        for (const item of invoices) {
          if (!item.invoiceNumber) { skipped++; continue; }
          const itemStoreId = await resolveStoreIdForInvoice({
            parsedStoreCode: item.storeCode,
            parentStoreId: inv.storeId,
            supplierId: targetSupplierId,
            storesCache,
          });

          // If this parsed item matches the current row's own invoice_number,
          // promote-in-place instead of creating a new row (avoids unique
          // collision). If the item is ALSO already in another existing row
          // for this supplier, mark the current row as DELETED (dupe).
          if (!currentRowHandled && invoiceKey(inv.invoiceNumber) === invoiceKey(item.invoiceNumber)) {
            currentRowHandled = true;
            if (existingNums.has(invoiceKey(item.invoiceNumber))) {
              await storage.updateSupplierInvoice(id, {
                status: "DELETED",
                previousStatus: inv.status,
                rawExtractedData: { ...raw, supplier: supplierExtracted, invoices, _aiParsed: true, _parserUsed: parserUsed, _duplicateOfExisting: true },
              });
              skipped++;
            } else {
              await storage.updateSupplierInvoice(id, {
                status: "PENDING",
                supplierId: targetSupplierId,
                storeId: itemStoreId ?? inv.storeId ?? null,
                amount: item.totalAmount ?? 0,
                invoiceDate: item.issueDate || todayStr,
                dueDate: item.dueDate ?? undefined,
                notes: "Promoted in place from statement via re-parse.",
                rawExtractedData: { ...raw, supplier: supplierExtracted, invoices, _aiParsed: true, _parserUsed: parserUsed, _promotedInPlace: true },
              } as any);
              existingNums.add(invoiceKey(item.invoiceNumber));
              expanded++;
            }
            continue;
          }

          // Normal expansion for other items
          if (existingNums.has(invoiceKey(item.invoiceNumber))) { skipped++; continue; }
          try {
            await storage.createSupplierInvoice({
              supplierId: targetSupplierId,
              storeId: itemStoreId,
              invoiceNumber: item.invoiceNumber,
              invoiceDate: item.issueDate || todayStr,
              dueDate: item.dueDate ?? undefined,
              amount: item.totalAmount ?? 0,
              status: "PENDING",
              notes: "Expanded from statement via re-parse.",
            } as any);
            existingNums.add(invoiceKey(item.invoiceNumber));
            expanded++;
          } catch { skipped++; }
        }

        // If the current row's invoice_number didn't match any parsed item,
        // it was a pure placeholder (e.g., TRIAGE-xxxxx) — mark as DELETED.
        if (!currentRowHandled) {
          await storage.updateSupplierInvoice(id, {
            status: "DELETED",
            previousStatus: inv.status,
            rawExtractedData: { ...raw, supplier: supplierExtracted, invoices, _aiParsed: true, _parserUsed: parserUsed, _expandedInto: expanded, _skippedDupes: skipped },
          });
        }

        console.log(`[reparse-pdf] Invoice ${id}: STATEMENT ${currentRowHandled ? "in-place+expand" : "placeholder"} → ${expanded} live, ${skipped} dupes (supplier=${targetSupplierId})`);
        return res.json({ invoiceCount: invoices.length, isStatement: true, expanded, skippedDupes: skipped, currentRowHandled, supplier: supplierExtracted, parserUsed });
      }

      // ── SINGLE INVOICE branch: patch this row ──
      const first = invoices[0];
      const resolvedStoreId = await resolveStoreIdForInvoice({
        parsedStoreCode: first.storeCode,
        parentStoreId: inv.storeId,
        supplierId: inv.supplierId,
      });
      const patch: any = {
        rawExtractedData: {
          ...raw,
          supplier: supplierExtracted,
          invoices,
          _aiParsed: true,
          _parserUsed: parserUsed,
        },
      };
      if (first.totalAmount && first.totalAmount > 0) patch.amount = first.totalAmount;
      if (first.invoiceNumber) patch.invoiceNumber = first.invoiceNumber;
      if (first.issueDate) patch.invoiceDate = first.issueDate;
      if (first.dueDate) patch.dueDate = first.dueDate;
      if (resolvedStoreId && !inv.storeId) patch.storeId = resolvedStoreId;

      try {
        const updated = await storage.updateSupplierInvoice(id, patch);
        console.log(`[reparse-pdf] Invoice ${id}: parser=${parserUsed} supplierHint=${supplierHint ?? "-"} items=${invoices.length} amount=${first.totalAmount ?? "-"}`);
        return res.json({ invoiceCount: invoices.length, supplier: supplierExtracted, parserUsed, updated });
      } catch (dbErr: any) {
        // Unique violation on (supplier_id, invoice_number) — this invoice
        // already exists (PENDING or PAID). The REVIEW row is redundant.
        if (dbErr?.code === "23505" || /duplicate key/i.test(dbErr?.message ?? "")) {
          // Preserve previousStatus so /restore returns the row to REVIEW (not PENDING).
          await storage.updateSupplierInvoice(id, {
            status: "DELETED",
            previousStatus: inv.status,
            rawExtractedData: { ...raw, supplier: supplierExtracted, invoices, _aiParsed: true, _parserUsed: parserUsed, _duplicateOfExisting: true },
          });
          const dupSupplierId = (patch.supplierId as string | undefined) ?? inv.supplierId;
          const dupRow = dupSupplierId
            ? (await storage.getSupplierInvoices({ supplierId: dupSupplierId })).find(e => e.id !== id && invoiceKey(e.invoiceNumber) === invoiceKey(first.invoiceNumber))
            : undefined;
          if (dupRow) {
            await attachOriginalInvoicePdf(dupRow, { pdfBase64, text: pdfText, amount: first.totalAmount, source: `reparse:${id}` })
              .catch((e: any) => console.warn(`[reparse-pdf] attach original failed for ${first.invoiceNumber}:`, e?.message ?? e));
          }
          console.log(`[reparse-pdf] Invoice ${id}: duplicate of existing invoice (${first.invoiceNumber}) — marked DELETED`);
          return res.json({ invoiceCount: 0, duplicateOfExisting: true, invoiceNumber: first.invoiceNumber, supplier: supplierExtracted, parserUsed });
        }
        throw dbErr;
      }
    } catch (error: any) {
      console.error("Error re-parsing invoice PDF:", error);
      // Expose actual error message (not stack) so the client toast can show
      // it and the manager can act without needing Railway log access.
      const msg = error?.message ?? String(error);
      res.status(500).json({ error: `Re-parse failed: ${msg.slice(0, 300)}` });
    }
  });

  // One-shot recovery: find REVIEW invoices with empty rawExtractedData whose
  // notes came from the old Triage "Auto-routed by rule" path. Match each to
  // its originating universal_inbox row (by sender + subject), pull the PDF
  // attachment out of rawPayload, and backfill rawExtractedData so Re-parse
  // / bulk-reclassify can complete the flow. Idempotent.
  app.post("/api/invoices/backfill-from-inbox", async (_req: Request, res: Response) => {
    const summary = { scanned: 0, matched: 0, noMatch: 0, alreadyHasData: 0, noAttachment: 0, multipleMatches: 0, errors: 0, details: [] as any[] };
    try {
      // 1) Load universal_inbox PROCESSED items (+NEEDS_ROUTING too, in case)
      const processed = await storage.getUniversalInboxItems("PROCESSED");
      const needs = await storage.getUniversalInboxItems("NEEDS_ROUTING");
      const all = [...processed, ...needs];

      // Build index: (senderEmail.lower + subject.trim) → items[]
      type IdxItem = { item: typeof all[number]; ts: number };
      const idx = new Map<string, IdxItem[]>();
      for (const item of all) {
        const key = `${(item.senderEmail || "").toLowerCase().trim()}|${(item.subject || "").trim()}`;
        const ts = new Date(item.createdAt as any).getTime();
        const arr = idx.get(key);
        if (arr) arr.push({ item, ts });
        else idx.set(key, [{ item, ts }]);
      }

      // 2) Pull REVIEW invoices
      const reviewInvs = await storage.getSupplierInvoices({ status: "REVIEW" });

      for (const inv of reviewInvs) {
        const notes = inv.notes || "";
        // Match: starts with Auto-routed by Triage rule OR has similar legacy pattern
        if (!/Auto-routed by Triage rule/i.test(notes)) continue;

        // Parse sender + subject from notes
        // Pattern: "...\nFrom: <email>\nSubject: <subject>"
        const fromMatch = notes.match(/From:\s*([^\r\n]+)/i);
        const subjMatch = notes.match(/Subject:\s*([^\r\n]+)/i);
        if (!fromMatch || !subjMatch) { summary.noMatch++; continue; }

        summary.scanned++;

        const raw = (inv.rawExtractedData as any) || {};
        if (raw?.pdfBase64) { summary.alreadyHasData++; continue; }

        const senderEmail = fromMatch[1].trim().toLowerCase();
        const subject = subjMatch[1].trim();
        const key = `${senderEmail}|${subject}`;
        const candidates = idx.get(key);
        if (!candidates || candidates.length === 0) { summary.noMatch++; continue; }

        // If multiple, pick the one whose createdAt is closest to inv.createdAt
        let picked = candidates[0];
        if (candidates.length > 1) {
          summary.multipleMatches++;
          const invTs = new Date(inv.createdAt as any).getTime();
          picked = candidates.reduce((a, b) => Math.abs(a.ts - invTs) < Math.abs(b.ts - invTs) ? a : b);
        }

        const rawPayload = (picked.item.rawPayload as any) || {};
        const attachments: any[] = Array.isArray(rawPayload.attachments) ? rawPayload.attachments : [];
        const pdfAtt = attachments.find(a => (a?.content_type ?? "").toLowerCase() === "application/pdf" && a?.content);
        if (!pdfAtt) { summary.noAttachment++; continue; }

        try {
          await storage.updateSupplierInvoice(inv.id, {
            rawExtractedData: {
              pdfBase64: pdfAtt.content,
              senderEmail,
              subject,
              body: (rawPayload.plain ?? "").slice(0, 8000),
              supplier: { supplierName: "" },
              _backfilledFromInbox: true,
              _backfilledFrom: picked.item.id,
            },
          } as any);
          summary.matched++;
          summary.details.push({ invoiceId: inv.id, subject: subject.slice(0, 80), pdfSize: pdfAtt.size ?? 0 });
        } catch (e: any) {
          summary.errors++;
          summary.details.push({ invoiceId: inv.id, error: e?.message ?? String(e) });
        }
      }

      console.log(`[backfill-from-inbox] ${JSON.stringify({ ...summary, details: `${summary.details.length} items` })}`);
      res.json(summary);
    } catch (err: any) {
      console.error("backfill-from-inbox error:", err);
      res.status(500).json({ error: err?.message ?? String(err), summary });
    }
  });

  app.delete("/api/supplier-invoices/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const deleted = await storage.deleteSupplierInvoice(id);
      if (!deleted) {
        return res.status(404).json({ error: "Supplier invoice not found" });
      }
      res.json({ success: true });
    } catch (error) {
      console.error("Error deleting supplier invoice:", error);
      res.status(500).json({ error: "Failed to delete supplier invoice" });
    }
  });

  app.get("/api/supplier-payments", async (req: Request, res: Response) => {
    try {
      const filters: { supplierId?: string; invoiceId?: string; startDate?: string; endDate?: string } = {};
      if (req.query.supplier_id && typeof req.query.supplier_id === "string") {
        filters.supplierId = req.query.supplier_id;
      }
      if (req.query.invoice_id && typeof req.query.invoice_id === "string") {
        filters.invoiceId = req.query.invoice_id;
      }
      if (req.query.start_date && typeof req.query.start_date === "string") {
        filters.startDate = req.query.start_date;
      }
      if (req.query.end_date && typeof req.query.end_date === "string") {
        filters.endDate = req.query.end_date;
      }
      const payments = await storage.getSupplierPayments(filters);
      res.json(payments);
    } catch (error) {
      console.error("Error fetching supplier payments:", error);
      res.status(500).json({ error: "Failed to fetch supplier payments" });
    }
  });

  app.post("/api/supplier-payments", async (req: Request, res: Response) => {
    try {
      const parsed = insertSupplierPaymentSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.message });
      }
      const payment = await storage.createSupplierPayment(parsed.data);

      const payments = await storage.getSupplierPayments({ invoiceId: parsed.data.invoiceId });
      const totalPaid = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
      
      const invoice = await storage.getSupplierInvoice(parsed.data.invoiceId);
      if (invoice) {
        const newStatus = totalPaid >= invoice.amount ? "PAID" : "PARTIAL";
        await storage.updateSupplierInvoice(invoice.id, { status: newStatus });
      }

      res.status(201).json(payment);
    } catch (error) {
      console.error("Error creating supplier payment:", error);
      res.status(500).json({ error: "Failed to create supplier payment" });
    }
  });

  app.get("/api/finance/transactions", async (req: Request, res: Response) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : 30;
      const transactions = await storage.getFinancialTransactions(limit);
      res.json(transactions);
    } catch (error) {
      console.error("Error fetching financial transactions:", error);
      res.status(500).json({ error: "Failed to fetch financial transactions" });
    }
  });

  app.post("/api/finance/convert", async (req: Request, res: Response) => {
    try {
      const { fromStoreId, toStoreId, amount, referenceNote } = req.body;

      if (!fromStoreId || !toStoreId || amount === undefined || amount === null) {
        return res.status(400).json({ error: "fromStoreId, toStoreId, and amount are required" });
      }

      if (fromStoreId === toStoreId) {
        return res.status(400).json({ error: "From and To store must be different" });
      }

      const parsedAmount = parseFloat(amount);
      if (isNaN(parsedAmount) || parsedAmount <= 0) {
        return res.status(400).json({ error: "Amount must be a positive number" });
      }

      const fromStore = await storage.getStore(fromStoreId);
      const toStore = await storage.getStore(toStoreId);
      if (!fromStore || !toStore) {
        return res.status(404).json({ error: "One or both stores not found" });
      }

      const tx = await storage.createFinancialTransaction({
        transactionType: "CONVERT",
        fromStoreId,
        toStoreId,
        cashAmount: parsedAmount,
        bankAmount: parsedAmount,
        referenceNote: referenceNote || null,
        executedBy: null,
      });

      res.status(201).json(tx);
    } catch (error) {
      console.error("Error creating convert transaction:", error);
      res.status(500).json({ error: "Failed to create convert transaction" });
    }
  });

  app.post("/api/finance/remittance", async (req: Request, res: Response) => {
    try {
      const { fromStoreId, toStoreId, amount, referenceNote } = req.body;

      if (!fromStoreId || !toStoreId || amount === undefined || amount === null) {
        return res.status(400).json({ error: "fromStoreId, toStoreId, and amount are required" });
      }

      const parsedAmount = parseFloat(amount);
      if (isNaN(parsedAmount) || parsedAmount <= 0) {
        return res.status(400).json({ error: "Amount must be a positive number" });
      }

      const fromStore = await storage.getStore(fromStoreId);
      const toStore = await storage.getStore(toStoreId);
      if (!fromStore || !toStore) {
        return res.status(404).json({ error: "One or both stores not found" });
      }

      if (toStore.name.toUpperCase() !== "HO" && !toStore.name.toUpperCase().includes("HEAD OFFICE")) {
        return res.status(400).json({ error: "Remittance destination must be the Head Office (HO) store" });
      }

      if (fromStoreId === toStoreId) {
        return res.status(400).json({ error: "From and To store must be different" });
      }

      const tx = await storage.createFinancialTransaction({
        transactionType: "REMITTANCE",
        fromStoreId,
        toStoreId,
        cashAmount: parsedAmount,
        bankAmount: 0,
        referenceNote: referenceNote || null,
        executedBy: null,
      });

      res.status(201).json(tx);
    } catch (error) {
      console.error("Error creating remittance:", error);
      res.status(500).json({ error: "Failed to create remittance" });
    }
  });

  app.post("/api/finance/manual", async (req: Request, res: Response) => {
    try {
      const { transactionType, storeId, amount, referenceNote, category } = req.body;

      if (!transactionType || !storeId || amount === undefined || amount === null) {
        return res.status(400).json({ error: "transactionType, storeId, and amount are required" });
      }

      if (transactionType !== "MANUAL_INCOME" && transactionType !== "MANUAL_EXPENSE") {
        return res.status(400).json({ error: "transactionType must be MANUAL_INCOME or MANUAL_EXPENSE" });
      }

      const parsedAmount = parseFloat(amount);
      if (isNaN(parsedAmount) || parsedAmount <= 0) {
        return res.status(400).json({ error: "Amount must be a positive number" });
      }

      const store = await storage.getStore(storeId);
      if (!store) {
        return res.status(404).json({ error: "Store not found" });
      }

      const tx = await storage.createFinancialTransaction({
        transactionType,
        fromStoreId: transactionType === "MANUAL_EXPENSE" ? storeId : null,
        toStoreId: transactionType === "MANUAL_INCOME" ? storeId : null,
        cashAmount: parsedAmount,
        bankAmount: 0,
        referenceNote: referenceNote || null,
        category: category || null,
        executedBy: null,
      });

      res.status(201).json(tx);
    } catch (error) {
      console.error("Error creating manual transaction:", error);
      res.status(500).json({ error: "Failed to create manual transaction" });
    }
  });

  app.get("/api/finance/balances", async (req: Request, res: Response) => {
    try {
      const allTx = await storage.getFinancialTransactions(10000);
      const allStores = await storage.getStores();
      const balMap = new Map<string, number>();
      allStores.forEach(s => balMap.set(s.id, 0));

      for (const tx of allTx) {
        if (tx.fromStoreId && balMap.has(tx.fromStoreId)) {
          balMap.set(tx.fromStoreId, balMap.get(tx.fromStoreId)! - tx.cashAmount);
        }
        if (tx.toStoreId && balMap.has(tx.toStoreId)) {
          balMap.set(tx.toStoreId, balMap.get(tx.toStoreId)! + tx.cashAmount);
        }
      }

      const result: Record<string, number> = {};
      allStores.forEach(s => {
        result[s.name] = Math.round((balMap.get(s.id) || 0) * 100) / 100;
      });
      res.json(result);
    } catch (error) {
      console.error("Error calculating balances:", error);
      res.status(500).json({ error: "Failed to calculate balances" });
    }
  });

  app.put("/api/finance/transactions/:id/settle", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const settled = await storage.settleFinancialTransaction(id);
      if (!settled) {
        return res.status(404).json({ error: "Transaction not found" });
      }
      res.json({ success: true });
    } catch (error) {
      console.error("Error settling transaction:", error);
      res.status(500).json({ error: "Failed to settle transaction" });
    }
  });

  app.post("/api/finance/import-legacy-converts", upload.single("file"), async (req: Request, res: Response) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: "No file uploaded" });
      }

      const fileContent = fs.readFileSync(req.file.path, "utf-8");
      const lines = fileContent.split("\n").map(l => l.trim()).filter(l => l.length > 0);

      if (lines.length < 2) {
        return res.status(400).json({ error: "File is empty or has no data rows" });
      }

      const allStores = await storage.getStores();
      const storeByName = new Map<string, string>();
      allStores.forEach(s => storeByName.set(s.name.toLowerCase(), s.id));

      const results = { imported: 0, skipped: 0, errors: [] as string[] };

      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split("\t");
        if (cols.length < 6) {
          results.skipped++;
          continue;
        }

        const description = cols[1]?.trim() || "";
        if (!description.startsWith("CVT. From ")) {
          results.skipped++;
          continue;
        }

        const fromStoreName = description.replace("CVT. From ", "").trim();
        const toStoreName = (cols[2]?.trim()) || "";
        const amount = Math.abs(parseFloat(cols[3]?.trim() || "0"));
        const executedDateStr = (cols[5]?.trim()) || "";

        const fromStoreId = storeByName.get(fromStoreName.toLowerCase());
        const toStoreId = storeByName.get(toStoreName.toLowerCase());

        if (!fromStoreId) {
          results.errors.push(`Row ${i + 1}: From store "${fromStoreName}" not found`);
          continue;
        }
        if (!toStoreId) {
          results.errors.push(`Row ${i + 1}: To store "${toStoreName}" not found`);
          continue;
        }
        if (amount <= 0) {
          results.errors.push(`Row ${i + 1}: Invalid amount`);
          continue;
        }

        let executedAt = new Date();
        if (executedDateStr) {
          const parts = executedDateStr.match(/^(\d{2})\/(\d{2})\/(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/);
          if (parts) {
            const year = 2000 + parseInt(parts[3]);
            const day = parseInt(parts[1]);
            const month = String(parseInt(parts[2])).padStart(2, "0");
            const dayStr = String(day).padStart(2, "0");
            const hour = parts[4];
            const min = parts[5];
            const sec = parts[6];
            executedAt = new Date(`${year}-${month}-${dayStr}T${hour}:${min}:${sec}+11:00`);
          }
        }

        const isToHO = toStoreName.toLowerCase() === "ho";
        await storage.createFinancialTransactionWithDate({
          transactionType: isToHO ? "REMITTANCE" : "CONVERT",
          fromStoreId,
          toStoreId,
          cashAmount: amount,
          bankAmount: isToHO ? 0 : amount,
          referenceNote: null,
          executedBy: "legacy-import",
          isBankSettled: isToHO ? true : false,
        }, executedAt);
        results.imported++;
      }

      fs.unlinkSync(req.file.path);
      res.json(results);
    } catch (error) {
      console.error("Error importing legacy converts:", error);
      res.status(500).json({ error: "Failed to import legacy data" });
    }
  });

  app.delete("/api/finance/transactions/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const deleted = await storage.deleteFinancialTransaction(id);
      if (!deleted) {
        return res.status(404).json({ error: "Transaction not found" });
      }
      res.status(204).send();
    } catch (error) {
      console.error("Error deleting financial transaction:", error);
      res.status(500).json({ error: "Failed to delete transaction" });
    }
  });

  // ===== EMPLOYEE PORTAL ROUTES =====

  function getMondayStr(dateStr: string): string {
    const d = new Date(dateStr + "T00:00:00");
    const day = d.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    d.setDate(d.getDate() + diff);
    return d.toISOString().split("T")[0];
  }

  // GET /api/portal/stores — only Sushi + Sandwich roster stores
  app.get("/api/portal/stores", async (_req: Request, res: Response) => {
    try {
      const all = await storage.getStores();
      const rosterStores = all.filter(s => s.active && !s.isExternal && (s.name === "Sushi" || s.name === "Sandwich"));
      res.json(rosterStores);
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch stores" });
    }
  });

  // GET /api/portal/employees?storeId=X — active employees with a PIN set
  app.get("/api/portal/employees", async (req: Request, res: Response) => {
    try {
      const { storeId } = req.query;
      if (!storeId) return res.status(400).json({ error: "storeId required" });
      const assignments = await storage.getEmployeesByStoreAssignment(storeId as string, "ACTIVE");
      const withPin = assignments
        .filter(({ employee: e }) => !!e.pin)
        .map(({ employee: e }) => ({ id: e.id, nickname: e.nickname, firstName: e.firstName, lastName: e.lastName }));
      res.json(withPin);
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch employees" });
    }
  });

  // POST /api/portal/login — verify PIN (legacy: takes employeeId + pin)
  app.post("/api/portal/login", async (req: Request, res: Response) => {
    try {
      const { employeeId, pin } = req.body;
      if (!employeeId || !pin) return res.status(400).json({ error: "employeeId and pin required" });
      const limitCheck = checkPinRateLimit(`empid:${employeeId}`);
      if (!limitCheck.allowed) {
        return res.status(429).json({ error: `Too many failed attempts. Try again in ${limitCheck.minutesLeft} minutes.` });
      }
      const emp = await storage.getEmployee(employeeId);
      if (!emp) return res.status(404).json({ error: "Employee not found" });
      const pinValid = await verifyPin(String(pin), emp.pin);
      if (!pinValid) {
        recordPinFailure(`empid:${employeeId}`);
        return res.status(401).json({ error: "Invalid PIN" });
      }
      if (emp.pin && !emp.pin.startsWith("$2")) {
        const hashed = await bcrypt.hash(String(pin), 10);
        await storage.updateEmployee(emp.id, { pin: hashed });
      }
      clearPinAttempts(`empid:${employeeId}`);
      res.json({ id: emp.id, nickname: emp.nickname, firstName: emp.firstName, storeId: emp.storeId, selfieUrl: emp.selfieUrl ?? null });
    } catch (err) {
      res.status(500).json({ error: "Login failed" });
    }
  });

  // POST /api/portal/login-pin — 1-step PIN login (just a PIN, no employee selection)
  // Default PIN for employees who have not set a custom PIN = last 4 digits of phone number
  app.post("/api/portal/login-pin", async (req: Request, res: Response) => {
    try {
      const { pin } = req.body;
      if (!pin || String(pin).length !== 4) return res.status(400).json({ error: "4-digit PIN required" });
      const pinStr = String(pin);

      // Rate limit by PIN
      const loginPinLimit = checkPinRateLimit(`loginpin:${pinStr}`);
      if (!loginPinLimit.allowed) {
        return res.status(429).json({ error: `Too many failed attempts. Try again in ${loginPinLimit.minutesLeft} minutes.` });
      }

      const allActive = await storage.getEmployees({ status: "ACTIVE" });

      // 1. Try PIN match (supports both plain-text and bcrypt-hashed PINs)
      let emp: (typeof allActive)[0] | undefined;
      for (const e of allActive) {
        if (!e.pin) continue;
        if (await verifyPin(pinStr, e.pin)) { emp = e; break; }
      }

      // 2. Fallback: match last 4 digits of phone for employees with no PIN set
      if (!emp) {
        emp = allActive.find(e => {
          if (e.pin) return false; // has a custom PIN — must use that
          const phone = (e.phone ?? "").replace(/\D/g, "");
          return phone.length >= 4 && phone.slice(-4) === pinStr;
        });
      }

      if (!emp) {
        recordPinFailure(`loginpin:${pinStr}`);
        return res.status(401).json({ error: "Invalid PIN" });
      }

      // Determine "first login" — user is still using their default PIN
      // (last 4 digits of phone number). Used to prompt mandatory PIN change.
      const phoneDigits = (emp.phone ?? "").replace(/\D/g, "");
      const defaultPin = phoneDigits.length >= 4 ? phoneDigits.slice(-4) : null;
      const isFirstLogin = defaultPin !== null && pinStr === defaultPin;

      // Auto-upgrade: hash the PIN if it's plain-text OR if the user logged in via phone fallback (emp.pin is null)
      // Without this, change-pin fails because verifyPin(pin, null) always returns false.
      if (!emp.pin || !emp.pin.startsWith("$2")) {
        const hashed = await bcrypt.hash(pinStr, 10);
        await storage.updateEmployee(emp.id, { pin: hashed });
      }
      clearPinAttempts(`loginpin:${pinStr}`);
      const portalAssignments = await storage.getEmployeeStoreAssignments({ employeeId: emp.id });
      const portalStoreIds = portalAssignments.map((a: any) => a.storeId);
      // Phase B: PIN sessions are 1 day (was 30). Admin password sessions are 30 days.
      const { token } = await storage.createPortalSession(emp.id, 1, "PIN");
      res.json({
        id: emp.id,
        nickname: emp.nickname,
        firstName: emp.firstName,
        storeId: emp.storeId,
        storeIds: portalStoreIds,
        selfieUrl: emp.selfieUrl ?? null,
        role: emp.role ?? null,
        isFirstLogin,
        token,
      });
    } catch (err) {
      res.status(500).json({ error: "Login failed" });
    }
  });

  // POST /api/portal/logout — invalidate the caller's bearer token
  app.post("/api/portal/logout", async (req: Request, res: Response) => {
    try {
      const auth = req.header("authorization") ?? "";
      const m = auth.match(/^Bearer\s+(.+)$/i);
      if (m) {
        await storage.deletePortalSession(m[1].trim());
      }
      res.json({ ok: true });
    } catch {
      res.json({ ok: true }); // logout never fails the client
    }
  });

  // ─── Phase B: admin/manager/staff auth (email + password) ──────────────────
  // Same Bearer token pattern as portal, but loginType='PASSWORD' and 30-day TTL.
  // Uses the existing rate-limit infrastructure (checkPinRateLimit / recordPinFailure / clearPinAttempts)
  // keyed by email to throttle brute-force.

  app.post("/api/auth/login", async (req: Request, res: Response) => {
    try {
      const email = (req.body?.email ?? "").toString().trim().toLowerCase();
      const password = (req.body?.password ?? "").toString();
      if (!email || !password) {
        return res.status(400).json({ error: "INVALID_INPUT", message: "Email and password required" });
      }

      const rateKey = `auth:${email}`;
      const gate = checkPinRateLimit(rateKey);
      if (!gate.allowed) {
        return res.status(429).json({
          error: "RATE_LIMITED",
          message: `Too many attempts. Try again in ${gate.minutesLeft} minute(s).`,
          minutesLeft: gate.minutesLeft,
        });
      }

      const emp = await storage.findEmployeeByEmail(email);
      if (!emp || !emp.passwordHash) {
        recordPinFailure(rateKey);
        return res.status(401).json({ error: "INVALID_CREDENTIALS", message: "Invalid email or password" });
      }

      const ok = await storage.verifyEmployeePassword(emp.id, password);
      if (!ok) {
        recordPinFailure(rateKey);
        return res.status(401).json({ error: "INVALID_CREDENTIALS", message: "Invalid email or password" });
      }

      // Role must be one of the admin tiers — EMPLOYEE-role users with a password
      // (edge case) shouldn't access admin via this route.
      const role = (emp.role ?? "").toUpperCase();
      if (!["ADMIN", "MANAGER", "STAFF"].includes(role)) {
        return res.status(403).json({ error: "ROLE_NOT_ALLOWED", message: "This account cannot use admin login" });
      }

      // Phase B device-binding: if this device already has an active PIN-portal
      // session, the email being logged in MUST belong to the same employee.
      // Prevents the "owner logs in on the manager's phone, then leaves the
      // session behind" problem — only that PIN user can elevate to admin from
      // their own device. They have to logout the portal first to log in as a
      // different account.
      const incomingAuth = req.header("authorization") ?? "";
      const incomingMatch = incomingAuth.match(/^Bearer\s+(.+)$/i);
      if (incomingMatch) {
        const existingSession = await storage.getPortalSession(incomingMatch[1].trim());
        if (existingSession && existingSession.loginType === "PIN" && existingSession.employeeId !== emp.id) {
          return res.status(409).json({
            error: "DEVICE_LOCKED_TO_PIN_USER",
            message: "이 기기는 다른 사용자가 portal로 로그인되어 있습니다. portal에서 먼저 로그아웃하거나, 그 사용자의 계정으로만 어드민에 들어갈 수 있습니다.",
          });
        }
      }

      clearPinAttempts(rateKey);
      const { token, expiresAt } = await storage.createPortalSession(emp.id, 30, "PASSWORD");
      // Stamp last_login_at (best-effort; non-blocking on failure)
      try {
        await storage.updateEmployee(emp.id, { lastLoginAt: new Date() } as any);
      } catch {}

      const allowedStoreIds = await storage.getEmployeeAllowedStoreIds(emp.id, role);
      const allowedRoutes = await storage.getRoleAllowedRoutes(role);

      res.json({
        token,
        expiresAt,
        user: {
          id: emp.id,
          email: emp.email,
          firstName: emp.firstName,
          lastName: emp.lastName,
          role,
          allowedStoreIds,
          allowedRoutes,
        },
      });
    } catch (err: any) {
      console.error("[/api/auth/login] error:", err);
      res.status(500).json({ error: "LOGIN_FAILED", message: "Login failed" });
    }
  });

  app.post("/api/auth/logout", async (req: Request, res: Response) => {
    try {
      const auth = req.header("authorization") ?? "";
      const m = auth.match(/^Bearer\s+(.+)$/i);
      if (m) {
        await storage.deletePortalSession(m[1].trim());
      }
      res.json({ ok: true });
    } catch {
      res.json({ ok: true });
    }
  });

  app.get("/api/auth/me", async (req: Request, res: Response) => {
    try {
      const auth = req.header("authorization") ?? "";
      const m = auth.match(/^Bearer\s+(.+)$/i);
      if (!m) return res.status(401).json({ error: "AUTH_REQUIRED" });
      const session = await storage.getPortalSession(m[1].trim());
      if (!session) return res.status(401).json({ error: "SESSION_EXPIRED" });
      const emp = await storage.getEmployee(session.employeeId);
      if (!emp) return res.status(401).json({ error: "USER_NOT_FOUND" });
      const role = (emp.role ?? "EMPLOYEE").toUpperCase();
      const [allowedStoreIds, allowedRoutes] = await Promise.all([
        storage.getEmployeeAllowedStoreIds(emp.id, role),
        storage.getRoleAllowedRoutes(role),
      ]);
      res.json({
        id: emp.id,
        email: emp.email,
        firstName: emp.firstName,
        lastName: emp.lastName,
        nickname: emp.nickname,
        role,
        loginType: session.loginType,
        allowedStoreIds,
        allowedRoutes,
        expiresAt: session.expiresAt,
      });
    } catch (err) {
      console.error("[/api/auth/me] error:", err);
      res.status(500).json({ error: "INTERNAL" });
    }
  });

  app.post("/api/auth/change-password", async (req: Request, res: Response) => {
    try {
      const auth = req.header("authorization") ?? "";
      const m = auth.match(/^Bearer\s+(.+)$/i);
      if (!m) return res.status(401).json({ error: "AUTH_REQUIRED" });
      const session = await storage.getPortalSession(m[1].trim());
      if (!session) return res.status(401).json({ error: "SESSION_EXPIRED" });

      const currentPassword = (req.body?.currentPassword ?? "").toString();
      const newPassword = (req.body?.newPassword ?? "").toString();
      if (!currentPassword || !newPassword) {
        return res.status(400).json({ error: "INVALID_INPUT", message: "currentPassword and newPassword required" });
      }
      if (newPassword.length < 8) {
        return res.status(400).json({ error: "WEAK_PASSWORD", message: "New password must be at least 8 characters" });
      }

      const ok = await storage.verifyEmployeePassword(session.employeeId, currentPassword);
      if (!ok) {
        return res.status(401).json({ error: "INVALID_CREDENTIALS", message: "Current password incorrect" });
      }

      // setEmployeePassword force-logs-out all sessions, including this one.
      await storage.setEmployeePassword(session.employeeId, newPassword);
      res.json({ ok: true, message: "Password updated. Please log in again." });
    } catch (err: any) {
      const msg = err?.message ?? "Failed to change password";
      if (msg.includes("at least 8 characters")) {
        return res.status(400).json({ error: "WEAK_PASSWORD", message: msg });
      }
      console.error("[/api/auth/change-password] error:", err);
      res.status(500).json({ error: "INTERNAL" });
    }
  });

  // POST /api/portal/change-pin — employee changes their own PIN
  app.post("/api/portal/change-pin", async (req: Request, res: Response) => {
    try {
      const { employeeId, currentPin, newPin } = req.body;
      if (!employeeId || !currentPin || !newPin) {
        return res.status(400).json({ error: "employeeId, currentPin, and newPin required" });
      }
      if (String(newPin).length !== 4 || !/^\d{4}$/.test(String(newPin))) {
        return res.status(400).json({ error: "New PIN must be exactly 4 digits" });
      }
      const emp = await storage.getEmployee(employeeId);
      if (!emp) return res.status(404).json({ error: "Employee not found" });

      // Verify current PIN: supports plain-text, bcrypt, AND phone last-4 fallback
      // (phone fallback covers users whose PIN is still null — they logged in with phone last-4)
      let currentValid = false;
      if (emp.pin) {
        currentValid = await verifyPin(String(currentPin), emp.pin);
      } else {
        const phoneDigits = (emp.phone ?? "").replace(/\D/g, "");
        currentValid = phoneDigits.length >= 4 && phoneDigits.slice(-4) === String(currentPin);
      }
      if (!currentValid) return res.status(401).json({ error: "Current PIN is incorrect" });

      if (String(currentPin) === String(newPin)) {
        return res.status(400).json({ error: "New PIN must be different from current PIN" });
      }

      const hashed = await bcrypt.hash(String(newPin), 10);
      await storage.updateEmployee(emp.id, { pin: hashed });
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: "Failed to change PIN" });
    }
  });

  // GET /api/portal/today?employeeId=X&date=YYYY-MM-DD
  // Returns all stores' shifts for this employee today (multi-store support)
  // Staff poll: staff answer and see their own answer; managers and the owner also get the results
  app.get("/api/portal/poll", requirePortalAuth, async (req: Request, res: Response) => {
    try {
      const pu = (req as any).portalUser;
      const canSeeResults = ["OWNER", "ADMIN", "MANAGER"].includes(pu.role ?? "");
      const rows: any[] = ((await db.execute(sql`
        SELECT v.employee_id, v.choices, v.restaurant, coalesce(nullif(e.nickname, ''), e.first_name) AS name
        FROM poll_votes v JOIN employees e ON e.id = v.employee_id
        WHERE v.poll_id = ${CURRENT_POLL.id} ORDER BY v.updated_at`)) as any).rows;
      const mine = rows.find(r => r.employee_id === pu.id);
      let results = null;
      if (canSeeResults) {
        const options = CURRENT_POLL.options.map(o => ({ ...o, names: rows.filter(r => (r.choices ?? []).includes(o.value)).map(r => r.name as string) }));
        results = {
          voters: rows.length, options,
          leaders: leaders(Object.fromEntries(options.map(o => [o.value, o.names.length]))),
          restaurants: rows.filter(r => r.restaurant).map(r => ({ name: r.name as string, restaurant: r.restaurant as string })),
        };
      }
      res.json({ ...CURRENT_POLL, closed: pollClosed(CURRENT_POLL), mine: mine ? { choices: mine.choices ?? [], restaurant: mine.restaurant ?? "" } : null, canSeeResults, results });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.put("/api/portal/poll", requirePortalAuth, async (req: Request, res: Response) => {
    if (pollClosed(CURRENT_POLL)) return res.status(403).json({ error: `Voting closed on ${CURRENT_POLL.closesLabel}` });
    const valid = new Set(CURRENT_POLL.options.map(o => o.value));
    const choices = req.body?.choices;
    if (!Array.isArray(choices) || choices.some(c => !valid.has(c))) return res.status(400).json({ error: "Pick from the listed dates" });
    const restaurant = typeof req.body?.restaurant === "string" ? req.body.restaurant.trim().slice(0, 200) || null : null;
    try {
      await db.execute(sql`
        INSERT INTO poll_votes (poll_id, employee_id, choices, restaurant) VALUES (${CURRENT_POLL.id}, ${(req as any).portalUser.id}, ${sql`ARRAY[${sql.join(Array.from(new Set(choices as string[])).map(c => sql`${c}`), sql`, `)}]::text[]`}, ${restaurant})
        ON CONFLICT (poll_id, employee_id) DO UPDATE SET choices = EXCLUDED.choices, restaurant = EXCLUDED.restaurant, updated_at = now()`);
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.get("/api/portal/today", requirePortalAuth, async (req: Request, res: Response) => {
    try {
      const { employeeId, date } = req.query;
      if (!employeeId || !date) return res.status(400).json({ error: "employeeId and date required" });
      const dateStr = date as string;
      const weekStart = getMondayStr(dateStr);

      // Get ALL stores to check publication status
      const allStores = await storage.getStores();

      // Get all rosters for this employee on this date (across all stores)
      const allRosters = await storage.getRosters({ startDate: dateStr, endDate: dateStr, employeeId: employeeId as string });

      // For each shift, check if the week is published for that store
      const shiftsWithMeta = await Promise.all(allRosters.map(async (shift) => {
        const published = await storage.isRosterWeekPublished(shift.storeId, weekStart);
        if (!published) return null;
        const store = allStores.find(s => s.id === shift.storeId);
        const allTimesheets = await storage.getShiftTimesheets({ employeeId: employeeId as string, date: dateStr, storeId: shift.storeId, isUnscheduled: false });
        return {
          shift,
          storeName: store?.name ?? "Unknown",
          storeColor: storeColorFor(store?.name ?? null),
          timesheet: allTimesheets.length > 0 ? allTimesheets[0] : null,
        };
      }));

      // Also fetch unscheduled timesheets logged today for this employee
      const unscheduledTimesheets = await storage.getShiftTimesheets({ employeeId: employeeId as string, date: dateStr, isUnscheduled: true });
      const unscheduledWithMeta = unscheduledTimesheets.map(ts => {
        const store = allStores.find(s => s.id === ts.storeId);
        return {
          timesheet: ts,
          storeName: store?.name ?? "Unknown",
          storeColor: storeColorFor(store?.name ?? null),
        };
      });

      const result = shiftsWithMeta.filter(Boolean);
      res.json({ date: dateStr, shifts: result, unscheduledTimesheets: unscheduledWithMeta });
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch today's shifts" });
    }
  });

  // GET /api/portal/shift?employeeId=X&storeId=Y&date=YYYY-MM-DD (single day, kept for compat)
  app.get("/api/portal/shift", requirePortalAuth, async (req: Request, res: Response) => {
    try {
      const { employeeId, storeId, date } = req.query;
      if (!employeeId || !storeId || !date) return res.status(400).json({ error: "employeeId, storeId, date required" });
      const weekStart = getMondayStr(date as string);
      const published = await storage.isRosterWeekPublished(storeId as string, weekStart);
      if (!published) return res.json({ shift: null, published: false });
      const rosters = await storage.getRosters({ storeId: storeId as string, startDate: date as string, endDate: date as string, employeeId: employeeId as string });
      const shift = rosters.length > 0 ? rosters[0] : null;
      res.json({ shift, published: true });
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch shift" });
    }
  });

  // GET /api/portal/week?employeeId=X&weekStart=YYYY-MM-DD[&storeId=Y]
  // Returns all 7 days of shift + timesheet data for the week.
  // storeId is optional — if omitted, fetches shifts across all stores.
  app.get("/api/portal/week", requirePortalAuth, async (req: Request, res: Response) => {
    try {
      const { employeeId, storeId, weekStart } = req.query;
      if (!employeeId || !weekStart) return res.status(400).json({ error: "employeeId and weekStart required" });
      const weekStartStr = weekStart as string;

      // Compute weekEnd (Sunday = weekStart + 6)
      const wsDate = new Date(weekStartStr + "T00:00:00");
      wsDate.setDate(wsDate.getDate() + 6);
      const weekEnd = wsDate.toISOString().split("T")[0];

      // If storeId provided, check that one store; else check all roster stores
      let published = false;
      let shifts: Awaited<ReturnType<typeof storage.getRosters>> = [];

      if (storeId) {
        published = await storage.isRosterWeekPublished(storeId as string, weekStartStr);
        if (published) {
          shifts = await storage.getRosters({ storeId: storeId as string, startDate: weekStartStr, endDate: weekEnd, employeeId: employeeId as string });
        }
      } else {
        // No storeId — get all shifts for employee, filter by published stores
        const allShifts = await storage.getRosters({ startDate: weekStartStr, endDate: weekEnd, employeeId: employeeId as string });
        const storeIds = [...new Set(allShifts.map(s => s.storeId))];
        const pubChecks = await Promise.all(storeIds.map(sid => storage.isRosterWeekPublished(sid, weekStartStr)));
        const publishedStoreIds = new Set(storeIds.filter((_, i) => pubChecks[i]));
        shifts = allShifts.filter(s => publishedStoreIds.has(s.storeId));
        published = publishedStoreIds.size > 0;
      }

      const timesheets = await storage.getShiftTimesheets({ employeeId: employeeId as string });

      // Resolve store names once (for colour + label)
      const neededStoreIds = [...new Set(shifts.map(s => s.storeId))];
      const stores = await Promise.all(neededStoreIds.map(id => storage.getStore(id)));
      const storeNameById = new Map<string, string>();
      stores.forEach(s => { if (s) storeNameById.set(s.id, s.name); });
      const decorate = (s: typeof shifts[0]) => ({
        ...s,
        storeName: storeNameById.get(s.storeId) ?? "",
        storeColor: storeColorFor(storeNameById.get(s.storeId) ?? null),
      });

      // Build day-by-day map. A day may have multiple shifts (e.g. Sushi in
      // the morning + Sandwich in the evening), so return an array.
      const days: Array<{
        date: string;
        shifts: ReturnType<typeof decorate>[];
        timesheets: typeof timesheets;
        // Legacy single-shift aliases for older clients; deprecated.
        shift: ReturnType<typeof decorate> | null;
        timesheet: typeof timesheets[0] | null;
      }> = [];
      for (let i = 0; i < 7; i++) {
        const d = new Date(weekStartStr + "T00:00:00");
        d.setDate(d.getDate() + i);
        const dateStr = d.toISOString().split("T")[0];
        const dayShifts = shifts
          .filter(s => s.date === dateStr)
          .sort((a, b) => a.startTime.localeCompare(b.startTime))
          .map(decorate);
        const dayTimesheets = timesheets.filter(t => t.date === dateStr);
        days.push({
          date: dateStr,
          shifts: dayShifts,
          timesheets: dayTimesheets,
          shift: dayShifts[0] ?? null,
          timesheet: dayTimesheets[0] ?? null,
        });
      }

      res.json({ days, published, weekStart: weekStartStr, weekEnd });
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch week data" });
    }
  });

  // GET /api/portal/missed-shifts?employeeId=X&startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
  // Returns past published roster entries in the date range that have no timesheet.
  app.get("/api/portal/missed-shifts", requirePortalAuth, async (req: Request, res: Response) => {
    try {
      const { employeeId, startDate: startDateRaw, endDate: endDateRaw } = req.query;
      if (!employeeId) return res.status(400).json({ error: "employeeId required" });

      const toYMD = (d: Date) => d.toISOString().split("T")[0];
      const todayD = new Date();
      const yesterday = new Date(todayD);
      yesterday.setDate(yesterday.getDate() - 1);

      const startDate = (startDateRaw as string) || PAYROLL_CYCLE_ANCHOR;
      const endDate   = (endDateRaw as string)   || toYMD(yesterday);

      // 1. Fetch all rosters for employee in date range
      const allRosters = await storage.getRosters({ employeeId: employeeId as string, startDate, endDate });

      // 2. For each unique (storeId, weekStart) pair, check published status
      const weekStartOf = (dateStr: string) => {
        const d = new Date(dateStr + "T00:00:00");
        const day = d.getDay(); // 0=Sun
        const diff = day === 0 ? -6 : 1 - day;
        d.setDate(d.getDate() + diff);
        return d.toISOString().split("T")[0];
      };

      const storeWeekKeys = [...new Set(allRosters.map(r => `${r.storeId}|${weekStartOf(r.date)}`))];
      const pubResults = await Promise.all(
        storeWeekKeys.map(key => {
          const [sid, ws] = key.split("|");
          return storage.isRosterWeekPublished(sid, ws).then(pub => ({ key, pub }));
        })
      );
      const publishedSet = new Set(pubResults.filter(r => r.pub).map(r => r.key));

      // 3. Keep only published rosters
      const publishedRosters = allRosters.filter(r =>
        publishedSet.has(`${r.storeId}|${weekStartOf(r.date)}`)
      );

      // 4. Fetch existing timesheets for employee in range
      const existingTs = await storage.getShiftTimesheets({ employeeId: employeeId as string, startDate, endDate });
      const tsDateSet = new Set(existingTs.map(ts => ts.date));

      // 5. Return rosters without a matching timesheet
      const missed = publishedRosters.filter(r => !tsDateSet.has(r.date));
      missed.sort((a, b) => a.date.localeCompare(b.date));

      res.json(missed.map(r => ({
        date: r.date,
        shift: { id: r.id, storeId: r.storeId, startTime: r.startTime, endTime: r.endTime, date: r.date },
        timesheet: null,
      })));
    } catch (err) {
      console.error("Error fetching missed shifts:", err);
      res.status(500).json({ error: "Failed to fetch missed shifts" });
    }
  });

  // GET /api/portal/cycle-timesheets?employeeId=X&cycleStart=YYYY-MM-DD&cycleEnd=YYYY-MM-DD
  // Returns submitted shift timesheets for the given cycle period.
  // Also returns payrollProcessed: true if a payroll record covers this cycle.
  app.get("/api/portal/cycle-timesheets", requirePortalAuth, async (req: Request, res: Response) => {
    try {
      const { employeeId, cycleStart, cycleEnd } = req.query;
      if (!employeeId || !cycleStart || !cycleEnd) {
        return res.status(400).json({ error: "employeeId, cycleStart, cycleEnd required" });
      }

      const [timesheets, payrolls] = await Promise.all([
        storage.getShiftTimesheets({
          employeeId: employeeId as string,
          startDate: cycleStart as string,
          endDate: cycleEnd as string,
        }),
        storage.getPayrolls({
          employeeId: employeeId as string,
          periodStart: cycleStart as string,
          periodEnd: cycleEnd as string,
        }),
      ]);

      // payroll is "processed" if any payroll record exists for this exact cycle
      const payrollProcessed = payrolls.length > 0;

      res.json({ timesheets, payrollProcessed });
    } catch (err) {
      console.error("Error fetching cycle timesheets:", err);
      res.status(500).json({ error: "Failed to fetch cycle timesheets" });
    }
  });

  // GET /api/portal/history?employeeId=X
  // Returns all payroll cycles (from ANCHOR to current cycle end) with timesheet + payroll status.
  app.get("/api/portal/history", requirePortalAuth, async (req: Request, res: Response) => {
    try {
      const { employeeId } = req.query;
      if (!employeeId) return res.status(400).json({ error: "employeeId required" });

      const today = new Date().toISOString().split("T")[0];
      const currentCycleStart = getPayrollCycleStart(today);
      const currentCycleEnd   = getPayrollCycleEnd(currentCycleStart);

      // Build list of all cycles from anchor to current cycle end
      const cycles: { cycleStart: string; cycleEnd: string }[] = [];
      let cs = PAYROLL_CYCLE_ANCHOR;
      while (cs <= currentCycleStart) {
        const ce = getPayrollCycleEnd(cs);
        cycles.push({ cycleStart: cs, cycleEnd: ce });
        cs = shiftDate(ce, 1);
      }

      // Bulk-fetch all data from anchor to current cycle end
      const [allRosters, allTimesheets, allPayrolls] = await Promise.all([
        storage.getRosters({ employeeId: employeeId as string, startDate: PAYROLL_CYCLE_ANCHOR, endDate: currentCycleEnd }),
        storage.getShiftTimesheets({ employeeId: employeeId as string, startDate: PAYROLL_CYCLE_ANCHOR, endDate: currentCycleEnd }),
        storage.getPayrolls({ employeeId: employeeId as string }),
      ]);

      // Get published-week flags for each (storeId, weekStart) combination in rosters
      const weekMonday = (dateStr: string) => {
        const d = new Date(dateStr + "T00:00:00");
        const dow = d.getDay();
        const diff = dow === 0 ? -6 : 1 - dow;
        d.setDate(d.getDate() + diff);
        return d.toISOString().split("T")[0];
      };
      const storeWeekKeys = [...new Set(allRosters.map(r => `${r.storeId}|${weekMonday(r.date)}`))];
      const pubResults = await Promise.all(
        storeWeekKeys.map(async key => {
          const [sid, ws] = key.split("|");
          const pub = await storage.isRosterWeekPublished(sid, ws);
          return { key, pub };
        })
      );
      const publishedSet = new Set(pubResults.filter(r => r.pub).map(r => r.key));

      // Index timesheets by date
      const tsMap = new Map<string, typeof allTimesheets[0]>();
      allTimesheets.forEach(ts => tsMap.set(ts.date, ts));

      // Index published rosters by date
      const rosterMap = new Map<string, typeof allRosters[0]>();
      allRosters
        .filter(r => publishedSet.has(`${r.storeId}|${weekMonday(r.date)}`))
        .forEach(r => rosterMap.set(r.date, r));

      // Index payrolls by period
      const payrollMap = new Map<string, typeof allPayrolls[0]>();
      allPayrolls.forEach(p => payrollMap.set(p.periodStart, p));

      // Build result cycles (newest first)
      const result = [...cycles].reverse().map(({ cycleStart, cycleEnd }) => {
        const payroll = payrollMap.get(cycleStart) ??
          allPayrolls.find(p => p.periodStart <= cycleStart && p.periodEnd >= cycleStart);

        let cycleStatus: "PAID" | "APPROVED" | "PENDING";
        if (payroll && payroll.isBankTransferDone) cycleStatus = "PAID";
        else if (payroll) cycleStatus = "APPROVED";
        else cycleStatus = "PENDING";

        // Build per-day entries
        const entries: Array<{
          date: string;
          shift: { storeId: string; startTime: string; endTime: string } | null;
          timesheet: typeof allTimesheets[0] | null;
        }> = [];

        // Only include days up to yesterday (can't log today or future from history)
        const lastDate = cycleEnd < today ? cycleEnd : shiftDate(today, -1);

        let d = cycleStart;
        while (d <= lastDate) {
          const roster = rosterMap.get(d);
          const ts = tsMap.get(d);
          if (roster || ts) {
            entries.push({
              date: d,
              shift: roster ? { storeId: roster.storeId, startTime: roster.startTime, endTime: roster.endTime } : null,
              timesheet: ts ?? null,
            });
          }
          d = shiftDate(d, 1);
        }

        return { cycleStart, cycleEnd, cycleStatus, payrollId: payroll?.id ?? null, entries };
      }).filter(c => c.entries.length > 0 || c.cycleStatus !== "PENDING");

      res.json(result);
    } catch (err) {
      console.error("Error fetching portal history:", err);
      res.status(500).json({ error: "Failed to fetch history" });
    }
  });

  // Managers = active MANAGER / ADMIN roles (the owner is the ADMIN). Names only: the list a staff member picks "Approved by" from.
  const portalManagers = async () => (await storage.getEmployees({ status: "ACTIVE" }))
    .filter(e => ["MANAGER", "ADMIN"].includes((e.role ?? "").toUpperCase()))
    .map(e => ({ id: e.id, name: e.nickname || e.firstName }));
  app.get("/api/portal/managers", requirePortalAuth, async (_req: Request, res: Response) => {
    try { res.json(await portalManagers()); } catch { res.status(500).json({ error: "Failed to fetch managers" }); }
  });

  // GET /api/portal/timesheet?employeeId=X&date=YYYY-MM-DD
  app.get("/api/portal/timesheet", requirePortalAuth, async (req: Request, res: Response) => {
    try {
      const { employeeId, date } = req.query;
      if (!employeeId || !date) return res.status(400).json({ error: "employeeId and date required" });
      const ts = await storage.getShiftTimesheet(employeeId as string, date as string);
      res.json({ timesheet: ts ?? null });
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch timesheet" });
    }
  });

  // POST /api/portal/timesheet — submit timesheet
  app.post("/api/portal/timesheet", requirePortalAuth, async (req: Request, res: Response) => {
    try {
      const { storeId, employeeId, date, actualStartTime, actualEndTime, adjustmentReason } = req.body;
      if (!storeId || !employeeId || !date || !actualStartTime || !actualEndTime) {
        return res.status(400).json({ error: "Missing required fields" });
      }
      const existing = await storage.getShiftTimesheet(employeeId, date);
      if (existing) return res.status(409).json({ error: "Timesheet already submitted for today" });
      // Longer than the roster (portal Home, 2026-12-03): the staff member says whether a manager approved the extra time, and who.
      // shortcut: kept as words at the end of the reason, so every screen that shows the reason shows it; give it its own column when it has to be filtered or counted.
      let reason: string | null = adjustmentReason ?? null;
      const ok = req.body.managerApproval; // undefined (not longer than the roster) | "none" | a manager's employee id
      if (ok === "none") reason = `${reason ?? ""} — Not approved by a manager`.trim();
      else if (typeof ok === "string" && ok) {
        const by = (await portalManagers()).find(m => m.id === ok);
        if (!by || by.id === employeeId) return res.status(400).json({ error: "Pick the manager who approved the extra time (not yourself)" });
        reason = `${reason ?? ""} — Manager approved: ${by.name}`.trim();
      }
      const ts = await storage.createShiftTimesheet({
        storeId,
        employeeId,
        date,
        actualStartTime,
        actualEndTime,
        adjustmentReason: reason,
        status: "PENDING",
      });
      res.status(201).json(ts);
    } catch (err) {
      res.status(500).json({ error: "Failed to submit timesheet" });
    }
  });

  // POST /api/portal/unscheduled-timesheet — log hours when no roster shift exists
  app.post("/api/portal/unscheduled-timesheet", requirePortalAuth, async (req: Request, res: Response) => {
    try {
      const { storeId, employeeId, date, actualStartTime, actualEndTime, adjustmentReason } = req.body;
      if (!storeId || !employeeId || !date || !actualStartTime || !actualEndTime || !adjustmentReason?.trim()) {
        return res.status(400).json({ error: "storeId, employeeId, date, actualStartTime, actualEndTime, and adjustmentReason are all required" });
      }
      const ts = await storage.createShiftTimesheet({
        storeId,
        employeeId,
        date,
        actualStartTime,
        actualEndTime,
        adjustmentReason: adjustmentReason.trim(),
        status: "PENDING",
        isUnscheduled: true,
      });
      res.status(201).json(ts);
    } catch (err) {
      res.status(500).json({ error: "Failed to log unscheduled shift" });
    }
  });

  // ===== END EMPLOYEE PORTAL ROUTES =====

  // ===== TIMESHEET APPROVAL ROUTES =====

  // GET /api/admin/approvals — enriched shift timesheets with employee, store, scheduled shift
  // §6.3.13 Employee form required-field settings (admin global).
  // GET returns the currently required field names.
  app.get("/api/admin/employee-field-requirements", async (_req: Request, res: Response) => {
    try {
      const requiredFields = await storage.getEmployeeFieldRequirements();
      res.json({ requiredFields, ownerOnlyFields: ownerOnlyNow() });
    } catch (error) {
      console.error("Error fetching employee field requirements:", error);
      res.status(500).json({ error: "Failed to fetch employee field requirements" });
    }
  });

  // PUT { requiredFields: string[] } — replaces the list wholesale.
  app.put("/api/admin/employee-field-requirements", async (req: Request, res: Response) => {
    try {
      if ((req.user?.role ?? "").toUpperCase() !== "ADMIN") {
        return res.status(403).json({ error: "FORBIDDEN_ADMIN_ONLY", message: "Admin role required" });
      }
      // { requiredFields, ownerOnlyFields } — both lists whole; only fields of shared/employeeFields.ts are kept
      if (!Array.isArray(req.body?.requiredFields) || !Array.isArray(req.body?.ownerOnlyFields)) {
        return res.status(400).json({ error: "requiredFields and ownerOnlyFields must be arrays" });
      }
      const rules = cleanFieldRules(req.body);
      await storage.setEmployeeFieldRequirements(rules.requiredFields);
      await saveOwnerOnly(rules.ownerOnlyFields);
      res.json(rules);
    } catch (error) {
      console.error("Error setting employee field requirements:", error);
      res.status(500).json({ error: "Failed to set employee field requirements" });
    }
  });

  app.get("/api/admin/approvals", async (req: Request, res: Response) => {
    try {
      const statusFilter = (req.query.status as string) || "PENDING";
      // REJECTED is an internal tombstone — never surface it in the approvals list
      const rawTimesheets = await storage.getShiftTimesheets(statusFilter !== "ALL" ? { status: statusFilter } : {});
      const timesheets = rawTimesheets.filter((ts: any) => ts.status !== "REJECTED");
      // Scheduled times come from `rosters` — the table the Roster Builder writes to.
      // The legacy `shifts` table is empty in production and left every Scheduled/Diff
      // column blank; see docs/superpowers/specs/2026-07-28-attendance-roster-comparison-design.md
      const [allEmployees, allStores, allRosters] = await Promise.all([
        storage.getEmployees(),
        storage.getStores(),
        storage.getRosters(),
      ]);
      // Indexed by employee+store+date — an employee can be rostered at two stores
      // on the same day, so the store must be part of the key.
      const rosterByKey = new Map<string, typeof allRosters[number]>();
      allRosters.forEach(r => rosterByKey.set(`${r.employeeId}|${r.storeId}|${r.date}`, r));
      const enriched = timesheets.map(ts => {
        const employee = allEmployees.find(e => e.id === ts.employeeId);
        const store = allStores.find(s => s.id === ts.storeId);
        const scheduledRoster = rosterByKey.get(`${ts.employeeId}|${ts.storeId}|${ts.date}`) ?? null;
        return {
          ...ts,
          employeeName: employee ? `${employee.firstName} ${employee.lastName}` : "Unknown",
          employeeNickname: employee?.nickname ?? null,
          storeName: store?.name ?? "Unknown",
          storeCode: store?.code ?? "",
          scheduledStartTime: scheduledRoster?.startTime ?? null,
          scheduledEndTime: scheduledRoster?.endTime ?? null,
        };
      });
      res.json(enriched);
    } catch (err) {
      console.error("Error fetching approvals:", err);
      res.status(500).json({ error: "Failed to fetch approvals" });
    }
  });

  // ── Timesheet-approval deadline (manager lock + Director override) ──────────
  // Sydney-local "today" — the cycle close boundary flips at midnight Sydney time.
  const sydneyTodayStr = () => new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" });
  const isAdminReq = (req: Request) => (req.user?.role ?? "").toUpperCase() === "ADMIN";

  // Returns a 403 payload if the (storeId, date) cycle is locked for this manager;
  // null if allowed. ADMIN always allowed. Override (per store+cycle) re-opens it.
  async function approvalLockBlock(req: Request, storeId: string | undefined, date: string): Promise<{ error: string; message: string; deadline: string } | null> {
    if (isAdminReq(req)) return null;
    const cycleStart = getPayrollCycleStart(date);
    if (!isCycleApprovalClosed(cycleStart, sydneyTodayStr())) return null;
    if (storeId) {
      const override = await storage.getApprovalOverride(storeId, cycleStart);
      if (override) return null;
    }
    const deadline = getApprovalDeadlineMonday(cycleStart);
    return {
      error: "CYCLE_LOCKED",
      deadline,
      message: `이 급여 주기(${cycleStart} ~ ${getPayrollCycleEnd(cycleStart)})의 근무시간 승인은 ${deadline}(월) 자정에 마감되었습니다. 수정이 필요하면 Director에게 연락하세요.`,
    };
  }
  // Guard helper for :id routes — loads the sheet, enforces the lock. Returns the
  // sheet if allowed; otherwise sends the response and returns null.
  async function loadSheetOrLock(req: Request, res: Response): Promise<any | null> {
    const sheet = await storage.getShiftTimesheetById(req.params.id);
    if (!sheet) { res.status(404).json({ error: "Timesheet not found" }); return null; }
    const block = await approvalLockBlock(req, sheet.storeId, sheet.date);
    if (block) { res.status(403).json(block); return null; }
    return sheet;
  }

  // GET cycle approval status — used by the Approve screen banner. Readable by managers.
  app.get("/api/admin/approvals/cycle-status", async (req: Request, res: Response) => {
    try {
      const { storeId, cycleStart } = req.query as Record<string, string>;
      if (!cycleStart) return res.status(400).json({ error: "cycleStart is required" });
      const today = sydneyTodayStr();
      const closed = isCycleApprovalClosed(cycleStart, today);
      const overrideActive = storeId && storeId !== "ALL"
        ? !!(await storage.getApprovalOverride(storeId, cycleStart))
        : false;
      // Per-store list so the "All stores" view can tell which stores the Director re-opened.
      const unlockedStoreIds: string[] = [];
      if (closed) {
        for (const s of await storage.getStores()) {
          if (await storage.getApprovalOverride(s.id, cycleStart)) unlockedStoreIds.push(s.id);
        }
      }
      res.json({
        cycleStart,
        cycleEnd: getPayrollCycleEnd(cycleStart),
        deadlineMonday: getApprovalDeadlineMonday(cycleStart),
        closed,
        overrideActive,
        unlockedStoreIds,
        serverToday: today,
      });
    } catch (err) {
      console.error("Error fetching cycle status:", err);
      res.status(500).json({ error: "Failed to fetch cycle status" });
    }
  });

  // POST unlock a closed cycle for a store (Director only). Manual re-lock required.
  app.post("/api/admin/approvals/unlock-cycle", async (req: Request, res: Response) => {
    try {
      if (!isAdminReq(req)) return res.status(403).json({ error: "FORBIDDEN", message: "Director (ADMIN) only" });
      const { storeId, cycleStart } = req.body as { storeId?: string; cycleStart?: string };
      if (!storeId || !cycleStart) return res.status(400).json({ error: "storeId and cycleStart are required" });
      const row = await storage.createApprovalOverride({ storeId, cycleStart, unlockedBy: req.user?.id ?? null });
      res.status(201).json(row);
    } catch (err) {
      console.error("Error unlocking cycle:", err);
      res.status(500).json({ error: "Failed to unlock cycle" });
    }
  });

  // POST re-lock a previously unlocked cycle (Director only).
  app.post("/api/admin/approvals/relock-cycle", async (req: Request, res: Response) => {
    try {
      if (!isAdminReq(req)) return res.status(403).json({ error: "FORBIDDEN", message: "Director (ADMIN) only" });
      const { storeId, cycleStart } = req.body as { storeId?: string; cycleStart?: string };
      if (!storeId || !cycleStart) return res.status(400).json({ error: "storeId and cycleStart are required" });
      const removed = await storage.deleteApprovalOverride(storeId, cycleStart);
      res.json({ removed });
    } catch (err) {
      console.error("Error re-locking cycle:", err);
      res.status(500).json({ error: "Failed to re-lock cycle" });
    }
  });

  // PUT /api/admin/approvals/:id/approve — approve as-is
  app.put("/api/admin/approvals/:id/approve", async (req: Request, res: Response) => {
    try {
      if (!(await loadSheetOrLock(req, res))) return;
      const ts = await storage.updateShiftTimesheet(req.params.id, { status: "APPROVED" });
      if (!ts) return res.status(404).json({ error: "Timesheet not found" });
      res.json(ts);
    } catch (err) {
      res.status(500).json({ error: "Failed to approve timesheet" });
    }
  });

  // PUT /api/admin/approvals/:id/edit-approve — edit times then approve
  app.put("/api/admin/approvals/:id/edit-approve", async (req: Request, res: Response) => {
    try {
      const { actualStartTime, actualEndTime, adjustmentReason } = req.body;
      if (!actualStartTime || !actualEndTime || !adjustmentReason?.trim()) {
        return res.status(400).json({ error: "actualStartTime, actualEndTime, and adjustmentReason are required" });
      }
      const sheet = await loadSheetOrLock(req, res);
      if (!sheet) return;
      const ts = await storage.updateShiftTimesheet(req.params.id, {
        actualStartTime,
        actualEndTime,
        adjustmentReason: adjustmentReason.trim(),
        status: "APPROVED",
      });
      if (!ts) return res.status(404).json({ error: "Timesheet not found" });
      tell.timesheetChanged(sheet, { start: actualStartTime, end: actualEndTime }, adjustmentReason, req.user?.id);
      res.json(ts);
    } catch (err) {
      res.status(500).json({ error: "Failed to edit and approve timesheet" });
    }
  });

  // PUT /api/admin/approvals/:id/update-times — update times only (no status change)
  app.put("/api/admin/approvals/:id/update-times", async (req: Request, res: Response) => {
    try {
      const { actualStartTime, actualEndTime } = req.body;
      if (!actualStartTime || !actualEndTime) {
        return res.status(400).json({ error: "actualStartTime and actualEndTime are required" });
      }
      const sheet = await loadSheetOrLock(req, res);
      if (!sheet) return;
      const ts = await storage.updateShiftTimesheet(req.params.id, { actualStartTime, actualEndTime });
      if (!ts) return res.status(404).json({ error: "Timesheet not found" });
      tell.timesheetChanged(sheet, { start: actualStartTime, end: actualEndTime }, null, req.user?.id);
      res.json(ts);
    } catch (err) {
      res.status(500).json({ error: "Failed to update timesheet times" });
    }
  });

  // DELETE /api/admin/approvals/:id — permanently remove a shift timesheet record
  // PATCH /api/admin/approvals/:id/reject — soft-delete: mark as REJECTED (tombstone)
  app.patch("/api/admin/approvals/:id/reject", async (req: Request, res: Response) => {
    try {
      const sheet = await loadSheetOrLock(req, res);
      if (!sheet) return;
      const ts = await storage.updateShiftTimesheet(req.params.id, { status: "REJECTED" });
      if (!ts) return res.status(404).json({ error: "Timesheet not found" });
      tell.timesheetChanged(sheet, null, null, req.user?.id);
      res.json(ts);
    } catch (err) {
      console.error("Error rejecting timesheet:", err);
      res.status(500).json({ error: "Failed to reject timesheet" });
    }
  });

  app.delete("/api/admin/approvals/:id", async (req: Request, res: Response) => {
    try {
      const sheet = await loadSheetOrLock(req, res);
      if (!sheet) return;
      const success = await storage.deleteShiftTimesheet(req.params.id);
      if (!success) return res.status(404).json({ error: "Timesheet not found" });
      tell.timesheetChanged(sheet, null, null, req.user?.id);
      res.json({ success: true });
    } catch (err) {
      console.error("Error deleting timesheet:", err);
      res.status(500).json({ error: "Failed to delete timesheet" });
    }
  });

  // POST /api/admin/approvals/add-shift — manager manually adds a missing approved shift
  app.post("/api/admin/approvals/add-shift", async (req: Request, res: Response) => {
    try {
      const { storeId, employeeId, date, actualStartTime, actualEndTime } = req.body;
      if (!storeId || !employeeId || !date || !actualStartTime || !actualEndTime) {
        return res.status(400).json({ error: "storeId, employeeId, date, actualStartTime, and actualEndTime are required" });
      }
      const addBlock = await approvalLockBlock(req, storeId, date);
      if (addBlock) return res.status(403).json(addBlock);
      const ts = await storage.createShiftTimesheet({
        storeId,
        employeeId,
        date,
        actualStartTime,
        actualEndTime,
        status: "APPROVED",
        isUnscheduled: true,
        adjustmentReason: "Added by manager",
      });
      res.status(201).json(ts);
    } catch (err) {
      console.error("Error adding missing shift:", err);
      res.status(500).json({ error: "Failed to add shift" });
    }
  });

  // POST /api/admin/approvals/bulk-approve — bulk approve by IDs
  app.post("/api/admin/approvals/bulk-approve", async (req: Request, res: Response) => {
    try {
      const { ids } = req.body;
      if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ error: "ids array is required" });
      }
      const sheets = await Promise.all(ids.map((id: string) => storage.getShiftTimesheetById(id)));
      for (const s of sheets) {
        if (!s) continue;
        const b = await approvalLockBlock(req, s.storeId, s.date);
        if (b) return res.status(403).json(b);
      }
      const results = await Promise.all(ids.map(id => storage.updateShiftTimesheet(id, { status: "APPROVED" })));
      res.json({ approved: results.filter(Boolean).length });
    } catch (err) {
      res.status(500).json({ error: "Failed to bulk approve timesheets" });
    }
  });

  // POST /api/admin/approvals/bulk-revert — revert APPROVED timesheets back to PENDING
  app.post("/api/admin/approvals/bulk-revert", async (req: Request, res: Response) => {
    try {
      const { ids } = req.body;
      if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ error: "ids array is required" });
      }
      const sheets = await Promise.all(ids.map((id: string) => storage.getShiftTimesheetById(id)));
      for (const s of sheets) {
        if (!s) continue;
        const b = await approvalLockBlock(req, s.storeId, s.date);
        if (b) return res.status(403).json(b);
      }
      const results = await Promise.all(ids.map(id => storage.updateShiftTimesheet(id, { status: "PENDING" })));
      res.json({ reverted: results.filter(Boolean).length });
    } catch (err) {
      res.status(500).json({ error: "Failed to revert timesheets" });
    }
  });

  // POST /api/admin/approvals/auto-fill — create PENDING timesheets for roster entries missing timesheets
  app.post("/api/admin/approvals/auto-fill", async (req: Request, res: Response) => {
    try {
      const { storeId, startDate, endDate } = req.body as { storeId?: string; startDate: string; endDate: string };
      if (!startDate || !endDate) return res.status(400).json({ error: "startDate and endDate are required" });
      const afBlock = await approvalLockBlock(req, storeId, startDate);
      if (afBlock) return res.status(403).json(afBlock);

      // 1. Fetch rosters for the date range (optionally filtered by store)
      const rostersInRange = await storage.getRosters({ storeId: storeId || undefined, startDate, endDate });

      // 2. Fetch ALL existing timesheets for the same range (no status filter — includes REJECTED
      //    tombstones so we never resurrect a shift the manager already dismissed).
      const existingTs = await storage.getShiftTimesheets({ storeId: storeId || undefined, startDate, endDate });
      const existingSet = new Set(existingTs.map(ts => `${ts.employeeId}|${ts.date}`));

      // 3. Find missing ones and create them
      const missing = rostersInRange.filter(r => !existingSet.has(`${r.employeeId}|${r.date}`));

      const created = await Promise.all(
        missing.map(r =>
          storage.createShiftTimesheet({
            storeId: r.storeId,
            employeeId: r.employeeId,
            date: r.date,
            actualStartTime: r.startTime,
            actualEndTime: r.endTime,
            status: "PENDING",
            isUnscheduled: false,
            adjustmentReason: null,
          })
        )
      );

      res.json({ filled: created.length });
    } catch (err) {
      console.error("Error auto-filling timesheets:", err);
      res.status(500).json({ error: "Failed to auto-fill timesheets" });
    }
  });

  // ===== END TIMESHEET APPROVAL ROUTES =====

  // ── Weekly Payroll Summary ──────────────────────────────────────────────────
  // GET /api/admin/weekly-payroll?weekStart=YYYY-MM-DD[&storeId=]
  // Returns approved shiftTimesheets for the Mon-Sun week, enriched with
  // employee hourly rate and calculated gross pay.
  app.get("/api/admin/weekly-payroll", async (req: Request, res: Response) => {
    try {
      const { weekStart, storeId } = req.query as { weekStart?: string; storeId?: string };

      if (!weekStart || !/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) {
        return res.status(400).json({ error: "weekStart (YYYY-MM-DD) is required" });
      }

      // Calculate weekEnd = weekStart + 6 days (Sunday, inclusive through 23:59:59)
      const startD = new Date(weekStart + "T00:00:00");
      const endD = new Date(startD);
      endD.setDate(startD.getDate() + 6);
      const weekEnd = endD.toISOString().slice(0, 10);

      // Fetch all approved shiftTimesheets, optionally filtered by store
      const filters: { status: string; storeId?: string } = { status: "APPROVED" };
      if (storeId && storeId !== "ALL") filters.storeId = storeId;
      const allApproved = await storage.getShiftTimesheets(filters);

      // Filter to week range (date strings sort lexicographically as ISO dates)
      const weekTimesheets = allApproved.filter(ts => ts.date >= weekStart && ts.date <= weekEnd);

      const [allEmployees, allStores] = await Promise.all([
        storage.getEmployees(),
        storage.getStores(),
      ]);

      const calcHoursFromTimes = (start: string, end: string): number => {
        const [sh, sm] = start.split(":").map(Number);
        const [eh, em] = end.split(":").map(Number);
        const diff = (eh * 60 + em) - (sh * 60 + sm);
        return diff < 0 ? (diff + 1440) / 60 : diff / 60;
      };

      const enriched = weekTimesheets.map(ts => {
        const employee = allEmployees.find(e => e.id === ts.employeeId);
        const store = allStores.find(s => s.id === ts.storeId);
        const rate = parseFloat(employee?.rate || "0");
        const hours = Math.round(calcHoursFromTimes(ts.actualStartTime, ts.actualEndTime) * 100) / 100;
        const grossPay = Math.round(hours * rate * 100) / 100;

        return {
          id: ts.id,
          date: ts.date,
          storeId: ts.storeId,
          storeName: store?.name ?? "Unknown",
          storeCode: store?.code ?? "",
          employeeId: ts.employeeId,
          employeeName: employee ? `${employee.firstName} ${employee.lastName}` : "Unknown",
          employeeNickname: employee?.nickname ?? null,
          actualStartTime: ts.actualStartTime,
          actualEndTime: ts.actualEndTime,
          adjustmentReason: ts.adjustmentReason,
          isUnscheduled: ts.isUnscheduled,
          hours,
          rate,
          grossPay,
        };
      });

      // Sort by store then date then employee
      enriched.sort((a, b) => {
        if (a.storeName !== b.storeName) return a.storeName.localeCompare(b.storeName);
        if (a.date !== b.date) return a.date.localeCompare(b.date);
        return a.employeeName.localeCompare(b.employeeName);
      });

      const totalHours = Math.round(enriched.reduce((s, t) => s + t.hours, 0) * 100) / 100;
      const totalGrossPay = Math.round(enriched.reduce((s, t) => s + t.grossPay, 0) * 100) / 100;

      // Per-store subtotals
      const storeMap = new Map<string, { storeId: string; storeName: string; storeCode: string; totalHours: number; totalGrossPay: number; shiftCount: number }>();
      for (const t of enriched) {
        const key = t.storeId;
        if (!storeMap.has(key)) {
          storeMap.set(key, { storeId: t.storeId, storeName: t.storeName, storeCode: t.storeCode, totalHours: 0, totalGrossPay: 0, shiftCount: 0 });
        }
        const s = storeMap.get(key)!;
        s.totalHours = Math.round((s.totalHours + t.hours) * 100) / 100;
        s.totalGrossPay = Math.round((s.totalGrossPay + t.grossPay) * 100) / 100;
        s.shiftCount += 1;
      }

      res.json({
        weekStart,
        weekEnd,
        timesheets: enriched,
        storeSubtotals: Array.from(storeMap.values()),
        summary: {
          totalShifts: enriched.length,
          totalHours,
          totalGrossPay,
        },
      });
    } catch (err) {
      console.error("Error fetching weekly payroll:", err);
      res.status(500).json({ error: "Failed to fetch weekly payroll" });
    }
  });

  // ── AP: Inbound Invoice Email Webhook (Cloudmailin) ─────────────────────────
  // Receives inbound email events from Cloudmailin.
  // Route: POST /api/webhooks/inbound-invoices
  // Always responds 200 so Cloudmailin does not retry endlessly.
  // ══════════════════════════════════════════════════════════════════════════════
  // INBOUND EMAIL WEBHOOK — Human-Trained Rules Engine (deterministic routing)
  // Replaces the old GPT-4o triage step with manager-defined routing rules.
  //
  // Rule actions:
  //   ROUTE_TO_AP   — This sender sends invoices → AP pipeline
  //   ROUTE_TO_TODO — This sender sends tasks    → Smart Inbox / todos
  //   FYI_ARCHIVE   — Informational only         → silently acknowledge
  //   SPAM_DROP     — Junk / unsubscribe         → silently drop
  //   (none)        — Unknown sender             → save to Universal Inbox for human triage
  //
  // Legacy rules (backward-compatible):
  //   ALLOW  → treated as ROUTE_TO_AP
  //   IGNORE → treated as SPAM_DROP
  //
  // ┌─────────────────────────────────────────────────────────────────────────┐
  // │              CORE INVARIANT RULES — DO NOT VIOLATE                     │
  // │  Rule 1 (AP):   An invoice CANNOT be PENDING without a supplierId.     │
  // │                 No supplierId → status MUST be REVIEW. Always.         │
  // │  Rule 2 (Task): A TASK email MUST NEVER enter the AP pipeline.         │
  // │                 It belongs ONLY in the todos table / Smart Inbox.      │
  // └─────────────────────────────────────────────────────────────────────────┘

  // ── Webhook deduplication ────────────────────────────────────────────────
  // Email providers retry on slow responses. We deduplicate by Message-ID
  // (or fallback: sha hash of sender+subject). Entries expire after 10 minutes.
  const _webhookProcessed = new Map<string, number>(); // key → timestamp
  const WEBHOOK_DEDUP_TTL_MS = 10 * 60 * 1000; // 10 minutes

  app.post("/api/webhooks/inbound-invoices", async (req: Request, res: Response) => {
    let webhookClaimed = "";
    try {
      // ── Basic Auth verification ───────────────────────────────────────────────
      const authHeader = req.headers['authorization'];
      if (!authHeader || !authHeader.startsWith('Basic ')) {
        return res.status(401).json({ error: 'Unauthorized' });
      }
      const base64 = authHeader.slice(6);
      const decoded = Buffer.from(base64, 'base64').toString('utf-8');
      const [user, pass] = decoded.split(':');
      if (user !== process.env.CLOUDMAILIN_USER || pass !== process.env.CLOUDMAILIN_PASS) {
        return res.status(401).json({ error: 'Unauthorized' });
      }

      // ── Body parsing ─────────────────────────────────────────────────────────
      let payload = req.body;
      if (!payload || Object.keys(payload).length === 0) {
        try {
          const raw = (req as any).rawBody;
          if (raw) payload = JSON.parse(raw.toString("utf-8"));
        } catch (_) {}
      }

      console.log("[Webhook] Received POST — Content-Type:", req.headers["content-type"]);

      // ── Deduplication: prevent processing the same email twice ───────────────
      // Email providers retry on slow responses (AI processing can take 3–8s).
      // Message-IDs are also kept in inbound_messages: the same mail can come from Cloudmailin and from the Gmail poller.
      // We use Message-ID (globally unique per RFC 2822) as the dedup key.
      // Fallback: hash of sender+subject for providers that strip Message-ID.
      {
        const msgId: string = (
          payload?.headers?.["message-id"] ??
          payload?.headers?.["Message-ID"] ??
          payload?.headers?.message_id ??
          payload?.message_id ??
          ""
        ).toString().trim();

        const rawFrom = (payload?.headers?.from ?? payload?.from ?? "").toString().trim();
        const rawSubj = (payload?.headers?.subject ?? payload?.subject ?? "").toString().trim();
        // Generate a stable dedup key
        const dedupKey = msgId
          ? `msgid:${msgId}`
          : `fallback:${rawFrom}|${rawSubj}`;

        // Purge expired entries (older than 10 minutes)
        const now = Date.now();
        for (const [k, ts] of _webhookProcessed.entries()) {
          if (now - ts > WEBHOOK_DEDUP_TTL_MS) _webhookProcessed.delete(k);
        }

        if (_webhookProcessed.has(dedupKey)) {
          console.log(`[Webhook] DUPLICATE detected (${dedupKey}) — returning 200 immediately`);
          return res.status(200).json({ received: true, action: "duplicate_skipped", dedupKey });
        }
        _webhookProcessed.set(dedupKey, now);
        console.log(`[Webhook] Dedup key registered: ${dedupKey}`);
        if (msgId && !(await claimMessageId(msgId, payload?._source === "gmail" ? "gmail" : "cloudmailin"))) {
          console.log(`[Webhook] Already taken in (${msgId}) — skipped`);
          return res.status(200).json({ received: true, action: "duplicate_skipped", dedupKey });
        }
        if (msgId) webhookClaimed = msgId;
      }

      // ── Extract sender (use headers.from only — envelope.from has Gmail artifacts) ──
      const rawHeaderFrom: string = (payload?.headers?.from ?? "").toString();

      // Helper: extract { email, name } from "Display Name <email>" or bare "email"
      function extractEmailAndName(h: string): { email: string; name: string | null } {
        const m = h.match(/<([^>]+)>/);
        const email = (m ? m[1] : h).trim().toLowerCase();
        const rawName = h.includes("<") ? h.split("<")[0].trim().replace(/^["'\s]+|["'\s]+$/g, "") : "";
        return { email, name: rawName || null };
      }

      // Priority 1: X-Original-Sender header
      //   Google Groups / mailing lists set this to the REAL sender's address.
      const rawXOrigSender = (
        payload?.headers?.["x-original-sender"] ??
        payload?.headers?.x_original_sender ??
        ""
      ).toString().trim();

      // Priority 2: "via" pattern in From header
      //   Gmail / Google Groups formats the From as:
      //     'real@supplier.com' via GroupName <alias@eatem.com.au>
      //   The real sender email appears BEFORE the word "via".
      //   This regex captures it whether it's bare or quoted.
      const viaEmailPattern =
        /^["']?([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})["']?\s+via\s+/i;
      const viaMatch = rawHeaderFrom.match(viaEmailPattern);

      // Priority 3 & 4: Reply-To header
      //   Accounting platforms (Xero, MYOB, QuickBooks) send FROM their own service
      //   domain but always set Reply-To to the real supplier's email address.
      const rawReplyTo = (
        payload?.headers?.["reply-to"] ??
        payload?.headers?.reply_to ??
        ""
      ).toString().trim();

      // ── Known generic accounting / mail-service sender domains ────────────────
      // Emails FROM these addresses are never the true supplier — the supplier's
      // real address is always in the Reply-To header.
      const GENERIC_SERVICE_DOMAINS = new Set([
        "post.xero.com", "xero.com",
        "myob.com", "myobaccountsright.com.au",
        "quickbooks.com", "intuit.com",
        "qbo.intuit.com",
        "invoicing.squareup.com",
        "mail.wave.com",
        "freshbooks.com",
        "sage.com",
        "numberkeepers.com.au",
        // Inventory/ERP SaaS that sends on the supplier's behalf — the
        // real sender lives in Reply-To. Escalate Hospitality uses this.
        "unleashedsoftware.com",
        // invoice apps: Primeline Butchery's invoices come from noreply@invoicemaker.au, its address is the Reply-To
        "invoicemaker.au",
      ]);

      function isGenericService(email: string): boolean {
        const domain = email.split("@")[1]?.toLowerCase() ?? "";
        // subdomains too: Newline's MYOB statements come from accountright@apps.myob.com
        return Array.from(GENERIC_SERVICE_DOMAINS).some(d => domain === d || domain.endsWith(`.${d}`));
      }

      // Extract supplier display name from subject lines generated by accounting software
      // e.g. "Invoice from Pearl Seafoods" → "Pearl Seafoods"
      function extractSupplierFromSubject(subj: string): string | null {
        const patterns = [
          /^Invoice from (.+?)(?:\s+for\s+|\s*[-–|]|\s*$)/i,
          /^Statement from (.+?)(?:\s+for\s+|\s*[-–|]|\s*$)/i,
          /^Remittance Advice from (.+?)(?:\s+for\s+|\s*[-–|]|\s*$)/i,
          /^Credit Note from (.+?)(?:\s+for\s+|\s*[-–|]|\s*$)/i,
          /^Quote from (.+?)(?:\s+for\s+|\s*[-–|]|\s*$)/i,
          /^Receipt from (.+?)(?:\s+for\s+|\s*[-–|]|\s*$)/i,
          /^(.+?)\s+sent you an? (?:invoice|statement|quote|receipt|credit note)/i,
          /^(?:INV|BILL|STMT)-\S+\s+from (.+?)(?:\s*[-–|]|\s*$)/i,
        ];
        for (const p of patterns) {
          const m = subj.match(p);
          if (m?.[1]) return m[1].trim();
        }
        return null;
      }

      // Extract subject early so we can use it in the sender resolution block below
      const rawSubject: string = (payload?.headers?.subject ?? "").toString();

      let senderEmail: string;
      let resolvedSenderName: string | null;

      const xOrigExtracted = rawXOrigSender ? extractEmailAndName(rawXOrigSender) : null;
      // Only trust X-Original-Sender when it's a real supplier address.
      // Xero's Google-Groups-forwarded invoices set X-Original-Sender to
      // messaging-service@post.xero.com (a generic service address), which is
      // LESS useful than the Reply-To header. Skip in that case so we fall
      // through to Reply-To resolution.
      const useXOrigSender = !!xOrigExtracted?.email && !isGenericService(xOrigExtracted.email);

      if (useXOrigSender && xOrigExtracted) {
        // Priority 1: X-Original-Sender (Google Groups mailing lists — real sender)
        senderEmail = xOrigExtracted.email;
        resolvedSenderName = xOrigExtracted.name ?? senderEmail;
        console.log("[Webhook] Sender from X-Original-Sender:", senderEmail);
      } else if (viaMatch) {
        // Priority 2: "via" pattern in From header (Google Groups)
        senderEmail = viaMatch[1].toLowerCase();
        resolvedSenderName = senderEmail;
        console.log("[Webhook] Sender from via-pattern:", senderEmail);
      } else {
        const fromExtracted  = extractEmailAndName(rawHeaderFrom);
        const replyExtracted = rawReplyTo ? extractEmailAndName(rawReplyTo) : null;

        if (isGenericService(fromExtracted.email) && replyExtracted?.email) {
          // Priority 3: Accounting software (Xero / MYOB / QuickBooks) → use Reply-To
          senderEmail = replyExtracted.email;
          resolvedSenderName = replyExtracted.name ?? fromExtracted.name ?? null;
          console.log(`[Webhook] Sender from Reply-To (generic service "${fromExtracted.email}"):`, senderEmail);
        } else if (replyExtracted?.email && replyExtracted.email !== fromExtracted.email) {
          // Priority 4: Reply-To differs from From (general list-manager / forwarding case)
          senderEmail = replyExtracted.email;
          resolvedSenderName = replyExtracted.name ?? fromExtracted.name ?? null;
          console.log("[Webhook] Sender from Reply-To:", senderEmail);
        } else {
          // Priority 5: Standard From header extraction
          senderEmail = fromExtracted.email;
          resolvedSenderName = fromExtracted.name;
          console.log("[Webhook] Sender:", senderEmail);
        }

        // Edge case: sender is still a generic service (Reply-To missing) —
        // try to recover a human-readable supplier name from the subject line
        if (isGenericService(senderEmail) && !resolvedSenderName && rawSubject) {
          const nameFromSubject = extractSupplierFromSubject(rawSubject);
          if (nameFromSubject) {
            resolvedSenderName = nameFromSubject;
            console.log("[Webhook] Supplier name from subject:", resolvedSenderName);
          }
        }
      }

      // ── Clean up "via GroupName" suffix from senderName (Google Groups Pattern B) ──
      // From: "'Natalie Brown' via Accounts <accounts@eatem.com.au>"
      //   extractEmailAndName gives name = "'Natalie Brown' via Accounts"
      // We strip everything from " via " onward and remove surrounding quotes.
      if (resolvedSenderName && /\s+via\s+/i.test(resolvedSenderName)) {
        const cleaned = resolvedSenderName
          .replace(/\s+via\s+.*/i, "")
          .replace(/^["']+|["']+$/g, "")
          .trim();
        if (cleaned) {
          resolvedSenderName = cleaned;
          console.log("[Webhook] Cleaned up via-suffix from senderName →", resolvedSenderName);
        }
      }

      if (!senderEmail) {
        return res.status(200).json({ received: true, action: "ignored", reason: "no_sender" });
      }

      // ── Extract subject, body, attachments ────────────────────────────────────
      let subject: string = payload?.headers?.subject ?? "(no subject)";
      const emailBody: string = payload?.plain
        ? payload.plain.trim()
        : payload?.html
          ? htmlToPlainText(payload.html)
          : "";
      const attachments: any[] = Array.isArray(payload?.attachments) ? payload.attachments : [];
      const hasAttachment = attachments.length > 0;

      // ── Smart Forward Detector ────────────────────────────────────────────────
      // When an internal forwarder (e.g. CEO) forwards a supplier email, the
      // senderEmail becomes the forwarder's address, breaking routing.
      // We extract the original sender from the forwarded block and override.
      // Any @eatem.com.au address is an internal forwarder — expands beyond the CEO alone.
      // Also includes explicit non-eatem forwarder addresses (e.g. personal Gmail).
      const EXTRA_FORWARDER_EMAILS = ["peterkang75@gmail.com"];
      const isInternalForwarder = (email: string) =>
        email.endsWith("@eatem.com.au") || EXTRA_FORWARDER_EMAILS.includes(email);

      let forwarderEmail: string | null = null; // track who forwarded (for notes)

      if (isInternalForwarder(senderEmail)) {
        // ── Pattern A: Standard forwarded block separator (Gmail EN/KO, Outlook) ──
        // Matches:  "---------- Forwarded message ---------" or
        //           "---------- 전달된 메일 ---------" or
        //           "-----Original Message-----"
        // Then finds the first From/보낸사람/발신 field within ~300 chars
        const blockPattern =
          /(?:[-=]{4,}[^<\n]{0,60}(?:forward|전달된|original\s*message|forwarded)[^<\n]{0,60}[-=]{4,}|begin forwarded message)[^\n]*\n[\s\S]{0,300}?(?:from|보낸사람|발신자?\s*:?)[\s:]*(?:[^<\n]*?<)?([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})>?/i;

        const blockMatch = emailBody.match(blockPattern);
        if (blockMatch?.[1] && !isInternalForwarder(blockMatch[1].toLowerCase())) {
          forwarderEmail = senderEmail;
          senderEmail = blockMatch[1].toLowerCase();
          console.log(`[Webhook] Forward detected (block): ${forwarderEmail} → ${senderEmail}`);
        } else if (blockMatch?.[1] && isInternalForwarder(blockMatch[1].toLowerCase())) {
          console.log(`[Webhook] Forward block found but extracted sender is also internal (${blockMatch[1]}) — keeping original forwarder for Triage`);
        }

        // ── Pattern B: Subject starts with "Fwd:" — simpler body scan ──
        // Look for first "From: Name <email>" or "보낸사람: Name <email>" in body
        if (!forwarderEmail && /^fwd:/i.test(subject)) {
          const simplePattern =
            /(?:from|보낸사람|발신자?\s*:?)[\s:]*(?:[^\n<]{0,60}<)?([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})>/i;
          const simpleMatch = emailBody.match(simplePattern);
          if (simpleMatch?.[1] && !isInternalForwarder(simpleMatch[1].toLowerCase())) {
            forwarderEmail = senderEmail;
            senderEmail = simpleMatch[1].toLowerCase();
            console.log(`[Webhook] Forward detected (fwd-subject): ${forwarderEmail} → ${senderEmail}`);
          }
        }

        // ── Extract original subject from the forwarded block ──
        if (forwarderEmail) {
          const subjPattern =
            /(?:subject|제목|주제)[\s:]+(.+?)(?:\r?\n|$)/i;
          const subjMatch = emailBody.match(subjPattern);
          if (subjMatch?.[1]) {
            const extracted = subjMatch[1].trim();
            // Only use if it looks like a real subject (not just whitespace/artifacts)
            if (extracted.length > 1) {
              subject = extracted;
              console.log(`[Webhook] Forward: original subject extracted: "${subject}"`);
            }
          }
          // If no subject in body, strip "Fwd:" prefix from outer subject
          if (!subjMatch && /^fwd:/i.test(subject)) {
            subject = subject.replace(/^(?:fwd:\s*)+/i, "").trim();
          }
        }
      }

      // ── Helper: extract PDF text from a specific attachment object ───────────
      async function extractPdfFromAttachment(att: any): Promise<{ text: string; pdfBase64: string } | null> {
        const rawContent = att.content ?? att.data ?? att.body ?? "";
        let buf: Buffer;
        let pdfBase64: string;
        if (typeof rawContent === "string") {
          buf = Buffer.from(rawContent, "base64");
          pdfBase64 = rawContent;
        } else if (Buffer.isBuffer(rawContent)) {
          buf = rawContent;
          pdfBase64 = rawContent.toString("base64");
        } else return null;
        try {
          const text = await extractPdfText(buf);
          return text.trim() ? { text, pdfBase64 } : null;
        } catch { return null; }
      }

      // ── Helper: resolve storeCode → storeId ──────────────────────────────────
      const allStores = await storage.getStores();
      const sushiStore = allStores.find(s => s.name.toLowerCase().includes("sushi"));
      const sandwichStore = allStores.find(s => s.name.toLowerCase().includes("sandwich"));
      function resolveStoreId(code: string): string | null {
        if (code === "SUSHI" && sushiStore) return sushiStore.id;
        if (code === "SANDWICH" && sandwichStore) return sandwichStore.id;
        return null;
      }

      // ── Helper: fuzzy-match deliveryLocation text against stores table ────────
      // Falls back to this when storeCode = "UNKNOWN" — searches store name and address.
      function resolveStoreFromDelivery(deliveryLocation: string | null | undefined): string | null {
        if (!deliveryLocation) return null;
        const dl = deliveryLocation.toLowerCase();
        for (const store of allStores) {
          const name = (store.name ?? "").toLowerCase();
          // Match store name keywords inside the delivery text
          if (name && dl.includes(name)) return store.id;
          // Try matching a keyword from the store name (first meaningful word)
          const keyword = name.split(/\s+/).find((w: string) => w.length >= 4);
          if (keyword && dl.includes(keyword)) return store.id;
          // Match store address suburb/street if stored on store record
          const addr = ((store as any).address ?? "").toLowerCase();
          if (addr) {
            const suburb = addr.split(",").pop()?.trim() ?? "";
            if (suburb.length >= 3 && dl.includes(suburb)) return store.id;
          }
        }
        return null;
      }

      // ── Helper: scan email body + PDF text for any store's bodyAliases ────────
      // Owner registers per-store fragments (utility account numbers, supply
      // addresses, doing-business-as names) on /admin/stores. The webhook
      // checks every fragment against the haystack and returns the first
      // matching store. Case-insensitive substring match. Whitespace inside
      // an alias is collapsed before matching so "7092 888 010" still hits
      // "7092 888  010" or "7092888010" in the source text.
      function resolveStoreFromBodyAliases(haystack: string | null | undefined): string | null {
        return resolveStoreFromAliases(haystack, allStores as any);
      }

      // ══════════════════════════════════════════════════════════════════════════
      // WHITELIST GATE (strict)
      // The only way an email reaches the AP pipeline is if its sender is on
      // a supplier.contactEmails entry. Everything else is logged to the
      // rejected_emails table so the admin can review who was blocked and
      // optionally promote the sender onto a supplier record.
      //
      // Internal forwarders (accounts@eatem.com.au, etc.) bypass this gate
      // because the REAL sender has already been extracted upstream via the
      // "via"/X-Original-Sender/forward-block detection. If they somehow made
      // it this far without resolving to an external sender, treat them as
      // unknown and reject.
      // ══════════════════════════════════════════════════════════════════════════
      const matchedSupplier = isInternalForwarder(senderEmail)
        ? undefined
        : await storage.findSupplierByEmail(senderEmail);

      if (!matchedSupplier) {
        console.log(`[Webhook] Whitelist reject: sender=${senderEmail} (unknown or still-internal)`);
        await storage.createRejectedEmail({
          senderEmail,
          senderName: resolvedSenderName || null,
          subject,
          body: emailBody.slice(0, 8000),
          hasAttachment,
          rawPayload: { ...payload },
          reviewed: false,
        });
        return res.status(200).json({ received: true, action: "rejected_unknown_sender", sender: senderEmail });
      }
      // matchedSupplier is truthy from this point on

      // ── AP v2: Claude parser branch (behind AP_PARSER flag) ──────────────────
      // When AP_PARSER=claude, each attachment / body-text is understood by a
      // single parseApDocument call instead of the classify+parse pair. Unset or
      // "openai" → legacy path runs byte-identically. Defined here (not at the
      // loop) because the body-text fallback below also consumes these.
      const useClaudeParser = process.env.AP_PARSER === "claude";
      const apStoreProfiles: ApStoreProfile[] = allStores
        .filter((s: any) => s.active && !s.isExternal)
        .map((s: any) => ({
          name: s.name,
          address: s.address ?? null,
          aliases: (s.bodyAliases ?? []).filter(Boolean),
        }));
      const resolveStoreByName = (storeName: string): string | null => {
        if (!storeName || storeName === "UNKNOWN") return null;
        return allStores.find((s: any) => s.name.toLowerCase() === storeName.toLowerCase())?.id ?? null;
      };

      // ══════════════════════════════════════════════════════════════════════════
      // DIRECT SUPPLIER — auto-process AP pipeline
      // Reaching here means matchedSupplier is truthy (triage gate passed).
      // supplierId is confirmed → PENDING is allowed. No PDF → REVIEW.
      // ══════════════════════════════════════════════════════════════════════════
      console.log(`[Webhook] Direct supplier: "${matchedSupplier.name}" — running Micro-Filter`);

      // ── Micro-Filter Step 1: Collect ALL valid invoice attachments ─────────
      // A single email may include multiple PDFs — one per store. We process each
      // attachment independently so each spawns its own invoice row.
      const validInvoiceAttachments = attachments.filter((a: any) => {
        const name = (a.file_name ?? a.filename ?? a.name ?? "").toLowerCase();
        const type = (a.content_type ?? a.contentType ?? a.mimeType ?? a.type ?? "").toLowerCase();
        return name.endsWith(".pdf") || name.endsWith(".jpg") || name.endsWith(".jpeg") || name.endsWith(".png")
          || type.includes("pdf") || type.includes("jpeg") || type.includes("png");
      });

      // No attachment: the invoice may be a download link in the body (Total
      // Equipment). Fetched PDFs then run through the normal attachment loop.
      if (validInvoiceAttachments.length === 0) {
        const linked = await fetchLinkedPdfs(`${emailBody}\n${payload?.html ?? ""}`);
        if (linked.length > 0) {
          console.log(`[Webhook] ${linked.length} linked PDF(s) fetched from the body for "${matchedSupplier.name}"`);
          validInvoiceAttachments.push(...linked);
        }
      }

      // ── Body-text fallback ─────────────────────────────────────────────
      // Some suppliers (AGL, Telstra, Google Workspace, Stripe, etc.) put
      // the invoice details directly in the email body instead of a PDF.
      // Try to parse the body text; create a PENDING row only when the
      // parser returns a positive amount AND at least one of (invoice#,
      // due date). Returns the response to send, or null on any weaker
      // signal so marketing/confirmation emails don't create ghost invoices.
      // Also used when a lone attachment can't be read (Total Equipment's
      // linked PDF is a picture with no text, but the body has amount/REF/due).
      const tryBodyInvoice = async (): Promise<Record<string, unknown> | null> => {
        const bodyTrim = emailBody.trim();
        if (bodyTrim.length >= 120) {
          try {
            let bodyDocType: string;
            let parsedFromBody: any[] | null;
            let bodyApResult: ApParseResult | null = null;
            if (useClaudeParser) {
              bodyApResult = await parseApDocument({
                textContent: bodyTrim,
                supplierHint: matchedSupplier.name,
                supplierIsMultiStore: (matchedSupplier as any).isMultiStore ?? false,
                subject,
                storeProfiles: apStoreProfiles,
              });
              bodyDocType = bodyApResult
                ? (bodyApResult.confidence.docType < 0.7 ? "INVOICE" : bodyApResult.docType)
                : "OTHER";
              parsedFromBody = bodyApResult
                ? bodyApResult.invoices.map((inv) => ({
                    invoiceNumber: inv.invoiceNumber,
                    issueDate: inv.issueDate,
                    dueDate: inv.dueDate,
                    totalAmount: inv.totalAmount,
                    storeCode: "UNKNOWN",
                    extractedSupplierName: bodyApResult!.supplierName,
                    abn: bodyApResult!.abn,
                    deliveryLocation: null,
                    isStatement: bodyApResult!.docType === "STATEMENT",
                    _lineItems: inv.lineItems,
                  }))
                : null;
            } else {
              bodyDocType = await classifyDocumentForAP(bodyTrim);
              parsedFromBody = null;
            }
            if (bodyDocType === "INVOICE" || bodyDocType === "STATEMENT") {
              console.log(`[Webhook] No attachments — body classified as ${bodyDocType}, attempting body-text parse for "${matchedSupplier.name}" (${bodyTrim.length} chars)`);
              if (!useClaudeParser) {
                parsedFromBody = await parseInvoiceWithAI(bodyTrim, matchedSupplier.name, subject);
              }
              const first = parsedFromBody?.[0];
              if (first && first.totalAmount > 0 && (first.invoiceNumber || first.dueDate)) {
                // Dedup against this supplier's existing invoices
                const existingRows = await storage.getSupplierInvoices({ supplierId: matchedSupplier.id });
                const existingInvNums = new Set(existingRows.map(r => invoiceKey(r.invoiceNumber)));
                const invNum = first.invoiceNumber || `BODY-${Date.now()}`;
                if (existingInvNums.has(invoiceKey(invNum))) {
                  console.log(`[Webhook] Body-parse: ${invNum} already exists for ${matchedSupplier.name} — skipping as dupe`);
                  return { received: true, action: "body_parse_duplicate", supplier: matchedSupplier.name, invoiceNumber: invNum };
                }
                // Resolve storeId — try the admin-curated bodyAliases first
                // (the most reliable signal for utility-style suppliers like
                // AGL where the email body has the account number), then
                // fall back to the standard storeCode/history resolver.
                const storesCache = await storage.getStores();
                const aliasMatch = resolveStoreFromBodyAliases(bodyTrim);
                const resolvedStoreId = aliasMatch ?? await resolveStoreIdForInvoice({
                  parsedStoreCode: first.storeCode,
                  parentStoreId: null,
                  supplierId: matchedSupplier.id,
                  storesCache,
                });
                try {
                  await storage.createSupplierInvoice({
                    supplierId: matchedSupplier.id,
                    storeId: resolvedStoreId,
                    invoiceNumber: invNum,
                    invoiceDate: first.issueDate || new Date().toISOString().split("T")[0],
                    dueDate: first.dueDate ?? undefined,
                    amount: first.totalAmount,
                    status: "PENDING",
                    notes: `Auto-imported from email body (no PDF attached).\nFrom: ${senderEmail}\nSubject: ${subject}`,
                    rawExtractedData: {
                      senderEmail,
                      subject,
                      body: bodyTrim.slice(0, 8000),
                      supplier: { supplierName: matchedSupplier.name },
                      invoices: parsedFromBody,
                      _aiParsed: true,
                      _bodyOnlySource: true,
                    },
                  } as any);
                  console.log(`[Webhook] Body-parse SUCCESS: ${matchedSupplier.name} #${invNum} $${first.totalAmount} → PENDING (store=${resolvedStoreId ?? "unassigned"})`);
                  return { received: true, action: "parsed_from_body", supplier: matchedSupplier.name, invoiceNumber: invNum, amount: first.totalAmount };
                } catch (createErr: any) {
                  console.warn(`[Webhook] Body-parse create failed for ${matchedSupplier.name}:`, createErr?.message ?? createErr);
                }
              } else {
                console.log(`[Webhook] Body-parse returned insufficient data (amount=${first?.totalAmount ?? "-"}, inv#=${first?.invoiceNumber ?? "-"}) — FYI_ARCHIVE`);
              }
            } else {
              console.log(`[Webhook] Body classified as ${bodyDocType} — not a payable document, FYI_ARCHIVE`);
            }
          } catch (bodyParseErr: any) {
            console.warn(`[Webhook] Body-parse pipeline threw:`, bodyParseErr?.message ?? bodyParseErr);
          }
        }
        return null;
      };

      if (validInvoiceAttachments.length === 0) {
        const fromBody = await tryBodyInvoice();
        if (fromBody) return res.status(200).json(fromBody);
        console.log(`[Webhook] Micro-Filter: No valid attachments → FYI_ARCHIVE (${matchedSupplier.name})`);
        return res.status(200).json({ received: true, action: "fyi_archived_no_attachment", supplier: matchedSupplier.name, reason: "No PDF/image attachments and body yielded no parseable invoice" });
      }

      console.log(`[Webhook] Processing ${validInvoiceAttachments.length} attachment(s) for "${matchedSupplier.name}"`);

      // ── Supplier name normalizer (for cross-check) ─────────────────────────
      const normalize = (n: string) =>
        n.toLowerCase()
          .replace(/\bpty\.?\s*ltd\.?\b/gi, "")
          .replace(/\binc\.?\b/gi, "")
          .replace(/[^a-z0-9\s]/g, "")
          .replace(/\s+/g, " ")
          .trim();
      const significantWords = (n: string) => n.split(" ").filter((w: string) => w.length >= 4);

      // Pre-fetch existing invoice numbers for this supplier (dedup across attachments)
      const existingForSupplier = await storage.getSupplierInvoices({ supplierId: matchedSupplier.id });
      const existingNumbers = new Set(existingForSupplier.map(inv => invoiceKey(inv.invoiceNumber)));
      const isAutoPay = matchedSupplier.isAutoPay ?? false;
      const today = new Date().toISOString().split("T")[0];

      const created: string[] = [];
      const skipped: string[] = [];
      let reviewCount = 0;
      let confirmationCount = 0;

      // ── Loop: process each attachment independently ─────────────────────────
      for (let attIdx = 0; attIdx < validInvoiceAttachments.length; attIdx++) {
        const att = validInvoiceAttachments[attIdx];
        const attName = att.file_name ?? att.filename ?? att.name ?? `attachment-${attIdx + 1}`;
        console.log(`[Webhook] Attachment ${attIdx + 1}/${validInvoiceAttachments.length}: "${attName}"`);

        // ── Step 2: Extract PDF text ─────────────────────────────────────────
        const pdfResult = await extractPdfFromAttachment(att);

        // ── Step 3: Classify + parse — one call in claude mode, legacy pair otherwise ─
        let docType: string;
        let parsedItems: any[] | null;
        let apResult: ApParseResult | null = null;

        if (useClaudeParser) {
          // Raw base64 comes from the attachment itself; text extraction not needed
          // (Claude reads scanned/image PDFs natively, so pdfResult may be null here).
          const rawBase64: string | null = pdfResult?.pdfBase64
            ?? (typeof (att.content ?? att.data ?? att.body) === "string" ? (att.content ?? att.data ?? att.body) : null);
          const isPdf = attName.toLowerCase().endsWith(".pdf")
            || String(att.content_type ?? att.contentType ?? att.mimeType ?? att.type ?? "").includes("pdf");
          apResult = rawBase64
            ? await parseApDocument({
                fileBase64: rawBase64,
                mediaType: isPdf ? "application/pdf" : (attName.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg"),
                supplierHint: matchedSupplier.name,
                supplierIsMultiStore: (matchedSupplier as any).isMultiStore ?? false,
                subject,
                storeProfiles: apStoreProfiles,
              })
            : null;
          if (!apResult) {
            // API failure or unreadable attachment → REVIEW placeholder (same as legacy unreadable path)
            docType = "INVOICE";
            parsedItems = null;
          } else {
            docType = apResult.confidence.docType < 0.7 ? "INVOICE" : apResult.docType; // low confidence → don't silently skip
            parsedItems = apResult.invoices.map((inv) => ({
              invoiceNumber: inv.invoiceNumber,
              issueDate: inv.issueDate,
              dueDate: inv.dueDate,
              totalAmount: inv.totalAmount,
              storeCode: "UNKNOWN",                    // legacy field unused in claude path
              extractedSupplierName: apResult!.supplierName,
              abn: apResult!.abn,
              deliveryLocation: null,
              isStatement: apResult!.docType === "STATEMENT",
              _lineItems: inv.lineItems,               // carried through to creation step
            }));
          }
        } else {
          const classifyText = pdfResult?.text.trim() ? pdfResult.text : (validInvoiceAttachments.length === 1 ? emailBody : "");
          docType = await classifyDocumentForAP(classifyText || "no text available");
          parsedItems = null; // legacy parse happens after the unreadable/skip guards below
        }

        if (docType === "OTHER" || docType === "REMITTANCE") {
          console.log(`[Webhook] Attachment "${attName}" classified as ${docType} — skipping`);
          confirmationCount++;
          continue;
        }

        // ── Step 4: Handle unreadable PDF (claude: only when the parser returned nothing) ─
        if (useClaudeParser ? !apResult : !pdfResult) {
          // one unreadable attachment: the body may still carry the invoice (as before Oct 2026)
          if (validInvoiceAttachments.length === 1) {
            const fromBody = await tryBodyInvoice();
            if (fromBody) {
              console.log(`[Webhook] Attachment "${attName}" unreadable — used the email body instead`);
              return res.status(200).json({ ...fromBody, unreadableAttachment: attName });
            }
          }
          const placeholder = await storage.createSupplierInvoice({
            supplierId: matchedSupplier.id, storeId: null,
            invoiceNumber: `EMAIL-${Date.now()}-${attIdx}`,
            invoiceDate: today,
            dueDate: undefined, amount: 0, status: "REVIEW",
            notes: `Attachment "${attName}" found but could not be read. Please enter manually.\nFrom: ${senderEmail}\nSubject: ${subject}`,
          });
          created.push(placeholder.id);
          console.log(`[Webhook] Attachment "${attName}" unreadable — created REVIEW placeholder`);
          continue;
        }

        // ── Step 5: Parse with AI (legacy only — claude already produced parsedItems) ─
        if (!useClaudeParser) {
          parsedItems = await parseInvoiceWithAI(pdfResult?.text ?? "", matchedSupplier.name, subject);
        }
        if (!parsedItems || parsedItems.length === 0) {
          console.log(`[Webhook] Attachment "${attName}" — AI parse returned nothing`);
          continue;
        }

        // ── Step 6: PDF Supplier Cross-Check ────────────────────────────────
        // PDF content is ground truth. If supplier name doesn't match, the
        // email may have been forwarded from a different supplier.
        const pdfSupplierName = parsedItems[0]?.extractedSupplierName ?? null;
        let currentSupplier = matchedSupplier;

        if (pdfSupplierName) {
          const normPdf = normalize(pdfSupplierName);
          const normMatched = normalize(currentSupplier.name);
          const pdfWords = significantWords(normPdf);
          const matchedWords = significantWords(normMatched);
          const hasOverlap =
            pdfWords.some(w => normMatched.includes(w)) ||
            matchedWords.some(w => normPdf.includes(w));

          if (!hasOverlap) {
            console.log(`[Webhook] Attachment "${attName}": SUPPLIER MISMATCH — Email→"${currentSupplier.name}" | PDF→"${pdfSupplierName}"`);
            const pdfSupplier = await storage.findSupplierByName(pdfSupplierName);
            // Never redirect to a deactivated row: "Primeline Butchery" (inactive) = Cn Paultry, matched by email.
            if (pdfSupplier?.active) {
              console.log(`[Webhook] Cross-check: redirecting to known supplier "${pdfSupplier.name}"`);
              currentSupplier = pdfSupplier;
            } else {
              // The PDF-extracted supplier name doesn't resolve to any known
              // supplier in the database. The most common cause is the AI
              // grabbing the buyer's company name (the user's own entity)
              // instead of the seller's. Since the inbound email already
              // passed the whitelist gate via findSupplierByEmail above,
              // the email-matched supplier is reliable — trust it and fall
              // through to PENDING creation rather than dumping the row to
              // REVIEW. The mismatch detail goes into the invoice notes for
              // visibility.
              console.log(`[Webhook] Cross-check: PDF supplier "${pdfSupplierName}" not in DB — keeping email-matched "${currentSupplier.name}" (whitelist gate trusted)`);
            }
          }
        }

        // ── Step 7: Create invoices for this attachment ──────────────────────
        // Statement guard: if AI classified as a Statement but returned only 1 row,
        // the grand total was likely grabbed by mistake. Force REVIEW to avoid
        // double-counting the entire statement balance as a single invoice.
        if (pdfResult && looksLikeSalesReport(pdfResult.text)) {
          console.warn(`[Webhook] Attachment "${attName}": supplier SALES REPORT (other customers' invoices) — not creating any invoice.`);
          continue;
        }
        const isStatementAttachment = parsedItems[0]?.isStatement === true;
        if (isStatementAttachment) keepStatement(pdfResult?.pdfBase64, `webhook:${senderEmail}`);
        if (isStatementAttachment) {
          console.log(`[Webhook] Attachment "${attName}": STATEMENT detected (${parsedItems.length} row(s))`);
          if (parsedItems.length === 1) {
            console.warn(`[Webhook] STATEMENT with 1 row — suspected grand-total mis-grab. Forcing REVIEW for "${attName}".`);
            const inv = await storage.createSupplierInvoice({
              supplierId: currentSupplier.id,
              storeId: resolveStoreId(parsedItems[0].storeCode)
                ?? resolveStoreFromBodyAliases(`${pdfResult?.text ?? ""}\n${emailBody ?? ""}`)
                ?? resolveStoreFromDelivery(parsedItems[0].deliveryLocation),
              invoiceNumber: parsedItems[0].invoiceNumber || `STMT-${Date.now()}-${attIdx}`,
              invoiceDate: parsedItems[0].issueDate || today,
              dueDate: parsedItems[0].dueDate ?? undefined,
              amount: parsedItems[0].totalAmount,
              status: "REVIEW",
              rawExtractedData: { pdfBase64: pdfResult?.pdfBase64 ?? null, senderEmail, subject, _isStatement: true },
              notes: `STATEMENT OF ACCOUNT received but only 1 row extracted — possibly a grand-total error. Please verify the amount and individual invoice rows manually.\nFrom: ${senderEmail}\nSubject: ${subject}\nAttachment: ${attName}`,
            });
            reviewCount++;
            created.push(inv.id);
            continue;
          }
        }
        for (const parsed of parsedItems) {
          if (!parsed.invoiceNumber && !parsed.issueDate && !parsed.totalAmount) continue;
          if (parsed.invoiceNumber && existingNumbers.has(invoiceKey(parsed.invoiceNumber))) {
            console.log(`[Webhook] Attachment "${attName}": duplicate invoice ${parsed.invoiceNumber} — skipping`);
            const dupRow = existingForSupplier.find(e => invoiceKey(e.invoiceNumber) === invoiceKey(parsed.invoiceNumber));
            if (dupRow && pdfResult && !isStatementAttachment) {
              await attachOriginalInvoicePdf(dupRow, { pdfBase64: pdfResult.pdfBase64, text: pdfResult.text, amount: parsed.totalAmount, source: `webhook:${senderEmail}` })
                .catch((e: any) => console.warn(`[Webhook] attach original failed for ${parsed.invoiceNumber}:`, e?.message ?? e));
            }
            skipped.push(parsed.invoiceNumber);
            continue;
          }

          // Store resolution. Claude mode: trust the parser's store when it is
          // confident (≥0.7), else fall back to admin-curated bodyAliases.
          // Legacy: storeCode first, then bodyAliases, then deliveryLocation fuzzy match.
          const storeId = useClaudeParser
            ? ((apResult && apResult.confidence.store >= 0.7 ? resolveStoreByName(apResult.store) : null)
                ?? resolveStoreFromBodyAliases(`${pdfResult?.text ?? ""}\n${emailBody ?? ""}`)
                ?? null)
            : (resolveStoreId(parsed.storeCode)
                ?? resolveStoreFromBodyAliases(`${pdfResult?.text ?? ""}\n${emailBody ?? ""}`)
                ?? resolveStoreFromDelivery(parsed.deliveryLocation));
          if (storeId) {
            const storeName = allStores.find(s => s.id === storeId)?.name ?? storeId;
            console.log(`[Webhook] Attachment "${attName}": invoice ${parsed.invoiceNumber} → store "${storeName}" (storeCode=${parsed.storeCode}, delivery="${parsed.deliveryLocation ?? "n/a"}")`);
          } else {
            console.log(`[Webhook] Attachment "${attName}": invoice ${parsed.invoiceNumber} → store UNKNOWN (storeCode=${parsed.storeCode}, delivery="${parsed.deliveryLocation ?? "n/a"}")`);
          }

          // If amount is $0, AI extraction failed — force REVIEW so manager can fill in manually.
          // A real $0 invoice is extremely rare; guarding on amount alone is safest.
          const amountMissing = !parsed.totalAmount || parsed.totalAmount === 0;
          const numberMissing = !parsed.invoiceNumber;
          const needsReview = amountMissing; // Amount is required — $0 always goes to REVIEW

          const invStatus = needsReview ? "REVIEW" : (isAutoPay ? "PAID" : "PENDING");
          const newInv = await storage.createSupplierInvoice({
            supplierId: currentSupplier.id,
            storeId,
            invoiceNumber: parsed.invoiceNumber,
            invoiceDate: parsed.issueDate,
            dueDate: parsed.dueDate ?? undefined,
            amount: parsed.totalAmount,
            status: invStatus,
            rawExtractedData: useClaudeParser
              ? {
                  pdfBase64: pdfResult?.pdfBase64 ?? null, senderEmail, subject,
                  _parser: "claude",
                  _confidence: apResult?.confidence ?? null,
                  _reasoning: apResult?.reasoning ?? null,
                }
              : { pdfBase64: pdfResult?.pdfBase64 ?? null, senderEmail, subject, deliveryLocation: parsed.deliveryLocation ?? null },
            notes: needsReview
              ? `AI could not extract the invoice amount${numberMissing ? " or invoice number" : ""} — please review and fill in manually.\nFrom: ${senderEmail}\nSubject: ${subject}\nAttachment: ${attName}`
              : isAutoPay
                ? `Auto-paid (Direct Debit) via email from ${senderEmail}. Subject: ${subject}. Attachment: ${attName}`
                : `Auto-imported via email from ${senderEmail}. Subject: ${subject}. Attachment: ${attName}`,
          });

          // ── Step 6: Persist parsed line items (claude mode, non-statement) ──
          const lineItems = (parsed as any)._lineItems as any[] | undefined;
          if (useClaudeParser && lineItems && lineItems.length > 0 && !(parsed as any).isStatement) {
            try {
              await storage.createInvoiceLineItems(newInv.id, lineItems.map((li) => ({
                description: li.description, sku: li.sku, qty: li.qty, unit: li.unit,
                unitPrice: li.unitPrice, lineTotal: li.lineTotal, gstAmount: li.gst,
              })));
            } catch (liErr: any) {
              console.warn(`[Webhook] line-item insert failed for ${newInv.id}:`, liErr?.message ?? liErr);
            }
          }

          if (isAutoPay && !needsReview) {
            await storage.createSupplierPayment({
              supplierId: currentSupplier.id, invoiceId: newInv.id,
              paymentDate: parsed.issueDate ?? today, amount: parsed.totalAmount ?? 0,
              method: "AUTO_DEBIT", notes: `Automatic direct debit — ${senderEmail}`,
            });
          }
          created.push(newInv.id);
          if (parsed.invoiceNumber) existingNumbers.add(invoiceKey(parsed.invoiceNumber));
        }
      }
      // ── End attachment loop ─────────────────────────────────────────────────

      return res.status(200).json({
        received: true,
        action: "invoices_created",
        attachmentsProcessed: validInvoiceAttachments.length,
        created: created.length,
        skipped: skipped.length,
        reviewCount,
        confirmationCount,
        supplier: matchedSupplier.name,
      });

    } catch (err) {
      console.error("[Webhook/inbound-invoices] Unhandled error:", err);
      // let the other path (or the next Gmail poll) try this mail again — but not when the invoice is already
      // in the ledger (unique number): retrying that only fails again every poll
      if (webhookClaimed && (err as any)?.code !== "23505") await db.execute(sql`DELETE FROM inbound_messages WHERE message_id = ${webhookClaimed}`).catch(() => {});
      if (!res.headersSent) return res.status(200).send("OK");
      return;
    }
  });

  // ── Notices ───────────────────────────────────────────────────────────────────
  app.get("/api/notices", async (req: Request, res: Response) => {
    try {
      const storeId   = req.query.storeId   as string | undefined;
      const activeOnly = req.query.activeOnly === "true";
      const list = await storage.getNotices({ storeId, activeOnly });
      res.json(list);
    } catch (err) {
      console.error("Error fetching notices:", err);
      res.status(500).json({ error: "Failed to fetch notices" });
    }
  });

  app.post("/api/notices", async (req: Request, res: Response) => {
    try {
      const { insertNoticeSchema } = await import("@shared/schema");
      const parsed = insertNoticeSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
      const notice = await storage.createNotice(parsed.data);
      if (notice.isActive !== false) tell.noticeNew(notice.title, notice.targetStoreId ?? null, req.user?.id);
      res.status(201).json(notice);
    } catch (err) {
      console.error("Error creating notice:", err);
      res.status(500).json({ error: "Failed to create notice" });
    }
  });

  app.put("/api/notices/:id", async (req: Request, res: Response) => {
    try {
      const notice = await storage.updateNotice(req.params.id, req.body);
      if (!notice) return res.status(404).json({ error: "Notice not found" });
      res.json(notice);
    } catch (err) {
      console.error("Error updating notice:", err);
      res.status(500).json({ error: "Failed to update notice" });
    }
  });

  app.delete("/api/notices/:id", async (req: Request, res: Response) => {
    try {
      const ok = await storage.deleteNotice(req.params.id);
      if (!ok) return res.status(404).json({ error: "Notice not found" });
      res.json({ success: true });
    } catch (err) {
      console.error("Error deleting notice:", err);
      res.status(500).json({ error: "Failed to delete notice" });
    }
  });

  // ── AP: Quarantined emails (admin read) ──────────────────────────────────────
  app.get("/api/webhooks/quarantined-emails", async (_req: Request, res: Response) => {
    try {
      const emails = await storage.getQuarantinedEmails();
      res.json(emails);
    } catch (err) {
      console.error("Error fetching quarantined emails:", err);
      res.status(500).json({ error: "Failed to fetch quarantined emails" });
    }
  });

  // ── Email Routing Rules ──────────────────────────────────────────────────────
  app.get("/api/email-routing-rules", async (_req: Request, res: Response) => {
    try {
      const rules = await storage.getEmailRoutingRules();
      res.json(rules);
    } catch (err) {
      console.error("Error fetching email routing rules:", err);
      res.status(500).json({ error: "Failed to fetch email routing rules" });
    }
  });

  app.put("/api/email-routing-rules/:email", async (req: Request, res: Response) => {
    try {
      const email = decodeURIComponent(req.params.email).toLowerCase();
      const { action, supplierName } = req.body;
      const validActions = ["ROUTE_TO_AP", "ROUTE_TO_TODO", "FYI_ARCHIVE", "SPAM_DROP", "ALLOW", "IGNORE"];
      if (!validActions.includes(action)) {
        return res.status(400).json({ error: "action must be one of: ROUTE_TO_AP, ROUTE_TO_TODO, FYI_ARCHIVE, SPAM_DROP" });
      }
      const rule = await storage.upsertEmailRoutingRule({ email, action, supplierName });
      res.json(rule);
    } catch (err) {
      console.error("Error upserting email routing rule:", err);
      res.status(500).json({ error: "Failed to save email routing rule" });
    }
  });

  app.delete("/api/email-routing-rules/:email", async (req: Request, res: Response) => {
    try {
      const email = decodeURIComponent(req.params.email).toLowerCase();
      const deleted = await storage.deleteEmailRoutingRule(email);
      if (!deleted) return res.status(404).json({ error: "Rule not found" });
      res.json({ deleted: true });
    } catch (err) {
      console.error("Error deleting email routing rule:", err);
      res.status(500).json({ error: "Failed to delete email routing rule" });
    }
  });

  // ── Universal Inbox ──────────────────────────────────────────────────────────
  app.get("/api/universal-inbox", async (req: Request, res: Response) => {
    try {
      const status = req.query.status as string | undefined;
      const items = await storage.getUniversalInboxItems(status);
      // Enrich each item with suggestedAction extracted from stored rawPayload metadata
      const enriched = items.map(item => ({
        ...item,
        suggestedAction: (item.rawPayload as any)?._suggestedAction ?? null,
      }));
      res.json(enriched);
    } catch (err) {
      console.error("Error fetching universal inbox:", err);
      res.status(500).json({ error: "Failed to fetch universal inbox" });
    }
  });

  // Re-apply supplier directory + routing rules to every NEEDS_ROUTING item
  // currently parked in the Triage Inbox. Emails that match a supplier get a
  // REVIEW invoice placeholder; those that match a SPAM/FYI rule are dropped;
  // AP/TODO rules create the corresponding record. Anything without a match
  // stays in Triage.
  app.post("/api/universal-inbox/apply-rules", async (_req: Request, res: Response) => {
    try {
      const pending = await storage.getUniversalInboxItems("NEEDS_ROUTING");
      const summary = { total: pending.length, supplierMatched: 0, spamDropped: 0, fyiDropped: 0, apReview: 0, todoCreated: 0, skipped: 0 };
      const todayStr = new Date().toISOString().split("T")[0];

      for (const item of pending) {
        const senderEmail = (item.senderEmail ?? "").trim().toLowerCase();
        if (!senderEmail) { summary.skipped++; continue; }

        // 1. Supplier directory match → PENDING invoice straight into To Pay
        //    (skip REVIEW because we know who the sender is).
        const supplier = await storage.findSupplierByEmail(senderEmail);
        if (supplier) {
          const rawPayload = item.rawPayload as any;
          const attachments: any[] = Array.isArray(rawPayload?.attachments) ? rawPayload.attachments : [];
          const pdfAttachment = attachments.find((a: any) => {
            const n = (a.file_name ?? a.filename ?? a.name ?? "").toLowerCase();
            const t = (a.content_type ?? a.contentType ?? a.mimeType ?? a.type ?? "").toLowerCase();
            return n.endsWith(".pdf") || t.includes("pdf");
          });
          const pdfBase64 = pdfAttachment ? (
            typeof pdfAttachment.content === "string" ? pdfAttachment.content :
            typeof pdfAttachment.data === "string" ? pdfAttachment.data :
            typeof pdfAttachment.body === "string" ? pdfAttachment.body : undefined
          ) : undefined;
          await storage.createSupplierInvoice({
            supplierId: supplier.id,
            storeId: null,
            invoiceNumber: `TRIAGE-${Date.now()}-${summary.apReview}`,
            invoiceDate: todayStr,
            dueDate: undefined,
            amount: 0,
            status: "PENDING",
            notes: `Re-applied from Triage Inbox → supplier "${supplier.name}". Parsing invoice details…\nFrom: ${item.senderEmail}\nSubject: ${item.subject}`,
            rawExtractedData: { senderEmail: item.senderEmail, subject: item.subject, supplier: { supplierName: supplier.name }, body: item.body?.slice(0, 8000), pdfBase64 },
          } as any);
          await storage.updateUniversalInboxItem(item.id, { status: "PROCESSED" });
          summary.supplierMatched++;
          summary.apReview++;
          continue;
        }

        // 2. Routing rule match
        const rule = await storage.getEmailRoutingRule(senderEmail);
        if (!rule) { summary.skipped++; continue; }

        const ruleAction = rule.action === "ALLOW" ? "ROUTE_TO_AP"
                        : rule.action === "IGNORE" ? "SPAM_DROP"
                        : rule.action;

        if (ruleAction === "SPAM_DROP") {
          await storage.updateUniversalInboxItem(item.id, { status: "DROPPED" });
          summary.spamDropped++;
          continue;
        }
        if (ruleAction === "FYI_ARCHIVE") {
          await storage.updateUniversalInboxItem(item.id, { status: "DROPPED" });
          summary.fyiDropped++;
          continue;
        }
        if (ruleAction === "ROUTE_TO_TODO") {
          // Fire-and-forget TODO summarisation — always creates a TODO, even
          // when the AI summary fails (subject becomes the title).
          const subject = item.subject;
          const body = item.body;
          const sender = item.senderEmail;
          setImmediate(async () => {
            let title = subject || "(no subject)";
            let description: string | null = body.slice(0, 2000);
            let dueDate: Date | null = null;
            let aiFallback = false;
            try {
              const taskData = await summarizeTaskFromEmail(subject, body);
              if (taskData?.title) {
                title = taskData.title;
                description = taskData.description || null;
                dueDate = taskData.dueDate ? new Date(taskData.dueDate) : null;
              } else {
                aiFallback = true;
              }
            } catch (e) {
              aiFallback = true;
              console.error("[ApplyRules] TODO summarisation failed — using fallback:", e);
            }
            try {
              await storage.createTodo({
                title,
                description: aiFallback ? `⚠ AI summary unavailable — review manually.\n\n${description ?? ""}`.slice(0, 8000) : description,
                sourceEmail: sender,
                senderEmail: sender,
                originalSubject: subject,
                originalBody: body.slice(0, 8000),
                dueDate,
                status: "TODO",
              });
            } catch (e) {
              console.error("[ApplyRules] Final TODO insert failed:", e);
            }
          });
          await storage.updateUniversalInboxItem(item.id, { status: "PROCESSED" });
          summary.todoCreated++;
          continue;
        }
        if (ruleAction === "ROUTE_TO_AP") {
          // Rule exists but supplier not found — create supplierId-less REVIEW placeholder
          await storage.createSupplierInvoice({
            supplierId: null as any,
            storeId: null,
            invoiceNumber: `EMAIL-${Date.now()}-${summary.apReview}`,
            invoiceDate: todayStr,
            dueDate: undefined,
            amount: 0,
            status: "REVIEW",
            notes: `Auto-routed by Triage rule (Payables). Supplier match failed — please confirm.\nFrom: ${item.senderEmail}\nSubject: ${item.subject}`,
          } as any);
          await storage.updateUniversalInboxItem(item.id, { status: "PROCESSED" });
          summary.apReview++;
          continue;
        }

        summary.skipped++;
      }

      console.log(`[ApplyRules] ${JSON.stringify(summary)}`);
      res.json(summary);
    } catch (err) {
      console.error("Error applying triage rules:", err);
      res.status(500).json({ error: "Failed to apply rules" });
    }
  });

  // Route a universal inbox item: save routing rule + re-process email
  app.post("/api/universal-inbox/:id/route", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { action, matchType: rawMatchType } = req.body as { action: string; matchType?: string };
      const validActions = ["ROUTE_TO_AP", "ROUTE_TO_TODO", "FYI_ARCHIVE", "SPAM_DROP"];
      if (!validActions.includes(action)) {
        return res.status(400).json({ error: "action must be one of: ROUTE_TO_AP, ROUTE_TO_TODO, FYI_ARCHIVE, SPAM_DROP" });
      }
      // Only SPAM_DROP may use DOMAIN / SUBSTRING aggressive matching
      const matchType: "EXACT" | "DOMAIN" | "SUBSTRING" =
        action === "SPAM_DROP" && (rawMatchType === "DOMAIN" || rawMatchType === "SUBSTRING")
          ? rawMatchType
          : "EXACT";

      const item = await storage.getUniversalInboxItem(id);
      if (!item) return res.status(404).json({ error: "Item not found" });

      // ── Re-derive the true sender email ────────────────────────────────────
      // Guards against two known parser bugs:
      //   A) Google Groups "via" alias (accounts@eatem.com.au stored instead of real sender)
      //   B) Accounting services (Xero/MYOB) stored as messaging-service@post.xero.com
      // Priority: X-Original-Sender → via-pattern → generic service Reply-To → senderName via
      const VIA_PATTERN =
        /^["']?([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})["']?\s+via\s+/i;
      const GENERIC_SERVICE_DOMAINS_ROUTE = new Set([
        "post.xero.com", "xero.com",
        "myob.com", "myobaccountsright.com.au",
        "quickbooks.com", "intuit.com", "qbo.intuit.com",
        "invoicing.squareup.com", "mail.wave.com",
        "freshbooks.com", "sage.com",
        "numberkeepers.com.au",
      ]);

      function resolveEmailStr(h: string): string {
        const m = h.match(/<([^>]+)>/);
        return (m ? m[1] : h).trim().toLowerCase();
      }
      function extractEAN(h: string): { email: string; name: string | null } {
        const m = h.match(/<([^>]+)>/);
        const email = (m ? m[1] : h).trim().toLowerCase();
        const rawName = h.includes("<") ? h.split("<")[0].trim().replace(/^["'\s]+|["'\s]+$/g, "") : "";
        return { email, name: rawName || null };
      }

      const rawPay = item.rawPayload as any;
      const xOrigSender = (rawPay?.headers?.["x-original-sender"] ?? "").toString().trim();
      const hdrFrom     = (rawPay?.headers?.from ?? "").toString();
      const hdrReplyTo  = (rawPay?.headers?.["reply-to"] ?? rawPay?.headers?.reply_to ?? "").toString().trim();

      let trueSenderEmail = item.senderEmail;
      let trueSenderName  = item.senderName ?? undefined;

      if (xOrigSender) {
        // A1: X-Original-Sender (Google Groups)
        trueSenderEmail = resolveEmailStr(xOrigSender);
        trueSenderName  = trueSenderName?.replace(/\s+via\s+.*/i, "").trim() || trueSenderEmail;
      } else {
        const viaInFrom = hdrFrom.match(VIA_PATTERN);
        const viaInName = item.senderName ? item.senderName.match(VIA_PATTERN) : null;
        const currentDomain = trueSenderEmail.split("@")[1]?.toLowerCase() ?? "";
        const isGenSvc = GENERIC_SERVICE_DOMAINS_ROUTE.has(currentDomain);

        // isInternalEmail: emails from @eatem.com.au are never the true supplier
        const isInternalEmail = (e: string) => e.endsWith("@eatem.com.au");

        if (viaInFrom) {
          // A2: Pattern A — email before "via" in From header
          trueSenderEmail = viaInFrom[1].toLowerCase();
          trueSenderName  = trueSenderEmail;
        } else if (isGenSvc && hdrReplyTo) {
          // B1: Accounting service (Xero/MYOB) → use Reply-To as true supplier
          const rt = extractEAN(hdrReplyTo);
          if (rt.email && rt.email !== trueSenderEmail) {
            trueSenderEmail = rt.email;
            trueSenderName  = rt.name ?? trueSenderName;
          }
        } else if (isInternalEmail(trueSenderEmail) && hdrReplyTo) {
          // B2: Pattern B — internal group address (accounts@eatem.com.au) with Reply-To
          // e.g. "'Natalie Brown' via Accounts <accounts@eatem.com.au>" + Reply-To = real supplier
          const rt = extractEAN(hdrReplyTo);
          if (rt.email && !isInternalEmail(rt.email)) {
            trueSenderEmail = rt.email;
            trueSenderName  = rt.name ?? trueSenderName;
            console.log(`[TriageRoute] Pattern B: resolved internal group → Reply-To: ${trueSenderEmail}`);
          }
        } else if (viaInName) {
          // A3: Pattern A — email before "via" in stored senderName
          trueSenderEmail = viaInName[1].toLowerCase();
          trueSenderName  = trueSenderEmail;
        }
      }

      // Clean up "via GroupName" suffix from display name in all cases
      if (trueSenderName && /\s+via\s+/i.test(trueSenderName)) {
        trueSenderName = trueSenderName
          .replace(/\s+via\s+.*/i, "")
          .replace(/^["']+|["']+$/g, "")
          .trim() || trueSenderName;
      }

      // If we detected a mismatch, fix the DB record NOW so everything is consistent
      if (trueSenderEmail !== item.senderEmail) {
        console.log(`[TriageRoute] Correcting senderEmail: "${item.senderEmail}" → "${trueSenderEmail}"`);
        await storage.updateUniversalInboxItem(id, {
          senderEmail: trueSenderEmail,
          senderName: trueSenderName ?? null,
        });
      }

      // 1. Save the routing rule. For DOMAIN/SUBSTRING (SPAM_DROP only), the
      //    pattern we store is the domain or substring, not the full address.
      let rulePattern = trueSenderEmail;
      if (matchType === "DOMAIN") {
        const atIdx = trueSenderEmail.lastIndexOf("@");
        rulePattern = atIdx >= 0 ? trueSenderEmail.slice(atIdx + 1) : trueSenderEmail;
      } else if (matchType === "SUBSTRING") {
        // Client sends the desired substring via req.body.pattern; fall back to domain
        const provided = typeof (req.body as any).pattern === "string" ? (req.body as any).pattern : "";
        const atIdx = trueSenderEmail.lastIndexOf("@");
        rulePattern = provided.trim().toLowerCase() || (atIdx >= 0 ? trueSenderEmail.slice(atIdx + 1).split(".")[0] : trueSenderEmail);
      }
      await storage.upsertEmailRoutingRule({
        email: rulePattern,
        action,
        matchType,
        supplierName: trueSenderName,
      });

      // 2. Process the email based on the chosen action
      let processResult: any = { action, matchType, pattern: rulePattern };

      // 3. Mark item as processed or dropped immediately (before heavy AI work)
      const newStatus = (action === "SPAM_DROP" || action === "FYI_ARCHIVE") ? "DROPPED" : "PROCESSED";
      await storage.updateUniversalInboxItem(id, { status: newStatus });

      // 3a. Bulk-apply the chosen action to every other queued email from the
      //     same sender. Without this, the Triage Inbox slowly grows with
      //     duplicates from the same source — one classification should handle
      //     them all at once.
      let bulkDropped = 0;
      let bulkApplied = 0;
      if (action === "SPAM_DROP") {
        if (matchType === "EXACT") {
          bulkDropped = await storage.dropInboxItemsBySender(trueSenderEmail, id);
        } else {
          bulkDropped = await storage.dropInboxItemsByPattern(rulePattern, matchType, id);
        }
        if (bulkDropped > 0) {
          console.log(`[TriageRoute] SPAM_DROP (${matchType}:${rulePattern}) bulk-dropped ${bulkDropped} additional item(s)`);
        }
      } else if (action === "FYI_ARCHIVE") {
        bulkDropped = await storage.dropInboxItemsBySender(trueSenderEmail, id);
        if (bulkDropped > 0) {
          console.log(`[TriageRoute] FYI_ARCHIVE bulk-dropped ${bulkDropped} additional item(s) from ${trueSenderEmail}`);
        }
      } else if (action === "ROUTE_TO_TODO") {
        // Convert every other NEEDS_ROUTING item from the same sender into a TODO.
        const siblings = await storage.getUniversalInboxItems("NEEDS_ROUTING");
        const samesender = siblings.filter(s => s.id !== id && s.senderEmail.toLowerCase() === trueSenderEmail);
        for (const sib of samesender) {
          await storage.updateUniversalInboxItem(sib.id, { status: "PROCESSED" });
          setImmediate(async () => {
            let title = sib.subject || "(no subject)";
            let description: string | null = sib.body.slice(0, 2000);
            let dueDate: Date | null = null;
            let aiFallback = false;
            try {
              const taskData = await summarizeTaskFromEmail(sib.subject, sib.body);
              if (taskData?.title) {
                title = taskData.title;
                description = taskData.description || null;
                dueDate = taskData.dueDate ? new Date(taskData.dueDate) : null;
              } else { aiFallback = true; }
            } catch { aiFallback = true; }
            try {
              await storage.createTodo({
                title,
                description: aiFallback ? `⚠ AI summary unavailable — review manually.\n\n${description ?? ""}`.slice(0, 8000) : description,
                sourceEmail: sib.senderEmail, senderEmail: sib.senderEmail,
                originalSubject: sib.subject, originalBody: sib.body.slice(0, 8000),
                dueDate, status: "TODO",
              });
            } catch (e) { console.error("[TriageRoute] Bulk TODO insert failed:", e); }
          });
          bulkApplied++;
        }
        if (bulkApplied > 0) {
          console.log(`[TriageRoute] ROUTE_TO_TODO bulk-processed ${bulkApplied} additional item(s) from ${trueSenderEmail}`);
        }
      } else if (action === "ROUTE_TO_AP") {
        // Create a matching REVIEW/PENDING placeholder for every other queued
        // email from the same sender.
        const siblings = await storage.getUniversalInboxItems("NEEDS_ROUTING");
        const samesender = siblings.filter(s => s.id !== id && s.senderEmail.toLowerCase() === trueSenderEmail);
        const sameSupplier = await storage.findSupplierByEmail(trueSenderEmail);
        const todayStr = new Date().toISOString().split("T")[0];
        for (const sib of samesender) {
          const rawPayload = sib.rawPayload as any;
          const atts: any[] = Array.isArray(rawPayload?.attachments) ? rawPayload.attachments : [];
          const pdf = atts.find(a => {
            const n = (a.file_name ?? a.filename ?? a.name ?? "").toLowerCase();
            const t = (a.content_type ?? a.contentType ?? a.mimeType ?? a.type ?? "").toLowerCase();
            return n.endsWith(".pdf") || t.includes("pdf");
          });
          const pdfBase64 = pdf ? (
            typeof pdf.content === "string" ? pdf.content :
            typeof pdf.data === "string" ? pdf.data :
            typeof pdf.body === "string" ? pdf.body : undefined
          ) : undefined;
          await storage.createSupplierInvoice({
            supplierId: sameSupplier?.id,
            storeId: null,
            invoiceNumber: `TRIAGE-${Date.now()}-${bulkApplied}`,
            invoiceDate: todayStr,
            dueDate: undefined, amount: 0,
            status: sameSupplier ? "PENDING" : "REVIEW",
            notes: sameSupplier
              ? `Bulk-applied rule from Triage Inbox → supplier "${sameSupplier.name}". Parsing invoice details…\nFrom: ${sib.senderEmail}\nSubject: ${sib.subject}`
              : `Bulk-applied Payables rule from Triage Inbox. Supplier match failed — please confirm.\nFrom: ${sib.senderEmail}\nSubject: ${sib.subject}`,
            rawExtractedData: { senderEmail: sib.senderEmail, subject: sib.subject, supplier: { supplierName: sameSupplier?.name ?? "" }, body: sib.body?.slice(0, 8000), pdfBase64 },
          } as any);
          await storage.updateUniversalInboxItem(sib.id, { status: "PROCESSED" });
          bulkApplied++;
        }
        if (bulkApplied > 0) {
          console.log(`[TriageRoute] ROUTE_TO_AP bulk-processed ${bulkApplied} additional item(s) from ${trueSenderEmail}`);
        }
      }
      processResult.bulkDropped = bulkDropped;
      processResult.bulkApplied = bulkApplied;

      if (action === "ROUTE_TO_TODO") {
        // Always creates a TODO — if AI summary fails, falls back to subject.
        const subject = item.subject;
        const emailBody = item.body;
        res.json({ success: true, ...processResult, status: "processing" });
        setImmediate(async () => {
          let title = subject || "(no subject)";
          let description: string | null = emailBody.slice(0, 2000);
          let dueDate: Date | null = null;
          let aiFallback = false;
          try {
            const taskData = await summarizeTaskFromEmail(subject, emailBody);
            if (taskData?.title) {
              title = taskData.title;
              description = taskData.description || null;
              dueDate = taskData.dueDate ? new Date(taskData.dueDate) : null;
            } else {
              aiFallback = true;
            }
          } catch (err) {
            aiFallback = true;
            console.error("[TriageRoute] TODO summarisation failed — using fallback:", err);
          }
          try {
            await storage.createTodo({
              title,
              description: aiFallback ? `⚠ AI summary unavailable — review manually.\n\n${description ?? ""}`.slice(0, 8000) : description,
              sourceEmail: item.senderEmail,
              senderEmail: item.senderEmail,
              originalSubject: subject,
              originalBody: emailBody.slice(0, 8000),
              dueDate,
              status: "TODO",
            });
            console.log(`[TriageRoute] TODO created${aiFallback ? " (fallback)" : ""}: "${title}"`);
          } catch (err) {
            console.error("[TriageRoute] Final TODO insert failed:", err);
          }
        });
        return;
      } else if (action === "ROUTE_TO_AP") {
        const rawPayload = item.rawPayload as any;
        const subject = item.subject;
        const senderEmail = item.senderEmail;
        const attachments: any[] = Array.isArray(rawPayload?.attachments) ? rawPayload.attachments : [];

        // Find PDF attachment and extract base64
        const pdfAttachment = attachments.find((a: any) => {
          const name: string = a.file_name ?? a.filename ?? a.name ?? "";
          const type: string = a.content_type ?? a.contentType ?? a.mimeType ?? a.type ?? "";
          return name.toLowerCase().endsWith(".pdf") || type.toLowerCase().includes("pdf");
        });
        let triagePdfBase64: string | undefined;
        if (pdfAttachment) {
          const rawContent = pdfAttachment.content ?? pdfAttachment.data ?? pdfAttachment.body ?? "";
          triagePdfBase64 = typeof rawContent === "string" ? rawContent : Buffer.isBuffer(rawContent) ? rawContent.toString("base64") : undefined;
        }

        // If the sender's email is already registered to a supplier, skip REVIEW
        // and write PENDING straight into To Pay. Background AI then fills in the
        // invoice number / amount. Only if there's no supplier match do we fall
        // back to REVIEW so a manager can attach one.
        const preMatchedSupplier = await storage.findSupplierByEmail(senderEmail);
        const initialStatus: "PENDING" | "REVIEW" = preMatchedSupplier ? "PENDING" : "REVIEW";
        const reviewInv = await storage.createSupplierInvoice({
          supplierId: preMatchedSupplier?.id,
          storeId: null,
          invoiceNumber: `TRIAGE-${Date.now()}`,
          invoiceDate: new Date().toISOString().split("T")[0],
          dueDate: undefined,
          amount: 0,
          status: initialStatus,
          notes: preMatchedSupplier
            ? `Routed from Triage Inbox → matched supplier "${preMatchedSupplier.name}". Parsing invoice details…\nFrom: ${senderEmail}\nSubject: ${subject}`
            : `Routed from Triage Inbox. Parsing in progress…\nFrom: ${senderEmail}\nSubject: ${subject}`,
          // IMPORTANT: Do NOT use item.senderName here — when an internal forwarder
          // (e.g. Peter Kang) routes invoices from multiple suppliers, using their
          // personal name as supplierName groups unrelated suppliers together.
          // Leave supplierName blank; the background AI parser will fill it in.
          rawExtractedData: { senderEmail, subject, supplier: { supplierName: preMatchedSupplier?.name ?? "" }, body: item.body?.slice(0, 8000), pdfBase64: triagePdfBase64 },
        });
        processResult.invoiceId = reviewInv.id;
        processResult.reviewCreated = initialStatus === "REVIEW";
        processResult.initialStatus = initialStatus;

        // Respond to the client immediately — AP Review Inbox will show the
        // placeholder instantly. Background job upgrades it if AI can parse.
        res.json({ success: true, ...processResult, status: "processing" });

        // ── Background AI parsing ──────────────────────────────────────────
        setImmediate(async () => {
          try {
            // Helper to upgrade or create final invoice(s) after AI parse
            const upgradeToFinal = async (reason: string, rawExtractedData: any, finalStatus: "REVIEW" | "PENDING", extraFields?: Partial<Parameters<typeof storage.createSupplierInvoice>[0]>) => {
              // Always preserve the pdfBase64 and email body so the viewer works
              const mergedRaw: any = { ...rawExtractedData };
              if (triagePdfBase64) mergedRaw.pdfBase64 = triagePdfBase64;
              if (item.body && !mergedRaw.body) mergedRaw.body = item.body.slice(0, 8000);
              // Update the placeholder we already created
              await storage.updateSupplierInvoice(reviewInv.id, {
                status: finalStatus,
                notes: `${reason}\nFrom: ${senderEmail}\nSubject: ${subject}`,
                rawExtractedData: mergedRaw,
                ...extraFields,
              });
              console.log(`[TriageRoute/bg] Placeholder ${reviewInv.id} upgraded → ${finalStatus}`);
            };

            if (pdfAttachment) {
              const rawContent = pdfAttachment.content ?? pdfAttachment.data ?? pdfAttachment.body ?? "";
              const buf: Buffer = typeof rawContent === "string" ? Buffer.from(rawContent, "base64") : rawContent;
              const pdfText = await extractPdfText(buf);

              if (pdfText.trim()) {
                const matchedSupplier = await storage.findSupplierByEmail(senderEmail);

                if (matchedSupplier) {
                  // Known supplier — try to parse PENDING invoices
                  const parsedItems = await parseInvoiceWithAI(pdfText, matchedSupplier.name, subject);
                  if (parsedItems?.length) {
                    const isStatementDoc = parsedItems[0]?.isStatement === true;
                    if (isStatementDoc) keepStatement(buf.toString("base64"), `triage:${senderEmail}`);

                    // Safety guard: if classified as a Statement but only 1 item came back,
                    // the AI likely grabbed the grand total by mistake. Force REVIEW so a
                    // human can verify before it lands in AP balances.
                    if (isStatementDoc && parsedItems.length === 1) {
                      console.warn(`[TriageRoute/bg] STATEMENT with only 1 item — suspected grand-total mis-grab. Forcing REVIEW.`);
                      await upgradeToFinal(
                        `STATEMENT OF ACCOUNT received but only 1 row extracted — possibly a grand-total error. Please verify the amount and individual invoice rows manually before approving.`,
                        { senderEmail, subject, supplier: { supplierName: matchedSupplier.name }, _aiParsed: true, _isStatement: true },
                        "REVIEW",
                        { supplierId: matchedSupplier.id, amount: parsedItems[0].totalAmount },
                      );
                    } else {
                      const existing = await storage.getSupplierInvoices({ supplierId: matchedSupplier.id });
                      const existingNumbers = new Set(existing.map(inv => invoiceKey(inv.invoiceNumber)));
                      const allStores = await storage.getStores();
                      const sushiStore = allStores.find(s => s.name.toLowerCase().includes("sushi"));
                      const sandwichStore = allStores.find(s => s.name.toLowerCase().includes("sandwich"));

                      const sourceNote = isStatementDoc
                        ? `Reconciled from Statement of Account.`
                        : `Routed from Triage Inbox.`;

                      let firstCreated = false;
                      let skippedExisting = 0;
                      for (const parsed of parsedItems) {
                        if (!parsed.invoiceNumber && !parsed.totalAmount) continue;
                        if (parsed.invoiceNumber && existingNumbers.has(invoiceKey(parsed.invoiceNumber))) {
                          skippedExisting++;
                          const dupRow = existing.find(e => invoiceKey(e.invoiceNumber) === invoiceKey(parsed.invoiceNumber));
                          if (dupRow && !isStatementDoc) {
                            await attachOriginalInvoicePdf(dupRow, { pdfBase64: buf.toString("base64"), text: pdfText, amount: parsed.totalAmount, source: `triage:${senderEmail}` })
                              .catch((e: any) => console.warn(`[TriageRoute/bg] attach original failed for ${parsed.invoiceNumber}:`, e?.message ?? e));
                          }
                          continue;
                        }
                        const storeId = parsed.storeCode === "SUSHI" ? sushiStore?.id ?? null : parsed.storeCode === "SANDWICH" ? sandwichStore?.id ?? null : null;
                        try {
                          if (!firstCreated) {
                            await upgradeToFinal(
                              sourceNote,
                              { senderEmail, subject, supplier: { supplierName: matchedSupplier.name }, _aiParsed: true, _isStatement: isStatementDoc },
                              "PENDING",
                              { supplierId: matchedSupplier.id, storeId, invoiceNumber: parsed.invoiceNumber, invoiceDate: parsed.issueDate, dueDate: parsed.dueDate ?? undefined, amount: parsed.totalAmount },
                            );
                            firstCreated = true;
                          } else {
                            await storage.createSupplierInvoice({
                              supplierId: matchedSupplier.id, storeId,
                              invoiceNumber: parsed.invoiceNumber,
                              invoiceDate: parsed.issueDate,
                              dueDate: parsed.dueDate ?? undefined,
                              amount: parsed.totalAmount,
                              status: "PENDING",
                              notes: `${sourceNote}\nFrom: ${senderEmail}\nSubject: ${subject}`,
                            });
                          }
                          if (parsed.invoiceNumber) existingNumbers.add(invoiceKey(parsed.invoiceNumber));
                        } catch (dupErr: any) {
                          if (dupErr?.code === "23505" || dupErr?.message?.includes("unique constraint")) {
                            console.warn(`[TriageRoute/bg] Skipping duplicate invoice ${parsed.invoiceNumber} for supplier ${matchedSupplier.id}`);
                            if (!firstCreated) firstCreated = false;
                          } else {
                            throw dupErr;
                          }
                        }
                      }
                      if (!firstCreated) {
                        const allExistMsg = isStatementDoc
                          ? `All ${parsedItems.length} statement row(s) already exist in the system — no new invoices added.`
                          : `Duplicate invoices — already in system.`;
                        await upgradeToFinal(
                          allExistMsg,
                          { senderEmail, subject, supplier: { supplierName: matchedSupplier.name }, _aiParsed: true, _isStatement: isStatementDoc },
                          "REVIEW",
                        );
                      } else if (isStatementDoc && skippedExisting > 0) {
                        console.log(`[TriageRoute/bg] Statement reconciliation: ${skippedExisting} already-existing invoice(s) skipped.`);
                      }
                    }
                  } else {
                    await upgradeToFinal(
                      `PDF parsed but no invoice data extracted.`,
                      { senderEmail, subject, supplier: { supplierName: matchedSupplier.name }, _aiParsed: true },
                      "REVIEW",
                    );
                  }
                } else {
                  // Unknown sender — full parse
                  const unknownParsed = await parseInvoiceFromUnknownSender(pdfText, subject);
                  if (unknownParsed?.invoices?.length) {
                    const isStatementDoc = unknownParsed.isStatement;
                    if (isStatementDoc) keepStatement(buf.toString("base64"), `triage:${senderEmail}`);

                    // Safety guard: Statement with only 1 row almost certainly grabbed the grand total
                    if (isStatementDoc && unknownParsed.invoices.length === 1) {
                      console.warn(`[TriageRoute/bg] UNKNOWN-SENDER STATEMENT with 1 row — suspected grand-total mis-grab. Forcing REVIEW.`);
                      await upgradeToFinal(
                        `STATEMENT OF ACCOUNT received but only 1 row extracted — possibly a grand-total error. Please verify the amounts and individual invoice rows manually.`,
                        { senderEmail, subject, supplier: unknownParsed.supplier, invoices: unknownParsed.invoices, _aiParsed: true, _isStatement: true },
                        "REVIEW",
                      );
                    } else {
                    // Try matching the supplier by name first, then by AI-extracted
                    // seller email. Email-fallback catches the common case where the
                    // AI mixes seller and buyer fields on the invoice (e.g. extracts
                    // the buyer's company name as supplierName but keeps the seller's
                    // email as supplierEmail) — without this fallback those invoices
                    // got dumped to REVIEW even though the seller was already in the
                    // suppliers table.
                    let nameMatch = unknownParsed.supplier.supplierName
                      ? await storage.findSupplierByName(unknownParsed.supplier.supplierName)
                      : undefined;
                    if (!nameMatch && unknownParsed.supplier.supplierEmail) {
                      const emailMatch = await storage.findSupplierByEmail(unknownParsed.supplier.supplierEmail);
                      if (emailMatch) {
                        console.log(`[TriageRoute/bg] Email-fallback matched supplier "${emailMatch.name}" via AI-extracted email ${unknownParsed.supplier.supplierEmail} (PDF supplierName="${unknownParsed.supplier.supplierName}" had no DB match)`);
                        nameMatch = emailMatch;
                      }
                    }
                    if (nameMatch) {
                      // ── Process ALL invoices in the statement (not just the first) ────
                      // This is the same two-phase pattern used by approve-group:
                      //   Phase 1: Upgrade placeholder (first new invoice) — with ghost adoption
                      //   Phase 2: Bulk ghost re-animation + ON CONFLICT DO NOTHING insert
                      // rawExtractedData always includes the full invoice list so the
                      // Review Inbox can display/expand them on approval.
                      const sourceNote = isStatementDoc
                        ? `Reconciled from Statement of Account.`
                        : `Routed from Triage Inbox.`;
                      const rawWithAll = {
                        senderEmail, subject,
                        supplier: unknownParsed.supplier,
                        invoices: unknownParsed.invoices,
                        _aiParsed: true,
                        _isStatement: isStatementDoc,
                      };
                      const baseNotes = `${sourceNote}\nFrom: ${senderEmail}\nSubject: ${subject}`;

                      // Fetch existing (non-DELETED) invoices to detect true duplicates.
                      // DELETED invoices are ghost candidates — handled via re-animation.
                      const existingForSupplier = await storage.getSupplierInvoices({ supplierId: nameMatch.id });
                      const existingNums = new Set(
                        existingForSupplier
                          .filter(i => i.status !== "DELETED")
                          .map(i => invoiceKey(i.invoiceNumber))
                          .filter(Boolean)
                      );

                      const bulkInserts: any[] = [];
                      let firstDone = false;
                      let placeholderUpgraded = false;

                      for (const parsed of unknownParsed.invoices) {
                        if (!parsed.invoiceNumber && !parsed.totalAmount) continue;
                        if (parsed.invoiceNumber && existingNums.has(invoiceKey(parsed.invoiceNumber))) {
                          console.log(`[TriageRoute/bg] Already exists (active): ${parsed.invoiceNumber} — skipping`);
                          const dupRow = existingForSupplier.find(e => e.status !== "DELETED" && invoiceKey(e.invoiceNumber) === invoiceKey(parsed.invoiceNumber));
                          if (dupRow && !isStatementDoc) {
                            await attachOriginalInvoicePdf(dupRow, { pdfBase64: buf.toString("base64"), text: pdfText, amount: parsed.totalAmount, source: `triage:${senderEmail}` })
                              .catch((e: any) => console.warn(`[TriageRoute/bg] attach original failed for ${parsed.invoiceNumber}:`, e?.message ?? e));
                          }
                          continue;
                        }

                        if (!firstDone) {
                          // Phase 1: Upgrade the REVIEW placeholder → PENDING for the first new invoice.
                          try {
                            await upgradeToFinal(
                              `Routed from Triage Inbox.`,
                              rawWithAll,
                              "PENDING",
                              {
                                supplierId: nameMatch.id, storeId: null,
                                invoiceNumber: parsed.invoiceNumber,
                                invoiceDate: parsed.issueDate,
                                dueDate: parsed.dueDate ?? undefined,
                                amount: parsed.totalAmount,
                              },
                            );
                            firstDone = true;
                            placeholderUpgraded = true;
                          } catch (dupErr: any) {
                            if (dupErr?.code === "23505" || dupErr?.message?.includes("unique constraint")) {
                              // Conflict: may be a DELETED ghost. Adopt it (same as approve-group).
                              const adoptResult = await db.execute(sql`
                                UPDATE supplier_invoices
                                SET supplier_id = ${nameMatch.id},
                                    status = CASE WHEN status = 'DELETED' THEN 'PENDING' ELSE status END,
                                    notes = COALESCE(notes, ${baseNotes})
                                WHERE invoice_number = ${parsed.invoiceNumber}
                                  AND (supplier_id IS NULL OR supplier_id = ${nameMatch.id})
                                  AND status != 'REVIEW'
                                RETURNING id, status
                              `);
                              const adoptedRows = (adoptResult as any).rows ?? [];
                              if (adoptedRows.length > 0) {
                                console.log(`[TriageRoute/bg] Adopted ghost invoice ${parsed.invoiceNumber} (was ${adoptedRows[0].status})`);
                                firstDone = true; // Ghost handled — placeholder still needs cleanup
                              } else {
                                console.warn(`[TriageRoute/bg] True duplicate (non-ghost): ${parsed.invoiceNumber} — skip`);
                              }
                            } else { throw dupErr; }
                          }
                        } else {
                          // Phase 2: Queue for bulk insert.
                          bulkInserts.push({
                            supplierId: nameMatch.id,
                            storeId: null,
                            invoiceNumber: parsed.invoiceNumber,
                            invoiceDate: parsed.issueDate,
                            dueDate: parsed.dueDate ?? undefined,
                            amount: parsed.totalAmount,
                            status: "PENDING" as const,
                            notes: baseNotes,
                          });
                        }
                        if (parsed.invoiceNumber) existingNums.add(invoiceKey(parsed.invoiceNumber));
                      }

                      // Bulk upsert remaining items (phases 1+2 of approve-group pattern):
                      if (bulkInserts.length > 0) {
                        const bulkNums = bulkInserts.map((r: any) => r.invoiceNumber).filter(Boolean) as string[];
                        if (bulkNums.length > 0) {
                          const inList = bulkNums.map(n => `'${n.replace(/'/g, "''")}'`).join(",");
                          const reanimated = await db.execute(sql`
                            UPDATE supplier_invoices
                            SET status = 'PENDING', supplier_id = ${nameMatch.id}
                            WHERE (supplier_id = ${nameMatch.id} OR supplier_id IS NULL)
                              AND invoice_number IN (${sql.raw(inList)})
                              AND status = 'DELETED'
                          `);
                          const reanimCount = (reanimated as any).rowCount ?? 0;
                          if (reanimCount > 0)
                            console.log(`[TriageRoute/bg] Re-animated ${reanimCount} ghost invoice(s) for ${nameMatch.name}`);
                        }
                        const insertResult = await db.insert(supplierInvoices)
                          .values(bulkInserts)
                          .onConflictDoNothing()
                          .returning({ id: supplierInvoices.id });
                        console.log(`[TriageRoute/bg] Bulk: ${insertResult.length} new invoice(s) for ${nameMatch.name}`);
                      }

                      if (!firstDone) {
                        // All invoices already exist — leave placeholder as REVIEW with full info.
                        await upgradeToFinal(
                          `All ${unknownParsed.invoices.length} invoice(s) already exist for "${nameMatch.name}". No new invoices added.`,
                          rawWithAll,
                          "REVIEW",
                        );
                        console.log(`[TriageRoute/bg] All invoices for ${nameMatch.name} are duplicates — REVIEW.`);
                      } else if (!placeholderUpgraded) {
                        // firstDone via ghost adoption but placeholder was never upgraded.
                        // Update it to a summary REVIEW so it's visible and dismissable.
                        await upgradeToFinal(
                          `Invoice(s) re-activated from archive for "${nameMatch.name}".`,
                          rawWithAll,
                          "REVIEW",
                        );
                      }
                    } else {
                      await upgradeToFinal(
                        `Unknown supplier. Please review and add.`,
                        { senderEmail, subject, supplier: unknownParsed.supplier, invoices: unknownParsed.invoices, _aiParsed: true, _isStatement: isStatementDoc },
                        "REVIEW",
                      );
                    }
                    } // end else (not single-row statement)
                  } else {
                    // PDF found but no invoice items — use supplier info if AI got it.
                    // IMPORTANT: Never fall back to item.senderName — when forwarded by
                    // an internal forwarder (e.g. Peter Kang), senderName is the
                    // forwarder's personal name, not the actual supplier.
                    let supplierInfo = unknownParsed?.supplier?.supplierName && unknownParsed.supplier.supplierName !== "Unknown Supplier"
                      ? unknownParsed.supplier
                      : null;
                    if (!supplierInfo && item.body?.trim()) {
                      const bodyParsed = await parseInvoiceFromUnknownSender(item.body.slice(0, 8000), subject).catch(() => null);
                      if (bodyParsed?.supplier?.supplierName && bodyParsed.supplier.supplierName !== "Unknown Supplier") {
                        supplierInfo = bodyParsed.supplier;
                      }
                    }
                    await upgradeToFinal(
                      `PDF found but could not extract invoice data. Please review and add details.`,
                      { senderEmail, subject, supplier: supplierInfo ?? { supplierName: "" }, _aiParsed: true },
                      "REVIEW",
                    );
                  }
                }
              } else {
                // Scanned/image PDF — try email body as fallback for supplier info
                let scannedSupplier: any = null;
                if (item.body?.trim()) {
                  const bodyParsed = await parseInvoiceFromUnknownSender(item.body.slice(0, 8000), subject).catch(() => null);
                  if (bodyParsed?.supplier?.supplierName && bodyParsed.supplier.supplierName !== "Unknown Supplier") {
                    scannedSupplier = bodyParsed.supplier;
                  }
                }
                if (scannedSupplier) {
                  await upgradeToFinal(
                    `PDF is a scanned image (unreadable). Supplier info extracted from email body. Please verify and add invoice details.`,
                    { senderEmail, subject, supplier: scannedSupplier, _aiParsed: true },
                    "REVIEW",
                  );
                } else {
                  await upgradeToFinal(
                    `PDF attachment found but could not be read (scanned image). Please add invoice details manually.`,
                    // Never use item.senderName — forwarder's personal name is not the supplier
                    { senderEmail, subject, supplier: { supplierName: "" }, _aiParsed: true },
                    "REVIEW",
                  );
                }
              }
            } else {
              // No PDF — try parsing email body for supplier info
              let bodySupplier: any = null;
              let bodyInvoices: any[] = [];
              if (item.body?.trim()) {
                const bodyParsed = await parseInvoiceFromUnknownSender(item.body.slice(0, 8000), subject).catch(() => null);
                if (bodyParsed?.supplier?.supplierName && bodyParsed.supplier.supplierName !== "Unknown Supplier") {
                  bodySupplier = bodyParsed.supplier;
                  bodyInvoices = bodyParsed.invoices ?? [];
                }
              }
              if (bodySupplier) {
                await upgradeToFinal(
                  `No PDF attachment. Supplier info extracted from email body. Please verify and add invoice details.`,
                  { senderEmail, subject, supplier: bodySupplier, invoices: bodyInvoices, body: item.body?.slice(0, 8000), _aiParsed: true },
                  "REVIEW",
                );
              } else {
                await upgradeToFinal(
                  `No PDF attachment. Please review and enter invoice details manually.`,
                  // Never use item.senderName — forwarder's personal name is not the supplier
                  { senderEmail, subject, supplier: { supplierName: "" }, body: item.body?.slice(0, 8000), _aiParsed: true },
                  "REVIEW",
                );
              }
            }
          } catch (bgErr) {
            console.error("[TriageRoute/bg] Background AP processing failed:", bgErr);
            // Leave the REVIEW placeholder as-is so the manager can handle it
          }
        });
        return; // already sent response
      }

      res.json({ success: true, ...processResult, bulkDropped });
    } catch (err) {
      console.error("Error routing universal inbox item:", err);
      res.status(500).json({ error: "Failed to route item" });
    }
  });

  app.delete("/api/universal-inbox/:id", async (req: Request, res: Response) => {
    try {
      const deleted = await storage.deleteUniversalInboxItem(req.params.id);
      if (!deleted) return res.status(404).json({ error: "Item not found" });
      res.json({ deleted: true });
    } catch (err) {
      console.error("Error deleting universal inbox item:", err);
      res.status(500).json({ error: "Failed to delete item" });
    }
  });

  // ── Todos (AI Executive Assistant) ───────────────────────────────────────────
  app.get("/api/todos", async (_req: Request, res: Response) => {
    try {
      const items = await storage.getTodos();
      res.json(items);
    } catch (err) {
      console.error("Error fetching todos:", err);
      res.status(500).json({ error: "Failed to fetch todos" });
    }
  });

  app.post("/api/todos", async (req: Request, res: Response) => {
    try {
      const { title, description, sourceEmail, senderEmail, originalSubject, originalBody, dueDate, status } = req.body;
      if (!title) return res.status(400).json({ error: "title is required" });
      const todo = await storage.createTodo({
        title,
        description: description ?? null,
        sourceEmail: sourceEmail ?? null,
        senderEmail: senderEmail ?? null,
        originalSubject: originalSubject ?? null,
        originalBody: originalBody ?? null,
        dueDate: dueDate ? new Date(dueDate) : null,
        status: status ?? "TODO",
      });
      res.status(201).json(todo);
    } catch (err) {
      console.error("Error creating todo:", err);
      res.status(500).json({ error: "Failed to create todo" });
    }
  });

  app.patch("/api/todos/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { status, title, description, dueDate } = req.body;
      const update: Record<string, any> = {};
      if (status !== undefined) update.status = status;
      if (title !== undefined) update.title = title;
      if (description !== undefined) update.description = description;
      if (dueDate !== undefined) update.dueDate = dueDate ? new Date(dueDate) : null;
      const todo = await storage.updateTodo(id, update);
      if (!todo) return res.status(404).json({ error: "Todo not found" });
      res.json(todo);
    } catch (err) {
      console.error("Error updating todo:", err);
      res.status(500).json({ error: "Failed to update todo" });
    }
  });

  app.delete("/api/todos/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const deleted = await storage.deleteTodo(id);
      if (!deleted) return res.status(404).json({ error: "Todo not found" });
      res.status(204).send();
    } catch (err) {
      console.error("Error deleting todo:", err);
      res.status(500).json({ error: "Failed to delete todo" });
    }
  });

  // ── Todo Reply Endpoints ────────────────────────────────────────────────────
  app.get("/api/todos/:id/korean-summary", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const todo = await storage.getTodo(id);
      if (!todo) return res.status(404).json({ error: "Todo not found" });

      const openaiClient = new (await import("openai")).default({ apiKey: process.env.OPENAI_API_KEY });
      const completion = await openaiClient.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [
          {
            role: "system",
            content: `You are a Korean business assistant. Translate the given task title and description into natural, professional Korean.
Return ONLY a JSON object: {"koreanTitle": "...", "koreanDescription": "..."}
If description is empty, return an empty string for koreanDescription.
Do NOT add any explanation outside the JSON.`,
          },
          {
            role: "user",
            content: `Title: ${todo.title}\nDescription: ${todo.description ?? ""}`,
          },
        ],
        temperature: 0.2,
        max_tokens: 300,
      });

      const raw = completion.choices[0]?.message?.content?.trim() ?? "{}";
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      const parsed = jsonMatch ? JSON.parse(jsonMatch[0]) : {};
      res.json({
        koreanTitle: parsed.koreanTitle ?? todo.title,
        koreanDescription: parsed.koreanDescription ?? todo.description ?? "",
      });
    } catch (err) {
      console.error("Error getting Korean summary:", err);
      res.status(500).json({ error: "Failed to translate" });
    }
  });

  app.post("/api/todos/:id/draft-reply", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { koreanDraft } = req.body;
      if (!koreanDraft) return res.status(400).json({ error: "koreanDraft is required" });

      const todo = await storage.getTodo(id);
      if (!todo) return res.status(404).json({ error: "Todo not found" });

      const openaiClient = new (await import("openai")).default({ apiKey: process.env.OPENAI_API_KEY });
      const completion = await openaiClient.chat.completions.create({
        model: "gpt-4o",
        messages: [
          {
            role: "system",
            content: `You are an executive assistant. Translate the following Korean instruction into a concise, professional business English email reply.

Rules:
- Be direct and brief — no filler phrases like "I hope this message finds you well"
- Use short sentences and natural paragraph breaks (blank line between paragraphs)
- Output ONLY the email body — no subject line, no greeting, no sign-off
- Aim for 2–4 short paragraphs maximum`,
          },
          {
            role: "user",
            content: koreanDraft,
          },
        ],
        temperature: 0.3,
        max_tokens: 800,
      });

      const englishReply = completion.choices[0]?.message?.content?.trim() ?? "";
      res.json({ englishReply });
    } catch (err) {
      console.error("Error drafting reply:", err);
      res.status(500).json({ error: "Failed to draft reply" });
    }
  });

  app.post("/api/todos/:id/send-reply", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { finalEnglishReply } = req.body;
      if (!finalEnglishReply) return res.status(400).json({ error: "finalEnglishReply is required" });

      const todo = await storage.getTodo(id);
      if (!todo) return res.status(404).json({ error: "Todo not found" });

      const toEmail = todo.senderEmail || todo.sourceEmail;
      if (!toEmail) return res.status(400).json({ error: "No sender email to reply to" });
      const replySubject = todo.originalSubject || todo.title;

      const { sendEmailReply } = await import("./mailer.js");
      await sendEmailReply({
        to: toEmail,
        originalSubject: replySubject,
        body: finalEnglishReply,
      });

      await storage.updateTodo(id, { status: "DONE" });
      res.json({ success: true });
    } catch (err) {
      console.error("Error sending reply:", err);
      res.status(500).json({ error: "Failed to send reply" });
    }
  });

  // ── RBAC Permissions ─────────────────────────────────────────────────────────
  const ALL_MANAGED_PAGES = [
    { route: "/admin", label: "Dashboard" },
    { route: "/admin/stores", label: "Stores" },
    { route: "/admin/candidates", label: "Candidates" },
    { route: "/admin/employees", label: "Employees" },
    { route: "/admin/rosters", label: "Rosters" },
    { route: "/admin/approvals", label: "Pending Approvals" },
    { route: "/admin/timesheets", label: "Attendance History" },
    { route: "/admin/payrolls", label: "Payroll" },
    { route: "/admin/cash", label: "Cash & Close" },
    { route: "/admin/finance", label: "Cash Flow" },
    { route: "/admin/suppliers", label: "Suppliers" },
    { route: "/admin/suppliers/invoices", label: "Invoices" },
    { route: "/admin/accounts-payable", label: "Accounts Payable" },
    { route: "/admin/notices", label: "Notices" },
    { route: "/admin/executive", label: "AI Smart Inbox" },
  ];
  const MANAGER_ALLOWED = [
    "/admin", "/admin/stores", "/admin/candidates", "/admin/employees",
    "/admin/rosters", "/admin/approvals", "/admin/timesheets",
    "/admin/payrolls", "/admin/cash", "/admin/notices",
  ];
  const STAFF_ALLOWED = ["/admin", "/admin/rosters"];

  function buildDefaultPermissions() {
    const defaults: { role: string; route: string; label: string; allowed: boolean }[] = [];
    for (const page of ALL_MANAGED_PAGES) {
      defaults.push({ role: "ADMIN", route: page.route, label: page.label, allowed: true });
      defaults.push({ role: "MANAGER", route: page.route, label: page.label, allowed: MANAGER_ALLOWED.includes(page.route) });
      defaults.push({ role: "STAFF", route: page.route, label: page.label, allowed: STAFF_ALLOWED.includes(page.route) });
    }
    return defaults;
  }

  app.get("/api/permissions", async (_req: Request, res: Response) => {
    try {
      let perms = await storage.getPermissions();
      if (perms.length === 0) {
        await storage.setPermissions(buildDefaultPermissions());
        perms = await storage.getPermissions();
      }
      res.json(perms);
    } catch (err) {
      console.error("Error fetching permissions:", err);
      res.status(500).json({ error: "Failed to fetch permissions" });
    }
  });

  app.patch("/api/permissions", async (req: Request, res: Response) => {
    try {
      // Phase B: matrix writes are ADMIN-only (read is open to all authed users
      // because AdminRoleContext + AccessControl page need it). The global
      // requirePermission middleware lets all authed users through, so we gate
      // here in the handler.
      const userRole = (req.user?.role ?? "").toUpperCase();
      if (userRole !== "ADMIN") {
        return res.status(403).json({ error: "FORBIDDEN_ADMIN_ONLY", message: "Only ADMIN can update the permissions matrix" });
      }
      const { permissions } = req.body;
      if (!Array.isArray(permissions)) return res.status(400).json({ error: "permissions array required" });
      const valid = permissions.every((p: any) =>
        typeof p.role === "string" && typeof p.route === "string" &&
        typeof p.label === "string" && typeof p.allowed === "boolean"
      );
      if (!valid) return res.status(400).json({ error: "Invalid permission entry" });
      await storage.setPermissions(permissions);
      const updated = await storage.getPermissions();
      res.json(updated);
    } catch (err) {
      console.error("Error updating permissions:", err);
      res.status(500).json({ error: "Failed to update permissions" });
    }
  });

  // ── REVIEW invoices (from auto-discovery inbox) ──────────────────────────────
  app.get("/api/invoices/review", async (_req: Request, res: Response) => {
    try {
      const reviewInvoices = await storage.getSupplierInvoices({ status: "REVIEW" });
      res.json(reviewInvoices);
    } catch (err) {
      console.error("Error fetching review invoices:", err);
      res.status(500).json({ error: "Failed to fetch review invoices" });
    }
  });

  // ── Approve supplier group — creates/links supplier + sweeps ALL matching REVIEW invoices ──
  app.post("/api/invoices/review/approve-group", async (req: Request, res: Response) => {
    try {
      const { supplierData, senderEmail, supplierName, existingSupplierId, reviewInvoiceIds } = req.body as {
        supplierData: {
          name: string; abn?: string; contactName?: string; contactEmails?: string[];
          bsb?: string; accountNumber?: string; address?: string; notes?: string; isAutoPay?: boolean; isMultiStore?: boolean;
        };
        senderEmail?: string;
        supplierName: string;
        reviewInvoiceIds?: string[]; // Specific REVIEW invoice IDs to process (avoids JSON blob scan)
        existingSupplierId?: string; // If set, link to this supplier instead of creating new
      };

      if (!supplierData?.name || !supplierName) {
        return res.status(400).json({ error: "supplierData.name and supplierName are required" });
      }

      const isInternal = (email: string) =>
        !email || /@eatem\.com\.au$/i.test(email) || /^peterkang75@gmail\.com$/i.test(email);

      let supplier: any;

      if (existingSupplierId) {
        // ── LINK mode: attach invoices to an existing supplier ──────────────────
        supplier = await storage.getSupplier(existingSupplierId);
        if (!supplier) return res.status(404).json({ error: "Existing supplier not found" });

        console.log(`[Review/approve-group] Linking to existing supplier "${supplier.name}" (${supplier.id})`);

        // Build the email list to save: merge form emails into existing emails
        const formEmails = (supplierData.contactEmails ?? []).filter(Boolean);
        const existingEmails = supplier.contactEmails ?? [];
        const mergedEmails = Array.from(new Set([...existingEmails, ...formEmails]));

        // Auto-heal: if supplier has no email yet but senderEmail is external, add it
        if (mergedEmails.length === 0 && senderEmail && !isInternal(senderEmail)) {
          mergedEmails.push(senderEmail);
          console.log(`[Review/approve-group] Auto-healing supplier email → ${senderEmail}`);
        }

        // Update supplier with merged data (only fill blanks, don't overwrite existing)
        supplier = (await storage.updateSupplier(existingSupplierId, {
          active: true,
          abn: supplier.abn || supplierData.abn || null,
          contactName: supplier.contactName || supplierData.contactName || null,
          contactEmails: mergedEmails.length > 0 ? mergedEmails : supplier.contactEmails,
          bsb: supplier.bsb || supplierData.bsb || null,
          accountNumber: supplier.accountNumber || supplierData.accountNumber || null,
          address: supplier.address || supplierData.address || null,
          isAutoPay: supplier.isAutoPay ?? supplierData.isAutoPay ?? false,
          isMultiStore: supplier.isMultiStore ?? supplierData.isMultiStore ?? false,
        })) ?? supplier;

      } else {
        // ── CREATE mode: find-or-create supplier by name ───────────────────────
        supplier = await storage.findSupplierByNameAny(supplierData.name);
        if (supplier) {
          console.log(`[Review/approve-group] Supplier "${supplier.name}" (${supplier.active ? "active" : "inactive"}) (${supplier.id}) — reactivating/updating.`);
          supplier = (await storage.updateSupplier(supplier.id, {
            active: true,
            abn: supplierData.abn || supplier.abn,
            contactName: supplierData.contactName || supplier.contactName,
            contactEmails: supplierData.contactEmails && supplierData.contactEmails.length > 0
              ? supplierData.contactEmails
              : supplier.contactEmails,
            bsb: supplierData.bsb || supplier.bsb,
            accountNumber: supplierData.accountNumber || supplier.accountNumber,
            address: supplierData.address || supplier.address,
            notes: supplierData.notes || supplier.notes,
            isAutoPay: supplierData.isAutoPay ?? supplier.isAutoPay,
            isMultiStore: supplierData.isMultiStore ?? supplier.isMultiStore,
          })) ?? supplier;
        } else {
          supplier = await storage.createSupplier({
            name: supplierData.name,
            abn: supplierData.abn || null,
            contactName: supplierData.contactName || null,
            contactEmails: supplierData.contactEmails && supplierData.contactEmails.length > 0 ? supplierData.contactEmails : null,
            bsb: supplierData.bsb || null,
            accountNumber: supplierData.accountNumber || null,
            address: supplierData.address || null,
            notes: supplierData.notes || null,
            active: true,
            isAutoPay: supplierData.isAutoPay ?? false,
            isMultiStore: supplierData.isMultiStore ?? false,
            defaultGstRate: 0,
            cashExpenseEligible: false,
          });
        }
      }

      // 2. Set ALLOW routing rule for the sender email (if external)
      //    Also auto-register form emails that aren't already rules
      const emailsToRegister = new Set<string>();
      if (senderEmail && !isInternal(senderEmail)) emailsToRegister.add(senderEmail);
      for (const e of supplierData.contactEmails ?? []) {
        if (e && !isInternal(e)) emailsToRegister.add(e);
      }
      for (const email of emailsToRegister) {
        await storage.upsertEmailRoutingRule({
          email,
          action: "ALLOW",
          supplierName: supplier.name,
        });
        console.log(`[Review/approve-group] ALLOW rule → ${email}`);
      }

      // 3a. Expand any REVIEW invoices that contain multiple line-items in rawExtractedData.invoices
      //     (happens when a Statement PDF is parsed with parseInvoiceFromUnknownSender).
      //
      //     PERFORMANCE: We use reviewInvoiceIds (from the frontend) for targeted PK lookups ONLY.
      //     No full-table JSON scan — that caused 60-second TOAST decompression on every call.
      const [allStores, existingInvRows] = await Promise.all([
        storage.getStores(),
        // Lightweight: only fetch invoice_number column for this supplier (no blob data)
        db.execute(sql`
          SELECT invoice_number FROM supplier_invoices
          WHERE supplier_id = ${supplier.id}
            AND status != 'DELETED'
        `),
      ]);
      const sushiStore  = allStores.find(s => s.name.toLowerCase().includes("sushi"));
      const sandwichStore = allStores.find(s => s.name.toLowerCase().includes("sandwich"));
      function storeIdForCode(code: string): string | null {
        if (code === "SUSHI" && sushiStore) return sushiStore.id;
        if (code === "SANDWICH" && sandwichStore) return sandwichStore.id;
        return null;
      }

      // Build existing invoice number set once, outside any loop
      const existingNumbers = new Set<string | null>(
        (existingInvRows as any).rows.map((r: any) => invoiceKey(r.invoice_number as string | null))
      );

      // Fetch ONLY the specific REVIEW invoices the user is approving (by PK — instant).
      // No table scan, no TOAST decompression of other rows.
      const candidateIds = reviewInvoiceIds && reviewInvoiceIds.length > 0 ? reviewInvoiceIds : [];
      const matchingFull = await Promise.all(candidateIds.map(id => storage.getSupplierInvoice(id)));

      let expandedCount = 0;
      for (const reviewInv of matchingFull.filter(Boolean)) {
        const raw = reviewInv!.rawExtractedData as any;
        const lineItems: any[] = Array.isArray(raw?.invoices) ? raw.invoices : [];
        if (lineItems.length <= 1) continue; // single-item handled by sweep below

        const pdfBase64 = raw?.pdfBase64 as string | undefined;
        const baseNotes = `Imported from statement — approved via Review Inbox.\nFrom: ${raw?.senderEmail ?? ""}\nSubject: ${raw?.subject ?? ""}`;

        // Collect items to create in bulk (skip the first which updates the placeholder)
        const bulkInserts: any[] = [];
        let firstDone = false;

        for (const item of lineItems) {
          const invNum = item.invoiceNumber || null;
          if (invNum && existingNumbers.has(invoiceKey(invNum))) continue; // skip pre-existing duplicates
          const storeId = storeIdForCode(item.storeCode ?? "UNKNOWN");

          if (!firstDone) {
            // Update the placeholder in-place (single row update, no INSERT needed)
            try {
              await storage.updateSupplierInvoice(reviewInv!.id, {
                supplierId: supplier.id, status: "PENDING",
                invoiceNumber: invNum || reviewInv!.invoiceNumber,
                invoiceDate: item.issueDate || reviewInv!.invoiceDate,
                dueDate: item.dueDate ?? undefined, amount: item.totalAmount ?? reviewInv!.amount,
                storeId,
                rawExtractedData: pdfBase64 ? { ...raw, pdfBase64 } : raw,
                notes: baseNotes,
              });
              firstDone = true;
              expandedCount++;
              if (invNum) existingNumbers.add(invoiceKey(invNum));
            } catch (dupErr: any) {
              if (dupErr?.code === "23505" || dupErr?.message?.includes("unique constraint")) {
                // Ghost invoice: a row with (supplierId, invNum) already exists.
                // Adopt it — link the ghost to the supplier and re-activate if DELETED.
                const adoptResult = await db.execute(sql`
                  UPDATE supplier_invoices
                  SET supplier_id = ${supplier.id},
                      status = CASE WHEN status = 'DELETED' THEN 'PENDING' ELSE status END,
                      notes = COALESCE(notes, ${baseNotes})
                  WHERE invoice_number = ${invNum}
                    AND (supplier_id IS NULL OR supplier_id = ${supplier.id})
                    AND status != 'REVIEW'
                  RETURNING id, status
                `);
                const adoptedRows = (adoptResult as any).rows ?? [];
                if (adoptedRows.length > 0) {
                  console.log(`[Review/approve-group] Adopted ghost invoice ${invNum} (status: ${adoptedRows[0].status})`);
                  firstDone = true;
                  expandedCount++;
                } else {
                  console.warn(`[Review/approve-group] Skipping duplicate (placeholder update) ${invNum}`);
                }
                if (invNum) existingNumbers.add(invoiceKey(invNum));
              } else { throw dupErr; }
            }
          } else {
            // Queue for bulk insert
            bulkInserts.push({
              supplierId: supplier.id, storeId,
              invoiceNumber: invNum,
              invoiceDate: item.issueDate,
              dueDate: item.dueDate ?? undefined,
              amount: item.totalAmount,
              status: "PENDING" as const,
              rawExtractedData: pdfBase64 ? { pdfBase64, senderEmail: raw?.senderEmail, subject: raw?.subject } : undefined,
              notes: baseNotes,
            });
            if (invNum) existingNumbers.add(invoiceKey(invNum)); // track within-loop duplicates
          }
        }

        // Bulk upsert remaining items in TWO fast steps:
        // Step 1: Re-animate any DELETED ghost invoices (deleted when supplier was deleted).
        // Step 2: Insert genuinely new invoices — ON CONFLICT DO NOTHING skips active ones.
        if (bulkInserts.length > 0) {
          const bulkInvNums = bulkInserts.map((r: any) => r.invoiceNumber).filter(Boolean) as string[];

          // Step 1: Re-animate DELETED ghosts (single UPDATE — instant)
          if (bulkInvNums.length > 0) {
            const inList = bulkInvNums.map(n => `'${n.replace(/'/g, "''")}'`).join(",");
            const reanimated = await db.execute(sql`
              UPDATE supplier_invoices
              SET status = 'PENDING',
                  supplier_id = ${supplier.id}
              WHERE (supplier_id = ${supplier.id} OR supplier_id IS NULL)
                AND invoice_number IN (${sql.raw(inList)})
                AND status = 'DELETED'
            `);
            const reanimCount = (reanimated as any).rowCount ?? 0;
            if (reanimCount > 0) {
              console.log(`[Review/approve-group] Re-animated ${reanimCount} DELETED ghost invoices to PENDING.`);
              expandedCount += reanimCount;
            }
          }

          // Step 2: Insert genuinely new invoices (ON CONFLICT DO NOTHING skips active duplicates)
          const insertResult = await db.insert(supplierInvoices)
            .values(bulkInserts)
            .onConflictDoNothing()
            .returning({ id: supplierInvoices.id });
          expandedCount += insertResult.length;
          if (bulkInserts.length > 0) {
            console.log(`[Review/approve-group] Bulk: ${insertResult.length} new + ${bulkInserts.length - insertResult.length} already-active (skipped).`);
          }
        }

        // If ALL statement line items were duplicates, the placeholder was never updated.
        // Quarantine it so the sweep step doesn't pick it up as a $0 invoice.
        if (!firstDone && lineItems.length > 1) {
          console.error(`[Review/approve-group] All ${lineItems.length} statement items are duplicates for supplier ${supplier.id} — quarantining placeholder ${reviewInv!.id}`);
          await storage.updateSupplierInvoice(reviewInv!.id, {
            status: "QUARANTINE",
            supplierId: supplier.id,
            notes: "All statement invoices already exist for this supplier — quarantined to avoid duplicate $0 entry.",
          });
        }
      }

      // 3b. Sweep remaining REVIEW invoices → PENDING.
      //     Prefer ID-based sweep (fast, no JSON/blob scan) when the frontend passes known IDs.
      //     Fallback to name/email scan only when IDs are unavailable (e.g. old clients).
      let sweptByName = 0;
      let sweptByEmail = 0;
      let sweptByIds = 0;

      if (reviewInvoiceIds && reviewInvoiceIds.length > 0) {
        sweptByIds = await storage.sweepReviewInvoicesByIds(reviewInvoiceIds, supplier.id);
      } else if (reviewInvoiceIds !== undefined && reviewInvoiceIds !== null) {
        // Empty array explicitly sent by frontend — the group has no REVIEW invoices left.
        // Skip the slow legacy blob scan entirely to avoid the 65-second timeout.
        console.log(`[Review/approve-group] reviewInvoiceIds sent as empty array — skipping sweep.`);
      } else {
        // Legacy path only when reviewInvoiceIds is absent (old client).
        // Slow on large tables due to raw_extracted_data TOAST blob decompression.
        sweptByName = await storage.sweepReviewInvoicesBySupplierName(supplierName, supplier.id);
        if (senderEmail) {
          sweptByEmail = await storage.sweepReviewInvoicesBySenderEmail(senderEmail, supplier.id);
        }
      }

      const sweptCount = sweptByIds + sweptByName + sweptByEmail + expandedCount;
      console.log(`[Review/approve-group] Supplier "${supplier.name}" (${supplier.id}). IDs=${sweptByIds} expanded=${expandedCount} name=${sweptByName} email=${sweptByEmail} → ${sweptCount} invoice(s) PENDING.`);
      res.json({ supplier, sweptCount, allDuplicates: sweptCount === 0 });
    } catch (err: any) {
      console.error("Error approving supplier group:", err);
      res.status(500).json({ error: err?.message ?? "Failed to approve supplier group" });
    }
  });

  // ─── Backfill Intercompany Settlements (one-time fix for all past periods) ─
  app.post("/api/admin/backfill-settlements", async (req: Request, res: Response) => {
    try {
      // Fetch ALL saved payrolls that have fixedAmount > 0 (these are the ones that pay intercompany)
      const allPayrolls = await storage.getPayrolls();
      const fixedPayrolls = allPayrolls.filter(
        (p) => p.fixedAmount && parseFloat(String(p.fixedAmount)) > 0
      );

      let created = 0;
      let skipped = 0;

      for (const savedPayroll of fixedPayrolls) {
        const { employeeId, storeId: payingStoreId, periodStart, periodEnd } = savedPayroll;
        const fixedAmt = parseFloat(String(savedPayroll.fixedAmount));
        if (!periodStart || !periodEnd) { skipped++; continue; }

        // Get ALL approved shiftTimesheets for this employee in this period (across all stores)
        const allSheets = await storage.getShiftTimesheets({
          employeeId,
          startDate: periodStart,
          endDate: periodEnd,
          status: "APPROVED",
        });

        // Compute hours per store from actualStartTime/actualEndTime
        const hoursByStore: Record<string, number> = {};
        for (const sheet of allSheets) {
          const [sh, sm] = (sheet.actualStartTime || "0:0").split(":").map(Number);
          const [eh, em] = (sheet.actualEndTime || "0:0").split(":").map(Number);
          const diffMins = eh * 60 + em - (sh * 60 + sm);
          const hrs = (diffMins < 0 ? diffMins + 1440 : diffMins) / 60;
          hoursByStore[sheet.storeId] = Math.round(((hoursByStore[sheet.storeId] || 0) + hrs) * 100) / 100;
        }

        const totalHours = Object.values(hoursByStore).reduce((a, b) => a + b, 0);
        if (totalHours <= 0) { skipped++; continue; }

        // Cancel any existing settlements for this payroll to regenerate fresh
        const existing = await storage.getIntercompanySettlements({ payrollId: savedPayroll.id });
        for (const old of existing) {
          await storage.updateIntercompanySettlement(old.id, { status: "CANCELLED" });
        }

        // Detect Dual Role stores (employee has hourly rate > 0 there, no fixedAmount)
        const allAssignments = await storage.getEmployeeStoreAssignments({ employeeId });
        const dualRoleStoreIds = new Set(
          allAssignments
            .filter((a) => {
              const aRate  = parseFloat(String(a.rate  ?? "0") || "0");
              const aFixed = parseFloat(String(a.fixedAmount ?? "0") || "0");
              return aRate > 0 && aFixed === 0 && a.storeId !== payingStoreId;
            })
            .map((a) => a.storeId)
        );

        for (const [storeId, hours] of Object.entries(hoursByStore)) {
          if (storeId === payingStoreId) continue;
          if (hours <= 0) continue;
          if (dualRoleStoreIds.has(storeId)) continue;
          const portion = hours / totalHours;
          const amountDue = Math.round(fixedAmt * portion * 100) / 100;
          await storage.createIntercompanySettlement({
            payrollId: savedPayroll.id,
            employeeId,
            fromStoreId: storeId,
            toStoreId: payingStoreId,
            totalAmountDue: amountDue,
            paidInCash: 0,
            paidInBank: 0,
            status: "PENDING",
          });
          created++;
        }
      }

      res.json({ message: "Backfill complete", created, skipped });
    } catch (err) {
      console.error("Error backfilling settlements:", err);
      res.status(500).json({ error: "Backfill failed" });
    }
  });

  // ─── Intercompany Settlements ──────────────────────────────────────────────
  app.get("/api/settlements", async (req: Request, res: Response) => {
    try {
      const { status } = req.query as Record<string, string>;
      const settlements = await storage.getIntercompanySettlements(status ? { status } : undefined);

      // Enrich with employee and store names
      const employees = await storage.getEmployees();
      const allStores = await storage.getStores();
      const empMap = new Map(employees.map((e) => [e.id, e]));
      const storeMap = new Map(allStores.map((s) => [s.id, s]));

      const enriched = settlements.map((s) => ({
        ...s,
        employeeName: empMap.get(s.employeeId)?.preferredName || empMap.get(s.employeeId)?.legalFirstName || "?",
        fromStoreName: storeMap.get(s.fromStoreId)?.name || "?",
        toStoreName: storeMap.get(s.toStoreId)?.name || "?",
      }));

      res.json(enriched);
    } catch (err) {
      console.error("Error fetching settlements:", err);
      res.status(500).json({ error: "Failed to fetch settlements" });
    }
  });

  app.patch("/api/settlements/:id/settle", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { paidInCash, paidInBank } = req.body as { paidInCash: number; paidInBank: number };
      const updated = await storage.updateIntercompanySettlement(id, {
        paidInCash: paidInCash || 0,
        paidInBank: paidInBank || 0,
        status: "SETTLED",
        settledAt: new Date(),
      });
      if (!updated) return res.status(404).json({ error: "Settlement not found" });
      res.json(updated);
    } catch (err) {
      console.error("Error settling:", err);
      res.status(500).json({ error: "Failed to settle" });
    }
  });

  // ── Shopping List ───────────────────────────────────────────────────────────

  // GET /api/shopping/items?storeId=X
  app.get("/api/shopping/items", async (req: Request, res: Response) => {
    try {
      const storeId = req.query.storeId as string | undefined;
      const items = await storage.getShoppingItems(storeId ?? null);
      res.json(items);
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch shopping items" });
    }
  });

  // POST /api/shopping/items — create a new catalog item
  app.post("/api/shopping/items", async (req: Request, res: Response) => {
    try {
      const { name, category, storeId } = req.body;
      if (!name || !category) return res.status(400).json({ error: "name and category required" });
      const item = await storage.createShoppingItem({ name: String(name).trim(), category: String(category).trim(), storeId: storeId ?? null, selectionCount: 0 });
      res.json(item);
    } catch (err) {
      res.status(500).json({ error: "Failed to create shopping item" });
    }
  });

  // GET /api/shopping/active?storeId=X
  app.get("/api/shopping/active", async (req: Request, res: Response) => {
    try {
      const storeId = req.query.storeId as string | undefined;
      const list = await storage.getActiveShoppingList(storeId ?? null);
      res.json(list);
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch active list" });
    }
  });

  // POST /api/shopping/active — add item to active list & increment count
  app.post("/api/shopping/active", async (req: Request, res: Response) => {
    try {
      const { itemId, storeId } = req.body;
      if (!itemId) return res.status(400).json({ error: "itemId required" });
      const entry = await storage.addToActiveShoppingList({ itemId: Number(itemId), storeId: storeId ?? null, isCompleted: false });
      await storage.incrementShoppingItemCount(Number(itemId));
      res.json(entry);
    } catch (err) {
      res.status(500).json({ error: "Failed to add to list" });
    }
  });

  // DELETE /api/shopping/active/:id — remove (cross off) an item
  app.delete("/api/shopping/active/:id", async (req: Request, res: Response) => {
    try {
      await storage.removeFromActiveShoppingList(Number(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: "Failed to remove item" });
    }
  });

  // DELETE /api/shopping/active — clear the whole list
  app.delete("/api/shopping/active", async (req: Request, res: Response) => {
    try {
      const storeId = req.query.storeId as string | undefined;
      await storage.clearActiveShoppingList(storeId ?? null);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: "Failed to clear list" });
    }
  });

  // ── Storage List ──────────────────────────────────────────────────────────

  // GET /api/storage/items?storeId=X
  app.get("/api/storage/items", async (req: Request, res: Response) => {
    try {
      const storeId = req.query.storeId as string | undefined;
      const items = await storage.getStorageItems(storeId ?? null);
      res.json(items);
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch storage items" });
    }
  });

  // POST /api/storage/items — create item
  app.post("/api/storage/items", async (req: Request, res: Response) => {
    try {
      const { name, category, unit, storeId } = req.body;
      if (!name || !category) return res.status(400).json({ error: "name and category required" });
      const item = await storage.createStorageItem({
        name: String(name).trim(),
        category: String(category).trim(),
        unit: unit ? String(unit).trim() : "units",
        storeId: storeId ?? null,
      });
      res.json(item);
    } catch (err) {
      res.status(500).json({ error: "Failed to create storage item" });
    }
  });

  // PATCH /api/storage/items/:id — update item fields
  app.patch("/api/storage/items/:id", async (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const { name, category, unit, storeId } = req.body;
      const updated = await storage.updateStorageItem(id, { name, category, unit, storeId });
      res.json(updated);
    } catch (err) {
      res.status(500).json({ error: "Failed to update storage item" });
    }
  });

  // DELETE /api/storage/items/:id — delete item
  app.delete("/api/storage/items/:id", async (req: Request, res: Response) => {
    try {
      await storage.deleteStorageItem(Number(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: "Failed to delete storage item" });
    }
  });

  // PATCH /api/storage/items/:id/stock — update stock level
  app.patch("/api/storage/items/:id/stock", async (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const { currentStock, checkedBy } = req.body;
      if (currentStock === undefined || !checkedBy) return res.status(400).json({ error: "currentStock and checkedBy required" });
      const updated = await storage.updateStorageItemStock(id, Number(currentStock), String(checkedBy));
      res.json(updated);
    } catch (err) {
      res.status(500).json({ error: "Failed to update stock" });
    }
  });

  // GET /api/storage/active?storeId=X
  app.get("/api/storage/active", async (req: Request, res: Response) => {
    try {
      const storeId = req.query.storeId as string | undefined;
      const list = await storage.getActiveStorageList(storeId ?? null);
      res.json(list);
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch active storage list" });
    }
  });

  // POST /api/storage/active — add item to fetch list
  app.post("/api/storage/active", async (req: Request, res: Response) => {
    try {
      const { itemId, storeId, addedBy } = req.body;
      if (!itemId) return res.status(400).json({ error: "itemId required" });
      const entry = await storage.addToActiveStorageList({ itemId: Number(itemId), storeId: storeId ?? null, addedBy: addedBy ?? null });
      res.json(entry);
    } catch (err) {
      res.status(500).json({ error: "Failed to add to storage list" });
    }
  });

  // DELETE /api/storage/active/:id — remove (fetched) single item
  app.delete("/api/storage/active/:id", async (req: Request, res: Response) => {
    try {
      await storage.removeFromActiveStorageList(Number(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: "Failed to remove from storage list" });
    }
  });

  // DELETE /api/storage/active — clear entire list for store
  app.delete("/api/storage/active", async (req: Request, res: Response) => {
    try {
      const storeId = req.query.storeId as string | undefined;
      await storage.clearActiveStorageList(storeId ?? null);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: "Failed to clear storage list" });
    }
  });

  // ── Storage Units ───────────────────────────────────────────────────────────

  // GET /api/storage/units — list all units (seed defaults on first access)
  app.get("/api/storage/units", async (req: Request, res: Response) => {
    try {
      await storage.seedStorageUnitsIfEmpty();
      const units = await storage.getStorageUnits();
      res.json(units);
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch storage units" });
    }
  });

  // POST /api/storage/units — create new unit
  app.post("/api/storage/units", async (req: Request, res: Response) => {
    try {
      const { name } = req.body as { name?: string };
      if (!name?.trim()) return res.status(400).json({ error: "name is required" });
      const unit = await storage.createStorageUnit({ name: name.trim().toLowerCase() });
      res.status(201).json(unit);
    } catch (err: any) {
      if (err?.code === "23505") return res.status(409).json({ error: "Unit already exists" });
      res.status(500).json({ error: "Failed to create unit" });
    }
  });

  // DELETE /api/storage/units/:id — delete unit if not in use
  app.delete("/api/storage/units/:id", async (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const inUse = await storage.isStorageUnitInUse(id);
      if (inUse) return res.status(409).json({ error: "Unit is in use by one or more items" });
      await storage.deleteStorageUnit(id);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: "Failed to delete unit" });
    }
  });

  // ── Shift Presets ────────────────────────────────────────────────────────
  // GET /api/shift-presets — list all store presets
  app.get("/api/shift-presets", async (_req: Request, res: Response) => {
    try {
      const presets = await storage.getShiftPresets();
      res.json(presets);
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch shift presets" });
    }
  });

  // GET /api/shift-presets/:storeId — single store preset
  app.get("/api/shift-presets/:storeId", async (req: Request, res: Response) => {
    try {
      const preset = await storage.getShiftPresetByStore(req.params.storeId);
      if (!preset) return res.status(404).json({ error: "Not found" });
      res.json(preset);
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch shift preset" });
    }
  });

  // PUT /api/shift-presets/:storeId — upsert preset for a store
  app.put("/api/shift-presets/:storeId", async (req: Request, res: Response) => {
    try {
      const { storeId } = req.params;
      const body = req.body as Record<string, string>;
      const data = {
        storeId,
        fullDayStart:    body.fullDayStart    || "06:30",
        fullDayEnd:      body.fullDayEnd      || "18:30",
        openShiftStart:  body.openShiftStart  || "06:30",
        openShiftEnd:    body.openShiftEnd    || "12:30",
        closeShiftStart: body.closeShiftStart || "12:30",
        closeShiftEnd:   body.closeShiftEnd   || "18:30",
      };
      const preset = await storage.upsertShiftPreset(data);
      res.json(preset);
    } catch (err) {
      res.status(500).json({ error: "Failed to save shift preset" });
    }
  });

  // ── Shift Preset Buttons (custom quick-fill buttons) ────────────────────────
  // GET /api/preset-buttons?storeId=xxx
  app.get("/api/preset-buttons", async (req: Request, res: Response) => {
    try {
      const { storeId } = req.query as { storeId?: string };
      if (!storeId) return res.status(400).json({ error: "storeId is required" });
      const buttons = await storage.getPresetButtons(storeId);
      res.json(buttons);
    } catch {
      res.status(500).json({ error: "Failed to fetch preset buttons" });
    }
  });

  // POST /api/preset-buttons — create
  app.post("/api/preset-buttons", async (req: Request, res: Response) => {
    try {
      const { storeId, name, startTime, endTime, sortOrder = 0 } = req.body as {
        storeId: string; name: string; startTime: string; endTime: string; sortOrder?: number;
      };
      if (!storeId || !name || !startTime || !endTime) {
        return res.status(400).json({ error: "storeId, name, startTime, endTime required" });
      }
      const button = await storage.upsertPresetButton({ storeId, name, startTime, endTime, sortOrder });
      res.json(button);
    } catch {
      res.status(500).json({ error: "Failed to create preset button" });
    }
  });

  // PUT /api/preset-buttons/:id — update
  app.put("/api/preset-buttons/:id", async (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const { storeId, name, startTime, endTime, sortOrder = 0 } = req.body as {
        storeId: string; name: string; startTime: string; endTime: string; sortOrder?: number;
      };
      if (!storeId || !name || !startTime || !endTime) {
        return res.status(400).json({ error: "storeId, name, startTime, endTime required" });
      }
      const button = await storage.upsertPresetButton({ id, storeId, name, startTime, endTime, sortOrder });
      res.json(button);
    } catch {
      res.status(500).json({ error: "Failed to update preset button" });
    }
  });

  // DELETE /api/preset-buttons/:id
  app.delete("/api/preset-buttons/:id", async (req: Request, res: Response) => {
    try {
      await storage.deletePresetButton(Number(req.params.id));
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: "Failed to delete preset button" });
    }
  });

  // ── Store Config: Trading Hours ─────────────────────────────────────────────
  // GET /api/store-config/trading-hours?storeId=xxx
  app.get("/api/store-config/trading-hours", async (req: Request, res: Response) => {
    try {
      const { storeId } = req.query as { storeId?: string };
      if (!storeId) return res.status(400).json({ error: "storeId required" });
      const rows = await storage.getStoreTradingHours(storeId);
      res.json(rows);
    } catch {
      res.status(500).json({ error: "Failed to get trading hours" });
    }
  });

  // PUT /api/store-config/trading-hours — upsert one day's hours
  app.put("/api/store-config/trading-hours", async (req: Request, res: Response) => {
    try {
      const row = await storage.upsertStoreTradingHours(req.body);
      res.json(row);
    } catch {
      res.status(500).json({ error: "Failed to save trading hours" });
    }
  });

  // ── Store Config: School Holidays ───────────────────────────────────────────
  app.get("/api/store-config/school-holidays", async (_req: Request, res: Response) => {
    try {
      const rows = await storage.getSchoolHolidays();
      res.json(rows);
    } catch {
      res.status(500).json({ error: "Failed to get school holidays" });
    }
  });

  // Bulk-load the bundled NSW school-holiday periods (idempotent: skips any period
  // whose name already exists). Admin only.
  app.post("/api/store-config/school-holidays/load-nsw", async (req: Request, res: Response) => {
    try {
      if ((req.user?.role ?? "").toUpperCase() !== "ADMIN") {
        return res.status(403).json({ error: "FORBIDDEN", message: "Director (ADMIN) only" });
      }
      const existing = await storage.getSchoolHolidays();
      const existingNames = new Set(existing.map(h => h.name));
      let added = 0;
      for (const p of NSW_SCHOOL_HOLIDAYS) {
        if (existingNames.has(p.name)) continue;
        await storage.createSchoolHoliday({ name: p.name, startDate: p.startDate, endDate: p.endDate });
        added++;
      }
      res.json({ added });
    } catch (err) {
      console.error("Error loading NSW holidays:", err);
      res.status(500).json({ error: "Failed to load NSW holidays" });
    }
  });

  app.post("/api/store-config/school-holidays", async (req: Request, res: Response) => {
    try {
      const row = await storage.createSchoolHoliday(req.body);
      res.json(row);
    } catch {
      res.status(500).json({ error: "Failed to create school holiday" });
    }
  });

  app.put("/api/store-config/school-holidays/:id", async (req: Request, res: Response) => {
    try {
      const row = await storage.updateSchoolHoliday(Number(req.params.id), req.body);
      res.json(row);
    } catch {
      res.status(500).json({ error: "Failed to update school holiday" });
    }
  });

  app.delete("/api/store-config/school-holidays/:id", async (req: Request, res: Response) => {
    try {
      await storage.deleteSchoolHoliday(Number(req.params.id));
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: "Failed to delete school holiday" });
    }
  });

  // ── Store Config: Public Holidays ───────────────────────────────────────────
  app.get("/api/store-config/public-holidays", async (_req: Request, res: Response) => {
    try {
      const rows = await storage.getPublicHolidays();
      res.json(rows);
    } catch {
      res.status(500).json({ error: "Failed to get public holidays" });
    }
  });

  app.post("/api/store-config/public-holidays", async (req: Request, res: Response) => {
    try {
      const row = await storage.createPublicHoliday(req.body);
      res.json(row);
    } catch {
      res.status(500).json({ error: "Failed to create public holiday" });
    }
  });

  app.put("/api/store-config/public-holidays/:id", async (req: Request, res: Response) => {
    try {
      const row = await storage.updatePublicHoliday(Number(req.params.id), req.body);
      res.json(row);
    } catch {
      res.status(500).json({ error: "Failed to update public holiday" });
    }
  });

  app.delete("/api/store-config/public-holidays/:id", async (req: Request, res: Response) => {
    try {
      await storage.deletePublicHoliday(Number(req.params.id));
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: "Failed to delete public holiday" });
    }
  });

  // ── Store Config: Recommended Hours ────────────────────────────────────────
  app.get("/api/store-config/recommended-hours", async (_req: Request, res: Response) => {
    try {
      const rows = await storage.getStoreRecommendedHours();
      res.json(rows);
    } catch {
      res.status(500).json({ error: "Failed to get recommended hours" });
    }
  });

  app.put("/api/store-config/recommended-hours", async (req: Request, res: Response) => {
    try {
      const row = await storage.upsertStoreRecommendedHours(req.body);
      res.json(row);
    } catch {
      res.status(500).json({ error: "Failed to save recommended hours" });
    }
  });

  app.get("/api/store-config/hour-caps", async (_req: Request, res: Response) => {
    try {
      res.json(await storage.getStoreHourCaps());
    } catch (err) {
      console.error("Error fetching hour caps:", err);
      res.status(500).json({ error: "Failed to fetch hour caps" });
    }
  });

  app.put("/api/store-config/hour-caps", async (req: Request, res: Response) => {
    try {
      const { storeId, season, weeklyTotalHours, saturdayHours, sundayHours, publicHolidayHours } = req.body as Record<string, any>;
      if (!storeId || (season !== "TERM" && season !== "HOLIDAY")) {
        return res.status(400).json({ error: "storeId and season ('TERM'|'HOLIDAY') are required" });
      }
      const wk = Number(weeklyTotalHours) || 0;
      const sat = Number(saturdayHours) || 0;
      const sun = Number(sundayHours) || 0;
      const ph = Number(publicHolidayHours) || 0;
      // A week may contain at most one PH most weeks; require the fixed allocations
      // (sat + sun + one PH) to fit within the weekly total so the weekday pool stays >= 0.
      if (sat + sun + ph > wk) {
        return res.status(400).json({ error: "saturday + sunday + publicHoliday must not exceed weeklyTotal" });
      }
      const row = await storage.upsertStoreHourCap({
        storeId, season, weeklyTotalHours: wk, saturdayHours: sat, sundayHours: sun, publicHolidayHours: ph,
      });
      res.json(row);
    } catch (err) {
      console.error("Error saving hour cap:", err);
      res.status(500).json({ error: "Failed to save hour cap" });
    }
  });

  // ── Automation Rules ───────────────────────────────────────────────────────
  // GET /api/automation-rules/due-today — MUST come before :id route
  app.get("/api/automation-rules/due-today", async (_req: Request, res: Response) => {
    try {
      const rules = await storage.getAutomationRulesDueToday();
      // Enrich with employee / store names
      const [allEmployees, allStores] = await Promise.all([
        storage.getEmployees(),
        storage.getStores(),
      ]);
      const enriched = rules.map(r => ({
        ...r,
        employeeName: (() => { const emp = allEmployees.find(e => e.id === r.targetEmployeeId); return emp ? (emp.nickname || `${emp.firstName} ${emp.lastName}`) : null; })(),
        storeName: allStores.find(s => s.id === r.targetStoreId)?.name ?? null,
      }));
      res.json(enriched);
    } catch {
      res.status(500).json({ error: "Failed to fetch due rules" });
    }
  });

  app.get("/api/automation-rules", async (_req: Request, res: Response) => {
    try {
      const rules = await storage.getAutomationRules();
      const [allEmployees, allStores] = await Promise.all([
        storage.getEmployees(),
        storage.getStores(),
      ]);
      const enriched = rules.map(r => ({
        ...r,
        employeeName: (() => { const emp = allEmployees.find(e => e.id === r.targetEmployeeId); return emp ? (emp.nickname || `${emp.firstName} ${emp.lastName}`) : null; })(),
        storeName: allStores.find(s => s.id === r.targetStoreId)?.name ?? null,
      }));
      res.json(enriched);
    } catch {
      res.status(500).json({ error: "Failed to fetch automation rules" });
    }
  });

  app.post("/api/automation-rules", async (req: Request, res: Response) => {
    try {
      const parsed = insertAutomationRuleSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
      const rule = await storage.createAutomationRule(parsed.data);
      res.status(201).json(rule);
    } catch {
      res.status(500).json({ error: "Failed to create automation rule" });
    }
  });

  app.put("/api/automation-rules/:id", async (req: Request, res: Response) => {
    try {
      const rule = await storage.updateAutomationRule(req.params.id, req.body);
      if (!rule) return res.status(404).json({ error: "Not found" });
      res.json(rule);
    } catch {
      res.status(500).json({ error: "Failed to update automation rule" });
    }
  });

  app.delete("/api/automation-rules/:id", async (req: Request, res: Response) => {
    try {
      await storage.deleteAutomationRule(req.params.id);
      res.json({ deleted: true });
    } catch {
      res.status(500).json({ error: "Failed to delete automation rule" });
    }
  });

  app.post("/api/automation-rules/:id/execute", async (req: Request, res: Response) => {
    try {
      const result = await storage.executeAutomationRule(req.params.id);
      res.json(result);
    } catch {
      res.status(500).json({ error: "Execution failed" });
    }
  });

  // ── AI: Email Translate + Summarize ────────────────────────────────────────
  app.post("/api/ai/email-translate-summarize", async (req: Request, res: Response) => {
    try {
      const { subject, body } = req.body as { subject?: string; body?: string };
      if (!body?.trim()) return res.status(400).json({ error: "body is required" });
      const result = await translateSummarizeEmail(subject ?? "", body);
      res.json(result);
    } catch (err: any) {
      const status = err?.status ?? err?.response?.status;
      const msg = err?.message ?? "unknown";
      console.error(`[ai/email-translate-summarize] error status=${status ?? "-"} msg=${msg}`, err?.response?.data ?? err);
      res.status(500).json({ error: "AI 처리 중 오류가 발생했습니다.", detail: msg });
    }
  });

  return httpServer;
}

// ── Payroll Cycle Auto-Submit ─────────────────────────────────────────────────
// Called on server startup + periodically.
// For all roster entries in CLOSED payroll cycles (before current cycle start)
// that are published but have no timesheet → auto-create PENDING timesheets.
export async function autoSubmitExpiredCycleShifts(): Promise<void> {
  const today = new Date().toISOString().split("T")[0];
  const currentCycleStart = getPayrollCycleStart(today);
  const expiredEnd = shiftDate(currentCycleStart, -1);   // last day of previous cycle

  if (expiredEnd < PAYROLL_CYCLE_ANCHOR) return; // nothing to process yet

  const expiredStart = PAYROLL_CYCLE_ANCHOR;

  // 1. All rosters in expired range
  const rosters = await storage.getRosters({ startDate: expiredStart, endDate: expiredEnd });
  if (rosters.length === 0) return;

  // 2. Check published status per (store, week)
  const weekMonday = (dateStr: string) => {
    const d = new Date(dateStr + "T00:00:00");
    const dow = d.getDay();
    const diff = dow === 0 ? -6 : 1 - dow;
    d.setDate(d.getDate() + diff);
    return d.toISOString().split("T")[0];
  };

  const storeWeekKeys = [...new Set(rosters.map(r => `${r.storeId}|${weekMonday(r.date)}`))];
  const pubResults = await Promise.all(
    storeWeekKeys.map(async key => {
      const [sid, ws] = key.split("|");
      const pub = await storage.isRosterWeekPublished(sid, ws);
      return { key, pub };
    })
  );
  const publishedSet = new Set(pubResults.filter(r => r.pub).map(r => r.key));

  const publishedRosters = rosters.filter(r =>
    publishedSet.has(`${r.storeId}|${weekMonday(r.date)}`)
  );
  if (publishedRosters.length === 0) return;

  // 3. Existing timesheets in expired range
  const existingTs = await storage.getShiftTimesheets({ startDate: expiredStart, endDate: expiredEnd });
  const existingSet = new Set(existingTs.map(ts => `${ts.employeeId}|${ts.date}`));

  // 4. Auto-submit missing ones
  const missing = publishedRosters.filter(r => !existingSet.has(`${r.employeeId}|${r.date}`));
  if (missing.length === 0) return;

  console.log(`[payroll-cycle] Auto-submitting ${missing.length} shift(s) from closed cycle(s)...`);
  await Promise.all(
    missing.map(r =>
      storage.createShiftTimesheet({
        storeId: r.storeId,
        employeeId: r.employeeId,
        date: r.date,
        actualStartTime: r.startTime,
        actualEndTime: r.endTime,
        status: "PENDING",
        isUnscheduled: false,
        adjustmentReason: "Auto-submitted (payroll cycle closed)",
      })
    )
  );
  console.log(`[payroll-cycle] Done — ${missing.length} timesheet(s) auto-submitted.`);
}
