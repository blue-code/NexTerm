// 언어별 데모 문구. 에이전트에게 건네는 요청·요약만 현지화하고, 코드·명령·파일명은 영어 그대로 둔다
// (실제로도 그렇게 보이므로).
module.exports = {
  en: {
    claudeAsk: 'Add a dark mode toggle to Settings and remember the choice',
    claudePlan: "I'll add a theme context, a toggle in Settings, and persist it to localStorage.",
    claudeSpin: 'Writing tests for ThemeToggle…',
    claudeDone: 'Done. Dark mode toggle added to Settings and saved in localStorage. 26 tests pass.',
    codexAsk: 'Write e2e tests for the todo filters (All / Active / Done)',
    codexSpin: 'Working',
    codexDone: 'Added 6 e2e tests for All / Active / Done. All passing.',
  },
  ko: {
    claudeAsk: '설정 화면에 다크 모드 토글을 넣고 선택을 기억하게 해 줘',
    claudePlan: '테마 컨텍스트와 설정 토글을 추가하고 localStorage에 저장하겠습니다.',
    claudeSpin: 'ThemeToggle 테스트 작성 중…',
    claudeDone: '완료했습니다. 설정에 다크 모드 토글을 추가하고 localStorage에 저장합니다. 테스트 26개 통과.',
    codexAsk: '할 일 필터(전체/진행 중/완료) e2e 테스트를 작성해 줘',
    codexSpin: 'Working',
    codexDone: '전체/진행 중/완료 필터 e2e 테스트 6개를 추가했고 모두 통과합니다.',
  },
  ja: {
    claudeAsk: '設定画面にダークモードの切り替えを追加して、選択を保存して',
    claudePlan: 'テーマコンテキストと設定のトグルを追加し、localStorage に保存します。',
    claudeSpin: 'ThemeToggle のテストを作成中…',
    claudeDone: '完了しました。設定にダークモード切り替えを追加し、localStorage に保存します。テスト 26 件成功。',
    codexAsk: 'Todo フィルター(すべて/未完了/完了)の e2e テストを書いて',
    codexSpin: 'Working',
    codexDone: 'すべて/未完了/完了 の e2e テストを 6 件追加し、すべて成功しました。',
  },
  zh: {
    claudeAsk: '在设置页添加深色模式开关，并记住用户的选择',
    claudePlan: '我会添加主题上下文和设置开关，并保存到 localStorage。',
    claudeSpin: '正在为 ThemeToggle 编写测试…',
    claudeDone: '已完成。设置页已添加深色模式开关并保存到 localStorage。26 个测试全部通过。',
    codexAsk: '为待办筛选(全部/进行中/已完成)编写 e2e 测试',
    codexSpin: 'Working',
    codexDone: '已为 全部/进行中/已完成 添加 6 个 e2e 测试，全部通过。',
  },
};
