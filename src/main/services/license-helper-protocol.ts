/**
 * 스토어 도우미(NexTermStore.exe) stdout 해석.
 * 계약 원본은 native/store-helper/NexTermStore.cs 상단 주석. 양쪽을 같이 고칠 것.
 *
 * 원칙: 애매한 응답은 절대 Pro로 해석하지 않는다. status는 던져서 캐시 경로로 넘기고,
 * purchase는 failed로 바꾼다.
 */
import type { StoreStatus, PurchaseOutcome } from './license-service';

const PURCHASE_OUTCOMES: readonly PurchaseOutcome[] = ['purchased', 'alreadyOwned', 'cancelled', 'failed', 'unavailable'];

/** 마지막 JSON 줄을 읽는다 — .NET이 앞에 경고를 찍는 경우 대비 */
function lastJsonLine(stdout: string): Record<string, unknown> {
  const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('{'));
  if (lines.length === 0) throw new Error('스토어 도우미 출력이 비어 있음');
  const parsed: unknown = JSON.parse(lines[lines.length - 1]);
  if (!parsed || typeof parsed !== 'object') throw new Error('스토어 도우미 출력 형식 오류');
  return parsed as Record<string, unknown>;
}

export function parseStatusOutput(stdout: string): StoreStatus {
  const obj = lastJsonLine(stdout);
  if (obj.ok !== true) {
    throw new Error(`스토어 조회 실패: ${typeof obj.error === 'string' ? obj.error : 'unknown'}`);
  }
  if (typeof obj.owned !== 'boolean' || typeof obj.addonFound !== 'boolean') {
    throw new Error('스토어 도우미 응답에 owned/addonFound가 없음');
  }
  // 패키지 밖 StoreContext는 예외 없이 "미소유"를 준다. 이걸 믿으면 구매자의 캐시까지 무료로 덮이므로 거부한다.
  if (obj.packageIdentity === false) {
    throw new Error('스토어 도우미에 패키지 ID가 없음 — 응답을 쓰지 않음');
  }
  return {
    owned: obj.owned,
    addonFound: obj.addonFound,
    price: typeof obj.price === 'string' && obj.price ? obj.price : null,
    // 진단용: 도우미 프로세스가 패키지 ID를 물려받았는지. 판단에는 쓰지 않고 로그로만 남긴다.
    packageIdentity: typeof obj.packageIdentity === 'boolean' ? obj.packageIdentity : null,
    // 가격(카탈로그) 조회 지연·오류. 소유 판단과 무관 — 로그에서 '미발견'과 '지연·오류'를 구분하려고 남긴다.
    catalogError: typeof obj.catalogError === 'string' && obj.catalogError ? obj.catalogError : null,
  };
}

export function parsePurchaseOutput(stdout: string): PurchaseOutcome {
  try {
    const obj = lastJsonLine(stdout);
    if (obj.ok !== true) return 'failed';
    const r = obj.result as PurchaseOutcome;
    return PURCHASE_OUTCOMES.includes(r) ? r : 'failed';
  } catch {
    return 'failed';
  }
}
