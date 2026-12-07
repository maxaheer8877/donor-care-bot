// Mock OpenAI-compatible embeddings server (tests + e2e): bag-of-concepts vectors, so a paraphrase with no shared
// words ("any weekend food volunteering?") still lands near the kitchen page. `node test/fixtures/mock-embeddings.mjs 8791`.
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
export const CONCEPTS = [['kitchen', 'food', 'meal', 'meals', 'cook', 'lunch'], ['saturday', 'weekend'], ['volunteer', 'volunteers', 'volunteering', 'helpers'], ['gala', 'dinner', 'tickets', 'party'], ['winter', 'cold', 'blankets']];
export const vec = t => { const w = String(t).toLowerCase().match(/[a-z]+/g) || []; return [...CONCEPTS.map(c => (w.some(x => c.includes(x)) ? 1 : 0)), 0.5]; };
export function mockEmbeddings() {
  const state = { calls: 0, mode: 'ok' };
  const srv = createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => { state.calls++;
    if (state.mode === 'down') { res.writeHead(500); return res.end('{}'); }
    let input = []; try { input = [].concat(JSON.parse(b).input || []); } catch {}
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ data: input.map(t => ({ embedding: vec(t) })) })); }); });
  return new Promise(r => srv.listen(Number(process.env.MOCK_EMB_PORT) || 0, '127.0.0.1', () => r({ srv, state, url: `http://127.0.0.1:${srv.address().port}/v1/embeddings`,
    close: () => { srv.close(); srv.closeAllConnections?.(); } })));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) { process.env.MOCK_EMB_PORT = process.argv[2] || '8791'; const s = await mockEmbeddings(); console.log('mock embeddings on ' + s.url); }
