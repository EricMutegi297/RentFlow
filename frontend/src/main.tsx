import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import RoleDashboardsApp from './RoleDashboardsApp.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RoleDashboardsApp />
  </StrictMode>,
)
