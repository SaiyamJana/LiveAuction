import { useEffect, useId, useRef, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import type { AuthUser } from '../../api/auth.ts'
import { ChevronDownIcon } from '../ui/icons.tsx'
import { accountNav } from './navConfig.ts'

export function Avatar({ name }: { name: string }) {
  return (
    <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-fg">
      {name.slice(0, 1).toUpperCase()}
    </span>
  )
}

// Desktop account dropdown: secondary actions + logout. Closes on outside click, Escape and navigation.
function AccountMenu({ user, onLogout }: { user: AuthUser; onLogout: () => void }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const menuId = useId()
  const { pathname } = useLocation()

  useEffect(() => setOpen(false), [pathname])

  useEffect(() => {
    if (!open) return
    function onPointerDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        className="flex items-center gap-2 rounded-lg py-1 pr-2 pl-1 text-sm font-medium text-fg hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Avatar name={user.username} />
        <span className="max-w-[9rem] truncate">{user.username}</span>
        <ChevronDownIcon width={16} height={16} className={`text-subtle transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div id={menuId} role="menu" className="absolute right-0 z-40 mt-2 w-64 overflow-hidden rounded-xl border border-line bg-surface shadow-lift animate-fade-in">
          <div className="border-b border-line px-4 py-3">
            <p className="truncate text-sm font-semibold">{user.username}</p>
            <p className="truncate text-xs text-subtle">{user.email}</p>
          </div>
          {accountNav(user).map((group, i) => (
            <div key={i} className="border-b border-line py-1">
              {group.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  role="menuitem"
                  className={({ isActive }) => `block px-4 py-2 text-sm ${isActive ? 'bg-primary-soft font-medium text-primary' : 'text-fg hover:bg-surface-2'}`}
                >
                  {item.label}
                </NavLink>
              ))}
            </div>
          ))}
          <button type="button" role="menuitem" onClick={onLogout} className="block w-full px-4 py-2.5 text-left text-sm text-danger hover:bg-danger-soft">
            Log out
          </button>
        </div>
      )}
    </div>
  )
}

export default AccountMenu
