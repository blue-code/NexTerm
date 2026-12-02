[Document Path]
\conductor\tracks\track_20261130_free_pro_addon\review.md

---
트랙ID: track_20261130_free_pro_addon
문서경로: \conductor\tracks\track_20261130_free_pro_addon\review.md
프로젝트명: NexTerm
작업일시: 2026-11-30
작성자: Kent
문서유형: Review
세션목적: 무료 + Pro 전환 결과 보고 (코드·테스트·Codex 점검·Partner Center 초안·오너 할 일)
track_status: draft
parent_track: (없음)
depends_on: []
impact_matrix:
  track_20261130_free_pro_addon: High
---

# 무료 + Pro 전환 결과 보고

## 1. 구현 결과 요약

- 브랜치 `feature/free-pro-addon` (master 대비 커밋 5개, 48개 파일): 08bd5fe → 21f5280 → 3499cac → 91bb97d → 9c21f31. 앱 버전은 1.1.0이다.
- 스토어 앱을 **무료 + Durable 애드온 `nexterm_pro`(평생 이용권)** 구조로 바꿨다. Partner Center에는 애드온 Store ID 9NR8FPN9LWV3로 생성했다.
- Pro 판단은 **애드온 소유만** 본다. 요구사항 3("앱 정식 구매자 = Pro")은 코디네이터 결정으로 폐기했다. 완전 Free 앱에서는 모든 설치자가 IsActive && !IsTrial을 받기 때문이다. 유료 시절 판매가 0건이라 보호할 구매자도 없었다. 대신 "앱 본체 라이선스를 보지 않는다"를 테스트로 고정했다.
- 스토어 접근은 .NET Framework 4.8 도우미 `NexTermStore.exe`가 맡는다. main이 자식 프로세스로 띄워 stdout JSON을 받는다. 로컬 MSIX 등록 실행에서 도우미가 패키지 ID를 물려받는 것(`packageIdentity=true`)과 `source=store`를 확인했다.
- 오프라인이면 `%APPDATA%\nexterm\license.json` 캐시로 동작한다. 구매 직후에는 24시간 유예가 있고, 세션 래치는 화면 상태에만 적용한다.
- 업그레이드 안내는 **잠긴 기능을 눌렀을 때만** 뜬다. 시작 팝업은 없다. 평소에는 사이드바 하단의 작은 `Pro` 버튼과 상태바의 잠긴 사용량 칩만 보인다.

### 무료 / Pro 경계

| 기능 | 무료 | Pro | 기준 |
|---|---|---|---|
| 워크스페이스 | 3개 | 무제한 | 프로젝트 2~3개 병행은 무료로 체감한다. 그 이상은 매일 쓰는 사람이다 |
| 워크스페이스당 패널 | 4개 | 무제한 | 에이전트 2~3개 + 셸 1개를 나란히 띄우는 핵심 장면이 무료로 된다 |
| 창 | 1개 | 무제한 | 창마다 워크스페이스 한도가 따로 걸리는 우회를 막는다 |
| 터미널·셸 선택·AI 에이전트 원클릭 실행 | ✅ | ✅ | 핵심 가치. 잠그면 체험이 안 된다 |
| Git/PR/포트 사이드바, 에이전트 완료 알림 | ✅ | ✅ | 핵심 가치 |
| 커맨드 팔레트, 빠른 명령, 세션 복원, 탐색기 통합, 마크다운 뷰어, `nt` new-split | ✅ | ✅ | 기본기. 잠가도 구매 동기가 되지 않는다 |
| 내장 브라우저 패널 (+ `nt` 브라우저 원격 제어) | — | ✅ | 부가 도구지만 쓰는 사람에게는 강한 구매 이유 |
| AI 사용량(쿼터) 상태바 | 잠긴 칩 | ✅ | 매일 쓰는 사람에게 가치가 쌓인다. 칩으로 존재를 알린다 |
| 테마 | Dark·Light | 전체 + 배경 이미지 | 꾸미기는 오래 쓸 사람의 구매 동기 |
| 배치 파일 `start` 콘솔을 패널로 가로채기 | — (원래 콘솔 창 유지) | ✅ | 무료 한도 때문에 받아 줄 수 없을 때 사용자 프로세스를 죽이지 않게 |

