/**
 * 무료/Pro UI 점검 (수동 실행용) — 빌드된 앱을 Playwright Electron으로 띄워 잠금·안내 창을 눌러 보고 스크린숏을 남긴다.
 *
 *   npm run build
 *   node scripts/ui-smoke-pro.js <스크린숏 폴더> [playwright-core 경로]
 *
 * - 실제 사용자 데이터(%APPDATA%\nexterm)를 건드리지 않도록 매 실행마다 임시 --user-data-dir를 쓴다.
 * - 스토어 패키지가 아니므로 --license=free / --license=pro 개발 플래그로 두 상태를 본다.
 *   (실제 스토어 구매·복원은 패키지 플라이트 설치본에서 확인)
 * - playwright-core는 devDependency로 넣지 않았다(이 점검에만 쓰므로). 전역 설치본 경로를 인자로 준다.
 */
const path = require('path');
const fs = require('fs');
const os = require('os');

const outDir = path.resolve(process.argv[2] || 'ui-smoke');
const pwPath = process.argv[3] || 'playwright-core';
const { _electron: electron } = require(pwPath);

const appDir = path.join(__dirname, '..');
fs.mkdirSync(outDir, { recursive: true });

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

async function launch(license, reuseUserDataDir) {
  // reuseUserDataDir: 앞 실행의 세션을 그대로 이어받아 복원 동작을 볼 때만 넘긴다
  const userDataDir = reuseUserDataDir || fs.mkdtempSync(path.join(os.tmpdir(), `nexterm-ui-${license}-`));
  const app = await electron.launch({
    executablePath: require(path.join(appDir, 'node_modules', 'electron')),
    args: [appDir, `--license=${license}`, `--user-data-dir=${userDataDir}`],
    cwd: appDir,
  });
  const win = await app.firstWindow();
  await win.waitForSelector('#workspace-list .workspace-tab, #workspace-list > *', { timeout: 30_000 });
  await win.waitForTimeout(1500);
  const userData = await app.evaluate(({ app: a }) => a.getPath('userData'));
  return { app, win, userDataDir, userData };
}

const dialogVisible = (win) => win.evaluate(() => {
  const d = document.getElementById('pro-dialog');
  return !!d && !d.classList.contains('hidden');
});
const dialogReason = (win) => win.evaluate(() => document.querySelector('#pro-dialog .pro-reason')?.textContent || '');
const closeDialog = async (win) => { await win.keyboard.press('Escape'); await win.waitForTimeout(200); };
const workspaceCount = (win) => win.evaluate(() => document.querySelectorAll('#workspace-list .workspace-tab').length);
const paneCount = (win) => win.evaluate(() => document.querySelectorAll('.split-pane').length);
const shot = (win, name) => win.screenshot({ path: path.join(outDir, name) });

async function splitOnce(win) {
  // 패널 헤더의 분할 버튼 대신 커맨드 팔레트 경로와 같은 함수(splitPanel)를 타는 단축키를 쓴다
  await win.keyboard.press('Control+D');
  await win.waitForTimeout(600);
}

