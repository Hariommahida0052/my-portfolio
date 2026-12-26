/* ================================================================
   PARALLEL TASK-QUEUE BRUSH PAINT ENGINE (v4)
   - Zero scribble trails / zero canvas: ONLY brushes & real content
   - 5 flat brushes working in parallel on desktop (2 on mobile)
   - Per-section task queue: free brush immediately grabs next unlocked task
   - Tasks stagger 0.15s apart; two brushes NEVER share an element
   - Strict ordering only inside cards (bg -> border -> drawing -> meta -> title -> text -> tags -> button)
   - Scroll to next section ONLY after ALL brushes finish current section
   - Permanent data-p="done" reveal; temporary SVG/masks deleted immediately on finish
   - No autoplay; floating "Paint my portfolio" button; Pause/Resume, Skip, Replay, 1x/1.5x/2x
   ================================================================ */

import { loadBebasStrokeData, buildHeadingController } from './letter-painter.js';

// 5 brush actor specs (desktop uses all 5; mobile uses first 2)
const BRUSH_POOL_SPECS = [
  { id: 0, key: 'lg', cls: 'paint-brush--lg', defaultColor: '#790B13' },
  { id: 1, key: 'md', cls: 'paint-brush--md', defaultColor: '#2B1416' },
  { id: 2, key: 'md', cls: 'paint-brush--md', defaultColor: '#C48B86' },
  { id: 3, key: 'sm', cls: 'paint-brush--sm', defaultColor: '#C9A27A' },
  { id: 4, key: 'sm', cls: 'paint-brush--sm', defaultColor: '#790B13' },
];

function createFlatBrushSvg(idx, initialColor) {
  const uid = `fb${idx}`;
  // Exact painting tip sits at (0, 0). Handle sweeps cleanly along (+X, +Y).
  return `
    <svg viewBox="0 0 100 100" width="100%" height="100%" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <defs>
        <linearGradient id="${uid}Wood" x1="34" y1="48" x2="48" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#351C12"/>
          <stop offset="28%" stop-color="#7B472B"/>
          <stop offset="52%" stop-color="#BF8257"/>
          <stop offset="76%" stop-color="#6A3921"/>
          <stop offset="100%" stop-color="#2B150E"/>
        </linearGradient>
        <linearGradient id="${uid}Metal" x1="18" y1="34" x2="34" y2="18" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#6E6662"/>
          <stop offset="26%" stop-color="#DAD3CE"/>
          <stop offset="50%" stop-color="#FFFFFF"/>
          <stop offset="74%" stop-color="#B8B0AA"/>
          <stop offset="100%" stop-color="#564F4B"/>
        </linearGradient>
      </defs>

      <!-- Fine flat bristle tuft (flexes subtly with movement) -->
      <g class="brush-bristles">
        <path d="M2 10 L10 2 L27 16 L16 27 Z" fill="#C9B29A" stroke="rgba(255,244,230,0.65)" stroke-width="0.9" stroke-linejoin="round"/>
        <path d="M3.2 9.2 L17.4 25.4 M4.6 7.8 L19.2 23.6 M6.0 6.4 L21.0 21.8 M7.4 5.0 L22.8 20.0 M8.8 3.6 L24.6 18.2 M9.8 2.8 L26.0 16.8" stroke="rgba(43,20,22,0.3)" stroke-width="0.65" stroke-linecap="round"/>
        <path d="M3.9 8.5 L18.3 24.5 M6.7 5.7 L21.9 20.9 M9.3 3.2 L25.3 17.5" stroke="rgba(255,250,242,0.4)" stroke-width="0.55" stroke-linecap="round"/>
        <path class="brush-wet-tip" d="M1.2 10.6 L10.6 1.2 L17.4 7.2 C13.2 10.8 10.8 13.2 7.2 17.4 Z" fill="${initialColor}" stroke="rgba(255,246,236,0.58)" stroke-width="0.7" stroke-linejoin="round"/>
        <path d="M2.6 9.6 L9.6 2.6" stroke="rgba(255,255,255,0.55)" stroke-width="1.2" stroke-linecap="round"/>
      </g>

      <!-- Shiny brushed-metal ferrule with TWO raised crimp bands -->
      <path d="M15.4 27.6 L27.6 15.4 L39.2 27.0 L27.0 39.2 Z" fill="url(#${uid}Metal)" stroke="rgba(255,246,236,0.5)" stroke-width="0.85" stroke-linejoin="round"/>
      <path d="M18.6 30.8 L30.8 18.6" stroke="#6E635E" stroke-width="1.8" stroke-linecap="round"/>
      <path d="M18.2 30.2 L30.2 18.2" stroke="rgba(255,255,255,0.8)" stroke-width="0.9" stroke-linecap="round"/>
      <path d="M22.8 35.0 L35.0 22.8" stroke="#6E635E" stroke-width="1.8" stroke-linecap="round"/>
      <path d="M22.4 34.4 L34.4 22.4" stroke="rgba(255,255,255,0.8)" stroke-width="0.9" stroke-linecap="round"/>
      <path d="M21.0 26.8 L28.4 34.2" stroke="rgba(255,255,255,0.72)" stroke-width="2.1" stroke-linecap="round"/>

      <!-- Glossy tapered wooden handle -->
      <path d="M27.6 38.6 L38.6 27.6 C49.4 36.8 66.2 53.0 87.2 74.8 C93.8 81.6 96.4 88.2 93.4 92.4 C90.4 96.4 83.6 94.8 76.2 88.0 C54.8 68.4 37.8 50.0 27.6 38.6 Z"
            fill="url(#${uid}Wood)" stroke="rgba(255,240,220,0.42)" stroke-width="0.8" stroke-linejoin="round"/>
      <path d="M35.8 32.8 C48.2 44.0 64.4 59.8 84.8 80.2" stroke="rgba(255,244,230,0.5)" stroke-width="2.0" stroke-linecap="round"/>
      <path d="M32.0 37.2 C44.0 49.4 59.8 65.4 79.4 84.4" stroke="rgba(25,12,8,0.28)" stroke-width="1.35" stroke-linecap="round"/>
      <path class="brush-collar" d="M28.2 38.0 L38.0 28.2 L41.2 31.4 L31.4 41.2 Z" fill="${initialColor}"/>
      <path class="brush-cap" d="M81.6 86.0 C86.4 90.6 91.2 93.4 93.2 91.4 C95.0 89.6 92.6 84.6 87.6 79.4 Z" fill="${initialColor}"/>
    </svg>
  `;
}

