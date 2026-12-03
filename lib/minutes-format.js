/**
 * 纪要的唯一格式与清洗。
 *
 * 用户的原话（据此固定结构，不再由模型自由发挥）：
 *   一、写明时间、地点、与会人员
 *   二、会议主题：XXXX会
 *   三、会议内容
 *       1、围绕主题说了什么，问题是什么
 *       2、进度或者解决办法
 *       3、领导有什么指示
 *       4、总结和检讨，总结经验／未来即将做的事情
 *   四、谁写的纪要、以及时间
 *
 * 另外两条硬要求（都是现场反馈）：
 *   · 纪要里不要出现英文——识别出来的英文句子要翻成中文表达，
 *     只有产品名/代码名这类确有必要才保留，并紧跟中文说明。
 *   · 不要出现"说话人1／说话人2"这种标签：读起来像草稿，不像纪要。
 *     无法确认姓名时，用"与会人员""主持人""领导"这类角色词，或直接"无"。
 */

import { MINUTES_STRUCTURE_PROMPT } from './minutes-prompt.js'

/** 摘要上限：用户要求"开头一段 300 字以内的简短总结" */
export const SUMMARY_MAX_CHARS = 200

/**
 * 固定结构（同时用于提示词与校验）。
 *
 * 2026-12-03 用户第二轮反馈（听众是大领导、要跨团队用 Excel 编辑）：
 *   · 不能太复杂 → 每节最多 3 条/3 句，全文 ≤900 字（表格内容不计）
 *   · 要让领导知道**该决策什么** → 第二节固定为「需要领导决策」（事项/建议/影响/期限）
 *   · 跨团队好编辑 → 关键信息全用 3–4 列的简单表格（无换行、无合并单元格）
 *   · 跨会连续 → 末尾附「名词口径」，沉淀本次出现的专名与口径
 */
export const MINUTES_SECTIONS = Object.freeze([
  { key: 'goal', heading: '一、整体目标', hint: '一段话：以什么为切入点、结合什么能力，要达成什么' },
  { key: 'progress', heading: '二、进展与现状', hint: '表格：团队 | 对应插件（产物） | 当前体验方式：后续计划／状态。会议聚焦某场景时可写成"二、XX 场景进展"' },
  { key: 'plan', heading: '三、后续计划与讨论重点', hint: '表格：模块 | 负责人 | 重点内容 | 进展／备注' },
  { key: 'open', heading: '四、待讨论事项', hint: '编号列表：还没定的问题、分歧、要继续调研的事' },
])

/** 纪要头部的两条基本信息（摘要之后立刻出现） */
export const INFO_FIELDS = Object.freeze(['会议时间', '参会人'])

/**
 * 名词口径的**输入**：只在提示词里给模型"这些词是什么意思"，**不打印成纪要小节**
 * （用户要求纪要就四项 + 最多一个摘要，不给领导看附录）。
 */
export const GLOSSARY_HEADING = '名词口径'

/** 全文（不含表格）建议上限：字多看不下，给大领导的纪要要短 */
export const BODY_MAX_CHARS_NO_TABLE = 900

/**
 * 旧的四段式常量：保留导出（有外部引用），但新模板不再使用。
 * 用户要求的是"项目讨论纪要"：整体目标 / 进展与现状 / 计划与分工 / 待讨论 / 待办。
 */
export const CONTENT_SECTIONS = Object.freeze([
  '1、围绕主题说了什么，问题是什么',
  '2、进度或者解决办法',
  '3、领导有什么指示',
  '4、总结和检讨（经验与接下来要做的事）',
])

/**
 * 有历史纪要时追加的"连续性要求"。
 * 只在拿到历史块（或非空历史数组）时追加；没有历史时提示词逐字节保持不变，
 * 免得新用户看到"要和上次衔接"这类无从执行的约束。
 */
