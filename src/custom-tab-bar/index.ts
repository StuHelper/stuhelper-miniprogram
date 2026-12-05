import { pageLocaleData } from '../i18n/index'

function svgUri(svg: string): string {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

function makeIcon(path: string, color: string, width: string): string {
  return svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`,
  )
}

const icons = {
  compass: {
    normal: makeIcon('<circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>', '#5f5f64', '1.8'),
    active: makeIcon('<circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>', '#1f47e0', '2.2'),
  },
  book: {
    normal: makeIcon('<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>', '#5f5f64', '1.8'),
    active: makeIcon('<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>', '#1f47e0', '2.2'),
  },
  calendar: {
    normal: makeIcon('<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>', '#5f5f64', '1.8'),
    active: makeIcon('<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>', '#1f47e0', '2.2'),
  },
  user: {
    normal: makeIcon('<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>', '#5f5f64', '1.8'),
    active: makeIcon('<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>', '#1f47e0', '2.2'),
  },
}

Component({
  data: {
    selected: 0,
    items: [
      { pagePath: '/pages/home/index', text: '发现', icon: icons.compass.normal, activeIcon: icons.compass.active },
      { pagePath: '/pages/directory/index', text: '目录', icon: icons.book.normal, activeIcon: icons.book.active },
      { pagePath: '/pages/schedule/index', text: '课表', icon: icons.calendar.normal, activeIcon: icons.calendar.active },
      { pagePath: '/pages/me/index', text: '我的', icon: icons.user.normal, activeIcon: icons.user.active },
    ],
  },

  lifetimes: {
    attached() {
      this.syncLocale()
    },
  },

  methods: {
    syncLocale(selected?: number) {
      const { t } = pageLocaleData()
      const patch: Record<string, unknown> = {
        items: [
          { pagePath: '/pages/home/index', text: t.tabs.home, icon: icons.compass.normal, activeIcon: icons.compass.active },
          { pagePath: '/pages/directory/index', text: t.tabs.directory, icon: icons.book.normal, activeIcon: icons.book.active },
          { pagePath: '/pages/schedule/index', text: t.tabs.schedule, icon: icons.calendar.normal, activeIcon: icons.calendar.active },
          { pagePath: '/pages/me/index', text: t.tabs.me, icon: icons.user.normal, activeIcon: icons.user.active },
        ],
      }
      if (typeof selected === 'number') patch.selected = selected
      this.setData(patch)
    },

    onSwitch(e: WechatMiniprogram.TouchEvent) {
      const url = e.currentTarget.dataset.path as string | undefined
      if (!url) return
      wx.switchTab({ url })
    },
  },
})
