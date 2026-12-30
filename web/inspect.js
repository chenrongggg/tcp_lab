function windowView() {
  const e = currentEvent();
  function strip(receiver) {
    return (
      '<div class="strip">' +
      Array.from({ length: run.n }, (_, i) => {
        const kind = receiver
          ? i < e.rcv
            ? "done"
            : e.buffer.includes(i)
              ? "cache"
              : ""
          : i < e.base
            ? "done"
            : i < e.next
              ? "flight"
              : i < e.base + run.w
                ? "ready"
                : "";
        return (
          '<div class="' +
          kind +
          (e.k === i ? " mark" : "") +
          '">' +
          (i + 1) +
          "<small>" +
          (101 + i * run.mss) +
          "</small></div>"
        );
      }).join("") +
      "</div>"
    );
  }
  return (
    '<article><div class="rowTitle"><h3>发送窗口 · ' +
    run.w +
    " MSS</h3><small>上行段号 / 下行起始序号</small></div>" +
    strip(false) +
    '<div class="legend"><span class="b">■ 已确认</span><span class="a">■ 在途或待确认</span><span>□ 可发送</span><span class="muted">■ 窗外</span></div><h3>接收缓存 · 下一期望序号 ' +
    (101 + e.rcv * run.mss) +
    "</h3>" +
    strip(true) +
    '<div class="legend"><span class="b">■ 连续到达</span><span class="bad">■ 乱序缓存</span><span class="muted">■ 未收到</span></div><p>' +
    e.note +
    '</p><div class="links">' +
    jumpBtn("首段", 3) +
    run.events
      .map((x, i) =>
        x.lost || x.retry ? jumpBtn(x.lost ? "首次缺口" : "补发", i) : "",
      )
      .join("") +
    link("恢复路径", 2) +
    "</div></article>"
  );
}
const hex = (n, w = 4) => n.toString(16).toUpperCase().padStart(w, "0");
function inspector() {
  const e = currentEvent(),
    p = segment(e, flip);
  if (!p)
    return (
      "<article><h3>" +
      e.flag +
      " · 本地计时</h3><p>" +
      e.note +
      " 本步无 TCP 首部。</p>" +
      jumpBtn("上一报文", index - 1) +
      "</article>"
    );
  const fields = [
    ["源端口", p.src.port, 0, 2, "发送应用的端口"],
    ["目的端口", p.dst.port, 2, 2, "接收应用的端口"],
    ["SEQ", e.seq, 4, 4, "本段首字节序号，SYN、FIN 各占一个序号"],
    [
      "ACK",
      e.ack ?? 0,
      8,
      4,
      e.ack === null ? "确认标志未置位" : "下一期望字节序号",
    ],
    ["偏移", 5, 12, 1, "高 4 位，首部长度为 5 × 4 字节"],
    ["保留", 0, 12, 1, "低 4 位，未启用扩展"],
    [
      "标志",
      hex(e.bits, 2),
      13,
      1,
      "CWR ECE URG ACK PSH RST SYN FIN · " +
        e.bits.toString(2).padStart(8, "0"),
    ],
    ["窗口", e.win, 14, 2, "通告窗口，单位为字节"],
    ["校验和", hex(p.send.check), 16, 2, "覆盖伪首部、首部和载荷"],
    ["紧急指针", 0, 18, 2, "URG 未置位"],
  ];
  const [k, v, offset, width, help] = fields[field];
  const header =
    '<div class="grid">' +
    fields
      .map(
        ([name, value, start, len], i) =>
          '<button data-field="' +
          i +
          '" class="' +
          (field === i ? "chosen" : "") +
          '" style="grid-column:span ' +
          (start === 12 ? 1 : len * 2) +
          '">' +
          name +
          "<code>" +
          value +
          "</code></button>",
      )
      .join("") +
    "</div><p>" +
    k +
    " · " +
    help +
    '</p><small>TCP 字节流 · 从 0 开始计数</small><div class="hex">' +
    Array.from(
      p.bytes.slice(12),
      (byte, i) =>
        '<span class="' +
        (i >= offset && i < offset + width ? "hot" : "") +
        '">' +
        hex(byte, 2) +
        "</span>",
    ).join("") +
    "</div>";
  const check =
    "<p>IPv4 伪首部 12 B ＋ TCP 首部 20 B ＋ 载荷 " +
    e.len +
    " B。" +
    (e.len % 2 ? "末尾补零，仅供计算。" : "") +
    "</p><code>" +
    Array.from(p.bytes.slice(0, 12), (x) => hex(x, 2)).join(" ") +
    "</code><p>发送时校验字段置零，16 位反码和取反。</p><h3>~0x" +
    hex(p.send.sum) +
    " = 0x" +
    hex(p.send.check) +
    '</h3><p class="' +
    (flip ? "bad" : "b") +
    '">副本复算 0x' +
    hex(p.receive.sum) +
    (flip
      ? "　失败 · 已翻转" + (e.len ? "载荷" : "窗口") + "最低位"
      : "　通过") +
    '</p><button id="flip">' +
    (flip ? "恢复副本" : "翻转 1 位") +
    "</button>" +
    [p.send, p.receive]
      .map(
        (part, i) =>
          "<details><summary>" +
          (i ? "验证" : "发送") +
          '端 · 展开逐字计算</summary><div class="scroll"><table><thead><tr><th>来源</th><th>前值</th><th>加数</th><th>原和</th><th>回卷</th></tr></thead><tbody>' +
          part.steps
            .map(
              (s, j) =>
                "<tr><td>" +
                (j < 6 ? "伪首部" : j < 16 ? "首部" : "载荷") +
                "</td><td>" +
                hex(s.before) +
                "</td><td>" +
                hex(s.word) +
                "</td><td>" +
                hex(s.raw) +
                "</td><td>" +
                hex(s.sum) +
                "</td></tr>",
            )
            .join("") +
          "</tbody></table></div></details>",
      )
      .join("");
  return (
    '<article><div class="tabs"><button data-tab="0" class="' +
    (!tab ? "active" : "") +
    '">首部位图</button><button data-tab="1" class="' +
    (tab ? "active" : "") +
    '">校验和</button><button id="custom">自定义</button></div><p class="mono">' +
    p.src.ip.join(".") +
    " → " +
    p.dst.ip.join(".") +
    "</p>" +
    (tab ? check : header) +
    "</article>"
  );
}
// 从所选段复制参数，编辑副本，不改变主流程的状态。
function sandbox() {
  const e = currentEvent();
  $("editorBody").innerHTML =
    '<h2>自定义 TCP 段</h2><p>独立副本，固定 20 B 基本首部。字段使用十进制，载荷使用 UTF-8。</p><div class="tools">' +
    [
      ["sport", "源端口", 65535, segment(e).src.port],
      ["dport", "目的端口", 65535, segment(e).dst.port],
      ["seq", "SEQ", 4294967295, e.seq],
      ["ack", "ACK", 4294967295, e.ack ?? 0],
      ["win", "窗口", 65535, e.win],
      ["bits", "标志位", 255, e.bits],
    ]
      .map(
        ([id, name, max, v]) =>
          "<label>" +
          name +
          '<input required type="number" id="edit' +
          id +
          '" min="0" max="' +
          max +
          '" value="' +
          v +
          '"></label>',
      )
      .join("") +
    '</div><label style="margin:12px 0">载荷<input id="payload" value="TCP Lab" maxlength="300"></label><div id="computed"></div>';
  $("editor").showModal();
  compute();
}
function compute() {
  const get = (k) => Number($("edit" + k).value);
  if (!$("editorBody").querySelectorAll(":invalid").length) {
    const data = new TextEncoder().encode($("payload").value);
    const p = segment({
      ...currentEvent(),
      payload: undefined,
      seq: get("seq"),
      ack: get("ack"),
      bits: get("bits"),
      win: get("win"),
      len: data.length,
    });
    const v = new DataView(p.bytes.buffer);
    v.setUint16(12, get("sport"));
    v.setUint16(14, get("dport"));
    v.setUint16(28, 0);
    p.bytes.set(data, 32);
    const sum = sum16(p.bytes);
    v.setUint16(28, sum.check);
    $("computed").innerHTML =
      "<b>载荷 " +
      data.length +
      " B　校验和 0x" +
      hex(sum.check) +
      "　复算 0x" +
      hex(sum16(p.bytes).sum) +
      '</b><p class="mono">' +
      Array.from(p.bytes.slice(12, 32), (b) => hex(b, 2)).join(" ") +
      "</p><small>只计算字节及校验和，不判断此标志组合能否被连接状态接受。</small>";
  } else $("computed").textContent = "请在允许范围内填写所有字段的非负整数。";
}
