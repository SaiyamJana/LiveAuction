import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/auth-context.ts'
import NotificationBell from '../NotificationBell.tsx'
import { TrophyIcon } from '../ui/icons.tsx'
import AccountMenu from './AccountMenu.tsx'
import MobileNav from './MobileNav.tsx'
import { primaryNav } from './navConfig.ts'
import type { ShellVariant } from './navConfig.ts'

function MenuIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M4 6h16M4 12h16M4 18h16" />
    </svg>
  )
}

const desktopLink = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-3 py-2 text-sm font-medium transition-colors ${isActive ? 'bg-primary-soft text-primary' : 'text-muted hover:bg-surface-2 hover:text-fg'}`

interface AppShellProps {
  variant?: ShellVariant
  // Extra context shown after the logo (e.g. "Admin" or the workspace breadcrumb).
  context?: ReactNode
  children?: ReactNode
}

// The one header used by every layout. Each layout chooses its navigation (variant), so public,
// owner and organizer areas look like one product but show only what belongs to that context.
function AppShell({ variant = 'main', context, children }: AppShellProps) {
  const { user, loading, logout } = useAuth()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [menuOpen, setMenuOpen] = useState(false)
  const items = loading ? [] : primaryNav(user, variant)

  // Close the drawer after every navigation.
  useEffect(() => setMenuOpen(false), [pathname])
  const closeMenu = useCallback(() => setMenuOpen(false), [])

  async function handleLogout() {
    setMenuOpen(false)
    await logout()
    navigate('/', { replace: true })
  }

  return (
    <div className="flex min-h-screen flex-col bg-bg text-fg">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur supports-[backdrop-filter]:bg-surface/85">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-4 sm:px-6">
          <Link to={variant === 'owner' ? '/owner' : '/'} className="flex shrink-0 items-center gap-2 font-bold text-fg">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-fg">
              <TrophyIcon width={18} height={18} />
            </span>
            <span className="hidden text-[15px] sm:inline">Tournament Auction</span>
          </Link>
          {context && <div className="flex min-w-0 items-center">{context}</div>}

          {items.length > 0 && (
            <nav aria-label="Main" className="ml-4 hidden items-center gap-1 lg:flex">
              {items.map((item) => (
                <NavLink key={item.to} to={item.to} end={item.end} className={desktopLink}>
                  {item.label}
                </NavLink>
              ))}
            </nav>
          )}

          <div className="ml-auto flex items-center gap-1 sm:gap-2">
            {!loading && user && <NotificationBell />}
            {!loading && user && (
              <div className="hidden lg:block">
                <AccountMenu user={user} onLogout={() => void handleLogout()} />
              </div>
            )}
            {!loading && !user && (
              <div className="hidden items-center gap-2 lg:flex">
                <Link to="/login" className="rounded-md px-3 py-2 text-sm font-medium text-muted hover:text-fg">
                  Log in
                </Link>
                <Link to="/register" className="rounded-lg bg-primary px-3.5 py-2 text-sm font-medium text-primary-fg hover:bg-primary-hover">
                  Create account
                </Link>
              </div>
            )}
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label="Open menu"
              aria-expanded={menuOpen}
              className="-mr-2 flex h-11 w-11 items-center justify-center rounded-lg text-fg hover:bg-surface-2 lg:hidden"
            >
              <MenuIcon />
            </button>
          </div>
        </div>
      </header>

      <MobileNav open={menuOpen} onClose={closeMenu} items={items} user={user} onLogout={() => void handleLogout()} />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-8">{children ?? <Outlet />}</main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs text-subtle sm:px-6">
          <span>Tournament Auction</span>
          <span>Tournaments, registrations and team auctions in one place</span>
        </div>
      </footer>
    </div>
  )
}

export function MainLayout() {
  return <AppShell variant="main" />
}

export function OwnerLayout() {
  return (
    <AppShell
      variant="owner"
      context={<span className="ml-1 rounded-md border border-line-strong px-2 py-0.5 text-xs font-semibold tracking-wide text-muted uppercase">Admin</span>}
    />
  )
}

// Organizer workspace: the public navigation steps aside; the tournament page renders its own
// header and section tabs. Only a way back and the account controls stay in the top bar.
export function OrganizerWorkspaceLayout() {
  return (
    <AppShell
      variant="workspace"
      context={
        <Link to="/dashboard/organizer" className="ml-1 truncate rounded-md px-2 py-1 text-sm font-medium text-muted hover:bg-surface-2 hover:text-fg">
          <span className="text-subtle">/</span> Organizer workspace
        </Link>
      }
    />
  )
}

export default AppShell
