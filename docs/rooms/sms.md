# [문자] 작업방 인수인계 노트

작성: 2026-12-03 (옛 "주문·상품" 방에서 넘겨받음). 커밋하지 않은 파일.
이 방의 담당: Crew가 Guni SMS로 보내는 문자(로봇 알림, 공급처 주문 문자, 면접 후 등록 링크 문자)와 Guni 차단 사건.

비밀 값(API 키·토큰·비밀번호)은 이 노트에 없고, 앞으로도 적지 않는다.

---

## 1. 지금 상태 한눈에

- **문자가 안 나간다.** 2026-11-27쯤부터 Railway 서버(유럽)에서 Guni로 보내는 요청이 Guni 입구(AWS 로드밸런서)에서 403으로 막힌다. Crew와 DSMall 둘 다.
- 호주에 있는 이 맥미니에서 같은 요청을 보내면 입구를 통과한다(가짜 키로 시험 → 정상적인 "키 틀림 401" 답).
- Guni에 항의 메일을 보냈고(12-03 11:31), **답은 아직 없다**(12-03 정오 무렵 Gmail 줄기 직접 확인: 메일 4통, 마지막 2통이 우리 것).
- 해결 방법(고정 주소 / 맥미니 / 업체 변경)은 **사장님이 아직 아무것도 정하지 않았다.**
- Crew 문자 기능 코드는 12-02에 운영에 올라가 있다. 차단만 풀리면 그대로 동작할 것으로 보이지만, **실제 문자가 한 통도 나간 적이 없어 끝까지 검증된 적은 없다.**

---

## 2. 사장님 조건 (반드시 지킬 것)

1. **DSMall과 완전히 분리해서 쓴다.** Guni 계정은 DSMall과 같이 쓰지만:
   - Crew 전용 번호 **61485834235** 로만 보내고 받는다.
   - 기본 발신번호 **61425375370**(DSMall, "Jeff" 개인번호)과 계정 웹훅(Receive URL = dsmall.com.au)은 **절대 건드리지 않는다.**
   - DSMall 코드·설정·Railway 프로젝트도 사장님이 따로 허락할 때만 손댄다.
2. **사장님께 가는 알림은 메일이 아니라 문자**로 한다(메일은 바로 못 봄, 12-02 지시).
3. **API 키는 Claude/Aside가 받거나 옮기지 않는다.** 사장님이 직접 Railway에 넣는다.
4. **고정 IP를 우리가 돈 내고 사는 것은 해결책으로 받아들이지 않는다**(12-03 사장님 입장, 항의 메일에 명시). 공지 없는 차단에 대한 설명, 즉시 복구, 보상, 향후 사전 공지를 요구 중.
5. 이 방은 기획방 지시 없이 코드 수정·커밋·푸시·배포, 메일 발송·답장, 문자 발송, Guni·Railway·DSMall 설정 변경을 하지 않는다.

---

## 3. 문자 기능이 어떻게 만들어져 있나

### 보내는 길
- 모든 문자는 `server/sms.ts`의 `sendSms(받는번호, 내용, 종류, 참조)` 하나를 거친다.
  - 주소: `https://api.gunisms.com.au/api/v1/gateway` (POST, Bearer 토큰, 본문 `sender / message / contacts[]`).
  - **보낼 때마다 발신번호를 61485834235로 직접 지정**한다(계정 기본 번호에 기대지 않음). `CREW_SMS_NUMBER` 환경변수로 바꿀 수 있음.
  - 키: Railway StoreManager 서비스의 `GUNI_API_KEY` (Guni App Token 이름 "Crew"). 붙여넣기 실수(빈칸·따옴표·Bearer)는 코드가 걸러 낸다.
  - **하루 60건 한도**(`CREW_SMS_DAILY_CAP`): 충전금을 DSMall과 같이 쓰므로 Crew가 다 써 버리지 않게 하는 안전장치. 시드니 날짜 기준, 성공한 문자만 센다.
  - 호주 휴대폰 번호만 보낸다(`auMobile`이 614XXXXXXXX 꼴로 맞춤).
  - 보낸 것·실패한 것 모두 `sms_log` 표에 남긴다(방향, 번호, 내용, 종류, 참조, 상태, 오류). 표는 `server/bootstrap-migrations.ts`에서 만든다.
  - 절대 예외를 던지지 않고 `{ok:false, error}`로 돌려준다.
- 키 점검: `checkSmsKey()` → `GET /user/token/verify`. 문자를 보내지 않고 키가 받아들여지는지만 본다. 거절되면 누가 답했는지(서버 이름)와 답 원문 앞부분, 키의 "모양"(길이 등, 값은 아님)을 보여 준다.

### 문자를 쓰는 곳 (종류 `kind`)
| 종류 | 무엇 | 어디 |
|---|---|---|
| `robot-alert` | 주문 로봇이 막힘 / 장바구니에 담긴 채 15분 / 로봇 꺼짐 / 취소 실패 → 주문한 직원 + 사장님(ADMIN 전원). 해결될 때까지 30분마다, 밤 10시~아침 6시는 쉼 | `server/orderingStore.ts` `alertRobotOrders`, 5분마다 도는 타이머는 `server/routes.ts`(4684줄 근처) |
| `order` | 주문 방식이 "문자"인 공급처(Pomona, Maru Food, Green Star) 주문서 창의 "문자로 보내기" | `orderingStore.ts` `orderSmsText / previewOrderSms / sendOrderSms`, 주소 `/api/ordering/:storeId/preview-sms`, `/send-sms` |
| `onboarding` | 면접 후 직원 등록 링크 문자(4월에 틀만 있던 것, 이번에 실제 발송 코드가 붙음) | `routes.ts` `/api/candidates/:id/send-form-sms` |
| `test` | 사장님 화면의 "Send me a test text" | `routes.ts` `/api/sms/test` |

### 화면
- `client/src/pages/admin/Ordering.tsx`
  - 주문서 창: 문자 공급처면 미리보기 + "문자로 보내기" 버튼.
  - 맨 아래 `SmsStatus`(사장님만): `Crew SMS 61485834235 · key OK/안 됨 · last 24h: n sent` + 시험 문자 버튼. 주소 `/api/sms/status`.
- 로봇 알림은 문자와 별개로 주문 화면의 **빨간 띠**로도 보인다(문자가 막힌 지금은 빨간 띠만 동작).

