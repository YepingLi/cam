/**
 * Small, local patch tracker for a readable video-frame canvas.
 *
 * const tracker = new SubjectTracker();
 * tracker.initialize(frameCanvas, { x: .3, y: .3, width: .2, height: .2 });
 * const { bounds, confidence, lost } = tracker.update(frameCanvas);
 *
 * Coordinates are normalized, top-left based, and relative to the entire input
 * canvas. Use the same crop/orientation for display and analysis. Around 320 px
 * wide at 8–12 updates/second is sufficient; the display can remain full speed.
 * This follows image texture, not semantic object identity or an AI model.
 */
export class SubjectTracker {
  constructor(options = {}) {
    this.options = {
      searchRadius: 0.16,
      minimumConfidence: 0.56,
      templateBlend: 0.035,
      ...options,
    };
    this.reset();
  }

  get active() {
    return this.template !== null;
  }

  reset() {
    this.template = null;
    this.bounds = null;
    this.velocity = { x: 0, y: 0 };
    this.misses = 0;
    this.confidence = 0;
    this.lost = true;
    this.reason = 'not-initialized';
    this.frameWidth = 0;
    this.frameHeight = 0;
  }

  /** Initialize from an HTMLCanvasElement (or compatible readable canvas). */
  initialize(canvas, normalizedBounds) {
    this.reset();
    const frame = readFrame(canvas);
    this.bounds = normalizeBounds(normalizedBounds, frame.width, frame.height);
    this.frameWidth = frame.width;
    this.frameHeight = frame.height;

    // A little surrounding context preserves the silhouette of a flat object.
    this.padding = 1.18;
    const aspect = this.bounds.width * frame.width / (this.bounds.height * frame.height);
    this.columns = aspect >= 1 ? 28 : Math.max(10, Math.round(28 * aspect));
    this.rows = aspect <= 1 ? 28 : Math.max(10, Math.round(28 / aspect));
    const patch = samplePatch(frame, this.bounds, this.columns, this.rows, this.padding);
    this.template = normalizePatch(patch);
    this.texture = patchStandardDeviation(patch);
    this.lost = this.texture < 4;
    this.confidence = this.lost ? 0 : 1;
    this.reason = this.lost ? 'low-texture' : null;
    return this.state();
  }

  /**
   * Match the previous subject near its predicted position. A lost match keeps
   * the last trusted bounds frozen and never learns from the uncertain frame.
   * Call initialize again when choosing another subject or changing the crop.
   */
  update(canvas) {
    if (!this.active) return this.state();
    const frame = readFrame(canvas);
    if (frame.width !== this.frameWidth || frame.height !== this.frameHeight) {
      this.lost = true;
      this.confidence = 0;
      this.reason = 'frame-size-changed';
      return this.state();
    }
    if (this.texture < 4) return this.state();

    const previous = this.bounds;
    const previousCenter = center(previous);
    const predictionSteps = Math.min(3, this.misses + 1);
    const predicted = {
      x: previousCenter.x + this.velocity.x * predictionSteps,
      y: previousCenter.y + this.velocity.y * predictionSteps,
    };
    const expansion = 1 + Math.min(3, this.misses) * 0.35;
    const radiusX = Math.max(12, frame.width * this.options.searchRadius) * expansion;
    const radiusY = Math.max(12, frame.height * this.options.searchRadius) * expansion;
    const step = Math.max(3, Math.round(Math.max(frame.width, frame.height) / 80));
    const candidates = [];
    let best = null;

    const consider = (cx, cy, scale) => {
      const bounds = boundsAt(cx, cy, previous.width * scale, previous.height * scale);
      const candidateCenter = center(bounds);
      const score = correlation(frame, bounds, this.template, this.columns, this.rows, this.padding);
      const distance = Math.hypot(
        (candidateCenter.x - predicted.x) * frame.width / radiusX,
        (candidateCenter.y - predicted.y) * frame.height / radiusY,
      );
      // A small tie-breaker prevents random jumps in repeated textures.
      const rank = score - Math.min(2, distance) ** 2 * 0.018;
      const candidate = { bounds, score, rank };
      candidates.push(candidate);
      if (!best || rank > best.rank) best = candidate;
    };

    const scales = this.misses ? [0.94, 1, 1.06] : [0.97, 1, 1.03];
    for (const scale of scales) {
      consider(previousCenter.x, previousCenter.y, scale);
      consider(predicted.x, predicted.y, scale);
      for (let dy = -radiusY; dy <= radiusY; dy += step) {
        for (let dx = -radiusX; dx <= radiusX; dx += step) {
          const cx = predicted.x + dx / frame.width;
          const cy = predicted.y + dy / frame.height;
          // Do not count clamped duplicates along the image edge.
          if (cx < 0 || cx > 1 || cy < 0 || cy > 1) continue;
          consider(cx, cy, scale);
        }
      }
    }

    // Resolve sub-grid movement at one-pixel precision around the coarse best.
    const coarseBest = best;
    const coarseCenter = center(coarseBest.bounds);
    for (const scale of scales) {
      for (let dy = -step; dy <= step; dy += 1) {
        for (let dx = -step; dx <= step; dx += 1) {
          consider(
            coarseCenter.x + dx / frame.width,
            coarseCenter.y + dy / frame.height,
            scale,
          );
        }
      }
    }

    // A distant, equally good match is ambiguous (e.g. a blank wall or a row
    // of identical windows). Nearby matches are expected and excluded here.
    const bestCenter = center(best.bounds);
    let runnerUp = -1;
    for (const candidate of candidates) {
      const point = center(candidate.bounds);
      if (
        Math.abs(point.x - bestCenter.x) > best.bounds.width * 0.38 ||
        Math.abs(point.y - bestCenter.y) > best.bounds.height * 0.38
      ) {
        runnerUp = Math.max(runnerUp, candidate.score);
      }
    }
    const separation = clamp((best.score - runnerUp) / 0.12, 0, 1);
    this.confidence = clamp(best.score, 0, 1) * (0.5 + separation * 0.5);
    this.lost = this.confidence < this.options.minimumConfidence || best.score < 0.6;

    if (this.lost) {
      this.misses += 1;
      this.velocity.x *= 0.6;
      this.velocity.y *= 0.6;
      this.reason = 'match-uncertain';
      return this.state();
    }

    this.velocity = {
      x: this.velocity.x * 0.35 + (bestCenter.x - previousCenter.x) * 0.65,
      y: this.velocity.y * 0.35 + (bestCenter.y - previousCenter.y) * 0.65,
    };
    this.bounds = best.bounds;
    this.misses = 0;
    this.reason = null;

    // Conservative adaptation accommodates gradual light and scale changes.
    // Never adapt a weak match, which would turn drift into a new template.
    if (this.confidence > 0.82 && best.score > 0.88) {
      const observed = normalizePatch(samplePatch(frame, best.bounds, this.columns, this.rows, this.padding));
      const blend = clamp(this.options.templateBlend, 0, 0.15);
      for (let i = 0; i < this.template.length; i += 1) {
        this.template[i] = this.template[i] * (1 - blend) + observed[i] * blend;
      }
      this.template = normalizePatch(this.template);
    }
    return this.state();
  }

