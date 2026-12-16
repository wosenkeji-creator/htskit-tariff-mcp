export const DEFAULT_BASE_URL = 'https://htskit.com';
export const UPGRADE_URL = 'https://htskit.com/api-mcp';
export const PACKAGE_VERSION = '1.0.0';

export type OriginCountry = 'CN' | 'VN' | 'MX' | 'IN' | 'DE' | 'TW';
export type ShippingMode = 'express_parcel' | 'ocean_formal' | 'air_formal';

export interface HtsKitConfig {
  baseUrl: string;
  apiKey?: string;
  timeoutMs: number;
}

export interface LookupHtsCodeInput {
  query: string;
  limit?: number;
}

export interface CalculateLandedCostInput {
  customs_value_usd: number;
  origin_country?: OriginCountry;
  shipping_mode?: ShippingMode;
  hts_code?: string;
  mfn_rate_us?: string;
  quantity?: number;
  freight_insurance_usd?: number;
  section_301_rate_pct?: number;
  supplemental_rate_pct?: number;
  usmca_eligible?: boolean;
}

export interface CompareOriginTariffsInput {
  customs_value_usd: number;
  hts_code?: string;
  mfn_rate_us?: string;
  shipping_mode?: ShippingMode;
  quantity?: number;
  freight_insurance_usd?: number;
  section_301_rate_pct?: number;
  supplemental_rate_pct?: number;
}

export class QuotaExceededError extends Error {
  readonly status = 402;
  readonly upgradeUrl: string;
  readonly resetAt?: string;
  readonly details?: unknown;

  constructor(message: string, options?: { upgradeUrl?: string; resetAt?: string; details?: unknown }) {
    super(message);
    this.name = 'QuotaExceededError';
    this.upgradeUrl = options?.upgradeUrl || UPGRADE_URL;
    this.resetAt = options?.resetAt;
    this.details = options?.details;
  }
}

export class HtsKitApiError extends Error {
  readonly status: number;
  readonly details?: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'HtsKitApiError';
    this.status = status;
    this.details = details;
  }
}

export function resolveConfig(env: NodeJS.ProcessEnv = process.env): HtsKitConfig {
  const rawBaseUrl = env.HTSKIT_API_BASE_URL?.trim() || DEFAULT_BASE_URL;
  const baseUrl = rawBaseUrl.replace(/\/+$/, '');
  const rawKey = env.HTSKIT_API_KEY?.trim();
  const parsedTimeout = Number.parseInt(env.HTSKIT_API_TIMEOUT_MS ?? '', 10);
  const timeoutMs = Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : 15_000;

  return {
    baseUrl,
    apiKey: rawKey ? rawKey : undefined,
    timeoutMs,
  };
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const result: Partial<T> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      result[key as keyof T] = value as T[keyof T];
    }
  }
  return result;
}

async function parseResponseBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function extractStringField(obj: unknown, keys: string[]): string | undefined {
  if (!obj || typeof obj !== 'object') return undefined;
  const record = obj as Record<string, unknown>;
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return undefined;
}

export class HtsKitClient {
  readonly config: HtsKitConfig;

  constructor(config?: Partial<HtsKitConfig>) {
    const defaults = resolveConfig();
    this.config = {
      baseUrl: (config?.baseUrl ?? defaults.baseUrl).replace(/\/+$/, ''),
      apiKey: config?.apiKey !== undefined ? (config.apiKey.trim() || undefined) : defaults.apiKey,
      timeoutMs: config?.timeoutMs ?? defaults.timeoutMs,
    };
  }

