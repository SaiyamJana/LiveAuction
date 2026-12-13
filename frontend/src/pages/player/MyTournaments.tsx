import { useCallback } from 'react'
import { Link } from 'react-router-dom'
import { tournamentsApi } from '../../api/tournaments.ts'
import type { ParticipatingItem } from '../../api/tournaments.ts'
import PageHeader from '../../components/layout/PageHeader.tsx'
import Alert from '../../components/ui/Alert.tsx'
import Button from '../../components/ui/Button.tsx'
import EmptyState from '../../components/ui/EmptyState.tsx'
import { CalendarIcon, CrownIcon, TrophyIcon } from '../../components/ui/icons.tsx'
import ParticipationBadge, { participationState } from '../../components/ui/ParticipationBadge.tsx'
import Skeleton from '../../components/ui/Skeleton.tsx'
import TournamentStatusBadge from '../../components/ui/TournamentStatusBadge.tsx'
import { usePaginatedList } from '../../hooks/usePaginatedList.ts'
import { formatDate } from '../../utils/format.ts'

const PAGE_SIZE = 12
type Row = ParticipatingItem & { id: string }

function nextDate(item: ParticipatingItem): string | null {
  const tl = item.tournament.tournament_timeline
  const list: [string, string | null][] = [
    ['Registration closes', tl.registrationClose],
    ['Auction', tl.auctionStart],
    ['Tournament starts', tl.tournamentStart],
  ]
  const now = Date.now()
  const hit = list.find(([, v]) => v && new Date(v).getTime() >= now)
  return hit && hit[1] ? `${hit[0]} ${formatDate(hit[1])}` : null
}

// Tournaments the user REGISTERED for. Organized tournaments live under /dashboard/organizer.
function MyTournaments() {
  const fetchPage = useCallback(async (page: number, signal: AbortSignal) => {
    const data = await tournamentsApi.participating(page, PAGE_SIZE, signal)
    return { items: data.items.map((i): Row => ({ ...i, id: i.registration.id })), hasMore: data.hasMore }
  }, [])
  const { items, status, error, hasMore, loadingMore, loadMore, retry } = usePaginatedList<Row>(fetchPage)

  return (
    <section>
      <PageHeader
        title="My Tournaments"
        description="Tournaments you registered for as a player, with your registration status."
        actions={
          <Link to="/dashboard/organizer" className="inline-flex items-center rounded-lg border border-line-strong bg-surface px-3.5 py-2 text-sm font-medium hover:bg-surface-2">
            Organized tournaments
          </Link>
        }
      />

      {status === 'loading' && (
        <div className="grid gap-4 md:grid-cols-2" aria-busy="true">
          {[0, 1, 2, 3].map((n) => (
            <Skeleton key={n} className="h-40 rounded-xl" />
          ))}
        </div>
      )}

      {status === 'error' && (
        <div className="mx-auto max-w-md space-y-3 py-10 text-center">
          <Alert tone="error">{error}</Alert>
          <Button variant="secondary" onClick={() => void retry()}>Try again</Button>
        </div>
      )}

      {status === 'ready' && error && <Alert tone="error" className="mb-4">{error}</Alert>}

      {status === 'ready' && items.length === 0 && (
        <EmptyState
          icon={<TrophyIcon width={24} height={24} />}
          title="You have not registered for a tournament yet"
          description="Browse open tournaments and register as a player. Your registrations will appear here."
          action={<Link to="/?status=registration_open" className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-fg hover:bg-primary-hover">Find open tournaments</Link>}
        />
      )}

      {status === 'ready' && items.length > 0 && (
        <ul className="grid gap-4 md:grid-cols-2">
          {items.map((item) => {
            const state = participationState(item.registration.status, item.player?.status)
            const date = nextDate(item)
            const t = item.tournament
            return (
              <li key={item.id} className="flex flex-col rounded-xl border border-line bg-surface p-5 shadow-card">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold break-words">{t.name}</h2>
                    <p className="mt-0.5 truncate text-sm text-muted">Registered as {item.registration.displayName}</p>
                  </div>
                  <TournamentStatusBadge status={t.status} />
                </div>

                <dl className="mt-4 mb-4 grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <dt className="text-xs text-subtle">Your status</dt>
                    <dd className="mt-1"><ParticipationBadge state={state} /></dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs text-subtle">Team</dt>
                    <dd className="mt-1 flex items-center gap-1.5 truncate font-medium">
                      {item.isCaptain && <CrownIcon width={14} height={14} className="shrink-0 text-warning" aria-label="Captain" />}
                      {item.team ? `${item.team.name} (${item.team.shortCode})` : <span className="font-normal text-subtle">Not assigned</span>}
                    </dd>
                  </div>
                </dl>

                {state === 'withdrawn' && (
                  <p className="mt-3 rounded-lg bg-surface-2 px-3 py-2 text-xs text-muted">
                    The organizer withdrew you from the player pool{item.player?.withdrawnAt ? ` on ${formatDate(item.player.withdrawnAt)}` : ''}. Your accepted registration is kept for the record.
                  </p>
                )}

                <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-xs text-subtle">
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarIcon width={14} height={14} />
                    {date ?? `Submitted ${formatDate(item.registration.submittedAt)}`}
                  </span>
                  <div className="flex gap-2">
                    {item.registration.status === 'accepted' && state !== 'withdrawn' && (
                      <Link to={`/my-team/${t.id}`} className="rounded-md px-2.5 py-1.5 text-sm font-medium text-primary hover:bg-primary-soft">My team</Link>
                    )}
                    <Link
                      to={item.registration.status === 'rejected' ? `/t/${t.slug}/register` : `/t/${t.slug}`}
                      className="rounded-md border border-line-strong px-2.5 py-1.5 text-sm font-medium text-fg hover:bg-surface-2"
                    >
                      {item.registration.status === 'rejected' ? 'Fix registration' : 'Open'}
                    </Link>
                  </div>
                </div>
              </li>
            )
          })}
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

export default MyTournaments
