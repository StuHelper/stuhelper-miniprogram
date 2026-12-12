import { closedAccountNumber } from '@stuhelper/sdk/validators'
import { pageLocaleData } from '../i18n/index'

export function reviewByline(row: Record<string, unknown>) {
  const author = row.author as { anonymous?: boolean; profile?: { name?: string } } | undefined
  const name = author?.anonymous === false ? author.profile?.name : undefined
  const author_label = typeof name === 'string' ? name : ''
  return { author_label, closedAuthor: !!closedAccountNumber(author_label) }
}

export function showClosedProfile(e: WechatMiniprogram.TouchEvent) {
  const name = e.currentTarget.dataset.name
  if (typeof name !== 'string' || !closedAccountNumber(name)) return
  const { t } = pageLocaleData()
  wx.showModal({ title: t.common.closedTitle, content: t.common.closedNotice, showCancel: false })
}
