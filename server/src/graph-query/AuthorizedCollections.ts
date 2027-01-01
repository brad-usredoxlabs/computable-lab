import {CollectionService} from './CollectionService.js';
import type {SourceReadService} from '../security/SourceReadService.js';
import type {GraphEdgeIndex} from './GraphEdgeIndex.js';
/** Handles never grant rights. Ownership and current source access are checked
 * on every use, including same-user reuse after a permission revocation. */
export class AuthorizedCollections {
 private readonly handles=new CollectionService();private readonly owners=new Map<string,string>();
 constructor(private readonly access:SourceReadService,private readonly index:GraphEdgeIndex){}
 private async visible(ids:string[]){const view=await this.access.view();return {actor:view.actor.userId,ids:ids.filter(id=>view.ids.has(this.index.node(id)?.source?.recordId??id))};}
 async createCollection(ids:string[]){const view=await this.visible(ids);const handle=this.handles.createCollection(view.ids);this.owners.set(handle,view.actor);return handle;}
 async getCollection(handle:string){const actor=(await this.access.view()).actor.userId;if(this.owners.get(handle)!==actor)return undefined;return (await this.visible(this.handles.getCollection(handle)??[])).ids;}
 getSelection(handle:string){return this.getCollection(handle);}
 async createSelection(parent:string,ids:string[]){const allowed=await this.getCollection(parent);if(!allowed||ids.some(id=>!allowed.includes(id)))throw new Error('Collection or selection unavailable.');const handle=this.handles.createSelection(parent,ids);this.owners.set(handle,(await this.access.view()).actor.userId);return handle;}
 async toAiContext(selection:string,prompt:string){return {prompt,selection,nodeIds:await this.getSelection(selection)??[]};}
 async metadata(handle:string){return await this.getCollection(handle)?this.handles.metadata(handle):undefined;}
 size(){return this.handles.size();}
}
