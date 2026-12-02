/** Prize wheel: 5 equal-odds prizes unlocked at WEEK_TARGET stickers. */

export const SPIN_AGAIN = "Spin again";
export const SPIN_AGAIN_MESSAGE = "Spin again — double prize!";

export const PRIZES = [
  "Robux",
  "V-Bucks",
  SPIN_AGAIN,
  "£5 Cash",
  "Zoo Trip",
];

export const SEGMENT_COUNT = PRIZES.length;
export const SEGMENT_DEG = 360 / SEGMENT_COUNT;

export function isSpinAgain(label) {
  return String(label || "") === SPIN_AGAIN;
}

/** Display name for a doubled win, e.g. "2× Robux" or "Double Zoo Trip". */
export function doublePrizeLabel(prize) {
  if (prize === "Zoo Trip") return "Double Zoo Trip";
  return `2× ${prize}`;
}

/**
 * Index of the wheel segment for a prize label, including doubled names
 * ("2× Robux", "Double Zoo Trip") and the Spin-again slot.
 */
export function prizeIndex(label) {
  const raw = String(label || "");
  const direct = PRIZES.indexOf(raw);
  if (direct >= 0) return direct;
  const stripped = raw.replace(/^2\s*[×x]\s*/i, "").replace(/^Double\s+/i, "");
  const i = PRIZES.indexOf(stripped);
  return i >= 0 ? i : 0;
}

export function prizeForWeek(state, weekKey) {
  const list = Array.isArray(state?.prizes) ? state.prizes : [];
  return list.find((p) => p && p.week === weekKey) || null;
}

export function addPrize(state, weekKey, prize) {
  const list = Array.isArray(state.prizes) ? [...state.prizes] : [];
  const filtered = list.filter((p) => p && p.week !== weekKey);
  filtered.push({ week: weekKey, prize, at: Date.now() });
  // Keep newest first, cap log length
  filtered.sort((a, b) => (b.at || 0) - (a.at || 0));
  state.prizes = filtered.slice(0, 52);
  if (state.prizeBonus && state.prizeBonus.week === weekKey) {
    state.prizeBonus = null;
  }
  return state.prizes[0];
}

export function clearPrizeForWeek(state, weekKey) {
  const list = Array.isArray(state.prizes) ? state.prizes : [];
  state.prizeResets = { ...(state.prizeResets || {}), [weekKey]: Date.now() };
  state.prizes = list.filter((p) => !p || p.week !== weekKey);
  if (state.prizeBonus && state.prizeBonus.week === weekKey) {
    state.prizeBonus = null;
  }
  return state.prizes;
}

export function pickRandomPrize() {
  const i = Math.floor(Math.random() * PRIZES.length);
  return PRIZES[i];
}

function atMs(p) {
  const t = p && (typeof p === "object" ? p.at : p);
  if (typeof t === "number") return t;
  const n = Date.parse(t || "");
  return Number.isFinite(n) ? n : 0;
}

/** True when this week has an unresolved "spin again for double prize" (no final prize yet). */
export function bonusPendingForWeek(state, weekKey) {
  if (prizeForWeek(state, weekKey)) return false;
  const b = state && state.prizeBonus;
  if (!b || b.week !== weekKey) return false;
  const r = state.prizeResets && state.prizeResets[weekKey];
  if (r && atMs(b) <= r) return false;
  return true;
}

export function setBonusPending(state, weekKey, at = new Date().toISOString()) {
  state.prizeBonus = { week: weekKey, bonus: true, at };
  return state.prizeBonus;
}

/**
 * Decide a spin without writing state. Landing on Spin again never counts as
 * the weekly prize; a second Spin again stays double (does not stack).
 */
