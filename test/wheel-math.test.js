import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  PRIZES,
  SPIN_AGAIN,
  SEGMENT_COUNT,
  SEGMENT_DEG,
  segmentCenterDeg,
  pointerLocalDeg,
  segmentIndexAtPointer,
  parkedDeg,
  spinEndDeg,
  prizeIndex,
  doublePrizeLabel,
  isSpinAgain,
  resolveSpin,
  applySpinDecision,
  mergeBonus,
  mergePrizes,
  clearPrizeForWeek,
  bonusPendingForWeek,
} from "../src/prize.js";
import { encodeState, decodeState } from "../src/sync.js";

const EPS = 1e-6;

function almostEqual(a, b, eps = EPS) {
  const da = Math.min(Math.abs(a - b), Math.abs(a - b + 360), Math.abs(a - b - 360));
  assert.ok(da < eps, `expected ${a} ≈ ${b} (diff ${da})`);
}

describe("wheel landing maths", () => {
  it("has five equal 72° segments", () => {
    assert.equal(SEGMENT_COUNT, 5);
    assert.equal(SEGMENT_DEG, 72);
    assert.equal(PRIZES.length, 5);
    assert.equal(PRIZES[2], SPIN_AGAIN);
    assert.ok(!PRIZES.includes("McDonald's"));
  });

  it("parks every segment's centre under the pointer", () => {
    for (let i = 0; i < SEGMENT_COUNT; i++) {
      const rot = parkedDeg(i);
      almostEqual(pointerLocalDeg(rot), segmentCenterDeg(i));
      assert.equal(segmentIndexAtPointer(rot), i);
    }
  });

  it("lands on the target centre from many starting angles and turn counts", () => {
    const starts = [
      0, 1, 17, 36, 71.9, 72, 100, 180, 216, 287.5, 324, 359.9, 360, 400,
      720, 1440, 1764.3, -20, -360, -1080,
    ];
    const turns = [0, 1, 4, 5, 6];
    let cases = 0;
    for (let landIndex = 0; landIndex < SEGMENT_COUNT; landIndex++) {
      for (const currentDeg of starts) {
        for (const extraTurns of turns) {
          const end = spinEndDeg({ landIndex, currentDeg, extraTurns });
          almostEqual(pointerLocalDeg(end), segmentCenterDeg(landIndex));
          assert.equal(segmentIndexAtPointer(end), landIndex);
          // Always rotate clockwise (or stay, when already parked and 0 extra turns)
          if (!(extraTurns === 0 && normalizeAlmost(currentDeg) === parkedDeg(landIndex))) {
            assert.ok(end >= currentDeg - EPS, `end ${end} < current ${currentDeg}`);
          }
          cases += 1;
        }
      }
    }
    // Plus a pile of random spins, as the app would generate them
    for (let n = 0; n < 500; n++) {
      const landIndex = Math.floor(Math.random() * SEGMENT_COUNT);
      const currentDeg = Math.random() * 4000 - 1000;
      const extraTurns = 4 + Math.floor(Math.random() * 2);
      const end = spinEndDeg({ landIndex, currentDeg, extraTurns });
      almostEqual(pointerLocalDeg(end), segmentCenterDeg(landIndex));
      assert.equal(segmentIndexAtPointer(end), landIndex);
      assert.ok(end >= currentDeg);
      cases += 1;
    }
    assert.ok(cases >= 500, `ran ${cases} landing cases`);
  });
});

function normalizeAlmost(deg) {
  const r = deg % 360;
  return r < 0 ? r + 360 : r;
}

describe("prize labels", () => {
  it("maps doubled names back to the base segment", () => {
    assert.equal(prizeIndex("Robux"), 0);
    assert.equal(prizeIndex("2× Robux"), 0);
    assert.equal(prizeIndex("V-Bucks"), 1);
    assert.equal(prizeIndex("2× V-Bucks"), 1);
    assert.equal(prizeIndex("2× £5 Cash"), 3);
    assert.equal(prizeIndex("Double Zoo Trip"), 4);
    assert.equal(prizeIndex(SPIN_AGAIN), 2);
  });

  it("formats double prizes as specified", () => {
    assert.equal(doublePrizeLabel("Robux"), "2× Robux");
    assert.equal(doublePrizeLabel("V-Bucks"), "2× V-Bucks");
    assert.equal(doublePrizeLabel("£5 Cash"), "2× £5 Cash");
    assert.equal(doublePrizeLabel("Zoo Trip"), "Double Zoo Trip");
    assert.ok(isSpinAgain(SPIN_AGAIN));
    assert.ok(!isSpinAgain("Robux"));
  });
});

