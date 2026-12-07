// 스토어 스크린숏용 로컬 개발 서버 대역. 사이드바 포트 표시와 내장 브라우저 미리보기에 쓴다.
//   node devserver.js <port> <todo|landing|api> <패키지명>
const http = require('http');
const port = Number(process.argv[2] || 5173);
const kind = process.argv[3] || 'todo';
const pkg = process.argv[4] || 'todo-app';

const todo = `<!doctype html><html data-theme="dark"><head><meta charset="utf-8"><title>Todo App</title><style>
body{margin:0;font-family:Segoe UI,system-ui,sans-serif;background:#0f172a;color:#e2e8f0;display:flex;justify-content:center}
.app{width:min(560px,92%);margin-top:30px}
header{display:flex;align-items:center;justify-content:space-between}
h1{font-size:30px;margin:0}
.toggle{display:flex;align-items:center;gap:10px;font-size:14px;color:#94a3b8}
.sw{width:46px;height:26px;border-radius:13px;background:#6366f1;position:relative}
.sw:after{content:'';position:absolute;right:3px;top:3px;width:20px;height:20px;border-radius:50%;background:#fff}
.add{display:flex;gap:8px;margin:28px 0 14px}
.add input{flex:1;padding:12px 14px;border-radius:10px;border:1px solid #334155;background:#1e293b;color:#e2e8f0;font-size:15px}
.add button{padding:0 18px;border-radius:10px;border:0;background:#6366f1;color:#fff;font-size:15px}
.filters{display:flex;gap:8px;margin-bottom:12px}
.filters span{padding:6px 14px;border-radius:999px;background:#1e293b;font-size:13px;color:#94a3b8}
.filters span.on{background:#334155;color:#fff}
ul{list-style:none;padding:0;margin:0}
li{display:flex;align-items:center;gap:12px;padding:14px;border-radius:10px;background:#1e293b;margin-bottom:8px;font-size:15px}
.ck{width:18px;height:18px;border-radius:5px;border:2px solid #64748b}
li.done .ck{background:#22c55e;border-color:#22c55e}
li.done span{text-decoration:line-through;color:#64748b}
footer{margin-top:14px;font-size:13px;color:#64748b}
</style></head><body><div class="app">
<header><h1>Todos</h1><div class="toggle">Dark mode <div class="sw"></div></div></header>
<div class="add"><input placeholder="What needs to be done?"><button>Add</button></div>
<div class="filters"><span class="on">All</span><span>Active</span><span>Done</span></div>
<ul>
<li class="done"><div class="ck"></div><span>Set up project</span></li>
<li class="done"><div class="ck"></div><span>Add todo filters</span></li>
<li><div class="ck"></div><span>Dark mode toggle in Settings</span></li>
<li><div class="ck"></div><span>E2E tests for filters</span></li>
</ul><footer>2 items left</footer></div></body></html>`;

const landing = `<!doctype html><html><head><meta charset="utf-8"><title>Acme Notes</title><style>
body{margin:0;font-family:Segoe UI,system-ui,sans-serif;background:#fff;color:#0f172a}
nav{display:flex;justify-content:space-between;align-items:center;padding:20px 48px;border-bottom:1px solid #e2e8f0}
nav b{font-size:20px}nav span{margin-left:24px;color:#475569;font-size:15px}
.hero{padding:72px 48px 40px;text-align:center;background:linear-gradient(180deg,#eef2ff,#fff)}
.hero h1{font-size:46px;margin:0 0 16px;letter-spacing:-1px}
.hero p{font-size:19px;color:#475569;margin:0 0 28px}
.cta{display:inline-block;padding:14px 28px;border-radius:12px;background:#4f46e5;color:#fff;font-weight:600;font-size:16px}
.cards{display:flex;gap:20px;padding:24px 48px}
.card{flex:1;border:1px solid #e2e8f0;border-radius:14px;padding:22px}
.card h3{margin:0 0 8px;font-size:18px}.card p{margin:0;color:#64748b;font-size:15px;line-height:1.5}
</style></head><body>
<nav><b>Acme Notes</b><div><span>Features</span><span>Pricing</span><span>Docs</span></div></nav>
<div class="hero"><h1>Notes that keep up with you</h1><p>Capture ideas, link them, and find anything in seconds.</p><span class="cta">Start free</span></div>
<div class="cards"><div class="card"><h3>Instant search</h3><p>Find any note as you type, even offline.</p></div>
<div class="card"><h3>Linked ideas</h3><p>Connect notes with backlinks and see the graph.</p></div>
<div class="card"><h3>Sync everywhere</h3><p>Desktop, web and mobile stay in step.</p></div></div>
</body></html>`;

const pages = { todo, landing, api: '{"status":"ok","version":"1.8.2"}' };
const started = Date.now();
http.createServer((req, res) => {
  const body = pages[kind];
  res.writeHead(200, { 'content-type': kind === 'api' ? 'application/json' : 'text/html; charset=utf-8' });
  res.end(body);
  const ms = 2 + Math.floor(Math.random() * 6);
  process.stdout.write(`\x1b[2m${new Date().toLocaleTimeString('en-GB')}\x1b[0m \x1b[32m${req.method}\x1b[0m ${req.url} \x1b[32m200\x1b[0m \x1b[2m${ms}ms\x1b[0m\r\n`);
}).listen(port, '127.0.0.1', () => {
  process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
  process.stdout.write(`\r\n> ${pkg}@0.4.0 dev\r\n> node scripts/dev.js\r\n\r\n`);
  process.stdout.write(`  \x1b[32m✓\x1b[0m ready in ${Date.now() - started + 380} ms\r\n\r\n`);
  process.stdout.write(`  \x1b[1mLocal:\x1b[0m   \x1b[36mhttp://localhost:${port}/\x1b[0m\r\n`);
  process.stdout.write(`  \x1b[2mwatching for file changes…\x1b[0m\r\n\r\n`);
});
