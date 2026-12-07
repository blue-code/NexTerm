// 스토어 스크린숏 촬영기 — 빌드된 NexTerm을 Playwright Electron으로 띄워 장면별 1920x1080 PNG를 남긴다.
//   npm run build && node setup-demo.js
//   node shoot.js <lang: en|ko|ja|zh> <출력 폴더> <playwright-core 경로> [장면 번호들, 예: 1,2,4]
//
// 출하 동작은 건드리지 않는다:
// - 임시 --user-data-dir에 settings.json/session.json을 미리 써 두고 세션 복원으로 레이아웃을 세운다.
// - 사용량 상태바는 실제 계정 대신 main의 'usage:get' 핸들러를 이 스크립트 안에서만 데모 값으로 바꿔 끼운다.
// - PR 번호는 PATH 앞에 둔 gh-shim.exe가 주고, 포트는 데모 개발 서버(devserver.js)가 실제로 연다.
// - --force-device-scale-factor=1.25 + 창 1536x864 = 125% 배율 화면과 같다(썸네일에서도 글씨가 읽히게).
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');

const lang = process.argv[2] || 'en';
const outDir = path.resolve(process.argv[3] || 'out');
const pwPath = process.argv[4] || 'playwright-core';
const only = (process.argv[5] || '1,2,3,4,5').split(',').map(Number);
const { _electron: electron } = require(pwPath);

