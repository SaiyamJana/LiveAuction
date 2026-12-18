import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api } from '../../api/client.ts'

interface Data {
  tournament: { id: string; name: string; slug: string; status: string }
  teams: { id: string; name: string; shortCode: string; captain: string | null; purse: number; squadCount: number; members: { name: string; price: number | null }[] }[]
}

export default function TournamentTeams() {
  const { slug } = useParams()
  const [data, setData] = useState<Data>()
  const [error, setError] = useState('')
  useEffect(() => {
    const c = new AbortController()
    api.get<Data>(`/api/public/tournaments/${slug}/teams`, c.signal).then(setData).catch((e) => !c.signal.aborted && setError(e instanceof Error ? e.message : 'Could not load teams'))
    return () => c.abort()
  }, [slug])
  if (error) return <p className="py-10 text-center text-muted">{error}</p>
  if (!data) return <p className="py-10 text-center text-muted">Loading teams…</p>
  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link to={`/t/${slug}`} className="text-sm text-muted hover:text-fg">← {data.tournament.name}</Link>
          <h1 className="text-2xl font-bold">Teams</h1>
        </div>
        <Link to={`/live/${data.tournament.id}`} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-fg hover:bg-primary-hover">Live auction</Link>
      </div>
      {data.teams.length === 0 && <p className="text-muted">No teams have been created yet.</p>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {data.teams.map((t) => (
          <article key={t.id} className="rounded-xl border border-line bg-surface p-4 shadow-card">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-bold">{t.name}</h2>
              <span className="rounded bg-primary-soft px-2 py-0.5 text-xs font-semibold text-primary">{t.shortCode}</span>
            </div>
            <p className="mt-2 flex items-center gap-2 text-sm">
              {t.captain ? <><span className="rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-fg">Captain</span>{t.captain}</> : <span className="text-subtle">No captain assigned</span>}
            </p>
            <p className="mt-1 text-xs text-muted">Purse {t.purse} · Squad {t.squadCount}</p>
            <ul className="mt-3 space-y-1 border-t border-line pt-3 text-sm">
              {t.members.length === 0 && <li className="text-subtle">No players allocated yet.</li>}
              {t.members.map((m, i) => <li key={i} className="flex justify-between"><span>{m.name}</span><span className="text-muted">{m.price}</span></li>)}
            </ul>
          </article>
        ))}
      </div>
    </section>
  )
}
