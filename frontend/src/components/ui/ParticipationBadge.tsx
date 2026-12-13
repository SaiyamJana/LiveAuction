import type { PlayerStatus, RegistrationStatus } from '../../api/registrations.ts'

export type ParticipationState = 'pending' | 'rejected' | 'accepted' | 'sold' | 'unsold' | 'withdrawn'

// One status for "where do I stand in this tournament". The Player record wins once it exists
// (a withdrawal happens AFTER acceptance; the registration itself stays accepted as history).
export function participationState(registration: RegistrationStatus, player: PlayerStatus | null | undefined): ParticipationState {
  if (registration !== 'accepted') return registration
  if (player === 'withdrawn' || player === 'sold' || player === 'unsold') return player
  return 'accepted'
}

const STYLE: Record<ParticipationState, { label: string; classes: string; hint: string }> = {
  pending: { label: 'Under review', classes: 'bg-warning-soft text-warning border-warning/30', hint: 'The organizer has not decided yet' },
  rejected: { label: 'Changes needed', classes: 'bg-danger-soft text-danger border-danger/30', hint: 'Your registration was not accepted' },
  accepted: { label: 'Accepted', classes: 'bg-success-soft text-success border-success/30', hint: 'You are in the player pool' },
  sold: { label: 'In a team', classes: 'bg-primary-soft text-primary border-primary/30', hint: 'Bought by a team in the auction' },
  unsold: { label: 'Unsold', classes: 'bg-accent-soft text-accent border-accent/30', hint: 'Went through the auction without a buyer' },
  withdrawn: { label: 'Withdrawn', classes: 'bg-surface-2 text-muted border-line-strong', hint: 'Withdrawn by the organizer' },
}

function ParticipationBadge({ state }: { state: ParticipationState }) {
  const s = STYLE[state]
  return (
    <span title={s.hint} className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${s.classes}`}>
      {s.label}
    </span>
  )
}

export default ParticipationBadge
