import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { pageLocaleData } from '../../../i18n/index'
import { formatGuardErrorMessage } from '../../../services/guard'
import { getRuntime } from '../../../services/runtime'

let profileReqSeq = 0

Page({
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
    const loc = pageLocaleData()
    wx.setNavigationBarTitle({ title: loc.t.account.editProfile })
    this.setData(loc)
    void this.loadProfile()
  },

  async loadProfile() {
    const rt = getRuntime()
    const reqId = ++profileReqSeq
    const startEpoch = rt.getScopeEpoch()

    if (rt.session.state.state === 'loading') {
      await rt.session.reload()
    }
    if (reqId !== profileReqSeq || rt.getScopeEpoch() !== startEpoch) return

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
          staleTimes.sensitive,
        ),
        rt.fetchScoped(
          queryKeys.verification.credentials(rt.scope()),
          (signal) => rt.verification.credentials(signal),
          staleTimes.sensitive,
        ),
      ])
      if (reqId !== profileReqSeq || rt.getScopeEpoch() !== startEpoch) return
      if (verRes.status === 'fulfilled') {
        identityVerified = Boolean(verRes.value.identity_verified)
        campusEligible = Boolean(verRes.value.campus_eligibility)
      }
      if (credRes.status === 'fulfilled') {
        schoolBound = credRes.value.some((c) => Boolean(c.school_id) && c.state === 'active')
      }
    }

    if (reqId !== profileReqSeq || rt.getScopeEpoch() !== startEpoch) return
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
    wx.showModal({
      title: t.profileEdit.editNameTitle,
      editable: true,
      placeholderText: this.data.nickname,
      success: (res) => {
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
    wx.showModal({
      title: t.profileEdit.editBioTitle,
      editable: true,
      placeholderText: this.data.bio || t.profileEdit.bioPlaceholder,
      success: (res) => {
        if (res.confirm) {
          void this.saveProfile({ nickname: this.data.nickname, bio: res.content.trim() }, t.profileEdit.bioUpdated)
        }
      },
    })
  },

  async saveProfile(patch: { nickname: string; bio: string }, successMessage: string) {
    const rt = getRuntime()
    const startEpoch = rt.getScopeEpoch()
    this.setData({ saving: true })
    try {
      const updated = await rt.session.api.saveProfile(
        { nickname: patch.nickname, bio: patch.bio, revision: this.data.revision },
        createIdempotencyKey(),
      )
      if (rt.getScopeEpoch() !== startEpoch) return
      await rt.session.reload()
      if (rt.getScopeEpoch() !== startEpoch) return
      const nextBio = typeof updated.bio === 'string' ? updated.bio : patch.bio
      this.setData({
        nickname: updated.nickname,
        bio: nextBio,
        revision: updated.revision,
        avatarLetter: updated.nickname.slice(0, 1).toUpperCase() || 'S',
      })
      wx.showToast({ title: successMessage, icon: 'success' })
    } catch (error) {
      if (rt.getScopeEpoch() !== startEpoch) return
      wx.showToast({ title: formatGuardErrorMessage(error, rt.rateLimit), icon: 'none' })
    } finally {
      this.setData({ saving: false })
    }
  },

  onOpenVerification() {
    wx.navigateTo({ url: '/packages/account/verification/index' })
  },
})
