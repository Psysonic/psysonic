import React from 'react';
import AlbumCardSkeleton from '@/features/album/components/AlbumCardSkeleton';

type AlbumBrowseGridSkeletonProps = {
  slotCount?: number;
};

/** Placeholder album grid while the first scoped SQL page loads. */
export default function AlbumBrowseGridSkeleton({
  slotCount = 12,
}: AlbumBrowseGridSkeletonProps): React.JSX.Element {
  const slots = Array.from({ length: slotCount }, (_, i) => i);
  return (
    <div className="album-grid-wrap" aria-busy="true" aria-label="Loading albums">
      {slots.map(i => <AlbumCardSkeleton key={i} />)}
    </div>
  );
}
