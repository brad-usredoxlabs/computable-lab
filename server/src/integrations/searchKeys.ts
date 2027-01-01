import type { IntegrationsConfig } from '../config/types.js';

// Settings take precedence. Environment values never enter the persisted configuration.
export function searchKeys(settings?: IntegrationsConfig) {
  return {
    serpapi: settings?.serpapi?.apiKey?.trim() || process.env.SERPAPI_API_KEY?.trim(),
    semanticScholar: settings?.semanticScholar?.apiKey?.trim() || process.env.SEMANTIC_SCHOLAR_API_KEY?.trim(),
    openalex: settings?.openalex?.apiKey?.trim() || process.env.OPENALEX_API_KEY?.trim(),
  };
}
