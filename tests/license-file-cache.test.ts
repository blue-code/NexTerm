/**
 * FileLicenseCache — 원자적 기록(#14)과 손상 파일 처리
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { FileLicenseCache } from '../src/main/services/license-service';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexterm-lic-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe('FileLicenseCache', () => {
  it('쓰고 읽는다 (purchasedAt 포함)', () => {
    const c = new FileLicenseCache(path.join(dir, 'license.json'));
    c.write({ isPro: true, checkedAt: 1, price: '$0.99', purchasedAt: 1 });
    expect(c.read()).toEqual({ isPro: true, checkedAt: 1, price: '$0.99', purchasedAt: 1 });
  });

  it('임시 파일을 남기지 않는다 (임시 파일에 쓰고 rename)', () => {
    const c = new FileLicenseCache(path.join(dir, 'license.json'));
    c.write({ isPro: false, checkedAt: 2, price: null });
    expect(fs.readdirSync(dir)).toEqual(['license.json']);
  });

  it('손상된 파일은 예외 (LicenseService가 캐시 없음으로 처리)', () => {
    fs.writeFileSync(path.join(dir, 'license.json'), '{"isPro": tr');
    expect(() => new FileLicenseCache(path.join(dir, 'license.json')).read()).toThrow();
  });
});