(async () => {
  // ── 무료 ──
  const free = await launch('free');
  const { win } = free;
  check('개발 실행이 임시 userData를 쓴다', path.resolve(free.userData) === path.resolve(free.userDataDir), free.userData);

  check('무료: 사이드바 Pro 버튼 표시', await win.isVisible('#btn-pro'));
  check('무료: 상태바 잠긴 사용량 칩 표시', await win.isVisible('.usage-locked'));
  await shot(win, '01-free-start.png');

  // 워크스페이스 한도 — Playwright가 argv 앞에 플래그를 끼워 넣어 앱 폴더가 "폴더로 열기" 인자로
  // 잡히는 경우가 있어(워크스페이스가 2개로 시작) 시작 개수와 무관하게 3개가 될 때까지 만든다.
  while ((await workspaceCount(win)) < 3) {
    await win.click('#btn-new-workspace');
    await win.waitForTimeout(400);
  }
  check('무료: 워크스페이스 3개까지 생성', (await workspaceCount(win)) === 3, `count=${await workspaceCount(win)}`);
  check('3개까지는 안내 창 없음', !(await dialogVisible(win)));
  await win.click('#btn-new-workspace');
  await win.waitForTimeout(400);
  check('4번째 워크스페이스 → 안내 창', await dialogVisible(win), await dialogReason(win));
  check('4번째 워크스페이스는 생성되지 않음', (await workspaceCount(win)) === 3);
  await shot(win, '02-workspace-limit.png');
  await closeDialog(win);
  check('Esc로 안내 창 닫힘', !(await dialogVisible(win)));

  // 패널 한도 (워크스페이스당 4개)
  await win.click('.split-pane');
  for (let i = 0; i < 3; i++) await splitOnce(win);
  check('무료: 패널 4개까지 분할', (await paneCount(win)) === 4, `panes=${await paneCount(win)}`);
  check('4개까지는 안내 창 없음', !(await dialogVisible(win)));
  await splitOnce(win);
  check('5번째 패널 → 안내 창', await dialogVisible(win), await dialogReason(win));
  check('5번째 패널은 생기지 않음', (await paneCount(win)) === 4);
  await shot(win, '03-panel-limit.png');
  await closeDialog(win);

  // 내장 브라우저
  await win.keyboard.press('Control+Shift+B');
  await win.waitForTimeout(400);
  check('브라우저 패널 → 안내 창(브라우저 문구)', await dialogVisible(win), await dialogReason(win));
  await shot(win, '04-browser-locked.png');
  await closeDialog(win);

  // 사용량 칩
  await win.click('.usage-locked');
  await win.waitForTimeout(300);
  check('사용량 칩 클릭 → 안내 창', await dialogVisible(win), await dialogReason(win));
  // 개발 실행에서 구매 버튼 → 스토어 설치본 안내
  await win.click('#pro-dialog .pro-buy');
  await win.waitForTimeout(300);
  const status = await win.evaluate(() => document.querySelector('#pro-dialog .pro-status')?.textContent || '');
  check('개발 실행 구매 → 스토어 설치본 안내 문구', status.length > 0, status);
  await shot(win, '05-usage-locked-buy-dev.png');
  await closeDialog(win);

  // 테마
  await win.click('#btn-settings');
  await win.waitForTimeout(300);
  await win.selectOption('#setting-theme', 'nord');
  await win.waitForTimeout(300);
  check('Pro 테마 선택 → 안내 창', await dialogVisible(win), await dialogReason(win));
  check('선택이 무료 테마로 되돌아감', (await win.inputValue('#setting-theme')) === 'dark');
  await shot(win, '06-theme-locked.png');
  await closeDialog(win);
  await win.selectOption('#setting-theme', 'light');
  await win.waitForTimeout(300);
  check('무료 테마(light)는 안내 없이 적용', !(await dialogVisible(win)) &&
    (await win.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'light');
  await free.app.close();

  // ── Pro ──
  const pro = await launch('pro');
  check('Pro: 사이드바 Pro 버튼 숨김', !(await pro.win.isVisible('#btn-pro')));
  check('Pro: 잠긴 사용량 칩 없음', (await pro.win.locator('.usage-locked').count()) === 0);
  // 첫 조회 결과가 실제로 그려지는지 (codex-review-2 #1: 시작 조회가 버려지던 회귀). 성공·실패 모두 .usage-group으로 그려진다.
  const usageShown = await pro.win.waitForSelector('#usage-status .usage-group', { timeout: 10_000 }).then(() => true).catch(() => false);
  check('Pro: 사용량 상태바 첫 조회가 표시됨', usageShown);
  while ((await workspaceCount(pro.win)) < 5) {
    await pro.win.click('#btn-new-workspace');
    await pro.win.waitForTimeout(300);
    if (await dialogVisible(pro.win)) break;
  }
  check('Pro: 워크스페이스 5개 (한도 없음)', (await workspaceCount(pro.win)) === 5 && !(await dialogVisible(pro.win)));
  await pro.win.keyboard.press('Control+Shift+B');
  await pro.win.waitForTimeout(800);
  check('Pro: 브라우저 패널 열림', !(await dialogVisible(pro.win)) &&
    (await pro.win.evaluate(() => document.querySelectorAll('webview').length)) >= 1);
  await shot(pro.win, '07-pro.png');
  // 세션은 구조가 바뀌면 바로 저장된다. 저장이 끝날 시간을 주고 닫는다.
  await pro.win.waitForTimeout(1500);
  await pro.app.close();

  // ── Pro에서 저장한 브라우저 패널을 무료로 다시 열기 (codex-review-1 #2) ──
  const back = await launch('free', pro.userDataDir);
  const lockedCount = await back.win.locator('.browser-locked').count();
  const webviewCount = await back.win.evaluate(() => document.querySelectorAll('webview').length);
  check('무료로 복원: 브라우저 패널은 잠긴 안내로 표시', lockedCount >= 1, 'locked=' + lockedCount);
  check('무료로 복원: webview를 만들지 않음', webviewCount === 0, 'webview=' + webviewCount);
  await shot(back.win, '08-restored-browser-locked.png');
  if (lockedCount >= 1) {
    // 복원 직후 레이아웃이 한 번 더 그려지며 버튼이 교체될 수 있어(라이선스 반영 재렌더) 보일 때까지 기다린다
    await back.win.waitForTimeout(1000);
    await back.win.locator('.browser-locked .pro-chip').first().click({ timeout: 10_000 });
    await back.win.waitForTimeout(300);
    check('잠긴 브라우저의 버튼 → 안내 창', await dialogVisible(back.win), await dialogReason(back.win));
  }
  await back.app.close();

  const failed = results.filter((r) => !r.ok);
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2));
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(2);
});
