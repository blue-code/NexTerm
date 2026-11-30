/**
 * ConPTY 기반 터미널 프로세스 관리
 * node-pty를 래핑하여 여러 터미널 인스턴스를 관리한다.
 */
import * as pty from 'node-pty';
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import { exec, execSync } from 'child_process';
import { app } from 'electron';
import { createLogger } from './logger';
import { t } from '../../shared/i18n';

const log = createLogger('TerminalService');

interface TerminalInstance {
  process: pty.IPty;
  dataListeners: Array<(data: string) => void>;
  exitListeners: Array<(code: number) => void>;
  // 청크 단위 쓰기 큐 — 대용량 paste 시 ConPTY 입력 버퍼 오버플로 방지
  writeQueue: string[];
  writeFlushing: boolean;
}

// 자식 프로세스 감지 콜백: 새 콘솔 창으로 생성된 터미널 프로세스를 가로챌 때 호출
type ChildProcessHandler = (commandLine: string, cwd: string) => void;

export class TerminalService {
  private terminals = new Map<string, TerminalInstance>();
  private onChildTerminalDetected: ChildProcessHandler | null = null;
  // 가로채도 되는지 묻는 판단. false면 원래 콘솔 창을 그대로 둔다(종료하지 않음).
  // 무료 패널 한도처럼 패널을 만들 수 없는 상황에서 사용자 프로세스를 죽이지 않기 위함.
  private canInterceptChild: () => boolean = () => true;
  private binDir: string = '';

  // 공유 자식 프로세스 감시: 단일 wmic 호출로 전체 터미널의 자식을 일괄 조회
  private monitoredPids = new Map<string, number>(); // terminalId → parentPid
  private knownChildPids = new Set<number>();
  private sharedMonitorInterval: NodeJS.Timeout | null = null;
  private sharedMonitorRunning = false; // wmic 실행 중 중복 방지

  /**
   * NexTerm CLI 헬퍼 스크립트 생성 (nt.cmd, nexterm-start.cmd)
   * cmd.exe에서 새 패널을 열 수 있도록 nt 명령어와 start 래퍼를 제공한다.
   */
  ensureBinScripts(): void {
    this.binDir = path.join(app.getPath('userData'), 'bin');
    if (!fs.existsSync(this.binDir)) {
      fs.mkdirSync(this.binDir, { recursive: true });
    }

    // nt.cmd — Named Pipe로 NexTerm에 새 패널 생성 요청 (cmd.exe용)
    const ntCmd = [
      '@echo off',
      'setlocal',
      'set "_shell=%~1"',
      'set "_cwd=%cd%"',
      // PowerShell로 Named Pipe 전송 (cmd.exe에는 파이프 클라이언트 없음)
      'powershell -NoProfile -NoLogo -Command "' +
        '$bs=[char]92;' +
        "$cwd='%_cwd%'.Replace($bs,\\\"$bs$bs\\\");" +
        "$sh='%_shell%'.Replace($bs,\\\"$bs$bs\\\");" +
        "$body='{\\\"id\\\":\\\"1\\\",\\\"method\\\":\\\"new-split\\\",\\\"params\\\":{\\\"cwd\\\":\\\"'+$cwd+'\\\",\\\"shell\\\":\\\"'+$sh+'\\\"}}';"+
        "$pipe=[IO.Pipes.NamedPipeClientStream]::new('.','nexterm-ipc','InOut');" +
        'try{$pipe.Connect(2000)}catch{Write-Host NexTerm pipe failed;exit 1};' +
        '$w=[IO.StreamWriter]::new($pipe);$w.WriteLine($body);$w.Flush();' +
        'Start-Sleep -Milliseconds 200;$pipe.Close()"',
      'endlocal',
    ].join('\r\n');
    fs.writeFileSync(path.join(this.binDir, 'nt.cmd'), ntCmd, 'utf-8');

    // nexterm-start.cmd — start 명령 래퍼 (DOSKEY에서 호출)
    // 터미널 프로그램이면 nt로 리다이렉트, 아니면 원래 start 실행
    const startCmd = [
      '@echo off',
      'setlocal enabledelayedexpansion',
      // 첫 번째 인자가 따옴표로 시작하면 타이틀 → 건너뜀
      'set "_title="',
      'set "_arg1=%~1"',
      'set "_first_char=%_arg1:~0,1%"',
      // shift로 타이틀 건너뛰기
      'set "_prog=%~1"',
      'shift',
      // 프로그램이 터미널인지 확인
      'for %%T in (cmd cmd.exe powershell powershell.exe pwsh pwsh.exe bash bash.exe wt wt.exe) do (',
      '  if /I "!_prog!"=="%%T" (',
      '    call nt.cmd "!_prog!"',
      '    endlocal',
      '    exit /b 0',
      '  )',
      ')',
      // 터미널이 아니면 원래 start 실행 (cmd /c로 내장 start 호출)
      'cmd /c start "" %_prog% %1 %2 %3 %4 %5 %6 %7 %8 %9',
      'endlocal',
    ].join('\r\n');
    fs.writeFileSync(path.join(this.binDir, 'nexterm-start.cmd'), startCmd, 'utf-8');
  }

