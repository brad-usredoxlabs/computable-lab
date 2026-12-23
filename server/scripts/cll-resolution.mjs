import { loadCatalogSources } from './cll-catalog.mjs';
import * as resolver from '../src/cll/resolve.ts';
import * as parser from '../src/cll/index.ts';
import { sourceTools } from '../src/cll/source.ts';

const tools = sourceTools(parser, resolver);
export const { identifySource, resolveSource, bindSource } = tools;
export function resolutionContext(options = {}, sources = loadCatalogSources()) {
  return tools.resolutionContext(options, sources);
}
