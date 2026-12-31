param(
    [string]$OutputPath = "",
    [string]$SourcePng = "",
    [string]$OutputPng = ""
)

$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
if (-not $OutputPath) {
    $OutputPath = Join-Path $RootDir "core-cpp\resources\aether.ico"
}
if (-not $OutputPng) {
    $OutputPng = Join-Path $RootDir "ui\assets\aether-icon.png"
}
if (-not $SourcePng) {
    $candidateRoot = Join-Path $RootDir "Espeon.png"
    if (Test-Path $candidateRoot) {
        $SourcePng = $candidateRoot
    }
}

$OutDir = Split-Path -Parent $OutputPath
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null

$OutPngDir = Split-Path -Parent $OutputPng
New-Item -ItemType Directory -Path $OutPngDir -Force | Out-Null

Add-Type -AssemblyName System.Drawing

function Get-TightAlphaBounds {
    param([System.Drawing.Bitmap]$Bmp)

    $w = $Bmp.Width
    $h = $Bmp.Height
    $rect = New-Object System.Drawing.Rectangle(0, 0, $w, $h)
    $data = $Bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    try {
        $stride = $data.Stride
        $len = $stride * $h
        $buf = New-Object byte[] $len
        [System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $buf, 0, $len)

        $minX = $w
        $minY = $h
        $maxX = -1
        $maxY = -1
        $alphaThreshold = 8

        for ($y = 0; $y -lt $h; $y++) {
            $rowOffset = $y * $stride
            for ($x = 0; $x -lt $w; $x++) {
                $a = $buf[$rowOffset + ($x * 4) + 3]
                if ($a -gt $alphaThreshold) {
                    if ($x -lt $minX) { $minX = $x }
                    if ($x -gt $maxX) { $maxX = $x }
                    if ($y -lt $minY) { $minY = $y }
                    if ($y -gt $maxY) { $maxY = $y }
                }
            }
        }

        if ($maxX -lt $minX -or $maxY -lt $minY) {
            return New-Object System.Drawing.Rectangle(0, 0, $w, $h)
        }
        return New-Object System.Drawing.Rectangle($minX, $minY, ($maxX - $minX + 1), ($maxY - $minY + 1))
    } finally {
        $Bmp.UnlockBits($data)
    }
}

function New-ResizedIconBitmapFromSource {
    param(
        [System.Drawing.Bitmap]$SourceBmp,
        [System.Drawing.Rectangle]$Bounds,
        [int]$Size,
        [double]$PaddingRatio = 0.012
    )

    $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality

    $pad = $Size * $PaddingRatio
    $avail = $Size - (2.0 * $pad)
    $scale = [Math]::Min($avail / [double]$Bounds.Width, $avail / [double]$Bounds.Height)
    $drawW = $Bounds.Width * $scale
    $drawH = $Bounds.Height * $scale
    $destX = ($Size - $drawW) / 2.0
    $destY = ($Size - $drawH) / 2.0

    $destRect = New-Object System.Drawing.RectangleF([float]$destX, [float]$destY, [float]$drawW, [float]$drawH)
    $attrs = New-Object System.Drawing.Imaging.ImageAttributes
    $attrs.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)
    try {
        $g.DrawImage(
            $SourceBmp,
            [System.Drawing.Rectangle]::Round($destRect),
            $Bounds.X,
            $Bounds.Y,
            $Bounds.Width,
            $Bounds.Height,
            [System.Drawing.GraphicsUnit]::Pixel,
            $attrs
        )
    } finally {
        $attrs.Dispose()
        $g.Dispose()
    }
    return $bmp
}

