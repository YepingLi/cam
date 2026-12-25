import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Run the actual application event handlers against a small in-memory canvas
// and DOM. This exercises the entire finger-circle -> target -> align flow.
test('drawing a circle locks its outline, setting a spot keeps the subject, and panning aligns it', async () => {
  const strokes = [];
  function context() {
    let path = [];
    return new Proxy({
      strokeStyle: '',
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      measureText: (text) => ({ width: text.length * 8 }),
      beginPath() { path = []; },
      moveTo(x, y) { path.push({ x, y }); },
      lineTo(x, y) { path.push({ x, y }); },
      stroke() { strokes.push({ color: this.strokeStyle, points: [...path] }); },
    }, { get(target, property) { return property in target ? target[property] : () => {}; } });
  }
  class Element {
    constructor() {
      this.listeners = {};
      this.children = [];
      this.width = 960;
      this.height = 640;
      this.clientWidth = 600;
      this.style = {};
      this.classList = { add() {}, remove() {}, toggle() {} };
      this.context = context();
    }
    addEventListener(name, handler) { this.listeners[name] = handler; }
    setAttribute() {}
    replaceChildren(...children) { this.children = children; }
    getContext() { return this.context; }
    getBoundingClientRect() { return { left: 0, top: 0, width: 600, height: 400 }; }
    setPointerCapture() { this.captured = true; }
    hasPointerCapture() { return this.captured; }
    releasePointerCapture() { this.captured = false; }
  }
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const elements = Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(([, id]) => [id, new Element()]));
  const previous = { document: globalThis.document, window: globalThis.window, requestAnimationFrame: globalThis.requestAnimationFrame };
  let frame;
  globalThis.document = {
    hidden: false,
    getElementById: (id) => elements[id],
    createElement: () => new Element(),
    addEventListener() {},
  };
  globalThis.window = { addEventListener() {}, isSecureContext: true };
  globalThis.requestAnimationFrame = (callback) => { frame = callback; };
  try {
    await import(`../src/app.js?interaction=${Date.now()}`);
    const overlay = elements.overlay;
    function pointer(type, x, y) {
      overlay.listeners[type]({ button: 0, isPrimary: true, pointerId: 1, clientX: x * 600, clientY: y * 400, preventDefault() {} });
    }
    pointer('pointerdown', .798, .349);
    for (let i = 1; i <= 64; i++) pointer('pointermove', .723 + .075 * Math.cos(i / 64 * Math.PI * 2), .349 + .11 * Math.sin(i / 64 * Math.PI * 2));
    pointer('pointerup', .798, .349);
    assert.equal(elements['subject-name'].textContent, '落日');
    assert.equal(elements['mode-target'].disabled, false);
    frame(200);
    assert.ok(strokes.some(({ color, points }) => color === '#fff' && points.length > 25), 'closed white contour persists after releasing the finger');

    elements['mode-target'].listeners.click();
    assert.match(elements['view-hint'].textContent, /点一下希望放主体的位置/);
    pointer('pointerdown', .5, .5);
    pointer('pointerup', .5, .5);
    assert.equal(elements['subject-name'].textContent, '落日');
    assert.match(elements['recommendation-note'].textContent, /自定义/);

    pointer('pointerdown', .5, .65);
    pointer('pointermove', .277, .801);
    pointer('pointerup', .277, .801);
    assert.equal(elements['guidance-title'].textContent, '主体已到达目标位置');
    assert.equal(elements['alignment-badge'].hidden, false);

    // The target ring can be dragged without reselecting the subject.
    pointer('pointerdown', .5, .5);
    pointer('pointermove', .7, .3);
    pointer('pointerup', .7, .3);
    assert.equal(elements['subject-name'].textContent, '落日');
    assert.equal(elements['alignment-badge'].hidden, true);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});
