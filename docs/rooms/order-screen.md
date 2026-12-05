# [주문 화면] 방 인수인계 노트

작성 2026-12-03. 옛 "주문·상품" 방(대화 기록 `33deba2a-…jsonl`)에서 넘겨받음.
근거: `git log --since=2026-11-26`의 "Ordering:" 커밋 28개, `PLAN.md` 351~430줄, 옛 방 대화(11-28 ~ 12-03).

## 담당 범위

직원·매니저가 쓰는 발주 화면 전체. 상품 이름·사진·가격 비교는 [상품] 방, 웹사이트 자동 주문은 [주문 로봇] 방, 문자는 [문자] 방.
네 방이 같은 폴더(main)를 함께 쓴다 → 기획방 지시 없는 수정·커밋·푸시 금지.

## 끝난 것 (모두 배포됨)

| 날짜 | 내용 | 커밋 |
|---|---|---|
| 11-28 | 목록에서 수량 바로 입력, Send order → 미리보기 한 번 | 2e44657 |
| 11-28 | 공급처 먼저 고르기, 기본 수량 = 바로 전 주문 | 5eb18df |
| 11-28 | 추천 수량: 주당 사용량 입력 없이도 인보이스 주 평균(학기·방학 따로)으로 계산 | 1081300 |
| 11-28 | 주문 방식(문자/웹사이트/이메일/Ordermentum)·주문 요일·배달 요일 설정, 비밀번호는 잠가서 저장 | 9be7a55 e17bc0f 87e2d4b f980999 |
| 11-28 | 컴퓨터 화면 영어, 매장은 Sushi·Sandwich 버튼 | 4f4d57f 9346707 |
| 11-28 | 화면 구조: 공급처 → Order(기본) / Settings. Count Stock 탭 없앰. 주문 요일이 오늘이면 'Order today' | 72a2366 |
| 11-28 | 권한: 주문은 매장 직원 누구나, Settings는 Access Control 'Ordering – Settings' | c086a40 fbb26b6 |
| 11-28 | 배치: ← Suppliers 왼쪽 위, 학기 배지 오른쪽 위, Send order(보내기 아이콘) | 8e0d46f |
| 11-28 | 주문 단위 표시(ctn·pack·ea·kg), 요일 버튼 두 글자, 설정 칸 전체 폭 | 1673fa0 93ba19e 4f52af9 3619ee7 62a321b 80be619 b2621a6 9fb1e10 |
| 11-28 | 한 달 넘게 안 시킨 물품은 아래 목록, + 로 한 달간 위로 | 6d900db |
| 11-28 | Stock 칸 대신 Suggest 버튼(재고 물어보고 추천), 단가·줄 금액·예상 합계 | fe48afb |
| 11-30 | 추천 기간 = 다음 배달까지 남은 날 + 주문 간격. 'Order every N days' 칸 항상 보임 | d67d9e7 |
| 12-01 | 물품 사진을 주문 화면에서 누구나 올림 (이후 관리는 [상품] 방) | cc189a0 |
| 12-02 | 주문서 미리보기에서 메모 칸 바로 보임 | b50cc0d |
| 12-02 | 직원 단위: 연어는 필렛으로 세고 Pearl엔 마리로(2필렛=1마리, 홀수 올림), 금액·합계도 실제 주문량 기준 | 89b8a09 73e904c |

| 12-03 | 비추천 물품(사장님이 그 매장에 같은 묶음의 다른 물품을 추천)은 늘 아래 목록, 아래에서도 경고, '+'는 확인 창 → 그 주문에서만 위로 | 6b96789 |

| 12-03 | 최소 주문 금액: Settings에 최소 금액·운임 칸, 목록 합계 아래 남은 금액 안내, 확인 창에서 확실히 미달이면 경고 + 주 버튼 막기 | a961747 |

| 12-03 | 최소 주문 금액을 GST 제외로 정확히 계산(±3% 띠 없앰), 합계에 'incl. GST'와 GST 제외 금액 표시. 인보이스 재추출이 서버 시작 1분 뒤에도 돌게 함 | ab979ac |

참고(다른 방이 주문 화면에 얹은 것): 12-03 [상품] 방 — 추천 아닌 같은 묶음 물품에 노란 경고 한 줄, 가격 옆 100g당 가격(0487f9b, f29ae50). 12-02 [주문 로봇]·[문자] 방 — 주문서 창의 로봇 버튼, 빨간 '조치 필요' 띠, '문자로 보내기'.

## 사장님이 정한 규칙

1. **기본 수량은 "바로 전 주문"** — 그 매장·그 공급처의 마지막 인보이스 날짜 수량. Crew에서 보낸 주문이 같거나 더 최근이면 그 수량. (지난주 기준 아님. 고정 주기도 안 만듦: 실제 기록이 들쭉날쭉해서.)
2. **주문은 그 매장 직원 누구나, Settings는 매니저만** — Access Control의 'Ordering – Settings'(Manager 켜짐·Staff 꺼짐). 직원별 체크박스 방식은 폐기.
3. **추천은 인보이스 실적 기반** — 손으로 넣은 주당 사용량이 있으면 그것, 없으면 지난 1년 인보이스 주 평균(학기/방학 구분). 손으로 고친 주문 수량이 항상 최우선.
4. **배달 요일 = 배달 "가능한" 날** (주문하는 날 아님). 추천 분량 = 다음 배달까지 남은 날 + 주문 간격(설정값, 없으면 최근 90일 인보이스 간격).
5. **주문 요일**은 배달 요일과 별개. 계산엔 안 쓰고 'Order today' 표시에만 씀.
6. **화면 순서: 공급처 먼저.** 전체 재고 조사는 안 함(Count Stock 탭 없음).
7. **한 달 기준 비활성** — 기준일은 오늘이 아니라 그 공급처의 마지막 주문일에서 30일. Order·Settings 둘 다 적용.
8. **컴퓨터·휴대폰 주문 화면은 영어** (매니저·직원이 보고 씀).
9. **직원은 직원이 쓰는 단위로 주문** — 공급처로 나갈 때만 공급처 단위로 바꿈. 무게로 청구되는 물건은 인보이스 대조에서 개수 비교 안 함.
10. **공개 견적(3단계)에는 지금 공급처 이름·가격을 보여 주지 않는다** (11-28 결정).
11. ~~비추천 물품은 늘 아래 목록, 올릴 때 '그래도 주문?' 확인~~ → **12-03 사장님이 뒤집음.** 비추천 물품도 다른 물품과 똑같이 보이고 주문한다(주문 날짜 문제·급할 때). 목록 위치는 한 달 규칙만으로 정하고, 비추천이면 어디서든 주황 안내 한 줄만("Owner prefers X from S", 추천 쪽이 더 싸면 두 가격). 확인 창 없음, 주문을 막지 않음. 보내기 전 확인 화면에도 같은 안내. 일반 '더 싼 곳 찾기'는 만들지 않음 — 사장님 추천만.
12. **거래처 최소 주문 금액은 Crew에서 먼저 맞춘다** (12-03). 확실히 미달이면 주문 버튼을 막되, 막힌 이유·모자란 금액·할 일을 보여 준다. 최소 금액·운임 기준은 **GST 제외 금액으로 정확히** 비교하고 화면에 GST 포함·제외 금액을 같이 보여 준다. GST나 가격을 모르는 품목 때문에 판단이 안 서면 막지 않고 경고만 — "주문이 멈추면 안 된다" 원칙.
13. 화면을 바꾸면 배포 후 운영 화면을 직접 열어(휴대폰 크기 포함) 확인하고 보고한다.

14. **주문 요일의 뜻** (12-03): 정해져 있으면 그날 꼭 주문(빠뜨리면 알림). 비어 있으면 필요할 때 주문하고 다음 날 배달 — **비어 있는 것은 정상**. 기록으로 추측한 요일을 설정에 넣지 않는다. 고정 요일은 사장님이 알려 줌.
15. **주문 빠뜨림 알림 시각** (12-03): 거래처 마감 시각이 메일·인보이스·사이트에 적혀 있으면 그 기준, 없으면 오후 6시. Escalate = 배달 전 영업일 오후 1시 전, Nippon = 기록 없음 → 오후 6시. 마감은 추측하지 않는다.

16. **Sushi 요일** (12-03 사장님 지시, 운영 Settings 화면에서 바꿈): Yangzi River 주문 화 / 배달 수(전: 설정 없음). NIPPON 주문 목·금 / 배달 월·금(전: 주문 요일 없음, 배달 월·화·수·금). Sushi의 다른 거래처는 주문 요일 없음 유지. **Sandwich 요일은 사장님이 나중에 한 번에 정함 — 손대지 않는다.**
17. **아침 알림 첫 적용은 Sushi만** (12-03). 계산은 매장별로 되지만 견본·첫 글은 Sushi만.

