import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'

// Each desk is its own chunk so the landing page doesn't download the other.
const App = lazy(() => import('./App.tsx'))
const MarketMaking = lazy(() => import('./MarketMaking.tsx').then(m => ({ default: m.MarketMaking })))

const bondDesk = new URLSearchParams(location.search).get('desk') === 'bonds'
  || ['#price', '#market', '#demand', '#performance'].includes(location.hash)
if (bondDesk) {
  document.title = 'Yubi Bond Desk'
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#132b43')
} else document.documentElement.classList.add('dark')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense>{bondDesk ? <App /> : <MarketMaking />}</Suspense>
  </StrictMode>,
)
