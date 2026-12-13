import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { teamsApi } from '../../api/teams.ts'
import type { CaptainCandidate, TeamDto, TeamListResponse } from '../../api/teams.ts'
import FormField from '../../components/FormField.tsx'
import Alert from '../../components/ui/Alert.tsx'
import Button from '../../components/ui/Button.tsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.tsx'
import { CrownIcon, LockIcon, PlusIcon, SearchIcon, StarIcon, UsersIcon } from '../../components/ui/icons.tsx'
import Modal from '../../components/ui/Modal.tsx'
import SearchInput from '../../components/ui/SearchInput.tsx'
import Skeleton from '../../components/ui/Skeleton.tsx'
import { useToast } from '../../context/toast-context.ts'
import { toFieldErrors, toFormMessage } from '../../utils/fieldErrors.ts'
import type { FieldErrors } from '../../utils/fieldErrors.ts'
import { useTournament } from './tournamentContext.ts'

type LoadState = { kind: 'loading' } | { kind: 'ready'; data: TeamListResponse } | { kind: 'error'; message: string }

const money = (n: number) => n.toLocaleString()

function Teams() {
  const { tournament: t } = useTournament()
  const { toast } = useToast()
  const [state, setState] = useState<LoadState>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)

  const [editing, setEditing] = useState<TeamDto | 'new' | null>(null)
  const [deleting, setDeleting] = useState<TeamDto | null>(null)
  const [captainFor, setCaptainFor] = useState<TeamDto | null>(null)
  const [removingCaptain, setRemovingCaptain] = useState<TeamDto | null>(null)
  const [busy, setBusy] = useState(false)
  const [dialogError, setDialogError] = useState('')

  const reload = useCallback(async () => {
    try {
      const data = await teamsApi.list(t.id)
      setState({ kind: 'ready', data })
    } catch (err) {
      setState((prev) => (prev.kind === 'ready' ? prev : { kind: 'error', message: toFormMessage(err) }))
      throw err
    }
  }, [t.id])

  useEffect(() => {
    const controller = new AbortController()
    setState({ kind: 'loading' })
    teamsApi
      .list(t.id, controller.signal)
      .then((data) => setState({ kind: 'ready', data }))
      .catch((err: unknown) => {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return
        setState({ kind: 'error', message: toFormMessage(err) })
      })
    return () => controller.abort()
  }, [t.id, attempt])

  const base = `/dashboard/organizer/tournaments/${t.id}`

  if (state.kind === 'loading') {
    return (
      <section aria-busy="true" aria-label="Loading teams">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="mt-2 h-4 w-72" />
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-44 rounded-2xl" />
          ))}
        </div>
      </section>
    )
  }

  if (state.kind === 'error') {
    return (
      <div className="mx-auto max-w-md space-y-3 py-10 text-center">
        <Alert tone="error">{state.message}</Alert>
        <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </Button>
      </div>
    )
  }

  const { teams, totalTeams, squad, purse, locks } = state.data
  const atLimit = totalTeams !== null && teams.length >= totalTeams
  const canAdd = !locks.teams && totalTeams !== null && !atLimit

  async function doDelete() {
    if (!deleting || busy) return
    setBusy(true)
    setDialogError('')
    try {
      await teamsApi.remove(t.id, deleting.id)
      toast(`${deleting.name} was deleted`, 'success')
      setDeleting(null)
      await reload().catch(() => undefined)
    } catch (err) {
      setDialogError(toFormMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function doRemoveCaptain() {
    if (!removingCaptain || busy) return
    setBusy(true)
    setDialogError('')
    try {
      await teamsApi.setCaptain(t.id, removingCaptain.id, null)
      toast(`Captain removed from ${removingCaptain.name}`, 'success')
      setRemovingCaptain(null)
      await reload().catch(() => undefined)
    } catch (err) {
      setDialogError(toFormMessage(err))
      await reload().catch(() => undefined)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold">Teams</h2>
          <p className="mt-1 text-sm text-muted">Create the teams that will bid in the auction and give each one a captain.</p>
        </div>
        <div className="flex items-center gap-3">
          <span className="rounded-full bg-surface-2 px-3 py-1 text-sm font-semibold tabular-nums" aria-live="polite">
            {teams.length} of {totalTeams ?? '–'} teams
          </span>
          <Button
            onClick={() => {
              setDialogError('')
              setEditing('new')
            }}
            disabled={!canAdd}
            title={locks.teams ? 'Teams are locked' : totalTeams === null ? 'Set total teams in Settings first' : atLimit ? 'Team limit reached' : undefined}
          >
            <PlusIcon width={16} height={16} /> Add team
          </Button>
        </div>
      </div>

      <div className="mt-5 space-y-3">
        {totalTeams === null && (
          <Alert tone="warning">
            Set the total number of teams in <Link to={`${base}/settings`} className="font-semibold underline">Settings → Teams</Link> before adding teams.
          </Alert>
        )}
        {locks.teams && (
          <Alert tone="info">
            <span className="inline-flex items-center gap-1.5">
              <LockIcon width={14} height={14} /> Teams and captains are locked because the auction has started or the tournament has ended.
            </span>
          </Alert>
        )}
        {!purse.assigned && teams.length > 0 && (
          <Alert tone="info">Purses are assigned when you configure the auction. Until then each team shows “Not set”.</Alert>
        )}
      </div>

      {teams.length === 0 ? (
        <div className="mt-6 animate-fade-up rounded-2xl border border-line bg-surface p-12 text-center shadow-card">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-2 text-subtle">
            <UsersIcon width={24} height={24} />
          </span>
          <p className="mt-4 font-semibold">No teams yet</p>
          <p className="mt-1 text-sm text-muted">
            {totalTeams === null ? 'Configure the team count first.' : `Add up to ${totalTeams} teams.`}
          </p>
        </div>
      ) : (
        <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {teams.map((team, index) => (
            <li
              key={team.id}
              style={{ animationDelay: `${Math.min(index, 8) * 30}ms` }}
              className="flex animate-fade-up flex-col rounded-2xl border border-line bg-surface p-5 shadow-card"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <span className="inline-block rounded-md bg-primary-soft px-2 py-0.5 text-xs font-bold tracking-wider text-primary">{team.shortCode}</span>
                  <h3 className="mt-2 truncate text-lg font-bold" title={team.name}>{team.name}</h3>
                </div>
                <span className="text-xs text-subtle tabular-nums" title="Players bought">
                  Squad {team.squadCount}
                  {squad.max !== null && ` / ${squad.max}`}
                </span>
              </div>

              <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt className="text-xs text-subtle">Purse</dt>
                  <dd className="font-semibold tabular-nums">{team.purse ? money(team.purse.current) : <span className="font-normal text-subtle">Not set</span>}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs text-subtle">Captain</dt>
                  <dd className="truncate font-semibold">
                    {team.captain ? (
                      <span className="inline-flex items-center gap-1" title={team.captain.username ?? undefined}>
                        <CrownIcon width={14} height={14} className="shrink-0 text-warning" />
                        {team.captain.displayName ?? team.captain.username ?? 'Unknown user'}
                      </span>
                    ) : (
                      <span className="font-normal text-subtle">None</span>
                    )}
                  </dd>
                </div>
              </dl>

              <div className="mt-5 flex flex-wrap gap-2 border-t border-line pt-4">
                <Button
                  size="sm"
                  disabled={locks.captains}
                  onClick={() => {
                    setDialogError('')
                    setCaptainFor(team)
                  }}
                >
                  <CrownIcon width={14} height={14} /> {team.captain ? 'Change captain' : 'Assign captain'}
                </Button>
                {team.captain && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={locks.captains}
                    onClick={() => {
                      setDialogError('')
                      setRemovingCaptain(team)
                    }}
                  >
                    Remove captain
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={locks.teams}
                  onClick={() => {
                    setDialogError('')
                    setEditing(team)
                  }}
                >
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-danger hover:bg-danger-soft"
                  disabled={locks.teams || team.squadCount > 0}
                  title={team.squadCount > 0 ? 'Teams with players cannot be deleted' : undefined}
                  onClick={() => {
                    setDialogError('')
                    setDeleting(team)
                  }}
                >
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <TeamFormModal
          tournamentId={t.id}
          team={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async (message) => {
            setEditing(null)
            toast(message, 'success')
            await reload().catch(() => undefined)
          }}
        />
      )}

      {captainFor && (
        <CaptainPickerModal
          tournamentId={t.id}
          team={captainFor}
          onClose={() => setCaptainFor(null)}
          onSaved={async (message) => {
            setCaptainFor(null)
            toast(message, 'success')
            await reload().catch(() => undefined)
          }}
        />
      )}

      {deleting && (
        <ConfirmDialog
          title={`Delete ${deleting.name}?`}
          description="This cannot be undone. Teams that have players or are used in a stage cannot be deleted."
          confirmLabel="Delete team"
          tone="danger"
          busy={busy}
          error={dialogError}
          onConfirm={() => void doDelete()}
          onCancel={() => setDeleting(null)}
        />
      )}

      {removingCaptain && (
        <ConfirmDialog
          title="Remove captain?"
          description={
            <>
              {removingCaptain.captain?.displayName ?? 'The captain'} will no longer captain <strong>{removingCaptain.name}</strong> and will be notified.
            </>
          }
          confirmLabel="Remove captain"
          tone="danger"
          busy={busy}
          error={dialogError}
          onConfirm={() => void doRemoveCaptain()}
          onCancel={() => setRemovingCaptain(null)}
        />
      )}
    </section>
  )
}

// ---------------------------------------------------------------------------------------------

function TeamFormModal({
  tournamentId,
  team,
  onClose,
  onSaved,
}: {
  tournamentId: string
  team: TeamDto | null
  onClose: () => void
  onSaved: (message: string) => Promise<void>
}) {
  const [name, setName] = useState(team?.name ?? '')
  const [shortCode, setShortCode] = useState(team?.shortCode ?? '')
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)

  function validateLocal(): FieldErrors {
    const e: FieldErrors = {}
    const n = name.trim()
    if (n.length < 2 || n.length > 60) e.name = 'Team name must be 2-60 characters'
    if (!/^[A-Za-z0-9]{2,6}$/.test(shortCode.trim())) e.shortCode = 'Short code must be 2-6 letters or digits'
    return e
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    const local = validateLocal()
    setErrors(local)
    setFormError('')
    if (Object.keys(local).length > 0) return

    const body = { name: name.trim(), shortCode: shortCode.trim().toUpperCase() }
    setSaving(true)
    try {
      if (team) {
        const changes: { name?: string; shortCode?: string } = {}
        if (body.name !== team.name) changes.name = body.name
        if (body.shortCode !== team.shortCode) changes.shortCode = body.shortCode
        if (Object.keys(changes).length === 0) {
          onClose()
          return
        }
        await teamsApi.update(tournamentId, team.id, changes)
        await onSaved(`${body.name} was updated`)
      } else {
        await teamsApi.create(tournamentId, body)
        await onSaved(`${body.name} was created`)
      }
    } catch (err) {
      setErrors(toFieldErrors(err))
      setFormError(toFormMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal title={team ? `Edit ${team.name}` : 'Add team'} onClose={onClose} busy={saving}>
      <form className="mt-4 space-y-4" onSubmit={(e) => void submit(e)} noValidate>
        <FormField label="Team name" name="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} error={errors.name} autoFocus />
        <FormField
          label="Short code"
          name="shortCode"
          value={shortCode}
          onChange={(e) => setShortCode(e.target.value.toUpperCase())}
          maxLength={6}
          hint="2-6 letters or digits, for example CSK"
          error={errors.shortCode}
        />
        {formError && <Alert tone="error">{formError}</Alert>}
        <div className="flex justify-end gap-3 pt-2">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            {team ? 'Save changes' : 'Create team'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

// ---------------------------------------------------------------------------------------------

function CaptainPickerModal({
  tournamentId,
  team,
  onClose,
  onSaved,
}: {
  tournamentId: string
  team: TeamDto
  onClose: () => void
  onSaved: (message: string) => Promise<void>
}) {
  const [candidates, setCandidates] = useState<CaptainCandidate[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    teamsApi
      .captainCandidates(tournamentId, controller.signal)
      .then((data) => setCandidates(data.candidates))
      .catch((err: unknown) => {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return
        setLoadError(toFormMessage(err))
      })
    return () => controller.abort()
  }, [tournamentId])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!candidates) return []
    return q ? candidates.filter((c) => c.displayName.toLowerCase().includes(q) || (c.username ?? '').toLowerCase().includes(q)) : candidates
  }, [candidates, search])

  async function assign() {
    if (!selected || saving) return
    setSaving(true)
    setError('')
    try {
      const { team: updated } = await teamsApi.setCaptain(tournamentId, team.id, selected)
      await onSaved(`${updated.captain?.displayName ?? 'Captain'} is now captain of ${updated.name}`)
    } catch (err) {
      setError(toFormMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal title={`Captain for ${team.name}`} onClose={onClose} busy={saving}>
      <p className="mt-1 text-sm text-muted">Only players with an accepted registration can be captain. Players who asked to captain are marked with a star.</p>

      {loadError && <Alert tone="error" className="mt-4">{loadError}</Alert>}

      {!candidates && !loadError && (
        <div className="mt-4 space-y-2" aria-busy="true">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full rounded-lg" />
          ))}
        </div>
      )}

      {candidates && candidates.length === 0 && (
        <div className="mt-4 rounded-lg border border-line p-6 text-center text-sm text-muted">No accepted players yet. Accept registrations first.</div>
      )}

      {candidates && candidates.length > 0 && (
        <>
          <div className="mt-4">
            <SearchInput value={search} onChange={setSearch} placeholder="Search players…" label="Search eligible captains" />
          </div>
          {filtered.length === 0 ? (
            <p className="mt-4 flex items-center justify-center gap-2 py-4 text-sm text-muted">
              <SearchIcon width={16} height={16} /> No players match.
            </p>
          ) : (
            <ul className="mt-3 max-h-72 space-y-1.5 overflow-y-auto pr-1" role="radiogroup" aria-label="Eligible captains">
              {filtered.map((c) => {
                const isCurrent = team.captain?.userId === c.userId
                const elsewhere = c.captainOf && c.captainOf.teamId !== team.id ? c.captainOf : null
                const disabled = isCurrent || !!elsewhere
                const active = selected === c.userId
                return (
                  <li key={c.userId}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={disabled}
                      onClick={() => setSelected(c.userId)}
                      className={`flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                        active ? 'border-primary bg-primary-soft' : c.wantsCaptain ? 'border-warning/50 bg-warning-soft/40 hover:bg-warning-soft' : 'border-line hover:bg-surface-2'
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 font-semibold">
                          {c.wantsCaptain && <StarIcon width={14} height={14} className="shrink-0 text-warning" aria-label="Wants to be captain" />}
                          <span className="truncate">{c.displayName}</span>
                        </span>
                        {c.username && <span className="block truncate text-xs text-subtle">@{c.username}</span>}
                      </span>
                      <span className="shrink-0 text-xs text-subtle">
                        {isCurrent ? 'Current captain' : elsewhere ? `Captain of ${elsewhere.shortCode}` : c.wantsCaptain ? 'Wants captain' : ''}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}

      {error && <Alert tone="error" className="mt-4">{error}</Alert>}

      <div className="mt-6 flex justify-end gap-3">
        <Button variant="secondary" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button onClick={() => void assign()} loading={saving} disabled={!selected}>
          Assign captain
        </Button>
      </div>
    </Modal>
  )
}

export default Teams
