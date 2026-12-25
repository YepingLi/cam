import test from 'node:test';
import assert from 'node:assert/strict';
import { finalizeLasso, fitTarget, placeOutline } from '../src/selection.js';

function circle(cx, cy, rx, ry) {
  return Array.from({ length: 65 }, (_, i) => ({ x: cx + rx * Math.cos(i / 64 * Math.PI * 2), y: cy + ry * Math.sin(i / 64 * Math.PI * 2) }));
}

test('a hand-drawn circle becomes a closed outline that follows its subject', () => {
  const selected = finalizeLasso(circle(.3, .4, .1, .15));
  assert.equal(selected.isLasso, true);
  assert.deepEqual(selected.outline[0], selected.outline.at(-1));
  assert.ok(Math.abs(selected.bounds.x - .2) < 1e-9);
  assert.ok(Math.abs(selected.bounds.height - .3) < 1e-9);
  const moved = placeOutline(selected.outline, { x: .5, y: .2, width: .2, height: .3 });
  assert.ok(Math.abs(moved[0].x - .7) < 1e-9);
  assert.ok(Math.abs(moved[0].y - .35) < 1e-9);
});

test('finger jitter remains a tap and an open straight stroke is rejected', () => {
  assert.equal(finalizeLasso([{ x: .5, y: .5 }, { x: .501, y: .502 }]).isLasso, false);
  assert.equal(finalizeLasso([{ x: .1, y: .1 }, { x: .5, y: .5 }, { x: .8, y: .8 }]), null);
  assert.equal(finalizeLasso([]), null);
});

test('a custom target keeps the entire subject inside the viewfinder', () => {
  assert.deepEqual(fitTarget({ x: -1, y: 2 }, { x: .2, y: .3, width: .2, height: .4 }), { x: .1, y: .8 });
  assert.deepEqual(fitTarget({ x: .8, y: .2 }, { x: 0, y: 0, width: 1, height: 1 }), { x: .5, y: .5 });
});

test('a circle at the edge is clipped without losing its closed contour', () => {
  const selected = finalizeLasso(circle(.03, .04, .1, .1));
  assert.equal(selected.isLasso, true);
  for (const p of placeOutline(selected.outline, selected.bounds)) {
    assert.ok(p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1);
  }
});