숫자는 `src/shared/pro-features.ts` 한 곳에만 있다. 세션 복원으로 이미 한도를 넘은 레이아웃은 지우지 않고, 더 늘리는 것만 막는다.

## 2. 설계 대비 차이

- 요구사항 3 폐기(위 참고). 앱 본체 라이선스를 보는 코드는 없다.
- "창 1개" 한도와 "무료는 콘솔 가로채기 안 함"은 Codex 지적(창을 늘리는 우회, 한도를 넘는 자동 패널)을 막으려고 추가했다.
- 스토어 밖 실행(개발, GitHub NSIS/Portable)은 **개발자 모드 = 기본 Pro**다. 공개 저장소(MIT) 배포본의 기존 동작을 유지하려는 것이다. 무료 화면은 `--license=free`로 확인한다.

### 테스트 결과

| 종류 | 결과 | 근거 |
|---|---|---|
| 단위 (Vitest) | **197개 통과** (13개 파일) | `npm run test`. 라이선스 규칙·유예·래치·revision·캐시 원자적 기록·도우미 프로토콜·무료 경계·4개 언어 문구 |
| UI 스모크 | **26/26 통과** (연속 2회) | `node scripts/ui-smoke-pro.js <폴더> <playwright-core>`. 임시 userData로 실행해 무료 잠금·안내 창·Pro 해제·무료로 복원된 브라우저 잠금을 확인 |
| 로컬 MSIX | 통과 | appx를 풀어 `Add-AppxPackage -Register` → 로그 `packageIdentity=true`, `source=store` (`screenshots/msix-local-license-log.txt`). 확인 후 등록 해제 |
| 실제 결제 창·구매·복원 | **미확인** | 애드온 게시 + 플라이트 설치본이 있어야 한다(오너 제출 후) |

### Codex 점검

| 회차 | 결과 | 처리 |
|---|---|---|
| 1차 (`codex-review-1.md`) | 14건 (높음 2) | 12건 수정(91bb97d). #10 CLI 거절 응답 구조화, #13 오프라인 캐시 신뢰는 기술 부채로 남김 |
| 재점검 (`codex-review-2.md`) | 높음 2건 해소 확인, 후속 7건 | 7건 모두 수정(9c21f31) |
| 3차 최종 확인 | **받지 못함** | Codex 사용 한도(12/4 18:40까지). 오너 흐름의 필수 단계(재점검)는 완료 |

주요 수정
- 결제 호출을 WinForms 메시지 루프의 STA 스레드에서 실행한다. 콘솔 `[STAThread]`만으로는 첫 await 뒤 스레드 풀로 넘어가 결제 창이 안 뜰 수 있다.
- 무료로 복원된 브라우저 패널은 webview 없이 잠긴 안내로 그린다.
- 패키지 ID가 없으면 스토어를 부르지 않는다. 패키지 밖의 "미소유" 응답이 구매자 캐시를 덮던 문제다.
- 구매 직후 24시간 유예를 캐시에 남긴다. 래치는 영구 캐시에 남기지 않는다.
- 동시 구매를 직렬화하고, 스냅샷에 revision을 붙였다.
- 사용량 폴링 세대를 관리하고, main의 `usage:get`에서도 Pro를 확인한다.
- 가격 조회는 시간 예산 안에서 하고 취소할 수 있게 했다.

## 3. 잘된 점

- 판단 로직(경계·라이선스)을 스토어 없이 테스트할 수 있는 순수 모듈로 분리해, Codex 지적 대부분을 테스트 먼저 고쳤다.
- 패키지 밖에서도 StoreContext가 예외 없이 "미소유"를 준다는 함정을 조기에 확인했고, 진단 필드와 방어 코드로 막았다.
- 진입점이 workspace.ts의 함수로 모여 있어 잠금이 한 곳에서 끝났다.

