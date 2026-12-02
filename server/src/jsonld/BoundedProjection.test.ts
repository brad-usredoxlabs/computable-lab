import {it,expect} from 'vitest';
import {JsonLdProjector} from './JsonLdProjector.js';
it('indexes numeric settings and sample references without visiting signal arrays or sequence bodies',()=>{
 const payload:any={kind:'gc-sample-collection',name:'Butters',slope_sensitivity:0.0005,timed_events:[{at_min:4.22}],samples:[{measurementRef:{kind:'record',id:'MSR-1'}}]};
 for(const key of ['signal','baseline','points','sequence'])Object.defineProperty(payload,key,{enumerable:true,get(){throw new Error('Bulk acquisition content was visited: '+key);}});
 const result=new JsonLdProjector().project({recordId:'COL-1',schemaId:'x',payload});
 expect(result.fullText).toContain('0.0005');expect(result.fullText).toContain('4.22');expect(result.refs).toContainEqual({recordId:'MSR-1',kind:'record'});
});
