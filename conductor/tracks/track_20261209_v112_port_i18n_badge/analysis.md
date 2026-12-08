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
- 1.1.1 게시본 라인(`fix/taskbar-icon`)에 작게 얹는다. 패키징은 extraResources에 도우미 1개만 더한다(Codex 1차 반영 뒤).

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
| 상주 `powershell`에서 같은 CIM 조회 반복 | 260~350ms (첫 회 710ms), 상주 메모리 약 90MB |
| Toolhelp 스냅숏 C# exe (`NexTermProcTree.exe`) | 35~36ms (첫 회 134ms) |
| `netstat -ano -p TCP \| findstr LISTENING` | 25~84ms |

프로세스 529개 기준. WMI 조회 자체가 300ms 남짓이고, PowerShell 시작이 200ms 정도 더 붙는다.

## 4. 대안 비교

| 안 | 내용 | 장점 | 단점 |
|---|---|---|---|
| A | 매 폴링 PowerShell `Get-CimInstance` | 단순 | 5초마다 0.5초짜리 프로세스. 1.1.1(wmic)보다 비싸다 |
| B | 상주 PowerShell(stdin 명령 루프) | 시작 지연 1회 | 측정: 조회당 260~350ms·PowerShell CPU 30~50ms지만 **상주 메모리 약 90MB**. 수명·재시작·응답 경계 관리 코드가 늘어난다 |
| C | C# 도우미 exe(Toolhelp32 스냅숏) | 측정: **실행당 약 35ms**, 5.5KB, 상주 없음 | 빌드 스크립트·extraResources에 한 줄씩 추가 |
| D | `Get-NetTCPConnection` | 포트·PID 한 번에 | 그 자체가 CIM이라 netstat보다 느리고, 트리는 여전히 따로 필요 |
| E | 트리 소스 wmic → PowerShell, 트리는 "새 리스닝 PID가 보일 때만" 다시 읽음 | 평소 폴링은 netstat 하나만 돈다 | 리스닝 전에 죽은 중간 프로세스를 영영 못 본다, 캐시 동안 PID 재사용 오귀속(Codex 1차 #1·#2) |
| **C+E (최종)** | **도우미 → wmic → PowerShell 순으로 시도. 도우미·wmic는 1.1.1처럼 폴링마다, PowerShell일 때만 E의 지연 재조회** | 일반 경로(도우미)는 1.1.1보다 싸고 같은 정확도. 도우미가 막혀도 포트는 나온다 | 새 실행 파일 1개. PowerShell 경로에는 E의 한계(런처 누락, 폴링 사이 PID 재사용)가 남는다 |

처음에는 E로 구현했다(6d33f74). Codex 1차 점검이 E의 정확도 회귀 2건을 짚어서 C+E로 바꿨다(codex-review-1.md).

## 5. 선택 이유

- **C+E로 바꾼 이유:** E는 비용을 줄이는 대신 "트리를 덜 읽는다"는 대가가 있었다. 1.1.1은 5초마다 트리를 읽어, 잠깐 살다 죽는 런처도 살아 있는 동안 한 번은 봤다. Toolhelp 도우미는 PowerShell의 1/15 비용이라, 1.1.1과 같은 주기로 읽어도 1.1.1(wmic)보다 싸다. 비용과 정확도를 둘 다 지킬 수 있는 경로가 있으니 그것을 기본으로 둔다.
- 도우미는 스토어 도우미(NexTermStore.exe)와 합치지 않았다. 라이선스 경로를 건드리지 않으려는 것이다. 빌드는 같은 csc 탐색(Roslyn → .NET Framework csc C# 5)을 쓴다.
- E는 도우미·wmic가 모두 안 될 때(백신·정책 차단 등)의 대체 경로로만 남긴다. 아래 E 설명은 그 경로에 그대로 적용된다.

### E(PowerShell 대체 경로)의 근거


- 부모 PID는 프로세스가 사는 동안 바뀌지 않는다. 스냅숏 때부터 끊기지 않고 리스닝 중인 PID라면, 그 스냅숏으로 판단해도 결과가 같다. 그래서 "스냅숏 뒤로 새로 리스닝을 시작한 PID"가 있을 때만 다시 읽는다. 리스닝을 멈췄다가 다시 연 PID도 새 PID로 본다(그 사이 재사용됐을 수 있다).
  - 최대 60초마다 한 번은 새로 읽는다.
- 비용은 "개발 서버가 새로 뜰 때 0.5초 1회 + 최대 60초마다 1회"다.
- 한계 (도우미·wmic 경로에는 없음, Codex 재점검으로 확인):
  - 리스닝 전에 죽은 중간 프로세스(런처)는 못 본다(1차 #1).
  - 폴링 사이(5초 안)에 리스너가 죽고 같은 PID를 다른 프로그램이 받아 바로 리스닝하면, 중단을 관측하지 못해 연속 리스닝으로 보고 오래된 관계로 귀속할 수 있다(재점검 #1). 정공법은 PID+생성 시각 식별이다.
- 트리 조회 도중 다른 호출이 본 리스닝 중단은 조회 완료 때 빼고 반영한다(재점검 #2).
- 아래 소스로 내려간 뒤에는 5분마다 맨 위(도우미)부터 다시 시도한다. 첫 실행 백신 검사 같은 일시 실패 한 번으로 세션 내내 PowerShell에 머물지 않게 하려는 것이다.
- wmic 존재 여부는 `%SystemRoot%\System32\wbem\WMIC.exe` 파일 확인으로 정한다(프로세스를 띄우지 않음). Windows 10에서 도우미가 막혀도 1.1.1과 같은 wmic 명령·주기로 돈다.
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
- 도우미 exe가 백신·정책에 막히면 wmic → PowerShell로 내려간다. 어느 소스를 쓰는지 main 로그에 한 줄 남긴다(`포트 스캐너 프로세스 트리 소스: helper`).
- 도우미는 .NET Framework 4.x 런타임이 필요하다. 스토어 도우미와 같은 조건이라 새 요구 사항은 아니다.
- 자식 콘솔 감시(`terminal-service.ts`)의 wmic 의존은 이번에 고치지 않는다. Windows 11 24H2 이상에서 Pro의 "배치 파일 `start` 콘솔을 패널로 가로채기"도 동작하지 않을 것으로 보인다(후속 과제).