const appDir = path.resolve(__dirname, '..', '..', '..', '..');
const DEMO = 'D:\\demo';
const TOOLS = path.join(DEMO, '.tools');
const SCALE = 1.25;
const W = 1536, H = 864;
fs.mkdirSync(outDir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const term = (id, ws, cmd, title) => ({
  id, type: 'terminal', title: title || 'PowerShell', cwd: path.join(DEMO, ws), shell: 'powershell.exe',
  ...(cmd ? { shellCommand: `cmd /k ${cmd}` } : {}),
});
const node = (script, ...args) => `node ${path.join(TOOLS, script)} ${args.join(' ')}`;
const leaf = (panelId) => ({ type: 'leaf', panelId });
const br = (direction, ratio, a, b) => ({ type: 'branch', direction, ratio, children: [a, b] });

function buildSession(claudeMode, codexMode) {
  const now = Date.now();
  const ws = (id, name, color, cwdName, panels, splitLayout) => ({
    id, name, color, cwd: path.join(DEMO, cwdName), panels, splitLayout,
    activePanelId: panels[0].id, listeningPorts: [], createdAt: now,
  });
  return {
    version: 1,
    windowBounds: { x: 80, y: 60, width: W, height: H },
    workspaces: [
      ws('ws-todo', 'todo-app', '#7aa2f7', 'todo-app', [
        term('p-claude', 'todo-app', node('fake-claude.js', lang, ...claudeMode.split(' ')), 'Claude Code'),
        term('p-codex', 'todo-app', node('fake-codex.js', lang, codexMode), 'Codex'),
        { id: 'p-web', type: 'browser', title: 'localhost:5173', url: 'http://localhost:5173/' },
        term('p-dev', 'todo-app', node('devserver.js', 5173, 'todo', 'todo-app'), 'npm run dev'),
      ], br('horizontal', 0.57, br('vertical', 0.6, leaf('p-claude'), leaf('p-codex')),
        br('vertical', 0.66, leaf('p-web'), leaf('p-dev')))),
      ws('ws-api', 'api-server', '#9ece6a', 'api-server', [
        term('p-api', 'api-server', node('devserver.js', 8080, 'api', 'api-server'), 'npm run dev'),
        { id: 'p-md', type: 'markdown', title: 'RELEASE.md', filePath: path.join(DEMO, 'api-server', 'docs', 'RELEASE.md') },
      ], br('horizontal', 0.45, leaf('p-api'), leaf('p-md'))),
      ws('ws-landing', 'landing-page', '#bb9af7', 'landing-page', [
        term('p-land', 'landing-page', node('devserver.js', 3000, 'landing', 'landing-page'), 'npm run dev'),
        { id: 'p-land-web', type: 'browser', title: 'localhost:3000', url: 'http://localhost:3000/' },
      ], br('horizontal', 0.36, leaf('p-land'), leaf('p-land-web'))),
      ws('ws-mobile', 'mobile-app', '#e0af68', 'mobile-app', [
        term('p-mob', 'mobile-app', node('devserver.js', 8081, 'api', 'mobile-app'), 'npm run dev'),
      ], leaf('p-mob')),
      ws('ws-infra', 'infra', '#f7768e', 'infra', [term('p-infra', 'infra')], leaf('p-infra')),
    ],
    activeWorkspaceId: 'ws-api',
    sidebarWidth: 250,
    sidebarVisible: true,
    savedAt: now,
  };
}

async function launch({ claudeMode = 'work', codexMode = 'work', settings = {} } = {}) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `nexterm-shots-${lang}-`));
  fs.writeFileSync(path.join(userDataDir, 'settings.json'), JSON.stringify({
    language: lang, fontSize: 15, theme: 'dark', sidebarWidth: 250,
    usageVisibleProviders: ['claude', 'codex'], autoResumeAgents: false, sessionRestoreEnabled: true,
    unfocusedPanelOpacity: 1,
    ...settings,
  }, null, 2));
  fs.writeFileSync(path.join(userDataDir, 'session.json'), JSON.stringify(buildSession(claudeMode, codexMode), null, 2));
  const env = { ...process.env, PATH: path.join(TOOLS, 'bin') + ';' + process.env.PATH };
  const app = await electron.launch({
    executablePath: require(path.join(appDir, 'node_modules', 'electron')),
    args: [path.join(appDir, 'dist', 'main', 'main.js'), '--license=pro', `--user-data-dir=${userDataDir}`, `--force-device-scale-factor=${SCALE}`],
    cwd: DEMO,
    env,
  });
  // 사용량: 데모 값 (실제 계정 조회 안 함)
  await app.evaluate(({ app: a, ipcMain }) => {
    a.setAppUserModelId('NexTerm.StoreShots');
    const H = 3600_000;
    const data = {
      claude: [{ label: '세션(5h)', usedPercent: 38, resetsAt: null }, { label: '주간', usedPercent: 21, resetsAt: null }],
      codex: [{ label: '세션(5h)', usedPercent: 12, resetsAt: null }, { label: '주간', usedPercent: 9, resetsAt: null }],
    };
    try { ipcMain.removeHandler('usage:get'); } catch {}
    ipcMain.handle('usage:get', (_e, opts) => {
      const provider = (opts && opts.provider) || 'none';
      return { provider, ok: !!data[provider], windows: data[provider] || [], updatedAt: Date.now() };
    });
  });
  const win = await app.firstWindow();
  await win.waitForSelector('#workspace-list .workspace-tab', { timeout: 30_000 });
  await app.evaluate(({ BrowserWindow }, [w, h]) => {
    const b = BrowserWindow.getAllWindows()[0];
    if (b.isMaximized()) b.unmaximize();
    b.setContentSize(w, h);
  }, [W, H]);
  return { app, win, userDataDir };
}

const AUMID_KEY = 'HKCU\\Software\\Classes\\AppUserModelId\\NexTerm.StoreShots';

