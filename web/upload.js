// 只读取滑块位置之前发生的事件，回退时也能还原当时的接收缓存。
function uploadState() {
  const parts = new Map();
  for (const event of run.events.slice(0, index + 1)) {
    if (event.payload) parts.set(event.k, event);
  }
  const bytes = [];
  for (let i = 0; parts.has(i) && !parts.get(i).lost; i++) {
    bytes.push(...parts.get(i).payload);
  }
  return { parts, bytes: Uint8Array.from(bytes) };
}

function renderUpload(e) {
  renderStep(e);
  $("upload").hidden = !run.request;
  if (!run.request) return;
  const { parts, bytes } = uploadState();
  const total = run.n * run.mss;
  $("caseTitle").textContent = run.request.includes("/report.txt") ? "提交实验报告" : "上传温度记录";
  $("casePath").textContent = run.request.split(" HTTP/")[0];
  $("progressText").textContent = "可按序读取 " + bytes.length + " / " + total + " B";
  const buttons = [];
  for (let k = 0; k < run.n; k++) {
    const part = parts.get(k);
    const button = document.createElement("button");
    const state = !part ? "pending" : part.lost ? "lost" :
      k * run.mss >= bytes.length ? "buffered" : "received";
    const labels = { pending: "待发", lost: "丢失", buffered: "缓存", received: "收到" };
    button.className = state;
    button.setAttribute("aria-current", String(e.k === k && !!e.payload));
    button.textContent = (k + 1) + " " + (part?.retry ? "补发" : labels[state]);
    button.title = "查看第 " + (k + 1) + " 段首次传输";
    button.dataset.step = run.events.findIndex(x => x.payload && x.k === k);
    buttons.push(button);
  }
  $("pieces").replaceChildren(...buttons);

}

$("compare").onclick = () => {
  pause();
  const { bytes } = uploadState();
  const expected = new TextEncoder().encode(run.request);
  const equal = bytes.length === expected.length && bytes.every((b, i) => b === expected[i]);
  $("original").textContent = run.request;
  $("assembled").textContent = new TextDecoder().decode(bytes, { stream: true }) || "尚无连续数据";
  $("match").textContent = equal ? "逐字节核对一致 · HTTP 请求头 128 B，文件正文 1,408 B" :
    "已连续收到 " + bytes.length + " B，下一期待序号 " + (101 + bytes.length) + "。乱序缓存不计入原文。";
  const save = $("saveFile");
  save.hidden = !equal;
  if (equal) {
    save.download = run.request.split(" ")[1].split("/").pop();
    const body = bytes.slice(run.mss);
    save.href = "data:application/octet-stream;base64," + btoa(String.fromCharCode(...body));
    save.textContent = "下载接收端文件 " + save.download;
  }
  $("comparison").showModal();
};

// 第三列解释假设丢失时的协议行为，和本次轨迹实际发生的结果分开。
function explainStep(e) {
  if (!e.dir) return [e.flag, e.note, ""];
  if (e.stage === 0) {
    if (e.bits === 2) return ["第一次握手 · SYN",
      "客户端请求建立连接，告诉服务器自己的初始序号是 " + e.seq + "。",
      "服务器没有收到请求，仍在监听。客户端等不到 SYN + ACK，超时后用原序号重发 SYN。"];
    if (e.bits === 18) return ["第二次握手 · SYN + ACK",
      "服务器确认客户端的 SYN，同时给出自己的初始序号 " + e.seq + "。双方各自的 SYN 都占一个序号。",
      "客户端仍在等应答。客户端可能重发 SYN，服务器等不到确认也会重发 SYN + ACK。"];
    return ["第三次握手 · ACK",
      "客户端确认服务器的 SYN。服务器收到后进入 ESTABLISHED，双方可以交换数据。",
      "服务器暂时停在 SYN-RECEIVED。后续携带有效 ACK 的数据也能完成握手，否则服务器会重发 SYN + ACK。"];
  }
  if (e.stage === 2) {
    if (e.bits & 1) return e.dir === 1
      ? ["第一次挥手 · FIN + ACK", "客户端的发送方向结束，仍可接收数据。服务器收到 FIN，进入 CLOSE-WAIT。", "服务器不知道客户端已发完。客户端等不到确认，超时后重发 FIN。"]
      : ["第三次挥手 · FIN + ACK", "服务器也结束发送，等待最后的 ACK。客户端收到后进入 TIME-WAIT。", "客户端继续等 FIN，服务器在 LAST-ACK 中等待，超时后重发 FIN。"];
    return e.dir === -1
      ? ["第二次挥手 · ACK", "服务器确认客户端的 FIN，确认号加一。此时服务器仍然可以发送数据。", "后续 FIN + ACK 也能确认客户端的 FIN。若始终没有确认，客户端会重发 FIN。"]
      : ["第四次挥手 · ACK", "客户端确认服务器的 FIN。服务器收到后关闭，客户端等待 2MSL。", "服务器停在 LAST-ACK，超时后重发 FIN。客户端在 TIME-WAIT 中再次回复 ACK，并重新计时。"];
  }
  if (e.len) {
    const name = run.request ? (e.k === 0 ? "HTTP 请求头" : "文件正文") : "通用字节流";
    const retry = e.lost && run.events.find(x => x.retry && x.len && x.seq === e.seq);
    const recovery = retry?.flag === "快速重传"
      ? "本次客户端随后会收到至少 3 个重复 ACK，客户端将用原序号快速重传。"
      : retry ? "本次重复 ACK 不足 3 个，客户端等待 RTO 到期再重传。"
      : "后续乱序段会触发重复 ACK。达到阈值可快速重传，否则等待超时。";
    return ["第 " + (e.k + 1) + " 段 · " + name,
      "本段携带序号 " + e.seq + "–" + (e.seq + e.len - 1) + " 的字节。" + e.note,
      "接收端无法越过缺口交付后续字节。" + recovery];
  }
  return [e.dup ? "重复确认 · DUP ACK" : "累计确认 · ACK",
    e.note + " 服务器期待的下一个字节是 " + e.ack + "。",
    e.dup ? "客户端可能收不够 3 个重复 ACK，缺失的数据段就要等超时才补发。"
      : "后续累计 ACK 可以覆盖本次确认。若一直没有确认，发送方会超时重传未确认数据。"];
}

