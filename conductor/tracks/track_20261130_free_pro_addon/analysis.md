[Document Path]
\conductor\tracks\track_20261130_free_pro_addon\analysis.md

---
트랙ID: track_20261130_free_pro_addon
문서경로: \conductor\tracks\track_20261130_free_pro_addon\analysis.md
프로젝트명: NexTerm
작업일시: 2026-11-30
작성자: Kent
문서유형: Analysis
세션목적: 무료/Pro 경계와 Electron에서의 스토어 라이선스 조회 방식 결정
track_status: draft
parent_track: (없음)
depends_on: []
impact_matrix:
  track_20261130_free_pro_addon: High
---

# 무료 + Pro 전환 분석

## 1. 요구사항

1. 무료 범위와 Pro 기능을 나누고 기준을 표로 남긴다.
2. StoreContext로 Pro 구매·복원·상태 확인, 오프라인 시 마지막 상태 캐시.
3. ~~기존 유료 구매자는 앱 라이선스(IsActive && !IsTrial)로 Pro 유지~~ → **폐기(코디네이터 결정)**. 완전 Free 앱의 신규 설치자도 모두 IsActive && !IsTrial을 받으므로 이 규칙은 전원을 Pro로 만든다. 유료 판매 0건이라 보호 대상도 없다. 대신 "앱 본체 라이선스를 보지 않는다"를 테스트로 고정한다.
4. 잠긴 기능을 눌렀을 때만 짧은 업그레이드 화면. 과한 팝업 금지.
5. Partner Center 초안(애드온·Free 전환·설명), 제출은 하지 않는다.

## 2. 제약 사항

- Electron 28 데스크톱 앱(MSIX, runFullTrust). Node에는 WinRT 바인딩이 없다.
- .NET SDK 미설치. VS 2022 Build Tools(Roslyn csc)와 Windows SDK 10.0.26100(UnionMetadata) 있음, Windows 기본 .NET Framework csc(C# 5) 있음.
- StoreContext는 패키지 밖에서 예외 없이 "미소유"를 돌려준다(직접 확인). 패키지 여부를 별도로 판단해야 한다.
- 데스크톱 앱의 결제 창은 IInitializeWithWindow로 부모 창 핸들을 줘야 뜬다.
- 저장소는 공개(MIT), GitHub Releases로 NSIS/Portable도 배포 중.

## 3. 기존 구조 분석

- 사용자 진입점이 workspace.ts의 함수(createWorkspace / splitPanel / openBrowserPanel / openMarkdownPanel)로 모인다. 단축키·커맨드 팔레트·컨텍스트 메뉴·nt CLI(ipc-commands.ts) 모두 이 함수를 부른다 → 잠금은 함수 입구 한 곳이면 된다.
- 패널 헤더 분할 버튼은 panel-launcher 팝업(셸 선택)을 거친다 → 팝업 열기 전에 한 번 더 막는다.
- 자식 콘솔 감지(initChildDetectListener)는 main이 원래 콘솔을 이미 종료한 뒤 패널을 만든다 → 여기서 막으면 사용자 프로세스가 사라진다.
- 테마는 app.ts의 설정 select, 사용량 상태바는 usage-status.ts.
- main에는 서비스 분리 구조(services/*)와 preload 화이트리스트가 있다.

## 4. 대안 비교

### 4-1. 스토어 접근 방식

| 안 | 장점 | 단점 |
|---|---|---|
| A. NodeRT 등 네이티브 애드온 | 프로세스 하나 | Electron ABI마다 재빌드, node-gyp 의존, 유지 중단된 패키지 |
| B. PowerShell로 WinRT 호출 | 빌드 불필요 | 실행 느림, IInitializeWithWindow 처리 곤란, 정책에 막힐 수 있음 |
| **C. 작은 C# 도우미 exe (채택)** | .NET Framework 4.8 기본 탑재라 런타임 배포 없음, StoreContext 공식 사용법 그대로, 단독 실행으로 디버깅 쉬움 | 자식 프로세스의 패키지 ID 상속 확인 필요, 결제 창 부모가 다른 프로세스의 HWND |

C안의 확인 결과: 로컬 MSIX 등록 실행에서 `packageIdentity=true`, `source=store`(msix-local-license-log.txt).

### 4-2. 무료/Pro 경계

| 기능 | 무료 | Pro | 기준 |
|---|---|---|---|
| 워크스페이스 | 3개 | 무제한 | 프로젝트 2~3개 병행까지는 무료로 체감. 그 이상은 일상적으로 쓰는 사람 |
| 워크스페이스당 패널(터미널·브라우저·마크다운 합계) | 4개 | 무제한 | 에이전트 2~3개 + 셸 1개를 나란히 띄우는 핵심 장면이 무료로 가능 |
| 터미널(ConPTY·WebGL), 셸 선택, AI 에이전트 원클릭 실행 | ✅ | ✅ | 핵심 가치 — 잠그면 체험이 안 된다 |
| Git 브랜치·PR·포트 사이드바, 에이전트 완료 알림 | ✅ | ✅ | 핵심 가치 |
| 커맨드 팔레트, 빠른 명령, 세션 복원, 탐색기 통합, 마크다운 뷰어 | ✅ | ✅ | 기본기. 잠그면 앱이 불편해 보일 뿐 구매 동기가 안 된다 |
| nt CLI `new-split` | ✅ | ✅ | 패널 한도 안에서 동작 |
| 내장 브라우저 패널 (+ nt 브라우저 원격 제어) | — | ✅ | 부가 도구. 쓰는 사람에게는 강한 이유 |
| AI 사용량(쿼터) 상태바 | 잠긴 칩 표시 | ✅ | 매일 쓰는 사람에게 가치가 쌓이는 기능. 칩으로 존재를 알린다 |
| 테마 | Dark·Light | 나머지 전부 + 배경 이미지 | 꾸미기 — 오래 쓸 사람의 구매 동기 |

## 5. 선택 이유

- 스토어 접근은 C안. 런타임 배포가 없고, 스토어 공식 API를 그대로 쓰며, 앱 본체와 분리돼 Electron 업그레이드에 영향받지 않는다.
- 규칙(무료/Pro 경계, 라이선스 판단)은 순수 모듈(shared/pro-features.ts, main/services/license-service.ts)로 두고 TDD로 고정한다. 스토어 접근은 StoreGateway 인터페이스 뒤에 둬서 테스트는 가짜로 돈다.
- 애드온 식별은 Store ID(9NR8FPN9LWV3) 대신 제품 ID(InAppOfferToken = `nexterm_pro`). StitchScope와 같은 방식.
- 스토어 밖 실행은 개발자 모드(기본 Pro). GitHub 배포본의 기존 동작을 바꾸지 않는다.

## 6. 기술적 리스크

- 결제 창 부모를 다른 프로세스의 HWND로 주는 방식은 플라이트에서 실제 결제 창이 뜨는지 확인해야 한다(로컬 사이드로드는 애드온이 없어 unavailable).
- 캐시 파일(%APPDATA%/nexterm/license.json)을 손으로 고치고 계속 오프라인이면 Pro가 된다. 온라인이 되면 스토어 응답으로 바로 덮인다. $0.99 상품에 서명·암호화까지는 과하다고 판단.
- MSIX 설치본이 %APPDATA%/nexterm에 직접 쓴다(가상화되지 않음, 로컬 확인). 기존 동작과 같다.