18. **주문 글 형식** (12-03 사장님 지정, 메일·문자 공통): 첫 줄 "Sushime Kogarah (Acc 00040)"(고객번호는 있을 때만) → 주문 줄 → "Note: …"(있을 때만) → "No need to reply. If there is any problem with this order, please reply to this email."(문자는 "reply here"). 인사말·서명 없음. 규칙 `shared/orderText.ts`.
19. **Maru는 메일 주문** (12-03): `order@maru-food.com`. 일상 문의는 Crew 밖 WhatsApp 단톡방. Green Star는 문자(0406262343) 그대로.
20. **메일 주문 화면**: 웹사이트 주문과 같은 확인 목록 → Send email. 사장님만 "Send a test email to me"(주문 기록 없이 회사 메일함으로). 실패한 메일·문자 주문은 맨 위 빨간 띠에 "Send again / Dismiss".
21. **주문 문의는 WhatsApp으로** (12-03): Settings의 '문의용 WhatsApp 링크'가 있으면 주문 글 마지막 줄이 "…please message us on WhatsApp: <링크>"가 된다. 링크는 사장님이 직접 붙여 넣는다(Maru 단톡방을 만든 뒤). 비어 있으면 기본 문구.
22. **주문은 버튼 하나, 대화는 WhatsApp** (12-03 사장님 원칙): 직원이 거래처별 차이를 외우지 않게 한다. 문자 주문 글은 답장을 청하지 않고("This number cannot receive replies. …") WhatsApp 링크나 매장 이름을 댄다. "Contact supplier" 버튼(거래처 화면 머리 + 보낸 주문 상세)은 WhatsApp 링크 → 문자 주문 번호 → 주문 메일 순으로 앱을 열 뿐, Crew는 아무것도 보내지 않는다. Guni 기본 발신 번호·웹훅은 DSMall 것이라 손대지 않는다(Crew 번호 61485834235).
23. **주문 칸은 비어서 시작** (12-03): 지난 주문 수량을 미리 넣지 않는다. 숫자는 직접 입력하거나 Suggest를 썼을 때만. 지난 수량은 칸 아래 "last N" 글로만. 보낸 뒤에는 다시 비움.
24. **문자 주문 글의 빈 줄** (12-03): 이름 / 빈 줄 / 주문 줄 / 빈 줄 / (Note / 빈 줄) / "This number cannot receive replies. Questions about this order: WhatsApp" (한 줄로 붙임) / 빈 줄 / 링크 혼자 한 줄. 링크가 없으면 마지막은 한 문단.
25. **주문 글 속 WhatsApp 초대 링크는 뒤꼬리 없이** (12-03): `chat.whatsapp.com` 링크는 `?mode=…`를 떼고 넣는다(문자·메일 둘 다). `wa.me` 링크와 Contact supplier 버튼은 저장된 그대로.
26. **"Supplier cancelled this order" 버튼은 없다** (12-03): 주문 기록에서 뺐다. 공급처가 취소하는 일이 거의 없고, 잘못 누르면 진짜 주문이 되돌릴 수 없이 취소로 바뀌기 때문. 서버 처리(`resolve`의 `supplier_cancelled`)와 글자는 남아 있어 다시 만들기 쉽다. 이미 취소로 표시된 주문은 그대로 보인다.
27. **주문↔인보이스 자동 짝짓기** (12-03 고침, `shared/orderMatch.ts`): 같은 공급처·같은 매장의 인보이스 중
    - 날짜: 주문한 날부터 7일 뒤까지. **주문 전 날짜는 안 됨**(전에는 전날도 허용 → 12-03 Yangzi 시험 주문 3줄이 전날 $800 인보이스에 붙음).
    - 금액: 인보이스 금액이 Crew 예상 주문 금액(주문 수량 × 최근 인보이스 단가, 인보이스 금액과 같은 GST 기준)의 **±20%** 안.
    - 품목: 주문 줄의 **60% 이상**이 인보이스에 있음(전에는 1개만 겹쳐도 됨).
    - 셋 다 맞으면 자동. 후보가 여럿이면 금액이 가장 가까운 것, 다음은 겹치는 품목 수, 다음은 날짜.
    - 금액이 멀거나 품목이 모자라면 자동으로 안 붙이고 "인보이스 기다리는 중"으로 두며, 'Use another invoice' 목록에서 그 인보이스에 "(likely this one)"을 붙여 사람이 확인하게 한다.
    - 예상 금액을 못 내는 주문(가격 없는 줄이 있거나 무게로 파는 물품)은 날짜·품목만 본다.
    - 물품을 못 읽은 인보이스: 후보가 그것 하나뿐이고 금액이 맞을 때만 자동(전에는 하나뿐이면 무조건). 그 밖에는 제안만.
    - 그대로: 인보이스 하나 ↔ 주문 하나, 손으로 맞춘 짝은 자동이 건드리지 않음.
    - 기준값 근거: 짝지어진 주문 기록이 하나도 없어(12-03 현재 전체 주문 1건) 주문-인보이스 차이는 잴 수 없었다. 대신 인보이스 자료로 쟀다 — 가격 변동만으로 생기는 금액 차이는 99%가 4.3% 이내(432장), 그래서 20%는 "5줄 중 1줄 빠짐" 정도의 여유. 같은 공급처의 이웃 인보이스는 98%가 품목 1개 이상 겹치고 90%가 60% 이상 겹침 → 품목만으로는 구분이 안 되고 금액·날짜가 결정한다.
    - **남은 약점**: 매일 받는 공급처(Bakery Connect, Pearl, Green Star)는 이웃 인보이스끼리 금액까지 비슷한 경우가 절반이 넘는다(금액 20% + 품목 60%를 둘 다 통과하는 엉뚱한 이웃 56%). 주문이 쌓이면 실제 차이를 재서 기준을 다시 볼 것.
