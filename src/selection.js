import { boundsFromPoints, clamp, normalizeBounds } from './composition.js';

/** Close a finger-drawn outline and store it relative to its tracking bounds. */
export function finalizeLasso(points, { frameAspect = 1 } = {}) {
  if (!points.length) return null;
  const clean = points.map(({ x, y }) => ({ x: clamp(x), y: clamp(y) }));
  if (clean.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) return null;
  const xs = clean.map(({ x }) => x), ys = clean.map(({ y }) => y);
  const spread = Math.hypot(
    (Math.max(...xs) - Math.min(...xs)) * Math.max(1, frameAspect),
    (Math.max(...ys) - Math.min(...ys)) * Math.max(1, 1 / frameAspect),
  );
  if (spread < .035) {
    return { bounds: boundsFromPoints([clean[0]]), outline: ellipseOutline(), isLasso: false };
  }
  let area = 0;
  for (let i = 0; i < clean.length; i++) {
    const a = clean[i], b = clean[(i + 1) % clean.length];
    area += a.x * b.y - b.x * a.y;
  }
  if (Math.abs(area / 2) < .0008) return null;
  const bounds = boundsFromPoints(clean, undefined, { minWidth: .035, minHeight: .035 });
  const outline = [];
  for (let i = 0; i < clean.length; i++) {
    const p = clean[i], last = outline.at(-1);
    const relative = { x: (p.x - bounds.x) / bounds.width, y: (p.y - bounds.y) / bounds.height };
    if (!last || Math.hypot(relative.x - last.x, relative.y - last.y) > .015 || i === clean.length - 1) outline.push(relative);
  }
  outline.push({ ...outline[0] });
  return { bounds, outline, isLasso: true };
}

export function ellipseOutline() {
  return Array.from({ length: 49 }, (_, i) => ({
    x: .5 + .5 * Math.cos(i / 48 * Math.PI * 2),
    y: .5 + .5 * Math.sin(i / 48 * Math.PI * 2),
  }));
}

/** Targets remain fixed in viewfinder coordinates while the subject moves. */
export function fitTarget(point, subjectBounds) {
  const bounds = normalizeBounds(subjectBounds);
  return {
    x: clamp(point.x, bounds.width / 2, 1 - bounds.width / 2),
    y: clamp(point.y, bounds.height / 2, 1 - bounds.height / 2),
  };
}

export function placeOutline(outline, bounds) {
  return outline.map(({ x, y }) => ({ x: bounds.x + x * bounds.width, y: bounds.y + y * bounds.height }));
}
