[Document Path]
\conductor\tracks\track_20261130_free_pro_addon\codex-review-1.md

---
트랙ID: track_20261130_free_pro_addon
문서경로: \conductor\tracks\track_20261130_free_pro_addon\codex-review-1.md
프로젝트명: NexTerm
작업일시: 2026-11-30
작성자: Kent
문서유형: Review
세션목적: Microsoft Store 무료 앱과 Pro 애드온 전환 코드 리뷰
track_status: draft
parent_track: (없음)
depends_on: []
impact_matrix: {}
---

# 무료 앱과 Pro 애드온 전환 코드 리뷰

## 1. 구현 결과 요약

Electron 데스크톱 앱의 `feature/free-pro-addon` 브랜치에서 `git diff master...HEAD`를 검토했다. 범위에는 구현 커밋 `08bd5fe`와 진단 및 문서 변경이 포함된다(HEAD `3499cac`). 결제 호출의 UI 스레드 보장과 복원된 브라우저의 잠금을 출시 전 우선 수정해야 한다. `npm run test`는 12개 파일의 170개 테스트를 통과했고 `npm run build`는 Windows 스토어 도우미를 포함해 통과했다. 앱 실행과 스토어 조작은 검증 범위에서 제외했다.

## 2. 설계 대비 차이

