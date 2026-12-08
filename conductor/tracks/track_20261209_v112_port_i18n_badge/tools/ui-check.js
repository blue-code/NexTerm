// 1.1.2 UI 확인 — 빌드된 NexTerm을 Playwright Electron으로 띄워
//  (1) wmic 없는 이 PC에서 사이드바 포트(:5173 IPv6 localhost, :8080 IPv4)
//  (2) 영어 UI 상태바의 리셋 남은 시간
//  (3) 워크스페이스 전환 뒤 에이전트 배지
//  (4) unfocusedPanelOpacity 설정 반영
// 을 확인하고 스크린숏을 남긴다. wmic 대역 shim(D:\demo\.tools\bin)은 PATH에 넣지 않는다.
//   npm run build  (그리고 이 폴더의 vite-like 를 D:\demo\.tools\vite-like 로 복사)
//   node ui-check.js <앱 폴더> <출력 폴더> <playwright-core 경로> D:\demo\.tools\vite-like
const path = require('path');
const fs = require('fs');
const os = require('os');

const appDir = path.resolve(process.argv[2]);
const outDir = path.resolve(process.argv[3]);
const { _electron: electron } = require(process.argv[4]);
const viteDir = path.resolve(process.argv[5]);
const DEMO = 'D:\\demo';
const TOOLS = path.join(DEMO, '.tools');
const W = 1536, H = 864, SCALE = 1.25;
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok, detail }); console.log(ok ? 'PASS' : 'FAIL', name, detail ?? ''); };

const leaf = (panelId) => ({ type: 'leaf', panelId });
const br = (direction, ratio, a, b) => ({ type: 'branch', direction, ratio, children: [a, b] });

function session() {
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
        { id: 'p-claude', type: 'terminal', title: 'Claude Code', cwd: path.join(DEMO, 'todo-app'), shell: 'powershell.exe',
          shellCommand: `cmd /k node ${path.join(TOOLS, 'fake-claude.js')} en work` },
        // 사용자가 직접 치는 것처럼 PowerShell에 npm run dev 입력 → powershell → node(npm) → cmd → node(server)
        { id: 'p-dev', type: 'terminal', title: 'PowerShell', cwd: path.join(DEMO, 'todo-app'), shell: 'powershell.exe',
          initialCommand: `npm --prefix "${viteDir}" run dev` },
      ], br('horizontal', 0.55, leaf('p-claude'), leaf('p-dev'))),
      ws('ws-api', 'api-server', '#9ece6a', 'api-server', [
        { id: 'p-api', type: 'terminal', title: 'npm run dev', cwd: path.join(DEMO, 'api-server'), shell: 'powershell.exe',
          shellCommand: `cmd /k node ${path.join(TOOLS, 'devserver.js')} 8080 api api-server` },
      ], leaf('p-api')),
      ws('ws-infra', 'infra', '#f7768e', 'infra', [
        { id: 'p-infra', type: 'terminal', title: 'PowerShell', cwd: path.join(DEMO, 'infra'), shell: 'powershell.exe' },
      ], leaf('p-infra')),
    ],
    activeWorkspaceId: 'ws-todo',
    sidebarWidth: 250,
    sidebarVisible: true,
    savedAt: now,
  };
}

