/*
 * 文镜 · 本地 AI 特征词典
 * ------------------------------------------------------------
 * 这是可解释规则层的词典：AI 常见套话 / 结构词 / 口语人味词。
 * 它只提供特征，不直接决定最终分数；最终分数来自 model-data.js 中的
 * 逻辑回归模型（由 tools/calibrate 训练得到）。
 *
 * cat 取值：
 *   opening / closing / connector / template / chat  → AI 模板化表达
 *   symmetry                                         → 对称/排比句式
 *   colloquial / contraction                         → 人类口语痕迹
 */
(function (root, factory) {
  const data = factory();
  if (typeof module === 'object' && module.exports) module.exports = data;
  else root.WenJingLexicon = data;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const ZH_AI = [
    // ---------- 开头公式 ----------
    { cat: 'opening', w: 3.0, label: '在当今……时代/社会', re: /在当今[^。！？\n]{0,18}(?:时代|社会|世界)/g },
    { cat: 'opening', w: 2.6, label: '随着……的发展', re: /随着[^。！？\n]{0,22}(?:的)?(?:飞速|快速|迅猛|不断|持续)?(?:发展|进步|普及|兴起|推进|演变|到来)/g },
    { cat: 'opening', w: 2.3, label: '在……的背景下', re: /在[^。！？\n]{0,14}的(?:大背景|背景|浪潮|新形势|大环境)下/g },
    { cat: 'opening', w: 1.5, label: '近年来，', re: /近年来[，,]/g },
    { cat: 'opening', w: 2.5, label: '在这个……的时代', re: /在这个[^。！？\n]{0,16}的时代/g },
    { cat: 'opening', w: 1.7, label: '当我们谈论……时', re: /当我们(?:谈论|提到|谈及)[^。！？\n]{0,16}时/g },
    { cat: 'opening', w: 1.7, label: '众所周知', re: /众所周知/g },

    // ---------- 结尾公式 ----------
    { cat: 'closing', w: 3.0, label: '综上所述', re: /综上所述/g },
    { cat: 'closing', w: 2.8, label: '总而言之', re: /总而言之/g },
    { cat: 'closing', w: 2.3, label: '总的来说', re: /总的来说/g },
    { cat: 'closing', w: 2.6, label: '一言以蔽之', re: /一言以蔽之/g },
    { cat: 'closing', w: 2.4, label: '由此可见', re: /由此可见/g },
    { cat: 'closing', w: 2.2, label: '不难发现/看出', re: /不难(?:发现|看出)/g },
    { cat: 'closing', w: 2.8, label: '希望以上……有所帮助', re: /希望(?:这些|以上|本文|上述)[^。！？\n]{0,16}(?:帮助|启发|参考|思考)/g },
    { cat: 'closing', w: 2.8, label: '如果你还有其他问题', re: /(?:如果|若)(?:你|您|大家)(?:还)?有(?:任何)?(?:其他|别的)?(?:问题|疑问|想法)/g },
    { cat: 'closing', w: 2.4, label: '如有任何问题/疑问', re: /如有(?:任何)?(?:问题|疑问|建议)|如有需要/g },
    { cat: 'closing', w: 2.8, label: '欢迎随时告诉我', re: /(?:欢迎|请)随时(?:告诉|联系|提问|交流|沟通|分享)/g },
    { cat: 'closing', w: 2.6, label: '让我们一起……', re: /让我们一起/g },
    { cat: 'closing', w: 2.0, label: '愿我们/你……', re: /愿(?:我们|你|每个人|每一个)/g },
    { cat: 'closing', w: 2.2, label: '未来可期', re: /未来可期/g },
    { cat: 'closing', w: 1.6, label: '未来，……将会……', re: /未来[，,][^。！？\n]{0,22}(?:将会|必将|一定|注定)(?:更加)?/g },
    { cat: 'closing', w: 1.8, label: '在这个……的过程中', re: /在这个[^。！？\n]{0,18}的过程中/g },
    { cat: 'closing', w: 2.2, label: '只有这样，才能……', re: /只有这样[，,][^。！？\n]{0,18}才能/g },

    // ---------- 口语化 AI 常见开场 / 句式 ----------
    { cat: 'chat', w: 2.6, label: '先说结论', re: /先说(?:结论|答案|结果)[：:，,]?/g },
    { cat: 'opening', w: 1.8, label: '今天咱们聊……话题', re: /今天(?:咱们|我们|和大家)(?:就)?(?:来)?聊(?:一个|聊)?[^。！？\n]{0,18}话题/g },
    { cat: 'opening', w: 1.6, label: '在开始之前', re: /在开始之前|在正式(?:开始|讨论)之前/g },
    { cat: 'template', w: 1.8, label: '与其……不如', re: /与其[^。！？\n]{0,24}?不如/g },
    { cat: 'template', w: 2.0, label: '真正……的，不是……', re: /真正[^。！？\n]{0,16}?的[，,][^。！？\n]{0,10}?(?:从来)?不是/g },
    { cat: 'template', w: 1.8, label: '不只是……更是', re: /不只是?[^。！？\n]{0,20}?(?:更是|而是)/g },
    { cat: 'template', w: 1.6, label: '恰恰相反', re: /恰恰相反/g },
    { cat: 'template', w: 1.4, label: '你会发现/试想一下', re: /你会发现|试想一下|想象一下|不妨想想/g },
    { cat: 'template', w: 1.5, label: '背后的逻辑/本质上', re: /背后的逻辑|本质上(?:讲|说)?/g },
    { cat: 'template', w: 1.4, label: '从……的角度看', re: /从[^。！？\n]{0,10}的角度(?:来看|出发)/g },
    { cat: 'template', w: 2.0, label: '答案很简单/原因并不复杂', re: /答案(?:其实)?(?:很简单|并不复杂)|原因(?:其实)?(?:很简单|并不复杂)/g },

    // ---------- 过渡连接词 ----------
    { cat: 'connector', w: 1.5, label: '首先', re: /首先/g },
    { cat: 'connector', w: 1.6, label: '其次', re: /其次/g },
    { cat: 'connector', w: 1.4, label: '再次，', re: /再次[，,]/g },
    { cat: 'connector', w: 1.0, label: '最后，', re: /最后[，,]/g },
    { cat: 'connector', w: 1.5, label: '此外', re: /此外/g },
    { cat: 'connector', w: 1.6, label: '与此同时', re: /与此同时/g },
    { cat: 'connector', w: 1.5, label: '除此之外', re: /除此之外/g },
    { cat: 'connector', w: 0.9, label: '然而', re: /然而/g },
    { cat: 'connector', w: 1.0, label: '因此', re: /因此/g },
    { cat: 'connector', w: 1.8, label: '不仅如此', re: /不仅如此/g },
    { cat: 'connector', w: 1.8, label: '更重要的是', re: /更重要的是/g },
    { cat: 'connector', w: 2.2, label: '值得注意的是', re: /值得注意的是/g },
    { cat: 'connector', w: 2.0, label: '需要指出/注意的是', re: /需要(?:指出|注意)的是/g },
    { cat: 'connector', w: 2.0, label: '不可否认', re: /不可否认/g },
    { cat: 'connector', w: 2.0, label: '毋庸置疑', re: /毋庸置疑/g },
    { cat: 'connector', w: 1.7, label: '显而易见', re: /显而易见/g },
    { cat: 'connector', w: 1.5, label: '换句话说', re: /换句话说/g },
    { cat: 'connector', w: 1.8, label: '简而言之', re: /简而言之/g },
    { cat: 'connector', w: 1.7, label: '从某种意义上说', re: /从某种意义上(?:说|讲)/g },
    { cat: 'connector', w: 1.7, label: '从本质上讲', re: /从本质上(?:说|讲)/g },
    { cat: 'connector', w: 1.3, label: '归根结底', re: /归根结底/g },
    { cat: 'connector', w: 1.2, label: '一方面', re: /一方面/g },
    { cat: 'connector', w: 1.2, label: '另一方面', re: /另一方面/g },
    { cat: 'connector', w: 1.8, label: '总之', re: /总之/g },
    { cat: 'connector', w: 1.5, label: '第一/第二……', re: /第[一二三四五][，,、]/g },
    { cat: 'connector', w: 1.6, label: '其一/其二……', re: /其[一二三][，,、]/g },

    // ---------- 模板化大词 / 句式 ----------
    { cat: 'template', w: 1.9, label: '赋能/助力/闭环/新篇章等大词', re: /赋能|助力|抓手|闭环|底层逻辑|多维度|全方位|深度融合|高质量发展|创新驱动|可持续发展|新篇章|新征程|绘就|谱写|筑牢|夯实|添砖加瓦|保驾护航|焕发|迸发/g },
    { cat: 'template', w: 1.7, label: '至关重要/不可或缺', re: /至关重要|不可或缺|不可忽视|举足轻重|日益凸显|愈发重要/g },
    { cat: 'template', w: 1.5, label: '深远影响/现实意义', re: /深远(?:的)?(?:影响|意义)|现实意义|战略意义/g },
    { cat: 'template', w: 1.6, label: '发挥着重要作用', re: /发挥着?[^。！？\n]{0,12}(?:重要)?作用/g },
    { cat: 'template', w: 1.6, label: '扮演着……角色', re: /扮演着[^。！？\n]{0,10}角色/g },
    { cat: 'template', w: 1.7, label: '提供了新思路/新契机', re: /提供了[^。！？\n]{0,12}(?:新思路|新可能|新契机|有力支撑|坚实保障)/g },
    { cat: 'template', w: 1.9, label: '前所未有的机遇/挑战', re: /前所未有的(?:机遇|挑战|变革|发展|速度)/g },
    { cat: 'template', w: 1.5, label: '深刻变革/颠覆性', re: /深刻(?:变革|影响|改变|重塑)|颠覆性|革命性/g },
    { cat: 'template', w: 1.2, label: '系统性/显著提升/极大地', re: /系统性地?|显著(?:提升|增强|改善|提高)|极大地/g },
    { cat: 'template', w: 0.3, label: '进一步/不断/持续/全面', re: /进一步|不断|持续|全面|深入/g },
    { cat: 'template', w: 0.9, label: '彰显/诠释/践行/构建/打造', re: /(?:彰显|诠释|践行|传承|弘扬|凝聚|激发|赋予|塑造|构建|打造)(?:了|着)?/g },
    { cat: 'template', w: 0.35, label: '推动/促进/提升/优化', re: /(?:推动|促进|提升|优化|完善|加强)(?:了|着)?/g },
    { cat: 'template', w: 1.5, label: '注入活力/开启新征程', re: /转型升级|生态体系|生态圈|产业链|价值链|使命担当|时代责任|价值引领|精神内核|注入(?:新)?(?:活力|动能|动力)|开启(?:新)?(?:篇章|征程|阶段)|迈上(?:新)?(?:台阶|征程)|贡献(?:力量|智慧|方案)/g },
    { cat: 'template', w: 1.4, label: '顶层设计/新质生产力', re: /文化自信|讲好[^。！？\n]{0,8}故事|新质生产力|顶层设计|系统观念|问题导向|目标导向/g },
    { cat: 'template', w: 1.6, label: '不仅是……更是……', re: /(?:不仅|既)(?:仅)?是[^。！？\n]{0,18}(?:更是|也是|又是)/g },
    { cat: 'chat', w: 2.6, label: '当然可以', re: /当然可以/g },
    { cat: 'chat', w: 2.2, label: '以下是一些……', re: /以下是[^。！？\n]{0,10}(?:一些|几个|关于|详细)/g },
    { cat: 'chat', w: 2.8, label: '如果你还有其他问题', re: /如果你还有其他[^。！？\n]{0,10}/g },

    // ---------- 对称 / 排比 / 递进 ----------
    { cat: 'symmetry', w: 2.0, label: '不仅……而且', re: /不仅[^。！？\n]{0,26}?而且/g },
    { cat: 'symmetry', w: 1.7, label: '不仅……还', re: /不仅[^。！？\n]{0,26}?还/g },
    { cat: 'symmetry', w: 1.8, label: '不仅……更', re: /不仅[^。！？\n]{0,26}?更/g },
    { cat: 'symmetry', w: 1.6, label: '既……又', re: /既[^。！？\n]{0,22}?又/g },
    { cat: 'symmetry', w: 1.9, label: '不是……而是', re: /不是[^。！？\n]{0,26}?而是/g },
    { cat: 'symmetry', w: 1.6, label: '无论是……还是', re: /无论是?[^。！？\n]{0,22}?还是/g },
    { cat: 'symmetry', w: 1.3, label: '只有……才', re: /只有[^。！？\n]{0,22}?才/g },
    { cat: 'symmetry', w: 1.0, label: '越……越', re: /越[^。！？\n]{0,10}?越/g },
    { cat: 'symmetry', w: 1.8, label: '从……到……，从……到……', re: /从[^。！？\n]{0,10}?到[^。！？\n]{0,10}?[，,]\s*从/g },
    { cat: 'symmetry', w: 1.8, label: '让……更……，让……更……', re: /让[^。！？\n]{0,14}?更[^。！？\n]{0,8}?[，,]\s*让/g },
    { cat: 'symmetry', w: 1.5, label: '既是……也是', re: /既是[^。！？\n]{0,18}?也是/g },
    { cat: 'symmetry', w: 1.4, label: '无论……都', re: /无论[^。！？\n]{0,18}?都/g }
  ];

  const ZH_HUMAN = [
    // 句末语气词
    { cat: 'colloquial', w: 0.9, label: '语气词（吧/呢/啊/嘛）', re: /[吧呢啊嘛哈呀哦唉哎嘿呗咯啦](?=[，,。！？!?…\s”」』]|$)/g },
    // 强口语表达
    { cat: 'colloquial', w: 1.1, label: '口语表达（说实话/你看/啥）', re: /哈哈|呵呵|嘿嘿|笑死|绝了|离谱|扯淡|说真的|说实话|老实说|说白了|讲真|我跟你讲|说难听点|啥|咋|玩意儿|这事儿|那会儿|对不对|是吧|对吧|咱们|咱|你想想|你看|你说/g },
    // 弱口语虚词
    { cat: 'colloquial', w: 0.55, label: '口语虚词（其实/挺/差不多）', re: /其实|反正|干脆|索性|大概|差不多|挺(?:好|难|大|小|不错|有意思)|搞(?:得|不懂|定)|弄(?:成|得)/g },
    // 不确定 / 模糊限制
    { cat: 'colloquial', w: 0.9, label: '模糊限制（可能吧/未必）', re: /可能吧|也许吧|应该吧|大概吧|不一定|未必|不见得|鬼知道|天知道|说不准|难说/g }
  ];

  const EN_AI = [
    // ---------- opening ----------
    { cat: 'opening', w: 2.4, label: "In today's / In recent years 式开头", re: /\b(?:in today's|in an era of|in the modern|in recent years,?|over the past (?:few )?(?:years|decades)|with the rapid (?:development|advancement|growth) of|as technology continues to (?:advance|evolve)|in the ever-evolving)\b/gi },
    { cat: 'opening', w: 0.8, label: 'when it comes to', re: /\bwhen it comes to\b/gi },

    // ---------- closing ----------
    { cat: 'closing', w: 2.2, label: 'In conclusion / To sum up', re: /\b(?:in conclusion|to sum up|in summary|to conclude|all in all|ultimately|in the final analysis)\b/gi },
    { cat: 'closing', w: 3.0, label: 'I hope this helps / Let me know...', re: /\b(?:i hope this helps|hope this helps|feel free to (?:ask|reach out)|let me know if you (?:have|need)|if you have any (?:other|further|more) questions)\b/gi },
    { cat: 'closing', w: 1.8, label: 'By embracing... / Together, we can...', re: /\b(?:by embracing|by leveraging|by harnessing|together, we can|it is up to us to)\b/gi },
    { cat: 'closing', w: 1.8, label: 'The bottom line / Key takeaways', re: /\b(?:the bottom line|key takeaways|final thoughts)\b/gi },
    { cat: 'closing', w: 2.3, label: "I'd love to hear your thoughts", re: /\b(?:i(?:'d| would) love to hear|let me know (?:what you think|your thoughts)|drop a comment|share your (?:thoughts|experience))\b/gi },
    { cat: 'closing', w: 2.0, label: "What's one ... you've ...?", re: /\bwhat(?:'s| is) one\b[^?\n]{0,45}\?/gi },
    { cat: 'closing', w: 2.0, label: 'Order yours today / Limited time', re: /\b(?:order|shop|get) yours today\b|\bdon't miss out\b|\blimited[- ]time offer\b/gi },
    { cat: 'opening', w: 2.2, label: 'I hope this message finds you well', re: /\bi hope this (?:message|email) finds you well\b/gi },
    { cat: 'opening', w: 1.6, label: 'Introducing the...', re: /\bintroducing (?:the|our|a new)\b/gi },
    { cat: 'chat', w: 2.3, label: "Here's what I learned", re: /\bhere(?:'s| is) what (?:i|we) learned\b/gi },
    { cat: 'template', w: 2.0, label: "Here's why / Here's how", re: /\bhere(?:'s| is) (?:why|how|the thing)\b/gi },
    { cat: 'template', w: 2.0, label: "It's not just about... it's about", re: /\b(?:it(?:'s| is)|this is) not (?:just )?about\b[^.!?\n]{0,45}?\b(?:it(?:'s| is)|but)\b/gi },
    { cat: 'template', w: 1.8, label: 'I am writing to...', re: /\bi(?:'m| am) writing to\b/gi },
    { cat: 'template', w: 1.5, label: 'designed for / engineered with', re: /\b(?:designed|engineered|built) (?:for|with|to)\b/gi },
    { cat: 'template', w: 1.4, label: 'effortlessly / immersive / next-level', re: /\b(?:effortlessly|immerse|immersive|game[- ]changing|next[- ]level|all[- ]day comfort)\b/gi },
    { cat: 'template', w: 1.6, label: 'In a world where / Gone are the days', re: /\b(?:in a world where|gone are the days|now more than ever|at the end of the day|when it comes down to it)\b/gi },
    { cat: 'template', w: 1.5, label: 'Let that sink in / Read that again', re: /\b(?:let that sink in|read that again|think about it)\b/gi },
    { cat: 'template', w: 1.6, label: 'What if I told you', re: /\bwhat if i told you\b|\bimagine (?:a|this|for a moment)\b/gi },

    // ---------- connectors ----------
    { cat: 'connector', w: 1.3, label: 'Moreover / Furthermore / Additionally', re: /\b(?:moreover|furthermore|additionally|consequently|nevertheless|nonetheless|therefore|thus|hence|firstly|secondly|thirdly|lastly|in addition)\b/gi },
    { cat: 'connector', w: 1.7, label: 'It is important to note / Notably', re: /\b(?:it is important to note|it is worth noting|it's worth noting|notably|importantly|interestingly)\b/gi },
    { cat: 'connector', w: 0.9, label: 'On the one hand / On the other hand', re: /\b(?:on the one hand|on the other hand)\b/gi },
    { cat: 'connector', w: 0.45, label: 'However / For example / Indeed', re: /\b(?:however|as a result|for instance|for example|in other words|in fact|indeed)\b/gi },

    // ---------- template ----------
    { cat: 'template', w: 2.2, label: 'delve / tapestry / testament / pivotal', re: /\b(?:delve(?:s|d|ing)?|tapestry|testament|ever-evolving|ever-changing|pivotal|intricate|meticulous(?:ly)?|seamless(?:ly)?|holistic|multifaceted|nuanced|unwavering|profound|vibrant|burgeoning|plethora|myriad|paradigm shift|game[- ]changer|cutting-edge|state-of-the-art|synergy|spearhead|cornerstone|catalyst|transformative|revolutionize)\b/gi },
    { cat: 'template', w: 1.7, label: 'unlock the potential / navigate the 等搭配', re: /\b(?:embark(?:ing)? on|unlock(?:ing)? the (?:full )?potential|harness(?:ing)? the power|shed(?:ding)? light on|pav(?:e|ing) the way|bridg(?:e|ing) the gap|double-edged sword|foster(?:ing)? a sense of|create a sense of|a sense of|navigat(?:e|ing) the|in the realm of|the world of|the power of|the importance of|the advent of)\b/gi },
    { cat: 'template', w: 1.9, label: 'It is essential / plays a vital role', re: /\b(?:it is essential to|it is imperative|it is crucial to|plays? a (?:vital|crucial|key|significant|pivotal) role|serves? as a testament|stands? as a testament|cannot be overstated|more than just)\b/gi },
    { cat: 'template', w: 0.7, label: 'leverage / robust / landscape 等抽象词', re: /\b(?:robust|comprehensive|streamline(?:s|d)?|optimize(?:s|d)?|leverage(?:s|d|ing)?|facilitate(?:s|d)?|innovative|dynamic|resilient|cultivate|empower(?:s|ing)?|elevate|enhance(?:s|d|ing)?|foster(?:s|ing)?|underscore(?:s|d|ing)?|realm|landscape|ecosystem|framework)\b/gi },
    { cat: 'chat', w: 3.5, label: 'As an AI language model', re: /\bas an ai(?: language model)?\b/gi },
    { cat: 'chat', w: 2.8, label: 'Certainly! Here is...', re: /\b(?:certainly|sure)! here(?:'s| is)\b/gi },
    { cat: 'chat', w: 2.2, label: 'Here are some...', re: /\bhere are (?:some|a few|several)\b/gi },
    { cat: 'chat', w: 1.8, label: 'Below is a...', re: /\bbelow is a\b/gi },
    { cat: 'chat', w: 2.2, label: "Let's explore / dive in", re: /\blet's (?:explore|dive|take a look|break (?:it|this) down)\b/gi },

    // ---------- symmetry ----------
    { cat: 'symmetry', w: 2.0, label: 'not only... but also', re: /\bnot only\b[^.!?\n]{0,45}?\bbut also\b/gi },
    { cat: 'symmetry', w: 1.8, label: 'not just... but', re: /\bnot just\b[^.!?\n]{0,35}?\bbut\b/gi },
    { cat: 'symmetry', w: 1.0, label: 'whether... or', re: /\bwhether\b[^.!?\n]{0,35}?\bor\b/gi },
    { cat: 'symmetry', w: 0.8, label: 'both... and / either... or', re: /\b(?:both|either)\b[^.!?\n]{0,30}?\b(?:and|or)\b/gi },
    { cat: 'symmetry', w: 1.4, label: 'the more... the more', re: /\bthe more\b[^.!?\n]{0,30}?\bthe more\b/gi },
    { cat: 'symmetry', w: 1.6, label: 'from... to..., from...', re: /\bfrom\b[^.!?\n]{0,25}?\bto\b[^.!?\n]{0,25}?,\s*from\b/gi }
  ];

  const EN_HUMAN = [
    { cat: 'contraction', w: 0.9, label: "英文缩写（don't / it's）", re: /\b(?:i'm|i've|i'd|i'll|you're|you've|you'd|you'll|we're|we've|we'd|we'll|they're|they've|they'd|they'll|he's|she's|it's|that's|there's|what's|who's|let's|don't|doesn't|didn't|isn't|aren't|wasn't|weren't|won't|wouldn't|can't|couldn't|shouldn't|haven't|hasn't|hadn't|ain't)\b/gi },
    { cat: 'colloquial', w: 0.65, label: '口语词（really / kinda / you know）', re: /\b(?:really|actually|pretty|just|thing|things|stuff|guys|folks|okay|ok|anyway|though|honestly|basically|literally|kinda|sorta|gonna|wanna|gotta|dunno|nah|yeah|yep|nope|hmm|ugh|wow|lol|frankly|weird|awkward|awesome|cool|tough|rough|mess|hopefully|maybe|probably|mostly|kind of|sort of|a bit|a lot|tons of|loads of|you know|i mean|to be fair|at least|no idea|not really|here's the thing)\b/gi }
  ];

  // 人称 / 对话感（独立统计，不算作“套话”）
  const ZH_PERSON_RE = /我们|我|你们|你|大家|咱们/g;
  const EN_PERSON_RE = /\b(?:i|me|my|mine|you|your|yours|we|us|our|ours)\b/gi;

  // 具体信息：数字、年份、百分比、金额、引号内容、网址、来源提示词
  const ZH_SPECIFIC_RE = /\d+(?:\.\d+)?\s*(?:%|％|万|亿|千|百|元|美元|年|月|日|岁|人|个|次|倍|公里|米|吨|家|所|项|条)?/g;
  const ZH_SOURCE_RE = /(?:据[^，。！？\n]{0,14}(?:报道|显示|统计|介绍)|数据显示|报告(?:指出|显示|称)|文件(?:指出|显示|写明)|来源|引用|链接|https?:\/\/|www\.)/g;
  const ZH_QUOTE_RE = /[“「『][^”」』\n]{2,60}[”」』]/g;
  const EN_SPECIFIC_RE = /\b\d[\d,.]*(?:%| percent| million| billion| thousand| dollars?| years?| months?| days?| people| times|x)?\b/gi;
  const EN_SOURCE_RE = /\b(?:according to|a (?:study|report|survey)|data (?:show|shows|suggest|suggests)|research (?:show|shows|suggest|suggests)|source:|https?:\/\/|www\.)\b/gi;
  const EN_QUOTE_RE = /["“][^"”\n]{8,120}["”]/g;

  return {
    version: '1.0.0',
    zh: { ai: ZH_AI, human: ZH_HUMAN, personRe: ZH_PERSON_RE },
    en: { ai: EN_AI, human: EN_HUMAN, personRe: EN_PERSON_RE },
    patterns: {
      zh: { specific: ZH_SPECIFIC_RE, source: ZH_SOURCE_RE, quote: ZH_QUOTE_RE },
      en: { specific: EN_SPECIFIC_RE, source: EN_SOURCE_RE, quote: EN_QUOTE_RE }
    }
  };
});
