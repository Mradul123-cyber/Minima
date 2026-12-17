import type { KeyboardEvent, PointerEvent } from 'react';
import { useId, useRef, useState } from 'react';
import type { MoleculeModel } from '../core/ask-dot-interactive';

type View = { yaw: number; pitch: number; zoom: number };
type Atom = { x: number; y: number; z: number; r: number; label: string; tone: string };
type Piece =
  | { kind: 'atom'; id: string; depth: number; point: Atom }
  | { kind: 'bond'; id: string; depth: number; from: Atom; to: Atom };

const initial: View = { yaw: -0.52, pitch: 0.28, zoom: 1 };
const tones = ['mint', 'gold', 'ink', 'muted', 'coral'];
const cap = (x: number, a: number, b: number) => Math.min(Math.max(x, a), b);

function project(model: MoleculeModel, { yaw, pitch, zoom }: View): Atom[] {
  const count = model.atoms.length || 1;
  const center = model.atoms.reduce<[number, number, number]>(
    ([x, y, z], { at }) => [x + at[0] / count, y + at[1] / count, z + at[2] / count],
    [0, 0, 0],
  );
  const centered = model.atoms.map(({ at: [x, y, z] }) => [x - center[0], y - center[1], z - center[2]] as const);
  const radius = Math.max(0.000001, ...centered.map(p => Math.hypot(...p)));
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  return model.atoms.map(({ label, tone }, i) => {
    const [x, y, z] = centered[i] ?? [0, 0, 0];
    const turnedX = x * cy + z * sy;
    const turnedZ = z * cy - x * sy;
    const turnedY = y * cp - turnedZ * sp;
    const depth = (y * sp + turnedZ * cp) / radius;
    const perspective = 1 / (1 - depth * 0.22);
    const scale = 96 * zoom * perspective / radius;
    return {
      x: 240 + turnedX * scale, y: 145 - turnedY * scale, z: depth,
      r: (count > 10 ? 14 : 18) * perspective,
      label, tone: tone ?? (i === 0 ? 'gold' : 'mint'),
    };
  });
}

