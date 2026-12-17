import book from './assets/minima-board-book.webp';

export function WelcomeArt() {
  return <div className="mp-doodles" aria-hidden="true">
    <svg className="mp-doodle atom" viewBox="0 0 250 210"><g transform="translate(110 105) rotate(-14)">
      <ellipse rx="86" ry="30"/><ellipse rx="84" ry="29" transform="rotate(57)"/><ellipse rx="83" ry="29" transform="rotate(-61)"/>
      <g fill="var(--mp-gold)" stroke="none"><circle r="9"/><circle cx="-69" cy="-17" r="5"/><circle cx="29" cy="-68" r="5"/><circle cx="50" cy="67" r="5"/></g>
    </g><path d="M32 37l3-18m-11 7 17 4M196 142l11 9m-10 1 10-10M206 48q2 15 13 17-13 2-13 17-2-16-11-17 11-2 11-17Z"/></svg>
    <svg className="mp-doodle parabola" viewBox="0 0 250 200"><g transform="rotate(-7 127 106)">
      <path d="M15 141Q135 137 224 141l-12-7m12 7-11 6M106 180l2-161-7 12m7-12 5 12M31 37Q107 243 183 37"/>
      <path d="M164 82v58M164 82h-57" strokeDasharray="5 6"/><circle cx="164" cy="82" r="4" fill="var(--mp-gold)"/>
      <text x="170" y="106">y = x&#178;</text><text x="218" y="164">x</text><text x="83" y="37">y</text>
    </g></svg>
    <svg className="mp-doodle triangle" viewBox="0 0 260 196"><g transform="rotate(9 130 98)">
      <path d="M32 144Q105 81 196 26l-1 119Q113 142 32 144Zm0-2 166-114m-3 99h-18v17"/>
      <path d="M68 117Q80 127 80 143" stroke="var(--mp-gold)"/>
      <text x="88" y="137">&#952;</text><text x="205" y="91">a</text><text x="112" y="168">b</text><text x="95" y="75">c</text>
    </g></svg>
    <svg className="mp-doodle flask" viewBox="0 0 250 220"><g transform="translate(22 5) rotate(13 100 110)">
      <path d="M88 53l-2 47-49 72q-8 17 9 18h115q18 0 10-17l-50-74 1-46M83 51q-10-9 3-11l38 1q10 0 5 10-23 4-46 0Z"/>
      <path d="M66 130q19-11 38-2t36-1l31 47q7 16-11 16H45q-17 0-8-18Z" fill="currentColor" fillOpacity=".12"/>
      <circle cx="112" cy="148" r="6"/><circle cx="82" cy="155" r="4"/><circle cx="137" cy="166" r="3"/><circle cx="98" cy="108" r="4.5"/><circle cx="116" cy="19" r="5"/><circle cx="93" cy="29" r="3"/>
    </g></svg>
  </div>;
}
export function WelcomeHeading() {
  return <><div className="mp-book" aria-hidden="true"><img src={book} alt="" draggable={false}/>
    <svg viewBox="0 0 350 160">
      <g fill="var(--mp-gold)"><path d="M51 65Q54 45 65 43Q54 41 53 25Q49 41 39 43Q50 45 51 65ZM300 94Q302 80 313 78Q302 76 301 61Q298 75 289 77Q298 80 300 94ZM132 15Q131 23 124 25Q131 26 131 35Q133 27 139 26Q133 24 132 15Z"/></g>
      <g strokeLinecap="round" strokeWidth="2.7" stroke="var(--mp-gold)" fill="none"><path d="M67 78l-17-9m16-3-5-7M279 47l18-14M285 54l11-3M158 29l-6-14m18 9 1-19m8 23 9-13"/></g>
      <g fill="var(--mp-mint)"><circle cx="312" cy="31" r="2.6"/><circle cx="73" cy="24" r="2.6"/><path d="M48 101q-1 11-9 12 8 1 9 13 0-12 8-13-7-2-8-12"/></g>
    </svg>
  </div><h1>What are we learning <em>today?<svg aria-hidden="true" viewBox="0 0 160 19" preserveAspectRatio="none"><path fill="currentColor" d="M1 14Q35 0 101 3Q129 3 158 8L150 9Q102 4 54 9Q28 12 3 17Z"/><path d="M36 14Q83 4 145 10" fill="none" stroke="currentColor" strokeWidth="1.9"/></svg></em></h1></>;
}
