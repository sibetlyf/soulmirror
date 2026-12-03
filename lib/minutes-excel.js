/**
 * lib/minutes-excel.js —— 纪要的「Excel 友好」导出。
 *
 * 用户要「跨团队合作、用 Excel 编辑」，所以同一份纪要要能两种形态用：
 *   · minutes.md   —— 给人看、进知识库
 *   · minutes.csv  —— 直接双击进 Excel（UTF-8 BOM，Excel 不乱码）
 *
 * 设计约束（避免导出成"一坨文本"）：
 *   · 一行一条：章节 | 项目 | 负责人 | 时间 | 内容/备注
 *   · 表格行按表头列的语义尽量映射到"项目/负责人/时间/内容"，
 *     认不出的列统一塞进"内容"（用"；"连接），保证列数稳定
 *   · 非表格段（摘要、整体目标、编号清单）也各占一行，章节名沿用纪要标题
 *
 * 纯函数，不碰 IO，便于回归。
 */

/** CSV 列：固定 6 列，Excel 里好筛选 */
export const CSV_COLUMNS = ['章节', '项目', '负责人', '时间', '内容', '备注']

const LEADER_KEYS = ['负责人', '责任人', 'owner']
const TIME_KEYS = ['时间', '期限', '工期', 'when']
const ITEM_KEYS = ['事项', '模块', '团队', '项目', '名词', '名称']
const NOTE_KEYS = ['备注', '进展', '状态', '影响', '补充']

/** 把 Markdown 表格行拆成单元格（去掉首尾的 |） */
function splitRow(line) {
  const t = String(line || '').trim().replace(/^\|/, '').replace(/\|$/, '')
  return t.split('|').map((c) => c.trim())
}

/** CSV 转义：逗号/引号/换行都要包起来 */
export function csvCell(value) {
  const s = String(value == null ? '' : value).replace(/\r?\n/g, '；').trim()
  return /[",]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

/**
 * 纪要 Markdown → 表格化行。
 * @param {string} markdown
 * @returns {{rows: string[][], sections: number, tableRows: number}}
 */
export function minutesToRows(markdown = '') {
  const lines = String(markdown || '').split(/\r?\n/)
  const rows = []
  let section = '纪要'
  let header = null
  let tableRows = 0
  let sections = 0

  for (const raw of lines) {
    const line = raw.trim()
    if (!line) { header = null; continue }

    // 章节标题
    const h = /^##\s+(.*)$/.exec(line)
    if (h) {
      section = h[1].trim()
      sections += 1
      header = null
      rows.push([section, '', '', '', '', ''])
      continue
    }
    const h1 = /^#\s+(.*)$/.exec(line)
    if (h1) { section = h1[1].trim(); rows.push([section, '', '', '', '', '']); continue }

    // 表格：表头 → 数据行
    if (/^\|/.test(line)) {
      const cells = splitRow(line)
      if (cells.every((c) => /^:?-{2,}/.test(c) || c === '')) continue      // 分隔行
      if (!header) { header = cells; continue }                            // 表头
      const pick = (keys) => {
        const i = header.findIndex((col) => keys.some((k) => col.includes(k)))
        return i >= 0 ? (cells[i] || '') : ''
      }
      const rest = cells.filter((_, i) => {
        const col = header[i] || ''
        return ![...LEADER_KEYS, ...TIME_KEYS, ...ITEM_KEYS, ...NOTE_KEYS].some((k) => col.includes(k))
      })
      rows.push([
        section,
        pick(ITEM_KEYS) || rest.shift() || '',
        pick(LEADER_KEYS),
        pick(TIME_KEYS),
        rest.join('；'),
        pick(NOTE_KEYS),
      ])
      tableRows += 1
      continue
    }

    // 列表项 / 普通段落
    const bullet = /^(?:[-*+]|\d+[.、)])\s*(.*)$/.exec(line)
    if (bullet) {
      rows.push([section, bullet[1], '', '', '', ''])
      continue
    }
    rows.push([section, '', '', '', line, ''])
  }

  return { rows, sections, tableRows }
}

/**
 * 纪要 Markdown → CSV 文本（带 BOM，Excel 打开不乱码）。
 * @param {string} markdown
 * @returns {{csv: string, rows: number}}
 */
export function minutesToCsv(markdown = '') {
  const { rows } = minutesToRows(markdown)
  const out = [CSV_COLUMNS.map(csvCell).join(',')]
  for (const r of rows) out.push(r.map(csvCell).join(','))
  // \uFEFF 是 Excel 识别 UTF-8 的关键；没有它中文会变乱码
  return { csv: '\uFEFF' + out.join('\r\n') + '\r\n', rows: rows.length }
}

/** 给面板/日志看的一句话描述 */
export function excelSummary(markdown = '') {
  const r = minutesToRows(markdown)
  return r.sections + ' 节 / ' + r.tableRows + ' 表格行'
}
