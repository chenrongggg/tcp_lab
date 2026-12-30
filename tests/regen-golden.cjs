// 重新生成行为基准 tests/golden.json。
// 仅在“有意改变协议行为”并已确认新行为正确后运行：node tests/regen-golden.cjs
const fs = require("node:fs");
const path = require("node:path");
const { simulate } = require("../core/index.js");
const { cases } = require("./cases.cjs");

const golden = cases().map((options) => ({
  options,
  result: simulate(options),
}));
fs.writeFileSync(path.join(__dirname, "golden.json"), JSON.stringify(golden));
console.log("cases:", golden.length, "events:", golden.reduce((s, g) => s + g.result.events.length, 0));
