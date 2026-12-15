import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { socket } from '../../socket/socket.ts'

interface State {
  status: string; serverNow: number; endsAt: number | null; pausedMs: number | null
  player: { id: string; name: string } | null; amount: number; nextBid: number; teamId: string | null
  teams: { id: string; name: string; purse: number; squad: number }[]
  sold: { id: string; name: string; teamId: string; price: number }[]
}
type Ack = { ok: boolean; message?: string; state?: State; me?: { organizer: boolean; teamId: string | null } }

export default function LiveAuction() {
  const { id } = useParams()
  const [s, setS] = useState<State>()
  const [me, setMe] = useState<Ack['me']>()
  const [online, setOnline] = useState(false)
  const [members, setMembers] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [skew, setSkew] = useState(0)
  const [now, setNow] = useState(Date.now())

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
    socket.on('connect', join).on('disconnect', off).on('auction:state', apply).on('auction:members', setMembers)
    socket.connect()
    const tick = setInterval(() => setNow(Date.now()), 250)
    return () => {
      clearInterval(tick)
      socket.off('connect', join).off('disconnect', off).off('auction:state', apply).off('auction:members', setMembers)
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

  if (!s) return <p className="p-4">{error || 'Connecting…'}</p>
  const team = (t: string | null) => s.teams.find((x) => x.id === t)
  const mine = team(me?.teamId ?? null)
  const ms = s.status === 'paused' ? s.pausedMs ?? 0 : s.endsAt ? Math.max(0, s.endsAt - now - skew) : 0
  const reason = s.status !== 'live' ? 'Auction is not live' : !s.player ? 'No player on the block'
    : s.teamId === mine?.id ? 'You are leading' : ms <= 0 ? 'Time is over'
    : mine && mine.purse < s.nextBid ? 'Insufficient purse' : ''
  const btn = 'rounded-lg border px-4 py-2 font-medium disabled:opacity-50'
  const locked = busy || !online

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4">
      <p className="text-sm">{online ? 'Connected' : 'Reconnecting…'} · {members} watching · {s.status}</p>
      {error && <p role="alert" className="text-red-600">{error}</p>}
      <section className="rounded-xl border p-6 text-center">
        <h1 className="text-2xl font-bold">{s.player?.name ?? 'Waiting for the next player'}</h1>
        {s.player && <>
          <p className="text-4xl font-bold">{s.amount}</p>
          <p>{team(s.teamId)?.name ?? 'No bids yet'} · {Math.ceil(ms / 1000)}s</p>
        </>}
      </section>
      <div className="flex flex-wrap justify-center gap-2">
        {mine && <>
          <button className={btn} disabled={locked || !!reason} onClick={() => send('auction:bid', { playerId: s.player?.id })}>Bid {s.nextBid}</button>
          <span className="self-center text-sm">{reason}</span>
        </>}
        {me?.organizer && <>
          <button className={btn} disabled={locked || s.status !== 'live' || !!s.player} onClick={() => send('auction:nextPlayer')}>Next player</button>
          {(['sold', 'unsold'] as const).map((result) => (
            <button key={result} className={btn} disabled={locked || s.status !== 'live' || !s.player || (result === 'sold') !== !!s.teamId}
              onClick={() => send('auction:finalize', { playerId: s.player?.id, result })}>Mark {result}</button>
          ))}
        </>}
      </div>
      <ul className="divide-y rounded-xl border">
        {s.teams.map((t) => <li key={t.id} className="flex justify-between p-3"><span>{t.name}</span><span>Purse {t.purse} · Squad {t.squad}</span></li>)}
      </ul>
      <h2 className="font-semibold">Recently sold</h2>
      {s.sold.length === 0 && <p className="text-sm">No sales yet.</p>}
      <ul>{s.sold.map((p) => <li key={p.id}>{p.name}: {team(p.teamId)?.name}, {p.price}</li>)}</ul>
    </div>
  )
}
