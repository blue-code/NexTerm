// 스토어 스크린숏용 데모 출력. 실제 에이전트를 돌리면 계정 정보가 보이고 결과가 매번 달라서,
// 터미널에서 보이는 모습만 흉내 낸다. NexTerm의 에이전트 감지(식별·유휴 → 완료)는 그대로 탄다.
//   node fake-claude.js <lang> <work|finish> [finish 대기 초=3]
//   work   : 스피너를 계속 돌려 "작업 중" 상태 유지
//   finish : 몇 초 뒤 결과와 입력 상자를 그리고 멈춤 → 3초 유휴 후 완료 알림
const S = require('./strings')[process.argv[2] || 'en'];
const mode = process.argv[3] || 'work';
const finishSec = Number(process.argv[4] || 3);
const c = (n, s) => `\x1b[${n}m${s}\x1b[0m`;
const w = (s = '') => process.stdout.write(s + '\r\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const orange = (s) => `\x1b[38;5;209m${s}\x1b[0m`;

(async () => {
  process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
  w(` ${orange('✻')} ${c(1, 'Claude Code')}`);
  w(c(2, `   cwd: ${process.cwd()}`));
  w();
  w(`${c(2, '>')} ${S.claudeAsk}`);
  w();
  await sleep(150);
  w(`${c(37, '●')} ${S.claudePlan}`);
  w();
  w(`${c(32, '●')} ${c(1, 'Read')}(src/pages/Settings.tsx)`);
  w(c(2, '  ⎿  Read 84 lines'));
  w();
  w(`${c(32, '●')} ${c(1, 'Update')}(src/theme/ThemeProvider.tsx)`);
  w(c(2, '  ⎿  Updated with 4 additions and 1 removal'));
  const add = (n, s) => w(`\x1b[48;2;28;62;40m      ${n} + ${s}\x1b[K\x1b[0m`);
  w(`\x1b[48;2;78;30;36m      12 - ${"  const [theme, setTheme] = useState<Theme>('light');"}\x1b[K\x1b[0m`);
  add(12, '  const [theme, setTheme] = useState<Theme>(');
  add(13, "    () => (localStorage.getItem('theme') as Theme) ?? 'light'");
  add(14, '  );');
  add(15, "  useEffect(() => localStorage.setItem('theme', theme), [theme]);");
  w();
  w(`${c(32, '●')} ${c(1, 'Bash')}(npm test -- --run)`);
  w(`  ${c(2, '⎿')}  ${c(32, '✓')} 24 passed ${c(2, '(1.8s)')}`);
  w();
  if (mode === 'finish') {
    for (let i = 0; i < finishSec * 4; i++) {
      process.stdout.write(`\r${orange('✻')} ${S.claudeSpin} ${c(2, `(${40 + i}s · esc to interrupt)`)}\x1b[K`);
      await sleep(250);
    }
    process.stdout.write('\r\x1b[K');
    w(`${c(32, '●')} ${c(1, 'Bash')}(npm test -- --run)`);
    w(`  ${c(2, '⎿')}  ${c(32, '✓')} 26 passed ${c(2, '(1.9s)')}`);
    w();
    w(`${c(37, '●')} ${S.claudeDone}`);
    w();
    const cols = Math.max(20, (process.stdout.columns || 80) - 1);
    w(c(2, '╭' + '─'.repeat(cols - 2) + '╮'));
    w(c(2, '│') + ' > ' + ' '.repeat(cols - 5) + c(2, '│'));
    w(c(2, '╰' + '─'.repeat(cols - 2) + '╯'));
    setInterval(() => {}, 1 << 30);
    return;
  }
  let t = 48;
  const frames = ['✻', '✶', '✳', '✢', '·', '✢', '✳', '✶'];
  let f = 0;
  setInterval(() => {
    f = (f + 1) % frames.length;
    if (f === 0) t++;
    process.stdout.write(`\r${orange(frames[f])} ${S.claudeSpin} ${c(2, `(${t}s · ↓ 2.1k tokens · esc to interrupt)`)}\x1b[K`);
  }, 150);
})();