1. **높음 — 스토어 결제 요청이 UI 스레드를 벗어난다**  
   `native/store-helper/NexTermStore.cs:38,58,116–132`  
   콘솔 진입점의 `[STAThread]`는 최초 스레드에만 적용된다. 메시지 루프와 동기화 컨텍스트가 없는 상태에서 카탈로그 비동기 조회가 대기하면, 이후 결제 호출은 보통 스레드 풀에서 재개된다. Store API는 UI 스레드에서 호출해야 하며 이를 위반하면 유효한 HWND를 전달해도 결제 창이 뜨지 않거나 `0x80070578`이 발생할 수 있다. 결제 호출을 메시지 루프가 있는 STA UI 스레드에 디스패치하거나 Electron의 창을 소유한 UI 스레드에서 네이티브 브리지로 호출한다. 프로세스 간 HWND는 문서에 별도 지원 보장이 없으므로 플라이트에서 결제 창 표시, 포커스, 취소, 부모 창 종료를 확인한다. [StoreProduct 결제 호출 요구 사항](https://learn.microsoft.com/en-us/uwp/api/windows.services.store.storeproduct.requestpurchaseasync) · [StoreContext 데스크톱 초기화 예제](https://learn.microsoft.com/en-us/windows/uwp/monetize/in-app-purchases-and-trials) · [IInitializeWithWindow 계약](https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/nf-shobjidl_core-iinitializewithwindow-initialize)

2. **높음 — 복원된 브라우저는 무료 상태에서도 작동한다**  
   `src/renderer/session.ts:61–76`, `src/renderer/render.ts:323–325,345–368`, `src/renderer/app.ts:61–73`, `src/renderer/ipc-commands.ts:48–72`  
   이전 유료 버전이나 Pro에서 저장한 세션을 무료로 열면 브라우저 패널을 그대로 복원하고 실제 웹뷰를 띄운다. 시작 시 Pro 캐시가 나중에 무료로 정정돼도 이미 열린 브라우저를 내리지 않는다. 이 상태에서는 일반 탐색과 CLI의 기존 브라우저 제어도 계속 작동한다. 저장된 패널과 URL은 유지하고 무료에서는 잠긴 안내를 렌더링한다. 라이선스 변경 시 브라우저 콘텐츠를 다시 적용하고 기존 웹뷰를 제거한다. CLI 제어에도 같은 권한 검사를 적용한다.

3. **중간 — 스토어 반영이 늦으면 재시작 시 구매자가 잠긴다**  
   `src/main/services/license-service.ts:115–119,134–143,164–166`  
   구매는 즉시 해제되고 같은 세션에서는 래치가 늦은 미소유 응답을 막는다. 직후 앱을 재시작하면 래치가 사라진다. Store 라이선스가 아직 갱신되지 않아 첫 조회가 미소유를 반환하면 직전에 구매 확인으로 기록한 캐시도 즉시 무료로 덮인다. 구매 확인 근거와 일반 조회 결과를 구분해 기록하고, 새로 구매한 건에만 짧고 제한된 확인 유예와 재시도를 적용한다. 유예 종료나 확인된 소유권 취소에는 Store 결과를 반영한다. [Store 라이선스 조회와 오프라인 캐시](https://learn.microsoft.com/en-us/uwp/api/windows.services.store.storecontext.getapplicenseasync)

4. **중간 — 패키지 ID가 없는 조회가 미소유로 확정된다**  
   `native/store-helper/NexTermStore.cs:75–114`, `src/main/services/license-helper-protocol.ts:21–35`, `src/main/services/license-service.ts:134–142`  
   저장소의 분석 문서에 따르면 패키지 밖의 도우미도 예외 없이 미소유를 반환할 수 있다. 현재 `packageIdentity=false`는 로그에만 남으므로 자식 실행 환경이 패키지 ID를 얻지 못하면 기존 구매자의 캐시까지 무료로 덮인다. 도우미에서 Store 호출 전에 패키지 ID를 확인하고 실패를 별도 오류로 반환한다. `GetCurrentPackageFullName`의 크기 조회에서는 예상 반환값만 성공으로 인정하고, main도 명시적 ID 실패 응답을 방어적으로 거부한다. [패키지 ID 확인 방법](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/packaging/)

5. **중간 — 카탈로그 조회 지연이 유효한 소유권 응답까지 막는다**  
   `native/store-helper/NexTermStore.cs:79–100,125–147`, `src/main/services/license-service.ts:192,201–205`  
   라이선스 조회가 먼저 성공해도 카탈로그 조회를 마쳐야 단일 JSON을 출력한다. 카탈로그가 20초 제한을 넘으면 main은 전체 조회를 실패로 처리해 새 PC의 구매자가 계속 무료일 수 있다. 카탈로그 응답의 `ExtendedError`도 무시하므로 구매 시 네트워크나 Store 서버 오류를 애드온 미발견으로 표시할 수 있다. 가격에는 별도 제한 시간을 두거나 소유권과 가격 조회를 분리하고, 카탈로그 오류와 정상 검색 결과가 비어 있는 경우를 구분한다. [Microsoft의 상품 조회 오류 처리 예제](https://learn.microsoft.com/en-us/windows/uwp/monetize/get-product-info-for-apps-and-add-ons)

6. **중간 — 구매와 라이선스 스냅샷의 순서가 창마다 달라질 수 있다**  
   `src/main/services/license-service.ts:97–120,146–153`, `src/renderer/pro.ts:25,41–57,123–127,148–163`, `src/main/main.ts:360–363,566–568`  
   동시 조회는 main에서 합쳐지지만 구매 중 표시는 렌더러마다 독립적이다. 두 창에서 구매하면 결제 도우미를 동시에 실행할 수 있다. 또한 최신 변경 이벤트를 받은 뒤 이전 요청의 응답을 적용하거나, `license:get` 응답과 변경 리스너 등록 사이에 전이를 놓치면 창에 오래된 권한이 남는다. main에서 구매를 직렬화하고 스냅샷에 단조 증가하는 리비전을 부여한다. 렌더러는 먼저 구독하고 최신 리비전만 적용한다.

7. **중간 — 무료 상태로 전환한 뒤에도 진행 중이던 사용량 조회가 화면을 갱신한다**  
   `src/renderer/usage-status.ts:101–133,147–166`, `src/main/main.ts:366–370`  
   시작 시 Pro 캐시로 진행된 사용량 조회가 무료 전환보다 늦게 끝나면 잠금 칩을 조회 결과나 오류 문구로 덮어쓴다. 진행 중이던 폴링 콜백도 종료 후 타이머를 다시 등록할 수 있다. 완료 시 현재 라이선스와 조회 세대를 확인하고 이전 결과와 재예약을 폐기한다. Pro 사용량 조회 권한은 main의 `usage:get` 핸들러에서도 확인한다.

8. **중간 — 무료 패널 한도를 넘긴 콘솔도 자동으로 패널이 된다**  
   `src/renderer/workspace.ts:270–298`, `src/main/services/terminal-service.ts:237–245`, `src/main/main.ts:633–636`  
   자동 감지 경로는 의도적으로 한도를 건너뛴다. 네 개의 패널이 열린 무료 워크스페이스에서 외부 콘솔을 감지하면 다섯 번째 패널을 만들 수 있고, 창이 여러 개면 감지 이벤트를 모든 창에 보낸다. 원본 프로세스를 종료하기 전에 해당 터미널을 소유한 창에서 여유 슬롯과 인수 가능 여부를 확인한다. 한도에 도달했거나 인수할 창이 없는 경우 원본 콘솔을 그대로 둔다.

9. **중간 — 무료 한도가 창 단위로 적용된다**  
   `src/renderer/pro.ts:62–65`, `src/main/main.ts:557–568`, `src/main/services/window-manager-service.ts:1–5,23–25`  
   README의 워크스페이스 3개 제한은 범위를 명시하지 않는다. CLI에서 새 창을 열면 각 렌더러의 독립된 워크스페이스 상태로 개수를 검사하므로 앱 전체에서 3개를 초과할 수 있다. 전체 한도라면 main에서 창 간 생성을 집계한다. 창당 한도라면 무료 정책과 README에 그 범위를 명시한다.

## 3. 잘된 점

- **확인함 — 라이선스 판정과 프로토콜.** 앱 본체 라이선스를 무시하고 Durable 애드온의 `InAppOfferToken`으로 소유권을 판별한다. `AddOnLicenses`에는 유효한 항목만 포함되므로 현재 항상 참인 `IsActive` 검사는 중복이다. 오류나 형식이 잘못된 조회 응답은 캐시 경로로, 유효하지 않은 구매 결과는 실패로 처리한다. Store 외 배포본 기본 Pro는 문서와 테스트에 명시된 배포 정책이다. [StoreLicense 속성과 라이선스 유효성](https://learn.microsoft.com/en-us/uwp/api/windows.services.store.storelicense)
- **확인함 — APPX 리소스 경로와 패키지 ID.** 잠금 파일의 electron-builder `24.13.3`은 Windows 빌드 설정에서 `extraResources`를 `resources` 아래 복사한 뒤 APPX 대상이 앱 출력 디렉터리를 `app` 아래에 매핑한다. `process.resourcesPath` 기준 헬퍼 경로와 일치한다. 트랙의 `screenshots/msix-local-license-log.txt:5`에도 실제 로컬 설치본의 헬퍼가 `packageIdentity=true`를 반환한 기록이 있다. 이 기록은 도우미 실행과 패키지 ID를 뒷받침하며 결제 UI 검증은 플라이트에 남아 있다. [플랫폼 패키저](https://github.com/electron-userland/electron-builder/blob/v24.13.3/packages/app-builder-lib/src/platformPackager.ts) · [리소스 매처](https://github.com/electron-userland/electron-builder/blob/v24.13.3/packages/app-builder-lib/src/fileMatcher.ts) · [APPX 대상](https://github.com/electron-userland/electron-builder/blob/v24.13.3/packages/app-builder-lib/src/targets/AppxTarget.ts)
- **확인함 — C# 5 문법과 빌드.** 도우미 소스의 사용 문법은 C# 5 범위다. 이 PC의 빌드는 Roslyn을 사용했으며 Windows 기본 컴파일러와 SDK 없는 참조 경로의 조합은 실행 검증 범위 밖이다.
- **확인함 — 잠금 진입점, 무료 기본 동작 및 preload.** 단축키, 커맨드 팔레트, 패널·워크스페이스 컨텍스트 메뉴와 CLI의 새 워크스페이스·분할·브라우저는 공통 생성 함수의 잠금을 거친다. 마지막 워크스페이스를 닫으면 개수가 0이므로 기본 터미널을 다시 만든다. 기존 한도 초과 터미널 레이아웃을 유지하는 복원 정책과 무료 dark/light 테마 적용도 확인했다. preload는 라이선스 조회·갱신·구매를 invoke로, 변경을 수신 전용으로 허용하고 원시 IPC 이벤트를 노출하지 않는다. 구매에서 사용하는 HWND는 main이 발신 창에서 구한다.

## 4. 아쉬운 점

10. **중간 — CLI가 라이선스 거절을 알 수 없다**  
    `src/main/main.ts:557–559,594–595`, `src/main/ipc/pipe-server.ts:156–161`, `src/renderer/ipc-commands.ts:26–43`  
    무료 한도를 넘는 생성 요청이나 브라우저 요청을 렌더러가 거절해도 파이프는 `forwarded: true`를 반환한다. 자동화는 실제 동작 성공 여부를 구분할 수 없다. 렌더러의 수행 결과를 요청 ID와 함께 반환하고 한도 도달과 Pro 필요를 구조화한 오류로 전달한다.

11. **낮음 — 닫힌 브라우저 탭을 열지 못해도 복원 기록을 소비한다**  
    `src/renderer/workspace.ts:169–174,233–237`  
    복원 시 먼저 스택에서 항목을 제거한다. 그 뒤 무료 잠금으로 실행이 거절되면 구매 후에도 그 항목을 다시 복원할 수 없다. 기록을 먼저 조회하고 브라우저 생성 성공 시에만 제거한다.

12. **낮음 — 마지막 조회 실패를 복원 화면이 미소유로 표시한다**  
    `src/main/services/license-service.ts:123–131`, `src/renderer/pro.ts:180–195`  
    이미 한 번 무료라는 Store 응답을 받은 창에서 네트워크가 끊긴 후 복원하면, 새 조회가 실패해도 이전 `source: 'store'`가 유지된다. 복원 화면은 이를 근거로 구매 내역이 없다고 표시한다. 현재 권한과 별개로 방금 수행한 갱신의 성공·실패를 응답에 포함한다.

## 5. 기술 부채 후보

13. **중간 — 사용자 쓰기 가능 캐시가 만료 없이 Pro 권한을 부여한다**  
    `src/main/services/license-service.ts:83–86,123–131,175–189`  
    파일 파서는 타입만 검사한다. 변경되었거나 이전 Store 계정에서 남은 양성 기록은 새 스토어 판정 전부터 Pro로 반영되며, 조회 오류가 이어지면 유효 기간 없이 남는다. 설계 문서가 수용한 제약이지만 오프라인 권한을 신뢰해야 한다면 스토어가 확인한 검증 가능한 권한과 유예 만료 시각을 사용하고 가능한 범위에서 계정·패키지에 귀속한다. 구매 직후 기록에 대한 유예와 일반 캐시 유효 기간을 구분한다.

14. **낮음 — 캐시 기록 중 프로세스가 종료되면 오프라인 복원이 실패할 수 있다**  
    `src/main/services/license-service.ts:156–169,179–188`  
    대상에 직접 쓰므로 기록 중 비정상 종료가 발생하면 직전의 유효한 JSON도 잃을 수 있다. 다음 오프라인 시작에서 손상된 파일은 캐시 없음으로 처리된다. 동일 디렉터리의 임시 파일에 기록을 끝낸 다음 원자적으로 교체한다.

## 6. 후속 작업

- `tests/license-service.test.ts:55–187`는 앱 본체 라이선스 무시, 스토어 응답 우선, 조회 오류 시 캐시, 동시 조회 합치기, 구매 래치, 개발자 모드를 고정한다. 늦은 구매 전 조회와 구매 완료의 교차, 두 창의 동시 구매, 구매 직후 재시작, 패키지 ID 실패, 기존 캐시와 조회 실패 상태를 추가한다.
- `tests/license-helper-protocol.test.ts:7–55`는 정상·비정상 JSON과 구매 결과 열거형을 고정한다. 도우미가 패키지 ID 부재와 카탈로그 오류를 반환하는 경우와 가격 조회 시간 초과가 소유권을 가리지 않는 경우를 검증한다.
- `tests/pro-features.test.ts:16–82`와 `tests/pro-i18n.test.ts:22–40`는 개수 경계, 테마, 기능 정책과 4개 언어 번역을 고정한다. 정상 IPC를 통한 저장 브라우저 복원, Pro에서 무료로 바뀔 때 진행 중인 사용량 조회, 잠긴 탭 복원 기록 보존, CLI 거절 응답, 자동 콘솔 전환을 통합 검증한다.
- 플라이트에서 유효한 앱 패키지와 게시된 애드온으로 결제 창, 구매, 별도 PC의 구매 복원과 구매 직후 재실행을 확인한다. 현재 트랙 상태는 초안이다. [Microsoft Store 인앱 구매 테스트 절차](https://learn.microsoft.com/en-us/windows/uwp/monetize/in-app-purchases-and-trials)
