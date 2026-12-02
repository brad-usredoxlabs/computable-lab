import {it,expect} from 'vitest';
import {GraphEdgeIndex} from './GraphEdgeIndex.js';
it('retains the owning record on relationship edges so public endpoints do not bypass a private relationship',()=>{
 const index=GraphEdgeIndex.inMemory();index.addEdge({source:'A',verb:'uses',target:'C',provenance:{recordId:'PRIVATE-REL'}});
 expect(index.out('A')[0]?.provenance?.recordId).toBe('PRIVATE-REL');index.close();
});
