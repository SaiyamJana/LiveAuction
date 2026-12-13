import { api } from './client.ts'
import type { AccountType } from './registrations.ts'
import type { AuctionStatus } from './teams.ts'
import type { TournamentStatus } from './tournaments.ts'

export type OrderMode = 'auto' | 'manual'

export interface AuctionConfig {
  totalPurse: number
  basePrice: number
  timer: number
  bidIncrement: { currentPrice: number; increment: number }[]
  timeline: string[]
  playerOrder: OrderMode
}

export interface AuctionPlayer {
  id: string
  displayName: string
  accountType: AccountType | null
  isVerified: boolean
  lotNumber: number | null
}

export interface AuctionOverview {
  auction: (AuctionConfig & { status: AuctionStatus }) | null
  editable: boolean
  tournamentStatus: TournamentStatus
  players: AuctionPlayer[]
  checklist: { key: string; label: string; passed: boolean; detail: string }[]
  allowedStatuses: AuctionStatus[]
}

const base = (id: string) => `/api/tournaments/${id}/auction`
type Saved = AuctionOverview & { message: string }

export const auctionApi = {
  get: (id: string, signal?: AbortSignal) => api.get<AuctionOverview>(base(id), signal),
  saveConfig: (id: string, body: AuctionConfig) => api.put<Saved>(base(id), body),
  saveOrder: (id: string, body: { mode: 'auto' } | { mode: 'manual'; playerIds: string[] }) => api.put<Saved>(`${base(id)}/order`, body),
  setStatus: (id: string, status: AuctionStatus) => api.patch<Saved>(`${base(id)}/status`, { status }),
}