  /**
   * 새 터미널 프로세스 생성
   * @param id - 고유 식별자 (패널 ID)
   * @param shell - 셸 경로 (cmd.exe, powershell.exe, bash.exe 등)
   * @param cwd - 작업 디렉토리
   */
  create(id: string, shell: string, cwd: string): void {
    if (this.terminals.has(id)) {
      this.destroy(id);
    }

    // Windows에서 사용 가능한 셸 자동 감지
    const resolvedShell = this.resolveShell(shell);

    const env = this.buildCleanEnv(id);

    // PowerShell인 경우 프롬프트에 OSC 2 시퀀스 주입 (CWD 실시간 추적용)
    const spawnArgs = this.buildShellArgs(resolvedShell);

    const ptyProcess = pty.spawn(resolvedShell, spawnArgs, {
      name: 'xterm-256color',
      cols: 120,
      rows: 30,
      cwd,
      env,
      useConpty: true,
    });

    const instance: TerminalInstance = {
      process: ptyProcess,
      dataListeners: [],
      exitListeners: [],
      writeQueue: [],
      writeFlushing: false,
    };

    // 출력 데이터 분배
    ptyProcess.onData((data: string) => {
      for (const listener of instance.dataListeners) {
        listener(data);
      }
    });

    ptyProcess.onExit(({ exitCode }) => {
      for (const listener of instance.exitListeners) {
        listener(exitCode);
      }
      // 동일 ID로 재생성된 경우, 새 인스턴스를 삭제하지 않도록 방어
      if (this.terminals.get(id) === instance) {
        this.terminals.delete(id);
        this.monitoredPids.delete(id);
      }
    });

    this.terminals.set(id, instance);

    // 공유 자식 프로세스 감시에 등록
    const pid = ptyProcess.pid;
    if (pid) {
      this.monitoredPids.set(id, pid);
      this.ensureSharedMonitor();
    }
  }

  /**
   * 자식 프로세스 감시 콜백 등록
   * 배치 파일의 `start cmd /k ...` 등으로 새 콘솔 창이 생성되면 호출된다.
   */
  /** 자식 콘솔 가로채기 허용 여부 판단 등록 (main이 라이선스로 결정) */
  setChildInterceptPolicy(policy: () => boolean): void {
    this.canInterceptChild = policy;
  }

  onChildTerminal(handler: ChildProcessHandler): void {
    this.onChildTerminalDetected = handler;
  }

