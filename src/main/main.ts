import { app, BrowserWindow, dialog, ipcMain, Notification, screen, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import * as path from 'path';
import * as fs from 'fs';
import { execSync } from 'child_process';

// Windows 콘솔 한글 출력을 위해 코드페이지를 UTF-8(65001)로 변경
if (process.platform === 'win32') {
  try { execSync('chcp 65001', { stdio: 'ignore' }); } catch {}
}

// Chromium의 백그라운드 네트워크 활동 차단
// 컴포넌트 자동 업데이트 / 변형 시드 / 도메인 신뢰성 측정 / 네트워크 예측 등이 비활성화된다.
// 사용자가 직접 연 브라우저 패널 트래픽에는 영향 없음.
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-domain-reliability');
app.commandLine.appendSwitch('disable-features',
  'OptimizationHints,Translate,MediaRouter,NetworkTimeServiceQuerying,InterestFeedContentSuggestions');
app.commandLine.appendSwitch('disable-sync');
// 네트워크 상태 확인 시도(captive portal probe) 차단
app.commandLine.appendSwitch('disable-features', 'NetworkPrediction');

// 프로덕션/개발 환경 경로 해결
// 개발: __dirname = <project>/dist/main/
// 프로덕션: __dirname = <app>/resources/app.asar/dist/main/
const isDev = !app.isPackaged;
const appRoot = path.join(__dirname, '../..');
import { TerminalService } from './services/terminal-service';
import { GitService } from './services/git-service';
import { PortScannerService, resolveProcTreeHelperPath } from './services/port-scanner-service';
import { SessionService } from './services/session-service';
import { AgentDetectService } from './services/agent-detect-service';
import { BrowserHistoryService } from './services/browser-history-service';
import { UsageService } from './services/usage-service';
import { AuthService } from './services/auth-service';
import { WindowManagerService } from './services/window-manager-service';
import { LicenseService, FileLicenseCache, StoreHelperGateway } from './services/license-service';
import { canOpenWindow, canUseFeature } from '../shared/pro-features';
import { IpcPipeServer } from './ipc/pipe-server';
import { initFileLogging, createLogger, setLogLevel } from './services/logger';
import {
  IPC_CHANNELS,
  WorkspaceState,
  SplitLeaf,
  AppSettings,
  UsageProviderId,
} from '../shared/types';
import { t, setLocale } from '../shared/i18n';
// 로케일 등록 (import 시 자동 실행) — Windows Toast 알림 등 메인 프로세스에서도 t()를 쓰기 위함
import '../shared/locales/ko';
import '../shared/locales/en';
import '../shared/locales/ja';
import '../shared/locales/zh';

// 싱글 인스턴스 보장
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

/**
 * 탐색기 "NexTerm으로 열기" 등으로 폴더 경로를 인자로 실행됐을 때 그 경로를 추출한다.
 * 패키지 앱: argv[0]=exe, 개발 모드(electron .): argv[0]=electron, argv[1]=앱 경로.
 * 플래그(-로 시작)는 건너뛰고, 실존하는 디렉토리인 마지막 인자를 사용한다.
 */
function extractFolderArg(argv: string[]): string | null {
  const args = app.isPackaged ? argv.slice(1) : argv.slice(2);
  for (const arg of args) {
    if (!arg || arg.startsWith('-')) continue;
    try {
      if (fs.existsSync(arg) && fs.statSync(arg).isDirectory()) return arg;
    } catch {
      // 다음 인자 확인
    }
  }
  return null;
}

// 로거 초기화
initFileLogging();
if (process.argv.includes('--dev')) {
  setLogLevel('debug');
}
const log = createLogger('main');

const windowManager = new WindowManagerService();
const terminalService = new TerminalService();
const gitService = new GitService();
// wmic 없는 Windows 11 대응: 부모 PID는 Toolhelp 도우미로 읽는다(없으면 wmic → PowerShell)
const portScanner = new PortScannerService({
  helperPath: process.platform === 'win32'
    ? resolveProcTreeHelperPath({ resourcesPath: process.resourcesPath, mainDir: __dirname })
    : null,
  log: (line) => log.info(line),
});
const sessionService = new SessionService();
const agentDetectService = new AgentDetectService();
const browserHistoryService = new BrowserHistoryService();
const usageService = new UsageService();
const authService = new AuthService();
let pipeServer: IpcPipeServer | null = null;
let sessionSaveInterval: ReturnType<typeof setInterval> | null = null;

// 기본 설정
const defaultSettings: AppSettings = {
  fontFamily: 'Cascadia Code, Consolas, monospace',
  fontSize: 14,
  scrollbackLimit: 10000,
  theme: 'dark',
  backgroundImage: '',
  sidebarWidth: 240,
  unfocusedPanelOpacity: 0.6,
  sessionRestoreEnabled: true,
  autoResumeAgents: true,
  socketControlMode: 'nextermOnly',
  defaultShell: 'powershell.exe',
  externalUrlPatterns: [],
  language: 'ko',
  usageVisibleProviders: ['claude'],
  usageRefreshIntervalSec: 300,
};

// 설정 파일 영속화 경로
const settingsPath = path.join(app.getPath('userData'), 'settings.json');

function loadSettings(): AppSettings {
  try {
    if (fs.existsSync(settingsPath)) {
      const json = fs.readFileSync(settingsPath, 'utf-8');
      return { ...defaultSettings, ...JSON.parse(json) };
    }
  } catch (err) {
    log.error('설정 로드 실패', err);
  }
  return { ...defaultSettings };
}

function saveSettings(settings: AppSettings): void {
  try {
    fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), 'utf-8');
  } catch (err) {
    log.error('설정 저장 실패', err);
  }
}

