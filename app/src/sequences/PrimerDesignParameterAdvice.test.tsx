import {cleanup,render,screen} from '@testing-library/react'
import {afterEach,describe,expect,it} from 'vitest'
import {readFileSync} from 'node:fs'
import {parse} from 'yaml'
import {PrimerDesignParameterAdvice} from './PrimerDesignParameterAdvice'
afterEach(()=>{cleanup()})
// The advice surface must render the server-declared contract, never prose
// hardcoded in the component; this fixture is the authored YAML itself.
const contract=parse(readFileSync('../config/sequence-analysis/primer3-engine-semantics.yaml','utf8'))
describe('primer design parameter advice',()=>{
 it('renders every executed parameter meaning, coupling and limit from the versioned contract',()=>{
  render(<PrimerDesignParameterAdvice contract={contract}/>)
  const advice=screen.getByTestId('primer-design-parameter-advice')
  expect(advice).toBeTruthy()
  // Settings around the constraints.
  expect(screen.getByTestId('primer-advice-primer3-regions-mode').textContent).toContain('search strategy')
  expect(screen.getByTestId('primer-advice-primer3-regions-mode').textContent).toContain('generate, check')
  expect(screen.getByTestId('primer-advice-primer3-regions-placement').textContent).toContain('binding windows relative to the saved region')
  expect(screen.getByTestId('primer-advice-primer3-regions-flankBases').textContent).toContain('Maximum flank length in source bases')
  expect(screen.getByTestId('primer-advice-primer3-regions-pickProbe').textContent).toContain('optional internal probe')
  expect(screen.getByTestId('primer-advice-primer3-regions-requireAllTargets').textContent).toContain('exact agreement at all supplied target binding sites')
  expect(screen.getByTestId('primer-advice-primer3-regions-productMin').textContent).toContain('Shortest predicted product length')
  expect(screen.getByTestId('primer-advice-primer3-regions-excludedRegions').textContent).toContain('1-based inclusive reference positions')
  expect(screen.getByTestId('primer-advice-primer3-regions-authored').textContent).toContain('scientist-supplied')
  // Executed Primer3 constraints.
  expect(screen.getByTestId('primer-advice-primer3-regions-PRIMER_MIN_SIZE').textContent).toContain('Minimum generated primer length')
  expect(screen.getByTestId('primer-advice-primer3-regions-PRIMER_MIN_TM').textContent).toContain('SantaLuci thermodynamics with salt corrections')
  expect(screen.getByTestId('primer-advice-primer3-regions-PRIMER_SALT_MONOVALENT').textContent).toContain('Monovalent salt concentration')
  expect(screen.getByTestId('primer-advice-primer3-regions-PRIMER_INTERNAL_MIN_SIZE').textContent).toContain('pickProbe is true')
  expect(screen.getByTestId('primer-advice-primer3-regions-PRIMER_PAIR_MAX_DIFF_TM').textContent).toContain('Tm difference between the forward')
  expect(screen.getByTestId('primer-advice-primer3-regions-PRIMER_NUM_RETURN').textContent).toContain('Maximum number of candidate pairs')
  // Fixed engine settings are recorded policy, not described parameters.
  expect(screen.queryByTestId('primer-advice-primer3-regions-PRIMER_PICK_ANYWAY')).toBeNull()
  // Couplings and interpretation limits come from the contract.
  expect(advice.textContent).toContain('binding-window-coupling')
  expect(advice.textContent).toContain('size-and-tm-ordering')
  expect(advice.textContent).toContain('refused before the engine runs')
  expect(advice.textContent).toContain('not an off-target search')
  expect(advice.textContent).toContain('does not establish experimental performance')
 })
 it('degrades explicitly when the contract is unavailable and never invents meanings',()=>{
  render(<PrimerDesignParameterAdvice contract={undefined}/>)
  const advice=screen.getByTestId('primer-design-parameter-advice')
  expect(advice.textContent).toContain('Parameter semantics unavailable')
  expect(advice.textContent).toContain('no parameter meanings are implied')
  expect(screen.queryByTestId('primer-advice-primer3-regions-mode')).toBeNull()
  cleanup()
  render(<PrimerDesignParameterAdvice contract={null}/>)
  expect(screen.getByTestId('primer-design-parameter-advice').textContent).toContain('Parameter semantics unavailable')
 })
})