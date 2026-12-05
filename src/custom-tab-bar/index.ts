import { pageLocaleData } from '../i18n/index'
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

Component({
  data: {
    selected: 0,
    hidden: false,
    dark: false,
    msgBadge: 0,
    icons: lightIcons,
    labels: {
      home: '首页',
      study: '学业',
      messages: '消息',
      me: '我',
    },
  },

  lifetimes: {
    attached() {
      this.syncLocale()
      if (typeof wx.onThemeChange === 'function') {
        wx.onThemeChange((res) => {
          const isDark = res.theme === 'dark'
          this.setData({ dark: isDark, icons: isDark ? darkIcons : lightIcons })
        })
      }
    },
  },

  methods: {
    setHidden(hidden: boolean) {
      if (this.data.hidden !== hidden) {
        this.setData({ hidden })
      }
    },

    syncLocale(selected?: number) {
      const { t } = pageLocaleData()
      const tabs = t.tabs as Record<string, string>
      const isDark = detectDarkTheme()
      let msgBadge = 0
      try {
        msgBadge = getRuntime().community.totalChatUnread()
      } catch {
        // Ignore before runtime init.
      }
      const patch: Record<string, unknown> = {
        dark: isDark,
        icons: isDark ? darkIcons : lightIcons,
        msgBadge,
        labels: {
          home: tabs.home ?? '首页',
          study: tabs.directory ?? '学业',
          messages: tabs.messages ?? '消息',
          me: tabs.me ?? '我',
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

    onCenterPlus() {
      wx.showActionSheet({
        itemList: ['发校园墙帖子', '写课程评价', '找学习资料'],
        success: (res) => {
          if (res.tapIndex === 0) {
            wx.navigateTo({ url: '/packages/community/compose/index' })
          } else if (res.tapIndex === 1) {
            wx.navigateTo({ url: '/packages/academic/review-compose/index?kind=course&id=course-ds' })
          } else if (res.tapIndex === 2) {
            wx.setStorageSync('stuhelper.dir_tab', 'resource')
            wx.switchTab({ url: '/pages/directory/index' })
          }
        },
      })
    },
  },
})
