[Document Path]
\conductor\tracks\track_20261209_v112_port_i18n_badge\implementation.md

---
트랙ID: track_20261209_v112_port_i18n_badge
문서경로: \conductor\tracks\track_20261209_v112_port_i18n_badge\implementation.md
프로젝트명: NexTerm
작업일시: 2026-12-09
작성자: Kent
문서유형: Implementation
세션목적: 1.1.2 수정 3건의 명세(타입·함수 계약·동작)와 테스트 전략
track_status: draft
parent_track: track_20261130_free_pro_addon
depends_on:
  - track_20261130_free_pro_addon
impact_matrix:
  track_20261130_free_pro_addon: Low
---

# 구현 명세

## 1. 구현 전략

명세 → 실패하는 테스트 → 구현 순서로 간다. 판단 로직은 순수 함수로 빼고, 프로세스 실행·DOM 조작은 주입 가능한 얇은 층으로 둔다.

## 2. 아키텍처

```
renderer polling.ts ──port:scan──▶ main PortScannerService
                                      ├─ queryListeningPorts()  netstat.exe -ano → parseNetstatListening   (2초 캐시)
                                      └─ queryProcessTree()     createFallbackTreeQuery — 처음 성공한 소스를 이후 먼저 씀
                                           ├─ helper     resources/proc-tree/NexTermProcTree.exe (Toolhelp) → parsePidPairLines
                                           ├─ wmic       System32\wbem\WMIC.exe가 있을 때 → parseWmicProcessCsv
                                           └─ powershell -EncodedCommand (Get-CimInstance) → parsePidPairLines
                                         재조회: helper·wmic = 3초 이상 지나면 매번 / powershell = 새 리스너가 있을 때만(최대 60초)

renderer usage-status.ts ──▶ shared usage-format.formatRemaining ──▶ shared i18n t('time.*')

agent:status-changed ──▶ agent-indicator.updatePanelBadge ─┐
render.renderPanel (재렌더) ─────────────────────────────┴─▶ agent-badge.applyAgentBadge(pane, info)
```

## 3. 컴포넌트 설계

### 3-1. `src/main/services/port-scanner-service.ts`

> 6d33f74의 첫 명세(wmic → PowerShell + 지연 재조회)는 Codex 1차 지적으로 아래처럼 바뀌었다. 바뀐 이유는 analysis.md 4·5절.

```ts
export interface PortInfo { port: number; pid: number }
export interface ProcessEntry { pid: number; parentPid: number }
export type TreeSourceName = 'helper' | 'wmic' | 'powershell';
export interface TreeResult { entries: ProcessEntry[]; source: TreeSourceName }

export function parseWmicProcessCsv(stdout: string): ProcessEntry[];   // Node,ParentProcessId,ProcessId
export function parsePidPairLines(stdout: string): ProcessEntry[];     // "pid,parentPid" 줄 (도우미·PowerShell 공용)
export function parseNetstatListening(stdout: string): PortInfo[];     // 원격 포트 0인 TCP 행(IPv4·IPv6), 포트 ≥1024, 중복 제거

/** 트리 재조회 판단 (순수) */
export function needsTreeRefresh(input: {
  hasTree: boolean;
  ageMs: number;                          // 마지막 성공 조회 뒤 경과
  cheapSource: boolean;                   // 마지막 성공 소스가 helper·wmic인가
  listeningPids: Iterable<number>;
  knownListeners: ReadonlySet<number>;    // 스냅숏 때부터 끊기지 않고 리스닝 중인 PID
}): boolean;
// 트리 없음 → true / 3초 미만 → false / cheap → true / 60초 이상 → true / knownListeners에 없는 리스닝 PID → true / 그 외 false

export interface TreeSource { name: TreeSourceName; run(): Promise<ProcessEntry[]> }
export function createFallbackTreeQuery(sources: TreeSource[]): () => Promise<TreeResult>;  // 빈 결과도 실패

export interface ProcessTreeCommand { name: TreeSourceName; file: string; args: string[]; timeoutMs: number; parse(stdout: string): ProcessEntry[] }
export function buildProcessTreeCommands(opts: { helperPath: string | null; wmicExists: boolean }): ProcessTreeCommand[];

export const PROC_TREE_HELPER_EXE = 'NexTermProcTree.exe';
/** 패키지: resourcesPath/proc-tree, 개발: mainDir/../proc-tree. 없으면 null */
export function resolveProcTreeHelperPath(opts: { resourcesPath: string | undefined; mainDir: string; exists?: (p: string) => boolean }): string | null;

export interface PortScannerDeps {
  helperPath?: string | null;
  queryProcessTree?: () => Promise<TreeResult>;
  queryListeningPorts?: () => Promise<PortInfo[]>;
  now?: () => number;
  log?: (line: string) => void;          // 소스 결정·변경, 조회 실패만
}
export class PortScannerService {
  constructor(deps?: PortScannerDeps);
  scanByPids(pids: number[]): Promise<Record<number, number[]>>;  // 기존 계약 유지
  removePid(pid: number): void;
}
```

