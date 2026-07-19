"use strict";

/* =========================================================
   ▼▼ 設定値 ここを書き換えるだけで挙動を調整できます ▼▼
   ========================================================= */

// --- 表情データ ---
// 画像を使いたくなったら setFaceImage(id, 'パス') を呼ぶだけで
// そのタイプだけ自動的に画像描画へ切り替わります。
// 推奨フォーマット: PNG / 1:1の正方形 / 256x256px / 背景透過
// (SVGも描画は可能ですが、PNGの方が確実に動きます)
const FACE_TYPES = [
  { id:0, name:'にこにこ', color:'#FF8FA3', image:null },
  { id:1, name:'うっとり', color:'#7FD8BE', image:null },
  { id:2, name:'びっくり', color:'#6EC6FF', image:null },
  { id:3, name:'ウインク', color:'#FFD66B', image:null },
  { id:4, name:'ラブ',     color:'#FF7B54', image:null },
];

// --- テーマ設定 ---
// ゲーム開始時にどちらかのテーマがランダムに選ばれます。
// 顔画像は assets/images/<フォルダ名>/ 以下に置いてください。
// BGMは assets/audio/ 以下に置いてください。
// テーマを増やすにはこの配列に要素を追加するだけでOKです。
const SKIN_SETS = [
  {
    name: 'themeA',
    folder: 'assets/images/themeA',
    files: ['face0.png', 'face2.png', 'face3.png', 'face4.png', 'face5.png'],
    bgm:   'assets/audio/bgm1.mp3',
  },
  {
    name: 'themeB',
    folder: 'assets/images/themeB',
    files: ['face00.png', 'face02.png', 'face03.png', 'face04.png', 'face05.png'],
    bgm:   'assets/audio/bgm2.mp3',
  },
];

let currentSkin = null; // 現在選択中のテーマ

// テーマをランダムに選択して画像・BGMを切り替える
function applyRandomSkin(){
  currentSkin = SKIN_SETS[Math.floor(Math.random() * SKIN_SETS.length)];

  // 画像を読み込む
  FACE_TYPES.forEach((type, i) => {
    const url = `${currentSkin.folder}/${currentSkin.files[i]}`;
    const img = new Image();
    img.onload  = ()=>{ type.image = img; };
    img.onerror = ()=>{
      type.image = null;
      console.warn(`表情画像が見つかりません(プレースホルダー使用): ${url}`);
    };
    type.image = null; // 読み込み中はプレースホルダーにフォールバック
    img.src = url;
  });

  // BGMを切り替える(再生中なら一度止めて差し替え)
  pauseBgm();
  bgmEl.src = currentSkin.bgm;
  bgmEl.load();
}

// --- 物理 / フィールド ---
const LOGICAL_W = 320;
const LOGICAL_H = 460;
const PAD = 8;
const BALL_R = 26;
const GRAVITY = 1000;        // px/s^2
const FLOOR_RESTITUTION = 0.18;
const WALL_RESTITUTION = 0.3;
const VELOCITY_DAMPING = 0.992;
const COLLISION_ITER = 3;
const TARGET_COUNT = 50;     // フィールドに保つ顔の数
const CLEAR_DURATION = 0.26; // 消去アニメ時間(秒)
const ADJACENT_FACTOR = 1.3; // つなげられる距離の許容係数

// --- タイマー ---
const TIMER_SECONDS = 40;    // 顔を消すたびにこの値に戻る

/* ========================================================= */


/* ===================== DOM ===================== */
const canvas = document.getElementById('field');
const ctx = canvas.getContext('2d');
const scoreEl = document.getElementById('score');
const timerEl = document.getElementById('timer');
const overlayEl = document.getElementById('gameover-overlay');
const finalScoreEl = document.getElementById('final-score');
const retryBtn = document.getElementById('retry-btn');
const resetBtn = document.getElementById('reset-btn');
const bgmToggleBtn = document.getElementById('bgm-toggle');
const bgmEl = document.getElementById('bgm');

function setupCanvasResolution(){
  const dpr = window.devicePixelRatio || 1;
  canvas.width = LOGICAL_W * dpr;
  canvas.height = LOGICAL_H * dpr;
  canvas.style.aspectRatio = `${LOGICAL_W} / ${LOGICAL_H}`;
  ctx.setTransform(dpr,0,0,dpr,0,0);
}
setupCanvasResolution();

/* ===================== 状態 ===================== */
let balls = [];
let nextId = 1;
let chain = [];        // 接続中のボール配列
let dragging = false;

let score = 0;
let timeLeft = TIMER_SECONDS;
let timerInterval = null;
let isGameOver = false;
let bgmOn = true;

