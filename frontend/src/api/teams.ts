import { api } from './client.ts'
import type { PlayerStatus, RegistrationStatus } from './registrations.ts'
import type { TournamentStatus } from './tournaments.ts'

export type AuctionStatus = 'draft' | 'scheduled' | 'live' | 'paused' | 'completed' | 'cancelled'

export interface TeamCaptain {
  userId: string
  displayName: string | null
  username: string | null
}

export interface TeamDto {
  id: string
  name: string
  shortCode: string
  // null until the auction configuration (Phase 7) sets a purse.
  purse: { initial: number; current: number } | null
  purseAssigned: boolean
  squadCount: number
  captain: TeamCaptain | null
  createdAt: string
  updatedAt: string
}

export interface TeamListResponse {
  teams: TeamDto[]
  totalTeams: number | null
  squad: { min: number | null; max: number | null }
  purse: { assigned: boolean; totalPurse: number | null }
  auctionStatus: AuctionStatus | null
  locks: { teams: boolean; captains: boolean }
}

export interface CaptainCandidate {
  userId: string
  username: string | null
  displayName: string
  wantsCaptain: boolean
  playerStatus: PlayerStatus | null
  captainOf: { teamId: string; name: string; shortCode: string } | null
}

export interface TeamInput {
  name?: string
  shortCode?: string
}

export interface MyTeamResponse {
  tournament: { id: string; name: string; slug: string; status: TournamentStatus }
  // "captain" when the caller captains a team here, otherwise "player".
  role: 'captain' | 'player'
  registration: { status: RegistrationStatus; displayName: string; wantsCaptain: boolean } | null
  player: { status: PlayerStatus; soldPrice: number | null; withdrawnAt: string | null } | null
  // null while the player has not been allocated to a team (or was withdrawn).
  team: {
    id: string
    name: string
    shortCode: string
    purse: { initial: number; current: number } | null
    purseAssigned: boolean
    squadCount: number
    captain: TeamCaptain | null
  } | null
  squad: { min: number | null; max: number | null }
  auctionStatus: AuctionStatus | null
  players: { id: string; displayName: string; soldPrice: number | null; status: PlayerStatus; isYou: boolean }[]
}

export interface Captaincy {
  tournamentId: string
  tournamentName: string
  tournamentStatus: TournamentStatus
  teamId: string
  teamName: string
  shortCode: string
}

const base = (tournamentId: string) => `/api/tournaments/${tournamentId}/teams`

export const teamsApi = {
  list: (tournamentId: string, signal?: AbortSignal) => api.get<TeamListResponse>(base(tournamentId), signal),
  create: (tournamentId: string, body: Required<TeamInput>) => api.post<{ message: string; team: TeamDto }>(base(tournamentId), body),
  update: (tournamentId: string, teamId: string, body: TeamInput) =>
    api.patch<{ message: string; team: TeamDto }>(`${base(tournamentId)}/${teamId}`, body),
  remove: (tournamentId: string, teamId: string) => api.delete<{ message: string }>(`${base(tournamentId)}/${teamId}`),

  captainCandidates: (tournamentId: string, signal?: AbortSignal) =>
    api.get<{ candidates: CaptainCandidate[] }>(`${base(tournamentId)}/captain-candidates`, signal),
  // userId null removes the captain.
  setCaptain: (tournamentId: string, teamId: string, userId: string | null) =>
    api.put<{ message: string; team: TeamDto }>(`${base(tournamentId)}/${teamId}/captain`, { userId }),

  myTeam: (tournamentId: string, signal?: AbortSignal) => api.get<MyTeamResponse>(`/api/tournaments/${tournamentId}/my-team`, signal),
  myCaptaincies: (signal?: AbortSignal) => api.get<{ captaincies: Captaincy[] }>('/api/tournaments/captaincies', signal),
}
