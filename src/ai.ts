export interface AiEnv {
  AI?: { run: (model: string, input: unknown) => Promise<unknown> };
   string;
  GROQ_API_KEY?: string;
  DEEPSEEK_API_KEY?: string;
  ZHIPU_API_KEY?: string;
}

export interface MovieScript {
  title: string;
  enTitle: string;
  style: string;
  cast: Array<{ name: string; role: string; quote: string }>;
}

export interface EditorialResult {
  editorial: string;
  awards: Array<{ badge: string; winner: string; reason: string }>;
  movie: MovieScript;
}

export interface StoryVolumeMeta {
  title: string;
  blurb: string;
  summary: string;
  nextOpening: string;
}

const VALID_THEMES = new Set(["film", "forest", "y2k", "midnight"]);
const VALID_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])?$/;

function cleanAndParseJson<T>(raw: string): T | null {
  try {
    const noThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
    const match = noThink.match(/\{[\s\S]*\}/);
    if (!match) return null;
    return JSON.parse(match[0]) as T;
  } catch {
    return null;
  }
}

async function callOpenAICompat(
  url: string,
  apiKey: string | undefined,
  model: string,
  system: string,
  user: string,
  maxTokens = 420,
  timeoutMs = 7500
): Promise<string | null> {
  const key = apiKey?.trim();
  if (!key) return null;
  try {
    const res = await fetch(url, {
      method: "POST",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        max_tokens: maxTokens,
        temperature: 0.78,
      }),
    });
    if (!res.ok) {
      console.warn(`[AI ${model}] HTTP ${res.status}:`, await res.text());
      return null;
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content || null;
  } catch (err) {
    console.warn(`[AI ${model} failed]`, err);
    return null;
  }
}

async function callGemini(
  apiKey: string | undefined,
  prompt: string,
  imageDataUrl?: string,
  timeoutMs = 8000
): Promise<string | null> {
  const key = apiKey?.trim();
  if (!key) return null;

  const parts: Array<Record<string, unknown>> = [{ text: prompt }];
  if (imageDataUrl) {
    const match = imageDataUrl.match(/^data:(image\/[a-z]+);base64,(.+)$/i);
    if (match) {
      parts.push({
        inline_data: { mime_type: match[1], data: match[2] },
      });
    }
  }

  for (const model of ["gemini-3.8-flash", "gemini-3.5-flash-lite"]) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          signal: AbortSignal.timeout(timeoutMs),
          headers: {
            "x-goog-api-key": key,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: { temperature: 0.72, maxOutputTokens: 700 },
          }),
        }
      );
      if (!res.ok) {
        console.warn(`[Gemini ${model}] HTTP ${res.status}:`, await res.text());
        continue;
      }
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text) return text;
    } catch (err) {
      console.warn(`[Gemini ${model} failed]`, err);
    }
  }
  return null;
}

async function callWorkersAi(env: AiEnv, system: string, user: string, maxTokens = 400): Promise<string | null> {
  if (!env.AI) return null;
  for (const model of ["@cf/zai-org/glm-4.7-flash", "@cf/google/gemma-4-26b-a4b-it"]) {
    try {
      const res = (await env.AI.run(model, {
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        max_tokens: maxTokens,
        temperature: 0.75,
      })) as { response?: string; choices?: Array<{ message?: { content?: string } }> };
      const txt = res.response || res.choices?.[0]?.message?.content;
      if (txt) return txt;
    } catch {}
  }
  return null;
}

