// 仿真器：持有客户端端点、服务端端点、信道和事件队列，按时间推进协议过程，
// 每处理一个事件记录一条“事件快照”。快照格式与前端展示模块的约定一致。
const { TcpEndpoint } = require("./tcp-endpoint.js");
const { TcpChannel } = require("./tcp-channel.js");
const { TcpSegment, TCP_FLAGS } = require("./tcp-segment.js");

const { request, submission } = require("./upload.js");
const MSL = 60000;
const CLIENT_ISS = 100;
const SERVER_ISS = 500;

class Simulation {
  constructor(options = {}) {
    const {
      mode = "fast",
      mss = 128,
      w = 6,
      n = 12,
      rtt = 40,
      rto = 240,
      drop = 2,
      rate = 0,
      seed = 42,
    } = options;
    if (
      ![w, n, mss, rtt, rto, drop].every(Number.isInteger) ||
      w < 1 ||
      w > 32 ||
      mss < 1 ||
      mss > 1460 ||
      n < 1 ||
      n > 256 ||
      rtt < 1 ||
      rto <= rtt
    )
      throw new RangeError("参数超出教学模型范围");
    Object.assign(this, { mode, mss, w, n, rtt, rto, drop, rate, seed });
    this.client = new TcpEndpoint({
      role: "client",
      iss: CLIENT_ISS,
      mss,
      rto,
      w,
      n,
    });
    this.server = new TcpEndpoint({
      role: "server",
      iss: SERVER_ISS,
      mss,
      rto,
      w,
      n,
    });
    this.channel = new TcpChannel({ mode, drop, rate, seed, rtt });

    if (options.example === "upload" || options.example === "report") {
      if (mss !== 128 || n !== 12) throw new RangeError("上传示例固定为 12 段，每段 128 B");
      this.upload = Buffer.from(options.example === "report" ? submission : request);
      if (this.upload.length !== n * mss) throw new Error("请求长度与分段配置不符");
    }
    this.events = [];
    this.queue = [];
    this.order = 0;
    this.now = 0;
    this.stage = 0; // 0 建立连接，1 数据传输，2 连接释放
    // 快照里的 next / retries / fast 按“已记录到第几步”的口径统计
    this.obs = { next: 0, retries: 0, fast: 0 };
    this.dataStart = null;
    this.dataEnd = null;
  }

  // ---------- 事件队列 ----------

  push(ev) {
    ev.order = this.order++;
    this.queue.push(ev);
    return ev;
  }

  // 发送报文段：首次发送由信道决定是否丢失；到达时间为 now + RTT/2
  transmit(from, seg, meta) {
    if (this.upload && meta.kind === "data") {
      const start = meta.k * this.mss;
      seg.payload = this.upload.subarray(start, start + this.mss);
    }
    const lost = this.channel.isLost(seg, meta);
    const time = this.now + this.channel.delay;
    if (lost) this.push({ type: "lost", time, from, seg, meta });
    else
      this.push({
        type: "arrive",
        time,
        from,
        to: from === "client" ? "server" : "client",
        seg,
        meta,
      });
  }

  setTimer(endpoint, kind) {
    endpoint.timer = { at: this.now + this.rto, kind };
    this.push({
      type: "timer",
      time: endpoint.timer.at,
      who: endpoint.role,
      ref: endpoint.timer,
    });
  }

  // ---------- 快照 ----------

  record(time, dir, flag, seq, ack, bits, note, len = 0, extra = null) {
    const c = this.client,
      s = this.server;
    const e = {
      time,
      stage: this.stage,
      dir,
      flag,
      seq,
      ack,
      bits,
      note,
      len,
      left: c.state,
      right: s.state,
      base: c.sndUna,
      next: this.obs.next,
      rcv: s.rcvNxt,
      dup: c.dupCount,
      retries: this.obs.retries,
      fast: this.obs.fast,
      win: this.w * this.mss,
      buffer: [...s.received].filter((x) => x >= s.rcvNxt),
    };
    if (extra) Object.assign(e, extra);
    this.events.push(e);
  }

  makeSeg(seq, ack, flags) {
    return new TcpSegment({
      seq,
      ack,
      flags,
      window: this.w * this.mss,
    });
  }

  // ---------- 主循环 ----------

