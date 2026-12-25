import test from 'node:test';
import assert from 'node:assert/strict';
import { SubjectTracker } from '../src/tracker.js';

const width = 320;
const height = 240;
const subject = { x: 80 / width, y: 70 / height, width: 60 / width, height: 60 / height };

// A readable canvas stub with a deterministic textured subject on a flat wall.
// Subject texture moves with the patch, so the test exercises image matching.
function frame({ dx = 0, dy = 0, brightness = 0, empty = false } = {}) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sx = x - dx;
      const sy = y - dy;
      const inSubject = !empty && sx >= 80 && sx < 140 && sy >= 70 && sy < 130;
      const value = (inSubject ? 90 + (sx * 19 + sy * 13 + sx * sy * 7) % 130 : 40) + brightness;
      const offset = (y * width + x) * 4;
      data[offset] = data[offset + 1] = data[offset + 2] = value;
      data[offset + 3] = 255;
    }
  }
  return {
    width,
    height,
    getContext: () => ({ getImageData: () => ({ data }) }),
  };
}

test('follows a textured subject as it moves and lighting changes', () => {
  const tracker = new SubjectTracker();
  assert.equal(tracker.initialize(frame(), subject).lost, false);

  for (const movement of [
    { dx: 12, dy: 9 },
    { dx: 25, dy: 17, brightness: 16 },
  ]) {
    const result = tracker.update(frame(movement));
    assert.equal(result.lost, false);
    assert.ok(Math.abs(result.bounds.x * width - (80 + movement.dx)) < 3, 'horizontal position follows the patch');
    assert.ok(Math.abs(result.bounds.y * height - (70 + movement.dy)) < 3, 'vertical position follows the patch');
    assert.ok(result.confidence > 0.56);
  }
});

test('freezes the last trusted bounds when the subject disappears', () => {
  const tracker = new SubjectTracker();
  tracker.initialize(frame(), subject);
  const trusted = tracker.update(frame({ dx: 12, dy: 9 }));
  assert.equal(trusted.lost, false);

  const lost = tracker.update(frame({ empty: true }));
  assert.equal(lost.lost, true);
  assert.deepEqual(lost.bounds, trusted.bounds);
  assert.ok(lost.confidence < trusted.confidence);
});

test('rejects a uniform selection that has no trackable texture', () => {
  const tracker = new SubjectTracker();
  const result = tracker.initialize(frame({ empty: true }), subject);
  assert.equal(result.lost, true);
  assert.equal(result.reason, 'low-texture');
  assert.equal(result.confidence, 0);
});
