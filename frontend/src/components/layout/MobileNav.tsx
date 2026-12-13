import { useEffect } from 'react'
import { Link, NavLink } from 'react-router-dom'
import type { AuthUser } from '../../api/auth.ts'
import { XIcon } from '../ui/icons.tsx'
import { Avatar } from './AccountMenu.tsx'
import { accountNav } from './navConfig.ts'
import type { NavItem } from './navConfig.ts'

interface MobileNavProps {
  open: boolean
  onClose: () => void
  items: NavItem[]
  user: AuthUser | null
  onLogout: () => void
  title?: string
}

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `flex min-h-11 items-center rounded-lg px-3 text-[15px] ${isActive ? 'bg-primary-soft font-semibold text-primary' : 'text-fg hover:bg-surface-2'}`

// Slide-out drawer for small screens. The parent closes it on every navigation.
function MobileNav({ open, onClose, items, user, onLogout, title = 'Menu' }: MobileNavProps) {
  useEffect(() => {
    if (!open) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKeyDown = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = previous
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, onClose])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-overlay animate-fade-in" onClick={onClose} />
      <nav className="absolute inset-y-0 right-0 flex w-[min(20rem,88vw)] flex-col bg-surface shadow-lift animate-drawer-in">
        <div className="flex h-14 items-center justify-between border-b border-line px-4">
          <span className="text-sm font-semibold">{title}</span>
          <button type="button" onClick={onClose} aria-label="Close menu" className="-mr-2 flex h-11 w-11 items-center justify-center rounded-lg text-muted hover:bg-surface-2">
            <XIcon />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-3">
          {items.length > 0 && (
            <div className="space-y-0.5">
              {items.map((item) => (
                <NavLink key={item.to} to={item.to} end={item.end} className={linkClass}>
                  {item.label}
                </NavLink>
              ))}
            </div>
          )}

          {user ? (
            <>
              <div className="mt-4 flex items-center gap-3 border-t border-line px-3 pt-4">
                <Avatar name={user.username} />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{user.username}</p>
                  <p className="truncate text-xs text-subtle">{user.email}</p>
                </div>
              </div>
              {accountNav(user).map((group, i) => (
                <div key={i} className="mt-2 space-y-0.5 border-t border-line pt-2">
                  {group.map((item) => (
                    <NavLink key={item.to} to={item.to} end={item.end} className={linkClass}>
                      {item.label}
                    </NavLink>
                  ))}
                </div>
              ))}
            </>
          ) : (
            <div className="mt-4 grid gap-2 border-t border-line pt-4">
              <Link to="/login" className="flex min-h-11 items-center justify-center rounded-lg border border-line-strong text-sm font-medium">
                Log in
              </Link>
              <Link to="/register" className="flex min-h-11 items-center justify-center rounded-lg bg-primary text-sm font-medium text-primary-fg">
                Create account
              </Link>
            </div>
          )}
        </div>

        {user && (
          <div className="border-t border-line p-3">
            <button type="button" onClick={onLogout} className="flex min-h-11 w-full items-center justify-center rounded-lg text-sm font-medium text-danger hover:bg-danger-soft">
              Log out
            </button>
          </div>
        )}
      </nav>
    </div>
  )
}

export default MobileNav
