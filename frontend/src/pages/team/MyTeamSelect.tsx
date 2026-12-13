import { useCallback } from 'react'
import { Link } from 'react-router-dom'
import { tournamentsApi } from '../../api/tournaments.ts'
import type { ParticipatingItem } from '../../api/tournaments.ts'
import PageHeader from '../../components/layout/PageHeader.tsx'
import Alert from '../../components/ui/Alert.tsx'
import Button from '../../components/ui/Button.tsx'
import EmptyState from '../../components/ui/EmptyState.tsx'
import { ArrowRightIcon, CrownIcon, UsersIcon } from '../../components/ui/icons.tsx'
import ParticipationBadge, { participationState } from '../../components/ui/ParticipationBadge.tsx'
import Skeleton from '../../components/ui/Skeleton.tsx'
import TournamentStatusBadge from '../../components/ui/TournamentStatusBadge.tsx'
import { usePaginatedList } from '../../hooks/usePaginatedList.ts'

type Row = ParticipatingItem & { id: string }

// Step 1 of My Team: pick the tournament. Only tournaments where the registration was accepted
// (or the user is a captain) have a team view; the rest are listed in My Tournaments.
function MyTeamSelect() {
  const fetchPage = useCallback(async (page: number, signal: AbortSignal) => {
    const data = await tournamentsApi.participating(page, 24, signal)
    return { items: data.items.map((i): Row => ({ ...i, id: i.registration.id })), hasMore: data.hasMore }
  }, [])
  const { items: all, status, error, hasMore, loadingMore, loadMore, retry } = usePaginatedList<Row>(fetchPage)
  const items = all.filter((i) => i.registration.status === 'accepted' || i.isCaptain)

  return (
    <section>
      <PageHeader title="My Team" description="Choose a tournament to see your team, squad and purse." />

      {status === 'loading' && (
        <div className="space-y-3" aria-busy="true">
          {[0, 1, 2].map((n) => <Skeleton key={n} className="h-20 rounded-xl" />)}
        </div>
      )}
      {status === 'error' && (
        <div className="mx-auto max-w-md space-y-3 py-10 text-center">
          <Alert tone="error">{error}</Alert>
          <Button variant="secondary" onClick={() => void retry()}>Try again</Button>
        </div>
      )}
      {status === 'ready' && items.length === 0 && !hasMore && (
        <EmptyState
          icon={<UsersIcon width={24} height={24} />}
          title="No team to show yet"
          description="Once an organizer accepts your registration, the tournament appears here. Pending registrations are listed in My Tournaments."
          action={<Link to="/me/tournaments" className="rounded-lg border border-line-strong px-4 py-2 text-sm font-medium hover:bg-surface-2">Go to My Tournaments</Link>}
        />
      )}

      {status === 'ready' && items.length > 0 && (
        <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface shadow-card">
          {items.map((i) => (
            <li key={i.id}>
              <Link to={`/my-team/${i.tournament.id}`} className="flex items-center gap-4 px-4 py-4 hover:bg-surface-2 sm:px-5">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{i.tournament.name}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                    <TournamentStatusBadge status={i.tournament.status} />
                    <ParticipationBadge state={participationState(i.registration.status, i.player?.status)} />
                    {i.isCaptain && (
                      <span className="inline-flex items-center gap-1 font-medium text-warning"><CrownIcon width={13} height={13} /> Captain</span>
                    )}
                    {i.team && <span className="truncate">{i.team.name} ({i.team.shortCode})</span>}
                  </div>
                </div>
                <ArrowRightIcon width={18} height={18} className="shrink-0 text-subtle" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {status === 'ready' && hasMore && (
        <div className="mt-6 text-center">
          <Button variant="secondary" onClick={() => void loadMore()} loading={loadingMore}>Load more</Button>
        </div>
      )}
    </section>
  )
}

export default MyTeamSelect
