export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type Rect = Point & Size;
export const GOKU = { width: 60, height: 140 };
// Includes transparent space around the 624 × 50 dock for its shadow.
export const PANEL = { width: 644, height: 74 };
export const EDGE = 12;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(v, Math.max(a, b)));
export function fit(p: Point, s: Size, a: Rect, gap = EDGE): Rect {
  s = {width: Math.max(1, Math.min(s.width, a.width)), height: Math.max(1, Math.min(s.height, a.height))};
  const gx = a.width >= s.width + gap * 2 ? gap : 0;
  const gy = a.height >= s.height + gap * 2 ? gap : 0;
  return { ...s, x: Math.round(clamp(p.x, a.x + gx, a.x + a.width - s.width - gx)),
    y: Math.round(clamp(p.y, a.y + gy, a.y + a.height - s.height - gy)) };
}
export function panelNear(orb: Rect, s: Size, a: Rect): Rect {
  s = {...s, width: Math.max(1, Math.min(s.width, a.width)), height: Math.max(1, Math.min(s.height, a.height))};
  const gap = 0;
  const left = orb.x - a.x;
  const right = a.x + a.width - orb.x - orb.width;
  if (Math.max(left, right) >= s.width + gap + EDGE) {
    return fit({ x: left > right ? orb.x - s.width - gap : orb.x + orb.width + gap,
      y: orb.y + (orb.height + PANEL.height) / 2 - s.height + 6 }, s, a);
  }
  const above = orb.y - a.y;
  const below = a.y + a.height - orb.y - orb.height;
  return fit({ x: orb.x + (orb.width - s.width) / 2,
    y: above > below ? orb.y - s.height - gap : orb.y + orb.height + gap }, s, a);
}
export function roundedShape(s: Size, r: number, inset = 0): Rect[] {
  const width = s.width - inset * 2, height = s.height - inset * 2;
  const radius = Math.min(r, width / 2, height / 2);
  const rects: Rect[] = [];
  for (let y = 0; y < height; y += 2) {
    const dy = Math.max(radius - (y + 1), y + 1 - (height - radius), 0);
    const dx = Math.ceil(radius - Math.sqrt(Math.max(0, radius * radius - dy * dy)));
    rects.push({ x: inset + dx, y: inset + y, width: width - dx * 2, height: Math.min(2,height-y) });
  }
  return rects.filter((v) => v.width > 0);
}
export function hit(p: Point, shape: readonly Rect[]): boolean {
  return shape.some(r=>p.x >= r.x && p.x < r.x+r.width && p.y >= r.y && p.y < r.y+r.height);
}