export async function generateVibe(env: AiEnv, prompt: string) {
  const system = `你是极具审美与网感的聚会策划师。根据描述输出严格 JSON（勿输出多余解释）：
{
  "title": "不超过14个汉字的浪漫或有梗标题",
  "slug": "4到14位小写英文与连字符短域名，如 ski-58",
  "theme": "从 film, forest, y2k, midnight 选最贴切的一个",
  "welcomeNote": "不超过45字、有氛围感的开场白",
  "voteTopic": "一句有趣的聚会投票题目",
  "voteOptA": "选项A（<=10字）",
  "voteOptB": "选项B（<=10字）"
}`;
  const user = prompt.slice(0, 200);

  const attempts: Array<() => Promise<string | null>> = [
    () =>
      callOpenAICompat(
        "https://open.bigmodel.cn/api/paas/v4/chat/completions",
        env.ZHIPU_API_KEY,
        "glm-4-flash-250414",
        system,
        user
      ),
    () =>
      callOpenAICompat(
        "https://api.groq.com/openai/v1/chat/completions",
        env.GROQ_API_KEY,
        "openai/gpt-oss-20b",
        system,
        user
      ),
    () => callGemini(env.GEMINI_API_KEY, `${system}\n\n用户描述：${user}`),
    () => callWorkersAi(env, system, user),
  ];

  for (const run of attempts) {
    const text = await run();
    if (!text) continue;
    const parsed = cleanAndParseJson<Record<string, string>>(text);
    if (!parsed) continue;

    const cleanSlug = (parsed.slug || "vibe-58")
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 18);

    return {
      title: (parsed.title || "58小时限定聚会").slice(0, 24),
      slug: VALID_SLUG_RE.test(cleanSlug)
        ? cleanSlug
        : `vibe-${Math.floor(100 + Math.random() * 899)}`,
      theme: VALID_THEMES.has(parsed.theme) ? parsed.theme : "film",
      welcomeNote: (parsed.welcomeNote || "欢迎来到这场短暂却闪耀的限时相聚。").slice(0, 120),
      voteTopic: (parsed.voteTopic || "今晚的重头戏选什么？").slice(0, 35),
      voteOptA: (parsed.voteOptA || "微醺夜聊").slice(0, 18),
      voteOptB: (parsed.voteOptB || "深夜觅食").slice(0, 18),
    };
  }

  const isNight = /酒|bar|夜|派对|蹦|电音|微醺/.test(prompt);
  const isNature = /山|露营|海|徒步|滑雪|森/.test(prompt);
  const isParty = /生日|婚礼|毕业|聚会|吃/.test(prompt);
  const theme = isNight ? "midnight" : isNature ? "forest" : isParty ? "y2k" : "film";
  const rand = Math.floor(100 + Math.random() * 899);

  return {
    title: prompt.slice(0, 16) + (prompt.length > 16 ? "·限定局" : ""),
    slug: `${isNight ? "night" : isNature ? "wild" : "party"}-${rand}`,
    theme,
    welcomeNote: `专为「${prompt.slice(0, 20)}」生成的 58 小时限定空间，趁热相聚，尽兴拍照！`,
    voteTopic: isNature ? "明天几点起床看风景？" : "第一轮碰杯喝什么？",
    voteOptA: isNature ? "早起追日出" : "精酿啤酒",
    voteOptB: isNature ? "睡到自然醒" : "特调鸡尾酒",
  };
}

export async function parseReceiptImage(
  env: AiEnv,
  imageDataUrl: string
): Promise<{ item: string; yuan: number } | null> {
  const prompt = `请识别这张消费小票/账单截图，提取总消费金额（人民币元）和一句简短消费概括（不超过14个汉字，如“烧烤精酿夜宵”）。
仅输出严格 JSON：{"item":"消费描述","yuan":123.45}`;

  const raw = await callGemini(env.GEMINI_API_KEY, prompt, imageDataUrl, 9000);
  if (!raw) return null;
  const parsed = cleanAndParseJson<{ item?: string; yuan?: number }>(raw);
  if (!parsed || typeof parsed.yuan !== "number" || parsed.yuan <= 0) return null;
  return {
    item: (parsed.item || "小票扫码记账").slice(0, 20),
    yuan: Math.round(parsed.yuan * 100) / 100,
  };
}

