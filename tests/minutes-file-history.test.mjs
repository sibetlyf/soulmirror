/**
 * 纪要文件写入：历史快照的命名与内容。
 *
 * 真实混淆：`minutes-20261203-171300.md` 这种名字看起来像"当前纪要"，
 * 用户点开看到里面还有模型思考段（那是修复前的旧版内容），以为修复没生效。
 * 所以历史快照必须：① 名字带 history；② 文件头写明"仅供对比，不是当前纪要"。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { saveMinutes } from '../lib/minutes-file.js'

async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), 'sm-minutes-file-'))
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

test('覆盖旧纪要时，历史快照必须叫 minutes-history-*，且头部说明仅供对比', async () => {
  const { dir, cleanup } = await tempDir()
  try {
    const file = join(dir, 'minutes.md')
    await writeFile(file, '# 旧版纪要\n\n## 一、整体目标\n旧内容。\n', 'utf8')
    const r = await saveMinutes(file, '# 新版纪要\n\n## 一、整体目标\n新内容，比原来长一点点。\n')
    assert.equal(r.written, true)
    assert.ok(r.archived, '应生成历史快照')
    const name = r.archived.split(/[\\/]/).pop()
    assert.match(name, /^minutes-history-/, '历史快照名字必须是 minutes-history-*，实际 ' + name)
    const body = await readFile(r.archived, 'utf8')
    assert.match(body, /历史快照/, '快照文件头要说明这是历史')
    assert.match(body, /不是当前纪要/, '要明确不是当前纪要')
    assert.match(body, /旧内容/, '旧内容要保留在快照里')
    const current = await readFile(file, 'utf8')
    assert.match(current, /新内容/, '当前纪要应是新内容')
    assert.equal(/历史快照/.test(current), false, '当前纪要不能被写入历史说明头')
  } finally { await cleanup() }
})

test('没有旧文件时不产生历史快照', async () => {
  const { dir, cleanup } = await tempDir()
  try {
    const file = join(dir, 'minutes.md')
    const r = await saveMinutes(file, '# 首版纪要\n\n## 一、整体目标\n内容。\n')
    assert.equal(r.written, true)
    assert.equal(r.archived || '', '', '首次写入不该有历史快照')
    const files = await readdir(dir)
    assert.deepEqual(files.filter((f) => f.startsWith('minutes-history-')), [], '目录里不该出现历史文件')
  } finally { await cleanup() }
})