### 시험
- `server/sms.check.ts`: 번호 맞춤, 조용한 시간, 주문 문자 문구를 확인하는 작은 자체 점검.

### 아직 없는 것
- **답장 받기는 만들어지지 않았다.** 받는 주소(웹훅)가 코드에 없다. 그런데 화면 문구("공급처 답장도 그 번호로 돌아옵니다")와 주문 문자 끝의 "Please reply here to confirm."은 답장이 Crew로 들어오는 것처럼 써 있다. 지금 공급처가 답하면 Guni 화면(Conversation/History)과 Guni의 Google 시트 연동에만 남고 Crew에서는 안 보인다. → 미결 4번.
- `.env.example`에는 옛 이름(`GUNISMS_API_URL / _KEY / _SENDER_ID`)이 남아 있다. 실제로 쓰는 이름은 `GUNI_API_KEY`(옛 `GUNISMS_API_KEY`도 읽기는 함), `CREW_SMS_NUMBER`, `CREW_SMS_DAILY_CAP`.

---

## 4. Guni 계정 구조 (12-02 Aside로 읽기만 해서 확인, `data/guni_settings.md`)

- 계정 로그인: peter.kang@eatem.com.au. 지원 메일 info@guni.com.au(참조 support-team@gunisms.com), 전화 1300 011 117.
- 번호: 61485834235(전용, 12-02 구매, 월 $15) · 61425375370(Jeff 개인번호, **기본 발신**, DSMall) · 공유번호.
- App Token 3개: zapier, Replit_Dongseo(DSMall), Crew. 토큰별 권한·IP 제한 설정 칸은 없다.
- 웹훅(답장 받는 주소): **계정에 하나뿐**, 지금 dsmall.com.au. 번호 구분은 받은 내용의 receiver 값으로만 가능.
- Reply Settings: 답장 알림은 **번호별로 이메일 지정** 가능(현재 비어 있음).
- 충전금: 계정 하나 공유(12-02 잔액 약 $108.6, 문자 1건 4.5센트). 번호별 한도 없음.
- 하위 계정(Sub-Accounts): 권한 없음, Guni 지원팀에 요청해야 함 → 받으면 충전금·키·답장 주소까지 완전 분리 가능.
- 61485834235가 Sender IDs 목록에 **두 줄**. 청구서는 $16.50 한 건뿐 → 중복 표시로 보이나 다음 달 이중 청구 여부는 미확인(메일·채팅으로 물었고 답 없음).
- API 설정에도, 보안 화면에도 **IP 허용 입력 칸이 없다** → 우리가 스스로 풀 수 없다.

---

## 5. 사건 일지 (시드니 시간)

| 날짜 | 일 |
|---|---|
| 11-26 | Guni History에 DSMall 문자 마지막 발송 기록. 11-27부터 기록 0건(`data/guni_history.txt`). |
| 12-02 오후 | 사장님: "나에게 메일 알림 말고 문자로", "Guni에 번호 하나 새로 만들어 쓰자". 전용 번호 61485834235 구매(06:15 PM 청구 $16.50), App Token "Crew" 생성, Railway에 `GUNI_API_KEY` 입력(사장님이 직접). |
| 12-02 18:28 | 문자 기능 배포(`fe5259e`). 이후 진단용 커밋 3개(`293577a`, `88ec4eb`, `645397b`). |
| 12-02 저녁 | 시험 문자 실패. 상태 줄 "key not working (403)". 진단: 답한 곳이 Guni 프로그램이 아니라 `awselb/2.0`(입구), 키는 41자로 깨끗함, 맥미니에서는 입구 통과 → **키 문제가 아니라 접속 위치 문제**(`data/sms_403.txt`, `sms_status2.txt`, `sms_status3.txt`). |
| 12-02 21:08 | 사장님 "Guni에 문의 먼저" → 첫 문의 메일 발송(제목 "API requests blocked with 403 (awselb) from our cloud server", info@guni.com.au). 고정 IP가 필요하면 알려 달라는 말과 번호 두 줄 문의 포함. |
| 12-03 05:53 | Guni Alex 답장: "IP를 알려 주면 ELB 허용 목록에 넣겠다." 설명·사과 없음. |
| 12-03 09:31 | 예약해 둔 Aside 채팅 문의(Guni 대시보드 안 채팅). **30분간 상담원 답 없음.** 기록 `data/guni-chat-2026-12-03.md`. 채팅창은 열어 둔 채 종료. |
| 12-03 오전 | Railway 요금제 확인: **Hobby**, 유럽(암스테르담), 고정 주소 메뉴 없음(Pro에서만). DSMall 포함 모든 프로젝트가 같은 지역(`data/railway-plan.md`). |
| 12-03 오전 | 사장님: "DSMall도 에러 나면서 안 나가" → DSMall도 같은 403임을 사장님 화면으로 확인. |
| 12-03 오전 | 공지 조사: 메일함(9월 이후), 대시보드 알림, 설정 화면, 도움말 글, 블로그(마지막 글 2026-02), API 문서, 약관 → **어디에도 없음**(`data/guni-notices.md`). SNS는 미확인. 조사 중 Aside가 Guni에서 로그아웃돼 저장된 정보와 휴대폰 인증 코드로 다시 로그인함(설정 변경 없음). |
| 12-03 11:31 | 사장님 뜻에 따라 **항의 메일 발송**(같은 줄기, 참조 support-team@gunisms.com). 요구: ①언제·왜·어디까지 막았나 ②왜 미리 안 알렸나 ③지금 바로 예전처럼 복구 ④보상(최소 문자 크레딧, 영업 손해 문제 제기 권리 유보) ⑤앞으로 사전 메일 공지. 영업일 하루 안 답 요청. "고정 IP 구매는 해결책으로 받아들이지 않음" 명시. |
| 12-03 11:38 | 덧붙임 메일: Guni 계정 로그인 주소가 peter.kang@eatem.com.au임을 알림(그 주소 참조). |
| 12-03 11:32 | 답장 확인 예약 작업 생성(아래 6번). |
| 12-03 | 사장님이 방을 넷으로 나눔. 이 방이 [문자] 담당. |

Gmail 줄기 ID `1a2363815daac931`. Alex 첫 답장 메일 ID `1a2381a69aa240a0`(이미 보고된 것으로 `data/guni-reply-seen.txt`에 적혀 있음).