function New-AetherBitmap {
    param([int]$Size)

    $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)

    # Small padding (1px at 40x40 scale) so anti-aliased edges never clip
    $pad = $Size * 0.04
    $scale = ($Size - 2.0 * $pad) / 40.0
    $g.TranslateTransform([float]$pad, [float]$pad)
    $g.ScaleTransform([float]$scale, [float]$scale)

    # Path 1 (top-left purple wing)
    $p1 = New-Object System.Drawing.Drawing2D.GraphicsPath
    $p1.AddLine(24, 0, 16, 0)
    $p1.AddLine(16, 0, 16, 12.0632)
    $p1.AddBezier(16, 12.0632, 15.9663, 14.2434, 14.1885, 16, 12.0005, 16)
    $p1.AddLine(12.0005, 16, 0, 16)
    $p1.AddLine(0, 16, 0, 24)
    $p1.AddLine(0, 24, 8.68629, 24)
    $p1.AddBezier(8.68629, 24, 10.808, 24, 12.8429, 23.1571, 14.3431, 21.6569)
    $p1.AddLine(14.3431, 21.6569, 21.6569, 14.3431)
    $p1.AddBezier(21.6569, 14.3431, 23.1571, 12.8429, 24, 10.808, 24, 8.68629)
    $p1.AddLine(24, 8.68629, 24, 0)
    $p1.CloseFigure()

    # Path 2 (bottom-right purple wing)
    $p2 = New-Object System.Drawing.Drawing2D.GraphicsPath
    $p2.AddLine(16, 40, 24, 40)
    $p2.AddLine(24, 40, 24, 27.9368)
    $p2.AddBezier(24, 27.9368, 24.0337, 25.7566, 25.8115, 24, 27.9995, 24)
    $p2.AddLine(27.9995, 24, 40, 24)
    $p2.AddLine(40, 24, 40, 16)
    $p2.AddLine(40, 16, 31.3137, 16)
    $p2.AddBezier(31.3137, 16, 29.192, 16, 27.1571, 16.8429, 25.6569, 18.3431)
    $p2.AddLine(25.6569, 18.3431, 18.3431, 25.6569)
    $p2.AddBezier(18.3431, 25.6569, 16.8429, 27.1571, 16, 29.192, 16, 31.3137)
    $p2.AddLine(16, 31.3137, 16, 40)
    $p2.CloseFigure()

    $y1 = [float]-0.997096
    $y2 = [float]40.0
    $clampPos = [float]((33.7931 - (-0.997096)) / (40.0 - (-0.997096)))

    $brush1 = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.PointF(20, $y1)),
        (New-Object System.Drawing.PointF(20, $y2)),
        [System.Drawing.ColorTranslator]::FromHtml("#D8B4FE"),
        [System.Drawing.ColorTranslator]::FromHtml("#8B5CF6")
    )
    $blend1 = New-Object System.Drawing.Drawing2D.ColorBlend(3)
    $blend1.Colors = @(
        [System.Drawing.ColorTranslator]::FromHtml("#D8B4FE"),
        [System.Drawing.ColorTranslator]::FromHtml("#8B5CF6"),
        [System.Drawing.ColorTranslator]::FromHtml("#8B5CF6")
    )
    $blend1.Positions = @([float]0.0, $clampPos, [float]1.0)
    $brush1.InterpolationColors = $blend1

    $brush2 = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.PointF(20, $y1)),
        (New-Object System.Drawing.PointF(20, $y2)),
        [System.Drawing.ColorTranslator]::FromHtml("#7C3AED"),
        [System.Drawing.ColorTranslator]::FromHtml("#4C1D95")
    )
    $blend2 = New-Object System.Drawing.Drawing2D.ColorBlend(3)
    $blend2.Colors = @(
        [System.Drawing.ColorTranslator]::FromHtml("#7C3AED"),
        [System.Drawing.ColorTranslator]::FromHtml("#4C1D95"),
        [System.Drawing.ColorTranslator]::FromHtml("#4C1D95")
    )
    $blend2.Positions = @([float]0.0, $clampPos, [float]1.0)
    $brush2.InterpolationColors = $blend2

    $g.FillPath($brush1, $p1)
    $g.FillPath($brush2, $p2)

    $brush1.Dispose()
    $brush2.Dispose()
    $p1.Dispose()
    $p2.Dispose()
    $g.Dispose()
    return $bmp
}