let currentSettings: AppSettings = loadSettings();
setLocale(currentSettings.language);

// ── Pro 라이선스 ──
// 스토어(MSIX) 설치본만 스토어에 묻는다. 그 밖(개발 실행, GitHub NSIS/Portable)은 개발자 모드 — 기본 Pro.
// 개발 중 무료 화면 확인: `--license=free` 플래그 또는 NEXTERM_LICENSE=free (스토어 설치본에서는 무시).
function developerLicenseOverride(): 'free' | 'pro' | null {
  const flag = process.argv.find((a) => a.startsWith('--license='))?.split('=')[1];
  const value = flag || process.env.NEXTERM_LICENSE;
  return value === 'free' || value === 'pro' ? value : null;
}

const licenseService = new LicenseService({
  gateway: process.windowsStore
    ? new StoreHelperGateway(
      path.join(process.resourcesPath, 'store-helper', 'NexTermStore.exe'),
      (line) => log.info(line),
    )
    : null,
  cache: new FileLicenseCache(path.join(app.getPath('userData'), 'license.json')),
  developerOverride: process.windowsStore ? null : developerLicenseOverride(),
});
licenseService.onChange((snapshot) => windowManager.broadcast('license:changed', snapshot));
// 무료면 배치 파일의 start로 뜬 새 콘솔을 가로채지 않는다(패널 한도 때문에 받아 줄 수 없을 수 있음).
terminalService.setChildInterceptPolicy(() => licenseService.get().isPro);

function broadcastWindowCount(): void {
  windowManager.broadcast('app:window-count', BrowserWindow.getAllWindows().length);
}

/** 결제 창 부모로 쓸 HWND (10진 문자열). 64비트 핸들 버퍼를 읽는다. */
function nativeHandleString(win: BrowserWindow | null): string | null {
  if (!win || process.platform !== 'win32') return null;
  const buf = win.getNativeWindowHandle();
  return buf.length >= 8 ? buf.readBigUInt64LE(0).toString() : String(buf.readUInt32LE(0));
}

