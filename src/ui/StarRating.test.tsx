import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import StarRating from './StarRating';

vi.mock('react-i18next', async importOriginal => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key }),
}));

const star = (n: number) => screen.getAllByRole('radio')[n - 1];

describe('StarRating — value changed from outside', () => {
  beforeEach(() => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      callback(0);
      return 1;
    });
  });

  it('pulses the new star by default', async () => {
    const { rerender } = render(<StarRating value={0} onChange={() => {}} />);
    rerender(<StarRating value={4} onChange={() => {}} />);
    await waitFor(() => expect(star(4)).toHaveClass('star--pulse'));
  });

  it('fills the stars without a pulse when the value was only loaded', () => {
    const { rerender } = render(<StarRating value={0} onChange={() => {}} animateValueChange={false} />);
    rerender(<StarRating value={4} onChange={() => {}} animateValueChange={false} />);
    expect(star(4)).toHaveClass('filled');
    expect(star(4)).not.toHaveClass('star--pulse');
  });
});
