# 주문 로봇 ↔ 서버 계약 — 제안 B·C·D·E·F (2026-12-10, 주문 로봇 작업방)

사장님 규칙: 보이는 버튼은 눌러도 안전하거나, 이유와 함께 꺼져 있어야 한다. 주문이 멈추는 일은 없어야 한다.
감사 표와 제안 전문은 이 문서 맨 아래 부록. 나눈 경계: **로봇 방** = `robot/**`, `server/robotWatch.ts`, `/api/robot/*` 주소 / **주문 화면 방** = 화면, `server/orderingStore.ts`, `server/orderAuto.ts`.

아래에서 "내가 쓴다" = 로봇 방 코드가 값을 써 넣는다, "읽는다/정한다" = 주문 화면 방이 그 값을 보고 화면·상태를 정한다.
새 칸은 모두 `purchase_orders`의 jsonb이고 없으면 `null`. 로봇 방은 이 칸들만 쓰고 **주문의 `status`는 바꾸지 않는다**(예외는 이미 있는 것: `pressing`, `placeResult`, `settle`, `alreadyOrdered`).

> **만든 상태 (2026-12-10 저녁)**: B(`outside`·`cause`·`said`)와 E(`askOnList`, `site_check`)와 D(`site_candidate`)는 이 문서대로 들어갔다. 두 칸은 서버가 시작할 때 스스로 생긴다(`bootstrap-migrations.ts`). 시험은 버리는 임시 DB(`server/onList.dbcheck.ts`)와 `robot/sites/check.test.mjs`뿐 — 실제 주문·실제 읽기에서는 아직 안 돌았다. C와 F는 로봇이 바꿀 것이 없다(아래 표가 답).
> 문서와 다른 점 하나: `cause`에 맞는 말이 없으면 `"timeout"`으로 온다("did not load", "did not open" 포함).

## E — "이 주문이 그쪽 주문 목록에 있나?" (읽기만, 아무것도 누르지 않음)

- **묻기**: `askOnList(orderId: string): Promise<SiteCheck>` (`server/robotWatch.ts`에서 내보냄). "Ordered on site"를 눌렀을 때 주문 화면 방이 부른다. 몇 번 불러도 된다(이미 대기 중인 읽기가 있으면 새로 만들지 않음).
- **답**: `purchase_orders.site_check`
  ```ts
  type SiteCheck = {
    state: "asked" | "found" | "not_found" | "cannot_tell";
    askedAt: string;            // ISO
    at?: string;                // 답이 난 시각
    reads?: number;             // 물은 뒤 성공한 읽기 횟수
    no?: string; total?: number | null; delivery?: string | null;   // found일 때: 그쪽 주문 번호 등
    why?: string;               // cannot_tell·not_found일 때 한 줄 (영어, 직원에게 보여도 되는 말)
  };
  ```
  - `asked`: 읽기를 걸어 둠. 로봇이 켜져 있으면 보통 1분 안에 답이 난다. 화면: "Checking the supplier's order list…".
  - `found`: 목록에 이 주문이 있다 — 이 주문이 만들어진 뒤 처음 보인, 그날 이후 날짜의, 다른 Crew 주문 것이 아닌, 취소되지 않은 줄이 **정확히 하나**이고 품목이 같다(품목이 안 나오는 목록 = Pearl은 그런 줄이 하나면 인정). → 주문 화면 방이 `sent`로 확정하고 `supplier_order_no`에 `no`를 넣는다.
  - `not_found`: 읽기는 됐고 맞는 줄이 없다. `reads`가 올라간다. 같은 주문을 다시 `askOnList` 하면 다음 읽기를 건다. 추천: `reads >= 2`(5분 간격)면 "Not on their order list"로 되돌림.
  - `cannot_tell`: 목록을 읽을 수 없음(로그인 일시정지, 사이트 다운, 이 사이트는 목록 대본 없음), 또는 맞는 줄이 둘 이상. `why`에 이유. → 사람(사장님)이 정함.
