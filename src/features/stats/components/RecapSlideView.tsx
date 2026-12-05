import { useId } from 'react';
import PsysonicLogo from '@/ui/PsysonicLogo';
import { AlbumCoverArtImage } from '@/cover/AlbumCoverArtImage';
import { ArtistCoverArtImage } from '@/cover/ArtistCoverArtImage';
import { coverServerScopeForServerId } from '@/cover/serverScope';
import type { RecapFact, RecapListRow, RecapSlide } from '@/features/stats/utils/recapSlides/model';
import { SLIDE_CALENDAR_LEVELS } from '@/features/stats/utils/recapSlides/tokens';

/**
 * One Rewind slide in the fixed Mocha look. Sized entirely in container units,
 * so the same component renders the full story slide and the overview thumbnails.
 */

function Brand() {
  const id = useId();
  return <PsysonicLogo className="recap-slide-brand" gradientIdSuffix={`recap-${id}`} />;
}

function Facts({ facts }: { facts: RecapFact[] }) {
  if (facts.length === 0) return null;
  return (
    <dl className="recap-slide-facts">
      {facts.map(f => (
        <div key={f.label}>
          <dt>{f.label}</dt>
          <dd>{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function List({ rows }: { rows: RecapListRow[] }) {
  if (rows.length === 0) return null;
  return (
    <ol className="recap-slide-list">
      {rows.map(r => (
        <li key={`${r.rank}-${r.name}`}>
          <span className="recap-slide-list-rank">{r.rank}</span>
          <span className="recap-slide-list-text">
            <span className="recap-slide-list-name">{r.name}</span>
            {r.secondary ? <span className="recap-slide-list-secondary">{r.secondary}</span> : null}
          </span>
          <span className="recap-slide-list-value">{r.value}</span>
        </li>
      ))}
    </ol>
  );
}

function Body({ slide }: { slide: RecapSlide }) {
  switch (slide.kind) {
    case 'intro':
      return (
        <>
          <Brand />
          <div className="recap-slide-center">
            <p className="recap-slide-kicker">{slide.kicker}</p>
            <h2 className="recap-slide-title recap-slide-title--xl">{slide.title}</h2>
            <p className="recap-slide-label">{slide.hint}</p>
          </div>
        </>
      );
    case 'time':
      return (
        <>
          <p className="recap-slide-kicker">{slide.kicker}</p>
          <div className="recap-slide-duration">
            {slide.parts.map(p => (
              <div key={p.label}>
                <span className="recap-slide-duration-value">{p.value}</span>
                <span className="recap-slide-duration-label">{p.label}</span>
              </div>
            ))}
          </div>
          <Facts facts={slide.facts} />
          {slide.funFact ? (
            <div className="recap-slide-funfact">
              <p className="recap-slide-kicker">{slide.funFact.kicker}</p>
              <p className="recap-slide-funfact-value">{slide.funFact.value}</p>
              <p className="recap-slide-label">{slide.funFact.label}</p>
            </div>
          ) : null}
        </>
      );
    case 'calendar': {
      const width = `${Math.min(100, (slide.weeks / 26) * 100)}%`;
      return (
        <>
          <p className="recap-slide-kicker">{slide.kicker}</p>
          <h2 className="recap-slide-title">{slide.title}</h2>
          {slide.since ? <p className="recap-slide-label">{slide.since}</p> : null}
          <div className="recap-slide-calendar-wrap" style={{ width }}>
            <div className="recap-slide-calendar" style={{ gridTemplateColumns: `repeat(${slide.weeks}, 1fr)` }} aria-hidden="true">
              {slide.cells.map((level, i) => (
                <i key={i} style={level < 0 ? { visibility: 'hidden' } : { background: SLIDE_CALENDAR_LEVELS[level] }} />
              ))}
            </div>
            <div className="recap-slide-calendar-months" aria-hidden="true">
              {slide.months.map(m => (
                <span key={m.column} style={{ left: `${(m.column / slide.weeks) * 100}%` }}>{m.label}</span>
              ))}
            </div>
          </div>
          {slide.lines.map(line => (
            <p key={line} className="recap-slide-line">{line}</p>
          ))}
        </>
      );
    }
    case 'persona':
      return (
        <>
          <p className="recap-slide-kicker">{slide.kicker}</p>
          <h2 className="recap-slide-title">{slide.title}</h2>
          <p className="recap-slide-label">{slide.body}</p>
          <div className="recap-slide-bottom">
            <div className="recap-slide-hours" aria-hidden="true">
              {slide.hours.map((h, i) => (
                <i
                  key={i}
                  className={slide.highlight[i] ? 'is-hl' : undefined}
                  style={{ height: `${Math.max(2, Math.round(h * 100))}%` }}
                />
              ))}
            </div>
            <div className="recap-slide-axis" aria-hidden="true">
              {slide.axis.map(a => <span key={a}>{a}</span>)}
            </div>
          </div>
        </>
      );
    case 'artist':
      return (
        <>
          <p className="recap-slide-kicker">{slide.kicker}</p>
          <div className="recap-slide-monogram" aria-hidden="true">
            {slide.monogram}
            {slide.image ? (
              <ArtistCoverArtImage
                artistId={slide.image.artistId}
                serverScope={coverServerScopeForServerId(slide.image.serverId)}
                displayCssPx={320}
                alt=""
              />
            ) : null}
          </div>
          <h2 className="recap-slide-title recap-slide-title--accent">{slide.title}</h2>
          <Facts facts={slide.facts} />
          <List rows={slide.list} />
        </>
      );
    case 'album':
      return (
        <>
          <p className="recap-slide-kicker">{slide.kicker}</p>
          <div className="recap-slide-cover">
            {slide.cover ? (
              <AlbumCoverArtImage
                albumId={slide.cover.albumId}
                coverArt={slide.cover.coverArtId}
                serverScope={slide.cover.serverId ? coverServerScopeForServerId(slide.cover.serverId) : undefined}
                displayCssPx={480}
                alt=""
              />
            ) : null}
          </div>
          <h2 className="recap-slide-title">{slide.title}</h2>
          <p className="recap-slide-label">{slide.label}</p>
        </>
      );
    case 'tracks':
      return (
        <>
          <p className="recap-slide-kicker">{slide.kicker}</p>
          <h2 className="recap-slide-title">{slide.title}</h2>
          <p className="recap-slide-label">{slide.label}</p>
          <List rows={slide.list} />
        </>
      );
    case 'genres':
      return (
        <>
          <p className="recap-slide-kicker">{slide.kicker}</p>
          <h2 className="recap-slide-title">{slide.title}</h2>
          <div className="recap-slide-bars">
            {slide.bars.map(b => (
              <div key={b.name}>
                <span className="recap-slide-bar-label">
                  <span>{b.name}</span>
                  <span>{b.value}</span>
                </span>
                <span className="recap-slide-bar-track" aria-hidden="true">
                  <span style={{ width: `${Math.round(b.fraction * 100)}%` }} />
                </span>
              </div>
            ))}
          </div>
          <p className="recap-slide-label recap-slide-label--small">{slide.caption}</p>
        </>
      );
    case 'discoveries':
      return (
        <>
          <p className="recap-slide-kicker">{slide.kicker}</p>
          {slide.value ? (
            <>
              <p className="recap-slide-huge">{slide.value}</p>
              <p className="recap-slide-label">{slide.label}</p>
            </>
          ) : null}
          <Facts facts={slide.facts} />
        </>
      );
  }
}

export default function RecapSlideView({ slide }: { slide: RecapSlide }) {
  return (
    <div className="recap-slide">
      <div className="recap-slide-inner">
        <Body slide={slide} />
        <div className="recap-slide-footer">
          <span>{slide.footerLeft}</span>
          <span>{slide.footerRight}</span>
        </div>
      </div>
    </div>
  );
}
