# Renders the SXshot app icon (1024x1024 PNG): blue rounded square with a
# white camera-shutter / crop-frame motif. Used as input for `tauri icon`.
Add-Type -AssemblyName System.Drawing

$size = 1024
$bmp = New-Object System.Drawing.Bitmap($size, $size)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.Clear([System.Drawing.Color]::Transparent)

function RoundRect([System.Drawing.Graphics]$g, [System.Drawing.Brush]$brush, $x, $y, $w, $h, $r) {
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $r * 2
    $path.AddArc($x, $y, $d, $d, 180, 90)
    $path.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $path.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
    $path.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    $g.FillPath($brush, $path)
    $path.Dispose()
}

# Background: vertical blue gradient, rounded square.
$rect = New-Object System.Drawing.Rectangle(0, 0, $size, $size)
$bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    $rect,
    [System.Drawing.Color]::FromArgb(255, 64, 140, 255),
    [System.Drawing.Color]::FromArgb(255, 22, 82, 240),
    [System.Drawing.Drawing2D.LinearGradientMode]::Vertical)
RoundRect $g $bgBrush 28 28 ($size-56) ($size-56) 220

# Crop-frame corners (white, like a viewfinder) — SXshot's "region" motif.
$white = [System.Drawing.Brushes]::White
$t = 58      # thickness
$len = 250   # arm length
$m = 200     # margin from edge
# top-left
RoundRect $g $white $m $m $len $t ($t/2)
RoundRect $g $white $m $m $t $len ($t/2)
# top-right
RoundRect $g $white ($size-$m-$len) $m $len $t ($t/2)
RoundRect $g $white ($size-$m-$t) $m $t $len ($t/2)
# bottom-left
RoundRect $g $white $m ($size-$m-$t) $len $t ($t/2)
RoundRect $g $white $m ($size-$m-$len) $t $len ($t/2)
# bottom-right
RoundRect $g $white ($size-$m-$len) ($size-$m-$t) $len $t ($t/2)
RoundRect $g $white ($size-$m-$t) ($size-$m-$len) $t $len ($t/2)

# Center dot (capture button).
$dotBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
$g.FillEllipse($dotBrush, ($size/2 - 110), ($size/2 - 110), 220, 220)
$innerBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 22, 82, 240))
$g.FillEllipse($innerBrush, ($size/2 - 62), ($size/2 - 62), 124, 124)

$g.Dispose()
$out = Join-Path $PSScriptRoot "app-icon.png"
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Host "Icon written to $out"
