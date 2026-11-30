# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 개발 방법론

본 프로젝트는 **SDD(Schema-Driven Development)**, **DDD(Domain-Driven Design)**, **TDD(Test-Driven Development)**를 기본 개발 방식으로 채택한다.

- **SDD(Spec-Driven Development)**: 구현 전 스펙(명세)을 먼저 작성한다. 타입 정의, API 계약, 동작 명세를 선행하고 이를 기준으로 구현한다.
- **DDD**: 도메인별 서비스 분리 (TerminalService, GitService, SessionService 등). 각 도메인의 책임 경계를 명확히 유지한다.
- **TDD**: 기능 구현 전 테스트를 작성한다. Vitest 사용 (`npm run test`, `npm run test:watch`).

## 빌드 및 실행

```bash
npm run build          # 메인(tsc) + 렌더러(esbuild) 순차 빌드
npm run build:main     # TypeScript → dist/main/ (tsc)
npm run build:renderer # esbuild → dist/renderer/app.js (IIFE 번들)
npm run dev            # 빌드 후 --dev 플래그로 실행 (디버그 로깅)
npm run dev:watch      # 렌더러 감시 모드 (Ctrl+R로 리로드)
npm run start          # 빌드 후 Electron 실행

npm run dist:win       # Windows EXE/Portable 패키징
npm run dist:mac       # macOS DMG 패키징
npm run test           # Vitest 단일 실행
npm run test:watch     # Vitest 감시 모드
```

렌더러는 esbuild로 번들링(`scripts/build-renderer.js`), 메인은 tsc로 컴파일. 렌더러 소스(`src/renderer/`)는 tsconfig에서 제외됨.

## 아키텍처

### 프로세스 분리

- **Main Process** (`src/main/`): Electron 메인. node-pty 터미널 관리, Git/포트 스캔, 세션 저장, Named Pipe IPC 서버
- **Renderer Process** (`src/renderer/`): UI 렌더링. xterm.js 터미널, 워크스페이스/패널 관리, DOM 기반 분할 레이아웃
- **Shared** (`src/shared/types.ts`): 양쪽에서 사용하는 타입 정의 (WorkspaceState, PanelState, AppSettings, IPC_CHANNELS)

### IPC 보안 모델 (contextIsolation)

`nodeIntegration: false` + `contextIsolation: true` 환경. 렌더러는 `window.electronAPI`만 사용 가능.

- `src/main/preload.ts`에서 화이트리스트(`ALLOWED_INVOKE`, `ALLOWED_SEND`, `ALLOWED_ON`)로 허용 채널 제어
- 새 IPC 채널 추가 시 **반드시 preload.ts 화이트리스트에 등록** 필요
- 렌더러에서 `electronAPI.invoke()`, `electronAPI.send()`, `electronAPI.on()` 사용
- 클립보드: `electronAPI.clipboard.readText()` / `writeText()`

### 렌더러 상태 관리

- `src/renderer/state.ts`: 전역 상태 객체 + `electronAPI` 참조
- 순환 의존성 방지: `setRenderCallbacks()`로 렌더링 함수를 콜백으로 등록, `triggerSidebarRender()` / `triggerContentRender()` 호출

### 터미널 DOM 풀링

`terminalPool` (`display: none`) div에서 xterm 인스턴스를 보존. 레이아웃 재렌더 시에도 터미널이 파괴되지 않고 reparent만 수행.

### 분할 레이아웃

`SplitNode` 재귀 트리 구조 (`src/renderer/layout.ts`). `splitNodeAt()` / `removeNodeFrom()` 순수 함수로 트리 변환.

### CLI 제어 (Named Pipe)

`\\.\pipe\nexterm-ipc`로 외부 CLI에서 JSON-RPC 메시지 전송. PowerShell 셸에 주입되는 `nt` 함수(`src/main/services/terminal-service.ts`의 `buildShellArgs`)가 범용 클라이언트 역할을 한다.

- `nt` / `nt <shell>` — 기존 단축 동작 유지: 현재 디렉터리에서 새 패널 분할(`new-split`)
- `nt <method> [--flag value ...]` — 알려진 IPC 메서드명이면 그대로 JSON-RPC로 전달 (`--panel-id`처럼 kebab-case 플래그는 camelCase 파라미터로 자동 변환)
  - 예: `nt open-browser --url https://...`, `nt browser-navigate --panel-id ID --url ...`, `nt browser-back`, `nt browser-forward`, `nt browser-reload`
- 브라우저 패널 제어 계열(`browser-navigate`/`browser-back`/`browser-forward`/`browser-reload`)은 `--panel-id` 생략 시 포커스된 패널이 브라우저면 그것을, 아니면 현재 워크스페이스에 브라우저 패널이 정확히 하나뿐이면 그것을 대상으로 한다 (`src/renderer/ipc-panel-target.ts`의 `resolveBrowserPanelId`).
- cmd.exe용 `nt.cmd`는 하위 호환용 `new-split` 단축 동작만 지원한다 (생성 로직 동일 파일).
- 실제 라우팅은 렌더러의 `src/renderer/ipc-commands.ts`에서 처리하며, `open-browser`를 제외한 미지원 메서드는 `main.ts`가 조용히 무시한다.
- (참고) `src/cli/nexterm.ts`는 Node 기반의 더 완전한 CLI 초안이지만 빌드/배포 파이프라인에 연결되어 있지 않다 — 실사용자에게 배포되는 것은 위 PowerShell `nt` 함수뿐이다.

