import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router'
import { routes } from './app/router'
import { applyStoredStyle, applyStoredTheme } from './lib/theme'
import { queryClient } from './lib/queryClient'
import '@fontsource-variable/commissioner'
import '@fontsource-variable/schibsted-grotesk'
import '@fontsource-variable/source-code-pro'
import './index.css'

applyStoredTheme()
applyStoredStyle()

const router = createBrowserRouter(routes)

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root element')

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
)
