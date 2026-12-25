/**
 * Geometry and rule-based composition helpers. Coordinates are fractions of the
 * displayed image, with (0, 0) at the top left. Nothing in this module identifies
 * objects or infers a scene's depth.
 */

export function clamp(value, min = 0, max = 1) {
  return Math.min(max, Math.max(min, value));
}

function number(value, name) {
  if (!Number.isFinite(value)) throw new TypeError(`${name} must be finite`);
  return value;
}

function dimensions(viewport = { width: 1, height: 1 }) {
  const width = number(viewport.width, 'viewport.width');
  const height = number(viewport.height, 'viewport.height');
  if (width <= 0 || height <= 0) throw new RangeError('Viewport dimensions must be positive');
  return { width, height };
}

/**
 * Convert a rectangle to normalized, clipped bounds. A viewport is needed only
 * for pixel input. Negative widths/heights (backwards drags) are supported.
 * Returns { x, y, width, height, center: { x, y } }.
 */
export function normalizeBounds(bounds, viewport) {
  const size = dimensions(viewport);
  const x1 = number(bounds.x, 'bounds.x') / size.width;
  const y1 = number(bounds.y, 'bounds.y') / size.height;
  const x2 = x1 + number(bounds.width, 'bounds.width') / size.width;
  const y2 = y1 + number(bounds.height, 'bounds.height') / size.height;
  const x = clamp(Math.min(x1, x2));
  const y = clamp(Math.min(y1, y2));
  const width = clamp(Math.max(x1, x2)) - x;
  const height = clamp(Math.max(y1, y2)) - y;
  return { x, y, width, height, center: { x: x + width / 2, y: y + height / 2 } };
}

/**
 * Convert a lasso or tap to normalized bounds. `minWidth` / `minHeight` are
 * normalized fractions; they make a tap into a usable tracking region. Defaults
 * are 0.12. Empty point lists return null. Input points may use pixels when a
 * viewport is supplied.
 */