- 읽기 한도: 사람이 건 읽기(`manual`, `on-site`)는 하루 한도에 안 들어간다. 사이트당 한 번에 하나.
- 주문 목록 대본이 있는 사이트: `pearl`, `nippon`, `unleashed`, `greenstar` 전부.

## B — 원인이 Crew 밖인 실패

- **표시**: 실패 결과의 `stop_reason`(= 주문 목록의 `stop`)에 두 칸이 더 온다.
  ```ts
  outside?: true;                                    // 원인이 Crew 밖: Crew에서 바꿀 것이 없고, 나중에 다시 하면 될 수 있다
  cause?: "certificate" | "timeout" | "http" | "network" | "browser";   // outside일 때
  ```
  `outside: true`는 지금의 `reason: "site_down"`, `who: "retry"`, `ordered: "no"`에만 붙는다. `said`에 사이트·브라우저가 한 말 첫 줄.
- **`outside`가 아닌 것(사람이 필요)**: `login`(거절 — 계속 시도하면 계정이 잠긴다. 두 번 거절이면 사이트 로그인 일시정지), `delivery_address`, `cart_stuck`, `not_found`, `payment_screen`, `unknown_screen`, `unclear` 등 나머지 전부.
- **서버가 할 일(주문 화면 방, `robotResult`)**: `why.outside`면 3번 뒤 `failed`로 보내지 말고 `queued`로 두고 `next_try_at`을 10~15분 뒤로, **마감 30분 전**까지. 그 뒤 `failed` + "Phone the supplier" 한 가지. 로봇은 달라지는 것이 없다 — 재실행은 `job.again` 규칙(목록 먼저, 누르기는 주문당 한 번, 불분명은 다시 안 누름)으로 안전하다.
- 로봇 컴퓨터가 꺼져 있는 경우는 로봇이 알릴 수 없다 → 서버의 `order_robot_heartbeat`(지금도 있음)로 판단.

## C — 열린 주문에 새 품목을 합칠 때 (서버가 `purchase_order_lines`를 바꾼 뒤 `queued`로)

로봇은 일감을 잡는 순간의 줄을 받는다. 그 뒤 바뀐 줄은 그 실행에 반영되지 않는다.

| 주문 상태 | 합칠 수 있나 | 로봇이 하는 일 |
|---|---|---|
| `queued`, `failed`(장바구니 전) | 된다 | 평소 실행: 장바구니를 주문과 같게 만든다 |
| `in_cart` | 된다 — 줄을 바꾸고 `queued`로 | 모자란 것만 더 담는다. 수량이 **줄었거나** 주문에 없는 물건이 있으면 장바구니를 통째로 비우고 다시 담는다. 대조 후 (자동 주문이면) 한 번 누름 |
| `working`, `clearing`, `cancelling` | **안 된다(잠깐)** | 줄을 바꾸지 말 것. 그 상태가 끝난 뒤 합친다 |
| `placing`(누른 뒤 확인 중) | **안 된다** | 줄을 절대 바꾸지 말 것 — 목록 대조가 이 줄로 한다 |
| `sent` | **안 된다** | 따로 두 번째 주문이 되어야 한다 |

같은 날 두 번째 주문을 사이트가 받는지 — **본 것만**:
- Pearl: 받는다(주문 기록에 같은 날 두 건: 19 Nov `PSF_65867`·`PSF_65868`, 20 Nov 두 건).
- Nippon, Escalate, Green Star: **본 적 없음.** 모른다.
"더 담기"가 실제 사이트에서 돈 적: 네 곳 모두 빈 장바구니에 처음 담는 것만 실제로 돌았다. 이미 찬 장바구니에 더 담기는 가짜 화면 시험만.

## D — Crew가 넣지 않은 새 주문이 목록에 보일 때

