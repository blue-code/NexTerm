/**
 * 패널 머리글 에이전트 배지 — 재렌더 뒤에도 다시 붙는지
 *
 * 1.1.1까지는 배지가 agent:status-changed 이벤트 때만 붙어서, 워크스페이스 전환처럼 패널을
 * 새로 그리면 다음 상태 변화 전까지 배지가 사라졌다. vitest는 node 환경이라 필요한 만큼만
 * 흉내 낸 가짜 DOM으로 적용 결과를 본다.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { setLocale } from '../src/shared/i18n';
import '../src/shared/locales/ko';
import '../src/shared/locales/en';
import { describeAgentBadge, applyAgentBadge } from '../src/renderer/agent-badge';
import type { AgentInfo } from '../src/shared/agent-types';

// ── 최소 가짜 DOM: 단일 클래스 셀렉터(.name)만 지원 ──
class FakeClassList {
  private set = new Set<string>();
  constructor(private owner: FakeEl) {}
  add(...names: string[]) { names.forEach((n) => this.set.add(n)); this.sync(); }
  remove(...names: string[]) { names.forEach((n) => this.set.delete(n)); this.sync(); }
  toggle(name: string, force?: boolean) {
    const on = force ?? !this.set.has(name);
    if (on) this.set.add(name); else this.set.delete(name);
    this.sync();
    return on;
  }
  contains(name: string) { return this.set.has(name); }
  reset(value: string) { this.set = new Set(value.split(/\s+/).filter(Boolean)); }
  private sync() { this.owner._className = Array.from(this.set).join(' '); }
}

class FakeEl {
  children: FakeEl[] = [];
  parent: FakeEl | null = null;
  textContent = '';
  title = '';
  _className = '';
  classList = new FakeClassList(this);
  constructor(public tagName: string) {}
  get className() { return this._className; }
  set className(v: string) { this._className = v; this.classList.reset(v); }
  appendChild(child: FakeEl) { child.parent = this; this.children.push(child); return child; }
  remove() {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
  querySelector(sel: string): FakeEl | null {
    const cls = sel.replace(/^\./, '');
    for (const c of this.children) {
      if (c.classList.contains(cls)) return c;
      const found = c.querySelector(sel);
      if (found) return found;
    }
    return null;
  }
  querySelectorAll(sel: string): FakeEl[] {
    const cls = sel.replace(/^\./, '');
    const out: FakeEl[] = [];
    for (const c of this.children) {
      if (c.classList.contains(cls)) out.push(c);
      out.push(...c.querySelectorAll(sel));
    }
    return out;
  }
}

const fakeDoc = { createElement: (tag: string) => new FakeEl(tag) } as unknown as Document;

/** renderPanel이 만드는 구조: .split-pane > .panel-header > .panel-title */
function makePane(): FakeEl {
  const pane = new FakeEl('div');
  pane.className = 'split-pane focused';
  const header = new FakeEl('div');
  header.className = 'panel-header';
  const title = new FakeEl('div');
  title.className = 'panel-title';
  header.appendChild(title);
  pane.appendChild(header);
  return pane;
}

const info = (status: AgentInfo['status'], name: string | null = 'Claude Code'): AgentInfo => ({
  panelId: 'p1', name, status, startedAt: 1, completedAt: status === 'completed' ? 2 : null,
});

beforeAll(() => setLocale('en'));

describe('describeAgentBadge', () => {
  it('idle·없음이면 배지 없음', () => {
    expect(describeAgentBadge(undefined)).toBeNull();
    expect(describeAgentBadge(null)).toBeNull();
    expect(describeAgentBadge(info('idle'))).toBeNull();
  });

  it('진행 중·완료 상태의 클래스·이름·툴팁', () => {
    const active = describeAgentBadge(info('active'))!;
    expect(active.className).toBe('agent-badge agent-active');
    expect(active.text).toBe('Claude Code');
    expect(active.status).toBe('active');
    expect(active.title).toContain('Claude Code');

    const done = describeAgentBadge(info('completed', null))!;
    expect(done.className).toBe('agent-badge agent-completed');
    expect(done.text).toBe('AI');
  });
});

describe('applyAgentBadge', () => {
  it('새로 그린 패널(배지 없음)에 상태를 다시 붙인다', () => {
    const pane = makePane();
    applyAgentBadge(pane as unknown as Element, info('active'), fakeDoc);
    const badges = pane.querySelectorAll('.agent-badge');
    expect(badges).toHaveLength(1);
    expect(badges[0].textContent).toBe('Claude Code');
    expect(badges[0].parent?.classList.contains('panel-title')).toBe(true);
    expect(pane.classList.contains('agent-active')).toBe(true);
    expect(pane.classList.contains('agent-completed')).toBe(false);
  });

  it('여러 번 적용해도 배지는 하나다 (이벤트 + 재렌더가 겹쳐도)', () => {
    const pane = makePane();
    applyAgentBadge(pane as unknown as Element, info('active'), fakeDoc);
    applyAgentBadge(pane as unknown as Element, info('completed'), fakeDoc);
    const badges = pane.querySelectorAll('.agent-badge');
    expect(badges).toHaveLength(1);
    expect(badges[0].classList.contains('agent-completed')).toBe(true);
    expect(pane.classList.contains('agent-active')).toBe(false);
    expect(pane.classList.contains('agent-completed')).toBe(true);
  });

  it('idle이 되면 배지와 테두리 클래스를 지운다', () => {
    const pane = makePane();
    applyAgentBadge(pane as unknown as Element, info('completed'), fakeDoc);
    applyAgentBadge(pane as unknown as Element, undefined, fakeDoc);
    expect(pane.querySelectorAll('.agent-badge')).toHaveLength(0);
    expect(pane.classList.contains('agent-completed')).toBe(false);
    expect(pane.classList.contains('split-pane')).toBe(true);
  });

  it('머리글이 없는 패널(빈 칸)은 건드리지 않는다', () => {
    const empty = new FakeEl('div');
    empty.className = 'split-pane';
    expect(() => applyAgentBadge(empty as unknown as Element, info('active'), fakeDoc)).not.toThrow();
    expect(empty.querySelectorAll('.agent-badge')).toHaveLength(0);
  });
});
