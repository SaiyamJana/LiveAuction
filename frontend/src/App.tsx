import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom'
import { MainLayout, OrganizerWorkspaceLayout, OwnerLayout } from './components/layout/AppShell.tsx'
import OwnerRoute from './components/OwnerRoute.tsx'
import ProtectedRoute from './components/ProtectedRoute.tsx'
import UserRoute from './components/UserRoute.tsx'
import { AuthProvider } from './context/AuthContext.tsx'
import { ToastProvider } from './components/ui/ToastProvider.tsx'
import Dashboard from './pages/Dashboard.tsx'
import Forbidden from './pages/Forbidden.tsx'
import Login from './pages/Login.tsx'
import MyRequests from './pages/MyRequests.tsx'
import NotFound from './pages/NotFound.tsx'
import Register from './pages/Register.tsx'
import RegisterAsPlayer from './pages/RegisterAsPlayer.tsx'
import RequestTournament from './pages/RequestTournament.tsx'
import ResetPassword from './pages/ResetPassword.tsx'
import Settings from './pages/Settings.tsx'
import OrganizedTournaments from './pages/organizer/MyTournaments.tsx'
import AuctionSetup from './pages/organizer/AuctionSetup.tsx'
import Players from './pages/organizer/Players.tsx'
import Registrations from './pages/organizer/Registrations.tsx'
import Teams from './pages/organizer/Teams.tsx'
import TournamentHome from './pages/organizer/TournamentHome.tsx'
import TournamentOverview from './pages/organizer/TournamentOverview.tsx'
import TournamentSettings from './pages/organizer/TournamentSettings.tsx'
import OwnerDashboard from './pages/owner/OwnerDashboard.tsx'
import OwnerRequests from './pages/owner/OwnerRequests.tsx'
import OwnerTournaments from './pages/owner/OwnerTournaments.tsx'
import MyTournaments from './pages/player/MyTournaments.tsx'
import TournamentList from './pages/public/TournamentList.tsx'
import TournamentTeams from './pages/public/TournamentTeams.tsx'
import LiveAuction from './pages/public/LiveAuction.tsx'
import TournamentPublic from './pages/public/TournamentPublic.tsx'
import MyTeamSelect from './pages/team/MyTeamSelect.tsx'
import TeamDashboard from './pages/team/TeamDashboard.tsx'

// Old links (/tournaments?q=...) keep working: the listing now lives at "/".
function LegacyTournamentsRedirect() {
  const { search } = useLocation()
  return <Navigate to={{ pathname: '/', search }} replace />
}

// Old captain dashboard links point at the shared team dashboard.
function LegacyCaptainRedirect() {
  const { tournamentId = '' } = useParams()
  return <Navigate to={`/my-team/${tournamentId}`} replace />
}

// Layouts:
//   MainLayout               public pages + the signed-in user's account area
//   OrganizerWorkspaceLayout one tournament's management workspace (own header + tabs)
//   OwnerLayout              platform administration
function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <Routes>
          <Route element={<MainLayout />}>
            <Route index element={<TournamentList />} />
            <Route path="tournaments" element={<LegacyTournamentsRedirect />} />
            <Route path="t/:slug" element={<TournamentPublic />} />
            <Route path="t/:slug/teams" element={<TournamentTeams />} />
            <Route path="live/:id" element={<LiveAuction />} />
            <Route path="login" element={<Login />} />
            <Route path="register" element={<Register />} />
            <Route path="reset-password" element={<ResetPassword />} />
            <Route path="forbidden" element={<Forbidden />} />

            <Route element={<ProtectedRoute />}>
              <Route path="dashboard" element={<Dashboard />} />
              <Route path="settings" element={<Settings />} />

              <Route element={<UserRoute />}>
                <Route path="me/tournaments" element={<MyTournaments />} />
                <Route path="my-team" element={<MyTeamSelect />} />
                <Route path="my-team/:tournamentId" element={<TeamDashboard />} />
                <Route path="dashboard/captain/:tournamentId" element={<LegacyCaptainRedirect />} />
                <Route path="request-tournament" element={<RequestTournament />} />
                <Route path="my-requests" element={<MyRequests />} />
                <Route path="t/:slug/register" element={<RegisterAsPlayer />} />
                <Route path="dashboard/organizer" element={<OrganizedTournaments />} />
              </Route>
            </Route>

            <Route path="*" element={<NotFound />} />
          </Route>

          {/* Organizer workspace. The backend decides whether you organize this tournament. */}
          <Route element={<ProtectedRoute />}>
            <Route element={<UserRoute />}>
              <Route element={<OrganizerWorkspaceLayout />}>
                <Route path="dashboard/organizer/tournaments/:id" element={<TournamentHome />}>
                  <Route index element={<TournamentOverview />} />
                  <Route path="registrations" element={<Registrations />} />
                  <Route path="players" element={<Players />} />
                  <Route path="teams" element={<Teams />} />
                  <Route path="auction" element={<AuctionSetup />} />
                  <Route path="settings" element={<TournamentSettings />} />
                </Route>
              </Route>
            </Route>

            {/* Owner administration */}
            <Route element={<OwnerRoute />}>
              <Route element={<OwnerLayout />}>
                <Route path="owner" element={<OwnerDashboard />} />
                <Route path="owner/requests" element={<OwnerRequests />} />
                <Route path="owner/tournaments" element={<OwnerTournaments />} />
              </Route>
            </Route>
          </Route>
        </Routes>
      </ToastProvider>
    </AuthProvider>
  )
}

export default App
