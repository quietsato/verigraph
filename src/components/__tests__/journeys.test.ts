import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { journeyTitles, replaceJourneys, saveJourney, type Journey, type ProjectJourneys } from '../../domain/journeys.ts';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { JourneysView, moved, type JourneysViewProps } from '../Journeys.tsx';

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

  it('shows how the list was used and a failed save together with the list', () => {
    const html = render({ items: [journey('J1', 'Buy')], failed: true, use: { reads: 2, agentWrites: 1, humanWrites: 0, investigations: 3 } });
    expect(html).toContain('In this period, agent reads: 2 · edits: 1 by agents, 0 by you. Cited in 3 investigations overall.');
    expect(html).toContain('Could not save. Please try again.');
    expect(html).toContain('Buy');
    expect(render({ items: [journey('J1', 'Buy')], use: { reads: 0, agentWrites: 0, humanWrites: 0, investigations: 0 } })).not.toContain('agent reads');
  });
});
