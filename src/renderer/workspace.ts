/**
 * 워크스페이스 + 패널 관리
 * CRUD 연산과 분할/닫기 동작을 담당한다.
 */
import { state, electronAPI, triggerSidebarRender, triggerContentRender, type RuntimeWorkspace } from './state';
import { generateId } from './utils';
import { splitNodeAt, removeNodeFrom, type SplitNode } from './layout';
import { destroyTerminal } from './terminal';
import { requestSessionSave } from './session';
import { t } from '../shared/i18n';
import { guardNewWorkspace, guardNewPanel, guardFeature } from './pro';
import type { PanelState } from '../shared/types';

// IPC 리스너 해제 함수
let removeChildDetected: (() => void) | null = null;

// ── 워크스페이스 CRUD ──

export function createWorkspace(name?: string, cwd?: string): RuntimeWorkspace | null {
  // 무료 한도(워크스페이스 3개). 마지막 워크스페이스를 닫아 0개가 된 경우는 항상 통과한다.
  if (!guardNewWorkspace()) return null;
  const id = generateId();
  const panelId = generateId();
  const workspace: RuntimeWorkspace = {
    id,
    name: name || `${t('workspace.default_name')} ${state.workspaces.length + 1}`,
    panels: [{ id: panelId, type: 'terminal', title: t('panel.terminal'), cwd: cwd || '' }],
    splitLayout: { type: 'leaf', panelId } as SplitNode,
    activePanelId: panelId,
    cwd: cwd || electronAPI.env.USERPROFILE,
    gitBranch: null,
    gitDirty: false,
    prNumber: null,
    listeningPorts: [],
    createdAt: Date.now(),
  };
  state.workspaces.push(workspace);
  state.focusedPanelId = panelId;
  selectWorkspace(id);
  triggerSidebarRender();
  requestSessionSave();
  return workspace;
}

export function selectWorkspace(id: string): void {
  state.activeWorkspaceId = id;
  triggerSidebarRender();
  triggerContentRender();
  requestSessionSave();
}

export function closeWorkspace(id: string): void {
  const ws = state.workspaces.find(w => w.id === id);
  if (!ws) return;

  for (const panel of ws.panels) {
    if (panel.type === 'terminal') {
      destroyTerminal(panel.id);
    }
  }

  state.workspaces = state.workspaces.filter(w => w.id !== id);

  if (state.activeWorkspaceId === id) {
    state.activeWorkspaceId = state.workspaces.length > 0
      ? state.workspaces[0].id
      : null;
  }

  if (state.workspaces.length === 0) {
    createWorkspace();
  } else {
    triggerSidebarRender();
    triggerContentRender();
    requestSessionSave();
  }
}

export function renameWorkspace(id: string, newName: string): void {
  const ws = state.workspaces.find(w => w.id === id);
  if (ws) {
    ws.name = newName;
    triggerSidebarRender();
    requestSessionSave();
  }
}

export function getActiveWorkspace(): RuntimeWorkspace | undefined {
  return state.workspaces.find(w => w.id === state.activeWorkspaceId);
}

/** 패널의 실질적인 작업 디렉토리 — 패널 자체 cwd가 없으면 워크스페이스 cwd로 폴백 */
export function resolvePanelCwd(panel: PanelState): string {
  return panel.cwd || getActiveWorkspace()?.cwd || '';
}

// ── 패널 분할/닫기 ──

