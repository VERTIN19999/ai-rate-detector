// 文镜 · AI 率检测器（Windows 桌面版）— C# 原生宿主
// 编译：csc.exe（.NET Framework 4.x，C# 5）；依赖：WebView2 SDK（已嵌入 exe）
// 功能：单实例唤醒、轻量启动画面、WebView2 窗口、内嵌 HTTP 服务（静态页面/设置/代理）、
//      DPAPI 加密配置、自定义标题栏 / 拖拉缩放 / 最大化到工作区、DWM 圆角。
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace WenJingDesktop
{
    internal static class Res
    {
        private static readonly Assembly Asm = Assembly.GetExecutingAssembly();

        public static byte[] Bytes(string name)
        {
            using (Stream s = Asm.GetManifestResourceStream(name))
            {
                if (s == null) return null;
                using (MemoryStream ms = new MemoryStream())
                {
                    s.CopyTo(ms);
                    return ms.ToArray();
                }
            }
        }

        public static string Text(string name)
        {
            byte[] b = Bytes(name);
            return b == null ? null : Encoding.UTF8.GetString(b);
        }
    }

    internal static class AppPaths
    {
        public static readonly string DataDir = EnsureDir(
            !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("WENJING_DATA_DIR"))
                ? Environment.GetEnvironmentVariable("WENJING_DATA_DIR")
                : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "WenJing"));
        public static readonly string SettingsFile = Path.Combine(DataDir, "api-config.json");
        public static readonly string RuntimeLog = Path.Combine(DataDir, "desktop-runtime.log");
        public static readonly string ErrorLog = Path.Combine(DataDir, "desktop-error.log");
        public static readonly string WebViewDataDir = Path.Combine(DataDir, "webview-data");

        private static string EnsureDir(string dir)
        {
            try { Directory.CreateDirectory(dir); } catch { }
            return dir;
        }

        public static void WriteRuntimeLog(string text)
        {
            try { File.WriteAllText(RuntimeLog, text, new UTF8Encoding(false)); } catch { }
        }

        public static void LogRuntime(string line)
        {
            try { File.AppendAllText(RuntimeLog, line + "\r\n", new UTF8Encoding(false)); } catch { }
        }

        public static void LogError(string message)
        {
            try
            {
                string entry = "\r\n[" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "] " + message + "\r\n";
                File.AppendAllText(ErrorLog, entry, new UTF8Encoding(false));
            }
            catch { }
        }
    }

    internal static class NativeMethods
    {
        public const int SWP_NOSIZE = 0x0001;
        public const int SWP_NOMOVE = 0x0002;
        public const int SWP_NOZORDER = 0x0004;
        public const int SWP_NOACTIVATE = 0x0010;

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT { public int Left, Top, Right, Bottom; }

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT { public int X, Y; }

        [DllImport("user32.dll")]
        public static extern bool SetProcessDpiAwarenessContext(IntPtr value);

        [DllImport("user32.dll")]
        public static extern uint GetDpiForWindow(IntPtr hwnd);

        [DllImport("user32.dll")]
        public static extern uint GetDpiForSystem();

        [DllImport("user32.dll")]
        public static extern int GetSystemMetrics(int index);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool SystemParametersInfo(int action, int param, ref RECT rect, int winIni);

        [DllImport("user32.dll")]
        public static extern bool GetCursorPos(out POINT pt);

        [DllImport("user32.dll")]
        public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, uint flags);

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hwnd);

        [DllImport("user32.dll")]
        public static extern bool ShowWindow(IntPtr hwnd, int cmd);

        [DllImport("dwmapi.dll")]
        public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);

        [DllImport("dwmapi.dll", EntryPoint = "DwmSetWindowAttribute")]
        public static extern int DwmSetWindowAttributeColor(IntPtr hwnd, int attr, ref uint value, int size);

        [DllImport("user32.dll")]
        public static extern IntPtr GetDC(IntPtr hwnd);

        [DllImport("user32.dll")]
        public static extern int ReleaseDC(IntPtr hwnd, IntPtr hdc);

        [DllImport("gdi32.dll")]
        public static extern int GetDeviceCaps(IntPtr hdc, int index);
    }

    internal static class Dpapi
    {
        [StructLayout(LayoutKind.Sequential)]
        private struct DATA_BLOB { public int cbData; public IntPtr pbData; }

        [DllImport("crypt32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool CryptProtectData(ref DATA_BLOB pDataIn, string szDataDescr,
            IntPtr pOptionalEntropy, IntPtr pvReserved, IntPtr pPromptStruct, int dwFlags, out DATA_BLOB pDataOut);

        [DllImport("crypt32.dll", SetLastError = true)]
        private static extern bool CryptUnprotectData(ref DATA_BLOB pDataIn, IntPtr ppszDataDescr,
            IntPtr pOptionalEntropy, IntPtr pvReserved, IntPtr pPromptStruct, int dwFlags, out DATA_BLOB pDataOut);

        [DllImport("kernel32.dll")]
        private static extern IntPtr LocalFree(IntPtr hMem);

        private static byte[] Call(byte[] data, bool protect)
        {
            DATA_BLOB input = new DATA_BLOB();
            DATA_BLOB output = new DATA_BLOB();
            input.cbData = data.Length;
            input.pbData = Marshal.AllocHGlobal(data.Length);
            try
            {
                Marshal.Copy(data, 0, input.pbData, data.Length);
                bool ok;
                if (protect)
                    ok = CryptProtectData(ref input, "WenJing Desktop API Config", IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, 1, out output);
                else
                    ok = CryptUnprotectData(ref input, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, 1, out output);
                if (!ok) throw new CryptographicException("DPAPI 调用失败，错误码 " + Marshal.GetLastWin32Error());
                byte[] result = new byte[output.cbData];
                Marshal.Copy(output.pbData, result, 0, output.cbData);
                return result;
            }
            finally
            {
                if (input.pbData != IntPtr.Zero) Marshal.FreeHGlobal(input.pbData);
                if (output.pbData != IntPtr.Zero) LocalFree(output.pbData);
            }
        }

        public static byte[] Protect(byte[] data) { return Call(data, true); }
        public static byte[] Unprotect(byte[] data) { return Call(data, false); }
    }

    internal static class Json
    {
        public static JavaScriptSerializer New()
        {
            JavaScriptSerializer s = new JavaScriptSerializer();
            s.MaxJsonLength = 16 * 1024 * 1024;
            return s;
        }
    }

    internal class SettingsStore
    {
        private const int MaxSettingsChars = 128 * 1024;
        private readonly string _path;
        private readonly object _lock = new object();

        public SettingsStore(string path) { _path = path; }

        public string LoadRawSettings()
        {
            lock (_lock)
            {
                try
                {
                    if (!File.Exists(_path)) return null;
                    string text = File.ReadAllText(_path, Encoding.UTF8);
                    if (string.IsNullOrWhiteSpace(text)) return null;
                    JavaScriptSerializer js = Json.New();
                    Dictionary<string, object> wrapper = js.Deserialize<Dictionary<string, object>>(text);
                    if (wrapper == null) return null;
                    object fmt;
                    if (!wrapper.TryGetValue("format", out fmt) || Convert.ToString(fmt) != "wenjing-desktop-config")
                    {
                        // 无包装的旧格式：整份文件就是 settings
                        return text;
                    }
                    string protection = wrapper.ContainsKey("protection") && wrapper["protection"] != null
                        ? Convert.ToString(wrapper["protection"]) : "";
                    if (protection == "dpapi")
                    {
                        string payload = wrapper.ContainsKey("payload") && wrapper["payload"] != null
                            ? Convert.ToString(wrapper["payload"]) : "";
                        byte[] enc = Convert.FromBase64String(payload);
                        byte[] raw = Dpapi.Unprotect(enc);
                        return Encoding.UTF8.GetString(raw);
                    }
                    if (protection == "plain")
                    {
                        object cfg;
                        if (wrapper.TryGetValue("config", out cfg) && cfg != null) return js.Serialize(cfg);
                    }
                    return null;
                }
                catch (Exception ex)
                {
                    AppPaths.LogError("读取配置失败：" + ex);
                    return null;
                }
            }
        }

        public bool SaveRawSettings(string settingsJson)
        {
            if (settingsJson == null) throw new ArgumentNullException("settingsJson");
            if (settingsJson.Length > MaxSettingsChars) throw new InvalidOperationException("配置内容过大，未保存。");
            lock (_lock)
            {
                JavaScriptSerializer js = Json.New();
                Dictionary<string, object> wrapper = new Dictionary<string, object>();
                wrapper["format"] = "wenjing-desktop-config";
                wrapper["version"] = 1;
                bool encrypted = false;
                try
                {
                    byte[] raw = Encoding.UTF8.GetBytes(settingsJson);
                    byte[] enc = Dpapi.Protect(raw);
                    wrapper["protection"] = "dpapi";
                    wrapper["payload"] = Convert.ToBase64String(enc);
                    encrypted = true;
                }
                catch (Exception ex)
                {
                    AppPaths.LogError("DPAPI 加密失败，退回明文保存：" + ex.Message);
                }
                if (!encrypted)
                {
                    object cfg = js.DeserializeObject(settingsJson);
                    wrapper["protection"] = "plain";
                    wrapper["config"] = cfg;
                }
                string text = js.Serialize(wrapper);
                string dir = Path.GetDirectoryName(_path);
                if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);
                string tmp = _path + ".tmp";
                File.WriteAllText(tmp, text, new UTF8Encoding(false));
                if (File.Exists(_path)) File.Delete(_path);
                File.Move(tmp, _path);
                return true;
            }
        }
    }

    internal class LocalServer
    {
        private const int MaxBodyBytes = 3 * 1024 * 1024;
        private const int ProxyTimeoutMs = 120000;
        private static readonly Regex HeaderNameRe = new Regex("^[A-Za-z0-9\\-]+$", RegexOptions.Compiled);
        private static readonly HashSet<string> BlockedHeaders = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "host", "content-length", "connection", "transfer-encoding", "expect",
            "proxy-connection", "upgrade", "keep-alive", "te", "trailer"
        };
        private static readonly Dictionary<string, string> Mime = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            { ".html", "text/html; charset=utf-8" }, { ".htm", "text/html; charset=utf-8" },
            { ".css", "text/css; charset=utf-8" }, { ".js", "text/javascript; charset=utf-8" },
            { ".mjs", "text/javascript; charset=utf-8" }, { ".json", "application/json; charset=utf-8" },
            { ".svg", "image/svg+xml; charset=utf-8" }, { ".png", "image/png" },
            { ".jpg", "image/jpeg" }, { ".jpeg", "image/jpeg" }, { ".ico", "image/x-icon" },
            { ".txt", "text/plain; charset=utf-8" }, { ".md", "text/markdown; charset=utf-8" },
            { ".woff2", "font/woff2" }
        };

        private readonly SettingsStore _store;
        private readonly string _token;
        private HttpListener _listener;
        private Thread _thread;
        private volatile bool _stopping;

        public int Port { get; private set; }
        public string Url { get { return "http://127.0.0.1:" + Port + "/"; } }
        public string Token { get { return _token; } }

        public LocalServer(SettingsStore store)
        {
            _store = store;
            byte[] bytes = new byte[16];
            using (RNGCryptoServiceProvider rng = new RNGCryptoServiceProvider()) rng.GetBytes(bytes);
            StringBuilder sb = new StringBuilder(32);
            foreach (byte b in bytes) sb.Append(b.ToString("x2"));
            _token = sb.ToString();
        }

        public void Start()
        {
            Exception last = null;
            for (int attempt = 0; attempt < 8; attempt++)
            {
                int port = GetFreePort();
                HttpListener listener = new HttpListener();
                try
                {
                    listener.Prefixes.Add("http://127.0.0.1:" + port + "/");
                    listener.Start();
                    _listener = listener;
                    Port = port;
                    _thread = new Thread(Loop);
                    _thread.IsBackground = true;
                    _thread.Name = "WenJingHttp";
                    _thread.Start();
                    return;
                }
                catch (Exception ex)
                {
                    last = ex;
                    try { listener.Close(); } catch { }
                }
            }
            throw new InvalidOperationException("无法启动本机服务：" + (last == null ? "未知错误" : last.Message));
        }

        public void Stop()
        {
            _stopping = true;
            try { if (_listener != null) { _listener.Stop(); _listener.Close(); } } catch { }
            _listener = null;
        }

        private static int GetFreePort()
        {
            TcpListener tcp = new TcpListener(IPAddress.Loopback, 0);
            tcp.Start();
            int port = ((IPEndPoint)tcp.LocalEndpoint).Port;
            tcp.Stop();
            return port;
        }

        private void Loop()
        {
            while (!_stopping && _listener != null)
            {
                HttpListenerContext ctx;
                try { ctx = _listener.GetContext(); }
                catch { break; }
                ThreadPool.QueueUserWorkItem(delegate { Handle(ctx); });
            }
        }

        private void Handle(HttpListenerContext ctx)
        {
            try
            {
                string path = ctx.Request.Url.AbsolutePath;
                if (path.StartsWith("/api/", StringComparison.Ordinal)) HandleApi(ctx, path);
                else HandleStatic(ctx, path);
            }
            catch (Exception ex)
            {
                try { SendErrorJson(ctx, "internal_error", "本机服务内部错误：" + ex.Message, 500); } catch { }
            }
            finally
            {
                try { ctx.Response.Close(); } catch { }
            }
        }

        private static void SendBytes(HttpListenerContext ctx, int status, byte[] bytes, string contentType)
        {
            HttpListenerResponse res = ctx.Response;
            res.StatusCode = status;
            res.ContentType = contentType;
            res.ContentLength64 = bytes.Length;
            res.Headers["Cache-Control"] = "no-store";
            res.Headers["X-Content-Type-Options"] = "nosniff";
            res.Headers["Referrer-Policy"] = "no-referrer";
            if (ctx.Request.HttpMethod != "HEAD")
            {
                try { res.OutputStream.Write(bytes, 0, bytes.Length); } catch { }
            }
            try { res.OutputStream.Close(); } catch { }
        }

        private static void SendJson(HttpListenerContext ctx, int status, string json)
        {
            SendBytes(ctx, status, Encoding.UTF8.GetBytes(json), "application/json; charset=utf-8");
        }

        private static void SendErrorJson(HttpListenerContext ctx, string code, string message, int status)
        {
            Dictionary<string, object> root = new Dictionary<string, object>();
            Dictionary<string, object> err = new Dictionary<string, object>();
            err["code"] = code;
            err["message"] = message;
            root["error"] = err;
            SendJson(ctx, status, Json.New().Serialize(root));
        }

        private bool TokenOk(HttpListenerContext ctx)
        {
            string provided = ctx.Request.Headers["X-App-Token"];
            return !string.IsNullOrEmpty(provided) && provided == _token;
        }

        private static byte[] ReadBody(HttpListenerContext ctx, int limit)
        {
            long len = ctx.Request.ContentLength64;
            if (len > limit) throw new InvalidDataException("请求体过大（上限 3 MB）。");
            using (MemoryStream ms = new MemoryStream())
            {
                byte[] buf = new byte[16384];
                int read;
                while ((read = ctx.Request.InputStream.Read(buf, 0, buf.Length)) > 0)
                {
                    ms.Write(buf, 0, read);
                    if (ms.Length > limit) throw new InvalidDataException("请求体过大（上限 3 MB）。");
                }
                return ms.ToArray();
            }
        }

        private void HandleApi(HttpListenerContext ctx, string path)
        {
            string method = ctx.Request.HttpMethod;
            if (path == "/api/health")
            {
                Dictionary<string, object> health = new Dictionary<string, object>();
                health["ok"] = true;
                health["name"] = "wenjing";
                health["version"] = "2.0.0";
                health["features"] = new string[] { "proxy", "settings", "desktop", "native-host" };
                health["app"] = "wenjing-desktop";
                SendJson(ctx, 200, Json.New().Serialize(health));
                return;
            }

            if (path == "/api/settings")
            {
                if (!TokenOk(ctx)) { SendErrorJson(ctx, "forbidden", "本地会话令牌无效。请关闭并重新打开文镜桌面版后重试。", 403); return; }
                if (method == "GET")
                {
                    string raw = _store.LoadRawSettings();
                    if (raw == null) SendJson(ctx, 200, "{\"ok\":true,\"exists\":false}");
                    else SendJson(ctx, 200, "{\"ok\":true,\"exists\":true,\"settings\":" + raw + "}");
                    return;
                }
                if (method == "POST")
                {
                    byte[] bytes;
                    try { bytes = ReadBody(ctx, MaxBodyBytes); }
                    catch (InvalidDataException ex) { SendErrorJson(ctx, "payload_too_large", ex.Message, 413); return; }
                    Dictionary<string, object> payload;
                    try { payload = Json.New().Deserialize<Dictionary<string, object>>(Encoding.UTF8.GetString(bytes)); }
                    catch { SendErrorJson(ctx, "bad_json", "保存配置失败：请求不是合法 JSON。", 400); return; }
                    if (payload == null || !payload.ContainsKey("settings") || !(payload["settings"] is Dictionary<string, object>))
                    {
                        SendErrorJson(ctx, "bad_request", "保存配置失败：缺少 settings 字段。", 400); return;
                    }
                    try
                    {
                        string settingsJson = Json.New().Serialize(payload["settings"]);
                        _store.SaveRawSettings(settingsJson);
                        SendJson(ctx, 200, "{\"ok\":true}");
                    }
                    catch (InvalidOperationException ex) { SendErrorJson(ctx, "payload_too_large", ex.Message, 413); }
                    catch (Exception ex) { SendErrorJson(ctx, "save_failed", "写入本机配置文件失败：" + ex.Message, 500); }
                    return;
                }
                SendErrorJson(ctx, "method_not_allowed", "配置接口只支持 GET / POST。", 405);
                return;
            }

            if (path == "/api/proxy")
            {
                if (method != "POST") { SendErrorJson(ctx, "method_not_allowed", "代理只支持 POST。", 405); return; }
                if (!TokenOk(ctx)) { SendErrorJson(ctx, "forbidden", "本地会话令牌无效。请关闭并重新打开文镜桌面版后重试。", 403); return; }
                byte[] bytes;
                try { bytes = ReadBody(ctx, MaxBodyBytes); }
                catch (InvalidDataException ex) { SendErrorJson(ctx, "payload_too_large", ex.Message, 413); return; }
                Dictionary<string, object> payload;
                try { payload = Json.New().Deserialize<Dictionary<string, object>>(Encoding.UTF8.GetString(bytes)); }
                catch { SendErrorJson(ctx, "bad_json", "本机代理收到的不是合法 JSON。", 400); return; }
                if (payload == null || !payload.ContainsKey("url") || payload["url"] == null)
                {
                    SendErrorJson(ctx, "bad_request", "缺少目标 url。", 400); return;
                }
                HandleProxy(ctx, payload);
                return;
            }

            SendErrorJson(ctx, "not_found", "接口不存在。", 404);
        }

        private static void HandleProxy(HttpListenerContext ctx, Dictionary<string, object> payload)
        {
            string target = Convert.ToString(payload["url"]).Trim();
            Uri uri;
            if (!Uri.TryCreate(target, UriKind.Absolute, out uri) ||
                (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps) || string.IsNullOrEmpty(uri.Host))
            {
                SendErrorJson(ctx, "bad_target", "只允许代理 http:// 或 https:// 地址。", 400);
                return;
            }
            string bodyStr = payload.ContainsKey("body") && payload["body"] != null ? Convert.ToString(payload["body"]) : "";
            string contentType = "application/json";
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(uri);
                req.Method = "POST";
                req.Timeout = ProxyTimeoutMs;
                req.ReadWriteTimeout = ProxyTimeoutMs;
                req.AllowAutoRedirect = true;
                req.UserAgent = "WenJing-AI-Rate-Detector/2.0";
                req.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;
                object headersObj;
                if (payload.TryGetValue("headers", out headersObj))
                {
                    Dictionary<string, object> headers = headersObj as Dictionary<string, object>;
                    if (headers != null)
                    {
                        foreach (KeyValuePair<string, object> kv in headers)
                        {
                            string name = (kv.Key ?? "").Trim();
                            if (name.Length == 0 || BlockedHeaders.Contains(name)) continue;
                            if (!HeaderNameRe.IsMatch(name)) continue;
                            string val = kv.Value == null ? "" : Convert.ToString(kv.Value);
                            if (string.Equals(name, "content-type", StringComparison.OrdinalIgnoreCase)) { contentType = val; continue; }
                            try { req.Headers[name] = val; } catch { }
                        }
                    }
                }
                req.ContentType = contentType;
                byte[] bodyBytes = Encoding.UTF8.GetBytes(bodyStr);
                req.ContentLength = bodyBytes.Length;
                using (Stream rs = req.GetRequestStream()) rs.Write(bodyBytes, 0, bodyBytes.Length);

                int status;
                string respText;
                try
                {
                    using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                    {
                        status = (int)resp.StatusCode;
                        using (StreamReader reader = new StreamReader(resp.GetResponseStream(), Encoding.UTF8)) respText = reader.ReadToEnd();
                    }
                }
                catch (WebException wex)
                {
                    HttpWebResponse resp = wex.Response as HttpWebResponse;
                    if (resp == null)
                    {
                        string reason = wex.Status == WebExceptionStatus.Timeout ? "请求超时（120 秒）" : wex.Message;
                        SendErrorJson(ctx, "upstream_unreachable", "无法连接上游服务：" + reason, 502);
                        return;
                    }
                    using (resp)
                    {
                        status = (int)resp.StatusCode;
                        using (StreamReader reader = new StreamReader(resp.GetResponseStream(), Encoding.UTF8)) respText = reader.ReadToEnd();
                    }
                }
                Dictionary<string, object> result = new Dictionary<string, object>();
                result["status"] = status;
                result["ok"] = status >= 200 && status < 300;
                result["body"] = respText;
                SendJson(ctx, 200, Json.New().Serialize(result));
            }
            catch (Exception ex)
            {
                SendErrorJson(ctx, "upstream_error", "请求上游服务失败：" + ex.Message, 502);
            }
        }

        private void HandleStatic(HttpListenerContext ctx, string path)
        {
            string method = ctx.Request.HttpMethod;
            if (method != "GET" && method != "HEAD")
            {
                SendErrorJson(ctx, "method_not_allowed", "静态资源只支持 GET / HEAD。", 405);
                return;
            }
            string decoded;
            try { decoded = Uri.UnescapeDataString(path); } catch { decoded = path; }
            if (decoded.Length == 0 || decoded == "/") decoded = "/index.html";
            if (decoded.IndexOf('\0') >= 0) { SendErrorJson(ctx, "bad_path", "非法路径。", 400); return; }
            if (decoded == "/index.html")
            {
                string html = Res.Text("web.index.html");
                if (html == null) { SendErrorJson(ctx, "not_found", "页面资源不存在。", 404); return; }
                html = html.Replace("__APP_TOKEN__", _token);
                SendBytes(ctx, 200, Encoding.UTF8.GetBytes(html), "text/html; charset=utf-8");
                return;
            }
            if (decoded.StartsWith("/assets/", StringComparison.Ordinal))
            {
                string name = decoded.Substring("/assets/".Length);
                if (name.Length == 0 || name.IndexOf('/') >= 0 || name.IndexOf('\\') >= 0 || name.IndexOf("..", StringComparison.Ordinal) >= 0)
                {
                    SendErrorJson(ctx, "not_found", "资源不存在。", 404);
                    return;
                }
                byte[] data = Res.Bytes("web.assets." + name);
                if (data == null) { SendErrorJson(ctx, "not_found", "资源不存在。", 404); return; }
                string ext = Path.GetExtension(name).ToLowerInvariant();
                string mime;
                if (!Mime.TryGetValue(ext, out mime)) mime = "application/octet-stream";
                SendBytes(ctx, 200, data, mime);
                return;
            }
            SendErrorJson(ctx, "not_found", "资源不存在。", 404);
        }
    }

    internal static class Program
    {
        public const string AppTitle = "文镜 · AI 率检测器（桌面版）";
        private static string _mutexName = "Local\\WenJingDesktop.SingleInstance.v3";
        private static string _activateEventName = "Local\\WenJingDesktop.Activate.v3";
        private static string _loaderDir;

        [STAThread]
        private static int Main(string[] args)
        {
            // 测试隔离：设置 WENJING_DATA_DIR 时使用独立的单实例命名，避免干扰正在使用的正式实例
            string envData = Environment.GetEnvironmentVariable("WENJING_DATA_DIR");
            if (!string.IsNullOrEmpty(envData))
            {
                string tag = envData.ToLowerInvariant().GetHashCode().ToString("x8");
                _mutexName = "Local\\WenJingDesktop.Test." + tag;
                _activateEventName = "Local\\WenJingDesktop.TestActivate." + tag;
            }
            bool debug = false;
            foreach (string a in args) if (a == "--debug") debug = true;
            try { NativeMethods.SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
            try
            {
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
            }
            catch { }

            bool createdNew;
            using (Mutex mutex = new Mutex(true, _mutexName, out createdNew))
            {
                if (!createdNew)
                {
                    // 已有实例：通知它把窗口带到前台（不再弹出阻塞提示框）
                    try
                    {
                        using (EventWaitHandle ev = EventWaitHandle.OpenExisting(_activateEventName)) ev.Set();
                    }
                    catch { }
                    return 0;
                }
                try
                {
                    AppDomain.CurrentDomain.AssemblyResolve += OnAssemblyResolve;
                    ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | SecurityProtocolType.Tls11 | SecurityProtocolType.Tls;
                    ServicePointManager.Expect100Continue = false;
                    ServicePointManager.DefaultConnectionLimit = 32;
                    _loaderDir = ExtractNativeLoader();
                    int code = RunApp(debug);
                    GC.KeepAlive(mutex);
                    return code;
                }
                catch (Exception ex)
                {
                    AppPaths.LogError("Fatal: " + ex);
                    try
                    {
                        MessageBox.Show("文镜启动失败：\n" + ex.Message + "\n\n错误日志：" + AppPaths.ErrorLog,
                            AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
                    }
                    catch { }
                    return 1;
                }
            }
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static int RunApp(bool debug)
        {
            try { CoreWebView2Environment.SetLoaderDllFolderPath(_loaderDir); } catch { }
            EventWaitHandle activateEvent = null;
            try
            {
                bool evCreated;
                activateEvent = new EventWaitHandle(false, EventResetMode.AutoReset, _activateEventName, out evCreated);
            }
            catch { }
            MainForm form = new MainForm(debug, activateEvent);
            Application.Run(form);
            GC.KeepAlive(activateEvent);
            return 0;
        }

        private static Assembly OnAssemblyResolve(object sender, ResolveEventArgs args)
        {
            string name = new AssemblyName(args.Name).Name;
            string resource = null;
            if (name == "Microsoft.Web.WebView2.Core") resource = "sdk.Microsoft.Web.WebView2.Core.dll";
            else if (name == "Microsoft.Web.WebView2.WinForms") resource = "sdk.Microsoft.Web.WebView2.WinForms.dll";
            if (resource == null) return null;
            byte[] bytes = Res.Bytes(resource);
            return bytes == null ? null : Assembly.Load(bytes);
        }

        private static string ExtractNativeLoader()
        {
            string version = "1.0.3856.49";
            string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "WenJing", "runtime", "webview2-" + version);
            try { Directory.CreateDirectory(dir); } catch { }
            string target = Path.Combine(dir, "WebView2Loader.dll");
            byte[] bytes = Res.Bytes("sdk.WebView2Loader.dll");
            if (bytes == null) throw new FileNotFoundException("缺少内嵌 WebView2Loader.dll");
            bool needWrite = true;
            try { needWrite = !File.Exists(target) || new FileInfo(target).Length != bytes.Length; } catch { needWrite = true; }
            if (needWrite)
            {
                string tmp = target + "." + Process.GetCurrentProcess().Id + ".tmp";
                File.WriteAllBytes(tmp, bytes);
                try
                {
                    if (File.Exists(target)) File.Delete(target);
                    File.Move(tmp, target);
                }
                catch
                {
                    // 目标被占用时保留当前已存在文件即可
                    try { if (File.Exists(tmp)) File.Delete(tmp); } catch { }
                    if (!File.Exists(target)) throw;
                }
            }
            return dir;
        }
    }

    internal class SplashPanel : Panel
    {
        private readonly System.Windows.Forms.Timer _timer;
        private double _phase;
        private Bitmap _background;
        private bool _dragging;
        private Point _dragCursor;
        private Point _dragLocation;
        public string StatusText = "正在启动";
        public string ErrorText = null;

        public SplashPanel()
        {
            SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint |
                     ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
            BackColor = Color.FromArgb(244, 240, 231);
            _timer = new System.Windows.Forms.Timer();
            _timer.Interval = 45;
            _timer.Tick += delegate { _phase += 0.055; if (_phase > 1.0) _phase = 0.0; Invalidate(); };
            _timer.Start();
        }

        public void StopAnimation() { _timer.Stop(); }

        protected override void OnSizeChanged(EventArgs e)
        {
            base.OnSizeChanged(e);
            if (_background != null) { _background.Dispose(); _background = null; }
            Invalidate();
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                try { _timer.Stop(); _timer.Dispose(); } catch { }
                if (_background != null) { _background.Dispose(); _background = null; }
            }
            base.Dispose(disposing);
        }

        // 页面还在加载时也能直接按住启动画面拖动窗口（以前启动画面阶段完全拖不动）
        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button != MouseButtons.Left) return;
            NativeMethods.POINT pt;
            if (!NativeMethods.GetCursorPos(out pt)) return;
            Form owner = FindForm();
            if (owner == null) return;
            _dragging = true;
            _dragCursor = new Point(pt.X, pt.Y);
            _dragLocation = owner.Location;
            Capture = true;
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            if (!_dragging) return;
            NativeMethods.POINT pt;
            if (!NativeMethods.GetCursorPos(out pt)) return;
            Form owner = FindForm();
            if (owner == null) return;
            owner.Location = new Point(_dragLocation.X + (pt.X - _dragCursor.X), _dragLocation.Y + (pt.Y - _dragCursor.Y));
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (e.Button == MouseButtons.Left) { _dragging = false; Capture = false; }
        }

        private static GraphicsPath RoundRect(RectangleF r, float radius)
        {
            GraphicsPath p = new GraphicsPath();
            float d = radius * 2f;
            p.AddArc(r.X, r.Y, d, d, 180, 90);
            p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            p.CloseFigure();
            return p;
        }

        // 静态部分（背景、网格、光晕、印章、标题）只画一次并缓存为位图；
        // 每帧只贴图 + 画一条很短的进度条。之前每 45ms 都用 PathGradientBrush/LinearGradientBrush
        // 重画整个大光斑，启动阶段会把 UI 线程占满，窗口卡顿、点击无响应。
        private void EnsureBackground()
        {
            int W = ClientSize.Width, H = ClientSize.Height;
            if (W <= 0 || H <= 0) return;
            if (_background != null && _background.Width == W && _background.Height == H) return;
            if (_background != null) { _background.Dispose(); _background = null; }
            Bitmap bmp = new Bitmap(W, H, PixelFormat.Format32bppPArgb);
            using (Graphics g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                using (SolidBrush bg = new SolidBrush(Color.FromArgb(244, 240, 231))) g.FillRectangle(bg, 0, 0, W, H);

                // 极淡的网格
                using (Pen grid = new Pen(Color.FromArgb(11, 120, 108, 88), 1f))
                {
                    for (float x = 28; x < W; x += 56) g.DrawLine(grid, x, 0, x, H);
                    for (float y = 28; y < H; y += 56) g.DrawLine(grid, 0, y, W, y);
                }
                // 两处柔和光晕
                DrawOrb(g, W * 0.18f, H * 0.12f, Math.Min(W, H) * 0.42f, Color.FromArgb(30, 15, 92, 85));
                DrawOrb(g, W * 0.86f, H * 0.10f, Math.Min(W, H) * 0.36f, Color.FromArgb(24, 193, 79, 54));

                float cx = W / 2f, cy = H / 2f;
                float seal = 96f;
                RectangleF sealRect = new RectangleF(cx - seal / 2f, cy - 152f, seal, seal);
                using (GraphicsPath sp = RoundRect(sealRect, 24f))
                {
                    using (LinearGradientBrush grad = new LinearGradientBrush(
                        new PointF(sealRect.Left, sealRect.Top), new PointF(sealRect.Right, sealRect.Bottom),
                        Color.FromArgb(213, 97, 67), Color.FromArgb(146, 46, 28)))
                    {
                        ColorBlend blend = new ColorBlend(3);
                        blend.Colors = new Color[] { Color.FromArgb(213, 97, 67), Color.FromArgb(168, 61, 38), Color.FromArgb(146, 46, 28) };
                        blend.Positions = new float[] { 0f, 0.55f, 1f };
                        grad.InterpolationColors = blend;
                        g.FillPath(grad, sp);
                    }
                    using (GraphicsPath inner = RoundRect(new RectangleF(sealRect.X + 6f, sealRect.Y + 6f, sealRect.Width - 12f, sealRect.Height - 12f), 18f))
                    using (Pen p = new Pen(Color.FromArgb(105, 255, 243, 225), 1.7f)) g.DrawPath(p, inner);
                    using (FontFamily ff = SafeFamily("STZhongsong", "SimSun"))
                    using (Font f = new Font(ff, 56f, FontStyle.Bold, GraphicsUnit.Pixel))
                    using (SolidBrush tb = new SolidBrush(Color.FromArgb(255, 248, 238)))
                    using (StringFormat sf = new StringFormat())
                    {
                        sf.Alignment = StringAlignment.Center; sf.LineAlignment = StringAlignment.Center;
                        g.DrawString("镜", f, tb, new RectangleF(sealRect.X, sealRect.Y - 3f, sealRect.Width, sealRect.Height), sf);
                    }
                }

                using (FontFamily serif = SafeFamily("STZhongsong", "SimSun"))
                using (FontFamily sans = SafeFamily("Microsoft YaHei UI", "Microsoft YaHei", "SimHei"))
                {
                    using (Font ft = new Font(serif, 34f, FontStyle.Bold, GraphicsUnit.Pixel))
                    using (SolidBrush b = new SolidBrush(Color.FromArgb(28, 27, 24)))
                    using (StringFormat sf = new StringFormat())
                    {
                        sf.Alignment = StringAlignment.Center; sf.LineAlignment = StringAlignment.Center;
                        g.DrawString("文镜", ft, b, new RectangleF(0, cy - 40f, W, 46f), sf);
                    }
                    using (Font fs = new Font(sans, 13.5f, FontStyle.Regular, GraphicsUnit.Pixel))
                    using (SolidBrush b = new SolidBrush(Color.FromArgb(77, 73, 63)))
                    using (StringFormat sf = new StringFormat())
                    {
                        sf.Alignment = StringAlignment.Center; sf.LineAlignment = StringAlignment.Center;
                        g.DrawString("AI 率检测器 · 桌面版", fs, b, new RectangleF(0, cy + 12f, W, 24f), sf);
                    }
                    using (Font fs = new Font(sans, 11.5f, FontStyle.Regular, GraphicsUnit.Pixel))
                    using (SolidBrush b = new SolidBrush(Color.FromArgb(139, 132, 118)))
                    using (StringFormat sf = new StringFormat())
                    {
                        sf.Alignment = StringAlignment.Center; sf.LineAlignment = StringAlignment.Center;
                        g.DrawString("中英双语 · 本地可解释引擎 · 可选外部 API", fs, b, new RectangleF(0, cy + 38f, W, 22f), sf);
                    }
                }
            }
            _background = bmp;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            int W = ClientSize.Width, H = ClientSize.Height;
            if (W <= 0 || H <= 0) return;
            EnsureBackground();
            Graphics g = e.Graphics;
            if (_background != null) g.DrawImageUnscaled(_background, 0, 0);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
            float cx = W / 2f, cy = H / 2f;

            using (FontFamily sans = SafeFamily("Microsoft YaHei UI", "Microsoft YaHei", "SimHei"))
            {
                if (!string.IsNullOrEmpty(ErrorText))
                {
                    using (Font fe = new Font(sans, 13f, FontStyle.Regular, GraphicsUnit.Pixel))
                    using (SolidBrush b = new SolidBrush(Color.FromArgb(193, 79, 54)))
                    using (StringFormat sf = new StringFormat())
                    {
                        sf.Alignment = StringAlignment.Center;
                        g.DrawString(ErrorText, fe, b, new RectangleF(W * 0.1f, cy + 92f, W * 0.8f, 80f), sf);
                    }
                    return;
                }
                // 进度轨道
                float barW = 176f, barH = 3f, barX = cx - barW / 2f, barY = cy + 104f;
                using (GraphicsPath track = RoundRect(new RectangleF(barX, barY, barW, barH), 2f))
                using (SolidBrush tb = new SolidBrush(Color.FromArgb(30, 28, 27, 24))) g.FillPath(tb, track);
                float segW = 46f;
                float sx = barX + (barW - segW) * (float)_phase;
                using (GraphicsPath seg = RoundRect(new RectangleF(sx, barY, segW, barH), 2f))
                using (LinearGradientBrush sb = new LinearGradientBrush(
                    new PointF(sx, barY), new PointF(sx + segW, barY), Color.FromArgb(0, 15, 92, 85), Color.FromArgb(240, 15, 92, 85)))
                {
                    ColorBlend cb = new ColorBlend(3);
                    cb.Colors = new Color[] { Color.FromArgb(0, 15, 92, 85), Color.FromArgb(255, 15, 92, 85), Color.FromArgb(0, 15, 92, 85) };
                    cb.Positions = new float[] { 0f, 0.5f, 1f };
                    sb.InterpolationColors = cb;
                    g.FillPath(sb, seg);
                }
                int dots = 1 + (int)((DateTime.Now.Millisecond / 380) % 3);
                string status = StatusText + new string('·', dots);
                using (Font fs = new Font(sans, 11.5f, FontStyle.Regular, GraphicsUnit.Pixel))
                using (SolidBrush b = new SolidBrush(Color.FromArgb(15, 92, 85)))
                using (StringFormat sf = new StringFormat())
                {
                    sf.Alignment = StringAlignment.Center; sf.LineAlignment = StringAlignment.Center;
                    g.DrawString(status, fs, b, new RectangleF(0, barY + 14f, W, 22f), sf);
                }
            }
        }

        private static FontFamily SafeFamily(params string[] names)
        {
            foreach (string n in names)
            {
                try { return new FontFamily(n); } catch { }
            }
            return new FontFamily(GenericFontFamilies.SansSerif);
        }

        private static void DrawOrb(Graphics g, float cx, float cy, float radius, Color color)
        {
            using (GraphicsPath path = new GraphicsPath())
            {
                path.AddEllipse(cx - radius, cy - radius, radius * 2f, radius * 2f);
                using (PathGradientBrush pgb = new PathGradientBrush(path))
                {
                    pgb.CenterColor = color;
                    pgb.SurroundColors = new Color[] { Color.FromArgb(0, color.R, color.G, color.B) };
                    g.FillPath(pgb, path);
                }
            }
        }
    }

    internal class MainForm : Form
    {
        private const int CorDwmwcpRound = 2;
        private const int CorDwmwcpDoNotRound = 1;

        private readonly bool _debug;
        private readonly EventWaitHandle _activateEvent;
        private readonly Stopwatch _sw = Stopwatch.StartNew();
        private readonly JavaScriptSerializer _json = Json.New();
        private readonly SettingsStore _store;
        private readonly LocalServer _server;
        private WebView2 _webView;
        private SplashPanel _splash;
        private bool _pageReady;
        private bool _maximized;
        private Rectangle _normalBounds;
        private bool _dragging;
        private Point _dragStartCursor;
        private Point _dragStartLocation;
        private int _navAttempts;

        public MainForm(bool debug, EventWaitHandle activateEvent)
        {
            _debug = debug;
            _activateEvent = activateEvent;
            _store = new SettingsStore(AppPaths.SettingsFile);
            _server = new LocalServer(_store);

            Text = Program.AppTitle;
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            BackColor = Color.FromArgb(244, 240, 231);
            DoubleBuffered = true;
            ResizeRedraw = true;
            ShowInTaskbar = true;
            AutoScaleMode = AutoScaleMode.None;
            KeyPreview = true;
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            ApplyInitialBounds();
            CreateWebViewControl();

            _splash = new SplashPanel();
            _splash.Dock = DockStyle.Fill;
            Controls.Add(_splash);
            _splash.BringToFront();

            try
            {
                _server.Start();
                _sw.Start();
                AppPaths.WriteRuntimeLog(
                    "started=" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "\r\n" +
                    "url=" + _server.Url + "\r\n" +
                    "version=2.0.0-native\r\n" +
                    "pid=" + Process.GetCurrentProcess().Id + "\r\n");
            }
            catch (Exception ex)
            {
                AppPaths.LogError("启动内嵌服务失败：" + ex);
                MessageBox.Show("启动内嵌服务失败：\n" + ex.Message, Program.AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
                BeginInvoke(new Action(Close));
                return;
            }

            Shown += OnFormShown;
            FormClosing += OnFormClosing;
            if (_activateEvent != null)
            {
                Thread t = new Thread(ActivateWaitLoop);
                t.IsBackground = true;
                t.Name = "WenJingActivate";
                t.Start();
            }
        }

        private float LogicalToPhysicalScale()
        {
            try
            {
                IntPtr h = Handle;
                uint dpi = h != IntPtr.Zero ? NativeMethods.GetDpiForWindow(h) : 0;
                if (dpi == 0) dpi = NativeMethods.GetDpiForSystem();
                if (dpi == 0) dpi = 96;
                return dpi / 96f;
            }
            catch { return 1f; }
        }

        private void ApplyInitialBounds()
        {
            float scale = LogicalToPhysicalScale();
            int sw = NativeMethods.GetSystemMetrics(0);
            int sh = NativeMethods.GetSystemMetrics(1);
            NativeMethods.RECT work = new NativeMethods.RECT();
            work.Left = 0; work.Top = 0; work.Right = sw; work.Bottom = sh;
            try { NativeMethods.SystemParametersInfo(0x0030, 0, ref work, 0); } catch { }
            float logicalW = work.Right - work.Left;
            float logicalH = work.Bottom - work.Top;
            logicalW /= scale; logicalH /= scale;
            float wLogical = Math.Min(1360f, Math.Max(960f, logicalW - 80f));
            float hLogical = Math.Min(880f, Math.Max(620f, logicalH - 100f));
            int w = (int)Math.Round(wLogical * scale);
            int h = (int)Math.Round(hLogical * scale);
            int x = work.Left + ((work.Right - work.Left) - w) / 2;
            int y = work.Top + ((work.Bottom - work.Top) - h) / 2 - (int)Math.Round(8 * scale);
            if (y < work.Top) y = work.Top;
            Bounds = new Rectangle(x, y, w, h);
            MinimumSize = new Size((int)Math.Round(980 * scale), (int)Math.Round(640 * scale));
        }

        private void CreateWebViewControl()
        {
            if (_webView != null)
            {
                try { Controls.Remove(_webView); _webView.Dispose(); } catch { }
                _webView = null;
            }
            _webView = new WebView2();
            _webView.Dock = DockStyle.Fill;
            try { _webView.DefaultBackgroundColor = Color.FromArgb(244, 240, 231); } catch { }
            Controls.Add(_webView);
            if (_splash != null) _splash.BringToFront();
        }

        private void ActivateWaitLoop()
        {
            while (true)
            {
                try
                {
                    if (!_activateEvent.WaitOne()) break;
                    if (IsDisposed) break;
                    BeginInvoke(new Action(ActivateFromSecondInstance));
                }
                catch { break; }
            }
        }

        private void ActivateFromSecondInstance()
        {
            try
            {
                if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
                Show();
                NativeMethods.ShowWindow(Handle, 9); // SW_RESTORE
                NativeMethods.SetForegroundWindow(Handle);
                Activate();
            }
            catch { }
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            ApplyDwmChrome(false);
        }

        private void ApplyDwmChrome(bool maximized)
        {
            try
            {
                if (!IsHandleCreated) return;
                int corner = maximized ? CorDwmwcpDoNotRound : CorDwmwcpRound;
                NativeMethods.DwmSetWindowAttribute(Handle, 33, ref corner, 4);
                uint color = maximized ? 0xFFFFFFFEu : 0x00B8CBD9u;
                NativeMethods.DwmSetWindowAttributeColor(Handle, 34, ref color, 4);
            }
            catch { }
        }

        private async void OnFormShown(object sender, EventArgs e)
        {
            AppPaths.LogRuntime("splash_ms=" + _sw.ElapsedMilliseconds);
            ApplyDwmChrome(_maximized);
            bool ok = false;
            string failReason = "";
            try
            {
                string runtimeVersion = CoreWebView2Environment.GetAvailableBrowserVersionString();
                AppPaths.LogRuntime("webview2_runtime=" + runtimeVersion);
                ok = await TryInitWebViewAsync(AppPaths.WebViewDataDir, 12000, false);
                if (!ok)
                {
                    AppPaths.LogRuntime("init_retry=fallback");
                    CreateWebViewControl();
                    await Task.Delay(250);
                    string fallback = Path.Combine(AppPaths.DataDir, "webview-data-fallback");
                    ok = await TryInitWebViewAsync(fallback, 15000, true);
                    if (!ok) failReason = "内置浏览器组件启动超时或失败。";
                }
            }
            catch (Exception ex)
            {
                ok = false;
                failReason = ex.Message;
                AppPaths.LogError("WebView2 初始化异常：" + ex);
            }
            if (IsDisposed) return;
            if (!ok)
            {
                ShowStartupFailure(failReason);
                return;
            }
            _webView.CoreWebView2.WebMessageReceived += OnWebMessageReceived;
            _webView.CoreWebView2.NavigationCompleted += OnNavigationCompleted;
            _webView.CoreWebView2.ProcessFailed += OnProcessFailed;
            try
            {
                CoreWebView2Settings st = _webView.CoreWebView2.Settings;
                st.AreDevToolsEnabled = _debug;
                st.IsStatusBarEnabled = false;
                st.IsZoomControlEnabled = false;
                st.AreDefaultContextMenusEnabled = true;
                st.IsPasswordAutosaveEnabled = false;
                st.IsGeneralAutofillEnabled = false;
                st.IsSwipeNavigationEnabled = false;
            }
            catch { }
            _navAttempts = 1;
            _webView.CoreWebView2.Navigate(_server.Url);
        }

        private async Task<bool> TryInitWebViewAsync(string userDataFolder, int timeoutMs, bool deleteFolder)
        {
            try
            {
                if (deleteFolder && Directory.Exists(userDataFolder))
                {
                    try { Directory.Delete(userDataFolder, true); } catch { }
                }
                Directory.CreateDirectory(userDataFolder);
                string debugArgs = null;
                string dbgPort = Environment.GetEnvironmentVariable("WENJING_REMOTE_DEBUGGING_PORT");
                if (!string.IsNullOrEmpty(dbgPort)) debugArgs = "--remote-debugging-port=" + dbgPort + " --remote-allow-origins=*";
                CoreWebView2EnvironmentOptions options = debugArgs == null ? null : new CoreWebView2EnvironmentOptions(debugArgs);
                Task<CoreWebView2Environment> envTask = CoreWebView2Environment.CreateAsync(null, userDataFolder, options);
                if (await Task.WhenAny(envTask, Task.Delay(timeoutMs)) != envTask)
                {
                    AppPaths.LogError("WebView2 环境创建超时（" + timeoutMs + "ms）");
                    return false;
                }
                CoreWebView2Environment env = await envTask;
                Task ensureTask = _webView.EnsureCoreWebView2Async(env);
                if (await Task.WhenAny(ensureTask, Task.Delay(timeoutMs)) != ensureTask)
                {
                    AppPaths.LogError("EnsureCoreWebView2Async 超时（" + timeoutMs + "ms）");
                    return false;
                }
                await ensureTask;
                return _webView.CoreWebView2 != null;
            }
            catch (Exception ex)
            {
                AppPaths.LogError("WebView2 初始化失败：" + ex);
                return false;
            }
        }

        private void ShowStartupFailure(string reason)
        {
            string msg = "无法启动内置浏览器组件（WebView2）。\n\n" +
                         "常见原因：系统缺少 Microsoft Edge WebView2 Runtime，或安全软件拦截。\n" +
                         "可安装 WebView2 Runtime 后重试。\n\n" +
                         (string.IsNullOrEmpty(reason) ? "" : "详情：" + reason + "\n") +
                         "错误日志：" + AppPaths.ErrorLog;
            try { if (_splash != null) { _splash.ErrorText = "无法启动内置浏览器组件\n请安装 WebView2 Runtime 后重试"; _splash.Invalidate(); } } catch { }
            AppPaths.LogError("启动失败：" + reason);
            try { MessageBox.Show(msg, Program.AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Error); } catch { }
            BeginInvoke(new Action(Close));
        }

        private void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (IsDisposed) return;
            if (e.IsSuccess)
            {
                if (_pageReady) return;
                _pageReady = true;
                try
                {
                    AppPaths.LogRuntime("page_ready_ms=" + _sw.ElapsedMilliseconds + "\r\nfirst_paint=ok");
                }
                catch { }
                if (_splash != null)
                {
                    try { _splash.StopAnimation(); } catch { }
                    try { _splash.Visible = false; } catch { }
                    try { Controls.Remove(_splash); _splash.Dispose(); } catch { }
                    _splash = null;
                }
                try { _webView.Focus(); } catch { }
                PostState();
            }
            else
            {
                AppPaths.LogError("页面加载失败：" + e.WebErrorStatus);
                if (_navAttempts < 2 && _webView != null && _webView.CoreWebView2 != null)
                {
                    _navAttempts++;
                    try { _webView.CoreWebView2.Navigate(_server.Url); } catch { }
                }
                else if (!_pageReady)
                {
                    ShowStartupFailure("页面加载失败：" + e.WebErrorStatus);
                }
            }
        }

        private void OnProcessFailed(object sender, CoreWebView2ProcessFailedEventArgs e)
        {
            AppPaths.LogError("WebView2 进程异常：" + e.ProcessFailedKind + " / " + e.Reason);
            if (!_pageReady) return;
            // 渲染进程意外退出时尝试恢复页面一次
            try
            {
                if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited && _webView != null && _webView.CoreWebView2 != null)
                {
                    _webView.CoreWebView2.Reload();
                }
            }
            catch { }
        }

        // ---------------- JS 桥（窗口控制） ----------------
        private void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                string raw = e.WebMessageAsJson;
                if (string.IsNullOrEmpty(raw)) return;
                Dictionary<string, object> msg = _json.Deserialize<Dictionary<string, object>>(raw);
                if (msg == null) return;
                object flag;
                if (!msg.TryGetValue("__wenjing", out flag) || !(flag is bool) || !(bool)flag) return;
                object methodObj;
                if (!msg.TryGetValue("method", out methodObj) || methodObj == null) return;
                string method = Convert.ToString(methodObj);
                object idObj = msg.ContainsKey("id") ? msg["id"] : null;
                object argsObj = msg.ContainsKey("args") ? msg["args"] : null;
                IList args = argsObj as IList;

                switch (method)
                {
                    case "minimize":
                        WindowState = FormWindowState.Minimized;
                        Respond(idObj, true);
                        break;
                    case "close":
                        Respond(idObj, true);
                        BeginInvoke(new Action(Close));
                        break;
                    case "is_maximized":
                        Respond(idObj, _maximized);
                        break;
                    case "toggle_maximize":
                        {
                            bool state = ToggleMaximize();
                            Respond(idObj, state);
                            PostState();
                        }
                        break;
                    case "resize_window":
                        {
                            double w = args != null && args.Count > 0 && args[0] != null ? Convert.ToDouble(args[0]) : 0;
                            double h = args != null && args.Count > 1 && args[1] != null ? Convert.ToDouble(args[1]) : 0;
                            string fix = args != null && args.Count > 2 && args[2] != null ? Convert.ToString(args[2]) : "";
                            bool res = ResizeWindow(w, h, fix);
                            Respond(idObj, res);
                        }
                        break;
                    case "drag_begin":
                        DragBegin();
                        break;
                    case "drag_move":
                        DragMove();
                        break;
                    case "drag_end":
                        DragEnd();
                        break;
                }
            }
            catch (Exception ex)
            {
                AppPaths.LogError("处理窗口消息失败：" + ex.Message);
            }
        }

        private void Respond(object idObj, object result)
        {
            if (idObj == null || _webView == null || _webView.CoreWebView2 == null) return;
            try
            {
                Dictionary<string, object> resp = new Dictionary<string, object>();
                resp["__wenjing"] = true;
                resp["id"] = idObj;
                resp["result"] = result;
                _webView.CoreWebView2.PostWebMessageAsJson(_json.Serialize(resp));
            }
            catch { }
        }

        private void PostState()
        {
            if (_webView == null || _webView.CoreWebView2 == null) return;
            try
            {
                Dictionary<string, object> state = new Dictionary<string, object>();
                state["__wenjing"] = true;
                state["event"] = "state";
                state["maximized"] = _maximized;
                _webView.CoreWebView2.PostWebMessageAsJson(_json.Serialize(state));
            }
            catch { }
        }

        private bool ToggleMaximize()
        {
            if (!_maximized)
            {
                _normalBounds = Bounds;
                Screen screen = Screen.FromHandle(Handle);
                Rectangle work = screen.WorkingArea;
                Bounds = new Rectangle(work.Left, work.Top, work.Width, work.Height);
                _maximized = true;
                ApplyDwmChrome(true);
            }
            else
            {
                Bounds = _normalBounds;
                _maximized = false;
                ApplyDwmChrome(false);
            }
            return _maximized;
        }

        private bool ResizeWindow(double logicalW, double logicalH, string fix)
        {
            if (_maximized) return false;
            try
            {
                float scale = LogicalToPhysicalScale();
                int w = (int)Math.Round(Math.Max(980.0, Math.Min(12000.0, logicalW)) * scale);
                int h = (int)Math.Round(Math.Max(640.0, Math.Min(9000.0, logicalH)) * scale);
                Rectangle b = Bounds;
                int x = b.X, y = b.Y;
                string f = (fix ?? "").ToLowerInvariant();
                if (f.Contains("east")) x = b.Right - w;
                if (f.Contains("south")) y = b.Bottom - h;
                Bounds = new Rectangle(x, y, w, h);
                return true;
            }
            catch { return false; }
        }

        private void DragBegin()
        {
            if (_maximized) return;
            NativeMethods.POINT pt;
            if (!NativeMethods.GetCursorPos(out pt)) return;
            _dragStartCursor = new Point(pt.X, pt.Y);
            _dragStartLocation = Location;
            _dragging = true;
        }

        private void DragMove()
        {
            if (!_dragging || _maximized) return;
            NativeMethods.POINT pt;
            if (!NativeMethods.GetCursorPos(out pt)) return;
            int nx = _dragStartLocation.X + (pt.X - _dragStartCursor.X);
            int ny = _dragStartLocation.Y + (pt.Y - _dragStartCursor.Y);
            Location = new Point(nx, ny);
        }

        private void DragEnd() { _dragging = false; }

        private void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            try { if (_splash != null) _splash.StopAnimation(); } catch { }
            try { if (_server != null) _server.Stop(); } catch { }
            try { AppPaths.LogRuntime("closed=" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")); } catch { }
        }
    }
}