export function PilotMolecule({ model }: { model: MoleculeModel }) {
  const sceneId = useId();
  const [view, setView] = useState<View>(initial);
  const [moving, setMoving] = useState(false);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const points = project(model, view);
  const pieces: Piece[] = points.map((point, i) => ({ kind: 'atom', id: 'atom-' + i, depth: point.z, point }));
  for (const [a, b] of model.bonds) {
    const from = points[a], to = points[b];
    if (from && to) pieces.push({ kind: 'bond', id: 'bond-' + a + '-' + b, depth: (from.z + to.z) / 2 - 0.03, from, to });
  }
  pieces.sort((a, b) => a.depth - b.depth);

  function rotate(dx: number, dy: number) {
    setView(v => ({ ...v, yaw: (v.yaw + dx) % (2 * Math.PI), pitch: (v.pitch + dy) % (2 * Math.PI) }));
  }

  function zoomBy(amount: number) {
    setView(v => ({ ...v, zoom: cap(Math.round((v.zoom + amount) * 100) / 100, 0.7, 1.25) }));
  }

  function key(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 0.36 : 0.15;
    switch (event.key) {
      case 'ArrowLeft': rotate(-step, 0); break;
      case 'ArrowRight': rotate(step, 0); break;
      case 'ArrowUp': rotate(0, -step); break;
      case 'ArrowDown': rotate(0, step); break;
      case '+': case '=': zoomBy(0.1); break;
      case '-': zoomBy(-0.1); break;
      case 'Home': setView(initial); break;
      default: return;
    }
    event.preventDefault();
  }

  function begin(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || drag.current) return;
    const surface = event.currentTarget;
    surface.focus({ preventScroll: true });
    surface.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    setMoving(true);
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const last = drag.current;
    if (!last || last.id !== event.pointerId) return;
    rotate((event.clientX - last.x) * 0.012, (event.clientY - last.y) * 0.012);
    drag.current = { id: last.id, x: event.clientX, y: event.clientY };
  }

  function end(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    setMoving(false);
  }

  return <figure className="mp-interactive mp-molecule">
    <div
      className="mp-interactive-surface mp-molecule-surface"
      role="application"
      aria-label={model.alt + ', interactive 3D model'}
      aria-describedby={sceneId + '-help'}
      tabIndex={0}
      onKeyDown={key}
      onPointerDown={begin}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      style={{ cursor: moving ? 'grabbing' : 'grab', touchAction: 'none', userSelect: 'none' }}
    >
      <svg viewBox="0 0 480 290" aria-hidden="true" width="100%" style={{ display: 'block' }}>
        <defs>
          {tones.map(tone => <radialGradient key={tone} id={sceneId + '-' + tone} cx="30%" cy="26%" r="77%">
            <stop offset="0" stopColor={'color-mix(in srgb, var(--mp-' + tone + ') 38%, white)'}/>
            <stop offset=".56" stopColor={'color-mix(in srgb, var(--mp-' + tone + ') 70%, white)'}/>
            <stop offset="1" stopColor={'color-mix(in srgb, var(--mp-' + tone + ') 70%, #192e27)'}/>
          </radialGradient>)}
          <radialGradient id={sceneId + '-floor'}>
            <stop offset="0" stopColor="#051612" stopOpacity=".38"/>
            <stop offset="1" stopColor="#051612" stopOpacity="0"/>
          </radialGradient>
        </defs>
        <ellipse cx="240" cy="245" rx="137" ry="29" fill={'url(#' + sceneId + '-floor)'}/>
        <g fill="none" stroke="var(--mp-line)" strokeWidth="1">
          <ellipse cx="240" cy="240" rx="158" ry="30"/>
          <ellipse cx="240" cy="240" rx="121" ry="21" strokeDasharray="2 4"/>
        </g>
        <text x="18" y="25" fontSize="10" letterSpacing="2" fontWeight="700" fill="var(--mp-muted)">3D MODEL</text>
        {pieces.map(piece => {
          if (piece.kind === 'bond') {
            const { from, to } = piece;
            const width = 7.4 + (from.z + to.z) * 1.3;
            return <g key={piece.id} strokeLinecap="round" opacity={0.83 + piece.depth * 0.15}>
              <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="var(--mp-edge)" strokeWidth={width + 2.2}/>
              <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="var(--mp-muted)" strokeWidth={width}/>
              <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="var(--mp-body)" strokeWidth={1.3} opacity=".45"/>
            </g>;
          }
          const { point } = piece;
          return <g key={piece.id} data-atom={point.label} opacity={0.92 + point.z * 0.08}>
            <circle cx={point.x} cy={point.y} r={point.r + 1.1} fill="var(--mp-edge)" opacity=".62"/>
            <circle cx={point.x} cy={point.y} r={point.r} fill={'url(#' + sceneId + '-' + point.tone + ')'} stroke="var(--mp-ink)" strokeOpacity=".36"/>
            <text x={point.x} y={point.y} textAnchor="middle" dominantBaseline="central" fill="#11261e" fontWeight="750" fontSize={point.r * 0.85} fontFamily="inherit" pointerEvents="none">
              {point.label}
            </text>
          </g>;
        })}
      </svg>
    </div>
    {model.caption && <figcaption>{model.caption}</figcaption>}
    <div className="mp-interactive-controls">
      <span id={sceneId + '-help'} className="mp-interactive-hint">Drag or use arrow keys to rotate.</span>
      <button type="button" onClick={() => zoomBy(-0.1)} disabled={view.zoom <= 0.7} aria-label="Zoom out 3D model" title="Zoom out">−</button>
      <button type="button" onClick={() => zoomBy(0.1)} disabled={view.zoom >= 1.25} aria-label="Zoom in 3D model" title="Zoom in">+</button>
      <button type="button" onClick={() => setView(initial)} aria-label="Reset 3D view">Reset</button>
    </div>
  </figure>;
}
