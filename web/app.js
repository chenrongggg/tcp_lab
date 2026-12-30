const titles = [
  "连接全流程",
  "滑动窗口",
  "丢包与重传",
  "拥塞控制",
  "报文分析",
  "性能对比",
];
const ledes = [
  "逐条报文观察三次握手、数据传递与四次挥手，左右两端的状态在每一步结束后更新。",
  "看不连续到达的数据如何进入乱序缓存，以及发送窗口怎样随确认号向前滑动。",
  "丢了一个段会发生什么：等超时重发，还是连续三个重复确认后立即补发。",
  "独立展示 TCP Reno 的拥塞窗口与慢开始阈值：慢开始、拥塞避免、快重传与超时回退。",
  "把当前报文拆成字段和字节：核对序号、标志位，展开校验和的每一步计算。",
  "改变丢包概率、窗口和往返时间，比较不同条件下的耗时、重传次数与有效吞吐量。",
];
const stages = ["建立连接", "数据传输", "连接释放"];
let page = 0,
  run,
  index = 0,
  playing = false,
  clock,
  motion,
  flying,
  field = 2,
  tab = 0,
  flip = false,
  filter = "all",
  requestSeq = 0;

function setNotice(text) {
  const el = $("notice");
  if (!text) {
    el.hidden = true;
    el.textContent = "";
  } else {
    el.hidden = false;
    el.textContent = text;
  }
}
function setBusy(on) {
  for (const id of ["play", "prev", "next", "reset", "seek", "injectLoss"])
    $(id).disabled = on;
  if (!on && run) {
    $("prev").disabled = !index;
    $("next").disabled = index === run.events.length - 1;
  }
}
const currentEvent = () => run.events[index];
const val = (id) => parseInt($(id).value);
const tone = (e) => (e.lost || !e.dir ? "bad" : e.dir === 1 ? "a" : "b");
const metrics = (items) =>
  '<div class="metrics">' +
  items
    .map(
      ([name, value]) =>
        "<div><small>" + name + "</small><b>" + value + "</b></div>",
    )
    .join("") +
  "</div>";
const jumpBtn = (name, i) =>
  '<button data-step="' + i + '">' + name + "</button>";
const link = (name, i) =>
  '<button data-page="' + i + '">' + name + " ↗</button>";
