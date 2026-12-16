import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
  HtsKitApiError,
  HtsKitClient,
  QuotaExceededError,
  formatQuotaExceededMessage,
  type HtsKitConfig,
} from './client.js';

const ORIGIN_COUNTRIES = ['CN', 'VN', 'MX', 'IN', 'DE', 'TW'] as const;
const SHIPPING_MODES = ['express_parcel', 'ocean_formal', 'air_formal'] as const;

const READ_ONLY_TOOL_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

function toSuccessResult(data: unknown): CallToolResult {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

function toErrorResult(error: unknown): CallToolResult {
  if (error instanceof QuotaExceededError) {
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text: formatQuotaExceededMessage(error),
        },
      ],
    };
  }

  if (error instanceof HtsKitApiError) {
    const detailText =
      error.details !== undefined
        ? `\nDetails: ${typeof error.details === 'string' ? error.details : JSON.stringify(error.details)}`
        : '';
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text: `HTSKit API Error (HTTP ${error.status}): ${error.message}${detailText}`,
        },
      ],
    };
  }

  const message = error instanceof Error ? error.message : String(error);
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: `Unexpected error in htskit-tariff-mcp: ${message}`,
      },
    ],
  };
}

export function createServer(config?: Partial<HtsKitConfig>): McpServer {
  const client = new HtsKitClient(config);

  const server = new McpServer({
    name: 'htskit-tariff-mcp',
    version: '1.0.0',
  });

  server.registerTool(
    'lookup_hts_code',
    {
      title: 'Lookup US HTS / HS Code',
      description:
        'Search 2026 US Harmonized Tariff Schedule (HTS) codes and MFN duty rates by product keyword or 6/10-digit HS/HTS code.',
      inputSchema: {
        query: z
          .string()
          .trim()
          .min(1)
          .describe('Product keyword (e.g., "lithium battery", "laptop") or 6/10-digit HS/HTS code (e.g., "850440").'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(25)
          .optional()
          .default(8)
          .describe('Maximum number of matching HTS entries to return (1-25, default 8).'),
      },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async ({ query, limit }) => {
      try {
        const result = await client.lookupHtsCode({ query, limit });
        return toSuccessResult(result);
      } catch (error) {
        return toErrorResult(error);
      }
    }
  );

  server.registerTool(
    'calculate_us_landed_cost',
    {
      title: 'Calculate 2026 US Landed Cost',
      description:
        'Calculate 2026 US import duties, Section 301, China 2026 supplemental tariffs, USMCA eligibility, CBP MPF/HMF/brokerage fees (including repealed $800 de minimis for express parcel), and total landed cost per unit.',
      inputSchema: {
        customs_value_usd: z
          .number()
          .positive()
          .describe('Total customs value of the shipment in USD (must be > 0).'),
        origin_country: z
          .enum(ORIGIN_COUNTRIES)
          .optional()
          .default('CN')
          .describe('Country of origin ISO code: CN, VN, MX, IN, DE, or TW (default: CN).'),
        shipping_mode: z
          .enum(SHIPPING_MODES)
          .optional()
          .default('ocean_formal')
          .describe('Shipping & customs entry mode: express_parcel, ocean_formal, or air_formal (default: ocean_formal).'),
        hts_code: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe('Optional 6- or 10-digit HS/HTS code to resolve MFN rate and chapter defaults automatically.'),
        mfn_rate_us: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe('Optional explicit US MFN duty rate string, e.g. "3.5%" or "Free".'),
        quantity: z
          .number()
          .int()
          .min(1)
          .optional()
          .default(1)
          .describe('Unit quantity for per-unit landed cost calculation (integer >= 1, default 1).'),
        freight_insurance_usd: z
          .number()
          .min(0)
          .optional()
          .default(0)
          .describe('International freight and insurance cost in USD (>= 0, default 0).'),
        section_301_rate_pct: z
          .number()
          .min(0)
          .optional()
          .describe('Optional Section 301 tariff rate percentage override (e.g. 25 for 25%).'),
        supplemental_rate_pct: z
          .number()
          .min(0)
          .optional()
          .describe('Optional 2026 supplemental tariff rate percentage (defaults to 20 for CN if omitted).'),
        usmca_eligible: z
          .boolean()
          .optional()
          .default(true)
          .describe('Whether Mexico (MX) shipments qualify for 0% USMCA preferential tariff (default: true).'),
      },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async (args) => {
      try {
        const result = await client.calculateUsLandedCost(args);
        return toSuccessResult(result);
      } catch (error) {
        return toErrorResult(error);
      }
    }
  );

  server.registerTool(
    'compare_origin_tariffs',
    {
      title: 'Compare US Tariffs Across Sourcing Origins',
      description:
        'Compare 2026 US total duties, CBP fees, total landed cost, and savings vs. China across CN, VN, MX (USMCA), IN, DE, and TW for a shipment.',
      inputSchema: {
        customs_value_usd: z
          .number()
          .positive()
          .describe('Total customs value of the shipment in USD (must be > 0).'),
        hts_code: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe('Optional 6- or 10-digit HS/HTS code to resolve MFN rate and chapter defaults automatically.'),
        mfn_rate_us: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe('Optional explicit US MFN duty rate string, e.g. "3.5%" or "Free".'),
        shipping_mode: z
          .enum(SHIPPING_MODES)
          .optional()
          .default('ocean_formal')
          .describe('Shipping & customs entry mode: express_parcel, ocean_formal, or air_formal (default: ocean_formal).'),
        quantity: z
          .number()
          .int()
          .min(1)
          .optional()
          .default(1)
          .describe('Unit quantity for per-unit landed cost comparison (integer >= 1, default 1).'),
        freight_insurance_usd: z
          .number()
          .min(0)
          .optional()
          .default(0)
          .describe('International freight and insurance cost in USD (>= 0, default 0).'),
        section_301_rate_pct: z
          .number()
          .min(0)
          .optional()
          .describe('Optional Section 301 tariff rate percentage override for China (e.g. 25).'),
        supplemental_rate_pct: z
          .number()
          .min(0)
          .optional()
          .describe('Optional 2026 supplemental tariff rate percentage override for China (e.g. 20).'),
      },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async (args) => {
      try {
        const result = await client.compareOriginTariffs(args);
        return toSuccessResult(result);
      } catch (error) {
        return toErrorResult(error);
      }
    }
  );

  return server;
}
