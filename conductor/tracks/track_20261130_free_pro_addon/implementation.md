[Document Path]
\conductor\tracks\track_20261130_free_pro_addon\implementation.md

---
트랙ID: track_20261130_free_pro_addon
문서경로: \conductor\tracks\track_20261130_free_pro_addon\implementation.md
프로젝트명: NexTerm
작업일시: 2026-11-30
작성자: Kent
문서유형: Implementation
세션목적: 무료 + Pro 구조 구현 설계와 스토어 반영 순서
track_status: draft
parent_track: (없음)
depends_on: []
impact_matrix:
  track_20261130_free_pro_addon: High
---

# 무료 + Pro 구현

## 1. 구현 전략

스펙(경계·라이선스 계약) → 테스트 → 구현 순. 판단 로직은 스토어 없이 테스트 가능한 순수 모듈로, 스토어 접근은 별도 exe로 분리한다.

## 2. 아키텍처

```
렌더러                         main                                   도우미(자식 프로세스, 패키지 ID 상속)
pro.ts ──license:get/refresh──▶ LicenseService ──StoreGateway──▶ StoreHelperGateway ──execFile──▶ NexTermStore.exe
 ▲  guard*() 잠금                 │  캐시(license.json)                                         StoreContext
 └──────license:changed─────────┘  세션 래치                                                   GetAppLicenseAsync / RequestPurchaseAsync
shared/pro-features.ts (무료 한도·테마 규칙, 양쪽 공용)
```

## 3. 컴포넌트 설계

| 파일 | 책임 |
|---|---|
| `src/shared/pro-features.ts` | FREE_LIMITS(워크스페이스 3, 패널 4), FREE_THEMES(dark, light), canCreateWorkspace / canAddPanel / isThemeAvailable / effectiveTheme / canUseFeature |
| `src/shared/types.ts` | LicenseSnapshot, LicenseSource, PurchaseOutcome (IPC 계약) |
| `src/main/services/license-service.ts` | LicenseService(판단·캐시·래치·변경 알림), FileLicenseCache, StoreHelperGateway |
| `src/main/services/license-helper-protocol.ts` | 도우미 stdout JSON 해석. 애매하면 Pro로 해석하지 않음 |
| `native/store-helper/NexTermStore.cs` | `status` / `purchase <hwnd>`. 제품 ID `nexterm_pro`, C# 5 문법 |
| `scripts/build-store-helper.js` | Roslyn csc(없으면 기본 csc)로 dist/store-helper/NexTermStore.exe 빌드. `npm run build`에 포함 |
| `src/renderer/pro.ts` | 스냅샷 보관, guardNewWorkspace / guardNewPanel / guardFeature, 업그레이드 안내 창, 사이드바 Pro 버튼 |
| `src/main/main.ts` | IPC license:get / license:refresh / license:purchase, license:changed 방송, 시작 시 백그라운드 refresh |
| `src/main/preload.ts` | 위 채널 화이트리스트 |
| `package.json` | 버전 1.1.0, build.win.extraResources로 exe를 resources/store-helper/에 포함 |

잠금 지점: workspace.ts(createWorkspace, splitPanel, openBrowserPanel, openMarkdownPanel), panel-launcher.ts(팝업 열기 전), app.ts(테마 select, 배경 이미지 입력·찾아보기), usage-status.ts(조회 중단 + 잠긴 칩), command-palette.ts(무료일 때 "Pro 업그레이드" 항목).

## 4. 데이터 흐름

1. main 시작: 캐시로 LicenseService 초기화 → 창 생성 → 백그라운드 refresh(도우미 status).
2. 렌더러 init: `license:get`(메모리 값 즉시) → 테마·배경·상태바를 무료/Pro에 맞게 적용 → 이후 `license:changed` 구독.
3. 잠긴 기능 클릭: guard*() false → 안내 창(가격 없으면 refresh로 다시 물음).
4. 구매: `license:purchase` → main이 창 HWND를 붙여 도우미 purchase → purchased/alreadyOwned면 래치+캐시 → `license:changed` → 렌더러 reapplyLicense.
5. 복원: `license:refresh` → 스토어가 계정 라이선스를 돌려주면 Pro.

