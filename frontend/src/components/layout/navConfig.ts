import type { AuthUser } from '../../api/auth.ts'

export interface NavItem {
  label: string
  to: string
  end?: boolean
}

export type ShellVariant = 'main' | 'owner' | 'workspace'

// Primary navigation per context. Kept short on purpose: secondary actions live in the account menu.
export function primaryNav(user: AuthUser | null, variant: ShellVariant): NavItem[] {
  if (variant === 'owner') {
    return [
      { label: 'Overview', to: '/owner', end: true },
      { label: 'Tournament requests', to: '/owner/requests' },
      { label: 'All tournaments', to: '/owner/tournaments' },
    ]
  }
  if (variant === 'workspace') return []
  if (!user) return [{ label: 'Tournaments', to: '/', end: true }]
  if (user.role === 'owner') {
    return [
      { label: 'Tournaments', to: '/', end: true },
      { label: 'Admin', to: '/owner' },
    ]
  }
  return [
    { label: 'Tournaments', to: '/', end: true },
    { label: 'My Tournaments', to: '/me/tournaments' },
    { label: 'My Team', to: '/my-team' },
  ]
}

// Secondary account actions (account dropdown on desktop, lower section of the mobile drawer).
export function accountNav(user: AuthUser): NavItem[][] {
  if (user.role === 'owner') {
    return [
      [
        { label: 'Admin overview', to: '/owner', end: true },
        { label: 'Public tournaments', to: '/', end: true },
      ],
      [{ label: 'Settings', to: '/settings' }],
    ]
  }
  return [
    [
      { label: 'Dashboard', to: '/dashboard', end: true },
      { label: 'Organized tournaments', to: '/dashboard/organizer' },
    ],
    [
      { label: 'Request a tournament', to: '/request-tournament' },
      { label: 'My requests', to: '/my-requests' },
    ],
    [{ label: 'Settings', to: '/settings' }],
  ]
}
