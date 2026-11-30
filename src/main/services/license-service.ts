/**
 * LicenseService — Pro 애드온(Durable, 평생 이용권) 상태를 관리하는 도메인 서비스.
 *
 * 판단 규칙 (tests/license-service.test.ts로 고정):
 *  - Pro = 애드온 nexterm_pro 소유. 앱 본체 라이선스는 보지 않는다.
 *    앱을 완전 Free로 바꾸면 모든 설치자가 IsActive && !IsTrial 라이선스를 받기 때문에
 *    "앱 정식 구매자 = Pro" 규칙은 전원을 Pro로 만든다. 유료 시절 판매가 0건이라 보호할 대상도 없다.
 *  - 스토어 조회 실패(오프라인 등) → 마지막으로 기록한 캐시 상태.
 *  - 구매/이미 소유 → 즉시 Pro + 캐시 기록. 이 세션에서는 다시 잠그지 않는다(스토어 캐시 지연 대비).
 *  - 게이트웨이 없음(스토어 패키지가 아닌 실행) → 개발자 모드. 기본 Pro.
 *    GitHub 설치본은 원래 무료 배포라 기존 동작을 유지한다. developerOverride='free'로 무료 화면 확인.
 *
 * 스토어 접근은 StoreGateway 뒤에 숨긴다. 실제 구현(StoreHelperGateway)은 도우미 exe를 띄운다.
 */
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { parseStatusOutput, parsePurchaseOutput } from './license-helper-protocol';
import type { PurchaseOutcome, LicenseSnapshot, LicenseSource } from '../../shared/types';

export type { PurchaseOutcome, LicenseSnapshot, LicenseSource };

/** 스토어 조회 결과 — 애드온 소유 여부와 현지 통화 가격 */
export interface StoreStatus {
  owned: boolean;
  /** 스토어가 애드온을 돌려줬는지. 인증 전·판매 지역 밖이면 false */
  addonFound: boolean;
  price: string | null;
  /** 진단용(로그): 도우미가 패키지 ID 안에서 돌았는지. 모르면 null/생략 */
  packageIdentity?: boolean | null;
  /** 진단용(로그): 가격 조회 지연·오류 메시지 */
  catalogError?: string | null;
}

export interface StoreGateway {
  status(): Promise<StoreStatus>;
  /** hwnd: 결제 창의 부모 창 핸들(10진 문자열). 없으면 null */
  purchase(hwnd: string | null): Promise<PurchaseOutcome>;
}

export interface CachedLicense {
  isPro: boolean;
  checkedAt: number;
  price: string | null;
  /**
   * 이 PC에서 구매를 확인한 시각. 있으면 구매 직후 유예 중이다 — 스토어 라이선스가 늦게 갱신돼
   * 재시작 직후 "미소유"가 와도 PURCHASE_GRACE_MS 동안은 Pro를 유지한다. 스토어가 소유를 확인하거나
   * 유예가 끝나면 지운다.
   */
  purchasedAt?: number;
}

export interface LicenseCacheStore {
  read(): CachedLicense | null;
  write(value: CachedLicense): void;
}

export interface LicenseServiceOptions {
  gateway: StoreGateway | null;
  cache: LicenseCacheStore;
  now?: () => number;
  developerOverride?: 'free' | 'pro' | null;
}

/** 구매 직후 스토어 반영 지연을 덮는 유예. 길면 환불·변조에 관대해지므로 하루로 제한한다. */
export const PURCHASE_GRACE_MS = 24 * 60 * 60 * 1000;

export class LicenseService {
  private readonly gateway: StoreGateway | null;
  private readonly cache: LicenseCacheStore;
  private readonly now: () => number;
  private snapshot: LicenseSnapshot;
  /** 이 세션에서 구매/소유를 확인했으면 true — 스토어가 늦게 갱신돼도 다시 잠그지 않는다 */
  private latched = false;
  /** 구매 직후 유예 시작 시각 (캐시에서 읽거나 구매 성공 시 기록) */
  private purchasedAt: number | null = null;
  private inflight: Promise<LicenseSnapshot> | null = null;
  // 창 두 개에서 동시에 구매를 눌러도 결제 창은 하나만 뜨게 main에서 합친다
  private inflightPurchase: Promise<{ result: PurchaseOutcome; snapshot: LicenseSnapshot }> | null = null;
  private listeners: Array<(s: LicenseSnapshot) => void> = [];

