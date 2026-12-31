# TCP Lab · 课题三 传输层工作机制分析

TCP 协议交互式仿真系统。后端由客户端端点、服务端端点、网络信道和仿真器对象实现 TCP 的连接管理、编号确认、重传、报文段编码与校验和；前端为浏览器界面，按步骤展示协议过程。

## 运行

需要 Node.js 18 及以上、Chrome 或 Edge 等现代浏览器，无需安装依赖，无需联网。

```bash
node server/server.js
```

浏览器打开 <http://localhost:3000>（端口可用环境变量 `PORT` 修改）。

## 学习助手（大模型问答）

页面右上角“学习助手”打开侧边对话栏，回答计算机网络知识，并结合当前模块、场景和仿真步骤解释页面内容。后端 `/api/chat` 调用 OpenAI 兼容的 `/chat/completions` 流式接口并转发给前端。

1. 复制 `.env.example` 为 `.env`，填写 `LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL`（DeepSeek、通义、Kimi、Ollama 等兼容 OpenAI 格式的服务均可）。
2. 重启 `node server/server.js`，点击页面右上角“学习助手”。
3. `.env` 已写入 `.gitignore`，不会被提交；未配置时对话栏会提示，其他功能不受影响。密钥只保存在后端，前端与仓库中不出现。

## 演示一次提交实验报告

默认应用示例通过 HTTP/1.1 POST 提交 report.txt。第 1 段是 128 B 请求头，第 2 至 12 段是 1,408 B 的 UTF-8 正文。这里模拟单向请求，服务器返回 TCP 确认，不包含 HTTP 应用响应或实际文件上传。

1. 在连接全流程中单步查看三次握手，展开 TCP 原始字节。控制段载荷为 0 B。
2. 点击第 1 段读请求行，点第 2 段读报告标题，点“模拟本段丢失”。此时服务器只能按序读取请求头。
3. 单步观察乱序缓存及重复确认，或点“跳到补发”。窗口 6、丢第 2 段时，缺口补齐后应答从 ACK 229 跳到 ACK 869。
4. 继续到接收完毕，点“查看收发原文”。两端逐字节一致后可下载重组的文件。TCP 按字节切分，跨段汉字在单段预览中用省略号标记。
5. 跳到连接释放，在第四次挥手模拟 ACK 丢失，观察服务器重发 FIN 和客户端再次确认。

传输内容可切换为温度 CSV 或通用字节流。两个具体案例固定 12 × 128 B，通用字节流可自选段长。握手、挥手的全部七步以及指定数据段都可模拟丢失。

## 七种控制报文丢失

在“连接全流程”里，从“实验场景”选择任一步直接跳到丢失时刻，也可停在首次发送的控制报文上点“模拟本段丢失”。对照蓝色客户端和绿色服务器面板，用右方向键逐步播放或点恢复路径中的按钮。选“正常传输”可重新开始。

| 丢失位置 | API mode | 客户端 | 服务器 |
|---|---|---|---|
| 握手 1 SYN | syn | 超时重发 SYN | 仍在 LISTEN，收到补发后才应答 |
| 握手 2 SYN + ACK | synack | 本例客户端先超时，重发 SYN | 仍在 SYN-RECEIVED，重发 SYN + ACK |
| 握手 3 ACK | handshake-ack | 已建立，收到重复 SYN + ACK 后再次确认 | 等待超时，重发 SYN + ACK |
| 挥手 1 FIN | fin-client | FIN-WAIT-1 超时重发 FIN | 保持 ESTABLISHED，收到 FIN 后确认 |
| 挥手 2 ACK | fin-ack | 后续 FIN + ACK 确认了己方 FIN，直接进入 TIME-WAIT | 应用关闭时发 FIN + ACK，沿用同一确认号 |
| 挥手 3 FIN | fin-server | 在 FIN-WAIT-2 中等服务器 FIN | 在 LAST-ACK 超时重发 FIN |
| 挥手 4 ACK | fin | 收到重复 FIN 后再次确认，重新等待 2MSL | 超时重发 FIN，收到确认后关闭 |

教学模型每轮丢一次，重发必达。第三次握手场景中应用暂不发数据，展示服务器超时路径。实际连接若及时收到带有效 ACK 的数据，也可完成握手。第二次挥手场景中服务器及时关闭，用后续 FIN + ACK 覆盖丢失的确认。纯 ACK 没有独立重传定时器。状态处理参见 [RFC 9293 §3.10.7](https://www.rfc-editor.org/rfc/rfc9293.html#section-3.10.7)。

## 测试

```bash
node --test tests/core.cjs tests/api.cjs
```

- `tests/golden.json`：176 组输入的行为基准，核心结果必须与它逐字段一致。只有确认要改变协议行为时才运行 `node tests/regen-golden.cjs` 重新生成。
- `tests/cases.cjs`：行为基准的输入矩阵。
- `tests/core.cjs`：核心测试（标准轨迹回归、各场景、穷举、报文段、端点、信道、控制报文丢失）。
- `tests/api.cjs`：后端接口测试。

## 目录

| 路径 | 内容 |
|---|---|
| `core/` | 协议核心：`tcp-segment.js`（报文段与校验和，前后端共用）、`tcp-endpoint.js`（端点）、`tcp-channel.js`（信道）、`simulation.js`（仿真器）、`reno.js`（拥塞模型）、`benchmark.js`（性能对照）、`index.js`（导出） |
| `server/server.js` | 后端服务：静态资源与 `/api/simulate`、`/api/benchmark`、`/api/reno` 接口，只使用 Node.js 内置模块 |
| `web/` | 前端页面与脚本：`page.html`、`style.css`、`visual.js`、`inspect.js`、`experiments.js`、`upload.js`、`app.js`、`chat.js` |
| `.env.example` | 学习助手大模型接口配置样例，复制为 `.env` 后填写 |
| `tests/` | 自动化测试与标准轨迹 |
| `docs/` | 项目计划与工作进度 |

## 接口

| 接口 | 请求 | 返回 |
|---|---|---|
| `POST /api/simulate` | `{ example?, mode, drop, mss, w, rtt, rto, rate, seed }` | `{ events, n, w, mss, rtt, rto, duration, retries, fast, efficiency, goodput }` |
| `POST /api/benchmark` | `{ configs?: [[丢包率%, 窗口, RTT ms], ...] }` | `{ columns, rows }` |
| `POST /api/reno` | `{ actions: ["ok" \| "dup" \| "timeout", ...] }` | `[{ cwnd, ssthresh, state }, ...]` |
| `POST /api/chat` | `{ messages: [{ role: "user" \| "assistant", content }], context? }` | SSE 流：`data: {"delta": "..."}` 直到 `data: [DONE]` |

示例参数 `example` 取 `report` 或 `upload` 时额外返回 `request` 原文与各数据事件的 `payload` 字节数组。省略或传 `plain` 沿用通用模式。

参数超出模型范围时返回 400 和 `{ error }`。

## 模型边界

- 场景：`normal` 正常传输、`fast` 指定段丢失、`timeout` 超时重传、上表七种控制报文丢失、`bench` 按概率丢包的性能实验。
- 确认方式：顺序到达的数据不逐段确认，每批全部处理完后合并为一个累计确认；乱序到达的段立即回重复确认，确认号停在缺口处；已挂起的累计确认在本批结束时照常补发。
- 教学简化：固定初始序号 100 和 500；固定 RTO；按批发送，整批确认后再发下一批；仅首次发送可能丢失，重传必达；默认只模拟客户端向服务端发送数据；仿真时间经过压缩，不能当作真实网络测量值。
