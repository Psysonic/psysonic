import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '@/test/helpers/renderWithProviders';
import { AboutPsysonicBrandHeader } from '@/features/settings/components/AboutPsysonicLol';
import { PSYSONIC_SLOGAN } from '@/config/brand';

describe('AboutPsysonicBrandHeader', () => {
  it('shows the slogan between the app name and the version line', () => {
    renderWithProviders(<AboutPsysonicBrandHeader appVersion="1.2.3" aboutVersionLabel="Version" />);

    const name = screen.getByText('Psysonic');
    const motto = screen.getByText(PSYSONIC_SLOGAN);
    const version = screen.getByText('Version 1.2.3');

    expect(motto).toHaveClass('settings-about-motto');
    expect(name.compareDocumentPosition(motto) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(motto.compareDocumentPosition(version) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps the slogan in English, as a fixed brand string', () => {
    expect(PSYSONIC_SLOGAN).toBe('Unleash Your Music');
  });
});
