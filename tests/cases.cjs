// 标准轨迹回归用的输入矩阵。make-golden.cjs 与 core 测试共用，保证两边顺序一致。
function cases() {
  const list = [];
  const windows = [2, 4, 6, 8];
  const sizes = [1, 64, 128, 512, 1460];
  for (const mode of ["normal", "syn", "fin", "timeout"])
    for (const w of windows)
      for (const mss of sizes) list.push({ mode, w, mss });
  for (const w of windows)
    for (const drop of [1, 2, 3, 6, 12])
      for (const mss of [64, 128, 512]) list.push({ mode: "fast", w, drop, mss });
  for (const mss of [1, 1460]) list.push({ mode: "fast", w: 6, drop: 2, mss });
  for (const rate of [0, 0.05, 0.1, 0.3, 1])
    for (const w of windows) list.push({ mode: "bench", rate, w, seed: 42 });
  for (const [rate, w, rtt] of [
    [0, 4, 20],
    [0.05, 4, 20],
    [0.1, 4, 20],
    [0.05, 8, 20],
    [0.05, 8, 100],
  ])
    list.push({ mode: "bench", n: 100, mss: 512, rtt, w, rate, seed: 42 });
  for (const rtt of [20, 100]) list.push({ mode: "normal", rtt });
  for (const rto of [150, 500]) list.push({ mode: "timeout", rto });
  list.push({ mode: "syn", rto: 150, rtt: 100 });
  list.push({ mode: "fin", rto: 500, rtt: 100 });
  list.push({ mode: "normal", n: 1 });
  list.push({ mode: "fast", n: 5, drop: 5 });
  list.push({ mode: "fast", n: 3, w: 8, drop: 1 });
  return list;
}
module.exports = { cases };
