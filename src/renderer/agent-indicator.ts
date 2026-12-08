/**
 * AI 에이전트 상태 인디케이터
 * 패널 헤더와 사이드바에 에이전트 활성/완료 상태를 표시한다.
 */
import { state, electronAPI, triggerSidebarRender } from './state';
import { applyAgentBadge } from './agent-badge';
import type { AgentStatusChangePayload } from '../shared/agent-types';

/** 에이전트 상태 변경 IPC 리스너 등록 */
export function initAgentListeners(): void {
  electronAPI.on('agent:status-changed', (payload: unknown) => {
    const data = payload as AgentStatusChangePayload;
    const { panelId, status, agentName } = data;

    if (status === 'idle') {
      state.agentStatuses.delete(panelId);
    } else {
      state.agentStatuses.set(panelId, {
        panelId,
        name: agentName,
        status,
        startedAt: state.agentStatuses.get(panelId)?.startedAt ?? Date.now(),
        completedAt: data.completedAt ?? null,
      });
    }

    // 패널 헤더 배지 갱신
    updatePanelBadge(panelId);
    // 사이드바에 에이전트 상태 반영
    triggerSidebarRender();
  });
}

/** 패널 헤더의 에이전트 배지를 갱신한다 (다른 워크스페이스의 패널이면 DOM이 없어 건너뛰고, 전환 때 renderPanel이 붙인다) */
function updatePanelBadge(panelId: string): void {
  const pane = document.querySelector(`.split-pane[data-panel-id="${panelId}"]`);
  if (!pane) return;
  applyAgentBadge(pane, state.agentStatuses.get(panelId));
}

/** 워크스페이스에 활성 에이전트가 있는지 확인 */
export function getWorkspaceAgentStatus(workspaceId: string): { hasActive: boolean; hasCompleted: boolean; agentName: string | null } {
  const ws = state.workspaces.find(w => w.id === workspaceId);
  if (!ws) return { hasActive: false, hasCompleted: false, agentName: null };

  let hasActive = false;
  let hasCompleted = false;
  let agentName: string | null = null;

  for (const panel of ws.panels) {
    const info = state.agentStatuses.get(panel.id);
    if (info) {
      if (info.status === 'active') {
        hasActive = true;
        agentName = info.name;
      }
      if (info.status === 'completed') {
        hasCompleted = true;
        agentName = info.name;
      }
    }
  }

  return { hasActive, hasCompleted, agentName };
}
