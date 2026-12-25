import { boundsFromPoints, normalizeBounds, suggestCompositions, getMovementGuidance, clamp } from './composition.js';
import { SubjectTracker } from './tracker.js';

const $ = (id) => document.getElementById(id);
const scene = $('scene'), overlay = $('overlay'), video = $('video');
const ctx = scene.getContext('2d'), ink = overlay.getContext('2d');
const analysis = document.createElement('canvas');
const analysisCtx = analysis.getContext('2d', { willReadFrequently: true });
const tracker = new SubjectTracker();
const state = { source: 'demo', mode: 'tap', grid: true, selected: null, choices: [], choice: 0, pan: { x: 0, y: 0 }, lost: false, stream: null, image: null, facing: 'environment', pointer: null, lastFrame: 0, aligned: false, label: '', pendingCamera: 0, cameraLoading: false };
let toastTimer;
let sourceRevision = 0;
const demoSubjects = [
  { name: '电视塔', icon: '⌁', bounds: { x: .263, y: .218, width: .055, height: .408 } },
  { name: '落日', icon: '☀', bounds: { x: .675, y: .277, width: .096, height: .144 } },
  { name: '帆船', icon: '◭', bounds: { x: .566, y: .64, width: .116, height: .174 } },
];

function toast(message) { $('toast').textContent = message; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4200); }
function setMode(mode) { state.mode = mode; for (const name of ['tap', 'lasso', 'pan']) { const button = $(`mode-${name}`); button.classList.toggle('active', name === mode); button.setAttribute('aria-pressed', String(name === mode)); } overlay.style.cursor = mode === 'pan' ? 'grab' : 'crosshair'; updateHint(); }
function updateHint() {
  let text = state.mode === 'lasso' ? '用手指围绕主体画一个圈' : '轻点一个主角，或圈出你想拍的区域';
  if (state.selected && state.choices.length) {
    const guide = getMovementGuidance(state.selected, state.choices[state.choice].target, { frameAspect: scene.width / scene.height, tolerance: .038 });
    text = guide.aligned ? '位置刚好，保持稳定，按下快门' : `${guide.label}${state.source === 'camera' ? ' · 白点靠近目标圈' : ' · 用「移动」拖动演练'}`;
  } else if (state.mode === 'pan') text = '拖动画面，模拟调整镜头方向';
  if (state.lost) text = '跟踪已丢失，请重新点选或圈选主体';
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
function resetSelection() { state.selected = null; state.choices = []; state.lost = false; state.aligned = false; state.pointer = null; tracker.reset(); $('subject-card').classList.remove('selected'); $('subject-name').textContent = '等待选择主体'; $('subject-icon').textContent = '⌖'; $('subject-status').textContent = '在画面轻点或圈选'; $('subject-check').hidden = true; $('reset').hidden = true; $('selection-copy').textContent = '好的构图，从一个明确的主角开始。'; $('recommendation-note').textContent = '选择后解锁'; $('compositions').innerHTML = '<div class="empty-composition"><span class="mini-grid"><i></i></span><p>让主角成为画面的起点</p><small>选好主体后，查看三种构图建议</small></div>'; $('guidance-title').textContent = '先找到你的主角'; $('guidance-detail').textContent = '跟随目标圈，一点点靠近好构图。'; $('guidance-symbol').textContent = '✦'; $('guidance').classList.remove('aligned', 'lost'); $('alignment-badge').hidden = true; updateHint(); }
function updateSourceUI() { const live = state.source === 'camera'; $('source-label').innerHTML = `<span></span>${live ? '实时取景' : state.source === 'image' ? '本地照片' : '演示场景'}`; $('scene-caption').hidden = state.source !== 'demo' || !!state.selected; $('flip-camera').hidden = !live; $('stop-camera').hidden = !live; $('mode-pan').disabled = live; $('start-camera').innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5 6 8H3v12h18V8h-3l-2-3z"/><circle cx="12" cy="13" r="4"/></svg>${live ? '相机已开启' : '打开摄像头'}`; $('source-description').textContent = live ? '选择纹理清晰的主体，缓慢转动镜头。画面只在此设备处理。' : state.source === 'image' ? '点选或圈选主体后，可拖动画面模拟构图。照片只在当前设备使用。' : '演示中可以选中太阳、电视塔或帆船，再拖动画面调整位置。'; if (live && state.mode === 'pan') setMode('tap'); updateHint(); }
function useDemo() { sourceRevision++; stopStream(); if (state.image) state.image.close?.(); state.image = null; state.source = 'demo'; state.pan = { x: 0, y: 0 }; resetSelection(); setFrameSize(3, 2); setMode('tap'); updateSourceUI(); drawFrame(); }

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
function drawFrame() { ctx.fillStyle = '#192c2b'; ctx.fillRect(0, 0, scene.width, scene.height); if (state.source === 'demo') drawDemo(); else if (state.source === 'camera' && video.readyState >= 2) ctx.drawImage(video, 0, 0, scene.width, scene.height); else if (state.source === 'image' && state.image) { ctx.drawImage(state.image, state.pan.x * scene.width, state.pan.y * scene.height, scene.width, scene.height); } }
function updateAnalysis() { analysisCtx.drawImage(scene, 0, 0, analysis.width, analysis.height); }
function point(event) { const rect = overlay.getBoundingClientRect(); return { x: clamp((event.clientX - rect.left) / rect.width), y: clamp((event.clientY - rect.top) / rect.height) }; }
function selectSubject(points) { let bounds = boundsFromPoints(points); let subject; if (state.source === 'demo') { const p = points[0]; subject = demoSubjects.find((s) => { const b = s.bounds; return p.x >= b.x + state.pan.x - .025 && p.x <= b.x + b.width + state.pan.x + .025 && p.y >= b.y + state.pan.y - .025 && p.y <= b.y + b.height + state.pan.y + .025; }); if (points.length < 4 && subject) bounds = normalizeBounds({ ...subject.bounds, x: subject.bounds.x + state.pan.x, y: subject.bounds.y + state.pan.y }); } if (!bounds || bounds.width < .015 || bounds.height < .015) return; state.selected = bounds; state.label = subject?.name || '选中的区域'; state.lost = false; state.aligned = false; state.choices = suggestCompositions(bounds, { frameAspect: scene.width / scene.height }); state.choice = 0; $('subject-card').classList.add('selected'); $('subject-name').textContent = state.label; $('subject-icon').textContent = subject?.icon || '⌖'; $('subject-check').hidden = false; $('reset').hidden = false; $('selection-copy').textContent = '主角选好了，给它一个合适的位置。'; $('subject-status').textContent = state.source === 'camera' ? '正在跟踪画面纹理' : state.source === 'demo' ? '演示主体已选择' : '照片区域已选择'; $('scene-caption').hidden = true; $('recommendation-note').textContent = '按画面位置推荐'; if (state.source === 'camera') { updateAnalysis(); const initial = tracker.initialize(analysis, bounds); state.lost = initial.lost; if (state.lost) toast('这个区域纹理较少，请圈选轮廓更清晰的部分。'); } renderChoices(); updateHint(); updateGuidance(); }
function renderChoices() { const subtitles = { thirds: '自然 · 均衡', center: '集中 · 稳定', 'negative-space': '简洁 · 呼吸感' }; $('compositions').replaceChildren(...state.choices.map((c, index) => { const b = document.createElement('button'); b.className = `composition${index === state.choice ? ' active' : ''}`; b.setAttribute('aria-pressed', String(index === state.choice)); b.setAttribute('aria-label', `${c.label}：${c.description}`); b.innerHTML = `<span class="composition-thumb"><i style="left:${c.target.x*100}%;top:${c.target.y*100}%"></i></span><span><strong>${c.label}</strong><small>${subtitles[c.id]}</small></span><span class="radio"></span>`; b.addEventListener('click', () => { state.choice = index; state.aligned = false; renderChoices(); updateGuidance(); }); return b; })); }
function updateGuidance() { if (!state.selected) return; updateHint(); $('guidance').classList.toggle('lost', state.lost); if (state.lost) { $('guidance-title').textContent = '请重新选择主体'; $('guidance-detail').textContent = '跟踪暂时丢失，点选或圈选清晰区域重试。'; $('guidance-symbol').textContent = '⌖'; $('guidance').classList.remove('aligned'); $('alignment-badge').hidden = true; $('subject-status').textContent = '跟踪丢失 · 请重新选择'; state.aligned = false; return; } const guide = getMovementGuidance(state.selected, state.choices[state.choice].target, { frameAspect: scene.width / scene.height, tolerance: .038 }); const wasAligned = state.aligned; state.aligned = guide.aligned; $('guidance-title').textContent = guide.label; $('guidance-detail').textContent = state.source === 'camera' ? guide.detail : guide.aligned ? '位置刚好，按下快门保存这一帧。' : '切换「移动」后拖动画面，让白点进入目标圈。'; const arrows = { left:'←',right:'→',up:'↑',down:'↓','left-up':'↖','left-down':'↙','right-up':'↗','right-down':'↘' }; $('guidance-symbol').textContent = guide.aligned ? '✓' : arrows[guide.direction] || '⌖'; $('guidance').classList.toggle('aligned', guide.aligned); $('alignment-badge').hidden = !guide.aligned; if (guide.aligned && !wasAligned && state.source === 'camera') navigator.vibrate?.(45); }
function drawOverlay() { const w = overlay.width, h = overlay.height; ink.clearRect(0,0,w,h); ink.save(); ink.lineWidth = 1; if(state.grid){ink.strokeStyle='#ffffff35';for(const x of [1/3,2/3]){ink.beginPath();ink.moveTo(x*w,0);ink.lineTo(x*w,h);ink.stroke();}for(const y of [1/3,2/3]){ink.beginPath();ink.moveTo(0,y*h);ink.lineTo(w,y*h);ink.stroke();}} if(state.pointer?.points.length>1 && state.mode==='lasso'){ink.strokeStyle='#ecf4da';ink.lineWidth=3;ink.setLineDash([6,4]);ink.beginPath();state.pointer.points.forEach((p,i)=>i?ink.lineTo(p.x*w,p.y*h):ink.moveTo(p.x*w,p.y*h));ink.stroke();ink.setLineDash([]);}if(state.selected){const b=state.selected,cx=(b.x+b.width/2)*w,cy=(b.y+b.height/2)*h; const target=state.choices[state.choice].target,tx=target.x*w,ty=target.y*h; ink.strokeStyle=state.lost?'#efb75d':'#ffffffba';ink.lineWidth=2;const gap=10;const left=b.x*w,top=b.y*h,bw=b.width*w,bh=b.height*h;for(const [x,y,sx,sy] of [[left,top,1,1],[left+bw,top,-1,1],[left,top+bh,1,-1],[left+bw,top+bh,-1,-1]]){ink.beginPath();ink.moveTo(x+sx*gap,y);ink.lineTo(x,y);ink.lineTo(x,y+sy*gap);ink.stroke();}if(!state.lost){ink.strokeStyle='#ffffff70';ink.lineWidth=1;ink.setLineDash([5,6]);ink.beginPath();ink.moveTo(cx,cy);ink.lineTo(tx,ty);ink.stroke();ink.setLineDash([]);ink.strokeStyle=state.aligned?'#cfedb0':'#f4d779';ink.lineWidth=2;ink.beginPath();ink.arc(tx,ty,22,0,Math.PI*2);ink.stroke();ink.beginPath();ink.moveTo(tx-31,ty);ink.lineTo(tx-25,ty);ink.moveTo(tx+25,ty);ink.lineTo(tx+31,ty);ink.moveTo(tx,ty-31);ink.lineTo(tx,ty-25);ink.moveTo(tx,ty+25);ink.lineTo(tx,ty+31);ink.stroke();}ink.fillStyle=state.lost?'#efb75d':'#fff';ink.beginPath();ink.arc(cx,cy,5,0,Math.PI*2);ink.fill();}ink.restore(); }

overlay.addEventListener('pointerdown', (e) => { if(e.button!==0)return;overlay.setPointerCapture(e.pointerId); const p=point(e);state.pointer={id:e.pointerId,points:[p],origin:p,pan:{...state.pan},bounds:state.selected?{...state.selected}:null}; });
overlay.addEventListener('pointermove', (e) => {const drag=state.pointer;if(!drag||drag.id!==e.pointerId)return;const p=point(e);if(state.mode==='pan'&&state.source!=='camera'){let dx=clamp(p.x-drag.origin.x,-.32-drag.pan.x,.32-drag.pan.x),dy=clamp(p.y-drag.origin.y,-.24-drag.pan.y,.24-drag.pan.y);if(drag.bounds){dx=clamp(dx,-drag.bounds.x,1-drag.bounds.x-drag.bounds.width);dy=clamp(dy,-drag.bounds.y,1-drag.bounds.y-drag.bounds.height);state.selected=normalizeBounds({...drag.bounds,x:drag.bounds.x+dx,y:drag.bounds.y+dy});}state.pan={x:drag.pan.x+dx,y:drag.pan.y+dy};drawFrame();updateGuidance();}else if(state.mode==='lasso'){drag.points.push(p);} });
overlay.addEventListener('pointerup', (e) => {const drag=state.pointer;if(!drag||drag.id!==e.pointerId)return;state.pointer=null;overlay.releasePointerCapture(e.pointerId);if(state.mode==='tap')selectSubject([point(e)]);else if(state.mode==='lasso')selectSubject(drag.points);});
overlay.addEventListener('pointercancel', () => {state.pointer=null;});

async function openCamera(flip = false) {
  if (state.cameraLoading) return;
  if (state.source === 'camera' && !flip) {
    toast('相机已开启，点选或圈选画面里的主体。');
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
    setMode('tap');
    updateSourceUI();
    toast('相机已开启。点选或圈选纹理清晰的主体。');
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
    setMode('tap');
    updateSourceUI();
    drawFrame();
    toast('照片已载入，点选或圈选你的主角。');
  } catch {
    if (revision === sourceRevision) toast('这张照片无法读取，请选择 JPG、PNG 或 WebP 图片。');
  } finally {
    $('file-input').value = '';
  }
}

function capture() {drawFrame();scene.toBlob((blob)=>{if(!blob){toast('保存失败，请重试。');return;}const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=`cam-${new Date().toISOString().replaceAll(':','-')}.jpg`;link.click();setTimeout(()=>URL.revokeObjectURL(url),15000);$('viewfinder').classList.remove('flash');void $('viewfinder').offsetWidth;$('viewfinder').classList.add('flash');toast('照片已保存到浏览器下载，不包含构图辅助线。');},'image/jpeg',.95);}
for(const mode of ['tap','lasso','pan'])$(`mode-${mode}`).addEventListener('click',()=>setMode(mode));
$('start-camera').addEventListener('click',()=>openCamera());$('flip-camera').addEventListener('click',()=>{if(state.cameraLoading)return;state.facing=state.facing==='environment'?'user':'environment';openCamera(true);});$('stop-camera').addEventListener('click',useDemo);$('demo').addEventListener('click',useDemo);$('upload').addEventListener('click',()=>$('file-input').click());$('file-input').addEventListener('change',(e)=>importImage(e.target.files[0]));$('reset').addEventListener('click',()=>{resetSelection();$('scene-caption').hidden=state.source!=='demo';setMode('tap');});$('capture').addEventListener('click',capture);$('toggle-grid').addEventListener('click',()=>{state.grid=!state.grid;$('toggle-grid').setAttribute('aria-label',state.grid?'隐藏构图网格':'显示构图网格');});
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
    if (time - lastTracking > 120 && state.source === 'camera' && state.selected && !state.pointer && !state.lost) {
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
