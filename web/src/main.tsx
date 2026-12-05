import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'

const MarketMaking = lazy(() => import('./MarketMaking.tsx')
  .then(module => ({ default: module.MarketMaking }))
  .catch((error: unknown) => {
    console.error('Unable to load the market-making dashboard', error)
    return { default: () => <p role="alert" className="p-6">Unable to load the market-making dashboard. Reload to try again.</p> }
  }))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={<p role="status" className="p-6">Loading market simulation…</p>}><MarketMaking /></Suspense>
  </StrictMode>,
)
