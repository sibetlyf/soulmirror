import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  buildMinutesSystemPrompt, buildMinutesUserPrompt, normalizeMinutes,
  finalizeMinutes, minutesMeta, localStamp, MINUTES_SECTIONS, CONTENT_SECTIONS, SUMMARY_MAX_CHARS,
} from '../lib/minutes-format.js'

/**
 * 用户对纪要的要求（全部来自现场反馈）：
 *   ① 出现英文——全篇要中文，只有专有名词例外；
 *   ② 出现"说话人1/说话人2"——像草稿，不像纪要；
 *   ③ 开头 ≤300 字摘要，且不能混进模型的思考过程；
 *   ④ **结构要像项目讨论纪要**：会议时间/参会人 + 整体目标 / 进展与现状 / 后续计划与分工 /
 *      待讨论事项 / 待办事项 / 纪要人，且关键信息用表格（团队·产物·状态、模块·负责人·重点）。
 */

test('结构固定：就是四项（可选再加一个摘要），表格骨架齐全', () => {
  const p = buildMinutesSystemPrompt()
  // 四项：标题文字必须能对上（第二节允许改成"二、XX 场景进展"，提示词里给了说明）
  for (const h of ['## 一、整体目标', '## 二、进展与现状', '## 三、后续计划与讨论重点', '## 四、待讨论事项']) {
    assert.ok(p.includes(h), '缺少小节：' + h)
  }
  assert.ok(p.includes('## 摘要（可选，≤200 字）'), '摘要必须是可选项')
  // 不该再出现多余小节
  for (const bad of ['## 五、', '## 六、', '## 七、', '需要领导决策']) {
    assert.equal(p.includes(bad), false, '不该有额外小节：' + bad)
  }
  assert.match(p, /不要加"待办"/, '要明确禁止"待办"这类额外小节')
  // 两张表的骨架
  assert.ok(p.includes('| 团队 | 对应插件（产物） | 当前体验方式：后续计划／状态 |'), '进展表要有三列')
  assert.ok(p.includes('| 模块 | 负责人 | 重点内容 | 进展／备注 |'), '计划表要有四列')
  assert.ok(p.includes('|---|---|---|'), '表格要有分隔行')
  assert.ok(p.includes('负责人只写转写里明确的姓名'), '负责人/时间不能猜')
  assert.ok(p.includes('≤1200 字'), '要有长度上限（表格不计）')
})
test('语言：明确要求简体中文，英文只允许专有名词', () => {
  const p = buildMinutesSystemPrompt()
  assert.match(p, /简体中文/)
  assert.ok(p.includes('英文句子先翻成中文再写'), '英文要先翻成中文')
  assert.match(p, /产品名/, '要说明什么情况下可以保留英文')
})

test('不许出现说话人标签（提示要写，后处理也要真删）', () => {
  assert.match(buildMinutesSystemPrompt(), /不要出现"说话人1"/)
  const raw = [
    '# 会议纪要',
    '## 三、会议内容',
    '- 说话人1：这周先把接口对齐',
    '- [说话人2] 预算要压到 30 万',
    '- Speaker 3: 下周给结论',
    '说话人2：',
    '- 正常条目：没有被改动',
  ].join('\n')
  const out = normalizeMinutes(raw)
  assert.doesNotMatch(out, /说话人\s*\d/)
  assert.doesNotMatch(out, /Speaker\s*\d/i)
  assert.match(out, /这周先把接口对齐/)
  assert.match(out, /预算要压到 30 万/)
  assert.match(out, /正常条目：没有被改动/, '只删标签，不能改内容')
})

test('连续多做几次剥标签也不会把正文吃掉', () => {
  const out = normalizeMinutes('说话人1：说话人2：说话人3：最终结论是下周上线')
  assert.equal(out, '最终结论是下周上线')
})

test('用户消息带上已知会议信息，减少模型瞎填时间地点', () => {
  const u = buildMinutesUserPrompt({
    transcript: '[说话人1] 先说一下进度',
    meta: { title: '产品周会', startedAt: '2026-11-11 10:00', endedAt: '2026-11-11 11:00', author: '李亚峰' },
  })
  assert.match(u, /产品周会/)
  assert.match(u, /2026-11-11 10:00/)
  assert.match(u, /李亚峰/)
  assert.match(u, /说话人N.*不要写进纪要/, '要提醒模型标签只是分轨标记')
})

