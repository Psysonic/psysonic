/**
 * Mode names on their own, so the settings store can validate a stored mode
 * without importing the renderers.
 */
export type VisualizerMode = 'bars' | 'scope' | 'radial' | 'stereo';

export const VISUALIZER_MODES: VisualizerMode[] = ['bars', 'scope', 'radial', 'stereo'];
