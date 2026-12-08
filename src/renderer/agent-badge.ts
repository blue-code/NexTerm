/**
 * 패널 머리글의 에이전트 배지 — 상태 이벤트와 패널 재렌더가 같이 쓴다.
 *
 * 1.1.1까지는 배지를 agent:status-changed 때만 붙여서, 워크스페이스 전환·분할·줌처럼 패널을
 * 새로 그리면 다음 상태 변화 전까지 배지가 사라졌다. state를 import하지 않아 테스트에서 바로 부를 수 있다.
 */
import { t } from '../shared/i18n';
import type { AgentInfo } from '../shared/agent-types';

export interface AgentBadgeView {
  className: string;
  text: string;
  title: string;
  status: 'active' | 'completed';
}

/** 배지에 쓸 값. idle·없음이면 null */
export function describeAgentBadge(info: AgentInfo | null | undefined): AgentBadgeView | null {
  if (!info || info.status === 'idle') return null;
  const name = info.name ?? 'AI';
  return {
    className: `agent-badge agent-${info.status}`,
    text: name,
    title: info.status === 'active'
      ? t('agent.tooltip_working', { name })
      : t('agent.tooltip_completed', { name }),
    status: info.status,
  };
}

/** pane(.split-pane)의 배지·테두리 클래스를 info에 맞춘다. 여러 번 불러도 배지는 최대 1개 */
export function applyAgentBadge(pane: Element, info: AgentInfo | null | undefined, doc: Document = document): void {
  const header = pane.querySelector('.panel-header');
  if (!header) return;

  header.querySelector('.agent-badge')?.remove();

  const view = describeAgentBadge(info);
  if (!view) {
    pane.classList.remove('agent-active', 'agent-completed');
    return;
  }

  const badge = doc.createElement('span');
  badge.className = view.className;
  badge.textContent = view.text;
  badge.title = view.title;
  header.querySelector('.panel-title')?.appendChild(badge);

  // 패널 보더 효과
  pane.classList.toggle('agent-active', view.status === 'active');
  pane.classList.toggle('agent-completed', view.status === 'completed');
}
