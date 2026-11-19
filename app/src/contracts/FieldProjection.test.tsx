import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { resolve } from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LabwareOperationTimeline } from '../event-editor/timeline/LabwareOperationTimeline';
import { WellTooltip } from '../event-editor/focus/WellTooltip';
import { computeLabwareStates } from '../graph/lib/eventGraph';
import { createLabware } from '../types/labware';
import type { PlateEvent } from '../types/events';
const mocks = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock('../event-editor/EventEditorContext', () => ({ useEventEditor: () => ({ state: mocks.state }) }));
interface Case {
    id: string;
    events: Array<{
        event_type: string;
        details: Record<string, unknown>;
    }>;
    display: {
        timeline?: string[];
        well?: string;
        tooltip?: string[];
    };
}
const cases = (parse(readFileSync(resolve(process.cwd(), '../test-prompts/contracts/event-cases.yaml'), 'utf8')) as {
    cases: Case[];
}).cases;
afterEach(cleanup);
describe('shared field contract: public saved-event shape / native projection', () => {
    it.each(cases)('$id', fixture => {
        const events = fixture.events.map((event, index) => ({ ...event, eventId: `${fixture.id}-${index}` })) as PlateEvent[];
        const plate = createLabware('plate_96', 'Contract plate');
        mocks.state = { events: [], preview: { previewEvents: events }, placements: [{ labwareId: 'plate1' }], labwares: { plate1: plate } };
        if (fixture.display.timeline) {
            const { rerender } = render(<LabwareOperationTimeline />);
            const region = screen.getByRole('region', { name: 'Plate events' });
            fixture.display.timeline.forEach(text => expect(region).toHaveTextContent(text));
            expect(region).toHaveTextContent('Proposed');
            mocks.state = { ...mocks.state, events, preview: null };
            rerender(<LabwareOperationTimeline />);
            fixture.display.timeline.forEach(text => expect(region).toHaveTextContent(text));
            expect(region).toHaveTextContent('Saved plan');
            expect(region).not.toHaveTextContent('Proposed');
        }
        if (fixture.display.tooltip) {
            const states = computeLabwareStates(events, new Map([['plate1', plate]]));
            const state = states.get('plate1')!.get(fixture.display.well!)!;
            expect(state, 'The event must reach the declared well').toBeDefined();
            expect(state.materials.some(material => material.count === 12345)).toBe(true);
            render(<WellTooltip wellId={fixture.display.well!} state={state} clientX={10} clientY={10}/>);
            fixture.display.tooltip.forEach(text => expect(screen.getByRole('tooltip')).toHaveTextContent(text));
        }
    });
});
