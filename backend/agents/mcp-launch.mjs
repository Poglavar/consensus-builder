#!/usr/bin/env node
// Become the hosted HTTP process with a public-only environment even when PM2 inherited API secrets.
// The process is replaced, not wrapped: PM2 then watches, limits and signals the server itself.
import { fileURLToPath, pathToFileURL } from 'node:url';

export function hostedEnvironment(env) {
    const allowed = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'NODE_ENV', 'MCP_PORT', 'MCP_INTERNAL_PORT', 'MCP_PUBLIC_ORIGIN', 'MCP_PREVIEW_ORIGIN', 'MCP_DRAFT_DIRECTORY', 'UGT_API_BASE', 'UGT_APP_ORIGIN', 'CHAT_DEBUG_COSTS', 'MAPTILER_PUBLIC_KEY'];
    return Object.fromEntries(allowed.filter(name => env[name] !== undefined).map(name => [name, env[name]]));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    process.execve(process.execPath, [process.execPath, ...process.execArgv, fileURLToPath(new URL('./mcp-http.mjs', import.meta.url))], hostedEnvironment(process.env));
}
