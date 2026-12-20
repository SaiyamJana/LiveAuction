import { memo, useCallback, useEffect, useRef, useState } from 'react'
import type { MutableRefObject } from 'react'
import { Link, useParams } from 'react-router-dom'
import { auctionApi } from '../../api/auction.ts'
import { socket } from '../../socket/socket.ts'

interface Team { id: string; name: string; code: string; captain: string | null; purse: number; squad: number }
interface Bid { id: string; team: string; amount: number }
interface Sold { id: string; name: string; teamId: string; price: number }
interface Player { id: string; name: string; lot: number | null; accountType: string | null; verified: boolean }
interface State {
  v: number; status: string; serverNow: number; endsAt: number | null; pausedMs: number | null; basePrice: number; maxPlayers: number; remaining: number
  player: Player | null; amount: number; nextBid: number; teamId: string | null; teams: Team[]
  bids: Bid[]; sold: Sold[]; unsold: { id: string; name: string }[]
}
interface Me { organizer: boolean; teamId: string | null }
type Ack = { ok: boolean; message?: string; code?: string; v?: number; state?: State; me?: Me }

// Incremental events. Each carries the auction version it produced (v).
type Ev =
  | { name: 'bid:accepted'; p: { v: number; amount: number; nextBid: number; teamId: string; endsAt: number; serverNow: number; bid: Bid } }
  | { name: 'lot:started'; p: { v: number; player: Player; amount: number; nextBid: number; endsAt: number; serverNow: number; remaining: number } }
  | { name: 'lot:closed'; p: { v: number; result: 'sold' | 'unsold'; playerId: string; name: string; sold?: Sold; team?: { id: string; purse: number; squad: number }; remaining: number; serverNow: number } }
  | { name: 'auction:status'; p: { v: number; status: string; endsAt: number | null; pausedMs: number | null; serverNow: number } }

function apply(s: State, e: Ev): State {
  switch (e.name) {
    case 'bid:accepted': {
      const p = e.p
      return { ...s, v: p.v, amount: p.amount, nextBid: p.nextBid, teamId: p.teamId, endsAt: p.endsAt, bids: [p.bid, ...s.bids].slice(0, 15) }
    }
    case 'lot:started': {
      const p = e.p
      return { ...s, v: p.v, player: p.player, amount: p.amount, nextBid: p.nextBid, teamId: null, endsAt: p.endsAt, pausedMs: null, bids: [], remaining: p.remaining }
    }
    case 'lot:closed': {
      const p = e.p
      const t = p.team
      return {
        ...s, v: p.v, player: null, amount: 0, nextBid: 0, teamId: null, endsAt: null, pausedMs: null, bids: [], remaining: p.remaining,
        teams: t ? s.teams.map((x) => (x.id === t.id ? { ...x, purse: t.purse, squad: t.squad } : x)) : s.teams,
        sold: p.sold ? [p.sold, ...s.sold].slice(0, 30) : s.sold,
        unsold: p.result === 'unsold' ? [{ id: p.playerId, name: p.name }, ...s.unsold] : s.unsold,
      }
    }
    case 'auction:status':
      return { ...s, v: e.p.v, status: e.p.status, endsAt: e.p.endsAt, pausedMs: e.p.pausedMs }
  }
}

