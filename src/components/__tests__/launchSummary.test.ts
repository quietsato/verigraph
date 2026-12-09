import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { LaunchSummary } from '../AgentPicker.tsx';
import { InlineForm } from '../InlineForm.tsx';

const render = (element: ReactElement) => renderToStaticMarkup(createElement(I18nProvider, { initialLocale: 'en', children: element }));

describe('LaunchSummary', () => {
  it('names the repository folder and the model Start will use', () => {
    const html = render(createElement(LaunchSummary, { value: { target: 'local', cwd: '/home/demo/src/checkout-api', worktree: true, model: 'opus' } }));
    expect(html).toContain('checkout-api · Opus');
  });

  it('says the path is missing when the project has none', () => {
    const html = render(createElement(LaunchSummary, { value: { target: 'local', cwd: '', worktree: true, model: 'auto' } }));
    expect(html).toContain('No path · Auto');
  });
});

describe('InlineForm details', () => {
  it('shows the summary beside the hidden options', () => {
    const html = render(
      createElement(InlineForm, {
        label: 'New investigation',
        placeholder: '',
        multiline: true,
        details: { label: 'Launch options', content: 'fields', summary: 'checkout-api · Opus' },
        onSubmit: async () => true,
        onCancel: () => {},
      }),
    );
    expect(html).toContain('ws-create-details-summary');
    expect(html).not.toContain('fields');
  });

  it('keeps the fields shown while they must be filled in', () => {
    const html = render(
      createElement(InlineForm, {
        label: 'New investigation',
        placeholder: '',
        multiline: true,
        submitDisabled: true,
        secondary: { label: 'Create only', onSubmit: async () => true },
        details: { label: 'Launch options', content: 'fields', summary: 'No path · Auto', open: true },
        onSubmit: async () => true,
        onCancel: () => {},
      }),
    );
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('fields');
    expect(html).not.toContain('ws-create-details-summary');
  });
});