  run() {
    const c = this.client;
    // 客户端主动打开：发送首个 SYN 并启动计时器
    c.state = "SYN-SENT";
    this.transmit(
      "client",
      this.makeSeg(CLIENT_ISS, null, TCP_FLAGS.SYN),
      { kind: "syn" },
    );
    this.setTimer(c, "syn");

    while (this.queue.length) {
      this.queue.sort((a, b) => a.time - b.time || a.order - b.order);
      const time = this.queue[0].time;
      this.now = time;
      while (this.queue.length && this.queue[0].time === time) {
        this.handle(this.queue.shift());
      }
      this.trigger();
    }
    return this.result();
  }

  handle(ev) {
    if (ev.type === "app-close") return this.sendServerFin(false);
    if (ev.type === "lost") return this.handleLost(ev);
    if (ev.type === "timer") return this.handleTimer(ev);
    if (ev.type === "msl") return this.handleMsl();
    return this.handleArrive(ev);
  }

  label(k) {
    return "第 " + (k + 1) + " 段";
  }

  handleLost(ev) {
    const { seg, meta } = ev;
    const control = {
      synack: ["SYN + ACK", "客户端未收到应答，服务器仍在等待第三次握手。"],
      "handshake-ack": ["ACK", "客户端已建立连接，服务器还未收到确认。"],
      fin: ["FIN + ACK", "客户端已停止发送，服务器还不知道客户端要关闭。"],
      "fin-ack": ["ACK", "客户端未收到对 FIN 的确认。服务器仍然可以自行关闭。"],
      "fin-server": ["FIN + ACK", "客户端没有收到服务器的 FIN，无法发送最后的 ACK。"],
    }[meta.kind];
    if (control) {
      this.record(ev.time, ev.from === "client" ? 1 : -1, control[0],
        seg.seq, seg.ack, seg.flags, control[1], 0, { lost: true });
      return;
    }
    if (meta.kind === "syn") {
      this.record(
        ev.time,
        1,
        "SYN",
        seg.seq,
        null,
        seg.flags,
        "首个 SYN 在路上丢失，服务器仍在监听。",
        0,
        { lost: true },
      );
    } else if (meta.kind === "data") {
      this.obs.next = meta.k + 1;
      this.record(
        ev.time,
        1,
        "DATA",
        seg.seq,
        seg.ack,
        seg.flags,
        this.label(meta.k) + "在路由器处丢失，接收端未收到该段。",
        this.mss,
        {
          ...(this.upload && { payload: Array.from(seg.payload) }),
          k: meta.k,
          len: this.mss,
          lost: true,
          retry: false,
          disorder: false,
        },
      );
    } else if (meta.kind === "final-ack") {
      this.record(
        ev.time,
        1,
        "ACK",
        seg.seq,
        seg.ack,
        seg.flags,
        "最后的确认丢失。服务器未能关闭。",
        0,
        { lost: true },
      );
    }
  }

  handleArrive(ev) {
    const { seg, meta, to } = ev;
    if (to === "server") return this.serverReceives(seg, meta, ev.time);
    return this.clientReceives(seg, meta, ev.time);
  }

