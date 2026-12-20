import { useState } from 'react'
import type { FormEvent } from 'react'
import { auctionApi } from '../../../api/auction.ts'
import type { AuctionOverview, AuctionSaved, OrderMode, TimerPolicy } from '../../../api/auction.ts'
import Alert from '../../../components/ui/Alert.tsx'
import Button from '../../../components/ui/Button.tsx'
import ConfirmDialog from '../../../components/ui/ConfirmDialog.tsx'
import { useToast } from '../../../context/toast-context.ts'
import { toFieldErrors, toFormMessage } from '../../../utils/fieldErrors.ts'
import type { FieldErrors } from '../../../utils/fieldErrors.ts'
import { fromLocalInput, toLocalInput } from '../../../utils/format.ts'

const INPUT = 'w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm disabled:cursor-not-allowed disabled:bg-surface-2'

interface Props {
  tournamentId: string
  data: AuctionOverview
  onSaved: (data: AuctionSaved) => void
}

const isWhole = (v: string, min = 1) => /^\d+$/.test(v) && Number(v) >= min

function FieldError({ message }: { message?: string }) {
  return message ? <p className="mt-1 text-xs text-danger">{message}</p> : null
}

function AuctionConfigForm({ tournamentId, data, onSaved }: Props) {
  const { toast } = useToast()
  const a = data.auction
  const [totalPurse, setTotalPurse] = useState(String(a?.totalPurse ?? ''))
  const [basePrice, setBasePrice] = useState(String(a?.basePrice ?? ''))
  const [timer, setTimer] = useState(String(a?.timer ?? 30))
  const [rows, setRows] = useState(
    a?.bidIncrement.map((r) => ({ from: String(r.currentPrice), inc: String(r.increment) })) ?? [{ from: '', inc: '' }],
  )
  const [timeline, setTimeline] = useState(a?.timeline.map((v) => toLocalInput(v)) ?? [])
  const [mode, setMode] = useState<OrderMode>(a?.playerOrder ?? 'auto')
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState('')
  const [busy, setBusy] = useState(false)
  const [policy, setPolicy] = useState<TimerPolicy>('keep')
  const [confirm, setConfirm] = useState(false)
  const running = data.running
  const disabled = !data.editable || busy

  // Same rules as the server, which remains the source of truth.
  function check(): FieldErrors {
    const e: FieldErrors = {}
    if (!isWhole(totalPurse)) e.totalPurse = 'Enter a whole number above 0'
    if (!isWhole(basePrice)) e.basePrice = 'Enter a whole number above 0'
    else if (isWhole(totalPurse) && Number(basePrice) > Number(totalPurse)) e.basePrice = 'Cannot exceed the total purse'
    if (!isWhole(timer) || Number(timer) > 3600) e.timer = 'Enter 1 to 3600 seconds'
    rows.forEach((r, i) => {
      const key = `bidIncrement.${i}.currentPrice`
      if (!isWhole(r.from, 0)) e[key] = 'Enter a price'
      else if (i === 0 && r.from !== '' && Number(r.from) !== Number(basePrice)) e[key] = 'Must equal the base price'
      else if (i > 0 && Number(r.from) <= Number(rows[i - 1].from)) e[key] = 'Must be higher than the row above'
      if (!isWhole(r.inc)) e[`bidIncrement.${i}.increment`] = 'Enter a number above 0'
    })
    timeline.forEach((v, i) => {
      if (!fromLocalInput(v)) e[`timeline.${i}`] = 'Choose a date and time'
      else if (timeline.indexOf(v) !== i) e[`timeline.${i}`] = 'Duplicate entry'
    })
    return e
  }

  // What a change will do to a running auction, in plain words (the server returns the final list).
  function consequences(): string[] {
    if (!a) return []
    const out: string[] = []
    const delta = Number(totalPurse) - a.totalPurse
    if (delta) out.push(`Every team's remaining purse ${delta > 0 ? 'rises' : 'falls'} by ${Math.abs(delta).toLocaleString()}. Money already spent is unchanged. Refused if a team could not cover a reduction.`)
    if (Number(basePrice) !== a.basePrice) out.push('A lot on the block with no bid yet opens at the new base price. A lot that already has a bid keeps its price.')
    if (JSON.stringify(rows.map((r) => [Number(r.from), Number(r.inc)])) !== JSON.stringify(a.bidIncrement.map((r) => [r.currentPrice, r.increment]))) out.push('The new increments apply from the very next bid.')
    if (Number(timer) !== a.timer) out.push(policy === 'restart' ? `The lot on the block gets the full new timer (${timer}s) right now.` : `The running countdown is untouched. Every new bid and lot uses ${timer}s.`)
    return out.length ? out : ['No change that affects bidding.']
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (disabled) return
    const found = check()
    setErrors(found)
    setFormError('')
    if (Object.keys(found).length > 0) return
    if (running) setConfirm(true)
    else void save()
  }

  async function save() {
    setBusy(true)
    try {
      const saved = await auctionApi.saveConfig(tournamentId, {
        totalPurse: Number(totalPurse),
        basePrice: Number(basePrice),
        timer: Number(timer),
        bidIncrement: rows.map((r) => ({ currentPrice: Number(r.from), increment: Number(r.inc) })),
        timeline: timeline.map((v) => fromLocalInput(v)!),
        playerOrder: mode,
        ...(running ? { timerPolicy: policy } : {}),
      })
      toast(saved.message, 'success')
      onSaved(saved)
    } catch (err) {
      setErrors(toFieldErrors(err))
      setFormError(toFormMessage(err))
    } finally {
      setBusy(false)
      setConfirm(false)
    }
  }

  const number = (label: string, key: string, value: string, set: (v: string) => void) => (
    <label className="block text-sm font-medium">
      {label}
      <input className={`${INPUT} mt-1`} type="number" inputMode="numeric" value={value} disabled={disabled} aria-invalid={!!errors[key]} onChange={(e) => set(e.target.value)} />
      <FieldError message={errors[key]} />
    </label>
  )

  return (
    <form onSubmit={submit} noValidate className="space-y-5 rounded-xl border border-line bg-surface p-4 shadow-card sm:p-5">
      <h3 className="text-lg font-bold">Configuration</h3>
      {!data.editable && <Alert>Configuration is locked because the auction is completed or cancelled, or the tournament has moved on.</Alert>}
      {running && <Alert tone="warning">The auction is {data.auction?.status}. Changes apply immediately and are recorded in the history. The current bid and sale history are never rewritten.</Alert>}
      <div className="grid gap-4 sm:grid-cols-3">
        {number('Total purse per team', 'totalPurse', totalPurse, setTotalPurse)}
        {number('Base price', 'basePrice', basePrice, (v) => {
          setBasePrice(v)
          // Keep the first increment row in step with the base price.
          setRows((prev) => prev.map((r, i) => (i === 0 && (r.from === '' || r.from === basePrice) ? { ...r, from: v } : r)))
        })}
        {number('Bid timer (seconds)', 'timer', timer, setTimer)}
      </div>

      <div>
        <p className="text-sm font-semibold">Bid increments</p>
        <div className="mt-2 space-y-2">
          {rows.map((row, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-start gap-2">
              {(['from', 'inc'] as const).map((field) => {
                const key = `bidIncrement.${i}.${field === 'from' ? 'currentPrice' : 'increment'}`
                const label = field === 'from' ? 'From price' : 'Increment'
                return (
                  <div key={field}>
                    <input
                      className={INPUT}
                      type="number"
                      placeholder={label}
                      aria-label={`${label}, row ${i + 1}`}
                      value={row[field]}
                      disabled={disabled}
                      aria-invalid={!!errors[key]}
                      onChange={(e) => setRows(rows.map((r, j) => (j === i ? { ...r, [field]: e.target.value } : r)))}
                    />
                    <FieldError message={errors[key]} />
                  </div>
                )
              })}
              <Button variant="ghost" size="sm" disabled={disabled || rows.length === 1} onClick={() => { setRows(rows.filter((_, j) => j !== i)); setErrors({}) }}>
                Remove
              </Button>
            </div>
          ))}
        </div>
        <FieldError message={errors.bidIncrement} />
        <Button variant="secondary" size="sm" className="mt-2" disabled={disabled || rows.length >= 20} onClick={() => setRows([...rows, { from: '', inc: '' }])}>
          Add row
        </Button>
      </div>

      <div>
        <p className="text-sm font-semibold">Auction timeline</p>
        <div className="mt-2 space-y-2">
          {timeline.map((value, i) => (
            <div key={i} className="flex items-start gap-2">
              <div className="flex-1 sm:max-w-xs">
                <input
                  className={INPUT}
                  type="datetime-local"
                  aria-label={`Timeline entry ${i + 1}`}
                  value={value}
                  disabled={disabled}
                  onChange={(e) => setTimeline(timeline.map((v, j) => (j === i ? e.target.value : v)))}
                />
                <FieldError message={errors[`timeline.${i}`]} />
              </div>
              <Button variant="ghost" size="sm" disabled={disabled} onClick={() => { setTimeline(timeline.filter((_, j) => j !== i)); setErrors({}) }}>
                Remove
              </Button>
            </div>
          ))}
          {timeline.length === 0 && <p className="text-sm text-subtle">No entries yet.</p>}
        </div>
        <Button variant="secondary" size="sm" className="mt-2" disabled={disabled || timeline.length >= 20} onClick={() => setTimeline([...timeline, ''])}>
          Add date and time
        </Button>
      </div>

      <label className="block text-sm font-medium sm:max-w-xs">
        Player ordering mode
        <select className={`${INPUT} mt-1`} value={mode} disabled={disabled} onChange={(e) => setMode(e.target.value as OrderMode)}>
          <option value="auto">Automatic random shuffle</option>
          <option value="manual">Manual ordering</option>
        </select>
      </label>

      {running && (
        <label className="block text-sm font-medium sm:max-w-xs">
          If the timer changes, the lot on the block
          <select className={`${INPUT} mt-1`} value={policy} disabled={disabled} onChange={(e) => setPolicy(e.target.value as TimerPolicy)}>
            <option value="keep">keeps its running countdown</option>
            <option value="restart">restarts with the new timer</option>
          </select>
        </label>
      )}
      {formError && <Alert tone="error">{formError}</Alert>}
      {confirm && (
        <ConfirmDialog title="Apply to the running auction?" confirmLabel="Apply changes" busy={busy} error={formError}
          description={<ul className="list-disc space-y-1 pl-5">{consequences().map((c) => <li key={c}>{c}</li>)}</ul>}
          onConfirm={() => void save()} onCancel={() => setConfirm(false)} />
      )}
      <Button type="submit" loading={busy} disabled={!data.editable}>
        Save configuration
      </Button>
    </form>
  )
}

export default AuctionConfigForm
