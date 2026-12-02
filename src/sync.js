/**
 * Family sync via https://api.restful-api.dev (CORS open, persistent objects).
 *
 * Model:
 *   Create → POST /objects { name: "fam-CODE", data: stripLocal(state) } → remoteId
 *   Push   → PUT  /objects/{id} with same shape
 *   Pull   → GET  /objects/{id} → .data
 *   Join   → look up CODE in a secondary index object, then GET by id
 *            (GET /objects only lists sample rows 1–13, not user-created ones)
 *
 * Free public tier ~50 requests/day per client IP — poll sparingly.
 */

const SYNC_BASE = "https://api.restful-api.dev/objects";
const INDEX_NAME = "austin-stickers-fam-index";
/** Secondary code→id map (user-created objects are not in GET /objects). */
const INDEX_ID = "ff808181a09d98f701a17f1eff6b2dc8";
const POLL_MS = 25000;
/** Slower poll for dedicated kid view (rate-limit friendly). */
const KID_POLL_MS = 45000;
const CREATE_RETRIES = 3;

function famName(code) {
  return `fam-${code}`;
}

import { daysOfWeek } from "./week.js";

/*
 * Compact wire format (v2). api.restful-api.dev rejects (HTTP 500) payloads
 * beyond a small size, and the verbose nested shape hit that cap at ~20
 * stickers — so every push (incl. the prize log) started failing.
 * Each week packs into "BBBBBBB.PPPPPPP": per day a base-16 flag digit
 * (1=brush am, 2=brush pm, 4=sleep, 8=homework) and a base-36 poop count.
 * Optional 3rd segment ".MMMMMMM" = mouthwash per day (1=am, 2=pm). It is
 * omitted when the week has no mouthwash, so old codes decode as 0 mouthwash.
 */
const KEEP_WEEKS = 6;
const KEEP_PRIZES = 12;

function encWeek(weekKey, w) {
  const days = daysOfWeek(weekKey);
  let flags = "";
  let poop = "";
  let mouth = "";
  for (const d of days) {
    const b = (w.brush && w.brush[d.key]) || {};
    let f = 0;
    if (b.am) f |= 1;
    if (b.pm) f |= 2;
    if (w.sleep && w.sleep[d.key]) f |= 4;
    if (w.homework && w.homework[d.key]) f |= 8;
    flags += f.toString(16);
    const c = (w.poop && w.poop[d.key] && w.poop[d.key].count) || 0;
    poop += Math.min(35, c).toString(36);
    const m = (w.mouth && w.mouth[d.key]) || {};
    mouth += String((m.am ? 1 : 0) | (m.pm ? 2 : 0));
  }
  return flags + "." + poop + (/[1-3]/.test(mouth) ? "." + mouth : "");
}

function decWeek(weekKey, str) {
  const w = { brush: {}, mouth: {}, poop: {}, homework: {}, sleep: {} };
  const [flags = "", poop = "", mouth = ""] = String(str || "").split(".");
  daysOfWeek(weekKey).forEach((d, i) => {
    const f = parseInt(flags[i] || "0", 16) || 0;
    if (f & 3) w.brush[d.key] = { ...(f & 1 ? { am: true } : {}), ...(f & 2 ? { pm: true } : {}) };
    if (f & 4) w.sleep[d.key] = true;
    if (f & 8) w.homework[d.key] = true;
    const c = parseInt(poop[i] || "0", 36) || 0;
    if (c) w.poop[d.key] = { count: c };
    const m = parseInt(mouth[i] || "0", 10) || 0;
    if (m & 3) w.mouth[d.key] = { ...(m & 1 ? { am: true } : {}), ...(m & 2 ? { pm: true } : {}) };
  });
  return w;
}

function atNum(at) {
  if (typeof at === "number") return at;
  const n = Date.parse(at || "");
  return Number.isFinite(n) ? n : 0;
}

