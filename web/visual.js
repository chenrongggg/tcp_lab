const $ = (id) => document.getElementById(id);
const paths = [
  "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  "M2 5h20v14H2zM7 5v14M12 5v14M17 5v14",
  "M3 9a9 9 0 1 1 1 9M3 3v6h6M12 7v5l4 2",
  "M2 12h5l3-8 4 16 3-8h5",
  "M5 3h14v18H5zM8 7h8M8 11h8M8 15h4",
  "M3 3v18h18M7 16v-4m5 4V6m5 10V9",
  "M6 4v16M19 4 8 12l11 8z",
  "M18 4v16M5 4l11 8-11 8z",
  "M3 9a9 9 0 1 1 1 9M3 3v6h6",
  "M6 4v16l13-8z",
  "M8 5v14M16 5v14",
];
const icon = (i) =>
  '<svg width="19" height="19" viewBox="0 0 24 24" fill="' +
  ([6, 7, 9].includes(i) ? "currentColor" : "none") +
  '" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="' +
  paths[i] +
  '"/></svg>';
function device(i) {
  const ports = Array.from(
    { length: 7 },
    (_, j) =>
      '<rect x="' +
      (17 + j * 8) +
      '" y="51" width="6" height="5" rx="1" fill="#3a3a3c"/><circle cx="' +
      (20 + j * 8) +
      '" cy="59" r="1" fill="#12b886"/>',
  ).join("");
  const shapes = [
    '<path d="M40 59h16l3 10 12 4v4H25v-4l12-4z" fill="#c7c7cc"/><rect x="8" y="8" width="80" height="55" rx="6" fill="#e5e5ea"/><rect x="12" y="12" width="72" height="43" rx="3" fill="url(#blue0)"/><path d="m27 28 7 6-7 6m12 0h15" stroke="white" stroke-width="3" fill="none"/><circle cx="48" cy="59" r="1.5" fill="#38d9a9"/>',
    '<path d="M8 45 20 26h56l12 19v16H8z" fill="#c7c7cc"/><rect x="8" y="44" width="80" height="20" rx="3" fill="#ececf1"/><path d="M28 34h36l-5-4m9 9H32l5 4" fill="none" stroke="white" stroke-width="2"/>' +
      ports,
    '<path d="M10 32v24a38 14 0 0 0 76 0V32" fill="url(#blue2)"/><ellipse cx="48" cy="32" rx="38" ry="16" fill="#1687ff"/><path d="M26 32h15l-5-4m34 4H55l5 4M48 30V20l-5 4m5 10v10l5-4" fill="none" stroke="white" stroke-width="2.5"/><circle cx="35" cy="57" r="2" fill="#38d9a9"/><circle cx="43" cy="58" r="2" fill="#38d9a9"/>',
    "",
    [0, 1, 2]
      .map(
        (j) =>
          '<g transform="translate(0 ' +
          j * 21 +
          ')"><path d="M17 17 26 8h44l9 9" fill="#c7c7cc"/><rect x="17" y="16" width="62" height="18" rx="3" fill="#ececf1"/><path d="M24 25h26" stroke="#c7c7cc" stroke-width="4"/><circle cx="66" cy="25" r="3" fill="#12b886"/></g>',
      )
      .join(""),
  ];
  return (
    '<svg viewBox="0 0 96 90"><defs><linearGradient id="blue' +
    i +
    '" x2="1" y2="1"><stop stop-color="#4da3ff"/><stop offset="1" stop-color="#0066d6"/></linearGradient></defs><ellipse cx="48" cy="80" rx="35" ry="5" fill="#000" opacity=".07"/>' +
    (shapes[i] || shapes[1]) +
    "</svg>"
  );
}
const nodes = ["客户端", "交换机 S1", "路由器 R1", "交换机 S2", "服务器"];
const subs = ["192.168.1.10", "LAN 01", "跨网段转发", "LAN 02", "192.168.2.20"];
const tips = [
  "源端口 49152，远端不在本子网，帧交给默认网关。",
  "按目的 MAC 转发，学习源 MAC。",
  "依据目的 IP 选择出接口，TTL 减 1，重新封装二层帧。",
  "向本地目标端口转发以太网帧。",
  "监听 TCP 8080，返回累计确认。",
];
function topology(e) {
  $("network").innerHTML =
    '<div class="track"></div>' +
    nodes
      .map(
        (name, i) =>
          '<button data-node="' +
          i +
          '" class="node" style="left:' +
          (10 + 20 * i) +
          '%" title="' +
          tips[i] +
          '">' +
          device(i) +
          "<b>" +
          name +
          "</b><small>" +
          subs[i] +
          "</small><em>" +
          (i === 0 ? e.left : i === 4 ? e.right : "") +
          "</em></button>",
      )
      .join("") +
    '<div id="packet" class="' +
    (e.lost ? "red" : e.dir < 0 ? "green" : "") +
    '">' +
    (e.dir
      ? (e.dir > 0 ? "" : "← ") + e.flag + (e.dir > 0 ? " →" : "")
      : e.flag) +
    "</div>";
  const pos =
    e.dir === 1
      ? [10, 30, 50, 70, 90]
      : e.dir === -1
        ? [90, 70, 50, 30, 10]
        : [50, 50];
  if (e.lost) pos.splice(2, 3, 50);
  if (e.lost) $("packet").textContent = "× " + e.flag;
  if (e.payload) {
    const label = e.k === 0 ? "HTTP 头" : "正文";
    $("packet").textContent = (e.lost ? "× " : e.retry ? "补发 " : "") + label + " #" + (e.k + 1);
  }
  if (e.dir) {
    const trail = document.createElement("span");
    trail.id = "trail";
    trail.className = e.lost ? "missing" : e.dir < 0 ? "back" : "";
    $("network").appendChild(trail);
    flying = trail.animate(
      pos.map((x, i) => ({
        left: x + "%",
        opacity: i === pos.length - 1 ? 0 : 1,
      })),
      { duration: 1650, fill: "forwards" },
    );
  } else flying = null;
  return $("packet").animate(
    pos.map((x) => ({ left: x + "%" })),
    { duration: 1650, fill: "forwards" },
  );
}
// 只读转发示例：两个 /24 直连子网，预置邻居表，不含 NAT。
function routeInfo(i) {
  const e = currentEvent(),
    forward = e.dir === 1,
    from = forward ? 0 : 1,
    to = 1 - from;
  const route = forward ? [0, 1, 2, 3, 4] : [4, 3, 2, 1, 0];
  const mac = ["02:00:00:01:00:10", "02:00:00:02:00:20"],
    gw = ["02:00:00:01:00:01", "02:00:00:02:00:01"];
  const frame = (a, b, t) =>
    '<div class="route"><small>TTL ' +
    t +
    "</small><code>" +
    a +
    " → " +
    b +
    "</code></div>";
  const visited = !e.lost || route.indexOf(i) <= 2;
  $("routeText").innerHTML =
    "<h2>" +
    nodes[i] +
    "</h2><p>" +
    tips[i] +
    "</p>" +
    (!e.dir
      ? "<p>本次为本地计时，没有链路帧。</p>"
      : '<div class="badge">' +
        e.flag +
        "　" +
        (visited ? "经过此设备" : "本段未到达") +
        "</div><p>端到端 IP　" +
        hosts[from].ip.join(".") +
        " → " +
        hosts[to].ip.join(".") +
        "</p><b>第一跳 · 发送主机至网关</b>" +
        frame(mac[from], gw[from], 64) +
        (e.lost
          ? '<p class="bad">模型在网关处丢弃该段，第二跳未发送。</p>'
          : "<b>第二跳 · 路由器至接收主机</b>" + frame(gw[to], mac[to], 63)) +
        "<p>两个 /24 直连网段，默认网关均为所在网段的 .1。预置 MAC 表及邻居表，不使用 NAT。交换机转发帧，路由器替换二层地址并将 TTL 减 1。</p>");
  $("route").showModal();
}
