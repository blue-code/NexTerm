/**
 * Pro 잠금 + 업그레이드 안내 (렌더러)
 *
 * - 라이선스 판단은 main의 LicenseService가 한다. 여기는 스냅샷을 받아 쓰기만 한다.
 * - 잠긴 기능을 "사용자가 눌렀을 때만" 짧은 안내 창을 띄운다. 시작 시 팝업·주기적 알림은 없다.
 *   평소 노출은 사이드바 하단의 작은 Pro 버튼과 상태바의 잠긴 사용량 칩 정도로 둔다.
 * - 무료/Pro 경계 숫자는 shared/pro-features.ts 한 곳에만 있다.
 */
import { state, electronAPI } from './state';
import { t } from '../shared/i18n';
import {
  FREE_LIMITS,
  canCreateWorkspace,
  canAddPanel,
  canUseFeature,
  type ProFeature,
} from '../shared/pro-features';
import type { LicenseSnapshot, PurchaseOutcome } from '../shared/types';


// main 응답 전에는 무료로 본다. init에서 license:get(캐시 즉시 응답)을 먼저 기다리므로 실제로는 잠깐도 안 보인다.
// revision -1: main이 주는 어떤 스냅샷(0부터)보다 오래된 값으로 둔다.
let license: LicenseSnapshot = {
  isPro: false, source: 'none', price: null, addonAvailable: false, checkedAt: null, revision: -1, lastCheck: null,
};
const changeListeners: Array<() => void> = [];
// 앱 전체의 열린 창 수 (main이 app:window-count로 알려 줌). 무료 워크스페이스 한도를 창 전체로 계산하는 데 쓴다.
let windowCount = 1;
let dialogEl: HTMLElement | null = null;
let busy = false;

export function isPro(): boolean {
  return license.isPro;
}

export function getLicense(): LicenseSnapshot {
  return license;
}

/** 라이선스가 바뀌면(구매·복원·스토어 확인) 테마/상태바 등을 다시 적용하는 콜백 */
export function onLicenseChange(cb: () => void): void {
  changeListeners.push(cb);
}

/** 앱 시작 시 1회 — 캐시 스냅샷을 받고, 이후 변경을 구독한다 */
export async function initLicense(): Promise<void> {
  // 구독을 먼저 건다 — license:get 응답과 구독 사이에 바뀐 변경을 놓치지 않게. 순서는 revision으로 정리한다.
  electronAPI.on('license:changed', (payload: unknown) => setLicense(payload as LicenseSnapshot));
  electronAPI.on('app:window-count', (n: unknown) => { if (typeof n === 'number' && n > 0) windowCount = n; });
  // 창 개수 한도처럼 main이 판단하는 잠금은 main이 안내 창을 열어 달라고 요청한다
  electronAPI.on('license:upgrade-request', (payload: unknown) => {
    openUpgrade(((payload as { feature?: ProFeature } | null)?.feature) ?? null);
  });
  try {
    setLicense((await electronAPI.invoke('license:get')) as LicenseSnapshot, true);
  } catch {
    // main 핸들러가 없을 일은 없지만, 실패해도 무료로 계속 동작
  }
}

/** quiet=true: 초기 적용 — 리스너(화면 재적용)는 init 흐름이 직접 처리하므로 부르지 않는다 */
function setLicense(next: LicenseSnapshot, quiet = false): void {
  // 늦게 도착한 옛 응답이 새 상태를 덮지 않게
  if (typeof next?.revision !== 'number' || next.revision < license.revision) return;
  const changed = next.isPro !== license.isPro;
  license = next;
  if (quiet) return;
  if (changed) {
    changeListeners.forEach((cb) => cb());
    if (next.isPro) closeUpgrade();
  }
  renderProButton();
}

// ── 잠금 확인 (true면 진행, false면 안내 창을 띄우고 중단) ──

export function guardNewWorkspace(): boolean {
  // 워크스페이스가 0개면(마지막을 닫음, 첫 실행) 기본 워크스페이스는 항상 허용 — 빈 창이 남지 않게
  if (state.workspaces.length === 0) return true;
  if (canCreateWorkspace(state.workspaces.length, license.isPro, windowCount)) return true;
  // 창이 여러 개라 막힌 경우엔 그 이유를 보여 준다
  openUpgrade(windowCount > FREE_LIMITS.windows ? 'windows' : 'workspaces');
  return false;
}

export function guardNewPanel(currentPanelCount: number): boolean {
  if (canAddPanel(currentPanelCount, license.isPro)) return true;
  openUpgrade('panels');
  return false;
}

export function guardFeature(feature: ProFeature): boolean {
  if (canUseFeature(feature, license.isPro)) return true;
  openUpgrade(feature);
  return false;
}

// ── 사이드바 Pro 버튼 (무료일 때만) ──

export function renderProButton(): void {
  const btn = document.getElementById('btn-pro');
  if (!btn) return;
  btn.classList.toggle('hidden', license.isPro);
  btn.textContent = t('pro.sidebar_btn');
  btn.title = t('pro.sidebar_btn_title');
}

// ── 업그레이드 안내 창 ──

function reasonText(feature: ProFeature | null): string {
  switch (feature) {
    case 'workspaces': return t('pro.reason.workspaces', { n: FREE_LIMITS.workspaces });
    case 'panels': return t('pro.reason.panels', { n: FREE_LIMITS.panelsPerWorkspace });
    case 'browser': return t('pro.reason.browser');
    case 'themes': return t('pro.reason.themes');
    case 'backgroundImage': return t('pro.reason.background');
    case 'usage': return t('pro.reason.usage');
    case 'windows': return t('pro.reason.windows');
    default: return t('pro.reason.general');
  }
}

