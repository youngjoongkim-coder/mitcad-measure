import test from "node:test";
import assert from "node:assert/strict";
import { measureSummary } from "./metrics.mjs";

test("prefers exact total properties over individual body measurements", () => {
  const result = measureSummary({
    report: { bodies: [{ volume: 12, bbox: { min: [0, 0, 0], max: [1, 1, 1] } }] },
    properties: {
      bodies: [{ volume: 12, mass: 0.1, bbox: { min: [0, 0, 0], max: [1, 1, 1] } }],
      total: {
        volume: 100,
        mass: 0.785,
        bbox: { min: [-2, 1, 0], max: [8, 11, 6] }
      }
    }
  });

  assert.deepEqual(result.dimensions, [10, 10, 6]);
  assert.equal(result.volume, 100);
  assert.equal(result.mass, 0.785);
});

test("falls back to available body properties when no total is present", () => {
  const result = measureSummary({
    properties: {
      bodies: [{ volume: 2500, mass: 0.019625, bbox: { min: [0, 0, 0], max: [10, 20, 30] } }]
    }
  });

  assert.deepEqual(result.dimensions, [10, 20, 30]);
  assert.equal(result.volume, 2500);
  assert.equal(result.mass, 0.019625);
});
