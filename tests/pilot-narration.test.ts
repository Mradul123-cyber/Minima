import assert from 'node:assert/strict';
import test from 'node:test';
import { fallbackNarration, spokenText } from '../src/core/pilot-narration';

const reply = (board: unknown) => 'MINIMA_BOARD_V1\n' + JSON.stringify(board);

test('reads common LaTeX notation as natural speech instead of commands', () => {
  assert.equal(spokenText(String.raw`$f'(x)=\frac{1}{2}x^2 + \sqrt[3]{27}$`),
    'f prime of x equals one half x squared plus cube root of 27');
  assert.equal(spokenText(String.raw`Use \( \frac{a+b}{c} \) and \( x^{-2} \).`), 'Use a plus b over c and x to the power of negative 2.');
  assert.equal(spokenText(String.raw`$\sqrt{x} \geq 0$`), 'square root of x greater than or equal to 0');
  assert.equal(spokenText(String.raw`$E = 2\lambda$`), 'E equals 2 lambda');
  assert.equal(spokenText(String.raw`$f^{\prime}(a)=0$`), 'f prime of a equals 0');
});

test('preserves Devanagari and reads chemical subscripts without guessing names or units', () => {
  assert.equal(spokenText('ध्यान दें: H₂O और Co³⁺ की तुलना करें।'), 'ध्यान दें: H 2 O और Co 3 plus charge की तुलना करें।');
  assert.equal(spokenText(String.raw`$\mathrm{NH}_3$ at 4 units`), 'N H 3 at 4 units');
  assert.equal(spokenText('It stays at 15.'), 'It stays at 15.');
});

test('drops raw transport, code, unknown commands, tag content and link destinations', () => {
  const fence = String.fromCharCode(96).repeat(3);
  const inline = String.fromCharCode(96);
  assert.equal(spokenText('Read [proof](file:///local/path(a(b))) then <span hidden>secret</span> continue.'), 'Read proof then continue.');
  const text = [
    '## **Read this** [diagram](https://example.test/foo(bar))',
    inline + 'debugKey()' + inline,
    fence + 'json',
    '{"secret":"fenced"}',
    fence,
    '~~~svg',
    '<svg>fenced SVG</svg>',
    '~~~',
    '<svg width="12"><text>svg internals</text></svg><b>visible</b> &lt;script&gt;hidden&lt;/script&gt;',
    'The result {"memory":["private label",{"why":"nested"}]} survives.',
    String.raw`Ignore $\unknown{raw command}$ but keep this.`,
    'MINIMA_KG_FINAL_V1',
    '{"answer":"secret profile"}',
  ].join('\n');
  assert.equal(spokenText(text), 'Read this diagram visible The result survives. Ignore but keep this.');
  assert.equal(spokenText('Summary\n' + fence + 'txt\nnever read me'), 'Summary');
  assert.equal(spokenText('A <https://example.test|reference> matters.'), 'A reference matters.');
});

test('reads only visible board areas and binds narration to their anchors', () => {
  const result = fallbackNarration(reply({
    title: 'Keep track', accent: 'of the slope.',
    blocks: [
      { type: 'prose', text: '**First**, read the two secants.' },
      { type: 'math', latex: String.raw`f'(a)=\frac{1}{2}`, caption: 'Tangent slope' },
    ],
    notes: [{ title: 'Check', text: 'This is **not** the height.', tone: 'mint' }],
    diagram: { alt: 'A tangent crossing the axis.', caption: 'Orange slope.',
      shapes: [{ kind: 'path', d: 'M10 20 L30 40', tone: 'ink' }] },
  }));
  assert.deepEqual(result.map(step => step.key), ['title', 'block-0', 'block-1', 'notes', 'visual']);
  assert.match(result[0]?.text ?? '', /Keep track of the slope/);
  assert.match(result[2]?.text ?? '', /f prime of a equals one half/);
  assert.match(result[4]?.text ?? '', /tangent crossing the axis/);
  assert.doesNotMatch(result.map(step => step.text).join(' '), /M10|kind|tone|shapes|latex|\\frac/);
});

test('bounds fallback length and leaves useful notes and visual anchors on long boards', () => {
  const prose = ('This sentence remains understandable. ').repeat(22).trim();
  const steps = fallbackNarration(reply({
    title: 'Try a complicated problem', blocks: Array.from({ length: 8 }, () => ({ type: 'prose', text: 'Each block is short enough.' })),
    notes: [{ title: 'Check', text: 'Keep one reminder.', tone: 'gold' }],
    diagram: { alt: 'A simple axis.', shapes: [{ kind: 'line', from: [0, 0], to: [1, 1], tone: 'ink' }] },
  }));
  assert.equal(steps.length, 10);
  assert.equal(steps.at(-2)?.key, 'notes');
  assert.equal(steps.at(-1)?.key, 'visual');
  const plain = fallbackNarration((prose + ' ').repeat(4));
  assert.ok(plain.length > 1 && plain.length <= 10);
  assert.ok(plain.every(step => step.text.length <= 1000 && step.text.endsWith('.')));
  assert.equal(fallbackNarration('{"private":"not a board","memory":"never vocalize"}').length, 0);
});
