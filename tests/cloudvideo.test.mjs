/**
 * 移动会议（CloudVideo）判据回归：全部纯函数，不碰 IO。
 * 现场证据来自 2026-12-01 本机实测 UIA 树（见 lib/cloudvideo.js 顶部注释）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { joinDialogOpen, cloudJoinVerdict, JOIN_DIALOG_MARKER } from '../lib/cloudvideo.js'
import { readFileSync } from 'node:fs'

// 实测：加入会议弹窗是挂主窗口下的子控件，不是顶层窗口
const DUMP_DIALOG_OPEN = [
  '0\tWindow\t移动会议\tMainWindow\t1440x960',
  '0\tWindow\t加入会议\tMainWindow.MeetJoinClass\t576x541',
  '6\tText\t会议号\tMainWindow.MeetJoinClass.widget.label',
  '9\tEdit\t\tMainWindow.MeetJoinClass.widget.joinDropEdit.widgetP.lineEditLeft\t480x48',
  '13\tButton\t加入会议\tMainWindow.MeetJoinClass.widget.pushButton\t498x54',
].join('\n')

const DUMP_HOME_ONLY = [
  '0\tWindow\t移动会议\tMainWindow\t1440x960',
  '30\tButton\t加入会议\tMainWindow.centralwidget.stackedWidget.widget.stackedWidget.MeetClass.widget.widgetButtons.join\t132x180',
].join('\n')

const APP = { name: '移动会议', proc: 'CloudVideo', title: '移动会议' }

test('弹窗判定：靠控件树标记，而不是顶层窗口（实测弹窗不是顶层窗）', () => {
  assert.equal(joinDialogOpen(DUMP_DIALOG_OPEN), true)
  assert.equal(joinDialogOpen(DUMP_HOME_ONLY), false)
  assert.equal(joinDialogOpen(''), false)
  assert.equal(JOIN_DIALOG_MARKER, 'MeetJoinClass')
})

test('点了「加入会议」但弹窗还开着 → 判定未进会（不能报成功）', () => {
  const v = cloudJoinVerdict({ dumpText: DUMP_DIALOG_OPEN, wins: [{ proc: 'CloudVideo', cls: 'MainWindow', title: '移动会议' }], app: APP })
  assert.equal(v.joined, false)
  assert.equal(v.reason, 'join-dialog-still-open')
  // 真实事故点：旧代码只看 ParticipantWnd|VideoCellWnd，弹窗还开着也可能被判"已进会"
})

test('只是弹窗消失、没有任何会中信号 → 保守判"未确认"（不能瞎报成功）', () => {
  // 弹窗关闭也可能只是点了取消/被 esc 关掉，不能单凭这一点说进会了。
  const v = cloudJoinVerdict({ dumpText: DUMP_HOME_ONLY, wins: [{ proc: 'CloudVideo', cls: 'MainWindow', title: '移动会议' }], app: APP })
  assert.equal(v.joined, false)
  assert.equal(v.reason, 'no-signal')
  // 调用方必须据此报 needsComputerUse，而不是假装成功
})

test('控件树出现会中标记（离开会议/结束会议/ParticipantWnd）→ 进会', () => {
  for (const marker of ['ParticipantWnd', 'VideoCellWnd', '离开会议', '结束会议']) {
    const v = cloudJoinVerdict({ dumpText: '0\tWindow\t会议中\tMainWindow\t' + marker, wins: [], app: APP })
    assert.equal(v.joined, true, marker + ' 应判为会中')
    assert.equal(v.reason, 'uia-marker')
  }
})

test('窗口类名与会中类匹配 → 进会；标题变成会议主题也算', () => {
  const byClass = cloudJoinVerdict({ dumpText: '', wins: [{ proc: 'CloudVideo', cls: 'VideoCellWnd', title: '' }], app: APP })
  assert.equal(byClass.joined, true)
  assert.equal(byClass.reason, 'window-class')

  const byTitle = cloudJoinVerdict({ dumpText: '', wins: [{ proc: 'CloudVideo', cls: 'MainWindow', title: '项目周会' }], app: APP })
  assert.equal(byTitle.joined, true)
  assert.equal(byTitle.reason, 'window-title')
})

test('别的进程的窗口不能拿来判定（避免把腾讯会议当成移动会议）', () => {
  const v = cloudJoinVerdict({ dumpText: '', wins: [{ proc: 'wemeetapp', cls: 'VideoMainWindow', title: '临时会议' }], app: APP })
  assert.equal(v.joined, false)
  assert.equal(v.reason, 'no-signal')
})

test('wiring：入会成功后必须自己开始采集（不能等窗口识别）', () => {
  const idx = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.match(idx, /import { cloudJoinVerdict } from '.\/lib\/cloudvideo\.js'/, '必须用移动会议判据模块')
  assert.match(idx, /cloudJoinVerdict\({ dumpText: text, wins, app }\)/, '入会验证要调用它')
  // 两条入会成功路径都要自动开录
  assert.match(idx, /startCapture\('join-link'\)/, '链接入会后要自动开录')
  assert.match(idx, /startCapture\('join-cloudvideo'\)/, '移动会议入会后要自动开录')
  // 失败必须带 computer-use 回退信号，而不是假装成功
  assert.match(idx, /join-dialog-still-open/, '弹窗还开着要单独报原因')
  assert.match(idx, /\+ verdict\.reason\b/, '结果里要把判据原因带出来')
})