export function boundsFromPoints(points, viewport, options = {}) {
  if (!Array.isArray(points)) throw new TypeError('points must be an array');
  if (!points.length) return null;
  const size = dimensions(viewport);
  const minWidth = clamp(number(options.minWidth ?? 0.12, 'minWidth'));
  const minHeight = clamp(number(options.minHeight ?? 0.12, 'minHeight'));
  let left = 1;
  let top = 1;
  let right = 0;
  let bottom = 0;
  for (const point of points) {
    const x = clamp(number(point.x, 'point.x') / size.width);
    const y = clamp(number(point.y, 'point.y') / size.height);
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  const width = Math.max(right - left, minWidth);
  const height = Math.max(bottom - top, minHeight);
  const x = clamp((left + right - width) / 2, 0, 1 - width);
  const y = clamp((top + bottom - height) / 2, 0, 1 - height);
  return normalizeBounds({ x, y, width, height });
}

function nearestThird(value) {
  return value < 0.5 ? 1 / 3 : 2 / 3;
}

function fitTarget(target, bounds, margin) {
  // Do not recommend a center that would push the selected rectangle out of
  // frame. If a large subject leaves no room for a margin, center that axis.
  const insetX = Math.min(0.5, bounds.width / 2 + margin);
  const insetY = Math.min(0.5, bounds.height / 2 + margin);
  return {
    x: clamp(target.x, insetX, 1 - insetX),
    y: clamp(target.y, insetY, 1 - insetY),
  };
}

/**
 * Suggest three explicit photographic rules. Call once after selection to keep
 * the chosen target stable while the user moves the camera. Scores are only
 * geometry-based preferences, not aesthetic confidence or model predictions.
 *
 * Options: margin (default .04), facing ('left' | 'right', only when supplied
 * by the user), frameAspect (display width / height, default 1).
 */
export function suggestCompositions(subjectBounds, options = {}) {
  const bounds = normalizeBounds(subjectBounds);
  const { center } = bounds;
  const margin = clamp(number(options.margin ?? 0.04, 'margin'), 0, 0.2);
  const frameAspect = number(options.frameAspect ?? 1, 'frameAspect');
  if (frameAspect <= 0) throw new RangeError('frameAspect must be positive');
  const objectAspect = (bounds.width * frameAspect) / Math.max(bounds.height, 0.001);
  const tall = objectAspect < 0.6;
  const wide = objectAspect > 2;
  const occupiesFrame = bounds.width > 0.6 || bounds.height > 0.75;
  const facing = options.facing;
  const spaceX = facing === 'right' ? 1 / 3 : facing === 'left' ? 2 / 3 : nearestThird(center.x);
  const spaceY = center.y > 0.5 ? 0.7 : 0.3;
  const suggestions = [
    {
      id: 'thirds',
      label: '三分构图',
      description: tall
        ? '将主体放在三分线上，为周围景物留出空间。'
        : '把主体放在三分交点，让画面更有层次。',
      target: { x: nearestThird(center.x), y: tall ? 0.5 : nearestThird(center.y) },
      score: occupiesFrame ? 0.72 : 0.9,
    },
    {
      id: 'center',
      label: '居中构图',
      description: '让主体位于画面中央，突出主体与对称感。',
      target: { x: 0.5, y: 0.5 },
      score: occupiesFrame ? 0.94 : tall || wide ? 0.84 : 0.76,
    },
    {
      id: 'negative-space',
      label: '留白构图',
      description: facing
        ? '在主体面向的一侧留白，给视线或运动留出空间。'
        : '把主体放在画面一侧，用空白突出主体。',
      target: { x: spaceX, y: tall ? 0.5 : spaceY },
      score: occupiesFrame ? 0.6 : facing ? 0.93 : 0.8,
    },
  ];
  return suggestions
    .map((suggestion) => ({ ...suggestion, target: fitTarget(suggestion.target, bounds, margin) }))
    .sort((a, b) => b.score - a.score);
}

/**
 * Guidance describes a CAMERA PAN, not a world-space walking direction.
 * `dx` / `dy` are the desired image displacement. `panX` / `panY` are their
 * inverses: turning a camera left moves the subject right in the image.
 * Options: tolerance (default .035), frameAspect (default 1).
 * Distance is measured in fractions of the displayed image's shorter side.
 */
export function getMovementGuidance(subjectBounds, target, options = {}) {
  const bounds = normalizeBounds(subjectBounds);
  const tx = clamp(number(target.x, 'target.x'));
  const ty = clamp(number(target.y, 'target.y'));
  const tolerance = Math.max(0, number(options.tolerance ?? 0.035, 'tolerance'));
  const aspect = number(options.frameAspect ?? 1, 'frameAspect');
  if (aspect <= 0) throw new RangeError('frameAspect must be positive');
  const dx = tx - bounds.center.x;
  const dy = ty - bounds.center.y;
  const visualX = dx * Math.max(1, aspect);
  const visualY = dy * Math.max(1, 1 / aspect);
  const distance = Math.hypot(visualX, visualY);
  const aligned = distance <= tolerance;
  const base = { aligned, dx, dy, panX: -dx, panY: -dy, distance };
  if (aligned) {
    return {
      ...base,
      direction: 'aligned',
      label: '构图已对齐',
      detail: '保持稳定，可以拍摄了。',
      imageDirection: 'aligned',
    };
  }
  const horizontal = Math.abs(visualX) >= Math.abs(visualY) * 0.35;
  const vertical = Math.abs(visualY) >= Math.abs(visualX) * 0.35;
  const h = horizontal ? (dx > 0 ? 'left' : 'right') : '';
  const v = vertical ? (dy > 0 ? 'up' : 'down') : '';
  const cameraWords = `${h === 'left' ? '左' : h === 'right' ? '右' : ''}${v === 'up' ? '上' : v === 'down' ? '下' : ''}`;
  const imageWords = `${h === 'left' ? '右' : h === 'right' ? '左' : ''}${v === 'up' ? '下' : v === 'down' ? '上' : ''}`;
  return {
    ...base,
    direction: [h, v].filter(Boolean).join('-'),
    imageDirection: [horizontal ? (dx > 0 ? 'right' : 'left') : '', vertical ? (dy > 0 ? 'down' : 'up') : ''].filter(Boolean).join('-'),
    label: `镜头稍向${cameraWords}转动`,
    detail: `让主体向${imageWords}方靠近目标圈。`,
  };
}
