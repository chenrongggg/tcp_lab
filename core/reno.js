// TCP Reno 拥塞窗口教学模型：每轮更新一次，快速恢复另记进入和退出两个采样点。
function reno(actions) {
  let cwnd = 1,
    ssthresh = 8,
    history = [{ cwnd, ssthresh, state: "慢开始" }];
  for (const action of actions) {
    let state;
    if (action === "ok") {
      state = cwnd < ssthresh ? "慢开始" : "拥塞避免";
      cwnd = cwnd < ssthresh ? Math.min(2 * cwnd, ssthresh) : cwnd + 1;
    } else {
      ssthresh = Math.max(2, Math.floor(cwnd / 2));
      if (action === "dup") {
        history.push({
          cwnd: ssthresh + 3,
          ssthresh,
          state: "快重传 / 快恢复",
        });
        cwnd = ssthresh;
        state = "恢复完成";
      } else {
        cwnd = 1;
        state = "超时回退";
      }
    }
    history.push({ cwnd, ssthresh, state });
  }
  return history;
}

if (typeof module !== "undefined") module.exports = { reno };