export function splitPanel(
  direction: 'horizontal' | 'vertical',
  opts: { cwd?: string; shell?: string; initialCommand?: string } = {},
): void {
  const ws = getActiveWorkspace();
  if (!ws) return;

  const targetPanelId = state.focusedPanelId || ws.activePanelId;
  if (!targetPanelId) return;
  if (!guardNewPanel(ws.panels.length)) return;

  const targetPanel = ws.panels.find((p: PanelState) => p.id === targetPanelId);
  const newPanelId = generateId();
  const newPanel: PanelState = {
    id: newPanelId,
    type: 'terminal',
    title: t('panel.terminal'),
    cwd: opts.cwd || targetPanel?.cwd || ws.cwd,
    shell: opts.shell || undefined,
    initialCommand: opts.initialCommand || undefined,
  };
  ws.panels.push(newPanel);

  ws.splitLayout = splitNodeAt(ws.splitLayout, targetPanelId, newPanelId, direction);
  ws.activePanelId = newPanelId;
  state.focusedPanelId = newPanelId;

  triggerContentRender();
  requestSessionSave();
}

export function closePanel(panelId: string): void {
  const ws = getActiveWorkspace();
  if (!ws) return;

  if (ws.panels.length <= 1) {
    closeWorkspace(ws.id);
    return;
  }

  const closingPanel = ws.panels.find((p: PanelState) => p.id === panelId);
  if (closingPanel?.type === 'terminal') {
    destroyTerminal(panelId);
  } else if (closingPanel?.type === 'browser' && closingPanel.url) {
    // 닫은 브라우저 탭을 스택에 저장 (최대 20개)
    state.closedBrowserTabs.push({
      url: closingPanel.url,
      title: closingPanel.title,
      browserProfile: closingPanel.browserProfile,
      closedAt: Date.now(),
    });
    if (state.closedBrowserTabs.length > 20) {
      state.closedBrowserTabs.shift();
    }
  }

  ws.panels = ws.panels.filter((p: PanelState) => p.id !== panelId);
  ws.splitLayout = removeNodeFrom(ws.splitLayout, panelId);

  if (ws.activePanelId === panelId || state.focusedPanelId === panelId) {
    ws.activePanelId = ws.panels[0]?.id || null;
    state.focusedPanelId = ws.activePanelId;
  }

  triggerContentRender();
  requestSessionSave();
}

// ── 브라우저 패널 ──

/** 열었으면 true. 잠금·작업 공간 없음으로 못 열면 false */
export function openBrowserPanel(url?: string): boolean {
  const ws = getActiveWorkspace();
  if (!ws) return false;
  // 내장 브라우저는 Pro. 기능 잠금을 먼저 봐야 안내 문구가 "패널 수"가 아니라 "브라우저"로 나온다.
  if (!guardFeature('browser') || !guardNewPanel(ws.panels.length)) return false;

  const panelId = generateId();
  const panel: PanelState = {
    id: panelId,
    type: 'browser',
    title: t('panel.browser'),
    url: url || 'https://www.google.com',
  };
  ws.panels.push(panel);

  const targetPanelId = state.focusedPanelId || ws.activePanelId;
  if (targetPanelId) {
    ws.splitLayout = splitNodeAt(ws.splitLayout, targetPanelId, panelId, 'horizontal');
  }

  state.focusedPanelId = panelId;
  ws.activePanelId = panelId;
  triggerContentRender();
  requestSessionSave();
  return true;
}

/** 포커스된 패널 줌/최대화 토글 */
export function togglePanelZoom(): void {
  if (state.zoomedPanelId) {
    // 줌 해제
    state.zoomedPanelId = null;
  } else if (state.focusedPanelId) {
    state.zoomedPanelId = state.focusedPanelId;
  }
  triggerContentRender();
}

/** 마크다운 뷰어 패널 열기 */
export function openMarkdownPanel(filePath: string): void {
  const ws = getActiveWorkspace();
  if (!ws) return;
  if (!guardNewPanel(ws.panels.length)) return;

  const panelId = generateId();
  const fileName = filePath.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'Markdown';
  const panel: PanelState = {
    id: panelId,
    type: 'markdown',
    title: fileName,
    filePath,
  };
  ws.panels.push(panel);

  const targetPanelId = state.focusedPanelId || ws.activePanelId;
  if (targetPanelId) {
    ws.splitLayout = splitNodeAt(ws.splitLayout, targetPanelId, panelId, 'horizontal');
  }

  state.focusedPanelId = panelId;
  ws.activePanelId = panelId;
  triggerContentRender();
  requestSessionSave();
}

