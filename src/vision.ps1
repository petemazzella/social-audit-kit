# On-device OCR + face detection with Windows' built-in engines (Windows.Media.Ocr, Windows.Media.FaceAnalysis).
# Free and local, Windows 10/11. Runs under Windows PowerShell 5.1 (powershell.exe), which can load WinRT types.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File vision.ps1 <img1> [img2 ...]
# Output: JSON array [{path, text, faces}] on stdout, the same shape as vision.swift on a Mac.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
# Type-loading forms as used by the widely shared Windows OCR PowerShell snippets.
$null = [Windows.Foundation.IAsyncOperation`1, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.RandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Media.FaceAnalysis.FaceDetector, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]

# WinRT async -> .NET Task, then wait.
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function Await($op, [Type]$type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
  $null = $task.Wait(-1)
  return $task.Result
}

$ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $ocr) { $ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('en-US')) }
$faceDetector = $null
try {
  if ([Windows.Media.FaceAnalysis.FaceDetector]::IsSupported) {
    $faceDetector = Await ([Windows.Media.FaceAnalysis.FaceDetector]::CreateAsync()) ([Windows.Media.FaceAnalysis.FaceDetector])
  }
} catch { $faceDetector = $null }
$faceListType = [System.Collections.Generic.IList[Windows.Media.FaceAnalysis.DetectedFace]]

$out = @()
foreach ($p in $args) {
  try {
    $full = (Resolve-Path -LiteralPath $p).Path
    $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($full)) ([Windows.Storage.StorageFile])
    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])

    $text = ''
    if ($null -ne $ocr) {
      $result = Await ($ocr.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
      $text = (($result.Lines | ForEach-Object { $_.Text }) -join ' / ')
    }

    $faces = 0
    if ($null -ne $faceDetector) {
      $gray = [Windows.Graphics.Imaging.SoftwareBitmap]::Convert($bitmap, [Windows.Graphics.Imaging.BitmapPixelFormat]::Gray8)
      $found = Await ($faceDetector.DetectFacesAsync($gray)) $faceListType
      $area = [double]$bitmap.PixelWidth * [double]$bitmap.PixelHeight
      # Only count reasonably large faces (an on-camera presenter, not a crowd in the background).
      foreach ($f in $found) { if (($f.FaceBox.Width * $f.FaceBox.Height) / $area -gt 0.01) { $faces++ } }
    }
    $stream.Dispose()
    $out += [pscustomobject]@{ path = $p; text = $text; faces = $faces }
  } catch {
    $out += [pscustomobject]@{ path = $p; text = ''; faces = 0; error = $_.Exception.Message }
  }
}
ConvertTo-Json -InputObject @($out) -Compress
