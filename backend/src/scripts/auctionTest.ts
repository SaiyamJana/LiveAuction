// Auction test-data generator.
//
//   npm run auction-test start      interactive setup; leaves an auction-ready tournament (status: scheduled)
//   npm run auction-test end        deletes exactly what `start` created
//   npm run auction-test help
//
// Add `-- --yes` to `start` to accept every default without prompting.
//
// Everything is created through the application's own services (registration, team, captain,
// auction configuration and scheduling), so the data obeys the same rules as data made on the website.
// Every record is tied to a manifest (collection `auction_test_sessions`) that is written BEFORE
// anything else, with the ids of all users/tournament pre-generated. `end` works from that manifest
// only, so it is safe after an interrupted or failed `start`.
import "dotenv/config";
import { createInterface } from "node:readline/promises";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { connectDB } from "../config/database.js";
import {
  Auction, AuctionAudit, Bid, Match, Notification, Player, PlayerRegistration, PlayerStatistics, Stage, Standing,
  Team, Tournament, TournamentRequest, User,
} from "../models/index.js";
import type { TournamentDoc } from "../middleware/tournamentAccess.js";
import { changeAuctionStatus, getChecklist } from "../services/auctionState.js";
import { saveConfig, saveOrder } from "../services/auctionSetup.service.js";
import { createRegistration, decideRegistration } from "../services/registration.service.js";
import { createTeam, setCaptain } from "../services/team.service.js";
import { changeTournamentStatus } from "../services/tournamentLifecycle.js";
import { generateUniqueSlug } from "../utils/slug.js";
import { auctionConfigSchema } from "../validators/auction.validators.js";

const SESSIONS = "auction_test_sessions";
const EMAIL_DOMAIN = "auctiontest.example"; // reserved TLD: can never be a real address
const MARKER = "[AUCTION TEST DATA] Created by the auction-test utility. Safe to delete with `npm run auction-test end`.";
const BCRYPT_ROUNDS = 12; // same cost as registration
const YES = process.argv.includes("--yes") || process.argv.includes("-y");

interface Manifest {
  _id: mongoose.Types.ObjectId;
  status: "creating" | "ready";
  createdAt: Date;
  tournamentId: mongoose.Types.ObjectId;
  requestId: mongoose.Types.ObjectId;
  organizerId: mongoose.Types.ObjectId;
  userIds: mongoose.Types.ObjectId[]; // organizer + captains + players
  emails: string[];
}

const sessions = () => mongoose.connection.collection<Manifest>(SESSIONS);
const oid = () => new mongoose.Types.ObjectId();

// ------------------------------------------------------------------------------------------------
// prompts
// ------------------------------------------------------------------------------------------------
const rl = createInterface({ input: process.stdin, output: process.stdout });

async function ask(label: string, def: string): Promise<string> {
  if (YES) return def;
  const answer = (await rl.question(`${label} [${def}]: `)).trim();
  return answer || def; // Enter = default
}

async function askInt(label: string, def: number, min: number, max: number): Promise<number> {
  for (;;) {
    const raw = await ask(label, String(def));
    const n = Number(raw);
    if (Number.isInteger(n) && n >= min && n <= max) return n;
    console.log(`  Enter a whole number between ${min} and ${max}.`);
  }
}

async function askYesNo(label: string, def: boolean): Promise<boolean> {
  const a = (await ask(`${label} (y/n)`, def ? "y" : "n")).toLowerCase();
  return a.startsWith("y");
}

const letter = (i: number) => String.fromCharCode(65 + (i % 26)) + (i >= 26 ? String(Math.floor(i / 26)) : "");