function createRackBrushSvg(color) {
  return `
    <svg viewBox="0 0 14 30" fill="none" aria-hidden="true">
      <rect x="4.5" y="13" width="5" height="15" rx="1.6" fill="#8C5938" stroke="#3B2014" stroke-width="0.45"/>
      <rect x="3.5" y="9" width="7" height="4.8" rx="0.6" fill="#DFD8D3" stroke="#5A4D48" stroke-width="0.45"/>
      <line x1="3.5" y1="10.7" x2="10.5" y2="10.7" stroke="#7A6D67" stroke-width="0.5"/>
      <line x1="3.5" y1="12.3" x2="10.5" y2="12.3" stroke="#7A6D67" stroke-width="0.5"/>
      <path d="M3.2 9 L2.8 3.2 L11.2 3.2 L10.8 9 Z" fill="#C9B29A"/>
      <path d="M2.8 3.2 L11.2 3.2 L11.0 5.6 L3.0 5.6 Z" fill="${color}"/>
    </svg>
  `;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function formatCount(val, decimals) {
  return decimals > 0 ? val.toFixed(decimals) : String(Math.round(val));
}

function seededNoise(seed, i) {
  const x = Math.sin(seed * 127.1 + i * 311.7) * 43758.5453123;
  return (x - Math.floor(x)) * 2 - 1;
}

function buildLineClip(p, lines, seed) {
  if (p <= 0.002) return 'inset(0 100% 0 0)';
  if (p >= 0.998) return 'none';
  if (lines <= 1) {
    const x = clamp(p * 104 - 2, 0, 100);
    return `polygon(0% 0%, ${Math.min(100, x + 1.4).toFixed(1)}% 0%, ${Math.max(0, x - 1.4).toFixed(1)}% 50%, ${Math.min(100, x + 1.0).toFixed(1)}% 100%, 0% 100%)`;
  }
  const scaled = p * lines;
  const active = Math.min(lines - 1, Math.floor(scaled));
  const lp = clamp(scaled - active, 0, 1);
  const bh = 100 / lines;
  const y0 = active * bh;
  const y1 = (active + 1) * bh;
  const bx = clamp(lp * 104 - 2, 0, 100);
  const pts = ['0% 0%'];
  if (active > 0) {
    pts.push('100% 0%');
    pts.push(`100% ${y0.toFixed(1)}%`);
  }
  for (let i = 0; i <= 4; i++) {
    const yy = y0 + (i / 4) * bh;
    const xx = clamp(bx + seededNoise(seed + active * 7, i) * 2.2, 0, 100);
    pts.push(`${xx.toFixed(1)}% ${yy.toFixed(1)}%`);
  }
  pts.push(`0% ${y1.toFixed(1)}%`);
  if (y1 < 100) pts.push('0% 100%');
  return `polygon(${pts.join(', ')})`;
}

function buildDiagonalClip(p) {
  if (p <= 0.002) return 'polygon(0% 0%, 0% 0%, 0% 0%)';
  if (p >= 0.998) return 'none';
  const d = p * 212;
  const pts = ['0% 0%'];
  if (d <= 100) {
    pts.push(`${d.toFixed(1)}% 0%`);
    pts.push(`0% ${d.toFixed(1)}%`);
  } else {
    const over = d - 100;
    pts.push('100% 0%');
    pts.push(`100% ${Math.min(100, over).toFixed(1)}%`);
    pts.push(`${Math.min(100, over).toFixed(1)}% 100%`);
    pts.push('0% 100%');
  }
  return `polygon(${pts.join(', ')})`;
}

function estimateLines(el) {
  if (!el) return 1;
  const cs = getComputedStyle(el);
  const lh = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 16) * 1.45;
  return Math.max(1, Math.min(6, Math.round(el.getBoundingClientRect().height / lh)));
}

function getTargetScrollY(el, align = 'top', extraOffset = 68) {
  if (!el) return 0;
  const r = el.getBoundingClientRect();
  const absTop = r.top + window.scrollY;
  const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  if (align === 'bottom') return maxScroll;
  if (align === 'center') {
    return clamp(absTop - (window.innerHeight - r.height) * 0.5, 0, maxScroll);
  }
  return clamp(absTop - extraOffset, 0, maxScroll);
}

