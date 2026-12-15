const test = require("node:test");
const assert = require("node:assert/strict");
const { parseJsonOutput } = require("./cli-utils.cjs");

test("parses MitCad's pretty-printed JSON output", () => {
  assert.deepEqual(parseJsonOutput('{\n  "report": {"bodies": []},\n  "properties": {"total": {"volume": 12}}\n}', "info"), {
    report: { bodies: [] },
    properties: { total: { volume: 12 } }
  });
});

test("rejects output without a JSON result", () => {
  assert.throws(() => parseJsonOutput("could not load model", "Import"), /Import did not return valid JSON/);
});
