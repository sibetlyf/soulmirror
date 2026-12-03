import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { runDshTask } from './lib/twin.js'
import { buildMinutesSystemPrompt } from './lib/minutes-format.js'
import { finalizeMinutes } from './lib/minutes-format.js'
import { minutesToCsv } from './lib/minutes-excel.js'

const dir = 'C:/Users/liyafeng/.dsh/soulmirror/2026-12-03T02-58-20-390Z-auto'
const srcPath = dir + '/source-minutes.txt'

// 准备"每人一行、去掉标签"的转写源（复用 lib 的写法：这里直接按行写）
const offline = readFileSync(dir + '/transcript-offline.jsonl', 'utf8')
const lines = offline.split('\n').filter(Boolean).map((l) => {
  try { const j = JSON.parse(l); const sp = j.speaker ? j.speaker + '：' : ''; return sp + String(j.text || '') } catch { return '' }
}).filter(Boolean)
writeFileSync(srcPath, lines.join('\n'), 'utf8')
console.log('转写行数:', lines.length)

const prompt = [
  '你在整理一场已经结束的会议纪要。这是机械任务：不要提问、不要解释、不要写文件、不要输出代码围栏。',
  '',
  '步骤：',
  '1. 用 read 工具读取转写文件：' + srcPath,
  '2. 按下面结构写纪要，**直接在回复里输出纪要正文**（不要写文件）：',
  '',
  buildMinutesSystemPrompt(),
  '',
  '额外要求：',
  '· 会议标题：PPT 场景与知识库、记忆分工讨论会',
  '· 只依据转写内容，不要编造；没有的信息写"未提及"',
  '· 转写有识别错误与重复句，按语义归并',
  '· 直接输出 Markdown 正文，第一行是 "# …会议纪要"',
].join('\n')

const t0 = Date.now()
const r = await runDshTask(prompt, { profile: 'headless', cwd: dir, timeoutMs: 420000 })
console.log('任务:', r.ok ? 'ok' : '失败 ' + r.error, '用时', Math.round((Date.now() - t0) / 1000) + 's')

const raw = String(r.text || '')
if (!raw.trim()) { console.log('没有正文'); process.exit(1) }
const md = finalizeMinutes(raw, { author: '李亚峰', at: '2026-12-03 16:45' })
writeFileSync(dir + '/minutes-rich.md', md, 'utf8')
const { csv, rows } = minutesToCsv(md)
writeFileSync(dir + '/minutes-rich.csv', csv, 'utf8')
const dirty = /(^|\n)\s*(Hmm|Note:|Word count|One check|Names:|Should I|Output only)/i.test(md)
console.log('脏行:', dirty, '| H1:', (md.match(/^# /gm) || []).length, '| CSV 行:', rows, '| 正文长度:', md.length)
console.log('--- 正文 ---')
console.log(md)