## 4. 아쉬운 점

- **오너 데이터 1건 덮어씀:** 첫 로컬 MSIX 확인 때 MSIX가 `%APPDATA%\nexterm`을 가상화하지 않아 `session.json`이 새 내용으로 바뀌었다. 원본은 11/05 것이라 앱의 24시간 세션 만료로 이미 복원되지 않을 상태였지만, 되돌릴 수는 없다. `settings.json`은 영향이 없다. 이후 실행부터는 백업 후 복원했고 해시 일치를 확인했다.
- Codex·Claude 사용 한도와 Partner Center 세션 만료로 대기 시간이 길었다.
- 실제 결제 창(다른 프로세스 HWND를 부모로 쓰는 방식)은 플라이트 전까지 검증할 수 없다.

## 5. 기술 부채 후보

1. CLI(`nt`) 명령이 무료 한도에 막혀도 파이프 응답은 `forwarded: true`다(Codex #10). 렌더러 결과를 요청 ID로 되돌리는 구조 변경이 필요하다. 배포되는 PowerShell `nt`는 원래 응답을 읽지 않는다.
2. 오프라인 캐시(`license.json`)는 서명·만료가 없다(Codex #13). 손으로 고치고 계속 오프라인이면 Pro가 된다. 온라인이 되면 스토어 응답으로 덮인다. $0.99 상품이라 수용했다.
3. 공개 저장소에서 직접 빌드하면 모든 기능이 열린다(의도된 정책).
4. 사용량 상태바를 "Claude 1개만 무료"로 여는 안은 전환 데이터를 보고 검토할 만하다.

## 6. 후속 작업 — 오너가 할 일 (정확한 화면·버튼)

### 6-0. 현재 Partner Center 상태 (제출은 아무것도 하지 않음)

| 대상 | 상태 |
|---|---|
| 애드온 `nexterm_pro` (Durable, 평생, $0.99, 4개 언어 목록) | Submission 1 초안. 모든 섹션 Complete. "Submit to the Store" 앞에서 멈춤 |
| 앱 제출 2 (10/02 초안 재사용) | 가격 **Free** 저장. 6개 언어 설명 앞머리에 "무료 + Pro" 안내와 What's new 저장. **패키지는 아직 1.0.14** → 6-1에서 교체 |
| 패키지 플라이트 | 미생성 → 6-2 |
| 10/02 초안의 원래 변경 | 공개 버전과 설명·기능 목록·패키지·가격이 같아 실질 변경이 없었다. 삭제하지 않고 이번 제출의 바탕으로 썼다 |
| Free 전환 전 확인 | 출시 후 6개월 페이지 방문 178 / 설치 0 / 판매 0. 유료 구매자가 없다 |

**가격:** Pro는 기본값으로 현재 앱 가격과 같은 **$0.99**로 뒀다. 바꾸려면 Partner Center → NexTerm → Add-ons → nexterm_pro → Submission 1 → **Pricing and availability** → Market groups의 Default → **Retail price** 드롭다운 → **Save draft**.

### 6-1. 앱 제출 2에 1.1.0 패키지 넣기 (Partner Center 세션이 만료돼 작업자가 못 한 경우)

1. Partner Center → Apps and games → **NexTerm** → Product update(Submission 2) → **Packages**.
2. 기존 `NexTerm-1.0.14-Setup.appx` 행의 **Remove**.
3. `D:\DEV\MY_PROJECT\NexTerm\release\NexTerm-1.1.0-Setup.appx`(117.5MB)를 끌어다 놓고, 검증(Validated)이 끝나면 **Save**.
4. (권장) **Submission options** → "Publish this submission manually"를 선택하고 **Save**. 애드온 게시를 확인한 뒤 공개 시점을 고를 수 있다.

### 6-2. 패키지 플라이트 (비공개 확인)

1. NexTerm 개요 → **Manage package flights** → **Create new package flight**.
2. 이름 `Pro test`, 그룹은 기존 **Sukhaverse testers**(Known users)를 선택 → **Create flight**.
3. Packages에 같은 1.1.0 appx를 올리고 **Save**. 여기까지가 "제출" 직전이다.
4. 오너가 **Submit to the Store**를 누른다. 인증 후 테스터 계정 PC에서 설치해 아래를 확인한다.
   - 무료 잠금
   - Pro 구매 창이 NexTerm 창 위에 뜨는지
   - 취소 / 구매
   - 재시작 후 Pro 유지
   - 다른 PC에서 "구매 복원"

   애드온 구매 테스트에는 애드온이 게시돼 있어야 하므로 6-3의 1번을 먼저 하거나 함께 한다.

### 6-3. 제출 순서 (애드온은 앱이 그것을 아는 버전과 함께)

1. **애드온 nexterm_pro → Submit to the Store.** 기존 1.0.14는 이 애드온을 모르므로 노출돼도 앱 동작에 영향이 없다.
2. (플라이트로 구매·복원 확인)
3. **앱 제출 2(1.1.0 + Free + 설명) → Submit for certification.** 애드온이 게시되기 전에 앱이 Free로 풀리면 Pro를 살 수 없는 공백이 생긴다. 수동 게시로 두고 애드온 게시를 확인한 뒤 **Publish now**를 누른다.

### 6-4. 코드

- 브랜치 `feature/free-pro-addon` 리뷰 후 master 병합(작업자는 병합·푸시하지 않음).
- 3차 Codex 확인이 필요하면 12/4 18:40 이후에 받는다.

### 스크린숏 경로

`D:\DEV\MY_PROJECT\NexTerm\conductor\tracks\track_20261130_free_pro_addon\screenshots\`
- 01~07: 무료 시작 화면, 워크스페이스·패널 한도, 브라우저·사용량·테마 잠금, Pro 해제
- 08: 무료로 복원된 브라우저 패널의 잠긴 안내
- 10·11(Partner Center 화면 캡처)은 계정 정보가 보여 저장소에 넣지 않았다
- `msix-local-license-log.txt`: 로컬 MSIX 실행 로그
- `results.json`: UI 스모크 26개 항목 결과

## 7. 추가 수정 — 1.1.1 작업 표시줄 아이콘 (2026-12-02, 브랜치 `fix/taskbar-icon`)

1.1.0 제출(인증 중)과 별개로, 다음 제출용 1.1.1을 만들었다. 1.1.0 제출은 건드리지 않았다.

| 항목 | 1.1.0 | 1.1.1 |
|---|---|---|
| `build/appx` | 없음 → electron-builder 기본 **Electron 로고**가 들어감 | NexTerm 마크(`scripts/make-appx-assets.ps1`로 생성, PNG 커밋) |
| targetsize unplated | 없음 | 16/24/32/48/256 × plated·unplated·lightunplated |
| `resources.pri` | 없음 | electron-builder가 makepri로 생성(파일명에 `.targetsize-`가 있으면 자동). 덤프로 15개 변형 색인 확인 |
| BackgroundColor | `#1a1b26` → 짙은 남색 사각 판 | `transparent` |

- 확인: 개발자 모드에서 별도 Identity(`3067F945.NexTermIconCheck110/111`)로 나란히 등록해 어두운 작업 표시줄에서 비교 후 제거.
  `screenshots/12-taskbar-110-electron-logo-plate.png`(판 + Electron 로고), `screenshots/13-taskbar-111-unplated.png`(판 없음).
- 미확인: 밝은 작업 표시줄(lightunplated), 스토어 인증 후 실제 스토어판 표시. 스토어 목록의 앱 아이콘(Partner Center 업로드 이미지)은 패키지와 별개다.
- 오너 할 일: 1.1.0 인증·게시가 끝난 뒤 다음 제출에 `release\NexTerm-1.1.1-Setup.appx`를 올린다.
