// 스토어 패키지 아이콘 회귀 방지.
// build/appx 가 빠지면 electron-builder가 Electron 기본 로고를 넣고, unplated 변형이 없으면
// 작업 표시줄 아이콘 뒤에 BackgroundColor(또는 강조색) 사각 판이 보인다. 1.1.0까지 실제로 그랬다.
import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

const root = path.join(__dirname, '..');
const appxDir = path.join(root, 'build', 'appx');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

function pngSize(file: string): [number, number] {
  const buf = fs.readFileSync(file);
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

describe('MSIX 아이콘 에셋', () => {
  it('매니페스트 기본 에셋을 직접 제공한다 (Electron 기본 로고 방지)', () => {
    for (const name of ['StoreLogo.png', 'Square44x44Logo.png', 'Square150x150Logo.png', 'Wide310x150Logo.png']) {
      expect(fs.existsSync(path.join(appxDir, name)), name).toBe(true);
    }
  });

  it('targetsize 16/24/32/48/256 마다 plated·unplated·lightunplated 가 있고 크기가 맞다', () => {
    for (const ts of [16, 24, 32, 48, 256]) {
      for (const suffix of ['', '_altform-unplated', '_altform-lightunplated']) {
        const file = path.join(appxDir, `Square44x44Logo.targetsize-${ts}${suffix}.png`);
        expect(fs.existsSync(file), file).toBe(true);
        expect(pngSize(file)).toEqual([ts, ts]);
      }
    }
  });

  it('BackgroundColor 는 transparent — unplated 가 잡히면 판이 생기지 않는다', () => {
    expect(pkg.build.appx.backgroundColor).toBe('transparent');
  });
});