## 핵심 파일

| 파일 | 역할 |
|------|------|
| `src/main/main.ts` | 앱 진입점, IPC 핸들러, 세션 자동 저장(8초) |
| `src/main/preload.ts` | contextBridge 화이트리스트 |
| `src/main/services/terminal-service.ts` | node-pty 래핑, 자식 프로세스 감시, 셸 인자 빌드 |
| `src/renderer/app.ts` | 렌더러 진입점 (esbuild 엔트리) |
| `src/renderer/state.ts` | 전역 상태 + electronAPI 참조 |
| `src/renderer/terminal.ts` | xterm.js 인스턴스 생성/관리, Ctrl+C/V 처리 |
| `src/renderer/workspace.ts` | 워크스페이스/패널 CRUD |
| `src/renderer/render.ts` | 사이드바/콘텐츠 DOM 렌더링 |
| `src/renderer/themes.ts` | 6종 테마 정의 (xterm 색상 + CSS 변수) |
| `src/shared/types.ts` | 공유 타입, IPC_CHANNELS 상수 |
| `src/shared/pro-features.ts` | 무료/Pro 경계(무료 한도·무료 테마) — 숫자는 여기 한 곳만 |
| `src/main/services/license-service.ts` | Pro 라이선스 판단(애드온 소유·오프라인 캐시·세션 래치) + 스토어 도우미 게이트웨이 |
| `src/renderer/pro.ts` | 잠금 함수(guard*)와 업그레이드 안내 창 |
| `native/store-helper/NexTermStore.cs` | StoreContext를 대신 호출하는 도우미 exe (`npm run build`가 빌드) |

## 무료 / Pro (Microsoft Store)

스토어 앱은 무료 + Durable 애드온 `nexterm_pro`(평생 이용권) 구조다. 상세 설계: `conductor/tracks/track_20261130_free_pro_addon/`.

- 무료: 워크스페이스 3개, 워크스페이스당 패널 4개, Dark·Light 테마. Pro: 무제한 + 내장 브라우저 + AI 사용량 상태바 + 나머지 테마·배경 이미지.
- Pro 판단은 **애드온 소유만** 본다. 앱 본체 라이선스(IsActive && !IsTrial)는 Free 앱이면 모든 설치자가 만족하므로 쓰지 않는다.
- 스토어 접근은 `NexTermStore.exe`(.NET Framework 4.8, csc로 빌드)를 자식 프로세스로 띄워 stdout JSON을 받는다. MSIX 앱의 자식 프로세스는 패키지 ID를 물려받는다(로그의 `packageIdentity=true`로 확인).
- `process.windowsStore`가 아니면(개발 실행, GitHub NSIS/Portable) 개발자 모드 = 기본 Pro. 무료 화면 확인은 `--license=free`(또는 `NEXTERM_LICENSE=free`).
- 무료는 창 1개(`nt new-window`는 `pro-required` 오류), 배치 파일 `start`로 뜬 새 콘솔을 패널로 가로채지 않는다(원래 콘솔 창 유지). Pro에서 무료로 내려가 창이 여러 개면 새 워크스페이스를 만들 수 없다.
- 새 사용자 진입점(패널·워크스페이스를 늘리는 경로, Pro 기능)을 추가하면 `pro.ts`의 guard 함수를 거치게 할 것. 세션 복원은 일부러 한도를 적용하지 않는다.
- UI 점검: `node scripts/ui-smoke-pro.js <스크린숏 폴더> <playwright-core 경로>` (임시 userData 사용).

## 테마 시스템

CSS 변수(`data-theme` 속성) + xterm 터미널 색상 동시 전환. `styles.css`에 `[data-theme="..."]` 셀렉터로 정의. `themes.ts`에 `TERMINAL_THEMES` 객체.

테마 종류: dark (Tokyo Night), light, sakura, monokai, nord, solarized

## 주의사항

- 렌더러에서 `require('electron')` 사용 불가 → `electronAPI` 사용
- 새 IPC 채널 추가 시 `preload.ts`의 `ALLOWED_*` Set에 반드시 등록
- 터미널 복사는 **Ctrl+Shift+C**, 붙여넣기는 Ctrl+V. Ctrl+C는 항상 SIGINT로 전달. 키 판정 로직은 `src/renderer/copy-paste.ts`(순수 함수), 실제 처리는 `terminal.ts`의 `attachCustomKeyEventHandler`
- `node-pty`는 `asar` 언팩 필요 (`asarUnpack` 설정 참고)
- 설정은 `%APPDATA%/nexterm/settings.json`에 영속화
- 세션은 `%APPDATA%/nexterm/session.json`에 저장 (24시간 만료)