/**
 * 에이전트 이름 → 자동 재개(resume) 명령 매핑
 * 세션 복원 직후 셸 출력이 안정화되면 이 명령을 자동 입력하여 이전 대화를 잇는다.
 * Claude Code는 인터랙티브 선택 UI를 피하기 위해 `-c`(가장 최근 대화 이어가기)를 사용.
 */
const AGENT_RESUME_COMMANDS: Record<string, string> = {
  'Claude Code': 'claude -c',
  'Codex': 'codex resume',
  'Gemini': 'gemini',
};

function createWindow(): BrowserWindow {
  // 세션에서 창 크기 복원 시도
  const session = sessionService.load();
  const bounds = session?.windowBounds ?? {
    x: undefined as number | undefined,
    y: undefined as number | undefined,
    width: 1400,
    height: 900,
  };

  const { window } = windowManager.create({
    appRoot,
    preloadPath: path.join(__dirname, 'preload.js'),
    isDev: process.argv.includes('--dev'),
    bounds,
    backgroundColor: '#1a1b26',
    iconPath: path.join(appRoot, 'assets/icon.png'),
  });

  // 무료 한도는 창 전체로 계산한다(렌더러마다 상태가 따로라서). 창이 늘고 줄 때마다 모든 창에 알린다.
  window.webContents.on('did-finish-load', broadcastWindowCount);
  window.on('closed', () => setImmediate(broadcastWindowCount));

  // 세션 자동 저장 (8초 간격) — 첫 윈도우 생성 시에만 타이머 설정
  if (!sessionSaveInterval) {
    sessionSaveInterval = setInterval(() => {
      const win = windowManager.getFocusedWindow();
      if (win && currentSettings.sessionRestoreEnabled) {
        win.webContents.send('session:request-snapshot');
      }
    }, 8000);
  }

  return window;
}

/** 렌더러가 준비된 뒤 지정 경로로 새 워크스페이스를 열도록 요청한다 */
function openPathInWindow(win: BrowserWindow, folderPath: string): void {
  const send = (): void => win.webContents.send(IPC_CHANNELS.WORKSPACE_OPEN_PATH, { path: folderPath });
  if (win.webContents.isLoadingMainFrame()) {
    win.webContents.once('did-finish-load', send);
  } else {
    send();
  }
}

// ── IPC 핸들러 등록 ──

