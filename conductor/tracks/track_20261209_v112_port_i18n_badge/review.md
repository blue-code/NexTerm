[Document Path]
\conductor\tracks\track_20261209_v112_port_i18n_badge\review.md

---
트랙ID: track_20261209_v112_port_i18n_badge
문서경로: \conductor\tracks\track_20261209_v112_port_i18n_badge\review.md
프로젝트명: NexTerm
작업일시: 2026-12-09
작성자: Kent
문서유형: Review
세션목적: 1.1.2 결과 보고 (수정·테스트·UI 확인·Codex 점검·패키지·What's new)
track_status: draft
parent_track: track_20261130_free_pro_addon
depends_on:
  - track_20261130_free_pro_addon
impact_matrix:
  track_20261130_free_pro_addon: Low
---

# 1.1.2 결과 보고

## 1. 구현 결과 요약

브랜치 `fix/taskbar-icon`(게시본 1.1.1 라인) 위에 커밋 4개. **원격에는 push하지 않았다**(아래 6-1).

| 항목 | 원인 | 바꾼 것 |
|---|---|---|
| 포트 감지 (최신 Windows 11) | 프로세스 트리를 wmic로만 읽었다. 24H2부터 wmic가 기본 제거돼 항상 빈 트리 → 포트 0개 | Toolhelp 스냅숏 도우미 `NexTermProcTree.exe`(실행당 약 35ms)를 추가. 소스 순서 도우미 → wmic → PowerShell CIM(아래로 내려가면 5분마다 위부터 재시도). 도우미·wmic는 1.1.1처럼 폴링마다, PowerShell은 새 리스너가 있을 때만 |
| 포트 감지 (IPv6) | `netstat -p TCP`가 IPv4만 내서 `localhost`(::1)에만 뜬 개발 서버를 놓쳤다(Node 17+ 기본) | 전체 netstat에서 "원격 포트 0인 TCP 행"을 리스닝으로 판정(번역된 상태 문자열에도 안전). cmd·findstr 없이 직접 실행 |
| 남은 시간 현지화 | `formatRemaining`이 "2시간 23분"을 고정 출력 | `time.*` 키 6개 × 4개 언어. en `2h 23m`, ja `2時間23分`, zh `2小时23分钟` |
| 전환 뒤 에이전트 배지 | `renderPanel`이 머리글을 새로 그리면서 배지를 빼먹었다. 배지는 상태 이벤트 때만 붙었다 | `applyAgentBadge(pane, info)`를 이벤트·렌더가 같이 쓴다 |
| (여유 항목) `unfocusedPanelOpacity` | `styles.css`의 0.6 고정값 | CSS 변수 `--unfocused-panel-opacity`로 반영(0.2~1로 정규화) |

버전 1.1.2 (패키지 1.1.2.0).

## 2. 설계 대비 차이

- 처음 설계(6d33f74)는 wmic → PowerShell + "새 리스닝 PID가 보일 때만 트리 재조회"였다. Codex 1차가 그 대가(리스닝 전 런처 종료 시 지속 누락, 캐시 동안 PID 재사용 오귀속)를 짚어, 측정으로 싼 경로(Toolhelp 도우미)를 찾아 기본으로 바꿨다(ddf203f). 재점검 지적(조회 중 관측한 리스닝 중단 유실 등)은 51d7461에서 고쳤다. 상세는 analysis.md 4·5절.
- 패키징에 실행 파일 1개(`resources/proc-tree/NexTermProcTree.exe`, 5.5KB)가 늘었다. 처음 계획은 "패키징 구조 변경 없음"이었다.

### 테스트

| 종류 | 결과 | 근거 |
|---|---|---|
| 단위 (Vitest) | **290개 통과** (18개 파일, 1.1.1의 200개 대비 +90) | `npm run test`. 새 파일: `port-scanner`(40), `proc-tree-helper`(6), `usage-format`(37), `agent-badge`(6). `utils`에 불투명도 3개. `usage-service`의 한국어 고정 포맷 테스트 2개는 `usage-format`으로 옮김 |
| 타입 검사 | 통과 | `tsc --noEmit`(main), `tsc -p tsconfig.renderer.json` |
| 도우미 컴파일·실행 | Roslyn csc, .NET Framework 기본 csc(C# 5) 모두 통과. 실행 35ms 안팎, 종료 코드 0 | `npm run build`, 수동 C# 5 컴파일 |
| 실제 경로 스캔 (노드) | 셸 → node(::1:5199, 127.0.0.1:5198): 두 포트 귀속, 스캔 75~141ms(netstat 포함) | 도우미 경로. 같은 PC에서 1.1.1 코드는 wmic가 없어 포트 0개 |
| 실제 앱 UI | **11/11 통과** | `tools/ui-check.js` (아래) |

### 실제 앱 UI 확인 (이 PC: Windows 11 Pro 26300, WMIC.exe 없음, wmic 대역 shim 없음)

`node tools/ui-check.js` — 빌드된 앱을 Playwright Electron으로 띄우고 임시 userData·데모 세션을 쓴다. 사용량 수치는 계정 조회 대신 데모 값(남은 시간만 현재 기준으로 넣음).

| 확인 | 결과 |
|---|---|
| todo-app: PowerShell 패널에 `npm --prefix D:\demo\.tools\vite-like run dev` 입력 → `localhost`(=::1)에 리스닝 | 사이드바 `:5173` |
| api-server: 데모 서버 127.0.0.1:8080 | 사이드바 `:8080` |
| 트리 소스 | main 로그 `포트 스캐너 프로세스 트리 소스: helper (프로세스 547개)` |
| 영어 UI 상태바 | `Session (5h) 38% (resets in 2h 23m) · Weekly 21% (resets in 3d 4h)`, Codex `resets in 47m` / `5d`, 한글 없음 |
| 배지 | Claude Code(데모 출력, 계속 active) 배지가 api-server로 갔다가 돌아온 직후(0.3초) 그대로 있음 — 새 상태 이벤트 없이 렌더가 다시 붙인 것 |
| 불투명도 | 기본 0.6, 설정 0.35 → 비활성 패널 computed opacity 0.35 |

스크린숏: `screenshots/`
- `01-ports-usage-badge-en.png` — 사이드바 :5173·:8080, 영어 남은 시간, Claude Code 배지
- `02-switched-to-api-server.png` — 다른 워크스페이스로 전환
- `03-back-to-todo-badge-kept.png` — 돌아온 뒤 배지 유지
- `04-unfocused-opacity-035.png` — 불투명도 0.35
- `ui-check-results.json` — 항목별 결과

### Codex 점검

| 회차 | 결과 | 처리 |
|---|---|---|
| 1차 (`codex-review-1.md`, 6d33f74) | 2건 (높음 1, 중간 1) | 둘 다 수정(ddf203f). 누적 PID 시작점의 재사용 취약점(1.1.1부터)은 기술 부채 |
| 재점검 (`codex-review-2.md`, ddf203f) | 1차 #1·#2 도우미·wmic 경로 해소 확인. 새 지적 2건 (중간 2) + 보완 여지 3건 | 조회 중 리스닝 중단 유실 수정, 상위 소스 5분 재시도, 도우미 열거 실패 처리, #1 테스트 wmic 확장(51d7461). PowerShell 경로의 폴링 사이 PID 재사용은 문서화 |
| 최종 확인 (`codex-review-3.md`, 51d7461) | **추가 지적 없음** | 테스트 공백으로 짚은 실패 경로 정리·반복 재시도·5분 경계를 테스트 2개로 고정 |

Codex 샌드박스는 자식 프로세스 실행이 막혀(`spawn EPERM`) 실제 실행 검증은 작업자 쪽에서 했다.

## 3. 잘된 점

- 비용을 감으로 정하지 않고 측정(PowerShell 1회 550ms, 상주 PowerShell 300ms·90MB, Toolhelp exe 35ms)으로 골랐다. 그 결과 1.1.1보다 싸면서 같은 정확도를 지키는 경로가 나왔다.
- 분석 중 IPv6 누락(-p TCP)을 함께 찾았다. 요즘 Vite·Node 기본값에서 가장 흔한 경우라 실사용 효과가 크다.
- 판단 로직을 순수 함수(파서·재조회 판단·소스 폴백·배지 뷰)로 빼서 Codex 시나리오를 그대로 테스트로 옮겼다.

## 4. 아쉬운 점

- 첫 설계(지연 재조회)가 정확도 회귀를 만들었고 Codex가 잡았다. 1.1.1이 트리를 자주 읽던 이유(잠깐 사는 중간 프로세스)를 비용 판단 전에 더 따졌어야 했다.
- 영어 외 언어(ja·zh) UI의 남은 시간은 단위 테스트로만 확인했다.

## 5. 기술 부채 후보

1. 자식 콘솔 감시(`terminal-service.ts`, Pro의 "배치 파일 `start` 콘솔을 패널로 가로채기")도 wmic(2초 주기, Name·CommandLine)에 의존한다. **최신 Windows 11에서는 이 기능도 동작하지 않을 것으로 본다**(이번 범위 밖, 미확인). 도우미에 이름·명령줄 출력을 더하면 옮길 수 있다.
2. 누적 PID 시작점이 재사용 PID를 따라가는 취약점(1.1.1부터). PID+생성 시각을 식별자로 쓰면 없앨 수 있다.
3. PowerShell 대체 경로(도우미·wmic 모두 막힌 PC)는 리스닝 전에 죽은 런처 뒤의 서버를 놓칠 수 있다.
4. http.sys 기반 서버(PID 4 System 소유)는 터미널 자손이 아니라 표시되지 않는다(1.1.1과 같음).

## 6. 후속 작업

### 6-1. Git

- 커밋: 6d33f74(수정 3건+불투명도) → ddf203f(Codex 1차 반영, 도우미) → 51d7461(재점검 반영) → 마지막 커밋(버전 1.1.2, 보고서, 확인 도구, 테스트 보강). 브랜치 `fix/taskbar-icon`, **로컬에만 있다.** master에 병합하지 않았다.
- push하지 않은 이유: origin(blue-code/NexTerm)이 공개 저장소이고, 이 브랜치의 기존 1.1.0~1.1.1 커밋(이번 작업 전부터 있던 것)에 개인 이메일 1건·Partner Center 화면·로컬 사용자 경로가 들어 있다. 코디네이터 결정으로 push·이력 재작성을 하지 않았다. 공개 여부는 오너 확인 뒤 따로 정한다.
- 이번에 만든 커밋·스크린숏에는 개인 이메일·사용자 경로·계정 정보를 넣지 않았다(커밋 작성자 표기는 저장소 기존 git 설정 그대로).

### 6-2. 패키지

| 항목 | 값 |
|---|---|
| 파일 | `D:DEVMY_PROJECTNexTermeleaseNexTerm-1.1.2-Setup.appx` |
| 크기 | 117,569,568 바이트 (112.1MB) |
| SHA-256 | `E96E0FA90CFBEF0A6F97CA2C8C69584F657922487DB7FE515BE96A539C8957B4` |
| 버전 | 1.1.2.0 (package.json 1.1.2) |
| 만든 방법 | `npm run dist:store` (1.1.1과 같음, 서명 없음 — 스토어가 서명) |
| Identity / Publisher | `3067F945.NexTerm` / `CN=6A813624-B2E1-4883-B336-B24D70A7BB09` (1.1.1과 같음) |

1.1.1 패키지와의 차이 (압축을 풀어 비교)
- AppxManifest.xml: `Version` 한 줄(1.1.1.0 → 1.1.2.0)만 다르다. BackgroundColor `transparent` 그대로.
- `assets/` 23개와 `resources.pri`: CRC가 1.1.1과 모두 같다.
- 파일 목록: `app/resources/proc-tree/NexTermProcTree.exe`(5,632바이트) 1개 추가. 그 밖의 파일 목록은 같다.

작업 표시줄 아이콘 확인: `tools/taskbar-icon-check.ps1`로 appx를 풀어 Identity 이름만 `3067F945.NexTermIconCheck112`로 바꿔 개발자 모드로 등록·실행했다(1.1.1 때와 같은 방식). 어두운 작업 표시줄에서 1.1.1과 같은 NexTerm 로고이고 **빨간·색 바탕 판 비침 없음**(`screenshots/05-taskbar-112-icon-x4.png`, 4배 확대. 뒤의 옅은 회색 사각형은 활성 창 강조로 1.1.1 기준 화면에도 같다). 같은 실행의 로그에서 `packageIdentity=true`와 `포트 스캐너 프로세스 트리 소스: helper (프로세스 555개)`를 확인해, 패키지 안의 도우미 경로(resources/proc-tree)가 동작함도 확인했다.
- 확인 동안 `%APPDATA%
exterm`은 이름을 바꿔 두었다가 되돌렸다. 전후 파일 450개 SHA-256이 같다. 확인용 패키지는 제거했다.
- 미확인: 밝은 작업 표시줄(lightunplated), 스토어 인증 후 실제 스토어판.

### 6-3. What's new 제안

**English (en-US)**
- Ports are back in the sidebar on the latest Windows 11 (no WMIC needed), including dev servers on localhost/IPv6.
- Usage reset times in the status bar now follow your display language.
- AI agent badges on pane headers stay visible after switching workspaces.

**한국어 (ko-KR)**
- 최신 Windows 11(WMIC 없음)에서도 사이드바에 개발 서버 포트가 다시 표시됩니다. localhost(IPv6)로 연 서버도 잡습니다.
- 상태바의 사용량 리셋까지 남은 시간이 화면 언어로 표시됩니다.
- 워크스페이스를 바꿔도 패널 머리글의 AI 에이전트 배지가 사라지지 않습니다.

**日本語 (ja-JP)**
- 最新の Windows 11（WMIC なし）でも、サイドバーに開発サーバーのポートが表示されるようになりました（localhost/IPv6 にも対応）。
- ステータスバーの使用量リセットまでの残り時間が表示言語に合わせて表示されます。
- ワークスペースを切り替えても、ペイン見出しの AI エージェントバッジが消えなくなりました。

**简体中文 (zh-Hans / zh-CN)**
- 在最新的 Windows 11（无需 WMIC）上，侧边栏重新显示开发服务器端口，也支持 localhost/IPv6。
- 状态栏中距用量重置的剩余时间现在按界面语言显示。
- 切换工作区后，窗格标题上的 AI 代理标记不再消失。

## 승인 체크리스트

```yaml
approval_checklist:
  - [x] plan.md 작성 완료
  - [x] analysis.md 작성 완료
  - [x] implementation.md 방향 확정
  - [x] 주요 리스크 문서화 (PowerShell 대체 경로 한계, 자식 콘솔 감시 wmic 의존)
  - [x] 상위 track 정합성 확인 (무료/Pro 경계 변경 없음 — 포트 표시는 무료·Pro 공통)
  - [x] 영향도 매트릭스 작성
  - [ ] 오너 확인 (push 여부, 스토어 제출)
```
오너 확인 전이라 `track_status: draft`를 유지한다.
