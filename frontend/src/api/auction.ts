import { api } from './client.ts'
import type { AccountType } from './registrations.ts'
import type { AuctionStatus } from './teams.ts'
import type { TournamentStatus } from './tournaments.ts'

export type OrderMode = 'auto' | 'manual'

export type TimerPolicy = 'keep' | 'restart'

export interface AuctionConfig {
  totalPurse: number
  basePrice: number
  timer: number
  bidIncrement: { currentPrice: number; increment: number }[]
  timeline: string[]
  playerOrder: OrderMode
  // Only used while the auction is live or paused.
  timerPolicy?: TimerPolicy
}

export interface AuctionPlayer {
  id: string
  displayName: string
  accountType: AccountType | null
  isVerified: boolean
  lotNumber: number | null
  // The lot on the block cannot be reordered.
  locked: boolean
}

export interface AuctionOverview {
  auction: (AuctionConfig & { status: AuctionStatus }) | null
  editable: boolean
  // live or paused: configuration edits follow the live-auction rules
  running: boolean
  version: number
  tournamentStatus: TournamentStatus
  players: AuctionPlayer[]
  checklist: { key: string; label: string; passed: boolean; detail: string }[]
  allowedStatuses: AuctionStatus[]
}

export type Move =
  | { action: 'transfer'; playerId: string; toTeamId: string }
  | { action: 'release'; playerId: string; to: 'unsold' | 'pending' }
  | { action: 'assign'; playerId: string; toTeamId: string; price: number }
  | { action: 'setPrice'; playerId: string; price: number }

export interface RosterPlayer { id: string; name: string; price: number }
export interface RosterTeam {
  id: string
  name: string
  shortCode: string
  purse: number
  initialPurse: number
  squadCount: number
  players: RosterPlayer[]
}
export interface Rosters {
  version: number
  status: AuctionStatus
  basePrice: number
  maxPlayers: number
  currentPlayerId: string | null
  teams: RosterTeam[]
  unsold: { id: string; name: string; lot: number | null }[]
  pending: { id: string; name: string; lot: number | null }[]
}
export interface MovesResult {
  message: string
  teams: { teamId: string; name: string; purseBefore: number; purseAfter: number; squadBefore: number; squadAfter: number }[]
}
export interface AuditEntry {
  id: string
  op: string
  summary: string
  actor: string
  createdAt: string
  details: Record<string, unknown>
}
export interface AuditPage { entries: AuditEntry[]; nextCursor: string | null }

const base = (id: string) => `/api/tournaments/${id}/auction`
export type AuctionSaved = AuctionOverview & { message: string; effects?: string[] }
type Saved = AuctionSaved

export const auctionApi = {
  get: (id: string, signal?: AbortSignal) => api.get<AuctionOverview>(base(id), signal),
  saveConfig: (id: string, body: AuctionConfig) => api.put<Saved>(base(id), body),
  saveOrder: (id: string, body: { mode: 'auto' } | { mode: 'manual'; playerIds: string[] }) => api.put<Saved>(`${base(id)}/order`, body),
  setStatus: (id: string, status: AuctionStatus) => api.patch<Saved>(`${base(id)}/status`, { status }),
  rosters: (id: string, signal?: AbortSignal) => api.get<Rosters>(`${base(id)}/admin/rosters`, signal),
  applyMoves: (id: string, body: { moves: Move[]; note?: string; expectedVersion?: number }) => api.post<MovesResult>(`${base(id)}/admin/moves`, body),
  history: (id: string, before?: string, signal?: AbortSignal) =>
    api.get<AuditPage>(`${base(id)}/admin/history?limit=30${before ? `&before=${before}` : ''}`, signal),
}
