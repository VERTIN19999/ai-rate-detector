# 文镜 · AI 率检测器

> 看清一段文字里，藏着多少 AI 的痕迹。  
> 中英双语 · 本地可解释引擎 + 可选外部 API（DeepSeek / GPTZero / SpeedAI / 自定义接口）· 句子级高亮

文镜是一个**本地网页应用**：把文章、口播稿、小红书文案、邮件或英文段落粘贴进去，它会给出 0–100 的 AI 疑似度、六维拆解、判定线索，以及逐句热力高亮。默认的本地引擎完全离线运行，文本不会上传。

> **一句话边界：** AI 率是“与 AI 常见写作特征的相似度”，不是判决书。正式用途请用多家外部 API 交叉验证，并结合写作过程、原始资料与作者说明综合判断。

---

## 下载

- **Windows 桌面版（推荐，普通用户）**：到 [Releases](https://github.com/carrotyang/ai-rate-detector/releases/latest) 下载 `WenJing-AI-Detector-v2.0.0-win-x64.exe`（v2.0.0 原生 C# 桌面宿主，约 1.4 MB，冷启动约 1 秒），双击即可使用。单文件绿色版，无需安装 Python / Node，也无需运行 PowerShell 脚本；需要系统自带的 WebView2 Runtime（Windows 11 与多数更新过的 Windows 10 已内置）。首次运行若提示“Windows 已保护你的电脑”，点击“更多信息 → 仍要运行”。旧版 v1.0.0 Python 打包 exe（约 16.9 MB、启动慢且容易“未响应”）保留在 [v1.0.0 Release](https://github.com/carrotyang/ai-rate-detector/releases/tag/v1.0.0) 留档，请勿再使用。桌面版源码在 [`desktop/`](desktop/)，可自行用 `desktop\build.ps1` 重新编译。
- **网页版 / 源码**：在仓库页面点击 **Code → Download ZIP**，解压后双击 `启动AI率检测器.bat`（或直接打开 `index.html` 使用离线本地引擎）。

> 桌面版与网页版共用同一套本地引擎（`engine.js` / `model-data.js` / `lexicon.js`），检测结果一致；区别在于桌面版有独立窗口，且 API 配置用 Windows DPAPI 加密保存。

---

## 1. 快速开始

### 方式 A：启动本地服务（推荐，支持全部功能）

双击：

```
启动AI率检测器.bat
```

脚本会调用 Windows 自带的 PowerShell 启动本机服务，并自动打开浏览器：

- 默认地址：`http://localhost:5173/`。若 5173–5177 上已有**支持 `/api/settings` 的新版文镜实例**，会直接复用并打开它；若已有实例是升级前的旧版（不支持 `/api/settings`）或端口被其它程序占用，则自动顺延到下一个端口（通常是 `5174`）启动新版
- 本地引擎：完全离线，无任何网络请求
- 外部 API：通过本机服务 `/api/proxy` 转发，避免浏览器 CORS 限制
- API 配置持久化：通过 `/api/settings` 保存到本机 `.wenjing-data\api-config.json`（见第 4 节）
- 关闭命令行窗口或按 `Ctrl+C` 即可停止服务

环境要求：Windows 10/11，PowerShell 5.1+，现代浏览器（Edge / Chrome / Firefox）。**不需要安装 Node、Python 或任何依赖。**

### 方式 B：直接打开页面（仅本地引擎）

直接双击 `index.html` 也能使用本地引擎的全部功能。  
但外部 API 模式会由浏览器直连服务商，可能被 CORS 拦截；需要外部 API 时请用方式 A。

### 第一次使用

1. 在左侧输入或粘贴文本（建议 200 字以上；支持中英混排）。
2. 点击 **检测 AI 率**，或按 `Ctrl + Enter`。
3. 右侧查看总分、六维拆解、判定线索；点击任意高亮句子查看它的分数与理由。
4. 也可以点示例按钮 **AI 腔调 / 真人写作 / English** 快速体验。

其他输入方式：导入 `.txt` / `.md`（最大 300 KB，也可直接拖入输入框）、读取剪贴板、清空；右上角可切换深色主题、查看「原理与边界」。

---

## 2. 功能清单

- **本地引擎**：纯前端 JavaScript，无第三方依赖、无网络请求、无遥测
- **中英双语**：自动识别中文为主 / English / 中英混合；中英文分别建模，混排按语言占比融合
- **可解释结果**：0–100 AI 疑似度、低 / 中 / 高三档、参考区间、可信度与短文本收缩提示
- **六维拆解**：模板化表达、句长均匀度、结构工整度、用词可预测性、人味缺乏、空泛程度
- **判定线索**：列出命中的套话、结构特征、标点偏好、口语/人味证据、具体信息密度等，标明 `＋`（指向 AI）或 `−`（指向人类）
- **句子级热力**：逐句给出疑似度与命中理由，支持点击查看；粘贴 Markdown 时忽略围栏代码块
- **报告复制**：一键复制文字版报告
- **外部 API 模式**：内置 DeepSeek（大模型评审，非官方检测接口）、GPTZero、SpeedAI 适配器，以及通用自定义 HTTP 接口；支持分段/点名句结果展示
- **隐私设计**：本地模式不联网；通过启动脚本运行时，API 配置保存在本机服务文件并同步到浏览器 localStorage（均为明文，见第 8 节）；本机代理不记录正文与密钥
- **持久化**：API 配置跨端口、跨重启、跨浏览器保留；重复双击启动脚本会复用已有实例，不再另开端口导致“Key 消失”

---

## 3. 界面使用说明

### 3.1 结果页怎么读

| 元素 | 含义 |
|---|---|
| 大数字 / 仪表盘 | AI 疑似度（0–100），颜色随低 / 中 / 高变化 |
| 低疑似 / 中疑似 / 高疑似 | 中文：< 50 / 50–74 / ≥ 75；英文：< 52 / 52–79 / ≥ 80 |
| 参考区间 | 结合文本长度与不确定性的启发式区间，文本越短越宽 |
| 六维拆解 | 六个分项“AI 倾向分”，均为越高越像 AI；**不是总分的简单平均**，也不各自独立判决 |
| 判定线索 | 本地引擎给出的可核对依据；`＋` 表示符合 AI 写作习惯，`−` 表示人类写作痕迹 |
| 句子热力 | 低疑似（绿）/ 中疑似（黄）/ 高疑似（红）背景；点击任意句查看命中词与理由 |

> 总分由“统计模型概率”与“高置信度规则证据”叠加得到，因此可能出现“某一维分数不高但总分偏高”的情况（例如文章没有套话，但句长极均匀、结构高度对称、几乎没有具体信息）。

### 3.2 关于“AI 率”的三个诚实提醒

1. **会误报**：正式、经过编辑的人类写作，翻译腔文本，结构清晰的说明文、学术摘要、要点笔记，都可能得到中等甚至偏高的分数。
2. **会漏报**：被要求“写得更口语、更随意”的 AI 文本，经过人工深度改写的 AI 草稿，或模仿特定作者风格的文本，可能得到偏低的分数。
3. **短文本不稳定**：几十个字的文本几乎没有统计稳定性；请以低 / 中 / 高倾向为主，不要盯着具体数字。

---

## 4. 外部 API 配置

在输入卡片右上角切换到 **外部 API**。

**密钥保存位置（两层）：**

1. **本机服务文件（主）**：通过 `启动AI率检测器.bat` 打开时，配置会自动 POST 到 `/api/settings`，写入项目目录下的 `.wenjing-data/api-config.json`（UTF-8 JSON，**明文**，已加入 `.gitignore`，且不会被静态服务对外提供）。端点需要一次性会话令牌 `X-App-Token`。
2. **浏览器 `localStorage`（镜像）**：同一份配置同时写入当前 origin 的 `localStorage`（键名 `wenjing.api.v1`）。

因此：

- 换端口（例如 5173 → 5174）、重启服务、换浏览器、清浏览器缓存后，只要 `.wenjing-data/api-config.json` 还在，Key 和模型选择都会自动恢复；
- 直接双击 `index.html`（`file://`）时没有本机服务，只能存在当前浏览器的 localStorage 中，换浏览器/换路径不会共享；
- 面板底部会显示 **“本机服务保存：已开启”**；如果仍开着旧版后台，会提示 **“旧版本机服务：请关闭命令行窗口并重新双击启动脚本”**；
- 本项目**不会**把配置同步到云端或其它电脑；移动项目目录时请一并保留或删除 `.wenjing-data/`；
- 配置文件与 localStorage 都是明文存储。请不要在共享电脑上保存长期 Key，使用后可在面板清空 Key（留空即可，保存会自动覆盖旧值），或删除 `.wenjing-data/api-config.json`。

所有外部请求都经本机服务 `POST /api/proxy` 转发（`server.ps1` 安装有一次性会话令牌校验 `X-App-Token`，其它网页无法滥用该代理）。服务不写请求日志。

### 4.1 DeepSeek（大模型评审，非官方检测接口）

> **先说清楚：** DeepSeek 官方**没有**提供“AI 文本检测 / AIGC 检测”API。这里接入的是 DeepSeek 的通用对话接口 `chat/completions`：把待检测文本交给 `deepseek-flash` 或 `deepseek-v4-pro`，让它按固定提示词当“评委”并输出 JSON 分数。**这是大模型评审，不是校准过的 AI 检测器，也不是 DeepSeek 官方判定。**

- 接口：`POST https://api.deepseek.com/chat/completions`
- 鉴权：`Authorization: Bearer <你的 DeepSeek API Key>`
- 模型（按 2026-12 官方文档）：`deepseek-flash`（默认，快）或 `deepseek-v4-pro`（更强）。
  - 旧模型名 `deepseek-chat` / `deepseek-reasoner` 已于 2026-07-24 退役，本工具不再使用；如果官方之后再次调整模型名，以 <https://api-docs.deepseek.com/quick_start/pricing> 为准。
- 深度思考：面板里有「深度思考」开关。关闭时请求 `thinking: {type: "disabled"}`，更快更省；开启时请求 `thinking: {type: "enabled"}`，更慢且消耗更多 token。
- 请求格式：`messages`（system 提示词 + 用户文本）、`response_format: {type: "json_object"}`、`thinking`、`max_tokens`、`stream: false`。提示词要求模型只输出 JSON：
  ```json
  {"ai_rate": 0, "summary": "……", "reasons": ["……"], "highlights": [{"text": "原文逐字句子", "score": 0, "reason": "……"}]}
  ```
- 换算：`ai_rate` 为 0–100 的整数（若模型返回 0–1 小数会自动 ×100）；界面使用外部 API 通用分档 35 / 65，并展示：
  - **模型点名句**：模型认为最可疑的 0–4 个原文句子（不是逐句打分）；
  - **模型评审理由**：2–4 条；
  - **模型/思考模式/Token 用量**等 API 返回信息。
- 限制与风险：
  - 单次最多 **30,000 字符**，不自动分段；超长请分段检测。
  - 分数受提示词、模型版本、文本风格与**提示注入**影响；如果文本本身就是 DeepSeek 写的，还可能出现“自己评自己”的偏差。
  - 本工具只做了基础防注入（把文本包在 `<text_to_evaluate>` 中、要求忽略文本内指令），不能保证模型完全不受影响。
  - 结果区会固定显示“非官方检测接口”的警示；请勿把它当作知网/维普或学术不端的判定依据。
- Key 获取：<https://platform.deepseek.com/api_keys>（按量计费，以官方页面为准）

### 4.2 GPTZero

- 接口：`POST https://api.gptzero.me/v2/predict/text`
- 鉴权：`x-api-key: <你的 Key>`
- 请求体：`{ "document": "<文本>" }`
- 说明：按 GPTZero 当前文档，非英文文本会自动使用多语言模型；但官方明确优化语言以英语等为主，**英文效果通常优于中文**。
- 换算：GPTZero 返回 `class_probabilities { ai, mixed, human }` 与 `predicted_class`。本工具头部的 AI 率按
  `ai + 0.5 × mixed` 折算为 0–100，并同时展示三类原始概率；页面还会显示官方 `confidence_category`、模型版本与 `result_message`。
- 句子级结果：使用 `documents[0].sentences[]` 的 `generated_prob` 与 `highlight_sentence_for_ai`；`should_mask=true` 的标题/参考文献等会被跳过。
- Key 获取：<https://app.gptzero.me/app/api>（以官方页面为准）

### 4.3 SpeedAI（国内检测口径）

- 接口：`POST https://api.speedai.com/open/v1/detect`
- 鉴权：`Authorization: Bearer <你的 Key>`
- 请求体：`{ "text": "...", "platform": "zhiwang | weipu | turnitin" }`
- 单次上限：1,000 字符；本工具会自动按段落/句子边界切分，最多 15 段（约 15,000 字符），逐段请求后按字符数加权汇总，并累计返回的 `cost` 与 `points_left`。
- 长文会发起多次请求并**按段计费**；若中途失败，错误信息会注明已完成段数与可能已产生的计费。
- 说明：SpeedAI 是第三方商业服务，本工具与其无关联；价格、口径、准确性与数据处理方式请以其官网/控制台为准。

### 4.4 自定义 HTTP 接口

适用于任何**同步返回 JSON 分数**的接口。展开「自定义接口参数」填写：

| 字段 | 说明 | 示例 |
|---|---|---|
| 请求地址 | 仅支持 `http://` / `https://` | `https://example.com/api/detect` |
| 鉴权 Header 名 / Key 前缀 | 可选；最终 Header 值为 `前缀 + Key` | `Authorization` / `Bearer ` |
| 请求体模板 | `{{text}}` 会替换为**已做 JSON 转义**的文本（模板里保留引号） | `{"text": "{{text}}"}` |
| AI 分数的 JSON 路径 | 支持点号与数组下标 | `ai_rate`、`data.score`、`result[0].ai_rate` |
| 分数刻度 | 0–1 小数 / 0–100 百分制 | `0–1` |
| 分段结果（可选） | 分段数组路径、文本路径、分数字段、分段刻度 | `paragraphs` / `text` / `ai_rate` / `0–1` |

示例：响应

```json
{
  "data": {
    "score": 0.66,
    "parts": [
      { "text": "第一段……", "score": 0.70 },
      { "text": "第二段……", "score": 0.52 }
    ]
  }
}
```

对应配置：分数路径 `data.score`、刻度 `0–1`、分段数组路径 `data.parts`、分段文本路径 `text`、分段分数字段 `score`、分段刻度 `0–1`。

> 注意：自定义接口只做 JSON 解析与展示，本工具不校验其准确性、合规性或数据处理方式；`score` 超出刻度范围会直接报错而不是静默截断。

---

## 5. 本地引擎是怎么工作的

### 5.1 流程

```
文本规范化 → 段/句切分（保留句子用于高亮）
   ├─ 高置信度规则层：中英词典（套话/开头结尾/连接词/排比/口语/缩写）+ 列表、破折号、序数词分段
   ├─ 13 维统计特征 → 中文 / 英文逻辑回归（带系数符号约束）
   └─ 规则融合：p = 1 − (1 − p_model) × (1 − 0.85 × ruleStrength)
→ 短文可靠性收缩 → AI 率、区间、档位、六维、线索、句子热力
```

### 5.2 为什么需要规则融合

纯统计模型在训练集上容易学到“口语化 = 人类”。但现代 AI 完全可以写出带“你想想”“说实话”的口播稿、带缩写的 LinkedIn 帖子和带数字的邮件。  
因此：

- 统计模型只使用 13 维**方向受约束**的特征（系数符号与先验一致，不会出现“越像 AI 反而越减分”的反转）；
- 高置信度规则证据（权重 ≥ 1.6 的套话/首尾公式、排比句式、列表、连续破折号、≥3 个序数词分段、均匀句长等）会以 `ruleStrength` 的形式与模型概率叠加；
- 这样，口语化表达可以降低“模型概率”，但不会抵消明显的 AI 模板痕迹。

### 5.3 六维指标

| 维度 | 计算要点 | 是否进入总分模型 |
|---|---|---|
| 模板化表达 | 高/中置信度 AI 词典命中密度与种类（按 0–1 指数饱和映射） | 规则层 + 模型特征 |
| 句长均匀度 | 句长变异系数 CV 映射；句数 < 5 时向 50 收缩 | 是 |
| 结构工整度 | 对称/递进句式、列表/标题/加粗、首尾公式、段落长度均匀度、句首重复 | 规则层 + 模型特征 |
| 用词可预测性 | HC3 同题对照的文体 token log-odds 归一化分数 | **否，仅展示** |
| 人味缺乏 | 口语/缩写密度、人称密度、问句密度的反向信号 | 是（口语、问句）；人称仅展示 |
| 空泛程度 | 数字/时间/金额/引号内容/来源词/URL 密度的反向信号 | 是 |

> “用词可预测性”没有进入总分模型：实验发现它会天然惩罚任何正式说明文（包括真人写的知乎长文），产生大量误报，因此降级为分项参考。

### 5.4 文本长度与可靠性

- 阅读单位：1 个汉字 = 1；1 个英文单词/数字 ≈ 1.8。
- 可靠性 `rel = clamp(units / 220, 0.2, 1)`；最终概率按 `0.3 + 0.7 × rel` 向 50 收缩。
- 参考区间半宽 `= 5 + (1 − rel) × 16 + p(1−p) × 12`（再限制在 5–28 个百分点）。
- 低于约 160 单位会提示“文本偏短”；低于 70 单位会提示“文本很短”。

### 5.5 阈值

| 语言 | 低疑似 | 中疑似 | 高疑似 |
|---|---|---|---|
| 中文 | 0–49 | 50–74 | 75–100 |
| 英文 | 0–51 | 52–79 | 80–100 |

阈值由验证集 TPR 与 OOD 真人语料误报率权衡得到，不是法律、学术或平台标准。外部 API 模式统一使用 35 / 65 的通用分档，并同时展示服务商原始结论。

---

## 6. 实测表现（如实报告）

以下为最终版本在本机数据上的端到端结果。**这些数字衡量的是与训练分布/真人语料的可分性，不等于真实世界准确率，也不能与商业检测器的宣传指标直接比较。**

| 数据集 | 语言 | 样本 | AUC | 高疑似召回 | 高疑似误报 / 真人高疑似率 | 说明 |
|---|---|---|---|---|---|---|
| NLPCC-2025 dev | 中 | 2,800（1,700 AI / 1,100 人） | 0.972 | 86.0% | 4.7% | 与训练集同源（餐厅点评改写），偏乐观 |
| NLPCC-2025 test | 中 | 11,000（约 5.5k / 5.5k） | 0.880 | 41.2% | 2.7% | 分布外：DeepSeek 创意写作、混合/改写/变长攻击等 |
| HC3-Chinese 留出 | 中 | 1,000（500 / 500） | 0.880 | 59.4% | 6.0% | 问答对话体；AI 回答与人类回答风格差异大 |
| HC3-English 留出 | 英 | 1,200（600 / 600） | 0.838 | 50.7% | 7.3% | 同上；英文模型对口语化/个人化 AI 文本较保守 |
| 本地真人语料留出 | 中 | 767（全部人类） | — | — | **4.4%** | 知乎档案 + 5 位创作者；中+高疑似合计 17.6%，p90 = 61 |
| 人工留出评测集 | 中英 | 26（16 AI / 10 人） | — | 13/16 高、3/16 中、0 低 | 9/10 低、1/10 中、0 高 | 作者自行编写的现代风格样本，规模很小，仅供 sanity check |

**解读：**

- 在“像不像训练数据里的 AI 文章”这件事上，本地引擎有明显区分度；对分布外文本（尤其是没有模板痕迹的现代 AI 创意写作、口语化 AI 邮件/社媒）召回率有限，这是纯本地轻量模型的固有限制。
- 真人语料上仍有约 **4.4% 被判为高疑似、17.6% 被判为中或高疑似**。正式场景请务必人工复核，或叠加外部 API。
- 外部 API 的准确率取决于服务商；本工具只负责调用、换算、展示与错误处理，**没有**用真实付费 Key 做大规模准确率评测。
- **DeepSeek 大模型评审不在上表中**：它没有官方 AI 检测接口，也未做准确率校准；其分数与本地引擎、GPTZero、SpeedAI 不在同一尺度上，只能作为“另一个模型的参考意见”。

评测脚本可复现：`tools/calibrate/eval_sets.mjs`、`tools/calibrate/eval_manual.mjs`（需要先按第 9 节生成校准数据）。

---

## 7. 已知局限

1. **风格检测不是作者鉴定**：AI 可以被要求模仿人类风格，人类也可以写得很模板化。
2. **误报风险集中在正式文本**：说明文、学术摘要、政策/报告、要点式笔记、翻译文本更容易偏高。
3. **漏报风险集中在自然口语 AI**：没有套话、句长错落、带个人化表达的现代 AI 文本容易被低估；口头化 AI 文本被规则层兜住的只是其中一部分。
4. **中文训练数据偏新闻/评论/问答/创意写作**：对小红书、营销软文、法律文书、医学论文等垂直领域没有专门校准。
5. **英文训练主要来自 HC3（ChatGPT 时代）**：现代模型（GPT-4o/Claude/Gemini 等）的英文风格覆盖不足；英文阈值定得比中文更保守。
6. **列表与结构特征的双刃剑**：人类笔记、大纲、参考要点也会使用列表和序数词，可能被判为中/高疑似。
7. **外部 API 限制**：DeepSeek 是“大模型当评委”，不是官方 AI 检测接口，单次 30,000 字符、不自动分段，受提示词/模型版本/提示注入影响，且可能有自我偏好偏差；GPTZero 的 `mixed` 折算权重 0.5 是本工具的选择，不是官方“AI 率”；SpeedAI 单次 1000 字符，最多自动分 15 段；自定义接口只支持同步 JSON 响应，不支持轮询/异步任务。
8. **模型名会变**：DeepSeek 的 `deepseek-chat` / `deepseek-reasoner` 已于 2026-07-24 退役；本工具按 2026-12 文档使用 `deepseek-flash` / `deepseek-v4-pro`。若官方再次更名，接口会报“模型不存在”，需要更新 `assets/app.js` 中的 `DEEPSEEK_MODELS` 与下拉选项。
9. **摘要与表格**：不解析 Word/PDF 样式，只按纯文本处理；表格、脚注、参考文献可能干扰分析。

---

## 8. 隐私与安全

- **本地引擎**：分析在浏览器内完成，无网络请求。页面不加载任何外部字体、CDN、统计脚本或第三方资源。
- **不保存文本**：切换模式、刷新页面、关闭页面后，输入文本与检测结果都不会被本工具保存。持久化的只有主题、引擎模式与 API 配置/密钥。
- **外部 API**：切换后文本会发送给你选择的服务商，并附带你的密钥；请阅读服务商条款。第三方服务的数据处理方式不在本工具控制范围内。
- **本机服务**：
  - 仅绑定 `localhost`（`HttpListener` 前缀为 `http://localhost:<port>/`）；再次启动时会先探测 5173–5177，发现已有文镜实例就直接复用并打开它，不会另开新端口。
  - 只提供 `index.html` 与 `assets/` 静态文件，`tools/`、`tests/`、`server.ps1`、`.wenjing-data/` 等不会通过静态服务暴露。
  - 页面加载时注入一次性随机令牌；`/api/proxy`、`/api/settings` 都必须携带 `X-App-Token`，其它网页无法跨站读写本机配置或滥用本机代理。
  - **配置落盘**：`/api/settings` 会把 API 配置（含明文 Key）写入 `.wenjing-data/api-config.json`；这是为了跨端口/跨浏览器保留 Key 而做的本机持久化设计。`.gitignore` 已忽略该目录；本工具不会把它上传到任何地方。删除该文件或清空面板里的 Key 即可清除。
  - 不记录或落盘请求正文、响应正文、API Key 到日志；控制台只输出启动信息（`/api/settings` 本身会把配置写入上述文件）。
  - `/api/proxy` 的目标地址仅限 `http://` 或 `https://`；本机代理未做外网/内网地址过滤，但已由令牌保护，且只在本机运行。
- **密钥存储（两层）**：本机文件 `.wenjing-data/api-config.json`（主）与浏览器 `localStorage`（键名 `wenjing.api.v1`，镜像；包含 DeepSeek / GPTZero / SpeedAI / 自定义接口各自的 Key）。两者都是明文；共享电脑上请不要填写长期密钥，或使用后清空并删除 `.wenjing-data/`。
- **DeepSeek 评审的数据**：选择 DeepSeek 时，文本会发送至 `api.deepseek.com` 用于本次评审；本工具不保存文本，但 DeepSeek 按其自身条款处理请求。
- **内置接口地址**：`app.js` 中固定为官方地址。代码里保留了一个 `window.__WENJING_TEST_ENDPOINTS__` 钩子仅用于自动化测试指向本地 mock；正常打开页面不会定义它。
- **无遥测**：本工具不收集、不上报任何使用数据。

---

## 9. 项目结构

```
ai-rate-detector/
├─ index.html                     # 页面结构
├─ 启动AI率检测器.bat              # 双击启动（调用 server.ps1 并打开浏览器；已有实例会复用）
├─ server.ps1                     # 本机静态服务 + /api/proxy + /api/settings（UTF-8 with BOM，勿去 BOM）
├─ .gitignore                     # 忽略 .wenjing-data/（本机 API 配置）与 Python 缓存
├─ .wenjing-data/                 # 运行时自动生成：api-config.json（明文 Key，不随项目分发）
├─ README.md
├─ assets/
│  ├─ styles.css                  # 全部样式（含深色主题、响应式、动效降级）
│  ├─ lexicon.js                  # 中英 AI 词典 / 口语人味 / 具体信息规则
│  ├─ model-data.js               # 自动生成：13 维模型参数、阈值、token 权重（勿手改）
│  ├─ engine.js                   # 本地引擎：切分、特征、融合、维度、线索、句子热力
│  ├─ app.js                      # UI 逻辑、API 适配器（DeepSeek / GPTZero / SpeedAI / 自定义）
│  └─ favicon.svg
├─ desktop/                        # Windows 原生桌面版（v2.0.0，C# 宿主 + 内嵌 WebView2 页面）
│  ├─ native/WenJingDesktop.cs     # 原生 C# 5 宿主：单实例 / 启动画面 / WebView2 / 本地服务 / 窗口控制
│  ├─ native/sdk/                  # WebView2 SDK 1.0.3856.49
│  ├─ web/                         # 桌面版页面（自定义标题栏、悬浮滚动条）与共用引擎
│  ├─ build.ps1                    # 一键编译（.NET Framework csc.exe）→ dist\文镜AI率检测器.exe
│  └─ README.md                    # 桌面版说明（修复记录、构建、验证）
├─ tests/
│  └─ engine.test.mjs             # 引擎回归测试（14 个用例）
└─ tools/calibrate/
   ├─ build_dataset.py            # 采样并生成 train / val / test JSONL
   ├─ build_tokens.py             # 从 HC3 同题对照生成文体 token 权重
   ├─ extract_features.mjs        # 用与浏览器完全相同的引擎提取特征
   ├─ extract_all.mjs             # 批量提取
   ├─ train_model.py              # 训练带符号约束的逻辑回归并导出 model-data.js
   ├─ eval_sets.mjs               # 端到端评测（JSONL 数据集）
   ├─ eval_manual.mjs             # 人工留出评测集打分
   ├─ manual_samples.json         # 26 条人工留出评测样本（不参与训练）
   └─ extra_train_samples.json    # 22 条补充训练样本（与评测集不重叠）
```

`server.ps1` 必须保留 UTF-8 BOM，否则旧版 Windows PowerShell 5.1 会按系统 ANSI 编码读取，导致中文字符串乱码或解析错误。若编辑后丢失 BOM，可用以下命令恢复：

```powershell
$p = "server.ps1"
$t = [IO.File]::ReadAllText($p, [Text.Encoding]::UTF8)
[IO.File]::WriteAllText($p, $t, (New-Object Text.UTF8Encoding($true)))
```

---

## 10. 开发、测试与重新校准

### 10.1 运行测试

需要 Node.js 18+（开发时使用 Node 24）：

```powershell
node --test tests/engine.test.mjs
node tools/calibrate/eval_manual.mjs
```

### 10.2 校准数据准备

以下数据**不随项目分发**，请自行下载到 `%AIRATE_WORK%\datasets\`（默认 `%TEMP%\airate-work\datasets`）：

```
%AIRATE_WORK%\datasets\
├─ hc3\
│  ├─ zh.jsonl      ← Hello-SimpleAI/HC3-Chinese  all.jsonl
│  └─ all.jsonl     ← Hello-SimpleAI/HC3（英文） all.jsonl
├─ nlpcc_train.json         ← NLPCC-2025 Task 1 / DetectRL-ZH  data/train.json
├─ nlpcc_dev.json           ← data/dev.json
└─ nlpcc_test_labeled.json  ← data/test_with_label.json
```

参考来源：

- HC3-Chinese：<https://huggingface.co/datasets/Hello-SimpleAI/HC3-Chinese>（镜像：<https://hf-mirror.com/datasets/Hello-SimpleAI/HC3-Chinese>）
- HC3：<https://huggingface.co/datasets/Hello-SimpleAI/HC3>
- NLPCC-2025 Task 1：<https://github.com/NLP2CT/NLPCC-2025-Task1>
- 本地真人语料：工作区 `..\data\zhihu-archive`（4894 篇）与 `..\data\zhihu`（5 位创作者）

> 各数据集仅供研究与学习使用，请遵守其原始许可与条款；若用于商业用途请自行评估。本仓库只分发模型参数与规则，不包含原始文本。`build_dataset.py` 默认从本仓库的上级目录读取 `data\zhihu-archive` 与 `data\zhihu`。

### 10.3 重新生成模型

```powershell
$env:AIRATE_WORK = "C:\Users\26903\AppData\Local\Temp\opencode\airate-work"
$env:PYTHONIOENCODING = "utf-8"

python tools\calibrate\build_dataset.py
python tools\calibrate\build_tokens.py
node   tools\calibrate\extract_all.mjs $env:AIRATE_WORK
python tools\calibrate\train_model.py
node   tools\calibrate\eval_sets.mjs $env:AIRATE_WORK
node   tools\calibrate\eval_manual.mjs
```

依赖：Python 3.10+（仅需 `numpy`）、Node.js 18+。  
训练脚本会把模型参数写入 `assets/model-data.js`；如果修改了 `engine.js` 的特征列表或特征公式，必须重新执行 `extract_all.mjs` 与 `train_model.py`。

**校准流程简述：**

1. 采样 HC3 中英同题对照、NLPCC-2025 训练集（ASAP / CNewSum / CSL 三个来源域 × 人类 / GPT-4o / GLM / Qwen）、本地真人语料训练部分，以及 `extra_train_samples.json`；固定随机种子 42。
2. 从 HC3 同题对照中提取 token 文体权重（中文为话语词白名单的 2–4 gram；英文为功能词/话语词白名单的 unigram + bigram），避免把医疗/金融/餐厅等话题词当成 AI 特征。
3. 用与浏览器相同的 `engine.js` 提取 13 维特征；对中英文分别做 L2 逻辑回归，通过“符号约束 + 内部验证集选 λ”训练。
4. 在验证集与 OOD 真人语料上校准分语言阈值（中文 50/75，英文 52/80），再在留出集与人工样本上评测。

### 10.4 修改建议

- **增加 AI 套话**：编辑 `assets/lexicon.js`，注意 `w ≥ 1.6` 会进入规则融合层（更强但更易误报），`w < 1.6` 主要影响模板统计与模型特征。
- **调整融合权重**：`model-data.js` 的 `ruleFusion.weight` 默认为 `0.85`（由 `train_model.py` 导出）；调高会更灵敏，调低会更保守。
- **调整阈值**：`train_model.py` 顶部的 `THRESHOLDS`，重新训练导出。
- **增加外部 API**：在 `app.js` 的适配器区新增 `callXxx` 函数并在 `detectWithApi` 中分发；返回与本地结果结构兼容的对象即可复用现有结果渲染。

---

## 11. 常见问题

**Q：为什么同一个 AI 文本有时只得到中疑似？**  
A：本地引擎对没有明显套话、口语化或创意写作类 AI 文本较保守；另外文本越短，分数越向 50 收缩。可换用外部 API 交叉验证。

**Q：为什么我的人类文章得到中疑似？**  
A：格式正式、列表多、句长整齐、缺少具体数字/口语词都会推高“AI 倾向分”。看“判定线索”里哪些是人类证据（`−`），并把它理解为“需要复核”而不是“被判定为 AI”。

**Q：为什么界面显示 `localhost:5173` 打不开？**  
A：端口可能被占用，启动脚本会自动顺延；请查看命令行窗口打印的“本地地址”。若被安全软件拦截 PowerShell，可手动在该目录执行 `powershell -ExecutionPolicy Bypass -File server.ps1`。

**Q：外部 API 报 CORS / 无法连接本机服务？**  
A：请通过 `启动AI率检测器.bat` 启动后再使用外部 API；直接双击 `index.html` 只保证本地引擎可用。

**Q：为什么 SpeedAI 检测长文花了很多积分？**  
A：SpeedAI 单次最多 1,000 字符，超出部分会自动分段逐次计费；结果区会显示分几段和累计 `cost`，请留意余额。

**Q：GPTZero 的 AI 率和官网看到的不一样？**  
A：本工具把 `ai + 0.5 × mixed` 作为 0–100 的头部疑似度，而 GPTZero 的 `predicted_class` 是三分类；请同时看“API 分类概率”和“API 返回信息”。官方原始字段没有被修改。

**Q：DeepSeek 的分数是 DeepSeek 官方的 AI 率吗？**  
A：不是。DeepSeek 官方没有 AI 文本检测 API。本工具调用的是通用的 `chat/completions`，让 `deepseek-flash` / `deepseek-v4-pro` 按提示词输出 JSON 评审分数，所以它只是“让 DeepSeek 当评委”。模型评审可能受提示词、文本风格、提示注入影响；如果待测文本本身就是 DeepSeek 写的，还可能有自我偏好偏差。结果页会明确标注这一点。

**Q：为什么之前 DeepSeek API Key 重新进去就消失？现在怎么保存的？**  
A：旧逻辑只把 Key 存在浏览器 `localStorage`，而 `localStorage` 按“协议 + 主机 + 端口”隔离：启动脚本换端口（例如 5173 → 5174）、换浏览器、用 `file://` 打开，或浏览器清理本地数据，都会让 Key 看起来“消失”。现在通过启动脚本运行时，配置会保存到本机文件 `.wenjing-data/api-config.json`（经 `/api/settings`），并在加载时优先恢复；同时再次启动会复用已有实例，不再另开端口。面板底部显示“本机服务保存：已开启”即表示生效。

**Q：DeepSeek 下拉里为什么没有 deepseek-chat / deepseek-reasoner？**  
A：按 DeepSeek 官方文档，这两个旧模型名已于 2026-07-24 退役；现在使用 `deepseek-flash` 和 `deepseek-v4-pro`，思考模式通过 `thinking` 参数开关（旧名在 2026 年 4–7 月只是临时指向新模型）。

**Q：面板底部提示“旧版本机服务”或“仅浏览器保存”怎么办？**  
A：“旧版本机服务”说明你当前这个页面连接的仍是升级前启动的旧进程（没有 `/api/settings`）。直接重新双击 `启动AI率检测器.bat`：新脚本会跳过旧实例，自动在下一个端口（通常是 `5174`）启动新版并打开；也可以先关闭之前的命令行窗口再启动，继续使用 `5173`。“仅浏览器保存”通常是因为直接双击了 `index.html`（`file://` 没有本机服务），或本机配置文件写入失败。要启用持久化，请用启动脚本打开并确认 `.wenjing-data/api-config.json` 可写。

**Q：DeepSeek 报 401 / 402 / 400 怎么办？**  
A：401 是 API Key 无效；402 是账户余额不足，需要到 DeepSeek 平台充值；400 常见于模型名失效或参数问题；429 是请求过于频繁。错误信息会直接显示在结果区。

**Q：支持图片 / PDF / Word 吗？**  
A：当前版本只接受文本（粘贴、txt、md）；不做图片 AI 检测，也不直接解析 PDF/docx。Word/PDF 请先复制纯文本（注意表格和参考文献会干扰分析）。

---

## 12. 版本与致谢

- **v2.0.0**（2026-12-29）：Windows 原生 C# 桌面版（`desktop/`，约 1.4 MB，冷启动约 1 秒）替代 Python/pywebview 打包；修复启动卡顿/“未响应”、启动画面不可拖动；去掉 `feTurbulence` 纸纹、`backdrop-filter` 毛玻璃、大面积 `blur` 等重合成开销，悬浮滚动条改为即时滚动；前端首屏先绑定事件再异步同步本机配置，`/api/settings` 增加 4 秒超时兜底。检测引擎未改动（14 个引擎回归测试通过）。
- **v1.0.0**：本地引擎（13 维符号约束逻辑回归 + 规则融合 + 分语言阈值）、六维与线索、句子热力、DeepSeek / GPTZero / SpeedAI / 自定义 API、本机代理、**API 配置本机持久化（`.wenjing-data/api-config.json` + 已有实例复用）**、深色主题、移动端适配、14 个引擎测试。
- 数据与基准：Hello-SimpleAI HC3 / HC3-Chinese、NLPCC-2025 Shared Task 1（DetectRL-ZH）、本地知乎档案与创作者语料。
- 外部接口文档：DeepSeek API（<https://api-docs.deepseek.com/>，模型名与参数按 2026-12 文档）、GPTZero API（<https://docs.gptzero.me/>）与 SpeedAI 开放平台（<https://speedai.com/open/docs/rest-api>）；接口字段、模型名与计费规则可能随服务商更新，若遇变更请以官方文档为准并调整 `assets/app.js` 适配器。
- 本项目与上述数据提供方、DeepSeek、GPTZero、SpeedAI 均无隶属或背书关系。
