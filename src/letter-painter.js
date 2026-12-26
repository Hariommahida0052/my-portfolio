/* ================================================================
   LETTER-BY-LETTER STROKE PAINTER (Bebas Neue)
   - Loads /data/bebas-strokes.json (official Bebas Neue font units)
   - Waits for document.fonts.ready before measuring every glyph box
   - Keeps real DOM text for screen readers (transparent while painting)
   - Draws an exact SVG overlay with wet-edge stroke masks
   - Moves existing brush tips along every stroke path (SVG getPointAtLength)
   - On completion, fades in real crisp HTML text with zero jump
   - Fails open safely: normal text always displays if JSON is missing
   ================================================================ */

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

// Compute exact alphabetic baseline Y offset from top of Range rect using browser font metrics
function computeBaselineOffset(fontSize, computedStyle, strokeData) {
  const upm = strokeData.upm || 1000;
  const ascent = strokeData.ascent || 900;
  const descent = strokeData.descent || -300;
  const fallback = ascent * (fontSize / upm);

  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return fallback;
    ctx.font = `${computedStyle.fontWeight} ${fontSize}px ${computedStyle.fontFamily}`;
    const m = ctx.measureText('H');
    if (typeof m.fontBoundingBoxAscent === 'number' && typeof m.fontBoundingBoxDescent === 'number') {
      return m.fontBoundingBoxAscent;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

// Build smooth SVG path string from font-unit polyline
function strokePointsToPathD(pts) {
  if (!pts || pts.length === 0) return '';
  if (pts.length === 1) {
    const [x, y] = pts[0];
    return `M ${x} ${y} L ${x + 0.1} ${y + 0.1}`;
  }
  let d = `M ${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    d += ` L ${pts[i][0]} ${pts[i][1]}`;
  }
  return d;
}

// Collect every visible non-whitespace character inside a heading with its exact text node & color
function collectHeadingChars(headingEl) {
  const chars = [];
  const walker = document.createTreeWalker(headingEl, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const text = node.nodeValue || '';
    const parentEl = node.parentElement;
    if (parentEl && parentEl.closest('.letter-paint-svg')) continue;
    const cs = getComputedStyle(parentEl || headingEl);
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (!ch || /\s/.test(ch)) continue;
      chars.push({
        node,
        index: i,
        ch: ch.toUpperCase(),
        rawCh: ch,
        color: cs.color,
        fontSize: parseFloat(cs.fontSize) || 64,
        cs,
      });
    }
  }
  return chars;
}

export async function loadBebasStrokeData() {
  try {
    const res = await fetch('./data/bebas-strokes.json', { cache: 'default' });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || !data.glyphs || !data.upm) return null;
    return data;
  } catch {
    return null;
  }
}

let uidSeq = 0;

/**
 * Measure and build an SVG stroke-masked overlay for one heading element.
 * Returns null if strokeData is missing or measurement fails (fails open safely).
 */
export function buildHeadingController(headingEl, strokeData, opts = {}) {
  if (!headingEl || !strokeData) return null;

  const parentPos = getComputedStyle(headingEl).position;
  if (parentPos === 'static') {
    headingEl.style.position = 'relative';
  }

  // Save original inline color so we restore cleanly without altering CSS
  const origColor = headingEl.style.color;
  const origTransition = headingEl.style.transition;

  // Store state
  const ctrl = {
    id: ++uidSeq,
    el: headingEl,
    strokeData,
    section: opts.section || 'hero',
    start: opts.start || 0,
    dur: opts.dur || 1.4,
    brushPool: opts.brushPool || [0], // allowed brush indices (e.g. [0, 3] for hero, [0, 1, 2, 3] for headings)
    svg: null,
    letters: [],
    allStrokes: [],
    state: 'pending', // 'pending' | 'painting' | 'fading' | 'done'
    maxProgress: 0,
    fadeStart: 0,
    built: false,
    failed: false,
  };

  function cleanupSvg() {
    if (ctrl.svg && ctrl.svg.parentNode) {
      ctrl.svg.parentNode.removeChild(ctrl.svg);
    }
    ctrl.svg = null;
    ctrl.letters = [];
    ctrl.allStrokes = [];
  }

  function restoreNormalText() {
    headingEl.style.color = origColor;
    headingEl.style.visibility = '';
    headingEl.style.clipPath = '';
    headingEl.style.opacity = '';
    headingEl.classList.remove('letter-paint-active');
    headingEl.setAttribute('data-p', 'done');
  }

  function makeTextTransparent() {
    // Keep text accessible for screen readers while making visual fill transparent
    headingEl.classList.add('letter-paint-active');
    headingEl.style.visibility = 'visible';
    headingEl.setAttribute('data-p', 'painting');
  }

  function measureAndBuild() {
    cleanupSvg();
    if (ctrl.state === 'done') return false;

    const hRect = headingEl.getBoundingClientRect();
    if (hRect.width < 2 || hRect.height < 2) return false;

    const rawChars = collectHeadingChars(headingEl);
    if (!rawChars.length) return false;

    const upm = strokeData.upm || 1000;
    // Wide enough mask stroke to completely cover every Bebas Neue letterform (zero gaps/slivers)
    const maskStrokeWidth = Math.max((strokeData.strokeWidth || 124) * 1.9, 236);

    const svg = svgEl('svg', {
      class: 'letter-paint-svg',
      width: Math.ceil(hRect.width),
      height: Math.ceil(hRect.height),
      viewBox: `0 0 ${hRect.width.toFixed(2)} ${hRect.height.toFixed(2)}`,
      'aria-hidden': 'true',
      focusable: 'false',
    });

    const defs = svgEl('defs');
    svg.appendChild(defs);

    const contentGroup = svgEl('g');
    svg.appendChild(contentGroup);

    const range = document.createRange();
    const builtLetters = [];
    const builtStrokes = [];

    // Compute exact line baseline per Y cluster so centered & two-line headings align perfectly
    rawChars.forEach((info, ci) => {
      const glyph = strokeData.glyphs[info.ch];
      try {
        range.setStart(info.node, info.index);
        range.setEnd(info.node, info.index + 1);
      } catch {
        return;
      }

      const rect = range.getBoundingClientRect();
      if (rect.width < 0.5 || rect.height < 0.5) return;

      const scale = info.fontSize / upm;
      const rx = rect.left - hRect.left;
      const ry = rect.top - hRect.top;

      // Range.getBoundingClientRect() includes trailing letter-spacing on Chrome;
      // subtract it so the SVG glyph center & mask align with 0.0px shift!
      const lsRaw = parseFloat(info.cs.letterSpacing);
      const lsPx = Number.isFinite(lsRaw) ? lsRaw : 0;
      const visualW = Math.max(1, rect.width - lsPx);

      // Exact alphabetic baseline inside Range box using computed line-height + font metrics
      const ascPx = computeBaselineOffset(info.fontSize, info.cs, strokeData);
      const descPx = Math.abs(strokeData.descent || -300) * scale;
      const emHeight = ascPx + descPx;
      const halfLeading = (rect.height - emHeight) * 0.5;
      const baselineY = ry + halfLeading + ascPx;

      // Align glyph origin X horizontally with visual glyph box center vs font advance center
      const advPx = glyph ? glyph.advance * scale : visualW;
      const letterCenterX = rx + visualW * 0.5;
      const letterOriginX = rx + (visualW - advPx) * 0.5;

      const maskId = `lm-${ctrl.id}-${ci}`;
      const mask = svgEl('mask', {
        id: maskId,
        maskUnits: 'userSpaceOnUse',
        x: (rx - info.fontSize * 0.35).toFixed(1),
        y: (ry - info.fontSize * 0.35).toFixed(1),
        width: (rect.width + info.fontSize * 0.7).toFixed(1),
        height: (rect.height + info.fontSize * 0.7).toFixed(1),
      });
      mask.appendChild(
        svgEl('rect', {
          x: (rx - info.fontSize * 0.4).toFixed(1),
          y: (ry - info.fontSize * 0.4).toFixed(1),
          width: (rect.width + info.fontSize * 0.8).toFixed(1),
          height: (rect.height + info.fontSize * 0.8).toFixed(1),
          fill: 'black',
        })
      );

      // Stroke group transformed from font units -> exact heading SVG coords
      // GPU-fast rounded stroke mask (zero heavy feTurbulence lag -> silky 60fps!)
      const sg = svgEl('g', {
        transform: `translate(${letterOriginX.toFixed(2)}, ${baselineY.toFixed(2)}) scale(${scale.toFixed(5)})`,
      });

      const letterStrokes = [];
      if (glyph && glyph.strokes && glyph.strokes.length) {
        glyph.strokes.forEach((pts) => {
          const d = strokePointsToPathD(pts);
          if (!d) return;
          const p = svgEl('path', {
            d,
            fill: 'none',
            stroke: 'white',
            'stroke-width': maskStrokeWidth.toFixed(1),
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          });
          sg.appendChild(p);
          letterStrokes.push({ pathEl: p, len: 0 });
        });
      }

      mask.appendChild(sg);
      defs.appendChild(mask);

      // Draw crisp exact-positioned SVG letter masked by its growing brush strokes
      const letterText = svgEl('text', {
        x: letterCenterX.toFixed(2),
        y: baselineY.toFixed(2),
        'text-anchor': 'middle',
        'dominant-baseline': 'alphabetic',
        fill: info.color,
        'font-family': info.cs.fontFamily,
        'font-size': `${info.fontSize}px`,
        'font-weight': info.cs.fontWeight,
        'letter-spacing': '0px',
        mask: `url(#${maskId})`,
      });
      letterText.textContent = info.rawCh;
      contentGroup.appendChild(letterText);

      builtLetters.push({
        ch: info.ch,
        letterText,
        strokes: letterStrokes,
        originX: letterOriginX,
        baselineY,
        scale,
      });
    });

    // Attach to DOM first so getTotalLength() / getPointAtLength() / getScreenCTM() work accurately
    headingEl.appendChild(svg);

    // Measure exact SVG stroke lengths and hide all strokes initially (stroke-dashoffset = len)
    builtLetters.forEach((ltr, li) => {
      ltr.strokes.forEach((st) => {
        let len = 100;
        try {
          len = Math.max(1, st.pathEl.getTotalLength());
        } catch {
          len = 100;
        }
        st.len = len;
        st.pathEl.setAttribute('stroke-dasharray', `${len.toFixed(2)} ${(len + 20).toFixed(2)}`);
        st.pathEl.setAttribute('stroke-dashoffset', len.toFixed(2));
        st.letterIdx = li;
        st.originX = ltr.originX;
        st.baselineY = ltr.baselineY;
        st.scale = ltr.scale;
        builtStrokes.push(st);
      });
    });

    ctrl.svg = svg;
    ctrl.letters = builtLetters;
    ctrl.allStrokes = builtStrokes;
    ctrl.built = builtStrokes.length > 0;

    if (!ctrl.built) {
      cleanupSvg();
      restoreNormalText();
      return false;
    }

    // Only make element visible (with transparent real text) AFTER all mask strokes are clipped to 0
    makeTextTransparent();
    return true;
  }

  /**
   * Set progress [0..1] along the heading's total stroke timeline.
   * Assigns active stroke points to brushes (up to pool length).
   */
  function updateProgress(rawP, nowSec) {
    if (ctrl.failed) return [];
    if (!ctrl.built) {
      const ok = measureAndBuild();
      if (!ok) {
        ctrl.failed = true;
        ctrl.state = 'done';
        restoreNormalText();
        return [];
      }
    }

    // Strictly monotonic
    const p = Math.max(ctrl.maxProgress, clamp(rawP, 0, 1));
    ctrl.maxProgress = p;

    const total = ctrl.allStrokes.length;
    if (total === 0) {
      finishInstant();
      return [];
    }

    // How many brushes paint this heading concurrently (1-2 for hero, 2-4 for section headings)
    const activeBrushes = [];
    const concurrency = Math.max(1, Math.min(ctrl.brushPool.length, Math.ceil(ctrl.letters.length / 4)));
    // Partition letters into contiguous runs for parallel brushes so painting feels natural left-to-right
    const runCount = Math.min(concurrency, total);

    const hRect = headingEl.getBoundingClientRect();

    for (let r = 0; r < runCount; r++) {
      const startIdx = Math.floor((r * total) / runCount);
      const endIdx = Math.floor(((r + 1) * total) / runCount);
      const count = Math.max(1, endIdx - startIdx);

      // Ease each stroke smoothly so brush tip accelerates & glides gracefully
      const scaled = p * count;
      const localIdx = Math.min(count - 1, Math.floor(scaled));
      const rawStrokeP = clamp(scaled - localIdx, 0, 1);
      const strokeP = rawStrokeP < 0.5
        ? 2 * rawStrokeP * rawStrokeP
        : 1 - Math.pow(-2 * rawStrokeP + 2, 2) / 2;

      for (let i = startIdx; i < endIdx; i++) {
        const st = ctrl.allStrokes[i];
        const rel = i - startIdx;
        if (rel < localIdx || p >= 0.999) {
          st.pathEl.setAttribute('stroke-dashoffset', '0');
        } else if (rel === localIdx) {
          st.pathEl.setAttribute('stroke-dashoffset', (st.len * (1 - strokeP)).toFixed(2));
          if (strokeP > 0 && strokeP < 1 && p < 0.995) {
            try {
              const pt = st.pathEl.getPointAtLength(st.len * strokeP);
              // Map font-unit point -> viewport coords matching heading SVG transform
              const vx = hRect.left + st.originX + pt.x * st.scale;
              const vy = hRect.top + st.baselineY + pt.y * st.scale;
              activeBrushes.push({
                brushIdx: ctrl.brushPool[r % ctrl.brushPool.length],
                x: vx,
                y: vy,
                layerId: `hdr-${ctrl.id}-r${r}`,
              });
            } catch {
              // ignore point sampling error
            }
          }
        } else {
          st.pathEl.setAttribute('stroke-dashoffset', st.len.toFixed(2));
        }
      }
    }

    if (p >= 1 && ctrl.state !== 'done') {
      // Restore crisp real HTML text & immediately delete temporary SVG + mask nodes
      restoreNormalText();
      cleanupSvg();
      ctrl.state = 'done';
    } else if (ctrl.state === 'pending') {
      ctrl.state = 'painting';
    }

    return activeBrushes;
  }

  function finishInstant() {
    ctrl.maxProgress = 1;
    ctrl.state = 'done';
    cleanupSvg();
    restoreNormalText();
  }

  function resetHidden() {
    // Only hide if still pending — NEVER re-hide a completed heading
    if (ctrl.state === 'done') return;
    ctrl.maxProgress = 0;
    ctrl.state = 'pending';
    ctrl.built = false;
    ctrl.failed = false;
    cleanupSvg();
    headingEl.style.transition = origTransition;
    headingEl.style.color = origColor;
    headingEl.classList.remove('letter-paint-active');
    headingEl.setAttribute('data-p', 'hide');
  }

  function resetForReplay() {
    ctrl.maxProgress = 0;
    ctrl.state = 'pending';
    ctrl.built = false;
    ctrl.failed = false;
    cleanupSvg();
    headingEl.style.transition = origTransition;
    headingEl.style.color = origColor;
    headingEl.style.clipPath = '';
    headingEl.style.opacity = '';
    headingEl.classList.remove('letter-paint-active');
    headingEl.setAttribute('data-p', 'hide');
  }

  function remeasure() {
    if (ctrl.state === 'done') return;
    if (ctrl.state === 'pending') {
      ctrl.built = false;
      cleanupSvg();
      return;
    }
    // Re-measure mid-paint preserving current maxProgress seamlessly
    const prevP = ctrl.maxProgress;
    if (measureAndBuild()) {
      updateProgress(prevP, performance.now() / 1000);
    }
  }

  // Initial hide (zero flash)
  headingEl.setAttribute('data-p', 'hide');

  return {
    ctrl,
    measureAndBuild,
    updateProgress,
    finishInstant,
    resetHidden,
    resetForReplay,
    remeasure,
    restoreNormalText,
  };
}