export function encodeState(state) {
  const weeks = {};
  Object.keys(state.weeks || {}).sort().slice(-KEEP_WEEKS).forEach((k) => {
    weeks[k] = encWeek(k, state.weeks[k]);
  });
  const prizes = (Array.isArray(state.prizes) ? state.prizes : [])
    .filter((p) => p && p.week && p.prize)
    .slice(0, KEEP_PRIZES)
    .map((p) => `${p.week}|${p.prize}|${atNum(p.at).toString(36)}`)
    .join(";");
  const resets = Object.entries(state.prizeResets || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, KEEP_PRIZES)
    .map(([k, v]) => `${k}|${Number(v).toString(36)}`)
    .join(";");
  const out = { v: 2, pin: state.pin, u: state.updatedAt, w: weeks, p: prizes };
  if (resets) out.r = resets;
  if (state.muteSound === false) out.m = 0;
  const bonus = state.prizeBonus;
  const bonusAlreadyWon =
    bonus &&
    (Array.isArray(state.prizes) ? state.prizes : []).some(
      (pr) => pr && pr.week === bonus.week
    );
  if (bonus && bonus.week && !bonusAlreadyWon) {
    out.b = `${bonus.week}|${atNum(bonus.at).toString(36)}`;
  }
  return out;
}

/** Accepts v2 compact or legacy v1 verbose data. */
export function decodeState(data) {
  if (!data || data.v !== 2) return data || {};
  const weeks = {};
  for (const [k, str] of Object.entries(data.w || {})) weeks[k] = decWeek(k, str);
  const prizes = String(data.p || "")
    .split(";")
    .filter(Boolean)
    .map((s) => {
      const [week, prize, at] = s.split("|");
      return { week, prize, at: new Date(parseInt(at, 36) || 0).toISOString() };
    });
  const prizeResets = {};
  String(data.r || "").split(";").filter(Boolean).forEach((s) => {
    const [k, v] = s.split("|");
    prizeResets[k] = parseInt(v, 36) || 0;
  });
  let prizeBonus = null;
  if (data.b) {
    const [week, at] = String(data.b).split("|");
    if (week) {
      prizeBonus = {
        week,
        bonus: true,
        at: new Date(parseInt(at, 36) || 0).toISOString(),
      };
    }
  }
  return {
    v: 1,
    pin: data.pin,
    updatedAt: data.u,
    weeks,
    prizes,
    prizeResets,
    prizeBonus,
    muteSound: data.m === 0 ? false : true,
  };
}

function stripLocal(state) {
  const { familyCode, remoteId, role, ...rest } = state;
  return encodeState(rest);
}

function networkError(err, fallback) {
  const msg = err && err.message ? String(err.message) : "";
  if (
    msg === "Failed to fetch" ||
    msg === "Load failed" ||
    msg === "NetworkError when attempting to fetch resource." ||
    err instanceof TypeError
  ) {
    return new Error(
      "Could not reach the sync server. Check Wi‑Fi and try again."
    );
  }
  return err instanceof Error ? err : new Error(fallback || "Sync failed");
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchJson(url, options = {}) {
  let res;
  try {
    res = await fetch(url, { ...options, cache: options.cache || "no-store" });
  } catch (e) {
    throw networkError(e, "Could not reach the sync server.");
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      text && text.length < 120
        ? `Sync error (${res.status}): ${text}`
        : `Sync error (${res.status})`
    );
  }
  if (res.status === 204) return null;
  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("json")) {
    // Some error pages still return 200-ish empty; treat as failure
    const text = await res.text().catch(() => "");
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      throw new Error("Unexpected response from sync server.");
    }
  }
  return res.json();
}

async function getIndex() {
  try {
    const doc = await fetchJson(`${SYNC_BASE}/${encodeURIComponent(INDEX_ID)}`);
    if (!doc || !doc.id) return null;
    return doc;
  } catch (e) {
    if (e.message && e.message.includes("(404)")) return null;
    throw e;
  }
}

