import {it,expect} from 'vitest';
import {parseShorthandForChat} from './shorthandChat.js';
import {permanentPrompt} from './universalPrompt.js';

it('preserves a declared other role without teaching a material-specific default',()=>{
 const document=(role:string)=>JSON.stringify({intentId:'fixture',actions:[{action:'add_material',
   composition:[{material:'sample',role},{material:'carrier',role:'solvent'}]}]});
 expect(parseShorthandForChat(document('other')).actions[0]).toMatchObject({composition:[
   {material:'sample',role:'other'},{material:'carrier',role:'solvent'}]});
 expect(()=>parseShorthandForChat(document('unknown-role'))).toThrow();
 expect(permanentPrompt).not.toMatch(/trypsin|solvent/i);
});
