// 스토어 스크린숏용 데모 저장소를 만든다 (실제 계정·경로 노출 방지).
//   node setup-demo.js [루트=D:\demo]
// - 저장소마다 브랜치·변경 여부·가짜 PR 번호(.git/demo-pr, gh-shim이 읽음)를 다르게 둔다.
// - 커밋 작성자는 가짜(Demo Dev). 원격은 만들지 않는다.
// - 데모 스크립트와 gh-shim.exe는 <루트>\.tools 에 복사·빌드한다.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = process.argv[2] || 'D:\\demo';
const tools = path.join(root, '.tools');

const repos = [
  { name: 'todo-app', branch: 'feat/dark-mode', dirty: true, pr: '42\nAdd dark mode toggle' },
  { name: 'api-server', branch: 'fix/auth-timeout', dirty: false, pr: '87\nFix token refresh timeout' },
  { name: 'landing-page', branch: 'main', dirty: true, pr: null },
  { name: 'mobile-app', branch: 'release/2.4', dirty: false, pr: '103\nRelease 2.4' },
  { name: 'infra', branch: 'main', dirty: false, pr: null },
];

const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe' });
const write = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };

fs.rmSync(root, { recursive: true, force: true });
for (const r of repos) {
  const dir = path.join(root, r.name);
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Demo Dev');
  git(dir, 'config', 'user.email', 'dev@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
  write(path.join(dir, 'README.md'), `# ${r.name}\n\nExample project used in NexTerm screenshots.\n`);
  write(path.join(dir, 'package.json'), JSON.stringify({ name: r.name, version: '0.4.0', private: true }, null, 2) + '\n');
  write(path.join(dir, 'src', 'index.ts'), "export const hello = () => 'hello';\n");
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'Initial commit');
  if (r.branch !== 'main') git(dir, 'checkout', '-q', '-b', r.branch);
  if (r.dirty) fs.appendFileSync(path.join(dir, 'src', 'index.ts'), "export const theme = 'dark';\n");
  if (r.pr) fs.writeFileSync(path.join(dir, '.git', 'demo-pr'), r.pr + '\n');
}

// 마크다운 패널에 띄울 문서
write(path.join(root, 'api-server', 'docs', 'RELEASE.md'), `# api-server 1.8.2

## Fixed
- Token refresh no longer times out after **30s** of inactivity
- \`/auth/refresh\` returns \`401\` instead of \`500\` for revoked tokens

## Checklist
- [x] Unit tests for refresh flow
- [x] Load test: 2,000 req/s, p95 < 40 ms
- [ ] Update client SDK docs
- [ ] Tag release

| Endpoint | p95 before | p95 after |
|---|---|---|
| \`POST /auth/refresh\` | 1,240 ms | 38 ms |
| \`GET /todos\` | 52 ms | 31 ms |
`);
git(path.join(root, 'api-server'), 'add', '-A');
git(path.join(root, 'api-server'), 'commit', '-q', '-m', 'Release notes');

// 도구 복사 + gh-shim 빌드
fs.mkdirSync(path.join(tools, 'bin'), { recursive: true });
for (const f of ['fake-claude.js', 'fake-codex.js', 'devserver.js', 'strings.js']) {
  fs.copyFileSync(path.join(__dirname, f), path.join(tools, f));
}
const csc = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
execFileSync(csc, ['/nologo', '/out:' + path.join(tools, 'bin', 'gh.exe'), path.join(__dirname, 'gh-shim.cs')], { stdio: 'inherit' });
// 최신 Windows 11에는 wmic가 없어 포트 감지가 비므로 촬영 PC 한정 대역을 둔다 (wmic-shim.cs 주석 참고)
execFileSync(csc, ['/nologo', '/r:System.Management.dll', '/out:' + path.join(tools, 'bin', 'wmic.exe'), path.join(__dirname, 'wmic-shim.cs')], { stdio: 'inherit' });
console.log('demo ready:', root);