function log() {
  const tr = run.events
    .map((e, j) => {
      if (
        filter !== "all" &&
        !(filter === "loss"
          ? e.lost || e.retry || !e.dir
          : filter === "data"
            ? e.len
            : e.stage === +filter)
      )
        return "";
      return (
        '<tr data-step="' +
        j +
        '" class="' +
        (j === index ? "sel" : "") +
        '"><td>' +
        String(j + 1).padStart(2, "0") +
        '</td><td class="' +
        tone(e) +
        '">' +
        (e.dir === 1 ? "客户 → 服务" : e.dir ? "服务 → 客户" : "本地计时") +
        '</td><td><span class="badge ' +
        tone(e) +
        '">' +
        (e.lost ? "× " : "") +
        e.flag +
        "</span></td><td>" +
        (e.seq ?? "—") +
        "</td><td>" +
        (e.ack ?? "—") +
        "</td><td>" +
        e.len +
        "</td></tr>"
      );
    })
    .join("");
  return (
    '<section><div class="head"><b>交互时序</b><select aria-label="报文筛选" id="filter">' +
    [
      ["all", "全部事件"],
      ["0", "握手"],
      ["data", "载荷"],
      ["loss", "丢失 / 恢复 / 计时"],
      ["2", "挥手"],
    ]
      .map(
        ([k, v]) =>
          '<option value="' +
          k +
          '" ' +
          (filter === k ? "selected" : "") +
          ">" +
          v +
          "</option>",
      )
      .join("") +
    '</select></div><div class="scroll" id="list"><table><thead><tr><th>步骤</th><th>方向</th><th>事件</th><th>SEQ</th><th>ACK</th><th>字节</th></tr></thead><tbody>' +
    tr +
    "</tbody></table></div></section>"
  );
}
function summary() {
  const e = currentEvent();
  return (
    '<article><div class="rowTitle"><b>事件解读</b><small>步骤 ' +
    (index + 1) +
    " · " +
    stages[e.stage] +
    '</small></div><h2 style="margin-top:14px" class="' +
    tone(e) +
    '">' +
    e.flag +
    (e.lost ? "　途中丢失" : e.len ? "　" + e.len + " B" : "") +
    "</h2><p>" +
    e.note +
    "</p>" +
    metrics([
      ["累计确认 / B", e.base * run.mss],
      ["未确认 / 段", e.next - e.base],
      ["数据重传", e.retries],
    ]) +
    '<div class="links">' +
    link("首部与校验", 4) +
    link("窗口状态", 1) +
    "</div></article>"
  );
}
function recovery() {
  const e = currentEvent();
  const loss = run.events.findIndex(x => x.lost && !x.len);
  if (loss >= 0) {
    return '<article><h3>控制报文恢复过程</h3><p>点选步骤，对照上方客户端和服务器的处理动作。</p><div class="links">' +
      controlSteps(loss).map(({ i, label }) => jumpBtn(label, i)).join("") +
      '</div><p>控制报文重发不计入数据段重传次数。</p></article>';
  }
  return (
    '<article><div class="rowTitle"><h3>恢复路径</h3><small>当前配置的完整轨迹</small></div><div class="links" style="margin:12px 0"><button data-demo="4">窗口 4 · 超时</button><button data-demo="6">窗口 6 · 快重传</button></div><p>两组均丢失第 2 段。窗口 4 仅有两个后续段，窗口 6 有四个。第 3 个重复 ACK 触发快速重传，模型在本批确认处理后发出补段。</p><div class="links">' +
    run.events
      .map((x, i) =>
        x.lost || (x.dup && x.flag === "DUP ACK") || x.retry || x.flag === "RTO"
          ? jumpBtn(
              i +
                1 +
                " · " +
                (x.lost ? "丢失" : x.flag) +
                (x.flag === "DUP ACK" ? " ×" + x.dup : ""),
              i,
            )
          : "",
      )
      .join("") +
    "</div>" +
    metrics([
      ["当前重复 ACK", e.dup],
      ["本次快速重传", run.fast],
      ["本次超时重传", run.retries - run.fast],
    ]) +
    "</article>"
  );
}
function detail() {
  $("view").innerHTML =
    page === 3
      ? congestion()
      : page === 5
        ? benchmark()
        : page === 1
          ? windowView()
          : '<div class="split">' +
            (page === 2 ? recovery() : log()) +
            (page === 4 ? inspector() : summary()) +
            "</div>";
  const list = $("list"),
    sel = list?.querySelector(".sel");
  if (sel)
    list.scrollTop =
      sel.offsetTop - list.querySelector("table").offsetTop - 115;
  if (page === 3) {
    const h = renoHistory();
    for (const b of document.querySelectorAll("[data-action]")) {
      const a = b.dataset.action;
      b.disabled =
        (a === "dup" && (h.at(-1).cwnd < 4 || h.length >= 27)) ||
        (["ok", "timeout"].includes(a) && h.length >= 28) ||
        (a === "undo" && !actions.length);
    }
  }
  if ($("filter"))
    $("filter").onchange = () => {
      pause();
      filter = $("filter").value;
      detail();
    };
}
function pause() {
  playing = false;
  clock?.pause();
  motion?.pause();
  flying?.pause();
  $("play").innerHTML = icon(9) + "播放";
}
function show(i, auto = false) {
  if (!run) return;
  clock?.cancel();
  motion?.cancel();
  flying?.cancel();
  index = i;
  flip = false;
  playing = auto;
  const e = currentEvent();
  $("stamp").textContent = "T + " + e.time + " ms";
  $("phase").innerHTML = stages
    .map(
      (s, n) =>
        '<button class="' +
        (e.stage === n ? "active" : "") +
        '" data-step="' +
        run.events.findIndex((x) => x.stage === n) +
        '">0' +
        (n + 1) +
        "　" +
        s +
        "</button>",
    )
    .join("");
  $("prev").disabled = !i;
  $("next").disabled = i === run.events.length - 1;
  $("count").textContent = i + 1 + " / " + run.events.length;
  $("seek").max = run.events.length - 1;
  $("seek").value = i;
  $("play").innerHTML = auto ? icon(10) + "暂停" : icon(9) + "播放";
  motion = topology(e);
  renderUpload(e);
  clock = $("count").animate([{ opacity: 1 }, { opacity: 1 }], 2200);
  clock.onfinish = () => {
    if (playing) {
      if (index + 1 < run.events.length) show(index + 1, true);
      else pause();
    }
  };
  speed();
  detail();
}
function speed() {
  for (const a of [motion, clock, flying])
    if (a) a.playbackRate = parseFloat($("speed").value);
}
// 向后端请求一次仿真结果；快速连续切换参数时只采用最后一次请求的响应
async function rebuild(focusLoss = false) {
  pause();
  const upload = $("example").value !== "plain";
  $("mss").disabled = upload;
  if (upload) $("mss").value = "128 B";
  $("dropWrap").hidden = $("mode").value !== "fast";
  const token = ++requestSeq;
  setNotice("");
  setBusy(true);
  try {
    const res = await fetch("/api/simulate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        example: $("example").value,
        mode: $("mode").value,
        drop: val("drop"),
        mss: val("mss"),
        rtt: val("rtt"),
        rto: val("rto"),
        w: val("w"),
      }),
    });
    let data;
    try {
      data = await res.json();
    } catch {
      throw new Error("后端返回了无法解析的内容");
    }
    if (token !== requestSeq) return;
    if (!res.ok) throw new Error(data.error || "仿真请求失败");
    run = data;
    filter = "all";
    show(
      focusLoss === true ? Math.max(0, run.events.findIndex(x => x.lost)) :
      page === 1
        ? run.events.findIndex(x => x.len)
        : page === 2
          ? Math.max(
              0,
              run.events.findIndex((x) => x.lost),
            )
          : 0,
    );
  } catch (err) {
    if (token !== requestSeq) return;
    setNotice("无法获取仿真结果：" + err.message + "。请确认已启动后端服务。");
  } finally {
    if (token === requestSeq) setBusy(false);
  }
}
function navigate(n) {
  pause();
  page = n;
  filter = "all";
  $("title").textContent = titles[n];
  $("lede").textContent = ledes[n];
  $("nav").innerHTML = titles
    .map(
      (t, i) =>
        (i === 0
          ? "<small>仿真实验</small>"
          : i === 4
            ? "<small>分析工具</small>"
            : "") +
        '<button data-page="' +
        i +
        '" class="' +
        (n === i ? "active" : "") +
        '">' +
        icon(i) +
        t +
        "</button>",
    )
    .join("");
  $("settings").hidden = $("stage").hidden = n === 3 || n === 5;
  if (n === 2 && $("mode").value === "normal") {
    $("mode").value = "fast";
    rebuild();
  } else if (n === 1 && index < 3) {
    if (run) show(3);
  } else if (n === 3 || n === 5) detail();
  else if (run) show(index);
}
$("drop").innerHTML = Array.from(
  { length: 12 },
  (_, i) => "<option>" + (i + 1) + "</option>",
).join("");
$("drop").value = "2";
$("settings").onchange = (event) =>
  rebuild(event.target.id === "mode" && !!$("mode").selectedOptions[0].closest("optgroup"));
