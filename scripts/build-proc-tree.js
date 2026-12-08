/**
 * 프로세스 트리 도우미(native/proc-tree/NexTermProcTree.cs) → dist/proc-tree/NexTermProcTree.exe
 *
 * 스토어 도우미와 같은 방식으로 .NET SDK 없이 빌드한다: VS Build Tools의 Roslyn csc가 있으면 그것을,
 * 없으면 Windows 기본 .NET Framework csc(C# 5)를 쓴다. 추가 참조 어셈블리는 필요 없다(Toolhelp P/Invoke만).
 * 빌드에 실패해도 앱은 wmic·PowerShell로 내려가 동작하지만, 배포본에는 반드시 들어가야 하므로 실패로 끝낸다.
 *
 * Windows가 아니면 아무것도 하지 않는다(macOS에는 포트 스캐너의 Windows 경로가 없다).
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

if (process.platform !== 'win32') {
  console.log('[proc-tree] Windows가 아니라 건너뜀');
  process.exit(0);
}

const root = path.join(__dirname, '..');
const src = path.join(root, 'native', 'proc-tree', 'NexTermProcTree.cs');
const outDir = path.join(root, 'dist', 'proc-tree');
const out = path.join(outDir, 'NexTermProcTree.exe');

const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
const windir = process.env.WINDIR || 'C:\\Windows';

// build-store-helper.js와 같은 탐색 순서 (그 스크립트는 실행형이라 불러다 쓰지 않고 짧게 다시 둔다)
function findRoslyn() {
  const vsRoot = path.join(pf86, 'Microsoft Visual Studio');
  if (!fs.existsSync(vsRoot)) return null;
  for (const year of fs.readdirSync(vsRoot)) {
    const yearDir = path.join(vsRoot, year);
    if (!fs.statSync(yearDir).isDirectory()) continue;
    for (const edition of fs.readdirSync(yearDir)) {
      const csc = path.join(yearDir, edition, 'MSBuild', 'Current', 'Bin', 'Roslyn', 'csc.exe');
      if (fs.existsSync(csc)) return csc;
    }
  }
  return null;
}

const csc = [findRoslyn(), path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')]
  .find((p) => p && fs.existsSync(p));
if (!csc) {
  console.error('[proc-tree] csc.exe를 찾지 못함');
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });
try {
  execFileSync(csc, ['/nologo', '/target:exe', '/platform:anycpu', '/optimize+', `/out:${out}`, src], { stdio: 'inherit' });
} catch {
  console.error('[proc-tree] 컴파일 실패');
  process.exit(1);
}
console.log(`[proc-tree] ${path.relative(root, out)} (${path.basename(csc)} @ ${path.dirname(csc)})`);