## 5. 예외 처리

| 상황 | 동작 |
|---|---|
| 오프라인 / 스토어 오류 | 캐시 유지(source=cache). 캐시는 덮어쓰지 않음 |
| 캐시 없음 + 오프라인 | 무료 |
| 애드온 미게시·판매 지역 밖 | addonAvailable=false, 구매 시 unavailable 안내 |
| 구매 직후 스토어 캐시 지연 | 세션 래치로 Pro 유지 |
| 환불 등으로 소유 해제 | 다음 온라인 refresh에서 무료로 |
| 도우미 출력 이상 | status는 예외(→캐시), purchase는 failed |
| 스토어 밖 실행에서 구매 클릭 | "스토어 설치본에서만" 안내 |
| 세션 복원으로 한도 초과 | 지우지 않음. 더 늘리는 것만 막음 |
| 자식 콘솔 자동 패널(배치 파일의 start) | 무료는 가로채지 않는다 — 원래 콘솔이 별도 창으로 그대로 실행된다. Pro만 패널로 전환 (Codex #8, 재점검 #7) |
| Pro→무료 하향 시 창이 여러 개 | 열린 창은 닫지 않되, 창이 1개가 될 때까지 새 워크스페이스 생성 차단 (재점검 #3) |
| 무료에서 nt new-window | 파이프 최상위 error `pro-required`로 거부 + 열린 창에 안내 창 요청 |

## 6. 테스트 전략

- 단위(Vitest): pro-features(경계 숫자·테마), license-service(캐시·래치·오프라인·앱 라이선스 무시·동시 refresh·개발자 모드), license-helper-protocol(파싱·불량 입력), pro-i18n(4개 언어 키 누락).
- UI 스모크: `node scripts/ui-smoke-pro.js <폴더> <playwright-core 경로>` — 임시 userData로 --license=free / --license=pro 실행, 22개 확인 + 스크린숏.
- 로컬 MSIX: appx를 풀어 `Add-AppxPackage -Register`로 실행 → 로그에서 packageIdentity=true / source=store 확인 후 등록 해제.
- 플라이트: Known users 그룹(Sukhaverse testers)에 1.1.x 패키지 배포 → 실제 결제 창·복원 확인(오너 제출 후).

## 7. 개선 포인트

- 스토어 반영 순서(애드온 → 앱): 아래 "8" 참고.
- 무료 한도는 전환 4주 데이터를 보고 조정.
- 사용량 상태바를 "Claude 1개만 무료"로 푸는 안도 검토 가치 있음(체험 후 구매 유도).

## 8. 스토어 반영 순서 (오너 작업)

애드온은 앱이 그 애드온을 아는 버전(1.1.x, 제품 ID nexterm_pro)과 함께 심사·게시돼야 한다. 그리고 앱이 Free가 되는 순간 Pro를 살 수 있어야 한다.

1. 패키지 플라이트(Sukhaverse testers) 제출 → 설치해 구매·복원 확인. 플라이트 패키지만으로도 애드온 구매 테스트를 하려면 애드온이 게시돼 있어야 하므로, 애드온 제출(2)을 먼저 하거나 같이 한다.
2. 애드온 nexterm_pro 제출(가격 $0.99, 앱 목록에 표시). 기존 1.0.14는 애드온을 모르므로 노출돼도 앱 기능에 영향 없다.
3. 애드온이 게시된 뒤(또는 동시에) 앱 제출 2(패키지 1.1.x + 가격 Free + 설명 "무료 + Pro") 제출. 앱 제출 옵션을 "수동 게시"로 두면 애드온 게시를 확인한 뒤 앱 공개 시점을 고를 수 있다.