---

## 6. 예약 작업 (그대로 둔다)

| 이름(taskId) | 설정 | 상태 |
|---|---|---|
| `guni-reply-watch` "Guni 답장 확인 (30분마다)" | `*/30 7-22 * * *` (매일 07:00~22:59, 30분마다) | **켜짐** |
| `guni-support-chat` "Guni 고객센터 채팅 문의 (403 차단)" | 1회, 12-03 09:30 | 실행 끝, 꺼짐 |

- `guni-reply-watch` 내용: Gmail에서 Guni 발신 메일과 위 줄기를 읽고, `data/guni-reply-seen.txt`에 없는 새 메일이 있으면 그 ID를 파일에 적고 한국어로 요약 + 휴대폰 알림. 없으면 "새 답장 없음". 메일 답장·삭제, 설정 변경은 하지 않게 적혀 있다. 설정 파일: `~/.claude/scheduled-tasks/guni-reply-watch/SKILL.md`.
- **Claude 앱이 켜져 있을 때만 돈다.** 사건이 끝나면 꺼야 한다(사장님께 확인 후).
- 주의: 이 작업의 보고는 예약 작업이 여는 별도 대화에 뜬다. 이 방이나 기획방으로 자동 전달되는지는 확인하지 못했다.

---

## 7. 대안별 장단점 (아직 결정 없음)

| 방법 | 좋은 점 | 나쁜 점 / 걸리는 것 |
|---|---|---|
| **A. Guni가 조건 없이 복구** (지금 요구 중) | 돈·작업 0. DSMall도 같이 풀림 | Guni가 들어줄지 모름. 답이 올 때까지 문자 불통 |
| **B. Railway Pro + 고정 주소 → Guni 허용 목록** | Guni가 이미 제안한 길이라 가장 확실하고 빠름(하루 안). DSMall도 같은 방식으로 풀 수 있음 | 월 $20(사용량 $20 포함, 지금보다 약 $15 더 — 정확한 금액 미확인). 켤 때 서버 1~2분 끊김. **사장님이 "받아들이지 않는 해결책"이라고 한 길** — 항의와 모순되지 않게 기획방 판단 필요. 결제는 사장님만 가능 |
| **C. 맥미니가 대신 보내기** | 무료, 바로 가능(맥미니는 지금 통과). 주문 로봇과 같은 구조(대기표) 재사용 | 맥미니가 꺼지면 문자도 끊김 — "로봇이 꺼졌다"는 알림을 문자로 못 보냄. 집 인터넷 주소가 바뀌거나 Guni가 차단을 넓히면 다시 막힘. DSMall은 안 풀림. 맥미니에 키를 사장님이 직접 넣어야 함. 코드 작업 필요 |
| **D. 다른 문자 업체로 이전** | Guni에 휘둘리지 않음. DSMall과 계정까지 완전 분리 가능 | 새 가입·새 번호(공급처·직원에게 번호 다시 알림). Crew 코드는 `server/sms.ts` 한 파일만 바꾸면 되지만 DSMall은 별도 수정 필요. 12-02에 본 후보 ClickSend: 건당 약 7.2센트, 전용 번호 월 $19~21(출처마다 달라 가입 화면 확인 필요). 그 업체가 해외 서버를 막지 않는지도 먼저 확인해야 함 |
| **E. WhatsApp으로 유도** (12-02 사장님 아이디어) | 무료. 공급처별 단톡방에서 직원 모두가 주문·문의를 봄. Aside가 사장님 컴퓨터에서 단톡방을 읽어 정리하기 좋음 | 자동 발송은 어려움(공식 기업용은 단톡방 제한적 — 현재 조건 미확인, 비공식은 계정 정지 위험). 제안했던 방식은 "직원 휴대폰의 WhatsApp을 주문 내용이 채워진 채로 열어 주고 직원이 보내기만 누름". 단톡방은 사장님이 만들어야 하고 직원 번호가 공급처에 보임. **사장님께 가는 로봇 알림 문자는 대신하지 못함** |

참고: 사장님은 12-02에 문자는 "SMS를 기본으로 하되 가능하면 WhatsApp으로 유도"라고 했고, 그 뒤 자동 문자(Guni) 쪽으로 진행했다. E는 공급처 주문에만 해당하는 보완책이다.

---

## 8. 미결 사항

1. **Guni 답장 대기.** 오면 내용에 따라 기획방이 다음 수를 정한다(복구해 주면 시험 문자로 확인 / 계속 IP를 요구하면 B·C·D 중 결정).
2. **해결 방법 결정**(A~E). DSMall은 손님 문자라 더 급하다는 점을 기획방이 알고 있어야 한다.
3. **차단이 풀린 뒤 첫 실제 검증**: 시험 문자 → 로봇 알림 → 공급처 주문 문자. 지금까지 Crew 번호로 나간 문자는 0통.
4. **답장 받기 설계**: 계정 웹훅은 DSMall 것이라 못 씀. 후보 ①Guni Reply Settings에서 61485834235 답장만 Crew가 읽는 메일로 받기(번호별 가능) ②발송 건마다 답장 주소를 지정하는 API(문서로만 확인, 실제 미검증) ③하위 계정으로 완전 분리(지원팀 권한 필요). 정해지기 전까지 화면·문자 문구가 실제와 다르다(3번 "아직 없는 것").
5. **61485834235 두 줄** — 다음 달 이중 청구 여부. Guni에 물었으나 답 없음.
6. **하위 계정 권한 요청** 여부(완전 분리의 정석). 아직 요청 안 함.
7. 공급처 답장이 DSMall 웹훅으로도 갈 수 있는 틈: DSMall은 고객 장부에 없는 번호는 무시(옛 방이 DSMall 코드로 확인). 다만 Crew 문자를 받은 직원이 DSMall 고객이면서 "STOP"이라고 답하면 DSMall에서 수신 거부 처리될 수 있음(가능성 낮음).
8. 매니저 홈에도 빨간 띠, 공급처 마감 1시간 전 긴급 알림(PLAN.md 398줄) — 문자와 맞물린 다음 일감.
9. 사건이 끝나면 `guni-reply-watch` 끄기, `.env.example` 옛 이름 정리.

---

## 9. 주요 파일 위치

