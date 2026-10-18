import "server-only";
import { getVirtualWindowsStatus } from "../server/virtual-windows";

/** Explicit requests for Work's own computer need a live guest, not just a model endpoint. */
export async function virtualWindowsBlocker(text: string): Promise<{ text: string; missing: string[] } | undefined> {
  const computer = /(?:你的|你自己的|独立|虚拟)\s*(?:Windows\s*)?电脑|Windows\s*电脑|Windows\s*沙盒|沙盒/i.test(text);
  const operation = /帮我|请|打开|启动|启用|查看|查询|操作|执行|运行|进入|检查|读取|保存|写入|\b(?:open|start|use|run|check)\b/i.test(text);
  if (!computer || !operation || /如何|怎么|是什么|解释|\b(?:how|explain|what is)\b/i.test(text)) return;
  const status = await getVirtualWindowsStatus();
  if (status.state === "running" || status.state === "stopped") return;
  const missing = status.state === "restart-required" ? ["重启运行 Work 的远程 Windows 主机，再启动独立 Windows 电脑"]
    : status.state === "not-installed" ? ["启用主机的 Windows 沙盒功能"]
      : status.state === "starting" ? ["等待独立 Windows 电脑启动并回传画面"] : ["恢复独立 Windows 电脑连接"];
  return {
    text: `${status.message}${status.state === "restart-required" ? "\n\n需要重启的是运行 Work 的这台远程 Windows 主机；重启后，请从侧栏 Windows 入口启动独立电脑。刷新网页或重新发送任务不能代替主机重启。" : ""}\n\n当前任务尚未在虚拟电脑中执行。`,
    missing,
  };
}