function shortCodeOf(name: string, taken: Set<string>, index: number): string {
  const words = name.toUpperCase().replace(/[^A-Z0-9 ]/g, "").split(/\s+/).filter(Boolean);
  let code = (words.length > 1 ? words.map((w) => w[0]).join("") : (words[0] ?? "T").slice(0, 3)).slice(0, 6);
  if (code.length < 2) code = `T${index + 1}`;
  let candidate = code;
  for (let n = 2; taken.has(candidate); n++) candidate = `${code.slice(0, 5)}${n}`.slice(0, 6);
  taken.add(candidate);
  return candidate;
}

function parseIncrements(raw: string): { currentPrice: number; increment: number }[] | null {
  const rows = raw.split(",").map((pair) => pair.trim().split(":").map((x) => Number(x.trim())));
  if (rows.some((r) => r.length !== 2 || r.some((n) => !Number.isFinite(n)))) return null;
  return rows.map(([currentPrice, increment]) => ({ currentPrice, increment }));
}

// ------------------------------------------------------------------------------------------------
// start
// ------------------------------------------------------------------------------------------------
interface Plan {
  tournamentName: string;
  teams: { name: string; shortCode: string; captain: string }[];
  players: string[];
  minPlayers: number;
  maxPlayers: number;
  totalPurse: number;
  basePrice: number;
  timer: number;
  bidIncrement: { currentPrice: number; increment: number }[];
  password: string;
}

async function collectPlan(): Promise<Plan> {
  console.log("\nPress Enter to accept the value in [brackets].\n");
  const tournamentName = await ask("Tournament name", "CricBid Test Tournament");
  const teamCount = await askInt("Number of teams", 4, 2, 32);
  const minPlayers = await askInt("Minimum squad size", 3, 1, 50);
  const maxPlayers = await askInt("Maximum squad size", Math.max(6, minPlayers), minPlayers, 50);
  // Each captain already fills one squad slot, so the auction pool only has to supply the rest.
  const needed = teamCount * Math.max(minPlayers - 1, 0);
  const playerCount = await askInt(`Number of players to auction (at least ${needed})`, Math.max(20, needed), Math.max(needed, 1), 500);

  const teams = Array.from({ length: teamCount }, (_, i) => ({ name: `Team ${letter(i)}`, shortCode: "", captain: `Captain ${letter(i)}` }));
  if (await askYesNo("Customize team and captain names?", false)) {
    for (const [i, t] of teams.entries()) {
      t.name = await ask(`  Team ${i + 1} name`, t.name);
      t.captain = await ask(`  Captain of ${t.name}`, t.captain);
    }
  }
  const taken = new Set<string>();
  teams.forEach((t, i) => { t.shortCode = shortCodeOf(t.name, taken, i); });

  let players = Array.from({ length: playerCount }, (_, i) => `Player ${String(i + 1).padStart(2, "0")}`);
  if (await askYesNo("Customize player names?", false)) {
    const raw = await ask(`  Comma-separated names (missing ones are numbered)`, players.slice(0, 3).join(", ") + ", ...");
    const custom = raw.includes("...") ? [] : raw.split(",").map((s) => s.trim()).filter(Boolean);
    players = players.map((p, i) => custom[i] ?? p);
  }

  let totalPurse = 0, basePrice = 0, timer = 0, bidIncrement: Plan["bidIncrement"] = [];
  for (;;) {
    totalPurse = await askInt("Team purse", 10_000, 1, 1_000_000_000);
    basePrice = await askInt("Base price", 100, 1, 1_000_000_000);
    timer = await askInt("Bid timer in seconds", 20, 1, 3600);
    const def = [basePrice, basePrice * 5, basePrice * 10].map((from, i) => `${from}:${[10, 25, 50][i]}`).join(",");
    const rows = parseIncrements(await ask("Bid increments (from-price:increment, comma separated)", def));
    // The application's own validator decides, so these values can never be rejected later.
    const parsed = auctionConfigSchema.safeParse({ totalPurse, basePrice, timer, bidIncrement: rows ?? [], timeline: [], playerOrder: "auto" });
    if (parsed.success && totalPurse >= basePrice * minPlayers) { bidIncrement = parsed.data.bidIncrement; break; }
    console.log("  Invalid auction settings:");
    for (const issue of parsed.success ? [{ message: `Purse must cover at least ${minPlayers} players at the base price (${basePrice * minPlayers})` }] : parsed.error.issues) {
      console.log(`   - ${issue.message}`);
    }
    if (YES) throw new Error("Default auction settings were rejected");
  }

  const password = await ask("Password for all test accounts (min 8 characters)", "Test@1234");
  if (password.length < 8) throw new Error("Password must be at least 8 characters");
  return { tournamentName, teams, players, minPlayers, maxPlayers, totalPurse, basePrice, timer, bidIncrement, password };
}

