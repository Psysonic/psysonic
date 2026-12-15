import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

const loaded = vi.hoisted(() => vi.fn());
vi.mock('@/features/visualizer/components/VisualizerCanvas', () => {
  loaded();
  return { default: ({ className }: { className?: string }) => <canvas data-testid="viz" className={className} /> };
});

it('loads the canvas on first mount, not with the feature barrel', async () => {
  await import('@/features/visualizer');
  expect(loaded).not.toHaveBeenCalled();

  const { default: LazyVisualizerCanvas } = await import('./LazyVisualizerCanvas');
  render(<LazyVisualizerCanvas artUrl="" artKey="" className="passed-through" />);
  expect(await screen.findByTestId('viz')).toHaveClass('passed-through');
  expect(loaded).toHaveBeenCalledOnce();
});
