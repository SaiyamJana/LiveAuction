import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ApiRequestError } from '../../api/client.ts'
import { teamsApi } from '../../api/teams.ts'
import type { MyTeamResponse } from '../../api/teams.ts'
import Alert from '../../components/ui/Alert.tsx'
import Button from '../../components/ui/Button.tsx'
import EmptyState from '../../components/ui/EmptyState.tsx'
import { ChevronRightIcon, CrownIcon, UsersIcon } from '../../components/ui/icons.tsx'
import ParticipationBadge, { participationState } from '../../components/ui/ParticipationBadge.tsx'
import Skeleton from '../../components/ui/Skeleton.tsx'
import TournamentStatusBadge from '../../components/ui/TournamentStatusBadge.tsx'
import { toFormMessage } from '../../utils/fieldErrors.ts'
import { formatDate } from '../../utils/format.ts'
import NotFound from '../NotFound.tsx'

type State = { kind: 'loading' } | { kind: 'ready'; data: MyTeamResponse } | { kind: 'error'; status: number; message: string }

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4 shadow-card">
      <p className="text-xs text-subtle">{label}</p>
      <p className="mt-1 text-xl font-bold tabular-nums">{value}</p>
      {hint && <p className="mt-1 text-xs text-subtle">{hint}</p>}
    </div>
  )
}

