/** Locale-owned copy of the calculator page. */
import type {} from '@deepseek-ai/dsh-client-ui-slots'

/** Dictionary namespace of the page. */
export const NS = 'calc'

/** Chinese dictionary and key source. */
export const zh = {
  'nav': '计算器',
  'intro': '用按键或键盘计算。在对话里输入 @calc，agent 就能读到并修改这里的算式。',
  'loading': '正在加载…',
  'streamFailed': '与 Host 的连接已断开，正在重连…',
  'refused': '修改被拒绝：{detail}',
  'history': '历史',
  'historyEmpty': '还没有计算记录。',
  'clearHistory': '清空历史',
  'restore': '恢复这个算式',
  'byAgent': '由 agent 修改',
  'error.syntax': '算式不完整或有误',
  'error.division-by-zero': '不能除以零',
  'error.not-finite': '结果太大，无法显示',
  'key.clear': '清除',
  'key.divide': '除',
  'key.multiply': '乘',
  'key.subtract': '减',
  'key.add': '加',
  'key.negate': '正负号',
  'key.point': '小数点',
  'key.equals': '等于',
  'key.percent': '百分比',
  'key.back': '退格',
  'mention.label': '计算器',
  'mention.description': '把计算器的算式和结果带给 agent',
}

/** Keys of the page dictionary. */
export type CalcKey = keyof typeof zh

/** en dictionary. */
export const en: Record<CalcKey, string> = {
  'nav': 'Calculator',
  'intro': 'Calculate with the keys or the keyboard. Type @calc in a chat and the agent can read and change this expression.',
  'loading': 'Loading…',
  'streamFailed': 'Lost the connection to the Host; reconnecting…',
  'refused': 'The change was refused: {detail}',
  'history': 'History',
  'historyEmpty': 'No calculations yet.',
  'clearHistory': 'Clear history',
  'restore': 'Restore this expression',
  'byAgent': 'Changed by the agent',
  'error.syntax': 'The expression is incomplete or invalid',
  'error.division-by-zero': 'Cannot divide by zero',
  'error.not-finite': 'The result is too large to show',
  'key.clear': 'Clear',
  'key.divide': 'Divide',
  'key.multiply': 'Multiply',
  'key.subtract': 'Subtract',
  'key.add': 'Add',
  'key.negate': 'Change sign',
  'key.point': 'Decimal point',
  'key.equals': 'Equals',
  'key.percent': 'Percent',
  'key.back': 'Backspace',
  'mention.label': 'Calculator',
  'mention.description': 'Give the agent the calculator expression and result',
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Calculator page copy. */
    'calc': CalcKey
  }
}