export function resolveSpin(state, weekKey, picked = pickRandomPrize()) {
  if (prizeForWeek(state, weekKey)) return { kind: "locked" };
  const doubled = bonusPendingForWeek(state, weekKey);
  if (isSpinAgain(picked)) {
    return {
      kind: "spin-again",
      landIndex: prizeIndex(SPIN_AGAIN),
      doubled: true,
    };
  }
  return {
    kind: "win",
    prize: doubled ? doublePrizeLabel(picked) : picked,
    landIndex: prizeIndex(picked),
    doubled,
  };
}

/** Apply a resolveSpin decision. Returns the local pending record to persist. */
export function applySpinDecision(state, weekKey, decision, at = new Date().toISOString()) {
  if (!decision || decision.kind === "locked") return null;
  if (decision.kind === "spin-again") {
    setBonusPending(state, weekKey, at);
    return { week: weekKey, bonus: true, at };
  }
  if (decision.kind === "win") {
    addPrize(state, weekKey, decision.prize);
    state.prizes = state.prizes.map((x) =>
      x && x.week === weekKey ? { ...x, at } : x
    );
    return { week: weekKey, prize: decision.prize, at };
  }
  return null;
}

/* ---- Wheel geometry (CSS rotate is clockwise; pointer is at 12 o'clock) ---- */

/** Centre of segment `index`, in degrees clockwise from the top. */
export function segmentCenterDeg(index, n = SEGMENT_COUNT) {
  const seg = 360 / n;
  return index * seg + seg / 2;
}

/** Normalize any angle to [0, 360). */
export function normalizeDeg(deg) {
  const r = deg % 360;
  return r < 0 ? r + 360 : r;
}

/**
 * Wheel-local angle (clockwise from top) sitting under the pointer after a
 * CSS clockwise rotation of `rotationDeg`.
 */
export function pointerLocalDeg(rotationDeg) {
  return normalizeDeg(360 - normalizeDeg(rotationDeg));
}

/** Segment index under the pointer for a given CSS rotation. */
export function segmentIndexAtPointer(rotationDeg, n = SEGMENT_COUNT) {
  const local = pointerLocalDeg(rotationDeg);
  const seg = 360 / n;
  let i = Math.floor((local + 1e-9) / seg) % n;
  if (i < 0) i += n;
  return i;
}

/**
 * Clockwise CSS rotation (no extra turns) that parks segment `landIndex`'s
 * centre exactly under the top pointer.
 */
export function parkedDeg(landIndex, n = SEGMENT_COUNT) {
  return normalizeDeg(360 - segmentCenterDeg(landIndex, n));
}

/**
 * Final CSS rotation for a spin that starts at `currentDeg` and lands with
 * segment `landIndex`'s centre under the pointer, after `extraTurns` full
 * clockwise turns (plus the remaining clockwise delta).
 */
export function spinEndDeg({
  landIndex,
  currentDeg = 0,
  extraTurns = 4,
  n = SEGMENT_COUNT,
}) {
  const targetMod = parkedDeg(landIndex, n);
  const currentMod = normalizeDeg(currentDeg);
  let delta = normalizeDeg(targetMod - currentMod);
  if (delta === 0 && extraTurns === 0) delta = 0;
  return currentDeg + extraTurns * 360 + delta;
}

const PENDING_KEY = "austin-stickers-spin";
const PENDING_COOKIE = "austin-spin";
const COOKIE_PATH = "/austin-stickers/";

export function readPendingSpin() {
  let raw = null;
  try {
    raw = localStorage.getItem(PENDING_KEY);
  } catch {
    /* ignore */
  }
  if (!raw) {
    try {
      const m = String(document.cookie || "").match(
        /(?:^|;\s*)austin-spin=([^;]*)/
      );
      if (m) raw = decodeURIComponent(m[1]);
    } catch {
      /* ignore */
    }
  }
  if (!raw) return null;
  try {
    const p = JSON.parse(raw);
    if (p && p.week && (p.prize || p.bonus)) return p;
    return null;
  } catch {
    return null;
  }
}

