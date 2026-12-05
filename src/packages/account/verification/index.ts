import type { VerificationCredential, VerificationSummary } from '@stuhelper/sdk/verification'
import { pageLocaleData } from '../../../i18n/index'
import { getRuntime } from '../../../services/runtime'

interface CredentialRow {
  id: string
  displayTitle: string
  stateLabel: string
  metaLine: string
}

const methodLabels: Record<string, string> = {
  school_sso: '高校统一身份认证',
  edu_email: '校园邮箱认证',
  student_card: '学生证人工核验',
}

const stageLabels: Record<string, string> = {
  bachelor: '本科在读',
  master: '硕士在读',
  doctor: '博士在读',
  alumni: '校友',
}

const stateLabels: Record<string, string> = {
  active: '生效中',
  expired: '已过期',
  revoked: '已撤销',
  pending: '审核中',
}

function mapCredential(c: VerificationCredential): CredentialRow {
  const method = methodLabels[c.method || ''] || c.method || '校内认证'
  const stage = stageLabels[c.stage || ''] || c.stage || ''
  const stateLabel = stateLabels[c.state || ''] || c.state || '有效'
  return {
    id: c.id,
    displayTitle: c.student_display || c.school_id || '校内学籍凭证',
    stateLabel,
    metaLine: [method, stage].filter(Boolean).join(' · '),
  }
}

Page({
  data: {
    ...pageLocaleData(),
    summary: null as VerificationSummary | null,
    credentials: [] as CredentialRow[],
    loading: false,
    error: '',
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.account.verification })
    void this.loadStatus()
  },

  async loadStatus() {
    const rt = getRuntime()
    if (rt.session.state.state !== 'member') {
      this.setData({ error: this.data.t.app.loginRequired, summary: null, credentials: [] })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      const [summary, rawCredentials] = await Promise.all([
        rt.verification.summary(),
        rt.verification.credentials().catch(() => [] as VerificationCredential[]),
      ])
      this.setData({
        summary,
        credentials: rawCredentials.map(mapCredential),
      })
    } catch {
      this.setData({ error: this.data.t.app.unavailable })
    } finally {
      this.setData({ loading: false })
    }
  },
})
