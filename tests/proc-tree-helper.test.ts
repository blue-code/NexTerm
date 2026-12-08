/**
 * 프로세스 트리 도우미(NexTermProcTree.exe) 배포 경로
 *
 * 도우미가 패키지에 안 들어가거나 경로를 못 찾으면 조용히 PowerShell 대체 경로로 내려가서
 * 포트는 나오지만 조회가 비싸지고 런처형 체인을 놓친다. 그래서 설정과 경로 해석을 고정해 둔다.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { resolveProcTreeHelperPath, PROC_TREE_HELPER_EXE } from '../src/main/services/port-scanner-service';

const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

describe('패키징 설정', () => {
  it('npm run build가 도우미를 빌드한다', () => {
    expect(pkg.scripts['build:proc-tree']).toBe('node scripts/build-proc-tree.js');
    expect(pkg.scripts.build).toContain('npm run build:proc-tree');
    expect(fs.existsSync(path.join(root, 'scripts', 'build-proc-tree.js'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'native', 'proc-tree', 'NexTermProcTree.cs'))).toBe(true);
  });

  it('Windows 패키지(NSIS·Portable·AppX)의 resources/proc-tree 에 들어간다', () => {
    const extra = pkg.build.win.extraResources as Array<{ from: string; to: string }>;
    expect(extra).toContainEqual({ from: `dist/proc-tree/${PROC_TREE_HELPER_EXE}`, to: `proc-tree/${PROC_TREE_HELPER_EXE}` });
  });

  it('asar 안에는 넣지 않는다 (asar 속 exe는 실행할 수 없다)', () => {
    expect(pkg.build.files).toContain('!dist/proc-tree/**');
  });
});

describe('resolveProcTreeHelperPath', () => {
  const resourcesPath = 'C:\\Program Files\\WindowsApps\\NexTerm\\app\\resources';
  const mainDir = 'D:\\src\\NexTerm\\dist\\main';
  const packaged = path.join(resourcesPath, 'proc-tree', PROC_TREE_HELPER_EXE);
  const dev = path.join(mainDir, '..', 'proc-tree', PROC_TREE_HELPER_EXE);

  it('패키지 실행: resources/proc-tree', () => {
    expect(resolveProcTreeHelperPath({ resourcesPath, mainDir, exists: (p) => p === packaged })).toBe(packaged);
  });

  it('개발 실행: dist/proc-tree (dist/main 옆)', () => {
    expect(resolveProcTreeHelperPath({ resourcesPath, mainDir, exists: (p) => p === dev })).toBe(dev);
  });

  it('둘 다 없으면 null (wmic·PowerShell로 내려간다)', () => {
    expect(resolveProcTreeHelperPath({ resourcesPath, mainDir, exists: () => false })).toBeNull();
  });
});
