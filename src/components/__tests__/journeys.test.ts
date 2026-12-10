import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { journeyTitles, replaceJourneys, saveJourney, type Journey, type ProjectJourneys } from '../../domain/journeys.ts';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { JourneysView, moved, untied, type JourneysViewProps } from '../Journeys.tsx';

const NOW = '2026-03-02T00:00:00.000Z';
const journey = (id: string, title: string, patch: Partial<Journey> = {}): Journey => ({ id, title, body: '', updatedAt: '2026-03-01T00:00:00.000Z', updatedBy: 'human', ...patch });
const two: ProjectJourneys = { items: [journey('J1', 'Buy'), journey('J2', 'Return')], lastNumber: 2 };

describe('replaceJourneys', () => {
  it('keeps who last changed an untouched journey, numbers new ones, and takes the order given', () => {
    const next = replaceJourneys(two, [{ title: 'Track', body: '' }, { id: 'J2', title: 'Return', body: 'now with steps' }, { id: 'J1', title: 'Buy', body: '' }], 'claude-code', NOW) as ProjectJourneys;
    expect(next.items.map((j) => [j.id, j.updatedBy, j.updatedAt === NOW])).toEqual([['J3', 'claude-code', true], ['J2', 'claude-code', true], ['J1', 'human', false]]);
    expect(next.lastNumber).toBe(3);
  });

  it('refuses a list that leaves a journey out or names one that does not exist', () => {
    expect(replaceJourneys(two, [{ id: 'J1', title: 'Buy', body: '' }], 'human', NOW)).toEqual({ missing: 'J2' });
    expect(replaceJourneys(two, [...two.items, { id: 'J7', title: 'x', body: '' }], 'human', NOW)).toEqual({ unknown: 'J7' });
  });
});

describe('saveJourney', () => {
  it('adds at the end, changes in place, and never reuses a number', () => {
    const archived = saveJourney(two, { id: 'J1', title: 'Buy', body: '', archived: true }, 'human', NOW) as ProjectJourneys;
    expect(archived.items[0]).toMatchObject({ id: 'J1', archived: true });
    expect(journeyTitles(archived.items)).toEqual([{ id: 'J2', title: 'Return' }]);
    const added = saveJourney({ items: [], lastNumber: 4 }, { title: 'Track', body: '' }, 'human', NOW) as ProjectJourneys;
    expect(added.items.map((j) => j.id)).toEqual(['J5']);
    expect(saveJourney(two, { id: 'J9', title: 'x', body: '' }, 'human', NOW)).toEqual({ unknown: 'J9' });
  });
});

describe('metrics of a journey', () => {
  const tied: ProjectJourneys = { items: [journey('J1', 'Buy', { metrics: ['since-review'] }), journey('J2', 'Return', { archived: true })], lastNumber: 2 };

  it('keeps the metrics and the archived state a writer left out, in either way of saving', () => {
    const edited = saveJourney(tied, { id: 'J1', title: 'Buy', body: 'steps' }, 'claude-code', NOW) as ProjectJourneys;
    expect(edited.items[0]).toMatchObject({ body: 'steps', metrics: ['since-review'], updatedBy: 'claude-code' });
    const retitled = saveJourney(tied, { id: 'J2', title: 'Send back', body: '' }, 'claude-code', NOW) as ProjectJourneys;
    expect(retitled.items[1]).toMatchObject({ title: 'Send back', archived: true });
    const reordered = replaceJourneys(tied, [{ id: 'J2', title: 'Return', body: '', archived: true }, { id: 'J1', title: 'Buy', body: '' }], 'human', NOW) as ProjectJourneys;
    expect(reordered.items[1]).toBe(tied.items[0]);
  });

  it('changes them only when they are sent, and counts that as a change', () => {
    const added = saveJourney(tied, { id: 'J1', title: 'Buy', body: '', metrics: ['since-review', 'draft-match', 'draft-match'] }, 'human', NOW) as ProjectJourneys;
    expect(added.items[0]).toMatchObject({ metrics: ['since-review', 'draft-match'], updatedAt: NOW });
    const cleared = saveJourney(tied, { id: 'J1', title: 'Buy', body: '', metrics: [] }, 'human', NOW) as ProjectJourneys;
    expect(cleared.items[0]).not.toHaveProperty('metrics');
    expect(cleared.items[0]!.updatedAt).toBe(NOW);
  });
});

describe('moved', () => {
  it('swaps neighbours and leaves the ends alone', () => {
    expect(moved(two.items, 1, -1).map((j) => j.id)).toEqual(['J2', 'J1']);
    expect(moved(two.items, 0, -1).map((j) => j.id)).toEqual(['J1', 'J2']);
    expect(moved(two.items, 1, 1).map((j) => j.id)).toEqual(['J1', 'J2']);
  });
});

