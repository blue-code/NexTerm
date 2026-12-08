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
                                      ├─ queryListeningPorts()  netstat.exe -ano → parseNetstatListening
                                      └─ queryProcessTree()     (필요할 때만)
                                           ├─ WMIC.exe 있으면: wmic process get ... /format:csv → parseWmicProcessCsv
                                           └─ 없거나 실패: powershell -EncodedCommand (Get-CimInstance) → parsePidPairLines

renderer usage-status.ts ──▶ shared usage-format.formatRemaining ──▶ shared i18n t('time.*')

agent:status-changed ──▶ agent-indicator.updatePanelBadge ─┐
render.renderPanel (재렌더) ─────────────────────────────┴─▶ agent-badge.applyAgentBadge(pane, info)
```

## 3. 컴포넌트 설계

### 3-1. `src/main/services/port-scanner-service.ts`

```ts
export interface PortInfo { port: number; pid: number }
export interface ProcessEntry { pid: number; parentPid: number }

/** wmic CSV(Node,ParentProcessId,ProcessId) → 항목. 머리글·빈 줄·잘못된 줄은 건너뛴다 */
export function parseWmicProcessCsv(stdout: string): ProcessEntry[];
/** "pid,parentPid" 줄 목록(PowerShell 출력) → 항목 */
export function parsePidPairLines(stdout: string): ProcessEntry[];
/** netstat -ano 전체 출력 → 리스닝 TCP(IPv4·IPv6) 포트. 원격 포트 0인 TCP 행만, 포트 ≥1024, (port,pid) 중복 제거 */
export function parseNetstatListening(stdout: string): PortInfo[];

/** 트리 재조회 판단 (순수) */
export function needsTreeRefresh(input: {
  hasTree: boolean;
  ageMs: number;              // 마지막 성공 조회 뒤 경과
  listeningPids: Iterable<number>;
  seenPids: ReadonlySet<number>; // 마지막 조회 때 트리에 있었거나 그때 이미 리스닝 중이던 PID
}): boolean;
// 규칙: 트리 없음 → true / ageMs ≥ 60초 → true / ageMs < 3초 → false / seenPids에 없는 리스닝 PID → true / 그 외 false

/** 소스를 순서대로 시도하고, 처음 성공한 소스를 이후에도 먼저 쓴다. 전부 실패하면 마지막 오류를 던진다 */
export function createFallbackTreeQuery(sources: Array<() => Promise<ProcessEntry[]>>): () => Promise<ProcessEntry[]>;

/** 기본 소스 목록: WMIC.exe가 있으면 [wmic, powershell], 없으면 [powershell] */
export function buildProcessTreeCommands(wmicExists: boolean): Array<{ name: 'wmic' | 'powershell'; file: string; args: string[]; timeoutMs: number; parse(stdout: string): ProcessEntry[] }>;

export interface PortScannerDeps {
  queryProcessTree?: () => Promise<ProcessEntry[]>;
  queryListeningPorts?: () => Promise<PortInfo[]>;
  now?: () => number;
}
export class PortScannerService {
  constructor(deps?: PortScannerDeps);
  scanByPids(pids: number[]): Promise<Record<number, number[]>>;  // 기존 계약 유지
  removePid(pid: number): void;
}
```

동작
- 포트를 먼저 읽고(2초 캐시), `needsTreeRefresh`가 참일 때만 트리를 읽는다.
- 트리 조회는 한 번에 하나만 돈다(동시 호출은 같은 Promise를 기다림).
- 트리 조회 실패: 이전 트리를 유지하고 60초 동안 재조회하지 않는다. 빈 결과도 실패로 본다.
- 자손 판정·누적 PID 추적 알고리즘은 1.1.1과 같다.
- 프로세스 실행은 `execFile` + `windowsHide: true` + stdin 즉시 닫기(wmic가 stdin을 기다리며 멈추는 문제 예방). PowerShell 스크립트는 `-EncodedCommand`(UTF-16LE base64)로 넘겨 인자 따옴표 문제를 없앤다.
- 실행 파일은 `%SystemRoot%` 기준 절대 경로(`System32\wbem\WMIC.exe`, `System32\WindowsPowerShell\v1.0\powershell.exe`, `System32\NETSTAT.EXE`)로 띄운다.

PowerShell 스크립트

```powershell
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

- 포트: 5초 폴링 → netstat(매번, 2초 캐시) → (새 리스닝 PID가 있을 때만) 트리 → 자손 판정 → 워크스페이스별 포트
- 남은 시간: 상태바 렌더 → `formatRemaining` → `t('time.*')` → `usage.reset_suffix`에 끼움
- 배지: 상태 이벤트 또는 재렌더 → `applyAgentBadge`

## 5. 예외 처리

- 트리 조회 실패: 이전 트리 유지 + 60초 쉼. 트리가 한 번도 없으면 포트 없음(1.1.1과 같은 결과)
- netstat 실패: 빈 목록(1.1.1과 같음)
- `formatRemaining`: 1분 미만·음수 → `time.soon`
- 배지: `.panel-header`/`.panel-title`이 없으면 아무것도 하지 않음

## 6. 테스트 전략

| 파일 | 내용 |
|---|---|
| `tests/port-scanner.test.ts` | 파서 3종(wmic CSV, pid 쌍, netstat IPv4·IPv6·번역된 상태 문자열), `needsTreeRefresh` 규칙, 폴백 소스 선택, 서비스 동작(새 리스닝 PID 때만 트리 조회·60초 만료·실패 뒤 60초 쉼·누적 PID로 끊긴 체인 유지·동시 호출 1회 조회), PowerShell 인코딩 명령 복원 |
| `tests/usage-service.test.ts` | `formatRemaining` 4개 언어 출력, 다른 언어에서 한국어 미노출 |
| `tests/agent-badge.test.ts` | `describeAgentBadge`, 가짜 DOM에 `applyAgentBadge` 두 번 적용 시 배지 1개·idle이면 제거·패널 클래스 토글 |

UI는 실제 앱을 띄워 확인한다(review.md에 스크린숏).

## 7. 개선 포인트

- 자식 콘솔 감시(`terminal-service.ts`)도 같은 트리 소스를 쓰도록 옮기려면 상주 조회기나 네이티브 도우미가 필요하다(2초 주기 + CommandLine).
