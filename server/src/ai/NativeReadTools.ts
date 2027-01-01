import type {ToolDefinition} from './types.js';
/** Server-owned read capabilities for one current native task. Never supplied
 * by a browser, and never forwarded to the general execution tool bridge. */
export interface NativeReadTools {
 definitions:ToolDefinition[];
 verifyCurrent:()=>Promise<void>;
 execute:(name:string,args:Record<string,unknown>)=>Promise<unknown>;
}