async function launch(settings) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexterm-112-check-'));
  fs.writeFileSync(path.join(userDataDir, 'settings.json'), JSON.stringify({
    language: 'en', fontSize: 14, theme: 'dark', sidebarWidth: 250,
    usageVisibleProviders: ['claude', 'codex'], autoResumeAgents: false, sessionRestoreEnabled: true,
    ...settings,
  }, null, 2));
  fs.writeFileSync(path.join(userDataDir, 'session.json'), JSON.stringify(session(), null, 2));
  // PATH에서 데모 shim 폴더를 확실히 뺀다
  const PATH = (process.env.PATH || '').split(';').filter((p) => !/\\demo\\\.tools/i.test(p)).join(';');
  const app = await electron.launch({
    executablePath: require(path.join(appDir, 'node_modules', 'electron')),
    args: [path.join(appDir, 'dist', 'main', 'main.js'), '--license=pro', `--user-data-dir=${userDataDir}`, `--force-device-scale-factor=${SCALE}`],
    cwd: DEMO,
    env: { ...process.env, PATH },
  });
  // 사용량: 실제 계정 대신 데모 값. resetsAt만 현재 기준으로 넣어 남은 시간 표기를 본다
  await app.evaluate(({ ipcMain }) => {
    const M = 60_000, H = 60 * M, D = 24 * H;
    const now = Date.now();
    const data = {
      claude: [
        { label: '세션(5h)', usedPercent: 38, resetsAt: now + 2 * H + 23 * M + 30_000 },
        { label: '주간', usedPercent: 21, resetsAt: now + 3 * D + 4 * H + 30 * M },
      ],
      codex: [
        { label: '세션(5h)', usedPercent: 12, resetsAt: now + 47 * M + 30_000 },
        { label: '주간', usedPercent: 9, resetsAt: now + 5 * D + 30 * M },
      ],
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

async function capture(app, name) {
  const b64 = await app.evaluate(async ({ BrowserWindow }) =>
    (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
  fs.writeFileSync(path.join(outDir, name), Buffer.from(b64, 'base64'));
  console.log('saved', path.join(outDir, name));
}

const tab = (win, i) => win.click(`#workspace-list .workspace-tab:nth-child(${i})`);
const sidebarPorts = (win) => win.evaluate(() =>
  Array.from(document.querySelectorAll('#workspace-list .workspace-tab')).map((el) => ({
    name: (el.querySelector('.tab-name, .workspace-name') || el).textContent.trim().split('\n')[0],
    ports: el.querySelector('.tab-ports')?.textContent.trim() ?? '',
  })));
const hasBadge = (win, id) => win.evaluate((pid) => {
  const b = document.querySelector(`.split-pane[data-panel-id="${pid}"] .agent-badge`);
  return b ? { text: b.textContent, cls: b.className } : null;
}, id);

async function main() {
  const wmicPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wbem', 'WMIC.exe');
  check('이 PC에 WMIC.exe 없음 (wmic 없는 Windows 11 조건)', !fs.existsSync(wmicPath), wmicPath);

  const { app, win, userDataDir } = await launch({});
  try {
    // 비활성 워크스페이스 터미널은 처음 열 때 만들어지므로 한 바퀴 돈다
    await sleep(2500);
    await tab(win, 2); await sleep(1500);
    await tab(win, 3); await sleep(1500);
    await tab(win, 1);

    // 포트: 폴링 5초 + 첫 PowerShell 조회. 최대 45초 기다린다
    let ports = [];
    for (let i = 0; i < 45; i++) {
      ports = await sidebarPorts(win);
      const todo = ports.find((p) => p.ports.includes('5173'));
      const api = ports.find((p) => p.ports.includes('8080'));
      if (todo && api) break;
      await sleep(1000);
    }
    console.log('sidebar', JSON.stringify(ports));
    check('사이드바 todo-app에 :5173 (localhost=::1, npm run dev 체인)', ports.some((p) => /todo-app/.test(p.name) && p.ports.includes('5173')), JSON.stringify(ports));
    check('사이드바 api-server에 :8080 (127.0.0.1)', ports.some((p) => /api-server/.test(p.name) && p.ports.includes('8080')), JSON.stringify(ports));
    // 어떤 트리 소스로 읽었는지 — main 로그(userData/logs)에 소스가 정해질 때 한 줄 남는다
    const logDir = path.join(userDataDir, 'logs');
    const logText = fs.existsSync(logDir)
      ? fs.readdirSync(logDir).map((f) => fs.readFileSync(path.join(logDir, f), 'utf8')).join('\n')
      : '';
    const srcLine = (logText.match(/프로세스 트리 소스: [^\r\n]+/) || [''])[0];
    check('프로세스 트리 소스 = helper (NexTermProcTree.exe)', /트리 소스: helper/.test(logText), srcLine);

    // 상태바 남은 시간 (영어)
    let usage = '';
    for (let i = 0; i < 20; i++) {
      usage = await win.evaluate(() => document.getElementById('usage-status')?.textContent ?? '');
      if (/resets in/.test(usage)) break;
      await sleep(1000);
    }
    console.log('usage', usage);
    check('영어 상태바: resets in 2h 23m', /resets in 2h 23m/.test(usage), usage);
    check('영어 상태바: 3d 4h / 47m 표기', /resets in 3d 4h/.test(usage) && /resets in 47m/.test(usage), usage);
    check('영어 상태바에 한글 없음', !/[가-힣]/.test(usage), usage);

    // 에이전트 배지: fake-claude(work)가 active로 감지될 때까지
    let badge = null;
    for (let i = 0; i < 30; i++) {
      badge = await hasBadge(win, 'p-claude');
      if (badge) break;
      await sleep(1000);
    }
    check('전환 전 Claude Code 배지', !!badge, JSON.stringify(badge));
    await win.click('.split-pane[data-panel-id="p-dev"] .panel-title'); // 개발 서버 패널에 포커스(로그 보이게)
    await sleep(600);
    await capture(app, '01-ports-usage-badge-en.png');

    // 다른 워크스페이스로 갔다가 돌아온다 — work 모드는 계속 active라 새 상태 이벤트가 오지 않는다
    await tab(win, 2); await sleep(1500);
    await capture(app, '02-switched-to-api-server.png');
    await tab(win, 1);
    await sleep(300);
    const after = await hasBadge(win, 'p-claude');
    check('워크스페이스 전환 직후(0.3초) 배지 유지', !!after, JSON.stringify(after));
    await sleep(700);
    await capture(app, '03-back-to-todo-badge-kept.png');

    // 비활성 패널 불투명도 기본값
    await win.mouse.move(40, 400);
    await sleep(500);
    const op = await win.evaluate(() => {
      const el = document.querySelector('.split-pane.unfocused');
      return el ? getComputedStyle(el).opacity : null;
    });
    check('unfocusedPanelOpacity 기본 0.6', op === '0.6', op);
  } finally {
    await app.close();
  }

  // 설정값 반영 확인 (0.35) — 포트·사용량과 무관하므로 짧게
  const second = await launch({ unfocusedPanelOpacity: 0.35 });
  try {
    await sleep(3000);
    // 실제 커서가 창 위에 있으면 :hover(0.85)가 잡히므로 사이드바로 옮긴 뒤 잰다
    await second.win.mouse.move(40, 400);
    await sleep(500);
    const op = await second.win.evaluate(() => {
      const el = document.querySelector('.split-pane.unfocused');
      return el ? getComputedStyle(el).opacity : null;
    });
    check('unfocusedPanelOpacity 0.35 반영', op === '0.35', op);
    await capture(second.app, '04-unfocused-opacity-035.png');
  } finally {
    await second.app.close();
  }

  fs.writeFileSync(path.join(outDir, 'ui-check-results.json'), JSON.stringify(results, null, 2));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} 통과`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
