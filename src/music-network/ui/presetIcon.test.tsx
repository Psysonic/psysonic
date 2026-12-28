import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { renderPresetIcon } from './presetIcon';
import { getPreset } from '../registry/presetRegistry';

describe('renderPresetIcon', () => {
  it('draws the Sonosphere planet mark for the Sonosphere preset', () => {
    const icon = getPreset('sonosphere')?.manifest.icon;
    expect(icon).toBe('sonosphere');
    const { container } = render(<>{renderPresetIcon(icon!, 20)}</>);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('viewBox')).toBe('0 0 40 40');
    expect(svg?.getAttribute('width')).toBe('20');
    expect(svg?.querySelectorAll('mask')).toHaveLength(2);
  });

  it('gives every Sonosphere icon its own mask ids, so two icons on a page do not share one', () => {
    const { container } = render(<>{renderPresetIcon('sonosphere')}{renderPresetIcon('sonosphere')}</>);
    const ids = Array.from(container.querySelectorAll('mask')).map(m => m.id);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    for (const id of ids) expect(id).toMatch(/^[a-zA-Z0-9_-]+$/);
    for (const el of Array.from(container.querySelectorAll('[mask]'))) {
      const ref = el.getAttribute('mask')?.match(/^url\(#(.+)\)$/)?.[1];
      expect(ids).toContain(ref);
    }
  });

  it('draws the five bars of the Earlog mark for the Earlog preset', () => {
    const icon = getPreset('earlog')?.manifest.icon;
    expect(icon).toBe('earlog');
    const { container } = render(<>{renderPresetIcon(icon!, 20)}</>);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('width')).toBe('20');
    expect(svg?.getAttribute('fill')).toBe('currentColor');
    expect(svg?.querySelectorAll('rect')).toHaveLength(5);
  });

  it('draws the Playtrail mark for the Playtrail preset', () => {
    const icon = getPreset('playtrail')?.manifest.icon;
    expect(icon).toBe('playtrail');
    const { container } = render(<>{renderPresetIcon(icon!, 20)}</>);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('width')).toBe('20');
    expect(svg?.getAttribute('stroke')).toBe('currentColor');
    expect(svg?.querySelectorAll('path')).toHaveLength(1);
  });

  it('keeps the generic globe for custom servers', () => {
    const { container } = render(<>{renderPresetIcon('custom')}</>);
    expect(container.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(container.querySelector('mask')).toBeNull();
  });
});
