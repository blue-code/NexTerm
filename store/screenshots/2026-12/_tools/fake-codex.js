// 스토어 스크린숏용 데모 출력 (Codex 쪽). fake-claude.js와 같은 이유.
//   node fake-codex.js <lang> [work|done]
//   done: 결과만 찍고 멈춤 → 3초 유휴 후 완료
const S = require('./strings')[process.argv[2] || 'en'];
const c = (n, s) => `\x1b[${n}m${s}\x1b[0m`;
const w = (s = '') => process.stdout.write(s + '\r\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
  w(`${c(2, '>_')} ${c(1, 'OpenAI Codex')}`);
  w(c(2, `   directory: ${process.cwd()}`));
  w();
  w(`${c(36, '›')} ${S.codexAsk}`);
  w();
  await sleep(150);
  w(`${c(1, '•')} ${c(1, 'Explored')}`);
  w(c(2, '  └ Read TodoList.tsx, filters.ts, playwright.config.ts'));
  w(`${c(1, '•')} ${c(1, 'Added')} e2e/filters.spec.ts ${c(32, '(+64)')}`);
  w(`${c(1, '•')} ${c(1, 'Ran')} npx playwright test e2e/filters.spec.ts`);
  w(`  ${c(2, '└')} ${c(32, '6 passed')} ${c(2, '(4.2s)')}`);
  w(`${c(1, '•')} ${c(1, 'Edited')} src/lib/filters.ts ${c(32, '(+3')} ${c(31, '-1)')}`);
  w();
  if (process.argv[3] === 'done') {
    w(`${c(1, '•')} ${S.codexDone}`);
    w();
    w(`${c(36, '›')} ${c(2, '_')}`);
    setInterval(() => {}, 1 << 30);
    return;
  }
  let s = 72;
  const dots = ['◦', '•'];
  let f = 0;
  setInterval(() => {
    f++;
    if (f % 4 === 0) s++;
    const mm = `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
    process.stdout.write(`\r${c(36, dots[f % 2])} ${c(1, S.codexSpin)} ${c(2, `(${mm} • esc to interrupt)`)}\x1b[K`);
  }, 250);
})();
