# htskit-tariff-mcp

Official Model Context Protocol (MCP) server for the **HTSKit 2026 US Tariff & Landed Cost API** (`https://htskit.com/api/v1/tariff`).

Give AI coding & sourcing agents (Claude Desktop, Cursor, Windsurf, Cline, Antigravity) real-time access to 2026 US Harmonized Tariff Schedule (HTS) lookups, Section 301 & China supplemental duty stacking, USMCA eligibility, repealed `$800` de minimis express parcel rules, CBP MPF/HMF fees, and multi-origin landed cost comparisons.

---

## Features & Tools

| Tool | Description |
| --- | --- |
| `lookup_hts_code` | Search 2026 US HTS/HS codes and MFN duty rates by product keyword or 6/10-digit code (with automatic fallback to `/api/hts-lookup`). |
| `calculate_us_landed_cost` | Compute 2026 US landed cost: MFN duty, Section 301, China 2026 supplemental tariff, USMCA 0% exemption, CBP MPF/HMF/brokerage fees, and per-unit landed cost. |
| `compare_origin_tariffs` | Compare total duty, CBP fees, total landed cost, and savings vs. China across `CN`, `VN`, `MX`, `IN`, `DE`, and `TW`. |

---

## Quick Start

No installation is required—run directly via `npx` (npm or GitHub):

```bash
# From npm
npx -y htskit-tariff-mcp

# Or directly from GitHub
npx -y github:wosenkeji-creator/htskit-tariff-mcp
```

### Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `HTSKIT_API_KEY` | Optional | — | Pro API key from [htskit.com/api-mcp](https://htskit.com/api-mcp) (claim or rotate anytime at [htskit.com/api-mcp/claim](https://htskit.com/api-mcp/claim)). Omit to use the free daily tier. |
| `HTSKIT_API_BASE_URL` | Optional | `https://htskit.com` | Override API base URL (useful for staging or self-hosted testing). |

---

## Client Configuration

### Claude Desktop

Add to your `claude_desktop_config.json` (`~/Library/Application Support/Claude/claude_desktop_config.json` on macOS or `%APPDATA%\Claude\claude_desktop_config.json` on Windows):

```json
{
  "mcpServers": {
    "htskit-tariff": {
      "command": "npx",
      "args": ["-y", "htskit-tariff-mcp"],
      "env": {
        "HTSKIT_API_KEY": "your_api_key_optional"
      }
    }
  }
}
```

### Cursor

Add to `~/.cursor/mcp.json` or `.cursor/mcp.json` in your project:

```json
{
  "mcpServers": {
    "htskit-tariff": {
      "command": "npx",
      "args": ["-y", "htskit-tariff-mcp"],
      "env": {
        "HTSKIT_API_KEY": "your_api_key_optional"
      }
    }
  }
}
```

### Windsurf

Add to `~/.codeium/windsurf/mcp_config.json`:

```json
{
  "mcpServers": {
    "htskit-tariff": {
      "command": "npx",
      "args": ["-y", "htskit-tariff-mcp"],
      "env": {
        "HTSKIT_API_KEY": "your_api_key_optional"
      }
    }
  }
}
```

### Antigravity

Add to your Antigravity MCP server configuration (`~/.gemini/antigravity/mcp_config.json`):

```json
{
  "mcpServers": {
    "htskit-tariff": {
      "command": "npx",
      "args": ["-y", "htskit-tariff-mcp"],
      "env": {
        "HTSKIT_API_KEY": "your_api_key_optional"
      }
    }
  }
}
```

> **Tip:** To try the free daily tier immediately, omit the `env` block or leave `HTSKIT_API_KEY` unset.

---

## Tool Examples

### 1. `lookup_hts_code`

Find HTS codes for lithium-ion batteries or power adapters:

```json
{
  "query": "850440",
  "limit": 5
}
```

### 2. `calculate_us_landed_cost`

Calculate landed cost for `$12,500` of static converters (`850440`, `Free` MFN) imported from China via ocean freight (`1,000` units, `$850` freight & insurance):

```json
{
  "customs_value_usd": 12500,
  "origin_country": "CN",
  "shipping_mode": "ocean_formal",
  "hts_code": "850440",
  "mfn_rate_us": "Free",
  "quantity": 1000,
  "freight_insurance_usd": 850,
  "section_301_rate_pct": 25,
  "supplemental_rate_pct": 20
}
```

Supported `origin_country` values: `CN`, `VN`, `MX`, `IN`, `DE`, `TW`.
Supported `shipping_mode` values: `express_parcel`, `ocean_formal`, `air_formal`.

### 3. `compare_origin_tariffs`

Compare total 2026 landed cost across China, Vietnam, Mexico (USMCA), India, Germany, and Taiwan:

```json
{
  "customs_value_usd": 25000,
  "hts_code": "847130",
  "shipping_mode": "ocean_formal",
  "quantity": 500,
  "freight_insurance_usd": 1200
}
```

---

## Pricing: Free vs. Pro

| Feature | Free Tier (No Key Required) | Pro Tier (**$29/mo**) |
| --- | --- | --- |
| Authentication | None (`HTSKIT_API_KEY` omitted) | Bearer API key (`HTSKIT_API_KEY`) |
| Daily Allowance | Free daily quota for evaluation & light agent workflows | High-volume production & multi-agent tariff runs |
| Tools Included | `lookup_hts_code`, `calculate_us_landed_cost`, `compare_origin_tariffs` | All tools + priority rate limits |
| Upgrade | — | [https://htskit.com/api-mcp](https://htskit.com/api-mcp) |

When the free daily quota is reached, the API returns HTTP `402` and `htskit-tariff-mcp` surfaces a clear, non-crashing upgrade prompt with instructions to configure `HTSKIT_API_KEY`.

---

## Development & Testing

```bash
npm install
npm run build
npm test
```

## License

MIT
