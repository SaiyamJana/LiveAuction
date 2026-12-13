import { useState } from 'react'
import { auctionApi } from '../../../api/auction.ts'
import type { AuctionOverview } from '../../../api/auction.ts'
import type { AuctionStatus } from '../../../api/teams.ts'
import Button from '../../../components/ui/Button.tsx'
import ConfirmDialog from '../../../components/ui/ConfirmDialog.tsx'
import { useToast } from '../../../context/toast-context.ts'
import { toFormMessage } from '../../../utils/fieldErrors.ts'
import { formatDateTime } from '../../../utils/format.ts'

interface Props {
  tournamentId: string
  data: AuctionOverview
  onChange: (data: AuctionOverview) => void | Promise<void>
  onRefresh: () => Promise<unknown>
}

function actionLabel(from: AuctionStatus, to: AuctionStatus) {
  if (to === 'scheduled') return 'Schedule auction'
  if (to === 'live') return from === 'paused' ? 'Resume auction' : 'Start auction'
  if (to === 'paused') return 'Pause auction'
  if (to === 'completed') return 'Complete auction'
  return 'Cancel auction'
}

function AuctionStatusPanel({ tournamentId, data, onChange, onRefresh }: Props) {
  const { toast } = useToast()
  const [target, setTarget] = useState<AuctionStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const a = data.auction
  const status = a?.status ?? null
  const ready = data.checklist.every((c) => c.passed)

  async function apply() {
    if (!target || busy) return
    setBusy(true)
    setError('')
    try {
      const result = await auctionApi.setStatus(tournamentId, target)
      toast(result.message, 'success')
      setTarget(null)
      await onChange(result)
    } catch (err) {
      setError(toFormMessage(err))
      await onRefresh()
    } finally {
      setBusy(false)
    }
  }

  const summary: [string, string][] = a
    ? [
        ['Purse', a.totalPurse.toLocaleString()],
        ['Base price', a.basePrice.toLocaleString()],
        ['Timer', `${a.timer}s`],
        ['Increment rows', String(a.bidIncrement.length)],
        ['Next date', formatDateTime(a.timeline.find((v) => new Date(v).getTime() > Date.now())) || 'None'],
      ]
    : []

  return (
    <div className="rounded-xl border border-line bg-surface p-4 shadow-card sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-bold">
          Status{' '}
          <span className="ml-2 rounded-full bg-primary-soft px-3 py-1 text-sm font-semibold text-primary capitalize" aria-live="polite">
            {status ?? 'Not configured'}
          </span>
        </h3>
        <div className="flex flex-wrap gap-2">
          {status &&
            data.allowedStatuses.map((to) => (
              <Button
                key={to}
                variant={to === 'cancelled' ? 'secondary' : 'primary'}
                disabled={busy || (status === 'scheduled' && to === 'live' && !ready)}
                onClick={() => {
                  setError('')
                  setTarget(to)
                }}
              >
                {actionLabel(status, to)}
              </Button>
            ))}
        </div>
      </div>

      {summary.length > 0 && (
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
          {summary.map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-subtle">{label}</dt>
              <dd className="font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      )}

      {(status === null || status === 'draft' || status === 'scheduled') && (
        <>
          <p className="mt-4 text-sm font-semibold">Pre-flight checklist</p>
          <ul className="mt-2 grid gap-2 sm:grid-cols-2">
            {data.checklist.map((c) => (
              <li key={c.key} className="flex gap-2 text-sm">
                <span aria-label={c.passed ? 'Passed' : 'Needs attention'} className={c.passed ? 'text-success' : 'text-warning'}>
                  {c.passed ? '✓' : '!'}
                </span>
                <span>
                  <span className="font-medium">{c.label}</span>
                  <span className="block text-xs text-subtle">{c.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      {target && status && (
        <ConfirmDialog
          title={`${actionLabel(status, target)}?`}
          description={
            target === 'cancelled'
              ? 'A cancelled auction cannot be resumed or set up again.'
              : target === 'completed'
                ? 'A completed auction cannot be resumed.'
                : `The auction will become ${target}.`
          }
          confirmLabel={actionLabel(status, target)}
          tone={target === 'cancelled' ? 'danger' : 'primary'}
          busy={busy}
          error={error}
          onConfirm={() => void apply()}
          onCancel={() => setTarget(null)}
        />
      )}
    </div>
  )
}

export default AuctionStatusPanel