function randType(){ return Math.floor(Math.random()*FACE_TYPES.length); }

function spawnBall(type){
  const r = BALL_R;
  const x = PAD + r + Math.random() * (LOGICAL_W - 2*PAD - 2*r);
  balls.push({
    id: nextId++,
    type: type ?? randType(),
    x, y: -r - Math.random()*40,
    vx: (Math.random()-0.5)*30,
    vy: 0,
    r,
    clearT: 1,        // 1=通常 → 0で消滅(消去アニメ用)
    clearing: false,
  });
}

function fillField(){
  balls = [];
  for(let i=0;i<TARGET_COUNT;i++) spawnBall();
}

function spawnMultiple(count, startDelay=120, stagger=90){
  for(let i=0;i<count;i++){
    setTimeout(()=>{ if(!isGameOver) spawnBall(); }, startDelay + i*stagger);
  }
}

/* ===================== スコア ===================== */
// チェーン長nに対する獲得スコア。3つ:30 / 4つ:80 / 5つ:150 / 6つ:240 / 7つ:350 ...
function scoreForChain(n){
  const multiplier = Math.max(1, n-2);
  return 10 * n * multiplier;
}

function addScore(n){
  score += scoreForChain(n);
  scoreEl.textContent = score;
}

/* ===================== タイマー ===================== */
function updateTimerDisplay(){
  timerEl.textContent = timeLeft;
}

function resetTimer(){
  timeLeft = TIMER_SECONDS;
  updateTimerDisplay();
}

function startTimer(){
  clearInterval(timerInterval);
  timerInterval = setInterval(()=>{
    if(isGameOver) return;
    timeLeft -= 1;
    updateTimerDisplay();
    if(timeLeft <= 0){
      triggerGameOver();
    }
  }, 1000);
}

/* ===================== BGM ===================== */
bgmEl.addEventListener('error', ()=>{
  console.warn('BGMファイルが見つかりません。配置場所を確認してください:', BGM_SRC);
});

function playBgm(){
  if(!bgmOn || isGameOver) return;
  bgmEl.play().catch(()=>{ /* 自動再生がブロックされた場合は次の操作時に再試行されます */ });
}
function pauseBgm(){
  bgmEl.pause();
}

bgmToggleBtn.addEventListener('click', ()=>{
  bgmOn = !bgmOn;
  bgmToggleBtn.textContent = bgmOn ? '🎵' : '🔇';
  if(bgmOn) playBgm(); else pauseBgm();
});

/* ===================== 物理ステップ ===================== */
function stepPhysics(dt){
  for(const b of balls){
    if(b.clearing) continue;
    b.vy += GRAVITY * dt;
    b.vx *= VELOCITY_DAMPING;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
  }

  for(const b of balls){
    if(b.clearing) continue;
    const left = PAD + b.r, right = LOGICAL_W - PAD - b.r;
    if(b.x < left){ b.x = left; b.vx = -b.vx*WALL_RESTITUTION; }
    if(b.x > right){ b.x = right; b.vx = -b.vx*WALL_RESTITUTION; }
    const floor = LOGICAL_H - PAD - b.r;
    if(b.y > floor){
      b.y = floor;
      b.vy = (Math.abs(b.vy) > 40) ? -b.vy*FLOOR_RESTITUTION : 0;
    }
  }

  for(let iter=0; iter<COLLISION_ITER; iter++){
    for(let i=0;i<balls.length;i++){
      const a = balls[i];
      if(a.clearing) continue;
      for(let j=i+1;j<balls.length;j++){
        const b = balls[j];
        if(b.clearing) continue;
        const dx = b.x-a.x, dy = b.y-a.y;
        let dist = Math.hypot(dx,dy);
        const minDist = a.r+b.r;
        if(dist < minDist){
          if(dist < 0.001){ dist = 0.001; }
          const nx = dx/dist, ny = dy/dist;
          const overlap = (minDist-dist);
          a.x -= nx*overlap*0.5; a.y -= ny*overlap*0.5;
          b.x += nx*overlap*0.5; b.y += ny*overlap*0.5;

          const relVel = (b.vx-a.vx)*nx + (b.vy-a.vy)*ny;
          if(relVel < 0){
            const restitution = 0.05;
            const impulse = -(1+restitution)*relVel/2;
            a.vx -= impulse*nx; a.vy -= impulse*ny;
            b.vx += impulse*nx; b.vy += impulse*ny;
          }
        }
      }
    }
  }

  for(const b of balls){
    if(b.clearing){
      b.clearT -= dt / CLEAR_DURATION;
    }
  }
  const before = balls.length;
  balls = balls.filter(b => !(b.clearing && b.clearT <= 0));
  const removed = before - balls.length;
  if(removed > 0) refillAfterClear(removed);
}

