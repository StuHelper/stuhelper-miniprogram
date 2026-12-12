import { registerPage, beginRead, pageAction, isVisible } from '../../../services/page'
import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { pageLocaleData } from '../../../i18n/index'
import { formatGuardErrorMessage } from '../../../services/guard'
import { getRuntime } from '../../../services/runtime'

registerPage({
  data: {
    ...pageLocaleData(),
    nickname: '',
    userId: 'guest',
    bio: '',
    revision: 0,
    avatarLetter: 'S',
    identityVerified: false,
    campusEligible: false,
    schoolBound: false,
    saving: false,
  },

  onShow() {
    if (!this.data.saving) void this.loadProfile()
  },

  async loadProfile() {
    const rt = getRuntime()
    const signal = beginRead(this)

    if (rt.session.state.state === 'loading') {
      await rt.session.reload()
    }
    if (signal.aborted) return

    const snap = rt.session.state
    const loc = pageLocaleData()
    const profile = snap.session?.profile
    const nickname = profile?.nickname || loc.t.account.guest
    const rawBio = (profile as Record<string, unknown> | undefined)?.bio
    let identityVerified = false
    let campusEligible = false
    let schoolBound = false

    if (snap.state === 'member') {
      const [verRes, credRes] = await Promise.allSettled([
        rt.fetchScoped(
          queryKeys.verification.summary(rt.scope()),
          (signal) => rt.verification.summary(signal),
          staleTimes.sensitive, signal,
        ),
        rt.fetchScoped(
          queryKeys.verification.credentials(rt.scope()),
          (signal) => rt.verification.credentials(signal),
          staleTimes.sensitive, signal,
        ),
      ])
      if (signal.aborted) return
      if (verRes.status === 'fulfilled') {
        identityVerified = Boolean(verRes.value.identity_verified)
        campusEligible = Boolean(verRes.value.campus_eligibility)
      }
      if (credRes.status === 'fulfilled') {
        schoolBound = credRes.value.some((c) => Boolean(c.school_id) && c.state === 'active')
      }
    }

    if (signal.aborted) return
    this.setData({
      nickname,
      userId: profile?.id || 'guest',
      bio: typeof rawBio === 'string' ? rawBio : '',
      revision: typeof profile?.revision === 'number' ? profile.revision : 0,
      avatarLetter: nickname.slice(0, 1).toUpperCase() || 'S',
      identityVerified,
      campusEligible,
      schoolBound,
    })
  },

  onChangeAvatar() {
    wx.showToast({ title: this.data.t.profileEdit.avatarUnavailable, icon: 'none' })
  },

  onEditNickname() {
    const rt = getRuntime()
    if (this.data.saving) return
    if (rt.session.state.state !== 'member') {
      wx.navigateTo({ url: '/pages/auth/login/index' })
      return
    }
    const t = this.data.t
    const current = pageAction(this)
    wx.showModal({
      title: t.profileEdit.editNameTitle,
      editable: true,
      placeholderText: this.data.nickname,
      success: (res) => {
        if (!current() || !isVisible(this)) return
        const nextName = res.content?.trim()
        if (res.confirm && nextName) {
          void this.saveProfile({ nickname: nextName, bio: this.data.bio }, t.profileEdit.nameUpdated)
        }
      },
    })
  },

  onEditBio() {
    const rt = getRuntime()
    if (this.data.saving) return
    if (rt.session.state.state !== 'member') {
      wx.navigateTo({ url: '/pages/auth/login/index' })
      return
    }
    const t = this.data.t
    const current = pageAction(this)
    wx.showModal({
      title: t.profileEdit.editBioTitle,
      editable: true,
      placeholderText: this.data.bio || t.profileEdit.bioPlaceholder,
      success: (res) => {
        if (!current() || !isVisible(this)) return
        if (res.confirm) {
          void this.saveProfile({ nickname: this.data.nickname, bio: res.content.trim() }, t.profileEdit.bioUpdated)
        }
      },
    })
  },

  async saveProfile(patch: { nickname: string; bio: string }, successMessage: string) {
    const rt = getRuntime()
    if (this.data.saving || rt.session.state.state !== 'member') return
    const current = pageAction(this)
    this.setData({ saving: true })
    try {
      const updated = await rt.session.api.saveProfile(
        { nickname: patch.nickname, bio: patch.bio, revision: this.data.revision },
        createIdempotencyKey(),
      )
      if (!current()) return
      await rt.session.reload()
      if (!current()) return
      const nextBio = typeof updated.bio === 'string' ? updated.bio : patch.bio
      this.setData({
        nickname: updated.nickname,
        bio: nextBio,
        revision: updated.revision,
        avatarLetter: updated.nickname.slice(0, 1).toUpperCase() || 'S',
      })
      wx.showToast({ title: successMessage, icon: 'success' })
    } catch (error) {
      if (!current()) return
      wx.showToast({ title: formatGuardErrorMessage(error, rt.rateLimit), icon: 'none' })
    } finally {
      if (current()) this.setData({ saving: false })
    }
  },

  onOpenVerification() {
    wx.navigateTo({ url: '/packages/account/verification/index' })
  },
}, { title: t => t.account.editProfile })
