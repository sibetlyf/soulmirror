/**
 * 纪要导出与名词口径的回归（全部纯函数）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { minutesToRows, minutesToCsv, csvCell, CSV_COLUMNS } from '../lib/minutes-excel.js'
import { extractGlossary, mergeGlossary, termsInText, buildGlossaryBlock, glossaryStats } from '../lib/minutes-glossary.js'

const MD = [
  '# Moma Harness 会议纪要',
  '',
  '## 摘要',
  '本次确定 PPT 场景接入方式，需领导拍板是否统一设计。',
  '',
  '- 会议时间：2026年12月3日',
  '- 参会人：羊威、李旭川、李亚峰',
  '',
  '## 一、需要领导决策',
  '| 事项 | 建议方案 | 影响／不决策的后果 | 期限 |',
  '|---|---|---|---|',
  '| 知识库与 RSI 合并 | 先拆分后整合 | 不决策则两套口径并行 | 12 月底 |',
  '',
  '## 四、后续计划与分工',
  '| 事项 | 负责人 | 时间 | 备注 |',
  '|---|---|---|---|',
  '| 主控方案 | 李旭川 | 研发中 | 支持场景扩展 |',
  '',
  '## 附：名词口径',
  '| 名词 | 口径 |',
  '|---|---|',
  '| RSI | 把个性化能力沉淀为技能，省时间与 Token |',
  '| 知识库 | 统一管理上传、收藏与制品，提供增删改查 |',
].join('\n')

test('Excel 导出：固定 6 列，表格行能映射到负责人/时间/内容', () => {
  const { rows, sections, tableRows } = minutesToRows(MD)
  assert.ok(sections >= 4, '至少识别出 4 个章节')
  assert.equal(tableRows, 4, '三张表的数据行都要导出（决策 1 + 计划 1 + 名词 2）')
  for (const r of rows) assert.equal(r.length, CSV_COLUMNS.length, '每行列数必须与表头一致')

  const decision = rows.find((r) => r[1] === '知识库与 RSI 合并')
  assert.ok(decision, '决策表行要能定位到')
  assert.equal(decision[0], '一、需要领导决策')
  assert.match(decision[4], /先拆分后整合/, '建议方案要进"内容"')
  assert.match(decision[5], /不决策则两套口径并行/, '影响列要进"备注"')
  assert.equal(decision[3], '12 月底', '期限要进"时间"')

  const plan = rows.find((r) => r[1] === '主控方案')
  assert.equal(plan[2], '李旭川', '负责人列要映射对')
  assert.equal(plan[3], '研发中', '时间列要映射对（这一格填的是进度）')
  assert.equal(plan[5], '支持场景扩展', '备注列要映射对')
})

test('CSV：带 BOM、逗号引号要转义（Excel 才能直接打开）', () => {
  const { csv, rows } = minutesToCsv(MD)
  assert.ok(csv.startsWith('\uFEFF'), '必须有 UTF-8 BOM，否则 Excel 中文乱码')
  assert.ok(csv.split('\r\n')[0].includes('章节'), '第一行是表头')
  assert.ok(rows > 5)
  assert.equal(csvCell('a,b'), '"a,b"')
  // CSV 规则：内部每个 " 变 ""，整体再包一对引号 → 他说"好" 变成 "他说""好"""
  assert.equal(csvCell('他说"好"'), '"他说""好"""')
  assert.equal(csvCell('第一行\n第二行'), '第一行；第二行', '单元格里的换行要压平，否则 Excel 会串行')
})

test('名词口径：从纪要附录抽出条目，空表/未提及不算', () => {
  const g = extractGlossary(MD)
  assert.equal(g.length, 2)
  assert.equal(g[0].term, 'RSI')
  assert.match(g[0].meaning, /个性化能力/)
  assert.equal(extractGlossary('## 附：名词口径\n| 名词 | 口径 |\n|---|---|\n| | |').length, 0)
})

test('名词口径：合并去重，口径变了要记 changes，没变只加计数', () => {
  const t0 = () => 1000
  let store = mergeGlossary({}, [{ term: 'RSI', meaning: '个性化能力沉淀' }], { now: t0 })
  assert.equal(store.terms.length, 1)
  assert.equal(store.terms[0].hits, 1)

  store = mergeGlossary(store, [{ term: 'RSI', meaning: '个性化能力沉淀' }], { now: t0 })
  assert.equal(store.terms[0].hits, 2, '同口径重复出现只加计数')
  assert.equal(store.terms[0].changes, 0)

  store = mergeGlossary(store, [{ term: 'RSI', meaning: '个性化 + 技能沉淀（新口径）' }], { now: t0 })
  assert.equal(store.terms[0].meaning, '个性化 + 技能沉淀（新口径）', '口径更新要覆盖')
  assert.equal(store.terms[0].changes, 1, '口径变更要留痕')
})

test('跨会连续性：只注入本次转写里出现的口径，且带字符预算', () => {
  const store = mergeGlossary({}, [
    { term: 'RSI', meaning: '把个性化能力沉淀为技能' },
    { term: '知识库', meaning: '统一管理上传/收藏/制品' },
    { term: 'YouMind', meaning: '材料集中管理产品' },
  ])
  const block = buildGlossaryBlock(store, '今天讨论 RSI 与知识库的边界')
  assert.match(block, /RSI/, '出现的名词要注入')
  assert.match(block, /知识库/, '出现的名词要注入')
  assert.equal(/YouMind/.test(block), false, '没出现的名词不要注入')

  const tiny = buildGlossaryBlock(store, 'RSI 知识库 YouMind', { maxChars: 30 })
  assert.ok(tiny.length <= 40, '字符预算要生效：' + tiny.length)

  assert.equal(buildGlossaryBlock(store, '完全无关的会议内容'), '', '没有命中就不注入')
  assert.deepEqual(glossaryStats(store), { terms: 3, withChanges: 0 })
})
