import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { publicError } from './service.js'
import { tools, instructions } from './mcp/contracts.js'
import { createHandler } from './mcp/handlers.js'
import { createWorkspace } from './mcp/workspace.js'

function content(value) {
  return [{ type: 'text', text: JSON.stringify(value) }]
}

export function createServer(run) {
  const server = new McpServer({ name: 'teacher', version: '3.5.0' }, { instructions })
  const workspace = createWorkspace(run, () => server.server.getClientVersion()?.name ?? '')
  const invoke = createHandler(run, workspace)
  for (const tool of tools) {
    server.registerTool('teacher_' + tool.name, tool.config, async (args, extra) => {
      try {
        return { content: content(await invoke(tool, args, extra.signal)) }
      } catch (error) {
        return { isError: true, content: content(publicError(error)) }
      }
    })
  }
  server.server.onclose = workspace.close
  return server
}