동작
- 포트를 먼저 읽고(2초 캐시), `needsTreeRefresh`가 참일 때만 트리를 읽는다. 리스닝을 멈춘 PID는 매 호출에서 `knownListeners`에서 빠진다.
- 트리 조회가 끝나면 `knownListeners` = 조회 시작 때 리스닝 PID − 조회 도중 다른 호출이 본 리스닝 중단 PID.
- `createFallbackTreeQuery(sources, { now?, retryTopAfterMs = 5분 })`: 아래 소스로 내려간 뒤 5분마다 맨 위부터 다시 시도.
- PowerShell 경로의 알려진 한계: 리스닝 전 런처 종료, 폴링 사이 PID 재사용(중단 미관측). 도우미·wmic 경로에는 없다.
- 트리 조회는 한 번에 하나만 돈다(동시 호출은 같은 Promise를 기다림).
- 트리 조회 실패(모든 소스 실패): 이전 트리를 유지하고 60초 동안 재조회하지 않는다.
- 자손 판정·누적 PID 추적 알고리즘은 1.1.1과 같다.
- 프로세스 실행은 `execFile` + `windowsHide: true` + stdin 즉시 닫기. 실행 파일은 절대 경로(`%SystemRoot%` 기준, 도우미는 resolve 결과).

### 3-1-b. `native/proc-tree/NexTermProcTree.cs` (신규) + `scripts/build-proc-tree.js`

- 인자 없음. `CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS)` → stdout에 `pid,parentPid\n` 줄. 성공 0, 실패 1(stderr에 Win32 오류). 열거가 ERROR_NO_MORE_FILES 말고 다른 이유로 끝나면 일부 목록을 내지 않고 실패한다.
- C# 5 문법만 쓴다. `npm run build`의 마지막 단계(`build:proc-tree`)가 `dist/proc-tree/NexTermProcTree.exe`로 컴파일한다.
- `package.json`: `build.files`에 `!dist/proc-tree/**`(asar 제외), `build.win.extraResources`에 `proc-tree/NexTermProcTree.exe`.

PowerShell 스크립트 (대체 경로)

```powershell
$ProgressPreference = 'SilentlyContinue'
Get-CimInstance -ClassName Win32_Process -Property ProcessId,ParentProcessId |
  ForEach-Object { '{0},{1}' -f $_.ProcessId, $_.ParentProcessId }
```

Constrained Language 모드에서도 되는 cmdlet·연산자만 쓴다(`[wmisearcher]` 같은 형식 가속기는 쓰지 않음).

### 3-2. `src/shared/usage-format.ts`

```ts
export function formatRemaining(ms: number): string; // 시그니처 유지, 현재 로케일로 출력
```

| 키 | ko | en | ja | zh |
|---|---|---|---|---|
| `time.soon` | 곧 | <1m | 1分未満 | 不到1分钟 |
| `time.minutes` | {m}분 | {m}m | {m}分 | {m}分钟 |
| `time.hours` | {h}시간 | {h}h | {h}時間 | {h}小时 |
| `time.hours_minutes` | {h}시간 {m}분 | {h}h {m}m | {h}時間{m}分 | {h}小时{m}分钟 |
| `time.days` | {d}일 | {d}d | {d}日 | {d}天 |
| `time.days_hours` | {d}일 {h}시간 | {d}d {h}h | {d}日{h}時間 | {d}天{h}小时 |