function setupIpcHandlers(): void {
  // 타이틀바 윈도우 컨트롤
  // 타이틀바 윈도우 컨트롤 — 요청을 보낸 윈도우를 대상으로 처리
  ipcMain.on('window:minimize', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize();
  });
  ipcMain.on('window:maximize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win?.isMaximized()) win.unmaximize();
    else win?.maximize();
  });
  ipcMain.on('window:close', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close();
  });
  // 터미널 생성
  ipcMain.handle(IPC_CHANNELS.TERMINAL_CREATE, (_event, opts: { id: string; cwd?: string; shell?: string; shellCommand?: string; resumeAgent?: string | null; initialCommand?: string }) => {
    const shellPath = opts.shell || process.env.COMSPEC || 'cmd.exe';
    // cwd가 유효하지 않으면 홈 디렉토리로 폴백 (에러 코드 267 방지)
    const requestedCwd = opts.cwd || process.env.USERPROFILE || 'C:\\';
    const cwd = (requestedCwd && fs.existsSync(requestedCwd) && fs.statSync(requestedCwd).isDirectory())
      ? requestedCwd
      : (process.env.USERPROFILE || 'C:\\');
    terminalService.create(opts.id, shellPath, cwd);

    // 감지된 명령줄이 있으면 터미널에 자동 입력 (start 명령 가로채기)
    if (opts.shellCommand) {
      // 명령줄에서 실행할 부분 추출: "cmd /k ..." → /k 이후 명령
      const cmdMatch = opts.shellCommand.match(/\/[kK]\s+(.+)/);
      if (cmdMatch) {
        setTimeout(() => {
          terminalService.write(opts.id, cmdMatch[1].replace(/^"(.*)"$/, '$1') + '\r');
        }, 500);
      }
    }

    // 셸 출력이 잠잠해지면 자동 입력 명령을 한 번 전송한다. 우선순위:
    // 1) initialCommand — 새 패널 런처에서 AI를 골랐을 때의 1회성 실행 명령
    // 2) resumeAgent — 세션 복원 시 이전 AI 에이전트 재개 명령
    // shellCommand 주입과는 충돌 방지를 위해 함께 오면 shellCommand를 우선한다
    const autoTypeCommand = opts.shellCommand ? null : (
      opts.initialCommand
      || (currentSettings.autoResumeAgents && opts.resumeAgent ? AGENT_RESUME_COMMANDS[opts.resumeAgent] : null)
    );
    let resumeIdleTimer: ReturnType<typeof setTimeout> | null = null;
    let resumeDone = false;
    const RESUME_IDLE_MS = 600;       // 출력 잠잠 → 프롬프트 안정으로 간주
    const RESUME_DEADLINE_MS = 5000;  // 출력이 끝없이 흐르면 강제로 한 번 시도

    const fireResume = (): void => {
      if (resumeDone || !autoTypeCommand) return;
      resumeDone = true;
      if (resumeIdleTimer) { clearTimeout(resumeIdleTimer); resumeIdleTimer = null; }
      try {
        terminalService.write(opts.id, autoTypeCommand + '\r');
        log.info('셸 자동 입력', { panelId: opts.id, command: autoTypeCommand });
      } catch (err) {
        log.warn('자동 입력 명령 전송 실패', err);
      }
    };

    if (autoTypeCommand) {
      // 데드라인 보호: 출력이 계속 흐르더라도 일정 시간 후엔 강제 발화
      setTimeout(fireResume, RESUME_DEADLINE_MS);
    }

    // 터미널 출력 → 렌더러 전달 + AI 에이전트 감지 + resume 안정화 감지
    terminalService.onData(opts.id, (data: string) => {
      windowManager.broadcast(IPC_CHANNELS.TERMINAL_DATA, { id: opts.id, data });
      agentDetectService.feed(opts.id, data);

      // 자동 재개 대상 패널: 출력이 도착할 때마다 idle 타이머 리셋
      if (autoTypeCommand && !resumeDone) {
        if (resumeIdleTimer) clearTimeout(resumeIdleTimer);
        resumeIdleTimer = setTimeout(fireResume, RESUME_IDLE_MS);
      }
    });

    terminalService.onExit(opts.id, (exitCode: number) => {
      if (resumeIdleTimer) { clearTimeout(resumeIdleTimer); resumeIdleTimer = null; }
      resumeDone = true;
      windowManager.broadcast(IPC_CHANNELS.TERMINAL_CLOSE, { id: opts.id, exitCode });
    });

    return { success: true };
  });

  // 터미널 입력
  ipcMain.on(IPC_CHANNELS.TERMINAL_INPUT, (_event, opts: { id: string; data: string }) => {
    terminalService.write(opts.id, opts.data);
  });

  // 터미널 리사이즈
  ipcMain.on(IPC_CHANNELS.TERMINAL_RESIZE, (_event, opts: { id: string; cols: number; rows: number }) => {
    terminalService.resize(opts.id, opts.cols, opts.rows);
  });

  // 터미널 종료
  ipcMain.on(IPC_CHANNELS.TERMINAL_CLOSE, (_event, opts: { id: string }) => {
    terminalService.destroy(opts.id);
    agentDetectService.removePanel(opts.id);
  });

  // Git 상태 조회
  ipcMain.handle(IPC_CHANNELS.GIT_STATUS, async (_event, opts: { cwd: string }) => {
    return gitService.getStatus(opts.cwd);
  });

  // 터미널 PID 조회 (렌더러에서 포트 스캔용)
  ipcMain.handle('terminal:pid', (_event, opts: { id: string }) => {
    return terminalService.getPid(opts.id) || null;
  });

  // 포트 스캔 (PID 배치 조회)
  ipcMain.handle(IPC_CHANNELS.PORT_SCAN, async (_event, opts: { pids?: number[] }) => {
    if (opts.pids && opts.pids.length > 0) {
      return portScanner.scanByPids(opts.pids);
    }
    return {};
  });

  // 설정 조회/변경
  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, () => currentSettings);

  ipcMain.handle(IPC_CHANNELS.SETTINGS_SET, (_event, partial: Partial<AppSettings>) => {
    currentSettings = { ...currentSettings, ...partial };
    if (partial.language) setLocale(partial.language);
    saveSettings(currentSettings);
    windowManager.broadcast('settings:changed', currentSettings);
    return currentSettings;
  });

  // Pro 라이선스 — 조회는 메모리 스냅샷(캐시)을 즉시 주고, 스토어 확인은 refresh로 따로 한다
  ipcMain.handle('license:get', () => licenseService.get());
  ipcMain.handle('license:refresh', () => licenseService.refresh());
  ipcMain.handle('license:purchase', async (event) => {
    const res = await licenseService.purchase(nativeHandleString(BrowserWindow.fromWebContents(event.sender)));
    log.info(`Pro 구매 결과: ${res.result} → ${res.snapshot.isPro ? 'Pro' : 'Free'}`);
    return res;
  });

  // AI 도구 사용량 조회 (하단 상태바) — 렌더러가 제공자별로 개별 호출한다
  ipcMain.handle(IPC_CHANNELS.USAGE_GET, (_event, opts?: { provider?: UsageProviderId; force?: boolean }) => {
    const provider = opts?.provider ?? 'none';
    // 렌더러 잠금과 별개로 main에서도 막는다 — 무료면 토큰 파일·사용량 API에 접근하지 않는다
    if (!canUseFeature('usage', licenseService.get().isPro)) {
      return { provider, ok: false, error: 'pro-required', windows: [], updatedAt: Date.now() };
    }
    return usageService.getUsage(provider, opts?.force === true);
  });

  // 파일 선택 다이얼로그 (배경 이미지 등)
  ipcMain.handle('dialog:open-file', async (event, opts: { filters?: Array<{ name: string; extensions: string[] }> }) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return null;
    const result = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters: opts?.filters,
    });
    return result.canceled ? null : result.filePaths[0];
  });

  // 세션 저장 (창 위치/크기 + 패널별 마지막 에이전트를 메인 프로세스에서 주입)
  // 렌더러의 agentStatuses는 idle 진입 시 항목이 삭제되므로,
  // idle 후에도 lastAgentName을 기억하는 메인의 agentDetectService를 권원으로 사용한다.
  ipcMain.on(IPC_CHANNELS.SESSION_SAVE, (event, snapshot) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win) {
      snapshot.windowBounds = win.getBounds();
    }
    if (Array.isArray(snapshot?.workspaces)) {
      for (const ws of snapshot.workspaces) {
        if (!Array.isArray(ws?.panels)) continue;
        for (const panel of ws.panels) {
          if (panel?.type !== 'terminal' || !panel.id) continue;
          // 비활성 워크스페이스 패널은 이번 세션에서 마운트되지 않아 agent-detect에 등록되지 않는다.
          // 그런 패널의 기존 resumeAgent는 보존하고, 실제 추적 중인 패널만 최신 lastAgentName으로 갱신한다.
          // (종료 패턴이 매칭된 추적 중 패널은 lastAgentName이 null이 되어 resumeAgent 자동 해제)
          if (agentDetectService.hasPanel(panel.id)) {
            panel.resumeAgent = agentDetectService.getLastAgentName(panel.id);
          }
        }
      }
    }
    sessionService.save(snapshot);
  });

  // 세션 복원
  ipcMain.handle(IPC_CHANNELS.SESSION_RESTORE, () => {
    return sessionService.load();
  });

  // 외부 링크 열기
  ipcMain.on('shell:open-external', (_event, url: string) => {
    shell.openExternal(url);
  });

  // ── AI 에이전트 감지 ──

  // 에이전트 상태 변경 시 렌더러에 알림 + Toast 표시
  // 세션당 한 번만 토스트 발송 (에이전트 종료 후 재시작 시 초기화)
  const toastSentPanels = new Set<string>();

  agentDetectService.onStatusChange((panelId, status, agentName) => {
    windowManager.broadcast(IPC_CHANNELS.AGENT_STATUS_CHANGED, {
      panelId, status, agentName,
      completedAt: status === 'completed' ? Date.now() : undefined,
    });

    // 작업 완료 시 Windows Toast 알림 (세션당 1회)
    if (status === 'completed' && agentName && !toastSentPanels.has(panelId)) {
      toastSentPanels.add(panelId);
      const toast = new Notification({
        title: t('agent.tooltip_completed', { name: agentName }),
        body: t('agent.toast_body'),
        icon: path.join(appRoot, 'assets/icon.png'),
      });
      toast.on('click', () => {
        windowManager.showAndFocus();
      });
      toast.show();
    }

    // 에이전트 완전 종료 시(exit pattern) 토스트 기록 초기화
    if (status === 'idle' && !agentDetectService.getLastAgentName(panelId)) {
      toastSentPanels.delete(panelId);
    }
  });

  // 에이전트 전체 상태 조회
  ipcMain.handle(IPC_CHANNELS.AGENT_GET_STATUS, () => {
    const statuses = agentDetectService.getAllStatuses();
    // Map → 직렬화 가능한 객체로 변환
    const result: Record<string, unknown> = {};
    for (const [panelId, info] of statuses) {
      result[panelId] = info;
    }
    return result;
  });

  // ── 브라우저 히스토리 ──

  ipcMain.on(IPC_CHANNELS.BROWSER_HISTORY_ADD, (_event, opts: { url: string; title: string }) => {
    browserHistoryService.add(opts.url, opts.title);
  });

  ipcMain.handle(IPC_CHANNELS.BROWSER_HISTORY_SEARCH, (_event, opts: { query: string; limit?: number }) => {
    return browserHistoryService.search(opts.query, opts.limit);
  });

  ipcMain.handle(IPC_CHANNELS.BROWSER_HISTORY_LIST, (_event, opts?: { limit?: number }) => {
    return browserHistoryService.getRecent(opts?.limit);
  });

  // ── 커스텀 키바인딩 ──

  const keybindingsPath = path.join(app.getPath('userData'), 'keybindings.json');

  ipcMain.handle(IPC_CHANNELS.KEYBINDINGS_GET, () => {
    try {
      if (fs.existsSync(keybindingsPath)) {
        return JSON.parse(fs.readFileSync(keybindingsPath, 'utf-8'));
      }
    } catch {
      // 파싱 실패 시 빈 객체 반환
    }
    return {};
  });

  ipcMain.handle(IPC_CHANNELS.KEYBINDINGS_SET, (_event, bindings: Record<string, string>) => {
    try {
      fs.writeFileSync(keybindingsPath, JSON.stringify(bindings, null, 2), 'utf-8');
      return { success: true };
    } catch {
      return { success: false };
    }
  });

  // ── 파일 읽기/감시 (마크다운 뷰어 등) ──

  const fileWatchers = new Map<string, fs.FSWatcher>();

  ipcMain.handle(IPC_CHANNELS.FILE_READ, (_event, opts: { filePath: string }) => {
    try {
      // UTF-8 우선, 실패 시 latin1 폴백
      return fs.readFileSync(opts.filePath, 'utf-8');
    } catch {
      try {
        return fs.readFileSync(opts.filePath, 'latin1');
      } catch {
        return null;
      }
    }
  });

  ipcMain.handle(IPC_CHANNELS.FILE_WATCH, (_event, opts: { filePath: string; panelId: string }) => {
    const key = opts.panelId;
    // 기존 감시 해제
    fileWatchers.get(key)?.close();

    try {
      const watcher = fs.watch(opts.filePath, (eventType) => {
        if (eventType === 'change') {
          windowManager.broadcast(IPC_CHANNELS.FILE_CHANGED, { panelId: opts.panelId, filePath: opts.filePath });
        }
      });
      fileWatchers.set(key, watcher);
      return { success: true };
    } catch {
      return { success: false };
    }
  });

  ipcMain.handle(IPC_CHANNELS.FILE_UNWATCH, (_event, opts: { panelId: string }) => {
    const watcher = fileWatchers.get(opts.panelId);
    if (watcher) {
      watcher.close();
      fileWatchers.delete(opts.panelId);
    }
    return { success: true };
  });
}