const step = (msg: string) => console.log(`  • ${msg}`);

async function start(): Promise<void> {
  const active = await sessions().findOne({});
  if (active) {
    console.log(`A test session already exists (created ${active.createdAt.toISOString()}, status: ${active.status}).`);
    console.log("Run `npm run auction-test end` first.");
    process.exitCode = 1;
    return;
  }

  const dbName = mongoose.connection.name;
  console.log(`Database: ${mongoose.connection.host} / ${dbName}`);
  if (process.env.NODE_ENV === "production") {
    const typed = (await rl.question(`NODE_ENV is production. Type the database name (${dbName}) to continue: `)).trim();
    if (typed !== dbName) { console.log("Cancelled."); return; }
  } else if (!YES && !(await askYesNo("Create test data in this database?", true))) {
    console.log("Cancelled.");
    return;
  }

  const plan = await collectPlan();

  // ---- identities (pre-generated so the manifest can list them before anything exists) ----------
  const organizerId = oid();
  const captainIds = plan.teams.map(() => oid());
  const playerIds = plan.players.map(() => oid());
  const tournamentId = oid();
  const requestId = oid();
  const emailOf = (local: string) => `${local}@${EMAIL_DOMAIN}`;
  const organizerEmail = emailOf("test.organizer");
  const captainEmails = plan.teams.map((_, i) => emailOf(`test.captain${i + 1}`));
  const playerEmails = plan.players.map((_, i) => emailOf(`test.player${String(i + 1).padStart(3, "0")}`));
  const allEmails = [organizerEmail, ...captainEmails, ...playerEmails];

  if (await User.exists({ email: { $in: allEmails } })) {
    throw new Error(`Accounts @${EMAIL_DOMAIN} already exist but no test session is recorded. Remove them manually; they are never deleted automatically.`);
  }

  // The manifest comes first: from here on, `end` can clean up whatever got created.
  const manifest: Manifest = {
    _id: oid(), status: "creating", createdAt: new Date(), tournamentId, requestId, organizerId,
    userIds: [organizerId, ...captainIds, ...playerIds], emails: allEmails,
  };
  await sessions().insertOne(manifest);
  process.once("SIGINT", () => {
    console.log("\nInterrupted. Run `npm run auction-test end` to remove what was created so far.");
    process.exit(130);
  });

  console.log("\nCreating test data...");
  const [passwordHash, secureCodeHash] = await Promise.all([bcrypt.hash(plan.password, BCRYPT_ROUNDS), bcrypt.hash("TestCode-1234", BCRYPT_ROUNDS)]);
  const account = (_id: mongoose.Types.ObjectId, username: string, email: string) => ({ _id, username, email, passwordHash, secureCodeHash, role: "user" as const });
  await User.insertMany([
    account(organizerId, "Test Organizer", organizerEmail),
    ...plan.teams.map((t, i) => account(captainIds[i], t.captain, captainEmails[i])),
    ...plan.players.map((name, i) => account(playerIds[i], name, playerEmails[i])),
  ]);
  step(`${allEmails.length} user accounts`);

  // Same documents the owner's "accept request" action creates (request -> draft tournament).
  const now = Date.now();
  await TournamentRequest.create({
    _id: requestId, user_id: organizerId, name: plan.tournamentName, description: MARKER,
    status: "accepted", sendAt: new Date(now), reviewedAt: new Date(now),
  });
  const slug = await generateUniqueSlug(plan.tournamentName, async (c) => (await Tournament.exists({ slug: c })) !== null);
  await Tournament.create({
    _id: tournamentId, name: plan.tournamentName, slug, description: MARKER, organizer_id: organizerId, request_id: requestId,
    status: "draft", visibility: "public",
    contact: { name: "Test Organizer", phone: "+919876543210" },
    teamConfig: { totalTeams: plan.teams.length, minPlayers: plan.minPlayers, maxPlayers: plan.maxPlayers },
    tournament_timeline: { registrationStart: new Date(now - 3_600_000), registrationClose: new Date(now + 30 * 86_400_000) },
  });
  const load = async () => (await Tournament.findById(tournamentId).lean<TournamentDoc>())!;
  const actor = { id: String(organizerId), name: "Test Organizer" };
  step(`tournament "${plan.tournamentName}" (${slug})`);

  await changeTournamentStatus(await load(), "registration_open");
  step("registration opened");

  const register = async (userId: mongoose.Types.ObjectId, name: string, i: number, wantsCaptain: boolean) => {
    const reg = await createRegistration(await load(), String(userId), {
      actualName: name, displayName: name, accountType: i % 3 === 0 ? "star" : "gem",
      contactNumber: `+9198765${String(i).padStart(5, "0")}`, contactCountry: "IN", wantsCaptain,
    });
    await decideRegistration(await load(), String(reg._id), { decision: "accept", response: undefined, isVerified: i % 2 === 0 });
  };
  for (const [i, t] of plan.teams.entries()) await register(captainIds[i], t.captain, i, true);
  for (const [i, name] of plan.players.entries()) await register(playerIds[i], name, plan.teams.length + i, false);
  step(`${plan.teams.length + plan.players.length} registrations submitted and accepted`);

  const created: string[] = [];
  for (const t of plan.teams) created.push((await createTeam(await load(), { name: t.name, shortCode: t.shortCode })).id);
  for (const [i, teamId] of created.entries()) await setCaptain(await load(), teamId, String(captainIds[i]));
  step(`${plan.teams.length} teams with captains`);

  await changeTournamentStatus(await load(), "registration_closed");
  step("registration closed");

  await saveConfig(await load(), {
    totalPurse: plan.totalPurse, basePrice: plan.basePrice, timer: plan.timer, bidIncrement: plan.bidIncrement,
    timeline: [new Date(now + 10 * 60_000).toISOString()], playerOrder: "auto",
  }, actor);
  await saveOrder(await load(), { mode: "auto" }, actor);
  await changeAuctionStatus(await load(), "scheduled", actor);
  step("auction configured, players ordered, auction scheduled");

  const failed = (await getChecklist(await load())).filter((c) => !c.passed && c.key !== "fresh");
  await sessions().updateOne({ _id: manifest._id }, { $set: { status: "ready" } });

  const base = (process.env.FRONTEND_URL ?? "").replace(/\/$/, "");
  console.log("\nReady. Log in on the website with:\n");
  console.log(`  Organizer   ${organizerEmail}`);
  plan.teams.forEach((t, i) => console.log(`  ${t.name.padEnd(12)} ${captainEmails[i]}   (captain: ${t.captain})`));
  console.log(`  Password    ${plan.password}   (same for every test account)`);
  console.log(`\n  Auction page (organizer): ${base}/dashboard/organizer/tournaments/${tournamentId}/auction`);
  console.log(`  Live auction:             ${base}/live/${tournamentId}`);
  console.log("  Open the live page as the organizer and press \"Start auction\"; log in as captains in other browsers/profiles to bid.");
  if (failed.length) console.log(`\nWarning: pre-start checks not passing: ${failed.map((c) => `${c.label} (${c.detail})`).join("; ")}`);
  console.log("\nWhen finished: npm run auction-test end");
}

