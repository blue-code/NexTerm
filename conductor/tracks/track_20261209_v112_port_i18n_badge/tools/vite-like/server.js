// Vite 기본값처럼 'localhost'에 연다 — 이 PC에서는 ::1(IPv6)에만 리스닝된다
const http = require('http');
const port = Number(process.env.PORT || 5173);
http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><title>todo-app</title><h1>todo-app dev server</h1>');
}).listen(port, 'localhost', function () {
  const a = this.address();
  console.log(`\n  VITE-like dev server ready\n\n  ➜  Local:   http://localhost:${port}/   (bound ${a.address})\n`);
});
