import { registerPage, beginRead } from '../../../services/page'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import type { VerificationCredential, VerificationSummary } from '@stuhelper/sdk/verification'
import { pageLocaleData, type Messages } from '../../../i18n/index'
import { formatGuardErrorMessage } from '../../../services/guard'
import { getRuntime } from '../../../services/runtime'

interface CredentialRow {
  id: string
  displayTitle: string
  stateLabel: string
  metaLine: string
}

function mapCredential(c: VerificationCredential, t: Messages): CredentialRow {
  const methodLabels: Record<string, string> = {
    real_name_identity_check: t.verification.methodRealName,
    school_sso: t.verification.methodSchoolSso,
    student_email_outbound_otp: t.verification.methodEmailOtp,
    student_email_inbound_challenge: t.verification.methodEmailInbound,
    manual_material_review: t.verification.methodManual,
    edu_email: t.verification.methodEduEmail,
    student_card: t.verification.methodStudentCard,
  }
  const stageLabels: Record<string, string> = {
    bachelor: t.verification.stageBachelor,
    master: t.verification.stageMaster,
    doctor: t.verification.stageDoctor,
    alumni: t.verification.stageAlumni,
    other: t.verification.stageOther,
    unknown: t.verification.stageUnknown,
  }
  const stateLabels: Record<string, string> = {
    active: t.verification.stateActive,
    expired: t.verification.stateExpired,
    revoked: t.verification.stateRevoked,
    pending: t.verification.statePending,
    deleted: t.verification.stateDeleted,
  }
  const method = methodLabels[c.method || ''] || t.verification.methodDefault
  const stage = stageLabels[c.stage || ''] || ''
  const stateLabel = stateLabels[c.state || ''] || t.verification.statusInactive
  return {
    id: c.id,
    displayTitle: c.student_display || c.school_id || t.verification.defaultCredentialTitle,
    stateLabel,
    metaLine: [method, stage].filter(Boolean).join(' · '),
  }
}

registerPage({
  data: {
    ...pageLocaleData(),
    summary: null as VerificationSummary | null,
    credentials: [] as CredentialRow[],
    loading: false,
    error: '',
  },

  onShow() {
    void this.loadStatus()
  },

  async loadStatus() {
    const signal = beginRead(this)
    const rt = getRuntime()
    if (rt.session.state.state === 'loading') {
      await rt.session.reload()
    }
    if (signal.aborted) return
    const status = await rt.ensureCapabilities()
    if (signal.aborted) return
    if (!rt.hasCapability('verification.read')) {
      this.setData({ summary: null, credentials: [], loading: false, error: status === 'error' ? this.data.t.app.unavailable : this.data.t.app.moduleDisabled })
      return
    }
    if (rt.session.state.state !== 'member') {
      this.setData({ error: this.data.t.app.loginRequired, summary: null, credentials: [] })
      return
    }
    const scope = rt.scope()
    this.setData({ loading: true, error: '' })
    try {
      const [summary, rawCredentials] = await Promise.all([
        rt.fetchScoped(
          queryKeys.verification.summary(scope),
          (signal) => rt.verification.summary(signal),
          staleTimes.sensitive, signal,
        ),
        rt.fetchScoped(
          queryKeys.verification.credentials(scope),
          (signal) => rt.verification.credentials(signal),
          staleTimes.sensitive, signal,
        ),
      ])
      if (signal.aborted) return
      const t = this.data.t
      this.setData({
        summary,
        credentials: rawCredentials.map((c) => mapCredential(c, t)),
      })
    } catch (error) {
      if (!signal.aborted) this.setData({ error: formatGuardErrorMessage(error, rt.rateLimit), summary: null, credentials: [] })
    } finally {
      if (!signal.aborted) this.setData({ loading: false })
    }
  },
}, { title: t => t.account.verification })
