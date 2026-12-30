// 性能对照实验：每组 100 段 × 512 B，固定随机种子 42，只对首次发送按概率丢包。
const { simulate } = require("./simulation.js");

const BENCH_PRESETS = [
  [0, 4, 20],
  [5, 4, 20],
  [10, 4, 20],
  [5, 8, 20],
  [5, 8, 100],
];
const BENCH_COLUMNS = [
  "丢包概率 %",
  "窗口 MSS",
  "RTT ms",
  "耗时 ms",
  "重传",
  "快速重传",
  "效率 %",
  "有效吞吐 kb/s",
];

// configs: [[丢包率%, 窗口, RTT ms], ...]
function stats(configs = BENCH_PRESETS) {
  return configs.map(([rate, w, rtt]) => {
    const r = simulate({
      mode: "bench",
      n: 100,
      mss: 512,
      w,
      rtt,
      rate: rate / 100,
      seed: 42,
    });
    return [
      rate,
      w,
      rtt,
      r.duration,
      r.retries,
      r.fast,
      r.efficiency.toFixed(2),
      r.goodput.toFixed(2),
    ];
  });
}

if (typeof module !== "undefined")
  module.exports = { stats, BENCH_PRESETS, BENCH_COLUMNS };
