/**
 * 「人话感」检查器回归：用真实套话/真实好句子各测一遍。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findVague, plainnessScore, describePlainness, VAGUE_PHRASES } from '../lib/minutes-plain.js'
import { buildMinutesSystemPrompt } from '../lib/minutes-format.js'

const BAD = [
  '# 会议纪要',
  '## 二、进展与现状',
  '| 团队 | 对应插件（产物） | 当前体验方式 |',
  '| --- | --- | --- |',
  '| Moma 团队 | PPT 插件 | 已支持，持续推进体验优化，赋能多场景 |',
  '## 三、后续计划与讨论重点',
  '| 模块 | 负责人 | 重点内容 | 进展／备注 |',
  '| --- | --- | --- | --- |',
  '| 知识库 | | 初步具备落地基础，后续持续验证 | 稳步推进，形成闭环 |',
].join('\n')

const GOOD = [
  '# Moma Harness 项目讨论会议纪要',
  '## 二、PPT 场景进展',
  '| 团队 | 对应插件（产物） | 当前体验方式：后续计划／状态 |',
  '| --- | --- | --- |',
  '| 黄毅团队 | @cmjt/presentation | 标准模式（建议关闭其他类似 ppt 插件）；本地可演示，独立模式尚未适配 |',
  '| 李亚峰（主持人所在团队） | dsh-knowledge | 对话制品自动入库、支持 rerank；速度和效果未评估 |',
  '## 三、后续计划与讨论重点',
  '| 模块 | 负责人 | 重点内容 | 进展／备注 |',
  '| --- | --- | --- | --- |',
  '| 知识库 | 李亚峰 | 接文档解析模型、优化检索 | 1）云端同步未完全解决；2）效果未评估 |',
].join('\n')

test('套话能被抓出来，并给出所在行', () => {
  const r = findVague(BAD)
  assert.ok(r.total >= 3, '至少要抓到 3 处套话，实际 ' + r.total)
  const phrases = r.hits.map((h) => h.phrase)
  for (const p of ['持续推进', '赋能', '落地基础', '闭环']) {
    assert.ok(phrases.includes(p), '应抓到：' + p)
  }
  for (const h of r.hits) assert.ok(h.line > 0, '要带行号，方便复查')
})

test('具体、带插件名和人名的写法不该被误判', () => {
  const r = findVague(GOOD)
  assert.equal(r.total, 0, '不该有套话命中：' + JSON.stringify(r.hits))
  assert.equal(r.subjectless.length, 0, '不该有无主语判定：' + JSON.stringify(r.subjectless))
})

test('打分能区分好坏，且空话越多越低', () => {
  const bad = plainnessScore(BAD)
  const good = plainnessScore(GOOD)
  assert.ok(good > bad + 20, '好文本应明显高于坏文本：good=' + good + ' bad=' + bad)
  assert.ok(bad < 50, '满篇套话应低于 50，实际 ' + bad)
  assert.ok(good >= 80, '具体写法应 ≥80，实际 ' + good)
  assert.match(describePlainness(BAD), /人话感 \d+\/100；空话/)
})

test('提示词必须带上"人话感"规则与反例（模型才知道不要写套话）', () => {
  const p = buildMinutesSystemPrompt()
  assert.match(p, /人话感/, '提示词要有人话感要求')
  assert.ok(p.includes('持续推进'), '要把套话列出来当反例')
  assert.ok(p.includes('用户不用自己切模式'), '要给出正例')
  assert.match(p, /整理建议（非会议决议）/, '建议要与决议区分')
  assert.match(p, /到了哪.*还差什么/s, '要写"到了哪 + 还差什么"')
  for (const phrase of VAGUE_PHRASES.slice(0, 3)) {
    assert.ok(p.includes(phrase), '禁写词表里的词要出现在提示词：' + phrase)
  }
})