- 코드: `server/sms.ts`, `server/sms.check.ts`, `server/orderingStore.ts`(309줄 근처 주문 문자, 455줄 근처 로봇 알림), `server/routes.ts`(469줄 등록 링크 문자, 4645~4701줄 주문 문자·알림 타이머·상태·시험), `server/bootstrap-migrations.ts`(422줄 `sms_log`), `client/src/pages/admin/Ordering.tsx`(539줄 근처 문자 버튼, 808줄 `SmsStatus`).
- 계획 기록: `PLAN.md` 392~393줄(문자 1단계, 답장 받기), 398줄, 411~418줄(문자 주문 초기 메모).
- 조사 기록(`data/`, 커밋 안 함): `guni_settings.md`, `guni_history.txt`, `sms_403.txt`, `sms_status2.txt`, `sms_status3.txt`, `guni-notices.md`, `guni-chat-2026-12-03.md`, `railway-plan.md`, `guni-reply-seen.txt`.
- 커밋: `d226f25`(메일 알림 끔), `fe5259e`(문자 기능), `293577a`·`88ec4eb`·`645397b`(403 진단).
- 옛 대화 원본: `~/.claude/projects/-Users-peter-Projects-MultiStoreManager/33deba2a-…jsonl`(12-02 14:51~12-03 11:32 구간이 문자), 채팅 예약 실행 기록 `6619eeb5-…jsonl`.
- Guni API 문서: https://guniteam.github.io/sms-api/

---

## 10. 이 방이 직접 확인한 것 / 못 한 것

확인함: 커밋·코드·PLAN.md, `data/` 기록, 옛 대화의 사장님 지시, Gmail 줄기(4통, Guni 새 답 없음), 예약 작업 목록과 설정.

확인 못 함:
- 지금 이 순간에도 403인지(문자·요청을 보내지 말라는 지시라 다시 시험하지 않음. 마지막 확인은 12-03 오전 사장님의 DSMall 오류 화면).
- 운영 `sms_log`에 쌓인 실패 기록 건수(운영 DB를 열지 않음).
- Railway 서버가 실제로 어느 클라우드에 있는지: 메일에는 "Google Cloud europe-west4"로 썼고 Railway 화면은 "EU West (Amsterdam)"로 표시. 둘이 같은 곳을 가리키는 것으로 보이나 따로 검증하지 않음.
- Guni가 정확히 무엇을 기준으로 막는지(해외 전체인지, 클라우드 주소인지). Guni가 설명한 적 없음.
- Railway Pro로 올렸을 때 실제 늘어나는 비용, ClickSend 등 다른 업체의 정확한 요금과 해외 서버 허용 여부.
- `guni-reply-watch`의 보고가 기획방까지 전달되는 경로.

---

## 11. WhatsApp 알림 (2026-12-03 기획방 지시로 이 방이 맡음)

### 사장님이 정한 것
- 직원 알림은 **WhatsApp 매장 직원 단톡방**으로 한다. 방식: Aside가 사장님 계정의 WhatsApp Web을 쓴다(사장님 승인).
- 만들 기능(나중, 아직 코드 없음): 주문 날인데 기본 오후 6시(거래처별 조정 가능)까지 Crew에 주문이 없으면 단톡방에 묻는다. 답이 "재고가 많아 건너뜀" 같은 것이면 종료, 새로운 문제면 사장님께 문자. 30분 답이 없으면 한 번 더 묻고, 그래도 없으면 사장님께 알림. 감시 기간에는 주문 성공도 한 줄씩 올린다.
- 단톡방 글 규칙: **모두 영어.** 말머리는 `[Order]` 식. "Crew", "robot", "bot", "automated" 같은 로봇 티 나는 말 금지. 시험 글은 `test`라고만.
- 사장님께 가는 문자는 Guni 차단 때문에 아직 못 나간다.
- **매장 직원 단톡방 이름은 "sushime"** (12-03 사장님이 기획방에 알려 줌). 시험 단계에서는 이 방에 글을 쓰지도, 내용을 읽지도 않는다. 시험 글 `test`는 "메모(나)" 방에만 보낸다.

### 첫 시험 (12-03 12:12~12:13, Aside 요청 1건, 총 54초)
- **로그인: 돼 있음.** QR 화면이 아니라 대화 목록이 바로 떴다. 첫 화면 뜨는 데 약 10초, 검색은 2초 안.
- **`test`는 보내지 않았다.** 이름이 정확히 "메모(나)"인 방이 **0개**였다. 사장님 본인 방으로 보이는 것은 **"Peter Kang (나)"** 라는 이름(WhatsApp 한국어 화면의 기본 이름)으로 1개 있다. 지시가 "정확히 일치하지 않으면 보내지 말 것"이라 멈췄다.
- 그래서 **글이 올라가는지, 최근 글을 읽어 올 수 있는지는 아직 확인 못 함.**
- 팝업 없음(왼쪽 아래 "음성·영상 통화 가능" 안내 띠만 보임, 건드리지 않음). 로그인 풀림 없음. 설정 변경·로그아웃 없음. 다른 대화방은 열지 않음.
- 주의할 점 하나: 방을 이름으로 **검색**하면 다른 방의 이름과 메시지 미리보기가 검색 결과에 같이 뜬다(이번에 연락처 1건과 그룹 1건의 이름이 보였다. 열지는 않음). "다른 방은 읽지 않는다"를 엄격히 지키려면 검색어를 정확한 방 이름으로만 써야 한다.
- 기록 원본: `data/whatsapp-test-2026-12-03.md`.

### 두 번째 시험 (12-03 12:17~12:18, Aside 요청 1건, 총 51초 — 화면 조작만은 약 20초)
- 사장님 승인(기획방 전달): "내 자신방을 말한거였어. 이름이 다르더라도 내방이면 괜찮아 테스트해" → **"Peter Kang (나)" 방**에 시험.
- **성공.** 검색 결과 정확히 1개 → `test` 한 줄을 한 번 보냄 → 오후 12:18에 올라감, 파란 이중 체크(본인 방이라 바로 읽음 표시).
- **최근 글 읽기도 됨.** 방에 글이 2건뿐이라 2줄을 읽음: 12:09 "내방", 12:18 "test" (보낸 사람·시각·내용 모두 읽힘).
- 팝업·로그인 풀림·막힌 점 없음. 다른 대화방("sushime" 포함)은 열지 않음. 검색창 비움.
- 아직 모르는 것: **단톡방에서 다른 사람이 쓴 답**을 읽고 누가 썼는지 구분하는 것(본인 방에는 본인 글만 있어 확인 불가), 사진·음성 답장, 글이 많이 쌓인 방에서 "내 질문 이후의 답"만 골라 읽기.
- 기록 원본: `data/whatsapp-test2-2026-12-03.md`.