  constructor(opts: LicenseServiceOptions) {
    this.gateway = opts.gateway;
    this.cache = opts.cache;
    this.now = opts.now ?? Date.now;

    const base = { addonAvailable: false, revision: 0, lastCheck: null } as const;

    if (!this.gateway) {
      this.snapshot = { ...base, isPro: opts.developerOverride !== 'free', source: 'developer', price: null, checkedAt: null };
      return;
    }

    const cached = this.safeReadCache();
    this.purchasedAt = cached?.purchasedAt ?? null;
    // 구매 유예로만 저장된 Pro는 유예가 살아 있을 때만 인정한다(만료·미래 시각이면 무료로 시작)
    let cachedPro = cached?.isPro ?? false;
    if (this.purchasedAt !== null && !this.inPurchaseGrace()) {
      this.purchasedAt = null;
      cachedPro = false;
    }
    this.snapshot = cached
      ? { ...base, isPro: cachedPro, source: 'cache', price: cached.price, checkedAt: cached.checkedAt }
      : { ...base, isPro: false, source: 'none', price: null, checkedAt: null };
  }

  get(): LicenseSnapshot {
    return { ...this.snapshot };
  }

  onChange(cb: (s: LicenseSnapshot) => void): void {
    this.listeners.push(cb);
  }

  refresh(): Promise<LicenseSnapshot> {
    if (!this.gateway) return Promise.resolve(this.get());
    if (!this.inflight) {
      this.inflight = this.doRefresh(this.gateway).finally(() => { this.inflight = null; });
    }
    return this.inflight;
  }

  purchase(hwnd: string | null): Promise<{ result: PurchaseOutcome; snapshot: LicenseSnapshot }> {
    if (!this.gateway) return Promise.resolve({ result: 'unavailable', snapshot: this.get() });
    if (!this.inflightPurchase) {
      this.inflightPurchase = this.doPurchase(this.gateway, hwnd).finally(() => { this.inflightPurchase = null; });
    }
    return this.inflightPurchase;
  }

  private async doPurchase(gateway: StoreGateway, hwnd: string | null): Promise<{ result: PurchaseOutcome; snapshot: LicenseSnapshot }> {
    let result: PurchaseOutcome;
    try {
      result = await gateway.purchase(hwnd);
    } catch {
      result = 'failed';
    }

    if (result === 'purchased' || result === 'alreadyOwned') {
      this.latched = true;
      this.purchasedAt = this.now();
      this.update({ ...this.snapshot, isPro: true, source: 'store', checkedAt: this.now() });
      this.safeWriteCache(true);
    }
    return { result, snapshot: this.get() };
  }

  /** 구매 직후 유예 중인지. 미래 시각(시계 조작·파일 변조)은 인정하지 않는다 */
  private inPurchaseGrace(): boolean {
    if (this.purchasedAt === null) return false;
    const elapsed = this.now() - this.purchasedAt;
    return elapsed >= 0 && elapsed < PURCHASE_GRACE_MS;
  }

  private async doRefresh(gateway: StoreGateway): Promise<LicenseSnapshot> {
    let status: StoreStatus;
    try {
      status = await gateway.status();
    } catch {
      // 오프라인·스토어 오류: 지금 상태(=캐시에서 읽은 값)를 유지한다. 캐시는 건드리지 않는다.
      const source = this.snapshot.source === 'none' || this.snapshot.source === 'store' ? this.snapshot.source : 'cache';
      // 단, 구매 유예가 그사이 끝났으면 오프라인이어도 유예로 얻은 Pro는 내린다(실행 중 만료 반영)
      if (this.purchasedAt !== null && !this.inPurchaseGrace()) {
        this.purchasedAt = null;
        this.update({ ...this.snapshot, isPro: this.latched, source, lastCheck: 'failed' });
        this.safeWriteCache(false);
        return this.get();
      }
      this.update({ ...this.snapshot, source, lastCheck: 'failed' });
      return this.get();
    }

    // 스토어가 소유를 확인했거나 유예가 끝났으면 유예 표시를 지운다
    const grace = !status.owned && this.inPurchaseGrace();
    if (status.owned || !grace) this.purchasedAt = null;

    // 영구 캐시에는 스토어 소유 확인 또는 살아 있는 구매 유예만 남긴다. 세션 래치는 화면에만 적용한다
    // (래치를 저장하면 다음 오프라인 시작에서 근거 없이 Pro로 살아난다).
    const persistedPro = status.owned || grace;
    // 앱 본체 라이선스 필드가 섞여 와도 owned만 본다 (파일 상단 규칙 참고)
    this.update({
      isPro: persistedPro || this.latched,
      source: 'store',
      price: status.price ?? this.snapshot.price,
      addonAvailable: status.addonFound,
      checkedAt: this.now(),
      revision: this.snapshot.revision,
      lastCheck: 'ok',
    });
    this.safeWriteCache(persistedPro);
    return this.get();
  }

