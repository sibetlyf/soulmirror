/**
 * lib/minutes-glossary.js —— 跨会「名词口径」的沉淀与召回。
 *
 * 用户的诉求：**前面的会议纪要里出现过的名词，后面的会议纪要要"知道"它是什么**。
 * 做法：
 *   1. 每份纪要末尾有「附：名词口径」表：| 名词 | 口径 |
 *   2. 生成纪要后把这张表合并进 `glossary.json`（同一名词以**最新**口径覆盖，保留首见时间）
 *   3. 下一次生成纪要前，把与本次转写相关的口径作为「已知名词」塞进系统提示词
 *      （只给相关的，避免把 200 个名词全塞进去把上下文撑爆）
 *
 * 纯逻辑 + 显式读写分离（load/save 在 index.js 里调），方便测试。
 */

import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

/** 最多保留多少条名词（超出按最近使用淘汰） */
export const GLOSSARY_MAX = 200
/** 塞进提示词的口径上限（字符数），避免撑爆上下文 */
export const GLOSSARY_BLOCK_MAX_CHARS = 1200
/** 一次最多注入多少条 */
export const GLOSSARY_BLOCK_MAX_TERMS = 40

/** 解析纪要里的「附：名词口径」表 → [{term, meaning}] */
export function extractGlossary(markdown = '') {
  const lines = String(markdown || '').split(/\r?\n/)
  const out = []
  let inSection = false
  let header = null
  for (const raw of lines) {
    const line = raw.trim()
    const h = /^##\s+(.*)$/.exec(line)
    if (h) {
      inSection = /名词|术语|口径/.test(h[1])
      header = null
      continue
    }
    if (!inSection || !line.startsWith('|')) continue
    const cells = line.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())
    if (cells.every((c) => /^:?-{2,}/.test(c) || c === '')) continue
    if (!header) { header = cells; continue }
    const term = cells[0] || ''
    const meaning = cells.slice(1).join('；').trim()
    if (!term || !meaning || meaning === '未提及') continue
    if (term === (header[0] || '')) continue
    out.push({ term, meaning })
  }
  return out
}

/** 合并进词库：同名覆盖口径，保留首见时间与命中计数 */
export function mergeGlossary(store = {}, entries = [], { now = Date.now } = {}) {
  const list = Array.isArray(store.terms) ? store.terms.slice() : []
  const byTerm = new Map(list.map((t) => [String(t.term), t]))
  for (const e of entries) {
    const term = String(e.term || '').trim()
    const meaning = String(e.meaning || '').trim()
    if (!term || !meaning) continue
    const prev = byTerm.get(term)
    if (prev) {
      // 口径变了就更新（并记录变更次数），没变就只加计数
      if (prev.meaning !== meaning) {
        byTerm.set(term, { ...prev, meaning, updatedAt: now(), changes: (Number(prev.changes) || 0) + 1 })
      } else {
        byTerm.set(term, { ...prev, hits: (Number(prev.hits) || 0) + 1, lastSeenAt: now() })
      }
    } else {
      byTerm.set(term, { term, meaning, firstSeenAt: now(), lastSeenAt: now(), hits: 1, changes: 0 })
    }
  }
  let terms = Array.from(byTerm.values())
  // 超出上限：按最近使用时间淘汰
  if (terms.length > GLOSSARY_MAX) {
    terms = terms.sort((a, b) => (Number(b.lastSeenAt) || 0) - (Number(a.lastSeenAt) || 0)).slice(0, GLOSSARY_MAX)
  }
  return { version: 1, terms }
}

/** 只取"本次转写里真的出现"的口径（避免整库注入） */
export function termsInText(store = {}, text = '', { max = GLOSSARY_BLOCK_MAX_TERMS } = {}) {
  const body = String(text || '')
  if (!body) return []
  const hits = []
  for (const t of Array.isArray(store.terms) ? store.terms : []) {
    const term = String(t.term || '')
    if (!term) continue
    if (!body.includes(term)) continue
    hits.push(t)
    if (hits.length >= max) break
  }
  // 词长的优先命中（"Moma Harness" 比 "Moma" 更具体）
  return hits.sort((a, b) => String(b.term).length - String(a.term).length)
}

/** 拼成提示词里的"已知名词口径"块（带字符预算，超了就丢最短的） */
export function buildGlossaryBlock(store = {}, text = '', { maxChars = GLOSSARY_BLOCK_MAX_CHARS } = {}) {
  const hits = termsInText(store, text)
  if (!hits.length) return ''
  const lines = []
  let total = 0
  for (const t of hits) {
    const line = '- ' + t.term + '：' + String(t.meaning || '').replace(/\r?\n/g, ' ')
    if (total + line.length > maxChars) break
    lines.push(line)
    total += line.length + 1
  }
  return lines.join('\n')
}

/** 空词库 */
export function emptyGlossary() {
  return { version: 1, terms: [] }
}

/** 面板/日志用的统计 */
export function glossaryStats(store = {}) {
  const terms = Array.isArray(store.terms) ? store.terms : []
  return { terms: terms.length, withChanges: terms.filter((t) => (Number(t.changes) || 0) > 0).length }
}

/**
 * 从磁盘读词库：文件不存在/损坏都当空库（不抛，避免阻塞纪要生成）。
 * @param {string} file glossary.json 路径
 */
export function loadGlossary(file) {
  try {
    const raw = readFileSync(file, 'utf8')
    const data = JSON.parse(raw)
    return Array.isArray(data && data.terms) ? data : emptyGlossary()
  } catch {
    return emptyGlossary()
  }
}

/**
 * 原子写词库：先写临时文件再改名，避免写一半断电把词库写坏。
 * 注意：这里用同步 API 是为了让"生成纪要后立刻落盘"这条链路简单可靠。
 * @param {string} file
 * @param {object} store
 */
export function saveGlossary(file, store) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8')
  renameSync(tmp, file)
  return true
}
