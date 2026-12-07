[Document Path]
\store\screenshots\2026-12\captions.md

# 스토어 스크린숏 캡션 제안 (2026-12)

- 대상: Microsoft Store 목록(9MV73700RGWZ) 스크린숏 5장 × 4개 언어
- 이미지: `en/`, `ko/`, `ja/`, `zh-hans/` 폴더의 `01.png` ~ `05.png` (모두 1920x1080)
- 캡션 원칙: 장마다 1줄, 사용자가 얻는 이익을 앞에 둔다. 영어는 60자 이내. "Claude Code", "Codex"는 지원 대상 도구를 설명할 때만 쓰고, 공식·제휴처럼 읽히는 표현은 쓰지 않는다.
- 촬영 대상 빌드: `fix/taskbar-icon` 브랜치(b811483, 스토어 게시본 1.1.1과 같은 코드). 이 커밋 시점의 master에는 무료/Pro·사용량 상태바 코드가 아직 병합되지 않았으므로, 재촬영은 그 브랜치 빌드에서 한다.
- 재촬영 방법: `_tools/shoot.js` 머리말 참고 (빌드 → `node setup-demo.js` → `node shoot.js <lang> <출력 폴더> <playwright-core 경로>`)

## 장면 구성 (모든 언어 공통)

| 번호 | 장면 | 보이는 기능 |
|---|---|---|
| 01 | 대표 장면: todo-app 워크스페이스 4분할 | Claude Code·Codex 데모 화면이 나란히 작업 중, 내장 브라우저로 localhost:5173 미리보기, 개발 서버 터미널, 사이드바 5개 워크스페이스의 브랜치·PR·변경(●)·포트, 하단 상태바 AI 사용량 |
| 02 | api-server 워크스페이스 | 사이드바(브랜치·PR #87·포트 :8080 등) + 마크다운 뷰어(RELEASE.md) |
| 03 | 에이전트 작업 완료 | 앱이 띄운 Windows 알림 "Claude Code 완료" + 사이드바 완료 표시 |
| 04 | 새 패널 실행기 | 분할 버튼으로 연 셸/AI 에이전트 선택 목록 (Claude Code, Codex, Grok, Antigravity, Hermes) |
| 05 | landing-page 워크스페이스 | 개발 서버 터미널 + 내장 브라우저 localhost:3000 (Pro 기능) |

## English (en)

1. Run Claude Code, Codex and more side by side in one window
2. Every project's branch, PR, changes and ports at a glance
3. Get a Windows alert the moment an AI agent finishes
4. Launch an AI coding agent in a new pane with one click
5. Preview your localhost app right next to the terminal

## 한국어 (ko)

1. Claude Code·Codex 등 AI 에이전트를 한 창에서 나란히
2. 프로젝트마다 브랜치·PR·변경·포트를 한눈에
3. AI 에이전트 작업이 끝나면 Windows 알림으로 바로 확인
4. 클릭 한 번으로 새 패널에서 AI 코딩 에이전트 실행
5. 터미널 옆에서 localhost 앱을 바로 미리보기

## 日本語 (ja)

1. Claude Code や Codex などを 1 つのウィンドウで並べて実行
2. プロジェクトごとのブランチ・PR・変更・ポートがひと目でわかる
3. AI エージェントの作業完了を Windows 通知ですぐ確認
4. ワンクリックで新しいペインに AI コーディングエージェントを起動
5. ターミナルの隣で localhost アプリをすぐプレビュー

## 简体中文 (zh-Hans)

1. 在一个窗口中并排运行 Claude Code、Codex 等 AI 代理
2. 每个项目的分支、PR、改动和端口一目了然
3. AI 代理完成任务时立即收到 Windows 通知
4. 一键在新窗格中启动 AI 编程代理
5. 在终端旁直接预览 localhost 应用

## 촬영 조건과 주의 사항

- 화면 속 저장소(`D:\demo\todo-app` 등), 커밋 작성자, PR 번호, 개발 서버, 웹 페이지는 모두 촬영용 가짜 데이터다. 실제 사용자 경로·GitHub 계정·이메일·토큰은 나오지 않는다.
- 터미널 속 Claude Code·Codex 화면은 계정 정보 노출과 결과 편차를 피하려고 데모 스크립트(`_tools/fake-claude.js`, `fake-codex.js`)로 그린 출력이다. 앱의 에이전트 감지·완료 알림·사이드바 표시는 이 출력에 대해 실제로 동작한 결과다.
- AI 사용량 수치(세션 38% 등)는 계정 조회 대신 데모 값이다. 리셋까지 남은 시간은 넣지 않았다(아래 알려진 문제 참고).
- 화면 배율 125%(`--force-device-scale-factor=1.25`, 창 1536x864)로 찍어 썸네일에서도 글씨가 읽히게 했다. 터미널 글꼴 15pt.
- 03번 알림 머리글의 "NexTerm" 이름·아이콘은 개발 실행에서 촬영 동안만 임시 AUMID(HKCU 레지스트리, 촬영 후 삭제)를 등록해 맞췄다. 스토어 설치본에서는 패키지 ID로 같은 모양이 나온다.

## 촬영 중 발견한 앱 문제 (후속 과제)

1. **포트 감지가 최신 Windows 11에서 동작하지 않음** — `port-scanner-service.ts`가 `wmic`를 호출하는데, 최신 Windows 11에서는 wmic가 기본 제거돼 있다. 촬영 PC에서도 포트가 하나도 표시되지 않았다. 촬영은 `_tools/wmic-shim.cs`(CIM으로 같은 CSV를 내는 대역)를 PATH에 두고 진행했다. 출하 코드에서 PowerShell `Get-CimInstance Win32_Process` 등으로 대체가 필요하다.
2. **사용량 리셋 남은 시간이 영어·일본어·중국어 UI에서도 한국어로 나옴** — `src/shared/usage-format.ts`의 `formatRemaining`이 "2시간 23분"처럼 한국어를 고정 출력한다.
3. **`unfocusedPanelOpacity` 설정이 쓰이지 않음** — `styles.css`의 `.split-pane.unfocused { opacity: 0.6 }`가 고정값이다.
4. **워크스페이스를 전환하면 패널 머리글의 에이전트 배지가 사라짐** — 재렌더 때 `agent-indicator.ts`의 배지를 다시 붙이지 않는다(다음 상태 변화 때까지 빈 상태).
