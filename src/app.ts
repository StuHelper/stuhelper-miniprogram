import { getLocale, loadLocale } from './i18n/index'
import { bootstrapRuntime } from './services/runtime'

App({
  onLaunch() {
    const locale = getLocale()
    if (locale !== 'zh-CN') {
      void loadLocale(locale)
    }
    const rt = bootstrapRuntime()
    void rt.capabilities.load()
    void rt.session.reload()
  },
})