  serverReceives(seg, meta, time) {
    const c = this.client,
      s = this.server;
    if (meta.kind === "syn") {
      const duplicate = s.state === "SYN-RECEIVED";
      s.state = "SYN-RECEIVED";
      this.record(
        time,
        1,
        "SYN",
        seg.seq,
        null,
        seg.flags,
        "客户端以 100 为初始序号请求连接。服务器收到 SYN，准备应答。",
        0,
        { retry: !!meta.retry },
      );
      this.sendSynAck(duplicate);
    } else if (meta.kind === "handshake-ack") {
      s.state = "ESTABLISHED";
      s.timer = null;
      this.record(
        time,
        1,
        "ACK",
        seg.seq,
        seg.ack,
        seg.flags,
        meta.retry ? "客户端再次确认 SYN。服务器收到 ACK，握手完成。" :
          "确认号 501 表示已收到服务器的 SYN。纯 ACK 不占序号，两端现在都已建立连接。",
        0, meta.retry ? { retry: true } : null,
      );
    } else if (meta.kind === "data") {
      const k = meta.k;
      if (meta.retry) this.obs.retries++;
      else this.obs.next = k + 1;
      const { disorder } = s.receiveData(k);
      const flag = meta.retry ? meta.flag : "DATA";
      const name = this.label(k);
      let note;
      if (disorder)
        note =
          name +
          "乱序到达，先缓存。仍期待序号 " +
          c.seqOf(s.rcvNxt) +
          "。";
      else
        note =
          name +
          "送达，连续字节已收到 " +
          (c.seqOf(s.rcvNxt) - 1) +
          "，下一期望序号为 " +
          c.seqOf(s.rcvNxt) +
          "。";
      this.record(time, 1, flag, seg.seq, seg.ack, seg.flags, note, this.mss, {
        ...(this.upload && { payload: Array.from(seg.payload) }),
        k,
        len: this.mss,
        lost: false,
        retry: !!meta.retry,
        disorder,
      });
      if (disorder) {
        // 乱序到达：立即回一个确认（对发送端是重复确认），确认号停在缺口处
        this.transmit(
          "server",
          this.makeSeg(SERVER_ISS + 1, c.seqOf(s.rcvNxt), TCP_FLAGS.ACK),
          { kind: "data-ack" },
        );
      } else {
        // 顺序到达：先挂起，本批全部处理完后合并成一个累计确认
        s.pendingAck = true;
      }
    } else if (meta.kind === "fin") {
      s.state = "CLOSE-WAIT";
      this.record(
        time,
        1,
        "FIN + ACK",
        seg.seq,
        seg.ack,
        seg.flags,
        meta.retry ? "服务器收到补发的 FIN，进入 CLOSE-WAIT 并回复 ACK。" :
          "客户端结束发送。服务器仍可向客户端发送剩余数据。",
        0, meta.retry ? { retry: true } : null,
      );
      this.transmit(
        "server",
        this.makeSeg(SERVER_ISS + 1, seg.seq + 1, TCP_FLAGS.ACK),
        { kind: "fin-ack" },
      );
      // 服务端按自身应用进度关闭，不依赖对端是否收到了纯 ACK。
      const delay = Math.min(this.channel.delay, this.rto - this.rtt);
      this.push({ type: "app-close", time: time + delay });
    } else if (meta.kind === "final-ack") {
      s.state = "CLOSED";
      s.timer = null;
      this.record(
        time,
        1,
        "ACK",
        seg.seq,
        seg.ack,
        seg.flags,
        "服务器收到最后的 ACK，客户端继续等待，以便应答可能重发的 FIN。",
      );
      this.push({ type: "msl", time: time + 2 * MSL });
    }
  }

  seqIndex(ack) {
    return (ack - (CLIENT_ISS + 1)) / this.mss;
  }

  clientReceives(seg, meta, time) {
    const c = this.client,
      s = this.server;
    if (meta.kind === "synack") {
      const established = c.state === "ESTABLISHED";
      c.state = "ESTABLISHED";
      c.timer = null; // 握手完成，SYN 计时器停止
      this.record(
        time,
        -1,
        "SYN + ACK",
        seg.seq,
        seg.ack,
        seg.flags,
        meta.retry ? "客户端收到补发的 SYN + ACK，用 ACK 501 应答。" :
          "服务器确认 101，同时给出自己的初始序号 500。客户端已建立连接，服务器仍在等待确认。",
        0, meta.retry ? { retry: true } : null,
      );
      this.transmit(
        "client",
        this.makeSeg(CLIENT_ISS + 1, SERVER_ISS + 1, TCP_FLAGS.ACK),
        { kind: "handshake-ack", retry: established },
      );
    } else if (meta.kind === "data-ack") {
      const to = this.seqIndex(seg.ack);
      const { dup } = c.receiveAck(to);
      const note = dup
        ? "第 " +
          c.dupCount +
          " 个重复确认，缺口仍在 " +
          c.seqOf(to) +
          "。" +
          (c.dupCount === 3 ? "达到快速重传阈值。" : "")
        : "累计确认到 " +
          (c.seqOf(to) - 1) +
          "，发送窗口左沿移至 " +
          c.seqOf(to) +
          "。";
      this.record(
        time,
        -1,
        dup ? "DUP ACK" : "ACK",
        seg.seq,
        seg.ack,
        seg.flags,
        note,
      );
      // 没有已发送未确认的数据时停止计时器；部分确认不重启计时器
      if (!c.hasOutstanding()) c.timer = null;
      if (c.sndUna === this.n) this.dataEnd = time;
    } else if (meta.kind === "fin-ack") {
      c.timer = null;
      c.state = "FIN-WAIT-2";
      this.record(
        time,
        -1,
        "ACK",
        seg.seq,
        seg.ack,
        seg.flags,
        "FIN 消耗一个序号，服务器先确认客户端关闭。",
      );
    } else if (meta.kind === "fin-server") {
      const combined = c.state === "FIN-WAIT-1";
      c.timer = null;
      c.state = "TIME-WAIT";
      this.record(
        time,
        -1,
        "FIN + ACK",
        seg.seq,
        seg.ack,
        seg.flags,
        combined ? "FIN + ACK 同时确认了客户端的 FIN。客户端直接进入 TIME-WAIT 并回复 ACK。" :
          meta.retry ? "客户端收到重发的 FIN，进入 TIME-WAIT 并回复 ACK。" :
          "服务器也结束发送，等待客户端的最后确认。",
        0, meta.retry ? { retry: true } : null,
      );
      this.transmit(
        "client",
        this.makeSeg(c.seqOf(this.n) + 1, SERVER_ISS + 2, TCP_FLAGS.ACK),
        { kind: "final-ack" },
      );
    }
  }

