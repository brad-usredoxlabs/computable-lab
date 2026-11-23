import {afterEach,expect,it} from 'vitest';
import {regionFixture,closeRegionFixtures} from './conservationNativeFixture.js';
import {object,contentHash} from '../revisions/RecordRevisionService.js';
afterEach(closeRegionFixtures);
it('keeps native read trees write-free and refreshes authority in the next scope',async()=>{
 const f=await regionFixture(),id=String(f.refs[0]!.recordId),reader=f.service.forReading(),before=contentHash(await f.ctx.store.list({}));expect((await reader.read(id)).recordId).toBe(id);expect(reader.forReading()).toBe(reader);
 await expect(reader.pin({id})).rejects.toThrow(/read scope/);await expect(reader.apply({operation:'save_sequence'})).rejects.toThrow(/read scope/);await expect(reader.save({kind:'sequence',id:'forbidden'},'forbidden')).rejects.toThrow(/read scope/);expect(contentHash(await f.ctx.store.list({}))).toBe(before);
 const authority=await f.ctx.authorizationService.buildAclSnapshot(),policy=authority.policyByResource.get(id)!;expect(policy).toBeTruthy();expect((await f.ctx.store.update({envelope:{...policy,payload:{...object(policy.payload),ownerUserId:'USR-OTHER',visibility:'private',grants:[]}}})).success).toBe(true);
 await expect(f.service.forReading().read(id)).rejects.toThrow(/access denied/i);await expect(f.service.read(id)).rejects.toThrow(/access denied/i);
},30000);