function renderStep(e) {
  const [name, effect, risk] = explainStep(e);
  const p = segment(e);
  const repeated = e.retry || (e.stage === 2 && e.flag === "ACK" && run.events[index - 1]?.retry);
  $("stepName").textContent = name;
  $("direction").textContent = p ? (e.dir === 1 ? "客户端 → 服务器" : "服务器 → 客户端") : "本地计时";
  $("outcome").textContent = !p ? "无报文" : e.lost ? "途中丢失" : e.disorder ? "乱序缓存" :
    repeated ? (e.len ? e.flag : "再次发送") + " · 已送达" : "已送达";
  $("outcome").className = e.lost ? "lost" : e.disorder ? "buffered" : "received";
  $("effect").textContent = e.lost && !e.len ? e.note : effect;
  $("risk").hidden = !risk;
  $("riskTitle").textContent = e.lost ? "本次丢失后" : "如果本段丢失";
  $("consequence").textContent = risk;
  $("wireDetails").hidden = !p;
  if (p) $("wireDetails").querySelector("summary").textContent = "TCP 原始字节 · " + p.src.port + " → " + p.dst.port + " · 校验和 0x" + p.send.check.toString(16).padStart(4, "0");
  const loss = run.events.findIndex(x => x.lost);
  const retry = run.events.findIndex(x => x.retry);
  $("injectLoss").hidden = e.lost || repeated || !lossMode(e);
  $("failJump").hidden = loss < 0 || index === loss || (index > loss && index < retry);
  $("failJump").dataset.step = loss;
  $("recoverPart").hidden = loss < 0 || index < loss || retry <= index;
  $("recoverPart").dataset.step = retry;
  $("tcpFields").textContent = !p ? "计时器事件" :
    (e.len ? "标志 ACK · " : "") + "SEQ " + e.seq + " · ACK " + (e.ack ?? "—") + " · 载荷 " + e.len + " B";
  if (!p) {
    $("stepBody").textContent = "没有发送数据包。";
    return;
  }
  const payload = p.bytes.slice(32);
  // 拆开 UTF-8 字符时不伪造字符，完整字节仍在十六进制区域可查。
  const decoder = new TextDecoder();
  let preview = decoder.decode(payload, { stream: true }).replace(/^�+/, "…");
  if (decoder.decode()) preview += "…";
  $("stepBody").textContent = e.len ? preview : "仅 TCP 控制信息，不携带应用正文。";
  const raw = Array.from(p.bytes.slice(12), b => b.toString(16).padStart(2, "0"));
  $("wireBytes").textContent = "TCP 首部 · 20 B\n" + raw.slice(0, 20).join(" ") +
    (e.len ? "\n载荷 · " + e.len + " B\n" + raw.slice(20).join(" ") : "");
}
$("wireDetails").ontoggle = () => { if ($("wireDetails").open) pause(); };

function lossMode(e) {
  if (e.len) return "fast";
  if (e.bits === 2) return "syn";
  if (e.stage === 2 && e.dir === 1 && e.bits === 16) return "fin";
  return null;
}
$("injectLoss").onclick = () => {
  const e = currentEvent();
  $("mode").value = lossMode(e);
  if (e.len) $("drop").value = e.k + 1;
  rebuild(true);
};
