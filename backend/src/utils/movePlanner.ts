// Pure planning of organizer roster edits. No database access: given the current rows it works out
// what every player and team becomes, and refuses anything that would break purse or squad rules.
// The caller then applies the plan with conditional writes inside ONE transaction.

export type Move =
  | { action: "transfer"; playerId: string; toTeamId: string }
  | { action: "release"; playerId: string; to: "unsold" | "pending" }
  | { action: "assign"; playerId: string; toTeamId: string; price: number }
  | { action: "setPrice"; playerId: string; price: number };

export type PlayerStatusLite = "pending" | "sold" | "unsold" | "withdrawn";

export interface PlanPlayer { id: string; name: string; status: PlayerStatusLite; teamId: string | null; soldPrice: number | null; isCaptain: boolean }
export interface PlanTeam { id: string; name: string; purse: number; squad: number }

export interface PlayerChange {
  playerId: string;
  name: string;
  action: Move["action"];
  from: { status: PlayerStatusLite; teamId: string | null; soldPrice: number | null };
  to: { status: PlayerStatusLite; teamId: string | null; soldPrice: number | null };
}

export interface PlanOptions {
  maxPlayers: number;
  onBlockPlayerId: string | null; // the lot currently being auctioned
  leadingTeamId: string | null; // team leading the current lot
  leadingAmount: number;
}

export interface Plan {
  changes: PlayerChange[];
  deltas: Map<string, { purse: number; squad: number }>;
  after: Map<string, { purse: number; squad: number }>;
  errors: { index: number; message: string }[];
}

export function planMoves(moves: Move[], players: Map<string, PlanPlayer>, teams: Map<string, PlanTeam>, opts: PlanOptions): Plan {
  const plan: Plan = { changes: [], deltas: new Map(), after: new Map(), errors: [] };
  const fail = (index: number, message: string) => plan.errors.push({ index, message });
  const bump = (teamId: string, purse: number, squad: number) => {
    const d = plan.deltas.get(teamId) ?? { purse: 0, squad: 0 };
    d.purse += purse; d.squad += squad;
    plan.deltas.set(teamId, d);
  };
  const seen = new Set<string>();

  moves.forEach((m, i) => {
    if (seen.has(m.playerId)) return fail(i, "A player can only appear once per operation");
    seen.add(m.playerId);
    const p = players.get(m.playerId);
    if (!p) return fail(i, "Player not found in this tournament");
    if (p.isCaptain) return fail(i, `${p.name} is a team captain and cannot be moved here`);
    if (p.status === "withdrawn") return fail(i, `${p.name} has been withdrawn`);
    if (p.id === opts.onBlockPlayerId) return fail(i, `${p.name} is on the block right now. Finish or close the lot first`);
    const from = { status: p.status, teamId: p.teamId, soldPrice: p.soldPrice };

    if (m.action === "transfer" || m.action === "release" || m.action === "setPrice") {
      if (p.status !== "sold" || !p.teamId || p.soldPrice === null) return fail(i, `${p.name} is not currently sold to a team`);
    }
    if (m.action === "transfer") {
      const to = teams.get(m.toTeamId);
      if (!to) return fail(i, "Destination team not found");
      if (m.toTeamId === p.teamId) return fail(i, `${p.name} is already in ${to.name}`);
      bump(p.teamId!, p.soldPrice!, -1);
      bump(m.toTeamId, -p.soldPrice!, 1);
      plan.changes.push({ playerId: p.id, name: p.name, action: m.action, from, to: { status: "sold", teamId: m.toTeamId, soldPrice: p.soldPrice } });
    } else if (m.action === "release") {
      bump(p.teamId!, p.soldPrice!, -1);
      plan.changes.push({ playerId: p.id, name: p.name, action: m.action, from, to: { status: m.to, teamId: null, soldPrice: null } });
    } else if (m.action === "assign") {
      if (p.status !== "pending" && p.status !== "unsold") return fail(i, `${p.name} is already sold. Use transfer instead`);
      const to = teams.get(m.toTeamId);
      if (!to) return fail(i, "Destination team not found");
      bump(m.toTeamId, -m.price, 1);
      plan.changes.push({ playerId: p.id, name: p.name, action: m.action, from, to: { status: "sold", teamId: m.toTeamId, soldPrice: m.price } });
    } else {
      if (m.price === p.soldPrice) return fail(i, `${p.name} is already priced at ${m.price}`);
      bump(p.teamId!, p.soldPrice! - m.price, 0);
      plan.changes.push({ playerId: p.id, name: p.name, action: m.action, from, to: { status: "sold", teamId: p.teamId, soldPrice: m.price } });
    }
  });

  // Judge the END result of the whole batch, so swaps and chains work as long as the final state is valid.
  for (const [teamId, d] of plan.deltas) {
    const t = teams.get(teamId);
    if (!t) continue;
    const purse = t.purse + d.purse;
    const squad = t.squad + d.squad;
    plan.after.set(teamId, { purse, squad });
    if (purse < 0) fail(-1, `${t.name} would be short of purse by ${-purse}`);
    if (squad > opts.maxPlayers) fail(-1, `${t.name} would exceed the maximum squad size (${squad} of ${opts.maxPlayers})`);
    if (squad < 0) fail(-1, `${t.name} would end with a negative squad count`);
    if (teamId === opts.leadingTeamId && (purse < opts.leadingAmount || squad + 1 > opts.maxPlayers)) {
      fail(-1, `${t.name} is leading the current lot at ${opts.leadingAmount} and could no longer complete that purchase`);
    }
  }
  return plan;
}
