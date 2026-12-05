import { localeLabels, pageLocaleData, setLocale, supportedLocales, type Locale } from '../../../i18n/index'

const options = supportedLocales.map((code) => ({ code, label: localeLabels[code] }))

Page({
  data: {
    ...pageLocaleData(),
    locales: options,
  },

  onShow() {
    this.setData(pageLocaleData())
  },

  onSelectLocale(e: WechatMiniprogram.TouchEvent) {
    const code = e.currentTarget.dataset.code as Locale | undefined
    if (!code) return
    setLocale(code)
    this.setData(pageLocaleData())
    wx.showToast({ title: localeLabels[code], icon: 'none' })
  },
})
