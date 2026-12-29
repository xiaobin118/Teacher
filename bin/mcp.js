#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createServer } from '../src/mcp.js'
import { localTeacher } from '../src/local.js'

try {
  const server = createServer(localTeacher())
  // Stdio transport listens for data and errors. EOF alone does not close
  // auxiliary listeners, so explicitly release the local workspace on EOF.
  process.stdin.once('end', () => server.close().catch(() => { process.exitCode = 1 }))
  await server.connect(new StdioServerTransport())
} catch {
  console.error('Teacher failed to start. Check the data directory and dependencies.')
  process.exitCode = 1
}