  private buildHeaders(hasJsonBody: boolean): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': `htskit-tariff-mcp/${PACKAGE_VERSION}`,
    };
    if (hasJsonBody) {
      headers['Content-Type'] = 'application/json';
    }
    if (this.config.apiKey) {
      headers['Authorization'] = `Bearer ${this.config.apiKey}`;
    }
    return headers;
  }

  private async requestJson<T>(url: string, init: RequestInit): Promise<{ status: number; data: T }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);

    try {
      const response = await fetch(url, {
        ...init,
        signal: controller.signal,
      });

      const body = await parseResponseBody(response);

      if (response.status === 402) {
        const serverMsg =
          extractStringField(body, ['message', 'error', 'detail']) ||
          'Free daily HTSKit API quota exceeded or Pro plan required.';
        const upgradeUrl = extractStringField(body, ['upgrade_url', 'upgradeUrl']) || UPGRADE_URL;
        const resetAt = extractStringField(body, ['reset_at', 'resetAt']);
        throw new QuotaExceededError(serverMsg, { upgradeUrl, resetAt, details: body });
      }

      if (!response.ok) {
        const msg =
          extractStringField(body, ['error', 'message', 'detail']) ||
          `HTSKit API returned HTTP ${response.status}`;
        throw new HtsKitApiError(msg, response.status, body);
      }

      return { status: response.status, data: body as T };
    } catch (error) {
      if (error instanceof QuotaExceededError || error instanceof HtsKitApiError) {
        throw error;
      }
      if (error instanceof Error && error.name === 'AbortError') {
        throw new HtsKitApiError(`Request to ${url} timed out after ${this.config.timeoutMs}ms`, 504);
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new HtsKitApiError(`Network error calling ${url}: ${message}`, 503);
    } finally {
      clearTimeout(timer);
    }
  }

  private async postTariffAction<T = Record<string, unknown>>(payload: Record<string, unknown>): Promise<T> {
    const url = `${this.config.baseUrl}/api/v1/tariff`;
    const { data } = await this.requestJson<T>(url, {
      method: 'POST',
      headers: this.buildHeaders(true),
      body: JSON.stringify(stripUndefined(payload)),
    });
    return data;
  }

  async lookupHtsCode(input: LookupHtsCodeInput): Promise<Record<string, unknown>> {
    const query = input.query.trim();
    const limit = input.limit ?? 8;

    try {
      return await this.postTariffAction<Record<string, unknown>>({
        action: 'lookup',
        query,
        limit,
      });
    } catch (error) {
      if (error instanceof HtsKitApiError && error.status === 404) {
        const fallbackUrl = new URL(`${this.config.baseUrl}/api/hts-lookup`);
        fallbackUrl.searchParams.set('q', query);
        fallbackUrl.searchParams.set('limit', String(limit));

        const { data } = await this.requestJson<Record<string, unknown>>(fallbackUrl.toString(), {
          method: 'GET',
          headers: this.buildHeaders(false),
        });

        return {
          ...(typeof data === 'object' && data !== null ? data : { results: data }),
          endpoint_fallback: '/api/hts-lookup',
        };
      }
      throw error;
    }
  }

  async calculateUsLandedCost(input: CalculateLandedCostInput): Promise<Record<string, unknown>> {
    const originCountry: OriginCountry = input.origin_country ?? 'CN';
    const shippingMode: ShippingMode = input.shipping_mode ?? 'ocean_formal';
    const supplementalRatePct =
      input.supplemental_rate_pct !== undefined
        ? input.supplemental_rate_pct
        : originCountry === 'CN'
          ? 20
          : undefined;

    return this.postTariffAction<Record<string, unknown>>({
      action: 'calculate',
      customs_value_usd: input.customs_value_usd,
      origin_country: originCountry,
      shipping_mode: shippingMode,
      hts_code: input.hts_code,
      mfn_rate_us: input.mfn_rate_us,
      quantity: input.quantity ?? 1,
      freight_insurance_usd: input.freight_insurance_usd ?? 0,
      section_301_rate_pct: input.section_301_rate_pct,
      supplemental_rate_pct: supplementalRatePct,
      usmca_eligible: input.usmca_eligible ?? true,
    });
  }

  async compareOriginTariffs(input: CompareOriginTariffsInput): Promise<Record<string, unknown>> {
    return this.postTariffAction<Record<string, unknown>>({
      action: 'compare',
      customs_value_usd: input.customs_value_usd,
      hts_code: input.hts_code,
      mfn_rate_us: input.mfn_rate_us,
      shipping_mode: input.shipping_mode ?? 'ocean_formal',
      quantity: input.quantity ?? 1,
      freight_insurance_usd: input.freight_insurance_usd ?? 0,
      section_301_rate_pct: input.section_301_rate_pct,
      supplemental_rate_pct: input.supplemental_rate_pct,
    });
  }
}

export function formatQuotaExceededMessage(error: QuotaExceededError): string {
  const lines = [
    `HTSKit API Free Daily Limit Reached (HTTP 402): ${error.message}`,
    '',
    error.resetAt ? `Quota resets at: ${error.resetAt}` : null,
    `Upgrade to HTSKit Pro ($29/mo) for high-volume tariff & landed cost API access: ${error.upgradeUrl}`,
    '',
    'How to configure your Pro API key:',
    '1. Obtain an API key from https://htskit.com/api-mcp',
    '2. Set HTSKIT_API_KEY="your_api_key_here" in your MCP server environment configuration.',
    '3. Restart your MCP client (Claude Desktop, Cursor, Windsurf, Cline, or Antigravity).',
  ];
  return lines.filter((line): line is string => line !== null).join('\n');
}
