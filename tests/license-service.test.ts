/**
 * Pro 라이선스 서비스 — 스토어 없이 가짜 게이트웨이/캐시로 규칙을 고정한다.
 *
 * 핵심 규칙:
 *  1) Pro = 애드온(nexterm_pro) 소유. 앱 본체 라이선스는 보지 않는다(앱이 완전 Free라 모든 설치자가
 *     IsActive && !IsTrial을 받기 때문 — 이 조건으로 Pro를 주면 전원이 Pro가 된다).
 *  2) 스토어 조회 실패(오프라인 등) → 마지막 캐시 상태를 쓴다.
 *  3) 구매/이미 소유 → 즉시 Pro, 캐시 기록. 이 세션에서는 스토어 캐시가 늦어도 다시 잠그지 않는다.
 *  4) 스토어 패키지가 아닌 실행(개발·GitHub 설치본) → 개발자 모드.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  LicenseService,
  type StoreGateway,
  type LicenseCacheStore,
  type CachedLicense,
  type StoreStatus,
  type PurchaseOutcome,
} from '../src/main/services/license-service';

const NOW = Date.parse('2026-11-30T09:00:00Z');

function memoryCache(initial: CachedLicense | null = null): LicenseCacheStore & { value: CachedLicense | null } {
  const c = {
    value: initial,
    read: () => c.value,
    write: (v: CachedLicense) => { c.value = v; },
  };
  return c;
}

function gateway(status: StoreStatus | Error, purchase: PurchaseOutcome | Error = 'cancelled'): StoreGateway & {
  statusCalls: number; purchaseCalls: Array<string | null>;
} {
  const g = {
    statusCalls: 0,
    purchaseCalls: [] as Array<string | null>,
    async status() {
      g.statusCalls++;
      if (status instanceof Error) throw status;
      return status;
    },
    async purchase(hwnd: string | null) {
      g.purchaseCalls.push(hwnd);
      if (purchase instanceof Error) throw purchase;
      return purchase;
    },
  };
  return g;
}

const OWNED: StoreStatus = { owned: true, addonFound: true, price: '$0.99' };
const NOT_OWNED: StoreStatus = { owned: false, addonFound: true, price: '$0.99' };

describe('시작 상태 (스토어 조회 전)', () => {
  it('캐시가 없으면 무료', () => {
    const svc = new LicenseService({ gateway: gateway(NOT_OWNED), cache: memoryCache(), now: () => NOW });
    expect(svc.get()).toMatchObject({ isPro: false, source: 'none' });
  });

  it('캐시에 Pro가 있으면 조회 전에도 Pro (오프라인 시작 대비)', () => {
    const cache = memoryCache({ isPro: true, checkedAt: NOW - 86_400_000, price: '$0.99' });
    const svc = new LicenseService({ gateway: gateway(new Error('offline')), cache, now: () => NOW });
    expect(svc.get()).toMatchObject({ isPro: true, source: 'cache', price: '$0.99' });
  });
});

describe('refresh — 스토어 조회', () => {
  it('애드온을 소유하면 Pro, 캐시에 기록', async () => {
    const cache = memoryCache();
    const svc = new LicenseService({ gateway: gateway(OWNED), cache, now: () => NOW });
    const snap = await svc.refresh();
    expect(snap).toMatchObject({ isPro: true, source: 'store', price: '$0.99', addonAvailable: true, checkedAt: NOW });
    expect(cache.value).toEqual({ isPro: true, checkedAt: NOW, price: '$0.99' });
  });

  it('애드온이 없으면 무료 — 캐시의 예전 Pro보다 스토어 응답이 우선 (환불 등)', async () => {
    const cache = memoryCache({ isPro: true, checkedAt: NOW - 1000, price: '$0.99' });
    const svc = new LicenseService({ gateway: gateway(NOT_OWNED), cache, now: () => NOW });
    const snap = await svc.refresh();
    expect(snap.isPro).toBe(false);
    expect(cache.value?.isPro).toBe(false);
  });

  it('스토어 조회가 실패하면(오프라인) 마지막 캐시 상태로 정상 동작', async () => {
    const cache = memoryCache({ isPro: true, checkedAt: NOW - 5 * 86_400_000, price: '$0.99' });
    const svc = new LicenseService({ gateway: gateway(new Error('network')), cache, now: () => NOW });
    const snap = await svc.refresh();
    expect(snap).toMatchObject({ isPro: true, source: 'cache' });
    // 실패했다고 캐시를 지우거나 덮어쓰지 않는다
    expect(cache.value?.checkedAt).toBe(NOW - 5 * 86_400_000);
  });

  it('오프라인 + 캐시 없음 → 무료', async () => {
    const svc = new LicenseService({ gateway: gateway(new Error('network')), cache: memoryCache(), now: () => NOW });
    expect((await svc.refresh()).isPro).toBe(false);
  });

  it('가격을 못 읽으면(애드온 인증 전) addonAvailable=false', async () => {
    const svc = new LicenseService({
      gateway: gateway({ owned: false, addonFound: false, price: null }),
      cache: memoryCache(),
      now: () => NOW,
    });
    expect(await svc.refresh()).toMatchObject({ isPro: false, addonAvailable: false, price: null });
  });

  it('동시에 여러 번 불러도 스토어는 한 번만 묻는다', async () => {
    const g = gateway(OWNED);
    const svc = new LicenseService({ gateway: g, cache: memoryCache(), now: () => NOW });
    await Promise.all([svc.refresh(), svc.refresh(), svc.refresh()]);
    expect(g.statusCalls).toBe(1);
  });
});

describe('앱 본체 라이선스는 Pro 판단에 쓰지 않는다', () => {
  it('게이트웨이가 앱 라이선스 정보를 함께 줘도 애드온 소유만 본다', async () => {
    // 완전 Free 앱의 신규 설치자는 앱 라이선스가 IsActive && !IsTrial이다. 이걸로 Pro를 주면 안 된다.
    const status = { ...NOT_OWNED, appLicenseActive: true, appLicenseTrial: false } as StoreStatus;
    const svc = new LicenseService({ gateway: gateway(status), cache: memoryCache(), now: () => NOW });
    expect((await svc.refresh()).isPro).toBe(false);
  });
});

describe('purchase', () => {
  it('구매 성공 → 즉시 Pro + 캐시 기록, 창 핸들을 그대로 넘긴다', async () => {
    const cache = memoryCache();
    const g = gateway(NOT_OWNED, 'purchased');
    const svc = new LicenseService({ gateway: g, cache, now: () => NOW });
    const res = await svc.purchase('123456');
    expect(res.result).toBe('purchased');
    expect(res.snapshot.isPro).toBe(true);
    expect(g.purchaseCalls).toEqual(['123456']);
    expect(cache.value?.isPro).toBe(true);
  });

  it('이미 소유(다른 PC에서 산 경우 = 복원) → Pro', async () => {
    const svc = new LicenseService({ gateway: gateway(NOT_OWNED, 'alreadyOwned'), cache: memoryCache(), now: () => NOW });
    expect((await svc.purchase(null)).snapshot.isPro).toBe(true);
  });

  it('구매 직후 스토어 캐시가 늦게 갱신돼도 이 세션에서는 다시 잠그지 않는다', async () => {
    const svc = new LicenseService({ gateway: gateway(NOT_OWNED, 'purchased'), cache: memoryCache(), now: () => NOW });
    await svc.purchase(null);
    expect((await svc.refresh()).isPro).toBe(true);
  });

  it('취소/실패/판매 전 → 상태 그대로', async () => {
    for (const outcome of ['cancelled', 'failed', 'unavailable'] as const) {
      const svc = new LicenseService({ gateway: gateway(NOT_OWNED, outcome), cache: memoryCache(), now: () => NOW });
      const res = await svc.purchase(null);
      expect(res.result).toBe(outcome);
      expect(res.snapshot.isPro).toBe(false);
    }
  });

  it('게이트웨이 예외는 failed로 바꾼다', async () => {
    const svc = new LicenseService({ gateway: gateway(NOT_OWNED, new Error('boom')), cache: memoryCache(), now: () => NOW });
    expect((await svc.purchase(null)).result).toBe('failed');
  });
});

describe('변경 알림', () => {
  it('isPro가 바뀔 때만 리스너를 부른다', async () => {
    const svc = new LicenseService({ gateway: gateway(OWNED), cache: memoryCache(), now: () => NOW });
    const cb = vi.fn();
    svc.onChange(cb);
    await svc.refresh();
    await svc.refresh();
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb.mock.calls[0][0].isPro).toBe(true);
  });
});

describe('스토어 패키지가 아닌 실행 (개발 빌드, GitHub 설치본)', () => {
  it('기본은 Pro (기존 무료 배포본 동작 유지), 스토어는 묻지 않는다', async () => {
    const svc = new LicenseService({ gateway: null, cache: memoryCache(), now: () => NOW });
    expect(svc.get()).toMatchObject({ isPro: true, source: 'developer' });
    expect((await svc.refresh()).isPro).toBe(true);
  });

  it('개발 확인용 override=free면 무료 화면을 볼 수 있다', async () => {
    const svc = new LicenseService({ gateway: null, cache: memoryCache(), now: () => NOW, developerOverride: 'free' });
    expect(svc.get().isPro).toBe(false);
    expect((await svc.purchase(null)).result).toBe('unavailable');
  });
});

// ── Codex 리뷰 1차 반영 (codex-review-1.md #3, #6, #12, #14) ──

describe('구매 직후 재시작 유예 (#3)', () => {
  const HOUR = 3_600_000;

  it('구매 확인은 캐시에 purchasedAt으로 남는다', async () => {
    const cache = memoryCache();
    const svc = new LicenseService({ gateway: gateway(NOT_OWNED, 'purchased'), cache, now: () => NOW });
    await svc.purchase(null);
    expect(cache.value).toMatchObject({ isPro: true, purchasedAt: NOW });
  });

  it('재시작 후 스토어가 아직 미소유라고 해도 24시간 안이면 Pro 유지', async () => {
    const cache = memoryCache({ isPro: true, checkedAt: NOW - HOUR, price: '$0.99', purchasedAt: NOW - HOUR });
    const svc = new LicenseService({ gateway: gateway(NOT_OWNED), cache, now: () => NOW });
    expect((await svc.refresh()).isPro).toBe(true);
    expect(cache.value?.purchasedAt).toBe(NOW - HOUR);
  });

  it('24시간이 지나면 스토어 응답(미소유)을 따른다', async () => {
    const cache = memoryCache({ isPro: true, checkedAt: NOW - 25 * HOUR, price: '$0.99', purchasedAt: NOW - 25 * HOUR });
    const svc = new LicenseService({ gateway: gateway(NOT_OWNED), cache, now: () => NOW });
    expect((await svc.refresh()).isPro).toBe(false);
    expect(cache.value?.purchasedAt).toBeUndefined();
  });

  it('스토어가 소유를 확인하면 유예 표시는 지운다', async () => {
    const cache = memoryCache({ isPro: true, checkedAt: NOW - HOUR, price: '$0.99', purchasedAt: NOW - HOUR });
    const svc = new LicenseService({ gateway: gateway(OWNED), cache, now: () => NOW });
    await svc.refresh();
    expect(cache.value?.purchasedAt).toBeUndefined();
    expect(cache.value?.isPro).toBe(true);
  });

  it('미래 시각의 purchasedAt(시계 조작·변조)은 유예로 인정하지 않는다', async () => {
    const cache = memoryCache({ isPro: true, checkedAt: NOW, price: null, purchasedAt: NOW + 10 * HOUR });
    const svc = new LicenseService({ gateway: gateway(NOT_OWNED), cache, now: () => NOW });
    expect((await svc.refresh()).isPro).toBe(false);
  });
});

describe('구매 직렬화와 리비전 (#6)', () => {
  it('동시에 두 번 구매를 눌러도 결제 도우미는 한 번만 실행된다', async () => {
    const g = gateway(NOT_OWNED, 'purchased');
    const svc = new LicenseService({ gateway: g, cache: memoryCache(), now: () => NOW });
    const [a, b] = await Promise.all([svc.purchase('1'), svc.purchase('2')]);
    expect(g.purchaseCalls).toHaveLength(1);
    expect(a.result).toBe('purchased');
    expect(b.result).toBe('purchased');
  });

  it('스냅샷이 바뀔 때마다 revision이 커진다', async () => {
    const svc = new LicenseService({ gateway: gateway(OWNED), cache: memoryCache(), now: () => NOW });
    const r0 = svc.get().revision;
    const r1 = (await svc.refresh()).revision;
    const r2 = (await svc.refresh()).revision;
    expect(r1).toBeGreaterThan(r0);
    expect(r2).toBeGreaterThan(r1);
  });
});

describe('직전 조회 결과 (#12)', () => {
  it('스토어 응답을 받은 뒤 조회가 실패하면 lastCheck=failed (복원 화면이 "구매 없음"으로 오인하지 않게)', async () => {
    let fail = false;
    const g: StoreGateway = {
      async status() { if (fail) throw new Error('offline'); return NOT_OWNED; },
      async purchase() { return 'cancelled'; },
    };
    const svc = new LicenseService({ gateway: g, cache: memoryCache(), now: () => NOW });
    expect((await svc.refresh()).lastCheck).toBe('ok');
    fail = true;
    expect((await svc.refresh()).lastCheck).toBe('failed');
  });

  it('조회 전에는 null', () => {
    const svc = new LicenseService({ gateway: gateway(NOT_OWNED), cache: memoryCache(), now: () => NOW });
    expect(svc.get().lastCheck).toBeNull();
  });
});

// ── Codex 재점검 반영 (codex-review-2.md #2) ──

describe('유예·래치가 영구 Pro 캐시로 남지 않는다 (재점검 #2)', () => {
  const HOUR = 3_600_000;

  it('시작 시 만료된 구매 유예만으로 저장된 Pro는 인정하지 않는다 (오프라인이어도)', async () => {
    const cache = memoryCache({ isPro: true, checkedAt: NOW - 30 * HOUR, price: null, purchasedAt: NOW - 30 * HOUR });
    const svc = new LicenseService({ gateway: gateway(new Error('offline')), cache, now: () => NOW });
    expect(svc.get().isPro).toBe(false);
    expect((await svc.refresh()).isPro).toBe(false);
  });

  it('시작 시 미래 시각 유예도 인정하지 않는다', () => {
    const cache = memoryCache({ isPro: true, checkedAt: NOW, price: null, purchasedAt: NOW + HOUR });
    const svc = new LicenseService({ gateway: gateway(new Error('offline')), cache, now: () => NOW });
    expect(svc.get().isPro).toBe(false);
  });

  it('유예 중 실행이 이어지다 만료되면, 조회가 실패해도 다음 refresh에서 무료로 내려간다', async () => {
    let now = NOW;
    const cache = memoryCache();
    const g = gateway(new Error('offline'), 'purchased');
    const svc = new LicenseService({ gateway: g, cache, now: () => now });
    // 다른 세션에서 산 것처럼: 캐시에 유예 기록을 직접 둔다
    cache.value = { isPro: true, checkedAt: NOW, price: null, purchasedAt: NOW };
    const svc2 = new LicenseService({ gateway: g, cache, now: () => now });
    expect(svc2.get().isPro).toBe(true);
    now = NOW + 25 * HOUR;
    expect((await svc2.refresh()).isPro).toBe(false);
    expect(cache.value?.isPro).toBe(false);
    void svc;
  });

  it('세션 래치는 화면에만 적용 — 소유 확인 뒤 미소유 응답이 오면 캐시에는 무료로 기록', async () => {
    let status: StoreStatus = OWNED;
    const g: StoreGateway = { async status() { return status; }, async purchase() { return 'purchased'; } };
    const cache = memoryCache();
    const svc = new LicenseService({ gateway: g, cache, now: () => NOW });
    await svc.purchase(null);
    await svc.refresh();               // 소유 확인 → purchasedAt 지워짐
    status = NOT_OWNED;
    const snap = await svc.refresh();  // 늦은 미소유(또는 환불)
    expect(snap.isPro).toBe(true);     // 이 세션은 래치로 유지
    expect(cache.value?.isPro).toBe(false); // 하지만 다음 오프라인 시작에서 Pro로 살아나지 않게
  });

  it('구매 직후(소유 확인 전) 캐시는 유예 표시와 함께 Pro', async () => {
    const cache = memoryCache();
    const svc = new LicenseService({ gateway: gateway(NOT_OWNED, 'purchased'), cache, now: () => NOW });
    await svc.purchase(null);
    await svc.refresh(); // 스토어 아직 미반영
    expect(cache.value).toMatchObject({ isPro: true, purchasedAt: NOW });
  });
});
