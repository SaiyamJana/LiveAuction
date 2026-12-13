import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../context/auth-context.ts'

// Wrap routes that need a logged-in user:
//   <Route element={<ProtectedRoute />}> ...child routes... </Route>
function ProtectedRoute() {
  const { user, loading } = useAuth()
  const location = useLocation()

  if (loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center" aria-busy="true" aria-label="Loading">
        <span className="h-6 w-6 animate-spin rounded-full border-2 border-line border-t-primary" />
      </div>
    )
  }

  if (!user) {
    // Remember where the visitor wanted to go (including the query), so login can send them back.
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
  }

  return <Outlet />
}

export default ProtectedRoute