export function initPaintEngine({ lenis, onAllDone, onReplayReset } = {}) {
  const brushStage = document.getElementById('brushStage');
  const launchBtn = document.getElementById('paintLaunchBtn');
  const hudEl = document.getElementById('paintHud');
  const hudStepEl = document.getElementById('paintHudStep');
  const hudPctEl = document.getElementById('paintHudPct');
  const hudFillEl = document.getElementById('paintHudFill');
  const pauseBtn = document.getElementById('paintPauseBtn');
  const skipBtn = document.getElementById('paintSkipBtn');
  const speedBtn = document.getElementById('paintSpeedBtn');
  const replayBtn = document.getElementById('paintReplayBtn');
  const rackIcons = [...document.querySelectorAll('.rack-brush')];

  if (!brushStage || !launchBtn) {
    return { start: () => {}, replay: () => {}, skipAll: () => {} };
  }

  rackIcons.forEach((icon, i) => {
    icon.innerHTML = createRackBrushSvg(BRUSH_POOL_SPECS[i % BRUSH_POOL_SPECS.length].defaultColor);
  });

  /* ----------------------------------------------------------------
     Brush Pool (5 on desktop >= 768px, 2 on mobile < 768px)
     ---------------------------------------------------------------- */
  const isMobile = () => window.innerWidth < 768;
  let isMobileMode = isMobile();
  let lastViewportW = window.innerWidth;
  let brushes = [];

  function getMobileSafeBounds() {
    const topbar = document.getElementById('topbar');
    const topB = topbar ? topbar.getBoundingClientRect().bottom : 58;
    const hudR = hudEl && !hudEl.classList.contains('is-hidden') ? hudEl.getBoundingClientRect() : null;
    const botT = hudR ? hudR.top : window.innerHeight - 66;
    return {
      safeTop: topB + 8,
      safeBottom: botT - 10,
      stageTop: brushStage.getBoundingClientRect().top || 0,
    };
  }

  function initBrushes() {
    brushStage.innerHTML = '';
    const count = isMobileMode ? 2 : 5;
    brushes = [];
    for (let i = 0; i < count; i++) {
      const spec = BRUSH_POOL_SPECS[i];
      const node = document.createElement('div');
      node.className = `paint-brush ${spec.cls}`;
      node.innerHTML = createFlatBrushSvg(spec.id, spec.defaultColor);
      brushStage.appendChild(node);
      brushes.push({
        ...spec,
        node,
        wetTipEl: node.querySelector('.brush-wet-tip'),
        collarEl: node.querySelector('.brush-collar'),
        capEl: node.querySelector('.brush-cap'),
        bristlesEl: node.querySelector('.brush-bristles'),
        x: -140,
        y: 120 + i * 70,
        angle: -10,
        color: spec.defaultColor,
        visible: false,
        busyTask: null,
      });
    }
  }
  initBrushes();

  function setBrushColor(brush, color) {
    if (brush.color === color) return;
    brush.color = color;
    if (brush.wetTipEl) brush.wetTipEl.setAttribute('fill', color);
    if (brush.collarEl) brush.collarEl.setAttribute('fill', color);
    if (brush.capEl) brush.capEl.setAttribute('fill', color);
  }

  function moveBrush(brush, tx, ty, color, dt) {
    setBrushColor(brush, color);
    let cx = clamp(tx, 10, window.innerWidth - 18);
    let cy = clamp(ty, 10, window.innerHeight - 18);

    // Mobile-only: keep brushes strictly below sticky nav & above control bar
    // (position: fixed is viewport-relative, so do NOT subtract stageTop!)
    if (isMobileMode) {
      const { safeTop, safeBottom } = getMobileSafeBounds();
      cy = clamp(cy, safeTop, safeBottom - 10);
      cx = clamp(cx, 8, window.innerWidth - 14);
    }
    const dx = cx - brush.x;
    const dy = cy - brush.y;
    const alpha = brush.visible ? 1 - Math.exp(-26 * dt) : 1;
    const nx = brush.x + dx * alpha;
    const ny = brush.y + dy * alpha;
    const vx = (nx - brush.x) / Math.max(0.008, dt);
    const vy = (ny - brush.y) / Math.max(0.008, dt);
    const targetAng = clamp(vx * 0.012 - 9 + vy * 0.005, -26, 18);
    const ang = brush.angle + (targetAng - brush.angle) * (1 - Math.exp(-16 * dt));
    const bend = clamp(-vx * 0.022, -10, 10);

    brush.x = nx;
    brush.y = ny;
    brush.angle = ang;
    brush.visible = true;
    brush.node.classList.add('is-visible');
    brush.node.style.transform = `translate3d(${nx.toFixed(1)}px, ${ny.toFixed(1)}px, 0) rotate(${ang.toFixed(1)}deg)`;
    if (brush.bristlesEl) {
      brush.bristlesEl.style.transform = `skewX(${bend.toFixed(1)}deg)`;
    }
  }

  function hideBrush(brush) {
    brush.visible = false;
    brush.node.classList.remove('is-visible');
  }

  function hideAllBrushes() {
    brushes.forEach((b) => {
      b.busyTask = null;
      hideBrush(b);
    });
  }

  /* ----------------------------------------------------------------
     Element State Helpers (zero disappearing text!)
     ---------------------------------------------------------------- */
  let strokeData = null;
  const letterCtrls = new Map();
  const svgDrawCache = new Map();

  function markHidden(el) {
    if (!el) return;
    el.setAttribute('data-p', 'hide');
    el.style.clipPath = '';
    el.style.opacity = '';
    el.style.transform = '';
    el.style.visibility = '';
  }

  function markSurfaceHidden(el) {
    if (!el) return;
    el.setAttribute('data-p-surface', 'hide');
  }

  function markDone(el) {
    if (!el) return;
    el.setAttribute('data-p', 'done');
    el.style.clipPath = '';
    el.style.opacity = '';
    el.style.transform = '';
    el.style.visibility = '';
    el.classList.remove('letter-paint-active');
  }

  function markSurfaceDone(el) {
    if (!el) return;
    el.removeAttribute('data-p-surface');
    el.style.clipPath = '';
  }

  function prepareSvgMockup(svgEl) {
    if (!svgEl) return [];
    const shapes = [...svgEl.querySelectorAll('path, rect, line, circle')];
    const texts = [...svgEl.querySelectorAll('text')];
    const items = [];
    shapes.forEach((shape) => {
      let len = 80;
      try {
        len = Math.max(1, shape.getTotalLength());
      } catch {
        len = 80;
      }
      shape.style.strokeDasharray = `${len.toFixed(2)} ${(len + 8).toFixed(2)}`;
      shape.style.strokeDashoffset = `${len.toFixed(2)}`;
      shape.style.opacity = '0';
      items.push({ el: shape, len, isText: false });
    });
    texts.forEach((txt) => {
      txt.style.opacity = '0';
      items.push({ el: txt, len: 0, isText: true });
    });
    svgEl.setAttribute('data-p', 'done');
    svgDrawCache.set(svgEl, items);
    return items;
  }

  function restoreSvgMockup(svgEl) {
    if (!svgEl) return;
    const items = svgDrawCache.get(svgEl);
    if (!items) return;
    items.forEach(({ el, isText }) => {
      if (isText) {
        el.style.opacity = '';
      } else {
        el.style.strokeDasharray = '';
        el.style.strokeDashoffset = '';
        el.style.opacity = '';
      }
    });
    svgEl.setAttribute('data-p', 'done');
  }

  /* ----------------------------------------------------------------
     Build Section Phases with Parallel Task Queues
     (Tasks start 0.15s apart; strict order ONLY inside a card / photo)
     ---------------------------------------------------------------- */
  let taskIdSeq = 0;

  function makeTask(def) {
    if (!def.el && def.mode !== 'bg') return null;
    taskIdSeq += 1;
    return {
      id: def.id || `t${taskIdSeq}`,
      after: def.after || null, // single task id or array of ids
      mode: def.mode || 'clip', // 'clip' | 'diag' | 'surface' | 'bg' | 'letters' | 'svg'
      el: def.el,
      dur: def.dur || 0.7,
      color: def.color || '#790B13',
      lines: def.lines || 1,
      seed: taskIdSeq * 1.73,
      dualBrush: Boolean(def.dualBrush), // PORTFOLIO uses 2 brushes cleanly (left+right)
      countEl: def.countEl || null,
      hideSketchAfter: Boolean(def.hideSketchAfter),
      label: def.label || 'Painting',
      minReleaseDelay: def.delay || 0,
      status: 'waiting', // 'waiting' | 'active' | 'done'
      progress: 0,
      maxP: 0,
      assignedBrush: null,
      partnerBrush: null,
    };
  }

  function buildPhases() {
    taskIdSeq = 0;
    const q = (s) => document.querySelector(s);
    const qa = (s) => [...document.querySelectorAll(s)];

    const heroTasks = [
      makeTask({ id: 'h-nav-b', el: q('.topbar-brand'), dur: 0.55, color: '#790B13', label: 'Hero · Nav' }),
      makeTask({ id: 'h-nav-l', el: q('.topbar-nav'), dur: 0.75, color: '#2B1416', label: 'Hero · Links' }),
      makeTask({ id: 'h-nav-c', el: q('.topbar-cta'), dur: 0.5, color: '#790B13', label: 'Hero · CTA' }),
      makeTask({ id: 'h-sand', el: q('.brush-hero-sand'), dur: 0.65, color: '#C9A27A', label: 'Hero · Accent' }),
      makeTask({ id: 'h-word', mode: 'letters', el: q('.hero-word'), dur: 2.3, color: '#790B13', dualBrush: true, label: 'Hero · PORTFOLIO' }),
      makeTask({ id: 'h-rose', el: q('.brush-hero-rose'), dur: 0.6, color: '#C48B86', label: 'Hero · Accent' }),

      // Photo sequence: print surface -> sketch -> colour portrait
      makeTask({ id: 'h-pf', mode: 'surface', el: q('.hero-print'), dur: 0.65, color: '#FFF0DC', label: 'Hero · Print' }),
      makeTask({ id: 'h-sk', after: 'h-pf', mode: 'diag', el: q('.hero-print .photo-print-img--sketch'), dur: 1.15, color: '#2B1416', label: 'Hero · Sketch' }),
      makeTask({ id: 'h-lv', after: 'h-sk', mode: 'diag', el: q('.hero-print .photo-print-img--live'), dur: 1.35, color: '#790B13', hideSketchAfter: true, label: 'Hero · Portrait' }),

      // Left column running in parallel with photo & stats!
      makeTask({ id: 'h-role', el: q('.hero-role'), dur: 0.55, color: '#6E5552', label: 'Hero · Role' }),
      makeTask({ id: 'h-name', after: 'h-role', mode: 'letters', el: q('.hero-name'), dur: 1.25, color: '#2B1416', label: 'Hero · HARIOM.' }),
      makeTask({ id: 'h-cta', after: 'h-name', el: q('.hero-cta'), dur: 0.55, color: '#790B13', label: 'Hero · Button' }),

      // Stats running in parallel right alongside!
      ...qa('.hero-right .stat-item').map((item, i) =>
        makeTask({
          id: `h-stat-${i}`,
          el: item,
          dur: 0.85,
          color: i === 1 ? '#C48B86' : '#790B13',
          countEl: item.querySelector('.stat-num[data-count]'),
          label: `Hero · Stat ${i + 1}`,
        })
      ),
    ].filter(Boolean);

    // Build Projects card tasks with strict internal card ordering,
    // while Stayzium & AarogyaCare paint SIDE-BY-SIDE simultaneously!
    const projectCards = qa('.project-card');
    const cardTasks = (card, prefix, name) => {
      if (!card) return [];
      return [
        makeTask({ id: `${prefix}-bg`, after: 'p-bg', mode: 'surface', el: card, dur: 0.65, color: '#FFF0DC', label: `${name} · Card` }),
        makeTask({ id: `${prefix}-fr`, after: `${prefix}-bg`, mode: 'surface', el: card.querySelector('.mockup-frame'), dur: 0.45, color: '#790B13', label: `${name} · Frame` }),
        makeTask({ id: `${prefix}-sv`, after: `${prefix}-fr`, mode: 'svg', el: card.querySelector('.mockup-svg'), dur: 1.9, color: '#790B13', label: `${name} · Drawing` }),
        makeTask({ id: `${prefix}-mt`, after: `${prefix}-sv`, el: card.querySelector('.project-meta'), dur: 0.42, color: '#6E5552', label: `${name} · Meta` }),
        makeTask({ id: `${prefix}-ti`, after: `${prefix}-mt`, mode: 'letters', el: card.querySelector('.project-title'), dur: 0.95, color: '#2B1416', label: `${name} · Title` }),
        makeTask({ id: `${prefix}-ds`, after: `${prefix}-ti`, el: card.querySelector('.project-desc'), dur: 0.65, color: '#6E5552', lines: estimateLines(card.querySelector('.project-desc')), label: `${name} · Text` }),
        makeTask({ id: `${prefix}-tg`, after: `${prefix}-ds`, el: card.querySelector('.tag-list'), dur: 0.55, color: '#790B13', label: `${name} · Tags` }),
        makeTask({ id: `${prefix}-ft`, after: `${prefix}-tg`, el: card.querySelector('.project-foot'), dur: 0.45, color: '#790B13', label: `${name} · Action` }),
      ].filter(Boolean);
    };

    const projectsTasks = [
      // Solid burgundy background brushed FIRST (< 0.8s so never empty!)
      makeTask({ id: 'p-bg', mode: 'bg', el: q('#projectsBgPaint'), dur: 0.78, color: '#790B13', label: 'Projects · Wall' }),
      // Simultaneously after burgundy bg: heading, intro text, Stayzium card, AarogyaCare card!
      makeTask({ id: 'p-kick', after: 'p-bg', el: q('.projects-band .section-kicker'), dur: 0.42, color: '#C9A27A', label: 'Projects · Label' }),
      makeTask({ id: 'p-head', after: 'p-bg', mode: 'letters', el: q('#projects-heading'), dur: 1.75, color: '#FFF0DC', label: 'Projects · Heading' }),
      makeTask({ id: 'p-note', after: 'p-bg', el: q('.projects-band .section-note'), dur: 0.75, color: '#FFF0DC', lines: 2, label: 'Projects · Intro' }),
      ...cardTasks(projectCards[0], 'st', 'Stayzium'),
      ...cardTasks(projectCards[1], 'ac', 'AarogyaCare'),
    ].filter(Boolean);

    const compareTasks = [
      makeTask({ id: 'c-s', el: q('.brush-compare-sand'), dur: 0.5, color: '#C9A27A', label: 'Process · Accent' }),
      makeTask({ id: 'c-r', el: q('.brush-compare-rose'), dur: 0.5, color: '#C48B86', label: 'Process · Accent' }),
      makeTask({ id: 'c-k', el: q('#sketch-live .section-kicker'), dur: 0.4, color: '#790B13', label: 'Process · Label' }),
      makeTask({ id: 'c-h', mode: 'letters', el: q('#compare-heading'), dur: 1.55, color: '#790B13', label: 'Process · Heading' }),
      makeTask({ id: 'c-d', el: q('.compare-desc'), dur: 0.75, color: '#6E5552', lines: estimateLines(q('.compare-desc')), label: 'Process · Text' }),
      makeTask({ id: 'c-hn', after: 'c-d', el: q('.compare-hint'), dur: 0.4, color: '#2B1416', label: 'Process · Hint' }),
      makeTask({ id: 'c-pr', mode: 'surface', el: q('.compare-print'), dur: 0.55, color: '#FFFDF9', label: 'Process · Print' }),
      makeTask({ id: 'c-vp', after: 'c-pr', mode: 'diag', el: q('#compareViewport'), dur: 1.5, color: '#790B13', label: 'Process · Sketch/Live' }),
      makeTask({ id: 'c-cp', after: 'c-vp', el: q('.compare-caption'), dur: 0.35, color: '#6E5552', label: 'Process · Caption' }),
    ].filter(Boolean);

    const aboutTasks = [
      makeTask({ id: 'a-k', el: q('#about .section-kicker'), dur: 0.4, color: '#790B13', label: 'About · Label' }),
      makeTask({ id: 'a-h', mode: 'letters', el: q('#about-heading'), dur: 1.65, color: '#2B1416', label: 'About · Heading' }),
      makeTask({ id: 'a-t', el: q('.about-text'), dur: 0.85, color: '#2B1416', lines: estimateLines(q('.about-text')), label: 'About · Bio' }),
      makeTask({ id: 'a-m', after: 'a-t', el: q('.about-meta-row'), dur: 0.45, color: '#6E5552', label: 'About · Location' }),
      makeTask({ id: 'a-sk', el: q('.skills-panel .section-kicker'), dur: 0.4, color: '#790B13', label: 'Skills · Label' }),
      ...qa('.skills-panel .skill-group').map((g, i) =>
        makeTask({ id: `a-g-${i}`, el: g, dur: 0.65, color: i % 2 === 0 ? '#C9A27A' : '#790B13', label: `Skills · Group ${i + 1}` })
      ),
    ].filter(Boolean);

    const jItems = qa('.notebook-item');
    const journeyTasks = [
      makeTask({ id: 'j-k', el: q('.journey-band .section-kicker'), dur: 0.38, color: '#790B13', label: 'Journey · Label' }),
      makeTask({ id: 'j-h', mode: 'letters', el: q('#journey-heading'), dur: 1.05, color: '#2B1416', label: 'Journey · Heading' }),
      makeTask({ id: 'j-r', el: q('.brush-notebook-rose'), dur: 0.5, color: '#C48B86', label: 'Journey · Accent' }),
      makeTask({ id: 'j-pg', mode: 'surface', el: q('.notebook-page'), dur: 0.72, color: '#FFFDF9', label: 'Journey · Paper' }),
      makeTask({ id: 'j-hd', after: 'j-pg', el: q('.notebook-header'), dur: 0.42, color: '#6E5552', label: 'Journey · Header' }),
      ...jItems.flatMap((item, i) => [
        makeTask({ id: `j-${i}-dt`, after: 'j-pg', el: item.querySelector('.notebook-date'), dur: 0.38, color: '#790B13', label: `Journey · Date ${i + 1}` }),
        makeTask({ id: `j-${i}-rl`, after: `j-${i}-dt`, mode: 'letters', el: item.querySelector('.notebook-role'), dur: 0.95, color: '#2B1416', label: `Journey · Role ${i + 1}` }),
        makeTask({ id: `j-${i}-og`, after: `j-${i}-rl`, el: item.querySelector('.notebook-org'), dur: 0.35, color: '#2B1416', label: `Journey · Org ${i + 1}` }),
        makeTask({ id: `j-${i}-de`, after: `j-${i}-og`, el: item.querySelector('.notebook-detail'), dur: 0.38, color: '#6E5552', label: `Journey · Detail ${i + 1}` }),
      ]),
    ].filter(Boolean);

    const contactTasks = [
      makeTask({ id: 'ct-k', el: q('#contact .section-kicker'), dur: 0.35, color: '#790B13', label: 'Contact · Label' }),
      makeTask({ id: 'ct-h', mode: 'letters', el: q('#contact-heading'), dur: 0.95, color: '#2B1416', label: 'Contact · Heading' }),
      makeTask({ id: 'ct-n', el: q('.contact-band .section-note'), dur: 0.55, color: '#6E5552', lines: 2, label: 'Contact · Note' }),
      ...qa('.contact-row').map((row, i) =>
        makeTask({ id: `ct-r-${i}`, el: row, dur: 0.72, color: i === 0 ? '#790B13' : i === 1 ? '#C48B86' : '#2B1416', label: `Contact · Row ${i + 1}` })
      ),
      makeTask({ id: 'ct-bc', mode: 'surface', el: q('.built-card'), dur: 0.55, color: '#790B13', label: 'Contact · Built live' }),
      makeTask({ id: 'ct-bk', after: 'ct-bc', el: q('.built-kicker'), dur: 0.35, color: '#C9A27A', label: 'Built live · Label' }),
      makeTask({ id: 'ct-bt', after: 'ct-bk', mode: 'letters', el: q('.built-title'), dur: 0.85, color: '#FFF0DC', label: 'Built live · Title' }),
      makeTask({ id: 'ct-bx', after: 'ct-bt', el: q('.built-copy'), dur: 0.5, color: '#FFF0DC', lines: 2, label: 'Built live · Text' }),
      makeTask({ id: 'ct-bb', after: 'ct-bx', el: q('#replayBtn'), dur: 0.4, color: '#FFF0DC', label: 'Built live · Button' }),
      makeTask({ id: 'ft-in', el: q('.footer-inner'), dur: 0.65, color: '#2B1416', label: 'Footer' }),
    ].filter(Boolean);

    return [
      { id: 'hero', label: 'Hero', scrollEl: q('#hero'), scrollAlign: 'top', scrollOffset: 0, scrollDur: 0, tasks: heroTasks },
      { id: 'projects', label: 'Projects', scrollEl: q('#projects'), scrollAlign: 'top', scrollOffset: 54, scrollDur: 0.65, tasks: projectsTasks },
      { id: 'sketch-live', label: 'Process', scrollEl: q('#sketch-live'), scrollAlign: 'center', scrollOffset: 0, scrollDur: 0.65, tasks: compareTasks },
      { id: 'about', label: 'About', scrollEl: q('#about'), scrollAlign: 'center', scrollOffset: 0, scrollDur: 0.6, tasks: aboutTasks },
      { id: 'journey', label: 'Journey', scrollEl: q('#journey'), scrollAlign: 'center', scrollOffset: 0, scrollDur: 0.6, tasks: journeyTasks },
      { id: 'contact', label: 'Contact', scrollEl: q('#contact'), scrollAlign: 'bottom', scrollOffset: 0, scrollDur: 0.65, tasks: contactTasks },
    ];
  }

  /* ----------------------------------------------------------------
     State Machine
     ---------------------------------------------------------------- */
  let state = 'idle'; // 'idle' | 'painting' | 'paused' | 'done'
  let phases = [];
  let allTasks = [];
  let phaseIdx = 0;
  let phaseStage = 'scroll'; // 'scroll' | 'paint' | 'pause'
  let stageElapsed = 0;
  let scrollFromY = 0;
  let scrollToY = 0;
  let lastAssignTime = -1;
  let phaseElapsed = 0;
  let rafId = null;
  let lastPerfMs = performance.now();
  const SPEEDS = [1, 1.5, 2];
  let speedIdx = 0;
  let speedMult = SPEEDS[speedIdx];
  let isProgrammaticScroll = false;

  function hideAllForStart(ps) {
    document.documentElement.classList.add('is-painting');
    const projBand = document.querySelector('#projects');
    if (projBand) projBand.classList.add('is-bg-hidden');

    ps.forEach((ph) => {
      ph.tasks.forEach((t) => {
        if (!t.el) return;
        if (t.mode === 'surface') {
          markSurfaceHidden(t.el);
        } else if (t.mode === 'svg') {
          prepareSvgMockup(t.el);
        } else if (t.mode === 'letters') {
          const ex = letterCtrls.get(t.el);
          if (ex) {
            ex.resetForReplay();
          } else if (strokeData) {
            const pool = t.dualBrush ? [1, 2] : [1];
            const ctrl = buildHeadingController(t.el, strokeData, { section: ph.id, dur: t.dur, brushPool: pool });
            if (ctrl) letterCtrls.set(t.el, ctrl);
          }
          t.el.setAttribute('data-p', 'hide');
        } else {
          markHidden(t.el);
          if (t.countEl) {
            t.countEl.textContent = formatCount(0, parseInt(t.countEl.dataset.decimals || '0', 10));
          }
        }
      });
    });

    const sk = document.querySelector('.hero-print .photo-print-img--sketch');
    if (sk) {
      sk.style.display = '';
      sk.style.visibility = '';
      markHidden(sk);
    }
    const lv = document.querySelector('.hero-print .photo-print-img--live');
    if (lv) markHidden(lv);
  }

  function finishTaskInstant(t) {
    if (!t || t.status === 'done') return;
    if (t.mode === 'surface') {
      markSurfaceDone(t.el);
    } else if (t.mode === 'bg') {
      markDone(t.el);
      const projBand = document.querySelector('#projects');
      if (projBand) projBand.classList.remove('is-bg-hidden');
    } else if (t.mode === 'svg') {
      restoreSvgMockup(t.el);
    } else if (t.mode === 'letters') {
      const ctrl = letterCtrls.get(t.el);
      if (ctrl) ctrl.finishInstant();
      markDone(t.el);
    } else {
      markDone(t.el);
      if (t.countEl) {
        const target = parseFloat(t.countEl.dataset.count || '0');
        const dec = parseInt(t.countEl.dataset.decimals || '0', 10);
        t.countEl.textContent = formatCount(target, dec);
      }
      if (t.hideSketchAfter) {
        const sk = document.querySelector('.hero-print .photo-print-img--sketch');
        if (sk) sk.style.visibility = 'hidden';
      }
    }
    if (t.assignedBrush) {
      t.assignedBrush.busyTask = null;
      t.assignedBrush = null;
    }
    if (t.partnerBrush) {
      t.partnerBrush.busyTask = null;
      t.partnerBrush = null;
    }
    t.status = 'done';
    t.progress = 1;
    t.maxP = 1;
  }

  function revealAllComplete() {
    allTasks.forEach(finishTaskInstant);
    document.querySelectorAll('[data-p="hide"], [data-p="painting"]').forEach(markDone);
    document.querySelectorAll('[data-p-surface="hide"]').forEach(markSurfaceDone);
    const projBand = document.querySelector('#projects');
    if (projBand) projBand.classList.remove('is-bg-hidden');
    const sk = document.querySelector('.hero-print .photo-print-img--sketch');
    if (sk) sk.style.visibility = 'hidden';

    document.documentElement.classList.remove('is-painting');
    hideAllBrushes();

    state = 'done';
    updateHud('All painted!', 100, new Set());
    if (typeof onAllDone === 'function') onAllDone();
  }

  function updateHud(label, pct, activeSet) {
    if (hudStepEl) hudStepEl.textContent = label || '';
    if (hudPctEl) hudPctEl.textContent = `${Math.round(clamp(pct, 0, 100))}%`;
    if (hudFillEl) hudFillEl.style.width = `${clamp(pct, 0, 100)}%`;

    rackIcons.forEach((icon, i) => {
      icon.classList.toggle('is-active', Boolean(activeSet && activeSet.has(i)));
    });

    if (pauseBtn) {
      if (state === 'done') {
        pauseBtn.textContent = 'DONE';
        pauseBtn.disabled = true;
      } else if (state === 'paused') {
        pauseBtn.textContent = 'RESUME';
        pauseBtn.disabled = false;
      } else {
        pauseBtn.textContent = 'PAUSE';
        pauseBtn.disabled = false;
      }
    }
    if (skipBtn) skipBtn.disabled = state === 'done';
  }

  /* ----------------------------------------------------------------
     Render Single Task Progress Frame
     ---------------------------------------------------------------- */
  function renderTask(t, dt, nowSec) {
    const el = t.el;
    const p = t.maxP;
    const r = el.getBoundingClientRect();
    const b1 = t.assignedBrush;
    const b2 = t.partnerBrush;

    if (t.mode === 'surface') {
      el.removeAttribute('data-p-surface');
      el.style.clipPath = buildLineClip(p, 2, t.seed);
      const bx = r.left + r.width * clamp((p * 2) % 1 || p, 0, 1);
      const by = r.top + r.height * (p < 0.5 ? 0.25 : 0.75);
      if (b1) moveBrush(b1, bx, by, t.color, dt);
      return;
    }

    if (t.mode === 'bg') {
      el.setAttribute('data-p', 'painting');
      el.style.clipPath = buildLineClip(p, 3, t.seed);
      const band = Math.min(2, Math.floor(p * 3));
      const lp = clamp(p * 3 - band, 0, 1);
      if (b1) moveBrush(b1, r.left + r.width * lp, r.top + r.height * ((band + 0.5) / 3), t.color, dt);
      return;
    }

    if (t.mode === 'svg') {
      const items = svgDrawCache.get(el) || [];
      const strokeItems = items.filter((it) => !it.isText);
      const textItems = items.filter((it) => it.isText);
      const sCount = Math.max(1, strokeItems.length);
      const scaled = p * sCount;
      const curIdx = Math.min(sCount - 1, Math.floor(scaled));
      const lp = clamp(scaled - curIdx, 0, 1);

      let tipX = r.left + r.width * p;
      let tipY = r.top + r.height * 0.5;

      strokeItems.forEach((it, idx) => {
        if (idx < curIdx) {
          it.el.style.opacity = '1';
          it.el.style.strokeDashoffset = '0';
        } else if (idx === curIdx) {
          it.el.style.opacity = '1';
          it.el.style.strokeDashoffset = `${(it.len * (1 - lp)).toFixed(2)}`;
          try {
            const pt = it.el.getPointAtLength(it.len * lp);
            const ctm = it.el.getScreenCTM();
            if (ctm) {
              tipX = pt.x * ctm.a + pt.y * ctm.c + ctm.e;
              tipY = pt.x * ctm.b + pt.y * ctm.d + ctm.f;
            }
          } catch {
            // fallback
          }
        } else {
          it.el.style.opacity = '0';
        }
      });

      const txtOp = p > 0.68 ? clamp((p - 0.68) / 0.32, 0, 1) : 0;
      textItems.forEach((it) => {
        it.el.style.opacity = txtOp.toFixed(2);
      });

      if (b1) moveBrush(b1, tipX, tipY, t.color, dt);
      return;
    }

    if (t.mode === 'letters') {
      let ctrl = letterCtrls.get(el);
      if (!ctrl && strokeData) {
        const pool = t.dualBrush && b2 ? [b1.id, b2.id] : [b1 ? b1.id : 1];
        ctrl = buildHeadingController(el, strokeData, { section: 'queue', dur: t.dur, brushPool: pool });
        if (ctrl) letterCtrls.set(el, ctrl);
      }
      if (!ctrl) {
        el.setAttribute('data-p', 'painting');
        el.style.clipPath = buildLineClip(p, 1, t.seed);
        if (b1) moveBrush(b1, r.left + r.width * p, r.top + r.height * 0.5, t.color, dt);
        return;
      }
      const pts = ctrl.updateProgress(p, nowSec);
      if (b1 && pts[0]) moveBrush(b1, pts[0].x, pts[0].y, t.color, dt);
      if (b2 && pts[1]) moveBrush(b2, pts[1].x, pts[1].y, t.color, dt);
      return;
    }

    if (t.mode === 'diag') {
      el.setAttribute('data-p', 'painting');
      el.style.clipPath = buildDiagonalClip(p);
      if (b1) {
        moveBrush(
          b1,
          r.left + r.width * clamp(p, 0, 1),
          r.top + r.height * clamp(p + Math.sin(p * Math.PI * 4) * 0.1, 0.08, 0.92),
          t.color,
          dt
        );
      }
      return;
    }

    // Standard horizontal line-by-line reveal
    el.setAttribute('data-p', 'painting');
    el.style.clipPath = buildLineClip(p, t.lines, t.seed);
    const band = Math.min(t.lines - 1, Math.floor(p * t.lines));
    const lp = clamp(p * t.lines - band, 0, 1);
    if (b1) moveBrush(b1, r.left + r.width * lp, r.top + (r.height / t.lines) * (band + 0.5), t.color, dt);

    if (t.countEl) {
      const target = parseFloat(t.countEl.dataset.count || '0');
      const dec = parseInt(t.countEl.dataset.decimals || '0', 10);
      t.countEl.textContent = formatCount(target * p, dec);
    }
  }

  /* ----------------------------------------------------------------
     Master Loop (Parallel Task Queue per Section)
     ---------------------------------------------------------------- */
  function isTaskUnlocked(t, taskMap) {
    if (!t.after) return true;
    const deps = Array.isArray(t.after) ? t.after : [t.after];
    return deps.every((id) => {
      const d = taskMap.get(id);
      return !d || d.status === 'done';
    });
  }

  let mobileTasks = [];
  let mobileIdx = 0;
  let mobileStage = 'scroll'; // 'scroll' | 'paint'
  let mobileScrollDur = 0.42;

  function computeMobileScrollForEl(el) {
    if (!el) return 0;
    const { safeTop, safeBottom } = getMobileSafeBounds();
    const safeH = Math.max(120, safeBottom - safeTop);
    const r = el.getBoundingClientRect();
    const absTop = r.top + window.scrollY;
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    if (r.height > safeH - 16) {
      // Tall block: align top right below sticky nav so brush slices down from the top
      return clamp(absTop - safeTop - 6, 0, maxScroll);
    }
    // Normal block: center cleanly inside [safeTop, safeBottom]
    const centerY = absTop - safeTop - (safeH - r.height) * 0.5;
    return clamp(centerY, 0, maxScroll);
  }

  function isElFullyInMobileSafeBand(el) {
    if (!el) return true;
    const { safeTop, safeBottom } = getMobileSafeBounds();
    const r = el.getBoundingClientRect();
    return r.top >= safeTop - 4 && r.bottom <= safeBottom + 4;
  }

  function tickMobile(nowMs, rawDt) {
    const dt = rawDt * speedMult;
    const cur = mobileTasks[mobileIdx];
    if (!cur) {
      revealAllComplete();
      rafId = null;
      return;
    }

    const activeBrushSet = new Set();
    const el = cur.el;
    const { safeTop, safeBottom } = getMobileSafeBounds();
    const safeH = Math.max(120, safeBottom - safeTop);

    if (mobileStage === 'scroll') {
      if (stageElapsed === 0) {
        // For solid burgundy background wall, skip waiting and paint from top slice immediately
        if (cur.mode === 'bg') {
          scrollFromY = window.scrollY;
          scrollToY = getTargetScrollY(document.querySelector('#projects'), 'top', 58);
          mobileScrollDur = Math.abs(scrollToY - scrollFromY) < 12 ? 0 : 0.42;
        } else if (isElFullyInMobileSafeBand(el)) {
          mobileStage = 'paint';
          stageElapsed = 0;
        } else {
          scrollFromY = window.scrollY;
          scrollToY = computeMobileScrollForEl(el);
          mobileScrollDur = Math.abs(scrollToY - scrollFromY) < 10 ? 0 : clamp(Math.abs(scrollToY - scrollFromY) / 1100, 0.25, 0.55);
        }
        hideAllBrushes();
      }

      if (mobileStage === 'scroll') {
        stageElapsed += dt;
        const p = mobileScrollDur > 0 ? clamp(stageElapsed / mobileScrollDur, 0, 1) : 1;
        const y = scrollFromY + (scrollToY - scrollFromY) * easeInOutCubic(p);
        isProgrammaticScroll = true;
        if (lenis) lenis.scrollTo(y, { immediate: true });
        else window.scrollTo(0, y);
        isProgrammaticScroll = false;

        if (p >= 1) {
          mobileStage = 'paint';
          stageElapsed = 0;
        }
      }
    }

    if (mobileStage === 'paint') {
      if (!cur.assignedBrush) {
        cur.assignedBrush = brushes[0];
        if (cur.dualBrush && brushes.length >= 2) {
          cur.partnerBrush = brushes[1];
        }
        cur.status = 'active';
      }

      // Advance block progress
      const effDur = cur.mode === 'bg' ? 0.55 : cur.dur;
      cur.progress = clamp(cur.progress + dt / Math.max(0.12, effDur), 0, 1);
      const eased = cur.mode === 'letters' ? cur.progress : easeInOutCubic(cur.progress);
      cur.maxP = Math.max(cur.maxP, eased);

      // If block is taller than the visible safe area, scroll in lockstep with the active slice!
      const r = el.getBoundingClientRect();
      if (r.height > safeH && cur.mode !== 'bg') {
        const absTop = r.top + window.scrollY;
        const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        const followY = clamp(absTop - safeTop + (r.height - safeH * 0.72) * cur.maxP, 0, maxScroll);
        isProgrammaticScroll = true;
        if (lenis) lenis.scrollTo(followY, { immediate: true });
        else window.scrollTo(0, followY);
        isProgrammaticScroll = false;
      }

      renderTask(cur, rawDt, nowMs / 1000);
      if (cur.assignedBrush) activeBrushSet.add(cur.assignedBrush.id);
      if (cur.partnerBrush) activeBrushSet.add(cur.partnerBrush.id);

      // Hide second brush when not used on this block
      if (!cur.partnerBrush && brushes[1]) hideBrush(brushes[1]);

      if (cur.progress >= 1) {
        finishTaskInstant(cur);
        hideAllBrushes();
        mobileIdx += 1;
        mobileStage = 'scroll';
        stageElapsed = 0;
      }
    }

    const doneCount = mobileTasks.filter((t) => t.status === 'done').length;
    const pct = mobileTasks.length ? (doneCount / mobileTasks.length) * 100 : 100;
    updateHud(cur.label, pct, activeBrushSet);
    rafId = requestAnimationFrame(tick);
  }

  function tick(nowMs) {
    const rawDt = clamp((nowMs - lastPerfMs) / 1000, 0.0, 0.05);
    lastPerfMs = nowMs;

    if (state !== 'painting') {
      rafId = state === 'paused' ? requestAnimationFrame(tick) : null;
      return;
    }

    if (isMobileMode) {
      tickMobile(nowMs, rawDt);
      return;
    }

    const dt = rawDt * speedMult;
    const phase = phases[phaseIdx];
    if (!phase) {
      revealAllComplete();
      rafId = null;
      return;
    }

    const activeBrushSet = new Set();
    let label = phase.label;

    if (phaseStage === 'scroll') {
      if (stageElapsed === 0) {
        scrollFromY = window.scrollY;
        scrollToY = getTargetScrollY(phase.scrollEl, phase.scrollAlign, phase.scrollOffset);
        hideAllBrushes();
      }
      stageElapsed += dt;
      const p = phase.scrollDur > 0 ? clamp(stageElapsed / phase.scrollDur, 0, 1) : 1;
      const y = scrollFromY + (scrollToY - scrollFromY) * easeInOutCubic(p);
      isProgrammaticScroll = true;
      if (lenis) lenis.scrollTo(y, { immediate: true });
      else window.scrollTo(0, y);
      isProgrammaticScroll = false;

      label = `Scrolling to ${phase.label}`;
      if (p >= 1) {
        phaseStage = 'paint';
        stageElapsed = 0;
        phaseElapsed = 0;
        lastAssignTime = -1;
      }
    } else if (phaseStage === 'paint') {
      phaseElapsed += dt;
      const taskMap = new Map(phase.tasks.map((t) => [t.id, t]));

      // Assign waiting unlocked tasks to free brushes (0.15s stagger between new starts)
      for (const t of phase.tasks) {
        if (t.status !== 'waiting') continue;
        if (!isTaskUnlocked(t, taskMap)) continue;
        if (lastAssignTime >= 0 && phaseElapsed - lastAssignTime < 0.15) break;

        const freeBrushes = brushes.filter((b) => !b.busyTask);
        if (!freeBrushes.length) break;

        // Assign brush (prefer 2 brushes for dualBrush PORTFOLIO when >=2 available)
        const b1 = freeBrushes[0];
        b1.busyTask = t;
        t.assignedBrush = b1;
        if (t.dualBrush && freeBrushes.length >= 2) {
          const b2 = freeBrushes[1];
          b2.busyTask = t;
          t.partnerBrush = b2;
        }
        t.status = 'active';
        t.progress = 0;
        t.maxP = 0;
        lastAssignTime = phaseElapsed;
      }

      // Advance all active tasks simultaneously!
      let activeLabel = '';
      for (const t of phase.tasks) {
        if (t.status !== 'active') continue;
        t.progress = clamp(t.progress + dt / Math.max(0.1, t.dur), 0, 1);
        const eased = t.mode === 'letters' ? t.progress : easeInOutCubic(t.progress);
        t.maxP = Math.max(t.maxP, eased);
        renderTask(t, rawDt, nowMs / 1000);
        if (!activeLabel) activeLabel = t.label;
        if (t.assignedBrush) activeBrushSet.add(t.assignedBrush.id);
        if (t.partnerBrush) activeBrushSet.add(t.partnerBrush.id);

        if (t.progress >= 1) {
          finishTaskInstant(t);
        }
      }

      if (activeLabel) label = activeLabel;

      // Hide idle brushes cleanly
      brushes.forEach((b) => {
        if (!b.busyTask) hideBrush(b);
      });

      // Only advance to next section once ALL brushes finish the current section!
      if (phase.tasks.every((t) => t.status === 'done')) {
        hideAllBrushes();
        if (phaseIdx < phases.length - 1) {
          phaseStage = 'pause';
          stageElapsed = 0;
        } else {
          revealAllComplete();
          rafId = null;
          return;
        }
      }
    } else if (phaseStage === 'pause') {
      stageElapsed += dt;
      label = `${phase.label} done`;
      if (stageElapsed >= 0.45) {
        phaseIdx += 1;
        phaseStage = 'scroll';
        stageElapsed = 0;
      }
    }

    const doneCount = allTasks.filter((t) => t.status === 'done').length;
    const pct = allTasks.length ? (doneCount / allTasks.length) * 100 : 100;
    updateHud(`${label}`, pct, activeBrushSet);

    rafId = requestAnimationFrame(tick);
  }

  /* ----------------------------------------------------------------
     Public Actions
     ---------------------------------------------------------------- */
  async function startPainting() {
    if (!strokeData) {
      strokeData = await loadBebasStrokeData();
    }
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready.catch(() => {});
    }

    isMobileMode = isMobile();
    lastViewportW = window.innerWidth;
    initBrushes();
    isProgrammaticScroll = true;
    if (lenis) lenis.scrollTo(0, { immediate: true });
    window.scrollTo(0, 0);
    isProgrammaticScroll = false;

    phases = buildPhases();
    allTasks = phases.flatMap((p) => p.tasks);
    mobileTasks = allTasks.slice();
    mobileIdx = 0;
    mobileStage = 'scroll';
    hideAllForStart(phases);
    hideAllBrushes();

    launchBtn.classList.add('is-hidden');
    hudEl.classList.remove('is-hidden');

    phaseIdx = 0;
    phaseStage = 'paint'; // Hero starts immediately at top
    stageElapsed = 0;
    phaseElapsed = 0;
    lastAssignTime = -1;
    state = 'painting';
    lastPerfMs = performance.now();
    updateHud('Hero · Starting', 0, new Set());

    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(tick);
  }

  function pausePainting() {
    if (state !== 'painting') return;
    state = 'paused';
    const doneCount = allTasks.filter((t) => t.status === 'done').length;
    updateHud('Paused — click Resume', (doneCount / Math.max(1, allTasks.length)) * 100, new Set());
  }

  function resumePainting() {
    if (state !== 'paused') return;
    if (isMobileMode) {
      const cur = mobileTasks[mobileIdx];
      if (cur && cur.el) {
        isProgrammaticScroll = true;
        const y = computeMobileScrollForEl(cur.el);
        if (lenis) lenis.scrollTo(y, { immediate: true });
        else window.scrollTo(0, y);
        isProgrammaticScroll = false;
      }
    } else {
      const ph = phases[phaseIdx];
      if (ph && ph.scrollEl) {
        isProgrammaticScroll = true;
        const y = getTargetScrollY(ph.scrollEl, ph.scrollAlign, ph.scrollOffset);
        if (lenis) lenis.scrollTo(y, { immediate: true });
        else window.scrollTo(0, y);
        isProgrammaticScroll = false;
      }
    }
    state = 'painting';
    lastPerfMs = performance.now();
    if (!rafId) rafId = requestAnimationFrame(tick);
  }

  function skipAll() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    revealAllComplete();
  }

  function replay() {
    if (typeof onReplayReset === 'function') onReplayReset();
    startPainting();
  }

  function onUserManualScroll() {
    if (state === 'painting' && !isProgrammaticScroll) {
      pausePainting();
    }
  }
  window.addEventListener('wheel', onUserManualScroll, { passive: true });
  window.addEventListener('touchmove', onUserManualScroll, { passive: true });
  window.addEventListener('keydown', (e) => {
    if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Space', 'Home', 'End'].includes(e.code)) {
      onUserManualScroll();
    }
  });

  launchBtn.addEventListener('click', startPainting);
  if (pauseBtn) {
    pauseBtn.addEventListener('click', () => {
      if (state === 'painting') pausePainting();
      else if (state === 'paused') resumePainting();
    });
  }
  if (skipBtn) skipBtn.addEventListener('click', skipAll);
  if (replayBtn) replayBtn.addEventListener('click', replay);
  if (speedBtn) {
    speedBtn.addEventListener('click', () => {
      speedIdx = (speedIdx + 1) % SPEEDS.length;
      speedMult = SPEEDS[speedIdx];
      speedBtn.textContent = `${speedMult}×`;
    });
  }

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    // Ignore height-only resize events (mobile address bar show/hide) so painting never restarts
    const newW = window.innerWidth;
    if (Math.abs(newW - lastViewportW) < 2) return;
    lastViewportW = newW;

    const nowMobile = isMobile();
    if (nowMobile !== isMobileMode && state !== 'painting') {
      isMobileMode = nowMobile;
      initBrushes();
    }
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      letterCtrls.forEach((ctrl) => {
        if (ctrl.ctrl.state !== 'done') ctrl.remeasure();
      });
    }, 120);
  });

  loadBebasStrokeData().then((d) => {
    strokeData = d;
  });

  return { start: startPainting, replay, skipAll };
}
