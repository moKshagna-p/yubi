import { lazy, Suspense } from 'react'

const MarketMaking = lazy(() => import('../features/market-making/MarketMaking.tsx')
  .then(module => ({ default: module.MarketMaking }))
  .catch((error: unknown) => {
    console.error('Unable to load the market-making dashboard', error)
    return { default: () => <p role="alert" className="p-6">Unable to load the market-making dashboard. Reload to try again.</p> }
  }))

export default function App() {
  return <Suspense fallback={<p role="status" className="p-6">Loading market simulation…</p>}><MarketMaking /></Suspense>
}