export const GOKU_SHAPE: Rect[] = [{"x":26,"y":1,"width":6,"height":1},{"x":26,"y":2,"width":8,"height":1},{"x":15,"y":3,"width":20,"height":1},{"x":15,"y":4,"width":21,"height":1},{"x":15,"y":5,"width":22,"height":1},{"x":15,"y":6,"width":22,"height":1},{"x":15,"y":7,"width":23,"height":1},{"x":15,"y":8,"width":23,"height":1},{"x":16,"y":9,"width":23,"height":1},{"x":17,"y":10,"width":22,"height":1},{"x":11,"y":11,"width":28,"height":1},{"x":9,"y":12,"width":30,"height":1},{"x":8,"y":13,"width":31,"height":1},{"x":7,"y":14,"width":35,"height":1},{"x":6,"y":15,"width":37,"height":1},{"x":6,"y":16,"width":41,"height":1},{"x":6,"y":17,"width":41,"height":1},{"x":6,"y":18,"width":42,"height":1},{"x":6,"y":19,"width":43,"height":1},{"x":9,"y":20,"width":41,"height":1},{"x":8,"y":21,"width":42,"height":1},{"x":7,"y":22,"width":43,"height":1},{"x":6,"y":23,"width":44,"height":1},{"x":5,"y":24,"width":45,"height":1},{"x":5,"y":25,"width":46,"height":1},{"x":4,"y":26,"width":47,"height":1},{"x":4,"y":27,"width":47,"height":1},{"x":4,"y":28,"width":47,"height":1},{"x":4,"y":29,"width":47,"height":1},{"x":4,"y":30,"width":47,"height":1},{"x":4,"y":31,"width":44,"height":1},{"x":10,"y":32,"width":37,"height":1},{"x":9,"y":33,"width":38,"height":1},{"x":9,"y":34,"width":38,"height":1},{"x":9,"y":35,"width":36,"height":1},{"x":9,"y":36,"width":35,"height":1},{"x":9,"y":37,"width":34,"height":1},{"x":9,"y":38,"width":34,"height":1},{"x":9,"y":39,"width":5,"height":1},{"x":16,"y":39,"width":26,"height":1},{"x":16,"y":40,"width":27,"height":1},{"x":16,"y":41,"width":30,"height":1},{"x":16,"y":42,"width":32,"height":1},{"x":15,"y":43,"width":33,"height":1},{"x":14,"y":44,"width":35,"height":1},{"x":14,"y":45,"width":36,"height":1},{"x":14,"y":46,"width":36,"height":1},{"x":14,"y":47,"width":37,"height":1},{"x":14,"y":48,"width":38,"height":1},{"x":14,"y":49,"width":38,"height":1},{"x":14,"y":50,"width":39,"height":1},{"x":14,"y":51,"width":40,"height":1},{"x":14,"y":52,"width":40,"height":1},{"x":15,"y":53,"width":40,"height":1},{"x":15,"y":54,"width":40,"height":1},{"x":16,"y":55,"width":40,"height":1},{"x":17,"y":56,"width":39,"height":1},{"x":18,"y":57,"width":38,"height":1},{"x":18,"y":58,"width":38,"height":1},{"x":19,"y":59,"width":37,"height":1},{"x":19,"y":60,"width":37,"height":1},{"x":20,"y":61,"width":36,"height":1},{"x":20,"y":62,"width":36,"height":1},{"x":20,"y":63,"width":36,"height":1},{"x":21,"y":64,"width":34,"height":1},{"x":22,"y":65,"width":30,"height":1},{"x":23,"y":66,"width":25,"height":1},{"x":23,"y":67,"width":26,"height":1},{"x":22,"y":68,"width":27,"height":1},{"x":22,"y":69,"width":27,"height":1},{"x":22,"y":70,"width":27,"height":1},{"x":21,"y":71,"width":29,"height":1},{"x":21,"y":72,"width":29,"height":1},{"x":21,"y":73,"width":29,"height":1},{"x":20,"y":74,"width":30,"height":1},{"x":20,"y":75,"width":30,"height":1},{"x":20,"y":76,"width":30,"height":1},{"x":20,"y":77,"width":31,"height":1},{"x":19,"y":78,"width":32,"height":1},{"x":19,"y":79,"width":32,"height":1},{"x":19,"y":80,"width":32,"height":1},{"x":19,"y":81,"width":32,"height":1},{"x":18,"y":82,"width":33,"height":1},{"x":18,"y":83,"width":33,"height":1},{"x":18,"y":84,"width":33,"height":1},{"x":17,"y":85,"width":34,"height":1},{"x":17,"y":86,"width":34,"height":1},{"x":17,"y":87,"width":34,"height":1},{"x":17,"y":88,"width":34,"height":1},{"x":16,"y":89,"width":35,"height":1},{"x":16,"y":90,"width":35,"height":1},{"x":15,"y":91,"width":36,"height":1},{"x":15,"y":92,"width":36,"height":1},{"x":15,"y":93,"width":36,"height":1},{"x":15,"y":94,"width":36,"height":1},{"x":15,"y":95,"width":36,"height":1},{"x":14,"y":96,"width":37,"height":1},{"x":14,"y":97,"width":37,"height":1},{"x":13,"y":98,"width":38,"height":1},{"x":13,"y":99,"width":38,"height":1},{"x":13,"y":100,"width":38,"height":1},{"x":12,"y":101,"width":39,"height":1},{"x":12,"y":102,"width":39,"height":1},{"x":11,"y":103,"width":40,"height":1},{"x":10,"y":104,"width":42,"height":1},{"x":10,"y":105,"width":42,"height":1},{"x":10,"y":106,"width":42,"height":1},{"x":10,"y":107,"width":42,"height":1},{"x":10,"y":108,"width":42,"height":1},{"x":10,"y":109,"width":42,"height":1},{"x":10,"y":110,"width":42,"height":1},{"x":10,"y":111,"width":42,"height":1},{"x":10,"y":112,"width":42,"height":1},{"x":10,"y":113,"width":42,"height":1},{"x":11,"y":114,"width":40,"height":1},{"x":11,"y":115,"width":39,"height":1},{"x":11,"y":116,"width":38,"height":1},{"x":11,"y":117,"width":20,"height":1},{"x":33,"y":117,"width":16,"height":1},{"x":11,"y":118,"width":18,"height":1},{"x":33,"y":118,"width":16,"height":1},{"x":11,"y":119,"width":16,"height":1},{"x":34,"y":119,"width":15,"height":1},{"x":11,"y":120,"width":16,"height":1},{"x":34,"y":120,"width":15,"height":1},{"x":11,"y":121,"width":15,"height":1},{"x":34,"y":121,"width":15,"height":1},{"x":11,"y":122,"width":15,"height":1},{"x":34,"y":122,"width":16,"height":1},{"x":11,"y":123,"width":15,"height":1},{"x":34,"y":123,"width":16,"height":1},{"x":11,"y":124,"width":14,"height":1},{"x":35,"y":124,"width":16,"height":1},{"x":10,"y":125,"width":15,"height":1},{"x":35,"y":125,"width":16,"height":1},{"x":10,"y":126,"width":15,"height":1},{"x":35,"y":126,"width":18,"height":1},{"x":10,"y":127,"width":14,"height":1},{"x":35,"y":127,"width":19,"height":1},{"x":9,"y":128,"width":15,"height":1},{"x":35,"y":128,"width":21,"height":1},{"x":9,"y":129,"width":15,"height":1},{"x":35,"y":129,"width":22,"height":1},{"x":9,"y":130,"width":15,"height":1},{"x":35,"y":130,"width":22,"height":1},{"x":8,"y":131,"width":16,"height":1},{"x":35,"y":131,"width":22,"height":1},{"x":8,"y":132,"width":16,"height":1},{"x":35,"y":132,"width":22,"height":1},{"x":8,"y":133,"width":16,"height":1},{"x":35,"y":133,"width":22,"height":1},{"x":8,"y":134,"width":16,"height":1},{"x":35,"y":134,"width":22,"height":1},{"x":8,"y":135,"width":16,"height":1},{"x":36,"y":135,"width":21,"height":1},{"x":8,"y":136,"width":16,"height":1},{"x":43,"y":136,"width":14,"height":1},{"x":9,"y":137,"width":14,"height":1},{"x":48,"y":137,"width":6,"height":1},{"x":10,"y":138,"width":12,"height":1}];
