import { useEffect, useState } from 'react'
import { auctionApi } from '../../../api/auction.ts'
import type { AuctionOverview, AuctionPlayer } from '../../../api/auction.ts'
import Alert from '../../../components/ui/Alert.tsx'
import Button from '../../../components/ui/Button.tsx'
import ConfirmDialog from '../../../components/ui/ConfirmDialog.tsx'
import { useToast } from '../../../context/toast-context.ts'
import { toFormMessage } from '../../../utils/fieldErrors.ts'

interface Props {
  tournamentId: string
  data: AuctionOverview
  onSaved: (data: AuctionOverview) => void
}

function PlayerOrderPanel({ tournamentId, data, onSaved }: Props) {
  const { toast } = useToast()
  const movable = (rows: AuctionPlayer[]) => rows.filter((p) => !p.locked)
  const onBlock = data.players.filter((p) => p.locked)
  const [list, setList] = useState<AuctionPlayer[]>(movable(data.players))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)

  // Reset local edits only when the saved order or player pool really changes.
  const signature = data.players.map((p) => `${p.id}:${p.lotNumber}`).join()
  useEffect(() => {
    setList(movable(data.players))
  }, [signature]) // eslint-disable-line react-hooks/exhaustive-deps

  const mode = data.auction?.playerOrder ?? 'auto'
  const pool = movable(data.players)
  const hasOrder = pool.some((p) => p.lotNumber !== null)
  const unordered = pool.filter((p) => p.lotNumber === null).length
  const dirty = list.map((p) => p.id).join() !== pool.map((p) => p.id).join()
  const locked = !data.editable || !data.auction

  async function save(body: Parameters<typeof auctionApi.saveOrder>[1]) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const saved = await auctionApi.saveOrder(tournamentId, body)
      setList(movable(saved.players))
      onSaved(saved)
      toast(saved.message, 'success')
    } catch (err) {
      setError(toFormMessage(err))
      // The player pool may have changed; reload it.
      await auctionApi.get(tournamentId).then(onSaved).catch(() => undefined)
    } finally {
      setBusy(false)
      setConfirm(false)
    }
  }

  function move(index: number, step: -1 | 1) {
    const next = [...list]
    ;[next[index], next[index + step]] = [next[index + step], next[index]]
    setList(next)
  }

  return (
    <div className="rounded-xl border border-line bg-surface p-4 shadow-card sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold">Player order</h3>
          <p className="text-sm text-muted">
            {list.length} {data.running ? 'players still waiting' : 'eligible players'}. Mode: {mode === 'auto' ? 'automatic shuffle' : 'manual'}. Withdrawn players are excluded.
          </p>
        </div>
        <div className="flex gap-2">
          {mode === 'auto' ? (
            <Button loading={busy} disabled={locked || list.length === 0} onClick={() => (hasOrder ? setConfirm(true) : void save({ mode: 'auto' }))}>
              Shuffle
            </Button>
          ) : (
            <Button loading={busy} disabled={locked || list.length === 0 || (!dirty && unordered === 0)} onClick={() => void save({ mode: 'manual', playerIds: list.map((p) => p.id) })}>
              Save order
            </Button>
          )}
        </div>
      </div>

      <div className="mt-3 space-y-2">
        {!data.auction && <Alert>Save the configuration first.</Alert>}
        {data.running && <Alert>Only players still waiting can be reordered. {onBlock.length > 0 ? `${onBlock[0].displayName} is on the block and stays put. ` : ''}Players already auctioned are not affected.</Alert>}
        {hasOrder && unordered > 0 && <Alert tone="warning">{unordered} player(s) have no lot number yet. Shuffle or save the order again.</Alert>}
        {error && <Alert tone="error">{error}</Alert>}
      </div>

      {list.length === 0 ? (
        <p className="mt-4 text-sm text-subtle">No eligible players yet. Accept player registrations first.</p>
      ) : (
        <ol className="mt-3 max-h-[28rem] divide-y divide-line overflow-y-auto">
          {list.map((p, i) => (
            <li key={p.id} className="flex items-center gap-3 py-2">
              <span className="w-10 shrink-0 text-sm font-bold text-primary tabular-nums">{hasOrder || mode === 'manual' ? i + 1 : '–'}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{p.displayName}</span>
                <span className="text-xs text-subtle capitalize">
                  {p.accountType ?? 'player'}
                  {p.isVerified && ' · verified'}
                </span>
              </span>
              {mode === 'manual' && !locked && (
                <span className="flex gap-1">
                  <Button variant="secondary" size="sm" aria-label={`Move ${p.displayName} up`} disabled={busy || i === 0} onClick={() => move(i, -1)}>
                    ↑
                  </Button>
                  <Button variant="secondary" size="sm" aria-label={`Move ${p.displayName} down`} disabled={busy || i === list.length - 1} onClick={() => move(i, 1)}>
                    ↓
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ol>
      )}

      {confirm && (
        <ConfirmDialog
          title="Replace the current order?"
          description={data.running ? "The waiting players will be shuffled. The lot on the block and everyone already auctioned are not affected." : "A new random order will replace the saved lot numbers."}
          confirmLabel="Shuffle again"
          busy={busy}
          onConfirm={() => void save({ mode: 'auto' })}
          onCancel={() => setConfirm(false)}
        />
      )}
    </div>
  )
}

export default PlayerOrderPanel