function ConvertTo-DibBytes {
    param([System.Drawing.Bitmap]$Bmp)

    $w = $Bmp.Width
    $h = $Bmp.Height
    $ms = New-Object System.IO.MemoryStream
    $bw = New-Object System.IO.BinaryWriter($ms)

    # BITMAPINFOHEADER (40 bytes)
    $bw.Write([UInt32]40)
    $bw.Write([Int32]$w)
    $bw.Write([Int32]($h * 2)) # XOR + AND height
    $bw.Write([UInt16]1)
    $bw.Write([UInt16]32)
    $bw.Write([UInt32]0) # BI_RGB
    $bw.Write([UInt32]($w * $h * 4))
    $bw.Write([Int32]0)
    $bw.Write([Int32]0)
    $bw.Write([UInt32]0)
    $bw.Write([UInt32]0)

    # Bottom-up BGRA pixel rows
    for ($y = $h - 1; $y -ge 0; $y--) {
        for ($x = 0; $x -lt $w; $x++) {
            $c = $Bmp.GetPixel($x, $y)
            $bw.Write([Byte]$c.B)
            $bw.Write([Byte]$c.G)
            $bw.Write([Byte]$c.R)
            $bw.Write([Byte]$c.A)
        }
    }

    # AND mask (1bpp, row padded to 4 bytes, all 0 since alpha channel defines transparency)
    $andRowStride = [int]([Math]::Ceiling($w / 32.0) * 4)
    $andBytes = New-Object byte[] ($andRowStride * $h)
    $bw.Write($andBytes)

    $bw.Flush()
    $result = $ms.ToArray()
    $bw.Dispose()
    $ms.Dispose()
    return ,$result
}

$sizes = @(16, 24, 32, 48, 64, 256)
$entries = @()
$useSource = $false
$sourceBmp = $null
$sourceBounds = $null

if ($SourcePng -and (Test-Path $SourcePng)) {
    $rawImg = [System.Drawing.Image]::FromFile((Resolve-Path $SourcePng).Path)
    try {
        $sourceBmp = New-Object System.Drawing.Bitmap($rawImg.Width, $rawImg.Height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
        $sg = [System.Drawing.Graphics]::FromImage($sourceBmp)
        $sg.Clear([System.Drawing.Color]::Transparent)
        $sg.DrawImage($rawImg, 0, 0, $rawImg.Width, $rawImg.Height)
        $sg.Dispose()
        $sourceBounds = Get-TightAlphaBounds -Bmp $sourceBmp
        $useSource = $true
        Write-Host "[Aether] Using source PNG: $SourcePng ($($rawImg.Width)x$($rawImg.Height), bounds=$($sourceBounds.X),$($sourceBounds.Y) $($sourceBounds.Width)x$($sourceBounds.Height))"
    } finally {
        $rawImg.Dispose()
    }
}

try {
    foreach ($sz in $sizes) {
        if ($useSource) {
            $bmp = New-ResizedIconBitmapFromSource -SourceBmp $sourceBmp -Bounds $sourceBounds -Size $sz -PaddingRatio 0.012
        } else {
            $bmp = New-AetherBitmap -Size $sz
        }
        try {
            if ($sz -eq 256) {
                $bmp.Save($OutputPng, [System.Drawing.Imaging.ImageFormat]::Png)
                $pngMs = New-Object System.IO.MemoryStream
                $bmp.Save($pngMs, [System.Drawing.Imaging.ImageFormat]::Png)
                $bytes = $pngMs.ToArray()
                $pngMs.Dispose()
            } else {
                $bytes = ConvertTo-DibBytes -Bmp $bmp
            }
            $entries += [PSCustomObject]@{
                Size = $sz
                Data = [byte[]]$bytes
            }
        } finally {
            $bmp.Dispose()
        }
    }
} finally {
    if ($sourceBmp) { $sourceBmp.Dispose() }
}

$outMs = New-Object System.IO.MemoryStream
$writer = New-Object System.IO.BinaryWriter($outMs)

# ICONDIR
$writer.Write([UInt16]0)
$writer.Write([UInt16]1)
$writer.Write([UInt16]$entries.Count)

$offset = 6 + (16 * $entries.Count)
foreach ($entry in $entries) {
    $dimByte = if ($entry.Size -ge 256) { [Byte]0 } else { [Byte]$entry.Size }
    $writer.Write($dimByte)
    $writer.Write($dimByte)
    $writer.Write([Byte]0)
    $writer.Write([Byte]0)
    $writer.Write([UInt16]1)
    $writer.Write([UInt16]32)
    $writer.Write([UInt32]$entry.Data.Length)
    $writer.Write([UInt32]$offset)
    $offset += $entry.Data.Length
}

foreach ($entry in $entries) {
    [byte[]]$raw = $entry.Data
    $writer.Write($raw, 0, $raw.Length)
}

$writer.Flush()
[System.IO.File]::WriteAllBytes($OutputPath, $outMs.ToArray())
$writer.Dispose()
$outMs.Dispose()

Write-Host "[Aether] Generated multi-resolution icon ($($sizes -join ', ')) -> $OutputPath"
Write-Host "[Aether] Generated 256x256 PNG icon -> $OutputPng"
