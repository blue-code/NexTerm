/**
 * 무료 / Pro 경계 — 렌더러와 main이 같이 쓰는 순수 규칙.
 *
 * 기준: 무료만으로 "AI 에이전트 여러 개를 나란히 돌리는" 핵심 경험은 그대로 해 본다.
 * 오래 쓰는 사람이 부딪히는 규모(워크스페이스·패널 수)와 부가 도구(내장 브라우저, 사용량
 * 상태바, 꾸미기)를 Pro로 둔다. 숫자를 바꾸면 tests/pro-features.test.ts와 보고서 표를 같이 고친다.
 *
 * 이미 만들어진 레이아웃(세션 복원)은 한도를 넘어도 지우지 않는다 — 새로 늘릴 때만 막는다.
 */

export const FREE_LIMITS = {
  /** 워크스페이스(사이드바 탭) 개수 */
  workspaces: 3,
  /** 워크스페이스 하나에 열 수 있는 패널(터미널·브라우저·마크다운 합계) */
  panelsPerWorkspace: 4,
  /** 동시에 여는 창. 창마다 워크스페이스 한도가 따로 걸리므로 무료는 1개로 묶는다 (nt new-window) */
  windows: 1,
} as const;

/** 무료로 고를 수 있는 테마. 나머지 기본·확장 테마는 Pro. */
export const FREE_THEMES: readonly string[] = ['dark', 'light'];

/** Pro 기능 식별자 — 업그레이드 안내에서 "왜 막혔는지" 문구를 고르는 데 쓴다. */
export type ProFeature =
  | 'workspaces'
  | 'panels'
  | 'browser'
  | 'themes'
  | 'backgroundImage'
  | 'usage'
  | 'windows';

/** 개수 한도가 아닌, 켜고 끄는 Pro 기능 */
const TOGGLE_FEATURES: readonly ProFeature[] = ['browser', 'themes', 'backgroundImage', 'usage'];

/**
 * windowCount: 지금 열린 창 수. Pro에서 무료로 내려갔을 때 이미 열린 여러 창은 닫지 않지만,
 * 창마다 3개씩 더 만들 수 있으면 한도가 의미 없으므로 창이 무료 한도를 넘는 동안은 새로 만들지 못하게 한다.
 */
export function canCreateWorkspace(currentCount: number, isPro: boolean, windowCount = 1): boolean {
  if (isPro) return true;
  return windowCount <= FREE_LIMITS.windows && currentCount < FREE_LIMITS.workspaces;
}

export function canAddPanel(currentPanelCount: number, isPro: boolean): boolean {
  return isPro || currentPanelCount < FREE_LIMITS.panelsPerWorkspace;
}

export function isThemeAvailable(theme: string, isPro: boolean): boolean {
  return isPro || FREE_THEMES.includes(theme);
}

/**
 * 실제로 적용할 테마. 저장된 설정은 건드리지 않는다 — Pro를 사면 원래 고른 테마가 그대로 살아난다.
 */
export function effectiveTheme(theme: string, isPro: boolean): string {
  return isThemeAvailable(theme, isPro) ? theme : 'dark';
}

/** 켜고 끄는 기능(브라우저·테마·배경·사용량)의 허용 여부 */
export function canUseFeature(feature: ProFeature, isPro: boolean): boolean {
  if (isPro) return true;
  return !TOGGLE_FEATURES.includes(feature);
}

export function canOpenWindow(currentWindowCount: number, isPro: boolean): boolean {
  return isPro || currentWindowCount < FREE_LIMITS.windows;
}
