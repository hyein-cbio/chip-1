#!/usr/bin/env node
import { inspect } from "node:util";
import { getMessages } from "./i18n/index.ts";
import { validSessionName } from "./mcp/sessionName.ts";
import { stripUnsafeText } from "./model/songSchema.ts";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args[0] === "mcp") {
    const usage = getMessages().cli.mcpBridgeUsage;
    if (args.length === 2 && ["--help", "-h"].includes(args[1])) {
      console.log(usage);
      return;
    }
    if (args.length !== 3 || args[1] !== "--session" || !validSessionName(args[2])) {
      console.error(usage);
      process.exitCode = 1;
      return;
    }
    const { serveMcp } = await import("./mcp/server.ts");
    await serveMcp(args[2]);
    return;
  }
  const { runEditorCli } = await import("./cli.ts");
  await runEditorCli(args);
}

main().catch((err) => {
  console.error(stripUnsafeText(inspect(err), true));
  process.exitCode = 1;
});
