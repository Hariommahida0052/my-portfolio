import './styles.css';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { initPaintEngine } from './paint-engine.js';

gsap.registerPlugin(ScrollTrigger);

// Contact links (emails / URLs automatically wire to mailto: / https://).
const CONTACT_CONFIG = {
  email: {
    value: 'hariomhmahida.svma@gmail.com',
    href: 'mailto:hariomhmahida.svma@gmail.com',
  },
  linkedin: {
    value: 'linkedin.com/in/hariom-mahida-7ba67a382',
    href: 'https://www.linkedin.com/in/hariom-mahida-7ba67a382',
  },
  github: {
    value: 'github.com/Hariommahida0052',
    href: 'https://github.com/Hariommahida0052',
  },
};

const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ----------------------------------------------------------------
   1. Lenis Smooth Scroll synced with GSAP ScrollTrigger
   ---------------------------------------------------------------- */
let lenis = new Lenis({
  duration: 1.05,
  easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
  smoothWheel: true,
  touchMultiplier: 1.4,
});

lenis.on('scroll', ScrollTrigger.update);

gsap.ticker.add((time) => {
  lenis.raf(time * 1000);
});
gsap.ticker.lagSmoothing(0);

// Smooth internal anchor navigation
document.querySelectorAll('a[href^="#"]').forEach((anchor) => {
  anchor.addEventListener('click', (event) => {
    const href = anchor.getAttribute('href');
    if (!href || href === '#') return;
    const target = document.querySelector(href);
    if (!target) return;

    event.preventDefault();
    if (lenis) {
      lenis.scrollTo(target, { offset: href === '#hero' ? 0 : -52, duration: 0.95 });
    } else {
      target.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth' });
    }
  });
});

// Quiet topbar surface change on scroll
const topbar = document.getElementById('topbar');
const updateTopbar = () => {
  if (!topbar) return;
  topbar.classList.toggle('is-scrolled', window.scrollY > 40);
};
window.addEventListener('scroll', updateTopbar, { passive: true });
updateTopbar();

/* ----------------------------------------------------------------
   2. Subtle Scroll Parallax (on wrapper only — zero conflict with brush clip-paths)
   ---------------------------------------------------------------- */
if (!prefersReducedMotion) {
  gsap.to('.hero-word-wrap', {
    yPercent: 12,
    ease: 'none',
    scrollTrigger: {
      trigger: '.hero',
      start: 'top top',
      end: 'bottom top',
      scrub: true,
    },
  });
}

/* ----------------------------------------------------------------
   3. "From sketch. To live." Interactive Slider
   ---------------------------------------------------------------- */
const compareViewport = document.getElementById('compareViewport');
const compareRange = document.getElementById('compareRange');
let userInteractedWithSlider = false;

function setSliderPercent(pct) {
  const clamped = Math.max(0, Math.min(100, pct));
  if (compareViewport) {
    compareViewport.style.setProperty('--split', `${clamped}%`);
  }
  if (compareRange) {
    compareRange.value = String(Math.round(clamped));
  }
}

if (compareRange && compareViewport) {
  compareRange.addEventListener('input', (event) => {
    userInteractedWithSlider = true;
    const val = parseFloat(event.target.value);
    setSliderPercent(val);
  });

  compareRange.addEventListener('pointerdown', () => {
    userInteractedWithSlider = true;
  });
}

/* ----------------------------------------------------------------
   4. Contact Links & Click Arrow Animation
   ---------------------------------------------------------------- */
const contactToast = document.getElementById('contactToast');
let toastTimer = null;

function showToast(message) {
  if (!contactToast) return;
  contactToast.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    contactToast.textContent = '';
  }, 3200);
}

function isPlaceholder(val) {
  return !val || /^\[.*\]$/.test(val.trim());
}

const contactElements = [
  { key: 'email', textId: 'contactEmail', isExternal: false },
  { key: 'linkedin', textId: 'contactLinkedin', isExternal: true },
  { key: 'github', textId: 'contactGithub', isExternal: true },
];

contactElements.forEach(({ key, textId, isExternal }) => {
  const entry = CONTACT_CONFIG[key];
  const row = document.querySelector(`.contact-row[data-contact="${key}"]`);
  const textEl = document.getElementById(textId);
  if (!row || !textEl || !entry) return;

  textEl.textContent = entry.value;

  if (!isPlaceholder(entry.value) && entry.href) {
    row.href = entry.href;
    if (isExternal) {
      row.target = '_blank';
      row.rel = 'noopener noreferrer';
    }
    row.addEventListener('click', () => {
      row.classList.add('is-clicked');
      window.setTimeout(() => row.classList.remove('is-clicked'), 520);
    });
  } else {
    row.addEventListener('click', (event) => {
      event.preventDefault();
      row.classList.add('is-clicked');
      window.setTimeout(() => row.classList.remove('is-clicked'), 520);
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(entry.value).catch(() => {});
      }
      showToast(`Placeholder ${entry.value} — update CONTACT_CONFIG in src/main.js`);
    });
  }
});

/* ----------------------------------------------------------------
   5. Initialize Brush Paint Engine
   ---------------------------------------------------------------- */
const paintEngine = initPaintEngine({
  lenis,
  onReplayReset: () => {
    userInteractedWithSlider = false;
    setSliderPercent(50);
  },
  onAllDone: () => {
    ScrollTrigger.refresh();
  },
});

// Wire "Built live." card's Replay button to the same paint replay
const replayBtn = document.getElementById('replayBtn');
if (replayBtn) {
  replayBtn.addEventListener('click', () => {
    userInteractedWithSlider = false;
    setSliderPercent(50);
    paintEngine.replay();
  });
}

// Refresh ScrollTrigger once web fonts finish loading so measurements stay exact
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(() => {
    ScrollTrigger.refresh();
  });
}