const uid = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`)

// Remaining milliseconds. Only the component that calls this re-renders while the clock runs.
function useRemaining(s: Pick<State, 'status' | 'endsAt' | 'pausedMs'>, skew: MutableRefObject<number>) {
  const [, tick] = useState(0)
  const running = s.status === 'live' && s.endsAt !== null
  useEffect(() => {
    if (!running) return
    const id = setInterval(() => tick((n) => n + 1), 200)
    return () => clearInterval(id)
  }, [running])
  if (s.status === 'paused') return s.pausedMs ?? 0
  // Server time = local time + skew.
  return s.endsAt !== null ? Math.max(0, s.endsAt - (Date.now() + skew.current)) : 0
}

const Countdown = memo(function Countdown({ s, skew }: { s: State; skew: MutableRefObject<number> }) {
  const ms = useRemaining(s, skew)
  return (
    <p className={`mt-3 text-3xl font-bold tabular-nums ${ms <= 5000 && s.status === 'live' ? 'text-red-600' : ''}`}>
      {Math.ceil(ms / 1000)}s{s.status === 'paused' && ' (paused)'}
    </p>
  )
})

const prim = 'rounded-lg bg-primary px-5 py-2.5 font-semibold text-primary-fg hover:bg-primary-hover disabled:opacity-50'

function BidPanel({ s, mine, online, bidding, skew, onBid }: { s: State; mine: Team; online: boolean; bidding: boolean; skew: MutableRefObject<number>; onBid: () => void }) {
  const ms = useRemaining(s, skew)
  const reason = s.status !== 'live' ? `Auction is ${s.status}` : !s.player ? 'Waiting for the next player'
    : s.teamId === mine.id ? 'Your team is leading' : ms <= 0 ? 'Time is over'
    : mine.squad >= s.maxPlayers ? 'Squad is full' : mine.purse < s.nextBid ? 'Insufficient purse' : ''
  return (
    <div className="rounded-xl border border-line p-3 text-center">
      <p className="mb-2 text-xs font-semibold uppercase text-muted">Captain · {mine.name}</p>
      <button className={prim} disabled={!online || bidding || !!reason} onClick={onBid}>Bid {s.nextBid}</button>
      {reason && <p className="mt-2 text-sm text-muted">{reason}</p>}
    </div>
  )
}

const TeamList = memo(function TeamList({ teams, leader, maxPlayers }: { teams: Team[]; leader: string | null; maxPlayers: number }) {
  return (
    <section>
      <h2 className="mb-2 font-semibold">Teams</h2>
      <ul className="divide-y divide-line rounded-xl border border-line">
        {teams.map((t) => (
          <li key={t.id} className={`p-3 ${t.id === leader ? 'bg-primary-soft' : ''}`}>
            <div className="flex justify-between"><span className="font-medium">{t.name} <span className="text-xs text-muted">{t.code}</span></span><span>{t.purse}</span></div>
            <p className="text-xs text-muted">Captain: {t.captain ?? '—'} · Squad {t.squad}/{maxPlayers}</p>
          </li>
        ))}
      </ul>
    </section>
  )
})

const Lists = memo(function Lists({ s }: { s: Pick<State, 'bids' | 'sold' | 'unsold' | 'teams'> }) {
  const name = (id: string) => s.teams.find((x) => x.id === id)?.name
  return (
    <section className="space-y-4">
      <div>
        <h2 className="mb-2 font-semibold">Bid history</h2>
        {s.bids.length === 0 ? <p className="text-sm text-subtle">No bids on this player.</p> :
          <ul className="text-sm">{s.bids.map((b) => <li key={b.id} className="flex justify-between"><span>{b.team}</span><span>{b.amount}</span></li>)}</ul>}
      </div>
      <div>
        <h2 className="mb-2 font-semibold">Recently sold</h2>
        {s.sold.length === 0 ? <p className="text-sm text-subtle">No sales yet.</p> :
          <ul className="text-sm">{s.sold.slice(0, 10).map((p) => <li key={p.id} className="flex justify-between"><span>{p.name} → {name(p.teamId)}</span><span>{p.price}</span></li>)}</ul>}
      </div>
      <div>
        <h2 className="mb-2 font-semibold">Unsold</h2>
        {s.unsold.length === 0 ? <p className="text-sm text-subtle">None.</p> : <p className="text-sm">{s.unsold.map((p) => p.name).join(', ')}</p>}
      </div>
    </section>
  )
})

export default function LiveAuction() {
  const { id = '' } = useParams()
  const [s, setS] = useState<State>()
  const [me, setMe] = useState<Me>()
  const [online, setOnline] = useState(false)
  const [members, setMembers] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [bidding, setBidding] = useState(false)
  const [banner, setBanner] = useState('')
  const vRef = useRef<number | null>(null) // version of the state we hold; null until the first full state
  const skew = useRef(0)
  const bannerTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => {
    const full = (x: State) => {
      if (vRef.current !== null && x.v < vRef.current) return // an older snapshot overtaken by newer events
      vRef.current = x.v
      skew.current = x.serverNow - Date.now()
      setS(x)
    }
    const sync = () => socket.emit('auction:sync', { tournamentId: id }, (r: Ack) => { if (r.ok && r.state) full(r.state) })
    const join = () => {
      setOnline(true)
      vRef.current = null // ignore events until the full state arrives
      socket.emit('auction:join', { tournamentId: id }, (r: Ack) => {
        if (!r.ok || !r.state) return setError(r.message ?? 'Could not join')
        setError(''); setMe(r.me); full(r.state)
      })
    }
    const off = () => setOnline(false)
    // Apply an incremental event only if it is exactly the next version; otherwise recover with a full sync.
    const incoming = (name: Ev['name']) => (p: Ev['p']) => {
      const cur = vRef.current
      if (cur === null || p.v <= cur) return
      if (p.v !== cur + 1) { sync(); return }
      vRef.current = p.v
      skew.current = p.serverNow - Date.now()
      setS((prev) => (prev ? apply(prev, { name, p } as Ev) : prev))
      if (name === 'lot:closed') {
        clearTimeout(bannerTimer.current)
        setBanner((p as Extract<Ev, { name: 'lot:closed' }>['p']).result === 'sold' ? 'SOLD' : 'UNSOLD')
        bannerTimer.current = setTimeout(() => setBanner(''), 4000)
      }
    }
    const handlers = (['bid:accepted', 'lot:started', 'lot:closed', 'auction:status'] as const).map((n) => [n, incoming(n)] as const)
    socket.on('connect', join).on('disconnect', off).on('auction:state', full).on('auction:members', setMembers)
    handlers.forEach(([n, h]) => socket.on(n, h as never))
    socket.connect()
    return () => {
      clearTimeout(bannerTimer.current)
      socket.off('connect', join).off('disconnect', off).off('auction:state', full).off('auction:members', setMembers)
      handlers.forEach(([n, h]) => socket.off(n, h as never))
      socket.disconnect()
    }
  }, [id])

  const resync = useCallback(() => {
    socket.emit('auction:sync', { tournamentId: id }, (r: Ack) => {
      if (r.ok && r.state) { vRef.current = r.state.v; skew.current = r.state.serverNow - Date.now(); setS(r.state) }
    })
  }, [id])

  const sendBid = useCallback(() => {
    const cur = s
    if (!cur?.player) return
    setBidding(true); setError('')
    // The server accepts a bid only for the version we observed; the request id makes a retry harmless.
    socket.timeout(5000).emit('auction:bid', { tournamentId: id, playerId: cur.player.id, version: cur.v, requestId: uid() }, (err: Error | null, r?: Ack) => {
      setBidding(false)
      if (err) { setError('No response from the server. Checking the latest state…'); resync(); return }
      if (!r?.ok) { setError(r?.code === 'STALE' ? 'Another bid was accepted first. Check the new price and bid again.' : r?.message ?? 'Bid rejected'); return }
      const v = r.v
      if (v !== undefined) setTimeout(() => { if (vRef.current !== null && vRef.current < v) resync() }, 1500)
    })
  }, [s, id, resync])

  const send = (event: string, data: object = {}) => {
    setBusy(true); setError('')
    socket.timeout(8000).emit(event, { tournamentId: id, ...data }, (err: Error | null, r?: Ack) => {
      setBusy(false)
      if (err || !r?.ok) setError(r?.message ?? 'No response from server')
    })
  }
  const setStatus = async (status: Parameters<typeof auctionApi.setStatus>[1]) => {
    setBusy(true); setError('')
    try { await auctionApi.setStatus(id, status) } catch (e) { setError(e instanceof Error ? e.message : 'Could not change status') } finally { setBusy(false) }
  }

  if (!s) return <p className="p-6 text-center text-muted">{error || 'Connecting…'}</p>
  const mine = me?.teamId ? s.teams.find((x) => x.id === me.teamId) : undefined
  const btn = 'rounded-lg border border-line px-4 py-2 font-medium disabled:opacity-50'
  const locked = busy || !online
  const live = s.status === 'live'
  const badge = live ? 'bg-green-600' : s.status === 'paused' ? 'bg-amber-500' : 'bg-gray-500'
  const leader = s.teams.find((x) => x.id === s.teamId)

  return (
    <div className="space-y-4">
      {!online && <p role="alert" className="rounded-lg bg-amber-100 p-2 text-center text-sm text-amber-900">Connection lost. Reconnecting…</p>}
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className={`rounded-full px-3 py-1 text-xs font-bold uppercase text-white ${badge}`}>{s.status}</span>
        <span className="text-muted">{members} watching</span>
        <span className="flex gap-3">
          {me?.organizer && <Link className="text-primary" to={`/dashboard/organizer/tournaments/${id}/auction`}>Admin console</Link>}
        </span>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      {banner && <p className={`animate-fade-up rounded-xl p-3 text-center text-xl font-extrabold text-white ${banner === 'SOLD' ? 'bg-green-600' : 'bg-gray-600'}`}>{banner}!</p>}

      <section className="rounded-2xl border border-line bg-surface p-6 text-center shadow-card">
        {s.status === 'completed' ? <h1 className="text-2xl font-bold">Auction completed</h1> : s.player ? <>
          <p className="text-sm text-muted">Lot {s.player.lot ?? '–'} · {s.player.accountType ?? 'player'}{s.player.verified && ' · verified'}</p>
          <h1 className="text-3xl font-extrabold">{s.player.name}</h1>
          <p className="mt-3 text-sm text-muted">Base price {s.basePrice} · Current bid</p>
          <p className="text-5xl font-extrabold text-primary tabular-nums">{s.amount}</p>
          <p className="mt-1">{leader?.name ?? 'No bids yet'}</p>
          <Countdown s={s} skew={skew} />
        </> : <h1 className="text-xl font-semibold text-muted">{s.status === 'live' ? 'Waiting for the next player' : `Auction ${s.status}`}</h1>}
      </section>

      {mine && <BidPanel s={s} mine={mine} online={online} bidding={bidding} skew={skew} onBid={sendBid} />}

      {me?.organizer && (
        <div className="rounded-xl border border-line p-3">
          <p className="mb-2 text-xs font-semibold uppercase text-muted">Organizer controls · {s.remaining} players left</p>
          <div className="flex flex-wrap gap-2">
            {s.status === 'scheduled' && <button className={prim} disabled={locked} onClick={() => void setStatus('live')}>Start auction</button>}
            {live && <button className={btn} disabled={locked} onClick={() => send('auction:pause')}>Pause</button>}
            {s.status === 'paused' && <button className={prim} disabled={locked} onClick={() => send('auction:resume')}>Resume</button>}
            {(live || s.status === 'paused') && !!s.player && (
              <button className={btn} disabled={locked} onClick={() => window.confirm('Give this player the full timer again?') && send('auction:restartTimer')}>Restart timer</button>
            )}
            <button className={btn} disabled={locked || !live || !!s.player || s.remaining === 0} onClick={() => send('auction:nextPlayer')}>Next player</button>
            {(['sold', 'unsold'] as const).map((r) => (
              <button key={r} className={btn} disabled={locked || !live || !s.player || (r === 'sold') !== !!s.teamId}
                onClick={() => send('auction:finalize', { playerId: s.player?.id, result: r, version: s.v })}>Mark {r}</button>
            ))}
            <button className={btn} disabled={locked || !(live || s.status === 'paused') || !!s.player || s.remaining > 0}
              onClick={() => window.confirm('Complete the auction? This cannot be undone.') && void setStatus('completed')}>Complete auction</button>
          </div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <TeamList teams={s.teams} leader={s.teamId} maxPlayers={s.maxPlayers} />
        <Lists s={s} />
      </div>
    </div>
  )
}