function refillAfterClear(count){
  spawnMultiple(count);
}

/* ===================== 描画 ===================== */
function drawDot(x,y,r,color){
  ctx.beginPath();
  ctx.arc(x,y,r,0,Math.PI*2);
  ctx.fillStyle = color;
  ctx.fill();
}

function drawHeart(cx, cy, s){
  ctx.save();
  ctx.translate(cx,cy);
  ctx.fillStyle = '#4B3A4D';
  ctx.beginPath();
  ctx.moveTo(0, s*0.35);
  ctx.bezierCurveTo(-s, -s*0.4, -s*0.5, -s*0.9, 0, -s*0.15);
  ctx.bezierCurveTo(s*0.5, -s*0.9, s, -s*0.4, 0, s*0.35);
  ctx.fill();
  ctx.restore();
}

function drawFacePlaceholder(b, type){
  const r = b.r * Math.max(b.clearT,0);
  ctx.save();
  ctx.translate(b.x, b.y);

  ctx.beginPath();
  ctx.arc(0,0,r,0,Math.PI*2);
  ctx.fillStyle = type.color;
  ctx.fill();

  if(r > 4){
    ctx.fillStyle = '#4B3A4D';
    ctx.strokeStyle = '#4B3A4D';
    ctx.lineWidth = Math.max(1.5, r*0.07);

    switch(type.id){
      case 0: // にこにこ
        drawDot(-r*0.28,-r*0.08, r*0.09, '#4B3A4D');
        drawDot( r*0.28,-r*0.08, r*0.09, '#4B3A4D');
        ctx.beginPath();
        ctx.arc(0, r*0.05, r*0.34, 0.15*Math.PI, 0.85*Math.PI);
        ctx.stroke();
        break;
      case 1: // うっとり(閉じ目)
        ctx.beginPath();
        ctx.moveTo(-r*0.4,-r*0.05); ctx.quadraticCurveTo(-r*0.28, r*0.05, -r*0.16,-r*0.05);
        ctx.moveTo( r*0.16,-r*0.05); ctx.quadraticCurveTo( r*0.28, r*0.05,  r*0.4,-r*0.05);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, r*0.3, r*0.12, 0, Math.PI);
        ctx.stroke();
        break;
      case 2: // びっくり
        drawDot(-r*0.28,-r*0.1, r*0.13, '#4B3A4D');
        drawDot( r*0.28,-r*0.1, r*0.13, '#4B3A4D');
        ctx.beginPath();
        ctx.arc(0, r*0.32, r*0.16, 0, Math.PI*2);
        ctx.fillStyle = '#4B3A4D';
        ctx.fill();
        break;
      case 3: // ウインク
        drawDot(-r*0.28,-r*0.08, r*0.09, '#4B3A4D');
        ctx.beginPath();
        ctx.moveTo(r*0.16,-r*0.08); ctx.quadraticCurveTo(r*0.28, r*0.02, r*0.4,-r*0.08);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, r*0.05, r*0.3, 0.15*Math.PI, 0.85*Math.PI);
        ctx.stroke();
        break;
      case 4: // ラブ(ハート目)
        drawHeart(-r*0.28, -r*0.05, r*0.16);
        drawHeart( r*0.28, -r*0.05, r*0.16);
        ctx.beginPath();
        ctx.arc(0, r*0.28, r*0.16, 0.1*Math.PI, 0.9*Math.PI);
        ctx.stroke();
        break;
    }
  }
  ctx.restore();
}

function drawBall(b){
  const type = FACE_TYPES[b.type];
  if(type.image && type.image.complete){
    const r = b.r * Math.max(b.clearT,0);
    ctx.save();
    ctx.beginPath();
    ctx.arc(b.x,b.y,r,0,Math.PI*2);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(type.image, b.x-r, b.y-r, r*2, r*2);
    ctx.restore();
  } else {
    drawFacePlaceholder(b, type);
  }
  if(b.selected){
    ctx.beginPath();
    ctx.arc(b.x,b.y,b.r*0.95,0,Math.PI*2);
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 3;
    ctx.stroke();
  }
}