  /**
   * 공유 자식 프로세스 감시 시작
   * 모든 터미널을 하나의 타이머로 감시한다. wmic 1회 호출로 전체 프로세스 트리를 조회하고
   * JS에서 각 터미널의 parentPid 기준으로 필터링한다.
   * 터미널 N개여도 프로세스 생성은 2초당 1회.
   */
  private ensureSharedMonitor(): void {
    if (this.sharedMonitorInterval) return;

    const TERMINAL_NAMES = new Set(['cmd.exe', 'powershell.exe', 'pwsh.exe']);
    const POLL_INTERVAL = 2000;

    this.sharedMonitorInterval = setInterval(() => {
      // 감시 대상 없으면 타이머 정리 + 누적 PID 초기화
      if (this.monitoredPids.size === 0) {
        if (this.sharedMonitorInterval) {
          clearInterval(this.sharedMonitorInterval);
          this.sharedMonitorInterval = null;
        }
        this.knownChildPids.clear();
        return;
      }

      // 이전 wmic가 아직 실행 중이면 건너뜀
      if (this.sharedMonitorRunning) return;
      this.sharedMonitorRunning = true;

      exec(
        'wmic process get ProcessId,ParentProcessId,Name,CommandLine /format:csv',
        { timeout: 5000 },
        (err, stdout) => {
          this.sharedMonitorRunning = false;
          if (err || !stdout.trim()) return;

          try {
            // 감시 대상 parentPid 집합 (빠른 lookup용)
            const parentPids = new Set(this.monitoredPids.values());

            const lines = stdout.trim().split('\n');
            for (const line of lines) {
              // CSV: Node,CommandLine,Name,ParentProcessId,ProcessId
              const parts = line.trim().split(',');
              if (parts.length < 5) continue;

              const pid = parseInt(parts[parts.length - 1], 10);
              const parentPid = parseInt(parts[parts.length - 2], 10);
              const name = (parts[parts.length - 3] || '').toLowerCase();
              // CommandLine은 쉼표를 포함할 수 있으므로 앞뒤 고정 필드를 제외한 나머지
              const cmdLine = parts.slice(1, parts.length - 3).join(',');

              if (isNaN(pid) || isNaN(parentPid)) continue;
              if (!parentPids.has(parentPid)) continue;
              if (pid === parentPid) continue;

              // 이미 처리한 PID
              if (this.knownChildPids.has(pid)) continue;
              this.knownChildPids.add(pid);

              // 터미널 프로그램이 아니면 무시
              if (!TERMINAL_NAMES.has(name)) continue;

              // ConPTY 자체 프로세스는 무시
              if (cmdLine === '' || /\\\\\\?\\/.test(cmdLine)) continue;

              // cmd /c는 배치 파일이므로 무시, cmd /k만 가로채기
              if (name === 'cmd.exe' && !/\/[kK]\s/.test(cmdLine)) continue;
              // powershell -Command 등 새 셸만 가로채기
              if ((name === 'powershell.exe' || name === 'pwsh.exe') && !/-Command\s/.test(cmdLine)) continue;

              // 가로챌 수 없으면(무료) 원래 콘솔을 살려 둔다 — 종료부터 하면 사용자가 띄운 프로세스가 사라진다
              if (!this.canInterceptChild()) continue;

              // 새 콘솔 프로세스 감지 → 종료 후 새 패널로 전환
              try {
                process.kill(pid);
              } catch {
                // 이미 종료된 경우 무시
              }

              if (this.onChildTerminalDetected) {
                this.onChildTerminalDetected(cmdLine, '');
              }
            }
          } catch {
            // 파싱 실패 무시
          }
        },
      );
    }, POLL_INTERVAL);
  }

  /**
   * 터미널에 데이터 쓰기 (키 입력 + paste)
   *
   * 작은 데이터(키 입력 등)는 즉시 전송하고, 큰 데이터(paste)는 청크 큐에 적재해
   * 1.5KB 단위로 4ms 간격 분할 전송한다. 이유는 ConPTY 입력 파이프와 PSReadLine의
   * 입력 버퍼가 한 번에 큰 페이로드를 받으면 일부 문자가 누락(잘림)되기 때문이다.
   */
  write(id: string, data: string): void {
    const instance = this.terminals.get(id);
    if (!instance) return;

    // 일반 키 입력 임계값 — 이 이하는 즉시 전송하여 입력 지연 없음
    const IMMEDIATE_THRESHOLD = 256;
    if (data.length <= IMMEDIATE_THRESHOLD && instance.writeQueue.length === 0) {
      instance.process.write(data);
      return;
    }

    // 큰 페이로드 또는 큐가 비어있지 않을 때(순서 보존) → 큐에 적재
    instance.writeQueue.push(data);
    this.flushWriteQueue(instance);
  }

