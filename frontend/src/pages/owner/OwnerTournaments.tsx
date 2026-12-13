import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ownerTournamentsApi } from '../../api/ownerTournaments.ts'
import type { OwnerTournamentCounts, OwnerTournamentItem } from '../../api/ownerTournaments.ts'
import type { TournamentStatus } from '../../api/tournaments.ts'
import PageHeader from '../../components/layout/PageHeader.tsx'
import Alert from '../../components/ui/Alert.tsx'
import Button from '../../components/ui/Button.tsx'
import EmptyState from '../../components/ui/EmptyState.tsx'
import { SearchIcon, TrophyIcon } from '../../components/ui/icons.tsx'
import Modal from '../../components/ui/Modal.tsx'
import Skeleton from '../../components/ui/Skeleton.tsx'
import { useToast } from '../../context/toast-context.ts'
import TournamentStatusBadge, { TOURNAMENT_STATUS } from '../../components/ui/TournamentStatusBadge.tsx'
import { usePaginatedList } from '../../hooks/usePaginatedList.ts'
import { toFormMessage } from '../../utils/fieldErrors.ts'
import { formatDate, timeAgo } from '../../utils/format.ts'

const STATUSES = Object.keys(TOURNAMENT_STATUS) as TournamentStatus[]
const PAGE_SIZE = 20

function DeleteDialog({ target, onClose, onDeleted }: { target: OwnerTournamentItem; onClose: () => void; onDeleted: (id: string) => void }) {
  const [step, setStep] = useState<1 | 2>(1)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const matches = typed.trim() === target.name.trim()

  async function confirm() {
    setBusy(true)
    setError('')
    try {
      await ownerTournamentsApi.remove(target.id, typed)
      onDeleted(target.id)
    } catch (err) {
      setError(toFormMessage(err))
      setBusy(false)
    }
  }

  return (
    <Modal title="Permanently delete tournament" onClose={onClose} busy={busy}>
      {step === 1 ? (
        <>
          <p className="mt-2 text-sm text-muted">
            You are about to permanently delete <span className="font-semibold text-fg">{target.name}</span> and its associated data. This action cannot be undone.
          </p>
          <ul className="mt-4 space-y-1 rounded-lg border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger">
            <li>{target.stats.registrations} registrations, {target.stats.players} players and {target.stats.teams} teams</li>
            <li>Any auction, bids, stages, matches, standings and statistics</li>
          </ul>
          <p className="mt-3 text-xs text-subtle">User accounts, the original tournament request and users' notifications are kept.</p>
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button variant="danger" onClick={() => setStep(2)}>Continue</Button>
          </div>
        </>
      ) : (
        <>
          <label htmlFor="confirm-name" className="mt-3 block text-sm text-muted">
            Type <span className="font-semibold text-fg">{target.name}</span> to confirm.
          </label>
          <input
            id="confirm-name"
            autoFocus
            autoComplete="off"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            className="mt-2 w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm outline-none focus:border-danger focus:ring-4 focus:ring-danger/15"
          />
          {error && <Alert tone="error" className="mt-3">{error}</Alert>}
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button variant="danger" onClick={() => void confirm()} disabled={!matches} loading={busy}>Delete permanently</Button>
          </div>
        </>
      )}
    </Modal>
  )
}

