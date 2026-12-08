[Document Path]
\conductor\tracks\track_20261209_v112_port_i18n_badge\analysis.md

---
트랙ID: track_20261209_v112_port_i18n_badge
문서경로: \conductor\tracks\track_20261209_v112_port_i18n_badge\analysis.md
프로젝트명: NexTerm
작업일시: 2026-12-09
작성자: Kent
문서유형: Analysis
세션목적: wmic 없는 포트 감지 방식 선택, 남은 시간 현지화·배지 재적용 방식 결정
track_status: draft
parent_track: track_20261130_free_pro_addon
depends_on:
  - track_20261130_free_pro_addon
impact_matrix:
  track_20261130_free_pro_addon: Low
---

# 분석

## 1. 요구사항

- 포트: wmic 없이 동작, wmic 있는 Windows 10에서도 동작, 주기 조회 비용·PowerShell 시작 지연 고려
- 남은 시간: 앱의 기존 i18n(`t()` + `src/shared/locales/*.ts`)으로 4개 언어
- 배지: 재렌더 뒤에도 유지
- 1.1.1 게시본 라인(`fix/taskbar-icon`)에 작게 얹는다. 패키징 구조(extraResources 등)는 바꾸지 않는다.

## 2. 제약 사항

- 포트 폴링은 렌더러 `polling.ts`가 5초(창 비활성 15초)마다 `port:scan`을 부른다.
- 렌더러는 `contextIsolation` 환경이고 vitest는 `node` 환경이다(DOM 라이브러리 없음). DOM 코드는 얇게 두고 판단은 순수 함수로 뺀다.
- 이 PC: Windows 11 Pro 26300, `C:\Windows\System32\wbem\WMIC.exe` 없음, 시스템 로캘 ko-KR.

## 3. 기존 구조 분석

- `PortScannerService.scanByPids(pids)` = 프로세스 트리(wmic, 3초 캐시) + 리스닝 포트(netstat, 2초 캐시) → 각 터미널 PID의 자손이 연 포트.
- "누적 PID 추적": 이전 주기에서 본 자손을 다음 주기 시작점으로 써서, 중간 프로세스가 죽어도 체인을 잇는다.
- wmic가 없으면 `exec`가 실패 → `catch`에서 `[]` → 자손이 없으니 포트 0개. 캐시도 안 해서 5초마다 실패를 반복한다.
- netstat은 `-p TCP`(IPv4만) + `findstr LISTENING`(영어 상태 문자열)이다.

### 측정 (이 PC, 각 3회)

| 방법 | 소요 |
|---|---|
| `powershell` 빈 실행(`exit 0`) | 170~200ms |
| `powershell` + `Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId` | 525~745ms |
| `powershell` + `[wmisearcher]` | 500~575ms |
| `netstat -ano -p TCP \| findstr LISTENING` | 25~84ms |

프로세스 529개 기준. WMI 조회 자체가 300ms 남짓이고, PowerShell 시작이 200ms 정도 더 붙는다.

## 4. 대안 비교

| 안 | 내용 | 장점 | 단점 |
|---|---|---|---|
| A | 매 폴링 PowerShell `Get-CimInstance` | 단순 | 5초마다 0.5초짜리 프로세스. 1.1.1(wmic)보다 비싸다 |
| B | 상주 PowerShell(stdin 명령 루프) | 시작 지연 1회 | 상주 메모리 50MB 이상, 프로세스 수명·재시작·응답 경계 관리 코드가 늘어난다. WMI 비용(300ms)은 그대로 |
| C | C# 도우미 exe(Toolhelp32 스냅숏) | 조회 수 ms | 빌드·패키징(extraResources)·테스트 범위가 커진다. 게시본 라인에 새 실행 파일 추가 |
| D | `Get-NetTCPConnection` | 포트·PID 한 번에 | 그 자체가 CIM이라 netstat보다 느리고, 트리는 여전히 따로 필요 |
| **E (선택)** | **트리 소스: wmic가 있으면 wmic, 없으면 PowerShell CIM. 트리는 "새 리스닝 PID가 보일 때만" 다시 읽는다(최소 3초, 최대 60초 간격)** | 평소 폴링은 netstat 하나만 돈다. Windows 10 경로 유지. 코드 추가가 작다 | 트리를 덜 읽으므로, 리스닝 전에 잠깐 살다 죽은 중간 프로세스는 놓칠 수 있다 |

## 5. 선택 이유

- 부모 PID는 프로세스가 사는 동안 바뀌지 않는다. 이미 본 트리 스냅숏에 들어 있는 리스닝 PID라면, 그 스냅숏으로 판단해도 결과가 같다. 트리를 다시 읽을 이유는 "스냅숏에 없는 리스닝 PID가 나타났을 때"뿐이다.
  - 예외는 PID 재사용이다. 최대 60초마다 한 번은 새로 읽어 영향 시간을 묶는다.
- 그래서 비용은 "개발 서버가 새로 뜰 때 0.5초 1회 + 최대 60초마다 1회"가 된다. 1.1.1의 "5초마다 wmic 1회"보다 싸다.
- 상주 프로세스(B)나 새 exe(C)는 게시본 라인에 얹기에는 바뀌는 면이 크다. E로 충분히 싸지면 둘 다 필요 없다.
- wmic가 있으면 wmic를 먼저 쓴다. Windows 10에서는 1.1.1과 같은 명령이고, 시작이 PowerShell보다 가볍다. 존재 여부는 `%SystemRoot%\System32\wbem\WMIC.exe` 파일 확인으로 정한다(프로세스를 띄우지 않음).
- 조회 실패(정책으로 PowerShell 차단 등) 뒤에는 60초 동안 재시도하지 않고 이전 트리를 쓴다.
- netstat은 `-p TCP`를 빼고 전체를 읽어 IPv6(`[::1]:5173`)까지 본다. 리스닝 판정은 "TCP 행 + 원격 포트 0"으로 하고 상태 문자열에 기대지 않는다. cmd·findstr 없이 `netstat.exe`를 직접 띄운다.

### 남은 시간 현지화

- `formatRemaining(ms)` 시그니처는 그대로 두고 내부에서 `t('time.*')`를 쓴다. 호출부(usage-status.ts) 변경이 없다.
- 1분 미만은 ko만 기존 "곧"을 유지한다. 다른 언어는 `resets in <1m`, `as of <1m ago`처럼 앞뒤 문구와 이어져 읽히는 표기를 쓴다.

### 배지

- 배지 DOM 조작을 `applyAgentBadge(pane, info)` 하나로 모으고, 이벤트 경로(`updatePanelBadge`)와 렌더 경로(`renderPanel`)가 같이 쓴다.
- 판단(클래스·텍스트·툴팁)은 순수 함수 `describeAgentBadge(info)`로 빼서 테스트한다. DOM 적용은 최소 가짜 DOM으로 "두 번 적용해도 배지 1개" 등을 확인한다.

## 6. 기술적 리스크

- PowerShell 첫 실행이 느린 PC(부팅 직후, 백신 검사)는 수 초 걸릴 수 있다 → 타임아웃 15초, 실패 시 60초 쉼.
- 트리를 덜 읽어 생기는 누락은 위 5의 가정에 기댄다. 실제 앱에서 Vite형 서버로 확인한다.
- 자식 콘솔 감시(`terminal-service.ts`)의 wmic 의존은 이번에 고치지 않는다. Windows 11 24H2 이상에서 Pro의 "배치 파일 `start` 콘솔을 패널로 가로채기"도 동작하지 않을 것으로 보인다(후속 과제).