/** 닫은 브라우저 탭 복원 (Ctrl+Shift+T) */
export function restoreClosedBrowserTab(): void {
  // 먼저 꺼내지 않는다: 무료 잠금으로 못 열면 기록을 남겨 둬야 구매 후 다시 복원할 수 있다
  const tab = state.closedBrowserTabs[state.closedBrowserTabs.length - 1];
  if (!tab) return;
  if (openBrowserPanel(tab.url)) state.closedBrowserTabs.pop();
}

// ── 네비게이션 ──

export function cycleWorkspace(direction: number): void {
  if (state.workspaces.length <= 1) return;
  const idx = state.workspaces.findIndex(w => w.id === state.activeWorkspaceId);
  const next = (idx + direction + state.workspaces.length) % state.workspaces.length;
  selectWorkspace(state.workspaces[next].id);
}

export function focusAdjacentPanel(direction: number): void {
  const ws = getActiveWorkspace();
  if (!ws || ws.panels.length <= 1) return;

  const idx = ws.panels.findIndex((p: PanelState) => p.id === state.focusedPanelId);
  const next = (idx + direction + ws.panels.length) % ws.panels.length;
  state.focusedPanelId = ws.panels[next].id;
  ws.activePanelId = ws.panels[next].id;

  document.querySelectorAll('.split-pane').forEach((p: Element) => {
    const el = p as HTMLElement;
    el.classList.toggle('focused', el.dataset.panelId === state.focusedPanelId);
    el.classList.toggle('unfocused', el.dataset.panelId !== state.focusedPanelId);
  });

  const instance = state.terminalInstances.get(state.focusedPanelId!);
  if (instance) instance.terminal.focus();
}

// ── 자식 프로세스 감지 IPC ──

export function initChildDetectListener(): void {
  removeChildDetected = electronAPI.on('terminal:child-detected', (payload: unknown) => {
    const { commandLine } = payload as { commandLine: string };
    const ws = getActiveWorkspace();
    if (!ws) return;
    // 패널 한도를 일부러 적용하지 않는다: main이 원래 콘솔 창을 이미 종료한 뒤라, 여기서 막으면
    // 사용자가 띄운 프로세스가 그냥 사라진다. 사용자가 직접 늘리는 경로(분할·브라우저·마크다운)만 잠근다.

    const newPanelId = generateId();
    const activePanel = ws.panels.find(
      (p: PanelState) => p.id === (state.focusedPanelId || ws.activePanelId),
    );
    const newPanel: PanelState = {
      id: newPanelId,
      type: 'terminal',
      title: t('panel.terminal'),
      cwd: activePanel?.cwd || ws.cwd,
      shellCommand: commandLine,
    };
    ws.panels.push(newPanel);

    const targetPanelId = state.focusedPanelId || ws.activePanelId;
    if (targetPanelId) {
      ws.splitLayout = splitNodeAt(ws.splitLayout, targetPanelId, newPanelId, 'horizontal');
    }
    ws.activePanelId = newPanelId;
    state.focusedPanelId = newPanelId;
    triggerContentRender();
    requestSessionSave();
  });
}

export function cleanupChildDetectListener(): void {
  removeChildDetected?.();
  removeChildDetected = null;
}

// ── 탐색기 "NexTerm으로 열기" IPC ──

/** 탐색기 우클릭 메뉴 등 외부에서 폴더 경로로 실행/재실행됐을 때 새 워크스페이스로 연다 */
export function initOpenPathListener(): void {
  electronAPI.on('workspace:open-path', (payload: unknown) => {
    const { path: folderPath } = payload as { path: string };
    if (!folderPath) return;
    const name = folderPath.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || folderPath;
    createWorkspace(name, folderPath);
  });
}
