import type { ReviewView } from '@stuhelper/sdk/academic'
import { feature } from '@stuhelper/sdk/capabilities'
import { ApiError } from '@stuhelper/sdk/errors'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { reviewByline, showClosedProfile } from '../../../services/closed-profile'
import { formatShortDateTime } from '../../../services/date-time'
import { openPersonalTarget, personalList } from '../../../services/personal-list'

function reviewRow(item: ReviewView) {
  return {
    ...item,
    ...reviewByline(item),
    time: formatShortDateTime(item.published_at),
  }
}

Page({
  ...personalList<ReturnType<typeof reviewRow>>({
    title: t => t.academic.reviewDetail,
    capability: feature.reviews,
    async read(rt, after, signal, id) {
      if (!id) throw new ApiError('invalid_input')
      const scope = rt.scope()
      const root = after ? null : await rt.fetchScoped(
        queryKeys.reviews.detail(scope, id),
        request => rt.academic.review(id, request),
        staleTimes.detail, signal,
      )
      const query = { kind: 'reply', root_id: id, sort: 'oldest', after: after || undefined }
      const page = await rt.fetchScoped(
        queryKeys.reviews.list(scope, query),
        request => rt.academic.reviews(query, request),
        staleTimes.feed, signal,
      )
      return { items: (root ? [root, ...page.items] : page.items).map(reviewRow), next: page.next }
    },
  }),
  showClosedProfile,
  onOpenTarget: openPersonalTarget,
})
