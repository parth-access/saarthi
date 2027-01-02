import * as React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Footer } from './Footer';

/**
 * The footer is the most-crawled surface on the site, so it must not advertise
 * the admin console. Removing the link is a public-surface cleanup only: the
 * route, its authorization and the admin navigation are untouched.
 */
describe('public footer', () => {
  it('keeps the public quick links and legal pages', () => {
    const html = renderToStaticMarkup(<Footer />);

    for (const href of ['/book', '/therapists', '/therapists/dravina', '/about', '/vision', '/contact', '/privacy', '/terms']) {
      expect(html).toContain(`href="${href}"`);
    }
    expect(html).toContain('Privacy Policy');
    expect(html).toContain('Terms of Service');
  });

  it('says it is not an emergency service and gives the crisis helplines', () => {
    const html = renderToStaticMarkup(<Footer />);
    expect(html).toContain('Saarthi is not an emergency service.');
    for (const tel of ['tel:14416', 'tel:18008914416', 'tel:112']) expect(html).toContain(`href="${tel}"`);
  });

  it('states the government and MSME registration', () => {
    expect(renderToStaticMarkup(<Footer />)).toContain('Govt. Registered | MSME');
  });
});
