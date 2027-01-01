import type { Boundary } from '../src/integrity/Boundary.js'
import type { RecordStoreImpl } from '../src/store/RecordStoreImpl.js'

// These schema-only fixtures intentionally seed historic, already approved
// documents. The production authority is exercised in integrity/Boundary.test.ts.
export function isolateSchemaFixture(store: RecordStoreImpl) {
  store.setBoundary({
    protected: () => false,
    allows: () => true,
    persist: (...args: Parameters<Boundary['persist']>) => args[6](),
  } as unknown as Boundary)
}
