import {expect,it} from 'vitest';
import {parseRecord,serializeRecord} from './RecordParser.js';

it('preserves source quotations containing carriage returns and whitespace-only lines',()=>{
 const text='Product sheet\n \n \n 1 g \n \n Price 51.00\n Manufacturer\rDetails';
 const record={recordId:'VPDF-EVIDENCE',schemaId:'https://computable-lab.com/schema/computable-lab/vendor-pdf.schema.yaml',payload:{kind:'vendor-pdf',extractedText:[{pageNumber:1,text}]}};
 const decoded=parseRecord(serializeRecord(record));
 expect((decoded.envelope!.payload as any).extractedText[0].text).toBe(text);
});
