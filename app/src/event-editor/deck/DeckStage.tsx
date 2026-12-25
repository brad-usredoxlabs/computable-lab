import { useEventEditor } from '../EventEditorContext'
import { getPlatformManifest, getVariantManifest } from '../../shared/lib/platformRegistry'
import { DeckGrid } from './DeckGrid'
import { LawnSurface } from './LawnSurface'
import { LabwareFocus } from '../focus/LabwareFocus'
import { PreviewActionBar } from './PreviewActionBar'

export function DeckStage() {
  const { state } = useEventEditor()
  const design = state.preview?.designReferences
  const platform = getPlatformManifest(state.platforms, state.platformId)
  const variant = getVariantManifest(state.platforms, state.platformId, state.variantId)

  if (!platform || !variant) {
    return (
      <main className="stage" aria-label="Deck stage">
        <div className="stage__placeholder">No deck variant resolved.</div>
        {!design && <PreviewActionBar />}
      </main>
    )
  }

  if (state.focusPlacementId) {
    return (
      <main className="stage" aria-label="Labware focus">
        <LabwareFocus />
        {!design && <PreviewActionBar />}
      </main>
    )
  }

  const hasSlots = variant.slots.length > 0
  const surface = variant.surface
  const sideLawn = variant.sideLawn

  if (!hasSlots && !surface && !sideLawn) {
    return (
      <main className="stage" aria-label="Deck stage">
        <div className="stage__placeholder">
          <strong>{platform.label}</strong>
          {variant.title} has no deck slots and no freeform surface yet.
        </div>
        {!design && <PreviewActionBar />}
      </main>
    )
  }

  const overview = !design && surface && !sideLawn && variant.slots.length <= 1
  return (
    <main className={overview ? 'stage stage--overview' : 'stage'} aria-label="Deck stage">
      {hasSlots ? <DeckGrid variant={variant} title={platform.label} /> : null}
      {surface ? (
        <LawnSurface
          widthMm={surface.widthMm}
          heightMm={design ? Math.max(surface.heightMm, Math.ceil((state.preview?.previewPlacements.length ?? 0) / 4) * 200) : surface.heightMm}
          title={overview ? 'Bench' : variant.title}
          fit={overview}
          primary
          surfaceId="primary"
        />
      ) : null}
      {sideLawn && !design ? (
        <LawnSurface
          widthMm={sideLawn.widthMm}
          heightMm={sideLawn.heightMm}
          title={sideLawn.label ?? 'Labware lawn'}
          surfaceId="side"
        />
      ) : null}
      {!design && <PreviewActionBar />}
    </main>
  )
}