// ── Named Pipe IPC 서버 (CLI 제어용) ──

function setupPipeServer(): void {
  pipeServer = new IpcPipeServer();
  pipeServer.setControlMode(currentSettings.socketControlMode);
  pipeServer.setAuthService(authService);

  // password 모드에서 비밀번호가 없으면 자동 생성
  if (currentSettings.socketControlMode === 'password' && !authService.hasPassword()) {
    const pw = authService.generatePassword();
    log.info('소켓 비밀번호 자동 생성:', pw);
  }

  pipeServer.onCommand((method, params) => {
    // CLI 명령을 렌더러에 전달 (포커스된 윈도우)
    windowManager.getFocusedWindow()?.webContents.send('ipc:command', { method, params });

    // 일부 명령은 메인 프로세스에서 직접 처리
    switch (method) {
      case 'focus-window':
        windowManager.showAndFocus();
        return { success: true };
      case 'new-window':
        // 무료는 창 1개. 창마다 워크스페이스 한도가 따로 걸려 새 창이 우회로가 되기 때문.
        if (!canOpenWindow(BrowserWindow.getAllWindows().length, licenseService.get().isPro)) {
          windowManager.getFocusedWindow()?.webContents.send('license:upgrade-request', { feature: 'windows' });
          // 파이프 최상위 error로 내보내 CLI가 실패로 인식하게 한다(result 안의 success:false는 성공 종료로 오인됨)
          throw new Error('pro-required: 무료 버전은 창 1개까지');
        }
        createWindow();
        return { success: true };
      case 'tree': {
        // 마지막 저장된 세션에서 트리 구조 생성
        const session = sessionService.load();
        if (!session || !session.workspaces) {
          return { tree: '(세션 데이터 없음)' };
        }
        const lines: string[] = ['NexTerm'];
        for (let i = 0; i < session.workspaces.length; i++) {
          const ws = session.workspaces[i];
          const isLast = i === session.workspaces.length - 1;
          const prefix = isLast ? '└─' : '├─';
          const active = ws.id === session.activeWorkspaceId ? ' *' : '';
          lines.push(`${prefix} ${ws.name}${active}`);
          for (let j = 0; j < ws.panels.length; j++) {
            const p = ws.panels[j];
            const pIsLast = j === ws.panels.length - 1;
            const branch = isLast ? '   ' : '│  ';
            const pPrefix = pIsLast ? '└─' : '├─';
            const icon = p.type === 'terminal' ? '▸' : p.type === 'browser' ? '◎' : '¶';
            const detail = p.type === 'terminal' ? (p.cwd || '') : (p.url || p.filePath || '');
            lines.push(`${branch}${pPrefix} ${icon} ${p.type} ${detail} (${p.id})`);
          }
        }
        return { tree: lines.join('\n') };
      }
      default:
        return null; // 렌더러 처리
    }
  });

  pipeServer.start();
}

