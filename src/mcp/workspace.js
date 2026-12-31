import { createAgentBridge } from '../agent-bridge.js'
import { startWorkspace } from '../web.js'

// One workspace and question bridge per connection, even when the clients
// operate on the same data directory. Resolve client identity after handshake.
export function createWorkspace(run, clientName) {
  let workspace, bridge
  let revision = 0
  function open() {
    if (!workspace) {
      const client = clientName()
      // Client names are self-reported and may include paths. Never echo them verbatim.
      const host = /chatgpt/i.test(client) ? 'ChatGPT' : /codex/i.test(client) ? 'Codex' : 'MCP'
      bridge = createAgentBridge(host)
      workspace = startWorkspace(run, { bridge, hostRevision: () => revision }).catch(error => {
        bridge.close()
        bridge = workspace = undefined
        throw error
      })
    }
    return workspace
  }
  function currentBridge() {
    if (!bridge) throw new Error('unavailable')
    return bridge
  }
  function close() {
    bridge?.close()
    workspace?.then(w => w.close(), () => {})
  }
  return { open, currentBridge, close, changed() { revision++ } }
}
