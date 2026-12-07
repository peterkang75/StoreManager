// The owner's "Only me" fields (shared/employeeFields.ts), kept in memory so every answer can be filtered without a
// query of its own. Read once before the routes are registered — the server does not start if that read fails, so an
// answer is never sent unfiltered because the list was missing — and replaced when the owner saves the settings.
// shortcut: one server process holds the list, move to a short-lived cache read from the table if Crew ever runs on two
import { sql } from "drizzle-orm";
import type { Request } from "express";
import { db } from "./db";
import { cleanFieldRules, withoutOwnerOnly } from "@shared/employeeFields";

let ownerOnly: string[] = [];
export const ownerOnlyNow = () => ownerOnly;

export async function loadOwnerOnly() {
  const [row] = ((await db.execute(sql`SELECT owner_only_fields FROM employee_field_requirements WHERE id = 1`)) as any).rows;
  ownerOnly = cleanFieldRules({ ownerOnlyFields: row?.owner_only_fields }).ownerOnlyFields;
}

export async function saveOwnerOnly(list: string[]) {
  await db.execute(sql`UPDATE employee_field_requirements SET owner_only_fields = ${JSON.stringify(list)}::jsonb, updated_at = now() WHERE id = 1`);
  ownerOnly = list;
}

const isOwner = (req: Request) => String(req.user?.role ?? "").toUpperCase() === "ADMIN";
/** Is this "Only me" field kept from whoever is asking? (everyone but the owner) */
export const keptFrom = (req: Request, field: string) => !isOwner(req) && ownerOnly.includes(field);
/** A record, or what is being saved, without the "Only me" fields — unless the owner is the one asking. */
export const forViewer = <T extends Record<string, unknown>>(req: Request, record: T) => (isOwner(req) ? record : withoutOwnerOnly(record, ownerOnly));
