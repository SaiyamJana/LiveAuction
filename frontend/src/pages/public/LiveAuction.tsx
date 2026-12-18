import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { auctionApi } from '../../api/auction.ts'
import { socket } from '../../socket/socket.ts'

interface Team { id: string; name: string; code: string; captain: string | null; purse: number; squad: number }
interface State {
  status: string; serverNow: number; endsAt: number | null; pausedMs: number | null; basePrice: number; maxPlayers: number; remaining: number
  player: { id: string; name: string; lot: number | null; accountType: string | null; verified: boolean } | null
  amount: number; nextBid: number; teamId: string | null; teams: Team[]
  bids: { id: string; team: string; amount: number }[]
  sold: { id: string; name: string; teamId: string; price: number }[]
  unsold: { id: string; name: string }[]
}
type Ack = { ok: boolean; message?: string; state?: State; me?: { organizer: boolean; teamId: string | null } }
const ORDER = { draft: 0, scheduled: 0 } as Record<string, number>

export default function LiveAuction() {
  const { id = '' } = useParams()
  const [s, setS] = useState<State>()
  const [me, setMe] = useState<Ack['me']>()
  const [online, setOnline] = useState(false)
  const [members, setMembers] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [skew, setSkew] = useState(0)
  const [now, setNow] = useState(Date.now())
  const [banner, setBanner] = useState('')

  useEffect(() => {
    const apply = (x: State) => { setS(x); setSkew(x.serverNow - Date.now()) }
    const join = () => {
      setOnline(true)
      socket.emit('auction:join', { tournamentId: id }, (r: Ack) => {
        if (!r.ok || !r.state) return setError(r.message ?? 'Could not join')
        setError(''); setMe(r.me); apply(r.state)
      })
    }
    const off = () => setOnline(false)
    const result = (kind: string) => () => { setBanner(kind); setTimeout(() => setBanner(''), 4000) }
    const sold = result('SOLD'), unsold = result('UNSOLD')
    socket.on('connect', join).on('disconnect', off).on('auction:state', apply).on('auction:members', setMembers).on('player:sold', sold).on('player:unsold', unsold)
    socket.connect()
    const tick = setInterval(() => setNow(Date.now()), 250)
    return () => {
      clearInterval(tick)
      socket.off('connect', join).off('disconnect', off).off('auction:state', apply).off('auction:members', setMembers).off('player:sold', sold).off('player:unsold', unsold)
      socket.disconnect()
    }
  }, [id])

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
  const team = (t: string | null) => s.teams.find((x) => x.id === t)
  const mine = team(me?.teamId ?? null)
  const ms = s.status === 'paused' ? s.pausedMs ?? 0 : s.endsAt ? Math.max(0, s.endsAt - now - skew) : 0
  const reason = s.status !== 'live' ? `Auction is ${s.status}` : !s.player ? 'Waiting for the next player'
    : s.teamId === mine?.id ? 'Your team is leading' : ms <= 0 ? 'Time is over'
    : mine && mine.squad >= s.maxPlayers ? 'Squad is full' : mine && mine.purse < s.nextBid ? 'Insufficient purse' : ''
  const btn = 'rounded-lg border border-line px-4 py-2 font-medium disabled:opacity-50'
  const prim = 'rounded-lg bg-primary px-5 py-2.5 font-semibold text-primary-fg hover:bg-primary-hover disabled:opacity-50'
  const locked = busy || !online
  const live = s.status === 'live'
  const badge = live ? 'bg-green-600' : s.status === 'paused' ? 'bg-amber-500' : 'bg-gray-500'
  void ORDER

  return (
    <div className="space-y-4">
      {!online && <p role="alert" className="rounded-lg bg-amber-100 p-2 text-center text-sm text-amber-900">Connection lost. Reconnecting…</p>}
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className={`rounded-full px-3 py-1 text-xs font-bold uppercase text-white ${badge}`}>{s.status}</span>
        <span className="text-muted">{members} watching</span>
        <span className="flex gap-3">
          {me?.organizer && <Link className="text-primary" to={`/dashboard/organizer/tournaments/${id}/auction`}>Auction setup</Link>}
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
          <p className="mt-1">{team(s.teamId)?.name ?? 'No bids yet'}</p>
          <p className={`mt-3 text-3xl font-bold tabular-nums ${ms <= 5000 && live ? 'text-red-600' : ''}`}>{Math.ceil(ms / 1000)}s{s.status === 'paused' && ' (paused)'}</p>
        </> : <h1 className="text-xl font-semibold text-muted">{s.status === 'live' ? 'Waiting for the next player' : `Auction ${s.status}`}</h1>}
      </section>

      {mine && (
        <div className="rounded-xl border border-line p-3 text-center">
          <p className="mb-2 text-xs font-semibold uppercase text-muted">Captain · {mine.name}</p>
          <button className={prim} disabled={locked || !!reason} onClick={() => send('auction:bid', { playerId: s.player?.id })}>Bid {s.nextBid}</button>
          {reason && <p className="mt-2 text-sm text-muted">{reason}</p>}
        </div>
      )}

      {me?.organizer && (
        <div className="rounded-xl border border-line p-3">
          <p className="mb-2 text-xs font-semibold uppercase text-muted">Organizer controls · {s.remaining} players left</p>
          <div className="flex flex-wrap gap-2">
            {s.status === 'scheduled' && <button className={prim} disabled={locked} onClick={() => void setStatus('live')}>Start auction</button>}
            {live && <button className={btn} disabled={locked} onClick={() => void setStatus('paused')}>Pause</button>}
            {s.status === 'paused' && <button className={prim} disabled={locked} onClick={() => void setStatus('live')}>Resume</button>}
            <button className={btn} disabled={locked || !live || !!s.player || s.remaining === 0} onClick={() => send('auction:nextPlayer')}>Next player</button>
            {(['sold', 'unsold'] as const).map((r) => (
              <button key={r} className={btn} disabled={locked || !live || !s.player || (r === 'sold') !== !!s.teamId}
                onClick={() => send('auction:finalize', { playerId: s.player?.id, result: r })}>Mark {r}</button>
            ))}
            <button className={btn} disabled={locked || !(live || s.status === 'paused') || !!s.player || s.remaining > 0}
              onClick={() => window.confirm('Complete the auction? This cannot be undone.') && void setStatus('completed')}>Complete auction</button>
          </div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <section>
          <h2 className="mb-2 font-semibold">Teams</h2>
          <ul className="divide-y divide-line rounded-xl border border-line">
            {s.teams.map((t) => (
              <li key={t.id} className={`p-3 ${t.id === s.teamId ? 'bg-primary-soft' : ''}`}>
                <div className="flex justify-between"><span className="font-medium">{t.name} <span className="text-xs text-muted">{t.code}</span></span><span>{t.purse}</span></div>
                <p className="text-xs text-muted">Captain: {t.captain ?? '—'} · Squad {t.squad}/{s.maxPlayers}</p>
              </li>
            ))}
          </ul>
        </section>
        <section className="space-y-4">
          <div>
            <h2 className="mb-2 font-semibold">Bid history</h2>
            {s.bids.length === 0 ? <p className="text-sm text-subtle">No bids on this player.</p> :
              <ul className="text-sm">{s.bids.map((b) => <li key={b.id} className="flex justify-between"><span>{b.team}</span><span>{b.amount}</span></li>)}</ul>}
          </div>
          <div>
            <h2 className="mb-2 font-semibold">Recently sold</h2>
            {s.sold.length === 0 ? <p className="text-sm text-subtle">No sales yet.</p> :
              <ul className="text-sm">{s.sold.slice(0, 10).map((p) => <li key={p.id} className="flex justify-between"><span>{p.name} → {team(p.teamId)?.name}</span><span>{p.price}</span></li>)}</ul>}
          </div>
          <div>
            <h2 className="mb-2 font-semibold">Unsold</h2>
            {s.unsold.length === 0 ? <p className="text-sm text-subtle">None.</p> : <p className="text-sm">{s.unsold.map((p) => p.name).join(', ')}</p>}
          </div>
        </section>
      </div>
    </div>
  )
}