function drawConnector(){
  if(chain.length<2) return;
  const color = FACE_TYPES[chain[0].type].color;
  const t = performance.now()/250;
  ctx.lineCap = 'round';
  for(let i=0;i<chain.length-1;i++){
    const p1 = chain[i], p2 = chain[i+1];
    const mx = (p1.x+p2.x)/2, my=(p1.y+p2.y)/2;
    const dx = p2.x-p1.x, dy=p2.y-p1.y;
    const len = Math.hypot(dx,dy) || 1;
    const nx = -dy/len, ny = dx/len;
    const wobble = Math.sin(t+i)*6;
    const cx = mx+nx*wobble, cy = my+ny*wobble;
    ctx.beginPath();
    ctx.moveTo(p1.x,p1.y);
    ctx.quadraticCurveTo(cx,cy,p2.x,p2.y);
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
}

function render(){
  ctx.clearRect(0,0,LOGICAL_W,LOGICAL_H);
  for(const b of balls) drawBall(b);
  drawConnector();
}

/* ===================== ポインタ操作(ドラッグでつなぐ) ===================== */
function toLogical(clientX, clientY){
  const rect = canvas.getBoundingClientRect();
  const scaleX = rect.width / LOGICAL_W;
  const scaleY = rect.height / LOGICAL_H;
  return { x:(clientX-rect.left)/scaleX, y:(clientY-rect.top)/scaleY };
}

function ballAt(x,y){
  for(let i=balls.length-1;i>=0;i--){
    const b = balls[i];
    if(b.clearing) continue;
    if(Math.hypot(b.x-x, b.y-y) <= b.r) return b;
  }
  return null;
}

function clearSelection(){
  for(const b of chain) b.selected = false;
  chain = [];
}

function onDown(e){
  if(isGameOver) return;
  playBgm(); // 初回操作時にBGM再生を試みる(自動再生制限対策)
  const p = toLogical(e.clientX, e.clientY);
  const b = ballAt(p.x,p.y);
  if(!b) return;
  dragging = true;
  clearSelection();
  chain = [b];
  b.selected = true;
  e.preventDefault();
}

function onMove(e){
  if(!dragging || isGameOver) return;
  const p = toLogical(e.clientX, e.clientY);
  const b = ballAt(p.x,p.y);
  if(!b) return;
  const last = chain[chain.length-1];

  if(chain.length>1 && b === chain[chain.length-2]){
    last.selected = false;
    chain.pop();
    return;
  }
  if(chain.includes(b)) return;
  if(b.type !== chain[0].type) return;
  const dist = Math.hypot(b.x-last.x, b.y-last.y);
  if(dist > (b.r+last.r)*ADJACENT_FACTOR) return;

  b.selected = true;
  chain.push(b);
}

function onUp(){
  if(!dragging) return;
  dragging = false;
  if(chain.length >= 3){
    addScore(chain.length);
    // 5個以上消したとき(n-4)秒追加。タイマー上限はTIMER_SECONDSまで
    const bonus = Math.max(0, chain.length - 4);
    if(bonus > 0){
      timeLeft = Math.min(timeLeft + bonus, TIMER_SECONDS);
      updateTimerDisplay();
    }
    for(const b of chain){ b.clearing = true; }
  }
  clearSelection();
}

canvas.addEventListener('pointerdown', onDown);
window.addEventListener('pointermove', onMove);
window.addEventListener('pointerup', onUp);

/* ===================== ゲーム制御 ===================== */
function triggerGameOver(){
  isGameOver = true;
  clearInterval(timerInterval);
  pauseBgm();
  finalScoreEl.textContent = score;
  overlayEl.classList.remove('hidden');
}

function restartGame(){
  isGameOver = false;
  score = 0;
  scoreEl.textContent = score;
  resetTimer();
  applyRandomSkin(); // テーマ・BGMをランダム選択
  fillField();
  overlayEl.classList.add('hidden');
  startTimer();
  if(bgmOn) playBgm();
}

retryBtn.addEventListener('click', restartGame);
resetBtn.addEventListener('click', restartGame);

const shuffleBtn = document.getElementById('shuffle-btn');
shuffleBtn.addEventListener('click', ()=>{
  if(isGameOver) return;
  // -5秒ペナルティ(残り時間が5秒以下の場合は1秒まで減らす)
  timeLeft = Math.max(1, timeLeft - 5);
  updateTimerDisplay();
  // 全ボールを消去して新しい顔を40個落とす
  balls = [];
  for(let i=0;i<TARGET_COUNT;i++){
    setTimeout(()=>{ if(!isGameOver) spawnBall(); }, i*30);
  }
});

/* ===================== メインループ ===================== */
let lastT = performance.now();
function loop(now){
  let dt = (now-lastT)/1000;
  lastT = now;
  dt = Math.min(dt, 1/30); // 大きすぎるdtでの貫通を防止
  if(!isGameOver) stepPhysics(dt);
  render();
  requestAnimationFrame(loop);
}

/* ===================== 初期化 ===================== */
applyRandomSkin(); // 最初のテーマをランダム選択
fillField();
updateTimerDisplay();
startTimer();
requestAnimationFrame(loop);
