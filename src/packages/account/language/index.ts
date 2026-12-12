import { registerPage, beginRead } from '../../../services/page'
import { loadLocale, localeLabels, pageLocaleData, setLocale, supportedLocales, type Locale } from '../../../i18n/index'

const options = supportedLocales.map((code) => ({ code, label: localeLabels[code] }))

registerPage({
  data: {
    ...pageLocaleData(),
    locales: options,
  },

  async onShow() {
    const loc = pageLocaleData()
    const signal = beginRead(this)
    await loadLocale(loc.locale)
    if (signal.aborted) return
    const fresh = pageLocaleData()
    this.setData(fresh)
    wx.setNavigationBarTitle({ title: fresh.t.settings.language })
  },

  async onSelectLocale(e: WechatMiniprogram.TouchEvent) {
    const code = e.currentTarget.dataset.code as Locale | undefined
    if (!code) return
    const signal = beginRead(this)
    await loadLocale(code)
    if (signal.aborted) return
    setLocale(code)
    const loc = pageLocaleData()
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.settings.language })
    wx.showToast({ title: localeLabels[code], icon: 'none' })
  },
}, { title: t => t.settings.language, scoped: false })
