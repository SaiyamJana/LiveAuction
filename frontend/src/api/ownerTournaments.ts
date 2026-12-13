import { api } from './client.ts'
import type { TournamentStatus, Visibility } from './tournaments.ts'

export interface OwnerTournamentItem {
  id: string
  name: string
  slug: string
  visibility: Visibility
  status: TournamentStatus
  organizer: { id: string; username: string; email: string } | null
  stats: { registrations: number; players: number; teams: number }
  createdAt: string
  updatedAt: string
}

export type OwnerTournamentCounts = Partial<Record<TournamentStatus, number>> & { total: number }

export const ownerTournamentsApi = {
  list: (params: { search: string; status: string; page: number; limit: number }, signal?: AbortSignal) => {
    const query = new URLSearchParams({ page: String(params.page), limit: String(params.limit) })
    if (params.search) query.set('search', params.search)
    if (params.status) query.set('status', params.status)
    return api.get<{ tournaments: OwnerTournamentItem[]; counts: OwnerTournamentCounts; page: number; limit: number; total: number; hasMore: boolean }>(
      `/api/owner/tournaments?${query.toString()}`,
      signal,
    )
  },

  // Permanent. The server re-checks that confirmName matches the tournament name.
  remove: (id: string, confirmName: string) =>
    api.delete<{ message: string; tournament: { id: string; name: string }; deleted: Record<string, number> }>(`/api/owner/tournaments/${id}`, {
      confirmName,
    }),
}
