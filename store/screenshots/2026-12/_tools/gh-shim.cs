// 스토어 스크린숏 전용 gh 대역. 실제 GitHub 계정 없이 사이드바 PR 번호를 보여 주려고 쓴다.
// 현재 폴더의 .git/demo-pr 파일(첫 줄 번호, 둘째 줄 제목)을 그대로 출력하고, 없으면 PR 없음(종료 코드 1).
using System;
using System.IO;

class GhShim
{
    static int Main(string[] args)
    {
        string f = Path.Combine(Path.Combine(Environment.CurrentDirectory, ".git"), "demo-pr");
        if (!File.Exists(f)) return 1;
        Console.Write(File.ReadAllText(f));
        return 0;
    }
}
