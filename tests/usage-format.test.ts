/**
 * 사용량 상태바 포맷 — 리셋까지 남은 시간이 UI 언어를 따르는지
 *
 * 1.1.1까지는 formatRemaining이 "2시간 23분"을 고정 출력해 영어·일본어·중국어 UI에도 한국어가 섞였다.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { t, setLocale } from '../src/shared/i18n';
import '../src/shared/locales/ko';
import '../src/shared/locales/en';
import '../src/shared/locales/ja';
import '../src/shared/locales/zh';
import { formatRemaining, formatPercent } from '../src/shared/usage-format';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const CASES: Array<[string, number]> = [
  ['soon', 30 * 1000],
  ['negative', -1000],
  ['minutes', 5 * MIN],
  ['hours', 2 * HOUR],
  ['hours_minutes', 2 * HOUR + 23 * MIN],
  ['days', 3 * DAY],
  ['days_hours', 3 * DAY + 4 * HOUR + 59 * MIN],
];

const EXPECTED: Record<string, Record<string, string>> = {
  ko: { soon: '곧', negative: '곧', minutes: '5분', hours: '2시간', hours_minutes: '2시간 23분', days: '3일', days_hours: '3일 4시간' },
  en: { soon: '<1m', negative: '<1m', minutes: '5m', hours: '2h', hours_minutes: '2h 23m', days: '3d', days_hours: '3d 4h' },
  ja: { soon: '1分未満', negative: '1分未満', minutes: '5分', hours: '2時間', hours_minutes: '2時間23分', days: '3日', days_hours: '3日4時間' },
  zh: { soon: '不到1分钟', negative: '不到1分钟', minutes: '5分钟', hours: '2小时', hours_minutes: '2小时23分钟', days: '3天', days_hours: '3天4小时' },
};

afterEach(() => setLocale('ko'));

describe.each(['ko', 'en', 'ja', 'zh'])('formatRemaining (%s)', (locale) => {
  it.each(CASES)('%s', (name, ms) => {
    setLocale(locale);
    expect(formatRemaining(ms)).toBe(EXPECTED[locale][name]);
  });

  it('ko 외 언어는 한국어가 섞이지 않는다', () => {
    if (locale === 'ko') return;
    setLocale(locale);
    for (const [, ms] of CASES) {
      expect(formatRemaining(ms)).not.toMatch(/[가-힣]/);
    }
  });

  it('상태바 문구에 끼워도 자연스럽다', () => {
    setLocale(locale);
    const line = t('usage.reset_suffix', { time: formatRemaining(2 * HOUR + 23 * MIN) });
    const expected: Record<string, string> = {
      ko: '2시간 23분 후 리셋',
      en: 'resets in 2h 23m',
      ja: '2時間23分後にリセット',
      zh: '2小时23分钟后重置',
    };
    expect(line).toBe(expected[locale]);
  });
});

describe('formatPercent', () => {
  it('소수점 한 자리까지, 정수는 정수로', () => {
    expect(formatPercent(42)).toBe('42%');
    expect(formatPercent(7.5)).toBe('7.5%');
    expect(formatPercent(7.46)).toBe('7.5%');
    expect(formatPercent(null)).toBe('-');
  });
});
