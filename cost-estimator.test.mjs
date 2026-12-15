import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_COST_SETTINGS, estimateProcesses } from "./cost-estimator.mjs";

const info = {
  properties: {
    total: {
      volume: 24000,
      area: 18000,
      mass: 0.1884,
      faces: 18,
      edges: 32,
      bbox: { min: [0, 0, 0], max: [60, 20, 20], size: [60, 20, 20] }
    },
    bodies: [{ uid: "F2.b0", density: 7.85, volume: 24000, faces: 18, edges: 32 }]
  }
};

test("returns all requested processes with costs, ranking, and disclosed assumptions", () => {
  const result = estimateProcesses(info, { thinnest: 2.2 }, {
    bodies: [{
      totalFaces: 18,
      cylindersCount: 2,
      planesCount: 10,
      faces: [
        { surface: "cylinder", axis: [1, 0, 0], radius: 4, area: 500 },
        { surface: "plane", area: 1500 }
      ],
      cylinders: [{ axis: [1, 0, 0], radius: 4 }, { axis: [-1, 0, 0], radius: 4 }]
    }]
  }, { ...DEFAULT_COST_SETTINGS, quantity: 25 }, ".step");

  assert.deepEqual(new Set(result.routes.map(route => route.id)), new Set([
    "milling", "turning", "sheet", "casting", "forging", "additive"
  ]));
  assert.ok(result.routes.every(route => route.unitCost > 0 && route.lotCost > route.unitCost));
  assert.equal(result.routes[0].id, result.recommended);
  assert.ok(result.warnings.some(warning => warning.includes("휴리스틱")));
});

test("uses STEP material metadata when the material setting is automatic", () => {
  const withMaterial = structuredClone(info);
  withMaterial.properties.bodies[0].material_name = "Aluminum 6061";
  withMaterial.properties.bodies[0].density = 2.7;
  const result = estimateProcesses(withMaterial, {}, { bodies: [] }, DEFAULT_COST_SETTINGS, ".step");

  assert.equal(result.material.id, "aluminum");
  assert.equal(result.material.density, 2.7);
  assert.equal(result.material.detected, true);
});

test("keeps a mesh-based estimate at low confidence", () => {
  const result = estimateProcesses(info, {}, { bodies: [] }, DEFAULT_COST_SETTINGS, ".stl");
  assert.equal(result.confidence, "낮음");
  assert.ok(result.warnings.some(warning => warning.includes("메쉬")));
});
