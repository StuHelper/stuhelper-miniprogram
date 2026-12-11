import { wechatMiniProgramBindPath } from '@stuhelper/sdk/domains/session'
import { pageLocaleData } from '../../../i18n/index'
import { getRuntime } from '../../../services/runtime'

Page({
  data: {
    ...pageLocaleData(),
    url: '',
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.auth.bindingTitle })
  },

  onLoad(query: Record<string, string | undefined>) {
    let raw = ''
    if (query.url) {
      try {
        raw = decodeURIComponent(query.url)
      } catch {
        return
      }
    }
    const base = getRuntime().baseUrl
    const expectedPrefix = `${base}${wechatMiniProgramBindPath}`
    if (!raw.startsWith(expectedPrefix)) {
      return
    }
    const rest = raw.slice(expectedPrefix.length)
    // Enforce exact path boundary: nothing, ?query, or #fragment — never sibling paths or traversal.
    if (
      (rest !== '' && !rest.startsWith('?') && !rest.startsWith('#')) ||
      raw.includes('..') ||
      raw.includes('\\') ||
      /\s/.test(raw)
    ) {
      return
    }
    this.setData({ url: raw })
  },
})
