[Document Path]
\conductor\tracks\track_20261209_v112_port_i18n_badge\codex-review-3.md

---
트랙ID: track_20261209_v112_port_i18n_badge
문서경로: \conductor\tracks\track_20261209_v112_port_i18n_badge\codex-review-3.md
프로젝트명: NexTerm
작업일시: 2026-12-09
작성자: Kent
문서유형: Review
세션목적: 커밋 51d7461(Codex 재점검 반영) Codex 최종 확인 원문
track_status: draft
parent_track: track_20261130_free_pro_addon
depends_on:
  - track_20261130_free_pro_addon
impact_matrix:
  track_20261130_free_pro_addon: Low
---

# Codex 최종 확인 (커밋 51d7461)

- 실행: `codex exec -s read-only` (codex-cli 0.172.0). 재점검 지적 반영분만 확인.
- 결과: **추가 지적 없음.** 테스트 공백으로 짚은 "실패 경로 정리·반복 재시도·5분 경계"는 마지막 커밋에서 테스트 2개로 고정했다.

## 원문

**추가 지적 없음.**

`git show 51d7461`과 부모 대비 변경을 검토했다. 파일 변경은 없다.

| 점검 항목 | 판정 | 테스트·검증 |
|---|---|---|
| 조회 중 리스닝 중단 보존 | 재점검 #2 해소. 완료 시 중단 PID 제외 | 추가 회귀 테스트가 재현 시나리오를 고정 |
| 동시 호출·실패 정리 | 확인 범위에서 정상. 성공·실패 모두 `refreshStartListening` 해제 | 메모리 실행으로 중단·재등장·실패 후 복구 확인 |
| 상위 소스 재시도 | 5분 경과 후 **다음 트리 조회에서** 재시도 | 메모리 실행으로 정확한 경계·반복 실패·복구 확인 |
| `preferredSince` 갱신 | 같은 소스 성공으로 기한이 밀리지 않으며, 재탐색 실패 후 하위 소스 성공 시 갱신 | 기존 추가 테스트는 최초 복구만 고정 |
| C# 종료 오류 검사 | 실패한 `Process32NextW` 직후, `CloseHandle` 전에 오류를 읽으므로 정상 | [Microsoft API 계약](https://learn.microsoft.com/en-us/windows/win32/api/tlhelp32/nf-tlhelp32-process32nextw)과 일치. 컴파일·실행 미검증 |
| PowerShell 폴링 사이 PID 재사용 | 해결되지 않았으며, 합의한 문서화 처리 반영 | 잔여 한계 유지 |

저장소 테스트에는 **실패 경로 정리·반복 재시도·정확한 5분 경계**를 직접 고정하는 사례가 없다. 해당 조건은 별도 메모리 실행에서 통과했다. 전체 Vitest는 실행하지 않았다.