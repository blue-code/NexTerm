/**
 * 스토어 도우미(NexTermStore.exe) stdout 파싱 — 계약은 native/store-helper/NexTermStore.cs 상단 주석.
 */
import { describe, it, expect } from 'vitest';
import { parseStatusOutput, parsePurchaseOutput } from '../src/main/services/license-helper-protocol';

describe('parseStatusOutput', () => {
  it('정상 응답', () => {
    expect(parseStatusOutput('{"ok":true,"owned":true,"addonFound":true,"price":"₩1,400"}\r\n')).toEqual({
      owned: true, addonFound: true, price: '₩1,400', packageIdentity: null, catalogError: null,
    });
  });

  it('packageIdentity 진단 필드를 읽는다 (없으면 null)', () => {
    expect(parseStatusOutput('{"ok":true,"owned":false,"addonFound":true,"price":null,"packageIdentity":true}').packageIdentity).toBe(true);
    expect(parseStatusOutput('{"ok":true,"owned":false,"addonFound":true,"price":null}').packageIdentity).toBeNull();
  });

  it('가격 null 허용', () => {
    expect(parseStatusOutput('{"ok":true,"owned":false,"addonFound":false,"price":null}')).toEqual({
      owned: false, addonFound: false, price: null, packageIdentity: null, catalogError: null,
    });
  });

  it('앞뒤 잡음 줄은 무시하고 마지막 JSON 줄을 읽는다', () => {
    expect(parseStatusOutput('warning\n{"ok":true,"owned":false,"addonFound":true,"price":"$0.99"}\n').owned).toBe(false);
  });

  it('ok=false면 도우미가 준 에러로 던진다', () => {
    expect(() => parseStatusOutput('{"ok":false,"error":"COMException: x"}')).toThrow(/COMException/);
  });

  it('JSON이 아니면 던진다', () => {
    expect(() => parseStatusOutput('')).toThrow();
    expect(() => parseStatusOutput('garbage')).toThrow();
  });

  it('owned가 불리언이 아니면 던진다 (잘못된 응답을 Pro로 오인하지 않게)', () => {
    expect(() => parseStatusOutput('{"ok":true,"owned":"yes","addonFound":true,"price":null}')).toThrow();
  });
});

describe('parsePurchaseOutput', () => {
  it('알려진 결과값은 그대로', () => {
    for (const r of ['purchased', 'alreadyOwned', 'cancelled', 'failed', 'unavailable']) {
      expect(parsePurchaseOutput(`{"ok":true,"result":"${r}","detail":""}`)).toBe(r);
    }
  });

  it('모르는 값·ok=false·깨진 출력은 failed', () => {
    expect(parsePurchaseOutput('{"ok":true,"result":"weird","detail":""}')).toBe('failed');
    expect(parsePurchaseOutput('{"ok":false,"error":"x"}')).toBe('failed');
    expect(parsePurchaseOutput('')).toBe('failed');
  });
});

describe('패키지 ID 방어 (#4)', () => {
  it('도우미가 packageIdentity=false를 보내면 미소유로 확정하지 않고 던진다', () => {
    expect(() => parseStatusOutput('{"ok":true,"owned":false,"addonFound":false,"price":null,"packageIdentity":false}')).toThrow(/패키지/);
  });

  it('도우미의 no-package 오류도 던진다', () => {
    expect(() => parseStatusOutput('{"ok":false,"error":"no package identity"}')).toThrow(/no package identity/);
  });
});

describe('catalogError 보존 (codex-review-2 #4)', () => {
  it('가격 조회 지연·오류를 로그용으로 남긴다 — 소유 응답은 그대로 쓴다', () => {
    const s = parseStatusOutput('{"ok":true,"owned":true,"addonFound":false,"price":null,"catalogError":"catalog timeout","packageIdentity":true}');
    expect(s.owned).toBe(true);
    expect(s.catalogError).toBe('catalog timeout');
  });

  it('없으면 null', () => {
    expect(parseStatusOutput('{"ok":true,"owned":false,"addonFound":true,"price":"$0.99"}').catalogError).toBeNull();
  });
});
