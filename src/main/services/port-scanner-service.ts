/**
 * 리스닝 포트 스캐너
 *
 * conpty에서 셸을 spawn하면 중간 프로세스(conhost.exe 등)가 종료되어
 * 부모-자식 체인이 끊어지는 Windows 특성이 있다.
 *
 * 해결 전략 — 누적 PID 추적:
 *   매 조회마다 conpty PID의 자식 트리를 수집하면서,
 *   이전 조회에서 이미 수집된 PID도 함께 시작점으로 사용한다.
 *   이렇게 하면 중간 프로세스가 종료되어 트리가 끊어져도,
 *   해당 프로세스가 살아있던 이전 조회에서 기록된 덕분에
 *   그 자식들을 계속 추적할 수 있다.
 *
 * 프로세스 트리 소스 (1.1.2):
 *   최신 Windows 11(24H2~)은 wmic가 기본 제거돼 있어 1.1.1까지는 포트가 하나도 안 나왔다.
 *   WMIC.exe가 있으면 그대로 쓰고(Windows 10, 시작이 가벼움), 없거나 실패하면 PowerShell CIM으로 읽는다.
 *   PowerShell은 한 번에 0.5초 남짓 걸리므로 트리는 "처음 보는 리스닝 PID가 생겼을 때"만 다시 읽는다.
 *   부모 PID는 프로세스가 사는 동안 바뀌지 않아서, 이미 본 스냅숏에 있는 PID는 그 스냅숏으로 판단해도 같다.
 *   PID 재사용에 대비해 최대 60초마다 한 번은 새로 읽는다.
 */
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

export interface PortInfo {
  port: number;
  pid: number;
}

export interface ProcessEntry {
  pid: number;
  parentPid: number;
}

// 재조회 간격 — 최소값은 1.1.1의 트리 캐시 TTL(3초)과 같게 둬서 최악의 경우에도 그때보다 자주 돌지 않는다
const TREE_MIN_INTERVAL_MS = 3_000;
const TREE_MAX_AGE_MS = 60_000;
// 실패 뒤 쉬는 시간 — 정책으로 PowerShell이 막힌 PC에서 5초마다 실패 비용을 치르지 않게
const TREE_FAILURE_BACKOFF_MS = 60_000;
const PORT_CACHE_TTL_MS = 2_000;

// ── 파서 (순수 함수) ──

/** wmic /format:csv 출력 (Node,ParentProcessId,ProcessId) → 항목 */
export function parseWmicProcessCsv(stdout: string): ProcessEntry[] {
  const entries: ProcessEntry[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const parts = line.trim().split(',');
    if (parts.length < 3) continue;
    const parentPid = parseInt(parts[1], 10);
    const pid = parseInt(parts[2], 10);
    if (!isNaN(pid) && !isNaN(parentPid) && pid > 0) {
      entries.push({ pid, parentPid });
    }
  }
  return entries;
}

/** PowerShell이 낸 "pid,parentPid" 줄 → 항목. 숫자 쌍이 아닌 줄(경고 등)은 버린다 */
export function parsePidPairLines(stdout: string): ProcessEntry[] {
  const entries: ProcessEntry[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^\s*(\d+)\s*,\s*(\d+)\s*$/.exec(line);
    if (!m) continue;
    const pid = parseInt(m[1], 10);
    const parentPid = parseInt(m[2], 10);
    if (pid > 0) entries.push({ pid, parentPid });
  }
  return entries;
}

/**
 * netstat -ano 전체 출력 → 리스닝 TCP 포트 (IPv4·IPv6).
 * -p TCP는 IPv4만 내서 [::1]에만 뜬 개발 서버(Node 17+의 localhost)를 놓쳤다.
 * 상태 문자열(LISTENING)은 일부 언어 Windows에서 번역되므로, 원격 포트가 0인 TCP 행을 리스닝으로 본다.
 */
export function parseNetstatListening(stdout: string): PortInfo[] {
  const ports: PortInfo[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 5 || parts[0].toUpperCase() !== 'TCP') continue;
    const local = parts[1];
    const remote = parts[2];
    if (!remote.endsWith(':0')) continue;
    const port = parseInt(local.slice(local.lastIndexOf(':') + 1), 10);
    const pid = parseInt(parts[parts.length - 1], 10);
    // 개발 서버 포트 범위만 (1024~65535)
    if (!isNaN(port) && !isNaN(pid) && pid > 0 && port >= 1024) {
      ports.push({ port, pid });
    }
  }
  // 0.0.0.0과 [::]에 같이 뜬 서버는 한 번만
  return Array.from(new Map(ports.map((p) => [`${p.port}-${p.pid}`, p])).values());
}

// ── 재조회 판단 (순수 함수) ──