// ------------------------------------------------------------------------------------------------
// end
// ------------------------------------------------------------------------------------------------
async function end(): Promise<void> {
  const all = await sessions().find({}).toArray();
  if (all.length === 0) {
    console.log("No test session recorded. Nothing to delete.");
    return;
  }
  for (const m of all) {
    console.log(`Removing test session from ${m.createdAt.toISOString()} (status: ${m.status})...`);
    const scope = { tournamentId: m.tournamentId };
    const count: Record<string, number> = {};
    const del = async (label: string, run: Promise<{ deletedCount?: number }>) => { count[label] = (await run).deletedCount ?? 0; };

    // Children first, then the tournament. Every delete is limited by this session's ids.
    await del("bids", Bid.deleteMany(scope));
    await del("auctionAudit", AuctionAudit.deleteMany(scope));
    await del("auctions", Auction.deleteMany(scope));
    await del("playerStatistics", PlayerStatistics.deleteMany(scope));
    await del("standings", Standing.deleteMany(scope));
    await del("matches", Match.deleteMany(scope));
    await del("stages", Stage.deleteMany(scope));
    await del("players", Player.deleteMany(scope));
    await del("registrations", PlayerRegistration.deleteMany(scope));
    await del("teams", Team.deleteMany(scope));
    // The tournament and request must ALSO belong to this session's organizer (double check).
    await del("tournaments", Tournament.deleteMany({ _id: m.tournamentId, organizer_id: m.organizerId, request_id: m.requestId }));
    await del("tournamentRequests", TournamentRequest.deleteMany({ _id: m.requestId, user_id: m.organizerId }));
    await del("notifications", Notification.deleteMany({ recipientId: { $in: m.userIds } }));

    // Users: only accounts this session created (by id AND test e-mail), and only if nothing else refers to them.
    let removedUsers = 0;
    const kept: string[] = [];
    for (const id of m.userIds) {
      const user = await User.findOne({ _id: id, email: { $regex: `@${EMAIL_DOMAIN.replace(/\./g, "\\.")}$` }, role: "user" }).select("email").lean();
      if (!user) continue; // already gone, or not a test account: never touch it
      const used = await Promise.all([
        Tournament.exists({ organizer_id: id }), TournamentRequest.exists({ user_id: id }),
        PlayerRegistration.exists({ userId: id }), Player.exists({ userId: id }), Team.exists({ captainUserId: id }),
      ]);
      if (used.some(Boolean)) { kept.push(user.email); continue; }
      removedUsers += (await User.deleteOne({ _id: id })).deletedCount ?? 0;
    }
    count.users = removedUsers;

    if (kept.length) {
      console.log(`  Kept ${kept.length} account(s) still referenced by other data: ${kept.join(", ")}. Run \`end\` again after removing that data.`);
    } else {
      await sessions().deleteOne({ _id: m._id });
    }
    console.log("  Deleted:", Object.entries(count).map(([k, v]) => `${k}=${v}`).join(", "));
  }
  console.log("Done.");
}

function help(): void {
  console.log(`CricBid auction test data
  npm run auction-test start      create an auction-ready tournament (interactive, Enter = default)
  npm run auction-test end        delete everything the last \`start\` created
  npm run auction-test start -- --yes   accept every default without prompting`);
}

async function main(): Promise<void> {
  const command = process.argv[2];
  if (command !== "start" && command !== "end") return help();
  await connectDB();
  try {
    await (command === "start" ? start() : end());
  } catch (err) {
    console.error(`\nFailed: ${(err as Error).message}`);
    const detail = (err as { errors?: { message: string }[] }).errors;
    detail?.forEach((e) => console.error(`  - ${e.message}`));
    if (command === "start") console.error("Run `npm run auction-test end` to remove anything that was created.");
    process.exitCode = 1;
  } finally {
    rl.close();
    await mongoose.disconnect();
  }
}

void main();