describe("spin-again bonus flow", () => {
  function fresh() {
    return { prizes: [], prizeResets: {}, prizeBonus: null };
  }

  it("first Spin again does not log a prize and enables a doubled follow-up", () => {
    const state = fresh();
    const d = resolveSpin(state, "2026-W49", SPIN_AGAIN);
    assert.equal(d.kind, "spin-again");
    const pending = applySpinDecision(state, "2026-W49", d, "2026-12-02T12:00:00.000Z");
    assert.equal(pending.bonus, true);
    assert.ok(!pending.prize);
    assert.equal((state.prizes || []).length, 0);
    assert.equal(bonusPendingForWeek(state, "2026-W49"), true);
  });

  it("follow-up win is logged as doubled and clears the bonus flag", () => {
    const state = fresh();
    applySpinDecision(
      state,
      "2026-W49",
      resolveSpin(state, "2026-W49", SPIN_AGAIN),
      "2026-12-02T12:00:00.000Z"
    );
    const d = resolveSpin(state, "2026-W49", "Robux");
    assert.equal(d.kind, "win");
    assert.equal(d.prize, "2× Robux");
    applySpinDecision(state, "2026-W49", d, "2026-12-02T12:01:00.000Z");
    assert.equal(state.prizes[0].prize, "2× Robux");
    assert.equal(state.prizeBonus, null);
    assert.equal(bonusPendingForWeek(state, "2026-W49"), false);
  });

  it("a second Spin again stays double and does not stack or log", () => {
    const state = fresh();
    applySpinDecision(
      state,
      "2026-W49",
      resolveSpin(state, "2026-W49", SPIN_AGAIN),
      "2026-12-02T12:00:00.000Z"
    );
    const again = resolveSpin(state, "2026-W49", SPIN_AGAIN);
    assert.equal(again.kind, "spin-again");
    assert.equal(again.doubled, true);
    applySpinDecision(state, "2026-W49", again, "2026-12-02T12:01:00.000Z");
    assert.equal((state.prizes || []).length, 0);
    const win = resolveSpin(state, "2026-W49", "Zoo Trip");
    assert.equal(win.prize, "Double Zoo Trip");
  });

  it("parent reset clears a pending bonus", () => {
    const state = fresh();
    applySpinDecision(
      state,
      "2026-W49",
      resolveSpin(state, "2026-W49", SPIN_AGAIN),
      "2026-12-02T12:00:00.000Z"
    );
    clearPrizeForWeek(state, "2026-W49");
    assert.equal(state.prizeBonus, null);
    assert.equal(bonusPendingForWeek(state, "2026-W49"), false);
  });

  it("mergeBonus drops a bonus after a later reset or a final prize", () => {
    const bonus = { week: "2026-W49", bonus: true, at: "2026-12-02T12:00:00.000Z" };
    assert.deepEqual(
      mergeBonus(bonus, null, {}, []),
      { week: "2026-W49", bonus: true, at: bonus.at }
    );
    assert.equal(
      mergeBonus(bonus, null, { "2026-W49": Date.parse("2026-12-02T13:00:00.000Z") }, []),
      null
    );
    assert.equal(
      mergeBonus(bonus, null, {}, [{ week: "2026-W49", prize: "Robux", at: Date.now() }]),
      null
    );
  });
});

describe("compact sync payload", () => {
  it("still decodes old prize log entries including McDonald's", () => {
    const encoded = {
      v: 2,
      pin: "7738",
      u: 1,
      w: {},
      p: "2026-W44|Robux|lxyz01;2026-W40|McDonald's|lxy000",
    };
    const decoded = decodeState(encoded);
    assert.equal(decoded.prizes[0].week, "2026-W44");
    assert.equal(decoded.prizes[0].prize, "Robux");
    assert.equal(decoded.prizes[1].prize, "McDonald's");
    assert.equal(decoded.prizeBonus, null);
  });

  it("round-trips an optional bonus flag and omits it when idle", () => {
    const withBonus = encodeState({
      pin: "7738",
      updatedAt: 100,
      weeks: {},
      prizes: [{ week: "2026-W44", prize: "Robux", at: 1 }],
      prizeBonus: { week: "2026-W49", bonus: true, at: "2026-12-02T12:00:00.000Z" },
    });
    assert.ok(withBonus.b, "bonus field should be present");
    assert.ok(!String(withBonus.p).includes("Spin again"));
    const back = decodeState(withBonus);
    assert.equal(back.prizeBonus.week, "2026-W49");
    assert.equal(back.prizes[0].prize, "Robux");

    const idle = encodeState({
      pin: "7738",
      updatedAt: 100,
      weeks: {},
      prizes: [{ week: "2026-W49", prize: "2× Robux", at: 2 }],
      prizeBonus: { week: "2026-W49", bonus: true, at: 1 },
    });
    assert.equal(idle.b, undefined, "do not send bonus once a final prize exists");
    const idleBack = decodeState(idle);
    assert.equal(idleBack.prizes[0].prize, "2× Robux");
    assert.equal(idleBack.prizeBonus, null);
  });

  it("union-merges historical prizes and does not drop McDonald's", () => {
    const merged = mergePrizes(
      [{ week: "2026-W44", prize: "Robux", at: 100 }],
      [{ week: "2026-W40", prize: "McDonald's", at: 50 }],
      {}
    );
    assert.equal(merged.length, 2);
    assert.ok(merged.some((p) => p.prize === "McDonald's"));
    assert.ok(merged.some((p) => p.prize === "Robux"));
  });
});