- 읽을 때마다 내가 쓴다: 같은 사이트에 **열린 Crew 주문**(`queued`·`failed`·`in_cart`)이 있고, 그 주문이 만들어진 뒤 처음 보인·그날 이후 날짜의·다른 Crew 주문 것이 아닌·취소 아닌 줄이 있는데 **품목이 다르면** → 그 열린 주문의 `site_candidate`
  ```ts
  type SiteCandidate = { no: string; date: string; total: number | null; lines: { code: string; qty: number }[] | null; seenAt: string; answer?: "no" };
  ```
- 주문 화면 방: 사장님에게 한 번 묻는다("… shows an order Crew did not send. Is it this order?"). Yes → `sent` + `supplier_order_no = no`. No → `site_candidate.answer = "no"`(그 번호는 다시 제안하지 않는다).
- 품목이 같은 경우는 묻지 않는다: 다음 실행 때 `alreadyOrdered`가 자동으로 "주문됨" 처리(92d89e9).
- 열린 주문이 둘 이상이면 가장 최근 것에만 쓴다.

## F — 다시 돌릴 때 도착일 다시 계산

- 로봇은 `job.expectDay`를 받은 대로 쓴다. 계산은 `orderingStore.ts`(주문 화면 방): **사람의 Try again과 자동 재시도 모두**에서 `expect_day`를 지금 시각 기준으로 다시 계산해 저장해야 한다. 지금은 옛 날짜가 남아 Pearl 달력에서 또 멈춘다.
- 로봇이 주는 것: 멈출 때 `stop.day = { asked: 옛 도착일, offered: [사이트의 가장 빠른 날], site: 그 날 }` — 다시 계산한 값과 `site`가 같으면 재실행이 통과한다.

## 그대로인 규칙
주문 버튼은 주문당 한 번, 스크립트가 누른다 / 불분명은 다시 누르지 않고 주문 목록으로 정한다 / 시험·예행 주문 없음 / 로그인 정보는 서버가 낸 일감에만 / Pearl 인증서 예외는 12월 17일 끝.

---

# 부록 — 버튼 감사 (2026-12-10, 코드와 그날 로그 기준)

○ 안전 / △ 해는 없지만 헷갈림 / ✕ 잘못·중복 주문 가능 / ● 주문을 잃을 수 있음

| 상황 | 그날 일어나던 일 | 판정 |
|---|---|---|
| Try again 한 번 (`failed`·`in_cart`) | `queued`로, 로봇이 한 번 실행. 장바구니는 모자란 것만 담음 | ○ |
| Try again 두 번 / 두 휴대폰 | 첫 번째만 먹음. 두 번째는 거절 → "Couldn't save" | △ (A) |
| 로봇이 도는 중·확인 중에 Try again | 거절, "Couldn't save" | △ (A) |
| "NOT ordered"로 판정된 뒤 Try again (실제로는 들어간 주문) | 다시 주문 | ✕ → 92d89e9에서 고침 |
| 확인 중(`placing`)에 Cancel | 품목이 바구니로 → 8시에 또 주문 | ✕ → 92d89e9에서 고침 |
| Try again + 바구니에 다시 담기 → 8시 자동 전송 | 주문이 둘 | ✕ (C) |
| 원인이 Crew 밖일 때 Try again | 같은 실패 반복, 해는 없음 | △ (B) |
| Crew 밖에서 손으로 주문 | 품목이 같으면 자동 처리(92d89e9), 다르면 또 주문 | ✕ (D) |
| 주문 안 했는데 "Ordered on site" | Crew만 "주문됨" | ● (E) |
| 다음 배송만 공급처에서 날짜 지난 주문 Try again | 달력에서 멈춤 반복 | △ (F) |
| 8시 자동 전송 두 번 / 자동 전송과 사람 전송 동시 / Try again↔Cancel | 한쪽만 먹음 | ○ |