$("guide").onclick = () => {
  pause();
  $("help").showModal();
};
$("speed").onchange = speed;
$("seek").oninput = () => show(val("seek"));
["prev", "next", "reset"].forEach((id, i) => {
  $(id).innerHTML = icon(i + 6);
  $(id).onclick = () => show(i === 2 ? 0 : index + (i ? 1 : -1));
});
$("play").onclick = () => {
  if (!run || $("play").disabled) return;
  if (playing) return pause();
  if (index === run.events.length - 1 || clock.playState !== "paused")
    show(index === run.events.length - 1 ? 0 : index, true);
  else {
    playing = true;
    clock.play();
    if (motion.currentTime < 1650) {
      motion.play();
      flying?.play();
    }
    $("play").innerHTML = icon(10) + "暂停";
  }
};
document.addEventListener("click", (ev) => {
  const el = ev.target.closest("button,tr[data-step]");
  if (!el) return;
  const d = el.dataset;
  if (el.id === "custom") {
    pause();
    sandbox();
    return;
  }
  if (d.node != null) {
    pause();
    routeInfo(+d.node);
    return;
  }
  if (d.page != null) navigate(+d.page);
  if (d.step != null) show(+d.step);
  if (d.demo) {
    $("mode").value = "fast";
    $("drop").value = 2;
    $("w").value = d.demo;
    rebuild();
  }
  if (d.field != null) {
    pause();
    field = +d.field;
    detail();
  }
  if (d.tab != null) {
    pause();
    tab = +d.tab;
    detail();
  }
  if (el.id === "flip") {
    pause();
    flip = !flip;
    detail();
  }
  if (d.action) experiment(d.action);
});
document.onkeydown = (e) => {
  if (
    $("comparison").open ||
    $("editor").open ||
    $("route").open ||
    $("help").open ||
    $("stage").hidden ||
    e.target.closest("select,input,summary")
  )
    return;
  if (e.key === "ArrowRight") $("next").click();
  else if (e.key === "ArrowLeft") $("prev").click();
  else if (e.code === "Space" && !e.target.closest("button")) $("play").click();
  else return;
  e.preventDefault();
};
$("editorBody").oninput = compute;
(async () => {
  await Promise.all([
    rebuild(),
    refreshReno().catch(() => {}),
    refreshBench().catch(() => {}),
  ]);
  navigate(0);
})();
