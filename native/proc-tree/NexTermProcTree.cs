// NexTerm 프로세스 트리 도우미 — 사이드바 포트 표시가 "어느 터미널의 자손이 연 포트인가"를 판단할 때 쓴다.
//
// 왜 별도 exe인가:
//  - 1.1.1까지는 wmic로 부모 PID를 읽었는데, 최신 Windows 11(24H2~)은 wmic가 기본 제거돼 포트가 하나도 안 나왔다.
//  - PowerShell Get-CimInstance는 한 번에 0.5초 남짓이라 5초 폴링마다 부르기엔 비싸다.
//  - Node/Electron에는 부모 PID를 주는 API가 없고, 네이티브 애드온은 Electron ABI마다 다시 빌드해야 한다.
//  - Toolhelp 스냅숏은 권한 없이 전체 프로세스의 부모 PID를 주고, 이 exe는 실행당 수십 ms다.
//  - 스토어 도우미(NexTermStore.exe)와 합치지 않은 이유: 라이선스 경로를 건드리지 않으려고.
//
// 출력 계약: 인자 없음. stdout에 한 줄씩 "pid,parentPid" (\n 구분). 성공 0, 실패 1.
// 파싱은 src/main/services/port-scanner-service.ts의 parsePidPairLines가 맡는다.
//
// C# 5 문법만 쓴다. VS Build Tools가 없을 때 Windows 기본 csc(C# 5)로도 빌드되게.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace NexTermProcTree
{
    internal static class Program
    {
        private const uint TH32CS_SNAPPROCESS = 0x00000002;
        private const int ERROR_NO_MORE_FILES = 18;
        private static readonly IntPtr INVALID_HANDLE_VALUE = new IntPtr(-1);

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct PROCESSENTRY32W
        {
            public uint dwSize;
            public uint cntUsage;
            public uint th32ProcessID;
            public IntPtr th32DefaultHeapID;
            public uint th32ModuleID;
            public uint cntThreads;
            public uint th32ParentProcessID;
            public int pcPriClassBase;
            public uint dwFlags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
            public string szExeFile;
        }

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr CreateToolhelp32Snapshot(uint dwFlags, uint th32ProcessID);

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool Process32FirstW(IntPtr hSnapshot, ref PROCESSENTRY32W lppe);

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool Process32NextW(IntPtr hSnapshot, ref PROCESSENTRY32W lppe);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr hObject);

        private static int Main()
        {
            IntPtr snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if (snapshot == INVALID_HANDLE_VALUE)
            {
                Console.Error.WriteLine("CreateToolhelp32Snapshot failed: " + Marshal.GetLastWin32Error());
                return 1;
            }

            // 프로세스 수백 개 × 짧은 줄 — 한 번에 모아 쓰는 편이 Console 쓰기 왕복보다 빠르다
            StringBuilder sb = new StringBuilder(16 * 1024);
            try
            {
                PROCESSENTRY32W entry = new PROCESSENTRY32W();
                entry.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32W));
                if (!Process32FirstW(snapshot, ref entry))
                {
                    Console.Error.WriteLine("Process32First failed: " + Marshal.GetLastWin32Error());
                    return 1;
                }
                do
                {
                    sb.Append(entry.th32ProcessID).Append(',').Append(entry.th32ParentProcessID).Append('\n');
                }
                while (Process32NextW(snapshot, ref entry));

                // 끝까지 돈 게 아니라 중간에 실패했으면 일부 목록으로 잘못 귀속하지 않게 실패로 알린다(호출 쪽은 wmic·PowerShell로 내려감)
                int lastError = Marshal.GetLastWin32Error();
                if (lastError != ERROR_NO_MORE_FILES)
                {
                    Console.Error.WriteLine("Process32Next failed: " + lastError);
                    return 1;
                }
            }
            finally
            {
                CloseHandle(snapshot);
            }

            using (Stream stdout = Console.OpenStandardOutput())
            {
                byte[] bytes = Encoding.ASCII.GetBytes(sb.ToString());
                stdout.Write(bytes, 0, bytes.Length);
            }
            return 0;
        }
    }
}
