import {it,expect,vi} from 'vitest';
import {withReadBudget,checkReadBudget} from './ReadBudget.js';
it('bounds stalled reads and prevents late continuation from scheduling more reads',async()=>{
 vi.useFakeTimers();
 try{
  let resume:()=>void=()=>{};
  const latch=new Promise<void>(resolve=>{resume=resolve;});
  let continued=false;
  const running=withReadBudget(10,async()=>{await latch;checkReadBudget();continued=true;return 1;});
  const assertion=expect(running).rejects.toThrow(/no absence/);
  await vi.advanceTimersByTimeAsync(11);await assertion;resume();await Promise.resolve();expect(continued).toBe(false);
 }finally{vi.useRealTimers();}
});