export function writePendingSpin(p) {
  const raw = JSON.stringify(p);
  try {
    localStorage.setItem(PENDING_KEY, raw);
  } catch {
    /* ignore */
  }
  try {
    document.cookie = `${PENDING_COOKIE}=${encodeURIComponent(raw)}; Path=${COOKIE_PATH}; Max-Age=${60 * 60 * 24 * 14}; SameSite=Lax`;
  } catch {
    /* ignore */
  }
}

export function clearPendingSpin() {
  try {
    localStorage.removeItem(PENDING_KEY);
  } catch {
    /* ignore */
  }
  try {
    document.cookie = `${PENDING_COOKIE}=; Path=${COOKIE_PATH}; Max-Age=0; SameSite=Lax`;
  } catch {
    /* ignore */
  }
}

/**
 * Fold a locally-saved spin (final prize or pending bonus) into state.
 * Returns the pending record if it still applies, or null if it was cleared
 * (parent reset, or a final prize already exists for a bonus pending).
 */
export function applyPendingSpin(state, pending = readPendingSpin()) {
  if (!pending || !state) return null;
  const resets = state.prizeResets || {};
  const when = atMs(pending);
  if (resets[pending.week] && resets[pending.week] >= when) {
    clearPendingSpin();
    if (state.prizeBonus && state.prizeBonus.week === pending.week) {
      state.prizeBonus = null;
    }
    return null;
  }
  if (pending.bonus && !pending.prize) {
    if (prizeForWeek(state, pending.week)) {
      clearPendingSpin();
      if (state.prizeBonus && state.prizeBonus.week === pending.week) {
        state.prizeBonus = null;
      }
      return null;
    }
    state.prizeBonus = { week: pending.week, bonus: true, at: pending.at };
    return pending;
  }
  if (pending.prize) {
    state.prizes = mergePrizes(state.prizes, [pending], resets);
    if (state.prizeBonus && state.prizeBonus.week === pending.week) {
      state.prizeBonus = null;
    }
    return pending;
  }
  return null;
}

/** True when the remote already holds this pending final prize or bonus flag. */
export function remoteHasPending(remote, p) {
  if (!p) return false;
  if (p.prize) {
    const list = remote && Array.isArray(remote.prizes) ? remote.prizes : [];
    return list.some((x) => x && x.week === p.week && x.prize === p.prize);
  }
  if (p.bonus) {
    const b = remote && remote.prizeBonus;
    return !!(b && b.week === p.week);
  }
  return false;
}

/**
 * Wheel HTML: 5 equal segments. When result is set, show locked celebration.
 * spinning / result / bonusPending drive CSS classes from the caller.
 * landedIndex parks the wheel so the pointer sits on that segment's centre.
 */
