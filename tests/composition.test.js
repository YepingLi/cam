import test from 'node:test';
import assert from 'node:assert/strict';
import { boundsFromPoints, getMovementGuidance, suggestCompositions } from '../src/composition.js';

const subject = { x: 0.4, y: 0.4, width: 0.2, height: 0.2 };

test('camera pans oppose the desired subject displacement', () => {
  for (const [target, camera, image] of [
    [{ x: 0.8, y: 0.5 }, 'left', 'right'],
    [{ x: 0.2, y: 0.5 }, 'right', 'left'],
    [{ x: 0.5, y: 0.8 }, 'up', 'down'],
    [{ x: 0.5, y: 0.2 }, 'down', 'up'],
  ]) {
    const guidance = getMovementGuidance(subject, target);
    assert.equal(guidance.direction, camera);
    assert.equal(guidance.imageDirection, image);
    assert.equal(guidance.panX, -guidance.dx);
    assert.equal(guidance.panY, -guidance.dy);
  }
});

test('alignment tolerance respects displayed aspect ratio and diagonal error', () => {
  assert.equal(getMovementGuidance(subject, { x: 0.53, y: 0.5 }).aligned, true);
  assert.equal(getMovementGuidance(subject, { x: 0.53, y: 0.5 }, { frameAspect: 2 }).aligned, false);
  assert.equal(getMovementGuidance(subject, { x: 0.5, y: 0.53 }, { frameAspect: 0.5 }).aligned, false);
  assert.equal(getMovementGuidance(subject, { x: 0.53, y: 0.53 }).aligned, false);
});

test('lasso coordinates clip at image edges and a corner tap keeps a usable region', () => {
  const bounds = boundsFromPoints([{ x: -30, y: -10 }, { x: 30, y: 40 }], { width: 100, height: 100 });
  assert.deepEqual(bounds, { x: 0, y: 0, width: 0.3, height: 0.4, center: { x: 0.15, y: 0.2 } });
  const tap = boundsFromPoints([{ x: 1, y: 1 }]);
  assert.equal(tap.width, 0.12);
  assert.equal(tap.height, 0.12);
  assert.equal(tap.x + tap.width, 1);
  assert.equal(tap.y + tap.height, 1);
  assert.equal(boundsFromPoints([]), null);
});

test('a full-frame subject stays inside the frame for every recommendation', () => {
  const suggestions = suggestCompositions({ x: 0, y: 0, width: 1, height: 1 });
  assert.equal(suggestions.length, 3);
  for (const { target } of suggestions) assert.deepEqual(target, { x: 0.5, y: 0.5 });
});

test('composition suggestions are deterministic and do not share mutable targets', () => {
  const input = Object.freeze({ x: 0.1, y: 0.35, width: 0.15, height: 0.2 });
  const first = suggestCompositions(input);
  assert.deepEqual(suggestCompositions(input), first);
  assert.deepEqual(new Set(first.map(({ id }) => id)), new Set(['thirds', 'center', 'negative-space']));
  const originalTarget = { ...first[0].target };
  first[0].target.x = 0;
  assert.deepEqual(suggestCompositions(input)[0].target, originalTarget);
});
