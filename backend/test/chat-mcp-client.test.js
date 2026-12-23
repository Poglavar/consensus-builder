import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMcpHttpService } from '../agents/mcp-http.mjs';
import { createUrbanGameTheoryMcpServer } from '../agents/mcp-server.mjs';
import { createMcpToolCaller } from '../chat/mcp-client.js';

let service, caller, storeDirectory;
afterEach(async () => { await caller?.close(); caller = null; await service?.close(); service = null; if (storeDirectory) rmSync(storeDirectory, { recursive: true, force: true }); storeDirectory = null; });

describe('chat MCP client', () => {
    it('round-trips a hosted tool through the internal HTTP listener', async () => {
        storeDirectory = mkdtempSync(join(tmpdir(), 'chat-mcp-'));
        service = createMcpHttpService({ env: {}, storeDirectory, factory: options => createUrbanGameTheoryMcpServer({ ...options, mode: 'hosted', env: {}, tools: { explain: async () => ({ entries: ['ok'] }) } }) });
        await new Promise(resolve => service.http.listen(0, '::', resolve));
        caller = createMcpToolCaller({ url: `http://[::1]:${service.http.address().port}/mcp` });
        const catalog = await caller.listTools();
        expect(catalog.tools.map(t => t.name)).toContain('ugt_explain');
        const result = await caller.callTool('ugt_explain', { term: 'test' });
        expect(result.structuredContent.entries).toEqual(['ok']);
    });
    // The SDK's own client, not a stand-in: a stand-in once accepted options the SDK ignores.
    it.each([
        ['a deadline', { timeoutMs: 60 }, null, 'tool-timeout'],
        ['a cancelled turn', {}, 60, 'aborted']
    ])('stops waiting for a tool on %s', async (_label, options, abortAfterMs, code) => {
        storeDirectory = mkdtempSync(join(tmpdir(), 'chat-mcp-'));
        let release; const pending = new Promise(resolve => { release = resolve; });
        service = createMcpHttpService({ env: {}, storeDirectory, factory: settings => createUrbanGameTheoryMcpServer({ ...settings, mode: 'hosted', env: {}, tools: { explain: () => pending } }) });
        await new Promise(resolve => service.http.listen(0, '127.0.0.1', resolve));
        caller = createMcpToolCaller({ url: `http://127.0.0.1:${service.http.address().port}/mcp`, ...options });
        await caller.listTools();
        const controller = new AbortController();
        if (abortAfterMs) setTimeout(() => controller.abort(), abortAfterMs);
        const outcome = await Promise.race([caller.callTool('ugt_explain', { term: 'x' }, { signal: controller.signal }).catch(error => error.code),
            new Promise(resolve => setTimeout(() => resolve('still waiting'), 3000))]);
        release({ entries: [] });
        expect(outcome).toBe(code);
    });
});