  /**
   * 쓰기 큐를 청크 단위로 비운다.
   * 한 번에 너무 많이 보내면 ConPTY가 입력을 잘라먹으므로 청크 사이에 마이크로 지연을 둔다.
   */
  private flushWriteQueue(instance: TerminalInstance): void {
    if (instance.writeFlushing) return;
    instance.writeFlushing = true;

    const CHUNK_SIZE = 1536;
    const CHUNK_DELAY_MS = 4;

    const sendNext = (): void => {
      // 큐에서 다음 페이로드 꺼냄
      const head = instance.writeQueue[0];
      if (head === undefined) {
        instance.writeFlushing = false;
        return;
      }

      // 헤드가 청크보다 크면 잘라서 보내고 잔여를 큐 앞에 되돌림
      if (head.length > CHUNK_SIZE) {
        const chunk = head.slice(0, CHUNK_SIZE);
        instance.writeQueue[0] = head.slice(CHUNK_SIZE);
        try {
          instance.process.write(chunk);
        } catch {
          // 종료된 프로세스는 큐 비우고 종료
          instance.writeQueue.length = 0;
          instance.writeFlushing = false;
          return;
        }
        setTimeout(sendNext, CHUNK_DELAY_MS);
        return;
      }

      // 헤드가 청크 이하 — 통째로 전송 후 큐에서 제거
      instance.writeQueue.shift();
      try {
        instance.process.write(head);
      } catch {
        instance.writeQueue.length = 0;
        instance.writeFlushing = false;
        return;
      }

      if (instance.writeQueue.length > 0) {
        setTimeout(sendNext, CHUNK_DELAY_MS);
      } else {
        instance.writeFlushing = false;
      }
    };

    sendNext();
  }

  /** 터미널 크기 변경 */
  resize(id: string, cols: number, rows: number): void {
    const terminal = this.terminals.get(id);
    if (terminal) {
      try {
        terminal.process.resize(cols, rows);
      } catch {
        // 이미 종료된 프로세스에 대한 resize 무시
      }
    }
  }

  /** 터미널 출력 리스너 등록 */
  onData(id: string, callback: (data: string) => void): void {
    this.terminals.get(id)?.dataListeners.push(callback);
  }

  /** 터미널 종료 리스너 등록 */
  onExit(id: string, callback: (code: number) => void): void {
    this.terminals.get(id)?.exitListeners.push(callback);
  }

  /** 터미널 프로세스 종료 */
  destroy(id: string): void {
    // 공유 감시에서 제거
    this.monitoredPids.delete(id);

    const terminal = this.terminals.get(id);
    if (terminal) {
      // 남은 쓰기 큐 폐기 (이미 죽은 PTY에 쓰면 예외)
      terminal.writeQueue.length = 0;
      try {
        terminal.process.kill();
      } catch {
        // 이미 종료된 경우 무시
      }
      this.terminals.delete(id);
    }
  }

  /** 전체 터미널 정리 */
  destroyAll(): void {
    // 공유 감시 타이머 정리
    if (this.sharedMonitorInterval) {
      clearInterval(this.sharedMonitorInterval);
      this.sharedMonitorInterval = null;
    }
    this.monitoredPids.clear();
    this.knownChildPids.clear();

    for (const [id] of this.terminals) {
      this.destroy(id);
    }
  }

  /** 프로세스 PID 조회 (포트 스캐닝용) */
  getPid(id: string): number | undefined {
    return this.terminals.get(id)?.process.pid;
  }

