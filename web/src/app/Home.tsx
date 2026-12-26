import { Navigate } from 'react-router'
import { DashboardPage } from '@/features/dashboard/DashboardPage'
import { useMeContext } from '@/lib/access'

/** Platform administrators belong to no business: their home is the business list. */
export function Home() {
  const { data } = useMeContext()
  if (data && !data.tenant) return <Navigate to="/platform/tenants" replace />
  return <DashboardPage />
}
