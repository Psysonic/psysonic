import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it } from 'vitest';
import { ScrobbleExclusionMenuItem } from '@/features/contextMenu/components/ScrobbleExclusionMenuItem';
import { isScrobbleExcluded, useScrobbleExclusionStore } from '@/store/scrobbleExclusionStore';
import { renderWithProviders } from '@/test/helpers/renderWithProviders';
import { ScrobbleExclusionsGroup } from './ScrobbleExclusionsGroup';

beforeEach(() => useScrobbleExclusionStore.setState({ artists: [], alsoOnServer: false }));

it('excludes an artist from the menu and takes it back in the list', async () => {
  renderWithProviders(
    <>
      <ScrobbleExclusionMenuItem artistName="Band" handleAction={action => action()} />
      <ScrobbleExclusionsGroup />
    </>,
  );
  await userEvent.click(screen.getByText('Don’t Scrobble'));
  expect(isScrobbleExcluded({ artist: 'Band' })).toBe(true);
  expect(screen.getByRole('listitem')).toHaveTextContent('Band');

  await userEvent.click(screen.getByRole('button', { name: 'Scrobble Again: Band' }));
  expect(isScrobbleExcluded({ artist: 'Band' })).toBe(false);
  expect(screen.queryByRole('listitem')).toBeNull();
  expect(screen.getByText('Don’t Scrobble')).toBeInTheDocument();

  await userEvent.click(screen.getByRole('checkbox'));
  expect(useScrobbleExclusionStore.getState().alsoOnServer).toBe(true);
});
