/**
 * 포트 스캐너 — wmic 없는 Windows 11 대응
 *
 * 프로세스 실행(wmic/PowerShell/netstat)은 주입한 가짜로 바꾸고,
 * 파서·재조회 판단·소스 폴백·서비스 동작만 검증한다.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  parseWmicProcessCsv,
  parsePidPairLines,
  parseNetstatListening,
  needsTreeRefresh,
  createFallbackTreeQuery,
  buildProcessTreeCommands,
  PortScannerService,
  type ProcessEntry,
  type PortInfo,
  type TreeSourceName,
} from '../src/main/services/port-scanner-service';

describe('parseWmicProcessCsv', () => {
  it('wmic /format:csv 출력(Node,ParentProcessId,ProcessId)을 읽는다', () => {
    // wmic는 줄 끝이 \r\r\n이고 맨 앞에 빈 줄이 있다
    const out = '\r\r\nNode,ParentProcessId,ProcessId\r\r\nDESKTOP,0,4\r\r\nDESKTOP,4,120\r\r\nDESKTOP,8840,9120\r\r\n';
    expect(parseWmicProcessCsv(out)).toEqual([
      { pid: 4, parentPid: 0 },
      { pid: 120, parentPid: 4 },
      { pid: 9120, parentPid: 8840 },
    ]);
  });

  it('머리글·잘못된 줄은 건너뛴다', () => {
    expect(parseWmicProcessCsv('Node,ParentProcessId,ProcessId\nX,abc,1\n\nX,1\n')).toEqual([]);
  });
});

describe('parsePidPairLines', () => {
  it('PowerShell이 낸 "pid,parentPid" 줄을 읽는다 (pid 0은 제외)', () => {
    expect(parsePidPairLines('0,0\r\n4,0\r\n336,4\r\n\r\n9120,8840\r\n')).toEqual([
      { pid: 4, parentPid: 0 },
      { pid: 336, parentPid: 4 },
      { pid: 9120, parentPid: 8840 },
    ]);
  });

  it('경고 문구 같은 다른 줄이 섞여도 숫자 쌍만 쓴다', () => {
    expect(parsePidPairLines('WARNING: something\n12,3\nfoo,bar\n')).toEqual([{ pid: 12, parentPid: 3 }]);
  });
});

describe('parseNetstatListening', () => {
  const out = [
    '',
    '활성 연결',
    '',
    '  프로토콜  로컬 주소              외부 주소              상태            PID',
    '  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1344',
    '  TCP    0.0.0.0:8080           0.0.0.0:0              LISTENING       5000',
    '  TCP    127.0.0.1:8080         127.0.0.1:52344        ESTABLISHED     5000',
    '  TCP    127.0.0.1:52344        127.0.0.1:8080         ESTABLISHED     6000',
    '  TCP    10.0.0.2:51000         20.1.2.3:443           TIME_WAIT       0',
    '  TCP    [::]:8080              [::]:0                 LISTENING       5000',
    '  TCP    [::1]:5173             [::]:0                 LISTENING       7000',
    '  UDP    0.0.0.0:5353           *:*                                    2200',
    '  UDP    [::]:5353              *:*                                    2200',
  ].join('\r\n');

  it('IPv4·IPv6 리스닝 포트를 모두 읽고 1024 미만·연결 행·UDP는 뺀다', () => {
    const ports = parseNetstatListening(out);
    expect(ports).toEqual([
      { port: 8080, pid: 5000 },
      { port: 5173, pid: 7000 },
    ]);
  });

  it('상태 문자열이 번역된 Windows(예: 독일어 ABHÖREN)에서도 리스닝을 판정한다', () => {
    const de = '  TCP    0.0.0.0:3000           0.0.0.0:0              ABHÖREN         4242\r\n'
      + '  TCP    127.0.0.1:3000         127.0.0.1:60000        HERGESTELLT     4242\r\n';
    expect(parseNetstatListening(de)).toEqual([{ port: 3000, pid: 4242 }]);
  });
});

describe('needsTreeRefresh', () => {
  const known = new Set([10, 20]);
  const base = { hasTree: true, ageMs: 5_000, cheapSource: false, listeningPids: [10, 20], knownListeners: known };

  it('트리가 없으면 읽는다', () => {
    expect(needsTreeRefresh({ ...base, hasTree: false, ageMs: 0 })).toBe(true);
  });

  it('직전 조회 3초 안에는 어떤 경우도 다시 읽지 않는다', () => {
    expect(needsTreeRefresh({ ...base, ageMs: 2_000, cheapSource: true })).toBe(false);
    expect(needsTreeRefresh({ ...base, ageMs: 2_000, listeningPids: [30] })).toBe(false);
  });

  it('가벼운 소스(도우미·wmic)는 3초가 지나면 매번 읽는다 — 1.1.1과 같은 주기', () => {
    expect(needsTreeRefresh({ ...base, cheapSource: true })).toBe(true);
  });

  it('PowerShell: 스냅숏 뒤로 계속 리스닝 중인 PID뿐이면 읽지 않는다', () => {
    expect(needsTreeRefresh({ ...base, ageMs: 30_000 })).toBe(false);
  });

  it('PowerShell: 새로 리스닝을 시작한 PID가 있으면 읽는다', () => {
    expect(needsTreeRefresh({ ...base, listeningPids: [10, 30] })).toBe(true);
  });

  it('PowerShell: 60초가 지나면 새 PID가 없어도 읽는다', () => {
    expect(needsTreeRefresh({ ...base, ageMs: 60_000 })).toBe(true);
  });
});

describe('createFallbackTreeQuery', () => {
  const tree: ProcessEntry[] = [{ pid: 2, parentPid: 1 }];

  it('첫 소스가 실패하면 다음 소스를 쓰고, 이후에는 성공한 소스부터 부른다', async () => {
    const helper = vi.fn(async () => { throw new Error('blocked'); });
    const ps = vi.fn(async () => tree);
    const query = createFallbackTreeQuery([{ name: 'helper', run: helper }, { name: 'powershell', run: ps }]);

    expect(await query()).toEqual({ entries: tree, source: 'powershell' });
    expect(await query()).toEqual({ entries: tree, source: 'powershell' });
    expect(helper).toHaveBeenCalledTimes(1);
    expect(ps).toHaveBeenCalledTimes(2);
  });

  it('아래 소스로 내려간 뒤 5분이 지나면 위 소스를 다시 시도한다 (일시 실패로 세션 내내 PowerShell에 머물지 않게)', async () => {
    let now = 0;
    let helperFails = true;
    const helper = vi.fn(async () => { if (helperFails) throw new Error('timeout'); return tree; });
    const ps = vi.fn(async () => tree);
    const query = createFallbackTreeQuery(
      [{ name: 'helper', run: helper }, { name: 'powershell', run: ps }],
      { now: () => now },
    );
    expect((await query()).source).toBe('powershell');
    helperFails = false;
    now += 60_000;
    expect((await query()).source).toBe('powershell');
    expect(helper).toHaveBeenCalledTimes(1);
    now += 5 * 60_000;
    expect((await query()).source).toBe('helper');
    expect(helper).toHaveBeenCalledTimes(2);
  });

  it('위 소스가 계속 실패하면 5분에 한 번만 다시 시도한다 (경계 포함)', async () => {
    let now = 0;
    const helper = vi.fn(async () => { throw new Error('blocked'); });
    const ps = vi.fn(async () => tree);
    const query = createFallbackTreeQuery(
      [{ name: 'helper', run: helper }, { name: 'powershell', run: ps }],
      { now: () => now },
    );
    await query();                       // helper 실패 → powershell (기준 시각 0)
    now = 5 * 60_000 - 1;
    await query();                       // 경계 직전 — helper 안 부름
    expect(helper).toHaveBeenCalledTimes(1);
    now = 5 * 60_000;
    await query();                       // 경계 — helper 다시 시도, 또 실패 → powershell (기준 시각 갱신)
    expect(helper).toHaveBeenCalledTimes(2);
    now = 5 * 60_000 + 60_000;
    await query();                       // 갱신된 기준으로 아직 5분 전
    expect(helper).toHaveBeenCalledTimes(2);
    now = 10 * 60_000;
    await query();
    expect(helper).toHaveBeenCalledTimes(3);
  });

  it('빈 결과도 실패로 보고 다음 소스로 넘어간다', async () => {
    const empty = vi.fn(async () => [] as ProcessEntry[]);
    const ps = vi.fn(async () => tree);
    const query = createFallbackTreeQuery([{ name: 'wmic', run: empty }, { name: 'powershell', run: ps }]);
    expect((await query()).source).toBe('powershell');
  });

  it('모든 소스가 실패하면 예외를 던진다', async () => {
    const bad = async () => { throw new Error('x'); };
    await expect(createFallbackTreeQuery([{ name: 'wmic', run: bad }, { name: 'powershell', run: bad }])()).rejects.toThrow();
  });
});

describe('buildProcessTreeCommands', () => {
  const HELPER = 'C:\\Program Files\\NexTerm\\resources\\proc-tree\\NexTermProcTree.exe';

  it('도우미 → wmic → PowerShell 순서 (있는 것만)', () => {
    expect(buildProcessTreeCommands({ helperPath: HELPER, wmicExists: true }).map((c) => c.name))
      .toEqual(['helper', 'wmic', 'powershell']);
    expect(buildProcessTreeCommands({ helperPath: HELPER, wmicExists: false }).map((c) => c.name))
      .toEqual(['helper', 'powershell']);
    expect(buildProcessTreeCommands({ helperPath: null, wmicExists: true }).map((c) => c.name))
      .toEqual(['wmic', 'powershell']);
    expect(buildProcessTreeCommands({ helperPath: null, wmicExists: false }).map((c) => c.name))
      .toEqual(['powershell']);
  });

  it('도우미는 인자 없이 "pid,parentPid" 줄을 낸다', () => {
    const [helper] = buildProcessTreeCommands({ helperPath: HELPER, wmicExists: false });
    expect(helper.file).toBe(HELPER);
    expect(helper.args).toEqual([]);
    expect(helper.parse('0,0\n4,0\n336,4\n')).toEqual([{ pid: 4, parentPid: 0 }, { pid: 336, parentPid: 4 }]);
  });

  it('wmic는 System32\\wbem 절대 경로로 1.1.1과 같은 인자', () => {
    const [wmic] = buildProcessTreeCommands({ helperPath: null, wmicExists: true });
    expect(wmic.file.toLowerCase()).toMatch(/system32\\wbem\\wmic\.exe$/);
    expect(wmic.args).toEqual(['process', 'get', 'ProcessId,ParentProcessId', '/format:csv']);
  });

  it('PowerShell 스크립트는 -EncodedCommand로 넘긴다', () => {
    const [ps] = buildProcessTreeCommands({ helperPath: null, wmicExists: false });
    expect(ps.file.toLowerCase()).toMatch(/windowspowershell\\v1\.0\\powershell\.exe$/);
    expect(ps.args).toContain('-NoProfile');
    expect(ps.args).toContain('-NonInteractive');
    const encoded = ps.args[ps.args.indexOf('-EncodedCommand') + 1];
    const script = Buffer.from(encoded, 'base64').toString('utf16le');
    expect(script).toContain('Get-CimInstance');
    expect(script).toContain('Win32_Process');
    // PowerShell 시작이 느린 PC를 고려해 넉넉하게
    expect(ps.timeoutMs).toBeGreaterThanOrEqual(10_000);
    expect(ps.parse('12,3\r\n')).toEqual([{ pid: 12, parentPid: 3 }]);
  });
});

describe('PortScannerService', () => {
  // 셸(100) → npm(200) → node(300, :5173 리스닝). 다른 프로그램(900, :9000)은 무관
  const baseTree: ProcessEntry[] = [
    { pid: 100, parentPid: 1 },
    { pid: 200, parentPid: 100 },
    { pid: 300, parentPid: 200 },
    { pid: 900, parentPid: 1 },
  ];

  function setup(opts: { source?: TreeSourceName; tree?: ProcessEntry[]; ports?: PortInfo[] } = {}) {
    let now = 1_000_000;
    const source = opts.source ?? 'powershell';
    let tree = opts.tree ?? baseTree;
    let ports = opts.ports ?? [{ port: 5173, pid: 300 }, { port: 9000, pid: 900 }];
    let treeFails = false;
    const queryProcessTree = vi.fn(async () => {
      if (treeFails) throw new Error('powershell blocked');
      return { entries: tree, source };
    });
    const queryListeningPorts = vi.fn(async () => ports);
    const svc = new PortScannerService({ queryProcessTree, queryListeningPorts, now: () => now });
    return {
      svc,
      queryProcessTree,
      queryListeningPorts,
      advance: (ms: number) => { now += ms; },
      setTree: (t: ProcessEntry[]) => { tree = t; },
      setPorts: (p: PortInfo[]) => { ports = p; },
      failTree: (v: boolean) => { treeFails = v; },
    };
  }

  it('터미널 PID의 자손이 연 포트만 돌려준다', async () => {
    const { svc } = setup();
    expect(await svc.scanByPids([100])).toEqual({ 100: [5173] });
  });

  it('빈 PID 목록이면 아무것도 조회하지 않는다', async () => {
    const t = setup();
    expect(await t.svc.scanByPids([])).toEqual({});
    expect(t.queryListeningPorts).not.toHaveBeenCalled();
    expect(t.queryProcessTree).not.toHaveBeenCalled();
  });

  it('동시에 들어온 조회는 트리를 한 번만 읽는다', async () => {
    const t = setup();
    const [a, b] = await Promise.all([t.svc.scanByPids([100]), t.svc.scanByPids([100])]);
    expect(a).toEqual({ 100: [5173] });
    expect(b).toEqual({ 100: [5173] });
    expect(t.queryProcessTree).toHaveBeenCalledTimes(1);
  });

  it('트리를 한 번도 못 읽었으면 포트 없음 (1.1.1과 같은 결과)', async () => {
    const t = setup();
    t.failTree(true);
    expect(await t.svc.scanByPids([100])).toEqual({ 100: [] });
  });

  describe.each(['helper', 'wmic'] as const)('가벼운 소스 (%s)', (cheap) => {
    it('폴링마다(3초 이상 간격) 트리를 다시 읽는다', async () => {
      const t = setup({ source: cheap });
      await t.svc.scanByPids([100]);
      t.advance(1_000);
      await t.svc.scanByPids([100]); // 3초 안 — 캐시
      t.advance(4_000);
      await t.svc.scanByPids([100]);
      t.advance(5_000);
      await t.svc.scanByPids([100]);
      expect(t.queryProcessTree).toHaveBeenCalledTimes(3);
    });

    it('리스닝 전에 중간 프로세스가 죽어도, 살아 있을 때 본 관계로 귀속한다 (Codex 1차 #1)', async () => {
      const t = setup({ source: cheap, tree: [{ pid: 100, parentPid: 1 }], ports: [] });
      expect(await t.svc.scanByPids([100])).toEqual({ 100: [] });
      // 5초: 런처(200)가 서버(300)를 띄웠지만 아직 리스닝 전
      t.advance(5_000);
      t.setTree([{ pid: 100, parentPid: 1 }, { pid: 200, parentPid: 100 }, { pid: 300, parentPid: 200 }]);
      expect(await t.svc.scanByPids([100])).toEqual({ 100: [] });
      // 10초: 런처가 끝나고 서버가 5173을 연다
      t.advance(5_000);
      t.setTree([{ pid: 100, parentPid: 1 }, { pid: 300, parentPid: 200 }]);
      t.setPorts([{ port: 5173, pid: 300 }]);
      expect(await t.svc.scanByPids([100])).toEqual({ 100: [5173] });
    });
  });

  describe('PowerShell 대체 경로 (도우미·wmic 모두 없을 때)', () => {
    it('새로 리스닝한 PID가 없으면 다음 폴링에서 트리를 다시 읽지 않는다', async () => {
      const t = setup();
      await t.svc.scanByPids([100]);
      t.advance(5_000);
      await t.svc.scanByPids([100]);
      t.advance(5_000);
      await t.svc.scanByPids([100]);
      expect(t.queryProcessTree).toHaveBeenCalledTimes(1);
      expect(t.queryListeningPorts).toHaveBeenCalledTimes(3);
    });

    it('새 개발 서버가 리스닝을 시작하면 트리를 다시 읽어 귀속한다', async () => {
      const t = setup();
      await t.svc.scanByPids([100]);
      t.advance(5_000);
      t.setTree([...baseTree, { pid: 400, parentPid: 100 }]);
      t.setPorts([{ port: 5173, pid: 300 }, { port: 3000, pid: 400 }]);
      expect(await t.svc.scanByPids([100])).toEqual({ 100: [5173, 3000] });
      expect(t.queryProcessTree).toHaveBeenCalledTimes(2);
    });

    it('트리에 있던 PID를 다른 프로그램이 재사용해 리스닝하면 다시 읽어 잘못 귀속하지 않는다 (Codex 1차 #2)', async () => {
      // 처음: 300은 터미널 자손이지만 아직 리스닝 전
      const t = setup({ ports: [] });
      expect(await t.svc.scanByPids([100])).toEqual({ 100: [] });
      // 300이 죽고, 다른 프로그램(900)의 자식이 PID 300을 받아 9000을 연다
      t.advance(5_000);
      t.setTree([{ pid: 100, parentPid: 1 }, { pid: 900, parentPid: 1 }, { pid: 300, parentPid: 900 }]);
      t.setPorts([{ port: 9000, pid: 300 }]);
      expect(await t.svc.scanByPids([100])).toEqual({ 100: [] });
      expect(t.queryProcessTree).toHaveBeenCalledTimes(2);
    });

    it('리스닝을 멈췄다가 다시 시작한 PID도 새로 본다', async () => {
      const t = setup();
      await t.svc.scanByPids([100]);
      t.advance(5_000);
      t.setPorts([{ port: 9000, pid: 900 }]); // 300이 리스닝을 멈춤
      await t.svc.scanByPids([100]);
      t.advance(5_000);
      t.setPorts([{ port: 5173, pid: 300 }, { port: 9000, pid: 900 }]);
      await t.svc.scanByPids([100]);
      expect(t.queryProcessTree).toHaveBeenCalledTimes(2);
    });

    it('트리 조회 중에 다른 호출이 본 리스닝 중단을 조회 완료가 덮어쓰지 않는다 (Codex 2차 #2)', async () => {
      let now = 0;
      let ports: PortInfo[] = [{ port: 5173, pid: 300 }];
      let tree: ProcessEntry[] = baseTree;
      let release: (() => void) | null = null;
      const queryProcessTree = vi.fn(() => new Promise<{ entries: ProcessEntry[]; source: TreeSourceName }>((resolve) => {
        const snapshot = tree;
        release = () => resolve({ entries: snapshot, source: 'powershell' });
      }));
      const svc = new PortScannerService({ queryProcessTree, queryListeningPorts: async () => ports, now: () => now });

      const first = svc.scanByPids([100]);           // 리스닝 [300]으로 트리 조회 시작 (오래 걸림)
      await new Promise((r) => setTimeout(r, 0));
      now += 2_500;                                   // 포트 캐시 만료
      ports = [];                                     // 300이 리스닝을 멈춤 — 이 호출이 관측
      const second = svc.scanByPids([100]);
      await new Promise((r) => setTimeout(r, 0));
      release!();
      await Promise.all([first, second]);

      // 다른 프로그램(900)의 자식이 PID 300을 재사용해 9000을 연다
      now += 5_000;
      tree = [{ pid: 100, parentPid: 1 }, { pid: 900, parentPid: 1 }, { pid: 300, parentPid: 900 }];
      ports = [{ port: 9000, pid: 300 }];
      const third = svc.scanByPids([100]);
      await new Promise((r) => setTimeout(r, 0));
      release!();
      expect(await third).toEqual({ 100: [] });
      expect(queryProcessTree).toHaveBeenCalledTimes(2);
    });

    it('조회 뒤에도 트리에 없는 리스닝 PID 때문에 매번 다시 읽지는 않는다', async () => {
      const t = setup({ ports: [{ port: 7777, pid: 555 }] });
      await t.svc.scanByPids([100]);
      t.advance(5_000);
      await t.svc.scanByPids([100]);
      t.advance(5_000);
      await t.svc.scanByPids([100]);
      expect(t.queryProcessTree).toHaveBeenCalledTimes(1);
    });

    it('60초가 지나면 새 PID가 없어도 한 번 다시 읽는다', async () => {
      const t = setup();
      await t.svc.scanByPids([100]);
      t.advance(60_000);
      await t.svc.scanByPids([100]);
      expect(t.queryProcessTree).toHaveBeenCalledTimes(2);
    });

    it('중간 프로세스가 죽어 체인이 끊겨도 이전에 본 자손을 시작점으로 계속 추적한다', async () => {
      const t = setup();
      expect(await t.svc.scanByPids([100])).toEqual({ 100: [5173] });
      // npm(200)이 죽고, node(300)가 자식 500을 띄워 새 포트를 연다
      t.advance(5_000);
      t.setTree([
        { pid: 100, parentPid: 1 },
        { pid: 300, parentPid: 200 },
        { pid: 500, parentPid: 300 },
        { pid: 900, parentPid: 1 },
      ]);
      t.setPorts([{ port: 5173, pid: 300 }, { port: 24678, pid: 500 }]);
      expect(await t.svc.scanByPids([100])).toEqual({ 100: [5173, 24678] });
    });

    it('트리 조회가 실패해도 조회 중 상태(시작 목록·중단 관측)를 남기지 않는다', async () => {
      const t = setup();
      await t.svc.scanByPids([100]);
      t.failTree(true);
      t.advance(60_000);
      await t.svc.scanByPids([100]);                 // 실패 → 60초 쉼
      t.failTree(false);
      t.advance(60_000);
      t.setTree([...baseTree, { pid: 400, parentPid: 100 }]);
      t.setPorts([{ port: 5173, pid: 300 }, { port: 3000, pid: 400 }]);
      expect(await t.svc.scanByPids([100])).toEqual({ 100: [5173, 3000] });
      // 성공한 조회 시작 목록(300·400)이 그대로 "계속 리스닝 중"이 된다 — 다음 폴링은 다시 읽지 않는다
      const calls = t.queryProcessTree.mock.calls.length;
      t.advance(5_000);
      await t.svc.scanByPids([100]);
      expect(t.queryProcessTree).toHaveBeenCalledTimes(calls);
    });

    it('트리 조회가 실패하면 이전 트리를 쓰고 60초 동안 다시 시도하지 않는다', async () => {
      const t = setup();
      await t.svc.scanByPids([100]);
      t.failTree(true);
      t.advance(60_000); // 만료 → 재조회 시도 → 실패
      expect(await t.svc.scanByPids([100])).toEqual({ 100: [5173] });
      expect(t.queryProcessTree).toHaveBeenCalledTimes(2);

      t.setPorts([{ port: 5173, pid: 300 }, { port: 3000, pid: 400 }]);
      t.advance(5_000); // 새 PID가 있어도 쉬는 중
      await t.svc.scanByPids([100]);
      expect(t.queryProcessTree).toHaveBeenCalledTimes(2);

      t.failTree(false);
      t.setTree([...baseTree, { pid: 400, parentPid: 100 }]);
      t.advance(60_000);
      expect(await t.svc.scanByPids([100])).toEqual({ 100: [5173, 3000] });
      expect(t.queryProcessTree).toHaveBeenCalledTimes(3);
    });
  });
});

describe('PortScannerService 진단 로그', () => {
  it('트리 소스가 정해지거나 바뀔 때, 조회가 실패할 때만 한 줄 남긴다', async () => {
    let now = 0;
    let source: TreeSourceName = 'helper';
    let fail = false;
    const lines: string[] = [];
    const svc = new PortScannerService({
      queryProcessTree: async () => {
        if (fail) throw new Error('blocked');
        return { entries: [{ pid: 100, parentPid: 1 }], source };
      },
      queryListeningPorts: async () => [],
      now: () => now,
      log: (line) => lines.push(line),
    });
    await svc.scanByPids([100]);
    now += 5_000;
    await svc.scanByPids([100]); // 같은 소스 — 로그 없음
    source = 'powershell';
    now += 5_000;
    await svc.scanByPids([100]);
    fail = true;
    now += 60_000;
    await svc.scanByPids([100]);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('helper');
    expect(lines[1]).toContain('powershell');
    expect(lines[2]).toContain('blocked');
  });
});