export function wheelCardHtml({
  unlocked,
  total,
  target,
  weekKey,
  result,
  spinning,
  bonusPending,
  recentWins,
  showSpinButton,
  landedIndex,
}) {
  const need = Math.max(0, target - total);
  if (!unlocked) {
    return `
    <section class="card wheel-card locked" aria-label="Prize wheel locked">
      <h2><span class="ico">🎡</span> Prize wheel</h2>
      <p class="hint">Earn <strong>${need}</strong> more sticker${need === 1 ? "" : "s"} this week to unlock the spin (${total}/${target}).</p>
      <div class="wheel-lock" aria-hidden="true">🔒</div>
    </section>`;
  }

  const segments = PRIZES.map((label, i) => {
    const start = i * SEGMENT_DEG;
    const long = isSpinAgain(label) ? " long" : "";
    return `<li class="wheel-seg${long}" style="--i:${i};--start:${start}deg;--seg:${SEGMENT_DEG}deg" data-prize="${escapeAttr(label)}"><span>${escapeHtml(label)}</span></li>`;
  }).join("");

  let status = "";
  if (spinning) {
    status = `<p class="wheel-result spinning-msg" role="status">Spinning…</p>`;
  } else if (result) {
    status = `<p class="wheel-result" role="status">You won: <strong>${escapeHtml(result.prize)}</strong>!</p>`;
  } else if (bonusPending) {
    status = `<p class="wheel-result bonus-result" role="status">${escapeHtml(SPIN_AGAIN_MESSAGE)}</p>
    <p class="hint">Your next prize is doubled. Spin now — this doesn’t use up another weekly spin.</p>`;
  } else {
    status = `<p class="hint">You hit ${target}/${target} — spin for a prize!</p>`;
  }

  const park =
    Number.isFinite(landedIndex) && landedIndex >= 0
      ? landedIndex
      : result
        ? prizeIndex(result.prize)
        : bonusPending
          ? prizeIndex(SPIN_AGAIN)
          : null;
  const parkStyle =
    park != null ? `transform: rotate(${parkedDeg(park)}deg)` : "transform: rotate(0deg)";

  let btn = "";
  if (showSpinButton && !result && !spinning) {
    const label = bonusPending ? "Spin for double prize" : "Spin the prize wheel";
    btn = `<button type="button" class="btn primary wheel-spin-btn" id="btn-spin">${label}</button>`;
  } else if (result) {
    btn = `<p class="hint">This week’s prize is locked. Ask Dad if you need a re-spin.</p>`;
  }

  const wins = (recentWins || []).slice(0, 5);
  const winsHtml = wins.length
    ? `<ul class="prize-log">${wins
        .map(
          (w) =>
            `<li><span class="prize-week">${escapeHtml(w.week)}</span> · <strong>${escapeHtml(w.prize)}</strong></li>`
        )
        .join("")}</ul>`
    : `<p class="hint">No prizes logged yet.</p>`;

  return `
  <section class="card wheel-card ${result ? "won" : ""} ${bonusPending && !result ? "bonus" : ""} ${spinning ? "is-spinning" : ""}" aria-label="Prize wheel">
    <h2><span class="ico">🎡</span> Spin the prize wheel</h2>
    ${status}
    <div class="wheel-stage">
      <div class="wheel-pointer" aria-hidden="true"></div>
      <div class="wheel" id="prize-wheel" data-week="${escapeAttr(weekKey)}" ${park != null ? `data-landed="${park}" data-rotation="${parkedDeg(park)}"` : `data-rotation="0"`} style="${parkStyle}">
        <ul class="wheel-segs">${segments}</ul>
        <div class="wheel-hub" aria-hidden="true">★</div>
      </div>
    </div>
    ${btn}
    <div class="prize-log-wrap">
      <h3 class="prize-log-title">Recent wins</h3>
      ${winsHtml}
    </div>
  </section>`;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/'/g, "&#39;");
}

function readCurrentRotation(wheelEl) {
  const data = parseFloat(
    wheelEl.getAttribute("data-rotation") || (wheelEl.dataset && wheelEl.dataset.rotation) || ""
  );
  if (Number.isFinite(data)) return data;
  try {
    const t = getComputedStyle(wheelEl).transform;
    if (!t || t === "none") return 0;
    const m = t.match(/matrix\(([^)]+)\)/);
    if (m) {
      const parts = m[1].split(",").map(Number);
      const deg = Math.atan2(parts[1], parts[0]) * (180 / Math.PI);
      return normalizeDeg(deg);
    }
  } catch {
    /* ignore */
  }
  return 0;
}

/**
 * Animate wheel to land on landIndex, then call onDone.
 * Sets transform directly (Silk often won't tween CSS variables).
 * Finishes on transitionend, or a fallback timer if the event never fires.
 */
