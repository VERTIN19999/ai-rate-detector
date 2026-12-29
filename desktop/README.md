# 文镜 · AI 率检测器（Windows 桌面版）

> 单文件原生桌面程序，双击即用；不依赖浏览器标签页、PowerShell 启动脚本或 Python 运行时。  
> 界面与本地引擎和网页版 `ai-rate-detector` 保持一致；窗口壳、标题栏、滚动条与本机服务均为原生 C# 实现。

**最终可执行文件（自行编译后生成）：**

```
dist\文镜AI率检测器.exe      （约 1.4 MB，单文件绿色版，可复制到任意目录运行）
```

> 旧版 Python / pywebview 打包的 16.9 MB exe 启动慢（冷启动容易“未响应”），已保留在 GitHub Releases v1.0.0 留档，不再使用。成品 exe 请到 [Releases](https://github.com/carrotyang/ai-rate-detector/releases/latest) 下载（`WenJing-AI-Detector-v2.0.0-win-x64.exe`）。

---

## 1. 这次修复了什么（2026-12-29，v2.0.0-native）

| 现象 | 原因 | 修复 |
|---|---|---|
| 启动卡顿、点几下提示“关闭程序 / 等待响应” | 旧版是 PyInstaller 打包的 Python + pywebview，冷启动解压、CLR/WebView2 初始化期间 UI 线程被阻塞数秒到十几秒 | 换成原生 C# WinForms 宿主（`native\WenJingDesktop.cs`），不再启动 Python；冷启动到页面可交互约 1 秒 |
| 启动画面阶段窗口不能拖动 | 拖动逻辑只写在网页标题栏里，页面加载完成前没有响应 | 启动画面本身支持按住拖动；页面加载后标题栏拖动消息按 `requestAnimationFrame` 节流 |
| 拖动 / 滚动 / 点击发涩 | 页面叠了 SVG `feTurbulence` + `mix-blend-mode` 全屏纸纹、`backdrop-filter` 毛玻璃和大面积 `filter: blur`；滚动条拖动又触发了 `scroll-behavior: smooth` 排队 | 纸纹改为 64×64 PNG 普通 alpha 平铺；标题栏改为接近不透明的暖纸色；去掉大面积模糊滤镜；滚动条拖动/点击轨道改为即时滚动 |
| 启动时界面迟迟不能点 | 前端要等 `/api/settings` 返回后才绑定事件、渲染首屏 | 先用本地缓存立即绑定并渲染，再异步同步本机配置；`/api/settings` 增加 4 秒超时兜底 |

> 检测结果本身没有改动（同一套 `engine.js / model-data.js / lexicon.js`，14 个引擎回归测试全部通过）。

---

## 2. 使用方式

1. 双击 `dist\文镜AI率检测器.exe`。
2. 首次出现启动画面约 0.5 秒，随后进入主界面（冷启动约 1 秒）；无需联网。
3. 窗口操作：
   - 按住标题栏左侧（图标 / 标题区域）拖动窗口；启动画面显示期间按住启动画面任意位置也可拖动；双击标题栏最大化 / 还原；
   - 右上角三个胶囊按钮：最小化、最大化 / 还原（铺满当前屏幕工作区，不遮任务栏）、关闭；
   - 拖动窗口任意边缘或四角可缩放（最小约 980×640 逻辑像素；默认窗口按屏幕逻辑尺寸自适应并居中）。
4. 切到「外部 API」可使用 DeepSeek（大模型评审，非官方检测接口）、GPTZero、SpeedAI 或自定义接口；Key 由 Windows DPAPI 加密保存，重启自动恢复。
5. 关闭窗口即退出进程并停止内嵌服务。

### 首次运行提示

- exe 未做商业代码签名，Windows SmartScreen 可能提示“Windows 已保护你的电脑”。点击「更多信息 → 仍要运行」即可。
- 需要 **Microsoft Edge WebView2 Runtime**（Windows 11 与多数更新过的 Windows 10 已自带）。若启动失败，错误日志在 `%APPDATA%\WenJing\desktop-error.log`。

### 数据与日志位置

```
%APPDATA%\WenJing\
├─ api-config.json        # DPAPI 加密的 API 配置（Key / 模型 / 思考开关 / 模式 / 主题）
├─ webview-data\          # WebView2 用户数据目录（localStorage 镜像、缓存等）
├─ desktop-runtime.log    # 最近一次启动时间、本地 URL 与启动耗时（不含 Key / 正文）
└─ desktop-error.log      # 仅在启动失败或异常时生成
```

- 清除 API 配置：在界面里清空 Key，或关闭程序后删除 `%APPDATA%\WenJing\api-config.json`。
- 项目目录不保存配置、不生成 `.wenjing-data`；移动/复制 exe 不会丢失配置（配置跟随 Windows 用户）。
- 输入文本与检测结果不落盘；只有切换到外部 API 模式才会把文本发送给你选择的服务商。内嵌代理不写请求日志。

---

## 3. 界面与原生窗口

- **无边框窗口**：`FormBorderStyle.None` + DPI PerMonitorV2；Windows 11 通过 `DwmSetWindowAttribute` 设置圆角与暖纸色细边框（Windows 10 自动忽略）。
- **自定义标题栏**：顶部透明融入页面，滚动超过 6px 后变为接近不透明的暖纸色条 + 细底边 + 柔和投影。
- **拖动与缩放**：标题栏拖动、8 向边缘缩放由 `desktop.js` 经 WebView2 `postMessage` 调用 C# 宿主；C# 用 `GetCursorPos` 计算位移，DPI 安全。
- **悬浮滚动条**：隐藏系统根滚动条；右侧玉青渐变胶囊滑块，滚动/悬停/拖动时出现；支持拖动滑块与点击轨道跳转（即时滚动，不做平滑动画排队）。
- **启动画面**：`SplashPanel` 把背景、网格、光晕、印章和标题缓存为一张位图，每 45ms 只贴图并绘制短进度条，几乎不占 CPU。
- **单实例**：Windows 命名互斥体 + 激活事件；重复双击会把已有窗口带到前台。
- **WebView2 进程异常**：记录日志，渲染进程退出时自动重载一次。

---

## 4. 本地引擎与外部 API

- 本地引擎文件：`web/assets/lexicon.js`、`model-data.js`、`engine.js`、`app.js`、`styles.css`，与网页版 `ai-rate-detector` 保持一致。
- 内置 HTTP 服务（`LocalServer`，C# `HttpListener`，仅绑定 `127.0.0.1` 随机端口，线程池处理请求）：
  - 静态资源：`/`、`/index.html`、`/assets/*`（仅资源内嵌文件）；
  - `/api/health`：健康检查；
  - `/api/settings`：GET / POST，DPAPI 加密写入 `%APPDATA%\WenJing\api-config.json`；
  - `/api/proxy`：转发外部 API 请求（120 秒超时，保留业务 Header，不写请求日志）。
- `/api/settings` 与 `/api/proxy` 都需要页面注入的一次性 `X-App-Token`。
- 外部 API 支持：DeepSeek（大模型评审，非官方检测接口）、GPTZero、SpeedAI、自定义同步 HTTP 接口；说明同网页版 README 第 4 节。

---

## 5. 目录结构

```
desktop/
├─ native/
│  ├─ WenJingDesktop.cs       # C# 5 原生宿主：单实例 / 启动画面 / WebView2 / 本地服务 / 窗口控制
│  ├─ app.manifest            # PerMonitorV2 DPI 感知、Win10/11 兼容
│  └─ sdk/                    # WebView2 SDK 1.0.3856.49（Core / WinForms / Loader x64）
├─ web/
│  ├─ index.html              # 桌面版页面（自定义标题栏、悬浮滚动条、resize 热区）
│  └─ assets/
│     ├─ styles.css           # 基础界面（与网页版一致）
│     ├─ desktop.css          # 桌面外框 / 标题栏 / 紧凑头部 / 纸纹 / 悬浮滚动条
│     ├─ desktop.js           # 标题栏节点迁移、窗口按钮、拖动、8 向缩放、滚动条
│     ├─ host-bridge.js       # 把窗口控制调用映射到 WebView2 postMessage
│     ├─ app.js / engine.js / lexicon.js / model-data.js
│     └─ app.ico / app.png / favicon.svg
├─ build.ps1                  # 一键编译原生宿主（.NET Framework csc.exe）
└─ README.md
```

> 编译输出为 `desktop\dist\文镜AI率检测器.exe`（`dist\` 已在 `.gitignore` 中忽略，不随源码提交）；成品 exe 请到 Releases 下载。

---

## 6. 重新构建

依赖：Windows 自带 `.NET Framework 4.x` 的 `csc.exe`（`C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`）与 `native\sdk\` 下的 WebView2 SDK（已随项目提供）。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1
```

- 默认输出 `dist\文镜AI率检测器.exe`；若 `dist` 里已有同名旧版 exe，脚本会先把它移到 `legacy-python\` 留档。
- 加 `-KeepAsciiName` 则输出 `dist\WenJingNative.exe`，不重命名。
- `build.ps1` 必须保留 UTF-8 BOM（否则 Windows PowerShell 5.1 会按 ANSI 读取中文报错）。

开发调试：

```powershell
.\dist\文镜AI率检测器.exe --debug
# 或指定远程调试端口（供 WebView2 CDP 自动化测试）
$env:WENJING_REMOTE_DEBUGGING_PORT = "9333"; .\dist\文镜AI率检测器.exe --debug
```

环境变量 `WENJING_DATA_DIR` 可把配置/WebView2 数据目录指向临时目录，便于隔离测试。

---

## 7. 已验证项目

- `dist\文镜AI率检测器.exe`：冷启动页面就绪约 1.1–1.3 秒；页面加载后进程 `Responding=True`，CPU 空闲。
- 标题栏拖动：真实鼠标输入拖动窗口，位移与鼠标一致（+200, +100）；启动画面也可拖动。
- WebView2 CDP 交互：点击示例 → 自动检测出分（本地引擎）、结果卡片渲染、主题切换、滚动条交互正常；无未捕获 JS 错误。
- 与网页版共用的本地引擎 14 个测试全部通过（在 `desktop\` 目录下执行）：`node --test ..\tests\engine.test.mjs`。
- 配置文件：旧版 DPAPI 配置可直接读取；修改后重新加密保存，重启恢复。

---

## 8. 已知限制

1. **WebView2 依赖**：需要系统安装 Microsoft Edge WebView2 Runtime；极老或精简版 Windows 可能缺失。
2. **未签名**：首次运行可能触发 SmartScreen 提示；未做代码签名、自动更新、安装/卸载程序。
3. **旧版已归档**：Python/pywebview 桌面壳（v1.0.0，16.9 MB）只保留在 Releases v1.0.0 供留档，源码不再随仓库分发。
4. **单实例**：同一 Windows 用户只能开一个桌面窗口；重复双击会把已有窗口带到前台。
5. **DPAPI 绑定用户**：`api-config.json` 换 Windows 用户或换电脑无法解密，需要重新填 Key。
6. **界面技术**：WebView2 渲染 HTML/CSS/JS（与网页版保持一致排版与可视化），不是纯 Win32 原生控件；窗口壳、标题栏交互、滚动条、配置存储与后端为原生实现。
7. **外部 API**：与网页版相同——DeepSeek 只是“大模型当评委”，不是官方 AI 检测接口；GPTZero 按 `ai + 0.5 × mixed` 折算；SpeedAI 按段计费；自定义接口仅支持同步 JSON。

---

## 9. 版本

- **v2.0.0-native（2026-12-29）**：原生 C# 宿主替代 Python/pywebview；修复启动卡顿/未响应、启动画面不能拖动；缓存启动画面位图；拖动消息 rAF 节流；去除重合成 CSS（feTurbulence + mix-blend-mode、backdrop-filter、大面积 blur）；悬浮滚动条即时滚动；前端首屏先绑定再异步同步配置。
- **v1.0.0（旧版，已归档到 Releases v1.0.0）**：Python + pywebview 桌面壳与单文件打包。
- 数据与基准：Hello-SimpleAI HC3 / HC3-Chinese、NLPCC-2025 Shared Task 1（DetectRL-ZH）、本地知乎档案与创作者语料。
