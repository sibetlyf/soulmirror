/**
 * lib/cloudvideo.js —— 移动会议（中移动云视讯 CloudVideo.exe）的界面判据。
 *
 * 为什么单独一个模块：移动会议是自绘 Qt 界面，**入会弹窗不是顶层窗口**
 * （实测 UIA 树：`MainWindow.MeetJoinClass` 挂在主窗口下面），
 * 所以"弹窗还在不在"只能从主窗口的控件树里判断，不能靠 listWindows。
 *
 * 实测控件（2026-12-01，E:\CloudVideo\CloudVideo.exe）：
 *   首页：Button「加入会议」 AutomationId  ...widgetButtons.join
 *   弹窗：Group  ...MeetJoinClass
 *          Edit   ...MeetJoinClass.widget.joinDropEdit.widgetP.lineEditLeft
 *          Button「加入会议」 ...MeetJoinClass.widget.pushButton
 *
 * 纯函数，不碰 IO，方便回归测试。
 */

/** 弹窗容器标记：出现在 UIA 树里 = 入会弹窗开着 */
export const JOIN_DIALOG_MARKER = 'MeetJoinClass'

/** 入会后被点击的按钮（弹窗里的「加入会议」） */
export const JOIN_BUTTON_ID = 'MeetJoinClass.widget.pushButton'

/** 会议号输入框 AutomationId（注意是两个 widgetP 之后再 lineEditLeft） */
export const CODE_EDIT_ID = 'lineEditLeft'

/** 会中可能出现的类名/控件标记（拿不到真实入会窗口时的兜底判据） */
export const IN_MEETING_MARKERS = [
  'ParticipantWnd',
  'VideoCellWnd',
  'VideoMainWindow',
  'FrameWorkWnd',
  '离开会议',
  '结束会议',
]

/** UIA dump 文本里是否还开着入会弹窗 */
export function joinDialogOpen(dumpText) {
  return String(dumpText || '').includes(JOIN_DIALOG_MARKER)
}

/**
 * 点了弹窗里的「加入会议」之后，判断是否真的进会了。
 *
 * 判据（按可靠性排序）：
 *   A. 弹窗消失 + 没有错误提示 → 认为进会成功（实测路径：弹窗关闭 = 已进入）
 *   B. 窗口类名/控件树里出现会中标记 → 进会
 *   C. 窗口标题既不是首页名也不是弹窗名 → 进会（会议中标题会变成会议主题）
 *
 * @param {{dumpText?:string, wins?:Array, app?:object}} input
 * @returns {{joined:boolean, reason:string}}
 */
export function cloudJoinVerdict(input = {}) {
  const { dumpText = '', wins = [], app = {} } = input
  const text = String(dumpText || '')
  const appNames = [app.name, app.title, '移动会议', '云视讯'].filter(Boolean)
  const homeTitle = new Set(appNames)
  const dialogNames = new Set(['加入会议', 'JoinMeeting', ''])
  const meetingClass = /ParticipantWnd|VideoCellWnd|VideoMainWindow|FrameWorkWnd/i
  const proc = String(app.proc || '').toLowerCase()

  // A. 弹窗还开着 → 一定没进会（点了按钮但没生效 / 报错留在弹窗里）
  if (joinDialogOpen(text)) return { joined: false, reason: 'join-dialog-still-open' }

  // B. 控件树里有会中标记
  if (IN_MEETING_MARKERS.some((m) => text.includes(m))) return { joined: true, reason: 'uia-marker' }

  // C. 窗口类名或标题
  for (const w of wins) {
    if (proc && String(w.proc || '').toLowerCase() !== proc) continue
    if (meetingClass.test(String(w.cls || ''))) return { joined: true, reason: 'window-class' }
    const t = String(w.title || '').trim()
    if (t && !homeTitle.has(t) && !dialogNames.has(t)) return { joined: true, reason: 'window-title' }
  }
  return { joined: false, reason: 'no-signal' }
}