  sendSynAck(retry) {
    this.transmit("server",
      this.makeSeg(SERVER_ISS, CLIENT_ISS + 1, TCP_FLAGS.SYN | TCP_FLAGS.ACK),
      { kind: "synack", retry });
    this.setTimer(this.server, "synack");
  }

  sendClientFin(retry) {
    this.transmit("client",
      this.makeSeg(this.client.seqOf(this.n), SERVER_ISS + 1, TCP_FLAGS.FIN | TCP_FLAGS.ACK),
      { kind: "fin", retry });
    this.setTimer(this.client, "fin");
  }

  sendServerFin(retry) {
    const s = this.server;
    s.state = "LAST-ACK";
    this.transmit("server",
      this.makeSeg(SERVER_ISS + 1, this.client.seqOf(this.n) + 1, TCP_FLAGS.FIN | TCP_FLAGS.ACK),
      { kind: "fin-server", retry });
    // 保留原末次 ACK 丢失场景的计时起点。
    s.timer = { at: this.now + this.channel.delay + this.rto, kind: "fin" };
    this.push({ type: "timer", time: s.timer.at, who: "server", ref: s.timer });
  }

  handleTimer(ev) {
    const c = this.client,
      s = this.server;
    if (ev.who === "client") {
      if (c.timer !== ev.ref) return;
      if (c.state === "FIN-WAIT-1") {
        // 同一时刻到达的累计确认优先于超时。
        if (this.queue.some(x => x.time === ev.time && x.type === "arrive" && x.meta.kind === "fin-server")) return;
        this.record(ev.time, 0, "RTO", null, null, 0, "客户端未收到对 FIN 的确认，超时后重发 FIN。");
        this.sendClientFin(true);
        return;
      }
      if (c.state === "SYN-SENT") {
        this.record(
          ev.time,
          0,
          "RTO",
          null,
          null,
          0,
          "连接计时器到期，客户端用相同初始序号重试。",
        );
        c.timer = null;
        this.transmit(
          "client",
          this.makeSeg(CLIENT_ISS, null, TCP_FLAGS.SYN),
          { kind: "syn", retry: true },
        );
      } else {
        this.record(
          ev.time,
          0,
          "RTO",
          null,
          null,
          0,
          "未收到足够的重复确认。等待重传计时器到期，补发序号 " +
            c.seqOf(c.sndUna) +
            "。",
        );
        this.retransmitData("超时重传");
        this.setTimer(c, "data");
      }
    } else if (ev.who === "server") {
      // LAST-ACK：服务端重发 FIN，客户端重新确认
      if (s.timer !== ev.ref) return;
      s.timer = null;
      if (ev.ref.kind === "synack") {
        // 两端 RTO 相同，第二次握手丢失时，重复 SYN 在本时刻到达，只响应一次。
        if (this.queue.some(x => x.time === ev.time && x.meta?.kind === "syn")) return;
        this.record(ev.time, 0, "RTO", null, null, 0, "服务器等不到第三次握手的 ACK，超时重发 SYN + ACK。");
        this.sendSynAck(true);
        return;
      }
      if (c.state === "FIN-WAIT-2") {
        this.record(ev.time, 0, "RTO", null, null, 0, "服务器等不到客户端的确认，超时后重发 FIN。");
        this.sendServerFin(true);
        return;
      }
      const end = c.seqOf(this.n);
      this.record(
        ev.time,
        -1,
        "FIN + ACK",
        SERVER_ISS + 1,
        end + 1,
        TCP_FLAGS.FIN | TCP_FLAGS.ACK,
        "服务器超时重发 FIN，客户端重新确认并重启等待。",
        0,
        { retry: true },
      );
      this.transmit(
        "client",
        this.makeSeg(end + 1, SERVER_ISS + 2, TCP_FLAGS.ACK),
        { kind: "final-ack", retry: true },
      );
    }
  }

