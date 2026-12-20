import { Link } from 'react-router-dom'
import { useCallback, useEffect, useState } from 'react'
import { auctionApi } from '../../api/auction.ts'
import type { AuctionOverview, AuctionSaved } from '../../api/auction.ts'
import { tournamentsApi } from '../../api/tournaments.ts'
import Alert from '../../components/ui/Alert.tsx'
import Button from '../../components/ui/Button.tsx'
import Skeleton from '../../components/ui/Skeleton.tsx'
import { toFormMessage } from '../../utils/fieldErrors.ts'
import AuctionConfigForm from './auction/AuctionConfigForm.tsx'
import AuctionAdminPanel from './auction/AuctionAdminPanel.tsx'
import AuctionStatusPanel from './auction/AuctionStatusPanel.tsx'
import PlayerOrderPanel from './auction/PlayerOrderPanel.tsx'
import { useTournament } from './tournamentContext.ts'

function AuctionSetup() {
  const { tournament, onTournamentChange } = useTournament()
  const [data, setData] = useState<AuctionOverview | null>(null)
  const [error, setError] = useState('')
  const [effects, setEffects] = useState<string[]>([])

  const load = useCallback(
    (signal?: AbortSignal) => {
      setError('')
      return auctionApi
        .get(tournament.id, signal)
        .then(setData)
        .catch((err: unknown) => {
          if (!signal?.aborted) setError(toFormMessage(err))
        })
    },
    [tournament.id],
  )

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  // Going live changes the tournament status, so refresh the header as well.
  async function onStatusChange(next: AuctionOverview) {
    setData(next)
    if (next.tournamentStatus !== tournament.status) {
      const fresh = await tournamentsApi.get(tournament.id).catch(() => null)
      if (fresh) onTournamentChange(fresh.tournament)
    }
  }

  if (!data) {
    return error ? (
      <div className="mx-auto max-w-md space-y-3 py-6 text-center">
        <Alert tone="error">{error}</Alert>
        <Button variant="secondary" onClick={() => void load()}>
          Try again
        </Button>
      </div>
    ) : (
      <Skeleton className="h-64 w-full rounded-xl" />
    )
  }

  return (
    <section className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold">Auction setup</h2>
        <p className="mt-1 text-sm text-muted">Configure the auction, set the player order, then control its status.</p>
      </div>
      {data.auction && (
        <Link to={`/live/${tournament.id}`} className="inline-flex rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-fg hover:bg-primary-hover">
          Open live auction
        </Link>
      )}
      <AuctionStatusPanel tournamentId={tournament.id} data={data} onChange={onStatusChange} onRefresh={() => load()} />
      {/* The key resets the form only when the saved configuration changes. */}
      {effects.length > 0 && (
        <Alert tone="success">
          <p className="font-semibold">Applied to the auction</p>
          <ul className="mt-1 list-disc pl-5">{effects.map((e) => <li key={e}>{e}</li>)}</ul>
        </Alert>
      )}
      <AuctionConfigForm key={JSON.stringify(data.auction && { ...data.auction, status: null, playerOrder: null })} tournamentId={tournament.id} data={data} onSaved={(d: AuctionSaved) => { setData(d); setEffects(d.effects ?? []) }} />
      <PlayerOrderPanel tournamentId={tournament.id} data={data} onSaved={setData} />
      {data.auction && <AuctionAdminPanel tournamentId={tournament.id} data={data} onChanged={() => void load()} />}
    </section>
  )
}

export default AuctionSetup