describe('JourneysView', () => {
  const render = (props: Partial<JourneysViewProps>) =>
    renderToStaticMarkup(
      createElement(I18nProvider, {
        initialLocale: 'en',
        children: createElement(JourneysView, { items: [], open: new Set<string>(), busy: false, failed: false, onToggle: () => {}, onEdit: () => {}, onSave: () => {}, ...props }),
      }),
    );
  const labels = (html: string) => [...html.matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1]);

  it('says so when there are none, and offers to add one', () => {
    const html = render({ items: [] });
    expect(html).toContain('No journeys yet');
    expect(labels(html)).toEqual(['Add a journey']);
    expect(html.match(/Add a journey/g)!.length).toBeGreaterThan(1);
  });

  it('shows neither the empty note nor the add button while loading or after a failed load', () => {
    expect(render({ items: undefined })).not.toMatch(/No journeys yet|Add a journey|role="alert"/);
    const failed = render({ items: 'error' });
    expect(failed).toContain('Could not load the journeys.');
    expect(failed).not.toMatch(/No journeys yet|Add a journey/);
  });

  it('gives every journey its four actions; the only one in use and an archived one cannot be moved', () => {
    const html = render({ items: [journey('J1', 'Buy'), journey('J2', 'Return', { archived: true })], open: new Set(['J1']) });
    expect(labels(html)).toEqual(['Add a journey', 'Move up', 'Move down', 'Edit', 'Archive', 'Archived', 'Move up', 'Move down', 'Edit', 'Restore']);
    expect([...html.matchAll(/<button[^>]*disabled=""[^>]*aria-label="([^"]*)"|<button[^>]*aria-label="([^"]*)"[^>]*disabled=""/g)].map((m) => m[1] ?? m[2])).toEqual(['Move up', 'Move down', 'Move up', 'Move down']);
    // Only the opened one shows its body, here the note that it has none, and who changed it last.
    expect(html.match(/No steps written yet/g)).toHaveLength(1);
    expect(html).toContain('Last updated by you');
    expect(html).not.toContain('No journeys yet');
  });

  it('swaps a row for its form while it is edited, and hides the add button while any form is open', () => {
    const editing = render({ items: [journey('J1', 'Buy'), journey('J2', 'Return')], editing: 'J1' });
    expect(editing).toContain('value="Buy"');
    expect(labels(editing)).toEqual(['Move up', 'Move down', 'Edit', 'Archive']);
    const adding = render({ items: [journey('J1', 'Buy')], editing: 'new' });
    expect(adding.match(/<form/g)).toHaveLength(1);
    expect(labels(adding)).not.toContain('Add a journey');
    // An empty list being added to shows the form instead of the empty note.
    expect(render({ items: [], editing: 'new' })).not.toContain('No journeys yet');
  });

  it('shows under each journey in use what it is measured by, with the counts, and what is tied to none', () => {
    const metrics = { 'since-review': { opportunities: 15, uses: 12 }, 'draft-match': { opportunities: 0, uses: 0 }, 'new-investigation': { opportunities: 3, uses: 1 }, 'markdown-export': { opportunities: 2, uses: 2 }, 'answer-day': { opportunities: 0, uses: 0 }, 'request-result': { opportunities: 0, uses: 0 } };
    const items = [journey('J1', 'Buy', { metrics: ['since-review', 'draft-match', 'markdown-export', 'gone'] }), journey('J2', 'Return'), journey('J3', 'Old', { archived: true, metrics: ['new-investigation'] })];
    const html = render({ items, metrics });
    expect(html).toContain('Changes reviewed<span class="journey-metric-value">used 12 of 15 chances</span>');
    expect(html).toContain('Draft matches<span class="journey-metric-value">no chances yet</span>');
    expect(html).toContain('Unknown metric “gone”');
    expect(html.match(/Not measured yet/g)).toHaveLength(1);
    // An archived journey measures nothing: its metric counts as tied to none.
    expect(html).toContain('Not tied to a journey: New investigations from overview');
    expect(untied(items)).toEqual(['new-investigation', 'answer-day', 'request-result']);
    // Without the report the names still show; with every metric tied, or no journey in use, the note goes.
    expect(render({ items })).toContain('Changes reviewed<span class="journey-metric-value">—</span>');
    expect(render({ items: [journey('J1', 'Buy', { metrics: ['since-review', 'draft-match', 'new-investigation', 'markdown-export', 'answer-day', 'request-result'] })] })).not.toContain('Not tied to a journey');
    expect(render({ items: [] })).not.toContain('Not tied to a journey');
  });

  it('offers the known metrics when editing, and a dropped one only where it is still set', () => {
    const editing = render({ items: [journey('J1', 'Buy', { metrics: ['since-review', 'gone'] }), journey('J2', 'Return')], editing: 'J1' });
    expect(editing.match(/type="checkbox"/g)).toHaveLength(7);
    expect(editing.match(/type="checkbox" checked=""/g)).toHaveLength(2);
    expect(render({ items: [journey('J1', 'Buy')], editing: 'new' }).match(/type="checkbox"/g)).toHaveLength(6);
  });

  it('shows how the list was used and a failed save together with the list', () => {
    const html = render({ items: [journey('J1', 'Buy')], failed: true, use: { reads: 2, agentWrites: 1, humanWrites: 0, inspections: 1, investigations: 3 } });
    expect(html).toContain('In this period, agent reads: 2 · edits: 1 by agents, 0 by you · included in 1 inspection. Cited in 3 investigations overall.');
    expect(html).toContain('Could not save. Please try again.');
    expect(html).toContain('Buy');
    expect(render({ items: [journey('J1', 'Buy')], use: { reads: 0, agentWrites: 0, humanWrites: 0, inspections: 0, investigations: 0 } })).not.toContain('agent reads');
  });
});
