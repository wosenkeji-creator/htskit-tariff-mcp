import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  HtsKitClient,
  QuotaExceededError,
  formatQuotaExceededMessage,
  resolveConfig,
} from '../dist/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(__dirname, '..');
const CLI_PATH = path.join(PKG_ROOT, 'dist', 'index.js');

async function startMockServer(handler) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const rawBody = Buffer.concat(chunks).toString('utf8');
    let parsedBody = null;
    if (rawBody) {
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        parsedBody = rawBody;
      }
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const record = {
      method: req.method,
      pathname: url.pathname,
      searchParams: Object.fromEntries(url.searchParams.entries()),
      headers: req.headers,
      body: parsedBody,
    };
    requests.push(record);
    await handler(record, res);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    requests,
    close: () => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

test('resolveConfig normalizes baseUrl and optional apiKey', () => {
  const cfgDefault = resolveConfig({});
  assert.equal(cfgDefault.baseUrl, 'https://htskit.com');
  assert.equal(cfgDefault.apiKey, undefined);

  const cfgCustom = resolveConfig({
    HTSKIT_API_BASE_URL: 'http://localhost:3000///',
    HTSKIT_API_KEY: '  sk_test_123  ',
  });
  assert.equal(cfgCustom.baseUrl, 'http://localhost:3000');
  assert.equal(cfgCustom.apiKey, 'sk_test_123');
});

test('lookup_hts_code succeeds via POST /api/v1/tariff', async () => {
  const mock = await startMockServer((req, res) => {
    assert.equal(req.method, 'POST');
    assert.equal(req.pathname, '/api/v1/tariff');
    assert.deepEqual(req.body, { action: 'lookup', query: '850440', limit: 5 });

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        query: '850440',
        count: 1,
        results: [{ code_6: '850440', product_name: 'Static converters', mfn_rate_us: 'Free' }],
      })
    );
  });

  try {
    const client = new HtsKitClient({ baseUrl: mock.baseUrl });
    const data = await client.lookupHtsCode({ query: '850440', limit: 5 });
    assert.equal(data.count, 1);
    assert.equal(data.results[0].code_6, '850440');
    assert.equal(mock.requests.length, 1);
  } finally {
    await mock.close();
  }
});

test('lookup_hts_code falls back to GET /api/hts-lookup when /api/v1/tariff returns 404', async () => {
  const mock = await startMockServer((req, res) => {
    if (req.pathname === '/api/v1/tariff') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }

    if (req.pathname === '/api/hts-lookup') {
      assert.equal(req.method, 'GET');
      assert.equal(req.searchParams.q, 'lithium battery');
      assert.equal(req.searchParams.limit, '4');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          query: 'lithium battery',
          count: 1,
          results: [{ code_6: '850760', product_name: 'Lithium-ion accumulators', mfn_rate_us: '3.4%' }],
        })
      );
      return;
    }

    res.writeHead(500);
    res.end();
  });

  try {
    const client = new HtsKitClient({ baseUrl: mock.baseUrl });
    const data = await client.lookupHtsCode({ query: 'lithium battery', limit: 4 });
    assert.equal(data.count, 1);
    assert.equal(data.endpoint_fallback, '/api/hts-lookup');
    assert.equal(data.results[0].code_6, '850760');
    assert.equal(mock.requests.length, 2);
  } finally {
    await mock.close();
  }
});

test('calculate_us_landed_cost sends Authorization Bearer header and CN defaults', async () => {
  const mock = await startMockServer((req, res) => {
    assert.equal(req.method, 'POST');
    assert.equal(req.pathname, '/api/v1/tariff');
    assert.equal(req.headers.authorization, 'Bearer htskit_pro_secret_key');
    assert.deepEqual(req.body, {
      action: 'calculate',
      customs_value_usd: 10000,
      origin_country: 'CN',
      shipping_mode: 'ocean_formal',
      hts_code: '850440',
      quantity: 100,
      freight_insurance_usd: 500,
      supplemental_rate_pct: 20,
      usmca_eligible: true,
    });

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        totalLandedCostUsd: 15047.14,
        effectiveTariffRatePct: 45,
      })
    );
  });

  try {
    const client = new HtsKitClient({
      baseUrl: mock.baseUrl,
      apiKey: 'htskit_pro_secret_key',
    });
    const data = await client.calculateUsLandedCost({
      customs_value_usd: 10000,
      hts_code: '850440',
      quantity: 100,
      freight_insurance_usd: 500,
    });
    assert.equal(data.totalLandedCostUsd, 15047.14);
  } finally {
    await mock.close();
  }
});

