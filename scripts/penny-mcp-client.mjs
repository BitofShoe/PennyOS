// The parts of the official MCP client Penny needs, packed into lib/penny-mcp-client.bundle.cjs
// by scripts/build-penny-mcp-server.js, because the installed app has no node_modules.
export { Client, SSEClientTransport, StreamableHTTPClientTransport, UnauthorizedError } from '@modelcontextprotocol/client';
export { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
