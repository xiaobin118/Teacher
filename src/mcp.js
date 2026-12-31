import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { publicError } from './service.js'
import { tools, instructions } from './mcp/contracts.js'
import { createHandler } from './mcp/handlers.js'
import { createWorkspace } from './mcp/workspace.js'

function content(value) {
  return [{ type: 'text', text: JSON.stringify(value) }]
}

export function createServer(run, { launch } = {}) {
  const server = new McpServer({ name: 'teacher', version: '3.5.0' }, { instructions })
  const workspace = createWorkspace(run, () => server.server.getClientVersion()?.name ?? '', launch)
  const invoke = createHandler(run, workspace)
  for (const tool of tools) {
    server.registerTool('teacher_' + tool.name, tool.config, async (args, extra) => {
      try {
        const result = await invoke(tool, args, extra.signal)
        if (!tool.config.annotations.readOnlyHint && !['home', 'workspace', 'bridge_reply'].includes(tool.name)) {
          workspace.changed()
        }
        return { content: content(result) }
      } catch (error) {
        return { isError: true, content: content(publicError(error)) }
      }
    })
  }
  server.server.onclose = workspace.close
  return server
}
