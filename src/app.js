import { normalizeBounds, suggestCompositions, getMovementGuidance, clamp } from './composition.js';
import { SubjectTracker } from './tracker.js';
import { finalizeLasso, ellipseOutline, fitTarget, placeOutline } from './selection.js';

const $ = (id) => document.getElementById(id);
const scene = $('scene'), overlay = $('overlay'), video = $('video');
const ctx = scene.getContext('2d'), ink = overlay.getContext('2d');
const analysis = document.createElement('canvas');
const analysisCtx = analysis.getContext('2d', { willReadFrequently: true });
const tracker = new SubjectTracker();
const state = { source: 'demo', mode: 'lasso', grid: true, selected: null, choices: [], choice: 0, pan: { x: 0, y: 0 }, lost: false, stream: null, image: null, facing: 'environment', pointer: null, lastFrame: 0, aligned: false, label: '', pendingCamera: 0, cameraLoading: false };
let toastTimer;
let sourceRevision = 0;
state.outline = null;
state.customTarget = null;
state.lastVibration = 0;
const demoSubjects = [
  { name: '电视塔', icon: '⌁', bounds: { x: .263, y: .218, width: .055, height: .408 } },
  { name: '落日', icon: '☀', bounds: { x: .675, y: .277, width: .096, height: .144 } },
  { name: '帆船', icon: '◭', bounds: { x: .566, y: .64, width: .116, height: .174 } },
];

function toast(message) { $('toast').textContent = message; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4200); }
function activeTarget() {
  return state.customTarget || state.choices[state.choice]?.target;
}

function updateSteps() {
  const selected = !!state.selected;
  for (const id of ['step-select', 'step-target', 'step-align']) $(id).className = '';
  $('step-select').className = selected ? 'complete' : 'current';
  $('step-target').className = selected ? state.mode === 'target' ? 'current' : 'complete' : '';
  $('step-align').className = selected && state.mode !== 'target' ? state.aligned ? 'complete' : 'current' : '';
  $('mode-target').disabled = !selected;
}

function setMode(mode) {
  if (mode === 'target' && !state.selected) return;
  state.mode = mode;
  for (const name of ['lasso', 'target', 'pan']) {
    const button = $(`mode-${name}`);
    button.classList.toggle('active', name === mode);
    button.setAttribute('aria-pressed', String(name === mode));
  }
  overlay.style.cursor = mode === 'pan' ? 'grab' : mode === 'target' ? 'cell' : 'crosshair';
  updateSteps();
  updateHint();
}