// ── 자동 업데이트 (GitHub Releases 기반, electron-updater) ──
// 배포 파이프라인은 electron-builder로 로컬 빌드 후 `gh release create`로 수동 업로드하며,
// 이때 electron-builder가 함께 만든 latest.yml/블록맵도 반드시 같이 올려야 이 기능이 동작한다.
// 개발 실행(app.isPackaged=false)에서는 갱신 피드가 없어 스킵한다.
// MS 스토어(MSIX) 설치본은 업데이트를 스토어가 전담하고, 앱 패키지 위치도 읽기 전용이라
// 이 자체 업데이트 확인은 아무 효과 없이 실패만 반복하므로 process.windowsStore로 건너뛴다.
const UPDATE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000; // 4시간

function setupAutoUpdater(): void {
  if (!app.isPackaged || process.windowsStore) return;

  autoUpdater.logger = {
    info: (msg: unknown) => log.info(String(msg)),
    warn: (msg: unknown) => log.warn(String(msg)),
    error: (msg: unknown) => log.error(String(msg)),
    debug: (msg: unknown) => log.debug(String(msg)),
  };
  autoUpdater.on('error', (err) => log.warn('자동 업데이트 확인 실패', err));

  void autoUpdater.checkForUpdatesAndNotify();
  setInterval(() => {
    void autoUpdater.checkForUpdatesAndNotify();
  }, UPDATE_CHECK_INTERVAL_MS);
}

