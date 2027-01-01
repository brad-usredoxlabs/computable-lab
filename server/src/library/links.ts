import { object } from '../revisions/RecordRevisionService.js';
import type { AppContext } from '../server.js';
import { AuthorError } from '../cll/author.js';
import { types } from './registry.js';
import { library, list, refKey } from './catalog.js';

export async function libraryLinks(ctx: AppContext, actor: string, p: Record<string, unknown>) {
  if (p.documentType !== undefined && !types.has(String(p.documentType)))
    throw new AuthorError('Unknown document type. Use SHOW DOCUMENT_TYPES;');
  const refs = p.sourceRef ? [p.sourceRef] : list(p.members);
  if (!refs.length) return [];
  const view = await ctx.sourceReads?.view({ userId: actor });
  if (!view) throw new AuthorError('Library unavailable.');
  const catalog = await library(view);
  return refs.map((r) => {
    const item = catalog.entries.get(refKey(r));
    if (
      !item ||
      item.kind !== object(r).type ||
      item.id === p.id ||
      (p.sourceRef && item.kind === 'library-document')
    )
      throw new AuthorError(
        'Choose an accessible library document with its original type and attachment ID.',
      );
    if (p.sourceRef && item.classificationId && item.classificationId !== p.id)
      throw new AuthorError('Update the existing classification.');
    return { id: item.recordId, kind: item.kind, write: false };
  });
}