function updateHint() {
  let text = '按住画面，用手指围着主体画一圈';
  if (state.pointer?.action === 'lasso') text = '继续围住主体，松手后锁定';
  else if (state.mode === 'target' && state.selected) text = '点一下希望放主体的位置，或拖动黄色目标圈';
  else if (state.mode === 'lasso' && state.selected) text = '围着新的主体重新画一圈，松手锁定';
  else if (state.selected && activeTarget()) {
    const guide = getMovementGuidance(state.selected, activeTarget(), { frameAspect: scene.width / scene.height, tolerance: .038 });
    text = guide.aligned ? '已对齐！保持稳定，按下快门' : state.source === 'camera'
      ? `${guide.label} · 白色主体圈靠近黄色目标圈`
      : '拖动画面演练，让白色主体圈进入黄色目标圈';
  }
  if (state.lost && state.mode !== 'lasso') text = '跟踪丢失，请点「圈住主体」重新画圈';
  $('view-hint').textContent = text;
}
function setFrameSize(width, height) {
  const aspect = width / height;
  scene.width = Math.max(1, Math.round(Math.min(960, 1280 * aspect)));
  scene.height = Math.max(1, Math.round(scene.width / aspect));
  overlay.width = scene.width;
  overlay.height = scene.height;
  $('viewfinder').style.aspectRatio = `${width} / ${height}`;
  analysis.width = Math.max(1, Math.round(Math.min(320, 320 * aspect)));
  analysis.height = Math.max(1, Math.round(analysis.width / aspect));
}
function stopStream() {
  state.pendingCamera++;
  state.cameraLoading = false;
  $('start-camera').disabled = false;
  if (state.stream) state.stream.getTracks().forEach((track) => track.stop());
  state.stream = null;
  video.srcObject = null;
}
function resetSelection() {
  state.selected = null;
  state.outline = null;
  state.customTarget = null;
  state.choices = [];
  state.lost = false;
  state.aligned = false;
  state.pointer = null;
  tracker.reset();
  $('selection-freeze').hidden = true;
  $('subject-card').classList.remove('selected');
  $('subject-name').textContent = '等待圈选主体';
  $('subject-icon').textContent = '⌖';
  $('subject-status').textContent = '手指画圈，松手锁定';
  $('subject-check').hidden = true;
  $('reset').hidden = true;
  $('selection-copy').textContent = '直接在画面上围着主体画一圈，松手锁定。';
  $('recommendation-note').textContent = '圈选后推荐';
  $('compositions').innerHTML = '<div class="empty-composition"><span class="mini-grid"><i></i></span><p>先圈住你想拍的主体</p><small>黄色目标圈可以拖到你希望的位置</small></div>';
  $('guidance-title').textContent = '先用手指圈住主体';
  $('guidance-detail').textContent = '松手后会保留白色轮廓，并显示黄色目标位置。';
  $('guidance-symbol').textContent = '◌';
  $('guidance').classList.remove('aligned', 'lost');
  $('alignment-badge').hidden = true;
  setMode('lasso');
}
function updateSourceUI() { const live = state.source === 'camera'; $('source-label').innerHTML = `<span></span>${live ? '实时取景' : state.source === 'image' ? '本地照片' : '演示场景'}`; $('scene-caption').hidden = state.source !== 'demo' || !!state.selected; $('flip-camera').hidden = !live; $('stop-camera').hidden = !live; $('mode-pan').disabled = live; $('start-camera').innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5 6 8H3v12h18V8h-3l-2-3z"/><circle cx="12" cy="13" r="4"/></svg>${live ? '相机已开启' : '打开摄像头'}`; $('source-description').textContent = live ? '先用手指圈住主体，再移动手机对齐黄色目标圈。目标圈也可直接拖动。' : state.source === 'image' ? '圈住主体后，拖动画面模拟调整镜头；拖动黄色目标圈可修改目标。' : '直接圈住太阳、电视塔或帆船，再拖动画面，让白色轮廓进入黄色目标。'; if (live && state.mode === 'pan') setMode('guide'); updateHint(); }
function useDemo() { sourceRevision++; stopStream(); if (state.image) state.image.close?.(); state.image = null; state.source = 'demo'; state.pan = { x: 0, y: 0 }; resetSelection(); setFrameSize(3, 2); setMode('lasso'); updateSourceUI(); drawFrame(); }

// A fully local, deterministic illustration used to test selection without camera access.
function drawDemo() { const w = scene.width, h = scene.height; ctx.save(); ctx.translate(state.pan.x * w, state.pan.y * h); const sky = ctx.createLinearGradient(0, 0, 0, h * .65); sky.addColorStop(0, '#aabfc5'); sky.addColorStop(.45, '#d0c1ac'); sky.addColorStop(1, '#f1c4a0'); ctx.fillStyle = sky; ctx.fillRect(-w, -h, w * 3, h * 1.64); const glow = ctx.createRadialGradient(w*.723,h*.35,0,w*.723,h*.35,w*.25); glow.addColorStop(0,'#ffe2b36b');glow.addColorStop(1,'#f2cdad00');ctx.fillStyle=glow;ctx.fillRect(0,0,w,h*.64); ctx.fillStyle='#f9dbac';ctx.beginPath();ctx.arc(w*.723,h*.349,w*.047,0,Math.PI*2);ctx.fill();
  const water=ctx.createLinearGradient(0,h*.625,0,h);water.addColorStop(0,'#849e9c');water.addColorStop(.25,'#638d92');water.addColorStop(1,'#254e61');ctx.fillStyle=water;ctx.fillRect(-w,h*.625,w*3,h*2);
  // Shoreline and a quiet skyline.
  ctx.fillStyle='#657a79';ctx.beginPath();ctx.moveTo(-w,h*.63);for(let x=-w;x<w*2;x+=20){ctx.lineTo(x,h*(.608 + .012*Math.sin(x*.031)));}ctx.lineTo(w*2,h*.65);ctx.lineTo(-w,h*.65);ctx.fill();
  for(let i=0;i<39;i++){const x=w*(.04+i*.018),bh=h*(.027+((i*17)%11)*.006);ctx.fillStyle=i%3===0?'#637775':'#738581';ctx.fillRect(x,h*.621-bh,w*(.01+(i%3)*.003),bh);}
  ctx.fillStyle='#536b6b';ctx.beginPath();ctx.moveTo(w*.286,h*.626);ctx.lineTo(w*.288,h*.361);ctx.lineTo(w*.283,h*.345);ctx.lineTo(w*.283,h*.331);ctx.lineTo(w*.288,h*.322);ctx.lineTo(w*.289,h*.268);ctx.lineTo(w*.291,h*.218);ctx.lineTo(w*.293,h*.268);ctx.lineTo(w*.294,h*.322);ctx.lineTo(w*.300,h*.331);ctx.lineTo(w*.300,h*.345);ctx.lineTo(w*.294,h*.361);ctx.lineTo(w*.298,h*.626);ctx.closePath();ctx.fill();ctx.fillStyle='#4d6565';ctx.beginPath();ctx.ellipse(w*.2915,h*.339,w*.023,h*.010,0,0,Math.PI*2);ctx.fill();
  for(let i=0;i<95;i++){const yy=h*(.65+i*.0039);const center=w*(.723+Math.sin(i*7)*.009);const length=w*(.025+i*.0011)*(1+(i%4)*.17);ctx.strokeStyle=`rgba(243,207,157,${.32*(1-i/130)})`;ctx.lineWidth=1+(i%3);ctx.beginPath();ctx.moveTo(center-length/2,yy);ctx.lineTo(center+length/2,yy);ctx.stroke();}
  for(let i=0;i<110;i++){const xx=((i*191)%1177)/1177*w, yy=h*(.67+((i*37)%101)/101*.32);ctx.strokeStyle=i%3===0?'#b6c7ba35':'#234f6040';ctx.lineWidth=i%2+1;ctx.beginPath();ctx.moveTo(xx,yy);ctx.lineTo(xx+14+i%29,yy);ctx.stroke();}
  // Sailboat: selected bounds match the illustration's visible extent.
  ctx.strokeStyle='#4b6265';ctx.lineWidth=w*.002;ctx.beginPath();ctx.moveTo(w*.625,h*.645);ctx.lineTo(w*.625,h*.794);ctx.stroke();ctx.fillStyle='#eee6d0';ctx.beginPath();ctx.moveTo(w*.621,h*.65);ctx.lineTo(w*.621,h*.777);ctx.lineTo(w*.574,h*.777);ctx.closePath();ctx.fill();ctx.fillStyle='#dcd7c5';ctx.beginPath();ctx.moveTo(w*.63,h*.674);ctx.lineTo(w*.672,h*.777);ctx.lineTo(w*.63,h*.777);ctx.closePath();ctx.fill();ctx.fillStyle='#405e66';ctx.beginPath();ctx.moveTo(w*.566,h*.791);ctx.lineTo(w*.682,h*.791);ctx.lineTo(w*.665,h*.814);ctx.lineTo(w*.586,h*.814);ctx.closePath();ctx.fill();ctx.strokeStyle='#b5c7be44';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(w*.555,h*.824);ctx.lineTo(w*.697,h*.824);ctx.stroke();ctx.restore(); }
function drawFrame() {
  const frozen = state.pointer?.action === 'lasso' && state.pointer.frozen;
  if (frozen) {
    ctx.drawImage(frozen, 0, 0, scene.width, scene.height);
    return;
  }
  ctx.fillStyle = '#192c2b';
  ctx.fillRect(0, 0, scene.width, scene.height);
  if (state.source === 'demo') drawDemo();
  else if (state.source === 'camera' && video.readyState >= 2) ctx.drawImage(video, 0, 0, scene.width, scene.height);
  else if (state.source === 'image' && state.image) ctx.drawImage(state.image, state.pan.x * scene.width, state.pan.y * scene.height, scene.width, scene.height);
}
function updateAnalysis() { analysisCtx.drawImage(scene, 0, 0, analysis.width, analysis.height); }
function point(event) { const rect = overlay.getBoundingClientRect(); return { x: clamp((event.clientX - rect.left) / rect.width), y: clamp((event.clientY - rect.top) / rect.height) }; }
function selectSubject(points) {
  const selection = finalizeLasso(points, { frameAspect: scene.width / scene.height });
  if (!selection) {
    toast('请围着主体画一个圈；松手时会自动闭合。');
    return false;
  }
  let { bounds, outline } = selection;
  let subject;
  if (state.source === 'demo') {
    const center = bounds.center;
    subject = demoSubjects.find(({ bounds: b }) => center.x >= b.x + state.pan.x - .04 && center.x <= b.x + b.width + state.pan.x + .04 && center.y >= b.y + state.pan.y - .04 && center.y <= b.y + b.height + state.pan.y + .04);
    if (!selection.isLasso && subject) {
      bounds = normalizeBounds({ ...subject.bounds, x: subject.bounds.x + state.pan.x, y: subject.bounds.y + state.pan.y });
      outline = ellipseOutline();
    }
  }
  state.selected = bounds;
  state.outline = outline;
  state.customTarget = null;
  state.label = subject?.name || '圈选的主体';
  state.lost = false;
  state.aligned = false;
  state.choices = suggestCompositions(bounds, { frameAspect: scene.width / scene.height });
  state.choice = 0;
  $('subject-card').classList.add('selected');
  $('subject-name').textContent = state.label;
  $('subject-icon').textContent = subject?.icon || '◌';
  $('subject-check').hidden = false;
  $('reset').hidden = false;
  $('selection-copy').textContent = '白圈锁定主体，黄圈表示你希望它出现的位置。';
  $('subject-status').textContent = selection.isLasso ? (state.source === 'camera' ? '手绘轮廓已锁定 · 正在跟踪' : '手绘轮廓已锁定 · 可拖动画面演练') : '轻点区域已锁定 · 可点「圈住主体」重画';
  $('scene-caption').hidden = true;
  if (state.source === 'camera') {
    updateAnalysis();
    const initial = tracker.initialize(analysis, bounds);
    state.lost = initial.lost;
    if (state.lost) toast('这个区域纹理较少，请重新圈住轮廓更清晰的主体。');
  }
  setMode('guide');
  renderChoices();
  updateGuidance();
  return true;
}

function renderChoices() {
  const subtitles = { thirds: '自然 · 均衡', center: '集中 · 稳定', 'negative-space': '简洁 · 呼吸感' };
  $('recommendation-note').textContent = state.customTarget ? '已设自定义目标点' : '可拖动黄色目标圈';
  $('compositions').replaceChildren(...state.choices.map((choice, index) => {
    const active = !state.customTarget && index === state.choice;
    const button = document.createElement('button');
    button.className = `composition${active ? ' active' : ''}`;
    button.setAttribute('aria-pressed', String(active));
    button.setAttribute('aria-label', `${choice.label}：${choice.description}`);
    button.innerHTML = `<span class="composition-thumb"><i style="left:${choice.target.x * 100}%;top:${choice.target.y * 100}%"></i></span><span><strong>${choice.label}</strong><small>${subtitles[choice.id]}</small></span><span class="radio"></span>`;
    button.addEventListener('click', () => {
      state.choice = index;
      state.customTarget = null;
      state.aligned = false;
      setMode('guide');
      renderChoices();
      updateGuidance();
    });
    return button;
  }));
}

function setTarget(position) {
  state.customTarget = fitTarget(position, state.selected);
  state.aligned = false;
  updateGuidance();
}

function updateGuidance() {
  if (!state.selected) return;
  updateHint();
  $('guidance').classList.toggle('lost', state.lost);
  if (state.lost) {
    $('guidance-title').textContent = '请重新圈住主体';
    $('guidance-detail').textContent = '跟踪丢失，点「圈住主体」再画一个圈。';
    $('guidance-symbol').textContent = '◌';
    $('guidance').classList.remove('aligned');
    $('alignment-badge').hidden = true;
    $('subject-status').textContent = '跟踪丢失 · 请重新圈选';
    state.aligned = false;
    updateSteps();
    return;
  }
  const guide = getMovementGuidance(state.selected, activeTarget(), { frameAspect: scene.width / scene.height, tolerance: .038 });
  const wasAligned = state.aligned;
  state.aligned = guide.aligned;
  $('guidance-title').textContent = guide.aligned ? '主体已到达目标位置' : guide.label;
  $('guidance-detail').textContent = guide.aligned ? '白色主体轮廓已进入目标，保持稳定并拍摄。' : state.source === 'camera' ? guide.detail : '拖动画面，让白色主体轮廓靠近黄色目标。目标圈也能直接拖动。';
  const arrows = { left: '←', right: '→', up: '↑', down: '↓', 'left-up': '↖', 'left-down': '↙', 'right-up': '↗', 'right-down': '↘' };
  $('guidance-symbol').textContent = guide.aligned ? '✓' : arrows[guide.direction] || '⌖';
  $('guidance').classList.toggle('aligned', guide.aligned);
  $('alignment-badge').hidden = !guide.aligned;
  if (guide.aligned && !wasAligned && state.source === 'camera' && performance.now() - state.lastVibration > 1200) {
    navigator.vibrate?.(45);
    state.lastVibration = performance.now();
  }
  updateSteps();
}

function drawOverlay() {
  const w = overlay.width, h = overlay.height;
  const unit = w / Math.max(1, overlay.clientWidth);
  ink.clearRect(0, 0, w, h);
  ink.save();
  ink.lineWidth = unit;
  if (state.grid) {
    ink.strokeStyle = '#ffffff35';
    for (const x of [1 / 3, 2 / 3]) { ink.beginPath(); ink.moveTo(x * w, 0); ink.lineTo(x * w, h); ink.stroke(); }
    for (const y of [1 / 3, 2 / 3]) { ink.beginPath(); ink.moveTo(0, y * h); ink.lineTo(w, y * h); ink.stroke(); }
  }
  const path = (points) => {
    ink.beginPath();
    points.forEach((p, i) => i ? ink.lineTo(p.x * w, p.y * h) : ink.moveTo(p.x * w, p.y * h));
    ink.closePath();
  };
  const label = (text, x, y, color) => {
    ink.font = `600 ${12 * unit}px sans-serif`;
    const width = ink.measureText(text).width + 16 * unit;
    x = clamp(x - width / 2, 5 * unit, w - width - 5 * unit);
    y = clamp(y, 58 * unit, h - 55 * unit);
    ink.fillStyle = '#15241ddd';
    ink.fillRect(x, y, width, 24 * unit);
    ink.fillStyle = color;
    ink.fillText(text, x + 8 * unit, y + 16 * unit);
  };
  if (state.selected && state.outline) {
    const b = state.selected, center = b.center;
    const target = activeTarget(), tx = target.x * w, ty = target.y * h;
    const targetBounds = { x: target.x - b.width / 2, y: target.y - b.height / 2, width: b.width, height: b.height };
    if (!state.lost) {
      ink.setLineDash([5 * unit, 5 * unit]);
      ink.strokeStyle = state.aligned ? '#d0f3a4' : '#ffd36d';
      ink.lineWidth = 2 * unit;
      path(placeOutline(state.outline, targetBounds));
      ink.stroke();
      ink.setLineDash([]);
      ink.beginPath();
      ink.arc(tx, ty, 22 * unit, 0, Math.PI * 2);
      ink.fillStyle = state.aligned ? '#b7eb842c' : '#ffd36d22';
      ink.fill();
      ink.stroke();
      ink.setLineDash([4 * unit, 5 * unit]);
      ink.strokeStyle = '#ffffffaa';
      ink.lineWidth = unit;
      ink.beginPath(); ink.moveTo(center.x * w, center.y * h); ink.lineTo(tx, ty); ink.stroke();
      ink.setLineDash([]);
      label(state.aligned ? '✓ 已对齐' : '目标位置 · 可拖动', tx, ty + 28 * unit, state.aligned ? '#d0f3a4' : '#ffd36d');
    }
    path(placeOutline(state.outline, b));
    ink.strokeStyle = state.lost ? '#efb75d' : '#fff';
    ink.lineWidth = 2.5 * unit;
    ink.fillStyle = '#ffffff15';
    ink.fill();
    ink.stroke();
    ink.fillStyle = state.lost ? '#efb75d' : '#fff';
    ink.beginPath(); ink.arc(center.x * w, center.y * h, 5 * unit, 0, Math.PI * 2); ink.fill();
    label(state.lost ? '跟踪丢失' : '已圈住主体', center.x * w, b.y * h - 29 * unit, '#fff');
  }
  if (state.pointer?.action === 'lasso' && state.pointer.points.length > 1) {
    path(state.pointer.points);
    ink.fillStyle = '#ffffff20';
    ink.fill();
    ink.strokeStyle = '#fff';
    ink.lineWidth = 3 * unit;
    ink.stroke();
  }
  ink.restore();
}

function hitsTarget(position) {
  if (!state.selected || !activeTarget()) return false;
  const rect = overlay.getBoundingClientRect(), target = activeTarget();
  return Math.hypot((position.x - target.x) * rect.width, (position.y - target.y) * rect.height) < 34;
}

overlay.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || event.isPrimary === false || state.pointer) return;
  event.preventDefault();
  const position = point(event);
  let action = 'lasso';
  if (state.selected && (state.mode === 'target' || state.mode !== 'lasso' && hitsTarget(position))) action = 'target';
  else if (state.source !== 'camera' && state.selected && ['pan', 'guide'].includes(state.mode)) action = 'pan';
  let frozen;
  if (action === 'lasso' && state.source === 'camera') {
    drawFrame();
    frozen = document.createElement('canvas');
    frozen.width = scene.width; frozen.height = scene.height;
    frozen.getContext('2d').drawImage(scene, 0, 0);
    $('selection-freeze').hidden = false;
  }
  overlay.setPointerCapture(event.pointerId);
  state.pointer = { id: event.pointerId, action, points: [position], origin: position, pan: { ...state.pan }, bounds: state.selected ? { ...state.selected } : null, frozen };
  if (action === 'target') setTarget(position);
  updateHint();
});