async function putIndex(data) {
  return fetchJson(`${SYNC_BASE}/${encodeURIComponent(INDEX_ID)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: INDEX_NAME, data }),
  });
}

async function registerCode(code, objectId) {
  const index = await getIndex();
  const prev = (index && index.data) || { _v: 1 };
  const data = { ...prev, _v: prev._v || 1, [code]: objectId };
  await putIndex(data);
}

export async function createFamilyRemote(code, state) {
  const body = {
    name: famName(code),
    data: stripLocal(state),
  };
  let lastErr;
  for (let attempt = 1; attempt <= CREATE_RETRIES; attempt++) {
    try {
      const created = await fetchJson(SYNC_BASE, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!created || !created.id) {
        throw new Error("Could not create family (no id returned).");
      }
      try {
        await registerCode(code, created.id);
      } catch (regErr) {
        // Family object exists; without index, join-by-code fails — surface clearly
        throw new Error(
          "Family created but could not register the code for joining. Try again in a moment."
        );
      }
      return created.id;
    } catch (e) {
      lastErr = e;
      if (attempt < CREATE_RETRIES) {
        await sleep(300 * attempt);
        continue;
      }
    }
  }
  throw networkError(lastErr, "Could not create family. Try again.");
}

export async function findFamilyRemote(code) {
  const index = await getIndex();
  if (!index || !index.data) return null;
  const id = index.data[code];
  if (!id || typeof id !== "string") return null;
  return pullFamilyRemote(code, id);
}

export async function pushFamilyRemote(code, id, state) {
  const body = {
    name: famName(code),
    data: stripLocal(state),
  };
  await fetchJson(`${SYNC_BASE}/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return true;
}

export async function pullFamilyRemote(code, id) {
  try {
    const doc = await fetchJson(`${SYNC_BASE}/${encodeURIComponent(id)}`);
    if (!doc) return null;
    const remoteState = decodeState(doc.data != null ? doc.data : {});
    return { id: doc.id || id, state: remoteState };
  } catch (e) {
    if (e.message && e.message.includes("(404)")) {
      // Index may be stale — try re-resolve via code
      if (code) {
        const index = await getIndex();
        const alt = index && index.data && index.data[code];
        if (alt && alt !== id) {
          const doc = await fetchJson(`${SYNC_BASE}/${encodeURIComponent(alt)}`);
          if (doc) {
            return {
              id: doc.id || alt,
              state: decodeState(doc.data != null ? doc.data : {}),
            };
          }
        }
      }
      return null;
    }
    throw e;
  }
}

/**
 * Poll while the page is visible.
 * @param {() => {code:string,id:string}|null} getMeta
 * @param {(state:object,id:string) => void} onRemote
 * @param {(e:Error) => void} [onError]
 * @param {{ intervalMs?: number }} [opts]
 */
export function startPolling(getMeta, onRemote, onError, opts = {}) {
  const intervalMs = opts.intervalMs || POLL_MS;
  let stopped = false;
  let timer = null;

  async function tick() {
    if (stopped) return;
    const schedule = () => {
      if (!stopped) timer = setTimeout(tick, intervalMs);
    };

    if (typeof document !== "undefined" && document.visibilityState !== "visible") {
      schedule();
      return;
    }

    const meta = getMeta();
    if (!meta || !meta.id) {
      schedule();
      return;
    }
    try {
      const remote = await pullFamilyRemote(meta.code || "", meta.id);
      if (remote && remote.state) onRemote(remote.state, remote.id);
    } catch (e) {
      if (onError) onError(e);
    } finally {
      schedule();
    }
  }

  function onVisibility() {
    if (
      !stopped &&
      typeof document !== "undefined" &&
      document.visibilityState === "visible"
    ) {
      if (timer) clearTimeout(timer);
      timer = setTimeout(tick, 400);
    }
  }

  function onFocus() {
    if (!stopped) {
      if (timer) clearTimeout(timer);
      timer = setTimeout(tick, 200);
    }
  }

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibility);
  }
  if (typeof window !== "undefined") {
    window.addEventListener("focus", onFocus);
  }

  // First pull soon so kid page isn't waiting a full interval
  timer = setTimeout(tick, opts.immediate ? 100 : intervalMs);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibility);
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("focus", onFocus);
    }
  };
}

/** Pull family state by remote object id only (skip index lookup). */
export async function pullByRemoteId(id) {
  if (!id) return null;
  return pullFamilyRemote("", id);
}

export { POLL_MS, KID_POLL_MS, SYNC_BASE, INDEX_ID };
