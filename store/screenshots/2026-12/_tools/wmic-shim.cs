// 스토어 스크린숏 전용 wmic 대역. 최신 Windows 11에서는 wmic가 기본 제거돼 NexTerm 포트 감지
// (port-scanner-service.ts의 'wmic process get ProcessId,ParentProcessId /format:csv')가 비어 버린다.
// 촬영 PC에서만 같은 CSV를 CIM(Win32_Process)으로 만들어 준다. 출하 앱 수정은 별도 과제.
using System;
using System.Management;

class WmicShim
{
    static int Main(string[] args)
    {
        Console.WriteLine();
        Console.WriteLine("Node,ParentProcessId,ProcessId");
        using (var s = new ManagementObjectSearcher("SELECT ProcessId,ParentProcessId FROM Win32_Process"))
        {
            foreach (ManagementObject o in s.Get())
            {
                Console.WriteLine("DEMO,{0},{1}", o["ParentProcessId"], o["ProcessId"]);
            }
        }
        return 0;
    }
}
