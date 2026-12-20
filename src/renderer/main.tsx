import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'katex/dist/katex.min.css';
import AskDot from './AskDot';
import { lazy, Suspense } from 'react';

const DesktopCompanion = lazy(() => import('./DesktopCompanion'));

const root = document.getElementById('root');
if (!root) throw Error('Minima Board root is missing.');
const view = new URLSearchParams(location.search).get('view');
createRoot(root).render(<StrictMode>{view === 'minima-goku' || view === 'minima-dock'
  ? <Suspense fallback={null}><DesktopCompanion dock={view === 'minima-dock'}/></Suspense>
  : <AskDot />}</StrictMode>);
