/** Placeholder with the footprint of an album card. */
export default function AlbumCardSkeleton() {
  return (
    <div className="album-card card album-card--skeleton" aria-hidden="true">
      <div className="album-card-cover album-card-cover--skeleton" />
      <div className="album-card-info">
        <div className="album-card-skeleton-line album-card-skeleton-line--title" />
        <div className="album-card-skeleton-line album-card-skeleton-line--artist" />
      </div>
    </div>
  );
}
