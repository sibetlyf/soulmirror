import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { runDshTask } from './lib/twin.js'
import { buildMinutesTaskPrompt, writeMinutesSource, resetMinutesOutput } from './lib/minutes-task.js'
import { finalizeMinutes } from './lib/minutes-format.js'
import { minutesToCsv } from './lib/minutes-excel.js'

const dir = 'C:/Users/liyafeng/.dsh/soulmirror/2026-12-03T02-58-20-390Z-auto'
const offline = dir + '/transcript-offline.jsonl'
const lines = readFileSync(offline, 'utf8').split('\n').filter(Boolean).map((l) => {
  try { const j = JSON.parse(l); return String(j.text || '') } catch { return '' }
}).filter(Boolean)
console.log('转写句数:', lines.length)

resetMinutesOutput(dir)
const src = writeMinutesSource({ dir, lines })
const prompt = buildMinutesTaskPrompt({
  transcriptPath: src.path.replace(/\\/g, '/'),
  outputPath: (dir + '/minutes-by-dsh-new.md'),
  title: 'PPT 场景与知识库、记忆分工讨论会',
})
console.log('提示词长度:', prompt.length, '字')

const t0 = Date.now()
const r = await runDshTask(prompt, { profile: 'headless', cwd: dir, timeoutMs: 300000 })
console.log('任务结果:', r.ok ? 'ok' : ('失败 ' + r.error), '用时', Math.round((Date.now() - t0) / 1000) + 's')

const outPath = dir + '/minutes-by-dsh-new.md'
if (!existsSync(outPath)) { console.log('没有产出文件'); process.exit(1) }
const raw = readFileSync(outPath, 'utf8')
const md = finalizeMinutes(raw, { author: '李亚峰', at: '2026-12-03 16:35' })
writeFileSync(dir + '/minutes-new.md', md, 'utf8')
const { csv, rows } = minutesToCsv(md)
writeFileSync(dir + '/minutes-new.csv', csv, 'utf8')

const dirty = /(^|\n)\s*(Hmm|Note:|Word count|One check|Names:|Should I|Output only)/i.test(md)
console.log('脏行残留:', dirty, '| H1 数量:', (md.match(/^# /gm) || []).length, '| CSV 行:', rows)
console.log('--- 正文 ---')
console.log(md)