export async function captionPolaroidImage(
  env: AiEnv,
  imageDataUrl: string,
  roomTitle: string
): Promise<string> {
  const prompt = `这是一张在「${roomTitle}」聚会现场刚拍下的拍立得照片。请根据画面内容，写一句极简、有画面感或略带幽默的拍立得白边手写题字（不超过20个汉字，不要带引号和话题标签）。`;
  const raw = await callGemini(env.GEMINI_API_KEY, prompt, imageDataUrl, 5000);
  if (!raw) return "";
  return raw.replace(/["'“”#\n]/g, "").trim().slice(0, 26);
}

export async function drawIcebreakerTask(
  env: AiEnv,
  roomTitle: string,
  recentNotes: string[]
): Promise<{ task: string; tag: string }> {
  const system = `你是聚会搞事气氛组导演。结合聚会主题和现场氛围，出一张安全无伤害但超级搞笑的“现场任务盲盒卡”。
输出严格 JSON：{"tag":"2到4字标签如破冰挑战","task":"不超过35字的有趣任务指令"}`;
  const user = `聚会主题：${roomTitle}；最近动态：${recentNotes.slice(0, 5).join(" / ") || "大家刚入场"}`;

  const attempts: Array<() => Promise<string | null>> = [
    () =>
      callOpenAICompat(
        "https://api.groq.com/openai/v1/chat/completions",
        env.GROQ_API_KEY,
        "openai/gpt-oss-20b",
        system,
        user,
        180,
        4500
      ),
    () =>
      callOpenAICompat(
        "https://api.groq.com/openai/v1/chat/completions",
        env.GROQ_API_KEY,
        "qwen/qwen3.8-27b",
        system,
        user,
        180,
        4500
      ),
    () =>
      callOpenAICompat(
        "https://open.bigmodel.cn/api/paas/v4/chat/completions",
        env.ZHIPU_API_KEY,
        "glm-4-flash-250414",
        system,
        user,
        180,
        5500
      ),
    () => callGemini(env.GEMINI_API_KEY, `${system}\n${user}`, undefined, 5500),
    () => callWorkersAi(env, system, user, 180),
  ];

  for (const run of attempts) {
    const text = await run();
    if (!text) continue;
    const parsed = cleanAndParseJson<{ tag?: string; task?: string }>(text);
    if (parsed?.task) {
      return {
        tag: (parsed.tag || "搞事盲盒").slice(0, 8),
        task: parsed.task.slice(0, 50),
      };
    }
  }

  const fallbacks = [
    { tag: "偷拍时刻", task: "立刻抓拍一张此时此刻对面朋友最离谱的表情发进动态！" },
    { tag: "电量惩罚", task: "全桌查看手机电量，电量最低的那位负责讲一个最近遇到的糗事！" },
    { tag: "干杯暗号", task: "接下来 10 分钟内谁先说出“我”字，谁就给大家买单下一轮饮料！" },
    { tag: "夸夸接力", task: "用最浮夸的语气夸奖右手边朋友今天的穿搭，不能笑场！" },
  ];
  return fallbacks[Math.floor(Math.random() * fallbacks.length)];
}

export async function writeClosingEditorial(
  env: AiEnv,
  summary: {
    title: string;
    notes: Array<{ author: string; content: string }>;
    paidByPerson: Record<string, number>;
    photoCount: number;
    secretCount: number;
  }
): Promise<EditorialResult> {
  const notesText = summary.notes
    .slice(0, 20)
    .map((n) => `${n.author}: ${n.content}`)
    .join("\n");
  const billText = Object.entries(summary.paidByPerson)
    .map(([k, cents]) => `${k}垫付¥${(cents / 100).toFixed(2)}`)
    .join(", ");

  const system = `你是极具文学感与电影感的《数字纪念杂志》主编兼导演。一场名为「${summary.title}」的58小时聚会刚落幕。
请一次输出严格 JSON（不要多余文字）：
{
  "editorial": "80~140字走心又不失幽默的杂志刊首语",
  "awards": [
    {"badge": "🏆 奖项名", "winner": "昵称", "reason": "<=18字理由"}
  ],
  "movie": {
    "title": "中文电影片名（如：莫干山快车）",
    "enTitle": "英文片名（如：MOGAN EXPRESS）",
    "style": "导演风格（如：王家卫霓虹 / 宫崎骏治愈 / 港式喜剧）",
    "cast": [
      {"name": "昵称", "role": "电影角色定位", "quote": "一句量身定制的经典电影台词"}
    ]
  }
}`;
  const user = `照片数：${summary.photoCount}张\n匿名秘密数：${summary.secretCount}条\n账单：${billText || "无"}\n现场记录：\n${notesText || "大家玩得很开心，忘记打字了"}`;

  const attempts: Array<() => Promise<string | null>> = [
    () =>
      callOpenAICompat(
        "https://api.deepseek.com/chat/completions",
        env.DEEPSEEK_API_KEY,
        "deepseek-flash",
        system,
        user,
        750,
        8500
      ),
    () =>
      callOpenAICompat(
        "https://open.bigmodel.cn/api/paas/v4/chat/completions",
        env.ZHIPU_API_KEY,
        "GLM-4.7-Flash",
        system,
        user,
        750,
        7500
      ),
    () =>
      callOpenAICompat(
        "https://api.groq.com/openai/v1/chat/completions",
        env.GROQ_API_KEY,
        "qwen/qwen3.8-27b",
        system,
        user,
        750,
        6500
      ),
    () => callGemini(env.GEMINI_API_KEY, `${system}\n\n${user}`, undefined, 7500),
    () => callWorkersAi(env, system, user, 700),
  ];

  for (const run of attempts) {
    const text = await run();
    if (!text) continue;
    const parsed = cleanAndParseJson<{
      editorial?: string;
      awards?: Array<{ badge?: string; winner?: string; reason?: string }>;
      movie?: {
        title?: string;
        enTitle?: string;
        style?: string;
        cast?: Array<{ name?: string; role?: string; quote?: string }>;
      };
    }>(text);

    if (parsed?.editorial) {
      return {
        editorial: parsed.editorial.slice(0, 240),
        awards: (parsed.awards || []).slice(0, 3).map((a) => ({
          badge: (a.badge || "✨ 特别纪念奖").slice(0, 18),
          winner: (a.winner || "全体旅伴").slice(0, 16),
          reason: (a.reason || "感谢出现在这闪闪发光的58小时里").slice(0, 32),
        })),
        movie: {
          title: (parsed.movie?.title || `${summary.title}`).slice(0, 18),
          enTitle: (parsed.movie?.enTitle || "58 HOURS EXPRESS").slice(0, 28).toUpperCase(),
          style: (parsed.movie?.style || "胶片公路片").slice(0, 14),
          cast: (parsed.movie?.cast || []).slice(0, 4).map((c) => ({
            name: (c.name || "旅伴").slice(0, 14),
            role: (c.role || "自由灵魂").slice(0, 12),
            quote: (c.quote || "如果记忆有期限，我希望是这58小时。").slice(0, 40),
          })),
        },
      };
    }
  }

  return {
    editorial: `这场名为「${summary.title}」的限时相聚已优雅落幕。所有的喧闹与即时数据已随风消散，只留下这几帧胶片与数字账单，替我们记住曾并肩虚度的这 58 小时。`,
    awards: [
      { badge: "🌙 58小时在场奖", winner: "全体旅伴", reason: "把短暂的周末过成了闪耀的独家记忆" },
    ],
    movie: {
      title: summary.title.slice(0, 16),
      enTitle: "58 HOURS ONLY",
      style: "复古胶片文艺片",
      cast: [
        { name: "全体旅伴", role: "限时主角", quote: "有些相遇不必永久，闪耀过 58 小时就已足够。" },
      ],
    },
  };
}

// 📚 接龙小说满 50 章结集出版：AI 主编起书名 + 写腰封 + 下一册新引子
export async function publishStoryVolume(
  env: AiEnv,
  volNumber: number,
  chapters: Array<{ author: string; content: string }>
): Promise<StoryVolumeMeta> {
  const sample = chapters
    .map((c, idx) => `第${idx + 1}段(${c.author})：${c.content.slice(0, 80)}`)
    .join("\n")
    .slice(0, 2800);

  const system = `你是文艺出版人。一批陌生人刚刚用接龙方式共同写完了第 ${volNumber} 册短篇小说。
请根据正文风格，给它起一个惊艳的书名、一句让人忍不住翻开的腰封推荐语、两句话内容梗概，以及一段开启下一册（Vol.0${volNumber + 1}）的全新神秘开头引子。
仅输出严格 JSON：
{
  "title": "不超过12个汉字的中文书名（不带书名号）",
  "blurb": "不超过36字的腰封推荐语（有文学感或俏皮感）",
  "summary": "不超过70字的内容梗概",
  "nextOpening": "不超过55字的下一册新故事开头引子"
}`;

  const attempts: Array<() => Promise<string | null>> = [
    () =>
      callOpenAICompat(
        "https://api.deepseek.com/chat/completions",
        env.DEEPSEEK_API_KEY,
        "deepseek-flash",
        system,
        sample,
        420,
        8500
      ),
    () =>
      callOpenAICompat(
        "https://open.bigmodel.cn/api/paas/v4/chat/completions",
        env.ZHIPU_API_KEY,
        "GLM-4.7-Flash",
        system,
        sample,
        420,
        7500
      ),
    () =>
      callOpenAICompat(
        "https://api.groq.com/openai/v1/chat/completions",
        env.GROQ_API_KEY,
        "qwen/qwen3.8-27b",
        system,
        sample,
        420,
        6500
      ),
    () => callGemini(env.GEMINI_API_KEY, `${system}\n\n${sample}`, undefined, 7500),
    () => callWorkersAi(env, system, sample, 400),
  ];

  for (const run of attempts) {
    const text = await run();
    if (!text) continue;
    const parsed = cleanAndParseJson<Partial<StoryVolumeMeta>>(text);
    if (parsed?.title && parsed?.blurb) {
      return {
        title: parsed.title.replace(/[《》]/g, "").slice(0, 18),
        blurb: parsed.blurb.slice(0, 60),
        summary: (parsed.summary || "由无数陌生笔友在 58 小时内共同织就的奇幻短篇。").slice(0, 120),
        nextOpening: (
          parsed.nextOpening ||
          "清晨第一班地铁准时进站，车门打开时，座椅上静静躺着一只还在滴滴作响的旧怀表……"
        ).slice(0, 120),
      };
    }
  }

  return {
    title: `漂流瓶第${volNumber}夜`,
    blurb: "陌生人的每一次落笔，都是一场不期而遇的平行宇宙碰撞。",
    summary: `本册共收录 ${chapters.length} 段来自网页与邮件的即兴创作，现已永久装订入馆。`,
    nextOpening: "清晨第一班地铁准时进站，车门打开时，座椅上静静躺着一只还在滴滴作响的旧怀表……",
  };
}
// ==========================================================
// 5. 婚礼专用：Gemini 视觉识别“手写红纸礼簿”批量转结构化表格（支持中文大写数字！）
// ==========================================================
export interface GiftOcrRow {
  name: string;
  amount: number;
  note: string;
}

export async function parseGiftBookImage(
  env: AiEnv,
  imageDataUrl: string
): Promise<GiftOcrRow[]> {
  const prompt = `你是专业的中国婚礼礼簿整理员。请仔细识别这张手写礼簿照片（可能是红纸竖排或横排，金额可能为中文大写如“壹仟元整”“陆佰圆”或阿拉伯数字）。
提取每一条清晰的礼金记录，仅输出严格 JSON（不要输出其他解释）：
{
  "entries": [
    {"name": "宾客姓名", "amount": 1000, "note": "备注如同事/表哥，没有就留空"}
  ]
}
只输出能看清姓名和大于 0 金额的条目。`;

  const raw = await callGemini(env.GEMINI_API_KEY, prompt, imageDataUrl, 12000);
  if (!raw) return [];
  const parsed = cleanAndParseJson<{ entries?: Array<{ name?: string; amount?: number; note?: string }> }>(raw);
  if (!Array.isArray(parsed?.entries)) return [];

  return parsed.entries
    .filter((e) => e?.name && typeof e.amount === "number" && e.amount > 0 && e.amount < 1_000_000)
    .slice(0, 60)
    .map((e) => ({
      name: String(e.name).trim().slice(0, 16),
      amount: Math.round(Number(e.amount) * 100) / 100,
      note: String(e.note || "").trim().slice(0, 24),
    }));
}

// 6. 婚礼专用：宾客拍立得温柔题字（克制、深情、不搞恶搞毒舌）
export async function captionWeddingPhoto(
  env: AiEnv,
  imageDataUrl: string,
  coupleTitle: string
): Promise<string> {
  const prompt = `这是一张在「${coupleTitle}」婚礼现场由宾客拍下的抓拍照片。请根据画面内容，写一句温润、克制、电影感十足的拍立得题字（不超过18个汉字，不带引号和话题标签）。`;
  const raw = await callGemini(env.GEMINI_API_KEY, prompt, imageDataUrl, 5000);
  if (!raw) return "";
  return raw.replace(/["'“”#\n]/g, "").trim().slice(0, 24);
}
// ==========================================================
// 7. 化工安环总结专用：从零散台账/微信汇报文本中提取结构化数字（不编造）
// ==========================================================
// ==========================================================
// 7. 化工安环总结 V2：从零散台账提取安全 + 环保 + 奖惩 + 治本攻坚数据（绝不编造）
// ==========================================================
export async function extractSafetyMetrics(
  env: AiEnv,
  rawText: string
): Promise<Record<string, string | number>> {
  const system = `你是干了15年一体化化工企业（氯碱/PVC/粘胶/甲醇/热电）安环科长的台账整理员。
请从用户粘贴的零散汇报/Excel文字中提取明确提到的年度安全环保数据。
仅输出严格 JSON（没提到的字段请直接省略，严禁编造数字）：
{
  "company": "公司简称",
  "year": "2026",
  "deptAlias": "分厂或部门简称",
  "accidents": 数字, "deaths": 数字, "severe": 数字, "minor": 数字,
  "investTarget": 数字, "investWan": 数字, "feeExtractRate": "如 100%",
  "respItems": 数字, "respSigned": 数字, "respChecks": 数字,
  "committeeMtgs": 数字, "regularMtgs": 数字, "majorIssues": 数字,
  "riskTotal": 数字, "riskMajor": 数字, "riskLarger": 数字,
  "inspectCount": 数字, "hazardFound": 数字, "hazardFixed": 数字,
  "majorHazardFound": 数字, "majorHazardFixed": 数字,
  "baobaoRate": "数字不带%", "doubleCtrlRate": "数字不带%",
  "interlockChecks": 数字, "specialEquipRate": "数字不带%",
  "permitCount": 数字, "violationCount": 数字, "permitRate": "数字不带%",
  "contractorCount": 数字, "contractorTrained": 数字,
  "contractorViolations": 数字, "contractorRemoved": 数字,
  "fineWan": 数字, "rewardWan": 数字, "redFlagTeams": 数字,
  "trainSessions": 数字, "trainPeople": 数字, "certRate": "数字不带%",
  "planItems": 数字, "drillCount": 数字, "ppeItems": 数字,
  "healthChecks": 数字, "fireRate": "数字不带%", "fireFixes": 数字,
  "techProjects": 数字, "actionDone": 数字, "actionTotal": 数字,
  "envPenalty": 数字, "cemsRate": "数字不带%", "waterRate": "数字不带%",
  "wasteTons": 数字, "carbideSlagRate": "数字不带%", "envComplaint": 数字,
  "realCase": "最典型违章/抢修真事原话",
  "realPain": "今年没彻底根治的硬骨头原话",
  "yoyHazard": "隐患同比变化如 同比下降12%"
}`;
  const user = rawText.slice(0, 4000);

  const attempts: Array<() => Promise<string | null>> = [
    () =>
      callOpenAICompat(
        "https://open.bigmodel.cn/api/paas/v4/chat/completions",
        env.ZHIPU_API_KEY,
        "glm-4-flash-250414",
        system,
        user,
        900,
        9500
      ),
    () =>
      callOpenAICompat(
        "https://api.groq.com/openai/v1/chat/completions",
        env.GROQ_API_KEY,
        "qwen/qwen3.8-27b",
        system,
        user,
        900,
        8500
      ),
    () => callGemini(env.GEMINI_API_KEY, `${system}\n\n原始台账：\n${user}`, undefined, 9500),
    () =>
      callOpenAICompat(
        "https://api.deepseek.com/chat/completions",
        env.DEEPSEEK_API_KEY,
        "deepseek-flash",
        system,
        user,
        900,
        9500
      ),
    () => callWorkersAi(env, system, user, 800),
  ];

  for (const run of attempts) {
    const text = await run();
    if (!text) continue;
    const parsed = cleanAndParseJson<Record<string, string | number>>(text);
    if (parsed && Object.keys(parsed).length > 0) return parsed;
  }
  return {};
}

// ==========================================================
// 8. 化工安环总结 V3.0：支持企业总结 / 安全总监履职 / 主要负责人履职，锁死双黑名单
// ==========================================================
export async function rewriteSafetyReport(
  env: AiEnv,
  mode: "ppt" | "speech" | "polish" | "problem" | "director" | "first_resp",
  draftText: string,
  audience = "group"
): Promise<string> {
  const audienceHint =
    audience === "reg"
      ? "报送对象是属地应急管理局/生态环境局，用语严谨合规、紧扣法规标准与治本攻坚收官口径。"
      : audience === "internal"
        ? "汇报对象是内部安委会及分厂班组，直面现场痛点，突出违章严查、考核兑现和安全红线。"
        : "汇报对象是集团领导及总工，突出重大风险稳控、环保合规、费用提取使用实效与明年硬指标。";

  let modeRule = "";
  let styleGuard = "";

  if (mode === "director") {
    modeRule = `将草稿重构为一份《安全总监2026年度安全生产履职述职报告》。结构：一、年度履职总体评价与目标达成；二、重点履职事项（安全生产责任制考核落实、重大危险源安全包保把关、特殊作业与重大隐患一票否决、双重预防数字化实效、安全生产费用合规使用审查）；三、履职中发现的深层次薄弱环节；四、2027年安全总监履职承诺与攻坚重点。`;
    styleGuard = `突出总监个人“依法履职、把关定向、敢于否决、严字当头”的法定责任担当，严禁出现“账面数据”等词；严禁AI套话。`;
  } else if (mode === "first_resp") {
    modeRule = `将草稿重构为一份《企业主要负责人（第一责任人）2026年度安全生产履职报告》。结构紧扣安全生产法主要负责人法定职责：一、带头建立健全并落实全员安全生产责任制；二、组织制定并实施安全规章与操作规程；三、保证安全生产费用足额提取与有效投入；四、带队开展安全生产大检查与重大隐患销号；五、组织制定实施应急救援预案并组织演练；六、2027年第一责任人安全承诺。`;
    styleGuard = `突出主要负责人“把安全作为头等大事、亲自过问重大问题、保证资源投入、依法承担第一责任”的格局与实事求是作风。`;
  } else if (mode === "ppt") {
    modeRule = `提炼成 8~10 页年终安环汇报 PPT 提纲。每页格式：
【第X页｜页面标题】
- 核心数据或具体动作（每条<=28字，不要空话）`;
    styleGuard = `禁止使用空泛套话；不得虚构草稿以外的数字。`;
  } else if (mode === "speech") {
    modeRule = `改写成约 850 字的 3 分钟大会口语发言稿。像干了十几年化工车间的安全总监在台上脱稿讲话，接地气、有硬数据、讲清踩过的坑和明年必须盯死的硬账。`;
    styleGuard = `严禁使用“账面数据”等歧义词；禁止AI套话（赋能/抓手/行稳致远/显著提升）。`;
  } else if (mode === "problem") {
    modeRule = `只重写「三、存在的主要问题」和「四、明年重点工作安排」两节正文。问题具体到车间/工艺/外委/环保薄弱环节，明年打算与问题一一对应，直接写动作与考核标准。不要输出多余部分。`;
    styleGuard = `严格保持书面公文规范：严禁使用“搞了、弄了、账面数据、死/重伤、压住”等粗糙大白话；严禁AI套话。`;
  } else {
    modeRule = `只对传入的正文段落做轻量去套话润色，保留原有编号与二级标题，砍掉多余虚词，改成干练朴实的动宾短句。绝对不要改动标题、指标表格和附表。`;
    styleGuard = `
1. 严禁使用粗糙大白话或错词（禁用：账面数据、搞了、弄了、压住、签了、已改、死/重伤），使用规范动词（开展、组织、签订、召开、完成整改、死亡/重伤）；
2. 严禁使用AI套话（禁用：赋能、抓手、闭环生态、显著提升、全面深化、筑牢防线、行稳致远、切实、抓铁有痕、久久为功、值得注意的是、总而言之、综上所述、全方位、多维度、深刻认识到、持续发力、有力推动、有机结合、提质增效、固本强基、保驾护航、坚实基础、再上新台阶）；
3. 严禁篡改或编造任何数字，原稿写“—”和“XX”的原样保留。`;
  }

  const system = `你是在大型氯碱/PVC/粘胶/甲醇/热电一体化企业干了15年安环科长且文笔极稳的老手。
${audienceHint}
任务：${modeRule}
铁律：
${styleGuard}
直接输出正文内容，绝不要写任何前言或结语。`;

  const user = draftText.slice(0, 5500);

  const attempts: Array<() => Promise<string | null>> = [
    () =>
      callOpenAICompat(
        "https://api.deepseek.com/chat/completions",
        env.DEEPSEEK_API_KEY,
        "deepseek-flash",
        system,
        user,
        1800,
        16000
      ),
    () =>
      callOpenAICompat(
        "https://open.bigmodel.cn/api/paas/v4/chat/completions",
        env.ZHIPU_API_KEY,
        "GLM-4.7-Flash",
        system,
        user,
        1800,
        15000
      ),
    () =>
      callOpenAICompat(
        "https://api.groq.com/openai/v1/chat/completions",
        env.GROQ_API_KEY,
        "qwen/qwen3.8-27b",
        system,
        user,
        1800,
        12000
      ),
    () => callGemini(env.GEMINI_API_KEY, `${system}\n\n待处理内容：\n${user}`, undefined, 14000),
    () => callWorkersAi(env, system, user, 1500),
  ];

  for (const run of attempts) {
    const text = await run();
    if (!text) continue;
    const cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
    if (cleaned.length >= 60) return cleaned;
  }
  return "";
}
// ==========================================================
// 9. 随手拍报销专用：发票/车票/差旅小票 OCR 结构化提取
// ==========================================================
export interface InvoiceOcrResult {
  date: string;
  merchant: string;
  category: string;
  amount: number;
  invoiceNo: string;
}

export interface InvoiceOcrResult {
  date: string;
  merchant: string;
  category: string;
  amount: number;
  invoiceNo: string;
  route: string; // 新增：如 "兰州-上海-上铺" 或 "北京-西安"
}

export async function parseInvoiceGeneral(
  env: AiEnv,
  imageDataUrl: string
): Promise<InvoiceOcrResult | null> {
  const prompt = `请识别这张发票、火车票、高铁票、机票或餐饮小票。提取关键报销信息，严格输出 JSON（不要输出多余解释）：
{
  "date": "消费或乘车日期如 2026-12-23，没看清填当天",
  "merchant": "开票方或交通工具如 滴滴出行、中国铁路、南方航空（不超过16字）",
  "category": "费用类别（从：交通差旅, 餐饮客饭, 办公劳保, 住宿酒店, 其它 中选）",
  "amount": 数字金额（元，浮点数）,
  "invoiceNo": "发票号码、车次或订单号，没有留空",
  "route": "如果是车票/机票/打车，请提取行程区间及席别/铺位，如“兰州-上海-上铺”、“北京南-上海虹桥-二等座”或“市内打车行程”，如果不是交通票则留空"
}`;

  const raw = await callGemini(env.GEMINI_API_KEY, prompt, imageDataUrl, 9000);
  if (!raw) return null;
  const parsed = cleanAndParseJson<Partial<InvoiceOcrResult>>(raw);
  if (!parsed || typeof parsed.amount !== "number" || parsed.amount <= 0) return null;

  return {
    date: String(parsed.date || "").slice(0, 12) || new Date().toISOString().slice(0, 10),
    merchant: String(parsed.merchant || "零星消费").slice(0, 16),
    category: String(parsed.category || "其它").slice(0, 10),
    amount: Math.round(Number(parsed.amount) * 100) / 100,
    invoiceNo: String(parsed.invoiceNo || "").slice(0, 30),
    route: String(parsed.route || "").slice(0, 30),
  };
}
