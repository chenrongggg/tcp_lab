// 固定 ASCII 案例，每个字符正好占一个字节。第一段正好容纳 HTTP 请求头。
const rows = ["time,station,temp(C)"];
for (let i = 0; i < 63; i++) {
  const pad = n => String(n).padStart(2, "0");
  const time = "12:" + pad(Math.floor(i / 60)) + ":" + pad(i % 60);
  rows.push(time + ",lab-01," + (23.5 + 0.6 * Math.sin(i / 8)).toFixed(1));
}
const csv = rows.join("\r\n") + "\r\n";
const request = [
  "POST /upload/lab-temp.csv HTTP/1.1",
  "Host: 192.168.2.20:8080",
  "Content-Type: text/csv",
  "Content-Length: " + Buffer.byteLength(csv),
  "Connection: close",
  "",
  csv,
].join("\r\n");


const report = [
  "计算机网络实验报告",
  "实验题目：观察 TCP 如何可靠地传输一份作业",
  "课程名称：计算机网络，实验类型：协议仿真",
  "一、实验目的",
  "通过上传这份报告，观察发送端怎样拆分字节流，接收端怎样按序恢复原文。",
  "二、实验环境",
  "客户端 192.168.1.10:49152，服务器 192.168.2.20:8080。",
  "示例参数：段长 128 字节，窗口 6 段，往返时间 40 毫秒。",
  "三、实验步骤",
  "1. 客户端发送 SYN，服务器返回 SYN 和 ACK，客户端再确认，建立连接。",
  "2. 将报告编码为 UTF-8，在正文前加入 HTTP 请求头。",
  "3. 让第二段在途中丢失，观察接收端的缓存与确认号。",
  "4. 等待发送端补发缺失的字节，比较两端的报告内容。",
  "四、预期现象",
  "第一段送达后，接收端期待序号 229。第二段丢失时，后面的数据会暂存在接收缓存中。",
  "缺口补齐后，接收端可以一次确认多段连续数据。",
  "五、分段记录",
  "段号       起始序号       结束序号",
  ...Array.from({ length: 12 }, (_, i) =>
    [i + 1, 101 + i * 128, 228 + i * 128].map(x => String(x).padStart(9)).join(" ")),
].join("\r\n") + "\r\n";
const submission = [
  "POST /assignment/report.txt HTTP/1.1",
  "Host: 192.168.2.20:8080",
  "Content-Type: text/plain; charset=utf-8",
  "Content-Length: " + Buffer.byteLength(report),
  "",
  report,
].join("\r\n");

module.exports = { request, submission };
