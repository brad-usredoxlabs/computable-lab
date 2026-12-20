import {cleanup,render,screen} from '@testing-library/react'
import {afterEach,describe,expect,it} from 'vitest'
import {readFileSync} from 'node:fs'
import {parse} from 'yaml'
import {SpecificityParameterAdvice} from './SpecificityParameterAdvice'
afterEach(()=>{cleanup()})
// The advice surface must render the server-declared contract, never prose
// hardcoded in the component; this fixture is the authored YAML itself.
const contract=parse(readFileSync('../config/sequence-analysis/specificity-engine-semantics.yaml','utf8'))
describe('specificity parameter advice',()=>{
 it('renders every executed parameter meaning, coupling and limit from the versioned contract',()=>{
  render(<SpecificityParameterAdvice contract={contract}/>)
  const advice=screen.getByTestId('specificity-parameter-advice')
  expect(advice).toBeTruthy()
  expect(screen.getByTestId('specificity-advice-blastn-task').textContent).toContain('word-size, scoring and filtering preset')
  expect(screen.getByTestId('specificity-advice-blastn-evalue').textContent).toContain('expected to occur by chance')
  expect(screen.getByTestId('specificity-advice-blastn-maxHits').textContent).toContain('stay unresolved')
  expect(screen.getByTestId('specificity-advice-blastn-dust').textContent).toContain('DUST low-complexity masking')
  expect(screen.getByTestId('specificity-advice-pcr-minLength').textContent).toContain('Shortest predicted product length')
  expect(screen.getByTestId('specificity-advice-pcr-maxLength').textContent).toContain('Longest predicted product length')
  expect(screen.getByTestId('specificity-advice-pcr-maxMismatches').textContent).toContain('primer-template mismatches')
  expect(screen.getByTestId('specificity-advice-pcr-exactThreePrime').textContent).toContain('3-prime bases at each primer end')
  expect(screen.getByTestId('specificity-advice-pcr-maxProducts').textContent).toContain('refuses the run')
  expect(advice.textContent).toContain('blastn-short for a short oligo query is a preset change')
  expect(advice.textContent).toContain('does not establish absence of all binding')
  expect(advice.textContent).toContain('do not model labels or establish experimental performance')
  expect(screen.getByTestId('specificity-advice-blastn-task').textContent).toContain('blastn, blastn-short, megablast')
 })
 it('degrades explicitly when the contract is unavailable and never invents meanings',()=>{
  render(<SpecificityParameterAdvice contract={undefined}/>)
  const advice=screen.getByTestId('specificity-parameter-advice')
  expect(advice.textContent).toContain('Parameter semantics unavailable')
  expect(advice.textContent).toContain('no parameter meanings are implied')
  expect(screen.queryByTestId('specificity-advice-blastn-task')).toBeNull()
  cleanup()
  render(<SpecificityParameterAdvice contract={null}/>)
  expect(screen.getByTestId('specificity-parameter-advice').textContent).toContain('Parameter semantics unavailable')
 })
})