export function needsTreeRefresh(input: {
  hasTree: boolean;
  ageMs: number;
  listeningPids: Iterable<number>;
  seenPids: ReadonlySet<number>;
}): boolean {
  if (!input.hasTree) return true;
  if (input.ageMs >= TREE_MAX_AGE_MS) return true;
  if (input.ageMs < TREE_MIN_INTERVAL_MS) return false;
  for (const pid of input.listeningPids) {
    if (!input.seenPids.has(pid)) return true;
  }
  return false;
}

// ── 트리 소스 ──

type TreeQuery = () => Promise<ProcessEntry[]>;

/** 소스를 순서대로 시도하고, 처음 성공한 소스를 이후에도 먼저 쓴다. 빈 결과는 실패로 본다 */
export function createFallbackTreeQuery(sources: TreeQuery[]): TreeQuery {
  let preferred = 0;
  return async () => {
    let lastError: unknown = new Error('프로세스 트리 소스 없음');
    for (let i = 0; i < sources.length; i++) {
      const idx = (preferred + i) % sources.length;
      try {
        const entries = await sources[idx]();
        if (entries.length === 0) throw new Error('빈 프로세스 목록');
        preferred = idx;
        return entries;
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  };
}

const SYSTEM_ROOT = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
const WMIC_PATH = path.join(SYSTEM_ROOT, 'System32', 'wbem', 'WMIC.exe');
const POWERSHELL_PATH = path.join(SYSTEM_ROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const NETSTAT_PATH = path.join(SYSTEM_ROOT, 'System32', 'NETSTAT.EXE');

// Constrained Language 모드에서도 되는 cmdlet·연산자만 쓴다([wmisearcher] 같은 형식 가속기 X).
// 진행 표시를 끄지 않으면 첫 실행 때 "모듈 준비 중" 진행 레코드가 stderr에 CLIXML로 쏟아진다.
const PS_PROCESS_TREE_SCRIPT =
  "$ProgressPreference = 'SilentlyContinue'; "
  + "Get-CimInstance -ClassName Win32_Process -Property ProcessId,ParentProcessId | ForEach-Object { '{0},{1}' -f $_.ProcessId, $_.ParentProcessId }";

export interface ProcessTreeCommand {
  name: 'wmic' | 'powershell';
  file: string;
  args: string[];
  timeoutMs: number;
  parse(stdout: string): ProcessEntry[];
}

export function buildProcessTreeCommands(wmicExists: boolean): ProcessTreeCommand[] {
  const powershell: ProcessTreeCommand = {
    name: 'powershell',
    file: POWERSHELL_PATH,
    // 스크립트를 인자로 그대로 넘기면 따옴표·$ 처리가 셸마다 달라져서 UTF-16LE base64로 넘긴다
    args: [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-EncodedCommand', Buffer.from(PS_PROCESS_TREE_SCRIPT, 'utf16le').toString('base64'),
    ],
    // 부팅 직후·백신 검사 중에는 PowerShell 첫 실행이 수 초 걸린다
    timeoutMs: 15_000,
    parse: parsePidPairLines,
  };
  if (!wmicExists) return [powershell];
  return [
    {
      name: 'wmic',
      file: WMIC_PATH,
      args: ['process', 'get', 'ProcessId,ParentProcessId', '/format:csv'],
      timeoutMs: 5_000,
      parse: parseWmicProcessCsv,
    },
    powershell,
  ];
}

/** 콘솔 창 없이 실행하고 stdout을 돌려준다. stdin은 바로 닫는다(wmic가 입력을 기다리며 멈추는 문제 예방) */
function runHidden(file: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      file,
      args,
      { timeout: timeoutMs, windowsHide: true, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
      (err, stdout) => (err ? reject(err) : resolve(stdout)),
    );
    child.stdin?.end();
  });
}

function createDefaultProcessTreeQuery(): TreeQuery {
  const commands = buildProcessTreeCommands(fs.existsSync(WMIC_PATH));
  return createFallbackTreeQuery(
    commands.map((cmd) => async () => cmd.parse(await runHidden(cmd.file, cmd.args, cmd.timeoutMs))),
  );
}

async function defaultListeningPortQuery(): Promise<PortInfo[]> {
  return parseNetstatListening(await runHidden(NETSTAT_PATH, ['-ano'], 5_000));
}

// ── 서비스 ──

export interface PortScannerDeps {
  queryProcessTree?: TreeQuery;
  queryListeningPorts?: () => Promise<PortInfo[]>;
  now?: () => number;
}

interface TreeSnapshot {
  entries: ProcessEntry[];
  takenAt: number;
  // 이 스냅숏을 찍을 때 트리에 있었거나 이미 리스닝 중이던 PID — 여기 없는 리스닝 PID가 보이면 다시 읽는다
  seenPids: Set<number>;
}

export class PortScannerService {
  private readonly queryProcessTree: TreeQuery;
  private readonly queryListeningPorts: () => Promise<PortInfo[]>;
  private readonly now: () => number;

  private tree: TreeSnapshot | null = null;
  private treeInFlight: Promise<ProcessEntry[]> | null = null;
  private treeRetryAfter = 0;
  private portCache: { data: PortInfo[]; timestamp: number } | null = null;

  // 누적 PID 추적: conpty PID → 지금까지 관측된 모든 자손 PID
  // 중간 프로세스가 죽어도 이전에 기록된 PID를 시작점으로 사용하여 체인을 유지
  private cumulativePids = new Map<number, Set<number>>();

  constructor(deps: PortScannerDeps = {}) {
    this.queryProcessTree = deps.queryProcessTree ?? createDefaultProcessTreeQuery();
    this.queryListeningPorts = deps.queryListeningPorts ?? defaultListeningPortQuery;
    this.now = deps.now ?? Date.now;
  }

  /**
   * 여러 PID를 한 번에 조회 (배치 처리, 프로세스 트리/포트는 1회만 조회)
   */
  async scanByPids(pids: number[]): Promise<Record<number, number[]>> {
    if (!pids.length) return {};

    // 포트를 먼저 봐야 트리를 다시 읽을지 정할 수 있다
    const ports = await this.getListeningPorts();
    const tree = await this.getProcessTree(ports);

    // parentPid → children 인덱스 (빠른 조회)
    const childrenOf = new Map<number, number[]>();
    for (const entry of tree) {
      if (!childrenOf.has(entry.parentPid)) childrenOf.set(entry.parentPid, []);
      childrenOf.get(entry.parentPid)!.push(entry.pid);
    }

    // 현재 살아있는 PID 집합
    const alivePids = new Set(tree.map(e => e.pid));

    const result: Record<number, number[]> = {};
    for (const pid of pids) {
      if (!pid || pid <= 0) {
        result[pid] = [];
        continue;
      }

      // 누적 PID 세트 초기화/가져오기
      if (!this.cumulativePids.has(pid)) {
        this.cumulativePids.set(pid, new Set());
      }
      const cumulative = this.cumulativePids.get(pid)!;

      // 시작점: conpty PID 자체 + 이전에 기록된 누적 PID
      const seeds = new Set<number>([pid, ...cumulative]);

      // 시작점들부터 현재 트리에서 자식 수집
      const descendants = new Set<number>();
      const queue = Array.from(seeds);

      while (queue.length > 0) {
        const current = queue.pop()!;
        const children = childrenOf.get(current);
        if (children) {
          for (const child of children) {
            if (!descendants.has(child)) {
              descendants.add(child);
              queue.push(child);
            }
          }
        }
      }
      descendants.add(pid);

      // 누적 세트 갱신: 현재 살아있는 자손만 보존 + 새로 발견된 자손 추가
      // 죽은 PID는 더 이상 시작점으로 쓸 필요 없으므로 정리
      cumulative.clear();
      for (const d of descendants) {
        if (alivePids.has(d)) {
          cumulative.add(d);
        }
      }

      result[pid] = ports
        .filter(p => descendants.has(p.pid))
        .map(p => p.port);
    }
    return result;
  }

  /** 추적 중인 conpty PID 제거 (터미널 종료 시) */
  removePid(pid: number): void {
    this.cumulativePids.delete(pid);
  }

  /** 필요할 때만 프로세스 트리를 다시 읽는다. 실패하면 이전 트리(없으면 빈 목록)를 쓴다 */
  private async getProcessTree(ports: PortInfo[]): Promise<ProcessEntry[]> {
    if (this.treeInFlight) return this.treeInFlight;

    const now = this.now();
    const listeningPids = ports.map((p) => p.pid);
    const refresh = now >= this.treeRetryAfter && needsTreeRefresh({
      hasTree: this.tree !== null,
      ageMs: this.tree ? now - this.tree.takenAt : Infinity,
      listeningPids,
      seenPids: this.tree?.seenPids ?? new Set(),
    });
    if (!refresh) return this.tree?.entries ?? [];

    this.treeInFlight = (async () => {
      try {
        const entries = await this.queryProcessTree();
        const seenPids = new Set(entries.map((e) => e.pid));
        for (const pid of listeningPids) seenPids.add(pid);
        this.tree = { entries, takenAt: this.now(), seenPids };
        return entries;
      } catch {
        this.treeRetryAfter = this.now() + TREE_FAILURE_BACKOFF_MS;
        return this.tree?.entries ?? [];
      } finally {
        this.treeInFlight = null;
      }
    })();
    return this.treeInFlight;
  }

  /** netstat로 리스닝 포트 조회 (2초 캐시) */
  private async getListeningPorts(): Promise<PortInfo[]> {
    if (this.portCache && this.now() - this.portCache.timestamp < PORT_CACHE_TTL_MS) {
      return this.portCache.data;
    }
    try {
      const data = await this.queryListeningPorts();
      this.portCache = { data, timestamp: this.now() };
      return data;
    } catch {
      return [];
    }
  }
}