### 3-3. `src/renderer/agent-badge.ts` (신규, state 의존 없음)

```ts
export interface AgentBadgeView { className: string; text: string; title: string; status: 'active' | 'completed' }
/** idle·없음 → null */
export function describeAgentBadge(info: AgentInfo | null | undefined): AgentBadgeView | null;
/** pane의 .panel-header 안 배지를 info 상태에 맞춘다. 여러 번 불러도 배지는 최대 1개 */
export function applyAgentBadge(pane: Element, info: AgentInfo | null | undefined, doc?: Document): void;
```

- `agent-indicator.ts`의 `updatePanelBadge`는 `applyAgentBadge`로 위임한다.
- `render.ts`의 `renderPanel`은 머리글을 붙인 직후 `applyAgentBadge(pane, state.agentStatuses.get(panel.id))`를 부른다.

## 4. 데이터 흐름

- 포트: 5초 폴링 → netstat(매번, 2초 캐시) → 트리(도우미·wmic는 매번 3초 캐시, PowerShell은 새 리스너가 있을 때만) → 자손 판정 → 워크스페이스별 포트
- 남은 시간: 상태바 렌더 → `formatRemaining` → `t('time.*')` → `usage.reset_suffix`에 끼움
- 배지: 상태 이벤트 또는 재렌더 → `applyAgentBadge`

## 5. 예외 처리

- 소스 하나 실패(도우미 차단·wmic 없음 등): 다음 소스로 넘어가고, 성공한 소스를 이후 먼저 쓴다
- 트리 조회 실패(모든 소스): 이전 트리 유지 + 60초 쉼 + 로그 한 줄. 트리가 한 번도 없으면 포트 없음(1.1.1과 같은 결과)
- netstat 실패: 빈 목록(1.1.1과 같음)
- `formatRemaining`: 1분 미만·음수 → `time.soon`
- 배지: `.panel-header`/`.panel-title`이 없으면 아무것도 하지 않음

## 6. 테스트 전략

| 파일 | 내용 |
|---|---|
| `tests/port-scanner.test.ts` | 파서 3종(wmic CSV, pid 쌍, netstat IPv4·IPv6·번역된 상태 문자열), `needsTreeRefresh` 규칙(소스별), 폴백 소스 선택·순서, 서비스 동작(도우미·wmic는 폴링마다, 리스닝 전 런처 종료(Codex #1), PowerShell은 새 리스너 때만, PID 재사용(Codex #2), 60초 만료, 실패 뒤 60초 쉼, 누적 PID로 끊긴 체인 유지, 동시 호출 1회 조회, 진단 로그), PowerShell 인코딩 명령 복원 |
| `tests/proc-tree-helper.test.ts` | 빌드 스크립트·extraResources·asar 제외 설정, 도우미 경로 해석(패키지·개발·없음) |
| `tests/usage-service.test.ts` | `formatRemaining` 4개 언어 출력, 다른 언어에서 한국어 미노출 |
| `tests/agent-badge.test.ts` | `describeAgentBadge`, 가짜 DOM에 `applyAgentBadge` 두 번 적용 시 배지 1개·idle이면 제거·패널 클래스 토글 |

UI는 실제 앱을 띄워 확인한다(review.md에 스크린숏).

## 7. 개선 포인트

- 자식 콘솔 감시(`terminal-service.ts`, 배치 파일 `start` 콘솔 가로채기)는 아직 wmic(2초 주기, Name·CommandLine)에 의존한다. 도우미에 이름·명령줄 출력을 더하면(명령줄은 PEB 읽기 필요) 같은 방식으로 옮길 수 있다.
- 누적 PID 시작점이 재사용 PID를 따라가는 취약점(1.1.1부터, Codex 1차 #2 후반)은 PID+생성 시각을 식별자로 쓰면 없앨 수 있다. 도우미가 생성 시각을 내도록 넓히는 것이 다음 단계다.
