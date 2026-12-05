import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'

// Each desk is its own chunk so the landing page doesn't download the other.
const App = lazy(() => import('./App.tsx'))
const MarketMaking = lazy(() => import('./MarketMaking.tsx')
  .then(m => ({ default: m.MarketMaking }))
  .catch((error: unknown) => {
    console.error('Unable to load the market-making dashboard', error)
    return { default: () => <p role="alert" className="p-6">Unable to load the market-making dashboard. Reload to try again.</p> }
  }))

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