const CONTINUITY_RULES = Object.freeze([
  '连续性要求（这次给了你之前的会议纪要摘要，必须按下面的方式用）：',
  '1. **衔接上次**：上次的待办/决议，这次要写明"做了／没做／变了"，放进"三、后续计划与讨论重点"的"进展／备注"列，或"五、待办事项"。',
  '2. **不重复问**：历史纪要里已经定过的事，不要当成新议题重新讨论式描述，直接写当前进展或口径变化。',
  '3. **任务落到人 · 时间**：下一步任务写成"谁 · 做什么 · 何时"；优先引用历史纪要里已经明确的角色、称呼、项目名，历史里没有的名字不要自己编。',
  '4. **冲突要指出**：历史信息与本次转写冲突时必须明确指出（例如上次说周三交付、这次说周五），并写清哪个是最新口径；不要默默采用新的。',
  '5. **只引用给定摘要**：摘要里没有的决定、数据、人名一律不写；本次转写里没提到的事，不能写成已完成。',
  '6. 结构与语言要求不变（整体目标／进展与现状／计划与讨论重点／待讨论／待办），历史摘要不要整段照抄进纪要。',
])

/** 是否有可用的历史输入（数组或已拼好的块）；空数组/空串都算"没有历史" */
function hasHistoryInput(history) {
  if (!history) return false
  if (Array.isArray(history)) return history.length > 0
  return String(history).trim().length > 0
}

/**
 * 给模型的系统提示：结构 + 语言 + 不编造。
 * 传入 history（历史数组或 historyBlock 文本）时，额外追加"连续性要求"。
 */
export function buildMinutesSystemPrompt({ history, glossary } = {}) {
  const parts = [MINUTES_STRUCTURE_PROMPT]
  if (hasHistoryInput(glossary)) parts.push('', '已知名词口径（沿用，不要重新解释；也不要写进纪要小节）：', String(glossary).trim())
  if (hasHistoryInput(history)) parts.push('', ...CONTINUITY_RULES)
  return parts.join('\n')
}

/**
 * 组装用户消息：先给会议已知信息（时间/地点/参与方），再给历史纪要摘要，最后给转写。
 * 已知信息能减少模型瞎填"时间/地点"；历史摘要放在转写**之前**，
 * 让模型先建立"上次到哪了"的参照，再读这次的转写。
 *
 * @param {{transcript: string, meta?: {title?: string, startedAt?: string, endedAt?: string,
 *   place?: string, attendees?: string[], author?: string, now?: string}, historyBlock?: string}} o
 */
export function buildMinutesUserPrompt({ transcript = '', meta = {}, historyBlock = '', knowledgeBlock = '', dictionaryBlock = '' } = {}) {
  const lines = []
  const known = []
  if (meta.title) known.push('- 会议标题：' + meta.title)
  if (meta.startedAt) known.push('- 开始时间：' + meta.startedAt)
  if (meta.endedAt) known.push('- 结束时间：' + meta.endedAt)
  if (meta.place) known.push('- 地点（本机采集）：' + meta.place)
  if (meta.attendees && meta.attendees.length) known.push('- 可能与会者：' + meta.attendees.join('、'))
  if (meta.author) known.push('- 纪要整理者：' + meta.author)
  if (known.length) {
    lines.push('已知会议信息（可直接使用；没写的不要编）：', ...known, '')
  }
  const knowledge = String(knowledgeBlock || '').trim()
  if (knowledge) {
    lines.push(
      '以下是知识库参考（来自以往的纪要/文档），只用于**理解术语与背景**：',
      '可以用来把同音词、简称写成正确写法；**不要照抄成结论**，也不要据此认定"已完成"。',
      '',
      knowledge,
      '',
    )
  }
  const dict = String(dictionaryBlock || '').trim()
  if (dict) {
    lines.push('以下是本机词典（统一写法用；转写里明显指同一件事才用，拿不准保持原样）：', '', dict, '')
  }
  const history = String(historyBlock || '').trim()
  if (history) {
    lines.push(
      '以下是之前的会议纪要摘要，只用于衔接进度与判断冲突；它不是本次会议的转写，',
      '转写里没提到的事不要写成已完成，摘要里也没有的决定不要补。',
      '',
      history,
      '',
    )
  }
  lines.push('会议转写（每行前面的"说话人N"只是识别分轨标记，不要写进纪要）：', '')
  lines.push(String(transcript || '').trim())
  return lines.join('\n')
}

/** 行首/列表项里的说话人标签："说话人1："、"[说话人2]"、"Speaker 3:" */
const SPEAKER_LABEL = /^(\s*(?:[-*+]\s+|\d+[.、]\s+)?)(?:\[?)?(?:说话人|说话者|发言人|Speaker)\s*\d+(?:\])?\s*(?:[：:、.．-]\s*|\s+)/i

