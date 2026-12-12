import { feature } from '@stuhelper/sdk/capabilities'
import { getMessages, onLocaleReady, pageLocaleData } from '../i18n/index'
import { getRuntime } from '../services/runtime'

function svgUri(svg: string): string {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

function makeIcon(path: string, color: string, width: string): string {
  return svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`,
  )
}

function buildIconSet(activeColor: string) {
  return {
    home: {
      normal: makeIcon('<path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-9.5z"/><path d="M9 15c1.5 1.2 4.5 1.2 6 0"/>', '#8e8e93', '1.8'),
      active: makeIcon('<path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-9.5z"/><path d="M9 15c1.5 1.2 4.5 1.2 6 0"/>', activeColor, '2.2'),
    },
    study: {
      normal: makeIcon('<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>', '#8e8e93', '1.8'),
      active: makeIcon('<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>', activeColor, '2.2'),
    },
    messages: {
      normal: makeIcon('<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>', '#8e8e93', '1.8'),
      active: makeIcon('<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>', activeColor, '2.2'),
    },
    me: {
      normal: makeIcon('<circle cx="12" cy="8" r="4.5"/><path d="M20 21a8 8 0 0 0-16 0"/>', '#8e8e93', '1.8'),
      active: makeIcon('<circle cx="12" cy="8" r="4.5"/><path d="M20 21a8 8 0 0 0-16 0"/>', activeColor, '2.2'),
    },
    plus: makeIcon('<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>', '#ffffff', '2.6'),
  }
}

const lightIcons = buildIconSet('#1c1c1e')
const darkIcons = buildIconSet('#ffffff')

function detectDarkTheme(): boolean {
  try {
    if (typeof wx.getAppBaseInfo === 'function') {
      const info = wx.getAppBaseInfo() as { theme?: string }
      if (info && typeof info.theme === 'string') return info.theme === 'dark'
    }
    const sys = wx.getSystemInfoSync() as { theme?: string }
    return sys.theme === 'dark'
  } catch {
    return false
  }
}

const initialTabs = getMessages().tabs
const cleanup = new WeakMap<object, () => void>()

Component({
  data: {
    selected: 0,
    hidden: false,
    dark: false,
    rtl: false,
    msgBadge: 0,
    icons: lightIcons,
    labels: {
      home: initialTabs.home,
      study: initialTabs.directory,
      messages: initialTabs.messages,
      me: initialTabs.me,
    },
  },

  lifetimes: {
    attached() {
      this.syncLocale()
      const rt = getRuntime()
      const offLocale = onLocaleReady(() => this.syncLocale())
      const onTheme = (res: { theme: string }) => {
        const dark = res.theme === 'dark'
        this.setData({ dark, icons: dark ? darkIcons : lightIcons })
      }
      wx.onThemeChange?.(onTheme)
      const offCache = rt.queryClient.getQueryCache().subscribe(() => {
        const msgBadge = rt.getUnreadNotifications() ?? 0
        if (this.data.msgBadge !== msgBadge) this.setData({ msgBadge })
      })
      const refresh = async () => {
        if (rt.session.state.state !== 'member') return
        const signal = rt.getScopeSignal()
        await rt.ensureCapabilities()
        if (signal.aborted || !cleanup.has(this) || !rt.hasCapability(feature.notifications)) return
        await rt.getUnreadSummary().catch(() => null)
      }
      const offSession = rt.session.subscribe(() => { void refresh() })
      cleanup.set(this, () => {
        offLocale()
        offCache()
        offSession()
        wx.offThemeChange?.(onTheme)
      })
      void refresh()
    },
    detached() {
      cleanup.get(this)?.()
      cleanup.delete(this)
    },
  },

  methods: {
    setHidden(hidden: boolean) {
      if (this.data.hidden !== hidden) {
        this.setData({ hidden })
      }
    },

    syncLocale(selected?: number) {
      const { t, rtl } = pageLocaleData()
      const isDark = detectDarkTheme()
      let msgBadge = 0
      try {
        msgBadge = getRuntime().getUnreadNotifications() ?? 0
      } catch {
        // Ignore before runtime init.
      }
      const patch: Record<string, unknown> = {
        dark: isDark,
        rtl,
        icons: isDark ? darkIcons : lightIcons,
        msgBadge,
        labels: {
          home: t.tabs.home,
          study: t.tabs.directory,
          messages: t.tabs.messages,
          me: t.tabs.me,
        },
      }
      if (typeof selected === 'number') patch.selected = selected
      this.setData(patch)
    },

    onSwitch(e: WechatMiniprogram.TouchEvent) {
      const url = e.currentTarget.dataset.path as string | undefined
      if (!url) return
      wx.switchTab({ url })
    },

    async onCenterPlus() {
      const { t } = pageLocaleData()
      const rt = getRuntime()
      const scope = rt.getScopeSignal()
      await rt.ensureCapabilities()
      if (scope.aborted || !cleanup.has(this)) return
      const actions: Array<{ label: string; run: () => void }> = []
      if (rt.hasCapability(feature.resources)) {
        actions.push({
          label: t.home.quickActionBrowseResources,
          run: () => {
            wx.setStorageSync('stuhelper.dir_tab', 'resource')
            wx.switchTab({ url: '/pages/directory/index' })
          },
        })
      }
      if (rt.hasCapability('catalog.enrollments')) {
        actions.push({
          label: t.home.quickActionOpenSchedule,
          run: () => {
            wx.navigateTo({ url: '/pages/schedule/index' })
          },
        })
      }
      if (rt.hasCapability('catalog.directory')) {
        actions.push({
          label: t.account.browseCourses,
          run: () => {
            wx.setStorageSync('stuhelper.dir_tab', 'course')
            wx.switchTab({ url: '/pages/directory/index' })
          },
        })
      }
      if (actions.length === 0) {
        wx.showToast({ title: t.app.moduleDisabled, icon: 'none' })
        return
      }
      wx.showActionSheet({
        itemList: actions.map((item) => item.label),
        success: (res) => {
          if (!scope.aborted && cleanup.has(this)) actions[res.tapIndex]?.run()
        },
      })
    },
  },
})