test('整理行：模型没写就补，已写就不覆盖（不再单独占一节）', () => {
  const at = '2026-11-11 11:00'
  const missing = finalizeMinutes('# 会议纪要\n\n## 一、整体目标\n说了 A', { author: '李亚峰', at })
  assert.match(missing, /- 整理：李亚峰 · 2026-11-11 11:00/, '要补整理人与时间')
  assert.equal(/##\s*[七八]、纪要人/.test(missing), false, '不应该再有"纪要人"小节')

  const written = finalizeMinutes('# 会议纪要\n\n- 整理：小王', { author: '李亚峰', at })
  assert.match(written, /- 整理：小王/, '模型已经写了就不覆盖')
})

test('会议信息只写确定的事实：没有作者时标自动整理，时间用本机时区', () => {
  const m = minutesMeta({ meta: { startedAt: '2026-11-11T02:00:00.000Z', endedAt: '2026-11-11T03:00:00.000Z' }, cfg: {} })
  assert.match(m.author, /SoulMirror|自动整理/)
  assert.match(m.place, /采集/)
  // 本机时区（+08）下应为 10:00 而不是 02:00
  assert.match(m.startedAt, /^2026-11-11 10:00$/)
  assert.match(m.endedAt, /^2026-11-11 11:00$/)
})

test('localStamp 不依赖 UTC', () => {
  const t = Date.parse('2026-01-02T03:04:00.000Z')
  const s = localStamp(t)
  const d = new Date(t)
  assert.equal(s, d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') +
    ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'))
})

test('三条生成路径都指向同一份格式（不再各写一套提示词）', () => {
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const task = readFileSync(new URL('../lib/minutes-task.js', import.meta.url), 'utf8')
  const offline = readFileSync(new URL('../lib/offline-asr.js', import.meta.url), 'utf8')
  assert.match(index, /buildMinutesSystemPrompt\(\)/)
  assert.match(index, /finalizeMinutes\(raw/)
  assert.match(task, /MINUTES_SYSTEM_PROMPT = buildMinutesSystemPrompt\(\)/)
  assert.match(offline, /buildMinutesSystemPrompt\(\)/)
  // 旧的"决议/风险/未决问题"结构必须已经不存在
  for (const src of [index, task, offline]) {
    assert.doesNotMatch(src, /## 决议 \/ ## 待办/, '旧的自由结构还留在提示词里')
  }
})

test('摘要可选：没写就不补（避免把表头塞进摘要），写了就压到 200 字', () => {
  const noSummary = finalizeMinutes('# 会议纪要\n\n## 一、整体目标\n决定把生图改成效果优先。', { author: '李亚峰', at: '2026-11-13 09:40' })
  // 自动抽取的摘要会把表头/分隔行塞进去，比没有更糟 —— 所以宁可不补
  assert.equal(/## 摘要/.test(noSummary), false, '没写摘要就不要自动补')

  const withSummary = finalizeMinutes('# 会议纪要\n\n## 摘要\n定了三件事：效果优先、周五给数据、下周复测。\n\n## 一、整体目标\n目标。', { author: '李亚峰', at: '2026-11-13 09:40' })
  const brief = (/## 摘要\n([\s\S]*?)\n\n## /.exec(withSummary) || [, ''])[1].trim()
  assert.ok(brief.length > 0 && brief.length <= SUMMARY_MAX_CHARS, '摘要要保留且 ≤200 字，实际 ' + brief.length)
  assert.ok(withSummary.indexOf('## 摘要') < withSummary.indexOf('## 一、'), '摘要要排在正文之前')

  const longSummary = '# 会议纪要\n\n## 摘要\n' + '很长的摘要内容。'.repeat(40) + '\n\n## 一、整体目标\n目标。'
  const cut = finalizeMinutes(longSummary, { author: '李亚峰', at: '2026-11-13 09:40' })
  assert.match(cut, /\u2026/, '超长摘要要截断')
})
test('混进正文的思考/英文推理段会被剥掉（真实事故回归）', () => {
  const dirty = [
    'This is a second (continuation) meeting transcript, quite garbled. Need to produce Chinese Markdown minutes with decisions.',
    'Let me parse carefully.',
    '',
    '# 会议纪要',
    '',
    '## 一、会议基本信息',
    '- 时间：2026-11-13 09:25',
    '',
    '## 三、会议内容',
    '### 1、围绕主题说了什么，问题是什么',
    '- 决定把生图改成效果优先',
  ].join('\n')
  const out = finalizeMinutes(dirty, { author: '李亚峰', at: '2026-11-13 09:40' })
  assert.equal(/garbled|Let me parse/i.test(out), false, '英文推理段必须被剥掉')
  assert.match(out, /决定把生图改成效果优先/, '正文不能被误删')
  // 摘要现在是可选项，不要求自动补；只要求剥思考后正文标题仍在
  assert.match(out, /##\s*[一二三四]、/, '正文小节要保留')
})

test('纪要提示词：带上知识库参考与词典，且明确"只用于理解、不照抄成结论"', () => {
  const out = buildMinutesUserPrompt({
    transcript: '说话人1：那个继续做上周的方案',
    meta: { title: '周会' },
    historyBlock: '【历史】上周定了三件事',
    knowledgeBlock: '【知识库参考】站会纪要：周五交付',
    dictionaryBlock: '【词典】飞书：不是飞轮',
  })
  assert.match(out, /知识库参考/, '必须带知识库片段')
  assert.match(out, /不要照抄成结论/, '必须防止模型把参考当结论')
  assert.match(out, /本机词典/, '必须带词典统一写法')
  assert.match(out, /历史/, '历史连续性不能丢')
  assert.match(out, /会议转写/, '转写仍然在最后')
  // 顺序：知识/词典/历史 在转写之前
  assert.ok(out.indexOf('知识库参考') < out.indexOf('会议转写'))
  assert.ok(out.indexOf('本机词典') < out.indexOf('会议转写'))
})

test('重复摘要只留第一段；纯英文脚手架行（Count/Section）必须剥掉', () => {
  const dirty = [
    '# 会议纪要', '', '## 摘要', '本次为任务状态跟进会。', '',
    'Count ~ 250ish. Fine.', '',
    'Section 1: 围绕主题说了什么，问题…', '',
    '## 摘要', '本次会议跟进任务状态与客户端显示问题。', '',
    '## 一、会议基本信息', '- 时间：2026-11-24', '',
    '## 四、纪要人', '- 整理：李亚峰',
  ].join('\n')
  const out = finalizeMinutes(dirty, { author: '李亚峰', at: '2026-11-24 16:31' })
  assert.equal((out.match(/## 摘要/g) || []).length, 1, '摘要只能有一段')
  assert.match(out, /本次为任务状态跟进会/, '保留第一段摘要')
  assert.equal(/Count ~/.test(out), false, '英文脚手架不能进纪要')
  assert.equal(/Section 1:/.test(out), false, 'Section 脚手架不能进纪要')
  assert.match(out, /## 一、会议基本信息/, '正文不能被误删')
})

test('新的项目讨论纪要：表格分隔行必须保留（真实回归：曾被当英文残留删掉）', () => {
  const raw = [
    '# Moma Harness 项目讨论会议纪要', '', '## 摘要', '讨论了 PPT 场景与知识库边界。', '',
    '## 一、整体目标', '以 PPT 场景切入。', '',
    '## 二、进展与现状', '| 团队 | 对应插件 | 后续计划 |', '|---|---|---|', '| Moma 团队 | @cmjt/dsh-ppt-workflow | 选 ppt 工作流 |',
  ].join('\n')
  const out = finalizeMinutes(raw, { author: '李亚峰', at: '2026-12-03 15:30' })
  assert.match(out, /\| --- \| --- \| --- \|/, '表头后必须有分隔行，否则表格渲染成纯文本')
  assert.match(out, /\| Moma 团队 \| @cmjt\/dsh-ppt-workflow \|/, '表格数据行要原样保留')
})

test('会议时间/参会人：从 meta 自动补齐，认不出的写"未提及"', () => {
  const raw = '# X 会议纪要\n\n## 一、整体目标\n讨论 A。'
  const withMeta = finalizeMinutes(raw, {
    author: '李亚峰', at: '2026-12-03 15:30',
    meta: { startedAt: '2026-12-03T02:58:20Z', attendees: ['羊威', '李旭川', '李亚峰'] },
  })
  assert.match(withMeta, /- 会议时间：2026年12月3日/)
  assert.match(withMeta, /- 参会人：羊威、李旭川、李亚峰/)

  const noMeta = finalizeMinutes(raw, { author: '李亚峰', at: '2026-12-03 15:30' })
  assert.match(noMeta, /- 参会人：未提及/, '没有依据时写未提及，不编造人名')
})

test('缺失的小节自动补"未提及"，但不能删掉已有内容', () => {
  const raw = '# Y 会议纪要\n\n## 一、整体目标\n只讨论了一件事。'
  const out = finalizeMinutes(raw, { author: '李亚峰', at: '2026-12-03 15:30' })
  assert.match(out, /只讨论了一件事。/, '已有内容要保留')
  for (const h of ['## 一、整体目标', '## 二、进展与现状', '## 三、后续计划与讨论重点', '## 四、待讨论事项']) {
    assert.ok(out.includes(h), '缺节要补：' + h)
  }
})

test('真实重跑：自检独白要剥掉，"最后一份纪要"优先，头部信息不能丢', () => {
  // 样本来自 2026-12-03 那场 49 分钟会议的真实输出（模型把思考写进了正文）
  const dirty = [
    'Hmm "主持人所在团队（转写称 Nov 团队）" — is that OK? It is factual. Fine.',
    'Note: 需注意 36 套模板 was said by host for their team. Yes.',
    '',
    '# 会议纪要',
    '',
    '- 会议时间：2026年12月3日',
    '- 参会人：李亚峰、靖宇、胡倩',
    '',
    '## 一、整体目标',
    '以 PPT 场景为切入点，把助手打磨成统一体验。',
    '',
    'Word count non-table: 摘要 ~130 + 目标 ~100 = ~450. Good.',
    'One check: 待讨论 5 items conflicts? Rule 8: max 5 条. Fine.',
    'Also avoid "会议纪要" duplicated. Should I note 结束时间? Just date.',
    'Names: 靖宇 variants 静宇/建宇. Using 靖宇 is reasonable.',
    'Should I mention 冯老师 as 领导? Yes in 目标 I say 领导. Fine.',
    'Output only the minutes.# PPT 场景与知识库、记忆分工讨论会会议纪要',
    '',
    '## 二、进展与现状',
    '| 团队 | 对应插件 | 当前体验方式：后续计划／状态 |',
    '|---|---|---|',
    '| 主持人所在团队 | presentation（36 套模板） | 已集成测试环境 |',
    '',
    '## 四、待讨论事项',
    '1. 知识库、记忆、个性化三者重叠，需调研后定。',
  ].join('\n')

  const out = finalizeMinutes(dirty, { author: '李亚峰', at: '2026-12-03 16:30' })

  // 1) 自检式独白必须剥掉
  for (const bad of ['Hmm', 'Note:', 'Word count', 'One check', 'Also avoid', 'Names:', 'Should I', 'Output only']) {
    assert.equal(out.includes(bad), false, '思考残留未剥：' + bad)
  }
  // 2) 只保留一份纪要（一个 H1）
  assert.equal((out.match(/^#\s+/gm) || []).length, 1, '不能出现两份纪要')
  // 3) 头部信息（会议时间/参会人）不能因为"取最后一块"而丢失
  assert.match(out, /- 会议时间：2026年12月3日/, '会议时间要保留')
  assert.match(out, /- 参会人：李亚峰、靖宇、胡倩/, '参会人要保留')
  // 4) 表格必须完整（含分隔行）
  assert.match(out, /\| --- \| --- \| --- \|/, '表格分隔行要保留（规范化后是用 --- 分隔）')
  assert.match(out, /\| 主持人所在团队 \| presentation（36 套模板） \| 已集成测试环境 \|/
  , '表格数据行要保留')
})

test('小节顺序要拉回来：模型先写"四、待讨论"也要排到最后', () => {
  const messy = ['# X 会议纪要', '', '## 四、待讨论事项', '1. 一件未定的事。', '', '## 一、整体目标', '目标。', '', '## 二、进展与现状', '进展。', '', '## 三、后续计划与讨论重点', '计划。'].join('\n')
  const out = finalizeMinutes(messy, { author: '李亚峰', at: '2026-12-03 16:50' })
  const order = (out.match(/^## .*/gm) || [])
  assert.deepEqual(order, ['## 一、整体目标', '## 二、进展与现状', '## 三、后续计划与讨论重点', '## 四、待讨论事项'],
    '顺序必须是 一→二→三→四，实际：' + order.join(' | '))
})

test('表格必须能被渲染：标题后空行、表头后分隔行、列数一致', () => {
  // 真实输出：表格紧贴小节标题、且没有分隔行
  const messy = [
    '# X 会议纪要',
    '## 二、进展与现状',
    '| 团队 | 插件 | 状态 |',
    '| A 团队 | pkg | 已集成 |',
    '## 三、后续计划与讨论重点',
    '| 模块 | 负责人 | 重点 | 备注 |',
    '| 主控 | 李旭川 | 方案 | 1）a；2）b |',
  ].join('\n')
  const out = finalizeMinutes(messy, { author: '李亚峰', at: '2026-12-03 17:00' })
  const lines = out.split('\n')
  let tables = 0
  for (let i = 0; i < lines.length; i++) {
    if (!/^\|/.test(lines[i])) continue
    if (i > 0 && /^\|/.test(lines[i - 1])) continue      // 表格中间的行
    tables += 1
    assert.equal(lines[i - 1].trim(), '', '表格前面必须有空行（第 ' + (i + 1) + ' 行）')
    assert.match(lines[i + 1] || '', /^\|[\s:|-]+\|$/, '表头后必须有分隔行（第 ' + (i + 2) + ' 行）')
    const cols = (lines[i].replace(/^\|/, '').replace(/\|$/, '').split('|')).length
    const sepCols = (lines[i + 1].replace(/^\|/, '').replace(/\|$/, '').split('|')).length
    assert.equal(sepCols, cols, '分隔行列数必须与表头一致')
  }
  assert.equal(tables, 2, '两张表都要被规范化，实际 ' + tables)
})