### 이 방식을 하루 몇 번 자동으로 돌릴 때의 위험 (시험과 일반 지식 기준, 대부분 미검증)
1. **맥미니·Aside가 켜져 있어야 한다.** 꺼져 있으면 알림이 조용히 안 나간다. 주문 로봇과 같은 약점.
2. **로그인이 풀릴 수 있다.** WhatsApp Web은 휴대폰이 오래 꺼져 있거나(약 2주로 알려짐, 미확인) 사장님이 "연결된 기기"에서 끊으면 풀린다. 풀리면 QR은 사장님만 찍을 수 있어 그때까지 멈춘다. → 매번 로그인 여부를 먼저 보고, 풀렸으면 다른 길로 사장님께 알려야 한다.
3. **엉뚱한 방에 쓸 위험.** 방 이름이 바뀌거나 비슷한 이름이 생기면 틀릴 수 있다. → 이번처럼 "이름이 정확히 1개일 때만 보낸다"를 규칙으로 고정.
4. **사장님 계정으로 나간다.** 직원에게는 사장님이 직접 쓴 글로 보인다. 잘못 나간 글은 사장님 이름으로 남는다.
5. **자동 사용에 대한 WhatsApp 약관.** 개인 계정을 프로그램으로 돌리는 것은 약관상 허용되지 않는 영역이고, 양이 많으면 계정 제한 위험이 있다. 하루 몇 건, 사람이 쓰는 속도면 위험은 낮다고 보지만 **0은 아니고 확인할 방법도 없다.**
6. **Aside와 사장님이 동시에 쓰면 충돌.** 사장님이 WhatsApp Web을 쓰는 중에 Aside가 방을 바꾸면 쓰던 글이 날아가거나 다른 방에 들어갈 수 있다.
7. **답장 읽기는 "그때 가서 열어 보는" 방식.** 실시간으로 받는 게 아니라 Aside가 30분 뒤 다시 열어 읽는다. 한 번에 약 1분, Aside 요청 비용이 든다.
8. **화면이 바뀌면 깨진다.** WhatsApp Web이 화면을 바꾸거나 새 안내 팝업을 띄우면 막힐 수 있다(Aside는 화면을 보고 움직여서 대본보다는 잘 버틴다).

### 사장님 본인에게 급한 알림 보내기 — 후보 (조사만, 시험 발송 안 함)
문제: 사장님 계정으로 사장님 방에 글을 쓰면 본인이 쓴 글이라 휴대폰이 울리지 않는다.

1. **맥미니가 Guni 문자를 대신 보내기 (7번 표의 C).** 호주에 있는 맥미니는 지금도 Guni 입구를 통과한다. 진짜 문자라 확실히 울린다. 필요한 것: 코드 작업(대기표 + 맥미니 발송), 맥미니에 키를 사장님이 직접 넣기. 약점: 맥미니가 꺼지면 같이 끊김. Guni 항의와는 별개로 쓸 수 있는 임시 길.
2. **맥미니의 "메시지" 앱으로 아이메시지 보내기.** 맥미니가 사장님 Apple 계정으로 로그인돼 있으면 추가 비용 없이 보낼 수 있다. 다만 **본인에게 보낸 아이메시지가 휴대폰에서 울리는지는 미확인**이고, 맥미니의 메시지 앱 로그인 상태도 확인하지 않았다.
3. **알림 전용 앱(Pushover, ntfy 등).** 사장님 휴대폰에 앱을 하나 깔면 Crew 서버가 바로 알림을 울릴 수 있다. Guni와 무관하고 서버 위치 제한도 없는 것으로 알려져 있다(미확인). Pushover는 한 번 약 US$5(정확한 값 미확인), ntfy는 무료. 필요한 것: 사장님 앱 설치, 작은 코드 작업.

참고로 안 되는 것: Crew 앱 자체의 휴대폰 알림(푸시)은 코드에 없다. WhatsApp에서 사장님을 울리려면 **사장님 것이 아닌 다른 번호의 WhatsApp 계정**이 보내야 하는데, 새 번호·새 계정이 필요해 일이 커진다.

### 다음에 필요한 것
- (끝) 본인 방 시험: 글 올리기·최근 글 읽기 확인됨. 앞으로 시험 방은 "Peter Kang (나)".
- 단톡방에서 다른 사람 답 읽기 시험: "sushime"에 바로 하기 전에, 사장님과 직원 한 명만 있는 시험용 단톡방에서 먼저 해 보는 것을 권함(기획방·사장님 결정 필요).
- 사장님께 가는 급한 알림 길 결정(위 후보 1~3).

---

## 12. 문자 복구 준비 (2026-12-03 오후, 조사만 — 결제·설정·메일·코드 변경 없음)

사장님 지시(기획방 전달): "우리가 업그레이드를 하던, 다른 업체를 찾던 해서라도 최대한 빨리 어떻게든 해결해야 하는 문제야."
- "고정 주소 구매는 받아들이지 않는다"는 입장은 **풀었다.** 가장 빠른 길을 원한다. 항의·보상 요구는 별개로 유지.
- 사장님 알림용 전용 앱은 보류.
- 2번 조건 4와 7번 표 B의 "사장님이 받아들이지 않는 길"이라는 설명은 이 시점부터 옛 내용이다.

### B. Railway Pro + 고정 주소 → Guni 허용 목록 (권하는 길)

