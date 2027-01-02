import * as React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ArrowLeft } from 'lucide-react';
import { BackLink } from './BackLink';

/**
 * The navigation contract: every back action is a semantic link to a known
 * route, reachable by keyboard, and never a history mutation.
 */
describe('BackLink', () => {
  it('renders a link (not a button or div) to the given parent route', () => {
    const html = renderToStaticMarkup(
      <BackLink href="/therapist/sessions" label="Back to Sessions" />
    );

    expect(html).toContain('<a ');
    expect(html).toContain('href="/therapist/sessions"');
    expect(html).toContain('Back to Sessions');
    expect(html).not.toContain('<button');
  });

  it('accepts a custom icon and extra classes', () => {
    const html = renderToStaticMarkup(
      <BackLink href="/admin/bookings" label="Back to Bookings" icon={ArrowLeft} className="mb-6" />
    );

    expect(html).toContain('mb-6');
    expect(html).toContain('Back to Bookings');
  });
});
