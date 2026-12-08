[Document Path]
\conductor\tracks\track_20261209_v112_port_i18n_badge\plan.md

---
트랙ID: track_20261209_v112_port_i18n_badge
문서경로: \conductor\tracks\track_20261209_v112_port_i18n_badge\plan.md
프로젝트명: NexTerm
작업일시: 2026-12-09
작성자: Kent
문서유형: Plan
세션목적: 1.1.2 업데이트 — 최신 Windows 11 포트 감지 복구, 사용량 남은 시간 현지화, 워크스페이스 전환 뒤 에이전트 배지 유지
track_status: draft
parent_track: track_20261130_free_pro_addon
depends_on:
  - track_20261130_free_pro_addon
impact_matrix:
  track_20261130_free_pro_addon: Low
---

# 1.1.2 — 포트 감지·남은 시간 현지화·에이전트 배지

## 1. 기획 배경

- 스토어 게시본은 1.1.1(`fix/taskbar-icon`, b811483)이다.
- 12/7 스토어 스크린숏을 다시 찍던 중 앱 문제 4건을 찾았다(`store/screenshots/2026-12/captions.md`, origin/master a13bb1e).
- 새 스크린숏 2번 캡션은 "프로젝트마다 브랜치·PR·변경·포트를 한눈에"다. 그런데 최신 Windows 11에서는 포트가 하나도 나오지 않는다. 광고한 기능이 실제로는 동작하지 않는다.

## 2. 문제 정의

| # | 증상 | 원인 |
|---|---|---|
| 1 | 최신 Windows 11에서 사이드바 포트가 비어 있다 | `port-scanner-service.ts`가 프로세스 트리를 `wmic`로 읽는다. 24H2부터 wmic가 기본 제거됐고 이 PC(26300)에도 없다. 실패하면 빈 트리를 돌려 포트를 하나도 귀속하지 못한다 |
| 1-b | (분석 중 추가 발견) IPv6로만 여는 개발 서버 포트가 빠진다 | `netstat -ano -p TCP`는 IPv4 행만 낸다. Node 17+에서 `localhost`는 `::1`로 풀릴 수 있다. 이 PC에서 IPv4 전용 조회는 리스닝 44행, 전체 조회는 61행이었다 |
| 2 | 영어·일본어·중국어 UI에서도 리셋 남은 시간이 "2시간 23분"으로 나온다 | `src/shared/usage-format.ts`의 `formatRemaining`이 한국어 단위를 고정 출력한다 |
| 3 | 워크스페이스를 전환하면 패널 머리글의 에이전트 배지가 사라진다 | `renderPanel`이 머리글을 새로 그리면서 배지를 붙이지 않는다. 배지는 `agent:status-changed` 이벤트 때만 붙는다 |
| 4 | (여유 시) `unfocusedPanelOpacity` 설정이 무시된다 | `styles.css`의 `.split-pane.unfocused { opacity: 0.6 }` 고정값 |

## 3. 목표

- wmic가 없는 Windows 11과 wmic가 있는 Windows 10 모두에서 개발 서버 포트가 사이드바에 나온다.
- 주기 조회 비용이 1.1.1보다 늘지 않는다. PowerShell 시작 지연(이 PC 측정 약 0.5초)이 매 폴링마다 생기지 않는다.
- 사용량 상태바의 남은 시간이 UI 언어(ko·en·ja·zh)를 따른다.
- 패널을 다시 그려도 진행 중·완료 에이전트 배지가 유지된다.

## 4. 범위

**In**
- 포트 스캐너의 프로세스 트리 조회 경로(wmic 우선, 없으면 PowerShell CIM)와 갱신 주기 조정, netstat IPv6 포함
- `formatRemaining` i18n 전환과 4개 언어 문구
- 에이전트 배지를 패널 렌더 때 다시 적용
- 버전 1.1.2(패키지 1.1.2.0), 스토어용 appx 생성
- (여유 시) `unfocusedPanelOpacity` 반영

**Out**
- `terminal-service.ts`의 자식 콘솔 감시(`start cmd /k` 가로채기)도 wmic를 쓴다. 2초 주기라 PowerShell로 바꾸려면 상주 프로세스가 필요해 이번 범위에서 뺀다(review.md 후속 작업에 기록).
- Partner Center 업로드·제출, 스토어 목록·스크린숏 변경
- master 병합

## 5. 사용자 시나리오

1. Windows 11 24H2 사용자가 todo-app 터미널에서 `npm run dev`(Vite, `localhost:5173`)를 띄운다 → 5~10초 안에 사이드바 todo-app 항목에 `:5173`이 보인다.
2. 영어 UI 사용자가 상태바에서 `Session (5h) 38% (resets in 2h 23m)`을 본다.
3. Claude Code가 돌고 있는 워크스페이스에서 다른 워크스페이스로 갔다가 돌아와도 패널 머리글에 `Claude Code` 배지가 그대로 있다.

## 6. 성공 기준

- 단위 테스트를 먼저 쓰고 vitest 전체 통과
- 실제 앱(이 PC, wmic 없음, wmic 대역 shim 없이)에서 개발 서버 포트 표시, 영어 UI 남은 시간, 전환 뒤 배지를 스크린숏으로 확인
- 1.1.2.0 appx가 1.1.1과 같은 Identity·Publisher이고 작업 표시줄 아이콘 에셋이 같다

## 7. 리스크 및 가정

- PowerShell이 그룹 정책으로 막힌 환경에서는 wmic도 없으면 포트를 낼 수 없다. 실패 뒤에는 일정 시간 재시도를 멈춰 매 폴링마다 실패 비용을 치르지 않는다.
- 트리 갱신을 줄이면 "중간 프로세스가 잠깐 살았다 죽는" 체인을 놓칠 수 있다. 새 리스닝 프로세스가 보이면 그 즉시 트리를 새로 읽으므로 일반적인 개발 서버(`npm run dev`, `vite`, `next dev`, `python -m http.server`)는 영향이 없다고 가정한다.
- netstat 상태 문자열(LISTENING)은 일부 언어 Windows에서 번역된다. 상태 문자열 대신 원격 주소 포트가 0인 TCP 행을 리스닝으로 본다.
