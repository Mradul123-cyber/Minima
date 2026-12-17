import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'katex/dist/katex.min.css';
import AskDot from './AskDot';

const root = document.getElementById('root');
if (!root) throw Error('Minima Board root is missing.');
createRoot(root).render(<StrictMode><AskDot /></StrictMode>);