export function animateWheelSpin(wheelEl, landIndex, onDone, opts = {}) {
  const finishSafe = () => {
    try {
      onDone();
    } catch {
      /* caller errors shouldn't retrigger */
    }
  };
  if (!wheelEl) {
    finishSafe();
    return;
  }

  const reduced =
    opts.reducedMotion != null
      ? !!opts.reducedMotion
      : typeof matchMedia === "function" &&
        matchMedia("(prefers-reduced-motion: reduce)").matches;

  const current = readCurrentRotation(wheelEl);
  const extraTurns =
    opts.extraTurns != null
      ? opts.extraTurns
      : reduced
        ? 0
        : 4 + Math.floor(Math.random() * 2);
  const duration =
    opts.duration != null ? opts.duration : reduced ? 0 : 4500;
  const end = spinEndDeg({ landIndex, currentDeg: current, extraTurns });

  wheelEl.setAttribute("data-rotation", String(end));
  wheelEl.style.transition = "none";
  wheelEl.style.transform = `rotate(${current}deg)`;
  // force reflow so the next transform actually transitions
  void wheelEl.offsetWidth;

  if (duration <= 0) {
    wheelEl.style.transform = `rotate(${end}deg)`;
    finishSafe();
    return;
  }

  wheelEl.classList.add("spinning");
  wheelEl.style.transition = `transform ${duration}ms cubic-bezier(0.12, 0.75, 0.12, 1)`;
  wheelEl.style.transform = `rotate(${end}deg)`;

  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    wheelEl.classList.remove("spinning");
    wheelEl.style.transition = "none";
    wheelEl.style.transform = `rotate(${end}deg)`;
    wheelEl.setAttribute("data-rotation", String(end));
    wheelEl.removeEventListener("transitionend", onEnd);
    if (typeof wheelEl.removeEventListener === "function") {
      try {
        wheelEl.removeEventListener("webkitTransitionEnd", onEnd);
      } catch {
        /* ignore */
      }
    }
    if (timer) clearTimeout(timer);
    finishSafe();
  };

  const onEnd = (e) => {
    if (e && e.target && e.target !== wheelEl) return;
    if (e && e.propertyName && e.propertyName !== "transform") return;
    finish();
  };

  wheelEl.addEventListener("transitionend", onEnd);
  try {
    wheelEl.addEventListener("webkitTransitionEnd", onEnd);
  } catch {
    /* ignore */
  }
  const timer = setTimeout(finish, duration + 250);
}

/** Union two reset maps (newest reset per week wins). */
export function mergeResets(a, b) {
  const out = { ...(a || {}) };
  for (const [k, v] of Object.entries(b || {})) {
    if (!out[k] || v > out[k]) out[k] = v;
  }
  return out;
}

/**
 * Union prize logs by week. A week's prize survives unless the parent
 * explicitly reset that week after it was won (prizeResets tombstone).
 */
export function mergePrizes(a, b, resets) {
  const byWeek = new Map();
  for (const p of [...(a || []), ...(b || [])]) {
    if (!p || !p.week) continue;
    const r = resets && resets[p.week];
    if (r && atMs(p) <= r) continue;
    const cur = byWeek.get(p.week);
    if (!cur || atMs(p) > atMs(cur)) byWeek.set(p.week, p);
  }
  return [...byWeek.values()].sort((x, y) => atMs(y) - atMs(x)).slice(0, 52);
}

/**
 * Merge pending bonus-spin flags. Dropped if that week was reset after it
 * was set, or if a final prize already exists for the week.
 */
export function mergeBonus(a, b, resets, prizes) {
  const candidates = [a, b].filter((x) => x && x.week);
  const kept = candidates.filter((x) => {
    const r = resets && resets[x.week];
    if (r && atMs(x) <= r) return false;
    if (Array.isArray(prizes) && prizes.some((p) => p && p.week === x.week)) {
      return false;
    }
    return true;
  });
  if (!kept.length) return null;
  kept.sort((x, y) => atMs(y) - atMs(x));
  const top = kept[0];
  return { week: top.week, bonus: true, at: top.at };
}