overlay.addEventListener('pointermove', (event) => {
  const drag = state.pointer;
  if (!drag || drag.id !== event.pointerId) return;
  event.preventDefault();
  const position = point(event);
  if (drag.action === 'target') setTarget(position);
  else if (drag.action === 'pan') {
    let dx = position.x - drag.origin.x;
    let dy = position.y - drag.origin.y;
    dx = clamp(dx, -drag.bounds.x, 1 - drag.bounds.x - drag.bounds.width);
    dy = clamp(dy, -drag.bounds.y, 1 - drag.bounds.y - drag.bounds.height);
    state.selected = normalizeBounds({ ...drag.bounds, x: drag.bounds.x + dx, y: drag.bounds.y + dy });
    state.pan = { x: drag.pan.x + dx, y: drag.pan.y + dy };
    drawFrame();
    updateGuidance();
  } else {
    const events = event.getCoalescedEvents?.() || [event];
    for (const sample of events.length ? events : [event]) drag.points.push(point(sample));
  }
});

overlay.addEventListener('pointerup', (event) => {
  const drag = state.pointer;
  if (!drag || drag.id !== event.pointerId) return;
  event.preventDefault();
  if (drag.action === 'lasso') {
    drag.points.push(point(event));
    selectSubject(drag.points);
  } else if (drag.action === 'target') {
    setTarget(point(event));
    setMode('guide');
    renderChoices();
  }
  state.pointer = null;
  $('selection-freeze').hidden = true;
  if (overlay.hasPointerCapture(event.pointerId)) overlay.releasePointerCapture(event.pointerId);
  updateHint();
});

