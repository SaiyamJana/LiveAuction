import { useCallback, useEffect, useMemo, useState } from 'react'
import { auctionApi } from '../../../api/auction.ts'
import type { AuctionOverview, AuditEntry, Move, Rosters } from '../../../api/auction.ts'
import Alert from '../../../components/ui/Alert.tsx'
import Button from '../../../components/ui/Button.tsx'
import ConfirmDialog from '../../../components/ui/ConfirmDialog.tsx'
import FilterTabs from '../../../components/ui/FilterTabs.tsx'
import { useToast } from '../../../context/toast-context.ts'
import { toFieldErrors, toFormMessage } from '../../../utils/fieldErrors.ts'
import { formatDateTime } from '../../../utils/format.ts'

const INPUT = 'rounded-lg border border-line-strong bg-surface px-2 py-1 text-sm'
const money = (n: number) => n.toLocaleString()

interface Props { tournamentId: string; data: AuctionOverview; onChanged: () => void }
type Tab = 'rosters' | 'history'

// Organizer console: roster corrections and the administrative history of a running or finished auction.
function AuctionAdminPanel({ tournamentId, data, onChanged }: Props) {
  const [tab, setTab] = useState<Tab>('rosters')
  const started = data.auction && ['live', 'paused', 'completed'].includes(data.auction.status)
  return (
    <div className="space-y-4 rounded-xl border border-line bg-surface p-4 shadow-card sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold">Organizer console</h3>
          <p className="text-sm text-muted">Correct allocations and review every administrative change.</p>
        </div>
        <FilterTabs label="Console section" value={tab} onChange={setTab} tabs={[{ value: 'rosters', label: 'Rosters & transfers' }, { value: 'history', label: 'History' }]} />
      </div>
      {tab === 'rosters' ? (started ? <Rosters tournamentId={tournamentId} onChanged={onChanged} /> : <Alert>Rosters can be corrected once the auction has started.</Alert>) : <History tournamentId={tournamentId} />}
    </div>
  )
}