async function capture(app, name) {
  const b64 = await app.evaluate(async ({ BrowserWindow }) =>
    (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
  fs.writeFileSync(path.join(outDir, name), Buffer.from(b64, 'base64'));
  console.log('saved', name);
}

const tab = (win, i) => win.click(`#workspace-list .workspace-tab:nth-child(${i})`);

// 비활성 워크스페이스의 터미널은 처음 열 때 만들어지므로 한 바퀴 돌아 데모 서버(포트)를 띄운다
async function warmUp(win) {
  await sleep(2500);
  for (const i of [3, 4, 5]) { await tab(win, i); await sleep(1500); }
  await tab(win, 1);
  // 포트 폴링(5초)·Git 폴링(10초)이 한 번 이상 돌 때까지
  for (let i = 0; i < 20; i++) {
    const ports = await win.evaluate(() => document.querySelectorAll('#workspace-list .tab-ports').length);
    if (ports >= 4) break;
    await sleep(1000);
  }
  await sleep(1500);
}

async function flowMain() {
  const { app, win } = await launch();
  await warmUp(win);
  if (only.includes(1)) await capture(app, '01.png');
  if (only.includes(4)) {
    await win.click('.split-pane[data-panel-id="p-claude"] .panel-btn[data-action="split-h"]');
    await sleep(800);
    await capture(app, '04.png');
    await win.keyboard.press('Escape'); await sleep(300);
  }
  // 비활성 패널은 CSS에서 opacity 0.6으로 흐려지므로, 장면에서 보여 줄 패널을 클릭해 포커스를 준다
  const focusPane = async (id) => {
    await win.click(`.split-pane[data-panel-id="${id}"] .panel-title`);
    await sleep(600);
  };
  if (only.includes(2)) { await tab(win, 2); await sleep(2000); await focusPane('p-md'); await capture(app, '02.png'); }
  if (only.includes(5)) { await tab(win, 3); await sleep(2500); await focusPane('p-land-web'); await capture(app, '05.png'); }
  if (only.includes(6)) {
    await tab(win, 1); await sleep(1000);
    await win.click('#btn-settings'); await sleep(500);
    await win.selectOption('#setting-theme', 'nord'); await sleep(800);
    await win.click('#btn-close-settings'); await sleep(2500);
    console.log('theme', await win.evaluate(() => document.documentElement.getAttribute('data-theme')));
    await capture(app, '06.png');
  }
  await app.close();
}

// 장면 3: 에이전트 완료 → 앱이 직접 띄우는 Windows 알림. 알림은 OS 화면에 뜨므로 창을 작업 영역
// 오른쪽 아래에 붙이고 그 영역을 화면 캡처한다.
async function flowToast() {
  execFileSync('reg', ['add', AUMID_KEY, '/v', 'DisplayName', '/t', 'REG_SZ', '/d', 'NexTerm', '/f'], { stdio: 'ignore' });
  execFileSync('reg', ['add', AUMID_KEY, '/v', 'IconUri', '/t', 'REG_SZ', '/d', path.join(appDir, 'assets', 'icon.png'), '/f'], { stdio: 'ignore' });
  let app;
  try {
    const finishSec = 22;
    const started = Date.now();
    const l = await launch({ claudeMode: `finish ${finishSec}`, codexMode: 'done' });
    app = l.app;
    const { win } = l;
    const r = await app.evaluate(({ BrowserWindow, screen }, [w, h]) => {
      const b = BrowserWindow.getAllWindows()[0];
      const wa = screen.getPrimaryDisplay().workArea;
      b.setBounds({ x: wa.x + wa.width - w, y: wa.y + wa.height - h, width: w, height: h });
      b.setAlwaysOnTop(true); b.show(); b.focus();
      return { bounds: b.getContentBounds(), sf: screen.getPrimaryDisplay().scaleFactor };
    }, [W, H]);
    await warmUp(win);
    // Claude 쪽 완료(입력 상자 그림 + 3초 유휴)를 사이드바 "완료" 표시로 확인
    for (let i = 0; i < 60; i++) {
      const done = await win.evaluate(() => !!document.querySelector('.workspace-tab.active .tab-agent-status-completed'));
      if (done && Date.now() - started > (finishSec + 6) * 1000) break;
      await sleep(500);
    }
    await sleep(1800); // 알림이 다 올라올 때까지
    const b = r.bounds, s = r.sf;
    execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'screen-grab.ps1'),
      '-X', Math.round(b.x * s), '-Y', Math.round(b.y * s), '-W', W * SCALE, '-H', H * SCALE, '-Out', path.join(outDir, '03.png')]);
    console.log('saved 03.png');
  } finally {
    if (app) await app.close();
    execFileSync('reg', ['delete', AUMID_KEY, '/f'], { stdio: 'ignore' });
  }
}

module.exports = { launch, sleep, lang, outDir, only, W, H, SCALE };

if (require.main === module) {
  (async () => {
    if (only.some((n) => n !== 3)) await flowMain();
    if (only.includes(3)) await flowToast();
  })().catch((e) => { console.error(e); process.exit(1); });
}
