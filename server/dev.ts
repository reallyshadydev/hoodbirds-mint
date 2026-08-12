import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const kids: ChildProcess[] = [];

function run(cmd: string, args: string[]) {
  const child = spawn(cmd, args, {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
    env: { ...process.env, HOST: process.env.HOST || "127.0.0.1" },
  });
  kids.push(child);
}

run("tsx", ["watch", "server/index.ts"]);
run("vite", []);

const stop = () => {
  for (const k of kids) k.kill("SIGTERM");
};
process.on("SIGINT", () => {
  stop();
  process.exit(0);
});
process.on("SIGTERM", stop);