overlay.addEventListener('pointercancel', () => {
  state.pointer = null;
  $('selection-freeze').hidden = true;
  updateHint();
});

async function openCamera(flip = false) {
  if (state.cameraLoading) return;
  if (state.source === 'camera' && !flip) {
    toast('相机已开启，用手指围着主体画一圈，松手锁定。');
    return;
  }
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    toast('手机摄像头需要 HTTPS 网页。请使用 GitHub Pages 地址打开；电脑可通过 localhost 测试。');
    return;
  }
  state.cameraLoading = true;
  $('start-camera').disabled = true;
  const request = ++state.pendingCamera;
  const revision = ++sourceRevision;
  const isCurrent = () => request === state.pendingCamera && revision === sourceRevision && !document.hidden;
  let nextStream;
  try {
    if (flip && state.stream) {
      state.stream.getTracks().forEach((track) => track.stop());
      state.stream = null;
    }
    nextStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: state.facing }, width: { ideal: 1280 }, height: { ideal: 960 } },
    });
    if (!isCurrent()) {
      nextStream.getTracks().forEach((track) => track.stop());
      return;
    }
    if (state.stream) state.stream.getTracks().forEach((track) => track.stop());
    video.srcObject = nextStream;
    await video.play();
    if (!isCurrent()) {
      nextStream.getTracks().forEach((track) => track.stop());
      return;
    }
    state.stream = nextStream;
    state.source = 'camera';
    state.pan = { x: 0, y: 0 };
    resetSelection();
    setFrameSize(video.videoWidth, video.videoHeight);
    setMode('lasso');
    updateSourceUI();
    toast('相机已开启。直接用手指圈住纹理清晰的主体。');
  } catch (error) {
    nextStream?.getTracks().forEach((track) => track.stop());
    if (!isCurrent()) return;
    const messages = {
      NotAllowedError: '未获得相机权限。请在浏览器网站设置中允许相机后重试。',
      NotFoundError: '没有找到可用摄像头，可以先导入照片体验。',
      NotReadableError: '摄像头正被其他应用使用，请关闭其他相机应用后重试。',
    };
    if (!state.stream && state.source === 'camera') useDemo();
    toast(messages[error.name] || '相机暂时无法开启，可以先导入照片或使用演示。');
  } finally {
    if (request === state.pendingCamera) {
      state.cameraLoading = false;
      $('start-camera').disabled = false;
    }
  }
}

