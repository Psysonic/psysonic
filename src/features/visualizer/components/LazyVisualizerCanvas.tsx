import { lazy, Suspense, type ComponentProps } from 'react';

// Every surface imports the canvas through this file. One static import
// elsewhere would pull the renderers back into the chunk loaded at startup,
// because the app shell imports the fullscreen panel.
const VisualizerCanvas = lazy(() => import('@/features/visualizer/components/VisualizerCanvas'));

/** `VisualizerCanvas`, downloaded the first time a surface mounts it. */
export default function LazyVisualizerCanvas(
  props: ComponentProps<typeof VisualizerCanvas>,
): React.ReactElement {
  return (
    <Suspense fallback={null}>
      <VisualizerCanvas {...props} />
    </Suspense>
  );
}
