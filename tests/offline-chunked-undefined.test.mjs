import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transcribeInChunks } from '../lib/offline-chunked.js'

/** 生成合法 16k/单声道/16bit WAV（seconds 秒静音） */
const makeTinyWav = (seconds) => {
  const hz = 16000, ch = 1, bits = 16
  const dataLen = hz * ch * (bits / 8) * seconds
  const buf = Buffer.alloc(44 + dataLen)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + dataLen, 4); buf.write('WAVE', 8)
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(ch, 22); buf.writeUInt32LE(hz, 24)
  buf.writeUInt32LE(hz * ch * (bits / 8), 28); buf.writeUInt16LE(ch * (bits / 8), 32); buf.writeUInt16LE(bits, 34)
  buf.write('data', 36); buf.writeUInt32LE(dataLen, 40)
  return buf
}

const mkTmp = async () => {
  const { mkdtemp, writeFile } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = await mkdtemp(join(tmpdir(), 'sm-chunk-'))
  return { dir, writeFile, join }
}

test('分段识别：识别函数返回 undefined → 记成可见断点，原因要可读', async () => {
  const { dir, writeFile, join } = await mkTmp()
  const wav = join(dir, 'audio.wav')
  // 必须是合法 WAV（readWavHeader 要能算出秒数），否则一段都不会切
  await writeFile(wav, makeTinyWav(2))
  const r = await transcribeInChunks({
    wav, dir, key: 'k', chunkBytes: 100,
    transcribe: async () => undefined,
  })
  assert.ok(Array.isArray(r.lines), 'lines 必须是数组')
  const gap = r.lines.find((x) => x.gap)
  assert.ok(gap, '必须有断点标记，不能悄悄少一段')
  assert.match(gap.text, /识别结果为空/, '断点原因要可读：' + gap.text)
  assert.equal(/reading 'sentences'/.test(gap.text), false, '不能把 TypeError 文案透给用户')
})

test('wiring：index.js 不能在分段分支之后又去读 r.sentences（这就是本次崩溃）', () => {
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const hits = [...src.matchAll(/\(\s*r\.sentences\s*\|\|\s*\[\]\s*\)/g)]
  assert.equal(hits.length, 1, '读 r.sentences 的地方必须只有一处（else 分支里）：' + hits.length)
  // 而且这一处必须在 "} else {" 之后、chunked 分支之外
  const elseAt = src.indexOf('lines = (r.sentences || []).filter((x) => x.text)')
  assert.ok(elseAt > 0, '找不到 else 分支里的赋值')
  const before = src.slice(Math.max(0, elseAt - 400), elseAt)
  assert.match(before, /await transcribeFileWithSpeakers\(/, '这处必须在非分段（单文件）分支里')
})
