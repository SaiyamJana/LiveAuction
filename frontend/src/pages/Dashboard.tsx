import { Link, Navigate } from 'react-router-dom'
import PageHeader from '../components/layout/PageHeader.tsx'
import { ArrowRightIcon, InboxIcon, PlusIcon, SettingsIcon, TrophyIcon, UsersIcon } from '../components/ui/icons.tsx'
import { useAuth } from '../context/auth-context.ts'

const LINKS = [
  { to: '/me/tournaments', icon: TrophyIcon, title: 'My Tournaments', text: 'Tournaments you registered for and your status in each.' },
  { to: '/my-team', icon: UsersIcon, title: 'My Team', text: 'Your team, squad and purse in each tournament.' },
  { to: '/dashboard/organizer', icon: SettingsIcon, title: 'Organized tournaments', text: 'Manage registrations, players, teams and settings.' },
  { to: '/request-tournament', icon: PlusIcon, title: 'Request a tournament', text: 'Ask the platform owner for permission to organize one.' },
  { to: '/my-requests', icon: InboxIcon, title: 'My requests', text: 'Track decisions or withdraw a pending request.' },
]

// Account overview for normal users. The owner has its own admin overview.
function Dashboard() {
  const { user } = useAuth()
  if (user?.role === 'owner') return <Navigate to="/owner" replace />

  return (
    <section>
      <PageHeader title={`Welcome, ${user?.username ?? ''}`} description={`Signed in as ${user?.email ?? ''}`} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {LINKS.map(({ to, icon: Icon, title, text }) => (
          <Link key={to} to={to} className="group flex gap-4 rounded-xl border border-line bg-surface p-5 shadow-card transition-colors hover:border-primary/40">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
              <Icon width={20} height={20} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center justify-between font-semibold">
                {title}
                <ArrowRightIcon width={16} height={16} className="text-subtle transition-transform group-hover:translate-x-0.5" />
              </span>
              <span className="mt-1 block text-sm text-muted">{text}</span>
            </span>
          </Link>
        ))}
      </div>
    </section>
  )
}

export default Dashboard
