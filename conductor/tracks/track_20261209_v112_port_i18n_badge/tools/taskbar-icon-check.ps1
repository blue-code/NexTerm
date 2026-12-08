# 스토어 appx의 작업 표시줄 아이콘 확인 — 1.1.1 때(review.md 7절)와 같은 방식.
# appx를 풀어 Identity 이름만 바꾼 뒤(스토어판과 겹치지 않게) 개발자 모드로 등록·실행하고 작업 표시줄을 캡처한다.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File taskbar-icon-check.ps1 -Appx <appx> -Out <png>
#
# 주의: 패키지 실행도 %APPDATA%\nexterm을 그대로 쓴다(1.1.0 확인 때 session.json을 덮은 적이 있다).
#       실행 전에 폴더 이름을 바꿔 두고, 끝나면 새로 생긴 폴더를 지우고 원래 이름으로 되돌린다.
param(
  [Parameter(Mandatory = $true)][string]$Appx,
  [Parameter(Mandatory = $true)][string]$Out,
  [string]$Name = '3067F945.NexTermIconCheck112',
  [int]$WaitSec = 15,
  # 패키지 실행이 남긴 main 로그를 지우기 전에 여기로 복사한다(도우미 경로 확인용)
  [string]$LogOut = ''
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System.Runtime.InteropServices;
public class Dpi { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }
'@
[Dpi]::SetProcessDPIAware() | Out-Null

$work = Join-Path $env:TEMP 'nexterm-iconcheck-112'
$userData = Join-Path $env:APPDATA 'nexterm'
$backup = Join-Path $env:APPDATA 'nexterm.bak-iconcheck112'
if (Test-Path $backup) { throw "이전 확인의 백업 폴더가 남아 있다: $backup (먼저 수동으로 되돌릴 것)" }

if (Test-Path $work) { Remove-Item $work -Recurse -Force }
[System.IO.Compression.ZipFile]::ExtractToDirectory((Resolve-Path $Appx).Path, $work)
# 서명·블록맵은 매니페스트를 고치면 맞지 않으므로 지운다(개발자 모드 Register는 없어도 된다)
Remove-Item (Join-Path $work 'AppxSignature.p7s') -ErrorAction SilentlyContinue
Remove-Item (Join-Path $work 'AppxBlockMap.xml') -ErrorAction SilentlyContinue
Remove-Item -LiteralPath (Join-Path $work '[Content_Types].xml') -ErrorAction SilentlyContinue
$manifest = Join-Path $work 'AppxManifest.xml'
$xml = [System.IO.File]::ReadAllText($manifest)
$xml = $xml.Replace('Name="3067F945.NexTerm"', "Name=`"$Name`"")
[System.IO.File]::WriteAllText($manifest, $xml)

# 화면 크기는 앱을 띄우기 전에 읽는다(띄운 뒤 읽다가 Bitmap 생성이 실패한 적이 있다)
$screen = [System.Windows.Forms.Screen]::PrimaryScreen
$bw = [int]$screen.Bounds.Width; $bx = [int]$screen.Bounds.X; $bBottom = [int]$screen.Bounds.Bottom
$h = [int]($bBottom - $screen.WorkingArea.Bottom)
if ($h -le 0) { $h = 72 }

$movedUserData = $false
$pkg = $null
try {
  if (Test-Path $userData) { Rename-Item $userData $backup; $movedUserData = $true }
  Add-AppxPackage -Register $manifest
  $pkg = Get-AppxPackage -Name $Name
  Start-Process "shell:AppsFolder\$($pkg.PackageFamilyName)!NexTerm"
  Start-Sleep -Seconds $WaitSec
  $running = @(Get-Process -Name NexTerm -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($work, [System.StringComparison]::OrdinalIgnoreCase) })
  Write-Output "NexTerm processes from package: $($running.Count)"

  # 작업 표시줄 = 화면 아래쪽에서 작업 영역을 뺀 띠. 캡처는 별도 프로세스에서 한다
  # (Add-AppxPackage를 부른 이 프로세스에서는 System.Drawing.Bitmap 생성이 null로 실패했다)
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'screen-grab.ps1') -X $bx -Y ($bBottom - $h) -W $bw -H $h -Out $Out
  Write-Output "taskbar saved: $Out (${bw}x$h)"
  Write-Output "package: $($pkg.PackageFullName)"
}
finally {
  Get-Process -Name NexTerm -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -and $_.Path.StartsWith($work, [System.StringComparison]::OrdinalIgnoreCase) } |
    Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 2
  if ($LogOut) {
    # MSIX는 원래 없던 AppData 폴더를 패키지 전용 LocalCache로 돌린다 — 두 곳 다 본다
    $logDirs = @((Join-Path $userData 'logs'))
    if ($pkg) { $logDirs += (Join-Path $env:LOCALAPPDATA "Packages\$($pkg.PackageFamilyName)\LocalCache\Roaming\nexterm\logs") }
    $logs = $logDirs | Where-Object { Test-Path $_ } | ForEach-Object { Get-ChildItem $_ -Filter *.log } | Get-Content -Encoding UTF8
    if ($logs) { $logs | Set-Content -Path $LogOut -Encoding UTF8 }
  }
  Get-AppxPackage -Name $Name | Remove-AppxPackage -ErrorAction SilentlyContinue
  if ($movedUserData) {
    if (Test-Path $userData) { Remove-Item $userData -Recurse -Force }
    Rename-Item $backup $userData
    Write-Output "userData restored: $userData"
  }
}
