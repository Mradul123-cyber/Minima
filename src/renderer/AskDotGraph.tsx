import { useId, useState } from 'react';
import type { GraphModel } from '../core/ask-dot-interactive';

const X0 = 66;
const X1 = 458;
const Y0 = 24;
const Y1 = 228;
const SAMPLES = 192;

function polynomial(coefficients: number[], x: number) {
  return coefficients.reduceRight((value, coefficient) => value * x + coefficient, 0);
}

function derivative(coefficients: number[], x: number) {
  let value = 0;
  for (let i = coefficients.length - 1; i > 0; i--) {
    value = value * x + i * (coefficients[i] ?? 0);
  }
  return value;
}

function numberLabel(value: number) {
  if (value === 0) return '0';
  const magnitude = Math.abs(value);
  return magnitude >= 1e5 || magnitude < .001 ? value.toExponential(2) : String(Number(value.toPrecision(4)));
}

export function PilotGraph({ model }: { model: GraphModel }) {
  const id = useId();
  const [low, high] = model.domain;
  const extent = high - low;
  const initial = Math.min(high, Math.max(low, model.cursor ?? (low + extent / 2)));
  const [selection, setSelection] = useState<number>();
  const x = Math.min(high, Math.max(low, selection ?? initial));
  const y = polynomial(model.coefficients, x);
  const slope = derivative(model.coefficients, x);
  const samples = Array.from({ length: SAMPLES + 1 }, (_, index) => {
    const sampleX = low + extent * index / SAMPLES;
    return { x: sampleX, y: polynomial(model.coefficients, sampleX) };
  });
  // Give the curve breathing room, including constant functions, without
  // expanding the scale to include zero when the requested window is far away.
  const minY = Math.min(y, ...samples.map(sample => sample.y));
  const maxY = Math.max(y, ...samples.map(sample => sample.y));
  const pad = (maxY - minY || Math.max(1, Math.abs(minY) * .04)) * .1;
  const bottom = minY - pad;
  const top = maxY + pad;
  const px = (value: number) => X0 + (value - low) / extent * (X1 - X0);
  const py = (value: number) => Y1 - (value - bottom) / (top - bottom) * (Y1 - Y0);
  const path = samples.map((sample, index) => (index ? 'L' : 'M') + px(sample.x) + ' ' + py(sample.y)).join(' ');
  const xMarks = Array.from({ length: 5 }, (_, index) => low + extent * index / 4);
  const yMarks = Array.from({ length: 5 }, (_, index) => bottom + (top - bottom) * index / 4);
  const pointer = { x: px(x), y: py(y) };
  const xAxisY = bottom <= 0 && top >= 0 ? py(0) : Y1;
  const yAxisX = low <= 0 && high >= 0 ? px(0) : X0;
  // A tangent can extend far beyond the selected y window. Restrict its
  // x endpoints to that window before projecting instead of drawing huge lines.
  const intersections = slope === 0 ? [low, high] : [
    x + (bottom - y) / slope,
    x + (top - y) / slope,
  ];
  const left = Math.max(low, Math.min(...intersections));
  const right = Math.min(high, Math.max(...intersections));

  return <figure className="mp-interactive mp-interactive-graph" aria-label="Interactive graph">
    <svg className="mp-interactive-surface" viewBox="0 0 480 265" role="img" aria-label={model.alt}>
      <defs>
        <clipPath id={id + '-clip'}><rect x={X0} y={Y0} width={X1 - X0} height={Y1 - Y0}/></clipPath>
        <linearGradient id={id + '-shade'} x2="0" y2="1">
          <stop stopColor="var(--mp-mint)" stopOpacity=".18"/>
          <stop offset="100%" stopColor="var(--mp-mint)" stopOpacity=".01"/>
        </linearGradient>
      </defs>
      <rect x={X0} y={Y0} width={X1 - X0} height={Y1 - Y0} rx="3" fill="var(--mp-chip)" stroke="var(--mp-line)"/>
      <g aria-hidden="true" fontSize="12" fill="var(--mp-muted)">
        {xMarks.map(mark => <g key={mark}>
          <path d={'M' + px(mark) + ' ' + Y0 + 'V' + Y1} stroke="var(--mp-line)"/>
          <text x={px(mark)} y={Y1 + 19} textAnchor="middle">{numberLabel(mark)}</text>
        </g>)}
        {yMarks.map(mark => <g key={mark}>
          <path d={'M' + X0 + ' ' + py(mark) + 'H' + X1} stroke="var(--mp-line)"/>
          <text x={X0 - 8} y={py(mark) + 4} textAnchor="end">{numberLabel(mark)}</text>
        </g>)}
        <text x={X1} y={Y0 - 9} textAnchor="end" fill="var(--mp-mint)">y = f(x)</text>
        <text x={X1 + 11} y={Y1 + 16}>x</text>
        <path d={'M' + X0 + ' ' + xAxisY + 'H' + X1 + 'M' + yAxisX + ' ' + Y0 + 'V' + Y1}
          stroke="var(--mp-muted)" strokeOpacity=".48" fill="none"/>
      </g>
      <g clipPath={'url(#' + id + '-clip)'}>
        <path d={path + ' L' + X1 + ' ' + Y1 + ' H' + X0 + 'Z'} fill={'url(#' + id + '-shade)'}/>
        <path d={path} fill="none" stroke="var(--mp-mint)" strokeWidth="3" strokeLinejoin="round"/>
        <path d={'M' + pointer.x + ' ' + pointer.y + ' V' + Y1 + 'M' + pointer.x + ' ' + pointer.y + ' H' + X0}
          stroke="var(--mp-muted)" strokeOpacity=".7" strokeDasharray="4 5" fill="none"/>
        {model.showTangent && left < right && <line x1={px(left)} y1={py(y + slope * (left - x))}
          x2={px(right)} y2={py(y + slope * (right - x))} stroke="var(--mp-gold)" strokeWidth="2" strokeDasharray="7 5"/>}
      </g>
      <circle cx={pointer.x} cy={pointer.y} r="7" fill="var(--mp-gold)" fillOpacity=".23"/>
      <circle cx={pointer.x} cy={pointer.y} r="4" fill="var(--mp-gold)" stroke="var(--mp-board)" strokeWidth="1.4"/>
    </svg>
    <div className="mp-interactive-controls">
      <label htmlFor={id + '-position'}>Move along graph</label>
      <input id={id + '-position'} type="range" min={low} max={high}
        step={extent / 400} value={x} onChange={event => setSelection(event.currentTarget.valueAsNumber)}/>
      <button type="button" onClick={() => setSelection(undefined)}>Reset graph</button>
      <output aria-label="Graph values" htmlFor={id + '-position'}>
        x = {numberLabel(x)} · y = {numberLabel(y)}
        {model.showTangent && ' · slope = ' + numberLabel(slope)}
      </output>
    </div>
    {model.caption && <figcaption className="mp-interactive-hint">{model.caption}</figcaption>}
  </figure>;
}