/**
 * 后处理：去掉说话人标签、压掉多余空行。
 *
 * 提示词已经要求模型不写标签，但模型不保证听话——这里做最后一道，
 * 而且**只删标签、不改内容**，避免把模型的意思改掉。
 */
/**
 * 剥掉模型的"思考"痕迹：真实事故是沿用了历史纪要里混进的英文推理段，
 * 例如 "This is a second (continuation) meeting transcript, quite garbled. Need to produce…"。
 * 规则（只删明显不是纪要正文的段落，绝不删正文）：
 *   - 第一个 Markdown 标题之前的所有文字
 *   - <思考>/<thinking> 标签块
 *   - 明显的"分析/推理/我需要/让我先"开头的句子行
 *   - 与正文语言混杂且不含中文的长英文段落（正文要求全中文）
 */
export function stripReasoning(markdown = '') {
  let text = String(markdown || '').replace(/\r\n/g, '\n')
  // 先记下头部信息行：模型可能先写一份（含会议时间/参会人）、再写第二份（不含），
  // 之后"只保留最后一块"会把头部丢掉 —— 这里捞回来，保证参会人/时间不丢。
  const infoLines = [...text.matchAll(/^-?\s*(会议时间|参会人|整理)[:：][^\n]*/gm)].map((m) => m[0].trim())
  // 去掉思考标签块
  text = text.replace(/<think[^>]*>[\s\S]*?<\/think>/gi, '').replace(/<thinking[^>]*>[\s\S]*?<\/thinking>/gi, '')
  // 模型把"说明"和正文写在同一行：`Output only the minutes.# PPT …会议纪要`
  // → 把嵌在行中间的标题拆成独立行，后面才认得出正文起点。
  text = text.replace(/([^\n#])[ \t]*(#{1,3}[ \t]+[^\n]*会议纪要[^\n]*)/g, '$1\n$2')
  // 只保留**最后一个**纪要正文块：真实重跑里模型先写一份、又写"Output only the minutes."再写一份
  const headings = [...text.matchAll(/^#\s+[^\n]*会议纪要[^\n]*$/gm)]
  if (headings.length >= 2) {
    const last = headings[headings.length - 1]
    text = text.slice(last.index)
  } else {
    // 只要第一个标题之后的内容（标题前通常是模型的说明/推理）
    const firstHeading = text.search(/^#\s+/m)
    if (firstHeading > 0) text = text.slice(firstHeading)
  }
  const kept = []
  for (const line of text.split('\n')) {
    const t = line.trim()
    if (!t) { kept.push(line); continue }
    // 内心独白式开头
    if (/^(让我|我需要|我先|我们需要|首先分析|分析一下|这段转写|转写很|I need|Let me|Looking at|This is a)/i.test(t)) continue
    // 模型的分段脚手架："Section 1: …"、"Count ~ 250ish. Fine."（真实纪要点里出现过）
    if (/^(section|sect.?|part|step)\s*\d+\s*[:：]/i.test(t)) continue
    if (/^count\b/i.test(t)) continue
    // 真实重跑（2026-12-03 49 分钟会议）里混进来的自检式独白：
    //   "Hmm … is that OK?" / "Note: … was said by host." / "Word count … = ~450. Good."
    //   "One check: … conflicts?" / "Also avoid …" / "Names: … variants …" / "Should I mention …?"
    if (/^(hm+|note\b|also\b|one check\b|word count\b|names?\b|should i\b|output only\b|draft\b|finally\b|wait\b)/i.test(t)) continue
    // 字数/口径自检：含 chars/words/tokens/conflicts?/is that OK 这类元信息
    if (t.length <= 260 && /(\bchars?\b|\bwords?\b|\btokens?\b|conflicts?\?|is that OK|is that fine|was said by)/i.test(t)) continue
    // 纪要要求全篇中文：整行没有任何中日韩字符、又不像 URL/代码/表格 → 视为思考残留。
    // 表格（`| 列 |` 与分隔行 `|---|`）必须原样保留，否则新模板的表格会被剥成纯文本。
    const hasCJK = /[\u4e00-\u9fff]/.test(t)
    const looksLikeTable = t.startsWith('|') || (/^\s*\|?\s*:?-{2,}/.test(t) && t.includes('|'))
    if (!hasCJK && !/^https?:\/\//.test(t) && !/^`/.test(t) && !looksLikeTable) continue
    // 中文正文里混入的英文推理长句（不含中日韩字符且长度 > 40）
    if (t.length > 40 && !/[\u4e00-\u9fff]/.test(t)) continue
    kept.push(line)
  }
  let out = kept.join('\n')
  // 头部信息行如果因为"保留最后一块"而丢了，补回标题行下面
  const missing = infoLines.filter((l) => !out.includes(l))
  if (missing.length) {
    const h1 = out.search(/^#\s+[^\n]*$/m)
    if (h1 >= 0) {
      const lineEnd = out.indexOf('\n', h1)
      const at = lineEnd >= 0 ? lineEnd + 1 : out.length
      out = out.slice(0, at) + '\n' + missing.join('\n') + '\n' + out.slice(at)
    }
  }
  return out
}

/**
 * 按固定顺序重排小节：摘要 → 一 → 二 → 三 → 四。
 * 真实输出里出现过"四、待讨论事项"被写在最前面（模型先说结论再说正文），顺序要拉回来。
 */
export function reorderMinutesSections(markdown = '') {
  const text = String(markdown || '')
  const parts = text.split(/\n(?=##\s*)/)
  const head = parts.length && !/^##\s*/.test(parts[0]) ? parts.shift() : ''
  const ORD = { '一': 1, '二': 2, '三': 3, '四': 4 }
  const body = []
  const extra = []
  for (const part of parts) {
    if (/^##\s*摘要/.test(part)) { body.push({ rank: 0, text: part }); continue }
    const m = /^##\s*([一二三四五六])、/.exec(part)
    if (m) { body.push({ rank: ORD[m[1]] || 5, text: part }); continue }
    extra.push(part)
  }
  body.sort((a, b) => a.rank - b.rank)
  const merged = [head, ...body.map((b) => b.text), ...extra].filter(Boolean).join('\n')
  return merged.replace(/\n{3,}/g, '\n\n')
}

/**
 * 表格规范化：真实输出里出现过"表格紧贴小节标题"（标题下一行直接是 | 表头 |），
 * 不少 Markdown 渲染器/编辑器（飞书、Typora、粘进 Excel）会因此不把它当表格。
 * 这里保证：
 *   1. 表格前后各有一个空行；
 *   2. 表头后紧跟一条与列数一致的分隔行（缺了就补）；
 *   3. 每条数据行的列数与表头一致（少了补空，多了并入最后一列，避免错位）。
 * 只动表格结构，不改单元格文字。
 */
export function normalizeMarkdownTables(markdown = '') {
  const lines = String(markdown || '').split('\n')
  const isRow = (l) => /^\s*\|/.test(l)
  const cellsOf = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())
  const out = []
  let i = 0
  while (i < lines.length) {
    if (!isRow(lines[i])) { out.push(lines[i]); i += 1; continue }
    // 收集一整块表格
    const block = []
    while (i < lines.length && isRow(lines[i])) { block.push(lines[i]); i += 1 }
    // 前空行
    if (out.length && out[out.length - 1].trim() !== '') out.push('')
    // 表头 + 分隔行
    const headerCells = cellsOf(block[0] || '| |')
    const colCount = Math.max(1, headerCells.length)
    const header = '| ' + headerCells.join(' | ') + ' |'
    out.push(header)
    // 分隔行必须跟着表头出现（少了它表格不会渲染）
    out.push('| ' + headerCells.map(() => '---').join(' | ') + ' |')
    // 找分隔行（第一个只含 - : 空格 | 的行）
    let sepSeen = false
    for (const raw of block.slice(1)) {
      const cells = cellsOf(raw)
      const isSep = cells.every((c) => /^:?-{2,}:?$/.test(c))
      if (isSep && !sepSeen) { sepSeen = true; continue }
      if (isSep) continue    // 多余的分隔行丢掉
      let use = cells
      if (use.length > colCount) {
        // 多了就往最后一列合并（保持列数稳定，不丢文字）
        const head = use.slice(0, colCount - 1)
        const tail = use.slice(colCount - 1).join('；')
        use = [...head, tail]
      }
      while (use.length < colCount) use.push('')
      out.push('| ' + use.join(' | ') + ' |')
    }
    // 后空行
    if (i < lines.length && lines[i].trim() !== '') out.push('')
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n')
}

export function normalizeMinutes(markdown = '') {
  let text = stripReasoning(String(markdown || '')).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  // 去掉可能的外层代码围栏
  const fence = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/.exec(text.trim())
  if (fence) text = fence[1]
  const out = []
  for (const raw of text.split('\n')) {
    let line = raw
    // 反复剥：有的模型会写成"说话人1：说话人2：内容"
    for (let i = 0; i < 3; i++) {
      const next = line.replace(SPEAKER_LABEL, '$1')
      if (next === line) break
      line = next
    }
    // 只剩标签的行直接丢掉（"说话人1："）
    if (/^\s*(?:[-*+]\s+)?(?:\[?)?(?:说话人|说话者|发言人|Speaker)\s*\d+(?:\])?\s*[：:]?\s*$/i.test(line)) continue
    out.push(line.replace(/\s+$/, ''))
  }
  // 三个以上连续空行压成两个（Markdown 空段落）
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** 时间按本机时区写成"2026-11-11 10:46" */
export function localStamp(value, { now = Date.now } = {}) {
  // 可能是毫秒数，也可能是 ISO 字符串：数字必须直接当时间戳用
  const t = typeof value === 'number' ? value : (value ? Date.parse(value) : NaN)
  const d = new Date(Number.isFinite(t) ? t : now())
  const p = (n) => String(n).padStart(2, '0')
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
}

/**
 * 收集能确定的会议信息（不猜）：
 * 时间取 meta.startedAt/endedAt；地点只写"本机采集"这个事实；与会人员只在配置里有名字时给出。
 */
export function minutesMeta({ meta = {}, cfg = {}, dir = '', now = Date.now } = {}) {
  const start = meta.startedAt || meta.startedAtMs || ''
  const end = meta.endedAt || ''
  const author = String(cfg.userName || '').trim()
  const attendees = []
  if (author) attendees.push(author)
  return {
    title: String(meta.title || '').trim(),
    startedAt: start ? localStamp(start, { now }) : '',
    endedAt: end ? localStamp(end, { now }) : '',
    place: '本机桌面音频采集（线上会议）',
    attendees,
    author: author || 'SoulMirror（自动整理）',
    dir,
  }
}

/**
 * 把"四、纪要人"补成真实值。
 * 模型没写、或写了占位符时补上；已写就不动（不覆盖模型的内容）。
 */
/** 从正文抽一句摘要（不编造：只截取"三、会议内容"里已有的句子） */
export function summarizeFromBody(text = '', maxChars = SUMMARY_MAX_CHARS) {
  const body = String(text || '')
  const parts = body.split(/\n/)
  const bullets = []
  for (const line of parts) {
    const t = line.replace(/^#+\s*/, '').replace(/^[-*+]\s*/, '').trim()
    if (!t) continue
    if (/^(会议纪要|摘要|一、|二、|三、|四、|整理[:：]|时间[:：]|地点[:：]|与会人员[:：])/.test(t)) continue
    if (/^[0-9]+、/.test(t)) continue
    if (t.length < 8) continue
    bullets.push(t)
    if (bullets.join('；').length >= maxChars) break
  }
  const joined = bullets.join('；')
  return joined.length > maxChars ? joined.slice(0, maxChars - 1) + '…' : joined
}

export function finalizeMinutes(markdown = '', { author = '', at = '', meta = {} } = {}) {
  let text = normalizeMinutes(markdown)
  if (!text) return text

  // 旧标题兼容：以前的模板用"四、纪要人"，新模板是"七、纪要人"



  // 摘要去重：真实纪要里出现过"两段摘要"（模型先写一段、正文里又写一段）
  const summaryAt = text.search(/##\s*摘要/)
  if (summaryAt >= 0) {
    const second = text.slice(summaryAt + 1).search(/##\s*摘要/)
    if (second >= 0) {
      const cutFrom = summaryAt + 1 + second
      // 删掉第二段摘要（从该标题到下一个 ## 标题之前）
      const rest = text.slice(cutFrom)
      const nextHeading = rest.search(/\n##\s*[^摘]/)
      const tail = nextHeading >= 0 ? rest.slice(nextHeading) : ''
      text = text.slice(0, cutFrom).trimEnd() + (tail ? '\n' + tail.replace(/^\n+/, '') : '')
    }
  }
  // 摘要可选（用户："最多再多一个给领导看的摘要"）：
  // 模型没写就**不补**——自动从正文抽出来的摘要会把表头/分隔行塞进去，比没有更糟；
  // 写了就压到 ≤200 字。
  if (/##\s*摘要/.test(text)) {
    text = text.replace(/(##\s*摘要[^\n]*\n)([\s\S]*?)(\n##\s*)/, (m, h, body, next) => {
      let b = body.replace(/\n{3,}/g, '\n\n').trim()
      if (/^（.*）$/.test(b) || b === '') return h + next          // 只占位没内容 → 删掉空段
      if (b.length > SUMMARY_MAX_CHARS) b = b.slice(0, SUMMARY_MAX_CHARS - 1) + '…'
      return h + b + '\n' + next
    })
  }

  // 纪要头部两条基本信息（用户格式：会议时间 / 参会人），缺失就补，不猜人名
  const dayText = (() => {
    const d = String(meta.startedAt || at || '').trim().slice(0, 10)
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(d)
    return m ? (m[1] + '年' + Number(m[2]) + '月' + Number(m[3]) + '日') : '未提及'
  })()
  const infoMissing = []
  if (!/^-?\s*会议时间[:：]/m.test(text)) infoMissing.push('- 会议时间：' + dayText)
  if (!/^-?\s*参会人[:：]/m.test(text)) {
    const who = Array.isArray(meta.attendees) && meta.attendees.length
      ? meta.attendees.filter(Boolean).join('、')
      : '未提及'
    infoMissing.push('- 参会人：' + who)
  }
  if (infoMissing.length) {
    const block = infoMissing.join('\n')
    const nextHeading = text.search(/\n##\s*一、/)
    if (nextHeading >= 0) {
      const before = text.slice(0, nextHeading).replace(/\n+$/, '')
      text = before + '\n\n' + block + '\n' + text.slice(nextHeading)
    } else {
      text = text.replace(/\n+$/, '') + '\n\n' + block
    }
  }

  // 结构补全：缺哪节补哪节（写"未提及"，不删小节）；按关键词判断，追加到末尾保持顺序
  const bodySections = MINUTES_SECTIONS
  const SECTION_KEYWORDS = {
    goal: ['整体目标', '目标'],
    progress: ['进展', '现状'],
    plan: ['后续计划', '计划与分工', '讨论重点'],
    open: ['待讨论', '讨论事项', '风险'],
  }
  for (const sec of bodySections) {
    const kws = SECTION_KEYWORDS[sec.key] || []
    const present = kws.some((k) => new RegExp('##\\s*[一二三四五六七八九]、?\\s*' + k).test(text)) ||
      kws.some((k) => new RegExp('##\\s*' + k).test(text))
    if (present) continue
    // 缺节就补在最后（按顺序追加），不要插到最前面把结构打乱
    const block = '## ' + sec.heading + '\n未提及'
    text = text.replace(/\n+$/, '') + '\n\n' + block
  }

  // 整理人/时间写在头部一行（用户要求纪要只有四项，不单独占一节）
  const stamp = at || localStamp('')
  const who = author || 'SoulMirror（自动整理）'
  if (/-\s*整理[:：]/.test(text)) {
    text = text.replace(/(-\s*整理[:：])\s*(?=\n|$)/, '$1' + who + ' · ' + stamp)
  } else {
    const line = '- 整理：' + who + ' · ' + stamp
    const afterAttendees = text.search(/-\s*参会人[:：][^\n]*\n/)
    if (afterAttendees > 0) {
      const at = afterAttendees + text.slice(afterAttendees).indexOf('\n') + 1
      text = text.slice(0, at) + line + '\n' + text.slice(at)
    } else {
      const anchor = text.search(/\n\n##\s*一、|\n\n#/)
      if (anchor >= 0) text = text.slice(0, anchor) + '\n' + line + text.slice(anchor)
      else text = text + '\n' + line
    }
  }

  return reorderMinutesSections(normalizeMarkdownTables(text))
}
