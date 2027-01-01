import type { OntologyRef } from '../types/ref.js';

export const INTAKE_SCHEMA = 'https://computable-lab.com/schema/computable-lab/vendor-product-intake.schema.yaml';
export const BASE = 'https://computable-lab.com/schema/computable-lab/';
export interface ProductFact {
  id: string; field: string; value: string | number; unit?: string;
  evidence: { sourceId: string; page: number; quote: string };
}
export interface ProductCandidate { facts: ProductFact[]; warnings: string[] }
export interface ProductSource {
  id: string; title: string; url?: string; documentKind: string; mediaType: string;
  sha256: string | null; dataRefId?: string;
  engine?: string; providedBy?: string; retrievalMethod?: string;
  pages: Array<{ pageNumber: number; text: string }>;
}
export interface StoredProductExtraction {
  actor: string; productUrl: string; title: string;
  existingProductId?: string;
  existingProductHash?: string;
  ontologyLinks?: ProductReview['ontologyLinks'];
  requiresReview?: boolean;
  suggestedMappings?: ProductReview['mappings'];
  sources: Array<{ id: string; sha256: string | null; documentKind?: string }>;
  candidate: ProductCandidate;
}
export interface ProductReview {
  operation: 'ingest-vendor-product'; extractionId: string;
  mappings: Array<{ factId: string; field: string | null; value: string | number }>;
  ontologyLinks: Array<{ role: string; ref: OntologyRef }>;
}