28. **모바일(Staff Portal) 주문 화면** (12-03 개편, `OrderingPanel`의 `mobile` 갈래 — PC 화면은 예전 그대로):
    - 첫 화면: 고정 헤더(제목 Order, 회색 "School term"/"Holidays" 칩, 매장 스위치). 거래처 카드 묶음 순서 Every day → Order today → Other suppliers.
    - **Every day 판단**: 거래처 설정의 주문 요일 또는 배달 요일이 **주 6일 이상**이면 매일 주문으로 본다(새 설정 없음, 이름을 코드에 박지 않음). 12-03 현재 Sushi의 Green Star·Pearl, Sandwich의 Bakery Connect가 해당. 이 묶음에는 "Order today" 배지를 붙이지 않는다.
    - Recent orders: 맨 아래 회색(#f2f2f2) 띠, 최근 3건 + See all. 점 색 — 초록: 보냈고 인보이스와 짝지어짐 / 주황: 보냄(인보이스 기다림)·진행 중(sending, queued, working, placing, in_cart, cancelling, clearing) / 빨강: failed, cancel_failed / 회색: cancelled. 금액은 인보이스 금액 → 공급처 합계 → Crew 예상 순(가격은 사장님에게만 내려옴). 줄을 누르면 기존 주문 기록이 펼쳐진다.
    - SMS 상태·시험 줄은 모바일에서 뺌(PC에는 남음).
    - 주문서: 고정 헤더(뒤로, 이름, 매장·학기, Contact 아이콘 = WhatsApp/전화/메일 중 있는 것·없으면 흐리게, Settings 톱니 = 설정 화면 켜고 끄기). 물품은 줄 방식(사진, 이름, 가격/단위 · last N).
    - 수량은 스테퍼: 0이면 + 하나, 누르면 − n +. 숫자는 진짜 입력 칸이라 눌러서 직접 칠 수 있다. 수량이 있는 줄은 연한 빨강 바탕.
    - **Suggest 자리**: 물품 이름 밑 작은 글씨 줄 끝의 계산기 아이콘 + "Suggest" 글자.
    - 순서: 주문 목록 → Last order 카드(접힘이 기본, 펼치면 그 거래처 최근 5건, 한 건을 누르면 주문 기록) → Not ordered lately.
    - **Same again**: 각 물품의 "last N"(그 거래처의 가장 최근 주문 수량 — 인보이스 또는 Crew 주문 중 최신)을 주문서에 채운다. 보내지는 않는다.
    - 맨 아래 고정 줄: N items · 합계 · Send order(담은 것이 없으면 회색·눌리지 않음, 있으면 빨강). 최소 주문 안내는 이 줄 위에. 주문서 안에서는 포털 하단 메뉴를 숨긴다(`onSheet`).
    - 움직임은 누른 것에 대한 반응만(스테퍼 펼침, 숫자 튐, Send order 색, 스위치 미끄러짐), `prefers-reduced-motion`이면 끔.
    - 주문 권한이 없는 직원(재고만 세는 화면)과 Settings 화면은 새 헤더 아래에 예전 내용을 그대로 쓴다.
29. **모바일 거래처 Settings** (12-03, 주문서 톱니): 항목·저장 동작·서버는 PC와 같고 모양만 카드 묶음.
    - 묶음: ① Order & delivery days(주문 요일 칩, 배달 요일 칩, Order every N days) ② Minimum order & freight ③ How to order(Order by, 번호/주소, Login·Password, Our customer no., WhatsApp link, Store name) ④ Robot(Auto-order, Open the robot button to staff — 사장님에게만, 로봇 거래처만, 빨간 테두리의 별도 카드, 경고 문구는 그대로) ⑤ Weekly usage(물품별 Term/Holidays).
    - 저장 버튼은 없다: 칸을 벗어나면(요일·스위치는 누르면) 바로 저장되고, 헤더 둘째 줄에 "✓ Saved"가 2초 뜬다. 모바일에서는 "Order method saved" 알림창 대신 이 표시 하나로 통일.
    - 뺀 문구: 맨 위 안내 문장(settingsHelp), 배달 요일 설명(orderDaysHelp, 원래 PC에서만 마우스를 올리면 보이던 것), Weekly usage 긴 설명 → "Blank = the grey number (invoice average) is used." 한 줄, "Not ordered in a month" 목록(주문서에 있음), 빨간 Action needed 띠(Settings에서는 숨김).
    - 주문서 헤더의 거래처 이름은 두 줄까지 보이고(17px), 묶음 제목은 대문자가 아닌 보통 글씨(13px 굵게).
30. **모바일 "Not ordered lately (N)"은 접혀 있다** (12-03): 주문서를 열 때마다 접힘, 머리줄(48px)을 누르면 펼치고 다시 누르면 접는다. PC는 그대로 펼쳐져 있다.
    - 숨은 물품이 모르게 주문에 들어가는 일은 구조상 없다: 이 묶음의 줄에는 수량 칸이 없고(+ = 주문 목록으로 올리기뿐), 수량이 생긴 물품(Same again 등)은 `onOrderList`의 `typed` 규칙으로 위 주문 목록으로 올라가 빨간 줄로 보인다. 그래서 "N added" 표시는 만들지 않았다.
    - 물품 검색은 주문 화면에 없다.

31. **모바일 "최근 주문"은 Crew 주문 + 지난 인보이스, 최대 3건** (12-03): 첫 화면 Recent orders 띠와 주문서의 Last order 카드 둘 다. Crew로 보낸 주문과, 주문과 짝지어지지 않은 인보이스를 날짜순으로 섞어 최근 3건(Last order 카드는 그 거래처 것만). 주문과 짝지어진 인보이스는 주문 한 줄로만 나온다(두 번 안 나옴).
    - 인보이스 줄: 초록 점 + "Invoice <번호> · N items", 누르면 물품·수량이 펼쳐진다(보기만). 금액은 사장님 계정에만.
    - 서버 `recentInvoices`(`GET /api/ordering/:storeId/invoices`): 거래처별 최근 3장, 120일 이내, 삭제된 것·물품이 없는(서비스) 인보이스 제외. 인보이스·짝짓기 데이터는 읽기만 한다. PC 화면은 그대로.
    - "Same again"·"last N"의 근거는 바뀌지 않았다: 그 거래처의 가장 최근 것(인보이스 날 vs Crew 주문 날, 같은 날이면 Crew 주문). 단위는 `shared/orderUnits.ts`로 주문 단위에 맞춘다 — 무게로 청구되는데 낱개 무게를 모르는 물품은 비워 둔다.

32. **아이폰 아래쪽 홈 막대 자리** (12-03): `client/index.html`의 viewport에 `viewport-fit=cover`가 있어야 `env(safe-area-inset-bottom)`이 0이 아니다. 빠져 있어서 홈 화면 앱(standalone)에서 Send order 고정 줄과 포털 하단 메뉴가 화면 끝에 붙어 보였다(여백 코드는 원래 있었음). 고정 줄은 목록과 같은 스크롤 안의 sticky라 마지막 물품을 가리지 않는다. 실제 아이폰 확인은 사장님 몫.

33. **모바일 주문 기록 모양** (12-03, 사장님 "오더 기록도 너무 지저분해"): Last order 카드와 첫 화면 Recent orders에서 펼치는 기록은 `OrderRecord`. PC는 예전 `OrderCheckDetail` 그대로.
    - "수량(굵게) + 우리 이름" 한 줄씩, 표·회색 상자 없음. 우리 이름(nickname)이 없는 물품만 거래처 이름. 서버가 줄마다 `nick`을 같이 내려 준다.
    - 받은 수량은 청구서가 온 뒤, 주문과 다른 줄에만 오른쪽 빨간 "Got N". 청구서에만 있는 물품은 목록 아래 "Not ordered: …".
    - 머리줄: 점 + 요일·날짜·시간 + 상태 한 줄(짝지어졌으면 "Invoice 번호 · Matches/Differences") + 금액(사장님만).
    - Note는 말풍선 한 줄. 기록 안의 Contact supplier 버튼·"No contact yet" 문구·"Pairs automatically…" 문장은 뺐다(모바일만).
    - "More" 접기는 없앴다 (12-03 저녁, 사장님 "여기에 꼭 필요한 기능인가"). 물품 목록 바로 아래, 사장님 계정에만: 로봇 캡처 알약 버튼 [Cart] [Confirmation](캡처가 없는 주문은 버튼 없음).
    - 모바일 기록에는 청구서 선택 상자가 없다 — 다른 청구서 고르기는 PC(`InvoicePick`)에서만. 예외 한 줄: 자동 짝짓기가 확신이 없어 "likely"로만 표시한 청구서가 있으면 "Invoice 번호 · $금액 — is this the one?" + [Yes](누르면 PC의 수동 짝짓기와 같은 저장). 이것도 사장님 계정에만. 후보 금액은 서버가 사장님에게만 내려 준다.
    - 숨기지 않는 것: 실패 사유(빨간 글씨), 로봇 주문의 Ordered on site / Try robot again / Cancel 버튼, 취소 실패 때 Cart is empty 버튼, "품목을 읽지 못함" 안내.

34. **모바일 거래처 카드: 색 마크 · 짧은 이름 · 취급 품목** (12-03, 사장님 "하얀색으로 반복되니까 구분도 안되고 답답해보여"):
    - 색 마크: 카드 왼쪽 48px 둥근 네모 + 머리글자 두 자(화면에 보이는 이름 기준). 색 7가지(빨강 없음 — "Order today"와 안 헷갈리게), 거래처 id로 정해져 바뀌지 않는다(`SupplierMark`). 로고 그림을 저장하는 곳은 없다(확인함) — 로고 올리기는 만들지 않았다.
    - 짧은 이름 `suppliers.short_name`, 취급 품목 `suppliers.tagline` (새 칸 2개, 거래처 것이라 두 매장 공통). 비어 있으면 정식 이름 / last order만.
    - 쓰이는 곳은 모바일 첫 화면 카드, 주문서 헤더, Recent orders 줄뿐. 주문 문자·메일·로봇·청구서·PC 화면·주문 확인 창은 정식 이름 그대로.
    - 고치는 곳: 모바일 거래처 Settings 맨 위 "How it shows here" 카드(`PUT order-ident`, field `short` / `about`, 40자까지). PC 설정에는 칸을 넣지 않았다.

35. **모바일: 주문 날짜와 청구서 날짜를 섞지 않는다** (12-03, 사장님이 Green Star의 "Last order 3 Dec"를 Crew 주문으로 읽음 — 실제로는 그날 들어온 청구서):
    - 첫 화면 카드: Crew로 보낸 주문이 있으면 "last order <주문한 날>"(더 새 청구서가 있어도 주문 날짜 우선), 없고 청구서만 있으면 "last invoice <청구서 날짜>".
    - 주문서 카드 제목: "Same again"·"last N"의 근거가 Crew 주문이면 "Last order", 청구서면 "Last invoice". 근거 자체는 바뀌지 않았다(규칙 31).
    - 청구서 줄은 "Invoice 3 Dec"처럼 날짜 앞에 Invoice. 청구서 날짜에서 주문 날짜를 추정하지 않는다.
    - 서버가 거래처마다 `prevFromCrew`, `lastCrewOrder`를 같이 내려 준다. 같은 날이면 Crew 주문이 청구서보다 위(청구서는 그날 0시로 정렬).
    - 아직 그대로인 곳: PC 거래처 목록의 "Last order <날짜>"(청구서 날짜일 수 있음), 물품별 "Last order <날짜>"(PC·모바일 "Not ordered lately" 안, 청구서 날짜와 주문 날짜 중 최근).

36. **Staff Portal 홈(Home 탭)을 주문 화면과 같은 모양으로** (12-03, 사장님: "첫 화면에서 중요한 건 내 근무시간 기록과 주문 리마인드, 그다음이 마감폼. 투표는 작게"):
    - 위에서부터: 인사말 → "My hours today" → "Orders to send today" → "End of day" → "More"(Shopping·Storage 회색 타일, 투표는 작은 한 줄) → Notices. 위쪽 탭 줄(My Day/Shopping/Storage)은 없앴고, Shopping·Storage는 타일을 누르면 열리고 ← 로 돌아온다.
    - 근무시간은 서랍 없이 카드 안에서 바로 넣는다(`client/src/pages/mobile/HomeCards.tsx`). 시간표가 있으면 그 시간이 미리 들어가 있고 ±15분, 버튼 하나 "Submit 8 h". 바꾸면 빨간 글씨 + "was 18:00", 사유는 직접 써야 한다(10자 이상, 고르는 버튼 없음 — 사장님: 돈을 더 내야 하는 이유를 쉽게 고르게 하면 안 됨).
    - 시간표보다 길면 "A manager approved the extra time" 체크 + "Approved by"(본인 제외). 체크 없이도 제출되지만 사유 끝에 "— Not approved by a manager"가 붙고, 체크하면 "— Manager approved: 이름"이 붙는다. 따로 칸을 만들지 않고 사유 글에 붙였으므로 PC 승인 화면에 그대로 보인다(걸러 보거나 세어야 하면 그때 칸을 만든다).
    - 매니저 = 재직 중이고 역할이 MANAGER 또는 ADMIN인 사람(`GET /api/portal/managers`, 이름만). 서버가 고른 사람이 그 목록에 있고 본인이 아닌지 다시 확인한다.
    - 시간표 없는 날은 카드가 처음부터 입력 폼(가게, 시작·끝, 이유 칩 4개 — Other는 메모 필수). 시간표가 있는 날은 카드 아래 "+ Add other hours"로 같은 폼.
    - 제출 뒤에는 요약만(시간, 합계, 상태). 제출 후 고치는 기능은 원래도 없었고 지금도 없다. 급여·승인 계산, 저장 경로(`/api/portal/timesheet`, `/api/portal/unscheduled-timesheet`)는 그대로. Schedule 탭의 지난 날 입력은 옛 서랍 그대로.
    - "Orders to send today": 주문 권한(시트의 `perms.canOrder`)이 있는 사람에게만. 매일 주문하는 거래처 + 오늘이 주문 요일인 거래처. 오늘 Crew로 보낸 주문(상태 sent)이 있으면 "Sent" + 시각, 아니면 "To order". 누르면 그 거래처 주문서로 바로 간다(`OrderingPanel`의 `openAt`). 줄이 없으면 묶음째 숨김. 마감 시각 설정은 어느 거래처에도 없어서 "Order by …"는 넣지 않았다.
    - "End of day": 내 가게의 오늘 마감 보고가 있으면 "Submitted today" + Done, 없으면 "Not submitted yet"(있는지만 본다).
    - "Action Required!" 빨간 띠는 ADMIN(사장님) 계정에는 안 보인다. 직원에게는 그대로.

37. **Staff Portal Schedule 탭도 같은 모양으로 — 디자인만** (12-04, 사장님: "여기도 같은 컨셉으로. 기능은 건드릴 거 없고 디자인만"):
    - 제목은 홈과 같은 꼴(작은 회색 줄 + 큰 "My schedule"). 주 넘기기와 그 주 요약(근무 수, 합계 시간, 제출 수)은 카드 하나에. 제출 수는 알약 배지(다 냈으면 초록, 아니면 노랑).
    - 일하는 날은 날마다 따로 흰 카드(날짜 크게, 시간, 가게 색 점 + 가게 이름 + 시간), 쉬는 날은 납작한 회색 한 줄. 오늘은 분홍 바탕 대신 검은 테두리 + "Today".
    - 상태는 홈과 같은 배지(Pending / Approved / Rejected). 지난 날 미제출은 "Log" 글자 대신 빨간 알약 "Log hours" — 누르면 예전과 똑같이 옛 서랍이 열린다. 아직 안 온 날의 "–" 표시는 뺐다(뜻이 없던 표시).
    - 시간 표기는 홈과 같이 "6 h", "5 h 30 min"(전에는 6.0h). 대문자 표기(MON, SUSHI)는 없앴다.
    - 손대지 않은 것: 자료, 누르는 곳, 제출 규칙, 옛 서랍(모양 포함), Timesheets 화면, PC 화면.

38. **홈: 근무 없는 날의 시간 입력 칸은 버튼 뒤에 접어 둔다** (12-04, 사장님: "쉽게 접근할 수 있게는 하되, 아무나 막 건드릴 수 있게 오픈해놓는 건 아냐. 버튼으로 한번 감싸고 더 중요한 정보를 보여주는 게 나아"):
    - 기본은 두 줄짜리 카드: "No shift rostered today" + 버튼 "Add hours I worked". 가게 고르기·시간·이유·Submit은 버튼을 눌러야 나온다.
    - 누르면 그 자리에 예전 입력 칸이 그대로 열린다. "Cancel"을 누르면 다시 접히고 적던 내용은 버린다.
    - 덕분에 근무 없는 날에는 "Orders to send today"와 "Daily close report"가 화면 위쪽에 온다. 순서는 그대로.
    - 제출 뒤 모습, 근무 있는 날 카드, "+ Add other hours"는 그대로. 제출 규칙·서버·급여·승인은 손대지 않았다.

39. **직원 화면의 타임시트 상태 "Pending"은 "Submitted"로 쓴다 — 글자만** (12-04, 사장님: "pending이라는 표현보다는 Submitted가 이해하는 데 더 직관적이야"):
    - 홈과 Schedule의 노란 배지 글자만 바뀐다(둘이 같은 배지를 쓴다). 색, "Approved", "Rejected", "Log hours"는 그대로.
    - 저장되는 상태값, 집계, PC의 승인 화면은 그대로 — 거기서 "Pending"은 "내가 승인할 차례"라는 뜻이라 맞는 말이다.
    - Timesheets 탭의 급여 주기 표시("Progressing")는 타임시트 한 건의 상태가 아니라 손대지 않았다.

40. **휴대폰 "Manage" 메뉴와 휴대폰 승인 화면** (12-04, 사장님: "이대로 만들어" — 관리 화면을 휴대폰 화면으로 옮기는 큰 계획의 0단계 + 첫 화면):
    - 하단 탭이 다섯 개(Home, Schedule, Order, Manage, Settings). Manage는 사장님과 관리자만 보인다. 직원은 예전처럼 네 개.
    - Manage 목록에 어떤 줄이 보이는지는 PC의 Settings > Access Control 표를 그대로 읽는다. 사장님이 거기서 체크를 바꾸면 PC 옆 메뉴와 휴대폰 목록이 같이 바뀐다. 휴대폰 화면이 있는지 없는지는 코드에 고정(`client/src/pages/mobile/Manage.tsx`). Store settings는 표에 없는 항목이라 사장님만.
    - 휴대폰 화면이 아직 없는 줄은 지금의 PC 화면을 그대로 연다(예전 Dashboard 버튼과 같은 방식). 위쪽의 "Dashboard" 버튼은 Manage 탭이 있는 사람에게는 없앴다(Manage 맨 위 줄이 대신한다).
    - 살아 있는 설명 줄은 Pending approvals 하나뿐("3 need a look · 12 as rostered" — 이번 급여 주기와 바로 앞 주기 기준). 나머지는 무거운 조회가 필요해 뺐다.
    - 권한 값을 사장님 목록대로 맞춤(서버가 켜질 때 한 번만 적용, 표식은 Storage 줄). 바꾸기 전: 관리자 Cash & Close = 허용, Suppliers = 막힘, Products·Storage는 줄 없음. 바꾼 뒤: 관리자 Cash & Close = 막힘, Suppliers = 허용, Products = 허용(새 줄), Storage = 막힘(새 줄). 나머지는 이미 목록과 같았다.
    - 직원 홈에서 Storage 타일을 뺐다("창고는 빼"). PC의 Storage 화면은 그대로.
    - 승인 화면은 한 화면 두 배치: 화면이 좁으면 휴대폰 배치, 넓으면 예전 PC 배치 그대로. 자료와 승인 호출은 같다. 휴대폰은 한 주씩 본다(잠금은 그 주가 속한 급여 주기를 따른다). 로스터와 다른 근무는 한 건씩 카드(로스터/실제 시간 나란히, 바뀐 시간은 빨강, 직원이 적은 이유, "Manager approved: 이름" 초록 / "Not approved by a manager" 빨강, 로스터에 없으면 "Not on roster"), 로스터대로 일한 근무는 카드 하나로 접고 "Approve all N". "Change"는 예전의 직원별 검토 창을 연다.
    - 휴대폰에 없는 것(PC에서만): Add shift, Auto-fill from roster, Approved 보기, Weekly payroll, 사장님의 주기 잠금 풀기.
    - 서버 권한 검사는 이번에 손대지 않았다. 점검 결과는 작업방 보고 참고(12-04) — 사장님 결정 대기.

41. **로그인 검사는 주소를 어떻게 적든 똑같이 건다** (12-04, 사장님: "구멍 막아"):
    - 원인: 로그인 검사는 소문자 `/api/`로 시작하는 주소만 봤는데, 서버의 길 찾기는 대소문자를 가리지 않는다. 그래서 `/API/payrolls`처럼 적으면 로그인 없이 급여·직원·가게 자료가 나왔다. 2026-04-30(커밋 a62af61)부터 열려 있었다.
    - 고친 곳은 한 군데(`server/middleware/apiGuard.ts`): 대소문자, 겹친 빗금, %로 바꿔 적은 글자를 모두 풀어 본 뒤 하나라도 `/api` 아래면 로그인을 요구한다. 로그인 없이 열어 둔 목록(메일 수신, 주문 로봇, 직원 포털, 온보딩, 가입)은 그대로.
    - 자동 시험: `npm test` (`server/middleware/apiGuard.test.ts`). 옛 방식에서는 실패한다.
    - 이번에 손대지 않은 것: 역할별 검사, 관리자 제한 등 12-04 점검의 다른 항목 — 사장님 결정 대기.

42. **휴대폰 Roster 화면** (12-04, 사장님: "지난주 카피는 많이 쓰는 기능이야. 보기 좋게 배치해. 시간 단위를 프리셋 하는 기능을 넣어줘… 매니저가 편하게 바꿀 수 있도록. 예상 인건비는 보이게 해" — 1단계 둘째 화면):
    - 한 화면 두 배치(`client/src/pages/admin/Rosters.tsx`가 자료와 저장을 맡고, 휴대폰 그림은 `RosterPhone.tsx`). 좁은 화면이거나 Manage에서 열면 휴대폰 배치, 넓으면 예전 PC 배치 그대로. 저장·복사·공개 호출은 PC와 같다.
    - By day(기본): 주 바꾸기, 가게, 요일 칩 일곱 개(그날 합계 시간), 고른 날의 근무를 시작 시간순으로(이름표, 이름, 시간, 가게 영업시간 안에서의 위치 막대). 근무를 누르면 근무 창, "Add shift"는 사람을 고른 뒤 같은 창.
    - "Copy last week"는 주 카드 바로 아래 따로 한 장. 어느 주를 어느 주로 옮기는지 적혀 있다. 그 주에 근무가 이미 있으면 먼저 묻는다(PC는 묻지 않는다 — PC는 그대로 둠). 서버 규칙은 PC와 같다: 지난주에 같은 사람이 같은 요일에 일했으면 그 근무를 덮어쓰고, 나머지는 남는다.
    - By person: 사람마다 카드 한 장, 요일 칩 일곱 개(검정 = 근무 "6–12", 회색 = 쉬는 날). 그 주에 근무가 없는 사람은 "N more people"로 접어 둔다.
    - 근무 창: 빠른 시간 버튼(Full day / Open / Close + 가게가 만든 버튼), 시작·끝은 15분씩(PC는 30분 단위 목록), "이번 근무 N시간 · 이번 주 N시간", 영업시간 밖이면 PC와 같은 노란 경고, 끝이 시작보다 빠르면 저장 불가.
    - Shift buttons(근무 창의 "Edit"): 버튼 이름·시간 바꾸기, 지우기, 새로 만들기 — 가게별. 새 표를 만들지 않고 있던 자료를 쓴다(고정 세 개 = shift_presets, 나머지 = shift_preset_buttons). 고정 세 개는 이름을 저장하는 칸이 없어 시간만 바꾼다.
    - **서버 권한 한 곳 변경**: `/api/preset-buttons`(가게가 만든 버튼 읽기·만들기·고치기·지우기)가 지금까지 사장님 전용이라 관리자는 PC에서도 그 버튼을 볼 수 없었다. Roster와 같은 권한(Access Control의 Rosters 줄)을 따르게 했다. 그 밖의 권한 검사는 그대로.
    - This week: Hours, Shifts, Est. cost(관리자에게도 보임 — 사장님 결정), Draft / Published와 Publish. 시간 한도를 넘으면 PC와 같이 공개를 막고 이유를 보여 준다.
    - 휴대폰에 없는 것(PC에서만): Roster builder(Generate), Timeline 보기, 학기/방학 한도 사용량 줄.

43. **휴대폰 Attendance history 화면** (12-04, 사장님: "이대로 만들어" — 1단계 셋째 화면):
    - 한 화면 두 배치(`client/src/pages/admin/Timesheets.tsx`가 자료·숫자·되돌리기 호출을 맡고, 휴대폰 그림은 `AttendancePhone.tsx`). 좁은 화면이거나 Manage에서 열면 휴대폰 배치, 넓으면 PC의 List / Grid / Timeline 그대로.
    - 위: 급여 주기 바꾸기(PC와 같은 주기), 가게 고르기. 요약: Worked, Rostered, Difference(넘으면 빨강) — PC 화면의 합계와 같은 숫자.
    - Sales, Wages 두 줄은 사장님에게만. 관리자에게는 줄 자체를 그리지 않는다. Wages는 PC의 "Labour"와 같은 숫자(근무 시간 × 시급)라 실제 지급액이 아니다 — 그래서 "Wages paid"가 아니라 "Wages"로 적었다.
    - By day: 하루에 한 줄, 최근 날부터. 로스터와 달랐던 날에만 표시(결근 > 시간 차이 > 로스터에 없음 순으로 하나). 누르면 그날 사람들이 펼쳐진다. 다섯 날 뒤는 "N earlier days".
    - 결근으로 치지 않는 것: 아직 승인 대기 중인 근무("Not approved yet"), 오늘 아직 안 낸 근무("Not submitted yet"), 앞으로 올 날. PC 화면은 이 구분 없이 모두 결근으로 센다(그대로 둠).
    - By person: 사람별 근무 수·시간·차이. 차이는 PC List 화면의 DIFF와 같은 기준(일한 근무의 실제 − 로스터). 누르면 그 사람 기록: 근무마다 로스터/실제, 적은 이유, "Manager approved: 이름" / "Not approved by a manager", 그리고 "Send back to pending".
    - 되돌리기: PC와 같은 호출(`/api/admin/approvals/bulk-revert`). 휴대폰은 근무 한 건씩도, 전부도 되돌릴 수 있다(PC는 그 사람 전부만). 먼저 묻고, 급여가 나간 사람은 잠금 안내만 보인다.
    - 같이 고친 것: 관리자가 PC에서 이 화면을 열면 매출·급여 자료가 거절되면서 화면이 깨질 수 있었다(거절 답을 목록처럼 다뤄서). 거절이면 빈 목록으로 다루게 했다. 서버는 손대지 않았다.
    - (해결됨 — 46번) 진행 중인 주기에서 Rostered에 앞날 로스터가 들어가 Difference가 크게 마이너스로 보이던 것.
    - 휴대폰에 없는 것(PC에서만): Grid, Timeline, Payroll Paid 숫자 칸.

44. **주문서의 "Deliver on"(받는 날)** (12-04, 사장님: "넣어줘" — Green Star가 배송일을 물어 로봇이 멈춘 일에서 시작):
    - 주문 확인 창(휴대폰·PC 같은 창)의 보내기 버튼 바로 위에 "Deliver on" 한 줄. 맨 앞에 "Any day", 그 뒤로 앞으로 7일 안의 배송 요일이 "Sat 5 Dec" 같은 버튼으로 나온다. 안 건드려도 한 번에 보내진다.
    - **처음에 골라져 있는 것** (사장님 정정, 12-04 저녁): 공급처 사이트에서 주문하는 곳(로봇)은 가장 가까운 배송일. **문자·이메일로 보내는 곳은 "Any day"** — 메시지는 예전과 똑같이 나가고, 누가 날을 골랐을 때만 한 줄이 붙는다.
    - 배송 요일이 설정되지 않은 사이트 주문 공급처: 앞으로 7일을 다 보여주되 "Any day"로 시작한다 — Crew가 배송일을 모르기 때문. (매일 주문하는 공급처는 내일이 미리 골라진다.)
    - 저장: `purchase_orders.deliver_on`(날짜, 비어 있을 수 있음). 서버는 오늘~21일 뒤의 진짜 날짜만 받는다.
    - 문자·이메일(WhatsApp 복사 포함)로 보내는 주문에만 물품 아래 "Delivery: Sat 5 Dec" 한 줄. 나머지 문구는 그대로. 로봇 주문·손으로 기록만 하는 주문의 본문에는 넣지 않는다(읽을 사람이 없다).
    - 로봇 작업에는 `deliverOn: "YYYY-MM-DD"`(없으면 null)로 실어 준다. 로봇 쪽에서 이 값을 쓰는 일은 주문 로봇 방 몫 — 이 방은 `robot/`을 건드리지 않았다.
    - 주문 기록에 "Deliver Mon 7 Dec"(휴대폰 기록 카드, PC Recent orders).
    - 추천 수량은 바꾸지 않았다. 추천은 "가장 가까운 배송일에 받는다"고 가정하므로, 더 늦은 날을 고르면 그만큼 모자라게 나온다(대략 주간 사용량 × 늦춘 날수 ÷ 7). 사장님 결정 대기.

45. **주문이 끝나면 공급처 목록으로** (12-04, 사장님: "오더 끝나면 다른화면으로 넘어가야할것같아"):
    - 주문이 받아들여지면(로봇 대기열·문자·이메일·"직접 보냄" 기록 모두) 그 공급처 화면을 닫고 공급처 목록으로 돌아간다. 알림은 기존 것 그대로("Order texted" 등).
    - 실패하거나 거절되면 그대로 머문다(수량 유지). 보내는 방식은 건드리지 않았다.
    - 휴대폰과 PC가 같은 흐름·같은 한 줄이라 PC도 똑같이 돌아간다.

46. **출근 기록: 로스터는 오늘까지만 센다** (12-04, 사장님: "오늘까지만 계산"):
    - 진행 중인 급여 주기에서 Rostered와 Difference는 오늘까지의 로스터만 센다. 끝난 주기는 그대로.
    - 오늘 근무는 승인된 기록이 있거나 이미 끝난 근무만 센다(아침에 모자라 보이지 않게). 승인 대기 중인 기록은 이 화면 자료에 없어서, 오늘 대기 중인 근무는 끝난 뒤부터 로스터에 들어간다.
    - 휴대폰 요약, PC의 "Total Hours" 칸, PC Grid의 사람별 주간 차이가 모두 같은 기준. 주기 전체 로스터는 없애지 않았다 — 휴대폰은 "Rostered up to today. Whole cycle: 372 h", PC는 "Roster to date 132h · whole cycle 372h". PC Grid의 로스터 칸·날짜별 합계는 계획용이라 주 전체 그대로.
    - 표시만 바꿨다. 급여·승인·저장된 자료는 그대로. 계산은 `attendanceModel.ts`의 `rosterDue`(작은 검사 `attendanceModel.check.ts`).
    - 아직 그대로인 것: PC는 앞으로 올 날의 근무도 "No show" 개수로 센다(43번에 적은 것).

47. **직원이 보는 화면에 "robot"이라는 말은 없다** (12-04, 사장님: "Robot 이라는 단어는 빼. 헷갈려 … 우리 시스템안에서 처리되는것처럼 보이면 돼"):
    - 버튼 "Order with the robot" → "Confirm order". 대기·담는 중·주문 넣는 중 세 상태는 모두 "Processing". 끝난 주문은 "Ordered" 그대로(옆의 "Emailed"·"Texted"와 나란히 읽히고, "Ordered · Waiting for invoice"가 자연스러워서 "Completed"로 바꾸지 않았다).
    - 알림 "Order received. Processing now." / 장바구니까지만 담는 공급처는 "Received. It will be in the supplier's cart in a few minutes — not ordered yet."(아직 주문 아님을 그대로 말한다).
    - "Try robot again" → "Try again", "Cart screenshot from the robot" → "Cart screenshot". 느릴 때: "This order may take longer than usual — it is not placed yet. If urgent, order by hand."
    - 실패·"Action needed — not ordered yet"·장바구니에 담겼지만 주문 안 됨은 한 글자도 누그러뜨리지 않았다.
    - 그대로 둔 것: 사장님만 보는 설정의 "Robot" 제목, "Auto-order (robot presses…)", "Open the robot button to staff"; 로봇이 직접 적어 보내는 실패 문구(`robot/run.mjs`의 'Press "Try robot again"…' 등 — 주문 로봇 방 몫); 사장님께 가는 알림 문자의 "the robot could not add it"(`server/orderingStore.ts`).
48. **주문 확인 창은 주문 화면과 같은 모양** (12-04, 사장님: "옛날거고, 버튼도 너무 작아"):
    - 흰 카드(모서리 20px, 세 겹 그림자), 글자 #222 / 보조 #6a6a6a, 빨강은 맨 아래 주 버튼 하나에만. 버튼은 모두 폭을 꽉 채운 알약 모양 48px 이상, 밝은 버튼(Edit · Copy & send myself)이 위, 빨간 주 버튼이 맨 아래.
    - 글자만 있던 작은 링크("Copy & send myself", "Send test email")는 버튼이 됐다. 경고는 전부 남기고 모양만 바꿨다(최소 주문 미달은 연한 빨강 상자, 나머지는 삼각형 선 아이콘 + 갈색 글씨). 이모지 표시(⚠ ⛔)는 선 아이콘으로.
    - 문자·이메일·사이트 주문이 모두 같은 창이라 한 번에 같이 바뀌었다. PC도 같은 창.
    - 보내는 내용·시점은 그대로. 한 번 누르면 한 번 보낸다.

49. **받는 날은 평소엔 접혀 있고, 고르지 않으면 아무 날도 보내지 않는다** (12-04 저녁, 사장님: "배달날짜를 바꾸는건 일상적인일이 아냐 … 평소에는 접혀서 안보이게", "주문이 멈추는일은 없어야해") — 44번의 "처음에 골라져 있는 것"을 대신한다:
    - 주문 확인 창에는 "Delivery · Usual day" 한 줄만 보인다. 누르면 날짜 버튼이 펼쳐지고, 하나 고르면 다시 한 줄로 접히며 고른 날이 보인다. 되돌리려면 다시 열어 "Usual day".
    - 손대지 않으면 **모든 공급처(로봇 포함)에서 날짜 없이** 나간다 — 이 기능이 생기기 전과 똑같이, 공급처가 평소 다음 배송일로 처리한다. 고른 날만 보낸다(로봇: `deliverOn`, 메시지: "Delivery: <day>" 한 줄).
    - 확정 안내문에서 "배달일은 가장 빠른 날" 문장과 빨간 띠 안내 문장을 뺐다. 남은 것: 확인하세요 · 확정하면 주문이 들어가고 더 묻지 않음 · 공급처 사이트에서 따로 주문하지 말 것.
50. **빨간 "Action needed" 띠도 같은 모양** (12-04 저녁):
    - 띠는 모서리 20px의 연한 빨강 상자(빨간 테두리, 삼각형 선 아이콘), 안의 주문 하나하나는 흰 카드. 버튼은 48px 알약: 빨간 주 버튼 하나("Ordered on site" / "Send again") 아래에 밝은 버튼("Try again" · "Cancel" / "Dismiss").
    - 상태·문구·누르면 일어나는 일은 그대로. 주문 기록 안의 같은 버튼도 같이 바뀌었다. PC도 같은 띠(버튼 폭만 제한).

51. **빨간 띠의 주 버튼은 "Try again"** (12-04 저녁, 사장님: "Try again으로 바꿔") — 50번의 버튼 순서를 대신한다:
    - 사이트 주문 카드(실패 / 장바구니에 담김): 빨간 주 버튼은 "Try again", 그 아래 "Ordered on site"와 "Cancel"이 밝은 버튼으로 나란히.
    - 이유: "Ordered on site"는 주문을 "넣었다"고 기록하는 버튼이라, 가장 눈에 띄면 습관적으로 눌러 안 들어간 주문이 끝난 것처럼 보일 수 있다. 직원이 공급처 사이트에 직접 들어가지 않는다는 원칙과도 맞춘 것.
    - "Try again"이 없는 상태(주문 버튼을 눌렀는데 확인이 안 온 경우)에는 빨간 버튼이 아예 없다. "Ordered on site"를 빨갛게 올리지 않는다.
    - "Ordered on site"는 누르면 한 번 묻는다("Was this order really placed on the supplier's site? It will be recorded as ordered."). 전에는 묻지 않고 바로 기록했다.
    - 문자·이메일 카드("Send again" / "Dismiss")와 취소 실패 카드("I removed it…" 하나)는 그대로. 주문 기록 안의 같은 버튼도 같은 순서. 휴대폰·PC 같음.

52. **사이트 주문은 "기다리는 화면"에서 끝까지 본다** (12-04 밤, 사장님 승인 시안 `data/mockups/order-wait-2.png`):
    - 대상: Crew가 공급처 사이트에 직접 주문을 넣는 공급처(Pearl · Nippon · Green Star, 자동 주문 켜진 경우)만. "Confirm order"를 누르면 알림+목록 대신 전체 화면 "Placing your order"가 뜬다. 장바구니까지만 담는 공급처와 문자·이메일 주문은 전과 같이 알림 + 공급처 목록.
    - 기다리는 동안: 주문서 아이콘이 가게 → 공급처 선을 따라 실제 상태(받음 → 담는 중 → 확정 중)대로 움직인다. 닫기·뒤로·바깥 누르기 없음. "Don't close this window. Your order is still being placed." 주문 화면에 다시 들어와도 아직 처리 중이면 이 화면이 다시 열린다(기기에 기억).
    - 오래 걸릴 때: 주문 후 **3분**이 지나거나 주문 컴퓨터가 꺼져 보이면 "This is taking longer than usual. Your order is not placed yet." + "Leave — I'll check the red band later" 하나가 생긴다. 빨간 띠와 사장님 알림 문자는 그대로.
    - 완료: 초록 체크 "Order complete", Delivery · Items · Total · Order no., 빨간 "Done" → 공급처 목록.
    - 바꿀 것이 있을 때: 배달일 문제는 날짜 버튼을 골라 "Send again"(같은 주문을 그 날짜로 다시 보냄) 또는 "Cancel this order". 그 밖의 문제는 이유 문장 + "Try again" / "Cancel this order". 확인이 안 온 주문은 "Do not send this order again." + "Close"만. 직원에게는 "The owner has been told." 를 덧붙이고, 공급처 사이트에서 직접 주문하라는 말은 없다.
    - 배달일 화면은 주문 로봇이 `stop: { reason: "delivery_day", day, offered: [...] }` 모양으로 이유를 넘겨줘야 뜬다. 아직 서버가 이 값을 만들지 않으므로 지금은 모든 문제가 일반 문장 화면으로 나온다. 다른 이유도 같은 `reason`으로 끼워 넣는다.
    - **"Ordered on site"는 사장님만**: 빨간 띠·주문 기록·이 화면 모두 매니저/직원에게는 안 보이고, 서버도 사장님이 아니면 거절한다.

53. **기다리는 화면: 멈춘 이유의 정해진 모양과 품절** (12-04 밤, 52번에 덧붙임):
    - 화면은 주문의 `stop`을 읽는다: `{ reason, who: staff|owner|retry|dev, ordered: no|unclear, items, day: { asked, offered, site }, note, min, said }` (주문 로봇 작업방 표: 공유 노트 `order-robot-stop-reasons.md`). **서버가 이 값을 주문 목록에 `stop`이라는 이름으로 실어 줘야 뜬다** — 아직 안 실린다(로봇은 `why`로 보내기 시작함). 없으면 일반 문장 화면.
    - `who`에 따라: `staff` = 여기서 고쳐 "Send again"(지금 만든 것은 `delivery_day` 하나) · `retry` = "Try again" · `owner`/`dev` = 직원에게는 "The owner has been told." + "Cancel this order"만(사장님에게는 "Try again"도 보임). 아직 안 만든 직원용 고침(`qty_changed` 수량 맞추기, `note_refused` 메모 줄이기, `not_found` 그 줄 빼기)은 일반 문장 + "Try again"으로 나온다.
    - 배달일 화면: `day.offered`의 날짜 버튼 + "No particular day". 고른 날(또는 날짜 없음)로 **같은 주문 기록**을 다시 대기열에 넣는다(`resolve` retry의 `deliverOn`: 날짜 = 그 날, null = 날짜 지움, 없음 = 그대로).
    - **품절은 멈춤이 아니다** (사장님: "지금처럼 나머지만 주문"): 나머지가 주문되면 "Order complete"이고, 상세 카드 위에 주황 알림 "Not included — out of stock: <품목들>"이 뜬다. 카드의 Items·Total은 실제로 주문된 것. 주문 카드에는 기존 문장이 그대로 남는다.
    - 버튼을 눌렀는데 결과가 불명확해 공급처 주문 목록으로 자동 확인 중인 주문(88532b4)은 계속 기다리는 화면("Confirming with the supplier")이고, 결과에 따라 완료 또는 문제 화면으로 간다. 3분이 넘으면 나가기 버튼.

54. **"Same again"은 지난 주문을 펼친 안에** (12-04 밤, 사장님: "전 주문을 보고난후에 생기는 행위니깐 전 주문을 펼친다음에 그안에"):
    - 접힌 카드는 "Last invoice / 3 Dec · 1 item"과 화살표뿐, 줄 전체를 누르면 열린다. 버튼 없음.
    - 펼치면 지난번 품목과 수량("Same again"이 채울 것 그대로) → 그 아래 밝은 회색 알약 "Same again" → Crew에서 보낸 지난 주문이 있으면 그 목록. 화면의 빨간 버튼은 "Send order" 하나뿐.
    - "Same again"이 하는 일은 그대로. Crew 주문 기록이 없고 인보이스만 있는 공급처도 이제 카드가 열린다(전에는 안 열렸다). 휴대폰 전용 카드라 PC는 해당 없음.

55. **배달일 줄은 주문 화면에 있다** (12-04 밤, 사장님: "주문 화면으로 옮겨" — 확인 창 안에만 있어서 찾지 못하셨다). 49번의 위치를 대신한다:
    - 주문 화면(수량 넣는 화면) 아래 막대(품목 수 · 금액 · "Send order") 바로 위에 "Delivery · Usual day" 한 줄(48px). 누르면 "Usual day" + 그 공급처의 앞으로 일주일 배달일 버튼이 펼쳐지고, 고르면 접히며 고른 날이 보인다. **항상 보인다**(품목이 0개여도) — 숨겼다 보였다 하면 화면이 흔들려서.
    - 확인 창에는 고르는 부분이 없다. 읽기 전용 한 줄 "Delivery  Usual day / Mon 7 Dec". "Edit"을 누르면 확인 창이 닫히고 주문 화면으로 돌아가 수량과 날짜를 고친다(전에는 확인 창 안의 수량 고치기 단계로 갔다. 확인 창에 적던 메모는 닫으면 지워진다).
    - 고른 날은 그 공급처의 작성 중인 주문에 붙어 있다. 주문을 보내면 지워지고, 화면을 새로 열면 없다. 더는 고를 수 없는 날은 버린다.
    - 나머지는 그대로: 손대지 않으면 어디에도 날짜를 보내지 않음, 로봇 `deliverOn`, 메시지의 "Delivery: <day>" 줄, 기다리는 화면의 "Pick another day". PC 주문 화면도 합계 줄 위에 같은 줄.

56. **"Same again"은 인보이스(주문) 한 건마다** (12-04 밤, 사장님: "각 인보이스당 붙어야하는거 아냐? … 어떤 주문을 똑같이 한다는거지?"). 54번을 대신한다:
    - 펼친 카드는 최근 기록(인보이스, Crew에서 보낸 주문) 목록뿐. 한 줄을 누르면 그 자리에서 열려 그 건의 품목·수량이 보이고, 그 아래에 **그 건의** "Same again"(밝은 회색 알약)이 있다. 한 번에 하나만 열린다.
    - 떠 있는 "Same again"과 출처가 불분명한 요약 줄은 없앴다. 전에는 "가장 최근 날짜의 인보이스를 전부 더한 값"을 채웠다(같은 날 두 장이면 합계) — 이제는 고른 한 건의 수량만 채운다. 인보이스 수량은 직원 단위로 바꿔 채운다(예: 18.4 kg → 8 fillets).
    - 누르면 수량이 주문 화면에 들어가고 카드가 접힌다 — 채워진 줄과 합계가 바로 보인다.
    - 접힌 머리 줄("Last invoice / 3 Dec · 1 item")과 품목 줄의 "last 4" 글씨는 그대로다. 이 둘은 아직 "가장 최근 날짜 전체" 기준이다.

57. **주문 금액은 어디서나 한 규칙** (12-04 밤, 사장님: 2마리·약 $252 주문이 "1 item · $56"로 보임 / "금액이 아직 56불로 나와"):
    - 규칙: **인보이스가 붙었으면 인보이스 금액 → 아니면, 무게로 청구되는 품목이 없을 때만 공급처 사이트 합계 → 그 밖에는 Crew 예상 금액("≈" 표시).** 무게로 청구되는 품목(예: Pearl 연어)이 있으면 공급처 장바구니 금액은 임시 값이라 합계로 쓰지 않는다.
    - 적용된 곳: 기다리는 화면·완료 화면, 휴대폰 "Recent orders"와 "See all", 공급처 화면의 지난 주문 목록, PC 주문 목록. 빨간 띠에는 금액이 없다.
    - 기다리는 화면의 수량: 품목이 한 줄이면 "2 × 품목 이름", 여러 줄이면 "N items"(주문 화면 아래 막대와 같은 기준 = 줄 수). 기다리는 동안 금액은 주문 화면에서 본 Crew 예상("≈")만.
    - 완료 화면: 위 규칙대로 "Total $797.40" 또는 "Estimated total ≈ $252.00" + 작은 글씨 "Supplier's site shows $56.00 — the final price is on the invoice." PC 목록도 무게 품목 주문은 "Crew expected ≈ $252 · supplier's site shows $56 (final price is on the invoice)".
    - Crew 예상 금액 계산을 바로잡음: 무게 품목은 "마리 수 × 마리당 kg × kg당 값"(전에는 "마리 수 × kg당 값"이라 2마리가 $56로 나왔다). 값을 매길 수 없는 줄이 있으면 예상 금액은 비운다.
58. **"Recent orders" 짧은 목록은 살아 있는 주문만** (12-04 밤, 기획방 권고 — 사장님 답이 다르면 바꾼다):
    - 주문 화면 아래 세 줄 목록에는 취소된 주문이 안 나온다. "See all"에는 흐리게 남는다(기록용).
    - 줄의 시각은 **공급처에 주문이 들어간 때**(주문 버튼이 눌린 시각)이다. 전에는 "Ordered on site"를 누른 시각으로 덮어써졌다. 버튼 시각 기록이 없는 주문(사람이 사이트에서 직접 넣은 것 등)은 "주문됨"으로 표시한 시각이 그대로 나온다.

59. **"다음 배달만 가능" 공급처 — 배달일을 고르지 않고, Crew가 도착일을 알려 준다** (12-06, 사장님: "만약 전날주문만 가능하다면 제대로 안내를 그렇게 해야해"):
    - 공급처 설정(사장님만): 배달 요일 아래 "Next delivery only" 스위치 + "Order cut-off"(주문 마감 시각). 새 요일 칸은 없다 — 기존 "Delivery days"를 그대로 쓴다. 기본은 꺼짐(= 날짜를 고를 수 있는 공급처).
    - 켜진 공급처의 주문 화면·확인 창: 날짜 고르기 대신 사실 한 줄 "Arrives Mon 7 Dec" + 작은 글씨 "Order by 3:00 am Mon for this delivery". 시드니 시각 기준, 마감 전이면 오늘(배달 요일일 때), 지나면 다음 배달 요일. 토요일 마감 뒤·일요일은 월요일.
    - 이런 공급처에는 배달 희망일을 보내지 않는다. 대신 Crew가 안내한 도착일을 로봇 일감에 `expectDay`(YYYY-MM-DD)로 실어 보낸다(주문에도 기록). 사이트의 날짜가 다르면 주문 버튼 전에 멈추는 것은 로봇 쪽 일.
    - 날짜가 달라 멈췄을 때 이런 공급처에는 "Pick another day"가 안 나온다. 이유 한 줄 + "Try again" / "Cancel this order".
    - Pearl은 확인 창에 "Once placed, this order cannot be cancelled or changed in Crew. To change it, use Contact supplier." 한 줄.
    - Pearl(Sushi 매장)은 서버가 켜질 때 한 번만 "다음 배달만 · 마감 03:00"으로 맞춘다. 배달 요일(월–토)은 원래 그 값이라 건드리지 않았다. 이후 사장님이 바꾼 값은 덮어쓰지 않는다. Green Star는 마감 시각을 몰라 그대로 뒀다.
    - 안 한 것: 전날 저녁에 주문을 붙잡아 뒀다가 보내기. 기다리는 화면에 예상 도착일 표시.

60. **함께 쓰는 주문 바구니 — 1단계** (12-06, 사장님 "시안대로 시작". 시안: data/mockups/order-basket.png):
    - 주문 화면의 수량은 이제 휴대폰이 아니라 **Crew에 저장**된다. 매장 + 공급처마다 바구니 하나, 그 매장 사람 모두가 같은 바구니를 본다. 공급처 목록에 "3 items in basket".
    - **품목마다 숫자는 하나** (사장님 결정). 두 번째 사람은 같은 숫자를 바꾸는 것이고 더해지지 않는다. 품목 아래에 "Mina · 2:10 pm", 바뀌었으면 "Jay changed 2 to 3 · 3:45 pm". 바뀐 기록은 모두 남는다(order_basket_log).
    - 동시에 고칠 때: **나중에 저장한 값이 이긴다.** 다른 사람이 바꾼 값은 20초 안에(또는 화면으로 돌아올 때) 보인다.
    - **보낼 수 있는 사람**: 사장님 설정, 매장마다 목록 하나(공급처별 아님). 공급처 설정 화면의 "Who can send orders"에서 사람마다 스위치. 사장님은 항상 가능. 담는 것은 누구나.
    - 사장님이 목록을 건드리기 전에는 **지금처럼 모두 보낼 수 있다**(배포 날 주문이 멈추지 않게). 처음 한 명을 끄는 순간부터 목록이 생기고, 그 뒤 새로 들어온 직원은 꺼진 상태로 시작한다.
    - 보낼 수 없는 사람: 보내기 버튼 대신 "Saved in the basket · Hana or Jay checks and sends it." 서버도 같은 목록으로 막는다(이메일·문자·직접 보냄 기록·사이트 주문 네 길 모두).
    - 보내는 사람: 바구니를 열어 고치고 "Check and send" → 기존 확인 창·기다리는 화면 그대로. 주문이 Crew에 만들어지면 그 공급처 바구니가 비워진다. 실패·멈춤이면 주문이 빨간 띠에 남아 "Try again"으로 이어지고, **주문 전에 취소하면 수량이 바구니로 돌아온다**(그 사이 누가 새로 넣은 숫자는 그대로 둔다).
    - 빨간 띠의 "Try again"/"Send again"도 보내기다: 보낼 수 있는 사람만(서버도 막음). 목록에 없는 사람은 버튼 대신 "Hana or Jay will sort this." 취소는 예전 규칙 그대로.
    - 지난 주문의 2배 이상(그리고 2개 이상 많음)이면 보내는 사람에게 노란 줄 + "last order 2". 새 통계는 만들지 않았다 — 지난 주문 수량과 비교하는 기존 규칙을 썼다.
    - Suggest·Same again으로 들어간 수량도 바구니에 저장된다.
    - 1단계에 없는 것: 확인 알림, 정해진 시각 자동 발송, 고정 주문, 날짜별 바구니. PC 화면은 수량 공유와 보내기 제한만 들어갔고, 누가 바꿨는지 표시와 "Who can send" 설정은 휴대폰 화면에만 있다.

## 진행 중 · 미결
- Yangzi 문자 번호 임시 변경은 끝남 (12-03 저녁): 사장님 시험 두 번(6:09, 6:22) 뒤 원래 번호(끝 373)로 되돌렸고, 시험 주문은 사본(`data/deleted-test-orders-2026-12-03*.json`)을 뜬 뒤 지움. 지금 Sushi 최근 주문은 Nippon 537641 하나.
- **거래처 답장이 갈 곳** — 사장님 결정 대기. 지금은 보내는 메일함으로 감(Reply-To 설정 안 함). 문자 답장은 Crew가 못 읽음.
- **Sandwich의 '거래처에 보일 매장 이름'** — 비어 있음(사장님이 입력). 비어 있으면 예전처럼 "Sandwich (별칭)"으로 나감.

- **휴대폰에서 수량 칸 키보드가 안 뜸** (사장님 제보 12-02). 어느 칸인지(목록 Order 칸 / 주문서 Edit 수량 칸 / Suggest 창 재고 칸), 아이폰인지 물었으나 **답 없음**. 원인 미확인 — 추측으로 고치지 않음. 의심: Suggest 창의 자동 커서(아이폰은 자동으로 커서가 들어간 칸에 키보드를 안 띄울 때가 있음).
- **사장님 확인 대기**: 배달 요일 처음 값(PLAN 365줄). Nippon은 월요일 추가됨(11-30), 나머지 공급처는 확인 안 받음.
- **매니저가 Settings에 주문 방식 정보 채우기** — 비어 있는 공급처가 있음(예: 11-30 당시 Escalate). 현재 상태 미확인.
- **거래처별 주문 마감 시각 칸** — 만들기로 했으나 아직 시작 안 함(12-03). 알림 보내기는 [문자·알림] 방.
- **아침 주문 알림 계산** — 만들어 배포함(12-03). **아직 아무 데도 올리지 않음**: 사장님이 견본 `data/order-reminder-sample-2026-12-03.md`(커밋 안 됨)를 보고 승인·조정해야 첫 글이 나감. 조정 후보: 거래처별로 묶기, 주말 알림 당기기, 개수 한도. 아래 '아침 주문 알림 — 연결 방법' 참고.
- **2단계: 다른 공급처가 더 싸면 안내**(PLAN 401줄) — 시작 안 함. [상품] 방의 같은 묶음·100g당 가격이 재료가 됨 → 어느 방 일인지 기획방이 정해야 함.
- **3단계: 공개 견적**(PLAN 402줄) — 시작 안 함.
- **주문 ↔ 인보이스 대조(C-4)**: PLAN 425줄에 "구현·로컬 검증, 배포 승인 대기"로 남아 있음. 실제 배포 여부 미확인.
- 메모를 공급처 사이트에 넣기(Pearl 배송 코멘트 등)는 [주문 로봇] 방 일.
- (나중) 연어 평균 무게 자동 보정, 실패한 주문 '다시 보내기' 버튼 없음.

## 아침 주문 알림 — 연결 방법 ([문자·알림] 방과의 약속)

- **부르는 법:** `GET /api/robot/order-reminder` — 로봇과 같은 열쇠를 `Authorization: Bearer <ORDER_ROBOT_TOKEN>` 머리말로 보낸다(다른 `/api/robot/*`와 같음. `x-robot-token` 머리말은 받지 않음 → `robot/remind.mjs`는 이 머리말로 맞춰야 함). 날짜를 안 주면 시드니 오늘, `?date=YYYY-MM-DD`로 다른 날을 볼 수 있다. **`?store=Sushi`를 붙이면 그 매장 글만** 나온다 — 첫 적용은 Sushi만이므로 꼭 붙일 것(안 붙이면 Sandwich 글도 같이 나옴). 읽기만 하며 아무것도 저장·발송하지 않는다.
- **돌려주는 것:** `{ date, text, stores: [{ store, text, suppliers: [{ supplier, items: [{ name, usualQty, unit, interval, last }] }] }] }`.
  - `text` = 그날 올릴 글 전체(매장별 글을 빈 줄로 이어 붙임). **해당 물품이 없으면 `""`** → 아무것도 올리지 않는다.
  - 매장별로 따로 올리려면 `stores[].text`를 쓴다.
  - **글 모양(12-03 사장님이 직접 정함, 주소·응답 칸은 그대로이고 글 내용만 바뀜):** 진짜 줄바꿈(`\n`)이 들어 있으니 그대로 올린다. 매장 이름은 글에 없다(단톡방이 그 매장 방이라서) → 반드시 `?store=`로 한 매장만 받을 것.
    ```
    [Order]
    Guys, we usually ordered around now
    Maru Food
    Breaded Prawn (usually 6),
    Crab Claw (usually 2), +6 more

    Nippon Food Supplies
    Eel Sauce (usually 10)
    ```
    거래처 이름 한 줄 → 물품 한 줄에 하나(쉼표로 끝, 마지막 줄은 쉼표 없음, 5개 넘으면 마지막 줄에 `, +N more`) → 거래처 사이 빈 줄 하나.
- **하루 한 번, 아침에** 부르면 된다. 같은 날 여러 번 불러도 같은 글이 나온다(서버는 '보냈음'을 기억하지 않음 — 중복 방지는 보내는 쪽 몫).
- 서버 안에서 직접 쓰려면 `orderReminder(day?)` (`server/orderingStore.ts`). 규칙은 `shared/orderReminder.ts`, 검사는 `npx tsx shared/orderReminder.check.ts`.
- 규칙 요약: 최근 26주 중 8주 이상 산 물품만 / 알림 날 = 마지막 인보이스 날 + 보통 간격 − 1, 그날 하루만 / 주문 요일이 정해진 거래처는 가장 가까운 주문 요일 / 4일보다 자주 오는 물품, 이미 Crew 주문(보냄·진행 중)에 든 물품, 숨긴 물품, 사장님이 고르지 않은 묶음 상품은 제외.

## 알려진 문제 · 주의

- Settings의 요일 버튼을 연달아 빠르게 누르면 일부가 저장되지 않는다(12-03 Nippon에서 4개 연속 누름 → 2개 누락, 하나씩 다시 눌러 맞춤). 고치지 않음 — 기획방에 알림.

- `employees.can_order` / `can_set_order_usage` 칸은 DB에 남아 있으나 더 이상 안 읽음.
- EMPLOYEE 역할(일반 직원)은 Access Control 표에 칸이 없어 Settings를 켤 방법이 없음(의도된 동작).
- 주문 단위는 이름의 '(400/CTN)' 표기를 우선 읽음 — 표기 없는 물품은 인보이스 단위 또는 ea로 보일 수 있음.
- 추천은 그 계절(학기/방학) 인보이스 기록이 2주 이상 있어야 나옴. 없으면 추천 없음.
- Yangzi River는 품목 인보이스가 안 와서 주문 목록에 물품이 없음(11-28 요청 메일 발송, 답 미확인).
- 휴대폰 홈 화면 앱은 완전히 껐다 켜야 새 화면이 뜸.
- 운영 사이트가 앱 내장 브라우저에서 막힌 적 있음(12-03 [상품] 방 기록) → 화면 확인 방법 점검 필요.

- **화면 가격의 GST**: 12-03 낮까지 운영 `product_prices`는 GST 포함으로 다시 만들어지지 않았음(재추출 조회문 괄호 오타로 재추출이 실패하고 있었음 → fa4b388에서 고쳐짐. 이 방은 서버 시작 1분 뒤에도 돌도록 보탬). 최소 주문 계산은 품목별 `exRatio`·`gstRate`(인보이스 줄에서 읽음)로 하므로 가격이 GST 포함이든 제외든 GST 제외 합계는 맞음. GST 포함형 양식(Yangzi·Primeline)은 비율을 몰라 범위로 계산.
- 내장 브라우저는 운영 사이트가 막혀 있음 → 화면 확인은 Aside로(보기만, Send order 누르지 않기).

## 주요 파일

- 화면: `client/src/pages/admin/Ordering.tsx` (`OrderingPanel` — 컴퓨터 `/admin/ordering`와 휴대폰 직원 화면이 같이 씀). 휴대폰 쪽 끼우는 곳: `client/src/pages/mobile/EmployeePortal.tsx`
- 서버 계산·저장: `server/orderingStore.ts` (권한 `orderingPerms`, `ORDERING_SETTINGS_ROUTE`)
- 서버 주소: `server/routes.ts` 4550~4750줄 `/api/ordering/...`
- 추천 계산·목록 위/아래·최소 주문 판단: `shared/orderQty.ts` (`suggestQty`, `coverDays`, `onOrderList`, `minOrderCheck`) + 검사 `shared/orderQty.check.ts`
- 직원 단위: `shared/orderUnits.ts` + `.check.ts` / 포장 크기: `shared/packSize.ts`([상품] 방과 공유)
- 표: `ordering_usage`, `ordering_supplier_settings`(order_days=배달 요일, place_days=주문 요일, 주문 방식), `ordering_stock`, `ordering_pins`, `purchase_orders`, `purchase_order_lines` — `shared/schema.ts` 579줄~, 추가 칸은 `server/bootstrap-migrations.ts`
- 권한 줄: `server/bootstrap-migrations.ts` 438줄 ('Ordering – Settings')

---

## 주문 로봇 작업방이 남긴 메모 (2026-12-04 밤) — `Ordering.tsx`에 작은 추가

사장님 승인("둘다해")으로 주문 로봇 작업방이 이 방 파일에 아래만 넣었다. 모양은 기존 것을 따랐고(회색 알약 `BTN_QUIET`, lucide `CalendarDays`), 다듬는 것은 이 방 몫.

- `DeliveryDayChange` (펼친 주문 카드, 사장님 + `sent` 주문만): "Supplier changed the delivery day" 버튼 → `<input type="date">` + Save → `PUT /api/ordering/:storeId/orders/:orderId/delivery-day { day }`.
- 주문 카드의 배달일 표시: `showDay()`로 `YYYY-MM-DD`는 "Mon 7 Dec"처럼, 바뀐 날이면 뒤에 "· changed by owner". 주문 목록 항목에 `deliveryChange { was, by, at }`가 새로 온다.
- **안 건드린 것**: `OrderWait.tsx`의 완료 화면 "Delivery" 줄은 `supplierDelivery`를 그대로 보여 준다. 사장님이 바꾼 날은 `YYYY-MM-DD`로 저장되니, 거기서도 `dayLabel`로 보여 주려면 이 방에서 고칠 것.
- 주문 목록에 같이 새로 오는 것: `stop`(멈춘 이유 자료), `leftOut`([{code, name}] — 품절로 빠진 줄). 설명은 docs/rooms/order-robot.md §28.
