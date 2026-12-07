// The fields of a staff record, by the section they sit in on the employee screen, and the owner's two switches per
// field (owner, 2026-12-07): "Required" — staff must fill it on the joining form and in their portal profile — and
// "Only me" — a manager is not sent it at all. One list, read by the settings page, the employee screen and the server.
// "office" is not a column: it stands for the "Office use only" block (what was written at the interview).

export type FieldDef = {
  name: string; label: string;
  /** staff never fill this themselves, so "Required" is not offered */ office?: true;
  /** the name everyone works by: cannot be made "Only me" */ fixed?: true;
};
const f = (name: string, label: string, flag?: "office" | "fixed"): FieldDef => ({ name, label, ...(flag ? { [flag]: true } : {}) });

export const FIELD_SECTIONS: { id: string; title: string; fields: FieldDef[] }[] = [
  { id: "personal", title: "Personal", fields: [
    f("firstName", "First name", "fixed"), f("lastName", "Last name", "fixed"), f("nickname", "Nickname", "fixed"),
    f("phone", "Mobile"), f("email", "Email"), f("dob", "Date of birth"), f("gender", "Gender"), f("maritalStatus", "Marital status"),
    f("lineId", "LINE ID"), f("typeOfContact", "Contact type"),
    f("streetAddress", "Street address"), f("streetAddress2", "Unit, apartment"), f("suburb", "Suburb"), f("state", "State"), f("postCode", "Post code"),
  ] },
  { id: "visa", title: "Visa and work rights", fields: [
    f("visaType", "Visa type"), f("visaSubclass", "Subclass"), f("visaExpiry", "Visa ends"), f("workEntitlements", "Work rights"),
    f("passportNo", "Passport number"), f("nationality", "Passport country"),
    f("vevoUrl", "VEVO document", "office"), f("lastVevoCheckDate", "Last VEVO check", "office"),
  ] },
  { id: "documents", title: "Documents", fields: [f("selfieUrl", "Selfie"), f("passportUrl", "Passport photo"), f("fhc", "Food handler certificate")] },
  { id: "pay", title: "Pay and stores", fields: [
    f("rate", "Rate"), f("fixedAmount", "Fixed amount"), f("salaryType", "Salary type"), f("contractPosition", "Position"), f("annualLeave", "Annual leave"),
  ] },
  { id: "portal", title: "Portal access", fields: [f("role", "Role", "office"), f("pin", "PIN", "office")] },
  { id: "bank", title: "Bank, tax and super", fields: [
    f("tfn", "Tax file number"), f("accountName", "Account name"), f("bsb", "BSB"), f("accountNo", "Account number"),
    f("superCompany", "Super company"), f("superMembershipNo", "Super membership number"),
  ] },
  { id: "office", title: "Office use only", fields: [f("office", "Interview notes and pay talked about", "office")] },
];

const ALL = FIELD_SECTIONS.flatMap(s => s.fields);
const names = (v: unknown, ok: (d: FieldDef) => boolean) => Array.isArray(v) ? ALL.filter(d => ok(d) && v.includes(d.name)).map(d => d.name) : [];

/** What may be saved: only fields of the list above, "Required" only where staff fill it, "Only me" never on the name. */
export const cleanFieldRules = (v: { requiredFields?: unknown; ownerOnlyFields?: unknown }) => ({
  requiredFields: names(v.requiredFields, d => !d.office),
  ownerOnlyFields: names(v.ownerOnlyFields, d => !d.fixed),
});

// what else goes when a field is "Only me": the answer's "PIN set" flag, who checked the VEVO document
const WITH: Record<string, string[]> = { pin: ["pinSet"], vevoUrl: ["vevoVerifiedAt", "vevoVerifiedBy"] };

/**
 * A record — or a save — without the owner's "Only me" fields. Run on everything sent to anyone but the owner and the
 * person themselves, and on what they try to save, so a hidden field is neither read nor changed nor blanked.
 * A store assignment carries rate and fixedAmount under the same names, so it goes through here as well.
 */
export function withoutOwnerOnly<T extends Record<string, unknown>>(record: T, ownerOnly: string[]): Partial<T> {
  if (!record || !ownerOnly.length) return record;
  const gone = new Set(ownerOnly.flatMap(n => [n, ...(WITH[n] ?? [])]));
  return Object.fromEntries(Object.entries(record).filter(([k]) => !gone.has(k))) as Partial<T>;
}

/** The sections a viewer has anything in: a section whose fields are all "Only me" is not there for a manager. */
export const sectionsFor = (ownerOnly: string[], isOwner: boolean) =>
  FIELD_SECTIONS.map(s => ({ ...s, fields: isOwner ? s.fields : s.fields.filter(d => !ownerOnly.includes(d.name)) }))
    .filter(s => s.fields.length || s.id === "pay"); // "Pay and stores" always holds the stores
