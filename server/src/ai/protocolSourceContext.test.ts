import {expect,it,vi} from 'vitest';
import {formatAttachedProtocol,buildSurfaceAwarePrompt,buildSystemPrompt} from './systemPrompt.js';
it('uses the event-editor contract for the run surface registered to draft shorthand',()=>{
 const context={labwares:[],availableVerbs:[],eventSummary:'',vocabPackId:'general'};
 expect(buildSurfaceAwarePrompt('run-workspace',context)).toBe(buildSystemPrompt(context));
});
it('loads every editor prompt from its module location when the server starts at the repository root',()=>{
 const cwd=vi.spyOn(process,'cwd').mockReturnValue('/');
 try{expect(()=>buildSystemPrompt({labwares:[],availableVerbs:[],eventSummary:'',vocabPackId:'general'})).not.toThrow();}
 finally{cwd.mockRestore();}
});
it('labels pinned source quantities as reference context and limits planning to the selected steps',()=>{
 const text=formatAttachedProtocol({labwares:[],availableVerbs:[],eventSummary:'',vocabPackId:'general',attachedProtocol:{recordId:'PRT-procedure',readOnly:true,steps:[{stepId:'prepare',ordinal:1,label:'Prepare stain'}],sourceContext:{recordId:'PRT-family',revisionRef:{id:'REV-family'},text:'10 mL final: 9.98 mL carrier + 10 µL each dye.'}}});
 expect(text).toContain('REV-family');expect(text).toContain('9.98 mL');expect(text).toContain('selected steps above are in scope');expect(text).toContain('do not edit its head');
 expect(formatAttachedProtocol({labwares:[],availableVerbs:[],eventSummary:'',vocabPackId:'general'})).toBeNull();
});
