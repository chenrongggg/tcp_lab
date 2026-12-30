// 网络信道：按单向延迟（RTT/2）投递报文段，并按场景规则对首次发送注入丢包。
// 重传的报文段必达。
class TcpChannel {
  constructor({ mode = "fast", drop = 2, rate = 0, seed = 42, rtt = 40 } = {}) {
    this.mode = mode;
    this.drop = drop;
    this.rate = rate;
    this.seed = seed;
    this.delay = rtt / 2;
  }

  // 线性同余伪随机数：与既有模型相同的参数，保证相同种子得到相同结果。
  rng() {
    this.seed = (Math.imul(1664525, this.seed) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  // meta: { kind, k, retry, batchBase, batchLimit }
  isLost(seg, meta) {
    if (meta.retry) return false;
    switch (this.mode) {
      case "fast":
        return meta.kind === "data" && meta.k === this.drop - 1;
      case "timeout":
        return (
          meta.kind === "data" &&
          meta.k === meta.batchLimit - 1 &&
          meta.batchBase === 0
        );
      case "syn":
      case "synack":
      case "handshake-ack":
      case "fin-ack":
      case "fin-server":
        return meta.kind === this.mode;
      case "fin-client":
        return meta.kind === "fin";
      case "fin":
        return meta.kind === "final-ack";
      case "bench":
        return meta.kind === "data" && this.rng() < this.rate;
      case "normal":
      default:
        return false;
    }
  }
}

if (typeof module !== "undefined") module.exports = { TcpChannel };
