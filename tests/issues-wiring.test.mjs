import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/**
 * 问题提示的接线：后端汇总 → /status.issues → 两个页面顶部横幅。
 *
 * 用户要求："需要及时提示目前转录插件出现的问题，以便排查"。
 */

const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
const client = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')

test('/status 返回 issues（后端汇总，不发额外网络请求）', () => {
  assert.match(src, /issues: \(\(\) => \{/, '/status 应带问题清单')
  assert.match(src, /collectIssues\(\{/, '应调用汇总函数')
})

test('汇总输入覆盖关键故障源', () => {
  const at = src.indexOf('issues: (() => {')
  const seg = src.slice(at, at + 3000)   // 字段变多，窗口放宽（断言不变）
  for (const key of ['preflight', 'capturing', 'transcriptLines', 'asr', 'keyErrors', 'postMeeting', 'captureError', 'silentSec']) {
    assert.ok(seg.includes(key), '汇总应纳入：' + key)
  }
})

test('页面显示问题横幅，且在进度条前面', () => {
  assert.match(client, /function IssueBanner\(props\)/, '应有横幅组件')
  // 从共用工作台开始找，不按固定字节数截断：卡片越加越多，固定窗口会误报。
  const at = client.indexOf('function MeetingWorkspace(')
  const big = at > 0 ? client.slice(at) : client
  // 先找到"从 view 读 issues"的位置，再断言它后面的 alert 出现在管线步骤之前
  const issuesAt = big.indexOf('v.issues || []')
  assert.ok(issuesAt > -1, '页面应从共用view读取问题')
  const alertAt = big.indexOf("role: 'alert'", issuesAt)
  const stepsAt = big.indexOf('h(PipelineSteps', issuesAt)
  assert.ok(alertAt > -1, '问题横幅要真的渲染出来')
  assert.ok(stepsAt > -1, '管线步骤要真的渲染出来')
  assert.ok(alertAt < stepsAt, '问题应在管线步骤之前')
})

test('横幅可展开全部条目并复制排查文本', () => {
  const at = client.indexOf('function IssueBanner(')
  const seg = client.slice(at, at + 3000)
  assert.match(seg, /全部 /, '应能展开看全部')
  assert.match(seg, /复制排查信息/, '应能一键复制')
  assert.match(seg, /navigator\.clipboard/, '复制走剪贴板')
  assert.match(seg, /\.fix/, '每条要带修法')
})

test('横幅只显示 error/warn 为主，不刷屏（第一条 + 可选展开）', () => {
  const at = client.indexOf('function IssueBanner(')
  const seg = client.slice(at, at + 1200)
  assert.match(seg, /var first = list\[0\]/, '默认只显示第一条')
  assert.match(seg, /expanded/, '其余靠展开')
})

test('status 探测必须限时（浏览器/桥接慢时不能把 /status 拖成 500）', () => {
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const at = src.indexOf("sub === 'status'")
  const seg = src.slice(at, at + 2500)
  assert.match(seg, /statusProbeMs/, '必须有探测超时配置')
  assert.match(seg, /safeProbe\(/, '探测必须走限时包装')
  assert.match(seg, /withTimeout\(promise, statusProbeMs/, '必须用 withTimeout 限时')
  assert.match(seg, /timedOut \? fallback/, '超时要有缓存兜底')
  // 三个慢探测都要覆盖
  for (const k of ["detectMeetingApp()", "currentMeetingCode(liveApp)", "listWindows()"]) {
    const i = seg.indexOf(k)
    assert.ok(i > 0, '缺少探测: ' + k)
    const near = seg.slice(Math.max(0, i - 120), i + 160)
    assert.match(near, /safeProbe/, k + ' 必须被 safeProbe 包裹')
  }
})
