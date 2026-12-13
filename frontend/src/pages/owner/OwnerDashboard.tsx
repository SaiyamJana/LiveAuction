import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ownerTournamentsApi } from '../../api/ownerTournaments.ts'
import type { OwnerTournamentCounts } from '../../api/ownerTournaments.ts'
import { ownerRequestsApi } from '../../api/tournamentRequests.ts'
import PageHeader from '../../components/layout/PageHeader.tsx'
import Alert from '../../components/ui/Alert.tsx'
import { ArrowRightIcon, InboxIcon, TrophyIcon } from '../../components/ui/icons.tsx'
import { toFormMessage } from '../../utils/fieldErrors.ts'

function OwnerDashboard() {
  const [pending, setPending] = useState<number | null>(null)
  const [counts, setCounts] = useState<OwnerTournamentCounts | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    const fail = (err: unknown) => {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setError(toFormMessage(err))
    }
    ownerRequestsApi.list('pending', 1, 1, controller.signal).then((d) => setPending(d.pendingCount)).catch(fail)
    ownerTournamentsApi.list({ search: '', status: '', page: 1, limit: 1 }, controller.signal).then((d) => setCounts(d.counts)).catch(fail)
    return () => controller.abort()
  }, [])

  const active = counts ? (counts.registration_open ?? 0) + (counts.registration_closed ?? 0) + (counts.auction ?? 0) + (counts.tournament_in_progress ?? 0) : null
  const cards = [
    { to: '/owner/requests', icon: <InboxIcon width={20} height={20} />, label: 'Pending requests', value: pending, hint: 'Waiting for your decision' },
    { to: '/owner/tournaments', icon: <TrophyIcon width={20} height={20} />, label: 'All tournaments', value: counts?.total ?? null, hint: 'Across every status' },
    { to: '/owner/tournaments', icon: <TrophyIcon width={20} height={20} />, label: 'Active tournaments', value: active, hint: 'Registration to in progress' },
    { to: '/owner/tournaments?status=completed', icon: <TrophyIcon width={20} height={20} />, label: 'Completed', value: counts ? (counts.completed ?? 0) : null, hint: 'Candidates for clean-up' },
  ]

  return (
    <section>
      <PageHeader title="Platform overview" description="Review tournament requests and manage every tournament on the platform." />
      {error && <Alert tone="error" className="mb-4">{error}</Alert>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((c) => (
          <Link key={c.label} to={c.to} className="group rounded-xl border border-line bg-surface p-5 shadow-card hover:border-primary/40">
            <div className="flex items-center justify-between text-subtle">
              <span className="text-sm font-medium text-muted">{c.label}</span>
              {c.icon}
            </div>
            <p className="mt-2 text-3xl font-bold tabular-nums">{c.value ?? '–'}</p>
            <p className="mt-1 flex items-center justify-between text-xs text-subtle">
              {c.hint}
              <ArrowRightIcon width={14} height={14} className="text-primary transition-transform group-hover:translate-x-0.5" />
            </p>
          </Link>
        ))}
      </div>
    </section>
  )
}

export default OwnerDashboard
