/**
 * 스토어 도우미(native/store-helper/NexTermStore.cs) → dist/store-helper/NexTermStore.exe
 *
 * .NET SDK 없이 빌드한다: VS Build Tools의 Roslyn csc가 있으면 그것을, 없으면 Windows 기본
 * .NET Framework csc(C# 5)를 쓴다. 소스는 C# 5 문법만 쓰므로 둘 다 된다.
 * WinRT 형식은 Windows SDK의 Windows.winmd(UnionMetadata)에서 가져온다 — SDK가 없으면
 * C:\Windows\System32\WinMetadata 의 개별 winmd로 대신한다.
 *
 * Windows가 아니면 아무것도 하지 않는다(macOS 빌드는 스토어와 무관).
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

if (process.platform !== 'win32') {
  console.log('[store-helper] Windows가 아니라 건너뜀');
  process.exit(0);
}

const root = path.join(__dirname, '..');
const src = path.join(root, 'native', 'store-helper', 'NexTermStore.cs');
const outDir = path.join(root, 'dist', 'store-helper');
const out = path.join(outDir, 'NexTermStore.exe');

const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
const windir = process.env.WINDIR || 'C:\\Windows';
const fw64 = path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319');

function firstExisting(paths) {
  return paths.find((p) => p && fs.existsSync(p)) || null;
}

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

function findWinmds() {
  const union = path.join(pf86, 'Windows Kits', '10', 'UnionMetadata');
  if (fs.existsSync(union)) {
    const versions = fs.readdirSync(union).filter((v) => /^10\./.test(v)).sort().reverse();
    for (const v of versions) {
      const winmd = path.join(union, v, 'Windows.winmd');
      if (fs.existsSync(winmd)) return [winmd];
    }
  }
  // SDK가 없는 PC: OS에 깔린 분할 winmd로 대신한다.
  const sys = path.join(windir, 'System32', 'WinMetadata');
  return ['Windows.Foundation.winmd', 'Windows.Services.winmd']
    .map((f) => path.join(sys, f))
    .filter((f) => fs.existsSync(f));
}

const csc = firstExisting([findRoslyn(), path.join(fw64, 'csc.exe')]);
if (!csc) {
  console.error('[store-helper] csc.exe를 찾지 못함');
  process.exit(1);
}

const refAsm = path.join(pf86, 'Reference Assemblies', 'Microsoft', 'Framework', '.NETFramework');
const refVer = fs.existsSync(refAsm)
  ? fs.readdirSync(refAsm).filter((v) => /^v4\.\d/.test(v)).sort().reverse()[0]
  : null;
const facades = refVer ? path.join(refAsm, refVer, 'Facades') : null;

const refs = [
  ...findWinmds(),
  path.join(fw64, 'System.Runtime.WindowsRuntime.dll'),
  firstExisting([facades && path.join(facades, 'System.Runtime.dll'), path.join(fw64, 'System.Runtime.dll')]),
  firstExisting([facades && path.join(facades, 'System.Threading.Tasks.dll'), path.join(fw64, 'System.Threading.Tasks.dll')]),
  path.join(fw64, 'System.Core.dll'),
  // 결제 호출을 UI 스레드에 묶는 WinForms 메시지 루프용
  path.join(fw64, 'System.Windows.Forms.dll'),
].filter(Boolean);

fs.mkdirSync(outDir, { recursive: true });
const args = [
  '/nologo',
  '/target:exe',
  '/platform:anycpu',
  '/optimize+',
  // Roslyn은 /langversion:5 를 지원하지만 기본 csc는 모른다 — 소스가 C# 5만 쓰니 생략.
  `/out:${out}`,
  ...refs.map((r) => `/reference:${r}`),
  src,
];

try {
  execFileSync(csc, args, { stdio: 'inherit' });
} catch (err) {
  console.error('[store-helper] 컴파일 실패');
  process.exit(1);
}
console.log(`[store-helper] ${path.relative(root, out)} (${path.basename(csc)} @ ${path.dirname(csc)})`);
