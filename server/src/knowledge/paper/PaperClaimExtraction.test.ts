import { expect, it, vi } from 'vitest';
import { paperExtractor } from './PaperClaimExtraction.js';
import { claimMentions } from './claimMentions.js';
import type { InferenceClient } from '../../ai/types.js';
import type { InferenceConfig } from '../../config/types.js';

it('parses real completion messages into proposals and reports unverifiable extraction batches', async () => {
  const complete = vi
    .fn()
    .mockResolvedValueOnce({
      choices: [
        {
          finish_reason: 'stop',
          message: {
            content: JSON.stringify({
              claims: [
                { statement: 'MUFA rose in PS/PI.', evidence: [{ page: 1, quote: 'MUFA' }] },
                { statement: '' },
              ],
            }),
          },
        },
      ],
    })
    .mockRejectedValueOnce(new Error('Model unavailable'));
  const extract = paperExtractor(
    { complete, completeStream: vi.fn() } as InferenceClient,
    { model: 'test' } as InferenceConfig,
  );
  const input = {
    pages: [{ pageNumber: 1, text: 'MUFA\nPS/PI' }],
    original: 'Original phrasing',
    selections: [],
  };
  const first = await extract(input);
  expect(first.claims[0]?.evidence[0]?.quote).toBe('MUFA');
  expect(JSON.parse(complete.mock.calls[0]![0].messages[1].content)).toMatchObject({
    original: input.original,
    lines: ['[1,1,"MUFA"]', '[1,2,"PS/PI"]'],
  });
  expect(first.gaps[0]).toContain('manual review');
  expect((await extract(input)).gaps[0]).toContain('Model unavailable');
});
it('retains pooled and member spans and omits accidental substrings', () => {
  const term = (id: string, surface: string) => ({ id, surface, term: surface });
  const text = 'Spinal lipids in PS/PI';
  const mentions = claimMentions(text, [
    { ...term('pooled', 'PS/PI'), role: 'lipid_fraction', members: [term('pi', 'PI'), term('ps', 'PS')] },
  ]);
  expect(mentions.map((m) => [m.bindingId, text.slice(m.start, m.end)])).toEqual([
    ['pooled', 'PS/PI'],
    ['ps', 'PS'],
    ['pi', 'PI'],
  ]);
});

it('reads targeted lines from later pages in one bounded call, with exact evidence from the supplied source',async()=>{
 const complete=vi.fn(async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify({claims:[{statement:'Finding for review',phrase:null,evidence:[{page:3,firstLine:1,lastLine:2}]}]})}}]}));
 const pages=[{pageNumber:1,text:('Background material.\n').repeat(3000)},{pageNumber:3,text:'Measured lipids\nMUFA increased in this fraction.'}];
 const r=await paperExtractor({complete} as unknown as InferenceClient,{model:'test'} as InferenceConfig)({pages,original:'MUFA',selections:[]});
 expect(complete).toHaveBeenCalledTimes(1);
 expect(complete).toHaveBeenCalledWith(expect.objectContaining({enableThinking:false,max_tokens:1536,response_format:expect.objectContaining({type:'json_schema'})}));
 expect(r.claims[0]?.evidence[0]?.quote).toBe(pages[1]!.text);
});

it('stops after a provider timeout and distinguishes a valid empty model result',async()=>{
 const complete=vi.fn().mockRejectedValueOnce(new Error('Inference timeout')).mockResolvedValueOnce({choices:[{finish_reason:'stop',message:{content:'{"claims":[]}'}}]});
 const extract=paperExtractor({complete} as unknown as InferenceClient,{model:'test'} as InferenceConfig);
 const input={original:'',selections:[],pages:[{pageNumber:1,text:('Line of the paper\n').repeat(3200)}]};
 expect((await extract(input)).gaps.join(' ')).toContain('stopped');
 expect(complete).toHaveBeenCalledTimes(1);
 expect((await extract({...input,pages:[{pageNumber:1,text:'One passage'}]})).gaps[0]).toContain('No supported findings');
});
