/**
 * 무료 / Pro 경계 규칙
 * 숫자(3개·4개)와 무료 테마 목록이 바뀌면 이 테스트가 먼저 깨져야 한다 — 보고서·스토어 설명과 맞춰야 하므로.
 */
import { describe, it, expect } from 'vitest';
import {
  FREE_LIMITS,
  FREE_THEMES,
  canCreateWorkspace,
  canAddPanel,
  isThemeAvailable,
  effectiveTheme,
  canUseFeature,
  canOpenWindow,
} from '../src/shared/pro-features';

describe('무료 한도 값', () => {
  it('워크스페이스 3개, 워크스페이스당 패널 4개', () => {
    expect(FREE_LIMITS.workspaces).toBe(3);
    expect(FREE_LIMITS.panelsPerWorkspace).toBe(4);
  });

  it('무료 테마는 dark/light 두 개', () => {
    expect([...FREE_THEMES]).toEqual(['dark', 'light']);
  });
});

describe('canCreateWorkspace', () => {
  it('무료는 3개째까지 만들 수 있고 4개째는 막는다', () => {
    expect(canCreateWorkspace(0, false)).toBe(true);
    expect(canCreateWorkspace(2, false)).toBe(true);
    expect(canCreateWorkspace(3, false)).toBe(false);
  });

  it('세션 복원으로 한도를 넘은 상태여도 더 늘리지만 못 한다', () => {
    expect(canCreateWorkspace(5, false)).toBe(false);
  });

  it('Pro는 제한 없음', () => {
    expect(canCreateWorkspace(50, true)).toBe(true);
  });
});

describe('canAddPanel', () => {
  it('무료는 패널 4개까지 (분할 3번)', () => {
    expect(canAddPanel(1, false)).toBe(true);
    expect(canAddPanel(3, false)).toBe(true);
    expect(canAddPanel(4, false)).toBe(false);
  });

  it('Pro는 제한 없음', () => {
    expect(canAddPanel(12, true)).toBe(true);
  });
});

describe('테마', () => {
  it('무료는 dark/light만, 나머지는 Pro', () => {
    expect(isThemeAvailable('dark', false)).toBe(true);
    expect(isThemeAvailable('light', false)).toBe(true);
    expect(isThemeAvailable('nord', false)).toBe(false);
    expect(isThemeAvailable('nord', true)).toBe(true);
  });

  it('무료 사용자의 저장된 Pro 테마는 적용만 dark로 바꾼다', () => {
    expect(effectiveTheme('sakura', false)).toBe('dark');
    expect(effectiveTheme('light', false)).toBe('light');
    expect(effectiveTheme('sakura', true)).toBe('sakura');
  });
});

describe('canUseFeature', () => {
  it('브라우저·테마·배경 이미지·사용량 상태바는 Pro 전용', () => {
    for (const f of ['browser', 'themes', 'backgroundImage', 'usage'] as const) {
      expect(canUseFeature(f, false)).toBe(false);
      expect(canUseFeature(f, true)).toBe(true);
    }
  });

  it('개수 한도 기능(workspaces/panels)은 켜고 끄는 대상이 아니다', () => {
    expect(canUseFeature('workspaces', false)).toBe(true);
    expect(canUseFeature('panels', false)).toBe(true);
  });
});

describe('canOpenWindow (codex-review-1 #9: 창마다 한도가 따로 적용되는 우회 차단)', () => {
  it('무료는 창 1개 — 새 창으로 워크스페이스 한도를 다시 얻지 못한다', () => {
    expect(FREE_LIMITS.windows).toBe(1);
    expect(canOpenWindow(0, false)).toBe(true);
    expect(canOpenWindow(1, false)).toBe(false);
  });

  it('Pro는 제한 없음', () => {
    expect(canOpenWindow(3, true)).toBe(true);
  });
});