**확인된 사실** (출처: Railway 공식 문서 https://docs.railway.com/reference/static-outbound-ips , https://docs.railway.com/reference/pricing/plans , https://railway.com/pricing , Railway 화면 읽기 `data/railway-pro-check-2026-12-03.md`)
- 고정 나가는 주소(Static Outbound IPs)는 **Pro에서만** 켤 수 있다. 지금(Hobby) 화면에는 그 항목이 아예 없다.
- 켜는 곳: 서비스 → Settings → Networking → "Enable Static IPs" → **재배포해야 적용**.
- **서비스마다 따로 켠다.** StoreManager와 DSMall 각각.
- 주소는 **3개**(IPv4)가 나오고 셋에 나눠서 나간다 → **3개 모두** Guni에 알려야 한다.
- 우리만 쓰는 주소가 아니다. 같은 지역의 다른 Railway 고객과 **같이 쓸 수 있다**(전용 주소 상품은 없음).
- 주소는 "영구"라고 설명돼 있고 재배포해도 유지된다. **지역을 바꾸면 주소가 바뀐다.** 다만 Railway가 2026년 7월에 옛 방식 주소를 새 방식으로 강제로 옮긴 전례가 있어, 절대 안 바뀐다는 보장은 아니다.
- 추가 요금 없음(Pro에 포함 — Railway 공식 계정의 포럼 답변 기준, 문서에는 요금 언급 자체가 없음).
- 부작용 하나: 고정 주소를 켠 서비스는 "쉬는 시간에 잠들기(Serverless)" 기능이 안 될 수 있다(우리 서비스가 이 기능을 쓰는지는 미확인).

**비용** (Railway 화면에서 읽은 실제 숫자)
- Hobby: 월 $5에 사용량 $5 포함. Pro: 월 $20에 사용량 $20 포함. **워크스페이스 전체에 한 번**(프로젝트 5개여도 $20 한 번, 사람 수 무관).
- 우리 사용량: 지난달 $23.37, 그 전달 $18.94, 이번 달 예상 $24.37. 즉 이미 월 $19~24를 내고 있다.
- Pro에서는 "사용량이 $20 넘으면 사용량만큼, 안 넘으면 $20". → **늘어나는 돈은 월 $0~1 수준**(지난달 기준 $0, 그 전달 기준 약 $1). 옛 방이 말한 "월 $15 더"는 틀렸다.
- 사용 단가는 요금제와 무관하게 같은 표(공식 표가 하나뿐이라는 점에서 추정).
- 달 중간에 올리면 날짜만큼 나눠 계산한다(Railway 직원의 포럼 답변 기준).

**다른 프로젝트에 생기는 영향**
- 올리는 즉시 적용되고, 올리는 것 자체로 서비스가 재배포된다는 내용은 어디에도 없다(단, "안 된다"고 명시한 공식 문장도 못 찾음).
- 끊김은 **고정 주소를 켜는 서비스만**, 재배포하는 동안 생긴다. 길이는 공식 수치 없음(평소 배포와 같다고 보면 1~2분 안팎 — 추정).
- ans, Spoiltdogs, 3355_DB는 건드리지 않는다.

**순서표**

| # | 누가 | 무엇 | 걸리는 시간 |
|---|---|---|---|
| 1 | **사장님** | Railway → Settings → Plans → "Upgrade to Pro" 결제 | 2~3분 |
| 2 | 우리(Aside, 기획방 지시 후) | StoreManager 서비스에서 "Enable Static IPs" 켜고 재배포 → 주소 3개 읽기 | 5분, Crew 1~2분 끊김 |
| 3 | 우리(**사장님이 DSMall을 따로 허락한 경우만**) | DSMall 서비스에서 같은 작업 → 주소 읽기 | 5분, DSMall 1~2분 끊김(손님 적은 시간 권장) |
| 4 | 우리 → **사장님 확인 후 발송** | 주소를 넣은 Guni 답장 초안 작성 → 사장님이 보내기 | 5분 |
| 5 | Guni | 허용 목록에 넣기 | **모름**(첫 답장은 약 9시간 뒤에 왔음). 급하면 사장님이 1300 011 117로 전화 |
| 6 | 우리 + 사장님 | 아래 "복구 뒤 확인" | 10분 |

우리 쪽 준비는 **30분 안**에 끝난다. 전체 시간은 Guni가 얼마나 빨리 넣어 주느냐에 달렸다.

**위험과 모르는 것**
- 두 서비스가 같은 주소 3개를 받는지 다른 주소를 받는지 모른다 → 둘 다 켠 뒤 화면에 나온 것을 **전부** 보낸다(최대 6개).
- Guni가 "여럿이 같이 쓰는 주소"라는 이유로 거절할 가능성. 거절 전례는 모르고, Alex는 조건 없이 "IP를 달라"고 했다. 메일에 미리 밝혀 둔다.
- Railway가 나중에 주소를 바꾸면 다시 막힌다 → 문자 상태 줄(`key not working`)로 알 수 있다.
- 내려가기(Pro → Hobby)는 다음 청구 주기부터 적용. 내려가면 고정 주소도 사라진다.

**Guni에 보낼 메일 초안 문구** (영어, 같은 메일 줄기에 회신. 받는 곳 info@guni.com.au, 참조 support-team@gunisms.com · peter.kang@eatem.com.au. **Gmail 초안은 아직 만들지 않음.** 주소는 빈칸)

```
Subject: Re: API requests blocked with 403 (awselb) from our cloud server

Hi Alex,

To get our customer messages flowing again as quickly as possible, here are the outbound IP addresses of our servers. Please whitelist all of them on your load balancer today:

Server 1 (Crew):     [IP 1], [IP 2], [IP 3]
Server 2 (DS Mall):  [IP 4], [IP 5], [IP 6]

Both servers call https://api.gunisms.com.au/api/v1/ with App Tokens from the account registered under peter.kang@eatem.com.au. These are static outbound addresses provided by our hosting platform (Railway, Amsterdam region); outbound traffic is balanced across them, so all of them need to be allowed.

Please reply to confirm once this is done, so we can test straight away.

To be clear, sending these addresses is only to stop the disruption. It does not withdraw anything in my previous email. I still expect answers to the questions I raised there: when and why this block was introduced, why customers were not notified, compensation for the period our messages could not be sent, and confirmation that future changes to API access will be announced in advance.

I also still need an answer about the duplicate entry for 61485834235 in our Sender ID list.

Regards,
Peter Kang
```
(DSMall에 고정 주소를 켜지 않으면 Server 2 줄을 뺀다.)

**복구 뒤 확인 순서**
1. Crew: 주문 화면 맨 아래 문자 상태 줄이 `key OK`로 바뀌는지(문자를 보내지 않는 점검).
2. Crew: 사장님이 "Send me a test text" → 사장님 휴대폰에 61485834235 번호로 도착하는지.
3. Crew: 로봇 알림 — 실제 로봇 주문 문제가 생길 때 오는지 지켜본다(일부러 문제를 만들지는 않음. 필요하면 [주문 로봇] 방과 상의).
4. Crew: 거래처 주문 문자 — 실제 주문이 있을 때 매니저가 Pomona/Maru/Green Star 중 한 곳에 보내고, 거래처가 받았는지 확인. 답장이 Crew에 안 보인다는 점(미결 4번)을 매니저에게 미리 알린다.
5. **DSMall: 사장님이 직접** — 시험 주문이나 인증번호 문자가 손님 휴대폰(본인 번호)으로 오는지. 우리는 DSMall 코드·화면을 건드리지 않는다. Guni History 화면에서 61425375370 발신 기록이 다시 쌓이는지는 Aside로 읽기만 해서 도울 수 있다.
6. 11-27 이후 못 나간 DSMall 문자(주문·입금 안내)를 다시 보낼지는 사장님 판단.

### D. 다른 문자 업체 (예비 조사, 가입·호출 시험 없음)

| | ClickSend | Twilio | Sinch MessageMedia |
|---|---|---|---|
| 보내는 값(호주 휴대폰) | 7.2센트(AUD, GST 별도) | 약 5.2센트(통화 표시 없음, 미국 달러로 보임) | 선불 8센트 / 요금제는 7.9센트 |
| 받는 값 | 무료 | 약 0.75센트 | 무료 |
| 전용 호주 번호 | 월 $19 또는 $29(같은 쪽에 두 값, **어느 쪽인지 미확인**) | 월 $8.25(통화 미표시) | 요금제에 1개 포함 |
| 기본료·약정 | 없음(충전식) | 없음(쓴 만큼) | 월 $45부터, **12개월 약정** |
| 답장 받기(웹훅) | 됨 | 됨 | 됨(유료 "Enterprise webhooks $500/월"과 같은 것인지 미확인) |
| 해외 서버 차단 | 문서에 제한 없음 | 문서에 제한 없음 | 문서에 제한 없음 |
| 가입~첫 발송 | 사업자명·호주 주소 입력 후 번호 즉시 발급(계정 심사 기간 미확인) | 사업자 서류 심사 보통 3영업일 이내 | 14일 체험, 번호 직접 발급(소요 미확인) |
| 맞는 정도 | **예비 1순위** | 싸지만 서류 심사 | 하루 수십 건에는 과함 |

- 호주 "발신자 이름 등록제"(2026-07-01 시행)는 **숫자 번호로 보내면 해당 없음**(https://business.gov.au/news/new-rules-for-businesses-sending-text-messages). 전용 번호를 쓰면 등록 대기가 없다.
- "해외 서버 차단 없음"은 **문서에 제한이 안 보인다는 뜻일 뿐**이다. 실제로 Railway에서 통과하는지는 가입해서 호출해 봐야 안다.
- 출처: https://www.clicksend.com/au/pricing/au · https://help.clicksend.com/en/articles/43652-australia-61 · https://www.twilio.com/en-us/sms/pricing/au · https://www.twilio.com/en-us/guidelines/au/regulatory · https://sinch.com/engage/pricing/?country=au · https://sinch.com/legal/policies-statements/australia-policies-statements/critical-information-summary/
- 옮길 때의 일: 새 번호라 거래처·직원에게 번호를 다시 알려야 한다. **DSMall은 별도 수정**이 필요하다(우리 담당 아님).

**"Crew는 `server/sms.ts` 한 파일만 바꾸면 된다"는 말 — 코드로 다시 확인, 맞다.**
- Guni 주소·키·요청 형식은 `server/sms.ts`에만 있다. 다른 파일은 `sendSms / checkSmsKey / smsConfigured / quietHours / CREW_SMS_NUMBER`만 가져다 쓴다(`server/routes.ts` 64줄).
- 함께 바꿀 것: Railway 변수(새 키, `CREW_SMS_NUMBER`), 주석 몇 줄. 화면의 번호 표시는 서버 값을 받아 쓰므로 자동으로 바뀐다.
- 답장 받기는 어느 업체든 새로 만들어야 한다(지금도 없음).

### 권하는 길
1. **B를 바로 진행.** 돈이 거의 더 들지 않고, Guni가 이미 받겠다고 한 방식이며, DSMall까지 같은 방법으로 풀린다. 우리 쪽 준비는 30분.
2. Guni가 영업일 하루 안에 허용 목록에 넣지 않거나 거절하면 **ClickSend로 Crew 먼저 이전**(D). 그때 DSMall은 따로 판단.
3. 맥미니 대신 보내기(C)는 B가 막힐 때의 임시 다리로 남겨 둔다.

### 이번 조사에서 확인하지 못한 것
- Pro로 올리는 것 자체가 돌고 있는 서비스에 영향을 주는지(공식 문장 없음). 고정 주소를 켤 때 끊기는 정확한 시간.
- StoreManager와 DSMall이 같은 주소를 받는지.
- Guni가 "같이 쓰는 주소"를 받아 주는지, 넣어 주는 데 걸리는 시간.
- "Upgrade to Pro"를 누른 뒤 나오는 결제 확인 화면의 문구(누르지 않음).
- ClickSend 번호 월세($19/$29), Twilio 통화 단위, 각 업체의 계정 심사 기간, 실제로 Railway에서 호출이 통과하는지.
- Railway 문서 조사는 요약 도구를 거쳐 읽었다. 짧은 인용은 그 도구가 돌려준 문구다.

---

## 13. Guni 임시 복구 (2026-12-03 오후)

### 무슨 일
- **12-03 12:23** Guni의 Ruben(Account Executive, ruben@gunisms.com)이 같은 메일 줄기에 답장(메일 ID `1a2397fbaf3e17c3`, 이 방이 Gmail에서 직접 확인). 요지: 사과 / "계정 접근을 **임시로** 열었다" / 오늘 선의 표시로 **문자 500건 크레딧** 추가 / "고정 나가는 IP를 마련해 최대한 빨리 알려 달라, 허용 목록에 넣어 재발을 막겠다".
- 답하지 않은 것: 언제·왜 막았는지, 왜 공지가 없었는지, 앞으로 사전 공지를 하겠다는 약속, 번호 두 줄 문제.

### 이 방이 확인한 것 (12-03 12:37~12:50, 문자 발송 없음, Aside로 읽기만 — `data/guni-restore-check-2026-12-03.md`)
- **Crew 운영 서버의 403은 사라졌다.** 주문 화면 맨 아래 상태 줄: `Crew SMS 61485834235 · key OK · last 24h: 0 sent, 1 failed`. 어제는 `key not working (403 …awselb/2.0…)`였다. ("1 failed"는 어제의 시험 실패 기록.)
  - 이 점검은 Railway 서버가 Guni에 "이 키 맞나요"만 묻는 요청이다. 입구 통과 + 키 인정까지 확인된 것이고, **실제 문자가 나가는지는 아직 아니다.**
- **500건 크레딧은 아직 안 들어왔다.** 잔액 $108.605, SMS 2,413건, MMS 278건 — 12-02와 똑같다. 오늘 날짜 거래 항목 없음. (Guni는 "오늘 중"이라고 했다.)
- Guni 발송 기록 맨 위는 여전히 11-26. 복구 뒤 DSMall이 보낸 문자는 아직 없다(주문·인증이 없었을 수도 있음).
- `guni-reply-watch`: `data/guni-reply-seen.txt`에는 아직 Alex의 첫 답장 ID 한 줄뿐이다. **Ruben의 답장은 아직 "본 것"으로 처리되지 않았다** → 다음 실행 때 새 답장으로 보고할 것이다(중복 보고 1회 예상, 문제는 아님). 예약은 그대로 켜 둠, 파일도 건드리지 않음.

### DSMall 확인 방법 (우리는 건드리지 않음)
- 사장님이 DSMall에서 본인 번호로 인증번호 문자나 시험 주문을 해 보고 문자가 오는지 확인.
- 또는 Guni History 맨 위에 61425375370 발신의 새 기록(11-26 이후 날짜)이 생기는지를 Aside로 읽기만 해서 확인.
- DSMall 서버가 Crew와 같은 Railway 지역이라 같이 풀렸을 가능성이 높지만, Guni가 "계정" 단위로 풀었는지 "주소" 단위로 풀었는지 몰라 **확인 전에는 추정**이다.

### "임시"의 뜻 — 고정 주소는 여전히 필요
- Guni는 언제까지 열어 두는지 말하지 않았다. 다시 닫히면 예고 없이 또 끊긴다. → 12번의 B(Railway Pro + 고정 주소)는 그대로 진행을 권한다. 비용은 월 $0~1 수준.
- 다시 막히면 알 수 있는 곳: 주문 화면 맨 아래 상태 줄이 `key not working`으로 바뀐다. (사장님께 자동으로 알려 주는 장치는 없다 — 문자가 막힌 것을 문자로 알릴 수 없으므로.)

### Guni에 보낼 회신 초안 문구 (12번의 초안을 대신함. 영어, 같은 줄기에 회신. 받는 곳 ruben@gunisms.com · info@guni.com.au, 참조 support-team@gunisms.com · peter.kang@eatem.com.au. **Gmail 초안은 아직 만들지 않음.** 주소는 빈칸)

```
Subject: Re: API requests blocked with 403 (awselb) from our cloud server

Hi Ruben,

Thank you for the apology, for re-enabling access, and for the 500 SMS credits. I can confirm our server is reaching your API again.

As requested, here are the static outbound IP addresses of our servers. Please add all of them to your whitelist and confirm once done:

Server 1 (Crew):     [IP 1], [IP 2], [IP 3]
Server 2 (DS Mall):  [IP 4], [IP 5], [IP 6]

Both servers use App Tokens from the account registered under peter.kang@eatem.com.au. Outbound traffic is balanced across these addresses, so all of them need to be allowed. Please keep the temporary access in place until you have confirmed the whitelist is active, so there is no second interruption.

Two things from my earlier email are still unanswered, and I would appreciate a short reply on each:
1. When was this block introduced, and why?
2. Why were customers not told in advance, and will you confirm that future changes to API access will be announced by email beforehand?

Also, our Sender ID list still shows 61485834235 twice although we bought it once. Please confirm we will be billed for it only once.

Regards,
Peter Kang
```
(DSMall에 고정 주소를 켜지 않으면 Server 2 줄을 뺀다. 크레딧이 그때까지 안 들어와 있으면 첫 문장의 크레딧 감사 부분을 "아직 계정에 보이지 않는다"로 바꾼다. 보상이 500건으로 충분한지는 사장님 판단 — 초안은 추가 보상을 요구하지 않는다.)

### 다음 순서
1. (기획방이 사장님 승인 후 지시) 사장님 휴대폰으로 **시험 문자 1건** — 실제 발송 첫 검증.
2. 사장님: Railway Pro 결제 → 우리: 고정 주소 켜기 → 위 초안에 주소 넣어 사장님이 발송(12번 순서표).
3. 500건 크레딧이 들어왔는지 나중에 한 번 더 읽기.
4. DSMall 문자 확인(사장님).

### 첫 실제 문자 발송 — 성공 (12-03 12:42, 사장님 승인 "보내", 기획방 전달)
- 보내기 전 상태 줄: `key OK · last 24h: 0 sent, 1 failed` → 403 없음 확인 후 진행.
- 12:42:32 주문 화면의 "Send me a test text" 버튼을 **한 번** 누름(Aside). 받는 곳은 Crew에 등록된 사장님(로그인한 관리자) 휴대폰 번호 한 곳. 화면 알림: `Test text sent — check your phone`.
- 내용은 `test`가 아니라 앱에 정해져 있는 시험 문구다: "[Crew] Test text from Crew's own number. Replies to this number will come back to Crew." (코드를 고치지 말고 기존 기능을 쓰라는 지시라 그대로 둠.)
- 새로고침 뒤 상태 줄: `last 24h: 1 sent, 1 failed`.
- **Guni 발송 기록:** 03/12/2026 12:42:33 PM, 발신 **61485834235**, 1파트, SENT → 약 1분 뒤 **DELIVERED**. DSMall 기본 번호(61425375370)로 나가지 않았다.
- 이로써 Crew 번호로 나간 첫 문자. Railway(유럽) → Guni → 휴대폰까지 길이 확인됨. 사장님이 실제로 받았는지는 기획방이 여쭘.
- 기록 원본: `data/sms-test-2026-12-03.md`.
- 남은 검증: 로봇 알림, 거래처 주문 문자(실제 상황에서), 답장이 어디로 가는지(시험 문구가 "답장이 Crew로 돌아온다"고 하지만 아직 받는 길이 없다 — 미결 4번).
