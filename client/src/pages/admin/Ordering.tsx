import { useEffect, useMemo, useRef, useState } from "react";
import { AppHeader, useBackCloses } from "@/components/AppHeader";
import { ShotLink } from "@/components/ShotLink";
import { useQuery } from "@tanstack/react-query";
import { AdminLayout } from "@/components/layouts/AdminLayout";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertTriangle, ArrowLeft, Calculator, CalendarDays, Camera, ChevronDown, ChevronRight, Clock, Loader2, Mail, Minus, Phone, Plus, Receipt, Send, Settings as SettingsIcon, ShoppingBasket, ShoppingCart, CalendarClock, CalendarX, Repeat, Check, Ban, MessageCircle, CircleAlert } from "lucide-react";
import { SiWhatsapp } from "react-icons/si";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { ROBOT_PLACE, robotSiteOf } from "@shared/orderRobot";
import { OrderWait, waitFace, type OrderStop } from "./OrderWait";
import { useAuth } from "@/contexts/AuthContext";
import type { Store } from "@shared/schema";
import { formatPack, unitPriceLabel, type Pack } from "@shared/packSize";
import { contactHref, dayLabel, orderNote } from "@shared/orderText";
import { noEmoji } from "@shared/smsText";
import { candidateText, CANDIDATE_WAIT, CANDIDATE_WAIT_OWNER, type Candidate, busyText, heldBand, onListChecking, onListText, ON_LIST_CHECKING, retryingItself, gaveUpOutside, outsideText, type Met, type Answer, type OnList, type Outside } from "@shared/orderLive";
import { sendDayFor, sydney } from "@shared/orderAuto";
import { arrivalDay, clockLabel, deliveryChoices, minOrderCheck, onOrderList, pickNote, suggestQty, muchMore, cheaperMate, type MinOrder } from "@shared/orderQty";

type Item = {
  productId: string; /** a quiet line for the kitchen, text only: "1 fish = 2 fillets" */ note?: string | null; /** send ahead: this item's amount in the baskets held for later delivery days, by day */ later?: Record<string, NonNullable<Item["basket"]>> | null; /** the store's shared basket: the amount, what it was before, who set it and when */ basket: { qty: number; was: number | null; by: string | null; at: string; /** from the standing order, untouched */ standing?: boolean } | null; /** the standing order: the amount per delivery weekday, {"1": 4, "4": 6} (0 = Sunday) */ standing?: Record<string, number> | null; photoUrl: string | null; price: number | null; orderUnit: string | null; staffPer: number | null; prevQty: number | null; name: string; officialName: string | null; unit: string | null; groupName: string | null; lastDate: string | null; lastOrdered: string | null; pinnedOn: string | null; exRatio: number | null; gstRate: number | null; pack: Pack | null; pickedOther: { name: string; supplier: string; price: number | null; pack: Pack | null } | null;
  termWeekly: number | null; holidayWeekly: number | null; hintTerm: number | null; hintHoliday: number | null;
  stock: number | null; stockAt: string | null; stockBy: string | null;
};
export type SupplierBlock = { /** the standing order is used with this supplier (off = no section, nothing filled) */ standingOn?: boolean; /** the standing order is switched off for a while: nothing is filled (the amounts stay); who did it, when */ standingPaused?: boolean; standingPausedBy?: string | null; standingPausedAt?: string | null; /** delivery days whose standing order is skipped (today on) */ standingSkips?: Array<{ day: string; by: string | null; at: string }>; /** send ahead: baskets held for later delivery days, and the delivery day of a held basket that is now the current one */ laterDays?: Array<{ day: string; items: number; sendOn: string }>; heldDay?: string | null; /** items are in the basket while an order for the same delivery exists (fold = still waiting, second = gone): they go only when a person chooses */ waits?: { kind: "fold" | "second"; day: string; unclear?: boolean } | null; supplierId: string; supplierName: string; shortName?: string | null; about?: string | null; prevFromCrew?: boolean; lastCrewOrder?: string | null; /** an order to this supplier has gone today: the time, "HH:MM" */ orderedToday?: string | null; orderEmail: string | null; coverWeeks: number; gapDays: number; coverAuto: boolean; orderDays: number[]; placeDays: number[]; orderMethod: string | null; orderTarget: string | null; orderLogin: string | null; hasPassword: boolean; minOrder: number | null; freightBelow: number | null; freightFee: number | null; accountNo: string | null; whatsappLink: string | null; robot: boolean; robotTest: boolean; autoPlace: boolean; robotStaff: boolean; nextOnly?: boolean; cutoff?: string | null; /** basket stage 2: reminder / automatic send (Sydney "HH:MM"), whether Crew itself can send this supplier's order, and whether a placed order can be cancelled */ remindAt?: string | null; autoAt?: string | null; autoOn?: boolean; noCancel?: boolean; canAuto?: boolean; prevOrderDate: string | null; items: Item[] };
type Check = "pending" | "match" | "diff" | "no_items" | "unmatched";
type CheckLine = { name: string; nick?: string | null; unit: string | null; ordered: number; received: number | null; flags: string[]; price?: number | null; prev?: number | null; productId?: string; fill?: number | null };
export type SentOrder = { byWeight?: boolean; placedAt?: string | null; deliverOn?: string | null; stop?: OrderStop | null; /** "Ordered on site" was pressed: what the supplier's order list answered (E) */ onList?: OnList; /** D: an order on their list that Crew did not send — the owner is asked once (owner only, while unanswered) */ candidate?: Candidate; /** D: that question is open — this order is not sent again until the owner answers */ asked?: boolean; /** the owner recorded that the supplier moved the delivery day; was = the day their site gave */ deliveryChange?: { was: string | null; by: string; at: string } | null; id: string; supplierId: string; supplierName: string; status: "sent" | "failed" | "sending" | "queued" | "working" | "placing" | "in_cart" | "cancelled" | "cancelling" | "clearing" | "cancel_failed"; robotNote: string | null; channel: "email" | "manual" | "robot" | "sms"; toEmail: string | null; error: string | null; robotShot: string | null; note: string | null; supplierOrderNo: string | null; supplierDelivery: string | null; supplierTotal?: number | null; crewEstimate?: number | null; placedShot: string | null;
  sentAt: string | null; createdAt: string; sentByName: string | null; /** sent automatically at the set time */ auto?: boolean; check: Check; lines: CheckLine[];
  invoice: { id: string; number: string; date: string; amount?: number; mode: "auto" | "manual" } | null };
export type Sheet = { season: "TERM" | "HOLIDAY"; weekStart: string; today: string; orderName: string | null; suppliers: SupplierBlock[]; robotSeenAt: string | null; perms: { canOrder: boolean; canSetUsage: boolean; canSend?: boolean }; /** who sends at this store, by name; null while everyone may */ senders?: string[] | null };
type Mode = "order" | "usage"; // inside one supplier: the order list (stock only without order permission), or its settings
type Lang = "ko" | "en";

// The unit one ordered "1" is. A name like "… (400/CTN)" is sold by the carton even when the invoice says EA or nothing
// ($58 a line for salad bowls); otherwise the invoice unit, spelled one way (EACH/UN → ea, CAR → ctn), none → ea.
const UNIT_WORDS: Record<string, string> = { each: "ea", un: "ea", car: "ctn", carton: "ctn", ctn: "ctn", pck: "pack", pack: "pack", pkt: "pack", box: "box", bag: "bag" };
const unitLabel = (unit: string | null, name: string) => {
  const per = /\/\s*(ctn|carton|pck|pack|pkt|box|bag)\b/i.exec(name)?.[1];
  const u = (per ?? unit ?? "ea").toLowerCase();
  return UNIT_WORDS[u] ?? u;
};
const num = (s: string) => (s.trim() === "" ? null : Number(s));
// staff order in their own unit (e.g. Fillet); the supplier gets whole units of theirs (2 fillets = 1 fish)
const itemUnit = (it: { unit: string | null; staffPer: number | null; officialName?: string | null; name: string }) => (it.staffPer ? it.unit ?? "" : unitLabel(it.unit, it.officialName ?? it.name));
// what will really be ordered, in staff units (5 fillets → 6: whole fish only)
const effQty = (it: { staffPer: number | null }, q: string | number) => { const n = Number(q); return it.staffPer && n > 0 ? Math.ceil(n / it.staffPer - 1e-9) * it.staffPer : n; };
const toSupplier = (it: { unit: string | null; staffPer: number | null; orderUnit: string | null }, q: string) => {
  const n = Number(q);
  if (!it.staffPer || it.staffPer === 1 || !(n > 0)) return "";
  const k = Math.ceil(n / it.staffPer - 1e-9);
  return k * it.staffPer !== n ? `→ ${k * it.staffPer} ${it.unit ?? ""} = ${k} ${it.orderUnit ?? ""}` : `= ${k} ${it.orderUnit ?? ""}`;
};

// Owner's screen is Korean, the staff portal English.
const T = {
  ko: {
    pickStore: "매장 선택", term: "학기 중", holiday: "방학", weekIs: (h: boolean) => `이번 주는 ${h ? "방학" : "학기 중"} — ${h ? "방학" : "학기"} 사용량으로 계산합니다`,
    modes: { order: "주문", usage: "설정" } as Record<Mode, string>, stockMode: "재고", orderToday: "오늘 주문", ordered: (at: string) => `주문함 ${at}`,
    loading: "불러오는 중…", empty: "이 매장 인보이스에서 읽은 상품이 없습니다.", noneSet: "아직 주당 사용량을 정한 상품이 없습니다. '주당 사용량'에서 먼저 정하세요.",
    countHelp: "남은 양을 인보이스 단위(박스, 병 등)로 넣으세요. 넣는 즉시 저장됩니다.",
    counted: (when: string, who: string | null) => `${when}${who ? ` · ${who}` : ""} 셈`, notCounted: "아직 안 셈",
    lastQty: (n: number) => `지난번 ${n}`, orderHelp: "주문 칸은 비어 있습니다. 직접 넣거나, 추천을 눌러 재고를 넣으면 추천 수량이 들어갑니다. 가격은 최근 인보이스 기준입니다. 비우거나 0이면 주문하지 않습니다.",
    suggestBtn: "추천", askStock: (u: string) => `지금 재고가 몇 ${u} 있나요?`, askUse: (w: number, u: string, d: number) => `한 주에 약 ${w} ${u} 씁니다. 이번 주문은 ${d}일을 버텨야 합니다.`,
    askResult: (n: number, u: string) => `추천 주문: ${n} ${u}`, noUsage: "아직 사용량 숫자가 없습니다. 주문 수량을 직접 넣어 주세요.", useIt: (n: number) => `${n} 넣기`, saveStockOnly: "재고만 저장", addPhoto: "사진 올리기", each: "개", pickedOther: (sup: string, name: string) => `추천: ${sup}의 ${name}`, replacePhoto: "사진 바꾸기", photoSaved: "사진을 올렸습니다", close: "닫기",
    estTotal: "예상 합계", noPrice: (n: number) => `가격 없는 품목 ${n}개`, qty: "주문",
    pickSupplier: "주문할 공급처를 고르세요.", backToSuppliers: "← 공급처 목록", lastOrder: (d: string) => `지난 주문 ${d}`, noOrderYet: "주문 기록 없음",
    idleTitle: (n: number) => `한 달 넘게 주문 안 한 물품 · ${n}`, idleHelp: "+를 누르면 한 달 동안 위 목록으로 올라갑니다.", bringUp: "주문 목록으로 올리기",
    settingsHelp: "이 공급처의 주문·배달 요일, 주문 방식, 품목별 주당 사용량을 정합니다.", usageTitle: "주당 사용량", usageHelp: "품목마다 한 주에 쓰는 양을 주문 단위로 넣으세요. 비워 두면 회색 숫자(지난 1년 이 매장 인보이스 평균)를 씁니다. 달라졌을 때만 넣으세요.",
    toOrder: (n: number) => `주문할 품목 ${n}개`, stock: "재고", suggest: "추천 주문", termWk: "학기 주당", holWk: "방학 주당",
    cover: ["주문 간격", "일마다"], minLabel: "최소 주문 금액", exGst: "GST 제외", freightLabel: "운임", freightUnder: "· 주문이 이 금액 미만일 때:",
    inclGst: "GST 포함", exLine: (ex: string) => `= GST 제외 ${ex}`, exRange: (lo: string, hi: string) => `= GST 제외 약 ${lo}~${hi}`,
    minShort: (short: string, min: string) => `최소 주문 금액 ${min}까지 ${short} 더 필요 (GST 제외)`, minMaybe: (min: string) => `최소 주문 금액 ${min}에 못 미칠 수 있습니다`,
    minMet: (min: string) => `✓ 최소 주문 금액 ${min} 넘음`, minNoPrice: (n: number) => `가격 없는 품목 ${n}개 — 실제 합계는 더 큽니다`, gstUnknown: (n: number) => `${n}개 품목은 GST를 알 수 없습니다`,
    freightMore: (short: string, below: string, fee: string) => `${short} 더 담으면(GST 제외) 운임 없음 — ${below} 미만은 운임 ${fee}`,
    minBlock: (sup: string, min: string, incl: string, ex: string, short: string) => `${incl}(GST 포함)은 GST를 빼면 ${ex}입니다 — ${sup}의 최소 주문 금액 ${min}(GST 제외)에 ${short} 모자랍니다. 이대로는 공급처가 주문을 받지 않습니다. 물품을 더 담거나, 다음 주문 때 같이 주문하세요.`, coverAutoNote: "인보이스로 본 평소 간격", orderDays: "배달 요일", dows: ["일", "월", "화", "수", "목", "금", "토"], orderDaysHelp: "배달이 가능한 요일입니다. 추천 수량은 다음 배달까지 남은 날 + 주문 간격만큼 버틸 양입니다.", placeDays: "주문 요일", how: "주문 방식", methods: { "": "정하지 않음", sms: "문자", website: "웹사이트", email: "이메일", ordermentum: "Ordermentum" } as Record<string, string>, phone: "전화번호", site: "웹사이트 주소", mail: "메일 주소", login: "아이디", password: "비밀번호", pwSaved: "저장됨 · 바꾸려면 새로 입력", savedHow: "주문 방식을 저장했습니다", orderEmail: "주문 메일", noEmail: "주문 메일 없음 (사장님께 요청)", makeOrder: "확인하고 보내기", inBasket: "바구니에 저장됨", whoSends: (n: string[]) => (n.length ? `${n.join(", ")} 님이 확인하고 보냅니다.` : "사장님이 확인하고 보냅니다."), changed: (by: string, was: number, now: number, at: string) => `${by} ${was} → ${now} · ${at}`, lastWas: (n: number) => `지난 주문 ${n}`, sendersTitle: "주문을 보낼 수 있는 사람", sendersHelp: "이 매장의 모든 공급처에 적용됩니다. 바구니에 담는 것은 누구나 할 수 있습니다.", willSort: (n: string[]) => (n.length ? `${n.join(", ")} 님이 처리합니다.` : "사장님이 처리합니다."), roleOwner: "사장", timesTitle: "바구니 시각", standingTitle: "고정 주문", skipThis: "이번 배달 건너뛰기", skipped: (d: string) => `건너뜀 · ${d}`, skipBy: (who: string, at: string) => `${who}, ${at}`, skipNothing: (tonight: boolean) => tonight ? "오늘 밤 아무것도 보내지 않습니다" : "아무것도 주문하지 않습니다", skipLeft: (n: number) => `고정 주문은 건너뛰지만 ${n}개는 그대로 나갑니다`, undo: "되돌리기", skipAhead: "앞날 건너뛰기", skippedShort: "건너뜀", sendsOn: (day: string, time: string) => `${day} ${time} 전송`, skipDay: (d: string) => `${d} 건너뛰기`, skipAskTitle: (d: string) => `${d} 건너뛸까요?`, skipAskBody: (day: string, next: string | null) => `${day} 배달분 고정 주문을 보내지 않습니다.${next ? ` ${next}부터는 저절로 다시 담깁니다.` : ""} 사람이 직접 넣은 물품은 그대로 나갑니다.`, skipAskUndo: (time: string) => `오늘 ${time}까지 되돌릴 수 있습니다.`, skipDo: (day: string) => `${day} 건너뛰기`, skipDone: (d: string) => `${d} 건너뜀`, skipUndoFilled: (d: string) => `${d} 되돌림 · 바구니를 채웠습니다`, skipUndone: (d: string) => `${d} 되돌림`, skipHint: "그래도 필요하면 되돌리기를 누르거나 아래에 수량을 넣으세요", on: "켜짐", off: "꺼짐", standingOff: "고정 주문 꺼짐", standingOffNote: "고정 주문이 꺼져 있습니다 · 저절로 담기는 것이 없습니다", standingOffDone: (n: number) => n ? `고정 주문을 껐습니다 · 바구니에서 ${n}개를 뺐습니다` : "고정 주문을 껐습니다", standingOnFilled: "고정 주문을 켰습니다 · 바구니를 채웠습니다", standingOnNext: "고정 주문을 켰습니다 · 다음 배달부터 담깁니다", standingHelp: "요일은 배달일입니다: 목요일 숫자는 목요일 배달 바구니(전날 저녁에 주문)에 들어갑니다. 그날 수량은 주문 화면에서 누구나 바꿀 수 있습니다.", standingAdd: "품목 추가", remindLbl: "확인 알림", remindHelp: "보낼 수 있는 사람에게 문자가 갑니다", autoSendLbl: "자동으로 보내기", autoTimeLbl: "보내는 시각", autoHelp: (cut: string | null) => (cut ? `공급처 마감은 ${cut}` : "꺼져 있으면 아무것도 저절로 나가지 않습니다"), autoNo: "이 공급처 주문은 사람이 직접 보냅니다 — 자동 발송을 쓸 수 없습니다.", noCancelLbl: "넣은 주문은 취소할 수 없음", noCancelHelp: "평소보다 훨씬 많은 수량이 있으면 자동 발송을 멈추고 문자로 알립니다.", noPhone: "휴대폰 번호 없음 — 문자를 못 받습니다", pushOn: "휴대폰 알림 켜짐", pushOff: "문자만 받음", listUnset: "아직 목록이 없어 모두 보낼 수 있습니다. 그동안 문자는 사장님에게만 갑니다.", sendsAt: (time: string, tomorrow: boolean) => `${tomorrow ? "내일" : "오늘"} ${time}에 보냅니다`, nextOrder: "다음 주문에 들어갑니다", nextDelivery: "다음 배송", otherDay: "다른 날 주문", thisDelivery: "이번 배송", later: "나중", addDay: "다른 날 추가", items: (n: number) => `${n}개`, notSent: "아직 안 보냄", sendsAtShort: (time: string) => `${time}에 보냄`, savedLater: "나중 주문으로 저장됨", laterTitle: (day: string) => `나중 주문 — ${day}`, laterKeeps: (day: string) => `이번 주문에 들어가지 않습니다. Crew가 보관하다가 ${day}에 보냅니다.`, laterAuto: (day: string, time: string) => `이번 주문에 들어가지 않습니다. Crew가 ${day} ${time}에 보냅니다.`, savedAsYouGo: "담는 대로 저장됩니다. 오늘 보낼 것은 없습니다.", done: "완료", savedFor: (day: string) => `${day} 주문으로 저장했습니다.`, youGetText: (day: string) => `${day}에 보내라는 문자가 옵니다.`, crewSendsOn: (day: string, time: string) => `Crew가 ${day} ${time}에 보냅니다.`, theySend: (n: string[], day: string) => (n.length ? `${n.join(", ")} 님이 ${day}에 보냅니다.` : `${day}에 보냅니다.`), forDay: (day: string | null) => (day ? `${day} 배송분입니다. 목록이 맞으면 보내세요.` : "목록이 맞으면 보내세요."), mustToday: (day: string) => `${day} 배송분 — 오늘 보내야 합니다`, autoSent: "자동 발송", roleManager: "매니저", roleStaff: "직원",
    savedEmail: "주문 메일 주소를 저장했습니다", saveFail: "저장하지 못했습니다", badNum: "0 이상의 숫자로 넣어 주세요", badCover: "주문 간격은 1~84일로 넣어 주세요",
    dlgTitle: (s: string) => `${s} 주문서`, dlgHelp: "추천 주문량이 채워져 있습니다. 필요하면 고치세요. 비우거나 0이면 빠집니다.", note: "메모 (선택)", noEmoji: "메모에는 이모지를 쓸 수 없습니다.",
    acctLabel: "우리 고객번호", waLabel: "문의용 WhatsApp 링크", waHint: "https://chat.whatsapp.com/… 또는 https://wa.me/61…", nameLabel: "거래처에 보일 매장 이름", nameNote: "모든 거래처 공통", emailTo: (to: string) => `${to} 로 메일을 보냅니다.`, testMail: "나에게 시험 메일 보내기", testSent: (to: string) => `시험 메일을 ${to} 로 보냈습니다`, again: "다시 보내기", drop: "지우기", dropAsk: "이 실패한 주문을 목록에서 지울까요? (거래처에는 아무것도 가지 않았습니다)", againOk: "주문을 보냈습니다", to: "받는 곳", subject: "제목", noTo: "주문 메일 주소 없음 — 메일로는 못 보냅니다. 복사해서 Ordermentum이나 문자로 보내세요.",
    fromNote: "회사 메일 계정에서 나가고, 공급처 답장도 그 메일함으로 옵니다.", cancel: "취소", preview: (n: number) => `주문서 미리보기 (${n})`,
    back: "고치기", copy: "복사해서 직접 보내기", send: "메일 보내기", sent: "주문 메일을 보냈습니다", sendFail: "메일을 보내지 못했습니다 — 주문은 기록해 두었습니다",
    copyAsk: "복사했습니다. Ordermentum이나 문자로 이 주문을 넣으시나요?\n'확인'을 누르면 보낸 주문으로 기록해서 나중에 인보이스와 맞춰 봅니다.",
    recorded: "주문을 기록했습니다", copyFail: "복사하지 못했습니다", buildFail: "주문서를 만들지 못했습니다",
    recent: "최근 보낸 주문", st: { email: "메일 보냄", manual: "직접 보냄", sms: "문자 보냄", robot: "주문 완료", failed: "보내기 실패", sending: "보내는 중", queued: "처리 중", working: "처리 중", placing: "처리 중", in_cart: "장바구니에 담김 — 주문 버튼 필요", cancelled: "취소됨", cancelling: "취소 — 장바구니 비우는 중", clearing: "취소 — 장바구니 비우는 중", cancel_failed: "취소했지만 장바구니에 남음 — 직접 빼 주세요" },
    cleared: "장바구니 직접 비웠어요",
    smsBtn: "문자로 보내기", smsSent: "주문 문자를 보냈습니다", smsTo: "받는 번호", smsNote: "Crew 전용 번호로 보냅니다. 이 번호로 온 답장은 Crew에서 볼 수 없습니다 — 문의는 연락 버튼으로.", contact: "거래처에 연락", contactNone: "연락처 없음 — 사장님이 Settings에 WhatsApp 링크를 넣어 주세요",
    deliverOn: "배달일", arrives: "도착", orderBy: (time: string, day: string) => `${day} ${time}까지 주문하면 이 배달에 실립니다`, nextOnly: "다음 배달만 가능", nextOnlyHelp: "배달일을 고를 수 없는 공급처. Crew가 도착일을 알려 줍니다.", cutoffLbl: "주문 마감 시각", noCancel: "이 주문은 넣은 뒤에는 Crew에서 취소하거나 바꿀 수 없습니다. 바꾸려면 Contact supplier로 연락하세요.", deliverRec: (d: string) => `받는 날 ${d}`,
    robotBtn: "공급처 장바구니에 담기", robotQueued: "주문을 받았습니다. 지금 처리 중입니다.", cartQueued: "받았습니다. 몇 분 안에 공급처 장바구니에 담깁니다 — 아직 주문된 것은 아닙니다.", robotOff: "이 주문은 평소보다 오래 걸릴 수 있습니다 — 아직 주문된 것이 아닙니다. 급하면 직접 주문하세요.",
    robotPlaceBtn: "주문 확정", robotPlaceHelp: "위 물건·수량·메모를 확인하세요. 확정하면 그대로 주문이 들어갑니다. 더 묻지 않습니다. 공급처 사이트에서 따로 주문하지 마세요.",
    placingHelp: "이 주문은 지금 처리 중입니다. 공급처 사이트에서 따로 주문하지 마세요.",
    dayChanged: "사장님이 변경", dayChangeBtn: "공급처가 배달일을 바꿨어요", daySave: "저장", dayOk: "배달일을 바꿔 적었어요", dayWas: (d: string) => `주문 때 공급처 날짜 ${d}`,
    orderNoLbl: "공급처 주문번호", deliveryLbl: "배달", proofShot: "주문 완료 화면", supTotal: "공급처 합계", siteShows: (a: string) => `공급처 사이트 표시 ${a} (최종 금액은 인보이스에)`, crewEst: "Crew 예상", supCancel: "공급처가 이 주문을 취소했어요", supCancelAsk: "공급처가 취소한 이유를 짧게 적어 주세요 (꼭 적어 주세요)", supNoAsk: "공급처 쪽 주문번호를 알면 적어 주세요 (몰라도 됩니다)",
    robotHelp: "아직 주문된 것이 아닙니다 — 공급처 장바구니까지만 담습니다. 담긴 뒤 사이트에서 장바구니를 확인하고 주문 버튼을 누른 다음, 여기서 '주문 완료'를 눌러 주세요.",
    flagMore: (n: number, u: string) => `지난번(${n} ${u})보다 훨씬 많음`,
    flagCheaper: (name: string, sup: string, per: string) => `같은 묶음에 더 싼 것: ${name} (${sup}) ${per}`, siteDone: "사이트에서 주문했어요", siteHelp: "공급처 사이트에서 직접 주문한 뒤 버튼을 눌러 기록하세요.",
    cartShot: "장바구니 화면", placed: "사이트에서 주문 완료했어요", placedAsk: "공급처 사이트에서 이 주문을 넣었나요? Crew가 공급처 주문 목록을 확인해서, 목록에 보이면 주문 완료로 기록합니다.", placedOk: "공급처 주문 목록을 확인하고 있습니다", noteLbl: "메모",
    needTitle: (n: number) => `조치 필요 — 아직 주문 안 된 것 ${n}건`, needHelp: "해결될 때까지 이 띠가 남습니다.", retry: "다시 시도", cancelBtn: "취소", cancelAsk: "왜 취소하나요? (꼭 적어 주세요)", openSite: "공급처 사이트 열기", robotDown: "이 주문이 처리되지 않고 있습니다 — 직접 주문하세요.",
    autoPlace: "자동 주문 (로봇이 공급처 주문 버튼까지 누름)", autoPlaceHelp: "켜면 Crew에서 주문하면 로봇이 공급처 주문 버튼까지 누릅니다. 이 공급처 대본이 여러 번 문제없이 담은 뒤에 켜세요.",
    robotStaff: "직원에게 로봇 버튼 열기", robotStaffHelp: "꺼져 있으면 로봇 버튼은 사장님에게만 보입니다. 이 공급처의 첫 실제 주문 시험이 통과한 뒤에 켜세요.",
    chk: { pending: "⏳ 인보이스 대기", match: "✅ 일치", diff: "⚠️ 차이 있음", no_items: "❔ 품목 정보 없음", unmatched: "인보이스 없음" } as Record<Check, string>,
    fl: { missing: "안 옴", short: "덜 옴", more: "더 옴", extra: "주문 안 함", price_up: "가격 오름" } as Record<string, string>,
    cols: ["품목", "주문", "받음", "단가", "이전 단가"], invoiceLbl: "인보이스", changeInv: "다른 인보이스로", noInv: "이 주문은 인보이스 없음", autoLbl: "자동", manualLbl: "직접 지정",
    noItemsHelp: "이 공급처 인보이스는 품목을 읽지 못해 합계만 있습니다.", pendingHelp: "주문 후 7일 안에 이 공급처 인보이스가 들어오면 자동으로 짝을 짓습니다.",
  },
  en: {
    pickStore: "Store", orderToday: "Order today", ordered: (at: string) => `Ordered ${at}`, stockMode: "Stock", term: "School term", holiday: "Holidays", weekIs: (h: boolean) => `This week: ${h ? "school holidays" : "school term"}`,
    modes: { order: "Order", usage: "Settings" } as Record<Mode, string>,
    loading: "Loading…", empty: "No items for this store yet.", noneSet: "No weekly usage set yet. Set it under 'Weekly usage' first.",
    countHelp: "Enter what's left, in the invoice unit (cartons, bottles…). Saved straight away.",
    counted: (when: string, who: string | null) => `Counted ${when}${who ? ` by ${who}` : ""}`, notCounted: "Not counted yet",
    lastQty: (n: number) => `last ${n}`, orderHelp: "Order starts empty. Type an amount, or tap Suggest, enter the stock, and it fills in a suggested amount. Prices are from the latest invoice. Blank or 0 = not ordered.",
    suggestBtn: "Suggest", askStock: (u: string) => `How many ${u} are in stock now?`, askUse: (w: number, u: string, d: number) => `Uses about ${w} ${u} a week. This order should last ${d} days.`,
    askResult: (n: number, u: string) => `Suggested order: ${n} ${u}`, noUsage: "No usage figure yet — enter the order yourself.", useIt: (n: number) => `Use ${n}`, saveStockOnly: "Save stock", addPhoto: "Add photo", each: "ea", pickedOther: (sup: string, name: string) => `Owner prefers ${name} from ${sup}`, replacePhoto: "Replace photo", photoSaved: "Photo saved", close: "Close",
    estTotal: "Estimated total", noPrice: (n: number) => `${n} without a price`, qty: "Order",
    pickSupplier: "Pick a supplier to order from.", backToSuppliers: "← Suppliers", lastOrder: (d: string) => `Last order ${d}`, noOrderYet: "No orders yet",
    idleTitle: (n: number) => `Not ordered in a month · ${n}`, idleHelp: "Tap + to put an item back on the list above for a month.", bringUp: "Put back on the order list",
    settingsHelp: "When this supplier takes orders and delivers, how to order, and each item's weekly usage.", usageTitle: "Weekly usage", usageHelp: "How much of each item the store uses a week, in the order unit. Left blank, the grey number (this store's invoice average, last year) is used — fill in only when it has changed.",
    toOrder: (n: number) => `${n} to order`, stock: "Stock", suggest: "Suggested", termWk: "Term / wk", holWk: "Holidays / wk",
    cover: ["Order every", "days"], minLabel: "Minimum order", exGst: "ex GST", freightLabel: "Freight", freightUnder: "on orders under",
    inclGst: "incl. GST", exLine: (ex: string) => `= ${ex} ex GST`, exRange: (lo: string, hi: string) => `= about ${lo}–${hi} ex GST`,
    minShort: (short: string, min: string) => `${short} more (ex GST) to reach the ${min} minimum`, minMaybe: (min: string) => `may be under the ${min} minimum`,
    minMet: (min: string) => `✓ over the ${min} minimum`, minNoPrice: (n: number) => `${n} without a price — the real total is higher`, gstUnknown: (n: number) => `GST not known for ${n} item${n > 1 ? "s" : ""}`,
    freightMore: (short: string, below: string, fee: string) => `${short} more (ex GST) for free delivery — ${fee} freight under ${below}`,
    minBlock: (sup: string, min: string, incl: string, ex: string, short: string) => `${incl} incl. GST is only ${ex} ex GST — ${short} short of ${sup}'s ${min} minimum (ex GST). The supplier will not take this order. Add more items, or order these with the next order.`, coverAutoNote: "usual gap from invoices", orderDays: "Delivery days", dows: ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] /* two letters fit seven buttons on a phone */, orderDaysHelp: "Days the supplier can deliver. The suggestion lasts the days to the next delivery plus the order gap.", placeDays: "Order days", how: "Order by", methods: { "": "Not set", sms: "Text", website: "Website", email: "Email", ordermentum: "Ordermentum" } as Record<string, string>, phone: "Phone number", site: "Website address", mail: "Email address", login: "Login ID", password: "Password", pwSaved: "Saved · type a new one to change", savedHow: "Order method saved", orderEmail: "Order email", noEmail: "No order email (ask the owner)", makeOrder: "Check and send", inBasket: "Saved in the basket", whoSends: (n: string[]) => (n.length ? `${new Intl.ListFormat("en", { type: "disjunction" }).format(n)} checks and sends it.` : "The owner checks and sends it."), changed: (by: string, was: number, now: number, at: string) => `${by} changed ${was} to ${now} · ${at}`, lastWas: (n: number) => `last order ${n}`, sendersTitle: "Who can send orders", sendersHelp: "One list for this store, every supplier. Everyone can add to the basket.", willSort: (n: string[]) => (n.length ? `${new Intl.ListFormat("en", { type: "disjunction" }).format(n)} will sort this.` : "The owner will sort this."), roleOwner: "Owner", timesTitle: "Basket times", standingTitle: "Standing order", skipThis: "Skip this delivery", skipped: (d: string) => `Skipped · ${d}`, skipBy: (who: string, at: string) => `by ${who}, ${at}`, skipNothing: (tonight: boolean) => tonight ? "nothing will be sent tonight" : "nothing will be ordered", skipLeft: (n: number) => `the standing order is skipped, but ${n} item${n === 1 ? "" : "s"} will still go`, undo: "Undo", skipAhead: "Skip days ahead", skippedShort: "Skipped", sendsOn: (day: string, time: string) => `sends ${day} ${time}`, skipDay: (d: string) => `Skip ${d}`, skipAskTitle: (d: string) => `Skip ${d}?`, skipAskBody: (day: string, next: string | null) => `The standing order is not sent for ${day}.${next ? ` It comes back by itself for ${next}.` : ""} Anything added by hand still goes.`, skipAskUndo: (time: string) => `You can undo this until ${time} today.`, skipDo: (day: string) => `Skip ${day}`, skipDone: (d: string) => `${d} skipped`, skipUndoFilled: (d: string) => `${d} is back · the basket is filled`, skipUndone: (d: string) => `${d} is back`, skipHint: "Need some after all? Tap Undo, or add a number below", on: "On", off: "Off", standingOff: "Standing order off", standingOffNote: "Standing order is off · nothing is added by itself", standingOffDone: (n: number) => n ? `Standing order off · ${n} item${n === 1 ? "" : "s"} taken out of the basket` : "Standing order off", standingOnFilled: "Standing order on · the basket is filled", standingOnNext: "Standing order on · it fills from the next delivery", standingHelp: "Days are delivery days: Thursday's number goes into the basket for Thursday's delivery, which is ordered the evening before. Anyone can change a day's number on the order screen.", standingAdd: "Add an item", remindLbl: "Reminder to check", remindHelp: "A text to the people who can send", autoSendLbl: "Send automatically", autoTimeLbl: "Send time", autoHelp: (cut: string | null) => (cut ? `Supplier cut-off is ${cut}` : "Off: nothing goes out by itself"), autoNo: "Orders to this supplier are sent by a person — automatic send is not available.", noCancelLbl: "Placed orders cannot be cancelled", noCancelHelp: "Automatic send holds, and texts you, while an amount is far above the last order.", noPhone: "No mobile number — gets no texts", pushOn: "Phone notifications on", pushOff: "Texts only", listUnset: "No list yet: everyone can send, and texts go to the owner only.", sendsAt: (time: string, tomorrow: boolean) => `Sends at ${time} ${tomorrow ? "tomorrow" : "today"}`, nextOrder: "Goes in the next order", nextDelivery: "Next delivery", otherDay: "Order for another day", thisDelivery: "This delivery", later: "Later", addDay: "Add another day", items: (n: number) => `${n} item${n === 1 ? "" : "s"}`, notSent: "not sent yet", sendsAtShort: (time: string) => `sends ${time}`, savedLater: "saved for later", laterTitle: (day: string) => `Order for later — ${day}`, laterKeeps: (day: string) => `Not part of this week's order. Crew keeps it and it is sent on ${day}.`, laterAuto: (day: string, time: string) => `Not part of this week's order. Crew sends it on ${day} at ${time}.`, savedAsYouGo: "Saved as you go. Nothing to send today.", done: "Done", savedFor: (day: string) => `Saved for ${day}.`, youGetText: (day: string) => `You will get a text on ${day} to send it.`, crewSendsOn: (day: string, time: string) => `Crew sends it on ${day} at ${time}.`, theySend: (n: string[], day: string) => (n.length ? `${new Intl.ListFormat("en", { type: "disjunction" }).format(n)} sends it on ${day}.` : `It is sent on ${day}.`), forDay: (day: string | null) => (day ? `For ${day}. Send it when the list is right.` : "Send it when the list is right."), mustToday: (day: string) => `For ${day} — must be sent today`, autoSent: "sent automatically", roleManager: "Manager", roleStaff: "Staff",
    savedEmail: "Order email saved", saveFail: "Couldn't save", badNum: "Enter a number of 0 or more", badCover: "Order gap must be 1 to 84 days",
    dlgTitle: (s: string) => `Order: ${s}`, dlgHelp: "Suggested quantities are filled in — change them if needed. Blank or 0 is left out.", note: "Note (optional)", noEmoji: "Emoji can't be used in the note.",
    acctLabel: "Our customer no.", waLabel: "WhatsApp link for questions", waHint: "https://chat.whatsapp.com/… or https://wa.me/61…", nameLabel: "Store name shown to suppliers", nameNote: "same for every supplier", emailTo: (to: string) => `Goes by email to ${to}.`, testMail: "Send a test email to me", testSent: (to: string) => `Test email sent to ${to}`, again: "Send again", drop: "Dismiss", dropAsk: "Remove this failed order from the list? (Nothing reached the supplier.)", againOk: "Order sent", to: "To", subject: "Subject", noTo: "No order email — can't send by email. Copy it into Ordermentum or a text message.",
    fromNote: "Sent from the company mailbox; supplier replies come back there.", cancel: "Cancel", preview: (n: number) => `Preview order (${n})`,
    back: "Edit", copy: "Copy & send myself", send: "Send email", sent: "Order emailed", sendFail: "Email failed — the order is kept",
    copyAsk: "Copied. Are you placing this order in Ordermentum or by text?\nOK records it as sent so it can be checked against the invoice.",
    recorded: "Order recorded", copyFail: "Couldn't copy", buildFail: "Couldn't build the order",
    recent: "Recent orders", st: { email: "Emailed", manual: "Sent manually", sms: "Texted", robot: "Ordered", failed: "Failed", sending: "Sending", queued: "Processing", working: "Processing", placing: "Processing", in_cart: "In cart — press order", cancelled: "Cancelled", cancelling: "Cancelled — emptying the cart", clearing: "Cancelled — emptying the cart", cancel_failed: "Cancelled, still in the cart — remove it by hand" },
    cleared: "Cart emptied",
    smsBtn: "Send SMS", smsSent: "Order texted", smsTo: "To", smsNote: "Sent from Crew's own number. Replies to it cannot be read in Crew — use Contact supplier for questions.", contact: "Contact supplier", contactNone: "No contact yet — owner: add a WhatsApp link in Settings",
    deliverOn: "Delivery", arrives: "Arrives", orderBy: (time: string, day: string) => `Order by ${time} ${day} for this delivery`, nextOnly: "Next delivery only", nextOnlyHelp: "The delivery day cannot be chosen. Crew shows when the order will arrive.", cutoffLbl: "Order cut-off", noCancel: "Once placed, this order cannot be cancelled or changed in Crew. To change it, use Contact supplier.", deliverRec: (d: string) => `Deliver ${d}`,
    robotBtn: "Add to supplier cart", robotQueued: "Order received. Processing now.", cartQueued: "Received. It will be in the supplier's cart in a few minutes — not ordered yet.", robotOff: "This order may take longer than usual — it is not placed yet. If urgent, order by hand.",
    robotPlaceBtn: "Confirm order", robotPlaceHelp: "Check the items, amounts and note above. Confirming places the order — it does not ask again. Do not order on the supplier's site yourself.",
    placingHelp: "This order is being processed. Do not order on the supplier's site yourself.",
    dayChanged: "changed by owner", dayChangeBtn: "Supplier changed the delivery day", daySave: "Save", dayOk: "Delivery day recorded", dayWas: (d: string) => `their site said ${d} when ordered`,
    orderNoLbl: "Supplier order no.", deliveryLbl: "delivery", proofShot: "Order confirmation screen", supTotal: "supplier total", siteShows: (a: string) => `supplier's site shows ${a} (final price is on the invoice)`, crewEst: "Crew expected", supCancel: "Supplier cancelled this order", supCancelAsk: "Why did the supplier cancel it? (required)", supNoAsk: "The supplier's order number, if you know it (optional). An invoice for this order will then be marked in Accounts Payable.",
    robotHelp: "Not ordered yet — this only fills the cart on the supplier's site. Then press order on their site and tap 'Ordered on site' here.",
    flagMore: (n: number, u: string) => `Much more than last time (${n} ${u})`,
    flagCheaper: (name: string, sup: string, per: string) => `Cheaper in this group: ${name} (${sup}) ${per}`, siteDone: "I ordered on the site", siteHelp: "Order on the supplier's site yourself, then tap the button to record it.",
    cartShot: "Cart screenshot", placed: "Ordered on site", placedAsk: "Was this order placed on the supplier's site? Crew checks their order list and marks it as ordered when it shows there.", placedOk: "Checking the supplier's order list", noteLbl: "Note",
    needTitle: (n: number) => `Action needed — ${n} not ordered yet`, needHelp: "This stays here until it is sorted.", retry: "Try again", cancelBtn: "Cancel", cancelAsk: "Why cancel? (required)", openSite: "Open supplier site", robotDown: "This order is not going through — order by hand.",
    autoPlace: "Auto-order (robot presses the supplier's order button)", autoPlaceHelp: "When on, ordering in Crew is the last step. Turn on once this supplier has gone into the cart right several times.",
    robotStaff: "Open the robot button to staff", robotStaffHelp: "When off, only the owner sees the robot button. Turn on after this supplier's first real order went through.",
    chk: { pending: "⏳ Waiting for invoice", match: "✅ Matches", diff: "⚠️ Differences", no_items: "❔ No item details", unmatched: "No invoice" } as Record<Check, string>,
    fl: { missing: "not delivered", short: "short", more: "extra qty", extra: "not ordered", price_up: "price up" } as Record<string, string>,
    cols: ["Item", "Ordered", "Received", "Price", "Before"], invoiceLbl: "Invoice", changeInv: "Use another invoice", noInv: "No invoice for this order", autoLbl: "auto", manualLbl: "set by hand",
    noItemsHelp: "This supplier's invoice items can't be read — only the total is known.", pendingHelp: "Pairs automatically when this supplier's invoice arrives within 7 days.",
  },
};

