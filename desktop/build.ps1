#requires -Version 5.1
<#
  文镜桌面版 · 原生 C# 宿主打包脚本（无需 Python / PyInstaller）
  ------------------------------------------------------------
  依赖：
    · .NET Framework 4.x 自带的 csc.exe（C# 5）
    · native\sdk 下已放好的 WebView2 SDK 1.0.3856.49（Core / WinForms / WebView2Loader x64）
    · web\assets\app.ico（exe 图标）
  产物：
    dist\WenJingNative.exe  —— 单文件原生宿主（约 1 MB），再改名为 文镜AI率检测器.exe
#>
param(
  [switch]$KeepAsciiName
)

$ErrorActionPreference = 'Stop'
$Proj = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Proj

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $csc)) { throw "找不到 csc.exe：$csc" }

$sdk = Join-Path $Proj 'native\sdk'
$core = Join-Path $sdk 'Microsoft.Web.WebView2.Core.dll'
$wf = Join-Path $sdk 'Microsoft.Web.WebView2.WinForms.dll'
$loader = Join-Path $sdk 'WebView2Loader.dll'
foreach ($f in @($core, $wf, $loader)) { if (-not (Test-Path -LiteralPath $f)) { throw "缺少 WebView2 SDK 文件：$f" } }

$webIndex = Join-Path $Proj 'web\index.html'
$assetsDir = Join-Path $Proj 'web\assets'
$icon = Join-Path $assetsDir 'app.ico'
$manifest = Join-Path $Proj 'native\app.manifest'
$source = Join-Path $Proj 'native\WenJingDesktop.cs'
$dist = Join-Path $Proj 'dist'
New-Item -ItemType Directory -Force -Path $dist | Out-Null
$outAscii = Join-Path $dist 'WenJingNative.exe'

$resArgs = New-Object System.Collections.Generic.List[string]
$resArgs.Add("/resource:$webIndex,web.index.html")
Get-ChildItem -LiteralPath $assetsDir -File | Sort-Object Name | ForEach-Object {
  $resArgs.Add("/resource:$($_.FullName),web.assets.$($_.Name)")
}
$resArgs.Add("/resource:$core,sdk.Microsoft.Web.WebView2.Core.dll")
$resArgs.Add("/resource:$wf,sdk.Microsoft.Web.WebView2.WinForms.dll")
$resArgs.Add("/resource:$loader,sdk.WebView2Loader.dll")

$refs = @(
  'System.dll', 'System.Core.dll', 'System.Windows.Forms.dll', 'System.Drawing.dll',
  'System.Web.Extensions.dll', 'System.Xml.dll', 'System.Runtime.Serialization.dll'
) | ForEach-Object { "/r:$_" }

$args = @(
  '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/debug-', '/warn:4',
  "/win32icon:$icon", "/win32manifest:$manifest", "/out:$outAscii"
) + $refs + @("/r:$core", "/r:$wf") + $resArgs.ToArray() + @($source)

Write-Host '[1/2] 编译原生宿主（C# / .NET Framework 4.x）…'
& $csc @args
if ($LASTEXITCODE -ne 0) { throw 'C# 编译失败' }
if (-not (Test-Path -LiteralPath $outAscii)) { throw '未生成 WenJingNative.exe' }

if (-not $KeepAsciiName) {
  $cn = Join-Path $dist '文镜AI率检测器.exe'
  $legacyDir = Join-Path $Proj 'legacy-python'
  if ((Test-Path -LiteralPath $cn) -and -not (Test-Path -LiteralPath (Join-Path $legacyDir '文镜AI率检测器-python版.exe'))) {
    New-Item -ItemType Directory -Force -Path $legacyDir | Out-Null
    Move-Item -LiteralPath $cn -Destination (Join-Path $legacyDir '文镜AI率检测器-python版.exe') -Force
  }
  Move-Item -LiteralPath $outAscii -Destination $cn -Force
}

Write-Host '[2/2] 完成：'
Get-ChildItem -LiteralPath $dist -Filter '*.exe' | ForEach-Object {
  Write-Host ("  {0}  ({1:N2} MB)" -f $_.FullName, ($_.Length / 1MB))
}