  /**
   * 셸 유형별 시작 인자 생성
   * PowerShell: 프롬프트, nt(새 터미널 패널), start 래퍼 함수 주입
   * cmd.exe: 기본적으로 타이틀에 경로를 표시하므로 추가 설정 불필요
   */
  private buildShellArgs(shell: string): string[] {
    if (/powershell|pwsh/i.test(shell)) {
      // OSC 2 시퀀스: \e]2;{path}\a → xterm.js onTitleChange로 전달
      const promptFn = [
        'function prompt {',
        '  $e=[char]27; $a=[char]7;',
        '  $p=(Get-Location).Path;',
        '  Write-Host -NoNewline ("$e]2;$p$a");',
        '  return "PS $p> "',
        '}',
      ].join(' ');

      // nt: Named Pipe로 NexTerm을 원격 제어하는 범용 명령.
      // - 인자가 알려진 IPC 메서드명이면: nt <method> [--flag value ...] 로 그대로 JSON-RPC 전달
      //   (예: nt open-browser --url https://... , nt browser-navigate --panel-id ID --url ...)
      // - 그 외(빈 인자 또는 셸 이름): 기존 동작 유지 — 현재 디렉터리에서 새 패널 분할(new-split)
      const ntFn = [
        'function nt {',
        '  param([Parameter(Position=0)][string]$Arg0,[Parameter(ValueFromRemainingArguments=$true)][string[]]$Rest);',
        "  $known=@('new-workspace','select-workspace','rename-workspace','new-split','open-browser','browser-navigate','browser-back','browser-forward','browser-reload','notify','send','send-input','focus-window','tree');",
        '  $params=@{};',
        '  if($Arg0 -and ($known -contains $Arg0)){',
        '    $method=$Arg0;',
        '    $i=0;',
        '    while($i -lt $Rest.Count){',
        '      $a=$Rest[$i];',
        "      if($a.StartsWith('--')){",
        '        $raw=$a.Substring(2);',
        "        $parts=$raw -split '-';",
        '        $key=$parts[0];',
        '        for($j=1;$j -lt $parts.Count;$j++){$key+=$parts[$j].Substring(0,1).ToUpper()+$parts[$j].Substring(1)};',
        "        if((($i+1) -lt $Rest.Count) -and (-not $Rest[$i+1].StartsWith('--'))){$params[$key]=$Rest[$i+1];$i+=2}",
        '        else{$params[$key]=$true;$i+=1}',
        '      } else { $i+=1 }',
        '    }',
        '  } else {',
        "    $method='new-split';",
        '    $params.cwd=(Get-Location).Path;',
        '    if($Arg0){$params.shell=$Arg0}',
        '  };',
        "  $body=(@{id='1';method=$method;params=$params} | ConvertTo-Json -Compress -Depth 6);",
        "  $pipe=[System.IO.Pipes.NamedPipeClientStream]::new('.','nexterm-ipc','InOut');",
        `  try{$pipe.Connect(2000)}catch{Write-Host '${t('terminal.pipe_failed')}';return};`,
        '  $w=[System.IO.StreamWriter]::new($pipe);',
        '  $w.WriteLine($body);$w.Flush();',
        '  Start-Sleep -Milliseconds 200;',
        '  $pipe.Close()',
        '}',
      ].join(' ');

      // start 래퍼: 터미널 프로그램(cmd, powershell 등) 실행 시 새 패널로 리다이렉트
      const startWrapper = [
        'if(Get-Command Remove-Alias -ErrorAction SilentlyContinue){Remove-Alias start -Force -ErrorAction SilentlyContinue};',
        'function start {',
        '  param([Parameter(Position=0)][string]$FilePath,',
        '    [Parameter(ValueFromRemainingArguments)][object[]]$Remaining)',
        "  $terms=@('cmd','cmd.exe','powershell','powershell.exe','pwsh','pwsh.exe','bash','bash.exe','wt','wt.exe');",
        '  if($terms -contains [IO.Path]::GetFileName($FilePath).ToLower()){nt $FilePath}',
        '  else{Start-Process $FilePath @Remaining}',
        '}',
      ].join(' ');

      return ['-NoLogo', '-NoExit', '-Command', `${promptFn} ${ntFn} ${startWrapper}`];
    }

    // cmd.exe: DOSKEY로 start 명령 래퍼 설정 (대화형 세션에서 동작)
    if (/cmd\.exe$/i.test(shell) || /cmd$/i.test(shell)) {
      return ['/k', 'doskey start=nexterm-start.cmd $*'];
    }

    return [];
  }

  /**
   * 터미널에 전달할 깨끗한 환경 변수 생성
   * - Windows 대소문자 키 중복 방지 (Path vs PATH)
   * - 레지스트리 PATH + 프로세스 PATH 병합 + 중복 제거
   * - Electron 전용 변수 제거 (자식 프로세스 혼란 방지)
   */
  private buildCleanEnv(panelId: string): Record<string, string> {
    // Windows에서 process.env 스프레드 시 대소문자 키 중복 발생 방지
    // process.env는 case-insensitive proxy지만 스프레드하면 case-sensitive 객체가 됨
    const env: Record<string, string> = {};
    const seenKeys = new Map<string, string>(); // lowercase → 실제 키
    for (const key of Object.keys(process.env)) {
      const lower = key.toLowerCase();
      const existing = seenKeys.get(lower);
      if (existing) {
        delete env[existing]; // 중복 키 제거
      }
      seenKeys.set(lower, key);
      env[key] = process.env[key] || '';
    }

    // Electron 전용 환경 변수 제거 (git 등 자식 프로세스에 불필요)
    for (const key of Object.keys(env)) {
      if (/^ELECTRON_/i.test(key)) {
        delete env[key];
      }
    }

    // PATH 병합: 레지스트리 최신 값 + 프로세스 고유 경로, 중복 제거
    const pathKey = seenKeys.get('path') || 'PATH';
    env[pathKey] = this.buildMergedPath(env[pathKey] || '');

    // nt.cmd 등 헬퍼 스크립트를 PATH 선두에 추가
    if (this.binDir) {
      env[pathKey] = this.binDir + ';' + env[pathKey];
    }

    // NexTerm 환경 변수 주입
    env['NEXTERM_PIPE'] = '\\\\.\\pipe\\nexterm-ipc';
    env['NEXTERM_PANEL_ID'] = panelId;
    env['TERM_PROGRAM'] = 'nexterm';
    env['GIT_TERMINAL_PROMPT'] = '1';

    log.info('터미널 환경', {
      panelId,
      pathLength: env[pathKey].length,
      envSize: Object.keys(env).reduce((sum, k) => sum + k.length + (env[k]?.length || 0) + 2, 0),
    });

    return env;
  }