const ago = (iso: string | null, lang: Lang) => {
  if (!iso) return "";
  const m = Math.round((Date.now() - new Date(iso.replace(" ", "T") + (iso.includes("Z") || iso.includes("+") ? "" : "Z")).getTime()) / 60000);
  if (m < 60) return lang === "ko" ? `${Math.max(m, 0)}분 전` : `${Math.max(m, 0)} min ago`;
  if (m < 48 * 60) return lang === "ko" ? `${Math.round(m / 60)}시간 전` : `${Math.round(m / 60)} h ago`;
  return lang === "ko" ? `${Math.round(m / 1440)}일 전` : `${Math.round(m / 1440)} days ago`;
};

const usd = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
// the order against the supplier's minimum (ex GST); "none" when no minimum is set
// The phone (staff portal) screen's own words.
const M = {
  ko: { everyDay: "매일 주문", others: "다른 거래처", seeAll: "모두 보기", less: "접기", items: (n: number) => `${n}개 품목`, sameAgain: "지난번과 같게", lastOrder: "지난 주문", idle: (n: number) => `요즘 주문 안 한 물품 (${n})`, settings: "설정",
    daysTitle: "주문 · 배달 요일", moneyTitle: "최소 주문 · 배송비", howTitle: "주문 방법", robotTitle: "로봇", usageLine: "비워 두면 회색 숫자(인보이스 평균)를 씁니다.", saved: "저장됨", invoice: "인보이스", lastInvoice: "지난 인보이스", lastInv: (d: string) => `지난 인보이스 ${d}`, cart: "장바구니", proof: "주문 완료", isThis: "이 청구서가 맞나요?", yes: "맞아요", got: (n: number) => `${n} 받음`, notOrdered: "주문 안 한 물품",
    showTitle: "이 화면에 보이는 모습", shortLabel: "짧은 이름", aboutLabel: "취급 품목", aboutHint: "예: Vegetables", showNote: "주문 화면에만 쓰입니다. 주문·청구서에는 정식 이름이 그대로 나갑니다." },
  en: { everyDay: "Every day", others: "Other suppliers", seeAll: "See all", less: "Show less", items: (n: number) => `${n} item${n === 1 ? "" : "s"}`, sameAgain: "Same again", lastOrder: "Last order", idle: (n: number) => `Not ordered lately (${n})`, settings: "Settings",
    daysTitle: "Order & delivery days", moneyTitle: "Minimum order & freight", howTitle: "How to order", robotTitle: "Robot", usageLine: "Blank = the grey number (invoice average) is used.", saved: "Saved", invoice: "Invoice", lastInvoice: "Last invoice", lastInv: (d: string) => `Last invoice ${d}`, cart: "Cart", proof: "Confirmation", isThis: "is this the one?", yes: "Yes", got: (n: number) => `Got ${n}`, notOrdered: "Not ordered",
    showTitle: "How it shows here", shortLabel: "Short name", aboutLabel: "What they supply", aboutHint: "e.g. Vegetables", showNote: "Only on the order screen. Orders and invoices keep the full name." },
};
const WAIT_KEY = "crew_order_wait";
const BTN = "flex min-h-[48px] w-full items-center justify-center rounded-full px-4 text-[15px] font-semibold disabled:opacity-40";
const BTN_RED = `${BTN} bg-[#ef4444] text-white`, BTN_QUIET = `${BTN} bg-[#f2f2f2] text-[#222222]`;
export const CARD_SHADOW = "rgba(0,0,0,0.02) 0px 0px 0px 1px, rgba(0,0,0,0.04) 0px 2px 6px, rgba(0,0,0,0.1) 0px 4px 8px"; // DESIGN.md card
const minOf = (b: SupplierBlock, lines: { it: Item; q: string | number }[]) =>
  minOrderCheck(lines.filter(l => Number(l.q) > 0).map(l => ({ amount: l.it.price == null ? null : l.it.price * effQty(l.it, l.q), exRatio: l.it.exRatio, gstRate: l.it.gstRate })), b.minOrder, b.freightBelow);
/** Small lines under a total: the same order ex GST, how far from the minimum, and from free delivery. Nothing without a minimum. */
/** Opens the supplier's WhatsApp chat (or phone / mail app). Crew itself sends nothing. */
function ContactButton({ b, t }: { b: SupplierBlock | undefined; t: (typeof T)[Lang] }) {
  const href = b ? contactHref({ whatsapp: b.whatsappLink, phone: b.orderMethod === "sms" ? b.orderTarget : null, email: b.orderEmail }) : null;
  if (href) return <Button asChild size="sm" variant="outline"><a href={href} {...(href.startsWith("https:") ? { target: "_blank", rel: "noreferrer" } : {})} data-testid={`button-contact-${b!.supplierId}`}>{t.contact}</a></Button>;
  return <span className="flex flex-wrap items-center gap-1.5"><Button size="sm" variant="outline" disabled data-testid="button-contact-none">{t.contact}</Button><span className="text-[11px] text-muted-foreground">{t.contactNone}</span></span>;
}

function MinOrderNote({ t, b, mo }: { t: (typeof T)[Lang]; b: SupplierBlock; mo: MinOrder }) {
  if (mo.state === "none" || !b.minOrder) return null;
  const min = usd(b.minOrder), m2 = (n: number) => `$${n.toFixed(2)}`;
  return (
    <div className="w-full text-[11px] leading-snug" data-testid="text-min-order">
      <p className={mo.state === "met" ? "text-emerald-700 dark:text-emerald-400" : "font-medium text-amber-700 dark:text-amber-300"}>
        {mo.exHigh > mo.ex ? t.exRange(m2(mo.ex), m2(mo.exHigh)) : t.exLine(m2(mo.ex))}{" · "}
        {mo.state === "met" ? t.minMet(min) : mo.state === "under" || (mo.exHigh < b.minOrder && mo.short > 0) ? t.minShort(m2(mo.short), min) : t.minMaybe(min)}
      </p>
      {(mo.noPrice > 0 || mo.gstUnknown > 0) && <p className="text-muted-foreground">{[mo.noPrice > 0 ? t.minNoPrice(mo.noPrice) : null, mo.gstUnknown > 0 ? t.gstUnknown(mo.gstUnknown) : null].filter(Boolean).join(" · ")}</p>}
      {b.freightBelow && b.freightFee && mo.freightShort > 0 && mo.state !== "under"
        ? <p className="text-muted-foreground">{t.freightMore(m2(mo.freightShort), usd(b.freightBelow), usd(b.freightFee))}</p> : null}
    </div>
  );
}

/** Count stock / order / weekly usage for one store. Used by the owner's page and the staff portal. */
/** mobile: the staff portal; Settings shows wherever the user has the usage permission. */
/** openAt: arrive on that supplier's sheet (from the portal's Home). */
/** A supplier ordered from (almost) every day: its own group on the phone, and always on Home's "Orders to send today". */
/** The days a supplier can be asked to deliver on: its delivery days in the week ahead (the next seven days when none are set). */
const deliveryDays = (b: SupplierBlock) => deliveryChoices(new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(new Date()), b.orderDays);
/**
 * A "next delivery only" supplier (the day cannot be chosen): not a picker but a fact — "Arrives Mon 7 Dec", worked out now from
 * the cut-off and the delivery days (shared arrivalDay). The day is large on purpose: Saturday night → Monday is the surprise.
 */
