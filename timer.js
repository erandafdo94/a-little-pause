// On-page timer for listed sites. Shows how long is left in this visit and today's budget.
// The worker closes the site's tabs when the visit ends; this only displays it.
(() => {
  if (window.top !== window || document.querySelector('a-little-pause-timer')) return;
  const host = document.createElement('a-little-pause-timer');
  const root = host.attachShadow({mode: 'closed'});
  root.innerHTML = `<style>
    :host{all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647}
    .pill{position:relative;overflow:hidden;display:flex;align-items:center;gap:12px;padding:8px 8px 8px 16px;border-radius:999px;background:#1a2320;color:#e7eee9;border:1px solid #2c3a34;
      font:500 12px/1.25 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.28);transition:background .3s}
    .pill.low{background:#3a2a1b;border-color:#6b4a2c}
    .progress{position:absolute;left:0;bottom:0;height:3px;background:#8cc7a5;transition:width 1s linear}
    .pill.low .progress{background:#e7a86e}
    .pill[hidden]{display:none}
    .time{font:400 22px/1 Georgia,serif;font-variant-numeric:tabular-nums;min-width:2.6em}
    .meta{display:flex;flex-direction:column;gap:2px}
    .sub{font-size:11px;opacity:.75}
    button{all:unset;cursor:pointer;font-size:12px;font-weight:600;padding:8px 14px;border-radius:999px;background:#8cc7a5;color:#0c1f15}
    button:hover{background:#a3d6b8}
    button:focus-visible{outline:2px solid #fffefa;outline-offset:2px}
    .grip{all:unset;cursor:grab;display:grid;place-items:center;width:14px;height:28px;margin-left:-8px;color:#7d9188;border-radius:6px;touch-action:none}
    .grip:hover{color:#e7eee9}
    .grip:focus-visible,.icon:focus-visible,.mini:focus-visible{outline:2px solid #fffefa;outline-offset:2px}
    .dragging,.dragging .grip{cursor:grabbing;user-select:none}
    .icon{background:transparent;color:#a2b4aa;width:28px;height:28px;padding:0;display:grid;place-items:center}
    .icon:hover{background:#2c3a34;color:#e7eee9}
    .mini{all:unset;box-sizing:border-box;cursor:grab;position:relative;overflow:hidden;display:grid;place-items:center;min-width:52px;height:32px;padding:0 10px;border-radius:999px;
      background:#1a2320;color:#e7eee9;border:1px solid #2c3a34;box-shadow:0 6px 20px rgba(0,0,0,.28);touch-action:none;
      font:400 14px/1 Georgia,serif;font-variant-numeric:tabular-nums}
    .mini:hover{background:#222d29}
    .mini.low{background:#3a2a1b;border-color:#6b4a2c}
    .mini.low .progress{background:#e7a86e}
    .mini[hidden]{display:none}
    @media(prefers-reduced-motion:reduce){.pill,.progress{transition:none}}
  </style>
  <div class="pill" role="timer" aria-label="Time left on this site" hidden>
    <span class="grip" tabindex="0" role="button" title="Drag to move (arrow keys work too)" aria-label="Move timer">
      <svg width="8" height="14" viewBox="0 0 8 14" fill="currentColor" aria-hidden="true"><circle cx="2" cy="2" r="1.3"/><circle cx="6" cy="2" r="1.3"/><circle cx="2" cy="7" r="1.3"/><circle cx="6" cy="7" r="1.3"/><circle cx="2" cy="12" r="1.3"/><circle cx="6" cy="12" r="1.3"/></svg>
    </span>
    <span class="time"></span>
    <span class="meta"><span>left this visit</span><span class="sub today"></span></span>
    <button type="button" class="done" title="End this visit and close the site's tabs">I'm done</button>
    <button type="button" class="icon hide" title="Shrink the timer" aria-label="Shrink the timer">
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M2 6h8"/></svg>
    </button>
    <span class="progress" aria-hidden="true"></span>
  </div>
  <button type="button" class="mini" title="Show the timer (drag to move)" aria-label="Show the timer" hidden>
    <span class="mini-time"></span><span class="progress" aria-hidden="true"></span>
  </button>`;
  const pill = root.querySelector('.pill');
  const time = root.querySelector('.time');
  const today = root.querySelector('.today');
  const progress = root.querySelector('.pill .progress');
  const mini = root.querySelector('.mini');
  const miniTime = root.querySelector('.mini-time');
  const miniProgress = root.querySelector('.mini .progress');
  let state = null, fetchedAt = 0;
  // Where the timer sits (distance from the bottom-right corner) and whether it's shrunk.
  // Saved for all sites, so it stays where you put it.
  let place = {right: 16, bottom: 16}, small = false;
  const clock = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const minutes = ms => {
    const total = Math.ceil(ms / 60000), h = Math.floor(total / 60), m = total % 60;
    return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
  };
  function render() {
    if (!state?.endsAt) { pill.hidden = mini.hidden = true; return; }
    const left = state.endsAt - Date.now();
    pill.hidden = small;
    mini.hidden = !small;
    pill.classList.toggle('low', left <= 60000);
    mini.classList.toggle('low', left <= 60000);
    time.textContent = miniTime.textContent = clock(left);
    if (state.startedAt) progress.style.width = miniProgress.style.width = `${Math.max(0, left / (state.endsAt - state.startedAt)) * 100}%`;
    const todayLeft = state.leftToday - (state.counting ? Date.now() - fetchedAt : 0);
    today.textContent = state.leftToday != null ? `${minutes(Math.max(0, todayLeft))} left today` : '';
  }
  let ticking, polling;
  async function refresh() {
    try { state = (await chrome.runtime.sendMessage({type: 'timer:get'}))?.data ?? null; fetchedAt = Date.now(); }
    catch { clearInterval(ticking); clearInterval(polling); host.remove(); return; } // the extension was reloaded or removed
    render();
  }
  root.querySelector('.done').addEventListener('click', () => chrome.runtime.sendMessage({type: 'visit:end'}).catch(() => {}));

  // Keep it on screen, even after the window gets smaller.
  function place_() {
    const box = host.getBoundingClientRect();
    const maxRight = Math.max(0, innerWidth - box.width), maxBottom = Math.max(0, innerHeight - box.height);
    host.style.right = `${Math.min(Math.max(0, place.right), maxRight)}px`;
    host.style.bottom = `${Math.min(Math.max(0, place.bottom), maxBottom)}px`;
  }
  const remember = () => chrome.storage.local.set({timerPlace: place, timerSmall: small}).catch(() => {});
  function shrink(value) {
    small = value;
    render();
    place_();
    remember();
    (small ? mini : root.querySelector('.hide')).focus();
  }
  root.querySelector('.hide').addEventListener('click', () => shrink(true));

  // Drag by the grip, or by the shrunk chip. A tap on the chip (no real movement) opens it again.
  function draggable(handle, onTap) {
    let start = null, moved = false;
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      start = {x: event.clientX, y: event.clientY, right: parseFloat(host.style.right) || place.right, bottom: parseFloat(host.style.bottom) || place.bottom};
      moved = false;
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener('pointermove', event => {
      if (!start) return;
      const dx = event.clientX - start.x, dy = event.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      pill.classList.add('dragging');
      place = {right: start.right - dx, bottom: start.bottom - dy};
      place_();
    });
    const finish = event => {
      if (!start) return;
      start = null;
      pill.classList.remove('dragging');
      if (moved) {
        place = {right: parseFloat(host.style.right), bottom: parseFloat(host.style.bottom)};
        remember();
      } else if (onTap && event.type === 'pointerup') onTap();
    };
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);
    // Mouse and touch taps are handled on pointerup; this catches Enter/Space (detail 0).
    if (onTap) handle.addEventListener('click', event => { if (event.detail === 0) onTap(); });
  }
  draggable(root.querySelector('.grip'));
  draggable(mini, () => shrink(false));
  // Arrow keys on the grip move it too (Shift for bigger steps).
  root.querySelector('.grip').addEventListener('keydown', event => {
    const step = event.shiftKey ? 64 : 16;
    const moves = {ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step]}[event.key];
    if (!moves) return;
    event.preventDefault();
    place = {right: (parseFloat(host.style.right) || 0) + moves[0], bottom: (parseFloat(host.style.bottom) || 0) + moves[1]};
    place_();
    place = {right: parseFloat(host.style.right), bottom: parseFloat(host.style.bottom)};
    remember();
  });
  addEventListener('resize', place_);
  chrome.storage.local.get(['timerPlace', 'timerSmall']).then(saved => {
    if (saved.timerPlace) place = saved.timerPlace;
    small = !!saved.timerSmall;
    render();
    place_();
  }).catch(() => {});
  // Another tab moved or shrank it: follow along.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !(changes.timerPlace || changes.timerSmall)) return;
    if (changes.timerPlace?.newValue) place = changes.timerPlace.newValue;
    if (changes.timerSmall) small = !!changes.timerSmall.newValue;
    render();
    place_();
  });
  document.documentElement.append(host);
  ticking = setInterval(render, 1000);
  polling = setInterval(refresh, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  refresh().then(place_);
})();
