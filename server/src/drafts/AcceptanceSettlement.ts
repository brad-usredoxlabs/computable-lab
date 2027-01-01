import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { PublishedTransactionReceipt } from '../transactions/contract.js';
import type { AppContext } from '../server.js';
import { object } from '../revisions/RecordRevisionService.js';

interface Acknowledgement {
  version:1;
  commit:string;
  transactionId:string;
  journeyResume?:Record<string,unknown>;
}
const pathFor = (ctx:AppContext, receipt:PublishedTransactionReceipt) =>
  join(ctx.workspaceRoot, 'var', 'transactions', 'native-settlements', receipt.document.transactionId+'.json');

/** Post-commit acknowledgements are external metadata, never scientific Git writes. */
export async function readSettlement(ctx:AppContext, receipt:PublishedTransactionReceipt):Promise<Acknowledgement|undefined> {
  try {
    const value = object(JSON.parse(await readFile(pathFor(ctx,receipt),'utf8')));
    if (value.version !== 1 || value.commit !== receipt.commit || value.transactionId !== receipt.document.transactionId)
      throw new Error('Native settlement acknowledgement does not match the committed receipt.');
    return value as unknown as Acknowledgement;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
}

export async function acknowledgeSettlement(ctx:AppContext, receipt:PublishedTransactionReceipt, journeyResume?:Record<string,unknown>):Promise<void> {
  const path = pathFor(ctx,receipt), directory = dirname(path), temporary = path+'.'+randomUUID()+'.tmp';
  await mkdir(directory,{recursive:true});
  try {
    const file = await open(temporary,'wx',0o600);
    try {
      await file.writeFile(JSON.stringify({version:1, commit:receipt.commit, transactionId:receipt.document.transactionId, ...(journeyResume ? {journeyResume} : {})})+'\n');
      await file.sync();
    } finally { await file.close(); }
    await rename(temporary,path);
    const dir = await open(directory,'r');
    try { await dir.sync(); } finally { await dir.close(); }
  } finally { await rm(temporary,{force:true}); }
}