function Arrives({ b, t, className = "" }: { b: SupplierBlock; t: (typeof T)[Lang]; className?: string }) {
  const d = arrivalDay(new Date(), b.cutoff ?? null, b.orderDays);
  return (
    <div className={`min-w-0 ${className}`} data-testid="block-arrives">
      <p className="flex min-h-[48px] items-center justify-between gap-3 text-[15px]"><span className="text-[#6a6a6a]">{t.arrives}</span><span className="text-[17px] font-bold" data-testid="text-arrives">{dayLabel(d)}</span></p>
      {b.cutoff && <p className="-mt-2.5 pb-2.5 text-right text-[12px] text-[#6a6a6a]" data-testid="text-order-by">{t.orderBy(clockLabel(b.cutoff), dayLabel(d).split(" ")[0])}</p>}
    </div>
  );
}
// an order for LATER is blue, everywhere; red stays the order that is sent today
const LATER = "#1f4e8c", LATER_BG = "#eaf1fb";
export const everyDaySupplier = (b: SupplierBlock) => Math.max(b.placeDays.length, b.orderDays.length) >= 6;
export function OrderingPanel({ stores, lang, isAdmin, mobile = false, openAt }: { stores: Store[]; lang: Lang; isAdmin: boolean; mobile?: boolean; openAt?: { storeId: string; supplierId: string } | null }) {
  const t = T[lang], m = M[lang];
  const { toast } = useToast();
  const [storeId, setStoreId] = useState(openAt?.storeId ?? "");
  useEffect(() => { if (!stores.some(s => s.id === storeId) && stores.length) setStoreId(stores[0].id); }, [storeId, stores]);
  const key = `/api/ordering/${storeId}`;
  const { data: sheet, isLoading } = useQuery<Sheet>({ queryKey: [key], enabled: !!storeId, refetchInterval: 20_000, refetchOnWindowFocus: true });
  const { data: senders } = useQuery<Array<{ id: string; name: string; role: string; on: boolean; hasPhone?: boolean; pushOn?: boolean; listSet?: boolean }>>({ queryKey: [`${key}/senders`], enabled: !!storeId && isAdmin });
  const perms = sheet?.perms ?? { canOrder: false, canSetUsage: false };
  const canSend = perms.canSend !== false; // the store's "Who can send" list; the server checks it again
  const canSettings = perms.canSetUsage; // managers with the usage permission, phone or computer
  const [mode, setMode] = useState<Mode>("order");
  const [draft, setDraft] = useState<{ block: SupplierBlock; qty: Record<string, string> } | null>(null);
  const [ask, setAsk] = useState<{ it: Item; b: SupplierBlock; stock: string } | null>(null); // Suggest: asks the stock, fills the order box
  const [viewPhoto, setViewPhoto] = useState<Item | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const photoFor = useRef<Item | null>(null);
  const [counts, setCounts] = useState<Record<string, string>>({}); // typed but not yet saved
  const [orderQty, setOrderQty] = useState<Record<string, string>>({}); // order amounts typed by hand
  // One way to ask for a day: "Order for another day" (a held basket). The current basket's order carries a day only when it IS such a
  // basket whose sending day has come — and never for a next-delivery-only supplier. Otherwise no day is sent: the supplier's usual day.
  const dayOf = (b: SupplierBlock) => (!b.nextOnly && b.heldDay && deliveryDays(b).includes(b.heldDay) ? b.heldDay : null);
  const curDay = (b: SupplierBlock) => (b.nextOnly ? arrivalDay(new Date(), b.cutoff ?? null, b.orderDays) : b.heldDay ?? (b.orderDays.length ? arrivalDay(new Date(), null, b.orderDays) : null));
  const autoOf = (b: SupplierBlock) => (b.autoOn && b.autoAt && b.canAuto ? b.autoAt : null); // Crew itself sends this supplier's basket at that time
  // send ahead: the later delivery day whose basket this supplier's sheet shows (none = the next delivery, as always)
  const [laterPick, setLaterPick] = useState<Record<string, string>>({});
  const laterChoices = (b: SupplierBlock) => {
    const now = sydney(new Date()).day, cur = [arrivalDay(new Date(), b.nextOnly ? b.cutoff ?? null : null, b.orderDays), b.heldDay ?? ""].sort().pop()!;
    const open = deliveryChoices(now, b.orderDays, 14).filter(d => d > cur && sendDayFor(d, { nextOnly: !!b.nextOnly, placeDays: b.placeDays }) > now);
    return Array.from(new Set([...open, ...(b.laterDays ?? []).map(l => l.day)])).sort();
  };
  const laterOf = (b: SupplierBlock) => { const v = laterPick[b.supplierId]; return v && laterChoices(b).includes(v) ? v : ""; };
  const pickLater = async (b: SupplierBlock, day: string) => {
    setLaterPick(p => ({ ...p, [b.supplierId]: day }));
    if (day) try { await apiRequest("PUT", `${key}/basket/open`, { supplierId: b.supplierId, day }); refresh(); } catch (e) { fail(e); } // the standing order goes into it
  };
  const [stockTouched, setStockTouched] = useState<Set<string>>(new Set()); // stock entered on this visit → use the suggestion
  const [supplierPick, setSupplierPick] = useState<string | null>(null); // suppliers first, then one supplier's screen
  const arrived = useRef(false); // openAt is honoured once, on arrival
  useEffect(() => { setCounts({}); setOrderQty({}); setStockTouched(new Set()); setSupplierPick(!arrived.current && openAt?.storeId === storeId ? openAt.supplierId : null); if (storeId) arrived.current = true; }, [storeId]);
  const [laterOpen, setLaterOpen] = useState(false);
  const [idleOpen, setIdleOpen] = useState(false); // phone: "Not ordered lately" is folded each time a sheet opens
  // The order this device is waiting on ("storeId|orderId"), kept so that coming back to the Order screen reopens the waiting screen.
  const [waiting, setWaiting] = useState<string | null>(() => localStorage.getItem(WAIT_KEY));
  const setWait = (id: string | null) => { const v = id ? `${storeId}|${id}` : null; setWaiting(v); if (v) localStorage.setItem(WAIT_KEY, v); else localStorage.removeItem(WAIT_KEY); };
  const waitId = waiting?.startsWith(`${storeId}|`) ? waiting.slice(storeId.length + 1) : null;
  const { data: waitOrders } = useQuery<SentOrder[]>({ queryKey: [`${key}/orders`], enabled: !!waitId, refetchInterval: waitId ? 3000 : false });
  const waitOrder = waitOrders?.find(o => o.id === waitId);
  const [waitBusy, setWaitBusy] = useState(false);
  // only a cancelled order closes it: the list in hand right after the press does not hold the new order yet
  useEffect(() => { if (waitOrder && !waitFace(waitOrder)) setWait(null); }, [waitId, waitOrders, waitOrder]); // eslint-disable-line react-hooks/exhaustive-deps
  const waitAct = async (action: "retry" | "cancel", deliverOn?: string | null) => {
    if (!waitId) return;
    setWaitBusy(true);
    try { await resolveOrder(storeId, waitId, action, t, toast, deliverOn); } finally { setWaitBusy(false); }
  };
  useEffect(() => { setIdleOpen(false); }, [supplierPick, waitId]);
  useBackCloses(mobile && !!supplierPick, () => setSupplierPick(null)); // one supplier's sheet is a step the phone can go back from

  const [savedAt, setSavedAt] = useState(0); // phone Settings: every field saves on its own; the header says "Saved" for a moment
  useEffect(() => { if (!savedAt) return; const id = setTimeout(() => setSavedAt(0), 2000); return () => clearTimeout(id); }, [savedAt]);
  const refresh = () => { setSavedAt(Date.now()); return queryClient.invalidateQueries({ queryKey: [key] }); };
  const fail = (e: any) => toast({ title: t.saveFail, description: e?.message, variant: "destructive" });
  // The shared basket: an amount shows here at once and is saved a moment later — one number per item for the whole store.
  // Two people on one item: the last save wins, and the other phone sees it within 20 s (or on coming back to the screen).
  const basketTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const saveBasket = (productId: string, v: string, day = "") => {
    const k = day ? `${productId}@${day}` : productId; // a later day's amount is its own number
    setOrderQty(o => ({ ...o, [k]: v }));
    clearTimeout(basketTimers.current[k]);
    basketTimers.current[k] = setTimeout(async () => {
      try {
        await apiRequest("PUT", `${key}/basket`, { productId, qty: num(v) ?? 0, ...(day ? { day } : {}) });
        await queryClient.invalidateQueries({ queryKey: [key] });
        setOrderQty(o => { if (o[k] !== v) return o; const n = { ...o }; delete n[k]; return n; }); // saved: the server's number shows from here (a newer tap keeps its value)
      } catch (e) { fail(e); }
    }, 400);
  };
  // basket stage 2: the four fields are saved together (a change restarts today's schedule from now)
  const saveAuto = async (b: SupplierBlock, p: Partial<{ remindAt: string | null; autoAt: string | null; autoOn: boolean; noCancel: boolean }>) => {
    const v = { remindAt: b.remindAt ?? null, autoAt: b.autoAt ?? null, autoOn: !!b.autoOn, noCancel: b.noCancel ?? null, ...p };
    if (!v.autoAt) v.autoOn = false;
    try { await apiRequest("PUT", `${key}/auto-rule`, { supplierId: b.supplierId, ...v }); refresh(); } catch (e) { fail(e); }
  };
  /** What the basket says about when it goes: "Sends at 8:00 pm today", and — once today's order has gone — "Goes in the next order". */
  const sendsNote = (b: SupplierBlock, any: boolean) => {
    if (!any) return null;
    const auto = b.autoOn && b.autoAt && b.canAuto ? t.sendsAt(clockLabel(b.autoAt), sydney(new Date()).hm >= b.autoAt) : null;
    const next = b.lastCrewOrder === sheet?.today && !b.heldDay ? t.nextOrder : null;
    const must = b.heldDay && !auto ? t.mustToday(dayLabel(b.heldDay)) : null;
    return auto || next || must ? <p className={`flex items-center justify-end gap-1.5 pb-2 text-[12px] font-medium ${must ? "text-[#ef4444]" : "text-[#6a6a6a]"}`} data-testid="text-sends-at"><Clock className="h-3.5 w-3.5" />{[next, must, auto].filter(Boolean).join(" · ")}</p> : null;
  };
  const setSender = async (employeeId: string, on: boolean) => {
    try { await apiRequest("PUT", `${key}/senders`, { employeeId, on }); await queryClient.invalidateQueries({ queryKey: [`${key}/senders`] }); refresh(); } catch (e) { fail(e); }
  };
  // standing order: one delivery day's amount for an item (the other days are sent back as they are); an item with none left drops off the list
  const [standAdd, setStandAdd] = useState<string[]>([]); // items just added in the settings, no amount yet
  const [standPick, setStandPick] = useState(false);
  const saveStanding = async (it: Item, dow: number, qty: number | null) => {
    const amounts: Record<string, number> = { ...(it.standing ?? {}) }; if (qty) amounts[dow] = qty; else delete amounts[dow];
    try { await apiRequest("PUT", `${key}/standing`, { productId: it.productId, amounts }); if (!Object.keys(amounts).length) setStandAdd(a => a.filter(x => x !== it.productId)); await refresh(); } catch (e) { fail(e); }
  };
  // the standing order itself, off for a while (owner, 2026-12-08): ONE switch, shown on the order sheet and in the settings.
  // Off takes the untouched standing lines out of the basket; on fills the current delivery again when it still can (the server decides).
  const [pauseBusy, setPauseBusy] = useState(false);
  const setPaused = async (b: SupplierBlock, paused: boolean) => {
    setPauseBusy(true);
    try {
      const r = await (await apiRequest("PUT", `${key}/standing/paused`, { supplierId: b.supplierId, paused })).json();
      await refresh();
      toast({ title: paused ? t.standingOffDone(r.removed ?? 0) : r.filled ? t.standingOnFilled : t.standingOnNext });
    } catch (e) { fail(e); } finally { setPauseBusy(false); }
  };
  const atLabel = (iso: string) => { const d = new Date(iso); return `${d.toDateString() === new Date().toDateString() ? "" : `${d.toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" })} `}${d.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" })}`; };
  const standingSwitch = (b: SupplierBlock, where: string, className = "") => {
    if (!b.standingOn) return null;
    const note = b.standingPaused && <p className="pb-2.5 text-[12.5px] font-medium leading-snug text-[#9a5b00]" data-testid={`text-standing-off-${where}`}>{[t.standingOffNote, b.standingPausedBy, b.standingPausedAt && atLabel(b.standingPausedAt)].filter(Boolean).join(" · ")}</p>;
    if (!(isAdmin || canSend)) return note ? <div className={`pt-2.5 ${className}`}>{note}</div> : null; // people who cannot switch it still see that it is off
    return (
      <div className={className} data-testid={`block-standing-switch-${where}`}>
        <label className="flex min-h-[48px] items-center justify-between gap-3 text-[15px]">
          <span className="flex items-center gap-1.5 font-semibold"><Repeat className="h-4 w-4 text-[#6a6a6a]" />{t.standingTitle}</span>
          <span className="flex items-center gap-2 text-[13px] text-[#6a6a6a]">{b.standingPaused ? t.off : t.on}
            <Switch checked={!b.standingPaused} disabled={pauseBusy} onCheckedChange={on => setPaused(b, !on)} aria-label={t.standingTitle} data-testid={`switch-standing-${where}-${b.supplierId}`} /></span>
        </label>
        {note}
      </div>);
  };
  // ONE delivery day skipped (owner, 2026-12-08; mockup data/mockups/skip-delivery.png): the button under "Arrives", the amber band
  // with Undo, and the days ahead. The switch above is the whole standing order; while that is off there is nothing to skip.
  const [skipAsk, setSkipAsk] = useState<{ b: SupplierBlock; day: string } | null>(null);
  const [aheadOpen, setAheadOpen] = useState(false);
  const setSkip = async (b: SupplierBlock, day: string, skip: boolean) => {
    setPauseBusy(true);
    try {
      const r = await (await apiRequest("PUT", `${key}/standing/skip`, { supplierId: b.supplierId, day, skip })).json();
      await refresh();
      toast({ title: skip ? t.skipDone(dayLabel(day)) : r.filled ? t.skipUndoFilled(dayLabel(day)) : t.skipUndone(dayLabel(day)) });
    } catch (e) { fail(e); } finally { setPauseBusy(false); setSkipAsk(null); }
  };
  const weekday = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "long", timeZone: "UTC" });
  /** what the standing order would put into that delivery day's basket: "3 fish" */
  const standingWould = (b: SupplierBlock, day: string) => { const dow = new Date(`${day}T00:00:00Z`).getUTCDay(); return b.items.filter(it => Number(it.standing?.[dow]) > 0).map(it => `${it.standing![dow]} ${itemUnit(it).toLowerCase()}`).join(", "); };
  const skipBlock = (b: SupplierBlock, className = "") => {
    const cur = curDay(b);
    if (!b.standingOn || b.standingPaused || !cur) return null;
    const can = isAdmin || canSend, skips = b.standingSkips ?? [], sk = skips.find(k => k.day === cur), auto = autoOf(b), left = b.items.filter(i => i.basket).length;
    const coming = deliveryChoices(sydney(new Date()).day, b.orderDays, 14).filter(d => d > cur);
    const ahead = coming.filter(d => standingWould(b, d) || skips.some(k => k.day === d)).slice(0, 5);
    if (!sk && !(can && (standingWould(b, cur) || ahead.length))) return null;
    const open = aheadOpen || !!sk || ahead.some(d => skips.some(k => k.day === d)); // folded until a skip is in play
    return (
      <div className={`pb-3 ${className}`} data-testid="block-standing-skip">
        {sk ? <>
          <div className="flex items-center gap-3 rounded-2xl bg-[#fff7e6] px-3.5 py-3 text-[#9a5b00]" data-testid="band-skipped">
            <CalendarX className="h-5 w-5 shrink-0" strokeWidth={1.8} />
            <p className="min-w-0 flex-1 text-[13px] leading-snug"><b className="block text-[15.5px] font-bold">{t.skipped(dayLabel(cur))}</b>{[sk.by && t.skipBy(sk.by, atLabel(sk.at)), left ? t.skipLeft(left) : t.skipNothing(!!auto)].filter(Boolean).join(" · ")}</p>
            {can && <button type="button" disabled={pauseBusy} onClick={() => setSkip(b, cur, false)} className="h-10 shrink-0 rounded-full border-[1.5px] border-[#e2c383] bg-white px-4 text-[14px] font-semibold disabled:opacity-40" data-testid="button-skip-undo">{t.undo}</button>}
          </div>
          {can && <p className="pt-2 text-[12.5px] text-[#6a6a6a]">{t.skipHint}</p>}
        </> : standingWould(b, cur) ? <button type="button" onClick={() => setSkipAsk({ b, day: cur })} className="flex h-11 items-center gap-2 rounded-full border-[1.5px] border-[#dddddd] bg-white px-4 text-[14.5px] font-semibold text-[#222222]" data-testid="button-skip-delivery"><CalendarX className="h-4 w-4" strokeWidth={1.8} />{t.skipThis}</button> : null}
        {can && ahead.length > 0 && <>
          <button type="button" aria-expanded={open} onClick={() => setAheadOpen(o => !o)} className="mt-1 flex min-h-[44px] w-full items-center justify-between text-[13px] text-[#6a6a6a]" data-testid="button-skip-ahead">{t.skipAhead}<ChevronDown className={`h-4 w-4 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} /></button>
          {open && ahead.map(d => {
            const on = skips.some(k => k.day === d), send = sendDayFor(d, { nextOnly: !!b.nextOnly, placeDays: b.placeDays });
            return (
              <label key={d} className="flex min-h-[58px] items-center justify-between gap-3 border-t border-black/[0.06] py-2" data-testid={`row-skip-${d}`}>
                <span className="min-w-0"><b className="block text-[15px] font-semibold text-[#222222]">{dayLabel(d)}</b><span className="block text-[13px] text-[#6a6a6a]">{on ? t.skippedShort : [standingWould(b, d), auto ? t.sendsOn(dayLabel(send).split(" ")[0], clockLabel(auto)) : null].filter(Boolean).join(" · ")}</span></span>
                <Switch className="shrink-0 data-[state=checked]:bg-[#222222]" checked={on} disabled={pauseBusy} onCheckedChange={v => setSkip(b, d, v)} aria-label={t.skipDay(dayLabel(d))} data-testid={`switch-skip-${d}`} />
              </label>);
          })}
        </>}
        {skipAsk?.b.supplierId === b.supplierId && (
          <Dialog open onOpenChange={o => { if (!o) setSkipAsk(null); }}>
            <DialogContent className="max-w-md">
              <DialogHeader><DialogTitle>{t.skipAskTitle(dayLabel(skipAsk.day))}</DialogTitle></DialogHeader>
              <p className="text-[15px] leading-snug text-[#6a6a6a]">{t.skipAskBody(weekday(skipAsk.day), (n => n ? weekday(n) : null)(coming.find(d => !skips.some(k => k.day === d))))}</p>
              {auto && <p className="text-[15px] leading-snug text-[#6a6a6a]">{t.skipAskUndo(clockLabel(auto))}</p>}
              <DialogFooter className="gap-2">
                <button type="button" className={BTN_QUIET} onClick={() => setSkipAsk(null)}>{t.cancel}</button>
                <button type="button" className={`${BTN} bg-[#222222] text-white`} disabled={pauseBusy} onClick={() => setSkip(b, skipAsk.day, true)} data-testid="button-skip-confirm">{t.skipDo(weekday(skipAsk.day))}</button>
              </DialogFooter>
            </DialogContent>
          </Dialog>)}
      </div>);
  };
  const basketBy = (b: NonNullable<Item["basket"]>, it?: Item) => {
    if (b.standing) return t.standingTitle;
    const d = new Date(b.at), at = `${d.toDateString() === new Date().toDateString() ? "" : `${d.toLocaleDateString("en-AU", { weekday: "short" })} `}${d.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" })}`;
    return b.was != null ? t.changed(b.by ?? "—", b.was, b.qty, at) : `${b.by ?? "—"} · ${at}`;
  };
  const saveStock = async (it: Item, v: number | null) => {
    if (v === it.stock) return;
    if (v != null && !(v >= 0)) { toast({ title: t.badNum, variant: "destructive" }); return; }
    try {
      await apiRequest("PUT", `${key}/stock`, { productId: it.productId, qty: v }); await refresh();
      setStockTouched(t => new Set(t).add(it.productId));
      setCounts(c => { if (num(c[it.productId] ?? "") !== v) return c; const n = { ...c }; delete n[it.productId]; return n; }); // a newer tap keeps its value
    } catch (e) { fail(e); }
  };
  // quick taps build on the value on screen, not the last saved one
  const bump = (it: Item, d: number) => {
    const next = Math.max(0, (num(counts[it.productId] ?? "") ?? it.stock ?? 0) + d);
    setCounts(c => ({ ...c, [it.productId]: String(next) }));
    saveStock(it, next);
  };
  const saveUsage = async (it: Item, term: number | null, hol: number | null) => {
    if (term === it.termWeekly && hol === it.holidayWeekly) return;
    if ([term, hol].some(v => v != null && !(v >= 0))) { toast({ title: t.badNum, variant: "destructive" }); return; }
    try { await apiRequest("PUT", `${key}/usage`, { productId: it.productId, termWeekly: term, holidayWeekly: hol }); refresh(); } catch (e) { fail(e); }
  };
  const saveCover = async (b: SupplierBlock, days: number | null) => {
    if (days === b.gapDays) return;
    if (days == null || !(days >= 1 && days <= 84)) { toast({ title: t.badCover, variant: "destructive" }); return; }
    const weeks = days / 7; // stored in weeks
    try { await apiRequest("PUT", `${key}/cover`, { supplierId: b.supplierId, coverWeeks: weeks }); refresh(); } catch (e) { fail(e); }
  };
  const saveMin = async (b: SupplierBlock, patch: { minOrder?: number | null; freightBelow?: number | null; freightFee?: number | null }) => {
    const next = { minOrder: b.minOrder, freightBelow: b.freightBelow, freightFee: b.freightFee, ...patch };
    if (next.minOrder === b.minOrder && next.freightBelow === b.freightBelow && next.freightFee === b.freightFee) return;
    if (Object.values(next).some(v => v != null && !(v >= 0))) { toast({ title: t.badNum, variant: "destructive" }); return; }
    try { await apiRequest("PUT", `${key}/order-min`, { supplierId: b.supplierId, ...next }); refresh(); } catch (e) { fail(e); }
  };
  // who we are to suppliers: our customer number at this supplier, or (no supplier) the store's name on orders
  const saveIdent = async (supplierId: string | null, value: string, was: string | null | undefined, field?: "whatsapp" | "short" | "about") => {
    if (value.trim() === (was ?? "")) return;
    try { await apiRequest("PUT", `${key}/order-ident`, { supplierId, value, field }); refresh(); } catch (e) { fail(e); }
  };
  const saveRule = async (b: SupplierBlock, nextOnly: boolean, cutoff: string | null) => {
    try { await apiRequest("PUT", `${key}/delivery-rule`, { supplierId: b.supplierId, nextOnly, cutoff }); refresh(); } catch (e) { fail(e); }
  };
  const toggleOrderDay = async (b: SupplierBlock, d: number, kind: "delivery" | "order" = "delivery") => {
    const cur = kind === "order" ? b.placeDays : b.orderDays;
    const days = cur.includes(d) ? cur.filter(x => x !== d) : [...cur, d];
    try { await apiRequest("PUT", `${key}/order-days`, { supplierId: b.supplierId, days, kind }); refresh(); } catch (e) { fail(e); }
  };
  // the password is write-only: sent only when typed, never shown again
  const saveHow = async (b: SupplierBlock, patch: { method?: string | null; target?: string; login?: string; password?: string }) => {
    const next = { method: b.orderMethod, target: b.orderTarget ?? "", login: b.orderLogin ?? "", ...patch };
    if (patch.password === undefined && next.method === b.orderMethod && next.target === (b.orderTarget ?? "") && next.login === (b.orderLogin ?? "")) return;
    try { await apiRequest("PUT", `${key}/order-method`, { supplierId: b.supplierId, ...next }); refresh(); if (!mobile) toast({ title: t.savedHow }); } catch (e) { fail(e); }
  };
  const dayButtons = (b: SupplierBlock, kind: "delivery" | "order") => [1, 2, 3, 4, 5, 6, 0].map(d => {
    const on = (kind === "order" ? b.placeDays : b.orderDays).includes(d);
    return (
      <button key={d} type="button" aria-pressed={on} onClick={() => toggleOrderDay(b, d, kind)} data-testid={`button-${kind}-day-${b.supplierId}-${d}`}
        className={`h-8 rounded border text-xs ${on ? "bg-primary text-primary-foreground border-primary" : "text-muted-foreground"}`}>{t.dows[d]}</button>
    );
  });

  const holiday = sheet?.season === "HOLIDAY";
  const weeklyOf = (i: Item) => (holiday ? i.holidayWeekly ?? i.hintHoliday : i.termWeekly ?? i.hintTerm); // owner's number, else invoice average
  const today = new Date().getDay(); // the phone's own day (the shops' local day)
  const newestFirst = (a: string | null, b: string | null) => (b ?? "").localeCompare(a ?? "");
  // most recently bought first, suppliers by their latest purchase
  const blocks = useMemo(() => (sheet?.suppliers ?? [])
    .map(b => ({ ...b, items: b.items.slice().sort((x, y) => newestFirst(x.lastDate, y.lastDate)) }))
    .filter(b => b.items.length > 0)
    .sort((x, y) => Number(y.placeDays.includes(today)) - Number(x.placeDays.includes(today)) || newestFirst(x.items[0].lastDate, y.items[0].lastDate)), [sheet]);
  // order box: typed by hand > suggestion once Suggest was used here. Otherwise EMPTY: the last order is
  // never carried in (owner, 2026-12-03 — a pre-filled sheet invites a duplicate send); it shows as a "last N" hint only
  const qtyOf = (it: Item, coverWeeks: number) => {
    if (orderQty[it.productId] !== undefined) return orderQty[it.productId];
    if (it.basket) return String(it.basket.qty);
    const v = stockTouched.has(it.productId) ? suggestQty(weeklyOf(it), coverWeeks, it.stock) : null;
    return v ? String(v) : "";
  };
  // which list: see onOrderList (the month rule only; not being the owner's pick is a notice, never a move)
  const isActive = (it: Item, b: SupplierBlock) => onOrderList({ lastOrdered: it.lastOrdered, pinnedOn: it.pinnedOn }, {
    supplierLatest: b.items.reduce((m, i) => (i.lastOrdered && i.lastOrdered > m ? i.lastOrdered : m), ""),
    today: sheet?.today ?? "", typed: orderQty[it.productId] !== undefined || !!it.basket || !!it.later });
  // tap the photo box: no photo → camera/album; photo → big view with Replace
  const pickPhoto = (it: Item) => { photoFor.current = it; photoInput.current?.click(); };
  const uploadPhoto = async (file: File) => {
    const it = photoFor.current; if (!it) return;
    setUploading(it.productId);
    try {
      const fd = new FormData();
      fd.append("productId", it.productId);
      fd.append("file", await shrinkPhoto(file), "photo.jpg");
      const r = await fetch(`${key}/photo`, { method: "POST", body: fd, credentials: "include" });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? r.statusText);
      setViewPhoto(null); refresh(); toast({ title: t.photoSaved });
    } catch (e) { fail(e); } finally { setUploading(null); }
  };
  const pin = async (it: Item) => { try { await apiRequest("PUT", `${key}/pin`, { productId: it.productId }); refresh(); } catch (e) { fail(e); } };
  const fmtDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(lang === "ko" ? "ko-KR" : "en-AU", { day: "numeric", month: "short" });
  const picked = supplierPick ? blocks.find(b => b.supplierId === supplierPick) ?? null : null;
  // Suggest popup: save the stock (as counting did), drop a hand-typed amount so the suggestion shows
  const applyAsk = async () => {
    if (!ask) return;
    const v = num(ask.stock);
    if (v == null || !(v >= 0)) { toast({ title: t.badNum, variant: "destructive" }); return; }
    const { it } = ask;
    setAsk(null);
    setOrderQty(o => { const n = { ...o }; delete n[it.productId]; return n; });
    setStockTouched(s => new Set(s).add(it.productId));
    await saveStock(it, v);
    const s = suggestQty(weeklyOf(it), ask.b.coverWeeks, v); if (s) saveBasket(it.productId, String(s)); // the suggestion goes into the shared basket
  };
  const money = (n: number) => `$${n.toFixed(2)}`;
  const isSuggested = (it: Item, coverWeeks: number) =>
    orderQty[it.productId] === undefined && !it.basket && stockTouched.has(it.productId) && suggestQty(weeklyOf(it), coverWeeks, it.stock) != null;

  const openDraft = (b: SupplierBlock) => setDraft({ block: b, qty: Object.fromEntries(b.items.filter(it => isActive(it, b)).map(it => [it.productId, qtyOf(it, b.coverWeeks)])) });
  /** One supplier, as the owner's page shows it (and the phone's Settings / stock-only views). */
  const sheetBody = (b: SupplierBlock) => {
          const lines = b.items.filter(it => isActive(it, b)).map(it => ({ it, q: qtyOf(it, b.coverWeeks) }));
          const idle = b.items.filter(it => !isActive(it, b));
          return (
            <div key={b.supplierId} className="rounded-md border">
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b bg-muted/30">
                <p className="text-sm font-medium">{b.supplierName}
                  {mode === "order" && perms.canOrder && <span className="text-muted-foreground font-normal"> · {t.toOrder(lines.filter(l => Number(l.q) > 0).length)}</span>}
                </p>
                {mode === "order" && !mobile && <ContactButton b={b} t={t} />}
                {mode === "usage" && (
                  <div className="grid w-full max-w-xl grid-cols-[6.5rem_1fr] items-center gap-x-2 gap-y-2 text-xs">
                    {/* phones: label above, seven buttons across the full width */}
                    <span className="max-sm:col-span-2">{t.placeDays}</span><div className="grid grid-cols-7 gap-1 max-sm:col-span-2">{dayButtons(b, "order")}</div>
                    <span className="max-sm:col-span-2" title={t.orderDaysHelp}>{t.orderDays}</span><div className="grid grid-cols-7 gap-1 max-sm:col-span-2">{dayButtons(b, "delivery")}</div>
                    {isAdmin && (<>
                      <span title={t.nextOnlyHelp}>{t.nextOnly}</span>
                      <label className="flex items-center gap-2">
                        <input type="checkbox" checked={!!b.nextOnly} onChange={e => saveRule(b, e.target.checked, null)} data-testid={`switch-next-only-${b.supplierId}`} />
                        {b.nextOnly && <>{t.cutoffLbl}<Input key={`${b.supplierId}-cut-${b.cutoff}`} type="time" className="h-8 w-28" defaultValue={b.cutoff ?? ""} onBlur={e => { if (e.target.value && e.target.value !== b.cutoff) saveRule(b, true, e.target.value); }} data-testid={`input-cutoff-${b.supplierId}`} /></>}
                      </label>
                    </>)}
                    <span>{t.cover[0]}</span>
                    <label className="flex items-center gap-1.5">
                      <Input key={`${b.supplierId}-${b.gapDays}`} className="h-8 w-16 text-center" inputMode="numeric" defaultValue={String(b.gapDays)}
                        onBlur={e => saveCover(b, num(e.target.value))} data-testid={`input-cover-${b.supplierId}`} />{t.cover[1]}
                      {b.coverAuto && <span className="text-[11px] text-muted-foreground">· {t.coverAutoNote}</span>}
                    </label>
                    <span>{t.minLabel}</span>
                    <label className="flex items-center gap-1.5">$
                      <Input key={`${b.supplierId}-min-${b.minOrder}`} className="h-8 w-20 text-center" inputMode="decimal" aria-label={t.minLabel} defaultValue={b.minOrder ?? ""}
                        onBlur={e => saveMin(b, { minOrder: num(e.target.value) })} data-testid={`input-min-order-${b.supplierId}`} />{t.exGst}
                    </label>
                    <span>{t.freightLabel}</span>
                    <label className="flex flex-wrap items-center gap-1.5">$
                      <Input key={`${b.supplierId}-fee-${b.freightFee}`} className="h-8 w-16 text-center" inputMode="decimal" aria-label={t.freightLabel} defaultValue={b.freightFee ?? ""}
                        onBlur={e => saveMin(b, { freightFee: num(e.target.value) })} data-testid={`input-freight-fee-${b.supplierId}`} />{t.freightUnder} $
                      <Input key={`${b.supplierId}-below-${b.freightBelow}`} className="h-8 w-20 text-center" inputMode="decimal" aria-label={`${t.freightLabel} ${t.freightUnder}`} defaultValue={b.freightBelow ?? ""}
                        onBlur={e => saveMin(b, { freightBelow: num(e.target.value) })} data-testid={`input-freight-below-${b.supplierId}`} />{t.exGst}
                    </label>
                    <span>{t.acctLabel}</span>
                    <Input key={`${b.supplierId}-acct-${b.accountNo}`} className="h-8 w-32" aria-label={t.acctLabel} defaultValue={b.accountNo ?? ""}
                      onBlur={e => saveIdent(b.supplierId, e.target.value, b.accountNo)} data-testid={`input-account-no-${b.supplierId}`} />
                    <span>{t.waLabel}</span>
                    <Input key={`${b.supplierId}-wa-${b.whatsappLink}`} className="h-8 w-full" inputMode="url" aria-label={t.waLabel} placeholder={t.waHint} defaultValue={b.whatsappLink ?? ""}
                      onBlur={e => saveIdent(b.supplierId, e.target.value, b.whatsappLink, "whatsapp")} data-testid={`input-whatsapp-link-${b.supplierId}`} />
                    <span>{t.nameLabel}</span>
                    <label className="flex flex-wrap items-center gap-1.5">
                      <Input key={`name-${sheet?.orderName}`} className="h-8 w-44" aria-label={t.nameLabel} defaultValue={sheet?.orderName ?? ""}
                        onBlur={e => saveIdent(null, e.target.value, sheet?.orderName ?? null)} data-testid={`input-order-name-${b.supplierId}`} />
                      <span className="text-[11px] text-muted-foreground">{t.nameNote}</span>
                    </label>
                    <span>{t.how}</span>
                    <Select value={b.orderMethod ?? ""} onValueChange={v => saveHow(b, { method: v || null })}>
                      <SelectTrigger className="h-8 w-full text-xs" aria-label={t.how} data-testid={`select-order-method-${b.supplierId}`}><SelectValue placeholder={t.methods[""]} /></SelectTrigger>
                      <SelectContent>{["sms", "website", "email", "ordermentum"].map(m => <SelectItem key={m} value={m}>{t.methods[m]}</SelectItem>)}</SelectContent>
                    </Select>
                    {(b.orderMethod === "sms" || b.orderMethod === "website" || b.orderMethod === "email") && (<>
                      <span>{b.orderMethod === "sms" ? t.phone : b.orderMethod === "email" ? t.mail : t.site}</span>
                      <Input key={`${b.supplierId}-t-${b.orderTarget}`} className="h-8 w-full text-xs" aria-label={b.orderMethod === "sms" ? t.phone : b.orderMethod === "email" ? t.mail : t.site}
                        placeholder={b.orderMethod === "sms" ? "04xx xxx xxx" : b.orderMethod === "email" ? "orders@supplier.com.au" : "https://"} type={b.orderMethod === "sms" ? "tel" : b.orderMethod === "email" ? "email" : "url"}
                        defaultValue={b.orderTarget ?? ""} onBlur={e => saveHow(b, { target: e.target.value.trim() })} data-testid={`input-order-target-${b.supplierId}`} />
                    </>)}
                    {(b.orderMethod === "website" || b.orderMethod === "ordermentum") && (<>
                      <span>{t.login}</span>
                      <Input key={`${b.supplierId}-l-${b.orderLogin}`} className="h-8 w-full text-xs" aria-label={t.login} autoComplete="off"
                        defaultValue={b.orderLogin ?? ""} onBlur={e => saveHow(b, { login: e.target.value.trim() })} data-testid={`input-order-login-${b.supplierId}`} />
                      <span>{t.password}</span>
                      <Input key={`${b.supplierId}-p-${b.hasPassword}`} className="h-8 w-full text-xs" type="password" autoComplete="new-password" aria-label={t.password}
                        placeholder={b.hasPassword ? t.pwSaved : ""}
                        onBlur={e => { const v = e.target.value; if (v) { e.target.value = ""; saveHow(b, { password: v }); } }} data-testid={`input-order-password-${b.supplierId}`} />
                    </>)}
                    {(b.robot || b.robotTest) && isAdmin && (<>
                      <label className="col-span-full flex items-start gap-2 pt-1">
                        <input type="checkbox" className="mt-0.5" checked={b.autoPlace} data-testid={`checkbox-auto-place-${b.supplierId}`}
                          onChange={async e => { try { await apiRequest("PUT", `${key}/auto-place`, { supplierId: b.supplierId, on: e.target.checked }); refresh(); } catch (err) { fail(err); } }} />
                        <span>{t.autoPlace}<span className="block text-[11px] text-muted-foreground">{t.autoPlaceHelp}</span></span>
                      </label>
                      <label className="col-span-full flex items-start gap-2">
                        <input type="checkbox" className="mt-0.5" checked={b.robotStaff} data-testid={`checkbox-robot-staff-${b.supplierId}`}
                          onChange={async e => { try { await apiRequest("PUT", `${key}/robot-staff`, { supplierId: b.supplierId, on: e.target.checked }); refresh(); } catch (err) { fail(err); } }} />
                        <span>{t.robotStaff}<span className="block text-[11px] text-muted-foreground">{t.robotStaffHelp}</span></span>
                      </label>
                    </>)}
                  </div>
                )}
              </div>
              {mode === "usage" && (
                <div className="border-b bg-muted/30 px-3 py-2">
                  <p className="text-sm font-medium">{t.usageTitle}</p>
                  <p className="text-[11px] text-muted-foreground">{t.usageHelp}</p>
                </div>
              )}
              <div className="divide-y">
                {lines.map(({ it, q }) => (
                  <div key={it.productId} className={`flex items-center gap-x-3 gap-y-1.5 px-3 py-2 text-sm ${mode === "usage" ? "flex-wrap" : ""}`}>
                    <button type="button" className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted/40 text-muted-foreground"
                      aria-label={it.photoUrl ? it.name : `${t.addPhoto} ${it.name}`}
                      onClick={() => it.photoUrl ? setViewPhoto(it) : pickPhoto(it)} data-testid={`button-photo-${it.productId}`}>
                      {uploading === it.productId ? <Loader2 className="h-4 w-4 animate-spin" />
                        : it.photoUrl ? <img src={it.photoUrl} alt="" loading="lazy" className="h-full w-full object-cover" /> : <Camera className="h-4 w-4" />}
                    </button>
                    <div className={`min-w-0 flex-1 ${mode === "usage" ? "basis-48" : ""}`}>
                      <p className="leading-snug">{it.name}</p>
                      {it.officialName && <p className="text-[11px] leading-snug text-muted-foreground">{it.officialName}</p>}
                      {it.pickedOther && <p className="text-[11px] leading-snug text-amber-700 dark:text-amber-300" data-testid={`text-picked-other-${it.productId}`}>⚠ {pickNote(it, t.each, t.pickedOther)}</p>}
                      <p className="text-[11px] text-muted-foreground">
                        {itemUnit(it).toUpperCase()}{it.pack ? ` · ${formatPack(it.pack)}` : ""}{it.staffPer && it.staffPer !== 1 ? ` · ${it.staffPer} = 1 ${it.orderUnit ?? ""}` : ""}{it.note ? ` · ${it.note}` : ""}
                        {mode === "order" && it.price != null && ` · ${it.staffPer ? "≈" : ""}${money(it.price)}/${itemUnit(it)}`}
                        {mode === "order" && unitPriceLabel(it.price, it.pack, t.each) && <b className="font-medium text-foreground"> · {unitPriceLabel(it.price, it.pack, t.each)}</b>}
                      </p>
                    </div>
                    {mode === "order" && perms.canOrder && (
                      <div className="flex shrink-0 items-start gap-1.5">
                        <div className="flex flex-col items-center gap-0.5 text-[11px] text-muted-foreground">{t.suggestBtn}
                          <Button type="button" variant="outline" size="icon" className="h-10 w-10" aria-label={`${t.suggestBtn} ${it.name}`}
                            onClick={() => setAsk({ it, b, stock: it.stock == null ? "" : String(it.stock) })} data-testid={`button-suggest-${it.productId}`}><Calculator className="h-4 w-4" /></Button>
                        </div>
                        <label className="flex flex-col items-center gap-0.5 text-[11px] font-medium text-foreground">{isSuggested(it, b.coverWeeks) ? t.suggest : t.qty}
                          <Input className="h-10 w-14 px-1 text-center text-base font-semibold" inputMode="decimal" value={q}
                            onChange={e => saveBasket(it.productId, e.target.value)} data-testid={`input-order-qty-${it.productId}`} />
                          <span className="h-4 whitespace-nowrap font-normal text-muted-foreground" data-testid={`text-order-hint-${it.productId}`}>{Number(q) > 0 ? (it.price != null ? money(it.price * effQty(it, q)) : "") : it.prevQty ? t.lastQty(it.prevQty) : ""}</span>
                          {it.staffPer ? <span className="whitespace-nowrap font-normal text-muted-foreground">{toSupplier(it, q)}</span> : null}
                        </label>
                        {/* the unit staff order in: the invoice unit, or their own (e.g. Fillet) */}
                        <span className="min-w-7 pt-7 text-xs text-muted-foreground">{itemUnit(it)}</span>
                      </div>
                    )}
                    {mode === "order" && !perms.canOrder && (
                      <div className="flex items-center gap-1.5">
                        <Button type="button" size="icon" variant="outline" className="h-10 w-10" aria-label="minus"
                          onClick={() => bump(it, -1)}><Minus className="h-4 w-4" /></Button>
                        <Input className="h-10 w-16 text-center text-base" inputMode="decimal" value={counts[it.productId] ?? (it.stock == null ? "" : String(it.stock))}
                          onChange={e => setCounts(c => ({ ...c, [it.productId]: e.target.value }))}
                          onBlur={e => { if (counts[it.productId] !== undefined) saveStock(it, num(e.target.value)); }} data-testid={`input-stock-${it.productId}`} />
                        <Button type="button" size="icon" variant="outline" className="h-10 w-10" aria-label="plus"
                          onClick={() => bump(it, 1)}><Plus className="h-4 w-4" /></Button>
                      </div>
                    )}
                    {mode === "usage" && (
                      <div className="flex items-center gap-2">
                        <UsageInput label={t.termWk} value={it.termWeekly} hint={it.hintTerm} active={!holiday} onSave={v => saveUsage(it, v, it.holidayWeekly)} testId={`input-term-${it.productId}`} />
                        <UsageInput label={t.holWk} value={it.holidayWeekly} hint={it.hintHoliday} active={holiday} onSave={v => saveUsage(it, it.termWeekly, v)} testId={`input-holiday-${it.productId}`} />
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {mode === "order" && perms.canOrder && (() => {
                const priced = lines.filter(l => Number(l.q) > 0);
                const total = priced.reduce((a, l) => a + (l.it.price ?? 0) * effQty(l.it, l.q), 0);
                const missing = priced.filter(l => l.it.price == null).length;
                const mo = minOf(b, lines);
                return (
                  <div className="sticky bottom-0 flex flex-wrap items-baseline justify-between gap-x-2 border-t bg-background/95 px-3 py-2 text-sm backdrop-blur" data-testid="text-order-total">
                    {b.nextOnly && <Arrives b={b} t={t} className="w-full sm:max-w-sm" />}
                    {standingSwitch(b, "desk", "w-full")}
                    {skipBlock(b, "w-full sm:max-w-md")}
                    <span className="text-muted-foreground">{t.estTotal}{missing > 0 && <span className="text-[11px]"> · {t.noPrice(missing)}</span>}</span>
                    <span className="text-base font-semibold">{mo.state === "none" ? money(total) : <>{money(mo.incl)} <span className="text-[11px] font-normal text-muted-foreground">{t.inclGst}</span></>}</span>
                    <MinOrderNote t={t} b={b} mo={mo} />
                  </div>
                );
              })()}
              {idle.length > 0 && (<>
                <div className="border-y bg-muted/30 px-3 py-2">
                  <p className="text-sm font-medium text-muted-foreground">{t.idleTitle(idle.length)}</p>
                  <p className="text-[11px] text-muted-foreground">{t.idleHelp}</p>
                </div>
                <div className="divide-y">
                  {idle.map(it => (
                    <div key={it.productId} className="flex items-center gap-3 px-3 py-1.5 text-sm text-muted-foreground">
                      <div className="min-w-0 flex-1">
                        <p className="leading-snug">{it.name}</p>
                        {it.pickedOther && <p className="text-[11px] leading-snug text-amber-700 dark:text-amber-300" data-testid={`text-picked-other-${it.productId}`}>⚠ {pickNote(it, t.each, t.pickedOther)}</p>}
                        <p className="text-[11px]">{it.lastOrdered ? t.lastOrder(fmtDay(it.lastOrdered)) : t.noOrderYet}</p>
                      </div>
                      <Button type="button" size="icon" variant="outline" className="h-9 w-9 shrink-0" aria-label={t.bringUp} title={t.bringUp}
                        onClick={() => pin(it)} data-testid={`button-pin-${it.productId}`}><Plus className="h-4 w-4" /></Button>
                    </div>
                  ))}
                </div>
              </>)}
            </div>
          );
  };
  const dialogs = (<>
      <input ref={photoInput} type="file" accept="image/*" className="hidden" data-testid="input-photo-file"
        onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) uploadPhoto(f); }} />
      {viewPhoto && (
        <Dialog open onOpenChange={o => { if (!o) setViewPhoto(null); }}>
          <DialogContent className="max-w-md">
            <DialogHeader><DialogTitle>{viewPhoto.name}</DialogTitle></DialogHeader>
            <img src={viewPhoto.photoUrl ?? ""} alt={viewPhoto.name} className="max-h-[60vh] w-full rounded-md object-contain" />
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setViewPhoto(null)}>{t.close}</Button>
              <Button onClick={() => pickPhoto(viewPhoto)} disabled={uploading != null} data-testid="button-photo-replace">
                {uploading ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Camera className="mr-1 h-4 w-4" />}{t.replacePhoto}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {ask && (() => {
        const u = itemUnit(ask.it);
        const weekly = weeklyOf(ask.it);
        const v = num(ask.stock);
        const sug = v != null && v >= 0 ? suggestQty(weekly, ask.b.coverWeeks, v) : null;
        return (
          <Dialog open onOpenChange={o => { if (!o) setAsk(null); }}>
            <DialogContent className="max-w-sm">
              <DialogHeader><DialogTitle>{ask.it.name}</DialogTitle></DialogHeader>
              <label className="flex flex-col gap-1.5 text-sm">{t.askStock(u)}
                <div className="flex items-center gap-2">
                  <Input autoFocus className="h-11 w-24 text-center text-lg" inputMode="decimal" value={ask.stock}
                    onChange={e => setAsk(a => a && { ...a, stock: e.target.value })}
                    onKeyDown={e => { if (e.key === "Enter") applyAsk(); }} data-testid="input-ask-stock" />
                  <span className="text-muted-foreground">{u}</span>
                </div>
              </label>
              <p className="text-xs text-muted-foreground">{weekly != null ? t.askUse(weekly, u, Math.round(ask.b.coverWeeks * 7)) : t.noUsage}</p>
              {sug != null && <p className="text-base font-semibold" data-testid="text-ask-result">{t.askResult(sug, u)}</p>}
              <DialogFooter className="gap-2">
                <Button variant="outline" onClick={() => setAsk(null)}>{t.cancel}</Button>
                <Button onClick={applyAsk} disabled={v == null || !(v >= 0)} data-testid="button-ask-apply">{sug != null ? t.useIt(sug) : t.saveStockOnly}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        );
      })()}
      {waitId && sheet && (() => {
        const sup = sheet.suppliers.find(b => b.supplierId === waitOrder?.supplierId);
        return <OrderWait order={waitOrder} nextOnly={!!sup?.nextOnly} priceOf={id => sup?.items.find(i => i.productId === id)?.price} nameOf={id => sup?.items.find(i => i.productId === id)?.name} storeName={sheet.orderName || stores.find(x => x.id === storeId)?.name || ""} supplierName={sup?.shortName || sup?.supplierName || waitOrder?.supplierName || ""}
          online={!!sheet.robotSeenAt && Date.now() - Date.parse(sheet.robotSeenAt) < 5 * 60_000} isAdmin={isAdmin} busy={waitBusy}
          onDone={() => setWait(null)} onLeave={() => setWait(null)} onRetry={d => waitAct("retry", d)} onCancel={() => waitAct("cancel")} />;
      })()}
      {draft && sheet && (
        <OrderDialog isAdmin={isAdmin} storeId={storeId} block={{ ...draft.block, robot: draft.block.robot || (isAdmin && draft.block.robotTest) }} lang={lang} initial={draft.qty} deliverOn={dayOf(draft.block)} mates={sheet.suppliers.flatMap(b => b.items.filter(i => i.groupName).map(i => ({ ...i, supplier: b.supplierName })))} robotOnline={!!sheet.robotSeenAt && Date.now() - Date.parse(sheet.robotSeenAt) < 5 * 60_000}
          onClose={(sent, waitFor) => { setDraft(null); if (waitFor) setWait(waitFor); if (sent) { queryClient.invalidateQueries({ queryKey: [key] }); /* the basket emptied on the server */ setSupplierPick(null); /* the order is done: back to the supplier list, where its card shows the status */ setOrderQty(o => { const n = { ...o }; draft.block.items.forEach(i => delete n[i.productId]); return n; }); setStockTouched(s => { const n = new Set(s); draft.block.items.forEach(i => n.delete(i.productId)); return n; }); } }} />
      )}
  </>);

  if (mobile) {
    // ordered (or delivered) six days a week or more = an every-day supplier: always on top, no "Order today" badge
    const everyDay = everyDaySupplier;
    const dueToday = (b: SupplierBlock) => !everyDay(b) && b.placeDays.includes(today);
    // today's order has gone: the card stays where it was (no jumping about), below the ones still to send, with a quiet green tag
    const doneLast = (list: SupplierBlock[]) => [...list.filter(b => !b.orderedToday), ...list.filter(b => b.orderedToday)];
    const groups: Array<[string, SupplierBlock[]]> = [[m.everyDay, blocks.filter(everyDay)], [t.orderToday, doneLast(blocks.filter(dueToday))], [m.others, blocks.filter(b => !everyDay(b) && !dueToday(b))]];
    const season = sheet ? (holiday ? t.holiday : t.term) : "";
    const need = storeId && perms.canOrder && sheet ? <NeedsAction storeId={storeId} lang={lang} robotSeenAt={sheet.robotSeenAt} isAdmin={isAdmin} /> : null;
    const round = "flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#f2f2f2] text-[#222222] transition-transform active:scale-95 motion-reduce:transition-none";
    const contact = picked ? contactHref({ whatsapp: picked.whatsappLink, phone: picked.orderMethod === "sms" ? picked.orderTarget : null, email: picked.orderEmail }) : null;
    const ContactIcon = contact?.startsWith("tel:") ? Phone : contact?.startsWith("mailto:") ? Mail : SiWhatsapp;
    const orderSheet = (b: SupplierBlock) => {
      const ld = laterOf(b), held = ld ? (b.laterDays ?? []).find(l => l.day === ld) : null; // ld: this sheet shows the basket of that later delivery day
      const sendOn = ld ? held?.sendOn ?? sendDayFor(ld, { nextOnly: !!b.nextOnly, placeDays: b.placeDays }) : "";
      const lines = b.items.filter(it => isActive(it, b)).map(it => ({ it, bk: ld ? it.later?.[ld] ?? null : it.basket, q: ld ? orderQty[`${it.productId}@${ld}`] ?? (it.later?.[ld] ? String(it.later[ld].qty) : "") : qtyOf(it, b.coverWeeks) }));
      const idle = b.items.filter(it => !isActive(it, b));
      const priced = lines.filter(l => Number(l.q) > 0);
      const total = priced.reduce((a, l) => a + (l.it.price ?? 0) * effQty(l.it, l.q), 0);
      const missing = priced.filter(l => l.it.price == null).length;
      const mo = minOf(b, lines);
      const choices = laterChoices(b);
      const band = !ld && b.waits && priced.length > 0 ? heldBand(priced.length, b.waits.day ? dayLabel(b.waits.day) : null, b.waits.kind === "fold", autoOf(b) ? clockLabel(autoOf(b)!) : null, b.waits.kind === "second" && b.waits.unclear === false, !!b.minOrder) : null;
      return (<>
        {/* an order for this delivery exists: these items go only when a person chooses — said here, and the way to choose */}
        {band && <div className="mx-4 mt-3 rounded-2xl border border-[#F3D9A8] bg-[#FFF6EA] px-4 py-3.5" role="status" data-testid="block-not-sent">
          <p className="flex items-center gap-2 text-[16px] font-semibold text-[#222222]"><CircleAlert className="h-5 w-5 shrink-0 text-[#B45309]" />{band.title}</p>
          <p className="mt-1.5 text-[14px] leading-snug text-[#6a6a6a]">{band.text}</p>
          {canSend ? <button type="button" className="mt-3 h-12 w-full rounded-full bg-[#222222] text-[16px] font-semibold text-white active:bg-black" onClick={() => openDraft(b)} data-testid="button-choose-what">Choose what to do</button>
            : <p className="mt-1.5 text-[13px] text-[#6a6a6a]">{t.whoSends(sheet?.senders ?? [])}</p>}
        </div>}
        {/* send ahead. Two colours, one rule: red = the order sent today, blue (LATER) = an order for later. Folded to one line while no later basket exists */}
        {choices.length > 0 && (() => {
          const cur = curDay(b), curN = b.items.filter(i => i.basket).length, days = Array.from(new Set([...(b.laterDays ?? []).map(l => l.day), ...(ld ? [ld] : [])])).sort();
          const dates = (list: string[]) => <div className="flex gap-1.5 overflow-x-auto pb-3">
            {list.map(d => <button key={d} type="button" onClick={() => { setLaterOpen(false); pickLater(b, d); }} data-testid={`chip-basket-day-${d}`}
              className="h-11 shrink-0 whitespace-nowrap rounded-full border border-[#dddddd] bg-white px-4 text-[14px] font-semibold text-[#222222]">{dayLabel(d)}</button>)}
          </div>;
          const chip = (d: string, on: boolean, top: string, sub: string) => <button key={d || "now"} type="button" aria-pressed={on} onClick={() => { setLaterOpen(false); pickLater(b, d); }} data-testid={`chip-basket-day-${d || "next"}`}
            className={`flex h-14 shrink-0 flex-col justify-center rounded-2xl px-3.5 text-left ${on ? (d ? "text-white" : "bg-[#222222] text-white") : "border border-[#dddddd] bg-white text-[#222222]"}`} style={on && d ? { background: LATER } : undefined}>
            <span className="whitespace-nowrap text-[14px] font-semibold leading-tight">{top}</span><span className={`whitespace-nowrap text-[12px] leading-tight ${on ? "text-white/85" : "text-[#6a6a6a]"}`}>{sub}</span></button>;
          return (
          <div className="border-b border-black/[0.06] px-4" data-testid="block-basket-day">
            {!days.length ? <>
              <button type="button" className="flex min-h-[44px] w-full items-center justify-between gap-3 text-[14px]" aria-expanded={laterOpen} onClick={() => setLaterOpen(o => !o)} data-testid="button-basket-day">
                <span className="flex items-center gap-1.5 font-semibold" data-testid="text-basket-day"><CalendarDays className="h-4 w-4 text-[#6a6a6a]" />{b.nextOnly && <span className="font-normal text-[#6a6a6a]">{t.arrives}</span>}<span className={b.nextOnly ? "text-[16px] font-bold" : ""} data-testid={b.nextOnly ? "text-arrives" : undefined}>{cur ? dayLabel(cur) : t.nextDelivery}</span></span>
                <span className="flex items-center gap-1 text-[13px] text-[#6a6a6a]">{t.otherDay}<ChevronDown className={`h-4 w-4 transition-transform motion-reduce:transition-none ${laterOpen ? "rotate-180" : ""}`} /></span>
              </button>
              {laterOpen && dates(choices)}
            </> : <>
              <div className="flex gap-1.5 overflow-x-auto py-2.5">
                {chip("", !ld, cur ? dayLabel(cur) : t.nextDelivery, `${t.thisDelivery} · ${curN}`)}
                {days.map(d => chip(d, d === ld, dayLabel(d), `${t.later} · ${(b.laterDays ?? []).find(l => l.day === d)?.items ?? 0}`))}
                {choices.some(d => !days.includes(d)) && <button type="button" aria-label={t.addDay} aria-expanded={laterOpen} onClick={() => setLaterOpen(o => !o)} data-testid="button-basket-day"
                  className="flex h-14 w-12 shrink-0 items-center justify-center rounded-2xl border border-dashed border-[#c8c8c8] text-[#222222]"><Plus className="h-4 w-4" /></button>}
              </div>
              {laterOpen && dates(choices.filter(d => !days.includes(d)))}
            </>}
            {/* next delivery only: the top date IS when it arrives, so the cut-off sits right under it (no second "Arrives" line at the bottom) */}
            {!ld && !laterOpen && b.nextOnly && b.cutoff && cur && <p className="-mt-1 pb-2.5 text-[12px] text-[#6a6a6a]" data-testid="text-order-by">{t.orderBy(clockLabel(b.cutoff), dayLabel(cur).split(" ")[0])}</p>}
            {ld && <div className="mb-3 flex gap-2.5 rounded-2xl px-3.5 py-3 text-[13px] leading-snug" style={{ background: LATER_BG, color: LATER }} data-testid="block-later-note">
              <CalendarClock className="mt-0.5 h-4 w-4 shrink-0" />
              <p><b className="block text-[14px] font-semibold">{t.laterTitle(dayLabel(ld))}</b>{autoOf(b) ? t.laterAuto(dayLabel(sendOn), clockLabel(autoOf(b)!)) : t.laterKeeps(dayLabel(sendOn))}</p>
            </div>}
          </div>);
        })()}
        {!ld && <div className="border-b border-black/[0.06] px-4">{standingSwitch(b, "sheet")}{skipBlock(b)}</div>}
        <div className="divide-y divide-black/[0.06]">
          {lines.map(({ it, q, bk }) => {
            const on = Number(q) > 0;
            const far = canSend && on && !(bk?.standing && orderQty[ld ? `${it.productId}@${ld}` : it.productId] === undefined) && muchMore(Number(q), it.prevQty); // an untouched standing amount is never unusual // far above the last order: the person who sends should look twice
            return (
              <div key={it.productId} className={`flex items-center gap-3 px-4 py-3 transition-colors duration-200 motion-reduce:transition-none ${far ? "bg-amber-50" : on ? (ld ? "bg-[#eaf1fb]" : "bg-[#ef4444]/[0.07]") : ""}`} data-testid={`row-order-${it.productId}`}>
                <button type="button" className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#f2f2f2] text-[#6a6a6a]"
                  aria-label={it.photoUrl ? it.name : `${t.addPhoto} ${it.name}`}
                  onClick={() => it.photoUrl ? setViewPhoto(it) : pickPhoto(it)} data-testid={`button-photo-${it.productId}`}>
                  {uploading === it.productId ? <Loader2 className="h-4 w-4 animate-spin" />
                    : it.photoUrl ? <img src={it.photoUrl} alt="" loading="lazy" className="h-full w-full object-cover" /> : <Camera className="h-4 w-4" />}
                </button>
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-semibold leading-snug">{it.name}</p>
                  {it.pickedOther && <p className="text-[12px] leading-snug text-amber-700" data-testid={`text-picked-other-${it.productId}`}>⚠ {pickNote(it, t.each, t.pickedOther)}</p>}
                  <p className="flex flex-wrap items-center gap-x-1.5 text-[12px] text-[#6a6a6a]">
                    <span>{it.price != null ? `${it.staffPer ? "≈" : ""}${money(it.price)}/${itemUnit(it)}` : itemUnit(it)}</span>
                    {on ? (it.price != null && <b className="font-semibold text-[#222222]" data-testid={`text-order-hint-${it.productId}`}>= {money(it.price * effQty(it, q))}</b>)
                      : it.prevQty ? <span data-testid={`text-order-hint-${it.productId}`}>· {t.lastQty(it.prevQty)}</span> : null}
                    {/* Suggest sits in the small print, out of the way of the stepper */}
                    {!ld && <button type="button" className="-my-1.5 inline-flex items-center gap-1 py-1.5 pl-1 pr-2 text-[12px] font-medium text-[#6a6a6a] underline decoration-black/20 underline-offset-2"
                      onClick={() => setAsk({ it, b, stock: it.stock == null ? "" : String(it.stock) })} data-testid={`button-suggest-${it.productId}`}><Calculator className="h-3.5 w-3.5" />{t.suggestBtn}</button>}{/* Suggest counts today's stock: not for a later day */}
                  </p>
                  {it.staffPer && it.staffPer !== 1 && on ? <p className="text-[12px] text-[#6a6a6a]">{toSupplier(it, q)}</p> : null}
                  {it.note ? <p className="text-[12px] text-[#6a6a6a]" data-testid={`text-item-note-${it.productId}`}>{it.note}</p> : null}
                  {on && (bk || far) ? <p className={`text-[12px] ${far ? "font-medium text-amber-700" : "text-[#6a6a6a]"}`} data-testid={`text-basket-by-${it.productId}`}>{[bk && basketBy(bk, it), far && t.lastWas(it.prevQty!)].filter(Boolean).join(" · ")}</p> : null}
                </div>
                <Stepper value={q} name={it.name} id={it.productId} onType={v => saveBasket(it.productId, v, ld)} later={!!ld} />
              </div>
            );
          })}
        </div>
        {/* extras below the order: a clear gap and a hairline, then quiet folded rows — nothing here may out-shout the item rows (owner, 2026-12-06) */}
        <div className="mt-8 divide-y divide-black/[0.06] border-t border-black/[0.08] empty:hidden">
        <LastOrderCard storeId={storeId} lang={lang} isAdmin={isAdmin} b={b} fmtDay={fmtDay}
          onSameAgain={q => Object.entries(q).forEach(([id, v]) => saveBasket(id, v, ld))} />
        {idle.length > 0 && (<div>
          {/* folded by default. Nothing in here can carry an amount: an item with one (typed, Suggest, Same again) is on the list above */}
          <button type="button" className="flex min-h-[48px] w-full items-center justify-between gap-2 px-4 text-left text-[13px] font-semibold text-[#6a6a6a]" aria-expanded={idleOpen} onClick={() => setIdleOpen(!idleOpen)} data-testid="button-idle-toggle">
            {m.idle(idle.length)}<ChevronDown className={`h-5 w-5 shrink-0 text-[#b0b0b0] transition-transform duration-200 motion-reduce:transition-none ${idleOpen ? "rotate-180" : ""}`} />
          </button>
          {idleOpen && <div className="divide-y divide-black/[0.06] pb-4">
            {idle.map(it => (
              <div key={it.productId} className="flex items-center gap-3 px-4 py-2 text-[#6a6a6a]">
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] leading-snug">{it.name}</p>
                  {it.pickedOther && <p className="text-[12px] leading-snug text-amber-700" data-testid={`text-picked-other-${it.productId}`}>⚠ {pickNote(it, t.each, t.pickedOther)}</p>}
                  <p className="text-[12px]">{it.lastOrdered ? t.lastOrder(fmtDay(it.lastOrdered)) : t.noOrderYet}</p>
                </div>
                <button type="button" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#dddddd] bg-white text-[#222222]" aria-label={t.bringUp} title={t.bringUp}
                  onClick={() => pin(it)} data-testid={`button-pin-${it.productId}`}><Plus className="h-4 w-4" /></button>
              </div>
            ))}
          </div>}
        </div>)}
        </div>
        <div className="sticky bottom-0 z-20 mt-auto border-t border-black/[0.08] bg-white px-4 pb-2.5 pt-2.5" /* the bottom navigation is under it and owns the home-indicator room */ data-testid="text-order-total">
          {ld ? <p className="pb-2 text-right text-[12px] font-medium text-[#6a6a6a]" data-testid="text-later-saved">{t.savedAsYouGo}</p> : <>
          {!band && sendsNote(b, priced.length > 0)}
          {/* adding alone already saved it; sending is the separate act (said only where nothing else says when it goes) */}
          {canSend && priced.length > 0 && !autoOf(b) && !b.heldDay && <p className="pb-2 text-right text-[12px] font-medium text-[#6a6a6a]" data-testid="text-send-when-right">{t.forDay((d => d && dayLabel(d))(curDay(b)))}</p>}
          </>}
          <MinOrderNote t={t} b={b} mo={mo} />
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[12px] text-[#6a6a6a]">{m.items(priced.length)}{missing > 0 ? ` · ${t.noPrice(missing)}` : ""}</p>
              <p className="text-[20px] font-bold leading-tight tabular-nums">{mo.state === "none" ? money(total) : <>{money(mo.incl)} <span className="text-[11px] font-normal text-[#6a6a6a]">{t.inclGst}</span></>}</p>
            </div>
            {ld ? /* the button never disappears: a later order is not sent from here, Done closes it and says what happens next */
            <button type="button" data-testid="button-later-done" className="flex h-12 shrink-0 items-center gap-2 rounded-xl px-8 text-[16px] font-semibold text-white" style={{ background: LATER }}
              onClick={() => {
                if (priced.length) toast({ title: t.savedFor(dayLabel(ld)), description: autoOf(b) ? t.crewSendsOn(dayLabel(sendOn), clockLabel(autoOf(b)!)) : canSend && (isAdmin || sheet?.senders) ? t.youGetText(dayLabel(sendOn)) : t.theySend(sheet?.senders ?? [], dayLabel(sendOn)) });
                setLaterPick(p => ({ ...p, [b.supplierId]: "" })); setSupplierPick(null);
              }}><Check className="h-4 w-4" />{t.done}</button> :
            !canSend ? <div className="min-w-0 text-right" data-testid="text-basket-saved"><p className="text-[15px] font-semibold">{t.inBasket}</p><p className="text-[12px] text-[#6a6a6a]">{t.whoSends(sheet?.senders ?? [])}</p></div> :
            <button type="button" disabled={!priced.length} onClick={() => openDraft(b)} data-testid={`button-order-${b.supplierId}`}
              className={`flex h-12 shrink-0 items-center gap-2 rounded-xl px-6 text-[16px] font-semibold transition-colors duration-300 motion-reduce:transition-none ${priced.length ? "bg-[#ef4444] text-white active:bg-[#dc2626]" : "bg-[#e9e9e9] text-[#a0a0a0]"}`}>
              <Send className="h-4 w-4" />{t.makeOrder}
            </button>}
          </div>
        </div>
      </>);
    };
    // Settings on the phone: the same fields and saves as the owner's page, grouped into cards. Each field saves on its own.
    const settingsSheet = (b: SupplierBlock) => {
      const card = "rounded-[20px] bg-white px-4", line = "border-t border-black/[0.06]";
      const title = "pl-1 text-[13px] font-semibold text-[#6a6a6a]";
      const row = "flex min-h-[56px] items-center justify-between gap-3 py-2 text-[15px] font-medium";
      const stack = "flex flex-col gap-1.5 py-3 text-[15px] font-medium";
      const box = "h-11 rounded-xl text-[16px]";
      const sub = "text-[12px] font-normal text-[#6a6a6a]";
      const chips = (kind: "delivery" | "order") => (
        <div className="grid grid-cols-7 gap-1.5">
          {[1, 2, 3, 4, 5, 6, 0].map(d => {
            const on = (kind === "order" ? b.placeDays : b.orderDays).includes(d);
            return <button key={d} type="button" aria-pressed={on} onClick={() => toggleOrderDay(b, d, kind)} data-testid={`button-${kind}-day-${b.supplierId}-${d}`}
              className={`h-11 rounded-full text-[14px] font-semibold transition-colors motion-reduce:transition-none ${on ? "bg-[#222222] text-white" : "bg-[#f2f2f2] text-[#6a6a6a]"}`}>{t.dows[d]}</button>;
          })}
        </div>
      );
      const target = b.orderMethod === "sms" ? t.phone : b.orderMethod === "email" ? t.mail : t.site;
      const flip = (path: string) => async (on: boolean) => { try { await apiRequest("PUT", `${key}/${path}`, { supplierId: b.supplierId, on }); refresh(); } catch (err) { fail(err); } };
      const usage = b.items.filter(it => isActive(it, b));
      return (
        <div className="flex flex-col gap-5 px-4 pb-10 pt-4" data-testid="sheet-settings">
          <section className="flex flex-col gap-2">
            <p className={title}>{m.showTitle}</p>
            <div className={card} style={{ boxShadow: CARD_SHADOW }}>
              <label className={row}>{m.shortLabel}
                <Input key={`${b.supplierId}-short-${b.shortName}`} className={`${box} w-44 font-normal`} maxLength={40} placeholder={b.supplierName} defaultValue={b.shortName ?? ""}
                  onBlur={e => saveIdent(b.supplierId, e.target.value, b.shortName, "short")} data-testid={`input-short-name-${b.supplierId}`} />
              </label>
              <label className={`${row} ${line}`}>{m.aboutLabel}
                <Input key={`${b.supplierId}-about-${b.about}`} className={`${box} w-44 font-normal`} maxLength={40} placeholder={m.aboutHint} defaultValue={b.about ?? ""}
                  onBlur={e => saveIdent(b.supplierId, e.target.value, b.about, "about")} data-testid={`input-about-${b.supplierId}`} />
              </label>
              <p className={`${line} py-2.5 ${sub}`}>{m.showNote}</p>
            </div>
          </section>
          <section className="flex flex-col gap-2">
            <p className={title}>{m.daysTitle}</p>
            <div className={card} style={{ boxShadow: CARD_SHADOW }}>
              <div className={stack}>{t.placeDays}{chips("order")}</div>
              <div className={`${stack} ${line}`}>{t.orderDays}{chips("delivery")}</div>
              {isAdmin && (<>
                <label className={`flex min-h-[56px] items-start justify-between gap-3 py-3 ${line}`}>
                  <span className="text-[15px] font-medium">{t.nextOnly}<span className={`mt-0.5 block ${sub}`}>{t.nextOnlyHelp}</span></span>
                  <Switch className="mt-1 shrink-0" checked={!!b.nextOnly} onCheckedChange={on => saveRule(b, on, null)} data-testid={`switch-next-only-${b.supplierId}`} />
                </label>
                {b.nextOnly && (
                  <label className={`${row} ${line}`}>{t.cutoffLbl}
                    <Input key={`${b.supplierId}-cut-${b.cutoff}`} type="time" className={`${box} w-32 font-normal`} defaultValue={b.cutoff ?? ""} onBlur={e => { if (e.target.value && e.target.value !== b.cutoff) saveRule(b, true, e.target.value); }} data-testid={`input-cutoff-${b.supplierId}`} />
                  </label>
                )}
              </>)}
              <label className={`${row} ${line}`}><span>{t.cover[0]}{b.coverAuto && <span className={`block ${sub}`}>{t.coverAutoNote}</span>}</span>
                <span className="flex items-center gap-2 font-normal"><Input key={`${b.supplierId}-${b.gapDays}`} className={`${box} w-16 text-center`} inputMode="numeric" defaultValue={String(b.gapDays)}
                  onBlur={e => saveCover(b, num(e.target.value))} data-testid={`input-cover-${b.supplierId}`} />{t.cover[1]}</span>
              </label>
            </div>
          </section>
          <section className="flex flex-col gap-2">
            <p className={title}>{m.moneyTitle}</p>
            <div className={card} style={{ boxShadow: CARD_SHADOW }}>
              <label className={row}>{t.minLabel}
                <span className="flex items-center gap-1.5 font-normal">$<Input key={`${b.supplierId}-min-${b.minOrder}`} className={`${box} w-24 text-center`} inputMode="decimal" defaultValue={b.minOrder ?? ""}
                  onBlur={e => saveMin(b, { minOrder: num(e.target.value) })} data-testid={`input-min-order-${b.supplierId}`} /><span className={sub}>{t.exGst}</span></span>
              </label>
              <label className={`${row} ${line}`}>{t.freightLabel}
                <span className="flex items-center gap-1.5 font-normal">$<Input key={`${b.supplierId}-fee-${b.freightFee}`} className={`${box} w-24 text-center`} inputMode="decimal" defaultValue={b.freightFee ?? ""}
                  onBlur={e => saveMin(b, { freightFee: num(e.target.value) })} data-testid={`input-freight-fee-${b.supplierId}`} /><span className={`${sub} invisible`}>{t.exGst}</span></span>
              </label>
              <label className={`${row} ${line}`}><span className="font-normal text-[#6a6a6a]">{t.freightUnder}</span>
                <span className="flex items-center gap-1.5 font-normal">$<Input key={`${b.supplierId}-below-${b.freightBelow}`} className={`${box} w-24 text-center`} inputMode="decimal" aria-label={`${t.freightLabel} ${t.freightUnder}`} defaultValue={b.freightBelow ?? ""}
                  onBlur={e => saveMin(b, { freightBelow: num(e.target.value) })} data-testid={`input-freight-below-${b.supplierId}`} /><span className={sub}>{t.exGst}</span></span>
              </label>
            </div>
          </section>
          <section className="flex flex-col gap-2">
            <p className={title}>{m.howTitle}</p>
            <div className={card} style={{ boxShadow: CARD_SHADOW }}>
              <div className={row}>{t.how}
                <Select value={b.orderMethod ?? ""} onValueChange={v => saveHow(b, { method: v || null })}>
                  <SelectTrigger className={`${box} w-44 font-normal`} aria-label={t.how} data-testid={`select-order-method-${b.supplierId}`}><SelectValue placeholder={t.methods[""]} /></SelectTrigger>
                  <SelectContent>{["sms", "website", "email", "ordermentum"].map(x => <SelectItem key={x} value={x}>{t.methods[x]}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              {(b.orderMethod === "sms" || b.orderMethod === "website" || b.orderMethod === "email") && (
                <label className={`${stack} ${line}`}>{target}
                  <Input key={`${b.supplierId}-t-${b.orderTarget}`} className={`${box} w-full font-normal`}
                    placeholder={b.orderMethod === "sms" ? "04xx xxx xxx" : b.orderMethod === "email" ? "orders@supplier.com.au" : "https://"} type={b.orderMethod === "sms" ? "tel" : b.orderMethod === "email" ? "email" : "url"}
                    defaultValue={b.orderTarget ?? ""} onBlur={e => saveHow(b, { target: e.target.value.trim() })} data-testid={`input-order-target-${b.supplierId}`} />
                </label>
              )}
              {(b.orderMethod === "website" || b.orderMethod === "ordermentum") && (<>
                <label className={`${stack} ${line}`}>{t.login}
                  <Input key={`${b.supplierId}-l-${b.orderLogin}`} className={`${box} w-full font-normal`} autoComplete="off"
                    defaultValue={b.orderLogin ?? ""} onBlur={e => saveHow(b, { login: e.target.value.trim() })} data-testid={`input-order-login-${b.supplierId}`} />
                </label>
                <label className={`${stack} ${line}`}>{t.password}
                  <Input key={`${b.supplierId}-p-${b.hasPassword}`} className={`${box} w-full font-normal`} type="password" autoComplete="new-password" placeholder={b.hasPassword ? t.pwSaved : ""}
                    onBlur={e => { const v = e.target.value; if (v) { e.target.value = ""; saveHow(b, { password: v }); } }} data-testid={`input-order-password-${b.supplierId}`} />
                </label>
              </>)}
              <label className={`${row} ${line}`}>{t.acctLabel}
                <Input key={`${b.supplierId}-acct-${b.accountNo}`} className={`${box} w-36 font-normal`} defaultValue={b.accountNo ?? ""}
                  onBlur={e => saveIdent(b.supplierId, e.target.value, b.accountNo)} data-testid={`input-account-no-${b.supplierId}`} />
              </label>
              <label className={`${stack} ${line}`}>{t.waLabel}
                <Input key={`${b.supplierId}-wa-${b.whatsappLink}`} className={`${box} w-full font-normal`} inputMode="url" placeholder={t.waHint} defaultValue={b.whatsappLink ?? ""}
                  onBlur={e => saveIdent(b.supplierId, e.target.value, b.whatsappLink, "whatsapp")} data-testid={`input-whatsapp-link-${b.supplierId}`} />
              </label>
              <label className={`${stack} ${line}`}><span>{t.nameLabel} <span className={sub}>· {t.nameNote}</span></span>
                <Input key={`name-${sheet?.orderName}`} className={`${box} w-full font-normal`} defaultValue={sheet?.orderName ?? ""}
                  onBlur={e => saveIdent(null, e.target.value, sheet?.orderName ?? null)} data-testid={`input-order-name-${b.supplierId}`} />
              </label>
            </div>
          </section>
          {isAdmin && senders && senders.length > 0 && (
            <section className="flex flex-col gap-2" data-testid="section-senders">
              <p className={title}>{t.sendersTitle}</p>
              <div className={card} style={{ boxShadow: CARD_SHADOW }}>
                {senders.map((p, i) => (
                  <label key={p.id} className={`${row} ${i ? line : ""}`}>
                    <span>{p.name}<span className={`block ${sub}`}>{p.role === "ADMIN" ? t.roleOwner : p.role === "MANAGER" ? t.roleManager : t.roleStaff}{p.hasPhone === false && p.on ? <span className="text-amber-700" data-testid={`text-no-phone-${p.id}`}> · {t.noPhone}</span> : null}{/* who still relies on texts: a phone of theirs has notifications on, or not */}{p.pushOn !== undefined && (p.pushOn || p.hasPhone !== false) ? <span data-testid={`text-push-${p.id}`}> · {p.pushOn ? t.pushOn : t.pushOff}</span> : null}</span></span>
                    <Switch checked={p.on} disabled={p.role === "ADMIN"} onCheckedChange={on => setSender(p.id, on)} data-testid={`switch-sender-${p.id}`} />
                  </label>
                ))}
              </div>
              <p className={`pl-1 ${sub}`}>{t.sendersHelp}{senders[0]?.listSet === false ? ` ${t.listUnset}` : ""}</p>
            </section>
          )}
          {isAdmin && (
            <section className="flex flex-col gap-2" data-testid="section-basket-times">
              <p className={title}>{t.timesTitle}</p>
              <div className={card} style={{ boxShadow: CARD_SHADOW }}>
                <label className={row}><span>{t.remindLbl}<span className={`block ${sub}`}>{t.remindHelp}</span></span>
                  <Input key={`${b.supplierId}-rem-${b.remindAt}`} type="time" className={`${box} w-32 font-normal`} defaultValue={b.remindAt ?? ""} onBlur={e => { if ((e.target.value || null) !== (b.remindAt ?? null)) saveAuto(b, { remindAt: e.target.value || null }); }} data-testid={`input-remind-at-${b.supplierId}`} />
                </label>
                <label className={`${row} ${line}`}><span>{t.autoSendLbl}<span className={`block ${sub}`}>{b.canAuto ? t.autoHelp(b.cutoff ? clockLabel(b.cutoff) : null) : t.autoNo}</span></span>
                  <Switch className="shrink-0" checked={!!b.autoOn} disabled={!b.canAuto || !b.autoAt} onCheckedChange={on => saveAuto(b, { autoOn: on })} data-testid={`switch-auto-on-${b.supplierId}`} />
                </label>
                {b.canAuto && (
                  <label className={`${row} ${line}`}><span className={sub}>{t.autoTimeLbl}</span>
                    <Input key={`${b.supplierId}-auto-${b.autoAt}`} type="time" className={`${box} w-32 font-normal`} defaultValue={b.autoAt ?? ""} onBlur={e => { if ((e.target.value || null) !== (b.autoAt ?? null)) saveAuto(b, { autoAt: e.target.value || null }); }} data-testid={`input-auto-at-${b.supplierId}`} />
                  </label>
                )}
                <label className={`flex min-h-[56px] items-start justify-between gap-3 py-3 ${line}`}>
                  <span className="text-[15px] font-medium">{t.noCancelLbl}<span className={`mt-0.5 block ${sub}`}>{t.noCancelHelp}</span></span>
                  <Switch className="mt-1 shrink-0" checked={!!b.noCancel} onCheckedChange={on => saveAuto(b, { noCancel: on })} data-testid={`switch-no-cancel-${b.supplierId}`} />
                </label>
              </div>
            </section>
          )}
          {(b.robot || b.robotTest) && isAdmin && (
            <section className="flex flex-col gap-2">
              <p className={title}>{m.robotTitle}</p>
              {/* the two switches that let the robot spend money, on their own card, warnings kept word for word */}
              <div className={card} style={{ boxShadow: `${CARD_SHADOW}, inset 0 0 0 1px rgba(239,68,68,0.35)` }}>
                <label className="flex min-h-[56px] items-start justify-between gap-3 py-3">
                  <span className="text-[15px] font-medium">{t.autoPlace}<span className={`mt-0.5 block ${sub}`}>{t.autoPlaceHelp}</span></span>
                  <Switch className="mt-1 shrink-0" checked={b.autoPlace} onCheckedChange={flip("auto-place")} data-testid={`checkbox-auto-place-${b.supplierId}`} />
                </label>
                <label className={`flex min-h-[56px] items-start justify-between gap-3 py-3 ${line}`}>
                  <span className="text-[15px] font-medium">{t.robotStaff}<span className={`mt-0.5 block ${sub}`}>{t.robotStaffHelp}</span></span>
                  <Switch className="mt-1 shrink-0" checked={b.robotStaff} onCheckedChange={flip("robot-staff")} data-testid={`checkbox-robot-staff-${b.supplierId}`} />
                </label>
              </div>
            </section>
          )}
          {(isAdmin || canSend) && b.standingOn && (() => {
            // only the items that have a standing order (plus the ones just added here); one number per delivery day, each saved on its own
            const days = [1, 2, 3, 4, 5, 6, 0].filter(d => !b.orderDays.length || b.orderDays.includes(d));
            const mine = b.items.filter(it => it.standing || standAdd.includes(it.productId)), rest = b.items.filter(it => !mine.includes(it));
            return (
            <section className="flex flex-col gap-2" data-testid="section-standing">
              <p className={title}>{t.standingTitle}</p>
              <div className={card} style={{ boxShadow: CARD_SHADOW }}>{standingSwitch(b, "settings")}</div>
              <div className={`${card} divide-y divide-black/[0.06]`} style={{ boxShadow: CARD_SHADOW }}>
                {mine.map(it => (
                  <div key={it.productId} className="py-3" data-testid={`row-standing-${it.productId}`}>
                    <p className="text-[15px] font-medium">{it.name}<span className={`ml-1.5 ${sub}`}>{itemUnit(it)}</span></p>
                    <div className="mt-2 grid gap-1.5" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
                      {days.map(d => (
                        <label key={d} className="flex flex-col items-center gap-1 text-[12px] font-semibold text-[#6a6a6a]">{t.dows[d]}
                          <Input key={`${it.productId}-st-${d}-${it.standing?.[d] ?? ""}`} className="h-11 rounded-xl px-0 text-center text-[16px] font-semibold text-[#222222]" inputMode="decimal" placeholder="–" defaultValue={it.standing?.[d] ?? ""} aria-label={`${it.name} ${t.dows[d]}`}
                            onBlur={e => { const v = num(e.target.value), q = v && v > 0 ? v : null; if (q !== (it.standing?.[d] ?? null)) saveStanding(it, d, q); }} data-testid={`input-standing-${it.productId}-${d}`} />
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
                <button type="button" className="flex min-h-[52px] w-full items-center gap-2 text-left text-[15px] font-medium" aria-expanded={standPick} onClick={() => setStandPick(o => !o)} data-testid="button-standing-add">
                  <Plus className="h-4 w-4" /><span className="flex-1">{t.standingAdd}</span><ChevronDown className={`h-4 w-4 text-[#6a6a6a] transition-transform motion-reduce:transition-none ${standPick ? "rotate-180" : ""}`} />
                </button>
                {standPick && rest.map(it => (
                  <button key={it.productId} type="button" className="flex min-h-[48px] w-full items-center justify-between gap-3 py-2 text-left text-[14px]" onClick={() => { setStandAdd(a => [...a, it.productId]); setStandPick(false); }} data-testid={`button-standing-pick-${it.productId}`}>
                    <span className="min-w-0 flex-1">{it.name}</span><span className={sub}>{itemUnit(it)}</span>
                  </button>
                ))}
              </div>
              <p className={`pl-1 ${sub}`}>{t.standingHelp}</p>
            </section>);
          })()}
          {usage.length > 0 && (
            <section className="flex flex-col gap-2">
              <p className={title}>{t.usageTitle} <span className="font-normal">· {m.usageLine}</span></p>
              <div className={`${card} divide-y divide-black/[0.06]`} style={{ boxShadow: CARD_SHADOW }}>
                {usage.map(it => (
                  <div key={it.productId} className="flex items-center gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-semibold leading-snug">{it.name}</p>
                      <p className={sub}>{itemUnit(it)}</p>
                    </div>
                    <UsageInput big label={t.termWk} value={it.termWeekly} hint={it.hintTerm} active={!holiday} onSave={v => saveUsage(it, v, it.holidayWeekly)} testId={`input-term-${it.productId}`} />
                    <UsageInput big label={t.holWk} value={it.holidayWeekly} hint={it.hintHoliday} active={holiday} onSave={v => saveUsage(it, it.termWeekly, v)} testId={`input-holiday-${it.productId}`} />
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      );
    };
    return (
      <div className="flex min-h-full flex-col bg-white text-[#222222]">
        {!picked ? (<>
          {/* the name and the season sit in the one bar of the page; the back button there is the layout's own */}
          <AppHeader title={t.modes.order} sub={sheet ? <span data-testid="chip-season">{season}</span> : undefined} />
          <header className={`sticky top-0 z-20 border-b border-black/[0.06] bg-white px-4 py-3 ${stores.length > 1 ? "" : "hidden"}`}>
            {stores.length > 1 && (
              <div className="relative grid rounded-full bg-[#f2f2f2] p-1" style={{ gridTemplateColumns: `repeat(${stores.length}, 1fr)` }} role="tablist">
                <span aria-hidden className="absolute bottom-1 left-1 top-1 rounded-full bg-white shadow-sm transition-transform duration-300 ease-[cubic-bezier(0.25,0.8,0.25,1)] motion-reduce:transition-none"
                  style={{ width: `calc((100% - 8px) / ${stores.length})`, transform: `translateX(${Math.max(0, stores.findIndex(x => x.id === storeId)) * 100}%)` }} />
                {stores.map(x => (
                  <button key={x.id} type="button" role="tab" aria-selected={storeId === x.id} onClick={() => setStoreId(x.id)} data-testid={`button-ordering-store-${x.name}`}
                    className={`relative z-10 h-9 text-[14px] font-semibold transition-colors ${storeId === x.id ? "text-[#222222]" : "text-[#6a6a6a]"}`}>{x.name}</button>
                ))}
              </div>
            )}
          </header>
          <div className="flex flex-col gap-5 px-4 pb-6 pt-4">
            {need}
            {isLoading ? <p className="text-sm text-[#6a6a6a]">{t.loading}</p>
              : blocks.length === 0 ? <p className="text-sm text-[#6a6a6a]">{t.empty}</p>
              : groups.filter(([, list]) => list.length > 0).map(([title, list], gi) => (
                <section key={title} className="flex flex-col gap-2.5">
                  <p className="pl-1 text-[13px] font-semibold text-[#6a6a6a]">{title}</p>
                  {list.map(b => (
                    <button key={b.supplierId} type="button" onClick={() => { setSupplierPick(b.supplierId); setMode("order"); }} data-testid={`button-ordering-supplier-${b.supplierId}`}
                      className="flex items-center gap-3 rounded-[20px] bg-white px-4 py-3.5 text-left transition-transform active:scale-[0.98] motion-reduce:transition-none" style={{ boxShadow: CARD_SHADOW }}>
                      <SupplierMark id={b.supplierId} name={shown(b)} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[16px] font-semibold leading-snug">{shown(b)}</span>
                        <span className="block text-[13px] text-[#6a6a6a]">{b.orderedToday ? b.about /* the tag already says when: "last order 7 Dec" beside it only squeezed the card */ : (last => (b.about ? `${b.about} · ${last[0].toLowerCase()}${last.slice(1)}` : last))(b.lastCrewOrder ? t.lastOrder(fmtDay(b.lastCrewOrder)) : b.prevOrderDate ? m.lastInv(fmtDay(b.prevOrderDate)) : t.noOrderYet)}</span>
                        {(n => n > 0 && <span className="mt-0.5 flex items-start gap-1 text-[13px] font-medium text-[#6a6a6a]" data-testid={`text-basket-count-${b.supplierId}`}><ShoppingBasket className="mt-[3px] h-3.5 w-3.5 shrink-0" />{[(d => d && dayLabel(d))(curDay(b)), t.items(n), autoOf(b) ? t.sendsAtShort(clockLabel(autoOf(b)!)) : t.notSent].filter(Boolean).join(" · ")}</span>)(b.items.filter(i => i.basket).length)}
                        {b.standingOn && b.standingPaused && <span className="mt-0.5 block text-[12.5px] text-[#6a6a6a]" data-testid={`text-standing-off-${b.supplierId}`}>{t.standingOff}</span>}
                        {b.standingOn && !b.standingPaused && (d => d && (b.standingSkips ?? []).some(k => k.day === d) && <span className="mt-0.5 block text-[12.5px] text-[#6a6a6a]" data-testid={`text-skipped-${b.supplierId}`}>{t.skipped(dayLabel(d))}</span>)(curDay(b))}
                        {(b.laterDays ?? []).map(l => <span key={l.day} className="mt-0.5 flex items-start gap-1 text-[13px] font-medium" style={{ color: LATER }} data-testid={`text-later-${b.supplierId}-${l.day}`}><CalendarClock className="mt-[3px] h-3.5 w-3.5 shrink-0" />{[dayLabel(l.day), t.items(l.items), t.savedLater].join(" · ")}</span>)}
                      </span>
                      {b.orderedToday ? <span className="flex shrink-0 items-center gap-1 rounded-full bg-[#15803d]/10 px-2.5 py-1 text-[12px] font-semibold text-[#15803d]" data-testid={`tag-ordered-${b.supplierId}`}><Check className="h-3.5 w-3.5" strokeWidth={2.5} />{t.ordered(clockLabel(b.orderedToday))}</span>
                        : dueToday(b) && <span className="shrink-0 rounded-full bg-[#ef4444]/10 px-2.5 py-1 text-[12px] font-semibold text-[#ef4444]" data-testid={`tag-order-today-${b.supplierId}`}>{t.orderToday}</span>}
                      <ChevronRight className="h-5 w-5 shrink-0 text-[#b0b0b0]" />
                    </button>
                  ))}
                </section>
              ))}
          </div>
          {storeId && perms.canOrder && <RecentStrip storeId={storeId} lang={lang} isAdmin={isAdmin} nameOf={(id, name) => { const b = sheet?.suppliers.find(x => x.supplierId === id); return b ? shown(b) : name; }} />}
        </>) : (<>
          {/* the one bar of the page (components/AppHeader.tsx): back to the suppliers, the supplier, its own buttons; the bell follows */}
          <AppHeader title={shown(picked)} onBack={() => setSupplierPick(null)}
            sub={<>{[stores.find(x => x.id === storeId)?.name, mode === "usage" ? m.settings : season].filter(Boolean).join(" · ")}{mode === "usage" && savedAt ? <b className="font-semibold text-emerald-700" data-testid="text-saved"> · ✓ {m.saved}</b> : null}</>}
            actions={<>
            {contact
              ? <a className={round} href={contact} {...(contact.startsWith("https:") ? { target: "_blank", rel: "noreferrer" } : {})} aria-label={t.contact} title={t.contact} data-testid={`button-contact-${picked.supplierId}`}><ContactIcon className="h-5 w-5" /></a>
              : <span className={`${round} opacity-35`} role="img" aria-label={t.contactNone} title={t.contactNone} data-testid="button-contact-none"><SiWhatsapp className="h-5 w-5" /></span>}
            {canSettings && (
              <button type="button" aria-pressed={mode === "usage"} aria-label={m.settings} title={m.settings} onClick={() => setMode(mode === "usage" ? "order" : "usage")} data-testid="tab-ordering-usage"
                className={`${round} ${mode === "usage" ? "!bg-[#222222] !text-white" : ""}`}><SettingsIcon className="h-5 w-5" /></button>
            )}
            </>} />
          {need && mode !== "usage" && <div className="px-4 pt-3">{need}</div>}
          {mode === "order" && perms.canOrder ? orderSheet(picked)
            : mode === "usage" ? settingsSheet(picked)
            : <div className="flex flex-col gap-3 px-4 pb-8 pt-3"><p className="text-xs text-[#6a6a6a]">{t.countHelp}</p>{sheetBody(picked)}</div>}
        </>)}
        {dialogs}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {storeId && perms.canOrder && sheet && <NeedsAction storeId={storeId} lang={lang} robotSeenAt={sheet.robotSeenAt} isAdmin={isAdmin} />}
      <div className="flex flex-wrap items-center gap-2">
        {supplierPick
          ? <Button variant="outline" size="sm" onClick={() => setSupplierPick(null)} data-testid="button-ordering-suppliers">{t.backToSuppliers}</Button>
          : stores.length > 1 && stores.map(s => (
            <button key={s.id} type="button" aria-pressed={storeId === s.id} onClick={() => setStoreId(s.id)} data-testid={`button-ordering-store-${s.name}`}
              className={`px-3 py-1.5 text-sm rounded-md border ${storeId === s.id ? "bg-primary text-primary-foreground border-primary" : "text-muted-foreground hover:text-foreground"}`}>{s.name}</button>
          ))}
        {sheet && (
          <span className={`ml-auto rounded px-2 py-1 text-xs font-medium ${holiday ? "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100" : "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-100"}`}>
            {t.weekIs(holiday)}
          </span>
        )}
      </div>
      {picked && (canSettings || (mode === "order" && perms.canOrder)) && (
        <div className="flex items-center gap-2">
          {canSettings && (
            <div className="inline-flex rounded-md border p-0.5" role="tablist">
              {(["order", "usage"] as Mode[]).map(m => (
                <button key={m} role="tab" aria-selected={mode === m} onClick={() => setMode(m)} data-testid={`tab-ordering-${m}`}
                  className={`px-3 py-1 text-sm rounded ${mode === m ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>{m === "order" && !perms.canOrder ? t.stockMode : t.modes[m]}</button>
              ))}
            </div>
          )}
          {mode === "order" && perms.canOrder && canSend && (
            <Button size="sm" className="ml-auto h-8 gap-1.5" data-testid={`button-order-${picked.supplierId}`}
              onClick={() => openDraft(picked)}>
              <Send className="h-3.5 w-3.5" />{t.makeOrder}
            </Button>
          )}
        </div>
      )}
      <p className="text-xs text-muted-foreground">{!supplierPick ? t.pickSupplier : mode === "usage" ? t.settingsHelp : perms.canOrder ? t.orderHelp : t.countHelp}</p>
      {!supplierPick && !isLoading && (
        <div className="grid gap-2 sm:grid-cols-2">
          {blocks.map(b => (
            <button key={b.supplierId} onClick={() => { setSupplierPick(b.supplierId); setMode("order"); }} data-testid={`button-ordering-supplier-${b.supplierId}`}
              className="rounded-md border px-4 py-3 text-left hover:bg-muted/40">
              <p className="flex items-center justify-between gap-2 font-medium leading-snug">{b.supplierName}
                {b.orderedToday ? <span className="shrink-0 rounded bg-[#15803d]/10 px-1.5 py-0.5 text-[11px] font-medium text-[#15803d]">{t.ordered(clockLabel(b.orderedToday))}</span>
                  : b.placeDays.includes(today) && <span className="shrink-0 rounded bg-primary px-1.5 py-0.5 text-[11px] font-medium text-primary-foreground">{t.orderToday}</span>}
              </p>
              <p className="text-xs text-muted-foreground">{b.prevOrderDate
                ? t.lastOrder(fmtDay(b.prevOrderDate))
                : t.noOrderYet}{b.standingOn && b.standingPaused && ` · ${t.standingOff}`}</p>
            </button>
          ))}
        </div>
      )}

      {isLoading ? <p className="text-sm text-muted-foreground">{t.loading}</p>
        : blocks.length === 0 ? <p className="text-sm text-muted-foreground">{t.empty}</p>
        : !supplierPick ? null
        : picked && sheetBody(picked)}

      {storeId && perms.canOrder && <RecentOrders storeId={storeId} lang={lang} isAdmin={isAdmin} />}
      {isAdmin && <SmsStatus />}
      {dialogs}
    </div>
  );
}

export function AdminOrdering() {
  const { user } = useAuth();
  const { data: stores = [] } = useQuery<Store[]>({ queryKey: ["/api/stores"] });
  // ordering is for the two shops only, Sushi first (same as the phone and Products)
  const mine = ["Sushi", "Sandwich"].map(n => stores.find(s => s.active && s.name === n)).filter((s): s is Store => !!s && (user?.role === "ADMIN" || (user?.allowedStoreIds ?? []).includes(s.id)));
  return <AdminLayout title="Ordering"><OrderingPanel stores={mine} lang="en" isAdmin={user?.role === "ADMIN"} /></AdminLayout>;
}

function UsageInput({ label, value, hint, active, onSave, testId, big }: {
  label: string; value: number | null; hint: number | null; active: boolean; onSave: (v: number | null) => void; testId: string; big?: boolean;
}) {
  return (
    <label className={`flex flex-col ${big ? "gap-0.5 text-[12px]" : "text-[11px]"} ${active ? "text-foreground font-medium" : "text-muted-foreground"}`}>{label}
      <Input key={String(value)} className={big ? "h-11 w-[4.5rem] rounded-xl text-right text-[16px]" : "h-9 w-20 text-right"} inputMode="decimal" defaultValue={value == null ? "" : String(value)}
        placeholder={hint == null ? "" : String(hint)} onBlur={e => onSave(num(e.target.value))} data-testid={testId} />
    </label>
  );
}

function OrderDialog({ storeId, block, lang, initial, deliverOn, robotOnline, isAdmin, mates, onClose }: { storeId: string; block: SupplierBlock; lang: Lang; initial: Record<string, string>; deliverOn: string | null; robotOnline: boolean; isAdmin: boolean; mates: (Item & { supplier: string })[]; onClose: (sent?: boolean, waitFor?: string) => void }) {
  // auto-order is on and the script can press the order button: ordering here is the last step for staff
  const robotPlaces = block.robot && block.autoPlace && ROBOT_PLACE.has(robotSiteOf(block.orderTarget) ?? "");
  const t = T[lang];
  const { toast } = useToast();
  const [qty, setQty] = useState(initial);
  const [note, setNoteRaw] = useState(""), [emojiOut, setEmojiOut] = useState(false);
  // an emoji typed or pasted does not stay in the note, and the field says so (owner, 2026-12-15); the rest of what was typed is kept
  const setNote = (v: string) => { const kept = noEmoji(v); setEmojiOut(kept !== v); setNoteRaw(kept); };
  const emojiSaid = emojiOut && <p className="mt-1 text-[13px] text-[#c13515]" role="alert" data-testid="text-note-no-emoji">{t.noEmoji}</p>;
  const [preview, setPreview] = useState<{ to: string | null; subject: string; body: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // C: what this send meets among the supplier's orders — the server's verdict, shown before anything is sent (shared/orderLive)
  const [live, setLive] = useState<Met | null>(null);
  const [changed, setChanged] = useState(false); // an answer met a newer state: the sheet is shown again as it is now, and says so
  const isSms = !block.robot && block.orderMethod === "sms" && !!block.orderTarget; // order by text from Crew's number
  const isWeb = block.robot || block.orderMethod === "website"; // ordered on the supplier's site: a check list, not an email
  const isEmail = !isWeb && block.orderMethod === "email"; // emailed: the same check list, then Send (the email text itself is not shown)
  // deliverOn is the day of a basket that was held for it (never picked here). null = no day: the order goes out as it did before the
  // field existed. Only a picked day is sent — robot: deliverOn, message: the "Delivery: <day>" line.
  // answer: what the person chose on the "already ordered / already waiting" sheet, with the state they were shown. only: "Send only <new items>"
  const payload = (day = deliverOn, answer?: Answer, only?: Set<string>) => ({
    supplierId: block.supplierId, note, deliverOn: day, answer,
    lines: block.items.map(i => ({ productId: i.productId, qty: Number(qty[i.productId] || 0), stock: i.stock })).filter(l => l.qty > 0 && (!only || only.has(l.productId))),
  });
  const bad = block.items.some(i => qty[i.productId] && !(Number(qty[i.productId]) >= 0));
  const count = payload().lines.length;
  const mo = minOf(block, block.items.map(i => ({ it: i, q: qty[i.productId] || 0 })));
  const under = mo.state === "under"; // short of the supplier's minimum: the order would be refused, so the main button is off
  const done = () => queryClient.invalidateQueries({ queryKey: [`/api/ordering/${storeId}/orders`] });

  // amounts come from the list, so open on the preview; "Edit" still allows changes and a note
  useEffect(() => { if (count > 0 && !bad) doPreview(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const doPreview = async (day = deliverOn) => {
    setBusy(true);
    try {
      const p = await (await apiRequest("POST", `/api/ordering/${storeId}/${isSms ? "preview-sms" : "preview"}`, payload(day))).json();
      setLive(p.live ?? null); setChanged(false);
      setPreview(isSms ? { to: p.to, subject: "", body: p.text } : p);
    }
    catch (e: any) { toast({ title: t.buildFail, description: e?.message, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  // the send was held back (409 with the verdict): show it — nothing was saved, and the button now says what it will do
  const held = (e: any, answered = false) => { try { const l = JSON.parse(/^409: ([^]*)$/.exec(e?.message ?? "")?.[1] ?? "null")?.live; if (l) { setLive(l); setChanged(answered); return true; } } catch { /* not ours */ } return false; };
  // busy: look again every 5 s, so the button comes back by itself
  useEffect(() => {
    if (live?.kind !== "busy") return;
    const id = setInterval(async () => { try { setLive((await (await apiRequest("POST", `/api/ordering/${storeId}/${isSms ? "preview-sms" : "preview"}`, payload())).json()).live ?? null); } catch { /* next look */ } }, 5000);
    return () => clearInterval(id);
  }, [live?.kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const doSend = async (a?: Answer, only?: Set<string>) => {
    if (!preview?.to) return;
    setBusy(true);
    try {
      const r = await (await apiRequest("POST", `/api/ordering/${storeId}/send`, payload(deliverOn, a, only))).json();
      done();
      if (r.status === "sent") { toast({ title: t.sent, description: `${block.supplierName} · ${preview.to}` }); onClose(true); }
      else toast({ title: t.sendFail, description: r.error, variant: "destructive" });
    } catch (e: any) { if (!held(e, !!a)) toast({ title: t.sendFail, description: e?.message, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const doTest = async () => {
    setBusy(true);
    try { const r = await (await apiRequest("POST", `/api/ordering/${storeId}/test-email`, payload())).json(); toast({ title: t.testSent(r.to) }); }
    catch (e: any) { toast({ title: t.sendFail, description: e?.message, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const doSms = async (a?: Answer, only?: Set<string>) => {
    setBusy(true);
    try {
      const r = await (await apiRequest("POST", `/api/ordering/${storeId}/send-sms`, payload(deliverOn, a, only))).json();
      done();
      if (r.status === "sent") { toast({ title: t.smsSent, description: `${block.supplierName} · ${block.orderTarget}` }); onClose(true); }
      else toast({ title: t.sendFail, description: r.error, variant: "destructive" });
    } catch (e: any) { if (!held(e, !!a)) toast({ title: t.sendFail, description: e?.message, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const doRobot = async (a?: Answer, only?: Set<string>) => {
    setBusy(true);
    try {
      const r = await (await apiRequest("POST", `/api/ordering/${storeId}/robot`, payload(deliverOn, a, only))).json();
      done();
      // an order Crew places itself: the person waits on the progress screen until it is really placed. Cart-only suppliers keep the note.
      if (robotPlaces && r?.id) onClose(true, r.id); else { toast({ title: robotPlaces ? t.robotQueued : t.cartQueued }); onClose(true); }
    }
    catch (e: any) { if (!held(e, !!a)) toast({ title: t.saveFail, description: e?.message, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const copy = async (a?: Answer) => {
    if (!preview) return;
    try { await navigator.clipboard.writeText(preview.body); } catch { toast({ title: t.copyFail, variant: "destructive" }); return; }
    if (!window.confirm(t.copyAsk)) return;
    await record(a);
  };
  const record = async (a?: Answer, only?: Set<string>) => {
    setBusy(true);
    try { await apiRequest("POST", `/api/ordering/${storeId}/record`, payload(deliverOn, a, only)); done(); toast({ title: t.recorded }); onClose(true); }
    catch (e: any) { if (!held(e, !!a)) toast({ title: t.saveFail, description: e?.message, variant: "destructive" }); }
    finally { setBusy(false); }
  };

  const primary = BTN_RED, quiet = BTN_QUIET;
  const help = "text-[13px] leading-snug text-[#6a6a6a]", label = "mb-1.5 text-[13px] font-semibold text-[#6a6a6a]", box = "rounded-2xl border-[#dddddd] text-[15px]";
  const Warn = ({ children, ...rest }: { children: React.ReactNode; "data-testid"?: string }) =>
    <p className="flex gap-1.5 text-[13px] font-medium leading-snug text-[#633806]" {...rest}><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{children}</p>;
  const spin = busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />;
  const wait = live?.kind === "busy", said = live?.kind === "busy" ? busyText(live.why) : null;

  // An order for the same supplier and delivery day already exists: the person chooses, Crew never guesses (owner, 2026-12-10; mockup data/mockups/already-ordered).
  // Every button is safe twice or from two phones: the answer carries the state it was given for, and the server carries it out only if that is still the state.
  if (preview && live && live.kind !== "busy" && live.was) {
    const was = live.was, waiting = live.kind === "fold", sup = block.shortName || block.supplierName, dayT = live.day ? dayLabel(live.day) : null;
    const mine = payload().lines.map(l => ({ ...l, name: block.items.find(i => i.productId === l.productId)?.name ?? "" }));
    const had = new Map(was.lines.map(l => [l.productId, l.qty])), both = mine.filter(l => had.has(l.productId)), fresh = mine.filter(l => !had.has(l.productId));
    const at = was.at ? (d => `${d.toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" }) === new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" }) ? "" : `${d.toLocaleDateString("en-AU", { timeZone: "Australia/Sydney", weekday: "short" })} `}${d.toLocaleTimeString("en-AU", { timeZone: "Australia/Sydney", hour: "numeric", minute: "2-digit" })}`)(new Date(was.at)) : null;
    const byHand = !isWeb && !preview.to; // no address to send to: the text is copied and the order recorded, as on the usual screen
    const go = (how: Answer["how"], only?: Set<string>) => { const a = { how, id: live.id, stamp: live.stamp }; return isWeb && !block.robot ? record(a, only) : byHand ? copy(a) : isSms ? doSms(a, only) : block.robot ? doRobot(a, only) : doSend(a, only); };
    // "Keep the waiting one" / "Don't send": these items are taken out of the basket (the earlier order is the one) — nothing is sent, nothing is left waiting
    const drop = async () => {
      setBusy(true);
      try { for (const l of mine) await apiRequest("PUT", `/api/ordering/${storeId}/basket`, { productId: l.productId, qty: 0 }); onClose(true); }
      catch (e: any) { toast({ title: t.saveFail, description: e?.message, variant: "destructive" }); }
      finally { setBusy(false); }
    };
    const num = (n: number) => String(Math.round(n * 1000) / 1000);
    const card = (head: string, n: number, rows: Array<{ productId: string; name: string; qty: number; tag?: string }>, id: string) => (
      <div className="rounded-2xl border border-[#e4e4e4] px-4 py-3" data-testid={id}>
        <p className="flex justify-between gap-3 pb-1 text-[13px] font-semibold text-[#6a6a6a]"><span>{head}</span><span className="shrink-0">{n} item{n === 1 ? "" : "s"}</span></p>
        {rows.map(r => <p key={r.productId} className="flex items-baseline justify-between gap-3 py-0.5 text-[15px]"><span className="min-w-0">{r.name}{r.tag && <span className="ml-1.5 text-[13px] text-[#B45309]">{r.tag}</span>}</span><span className="shrink-0 font-semibold tabular-nums">{num(r.qty)}</span></p>)}
      </div>);
    const off = busy || (under && !!block.minOrder), plain = "min-h-[48px] w-full text-[16px] font-semibold text-[#222222] disabled:opacity-40", under1 = "-mt-1 text-center text-[13px] text-[#6a6a6a]";
    const href = contactHref({ whatsapp: block.whatsappLink, phone: block.orderMethod === "sms" ? block.orderTarget : null, email: block.orderEmail });
    const onlyName = fresh.length <= 2 ? fresh.map(l => l.name).join(" and ") : `the ${fresh.length} new items`;
    return (
      <Dialog open onOpenChange={o => { if (!o && !busy) onClose(); }}>
        <DialogContent className="max-h-[92vh] w-[calc(100%-24px)] max-w-lg gap-3.5 overflow-y-auto rounded-[20px] border-0 bg-white p-5 text-[#222222] sm:rounded-[20px] sm:p-6" style={{ boxShadow: CARD_SHADOW }} data-testid={`sheet-order-${live.kind}`}>
          <DialogHeader><DialogTitle className="pr-6 text-left text-[22px] font-semibold leading-tight tracking-tight">{waiting ? "An order is already waiting" : live.unclear ? "An order may already be in" : "Already ordered"}</DialogTitle></DialogHeader>
          <p className="text-[15px] leading-snug text-[#6a6a6a]" data-testid="text-sheet-about">{waiting
            ? `${sup}${dayT ? `, delivery ${dayT}` : ""}. ${was.status === "queued" ? "It is about to go." : was.status === "in_cart" ? "Its items are in the supplier's cart, not ordered yet." : "It stopped before anything was ordered."} Which one should go?`
            : live.unclear ? `${sup} may already have an order${dayT ? ` for ${dayT}` : ""} — Crew is still confirming it. It can't be changed from here.`
            : `${sup} has ${was.no ? `order ${was.no}` : "an order"}${dayT ? ` for ${dayT}` : ""}${at ? `, sent ${at}` : ""}. It can't be changed from here.`}</p>
          {changed && <p className="flex gap-1.5 text-[13px] font-medium leading-snug text-[#633806]" role="status" data-testid="text-sheet-changed"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />This changed while you were choosing. Nothing was sent — check it again.</p>}
          {card(waiting ? `Waiting${was.by || at ? ` · ${[was.by, at].filter(Boolean).join(", ")}` : ""}` : live.unclear ? "Not confirmed yet" : `Ordered${was.no ? ` · ${was.no}` : ""}`, was.lines.length, was.lines, "card-earlier-order")}
          {card("This one", mine.length, mine.map(l => ({ ...l, tag: !had.has(l.productId) ? undefined : waiting ? "also in the waiting order" : live.unclear ? `${num(had.get(l.productId)!)} in that order` : `${num(had.get(l.productId)!)} already ordered` })), "card-this-order")}
          {under && block.minOrder ? <p className="flex gap-2 rounded-2xl bg-[#FBE9E7] px-4 py-3 text-[14px] font-medium leading-snug text-[#c13515]" role="alert"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{t.minBlock(block.supplierName, usd(block.minOrder), `$${mo.incl.toFixed(2)}`, `$${mo.ex.toFixed(2)}`, `$${mo.short.toFixed(2)}`)}</p> : null}
          <div className="flex flex-col gap-2.5">
            {waiting ? <>
              {/* combining is never short of the minimum the waiting order already met */}
              <button type="button" className={primary} disabled={busy} onClick={() => go("combine")} data-testid="button-combine">{spin}Combine into one order</button>
              {both.length > 0 && <p className={under1} data-testid="text-combine-result">{both.map(l => `${l.name} becomes ${num(l.qty + had.get(l.productId)!)}`).join(" · ")}</p>}
              <button type="button" className={quiet} disabled={off} onClick={() => go("replace")} data-testid="button-replace">Send this one instead</button>
              <button type="button" className={quiet} disabled={busy} onClick={drop} data-testid="button-keep-waiting">Keep the waiting one</button>
              <button type="button" className={plain} disabled={busy} onClick={() => onClose()} data-testid="button-sheet-cancel">Cancel</button>
            </> : <>
              <button type="button" className={primary} disabled={off} onClick={() => go("extra")} data-testid="button-extra">{spin}Send as an extra order</button>
              {both.length > 0 && <p className={under1} data-testid="text-extra-result">{both.map(l => `${sup} will get ${num(l.qty + had.get(l.productId)!)} ${l.name} in total`).join(" · ")}</p>}
              {/* shortcut: the minimum is judged on the whole of "this one", not on the new items alone */}
              {both.length > 0 && fresh.length > 0 && !byHand && <button type="button" className={quiet} disabled={off} onClick={() => go("extra", new Set(fresh.map(l => l.productId)))} data-testid="button-only-new">Send only {onlyName}</button>}
              <button type="button" className={plain} disabled={busy} onClick={drop} data-testid="button-dont-send">Don't send</button>
              <div className="flex items-center gap-3 rounded-2xl bg-[#f7f7f7] px-4 py-3 text-[14px] leading-snug" data-testid="text-ask-supplier">
                <MessageCircle className="h-5 w-5 shrink-0 text-[#6a6a6a]" /><span className="min-w-0 flex-1">To change or cancel {was.no ?? "that order"}, ask {sup}.</span>
                {href && <a href={href} {...(href.startsWith("https:") ? { target: "_blank", rel: "noreferrer" } : {})} className="shrink-0 font-semibold" data-testid="link-contact-supplier">Contact supplier</a>}
              </div>
            </>}
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open onOpenChange={o => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-h-[90vh] w-[calc(100%-24px)] max-w-lg gap-4 overflow-y-auto rounded-[20px] border-0 bg-white p-5 text-[#222222] sm:rounded-[20px] sm:p-6" style={{ boxShadow: CARD_SHADOW }}>
        <DialogHeader><DialogTitle className="pr-6 text-left text-[20px] font-semibold leading-tight tracking-tight">{t.dlgTitle(block.supplierName)}</DialogTitle></DialogHeader>
        {!preview ? (
          <div className="space-y-3">
            <p className={help}>{t.dlgHelp}</p>
            <div className="divide-y divide-[#ebebeb] rounded-2xl bg-[#f7f7f7] px-2">
              {block.items.map(i => (
                <label key={i.productId} className="flex items-center justify-between gap-2 px-2 py-2 text-[15px]">
                  <span className="min-w-0">{i.name}</span>
                  <span className="flex items-center gap-1.5 shrink-0">
                    <Input className="h-11 w-20 rounded-xl bg-white text-right text-[15px]" inputMode="decimal" value={qty[i.productId] ?? ""}
                      onChange={e => { setQty(q => ({ ...q, [i.productId]: e.target.value })); setPreview(null); }} data-testid={`input-order-qty-${i.productId}`} />
                    <span className="w-10 text-xs text-muted-foreground">{i.unit || "EA"}</span>
                    {i.staffPer ? <span className="text-xs text-muted-foreground">{toSupplier(i, qty[i.productId] ?? "")}</span> : null}
                  </span>
                </label>
              ))}
            </div>
            <div>
              <p className={label}>{t.note}</p>
              <Textarea rows={2} className={box} value={note} onChange={e => { setNote(e.target.value); setPreview(null); }} placeholder="e.g. Please deliver before 10am Friday" />{emojiSaid}
            </div>
          </div>
        ) : isWeb || isEmail ? (() => {
          const lines = block.items.map(i => ({ i, q: effQty(i, qty[i.productId] || 0) })).filter(l => l.q > 0);
          const noPrice = lines.filter(l => l.i.price == null).length;
          return (
            <div className="space-y-3 text-[15px]">
              <div className="divide-y divide-[#ebebeb] rounded-2xl bg-[#f7f7f7] px-2">
                {lines.map(({ i, q }) => {
                  // the owner's own pick is never called "cheaper elsewhere"
                  const isPick = mates.some(m => m.groupName === i.groupName && m.pickedOther?.supplier === block.supplierName && [i.name, i.officialName].includes(m.pickedOther.name));
                  const cheap = i.pickedOther || isPick ? null : cheaperMate(i, mates);
                  const flags = [
                    muchMore(q, i.prevQty) ? t.flagMore(i.prevQty!, itemUnit(i)) : null,
                    pickNote(i, t.each, t.pickedOther),
                    cheap ? t.flagCheaper(cheap.name, cheap.supplier, unitPriceLabel(cheap.price, cheap.pack, t.each) ?? "") : null,
                  ].filter(Boolean);
                  return (
                    <div key={i.productId} className="flex items-start gap-3 px-2 py-3" data-testid={`row-check-${i.productId}`}>
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white">
                        {i.photoUrl && <img src={i.photoUrl} alt="" loading="lazy" className="h-full w-full object-cover" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="leading-snug">{i.name}</p>
                        {flags.map(f => <Warn key={f}>{f}</Warn>)}
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="font-semibold">{q} {itemUnit(i)}</p>
                        {i.staffPer ? <p className="text-[13px] text-[#6a6a6a]">{toSupplier(i, String(q))}</p> : null}
                        <p className="text-[13px] text-[#6a6a6a]">{i.price == null ? "—" : `${i.staffPer ? "≈" : ""}$${(q * i.price).toFixed(2)}`}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="flex justify-between px-2 text-[16px] font-semibold" data-testid="text-order-total"><span>{t.estTotal}</span><span>≈ ${lines.reduce((s, l) => s + l.q * (l.i.price ?? 0), 0).toFixed(2)}</span></p>
              {noPrice > 0 && <p className={`px-2 ${help}`}>{t.noPrice(noPrice)}</p>}
              <div>
                <p className={label}>{t.note}</p>
                <Textarea rows={2} className={box} value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Please deliver before 10am Friday" data-testid="input-order-note" />{emojiSaid}
              </div>
              {isEmail ? <p className={help} data-testid="text-order-email-to">{preview.to ? t.emailTo(preview.to) : <span className="text-[#c13515]">{t.noTo}</span>}</p>
                : <p className={help}>{robotPlaces ? t.robotPlaceHelp : block.robot ? t.robotHelp : t.siteHelp}</p>}
              {block.noCancel && <p className={help} data-testid="text-no-cancel">{t.noCancel}</p>}
              {block.robot && !robotOnline && <Warn>{t.robotOff}</Warn>}
            </div>
          );
        })() : (
          <div className="space-y-3 text-[15px]">
            {block.items.filter(i => i.pickedOther && effQty(i, qty[i.productId] || 0) > 0).map(i =>
              <Warn key={i.productId} data-testid={`text-check-picked-other-${i.productId}`}>{i.name}: {pickNote(i, t.each, t.pickedOther)}</Warn>)}
            {isSms ? <p><span className="text-[#6a6a6a]">{t.smsTo}:</span> {preview.to}</p>
              : !block.robot && <p><span className="text-[#6a6a6a]">{t.to}:</span> {preview.to ?? <span className="text-[#c13515]">{t.noTo}</span>}</p>}
            {!isSms && <p><span className="text-[#6a6a6a]">{t.subject}:</span> {preview.subject}</p>}
            <pre className="whitespace-pre-wrap rounded-2xl bg-[#f7f7f7] p-4 font-sans text-[14px] leading-relaxed">{preview.body}</pre>
            {!block.robot && <p className={help}>{isSms ? t.smsNote : t.fromNote}</p>}
            <div>
              <p className={label}>{t.note}</p>
              <Textarea rows={2} className={box} value={note} onChange={e => setNote(e.target.value)} onBlur={() => { if (preview) doPreview(); }} placeholder="e.g. Please deliver before 10am Friday" data-testid="input-order-note" />{emojiSaid}
            </div>
            {block.robot && <p className={help}>{t.robotHelp}</p>}
            {block.robot && !robotOnline && <Warn>{t.robotOff}</Warn>}
          </div>
        )}
        {preview && under && block.minOrder
          ? <p className="flex gap-2 rounded-2xl bg-[#FBE9E7] px-4 py-3 text-[14px] font-medium leading-snug text-[#c13515]" role="alert" data-testid="text-min-order-block"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{t.minBlock(block.supplierName, usd(block.minOrder), `$${mo.incl.toFixed(2)}`, `$${mo.ex.toFixed(2)}`, `$${mo.short.toFixed(2)}`)}</p>
          : preview && <MinOrderNote t={t} b={block} mo={mo} />}
        {/* read only. A day shows only when this order carries one: a basket that was held for that day */}
        {preview && block.nextOnly && <Arrives b={block} t={t} className="rounded-2xl bg-[#f7f7f7] px-4" />}
        {preview && !block.nextOnly && deliverOn && <p className="flex min-h-[48px] items-center justify-between gap-3 rounded-2xl bg-[#f7f7f7] px-4 text-[15px]" data-testid="text-deliver-on-check"><span className="text-[#6a6a6a]">{t.deliverOn}</span><span className="font-semibold">{dayLabel(deliverOn)}</span></p>}
        {preview && said && (
          <div className="flex gap-2.5 rounded-2xl bg-[#f7f7f7] px-4 py-3.5 text-[14px] leading-snug text-[#222222]" role="status" data-testid="text-order-live-busy">
            <Loader2 className="mt-0.5 h-5 w-5 shrink-0 animate-spin" />
            <span><b className="block text-[15px] font-semibold">{said.title}</b>{said.text}</span>
          </div>
        )}
        {/* the lighter buttons first, the one red action last — within thumb reach on a phone */}
        <div className="flex flex-col gap-2.5">
          {!preview ? (
            <>
              <button type="button" className={quiet} disabled={busy} onClick={() => onClose()}>{t.cancel}</button>
              <button type="button" className={primary} disabled={busy || bad || count === 0} onClick={() => doPreview()} data-testid="button-order-preview">{spin}{t.preview(count)}</button>
            </>
          ) : (
            <>
              <div className="flex gap-2.5">
                <button type="button" className={`${quiet} basis-1/3`} disabled={busy} onClick={() => onClose()} data-testid="button-order-edit">{t.back}</button>
                <button type="button" className={`${quiet} basis-2/3 whitespace-nowrap`} disabled={busy || wait} onClick={() => copy()} data-testid="button-order-copy">{t.copy}</button>
              </div>
              {isEmail && isAdmin && <button type="button" className={quiet} disabled={busy} onClick={doTest} data-testid="button-order-test-email">{t.testMail}</button>}
              {isWeb && !block.robot ? <button type="button" className={primary} disabled={busy || under || wait} onClick={() => record()} data-testid="button-order-site-done">{spin}{t.siteDone}</button>
                : isSms ? <button type="button" className={primary} disabled={busy || under || wait || !preview.to} onClick={() => doSms()} data-testid="button-order-sms">{spin}{t.smsBtn}</button>
                : block.robot ? <button type="button" className={primary} disabled={busy || under || wait} onClick={() => doRobot()} data-testid="button-order-robot">{spin}{robotPlaces ? t.robotPlaceBtn : t.robotBtn}</button>
                : <button type="button" className={primary} disabled={busy || under || wait || !preview.to} onClick={() => doSend()} data-testid="button-order-send">{spin}{t.send}</button>}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Phone order amount: a lone + at zero; a tap opens it to − n +. The number is a real field, so it can be typed too. */
function Stepper({ value, name, id, onType, later = false }: { value: string; name: string; id: string; onType: (v: string) => void; /** an amount for a later order: blue, not the red of today's order */ later?: boolean }) {
  const n = Number(value) || 0;
  const [typing, setTyping] = useState(false);
  const num = useRef<HTMLInputElement>(null);
  const open = n > 0 || typing;
  const step = (d: number) => {
    const next = Math.max(0, Math.round((n + d) * 100) / 100);
    onType(next > 0 ? String(next) : "");
    // the number hops when a tap changes it — unless the phone asks for less motion
    if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) num.current?.animate?.([{ transform: "scale(1)" }, { transform: "scale(1.25)" }, { transform: "scale(1)" }], { duration: 180, easing: "cubic-bezier(0.25,0.8,0.25,1)" });
  };
  const btn = "flex h-10 w-10 shrink-0 items-center justify-center rounded-full";
  return (
    <div className={`flex shrink-0 items-center rounded-full transition-colors duration-200 motion-reduce:transition-none ${open ? `bg-white ${later ? "shadow-[inset_0_0_0_1px_rgba(31,78,140,0.35)]" : "shadow-[inset_0_0_0_1px_rgba(239,68,68,0.35)]"}` : ""}`}>
      <div className="flex items-center overflow-hidden transition-[max-width,opacity] duration-200 ease-out motion-reduce:transition-none" style={{ maxWidth: open ? 88 : 0, opacity: open ? 1 : 0 }} aria-hidden={!open}>
        <button type="button" tabIndex={open ? 0 : -1} className={`${btn} text-[#222222]`} aria-label={`minus ${name}`} onClick={() => step(-1)} data-testid={`button-qty-minus-${id}`}><Minus className="h-4 w-4" /></button>
        <input ref={num} tabIndex={open ? 0 : -1} className="w-11 bg-transparent text-center text-[17px] font-bold tabular-nums outline-none" inputMode="decimal" aria-label={name} value={value}
          onChange={e => onType(e.target.value)} onFocus={e => { setTyping(true); e.target.select(); }} onBlur={() => setTyping(false)} data-testid={`input-order-qty-${id}`} />
      </div>
      <button type="button" className={`${btn} ${open ? (later ? "text-[#1f4e8c]" : "text-[#ef4444]") : "border border-[#dddddd] bg-white text-[#222222]"}`} aria-label={`plus ${name}`} onClick={() => step(1)} data-testid={`button-qty-plus-${id}`}><Plus className="h-4 w-4" /></button>
    </div>
  );
}

// Phone: suppliers told apart at a glance — the name the shop calls them, and a coloured mark with its initials.
// No red in the palette (red is "Order today"). The colour comes from the supplier's id, so it never changes.
export const shown = (b: { shortName?: string | null; supplierName: string }) => b.shortName?.trim() || b.supplierName;
const MARKS = [["#EAF3DE", "#27500A"], ["#E6F1FB", "#0C447C"], ["#EEEDFE", "#3C3489"], ["#FAEEDA", "#633806"], ["#FBEAF0", "#72243E"], ["#E1F5EE", "#085041"], ["#F1EFE8", "#444441"]];
export function SupplierMark({ id, name }: { id: string; name: string }) {
  const w = name.replace(/[^A-Za-z0-9]+/g, " ").trim().split(" ");
  let h = 0; for (const c of id) h = (h * 4897 + c.charCodeAt(0)) >>> 0; // 4897: with it the Sushi suppliers of Dec 2026 each get a colour of their own
  const [bg, fg] = MARKS[h % MARKS.length];
  return <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[15px] text-[16px] font-bold" style={{ background: bg, color: fg }}>{(w.length > 1 ? w[0][0] + w[1][0] : w[0].slice(0, 2)).toUpperCase()}</span>;
}

// Phone order rows — the dot says where an order stands: green = paired with its invoice, amber = sent or under way,
// red = did not go through, grey = cancelled.
const orderDot = (o: SentOrder) => (o.status === "failed" || o.status === "cancel_failed" ? "#ef4444" : o.status === "cancelled" ? "#b0b0b0" : o.status === "sent" && o.invoice ? "#16a34a" : "#f59e0b");
/** An order's money, one rule everywhere: the invoice once matched; else the supplier's own total unless a line is invoiced by weight (their cart figure is nominal then); else Crew's estimate, marked ≈. Prices reach the owner only. */
export const orderAmount = (o: Pick<SentOrder, "invoice" | "supplierTotal" | "crewEstimate" | "byWeight">): { v: number; approx: boolean } | null =>
  o.invoice?.amount != null ? { v: o.invoice.amount, approx: false } : !o.byWeight && o.supplierTotal != null ? { v: o.supplierTotal, approx: false } : o.crewEstimate != null ? { v: o.crewEstimate, approx: true } : null;
/** When an order went to the supplier — not when a person later marked it as ordered. */
const orderAt = (o: SentOrder) => o.placedAt ?? o.sentAt ?? o.createdAt;
function HistRow({ dot, title, sub, amount, approx, faded, onClick, testId }: { dot: string; title: string; sub: string; amount: number | null | undefined; approx?: boolean; faded?: boolean; onClick: () => void; testId: string }) {
  return (
    <button type="button" className={`flex w-full items-center gap-3 py-2.5 text-left ${faded ? "opacity-50" : ""}`} onClick={onClick} data-testid={testId}>
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: dot }} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-medium text-[#222222]">{title}</span>
        <span className="block text-[12px] text-[#6a6a6a]">{sub}</span>
      </span>
      {amount != null && <span className="shrink-0 text-[14px] font-semibold tabular-nums text-[#222222]">{approx ? "≈ " : ""}${amount.toFixed(2)}</span>}
    </button>
  );
}

// What the phone lists as "recent": orders sent from Crew, plus invoices no Crew order claimed (most of the past, while
// Crew orders are new). An invoice paired with an order is that order — it never shows twice. Newest first.
type PastInvoice = { id: string; supplierId: string; supplierName: string; number: string; date: string; amount?: number | null; lines: { name: string; unit: string | null; qty: number | null; productId?: string; fill?: number | null }[] };
type Past = { id: string; supplierId: string; at: number; order?: SentOrder; invoice?: PastInvoice };
function usePast(storeId: string, follow = false): Past[] {
  const { data: orders = [] } = useQuery<SentOrder[]>({ queryKey: [`/api/ordering/${storeId}/orders`],
    refetchInterval: follow ? (q => (q.state.data?.some(o => ["queued", "working", "placing", "cancelling", "clearing"].includes(o.status)) ? 10_000 : false)) : false }); // follow the robot
  const { data: invoices = [] } = useQuery<PastInvoice[]>({ queryKey: [`/api/ordering/${storeId}/invoices`] });
  return useMemo(() => [
    ...orders.map(o => ({ id: o.id, supplierId: o.supplierId, at: Date.parse(orderAt(o)), order: o })),
    ...invoices.map(v => ({ id: v.id, supplierId: v.supplierId, at: Date.parse(`${v.date}T00:00:00`), invoice: v })),
  ].sort((a, b) => b.at - a.at), [orders, invoices]);
}
/** One row and, when open, what is behind it: the order's record, or the invoice's lines. */
function PastRow({ p, storeId, lang, isAdmin, withSupplier, open, onToggle, tint, same }: { p: Past; storeId: string; lang: Lang; isAdmin: boolean; withSupplier?: string; open: boolean; onToggle: () => void; tint: string;
  /** on a supplier's sheet: which products are on it, and what to do with this one record's amounts */ same?: { ids: Set<string>; fill: (q: Record<string, string>) => void } }) {
  const t = T[lang], m = M[lang];
  // "Same again" copies this one order or invoice — never a day's invoices added together (owner, 2026-12-04)
  const fills = same ? (p.order ? p.order.lines.filter(l => !l.flags.includes("extra")) : p.invoice!.lines).filter(l => l.productId && same.ids.has(l.productId) && (l.fill ?? 0) > 0) : [];
  const again = same && open && fills.length > 0 && (
    <button type="button" onClick={() => same.fill(Object.fromEntries(fills.map(l => [l.productId!, String(l.fill)])))} data-testid={`button-same-again-${p.id}`}
      className="mb-3 flex h-11 w-full items-center justify-center rounded-full bg-[#f2f2f2] text-[14px] font-semibold text-[#222222] transition-transform active:scale-[0.98] motion-reduce:transition-none">{m.sameAgain}</button>
  );
  const loc = lang === "ko" ? "ko-KR" : "en-AU";
  if (p.order) {
    const o = p.order;
    // who sent it, beside when (owner, 2026-12-14): the sender's name; unknown = nothing. "Sent automatically" stays on the line below, where it is never cut short
    const when = `${new Date(p.at).toLocaleString(loc, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}${!o.auto && o.sentByName ? ` · ${o.sentByName}` : ""}`;
    const chk = t.chk[o.check].replace(/^\S+\s/, "");
    const state = o.status === "cancelled" && o.error?.startsWith("Cancelled by supplier: ") ? o.error.replace(": ", " · ") : o.status !== "sent" ? t.st[o.status] : o.invoice ? `${m.invoice} ${o.invoice.number} · ${chk}` : `${t.st[o.channel]} · ${chk}`;
    return (<div>
      <HistRow dot={orderDot(o)} title={withSupplier ?? when} sub={`${withSupplier ? `${when} · ` : ""}${state}${o.auto ? ` · ${t.autoSent}` : ""}`} amount={orderAmount(o)?.v} approx={orderAmount(o)?.approx} faded={o.status === "cancelled"} onClick={onToggle} testId={`order-row-${o.id}`} />
      {open && <OrderRecord storeId={storeId} order={o} lang={lang} isAdmin={isAdmin} tint={tint} />}
      {again}
    </div>);
  }
  const v = p.invoice!;
  const day = new Date(p.at).toLocaleDateString(loc, { month: "short", day: "numeric" });
  const what = `${v.number} · ${m.items(v.lines.length)}`;
  return (<div>
    {/* an invoice = it arrived: green, like an order paired with its invoice */}
    <HistRow dot="#16a34a" title={withSupplier ?? `${m.invoice} ${day}`} sub={withSupplier ? `${m.invoice} ${day} · ${what}` : what} amount={v.amount} onClick={onToggle} testId={`invoice-row-${v.id}`} />
    {open && (
      <ul className="mb-3 space-y-1.5 pl-5 text-[15px] text-[#222222]" data-testid={`invoice-lines-${v.id}`}>
        {/* same look as an order's record: amount, then our name */}
        {v.lines.map((l, i) => <li key={i} className="flex items-baseline gap-2"><span className="w-7 shrink-0 text-right font-bold tabular-nums">{l.qty ?? "—"}</span><span className="min-w-0 flex-1">{l.name}</span><span className="shrink-0 text-[12px] text-[#6a6a6a]">{(l.unit ?? "").toLowerCase()}</span></li>)}
      </ul>
    )}
    {again}
  </div>);
}

/** Phone, foot of the supplier list: the last three on a grey band, set apart from the supplier cards. */
function RecentStrip({ storeId, lang, isAdmin, nameOf }: { storeId: string; lang: Lang; isAdmin: boolean; nameOf: (supplierId: string, name: string) => string }) {
  const t = T[lang], m = M[lang];
  const past = usePast(storeId, true);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  if (!past.length) return null;
  const live = past.filter(p => p.order?.status !== "cancelled"); // the short list is what is still in play; cancelled orders stay on record under "See all"
  return (
    <div className="mt-auto bg-[#f2f2f2] px-4 pb-8 pt-4" data-testid="strip-recent-orders">
      <div className="flex items-center justify-between">
        <p className="text-[13px] font-semibold text-[#6a6a6a]">{t.recent}</p>
        {(past.length > 3 || live.length < past.length) && <button type="button" className="-my-2 py-2 text-[13px] font-semibold text-[#222222] underline underline-offset-2" onClick={() => setAll(!all)} data-testid="button-recent-all">{all ? m.less : m.seeAll}</button>}
      </div>
      <div className="mt-1 divide-y divide-black/[0.07]">
        {(all ? past : live.slice(0, 3)).map(p => <PastRow key={p.id} p={p} storeId={storeId} lang={lang} isAdmin={isAdmin} withSupplier={nameOf(p.supplierId, (p.order ?? p.invoice!).supplierName)} open={open === p.id} onToggle={() => setOpen(open === p.id ? null : p.id)} tint="bg-white" />)}
      </div>
    </div>
  );
}

/** Phone, inside a supplier's sheet: the latest order folded; open → this supplier's last three (orders and invoices), each opening its record. Same again fills the sheet, sends nothing. */
function LastOrderCard({ storeId, lang, isAdmin, b, fmtDay, onSameAgain }: { storeId: string; lang: Lang; isAdmin: boolean; b: SupplierBlock; fmtDay: (d: string) => string; onSameAgain: (q: Record<string, string>) => void }) {
  const m = M[lang];
  const mine = usePast(storeId).filter(p => p.supplierId === b.supplierId).slice(0, 3);
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<string | null>(null);
  const prev = b.items.filter(i => i.prevQty).length;
  const can = mine.length > 0;
  const ids = useMemo(() => new Set(b.items.map(i => i.productId)), [b.items]);
  if (!mine.length && !b.prevOrderDate) return null;
  return (
    <div data-testid="card-last-order">
      {/* a quiet folded row, the same weight as "Not ordered lately" under it — no raised card. "Same again" belongs to one order or invoice, so it sits inside that row once opened (owner, 2026-12-04) */}
      <button type="button" className="flex min-h-[48px] w-full items-center justify-between gap-2 px-4 text-left text-[13px] font-semibold text-[#6a6a6a]" aria-expanded={open} disabled={!can} onClick={() => setOpen(!open)} data-testid="button-last-order">
        {/* the newest of the two: an invoice we received, or an order sent from Crew */}
        <span className="min-w-0 truncate"><span data-testid="text-last-title">{b.prevFromCrew || !b.prevOrderDate ? m.lastOrder : m.lastInvoice}</span>{b.prevOrderDate ? ` · ${fmtDay(b.prevOrderDate)}` : ""}{prev ? ` · ${m.items(prev)}` : ""}</span>
        {can && <ChevronDown className={`h-5 w-5 shrink-0 text-[#b0b0b0] transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />}
      </button>
      {open && mine.length > 0 && (
        <div className="mx-4 mb-3 divide-y divide-black/[0.07] border-t border-black/[0.07]">
          {mine.map(p => <PastRow key={p.id} p={p} storeId={storeId} lang={lang} isAdmin={isAdmin} open={detail === p.id} onToggle={() => setDetail(detail === p.id ? null : p.id)} tint="bg-[#f7f7f7]"
            same={{ ids, fill: q => { onSameAgain(q); setOpen(false); setDetail(null); /* fold, so the filled lines and the total are in sight */ } }} />)}
        </div>
      )}
    </div>
  );
}

function RecentOrders({ storeId, lang, isAdmin }: { storeId: string; lang: Lang; isAdmin: boolean }) {
  const t = T[lang];
  const { data: orders = [] } = useQuery<SentOrder[]>({ queryKey: [`/api/ordering/${storeId}/orders`],
    refetchInterval: q => (q.state.data?.some(o => ["queued", "working", "placing", "cancelling", "clearing"].includes(o.status)) ? 10_000 : false) }); // follow the robot
  const [open, setOpen] = useState<string | null>(null);
  if (!orders.length) return null;
  const when = (d: string | null) => (d ? new Date(d).toLocaleString(lang === "ko" ? "ko-KR" : "en-AU", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
  const rank: Record<Check, number> = { diff: 0, pending: 1, no_items: 2, unmatched: 3, match: 4 };
  const sorted = [...orders].sort((a, b) => (rank[a.check] ?? 9) - (rank[b.check] ?? 9));
  const tone: Record<Check, string> = {
    diff: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100", match: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200",
    pending: "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-100", no_items: "bg-muted text-muted-foreground", unmatched: "bg-muted text-muted-foreground",
  };
  return (
    <div className="rounded-md border">
      <p className="px-3 py-2 border-b bg-muted/30 text-sm font-medium">{t.recent}</p>
      <div className="divide-y">
        {sorted.map(o => (
          <div key={o.id} className="text-sm">
            <button type="button" className="w-full text-left px-3 py-2 hover:bg-muted/30" onClick={() => setOpen(open === o.id ? null : o.id)} data-testid={`order-row-${o.id}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{o.supplierName}</span>
                <span className={`rounded px-1.5 text-[11px] ${o.status === "sent" ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200" : o.status === "failed" ? "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200" : "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100"}`}>
                  {o.status === "sent" ? t.st[o.channel] : t.st[o.status]}
                </span>
                {o.status === "sent" && <span className={`rounded px-1.5 text-[11px] ${tone[o.check]}`}>{t.chk[o.check]}</span>}
                <span className="text-xs text-muted-foreground">{when(orderAt(o))}{o.auto ? ` · ${t.autoSent}` : o.sentByName ? ` · ${o.sentByName}` : ""}</span>
              </div>
              {o.invoice && <p className="text-xs text-muted-foreground mt-0.5">{t.invoiceLbl} {o.invoice.number} · {o.invoice.date}{o.invoice.amount != null ? ` · $${o.invoice.amount.toFixed(2)}` : ""} · {o.invoice.mode === "manual" ? t.manualLbl : t.autoLbl}</p>}
              {o.deliverOn && <p className="text-xs text-muted-foreground mt-0.5" data-testid={`text-deliver-on-${o.id}`}>{t.deliverRec(dayLabel(o.deliverOn))}</p>}
              {o.supplierOrderNo && <p className="text-xs text-muted-foreground mt-0.5" data-testid={`text-supplier-order-no-${o.id}`}>{t.orderNoLbl} {o.supplierOrderNo}{o.supplierDelivery ? ` · ${t.deliveryLbl} ${showDay(o.supplierDelivery)}${o.deliveryChange ? ` · ${t.dayChanged}` : ""}` : ""}{o.byWeight ? `${o.crewEstimate != null ? ` · ${t.crewEst} ≈ $${o.crewEstimate.toFixed(2)}` : ""}${o.supplierTotal != null ? ` · ${t.siteShows(`$${o.supplierTotal.toFixed(2)}`)}` : ""}`
                : o.supplierTotal != null ? ` · ${t.supTotal} $${o.supplierTotal.toFixed(2)}${o.crewEstimate != null ? ` (${t.crewEst} $${o.crewEstimate.toFixed(2)}${Math.abs(o.supplierTotal - o.crewEstimate) >= 0.01 ? `, ${o.supplierTotal > o.crewEstimate ? "+" : "−"}$${Math.abs(o.supplierTotal - o.crewEstimate).toFixed(2)}` : ""})` : ""}` : ""}</p>}
              {!o.supplierOrderNo && o.deliveryChange && o.supplierDelivery && <p className="text-xs text-muted-foreground mt-0.5" data-testid={`text-delivery-changed-${o.id}`}>{t.deliveryLbl} {showDay(o.supplierDelivery)} · {t.dayChanged}</p>}
              {(n => n && <p className={`text-xs mt-0.5 ${n.live ? "text-destructive" : "text-muted-foreground"}`}>{n.text}</p>)(orderNote(o.status, o.error))}
            </button>
            {open === o.id && <OrderCheckDetail storeId={storeId} order={o} lang={lang} isAdmin={isAdmin} />}
          </div>
        ))}
      </div>
    </div>
  );
}

function OrderCheckDetail({ storeId, order: o, lang, isAdmin }: { storeId: string; order: SentOrder; lang: Lang; isAdmin: boolean }) {
  const t = T[lang];
  const { toast } = useToast();
  const showPrices = o.lines.some(l => l.price !== undefined);
  const { data: sheet } = useQuery<Sheet>({ queryKey: [`/api/ordering/${storeId}`] }); // already loaded by the page: for the supplier's contact
  return (
    <div className="px-3 pb-3 space-y-2">
      {o.note && <p className="text-xs"><span className="text-muted-foreground">{t.noteLbl}:</span> {o.note}</p>}
      <ContactButton b={sheet?.suppliers.find(b => b.supplierId === o.supplierId)} t={t} />
      {o.robotShot && <ShotLink href={o.robotShot} label={t.cartShot} className="text-xs underline">{t.cartShot}</ShotLink>}
      {o.placedShot && <ShotLink href={o.placedShot} label={t.proofShot} className="ml-3 text-xs underline">{t.proofShot}</ShotLink>}
      {o.channel === "robot" && (o.status === "in_cart" || o.status === "failed" || o.status === "cancel_failed") && <ResolveButtons storeId={storeId} order={o} lang={lang} isAdmin={isAdmin} />}
      {o.status === "sent" && o.check === "pending" && <p className="text-xs text-muted-foreground">{t.pendingHelp}</p>}
      {isAdmin && o.status === "sent" && <DeliveryDayChange storeId={storeId} order={o} t={t} />}
      {/* back (owner, 2026-12-06: he phoned a supplier to cancel and had no way to record it). Owner only, and it asks why first — a mis-press cancels nothing */}
      {isAdmin && o.status === "sent" && !o.invoice && <button type="button" className={`${BTN_QUIET} gap-2 sm:max-w-sm`} onClick={() => resolveOrder(storeId, o.id, "supplier_cancelled", t, toast, undefined, siteNoGuess(o))} data-testid={`button-supplier-cancelled-${o.id}`}><Ban className="h-4 w-4" />{t.supCancel}</button>}
      {o.check === "no_items" && <p className="text-xs text-muted-foreground">{t.noItemsHelp}</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="text-muted-foreground"><tr className="text-left">
            <th className="py-1 pr-2">{t.cols[0]}</th><th className="py-1 px-2 text-right">{t.cols[1]}</th><th className="py-1 px-2 text-right">{t.cols[2]}</th>
            {showPrices && <><th className="py-1 px-2 text-right">{t.cols[3]}</th><th className="py-1 pl-2 text-right">{t.cols[4]}</th></>}
          </tr></thead>
          <tbody>
            {o.lines.map((l, i) => (
              <tr key={i} className={`border-t ${l.flags.length ? "bg-amber-50/60 dark:bg-amber-950/20" : ""}`}>
                <td className="py-1 pr-2">{l.name}{l.flags.length > 0 && <span className="ml-1 text-amber-800 dark:text-amber-200">· {l.flags.map(f => t.fl[f] ?? f).join(", ")}</span>}</td>
                <td className="py-1 px-2 text-right font-mono">{l.ordered}</td>
                <td className="py-1 px-2 text-right font-mono">{l.received ?? "—"}</td>
                {showPrices && <><td className="py-1 px-2 text-right font-mono">{l.price == null ? "—" : `$${l.price.toFixed(2)}`}</td><td className="py-1 pl-2 text-right font-mono text-muted-foreground">{l.prev == null ? "—" : `$${l.prev.toFixed(2)}`}</td></>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {o.status === "sent" && <InvoicePick storeId={storeId} order={o} lang={lang} />}
    </div>
  );
}

/** Which invoice belongs to this order: the pairing Crew made, or the one a person picks. */
function InvoicePick({ storeId, order: o, lang }: { storeId: string; order: SentOrder; lang: Lang }) {
  const t = T[lang];
  const { toast } = useToast();
  const { data: cands = [] } = useQuery<Array<{ id: string; number: string; date: string; takenBy: string | null; likely?: boolean }>>({ queryKey: [`/api/ordering/${storeId}/orders/${o.id}/candidates`] });
  const pick = async (v: string) => {
    try { await apiRequest("PUT", `/api/ordering/${storeId}/orders/${o.id}/invoice`, { invoiceId: v === "none" ? null : v }); queryClient.invalidateQueries({ queryKey: [`/api/ordering/${storeId}/orders`] }); }
    catch (e: any) { toast({ title: t.saveFail, description: e?.message, variant: "destructive" }); }
  };
  return (
    <label className="flex flex-wrap items-center gap-2 text-xs">{t.changeInv}
      <Select value={o.invoice?.id ?? (o.check === "unmatched" ? "none" : "")} onValueChange={pick}>
        <SelectTrigger className="h-8 w-60" data-testid={`select-order-invoice-${o.id}`}><SelectValue placeholder="—" /></SelectTrigger>
        <SelectContent>
          {cands.map(c => <SelectItem key={c.id} value={c.id} disabled={!!c.takenBy}>{c.number} · {c.date}{c.takenBy ? " (used)" : c.likely ? " (likely this one)" : ""}</SelectItem>)}
          <SelectItem value="none">{t.noInv}</SelectItem>
        </SelectContent>
      </Select>
    </label>
  );
}

/** Phone: one order's record, kept to what staff read — the note, anything that needs a hand, and "qty × our name" a line.
 *  What came is said only where it differs from what was ordered. The owner also gets the robot's two screenshots as buttons, and —
 *  only when Crew found a likely invoice but would not pair it on its own — one line to confirm it. Picking any other invoice is the computer's. */
function OrderRecord({ storeId, order: o, lang, isAdmin, tint }: { storeId: string; order: SentOrder; lang: Lang; isAdmin: boolean; tint: string }) {
  const t = T[lang], m = M[lang];
  const { toast } = useToast();
  const ordered = o.lines.filter(l => !l.flags.includes("extra")), extra = o.lines.filter(l => l.flags.includes("extra"));
  const off = (l: CheckLine) => l.received != null && l.flags.some(f => f === "missing" || f === "short" || f === "more");
  const { data: cands = [] } = useQuery<Array<{ id: string; number: string; amount?: number | null; takenBy: string | null; likely?: boolean }>>({ queryKey: [`/api/ordering/${storeId}/orders/${o.id}/candidates`], enabled: isAdmin && o.status === "sent" && !o.invoice });
  const likely = isAdmin && o.status === "sent" && !o.invoice ? cands.find(c => c.likely && !c.takenBy) : undefined;
  const pair = async (id: string) => { // the same pairing by hand the computer's picker does
    try { await apiRequest("PUT", `/api/ordering/${storeId}/orders/${o.id}/invoice`, { invoiceId: id }); queryClient.invalidateQueries({ queryKey: [`/api/ordering/${storeId}/orders`] }); }
    catch (e: any) { toast({ title: t.saveFail, description: e?.message, variant: "destructive" }); }
  };
  const pill = "inline-flex h-9 items-center gap-1.5 rounded-full border border-[#dddddd] bg-white px-3 text-[13px] font-semibold text-[#222222]";
  const supCancel = isAdmin && o.status === "sent" && !o.invoice; // owner only: a placed order the supplier cancelled (by phone or message)
  return (
    <div className="mb-3 space-y-2.5 pl-5" data-testid={`order-record-${o.id}`}>
      {o.deliverOn && <p className="text-[13px] font-semibold text-[#222222]" data-testid={`text-deliver-on-${o.id}`}>{t.deliverRec(dayLabel(o.deliverOn))}</p>}
      {o.note && <p className={`inline-block rounded-2xl px-3 py-1.5 text-[14px] text-[#222222] ${tint}`}>{o.note}</p>}
      {/* an order that did not go through keeps its reason and its buttons in plain sight */}
      {(n => n && <p className={`text-[13px] ${n.live ? "text-[#c13515]" : "text-[#6a6a6a]"}`} data-testid={`text-order-note-${o.id}`}>{n.text}</p>)(o.error?.startsWith("Cancelled by supplier: ") ? null : orderNote(o.status, o.status === "cancel_failed" ? o.robotNote : o.error))}{/* the row above already says "Cancelled by supplier · why" */}
      {o.channel === "robot" && (o.status === "in_cart" || o.status === "failed" || o.status === "cancel_failed") && <ResolveButtons storeId={storeId} order={o} lang={lang} isAdmin={isAdmin} />}
      {o.check === "no_items" && <p className="text-[12px] text-[#6a6a6a]">{t.noItemsHelp}</p>}
      <ul className="space-y-1.5 text-[15px] text-[#222222]">
        {ordered.map((l, i) => (
          <li key={i} className="flex items-baseline gap-2">
            <span className="w-7 shrink-0 text-right font-bold tabular-nums">{l.ordered}</span>
            <span className="min-w-0 flex-1">{l.nick || l.name}</span>
            {off(l) && <span className="shrink-0 text-[12px] font-semibold text-[#c13515]">{m.got(l.received!)}</span>}
          </li>
        ))}
      </ul>
      {extra.length > 0 && <p className="text-[13px] text-[#c13515]">{m.notOrdered}: {extra.map(l => `${l.received} × ${l.nick || l.name}`).join(", ")}</p>}
      {likely && (
        <p className="flex items-center justify-between gap-3 text-[13px] text-[#222222]" data-testid={`text-likely-invoice-${o.id}`}>
          <span className="min-w-0">{m.invoice} {likely.number}{likely.amount != null ? ` · $${likely.amount.toFixed(2)}` : ""} — {m.isThis}</span>
          <button type="button" className={`${pill} shrink-0`} onClick={() => pair(likely.id)} data-testid={`button-likely-yes-${o.id}`}>{m.yes}</button>
        </p>
      )}
      {isAdmin && (o.robotShot || o.placedShot || supCancel) && (
        <p className="flex flex-wrap gap-2">
          {o.robotShot && <ShotLink href={o.robotShot} label={t.cartShot} className={pill} data-testid={`link-cart-shot-${o.id}`}><ShoppingCart className="h-4 w-4" />{m.cart}</ShotLink>}
          {o.placedShot && <ShotLink href={o.placedShot} label={t.proofShot} className={pill} data-testid={`link-proof-shot-${o.id}`}><Receipt className="h-4 w-4" />{m.proof}</ShotLink>}
          {supCancel && <button type="button" className={`${pill} text-[#6a6a6a]`} onClick={() => resolveOrder(storeId, o.id, "supplier_cancelled", t, toast, undefined, siteNoGuess(o))} data-testid={`button-supplier-cancelled-${o.id}`}><Ban className="h-4 w-4" />{t.supCancel}</button>}
        </p>
      )}
    </div>
  );
}

/** A site's own day text is shown as it came; a day Crew holds as YYYY-MM-DD reads "Mon 7 Dec". */
const showDay = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? dayLabel(d) : d);

/** Owner only: the supplier moved this placed order's delivery day (asked by message or phone). Crew's record only — nothing happens on the supplier's site. */
function DeliveryDayChange({ storeId, order: o, t }: { storeId: string; order: SentOrder; t: (typeof T)[Lang] }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false), [day, setDay] = useState(""), [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await apiRequest("PUT", `/api/ordering/${storeId}/orders/${o.id}/delivery-day`, { day }); queryClient.invalidateQueries({ queryKey: [`/api/ordering/${storeId}/orders`] }); toast({ title: t.dayOk }); setOpen(false); }
    catch (e: any) { toast({ title: t.saveFail, description: e?.message, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <div className="space-y-2">
      {o.deliveryChange?.was && <p className="text-xs text-muted-foreground">{t.dayWas(showDay(o.deliveryChange.was))}</p>}
      {!open ? <button type="button" className={`${BTN_QUIET} gap-2 sm:max-w-sm`} onClick={() => setOpen(true)} data-testid={`button-delivery-day-${o.id}`}><CalendarDays className="h-4 w-4" />{t.dayChangeBtn}</button>
        : <div className="flex items-center gap-2 sm:max-w-sm">
            <input type="date" value={day} onChange={e => setDay(e.target.value)} aria-label={t.dayChangeBtn} className="h-11 min-w-0 flex-1 rounded-full border border-[#dddddd] px-4 text-[14px]" data-testid={`input-delivery-day-${o.id}`} />
            <button type="button" disabled={!day || busy} className={`${BTN_QUIET} w-auto shrink-0 px-5 disabled:opacity-50`} onClick={save} data-testid={`button-delivery-day-save-${o.id}`}>{t.daySave}</button>
          </div>}
    </div>
  );
}

/** undefined = Crew already holds the supplier's order number; otherwise what to offer in the box: a number named in the order's own text, or nothing. */
const siteNoGuess = (o: SentOrder) => (o.supplierOrderNo ? undefined : /\b[A-Z]{2,}[_-]\d{3,}\b/.exec(o.error ?? "")?.[0] ?? "");

async function resolveOrder(storeId: string, id: string, action: "placed" | "placed_sure" | "placed_phone" | "retry" | "cancel" | "cleared" | "supplier_cancelled" | "candidate_yes" | "candidate_no", t: (typeof T)[Lang], toast: ReturnType<typeof useToast>["toast"], deliverOn?: string | null, noGuess?: string, candidateNo?: string) {
  let reason: string | null = null, orderNo: string | undefined;
  if (action === "placed" && !window.confirm(t.placedAsk)) return; // their order list is read first; it becomes ordered only when it shows there
  if (action === "candidate_yes" && !window.confirm(`Record this order as ordered, under their order ${candidateNo}? Crew will not order it again.`)) return;
  if (action === "placed_phone" && !window.confirm("Did the supplier take this order? It will be recorded as ordered.")) return;
  if (action === "placed_sure" && !window.confirm("Is this order on the supplier's site? It will be recorded as ordered.")) return; // the list could not be read: the owner's word, asked once
  if (action === "cancel" || action === "supplier_cancelled") { reason = window.prompt(action === "cancel" ? t.cancelAsk : t.supCancelAsk)?.trim() || null; if (!reason) return; }
  // the site's number: asked (optional) only when Crew cannot tell it — a number named in the order's own text is used without asking (owner, 2026-12-06)
  if (action === "supplier_cancelled" && noGuess !== undefined) orderNo = noGuess || window.prompt(t.supNoAsk)?.trim();
  try { await apiRequest("PUT", `/api/ordering/${storeId}/orders/${id}/resolve`, { action, reason, deliverOn, orderNo, candidateNo }); if (action === "placed") toast({ title: t.placedOk }); if (action === "placed_sure" || action === "placed_phone" || action === "candidate_yes") toast({ title: "Marked as ordered" }); if (action === "candidate_no") toast({ title: "Noted — this order carries on" }); }
  // pressed at a moment it cannot be done (the list here was a step behind): the plain reason, and the list catches up — never "Couldn't save"
  catch (e: any) { const why = refused(e); toast(why ? { title: why } : { title: t.saveFail, description: e?.message, variant: "destructive" }); }
  finally { await queryClient.invalidateQueries({ queryKey: [`/api/ordering/${storeId}/orders`] }); }
}
/** The server's own sentence when it refused a press (409), else null. */
const refused = (e: any): string | null => { const m = /^409: ([^]*)$/.exec(e?.message ?? ""); if (!m) return null; try { return JSON.parse(m[1]).error || null; } catch { return m[1]; } };
/** B: the last moment Crew tries by itself, as the person reads it — "2:30 pm", with the day when it is not today. */
const untilText = (iso?: string) => { if (!iso) return ""; const d = new Date(iso), day = (x: Date) => x.toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" });
  return `${day(d) === day(new Date()) ? "" : `${d.toLocaleDateString("en-AU", { timeZone: "Australia/Sydney", weekday: "short" })} `}${d.toLocaleTimeString("en-AU", { timeZone: "Australia/Sydney", hour: "numeric", minute: "2-digit" })}`; };
/** B: what the order's card says while the cause is outside Crew — null otherwise. */
const outsideSaid = (o: SentOrder) => outsideText(o.status, o.stop as Outside, o.supplierName, untilText((o.stop as Outside)?.until));
/** Why this order's buttons cannot be pressed right now (the server's WHY_NOT lines) — null when they can. They come back by themselves: the list follows the order. */
export const orderBusy = (o: Pick<SentOrder, "status" | "error" | "onList">): string | null =>
  onListChecking(o.onList) && ["in_cart", "failed", "queued", "placing"].includes(o.status) ? ON_LIST_CHECKING : o.status === "working" ? "Crew is ordering this now" : o.status === "placing" && !o.error ? "Checking with the supplier" : ["cancelling", "clearing"].includes(o.status) ? "This order is being cancelled" : null;

function ResolveButtons({ storeId, order: o, lang, isAdmin, down }: { storeId: string; order: SentOrder; lang: Lang; isAdmin: boolean; /** the ordering computer is silent */ down?: boolean }) {
  const t = T[lang]; const { toast } = useToast();
  // "Try again" sends the order again: only for the store's senders (the sheet is already loaded — same cache). The server checks it too
  const { data: sheet } = useQuery<Sheet>({ queryKey: [`/api/ordering/${storeId}`] });
  const canSend = sheet?.perms.canSend !== false, sorts = <p className="text-[13px] text-[#6a6a6a]" data-testid="text-will-sort">{t.willSort(sheet?.senders ?? [])}</p>;
  // a button that would be refused cannot be pressed, and says why; one press at a time (owner, 2026-12-10)
  const [going, setGoing] = useState(false), byHand = o.status === "cancelling" && !!down, why = byHand ? null : orderBusy(o), off = going || !!why; // byHand: nobody will empty the cart for them — the person does, and says so
  const act = async (a: Parameters<typeof resolveOrder>[2]) => { setGoing(true); try { await resolveOrder(storeId, o.id, a, t, toast, undefined, undefined, o.candidate?.no); } finally { setGoing(false); } };
  // D: their list shows an order Crew did not send — the owner is asked once, above the usual buttons (which stay: nothing waits on the answer)
  const cand = isAdmin && o.candidate && ["queued", "failed", "in_cart"].includes(o.status) ? candidateText(o.candidate, o.supplierName, o.candidate.date && /^\d{4}-\d{2}-\d{2}$/.test(o.candidate.date) ? dayLabel(o.candidate.date) : o.candidate.date) : null;
  // while the question is open nothing sends this order again: Try again is off, with the reason right there (owner, 2026-12-18). Cancel stays
  const held = o.asked && ["queued", "failed", "in_cart"].includes(o.status) ? (isAdmin ? CANDIDATE_WAIT_OWNER : CANDIDATE_WAIT) : null;
  const asked = cand && <div className="space-y-2.5 rounded-2xl bg-[#f7f7f7] px-3.5 py-3 text-[14px] leading-snug text-[#222222] sm:max-w-sm" role="group" data-testid={`block-candidate-${o.id}`}>
    <div className="flex gap-2.5"><CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#B45309]" /><span><b className="block text-[15px] font-semibold">{cand.title}</b>{cand.text}</span></div>
    {cand.lines.length > 0 && <ul className="pl-[30px] text-[13px] text-[#6a6a6a]">{cand.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>}
    <div className="flex gap-2">
      <button type="button" className={`${BTN_QUIET} bg-white disabled:opacity-40`} disabled={going} onClick={() => act("candidate_yes")} data-testid={`button-candidate-yes-${o.id}`}>Yes, this is it</button>
      <button type="button" className={`${BTN_QUIET} bg-white disabled:opacity-40`} disabled={going} onClick={() => act("candidate_no")} data-testid={`button-candidate-no-${o.id}`}>No</button>
    </div>
  </div>;
  const BTN_OFF = "disabled:opacity-40";
  // E: "Ordered on site" was pressed and their order list did not confirm it — said plainly, with the one next step
  const listSaid = onListText(o.onList, o.supplierName, isAdmin), sure = isAdmin && o.onList?.state === "cannot_tell";
  // B: the supplier's site is not answering. While Crew tries by itself the only button is Cancel; once it has stopped, one action — contact the supplier — and the two ways to tell Crew what happened
  if (retryingItself(o.status, o.stop as Outside)) return (
    <button type="button" className={`${BTN_QUIET} ${BTN_OFF} sm:max-w-sm`} disabled={off} onClick={() => act("cancel")} data-testid={`button-order-cancel-${o.id}`}>{t.cancelBtn}</button>
  );
  if (gaveUpOutside(o.status, o.stop as Outside)) {
    const b = sheet?.suppliers.find(x => x.supplierId === o.supplierId), href = b ? contactHref({ whatsapp: b.whatsappLink, phone: b.orderMethod === "sms" ? b.orderTarget : null, email: b.orderEmail }) : null;
    return (
      <div className="flex flex-col gap-2 sm:max-w-sm">
        {href ? <a href={href} {...(href.startsWith("https:") ? { target: "_blank", rel: "noreferrer" } : {})} className={`${BTN_RED} flex items-center justify-center gap-2`} data-testid={`link-contact-supplier-${o.id}`}><Phone className="h-4 w-4" />Contact supplier</a>
          : <p className="text-[13px] text-[#6a6a6a]" data-testid="text-no-contact">No phone number or chat is saved for this supplier in Crew.</p>}
        <div className="flex gap-2">
          {canSend && <button type="button" className={`${BTN_QUIET} ${BTN_OFF} whitespace-nowrap px-2`} disabled={off} onClick={() => act("placed_phone")} data-testid={`button-order-phoned-${o.id}`}>Ordered by phone</button>}
          <button type="button" className={`${BTN_QUIET} ${BTN_OFF}`} disabled={off} onClick={() => act("cancel")} data-testid={`button-order-cancel-${o.id}`}>{t.cancelBtn}</button>
        </div>
      </div>
    );
  }
  if (o.status === "cancel_failed" || byHand) return (
    <button type="button" className={`${BTN_RED} ${BTN_OFF} sm:max-w-sm`} disabled={off} onClick={() => act("cleared")} data-testid={`button-order-cleared-${o.id}`}>{t.cleared}</button>
  );
  // The red action is "Try again". "Ordered on site" records an order as placed, so it is never the prominent button
  // (pressed by habit, an order that was never placed would read as done) — where there is no retry, nothing is red (owner, 2026-12-04).
  return (
    <div className="flex flex-col gap-2 sm:max-w-sm">
      {asked}
      {why && <p className="flex items-center gap-1.5 text-[14px] font-medium text-[#6a6a6a]" role="status" data-testid={`text-order-busy-${o.id}`}><Loader2 className="h-4 w-4 animate-spin" />{why}</p>}
      {!why && listSaid && <div className="flex gap-2.5 rounded-2xl bg-white/70 px-3.5 py-3 text-[14px] leading-snug text-[#222222]" role="status" data-testid={`text-on-list-${o.onList!.state}-${o.id}`}>
        <CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#B45309]" /><span><b className="block text-[15px] font-semibold">{listSaid.title}</b>{listSaid.text}</span></div>}
      {held && !why && <p className="flex gap-1.5 text-[14px] font-medium leading-snug text-[#6a6a6a]" role="status" data-testid={`text-order-held-${o.id}`}><Clock className="mt-0.5 h-4 w-4 shrink-0" />{held}</p>}
      {(o.status !== "placing" || why) && (canSend ? <button type="button" className={`${BTN_RED} ${BTN_OFF}`} disabled={off || !!held} onClick={() => act("retry")} data-testid={`button-order-retry-${o.id}`}>{t.retry}</button> : sorts)}
      <div className="flex gap-2">
        {isAdmin && <button type="button" className={`${BTN_QUIET} ${BTN_OFF} whitespace-nowrap px-2`} disabled={off} onClick={() => act(sure ? "placed_sure" : "placed")} data-testid={`button-order-placed-${o.id}`}>{sure ? "Mark as ordered" : t.placed}</button>}
        <button type="button" className={`${BTN_QUIET} ${BTN_OFF}`} disabled={off} onClick={() => act("cancel")} data-testid={`button-order-cancel-${o.id}`}>{t.cancelBtn}</button>
      </div>
    </div>
  );
}

/** Red band at the top: robot orders not placed yet stay here until a person closes them. */
function NeedsAction({ storeId, lang, robotSeenAt, isAdmin }: { storeId: string; lang: Lang; robotSeenAt: string | null; isAdmin: boolean }) {
  const t = T[lang]; const { toast } = useToast();
  // "Try again" sends the order again: only for the store's senders (the sheet is already loaded — same cache). The server checks it too
  const { data: sheet } = useQuery<Sheet>({ queryKey: [`/api/ordering/${storeId}`] });
  const canSend = sheet?.perms.canSend !== false, sorts = <p className="text-[13px] text-[#6a6a6a]" data-testid="text-will-sort">{t.willSort(sheet?.senders ?? [])}</p>;
  // two phones on one order must agree: while anything here is unsettled the list is read again every 10 s
  const { data: orders = [] } = useQuery<SentOrder[]>({ queryKey: [`/api/ordering/${storeId}/orders`], refetchInterval: q => (q.state.data?.some(o => !["sent", "cancelled"].includes(o.status)) ? 10_000 : false) });
  const [going, setGoing] = useState<string | null>(null);
  const down = !robotSeenAt || Date.now() - Date.parse(robotSeenAt) > 10 * 60_000;
  const again = async (o: SentOrder, drop: boolean) => {
    if (drop && !window.confirm(t.dropAsk)) return;
    setGoing(o.id);
    try {
      const r = await (await apiRequest("POST", `/api/ordering/${storeId}/orders/${o.id}/again`, { drop })).json();
      queryClient.invalidateQueries({ queryKey: [`/api/ordering/${storeId}/orders`] });
      if (r.status === "sent") toast({ title: t.againOk, description: o.supplierName });
      else if (r.status === "failed") toast({ title: t.sendFail, description: r.error, variant: "destructive" });
    } catch (e: any) { queryClient.invalidateQueries({ queryKey: [`/api/ordering/${storeId}/orders`] }); const why = refused(e); toast(why ? { title: why } : { title: t.sendFail, description: e?.message, variant: "destructive" }); }
    finally { setGoing(null); }
  };
  const unsent = (o: SentOrder) => (o.channel === "email" || o.channel === "sms") && o.status === "failed"; // an email / text that did not go out
  const open = orders.filter(o => unsent(o) || o.channel === "robot" && (["failed", "in_cart", "cancel_failed", "placing"].includes(o.status) || (down && ["queued", "working", "cancelling", "clearing"].includes(o.status)) || retryingItself(o.status, o.stop as Outside) || (!!o.asked && o.status === "queued")));
  if (!open.length) return null;
  const calm = open.every(o => retryingItself(o.status, o.stop as Outside)); // B: nothing here needs a person — Crew is trying by itself: said, not alarmed
  return (
    <div className={`space-y-3 rounded-[20px] border-2 p-4 text-[#222222] ${calm ? "border-[#dddddd] bg-[#f7f7f7]" : "border-[#ef4444] bg-[#FBE9E7]"}`} role={calm ? "status" : "alert"} data-testid="banner-needs-action">
      <div className={`flex gap-2 ${calm ? "text-[#222222]" : "text-[#c13515]"}`}>
        {calm ? <Clock className="mt-0.5 h-5 w-5 shrink-0" /> : <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />}
        <div>
          <p className="text-[16px] font-semibold leading-snug">{calm ? `${open.length} order${open.length === 1 ? "" : "s"} not placed yet` : t.needTitle(open.length)}</p>
          <p className="text-[13px]">{calm ? "Crew is still trying. Nothing for you to do." : t.needHelp}</p>
        </div>
      </div>
      {open.map(o => (
        <div key={o.id} className="space-y-2 rounded-2xl bg-white p-4 text-[15px]">
          <p className="font-semibold leading-snug">{o.supplierName} <span className="font-normal text-[#6a6a6a]">· {t.st[o.status as keyof typeof t.st]}</span></p>
          {outsideSaid(o) ? <div className="flex gap-2.5 rounded-2xl bg-[#f7f7f7] px-3.5 py-3 text-[14px] leading-snug" role="status" data-testid={`text-outside-${o.id}`}>
              {o.status === "failed" ? <Phone className="mt-0.5 h-5 w-5 shrink-0 text-[#c13515]" /> : <Loader2 className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-[#6a6a6a] motion-reduce:animate-none" />}
              <span><b className="block text-[15px] font-semibold">{outsideSaid(o)!.title}</b>{outsideSaid(o)!.text}</span></div>
            : o.status === "placing" && !o.error ? null
            : o.status === "queued" ? (down && <p className="text-[14px] font-medium leading-snug text-[#c13515]">{t.robotDown}</p>)
            : o.status === "cancelling" ? <p className="text-[14px] font-medium leading-snug text-[#c13515]">These items are still in the supplier's cart. Take them out on the supplier's site, then tap '{t.cleared}'.</p>
            : ["working", "clearing"].includes(o.status) ? null
            : o.status === "cancel_failed" ? <p className="text-[14px] font-medium leading-snug text-[#c13515]">{o.robotNote ?? ""}</p>
            : o.error && <p className="text-[14px] font-medium leading-snug text-[#c13515]">{o.error}</p>}
          <ul className="text-[13px] text-[#6a6a6a]">{o.lines.map((l, i) => <li key={i}>{l.ordered} × {l.name}</li>)}</ul>
          {o.note && <p className="text-[13px]"><span className="text-[#6a6a6a]">{t.noteLbl}:</span> {o.note}</p>}
          {o.robotShot && <ShotLink href={o.robotShot} label={t.cartShot} className="block text-[13px] underline">{t.cartShot}</ShotLink>}
          {unsent(o) ? (
            <div className="flex flex-col gap-2 sm:max-w-sm">
              {canSend ? <button type="button" className={`${BTN_RED} disabled:opacity-40`} disabled={going === o.id} onClick={() => again(o, false)} data-testid={`button-order-again-${o.id}`}>{t.again}</button> : sorts}
              <button type="button" className={`${BTN_QUIET} disabled:opacity-40`} disabled={going === o.id} onClick={() => again(o, true)} data-testid={`button-order-drop-${o.id}`}>{t.drop}</button>
            </div>
          ) : <ResolveButtons storeId={storeId} order={o} lang={lang} isAdmin={isAdmin} down={down} />}
        </div>
      ))}
    </div>
  );
}

/** Owner only: is Crew's Guni number working (key accepted, texts in the last day), and a test text to the owner's phone. */
function SmsStatus() {
  const { toast } = useToast();
  const { data } = useQuery<{ number: string; key: { ok: boolean; detail: string }; last24h: { sent: number; failed: number } }>({ queryKey: ["/api/sms/status"] });
  if (!data) return null;
  const test = async () => {
    try { const r = await (await apiRequest("POST", "/api/sms/test")).json(); toast({ title: r.ok ? "Test text sent — check your phone" : "Test text failed", description: r.error, variant: r.ok ? undefined : "destructive" }); queryClient.invalidateQueries({ queryKey: ["/api/sms/status"] }); }
    catch (e: any) { toast({ title: "Test text failed", description: e?.message, variant: "destructive" }); }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-xs text-muted-foreground" data-testid="text-sms-status">
      <span>Crew SMS {data.number} · {data.key.ok ? "key OK" : <span className="text-destructive">key not working ({data.key.detail})</span>} · last 24h: {data.last24h.sent} sent{data.last24h.failed ? `, ${data.last24h.failed} failed` : ""}</span>
      <Button size="sm" variant="outline" className="h-7" onClick={test} data-testid="button-sms-test">Send me a test text</Button>
    </div>
  );
}

/** Phone photos are 3-5 MB: shrink to 1200 px JPEG before upload. */
async function shrinkPhoto(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((ok, bad) => { img.onload = ok; img.onerror = bad; img.src = url; });
    const k = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<Blob>((ok, bad) => c.toBlob(b => (b ? ok(b) : bad(new Error("Could not read photo"))), "image/jpeg", 0.82));
  } catch { return file; } // shortcut: odd formats (HEIC on old browsers) upload as-is; server rejects non-JPEG/PNG/WebP
  finally { URL.revokeObjectURL(url); }
}