  private update(next: LicenseSnapshot): void {
    const changed = next.isPro !== this.snapshot.isPro;
    this.snapshot = { ...next, revision: this.snapshot.revision + 1 };
    if (changed) {
      for (const cb of this.listeners) {
        try { cb(this.get()); } catch { /* 리스너 오류가 라이선스 갱신을 막지 않게 */ }
      }
    }
  }

  private safeReadCache(): CachedLicense | null {
    try {
      return this.cache.read();
    } catch {
      return null;
    }
  }

  /** isPro: 캐시에 남길 값 — 화면 상태(래치 포함)와 다를 수 있다 */
  private safeWriteCache(isPro: boolean): void {
    try {
      this.cache.write({
        isPro,
        checkedAt: this.snapshot.checkedAt ?? this.now(),
        price: this.snapshot.price,
        ...(this.purchasedAt !== null ? { purchasedAt: this.purchasedAt } : {}),
      });
    } catch {
      // 캐시 기록 실패는 다음 실행이 오프라인일 때만 영향이 있다. 앱 동작은 계속.
    }
  }
}

// ── 실제 구현: 파일 캐시 + 스토어 도우미 exe ──

/** %APPDATA%/nexterm/license.json */
export class FileLicenseCache implements LicenseCacheStore {
  constructor(private readonly filePath: string) {}

  read(): CachedLicense | null {
    if (!fs.existsSync(this.filePath)) return null;
    const obj = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as Partial<CachedLicense>;
    if (typeof obj.isPro !== 'boolean' || typeof obj.checkedAt !== 'number') return null;
    return {
      isPro: obj.isPro,
      checkedAt: obj.checkedAt,
      price: typeof obj.price === 'string' ? obj.price : null,
      ...(typeof obj.purchasedAt === 'number' ? { purchasedAt: obj.purchasedAt } : {}),
    };
  }

  write(value: CachedLicense): void {
    // 쓰는 도중 종료돼도 직전 파일이 남게 임시 파일에 다 쓴 뒤 바꿔 끼운다
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf-8');
    fs.renameSync(tmp, this.filePath);
  }
}

const STATUS_TIMEOUT_MS = 20_000;
// 결제 창은 사용자가 카드 입력·로그인까지 하므로 넉넉히 둔다
const PURCHASE_TIMEOUT_MS = 15 * 60_000;

/** 패키지에 같이 들어가는 NexTermStore.exe를 자식 프로세스로 실행한다 (패키지 ID 상속) */
export class StoreHelperGateway implements StoreGateway {
  /** log: 파일 로거는 추가 인자를 버리므로 완성된 문자열 한 줄을 받는다 */
  constructor(private readonly exePath: string, private readonly log: (line: string) => void = () => {}) {}

  async status(): Promise<StoreStatus> {
    try {
      const s = parseStatusOutput(await this.run(['status'], STATUS_TIMEOUT_MS));
      this.log(`스토어 조회: owned=${s.owned} addonFound=${s.addonFound} price=${s.price ?? '-'} packageIdentity=${s.packageIdentity ?? '?'} catalogError=${s.catalogError ?? '-'}`);
      return s;
    } catch (err) {
      this.log(`스토어 조회 실패(캐시 사용): ${err instanceof Error ? err.message : String(err)}`);
      throw err;
    }
  }

  async purchase(hwnd: string | null): Promise<PurchaseOutcome> {
    const args = hwnd ? ['purchase', hwnd] : ['purchase'];
    const stdout = await this.run(args, PURCHASE_TIMEOUT_MS).catch((err) => {
      this.log(`구매 도우미 실행 실패: ${err instanceof Error ? err.message : String(err)}`);
      return '';
    });
    const result = parsePurchaseOutput(stdout);
    // detail(스토어 확장 오류)을 남겨야 플라이트에서 실패 원인을 볼 수 있다
    this.log(`구매 결과: ${result} ${stdout.trim().slice(0, 300)}`);
    return result;
  }

  private run(args: string[], timeout: number): Promise<string> {
    return new Promise((resolve, reject) => {
      execFile(this.exePath, args, { timeout, windowsHide: true, encoding: 'utf8' }, (err, stdout) => {
        if (err && !stdout) reject(err);
        else resolve(stdout);
      });
    });
  }
}