function OwnerTournaments() {
  const { toast } = useToast()
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const raw = params.get('status') ?? ''
  const status = (STATUSES as string[]).includes(raw) ? raw : ''
  const [input, setInput] = useState(q)
  const [target, setTarget] = useState<OwnerTournamentItem | null>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (input.trim() === q) return
      setParams((prev) => {
        const next = new URLSearchParams(prev)
        if (input.trim()) next.set('q', input.trim())
        else next.delete('q')
        return next
      }, { replace: true })
    }, 350)
    return () => window.clearTimeout(timer)
  }, [input, q, setParams])

  const fetchPage = useCallback(
    async (page: number, signal: AbortSignal) => {
      const data = await ownerTournamentsApi.list({ search: q, status, page, limit: PAGE_SIZE }, signal)
      return { items: data.tournaments, hasMore: data.hasMore, meta: { counts: data.counts, total: data.total } }
    },
    [q, status],
  )
  const list = usePaginatedList<OwnerTournamentItem, { counts: OwnerTournamentCounts; total: number }>(fetchPage)
  const counts = list.meta?.counts

  function setStatus(value: string) {
    setParams((prev) => {
      const next = new URLSearchParams(prev)
      if (value) next.set('status', value)
      else next.delete('status')
      return next
    }, { replace: true })
  }

  return (
    <section>
      <PageHeader title="All tournaments" description="Every tournament on the platform. Permanently delete old tournaments to free up storage." />

      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <div className="relative md:w-80">
          <SearchIcon width={18} height={18} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-subtle" />
          <input
            type="search"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Search by name"
            aria-label="Search tournaments"
            maxLength={100}
            className="w-full rounded-lg border border-line-strong bg-surface py-2 pr-3 pl-9 text-sm outline-none focus:border-primary focus:ring-4 focus:ring-primary/15"
          />
        </div>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          aria-label="Filter by status"
          className="rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm md:w-64"
        >
          <option value="">All statuses{counts ? ` (${counts.total})` : ''}</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {TOURNAMENT_STATUS[s].label}{counts ? ` (${counts[s] ?? 0})` : ''}
            </option>
          ))}
        </select>
      </div>

      <div className="mt-5">
        {list.status === 'loading' && <Skeleton className="h-72 rounded-xl" />}
        {list.status === 'error' && (
          <div className="mx-auto max-w-md space-y-3 py-10 text-center">
            <Alert tone="error">{list.error}</Alert>
            <Button variant="secondary" onClick={() => void list.retry()}>Try again</Button>
          </div>
        )}
        {list.status === 'ready' && list.error && <Alert tone="error" className="mb-4">{list.error}</Alert>}
        {list.status === 'ready' && list.items.length === 0 && (
          <EmptyState icon={<TrophyIcon width={24} height={24} />} title={q || status ? 'No tournaments match these filters' : 'No tournaments yet'} />
        )}

        {list.status === 'ready' && list.items.length > 0 && (
          <>
            <p className="mb-3 text-sm text-subtle">{list.meta?.total ?? list.items.length} tournaments</p>
            {/* Desktop table */}
            <div className="hidden overflow-x-auto rounded-xl border border-line bg-surface shadow-card md:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-line bg-surface-2 text-xs text-subtle uppercase">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Tournament</th>
                    <th className="px-4 py-3 font-semibold">Organizer</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Created</th>
                    <th className="px-4 py-3 font-semibold">Updated</th>
                    <th className="px-4 py-3"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {list.items.map((t) => (
                    <tr key={t.id} className="hover:bg-surface-2/50">
                      <td className="max-w-xs px-4 py-3">
                        <p className="truncate font-medium">{t.name}</p>
                        <p className="text-xs text-subtle">{t.stats.registrations} regs · {t.stats.teams} teams · {t.visibility}</p>
                      </td>
                      <td className="px-4 py-3 text-muted">{t.organizer?.username ?? <span className="text-subtle">Deleted account</span>}</td>
                      <td className="px-4 py-3"><TournamentStatusBadge status={t.status} /></td>
                      <td className="px-4 py-3 whitespace-nowrap text-muted">{formatDate(t.createdAt)}</td>
                      <td className="px-4 py-3 whitespace-nowrap text-muted">{timeAgo(t.updatedAt)}</td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {t.visibility === 'public' && t.status !== 'draft' && (
                          <Link to={`/t/${t.slug}`} className="mr-2 text-sm font-medium text-primary hover:underline">View</Link>
                        )}
                        <Button variant="secondary" size="sm" className="text-danger" onClick={() => setTarget(t)}>Delete</Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Mobile cards */}
            <ul className="space-y-3 md:hidden">
              {list.items.map((t) => (
                <li key={t.id} className="rounded-xl border border-line bg-surface p-4 shadow-card">
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 font-medium break-words">{t.name}</p>
                    <TournamentStatusBadge status={t.status} />
                  </div>
                  <p className="mt-1 text-xs text-subtle">
                    By {t.organizer?.username ?? 'deleted account'} · Created {formatDate(t.createdAt)} · Updated {timeAgo(t.updatedAt)}
                  </p>
                  <div className="mt-3 flex justify-end">
                    <Button variant="secondary" size="sm" className="text-danger" onClick={() => setTarget(t)}>Delete</Button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}

        {list.status === 'ready' && list.hasMore && (
          <div className="mt-6 text-center">
            <Button variant="secondary" onClick={() => void list.loadMore()} loading={list.loadingMore}>Load more</Button>
          </div>
        )}
      </div>

      {target && (
        <DeleteDialog
          target={target}
          onClose={() => setTarget(null)}
          onDeleted={() => {
            toast(`"${target.name}" was permanently deleted`, 'success')
            setTarget(null)
            void list.reload()
          }}
        />
      )}
    </section>
  )
}

export default OwnerTournaments
