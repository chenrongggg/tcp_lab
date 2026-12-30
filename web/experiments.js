let actions = [
  "ok",
  "ok",
  "ok",
  "ok",
  "ok",
  "dup",
  "ok",
  "ok",
  "ok",
  "timeout",
  "ok",
  "ok",
];
const PRESETS = [
  [0, 4, 20],
  [5, 4, 20],
  [10, 4, 20],
  [5, 8, 20],
  [5, 8, 100],
];
let configs = PRESETS.map((c) => [...c]);
let history = [];
let benchRows = null;
const button = (action, label) =>
  '<button data-action="' + action + '">' + label + "</button>";
async function postJson(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "请求失败");
  return data;
}
async function refreshReno() {
  history = await postJson("/api/reno", { actions });
}
function renoHistory() {
  return history.length
    ? history
    : [{ cwnd: 1, ssthresh: 8, state: "慢开始" }];
}
async function refreshBench() {
  const data = await postJson("/api/benchmark", { configs });
  benchRows = data.rows;
}
function congestion() {
  const h = renoHistory(),
    last = h.at(-1),
    max = Math.max(12, ...h.map((x) => x.cwnd)) + 1;
  const X = (i) => 50 + (i * 810) / Math.max(1, h.length - 1),
    Y = (n) => 287 - (250 * n) / max;
  const line = (key, color) =>
    '<polyline fill="none" stroke="' +
    color +
    '" stroke-width="3" points="' +
    h.map((p, i) => X(i) + "," + Y(p[key])).join(" ") +
    '"/>';
  const graph =
    '<svg width="100%" viewBox="0 0 910 330" role="img" aria-label="拥塞窗口和阈值曲线">' +
    [0, 1, 2, 3, 4]
      .map(
        (i) =>
          '<path stroke="#e8e8ed" d="M45 ' +
          Y((i * max) / 4) +
          'h830"/><text x="8" y="' +
          (Y((i * max) / 4) + 4) +
          '">' +
          ((i * max) / 4).toFixed(1) +
          "</text>",
      )
      .join("") +
    line("ssthresh", "#0b8669") +
    line("cwnd", "#0071e3") +
    h
      .map(
        (p, i) =>
          '<circle fill="' +
          (/超时|快重/.test(p.state) ? "#d70015" : "#0071e3") +
          '" cx="' +
          X(i) +
          '" cy="' +
          Y(p.cwnd) +
          '" r="5"><title>' +
          p.state +
          " · " +
          p.cwnd +
          ' MSS</title></circle><text x="' +
          X(i) +
          '" y="' +
          (Y(p.cwnd) - 12) +
          '" text-anchor="middle">' +
          p.cwnd +
          '</text><text x="' +
          X(i) +
          '" y="314" text-anchor="middle">' +
          i +
          "</text>",
      )
      .join("") +
    "</svg>";
  return (
    '<article><div class="rowTitle"><h2>TCP Reno · 窗口演变</h2><div class="links">' +
    button("clear", "清空轨迹") +
    button("sample", "示例轨迹") +
    "</div></div>" +
    metrics([
      ["当前阶段", last.state],
      ["拥塞窗口 / MSS", last.cwnd],
      ["慢开始阈值 / MSS", last.ssthresh],
    ]) +
    '<div class="legend"><b class="a">● cwnd</b><b class="b">━ ssthresh</b><b class="bad">● 丢包响应</b><small>横轴为状态采样点</small></div>' +
    graph +
    '<div class="tools">' +
    button("ok", "确认一轮数据") +
    button("dup", "三个重复 ACK") +
    button("timeout", "超时丢包") +
    button("undo", "撤销一步") +
    "</div><p>独立教学曲线。假设在途量等于 cwnd，慢开始每轮翻倍至阈值，拥塞避免每轮增加 1 MSS。发生丢包时阈值取在途量的一半，最少 2 MSS。三个重复 ACK 时先升至新阈值 + 3，再以完整确认退出恢复；超时则回到 1 MSS。</p><small>窗口小于 4 时无法构造三个后续段。每轮按一次确认操作推进，最多 28 个采样点，可撤销或清空。</small></article>"
  );
}
const columns = [
  "丢包概率 %",
  "窗口 MSS",
  "RTT ms",
  "耗时 ms",
  "重传",
  "快速重传",
  "效率 %",
  "有效吞吐 kb/s",
];
function benchmark() {
  const rows = benchRows || [],
    peak = rows.length ? Math.max(...rows.map((r) => +r[7])) : 1;
  return (
    '<article><div class="rowTitle"><h2>传输性能对照</h2><button class="primary" data-action="csv">导出 CSV ↓</button></div><p>每组使用 100 段 × 512 B，相同随机种子 42。只对各段首次发送抽样丢包，重传必达。</p><div class="tools"><label>丢包概率<select id="rate">' +
    [0, 5, 10, 15, 20, 30].map((i) => "<option>" + i + "%</option>").join("") +
    '</select></label><label>窗口<select id="bw"><option>2</option><option>4</option><option>6</option><option>8</option></select></label><label>RTT<select id="delay"><option>20 ms</option><option>40 ms</option><option>100 ms</option></select></label>' +
    button("add", "添加实验") +
    button("restore", "恢复预设") +
    '</div><h3 style="margin:22px 0">有效吞吐量　<small>kb/s</small></h3>' +
    rows
      .map(
        (r, i) =>
          '<div class="bar"><small>组 ' +
          (i + 1) +
          "　" +
          r[0] +
          "% / " +
          r[1] +
          " / " +
          r[2] +
          ' ms</small><div><i style="width:' +
          (100 * r[7]) / peak +
          '%"></i></div><code>' +
          r[7] +
          "</code></div>",
      )
      .join("") +
    '<div class="scroll" style="margin:20px 0"><table><thead><tr><th>组</th>' +
    columns.map((c) => "<th>" + c + "</th>").join("") +
    "</tr></thead><tbody>" +
    rows
      .map(
        (r, i) =>
          "<tr><td>" +
          (i + 1) +
          "</td>" +
          r.map((v) => "<td>" + v + "</td>").join("") +
          "</tr>",
      )
      .join("") +
    "</tbody></table></div><small>数据阶段按窗口分批，每批 1 RTT。快速补发额外消耗 1 RTT，超时补发额外消耗 240 ms。效率 = 唯一载荷 / 总发送载荷；有效吞吐量 = 唯一载荷位数 / 数据阶段毫秒数。忽略带宽、排队、首部和连接开销，结果不能代表实际链路测速。</small></article>"
  );
}
async function experiment(a) {
  try {
    if (a === "csv") {
      const blob = new Blob(
        ["\uFEFF" + [columns, ...(benchRows || [])].map((x) => x.join(",")).join("\r\n")],
        { type: "text/csv;charset=utf-8" },
      );
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = "TCP-Lab-性能对照.csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      return;
    }
    if (a === "add") {
      configs.push([val("rate"), val("bw"), val("delay")]);
      await refreshBench();
    }
    if (a === "restore") {
      configs = PRESETS.map((c) => [...c]);
      await refreshBench();
    }
    if (a === "undo") {
      actions.pop();
      await refreshReno();
    }
    if (a === "clear") {
      actions = [];
      await refreshReno();
    }
    if (a === "sample") {
      actions = [
        "ok",
        "ok",
        "ok",
        "ok",
        "ok",
        "dup",
        "ok",
        "ok",
        "ok",
        "timeout",
        "ok",
        "ok",
      ];
      await refreshReno();
    }
    if (["dup", "timeout", "ok"].includes(a)) {
      actions.push(a);
      await refreshReno();
    }
  } catch (err) {
    setNotice("无法获取实验数据：" + err.message + "。请确认已启动后端服务。");
    return;
  }
  detail();
}

