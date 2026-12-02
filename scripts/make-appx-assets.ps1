# MSIX(appx) 타일·작업 표시줄 아이콘을 build/appx 에 그린다. 아이콘 모양을 바꿨을 때만 다시 실행하고 결과 PNG는 커밋한다.
# 사용: powershell -ExecutionPolicy Bypass -File scripts/make-appx-assets.ps1
#
# 왜 필요한가
# - build/appx 가 없으면 electron-builder가 자기 기본 에셋(Electron 로고)을 넣는다. 1.1.0까지 스토어판이 그랬다.
# - 셸은 plated 아이콘(그냥 Square44x44Logo)을 매니페스트 BackgroundColor 판 위에 얹는다. transparent면 그 판이
#   사용자 강조색이 되고, 색을 지정하면 그 색 사각형이 보인다. targetsize-N 마다 _altform-unplated(어두운 작업 표시줄)·
#   _altform-lightunplated(밝은 작업 표시줄)를 두면 판 없이 그린다.
# - 이 변형들은 resources.pri 가 있어야 셸이 찾는다. electron-builder는 파일명에 .targetsize-/.scale- 가 있으면
#   makepri 로 resources.pri 를 만들어 넣는다(AppxTarget.isScaledAssetsProvided). 별도 빌드 단계는 필요 없다.
#
# 모양은 assets/icon.png(256px)를 측정해 그대로 옮겼다: 짙은 남색 둥근 사각형 + 파랑·초록·보라 패널 3개.
# 마크 자체가 둥근 사각형이라 plated/unplated/lightunplated 세 변형은 같은 그림이고 바깥 모서리만 투명하다.
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot
$outDir = Join-Path $root 'build\appx'
New-Item -ItemType Directory -Force $outDir | Out-Null

function New-RoundedPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $r * 2
    $p.AddArc($x, $y, $d, $d, 180, 90)
    $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
    $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $p.CloseFigure()
    return $p
}

# 256 기준 좌표. icon.png 실측값(바깥 모서리 반경 ~51, 패널 반경 ~12)
function Draw-Mark([System.Drawing.Graphics]$g, [float]$ox, [float]$oy, [float]$s) {
    $g.SmoothingMode = 'AntiAlias'
    $g.PixelOffsetMode = 'HighQuality'
    $k = $s / 256.0
    $bg = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(26, 27, 38))
    $g.FillPath($bg, (New-RoundedPath $ox $oy $s $s (51 * $k)))
    $panels = @(
        @(32, 32, 84, 84, 122, 162, 247),
        @(132, 32, 92, 84, 158, 206, 106),
        @(32, 132, 192, 92, 187, 154, 247)
    )
    foreach ($p in $panels) {
        $b = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb($p[4], $p[5], $p[6]))
        $g.FillPath($b, (New-RoundedPath ($ox + $p[0] * $k) ($oy + $p[1] * $k) ($p[2] * $k) ($p[3] * $k) (12 * $k)))
    }
}

function Save-Png([int]$w, [int]$h, [string]$name, [float]$markScale = 1.0) {
    $bmp = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.Clear([System.Drawing.Color]::FromArgb(0, 0, 0, 0))
    $s = [Math]::Min($w, $h) * $markScale
    Draw-Mark $g (($w - $s) / 2) (($h - $s) / 2) $s
    $bmp.Save((Join-Path $outDir $name), [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
}

# 기본 + scale-200. 타일은 여백을 둬서 시작 메뉴 타일 안에서 꽉 차 보이지 않게 한다.
Save-Png 50 50 'StoreLogo.png'
Save-Png 100 100 'StoreLogo.scale-200.png'
Save-Png 44 44 'Square44x44Logo.png'
Save-Png 88 88 'Square44x44Logo.scale-200.png'
Save-Png 150 150 'Square150x150Logo.png' 0.66
Save-Png 300 300 'Square150x150Logo.scale-200.png' 0.66
Save-Png 310 150 'Wide310x150Logo.png' 0.66
Save-Png 620 300 'Wide310x150Logo.scale-200.png' 0.66

# 작업 표시줄·시작 메뉴 목록·Alt+Tab·설정 앱 목록이 쓰는 대상 크기 아이콘
foreach ($ts in 16, 24, 32, 48, 256) {
    foreach ($suffix in '', '_altform-unplated', '_altform-lightunplated') {
        Save-Png $ts $ts "Square44x44Logo.targetsize-$ts$suffix.png"
    }
}

Write-Output "appx assets: $outDir"