test('compare_origin_tariffs throws QuotaExceededError on HTTP 402 with upgrade guidance', async () => {
  const mock = await startMockServer((req, res) => {
    assert.equal(req.method, 'POST');
    assert.equal(req.pathname, '/api/v1/tariff');
    assert.equal(req.body.action, 'compare');

    res.writeHead(402, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        error: 'Daily free quota of 5 requests exceeded.',
        upgrade_url: 'https://htskit.com/api-mcp',
        reset_at: '2026-12-17T00:00:00Z',
      })
    );
  });

  try {
    const client = new HtsKitClient({ baseUrl: mock.baseUrl });
    await assert.rejects(
      () => client.compareOriginTariffs({ customs_value_usd: 25000, hts_code: '847130' }),
      (err) => {
        assert(err instanceof QuotaExceededError);
        assert.equal(err.status, 402);
        assert.equal(err.upgradeUrl, 'https://htskit.com/api-mcp');
        const msg = formatQuotaExceededMessage(err);
        assert.match(msg, /https:\/\/htskit\.com\/api-mcp/);
        assert.match(msg, /HTSKIT_API_KEY/);
        return true;
      }
    );
  } finally {
    await mock.close();
  }
});

test('CLI ./dist/index.js responds to MCP initialize, tools/list, and graceful 402 tools/call over stdio', async () => {
  const mock = await startMockServer((req, res) => {
    if (req.body?.action === 'compare') {
      res.writeHead(402, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'Free tier limit reached' }));
      return;
    }
    if (req.body?.action === 'calculate') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          authHeaderPresent: req.headers.authorization === 'Bearer cli_test_key',
          totalLandedCostUsd: 1450,
        })
      );
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [CLI_PATH],
    env: {
      ...process.env,
      HTSKIT_API_BASE_URL: mock.baseUrl,
      HTSKIT_API_KEY: 'cli_test_key',
    },
  });

  const mcpClient = new Client({ name: 'test-harness', version: '1.0.0' }, { capabilities: {} });

  try {
    await mcpClient.connect(transport);

    const serverVersion = mcpClient.getServerVersion();
    assert.equal(serverVersion?.name, 'htskit-tariff-mcp');
    assert.equal(serverVersion?.version, '1.0.0');

    const { tools } = await mcpClient.listTools();
    const toolNames = tools.map((t) => t.name).sort();
    assert.deepEqual(toolNames, [
      'calculate_us_landed_cost',
      'compare_origin_tariffs',
      'lookup_hts_code',
    ]);

    const calcRes = await mcpClient.callTool({
      name: 'calculate_us_landed_cost',
      arguments: {
        customs_value_usd: 1000,
        origin_country: 'CN',
        shipping_mode: 'express_parcel',
      },
    });
    assert.notEqual(calcRes.isError, true);
    const calcPayload = JSON.parse(calcRes.content[0].text);
    assert.equal(calcPayload.authHeaderPresent, true);
    assert.equal(calcPayload.totalLandedCostUsd, 1450);

    const compareRes = await mcpClient.callTool({
      name: 'compare_origin_tariffs',
      arguments: {
        customs_value_usd: 5000,
      },
    });
    assert.equal(compareRes.isError, true);
    const compareText = compareRes.content[0].text;
    assert.match(compareText, /402/);
    assert.match(compareText, /https:\/\/htskit\.com\/api-mcp/);
    assert.match(compareText, /HTSKIT_API_KEY/);
  } finally {
    await mcpClient.close().catch(() => undefined);
    await mock.close();
  }
});
