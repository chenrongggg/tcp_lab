// 学习助手：侧边对话栏，后端 /api/chat 转发到大模型并流式返回
(function () {
  const panel = $("chatPanel"),
    toggle = $("chatToggle"),
    closeBtn = $("chatClose"),
    log = $("chatLog"),
    quick = $("chatQuick"),
    form = $("chatForm"),
    input = $("chatInput"),
    sendBtn = $("chatSend");

  const QUICK = [
    "当前这一步发生了什么？",
    "为什么握手需要第三次？",
    "累计确认和逐段确认有什么区别？",
    "滑动窗口大小如何影响吞吐量？",
    "快速重传和超时重传怎么选？",
  ];
  // 只保留最近若干轮，避免请求过长
  const MAX_SENT = 12;
  const history = [];
  let busy = false,
    controller = null;

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }

  // 先把内容全部转义，再还原少量安全的 Markdown 结构
  function renderMarkdown(text) {
    return text
      .split(/```/)
      .map((part, i) => {
        if (i % 2 === 1) {
          const body = part.replace(/^[\w+-]*\r?\n/, "");
          return '<pre class="chatCode"><code>' + escapeHtml(body) + "</code></pre>";
        }
        const html = escapeHtml(part)
          .replace(/`([^`\n]+)`/g, "<code>$1</code>")
          .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
        return html
          .split(/\n{2,}/)
          .map((para) => {
            const lines = para.split("\n");
            if (lines.every((l) => /^\s*[-*]\s+/.test(l) || !l.trim())) {
              const items = lines
                .filter((l) => l.trim())
                .map((l) => "<li>" + l.replace(/^\s*[-*]\s+/, "") + "</li>")
                .join("");
              return "<ul>" + items + "</ul>";
            }
            return lines.join("<br>");
          })
          .join("");
      })
      .join("");
  }

  function nearBottom() {
    return log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  }
  function scrollBottom() {
    log.scrollTop = log.scrollHeight;
  }

  function emptyState() {
    if (history.length) return;
    log.innerHTML =
      '<div class="chatEmpty"><b>有什么想问的？</b>我可以解释页面上当前这一步，也可以回答三次握手、滑动窗口、拥塞控制等计算机网络知识。回答会参考你正在看的仿真步骤。</div>';
  }

  function addBubble(role, text) {
    const empty = log.querySelector(".chatEmpty");
    if (empty) empty.remove();
    const div = document.createElement("div");
    div.className = "chatMsg " + role;
    if (role === "assistant" && !text)
      div.innerHTML = '<span class="chatTyping"><i></i><i></i><i></i></span>';
    else div.innerHTML = role === "user" ? escapeHtml(text).replace(/\n/g, "<br>") : renderMarkdown(text);
    log.appendChild(div);
    scrollBottom();
    return div;
  }

  // 收集当前页面上下文，随消息发给后端
  function pageContext() {
    try {
      const e = typeof run !== "undefined" && run && typeof currentEvent === "function" ? currentEvent() : null;
      const scenario = $("mode") ? $("mode").value : "";
      const example = $("example") ? $("example").value : "";
      return {
        模块: typeof titles !== "undefined" && titles[page] ? titles[page] : "",
        实验场景: scenario,
        传输内容: example,
        参数: run ? { 段数: run.n, 每段字节: run.mss, 窗口: run.w, RTT: run.rtt, RTO: run.rto } : null,
        当前步骤: e
          ? {
              第几步: typeof index !== "undefined" ? index + 1 : 0,
              总步数: run.events.length,
              阶段: typeof stages !== "undefined" && stages[e.stage] ? stages[e.stage] : e.stage,
              方向: e.dir === 1 ? "客户端→服务器" : e.dir === -1 ? "服务器→客户端" : "本地动作",
              事件: e.flag,
              序号: e.seq,
              确认号: e.ack,
              丢失: !!e.lost,
              重传: !!e.retry,
              两端状态: [e.left, e.right],
              说明: e.note,
            }
          : null,
      };
    } catch {
      return null;
    }
  }

  function setBusy(on) {
    busy = on;
    sendBtn.textContent = on ? "停止" : "发送";
    sendBtn.type = on ? "button" : "submit";
    toggle.disabled = false;
  }

  function open() {
    panel.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
    emptyState();
    scrollBottom();
    input.focus();
  }
  function close() {
    panel.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
  }

  async function send(text) {
    if (busy || !text.trim()) return;
    const question = text.trim().slice(0, 2000);
    input.value = "";
    input.style.height = "";
    history.push({ role: "user", content: question });
    addBubble("user", question);
    const bubble = addBubble("assistant", "");
    setBusy(true);
    controller = new AbortController();
    let answer = "";
    let ok = false;
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history.slice(-MAX_SENT), context: pageContext() }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        let msg = "大模型暂不可用（HTTP " + res.status + "）";
        try {
          const data = await res.json();
          if (data.error) msg = data.error;
        } catch {}
        throw new Error(msg);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let raf = 0;
      const paint = () => {
        raf = 0;
        bubble.innerHTML = renderMarkdown(answer) || '<span class="chatTyping"><i></i><i></i><i></i></span>';
        scrollBottom();
      };
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (!data || data === "[DONE]") continue;
          let evt;
          try {
            evt = JSON.parse(data);
          } catch {
            continue;
          }
          if (evt.error) throw new Error(evt.error);
          if (evt.delta) {
            answer += evt.delta;
            if (!raf) raf = requestAnimationFrame(paint);
          }
        }
      }
      if (raf) cancelAnimationFrame(raf);
      bubble.innerHTML = renderMarkdown(answer || "（没有收到回答内容）");
      if (answer) {
        history.push({ role: "assistant", content: answer });
        ok = true;
      }
    } catch (err) {
      bubble.className = "chatMsg error";
      if (err && err.name === "AbortError") {
        bubble.textContent = "已停止生成。";
        if (answer) {
          bubble.className = "chatMsg assistant";
          bubble.innerHTML = renderMarkdown(answer) + '<div style="font-size:12px;color:var(--muted)">（已停止）</div>';
          history.push({ role: "assistant", content: answer });
          ok = true;
        }
      } else {
        bubble.textContent = "出错了：" + (err && err.message ? err.message : "请求失败，请稍后重试。");
      }
    } finally {
      if (!ok && !answer) history.pop(); // 没拿到回答时撤回这条提问
      setBusy(false);
      controller = null;
      scrollBottom();
    }
  }

  function renderQuick() {
    quick.innerHTML = "";
    for (const q of QUICK) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = q;
      b.addEventListener("click", () => {
        if (busy) return;
        send(q);
      });
      quick.appendChild(b);
    }
  }

  renderQuick();
  emptyState();
  toggle.addEventListener("click", () => (panel.hidden ? open() : close()));
  closeBtn.addEventListener("click", close);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    send(input.value);
  });
  // 发送中按钮变成“停止”，点击中断本次生成
  sendBtn.addEventListener("click", () => {
    if (controller) controller.abort();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send(input.value);
    }
    if (e.key === "Escape") close();
  });
  input.addEventListener("input", () => {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 140) + "px";
  });
})();