// One dashboard for players and captains. Role-aware sections: captains get a captain banner;
// players without a team get a clear explanation instead of an empty team.
function TeamDashboard() {
  const { tournamentId = '' } = useParams()
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setState({ kind: 'loading' })
    teamsApi
      .myTeam(tournamentId, controller.signal)
      .then((data) => setState({ kind: 'ready', data }))
      .catch((err: unknown) => {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return
        setState({ kind: 'error', status: err instanceof ApiRequestError ? err.status : 0, message: toFormMessage(err) })
      })
    return () => controller.abort()
  }, [tournamentId, attempt])

  const crumbs = (name?: string) => (
    <nav aria-label="Breadcrumb" className="mb-4 flex items-center gap-1.5 text-sm text-subtle">
      <Link to="/my-team" className="hover:text-fg">My Team</Link>
      {name && (
        <>
          <ChevronRightIcon width={14} height={14} />
          <span className="truncate font-medium text-fg">{name}</span>
        </>
      )}
    </nav>
  )

  if (state.kind === 'loading') {
    return (
      <section aria-busy="true">
        {crumbs()}
        <Skeleton className="h-8 w-72 max-w-full" />
        <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((n) => <Skeleton key={n} className="h-24 rounded-xl" />)}
        </div>
        <Skeleton className="mt-6 h-48 rounded-xl" />
      </section>
    )
  }

  if (state.kind === 'error') {
    if (state.status === 404) return <NotFound />
    if (state.status === 403) {
      return (
        <section>
          {crumbs()}
          <EmptyState icon={<UsersIcon width={24} height={24} />} title="You are not registered in this tournament" description="Only players and captains of this tournament can see a team here." action={<Link to="/my-team" className="text-sm font-semibold text-primary hover:underline">Choose another tournament</Link>} />
        </section>
      )
    }
    return (
      <div className="mx-auto max-w-md space-y-3 py-10 text-center">
        <Alert tone="error">{state.message}</Alert>
        <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
      </div>
    )
  }

  const { tournament, role, registration, player, team, squad, players } = state.data
  const pState = registration ? participationState(registration.status, player?.status) : null
  const pct = team && squad.max ? Math.min(100, Math.round((team.squadCount / squad.max) * 100)) : 0
  const belowMin = team && squad.min !== null && team.squadCount < squad.min

  return (
    <section>
      {crumbs(tournament.name)}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {team && <span className="rounded-md bg-primary-soft px-2 py-0.5 text-sm font-bold tracking-wider text-primary">{team.shortCode}</span>}
            <h1 className="text-2xl font-bold break-words sm:text-[28px]">{team ? team.name : tournament.name}</h1>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted">
            <Link to={`/t/${tournament.slug}`} className="hover:text-fg hover:underline">{tournament.name}</Link>
            <TournamentStatusBadge status={tournament.status} />
            {pState && <ParticipationBadge state={pState} />}
          </div>
        </div>
        {role === 'captain' && (
          <span className="inline-flex items-center gap-1.5 self-start rounded-full border border-warning/30 bg-warning-soft px-3 py-1 text-xs font-semibold text-warning">
            <CrownIcon width={14} height={14} /> You are the captain
          </span>
        )}
      </div>

      {player?.status === 'withdrawn' && (
        <Alert tone="info" className="mt-6">
          You were withdrawn from the player pool{player.withdrawnAt ? ` on ${formatDate(player.withdrawnAt)}` : ''}. You will not take part in the auction or be assigned to a team. Contact the organizer if you think this is a mistake.
        </Alert>
      )}

      {!team && player?.status !== 'withdrawn' && (
        <EmptyState
          className="mt-6"
          icon={<UsersIcon width={24} height={24} />}
          title="You have not been assigned to a team yet"
          description={
            registration?.status === 'accepted'
              ? player?.status === 'unsold'
                ? 'You went through the auction without a buyer. The organizer may still allocate you to a team.'
                : 'Your registration is accepted and you are in the player pool. Teams are formed during the auction; your team will appear here once you are bought.'
              : 'Your registration has not been accepted yet. Team allocation happens in the auction, after acceptance.'
          }
        />
      )}

      {team && (
        <>
          <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Captain" value={team.captain ? (team.captain.displayName ?? team.captain.username ?? '—') : 'Not assigned'} />
            <Stat label="Remaining purse" value={team.purse ? team.purse.current.toLocaleString() : '—'} hint={team.purseAssigned ? undefined : 'Set when the auction is configured'} />
            <Stat label="Initial purse" value={team.purse ? team.purse.initial.toLocaleString() : '—'} />
            <div className="rounded-xl border border-line bg-surface p-4 shadow-card">
              <p className="text-xs text-subtle">Squad</p>
              <p className="mt-1 text-xl font-bold tabular-nums">
                {team.squadCount}
                {squad.max !== null && <span className="text-sm font-medium text-subtle"> / {squad.max}</span>}
              </p>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-label="Squad size" aria-valuenow={team.squadCount} aria-valuemin={0} aria-valuemax={squad.max ?? undefined}>
                <div className={`h-full rounded-full ${belowMin ? 'bg-warning' : 'bg-success'}`} style={{ width: `${pct}%` }} />
              </div>
              <p className="mt-1 text-xs text-subtle">Min {squad.min ?? '–'} · Max {squad.max ?? '–'}</p>
            </div>
          </div>

          <div className="mt-6 overflow-hidden rounded-xl border border-line bg-surface shadow-card">
            <div className="flex items-center justify-between border-b border-line px-4 py-3 sm:px-5">
              <h2 className="text-sm font-semibold">Squad</h2>
              <span className="text-xs text-subtle">{players.length} {players.length === 1 ? 'player' : 'players'}</span>
            </div>
            {players.length === 0 ? (
              <p className="px-5 py-10 text-center text-sm text-muted">
                {role === 'captain' ? 'Players you buy in the auction will appear here.' : 'Players bought by this team will appear here.'}
              </p>
            ) : (
              <ul className="divide-y divide-line">
                {players.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm sm:px-5">
                    <span className="min-w-0 truncate font-medium">
                      {p.displayName}
                      {p.isYou && <span className="ml-2 rounded bg-primary-soft px-1.5 py-0.5 text-[11px] font-semibold text-primary">You</span>}
                    </span>
                    <span className="shrink-0 tabular-nums text-muted">{p.soldPrice !== null ? p.soldPrice.toLocaleString() : '—'}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  )
}

export default TeamDashboard
