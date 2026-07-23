import { spawn, type ChildProcess } from "node:child_process";
import { isAbsolute } from "node:path";

const npmCli = process.env.npm_execpath;
if (!npmCli || !isAbsolute(npmCli)) {
  throw new Error("market:dev must be launched through npm with an absolute npm_execpath");
}
const children: ChildProcess[] = [];
let stopping = false;

function start(workspace: string): ChildProcess {
  const child = spawn(process.execPath, [npmCli, "run", "dev", "-w", workspace], {
    env: process.env,
    stdio: "inherit",
    windowsHide: true,
  });
  children.push(child);
  child.once("exit", (code, signal) => {
    if (stopping) return;
    stopping = true;
    for (const sibling of children) {
      if (sibling !== child && sibling.exitCode === null) sibling.kill("SIGTERM");
    }
    process.exitCode = signal ? 1 : (code ?? 1);
  });
  return child;
}

function stop(): void {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode === null) child.kill("SIGTERM");
  }
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);

start("@open-chatgpt-skin/market-api");
start("@open-chatgpt-skin/market-web");
