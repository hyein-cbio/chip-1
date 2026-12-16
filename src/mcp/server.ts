import { createRequire } from "node:module";
import { McpServer, type ServerContext, type StandardSchemaWithJSON } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { callEditor, REQUEST_LIMIT, toolFailure } from "./local.ts";
import { tools, type ToolName } from "./tools.ts";

export async function serveMcp(session: string): Promise<void> {
  const { version } = createRequire(import.meta.url)("../../package.json") as { version: string };
  const server = new McpServer(
    { name: "chip-1", version },
    {
      instructions:
        "Read get_song_context before editing. Bars refer to playback ORDER, not pattern slots. When the score selection has multiple " +
        "candidate bars, ask which bar to edit; never guess a missing selection. Batch edits and append/repeat operations in " +
        "preview_edit, using note references from the current revision. Use get_preview_details and call play_preview with version " +
        "proposed for the same previewId before requesting commit_edit. analyze_harmony is read-only; propose_accompaniment analyzes the " +
        "song itself if no chord plan is supplied. The editor asks for human approval and never saves automatically.",
    },
  );
  for (const name of Object.keys(tools) as ToolName[]) {
    const tool = tools[name];
    server.registerTool<StandardSchemaWithJSON, StandardSchemaWithJSON>(name, {
      description: tool.description, inputSchema: tool.schema,
      annotations: { readOnlyHint: tool.readOnly, destructiveHint: name === "commit_edit" || name === "undo_edit", openWorldHint: false },
    }, async (input: unknown, ctx: ServerContext) => {
      const reply = await callEditor(session, name, input, ctx.mcpReq.signal).catch(toolFailure);
      const data = reply.ok ? reply.data : { code: reply.code, message: reply.message };
      return { isError: !reply.ok, structuredContent: data, content: [{ type: "text" as const, text: JSON.stringify(data) }] };
    });
  }
  await server.connect(new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: REQUEST_LIMIT + 64 * 1024 }));
}