function Rosters({ tournamentId, onChanged }: { tournamentId: string; onChanged: () => void }) {
  const { toast } = useToast()
  const [r, setR] = useState<Rosters | null>(null)
  const [choice, setChoice] = useState<Record<string, string>>({})
  const [price, setPrice] = useState<Record<string, string>>({})
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [details, setDetails] = useState<string[]>([])
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try { setR(await auctionApi.rosters(tournamentId)); setError('') } catch (e) { setError(toFormMessage(e)) }
  }, [tournamentId])
  useEffect(() => { void load() }, [load])

  // Build the batch from the row selections.
  const { moves, problems } = useMemo(() => {
    const list: Move[] = []
    const bad: string[] = []
    if (!r) return { moves: list, problems: bad }
    const sold = new Map(r.teams.flatMap((t) => t.players.map((p) => [p.id, p] as const)))
    for (const [playerId, c] of Object.entries(choice)) {
      if (!c) continue
      const [kind, arg] = c.split(':')
      const raw = price[playerId]
      const value = raw === undefined || raw === '' ? undefined : Number(raw)
      if (kind === 'transfer') list.push({ action: 'transfer', playerId, toTeamId: arg })
      else if (kind === 'release') list.push({ action: 'release', playerId, to: arg as 'unsold' | 'pending' })
      else if (kind === 'assign') {
        const p = value ?? r.basePrice
        if (!Number.isInteger(p) || p < 0) bad.push('Enter a whole price for every assignment')
        else list.push({ action: 'assign', playerId, toTeamId: arg, price: p })
      } else if (kind === 'price') {
        if (value === undefined || !Number.isInteger(value) || value < 0) bad.push('Enter a whole price for every price change')
        else if (value !== sold.get(playerId)?.price) list.push({ action: 'setPrice', playerId, price: value })
      }
    }
    return { moves: list, problems: [...new Set(bad)] }
  }, [r, choice, price])

  // Same arithmetic as the server, to show the result before anything is saved.
  const projection = useMemo(() => {
    const out = new Map<string, { purse: number; squad: number }>()
    if (!r) return out
    const sold = new Map(r.teams.flatMap((t) => t.players.map((p) => [p.id, { ...p, teamId: t.id }] as const)))
    const bump = (id: string, purse: number, squad: number) => {
      const cur = out.get(id) ?? { purse: r.teams.find((t) => t.id === id)?.purse ?? 0, squad: r.teams.find((t) => t.id === id)?.squadCount ?? 0 }
      out.set(id, { purse: cur.purse + purse, squad: cur.squad + squad })
    }
    for (const m of moves) {
      const p = sold.get(m.playerId)
      if (m.action === 'transfer' && p) { bump(p.teamId, p.price, -1); bump(m.toTeamId, -p.price, 1) }
      else if (m.action === 'release' && p) bump(p.teamId, p.price, -1)
      else if (m.action === 'assign') bump(m.toTeamId, -m.price, 1)
      else if (m.action === 'setPrice' && p) bump(p.teamId, p.price - m.price, 0)
    }
    return out
  }, [r, moves])

  if (!r) return error ? <Alert tone="error">{error}</Alert> : <p className="text-sm text-muted">Loading rosters…</p>

  const violations = [...projection].flatMap(([id, v]) => {
    const t = r.teams.find((x) => x.id === id)!
    return [v.purse < 0 ? `${t.name} would be short of purse by ${money(-v.purse)}` : '', v.squad > r.maxPlayers ? `${t.name} would exceed the squad limit (${v.squad}/${r.maxPlayers})` : ''].filter(Boolean)
  })
  const locked = r.status === 'cancelled'
  const ready = moves.length > 0 && problems.length === 0 && violations.length === 0 && !locked

  async function apply() {
    setBusy(true); setError(''); setDetails([])
    try {
      const res = await auctionApi.applyMoves(tournamentId, { moves, note: note.trim() || undefined, expectedVersion: r!.version })
      toast(res.message, 'success')
      setChoice({}); setPrice({}); setNote(''); setConfirm(false)
      await load(); onChanged()
    } catch (e) {
      setError(toFormMessage(e)); setDetails(Object.values(toFieldErrors(e)))
      setConfirm(false)
      await load()
    } finally { setBusy(false) }
  }

  const select = (playerId: string, current: string | null, kind: 'sold' | 'free') => (
    <select aria-label="Change" className={INPUT} value={choice[playerId] ?? ''} onChange={(e) => setChoice({ ...choice, [playerId]: e.target.value })}>
      <option value="">Keep</option>
      {r.teams.filter((t) => t.id !== current).map((t) => <option key={t.id} value={`${kind === 'sold' ? 'transfer' : 'assign'}:${t.id}`}>{kind === 'sold' ? 'Move to' : 'Assign to'} {t.name}</option>)}
      {kind === 'sold' && <><option value="release:unsold">Remove → unsold</option><option value="release:pending">Remove → back in queue</option><option value="price">Change sale price…</option></>}
    </select>
  )
  const priceBox = (playerId: string, placeholder: string) => {
    const c = choice[playerId] ?? ''
    if (!c.startsWith('assign') && c !== 'price') return null
    return <input aria-label="Price" type="number" min={0} className={`${INPUT} w-24`} placeholder={placeholder} value={price[playerId] ?? ''} onChange={(e) => setPrice({ ...price, [playerId]: e.target.value })} />
  }

  return (
    <div className="space-y-4">
      {error && <Alert tone="error">{error}{details.length > 0 && <ul className="mt-1 list-disc pl-5">{details.map((d) => <li key={d}>{d}</li>)}</ul>}</Alert>}
      {r.currentPlayerId && <Alert>A player is on the block. That lot cannot be changed until it is closed.</Alert>}
      <div className="grid gap-3 lg:grid-cols-2">
        {r.teams.map((t) => {
          const p = projection.get(t.id)
          return (
            <section key={t.id} className="rounded-xl border border-line p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h4 className="font-semibold">{t.name} <span className="text-xs text-muted">{t.shortCode}</span></h4>
                <p className="text-sm tabular-nums">
                  Purse {money(t.purse)}{p && <span className={p.purse < 0 ? 'text-danger' : 'text-primary'}> → {money(p.purse)}</span>}
                  {' · '}Squad {t.squadCount}/{r.maxPlayers}{p && <span className={p.squad > r.maxPlayers ? 'text-danger' : 'text-primary'}> → {p.squad}</span>}
                </p>
              </div>
              {t.players.length === 0 ? <p className="mt-2 text-sm text-subtle">No players bought.</p> : (
                <ul className="mt-2 divide-y divide-line">
                  {t.players.map((pl) => (
                    <li key={pl.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm">
                      <span>{pl.name} <span className="text-xs text-muted tabular-nums">· {money(pl.price)}</span></span>
                      <span className="flex items-center gap-2">{priceBox(pl.id, String(pl.price))}{select(pl.id, t.id, 'sold')}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )
        })}
      </div>

      {([['Unsold', r.unsold], ['Waiting in the queue', r.pending]] as const).map(([label, rows]) => (
        <details key={label} className="rounded-xl border border-line p-3">
          <summary className="cursor-pointer text-sm font-semibold">{label} ({rows.length})</summary>
          <ul className="mt-2 divide-y divide-line">
            {rows.map((pl) => (
              <li key={pl.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm">
                <span>{pl.name}{pl.lot !== null && <span className="text-xs text-muted"> · lot {pl.lot}</span>}</span>
                <span className="flex items-center gap-2">{priceBox(pl.id, String(r.basePrice))}{select(pl.id, null, 'free')}</span>
              </li>
            ))}
          </ul>
        </details>
      ))}

      {(problems.length > 0 || violations.length > 0) && <Alert tone="warning"><ul className="list-disc pl-5">{[...problems, ...violations].map((v) => <li key={v}>{v}</li>)}</ul></Alert>}
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-0 flex-1 text-sm font-medium">Note (optional, kept in the history)
          <input className={`${INPUT} mt-1 w-full`} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <Button disabled={!ready} onClick={() => setConfirm(true)}>Apply {moves.length || ''} change{moves.length === 1 ? '' : 's'}</Button>
        <Button variant="secondary" disabled={Object.keys(choice).length === 0 || busy} onClick={() => { setChoice({}); setPrice({}) }}>Clear</Button>
      </div>
      {confirm && (
        <ConfirmDialog title="Apply these changes?" confirmLabel="Apply" busy={busy} error={error}
          description={<>All {moves.length} change(s) are applied together or not at all. Sale prices are kept on transfers; the old team is refunded and the new team is charged. Original bidding history is never altered.</>}
          onConfirm={() => void apply()} onCancel={() => setConfirm(false)} />
      )}
    </div>
  )
}

function History({ tournamentId }: { tournamentId: string }) {
  const [rows, setRows] = useState<AuditEntry[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState<string | null>(null)

  const load = useCallback(async (before?: string) => {
    setLoading(true)
    try {
      const page = await auctionApi.history(tournamentId, before)
      setRows((prev) => (before ? [...prev, ...page.entries] : page.entries))
      setCursor(page.nextCursor); setError('')
    } catch (e) { setError(toFormMessage(e)) } finally { setLoading(false) }
  }, [tournamentId])
  useEffect(() => { void load() }, [load])

  return (
    <div className="space-y-2">
      {error && <Alert tone="error">{error}</Alert>}
      {!loading && rows.length === 0 && !error && <p className="text-sm text-subtle">No administrative changes yet.</p>}
      <ul className="divide-y divide-line">
        {rows.map((e) => (
          <li key={e.id} className="py-2 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span><span className="mr-2 rounded-full bg-primary-soft px-2 py-0.5 text-xs font-semibold text-primary">{e.op.replace(/_/g, ' ')}</span>{e.summary}</span>
              <span className="text-xs text-muted">{e.actor} · {formatDateTime(e.createdAt)}</span>
            </div>
            <button className="mt-1 text-xs text-primary" onClick={() => setOpen(open === e.id ? null : e.id)}>{open === e.id ? 'Hide' : 'Show'} previous and new values</button>
            {open === e.id && <pre className="mt-1 max-h-64 overflow-auto rounded-lg bg-surface-2 p-2 text-xs">{JSON.stringify(e.details, null, 2)}</pre>}
          </li>
        ))}
      </ul>
      {cursor && <Button variant="secondary" size="sm" loading={loading} onClick={() => void load(cursor)}>Load older</Button>}
    </div>
  )
}

export default AuctionAdminPanel