// ── 앱 라이프사이클 ──

app.whenReady().then(() => {
  terminalService.ensureBinScripts();
  setupAutoUpdater();

  // 자식 프로세스 감시: 배치 파일의 start 명령으로 새 콘솔 창이 생성되면
  // 해당 프로세스를 종료하고 NexTerm 새 패널로 전환
  terminalService.onChildTerminal((commandLine: string) => {
    windowManager.broadcast('terminal:child-detected', { commandLine });
  });

  const win = createWindow();
  setupIpcHandlers();
  setupPipeServer();
  // 스토어 라이선스 확인은 창 표시를 막지 않게 뒤에서 돈다. 바뀌면 license:changed로 알린다.
  const logLicense = (s: { source: string; isPro: boolean; addonAvailable: boolean; price: string | null }): void =>
    log.info(`라이선스: source=${s.source} ${s.isPro ? 'Pro' : 'Free'} addon=${s.addonAvailable} price=${s.price ?? '-'}`);
  void licenseService.refresh().then(logLicense);
  // 오래 켜 두는 터미널 앱이라, 구매 유예 만료·환불 같은 변화를 재시작 없이 반영하도록 6시간마다 다시 묻는다
  setInterval(() => { void licenseService.refresh().then(logLicense); }, 6 * 60 * 60 * 1000);

  // 탐색기 "NexTerm으로 열기"로 폴더 경로를 인자로 첫 실행된 경우
  const initialFolder = extractFolderArg(process.argv);
  if (initialFolder) {
    openPathInWindow(win, initialFolder);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('second-instance', (_event, commandLine) => {
  const win = windowManager.getFocusedWindow();
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();

    // 탐색기 "NexTerm으로 열기"로 폴더 경로를 인자로 재실행된 경우, 기존 창에 새 워크스페이스로 연다
    const folder = extractFolderArg(commandLine);
    if (folder) openPathInWindow(win, folder);
  }
});

app.on('window-all-closed', () => {
  if (sessionSaveInterval) clearInterval(sessionSaveInterval);
  terminalService.destroyAll();
  pipeServer?.stop();
  app.quit();
});

app.on('before-quit', () => {
  // 세션 저장 후 정리
  terminalService.destroyAll();
  pipeServer?.stop();
});

// ── 보안: webview 및 새 창 제어 ──

app.on('web-contents-created', (_event, contents) => {
  // webview 내부에서 Node.js 접근 차단
  contents.on('will-attach-webview' as any, (_waEvent: any, webPreferences: any, _params: any) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
  });

  // 외부 링크는 시스템 기본 브라우저로 열기 (앱 내 새 창 생성 차단)
  contents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' as const };
  });
});
