// Morning order reminder: post today's "[Order] ..." text once to a WhatsApp chat through Aside (the owner's WhatsApp Web).
//   node remind.mjs --dry --text "[Order] ..."   show what would be asked of Aside, send nothing
//   node remind.mjs --text "[Order] ..."         post that text (trial)
//   node remind.mjs                              fetch today's text from Crew and post it if there is any
//   node remind.mjs --date 2026-11-30            trial: post what that day would have produced (does not use up today)
//   node remind.mjs --outbox [--dry]             the team's group messages waiting in Crew (whatsapp_outbox): post ONE per run, oldest first
// Chat: REMIND_CHAT, default the owner's own chat. The staff group is used only when REMIND_CHAT says so.
// Posts at most once a day: the day is marked BEFORE Aside is asked, so an unclear result is never retried.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
for (const line of (fs.existsSync(path.join(here, ".env")) ? fs.readFileSync(path.join(here, ".env"), "utf8") : "").split("\n")) {
  const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const CREW = process.env.CREW_URL ?? "https://storemanager-production-103d.up.railway.app";
const CHAT = process.env.REMIND_CHAT ?? "Peter Kang (나)";
const MARK = path.join(here, "out", "remind-sent.json");
const args = process.argv.slice(2);
const dry = args.includes("--dry");
const arg = name => args.includes(name) ? args[args.indexOf(name) + 1] : null;
const given = arg("--text"), date = arg("--date");
// Sushi only for now (owner, 3 Dec 2026)
const PATH = process.env.REMIND_PATH ?? "/api/robot/order-reminder?store=Sushi";

export const sydneyDay = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(d); // YYYY-MM-DD
// staff-facing text: English, no robot wording, one message
export const badText = t => !t?.trim() ? "empty" : /\b(crew|robot|bot|automated)\b/i.test(t) ? "robot wording" : /[ㄱ-힝]/.test(t) ? "not English" : t.length > 1500 ? "too long" : null;

async function todaysText() {
  if (given != null) return given;
  const r = await fetch(CREW + PATH + (date ? `&date=${date}` : ""), { headers: { Authorization: `Bearer ${process.env.ORDER_ROBOT_TOKEN ?? ""}` }, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`Crew ${r.status}`);
  return ((await r.json()).text ?? "").trim(); // "" = nothing due today
}

const request = text => `WhatsApp Web(web.whatsapp.com)에 글 하나를 올려줘. 순서를 정확히 지켜.
1) 로그인돼 있는지 확인해. 안 돼 있으면 아무것도 하지 말고 마지막 줄에 RESULT: NOT_SENT login 이라고 써. QR/코드 요청·입력 금지.
2) 검색창에 ${JSON.stringify(CHAT)} 를 입력해 이름이 정확히 ${JSON.stringify(CHAT)} 인 대화방을 찾아. 정확히 1개가 아니면 열지 말고 RESULT: NOT_SENT chat 이라고 써.
3) 그 방을 열어 아래 <<< >>> 사이의 글을 글자 그대로, 한 번만, 하나의 메시지로 보내. 글은 ${text.split("\n").length}줄이다. 줄 중간에 Enter 를 누르면 메시지가 쪼개지니 절대 누르지 말고, 줄바꿈은 붙여넣기나 shift+enter 로 넣어. 보내기 전에 입력창에 ${text.split("\n").length}줄이 전부 들어 있는지 확인하고, 맞을 때만 마지막에 Enter 를 한 번 눌러 보내. 다른 글자를 붙이지 마.
<<<
${text}
>>>
4) 대화에 올라간 것을 확인해. 올라갔으면 마지막 줄에 RESULT: SENT, 확실하지 않으면 RESULT: UNCLEAR 라고 써. 어떤 경우에도 다시 보내지 마.
규칙: 이 방 외의 대화방은 열거나 읽거나 쓰지 마. 이 방의 다른 글도 읽어 적지 마. 설정 변경·로그아웃 금지. 끝나면 검색창을 비워.`;

// ── group messages waiting in Crew (GET /api/robot/whatsapp-outbox) ──
const OWN = "Peter Kang (나)";
const CAP = Number(process.env.OUTBOX_DAILY_CAP ?? 6), STALE_H = 3, PAUSE_MIN = 60;
// Crew is told "posted" only when the chat is the real group: marking while the posts go to the owner's own chat would switch off
// the phone-notification fallback for the staff (the server treats a marked message + a poster that keeps asking as "the group is served").
const TELL = CHAT !== OWN;
const api = (p, init = {}) => fetch(CREW + p, { ...init, headers: { Authorization: `Bearer ${process.env.ORDER_ROBOT_TOKEN ?? ""}` }, signal: AbortSignal.timeout(30_000) });
export const noTag = t => t === "test" || /^\[[A-Za-z ]+\]/.test(t) ? null : "no topic tag";
/** What to do with the waiting messages: which are too old to post, which one is next (null when none or the day's cap is reached). */
export function pickOutbox(messages, ids, now = Date.now()) {
  const today = sydneyDay(new Date(now));
  const sentToday = Object.values(ids).filter(c => c.status === "sent" && c.day === today).length;
  // a claimed message is never asked again — except one that was certainly not posted (logged out / chat not found)
  const open = messages.filter(m => !ids[m.id] || ids[m.id].status.startsWith("not sent"));
  const stale = open.filter(m => now - Date.parse(m.createdAt) > STALE_H * 3600_000), fresh = open.filter(m => !stale.includes(m));
  return { stale, next: sentToday < CAP ? fresh[0] ?? null : null, capped: sentToday >= CAP && fresh.length > 0 };
}
/** Ask Aside once. "sent" | "not sent: why" (certain) | "unclear…" */
function post(text) {
  try {
    const outText = execFileSync("aside", [request(text)], { encoding: "utf8", timeout: 5 * 60_000 });
    // the LAST "RESULT:" counts: Aside's log may echo the request, whose own last mention is UNCLEAR
    const [, res, why] = [...outText.matchAll(/RESULT:\s*(SENT|NOT_SENT|UNCLEAR)\s*(\w*)/g)].pop() ?? [];
    return res === "SENT" ? "sent" : res === "NOT_SENT" ? `not sent: ${why}` : "unclear";
  } catch (e) { return `unclear: ${String(e.message).slice(0, 120)}`; }
}

if (process.argv[1] === fileURLToPath(import.meta.url) && args.includes("--outbox")) {
  // shortcut: handled ids are kept forever (a few a day); prune by age if the file ever matters
  const FILE = path.join(here, "out", "outbox.json"), now = Date.now(), stamp = () => new Date().toISOString();
  const state = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : { ids: {}, pauseUntil: null };
  const save = () => { if (!dry) { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(state, null, 1)); } };
  const mark = (m, status) => { state.ids[m.id] = { status, kind: m.kind, store: m.store, chat: CHAT, day: sydneyDay(), at: stamp() }; save(); console.log(stamp(), m.id, m.kind, CHAT, status); };
  // after a failed post: no asking for an hour. Not asking is the only sign Crew understands — its WhatsApp rules then go back to phone notifications.
  if (!dry && state.pauseUntil && Date.parse(state.pauseUntil) > now) { console.log(stamp(), "paused until", state.pauseUntil); process.exit(0); }
  let messages;
  try { const r = await api("/api/robot/whatsapp-outbox"); if (!r.ok) throw new Error(`Crew ${r.status}`); messages = (await r.json()).messages; }
  catch (e) { console.log(stamp(), "could not ask Crew:", e.message); process.exit(1); }
  const { stale, next, capped } = pickOutbox(messages, state.ids, now);
  for (const m of stale) mark(m, "stale: not posted");
  if (capped) console.log(stamp(), `daily cap (${CAP}) reached — the rest waits`);
  if (!next) process.exit(0);
  const bad = badText(next.text) ?? noTag(next.text);
  if (bad) { mark(next, `skipped: text refused (${bad})`); process.exit(1); }
  if (dry) { console.log(request(next.text)); process.exit(0); }
  mark(next, "posting"); // claimed before Aside is asked: an unclear result is never retried
  const status = post(next.text);
  mark(next, status);
  if (status === "sent") {
    if (TELL) await api(`/api/robot/whatsapp-outbox/${next.id}/posted`, { method: "POST" }).then(r => console.log(stamp(), "told Crew:", r.status), e => console.log(stamp(), "could not tell Crew:", e.message));
  } else { state.pauseUntil = new Date(now + PAUSE_MIN * 60_000).toISOString(); save(); }
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const day = given != null || date ? `trial ${date ?? "text"} ${new Date().toISOString()}` : sydneyDay(); // trials never use up the real day
  const marks = fs.existsSync(MARK) ? JSON.parse(fs.readFileSync(MARK, "utf8")) : {};
  const save = status => { if (!dry) { marks[day] = { status, chat: CHAT, at: new Date().toISOString() }; fs.mkdirSync(path.dirname(MARK), { recursive: true }); fs.writeFileSync(MARK, JSON.stringify(marks, null, 1)); } console.log(day, CHAT, status); };
  if (marks[day] && !dry) { console.log(day, "already handled:", marks[day].status); process.exit(0); }
  let text;
  try { text = await todaysText(); } catch (e) { save(`skipped: ${e.message}`); process.exit(1); }
  if (!text) { save("nothing due"); process.exit(0); }
  const bad = badText(text);
  if (bad) { save(`skipped: text refused (${bad})`); process.exit(1); }
  if (dry) { console.log(request(text)); process.exit(0); }
  save("posting"); // from here on the day is spent, whatever happens
  save(post(text));
}