export function openUpgrade(feature: ProFeature | null = null): void {
  if (!dialogEl) dialogEl = buildDialog();
  dialogEl.querySelector('.pro-reason')!.textContent = reasonText(feature);
  const list = dialogEl.querySelector('.pro-benefits')!;
  list.innerHTML = '';
  for (const key of ['pro.benefit.unlimited', 'pro.benefit.browser', 'pro.benefit.usage', 'pro.benefit.themes']) {
    const li = document.createElement('li');
    li.textContent = t(key);
    list.appendChild(li);
  }
  dialogEl.querySelector('.pro-title')!.textContent = t('pro.title');
  dialogEl.querySelector('.pro-once')!.textContent = t('pro.once');
  dialogEl.querySelector<HTMLButtonElement>('.pro-restore')!.textContent = t('pro.restore');
  dialogEl.querySelector<HTMLButtonElement>('.pro-later')!.textContent = t('pro.later');
  updateBuyLabel();
  setStatus('');
  dialogEl.classList.remove('hidden');
  dialogEl.querySelector<HTMLButtonElement>('.pro-buy')?.focus();

  // 가격이 아직 없으면(첫 실행 오프라인 등) 뒤에서 한 번 더 묻는다
  if (!license.price) {
    void (electronAPI.invoke('license:refresh') as Promise<LicenseSnapshot>)
      .then((s) => { setLicense(s); updateBuyLabel(); })
      .catch(() => {});
  }
}

export function closeUpgrade(): void {
  dialogEl?.classList.add('hidden');
}

function updateBuyLabel(): void {
  const buy = dialogEl?.querySelector<HTMLButtonElement>('.pro-buy');
  if (!buy) return;
  buy.textContent = license.price ? t('pro.buy', { price: license.price }) : t('pro.buy_noprice');
}

function setStatus(text: string, kind: 'info' | 'ok' | 'error' = 'info'): void {
  const el = dialogEl?.querySelector<HTMLElement>('.pro-status');
  if (!el) return;
  el.textContent = text;
  el.dataset.kind = kind;
}

function setBusy(value: boolean): void {
  busy = value;
  dialogEl?.querySelectorAll<HTMLButtonElement>('.pro-buy, .pro-restore').forEach((b) => { b.disabled = value; });
}

async function onBuy(): Promise<void> {
  if (busy) return;
  if (license.source === 'developer') {
    setStatus(t('pro.status.dev'), 'error');
    return;
  }
  setBusy(true);
  setStatus(t('pro.status.purchasing'));
  try {
    const res = (await electronAPI.invoke('license:purchase')) as { result: PurchaseOutcome; snapshot: LicenseSnapshot };
    setLicense(res.snapshot);
    const messages: Record<PurchaseOutcome, [string, 'ok' | 'error' | 'info']> = {
      purchased: [t('pro.status.purchased'), 'ok'],
      alreadyOwned: [t('pro.status.restored'), 'ok'],
      cancelled: [t('pro.status.cancelled'), 'info'],
      failed: [t('pro.status.failed'), 'error'],
      unavailable: [t('pro.status.unavailable'), 'error'],
    };
    const [msg, kind] = messages[res.result] ?? messages.failed;
    setStatus(msg, kind);
  } catch {
    setStatus(t('pro.status.failed'), 'error');
  } finally {
    setBusy(false);
  }
}

async function onRestore(): Promise<void> {
  if (busy) return;
  if (license.source === 'developer') {
    setStatus(t('pro.status.dev'), 'error');
    return;
  }
  setBusy(true);
  setStatus(t('pro.status.restoring'));
  try {
    const snap = (await electronAPI.invoke('license:refresh')) as LicenseSnapshot;
    setLicense(snap);
    if (snap.isPro) setStatus(t('pro.status.restored'), 'ok');
    // 방금 조회가 성공했을 때만 "구매 내역 없음". 실패면 예전 store 응답이 남아 있어도 연결 문제로 안내한다
    else if (snap.lastCheck === 'ok') setStatus(t('pro.status.not_found'), 'info');
    else setStatus(t('pro.status.unavailable'), 'error');
  } catch {
    setStatus(t('pro.status.unavailable'), 'error');
  } finally {
    setBusy(false);
  }
}

function buildDialog(): HTMLElement {
  const root = document.createElement('div');
  root.id = 'pro-dialog';
  root.className = 'hidden';
  root.innerHTML = `
    <div class="dialog-backdrop"></div>
    <div class="dialog-container pro-container" role="dialog" aria-modal="true">
      <div class="dialog-header">
        <h2 class="pro-title"></h2>
        <button class="icon-btn pro-close" aria-label="close">✕</button>
      </div>
      <div class="dialog-body">
        <p class="pro-reason"></p>
        <ul class="pro-benefits"></ul>
        <button class="pro-buy"></button>
        <p class="pro-once"></p>
        <div class="pro-actions">
          <button class="pro-link pro-restore"></button>
          <button class="pro-link pro-later"></button>
        </div>
        <p class="pro-status" aria-live="polite"></p>
      </div>
    </div>`;
  root.querySelector('.dialog-backdrop')!.addEventListener('click', closeUpgrade);
  root.querySelector('.pro-close')!.addEventListener('click', closeUpgrade);
  root.querySelector('.pro-later')!.addEventListener('click', closeUpgrade);
  root.querySelector('.pro-buy')!.addEventListener('click', () => void onBuy());
  root.querySelector('.pro-restore')!.addEventListener('click', () => void onRestore());
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      closeUpgrade();
    }
  });
  document.body.appendChild(root);
  return root;
}