async function importImage(file) {
  if (!file) return;
  const revision = ++sourceRevision;
  try {
    const image = await createImageBitmap(file);
    if (revision !== sourceRevision) {
      image.close();
      return;
    }
    if (image.width < 1 || image.height < 1) throw new Error('Empty image');
    stopStream();
    state.image?.close?.();
    state.image = image;
    state.source = 'image';
    state.pan = { x: 0, y: 0 };
    resetSelection();
    setFrameSize(image.width, image.height);
    setMode('lasso');
    updateSourceUI();
    drawFrame();
    toast('照片已载入，用手指围着你的主角画一圈。');
  } catch {
    if (revision === sourceRevision) toast('这张照片无法读取，请选择 JPG、PNG 或 WebP 图片。');
  } finally {
    $('file-input').value = '';
  }
}

function capture() {drawFrame();scene.toBlob((blob)=>{if(!blob){toast('保存失败，请重试。');return;}const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=`cam-${new Date().toISOString().replaceAll(':','-')}.jpg`;link.click();setTimeout(()=>URL.revokeObjectURL(url),15000);$('viewfinder').classList.remove('flash');void $('viewfinder').offsetWidth;$('viewfinder').classList.add('flash');toast('照片已保存到浏览器下载，不包含构图辅助线。');},'image/jpeg',.95);}
for(const mode of ['lasso','target','pan'])$(`mode-${mode}`).addEventListener('click',()=>setMode(mode));
$('start-camera').addEventListener('click',()=>openCamera());$('flip-camera').addEventListener('click',()=>{if(state.cameraLoading)return;state.facing=state.facing==='environment'?'user':'environment';openCamera(true);});$('stop-camera').addEventListener('click',useDemo);$('demo').addEventListener('click',useDemo);$('upload').addEventListener('click',()=>$('file-input').click());$('file-input').addEventListener('change',(e)=>importImage(e.target.files[0]));$('reset').addEventListener('click',()=>{resetSelection();$('scene-caption').hidden=state.source!=='demo';setMode('lasso');});$('capture').addEventListener('click',capture);$('toggle-grid').addEventListener('click',()=>{state.grid=!state.grid;$('toggle-grid').setAttribute('aria-label',state.grid?'隐藏构图网格':'显示构图网格');});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  if (state.source === 'camera') {
    useDemo();
    toast('页面已进入后台，相机已关闭。返回后可重新打开。');
  } else if (state.cameraLoading) {
    sourceRevision++;
    stopStream();
  }
});window.addEventListener('pagehide',stopStream);
video.addEventListener('resize', () => {
  if (state.source !== 'camera' || state.cameraLoading || !video.videoWidth || !video.videoHeight) return;
  const aspect = video.videoWidth / video.videoHeight;
  if (Math.abs(scene.width / scene.height - aspect) < .002) return;
  resetSelection();
  setFrameSize(video.videoWidth, video.videoHeight);
  updateSourceUI();
  toast('画面方向已变化，请重新选择主体。');
});

let lastTracking = 0;
function tick(time) {
  if (!document.hidden) {
    if (time - state.lastFrame > (state.source === 'camera' ? 33 : 120)) {
      drawFrame();
      state.lastFrame = time;
    }
    if (time - lastTracking > 120 && state.source === 'camera' && state.selected && state.pointer?.action !== 'lasso' && !state.lost) {
      updateAnalysis();
      try {
        const tracked = tracker.update(analysis);
        state.selected = normalizeBounds(tracked.bounds);
        state.lost = tracked.lost;
      } catch {
        state.lost = true;
      }
      updateGuidance();
      updateHint();
      lastTracking = time;
    }
    drawOverlay();
  }
  requestAnimationFrame(tick);
}
useDemo();requestAnimationFrame(tick);
