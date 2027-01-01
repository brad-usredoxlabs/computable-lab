import {cleanup,renderHook,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {useWorkflowAdmission} from './useWorkflowAdmission';
const request=vi.hoisted(()=>vi.fn());vi.mock('../api/client',()=>({request}));afterEach(()=>{cleanup();vi.resetAllMocks()});
const working={version:1 as const,component:'gc-review',contractVersion:'evidence-v2',presentation:'evidence-first' as const,consent:'consequence-based' as const};
it('reads the server default without starting, accepting or executing an interaction',async()=>{request.mockResolvedValue({workflow:working});const {result}=renderHook(()=>useWorkflowAdmission('gc-review'));await waitFor(()=>expect(result.current.pending).toBe(false));expect(result.current.workflow).toEqual(working);expect(request).toHaveBeenCalledTimes(1);expect(request).toHaveBeenCalledWith('/agent/workflows/gc-review')});
it('uses the pinned version on rollback and resolves an unversioned retained action through the authenticated server',async()=>{const action:any={actionId:'original',workflow:working};const ui=renderHook(({value})=>useWorkflowAdmission('gc-review','CNV-owner',value),{initialProps:{value:action}});expect(ui.result.current.workflow).toEqual(working);expect(request).not.toHaveBeenCalled();request.mockResolvedValue({workflow:{...working,contractVersion:'legacy-v1',presentation:'legacy'}});ui.rerender({value:{actionId:'old'} as any});await waitFor(()=>expect(ui.result.current.workflow?.presentation).toBe('legacy'));expect(request).toHaveBeenCalledWith('/agent/workflows/gc-review?conversationId=CNV-owner&actionId=old')});
it('keeps a failed admission visible instead of silently choosing an implementation',async()=>{request.mockRejectedValue(new Error('The retained version is unavailable.'));const {result}=renderHook(()=>useWorkflowAdmission('gc-analysis'));await waitFor(()=>expect(result.current.pending).toBe(false));expect(result.current.workflow).toBeNull();expect(result.current.error).toContain('unavailable')});

it('fails visibly on a removed version and recovers when the original pin arrives',async()=>{
 request.mockResolvedValue({workflow:null});const ui=renderHook(({action})=>useWorkflowAdmission('gc-review','CNV-owner',action),{initialProps:{action:{actionId:'retained'} as any}});
 await waitFor(()=>expect(ui.result.current.error).toContain('no available version'));
 ui.rerender({action:{actionId:'retained',workflow:working}});expect(ui.result.current.workflow).toEqual(working);expect(ui.result.current.error).toBe('');
});
