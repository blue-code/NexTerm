/**
 * AI 도구 사용량 표시용 포맷 헬퍼 (순수 함수)
 * 렌더러 상태바와 테스트에서 공용으로 사용한다.
 */
import { t } from './i18n';

/**
 * 남은 시간(ms)을 현재 UI 언어로 요약 — ko '2시간 10분', en '2h 10m', ja '2時間10分', zh '2小时10分钟'.
 * 상태바 폭이 좁아 가장 큰 두 단위만 쓴다. 1분 미만/음수는 time.soon.
 */
export function formatRemaining(ms: number): string {
  if (ms < 60 * 1000) return t('time.soon');
  const totalMinutes = Math.floor(ms / (60 * 1000));
  const d = Math.floor(totalMinutes / (24 * 60));
  const h = Math.floor((totalMinutes % (24 * 60)) / 60);
  const m = totalMinutes % 60;

  if (d > 0) return h > 0 ? t('time.days_hours', { d, h }) : t('time.days', { d });
  if (h > 0) return m > 0 ? t('time.hours_minutes', { h, m }) : t('time.hours', { h });
  return t('time.minutes', { m });
}

/** 사용률(%)을 표시 문자열로 — 정수는 정수로, 소수는 한 자리까지 */
export function formatPercent(percent: number | null): string {
  if (percent === null || !Number.isFinite(percent)) return '-';
  const rounded = Math.round(percent * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}