  handleMsl() {
    this.client.state = "CLOSED";
    this.record(
      this.now,
      0,
      "2 MSL",
      null,
      null,
      0,
      "本例取 MSL 为 60 秒。等待压缩演示，双方均已关闭。",
    );
  }

  // 重发最早的未确认数据段（序号不变，标记为重传，信道不再丢弃）
  retransmitData(flag) {
    const c = this.client;
    const meta = {
      kind: "data",
      k: c.sndUna,
      retry: true,
      flag,
      batchBase: c.batchBase,
      batchLimit: c.batchLimit,
    };
    this.transmit(
      "client",
      this.makeSeg(c.seqOf(c.sndUna), SERVER_ISS + 1, TCP_FLAGS.ACK),
      meta,
    );
  }

  // 在发送窗口允许时发出下一批新段
  pumpClient() {
    const c = this.client;
    if (!c.canOpenBatch()) return;
    c.openBatch();
    for (let k = c.sndNxt; k < c.batchLimit; k++) {
      c.sndNxt = k + 1;
      this.transmit(
        "client",
        this.makeSeg(c.seqOf(k), SERVER_ISS + 1, TCP_FLAGS.ACK),
        {
          kind: "data",
          k,
          retry: false,
          batchBase: c.batchBase,
          batchLimit: c.batchLimit,
        },
      );
    }
    if (!c.timer) this.setTimer(c, "data");
  }

  // 同一时刻的事件全部处理完后，再执行端点触发的动作
  trigger() {
    const c = this.client,
      s = this.server;
    // 一批数据全部处理完后，把挂起的顺序数据合并为一个累计确认发出
    if (s.pendingAck) {
      s.pendingAck = false;
      this.transmit(
        "server",
        this.makeSeg(SERVER_ISS + 1, c.seqOf(s.rcvNxt), TCP_FLAGS.ACK),
        { kind: "data-ack" },
      );
    }
    if (this.stage === 0) {
      if (c.state === "ESTABLISHED" && s.state === "ESTABLISHED") {
        this.stage = 1;
        this.dataStart = this.now;
        this.pumpClient();
      }
      return;
    }
    if (this.stage === 1) {
      // 快速重传：同一时刻的确认处理完后，连续三个重复确认即立即重发
      if (
        c.dupCount >= 3 &&
        c.sndUna < this.n &&
        c.hasOutstanding() &&
        c.fastRetransmittedFor !== c.sndUna
      ) {
        c.fastRetransmittedFor = c.sndUna;
        this.obs.fast++;
        this.retransmitData("快速重传");
        // 快速重传后若仍有缺口未补齐，下一段超时从本次重发时刻起算
        this.setTimer(c, "data");
      }
      this.pumpClient();
      if (c.sndUna === this.n && c.sndNxt === this.n && c.state === "ESTABLISHED") {
        // 数据全部确认，客户端主动关闭
        this.stage = 2;
        c.state = "FIN-WAIT-1";
        this.sendClientFin(false);
      }
    }
  }

  result() {
    const { n, w, mss, rtt, rto } = this;
    const duration = this.dataEnd - this.dataStart;
    return {
      ...(this.upload && { request: this.upload.toString() }),
      events: this.events,
      n,
      w,
      mss,
      rtt,
      rto,
      duration,
      retries: this.obs.retries,
      fast: this.obs.fast,
      efficiency: (n / (n + this.obs.retries)) * 100,
      goodput: (n * mss * 8) / duration,
    };
  }
}

function simulate(options) {
  return new Simulation(options).run();
}

if (typeof module !== "undefined") {
  module.exports = { Simulation, simulate };
}
