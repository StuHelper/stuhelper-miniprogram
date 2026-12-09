import { loadLocale, localeLabels, pageLocaleData, setLocale, supportedLocales, type Locale } from '../../../i18n/index'

const options = supportedLocales.map((code) => ({ code, label: localeLabels[code] }))

Page({
  data: {
    ...pageLocaleData(),
    locales: options,
  },

  async onShow() {
    const loc = pageLocaleData()
    await loadLocale(loc.locale)
    const fresh = pageLocaleData()
    this.setData(fresh)
    wx.setNavigationBarTitle({ title: fresh.t.settings.language })
  },

  async onSelectLocale(e: WechatMiniprogram.TouchEvent) {
    const code = e.currentTarget.dataset.code as Locale | undefined
    if (!code) return
    await loadLocale(code)
    setLocale(code)
    const loc = pageLocaleData()
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.settings.language })
    wx.showToast({ title: localeLabels[code], icon: 'none' })
  },
})