  /**
   * 레지스트리 PATH + 프로세스 PATH를 병합하고 중복 제거
   */
  private buildMergedPath(currentPath: string): string {
    try {
      const systemPath = execSync(
        'reg query "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment" /v Path',
        { encoding: 'utf-8', timeout: 3000 },
      ).replace(/[\r\n]+/g, ' ').replace(/.*REG_(?:SZ|EXPAND_SZ)\s+/i, '').trim();

      const userPath = execSync(
        'reg query "HKCU\\Environment" /v Path',
        { encoding: 'utf-8', timeout: 3000 },
      ).replace(/[\r\n]+/g, ' ').replace(/.*REG_(?:SZ|EXPAND_SZ)\s+/i, '').trim();

      // 레지스트리 + 프로세스 PATH 합산 후 중복 제거 (순서 유지)
      const allPaths = `${userPath};${systemPath};${currentPath}`.split(';');
      const seen = new Set<string>();
      const deduplicated: string[] = [];
      for (const p of allPaths) {
        if (!p) continue;
        const normalized = p.toLowerCase().replace(/\\+$/, '');
        if (seen.has(normalized)) continue;
        seen.add(normalized);
        deduplicated.push(p);
      }

      return deduplicated.join(';');
    } catch {
      return currentPath || process.env.PATH || '';
    }
  }

  /** Windows에서 사용 가능한 셸 경로 결정 */
  private resolveShell(requested: string): string {
    if (requested === 'git-bash' || /(^|[\\/])bash\.exe$/i.test(requested)) {
      const gitBash = this.findGitBash();
      if (gitBash) return gitBash;
      if (requested === 'git-bash') return process.env.COMSPEC || 'cmd.exe';
    }

    // 이름만 지정된 경우 (powershell.exe 등) PATH에서 찾도록 그대로 반환
    if (!requested.includes('\\') && !requested.includes('/')) {
      return requested;
    }

    // 전체 경로가 존재하면 그대로 사용
    if (fs.existsSync(requested)) {
      return requested;
    }

    // 지정된 경로가 없을 때 폴백: PowerShell 7 → Windows PowerShell → cmd.exe
    const fallbacks = [
      'C:\\Program Files\\PowerShell\\7\\pwsh.exe',
      'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
      process.env.COMSPEC || 'C:\\Windows\\System32\\cmd.exe',
    ];

    for (const candidate of fallbacks) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }

    return process.env.COMSPEC || 'cmd.exe';
  }

  private findGitBash(): string | null {
    const candidates = [
      process.env['GIT_BASH'],
      process.env['ProgramFiles'] ? path.join(process.env['ProgramFiles'], 'Git', 'bin', 'bash.exe') : undefined,
      process.env['ProgramFiles(x86)'] ? path.join(process.env['ProgramFiles(x86)'], 'Git', 'bin', 'bash.exe') : undefined,
      process.env['LocalAppData'] ? path.join(process.env['LocalAppData'], 'Programs', 'Git', 'bin', 'bash.exe') : undefined,
      'C:\\Program Files\\Git\\bin\\bash.exe',
      'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
    ].filter(Boolean) as string[];

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }

    try {
      const whereOutput = execSync('where git', { encoding: 'utf-8', timeout: 3000 })
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(Boolean);
      for (const gitPath of whereOutput) {
        const candidate = path.resolve(path.dirname(gitPath), '..', 'bin', 'bash.exe');
        if (fs.existsSync(candidate)) {
          return candidate;
        }
      }
    } catch {
      // Git이 PATH에 없으면 고정 후보만 사용한다.
    }

    return null;
  }
}
