/**
 * 유틸리티 함수 단위 테스트
 */
import { describe, it, expect } from 'vitest';
import { generateId, normalizeUnfocusedOpacity } from '../src/renderer/utils';

describe('generateId', () => {
  it('고유한 ID를 생성한다', () => {
    const id1 = generateId();
    const id2 = generateId();
    expect(id1).not.toBe(id2);
  });

  it('타임스탬프-랜덤 형식을 따른다', () => {
    const id = generateId();
    expect(id).toMatch(/^\d+-[a-z0-9]+$/);
  });

  it('빈 문자열이 아니다', () => {
    const id = generateId();
    expect(id.length).toBeGreaterThan(0);
  });
});

describe('normalizeUnfocusedOpacity', () => {
  // settings.json에만 있는 값이라 손으로 고친 이상한 값도 들어올 수 있다
  it('정상 범위 값은 그대로 쓴다', () => {
    expect(normalizeUnfocusedOpacity(0.6)).toBe(0.6);
    expect(normalizeUnfocusedOpacity(1)).toBe(1);
    expect(normalizeUnfocusedOpacity(0.35)).toBe(0.35);
  });

  it('없거나 숫자가 아니면 기본값 0.6', () => {
    expect(normalizeUnfocusedOpacity(undefined)).toBe(0.6);
    expect(normalizeUnfocusedOpacity(null)).toBe(0.6);
    expect(normalizeUnfocusedOpacity('0.3')).toBe(0.6);
    expect(normalizeUnfocusedOpacity(Number.NaN)).toBe(0.6);
  });

  it('패널이 안 보일 만큼 낮거나 1을 넘으면 0.2~1로 자른다', () => {
    expect(normalizeUnfocusedOpacity(0)).toBe(0.2);
    expect(normalizeUnfocusedOpacity(-1)).toBe(0.2);
    expect(normalizeUnfocusedOpacity(1.5)).toBe(1);
  });
});
