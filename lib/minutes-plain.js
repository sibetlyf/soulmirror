/**
 * lib/minutes-plain.js —— 「人话感」检查器。
 *
 * 用户要求：纪要要像同事会后背给你听，不要公文腔。
 * 这里不做自动改写（改坏事实比留着套话更糟），只做**检测与打分**：
 *   · 生成后如果命中套话，日志里点名，方便复查；
 *   · 测试里用它守住"提示词里的反例不能再出现"。
 *
 * 判定思路：
 *   1. 空话词表（持续推进/赋能/闭环/抓手…）——命中即扣分；
 *   2. 无主语短句（"已支持""效果待验证"独立成句、前面没有任何人/团队/模块）——扣分；
 *   3. 具体性加分（人名、插件名、数字、时间、"未验证/待确认"这类诚实标注）。
 * 纯函数，不碰 IO。
 */

/** 明确的空话/公文词（命中一个就算一次） */
export const VAGUE_PHRASES = Object.freeze([
  '持续推进',
  '稳步推进',
  '赋能',
  '闭环',
  '抓手',
  '深度融合',
  '进一步提升',
  '有效提升',
  '全面提升',
  '总体来看',
  '多维度',
  '全链路',
  '生态',
  '协同机制',
  '建设路径',
  '落地基础',
  '持续验证',
  '逐步完善',
])

/** 没有主语、没有对象时容易变成空话的句式 */
const SUBJECTLESS = /^(已支持|已具备|已完成|已集成|持续优化|持续跟进|效果待验证|待进一步|初步具备|正常推进)/

/** 具体性信号：人名/团队、产物名、数字、时间、诚实标注 */
const CONCRETE_SIGNALS = [
  /[\u4e00-\u9fff]{2,4}（[^）]{2,10}团队）/, // 李策（王星团队）
  /dsh-[a-z-]+/i,                            // 插件/包名
  /@[\w-]+\/[\w-]+/,                          // @scope/pkg
  /\d/,                                       // 数字
  /未验证|未评估|待确认|未解决|尚未适配/,     // 诚实标注
]

/**
 * 找出文本里的空话命中。
 * @param {string} markdown
 * @returns {{total:number, hits:Array<{phrase:string, line:number, text:string}>, subjectless:Array<{line:number,text:string}>}}
 */
export function findVague(markdown = '') {
  const lines = String(markdown || '').split(/\r?\n/)
  const hits = []
  const subjectless = []
  lines.forEach((raw, i) => {
    const line = raw.trim()
    if (!line) return
    for (const phrase of VAGUE_PHRASES) {
      if (line.includes(phrase)) hits.push({ phrase, line: i + 1, text: line.slice(0, 80) })
    }
    // 单元格/列表项里以"已支持…"开头且没有具体主语 → 记为可疑
    const cell = line.replace(/^\|\s*/, '').split('|')[0].trim()
    if (SUBJECTLESS.test(cell) && !CONCRETE_SIGNALS.some((re) => re.test(cell))) {
      subjectless.push({ line: i + 1, text: cell.slice(0, 60) })
    }
  })
  return { total: hits.length, hits, subjectless }
}

/**
 * 人话感打分（0–100）。只看趋势，不作为发布门禁：
 *   · 每处空话 −8（最多扣 40）
 *   · 每处无主语短句 −5（最多扣 20）
 *   · 具体信号（插件名/人名/数字/诚实标注）最多 +40
 */
export function plainnessScore(markdown = '') {
  const text = String(markdown || '')
  const { hits, subjectless } = findVague(text)
  const concrete = CONCRETE_SIGNALS.reduce((n, re) => n + (re.test(text) ? 1 : 0), 0)
  const penalty = Math.min(40, hits.length * 8) + Math.min(20, subjectless.length * 5)
  const bonus = Math.min(40, concrete * 10)
  return Math.max(0, Math.min(100, 60 - penalty + bonus))
}

/** 给日志/面板看的一句话 */
export function describePlainness(markdown = '') {
  const score = plainnessScore(markdown)
  const { hits, subjectless } = findVague(markdown)
  const bits = ['人话感 ' + score + '/100']
  if (hits.length) bits.push('空话 ' + hits.length + ' 处：' + hits.slice(0, 3).map((h) => h.phrase).join('、'))
  if (subjectless.length) bits.push('无主语短句 ' + subjectless.length + ' 处')
  return bits.join('；')
}
