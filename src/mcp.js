import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { publicError } from './service.js'
import { tools, instructions } from './mcp/contracts.js'
import { createHandler } from './mcp/handlers.js'
import { createWorkspace } from './mcp/workspace.js'

function content(value) {
  return [{ type: 'text', text: JSON.stringify(value) }]
}

export function createServer(run, { launch, readMaterial } = {}) {
  const server = new McpServer({ name: 'teacher', version: '3.5.0' }, { instructions })
  const workspace = createWorkspace(run, () => server.server.getClientVersion()?.name ?? '', launch)
  const invoke = createHandler(run, workspace, readMaterial)
  for (const tool of tools) {
    server.registerTool('teacher_' + tool.name, tool.config, async (args, extra) => {
      try {
        const token = extra._meta?.progressToken
        const result = await invoke(tool, args, extra.signal, state => {
          if (token === undefined || state.phase !== 'installing') return
          extra.sendNotification({ method: 'notifications/progress', params: {
            progressToken: token, progress: state.processed, total: state.total,
            message: 'CS336 · 已安装 ' + state.installed + '/' + state.total,
          } }).catch(() => {})
        })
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