  state() {
    return {
      bounds: this.bounds ? { ...this.bounds } : null,
      confidence: this.confidence,
      lost: this.lost,
      reason: this.reason,
    };
  }
}

function readFrame(canvas) {
  const width = Math.round(canvas?.width || 0);
  const height = Math.round(canvas?.height || 0);
  if (width < 2 || height < 2) throw new Error('The tracker needs a non-empty frame canvas.');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('A readable 2D frame canvas is required.');
  const rgba = context.getImageData(0, 0, width, height).data;
  const gray = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < gray.length; i += 1, j += 4) {
    gray[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  }
  return { width, height, gray };
}

function normalizeBounds(input, width, height) {
  if (!input || !['x', 'y', 'width', 'height'].every(key => Number.isFinite(input[key]))) {
    throw new TypeError('Subject bounds must contain finite x, y, width, and height.');
  }
  if (input.width <= 0 || input.height <= 0) throw new RangeError('Subject bounds must have a positive size.');
  const w = clamp(input.width, Math.min(1, 8 / width), 1);
  const h = clamp(input.height, Math.min(1, 8 / height), 1);
  return { x: clamp(input.x, 0, 1 - w), y: clamp(input.y, 0, 1 - h), width: w, height: h };
}

function center(bounds) {
  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

function boundsAt(cx, cy, width, height) {
  const w = clamp(width, 0.01, 1);
  const h = clamp(height, 0.01, 1);
  return { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), width: w, height: h };
}

function samplePatch(frame, bounds, columns, rows, padding) {
  const patch = new Float32Array(columns * rows);
  const point = center(bounds);
  const width = bounds.width * frame.width * padding;
  const height = bounds.height * frame.height * padding;
  const left = point.x * frame.width - width / 2;
  const top = point.y * frame.height - height / 2;
  for (let row = 0, i = 0; row < rows; row += 1) {
    const y = clamp(Math.round(top + (row + 0.5) * height / rows), 0, frame.height - 1);
    for (let column = 0; column < columns; column += 1, i += 1) {
      const x = clamp(Math.round(left + (column + 0.5) * width / columns), 0, frame.width - 1);
      patch[i] = frame.gray[y * frame.width + x];
    }
  }
  return patch;
}

function normalizePatch(patch) {
  let sum = 0;
  for (const value of patch) sum += value;
  const mean = sum / patch.length;
  let energy = 0;
  for (const value of patch) energy += (value - mean) ** 2;
  const norm = Math.sqrt(energy) || 1;
  const normalized = new Float32Array(patch.length);
  for (let i = 0; i < patch.length; i += 1) normalized[i] = (patch[i] - mean) / norm;
  return normalized;
}

function patchStandardDeviation(patch) {
  let sum = 0;
  let squares = 0;
  for (const value of patch) {
    sum += value;
    squares += value * value;
  }
  return Math.sqrt(Math.max(0, squares / patch.length - (sum / patch.length) ** 2));
}

function correlation(frame, bounds, template, columns, rows, padding) {
  const point = center(bounds);
  const width = bounds.width * frame.width * padding;
  const height = bounds.height * frame.height * padding;
  const left = point.x * frame.width - width / 2;
  const top = point.y * frame.height - height / 2;
  let sum = 0;
  let squares = 0;
  let dot = 0;
  for (let row = 0, i = 0; row < rows; row += 1) {
    const y = clamp(Math.round(top + (row + 0.5) * height / rows), 0, frame.height - 1);
    for (let column = 0; column < columns; column += 1, i += 1) {
      const x = clamp(Math.round(left + (column + 0.5) * width / columns), 0, frame.width - 1);
      const value = frame.gray[y * frame.width + x];
      sum += value;
      squares += value * value;
      dot += value * template[i];
    }
  }
  const energy = squares - sum * sum / template.length;
  return energy > 1 ? dot / Math.sqrt(energy) : 0;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
