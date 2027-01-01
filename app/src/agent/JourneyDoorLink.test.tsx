import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { expect, it } from 'vitest'
import { JourneyDoorLink } from './JourneyDoorLink'
it('opens a journey door with router navigation and preserves the surrounding dialogue', () => {
  render(<MemoryRouter><textarea aria-label="Message" defaultValue="Keep this draft" /><Routes>
    <Route path="/" element={<JourneyDoorLink href="/ingestion/materials?prefillName=DMEM">Find material</JourneyDoorLink>} />
    <Route path="/ingestion/materials" element={<h1>Choose a material</h1>} />
  </Routes></MemoryRouter>)
  fireEvent.click(screen.getByRole('link', { name: 'Find material' }))
  expect(screen.getByRole('heading', { name: 'Choose a material' })).toBeDefined()
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveProperty('value', 'Keep this draft')
})
