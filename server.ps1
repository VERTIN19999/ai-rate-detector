#requires -Version 5.1
<#
  文镜 · AI 率检测器 — 本地服务
  ------------------------------------------------------------
  · 仅监听 localhost，提供静态页面与 /api/proxy 代理（用于外部 API，避免浏览器 CORS 限制）
  · 静态页面注入一次性会话令牌；/api/proxy 需要 X-App-Token 请求头，防止其它网页滥用本机代理
  · 不记录请求正文与 API Key
  参数：
    -NoBrowser        不自动打开浏览器（测试用）
    -StartPort 5173   起始端口；若被占用自动尝试后续端口
#>
param(
  [switch]$NoBrowser,
  [switch]$NoReuse,
  [int]$StartPort = 5173
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
try { [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12 } catch { }

$Root = [System.IO.Path]::GetFullPath($PSScriptRoot).TrimEnd('\')
$Token = [Guid]::NewGuid().ToString('N')
$MaxBodyBytes = 3 * 1024 * 1024
$UpstreamTimeoutMs = 120000

$MimeTypes = @{
  '.html' = 'text/html; charset=utf-8'
  '.htm'  = 'text/html; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.js'   = 'text/javascript; charset=utf-8'
  '.mjs'  = 'text/javascript; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.svg'  = 'image/svg+xml; charset=utf-8'
  '.png'  = 'image/png'
  '.jpg'  = 'image/jpeg'
  '.jpeg' = 'image/jpeg'
  '.ico'  = 'image/x-icon'
  '.txt'  = 'text/plain; charset=utf-8'
  '.md'   = 'text/markdown; charset=utf-8'
  '.woff2' = 'font/woff2'
}

function Write-Bytes {
  param($Context, [byte[]]$Bytes, [string]$ContentType, [int]$StatusCode = 200)
  $res = $Context.Response
  $res.StatusCode = $StatusCode
  $res.ContentType = $ContentType
  $res.ContentLength64 = $Bytes.Length
  $res.Headers['X-Content-Type-Options'] = 'nosniff'
  $res.Headers['Referrer-Policy'] = 'no-referrer'
  $res.Headers['Cache-Control'] = 'no-store'
  if ($Context.Request.HttpMethod -ne 'HEAD') {
    $res.OutputStream.Write($Bytes, 0, $Bytes.Length)
  }
  $res.OutputStream.Close()
}

function Write-Json {
  param($Context, $Object, [int]$StatusCode = 200)
  $json = $Object | ConvertTo-Json -Depth 8 -Compress
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  Write-Bytes -Context $Context -Bytes $bytes -ContentType 'application/json; charset=utf-8' -StatusCode $StatusCode
}

function Write-ErrorJson {
  param($Context, [string]$Code, [string]$Message, [int]$StatusCode = 400)
  Write-Json -Context $Context -Object @{ error = @{ code = $Code; message = $Message } } -StatusCode $StatusCode
}

$DataDir = [System.IO.Path]::Combine($Root, '.wenjing-data')
$SettingsFile = [System.IO.Path]::Combine($DataDir, 'api-config.json')
$MaxSettingsChars = 131072

function Get-StoredSettings {
  if (-not [System.IO.File]::Exists($SettingsFile)) { return $null }
  try {
    $raw = [System.IO.File]::ReadAllText($SettingsFile, [System.Text.Encoding]::UTF8)
    if (-not $raw -or -not $raw.Trim()) { return $null }
    $obj = $raw | ConvertFrom-Json
    if ($null -eq $obj) { return $null }
    return $obj
  } catch {
    return $null
  }
}

function Save-StoredSettings {
  param([string]$Json)
  if (-not [System.IO.Directory]::Exists($DataDir)) {
    [System.IO.Directory]::CreateDirectory($DataDir) | Out-Null
  }
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  $tmp = $SettingsFile + '.tmp'
  [System.IO.File]::WriteAllText($tmp, $Json, $utf8NoBom)
  if ([System.IO.File]::Exists($SettingsFile)) {
    [System.IO.File]::Delete($SettingsFile)
  }
  [System.IO.File]::Move($tmp, $SettingsFile)
}

function Read-RequestBody {
  param($Context)
  if ($Context.Request.ContentLength64 -gt $MaxBodyBytes) {
    throw [System.IO.InvalidDataException]::new('请求体过大（上限 3 MB）。')
  }
  $ms = New-Object System.IO.MemoryStream
  $Context.Request.InputStream.CopyTo($ms)
  $bytes = $ms.ToArray()
  $ms.Dispose()
  if ($bytes.Length -gt $MaxBodyBytes) {
    throw [System.IO.InvalidDataException]::new('请求体过大（上限 3 MB）。')
  }
  return [System.Text.Encoding]::UTF8.GetString($bytes)
}

function Invoke-Upstream {
  param([string]$Url, [string]$Method, $Headers, [string]$Body)

  $uri = $null
  try { $uri = New-Object System.Uri($Url) } catch { throw [System.ArgumentException]::new('目标地址不是合法的 URL。') }
  if (@('http', 'https') -notcontains $uri.Scheme.ToLowerInvariant()) {
    throw [System.ArgumentException]::new('只允许代理 http:// 或 https:// 地址。')
  }
  if (-not $uri.Host) { throw [System.ArgumentException]::new('目标地址缺少主机名。') }

  $req = [System.Net.HttpWebRequest]::Create($uri)
  $req.Method = 'POST'
  $req.Timeout = $UpstreamTimeoutMs
  $req.ReadWriteTimeout = $UpstreamTimeoutMs
  $req.UserAgent = 'WenJing-AI-Rate-Detector/1.0'
  $req.AllowAutoRedirect = $true
  try {
    $req.AutomaticDecompression = [System.Net.DecompressionMethods]::GZip -bor [System.Net.DecompressionMethods]::Deflate
  } catch { }

  $contentType = 'application/json'
  $blocked = @('host', 'content-length', 'connection', 'transfer-encoding', 'expect', 'content-type', 'proxy-connection', 'upgrade')
  if ($Headers) {
    foreach ($prop in $Headers.PSObject.Properties) {
      $name = [string]$prop.Name
      $value = [string]$prop.Value
      if (-not $name -or $blocked -contains $name.ToLowerInvariant()) {
        if ($name -and $name.ToLowerInvariant() -eq 'content-type' -and $value) { $contentType = $value }
        continue
      }
      if ($name -notmatch '^[A-Za-z0-9\-]+$') { continue }
      try {
        $req.Headers.Add($name, $value)
      } catch {
        # 少数受限 Header 无法通过 Headers.Add 设置；忽略它们而不是让整个请求失败
      }
    }
  }
  $req.ContentType = $contentType

  $bodyBytes = [System.Text.Encoding]::UTF8.GetBytes($Body)
  $req.ContentLength = $bodyBytes.Length
  $reqStream = $req.GetRequestStream()
  $reqStream.Write($bodyBytes, 0, $bodyBytes.Length)
  $reqStream.Close()

  $status = 0
  $respBody = ''
  try {
    $resp = [System.Net.HttpWebResponse]$req.GetResponse()
    try {
      $status = [int]$resp.StatusCode
      $reader = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
      $respBody = $reader.ReadToEnd()
      $reader.Close()
    } finally {
      $resp.Close()
    }
  } catch [System.Net.WebException] {
    $webResp = $_.Exception.Response
    if ($webResp -ne $null) {
      $resp = [System.Net.HttpWebResponse]$webResp
      try {
        $status = [int]$resp.StatusCode
        $reader = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
        $respBody = $reader.ReadToEnd()
        $reader.Close()
      } finally {
        $resp.Close()
      }
    } else {
      $reason = $_.Exception.Message
      if ($_.Exception.Status -eq [System.Net.WebExceptionStatus]::Timeout) { $reason = '请求上游服务超时（120 秒）。' }
      throw [System.Net.WebException]::new($reason, $_.Exception.Status)
    }
  }
  return @{ status = $status; ok = ($status -ge 200 -and $status -lt 300); body = $respBody }
}

function Get-HeaderValue {
  param($Context, [string]$Name)
  try { return [string]$Context.Request.Headers[$Name] } catch { return '' }
}

function Test-StaticAllowed {
  param([string]$FullPath)
  $indexPath = [System.IO.Path]::Combine($Root, 'index.html')
  $assetsDir = [System.IO.Path]::Combine($Root, 'assets') + [System.IO.Path]::DirectorySeparatorChar
  if ([string]::Equals($FullPath, $indexPath, [System.StringComparison]::OrdinalIgnoreCase)) { return $true }
  if ($FullPath.StartsWith($assetsDir, [System.StringComparison]::OrdinalIgnoreCase)) { return $true }
  return $false
}

function Handle-StaticRequest {
  param($Context)
  $method = $Context.Request.HttpMethod
  if ($method -ne 'GET' -and $method -ne 'HEAD') {
    Write-ErrorJson -Context $Context -Code 'method_not_allowed' -Message '静态资源只支持 GET / HEAD。' -StatusCode 405
    return
  }
  $rawPath = $Context.Request.Url.AbsolutePath
  try { $decoded = [System.Uri]::UnescapeDataString($rawPath) } catch { $decoded = $rawPath }
  if ($decoded -eq '/' -or $decoded -eq '') { $decoded = '/index.html' }
  if ($decoded -match '\\.\\.' -or $decoded.IndexOf([char]0) -ge 0) {
    Write-ErrorJson -Context $Context -Code 'bad_path' -Message '非法路径。' -StatusCode 400
    return
  }
  $relative = $decoded.TrimStart('/').Replace('/', '\')
  $full = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($Root, $relative))
  if (-not (Test-StaticAllowed -FullPath $full)) {
    Write-ErrorJson -Context $Context -Code 'not_found' -Message '资源不存在。' -StatusCode 404
    return
  }
  if (-not [System.IO.File]::Exists($full)) {
    Write-ErrorJson -Context $Context -Code 'not_found' -Message '资源不存在。' -StatusCode 404
    return
  }
  $ext = [System.IO.Path]::GetExtension($full).ToLowerInvariant()
  $mime = $MimeTypes[$ext]
  if (-not $mime) { $mime = 'application/octet-stream' }

  if ([string]::Equals($full, [System.IO.Path]::Combine($Root, 'index.html'), [System.StringComparison]::OrdinalIgnoreCase)) {
    $html = [System.IO.File]::ReadAllText($full, [System.Text.Encoding]::UTF8)
    $html = $html.Replace('__APP_TOKEN__', $Token)
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($html)
    Write-Bytes -Context $Context -Bytes $bytes -ContentType 'text/html; charset=utf-8' -StatusCode 200
  } else {
    $bytes = [System.IO.File]::ReadAllBytes($full)
    Write-Bytes -Context $Context -Bytes $bytes -ContentType $mime -StatusCode 200
  }
}

function Handle-ApiRequest {
  param($Context)
  $path = $Context.Request.Url.AbsolutePath
  $method = $Context.Request.HttpMethod

  if ($path -eq '/api/health') {
    Write-Json -Context $Context -Object @{ ok = $true; name = 'wenjing'; version = '1.0.0'; features = @('proxy', 'settings') } -StatusCode 200
    return
  }

  if ($path -eq '/api/settings') {
    $provided = Get-HeaderValue -Context $Context -Name 'X-App-Token'
    if (-not $provided -or $provided -ne $Token) {
      Write-ErrorJson -Context $Context -Code 'forbidden' -Message '本地会话令牌无效。请刷新页面（通过启动脚本打开）后重试。' -StatusCode 403
      return
    }
    if ($method -eq 'GET') {
      $stored = Get-StoredSettings
      if ($null -eq $stored) {
        Write-Json -Context $Context -Object @{ ok = $true; exists = $false } -StatusCode 200
      } else {
        Write-Json -Context $Context -Object @{ ok = $true; exists = $true; settings = $stored } -StatusCode 200
      }
      return
    }
    if ($method -eq 'POST') {
      try { $raw = Read-RequestBody -Context $Context }
      catch [System.IO.InvalidDataException] {
        Write-ErrorJson -Context $Context -Code 'payload_too_large' -Message $_.Exception.Message -StatusCode 413
        return
      }
      $payload = $null
      try { $payload = $raw | ConvertFrom-Json } catch {
        Write-ErrorJson -Context $Context -Code 'bad_json' -Message '保存配置失败：请求不是合法 JSON。' -StatusCode 400
        return
      }
      if ($null -eq $payload -or $null -eq $payload.settings) {
        Write-ErrorJson -Context $Context -Code 'bad_request' -Message '保存配置失败：缺少 settings 字段。' -StatusCode 400
        return
      }
      $settingsJson = $payload.settings | ConvertTo-Json -Depth 10 -Compress
      if ($settingsJson.Length -gt $MaxSettingsChars) {
        Write-ErrorJson -Context $Context -Code 'payload_too_large' -Message '配置内容过大，未保存。' -StatusCode 413
        return
      }
      try {
        Save-StoredSettings -Json $settingsJson
        Write-Json -Context $Context -Object @{ ok = $true } -StatusCode 200
      } catch {
        Write-ErrorJson -Context $Context -Code 'save_failed' -Message ('写入本机配置文件失败：' + $_.Exception.Message) -StatusCode 500
      }
      return
    }
    Write-ErrorJson -Context $Context -Code 'method_not_allowed' -Message '配置接口只支持 GET / POST。' -StatusCode 405
    return
  }

  if ($path -eq '/api/proxy') {
    if ($method -ne 'POST') {
      Write-ErrorJson -Context $Context -Code 'method_not_allowed' -Message '代理只支持 POST。' -StatusCode 405
      return
    }
    $provided = Get-HeaderValue -Context $Context -Name 'X-App-Token'
    if (-not $provided -or $provided -ne $Token) {
      Write-ErrorJson -Context $Context -Code 'forbidden' -Message '本地会话令牌无效。请刷新页面（通过启动脚本打开）后重试。' -StatusCode 403
      return
    }
    $raw = $null
    try { $raw = Read-RequestBody -Context $Context }
    catch [System.IO.InvalidDataException] {
      Write-ErrorJson -Context $Context -Code 'payload_too_large' -Message $_.Exception.Message -StatusCode 413
      return
    }
    $payload = $null
    try { $payload = $raw | ConvertFrom-Json } catch {
      Write-ErrorJson -Context $Context -Code 'bad_json' -Message '本机代理收到的不是合法 JSON。' -StatusCode 400
      return
    }
    if (-not $payload -or -not $payload.url) {
      Write-ErrorJson -Context $Context -Code 'bad_request' -Message '缺少目标 url。' -StatusCode 400
      return
    }
    $targetUrl = [string]$payload.url
    $targetMethod = 'POST'
    $targetBody = ''
    if ($null -ne $payload.body) { $targetBody = [string]$payload.body }
    try {
      $result = Invoke-Upstream -Url $targetUrl -Method $targetMethod -Headers $payload.headers -Body $targetBody
      Write-Json -Context $Context -Object $result -StatusCode 200
    } catch [System.ArgumentException] {
      Write-ErrorJson -Context $Context -Code 'bad_target' -Message $_.Exception.Message -StatusCode 400
    } catch [System.Net.WebException] {
      Write-ErrorJson -Context $Context -Code 'upstream_unreachable' -Message ('无法连接上游服务：' + $_.Exception.Message) -StatusCode 502
    } catch {
      Write-ErrorJson -Context $Context -Code 'upstream_error' -Message ('请求上游服务失败：' + $_.Exception.Message) -StatusCode 502
    }
    return
  }

  Write-ErrorJson -Context $Context -Code 'not_found' -Message '接口不存在。' -StatusCode 404
}

# ---------------------------------------------------------------------------
# 启动：若已有文镜实例在运行，直接复用（保持同一 origin，避免 localStorage 因端口变化而“丢失”）
# ---------------------------------------------------------------------------
$existingUrl = $null
if (-not $NoReuse) {
  for ($p = $StartPort; $p -lt ($StartPort + 5); $p++) {
    try {
      $probe = [System.Net.HttpWebRequest]::Create("http://localhost:$p/api/health")
      $probe.Method = 'GET'
      $probe.Timeout = 250
      $probe.ReadWriteTimeout = 250
      $probe.Proxy = $null
      $resp = [System.Net.HttpWebResponse]$probe.GetResponse()
      try {
        if ([int]$resp.StatusCode -eq 200) {
          $reader = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
          $body = $reader.ReadToEnd()
          $reader.Close()
          try {
            $j = $body | ConvertFrom-Json
            # 仅复用支持 /api/settings 的新版实例；旧版实例（5173 上未关闭的旧进程）会被跳过，
            # 这样升级后再次双击启动脚本会自动顺延到下一个端口并启用本机配置保存。
            $hasSettings = $false
            if ($j.features) { $hasSettings = @($j.features) -contains 'settings' }
            if ($j.ok -eq $true -and $j.name -eq 'wenjing' -and $hasSettings) {
              $existingUrl = "http://localhost:$p/"
              break
            }
          } catch { }
        }
      } finally {
        $resp.Close()
      }
    } catch { }
  }
}

if ($existingUrl) {
  Write-Host ''
  Write-Host '  文镜本地服务已经在运行：' -ForegroundColor Green -NoNewline
  Write-Host $existingUrl
  Write-Host '  已复用现有实例（不会新开端口，API 配置保持在同一来源）。'
  if (-not $NoBrowser) {
    try { Start-Process $existingUrl | Out-Null } catch { Write-Host "  请手动在浏览器打开：$existingUrl" -ForegroundColor Yellow }
  }
  exit 0
}

$listener = $null
$port = 0
for ($p = $StartPort; $p -lt ($StartPort + 25); $p++) {
  $candidate = $null
  try {
    $candidate = New-Object System.Net.HttpListener
    $candidate.Prefixes.Add("http://localhost:$p/")
    $candidate.Start()
    $listener = $candidate
    $port = $p
    break
  } catch {
    try { if ($candidate) { $candidate.Close() } } catch { }
  }
}

if (-not $listener) {
  Write-Host ''
  Write-Host '无法启动本地服务：端口被占用或 HttpListener 不可用。' -ForegroundColor Red
  Write-Host "请尝试关闭占用端口的程序，或执行：powershell -ExecutionPolicy Bypass -File server.ps1 -StartPort 6000" -ForegroundColor Yellow
  exit 1
}

$url = "http://localhost:$port/"
Write-Host ''
Write-Host '  文镜 · AI 率检测器' -ForegroundColor Green
Write-Host "  本地地址：$url"
Write-Host '  本地引擎：完全离线；外部 API：经 /api/proxy 转发（不记录正文与密钥）'
Write-Host '  关闭本窗口或按 Ctrl+C 即可停止服务。'
Write-Host ''

if (-not $NoBrowser) {
  try { Start-Process $url | Out-Null } catch { Write-Host "  请手动在浏览器打开：$url" -ForegroundColor Yellow }
}

try {
  while ($listener.IsListening) {
    $ctx = $null
    try { $ctx = $listener.GetContext() } catch { break }
    try {
      $reqPath = $ctx.Request.Url.AbsolutePath
      if ($reqPath.StartsWith('/api/')) {
        Handle-ApiRequest -Context $ctx
      } else {
        Handle-StaticRequest -Context $ctx
      }
    } catch {
      try {
        Write-ErrorJson -Context $ctx -Code 'internal_error' -Message ('本机服务内部错误：' + $_.Exception.Message) -StatusCode 500
      } catch { }
    } finally {
      try { if ($ctx) { $ctx.Response.Close() } } catch { }
    }
  }
} finally {
  try { $listener.Stop(); $listener.Close() } catch { }
}
