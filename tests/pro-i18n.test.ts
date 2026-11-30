/**
 * Pro 안내 문구가 4개 언어에 빠짐없이 있는지 — 하나라도 빠지면 키 문자열('pro.buy')이 화면에 그대로 뜬다.
 */
import { describe, it, expect } from 'vitest';
import { t, setLocale } from '../src/shared/i18n';
import '../src/shared/locales/ko';
import '../src/shared/locales/en';
import '../src/shared/locales/ja';
import '../src/shared/locales/zh';

const KEYS = [
  'pro.title', 'pro.reason.workspaces', 'pro.reason.panels', 'pro.reason.browser', 'pro.reason.themes',
  'pro.reason.background', 'pro.reason.usage', 'pro.reason.general', 'pro.benefit.unlimited',
  'pro.benefit.browser', 'pro.benefit.usage', 'pro.benefit.themes', 'pro.buy', 'pro.buy_noprice', 'pro.once',
  'pro.restore', 'pro.later', 'pro.status.purchasing', 'pro.status.purchased', 'pro.status.cancelled',
  'pro.status.failed', 'pro.status.unavailable', 'pro.status.restoring', 'pro.status.restored',
  'pro.status.not_found', 'pro.status.dev', 'pro.sidebar_btn', 'pro.sidebar_btn_title', 'pro.usage_locked',
  'pro.theme_suffix', 'cmd.pro_upgrade', 'pro.reason.windows', 'pro.browser_locked', 'pro.browser_locked_btn',
];

describe.each(['ko', 'en', 'ja', 'zh'])('Pro 문구 (%s)', (locale) => {
  it('모든 키가 번역돼 있다', () => {
    setLocale(locale);
    for (const key of KEYS) {
      expect(t(key), key).not.toBe(key);
    }
  });

  it('한도 숫자와 가격 플레이스홀더가 치환된다', () => {
    setLocale(locale);
    expect(t('pro.reason.workspaces', { n: 3 })).toContain('3');
    expect(t('pro.buy', { price: '$0.99' })).toContain('$0.99');
  });

  it('ko 외 언어는 한국어로 새지 않는다', () => {
    if (locale === 'ko') return;
    setLocale(locale);
    expect(t('pro.restore')).not.toMatch(/[가-힣]/);
  });
});
