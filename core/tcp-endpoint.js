// TCP 端点：客户端与服务端共用同一个类，各自维护连接状态、发送缓存、接收缓存与重传计时器。
class TcpEndpoint {
  constructor({ role, iss, mss, rto, w, n }) {
    this.role = role; // "client" | "server"
    this.iss = iss; // 本端初始序号
    this.mss = mss;
    this.rto = rto;
    this.w = w; // 发送窗口，单位：MSS
    this.n = n; // 本次传输的数据段总数
    this.win = w * mss; // 通告窗口，单位：字节

    this.state = role === "client" ? "CLOSED" : "LISTEN";

    // 发送侧（以段为单位）：[0, sndUna) 已确认，[sndUna, sndNxt) 已发送未确认
    this.sndUna = 0;
    this.sndNxt = 0;
    this.batchLimit = 0; // 当前批次的上限；整批确认后才开始下一批
    this.batchBase = 0; // 当前批次开始时的 sndUna

    // 接收侧
    this.rcvNxt = 0; // 下一期望段号
    this.received = new Set(); // 已收到的段号（含乱序缓存）
    this.pendingAck = false; // 顺序数据已收下、等待合并发出累计确认

    this.dupCount = 0; // 连续重复确认次数
    this.timer = null; // 重传计时器 { at, kind }
    this.fastRetransmittedFor = null; // 已对哪个段发起过快速重传
  }

  // 第 k 段（从 0 起）的首字节序号
  seqOf(k) {
    return this.iss + 1 + k * this.mss;
  }

  // 发送窗口允许时开启新的一批：上限 = min(sndUna + w, n)
  canOpenBatch() {
    return (
      this.sndUna === this.batchLimit &&
      this.sndNxt === this.batchLimit &&
      this.sndUna < this.n
    );
  }

  openBatch() {
    this.batchBase = this.sndUna;
    this.batchLimit = Math.min(this.sndUna + this.w, this.n);
  }

  // 收到数据段：等于期望序号则连续收下并前移，大于期望序号则进入乱序缓存
  receiveData(k) {
    const disorder = k > this.rcvNxt;
    this.received.add(k);
    while (this.received.has(this.rcvNxt)) this.rcvNxt++;
    return { disorder };
  }

  // 收到（或处理）一个确认：确认点前移时清零重复计数，原地不动时重复确认加一
  receiveAck(to) {
    if (to === this.sndUna) {
      this.dupCount++;
      return { dup: true };
    }
    this.sndUna = to;
    this.dupCount = 0;
    this.fastRetransmittedFor = null;
    return { dup: false };
  }

  // 是否还有已发送未确认的数据
  hasOutstanding() {
    return this.sndNxt > this.sndUna;
  }
}

if (typeof module !== "undefined") module.exports = { TcpEndpoint };
