#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createServer } from '../src/mcp.js'
import { localTeacher } from '../src/local.js'

try {
  await createServer(localTeacher()).connect(new StdioServerTransport())
} catch {
  console.error('Teacher failed to start. Check the data directory and dependencies.')
  process.exitCode = 1
}
