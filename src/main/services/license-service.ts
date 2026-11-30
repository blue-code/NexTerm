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

export class LicenseService {
  private readonly gateway: StoreGateway | null;
  private readonly cache: LicenseCacheStore;
  private readonly now: () => number;
  private snapshot: LicenseSnapshot;
  /** 이 세션에서 구매/소유를 확인했으면 true — 스토어가 늦게 갱신돼도 다시 잠그지 않는다 */
  private latched = false;
  private inflight: Promise<LicenseSnapshot> | null = null;
  private listeners: Array<(s: LicenseSnapshot) => void> = [];

  constructor(opts: LicenseServiceOptions) {
    this.gateway = opts.gateway;
    this.cache = opts.cache;
    this.now = opts.now ?? Date.now;

    if (!this.gateway) {
      this.snapshot = {
        isPro: opts.developerOverride !== 'free',
        source: 'developer',
        price: null,
        addonAvailable: false,
        checkedAt: null,
      };
      return;
    }

    const cached = this.safeReadCache();
    this.snapshot = cached
      ? { isPro: cached.isPro, source: 'cache', price: cached.price, addonAvailable: false, checkedAt: cached.checkedAt }
      : { isPro: false, source: 'none', price: null, addonAvailable: false, checkedAt: null };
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

  async purchase(hwnd: string | null): Promise<{ result: PurchaseOutcome; snapshot: LicenseSnapshot }> {
    if (!this.gateway) return { result: 'unavailable', snapshot: this.get() };

    let result: PurchaseOutcome;
    try {
      result = await this.gateway.purchase(hwnd);
    } catch {
      result = 'failed';
    }

    if (result === 'purchased' || result === 'alreadyOwned') {
      this.latched = true;
      this.update({ ...this.snapshot, isPro: true, source: 'store', checkedAt: this.now() });
      this.safeWriteCache();
    }
    return { result, snapshot: this.get() };
  }

  private async doRefresh(gateway: StoreGateway): Promise<LicenseSnapshot> {
    let status: StoreStatus;
    try {
      status = await gateway.status();
    } catch {
      // 오프라인·스토어 오류: 지금 상태(=캐시에서 읽은 값)를 유지한다. 캐시는 건드리지 않는다.
      if (this.snapshot.source === 'none' || this.snapshot.source === 'store') return this.get();
      this.update({ ...this.snapshot, source: 'cache' });
      return this.get();
    }

    // 앱 본체 라이선스 필드가 섞여 와도 owned만 본다 (파일 상단 규칙 참고)
    this.update({
      isPro: status.owned || this.latched,
      source: 'store',
      price: status.price ?? this.snapshot.price,
      addonAvailable: status.addonFound,
      checkedAt: this.now(),
    });
    this.safeWriteCache();
    return this.get();
  }

  private update(next: LicenseSnapshot): void {
    const changed = next.isPro !== this.snapshot.isPro;
    this.snapshot = next;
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

  private safeWriteCache(): void {
    try {
      this.cache.write({ isPro: this.snapshot.isPro, checkedAt: this.snapshot.checkedAt ?? this.now(), price: this.snapshot.price });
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
    return { isPro: obj.isPro, checkedAt: obj.checkedAt, price: typeof obj.price === 'string' ? obj.price : null };
  }

  write(value: CachedLicense): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(value, null, 2), 'utf-8');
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
      this.log(`스토어 조회: owned=${s.owned} addonFound=${s.addonFound} price=${s.price ?? '-'} packageIdentity=${s.packageIdentity ?? '?'}`);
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
