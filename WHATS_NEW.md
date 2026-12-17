# What's New

User-facing release highlights for the in-app **What's New** screen. Maintainers refresh the
current line before promoting to `next` / `release`. Technical details and PR credits stay in
`CHANGELOG.md`.

Within each section, order by **user impact** (most noticeable first) — not PR merge order.
`CHANGELOG.md` keeps strict PR order inside Added / Changed / Fixed.


## [1.58.0]

## Highlights

### AutoDJ — gapless album playback

- Turn on **Gapless album playback** under **Settings → Audio → Track transitions → AutoDJ** to preserve the original joins between consecutive tracks on an album. This also works for part of an album in your queue; AutoDJ handles the other transitions as usual.

### Linux — smoother theme animations on NVIDIA Wayland

- On supported setups, try **Accelerated graphics on NVIDIA Wayland (Alpha)** under **Settings → System → Linux rendering**. It is off by default. After restarting, save within 15 seconds of the trial dialog appearing to keep acceleration; otherwise Psysonic restarts in compatibility mode.
- If Psysonic won't open, run `psysonic --reset-nvidia-wayland-renderer` to restore the default renderer.

## Improved

- Browsing **Album Artists** and **Tracks** is faster with multiple servers selected. **Mainstage** and **Favorites** can show results while a slower server is still responding.

## Fixed

### Playback and audio

- Hi-Res Gapless playback no longer stutters near the end of a song while preparing the next track.

## [1.57.0]

## Highlights

### Hub — play on your other devices

- Connect Psysonic to a hub you host yourself ([Psysonic Hub](https://github.com/Psysonic/psysonic-hub#quick-start), a small Docker container you install separately on your own server or NAS) and your devices see each other. Pick one under **Play on** in the player bar, the fullscreen player or the mini player, and playback moves there with the queue and the position.
- The other devices become remotes: play, skip, seek, volume and queue edits go to the device that plays. The hub's web page works as a remote too.
- Set it up under **Settings → Integrations → Realtime hub** with the hub's address and token; it is off by default. **Hub control** lets a device play on its own while still showing what the others play, and the hub can keep playback, lyrics, appearance, equalizer and key binding settings the same on every device.
- An address typed without `http://` or `https://` connects encrypted unless it is on your local network. Your music server's credentials never leave the device.

### Track tables — resize and arrange columns

- Drag a divider to resize just that column, double-click it to fit its contents, or drag a column header into a new position.
- Right-click the header to show or hide columns, fit all columns or reset the layout. Wide tables gain a horizontal scrollbar, and their headers stay visible while scrolling down.
- The same controls work throughout the app, including albums, playlists, favourites and search, with keyboard controls for sorting, moving and resizing columns.

### Fullscreen player — Minimal Enhanced, and the artist photo on demand

- **Minimal Enhanced** joins Minimal, Immersive and Prism: cover, title, artist, rating and "Next" sit in one band in the middle of the screen with the visualizer beside them, and synced lyrics take the visualizer's place. Waveform and controls share one bar at the bottom.
- **Settings → Appearance → Fullscreen player style** can now turn off the artist photo behind the player for every style; the background then follows your theme.

### Scrobbling and Private mode in one menu

- The scrobble button in the player bar opens one menu with your Last.fm (or other) account and its status, the **Private mode** switch, how much of the song you have heard with a mark where it scrobbles, and **Force scrobble**.
- The top bar is lighter: the Private mode mask and the account indicator live in that menu now. The button shows the mask while Private mode is on and a red dot when the account needs to sign in again.
- The scrobble button is always shown, so the **Manual force scrobble** setting is gone. Nothing is sent unless you click Force scrobble.

### Missing artist info filled in from Last.fm

- Navidrome 0.65 no longer fetches artist info from Last.fm by default, so many artist pages lost their bio. When your server has no bio or no similar artists, Psysonic can load them from Last.fm in your app language. Info your server has is never replaced, and nothing is written to your server.
- Turn it on under **Settings → Integrations → Music Network → Fill in missing artist info**. It is on by default when a Last.fm account is connected, but no account is needed. Filled-in sections carry a small mark.
- Links into the settings now open the right section and make the setting flash so it is easy to find.

### Lyrics — text size and pronunciation first

- **Settings → Lyrics → Lyrics size** scales lyrics in the panel and fullscreen player from 50% to 200%. **Ctrl/⌘ + plus or minus** changes it, **Ctrl/⌘ + 0** resets it, and the small percentage in the lyrics supports the mouse wheel.
- **Pronunciation as the primary line** puts pronunciation or romaji first and larger, with the original text underneath.

### Choose which album year you see

- Show the original year, reissue year or both on album cards and headers, album tables and Home rows. Choose beside the album sorting on artist pages or under **Settings → Appearance**; both use the same setting.
- Original year is the default. Dates come from Navidrome and fill in with the next library check after updating; missing dates keep their previous display. Sorting albums by year is unchanged.

### Discord — song progress and better covers

- Rich Presence shows the song's progress and updates when you seek. **Cover art source → Follow in-app sources** can show the external covers your server uses instead of the Psysonic icon, and failed cover lookups are retried sooner.
- The member-list status shows the artist, and the profile card reads **Listening to Psysonic** with the title and artist below. Untouched templates switch automatically; templates you edited stay as they are.

### Continue listening — remove what you are done with

- Hover a card in **Continue listening** on Mainstage and click the **X** to remove that album or playlist, or use **Clear** to empty the row. The notice that follows has an **Undo** button.

### Sonosphere scrobbling

- **Settings → Integrations → Music Network** adds Sonosphere, a Last.fm-compatible scrobbling service. Enter the API key and shared secret from your Sonosphere account, then authorize Psysonic in your browser.

### Mini player — back to its compact size

- A new button in the mini player's title bar puts it back to its compact size in the bottom-right corner, for when a window manager such as PowerToys FancyZones opened it in a large zone.
- The mini player stays clear of the taskbar wherever it is docked.

### Back and forward from the header

- Header arrows revisit pages, with **Alt+← / Alt+→** or **⌘[ / ⌘]** on macOS. Change the shortcuts under **Settings → Input**; existing assignments keep priority.
- **Settings → Appearance → Show back / forward buttons in the header** can hide the arrows without disabling the shortcuts.

### New Releases — share your recent additions

- The image button in **New Releases** saves albums added since a chosen date as PNG images in a compact, two-column catalog. **Ctrl+Shift+Alt+N** opens the same dialog.
- Choose a light or dark style; the dialog shows the album count, number of images and destination. Text in the images follows your app language.
- Hide the button under **Settings → Personalisation → New Releases**.

### Record label in the album header

- The info line under an album's title ends with its record label; click it to see more albums from that label. Psysonic now reads the label from the album's songs, so most albums show one.

### Full Wave seekbar

- **Settings → Appearance → Seekbar Style** gains **Full Wave**: the played portion becomes a gently moving wave while the rest stays flat. Pulse Wave is unchanged.

### Song Info — channels and speaker layouts

- Song Info shows the channel count your server reports. While the original file plays, supported FLAC, WAV and Vorbis files can show a verified speaker layout such as **5.1**.

### Choose Orbit reshuffling before you start

- The Orbit start dialog offers **Automatic reshuffle**, off by default, and remembers your choice for next time. You can still change it in the session settings while listening.

### Subsonic proxies with a streaming catalogue

- Streaming albums and artists from a Subsonic proxy in front of your server show up in search with the local index on, their pages open and their covers load.
- Skipping no longer jumps back to the first track after the proxy downloads a song, and adding its streaming tracks to a playlist no longer times out.
- Orbit guests can suggest the proxy's streaming tracks, and the host gets them within seconds.

## Improved

- Tour dates are gone: Bandsintown no longer provides them to apps like Psysonic. The tour card, the tour section in the queue's info tab and its setting are removed, and Psysonic no longer contacts Bandsintown. A saved Now Playing layout keeps its other cards.
- Large album and playlist pages settle much faster: covers that finish loading no longer make every cover on screen redraw. A big playlist that took about 30 seconds now settles in about a second and a half.
- The Playlists page no longer downloads every playlist's songs on each visit, so it opens faster.
- **Settings → System → About** shows the motto “Unleash Your Music” under the app name.
- The Italian translation has been rewritten from the English text. Wording has changed throughout; corrections from Italian speakers are welcome.

## Fixed

### Playback and audio

- **Linux:** Native Hi-Res playback no longer runs at half speed with rhythmic gaps on affected PipeWire setups.
- Seeking works again when your server sits behind a reverse proxy that compresses responses, such as Traefik with a global compression rule.
- Repeated AutoDJ crossfades no longer leave the seekbar and synchronised lyrics ahead of the music or trigger the next transition too early.
- Gapless playlists continue after tracks with trimmed encoder padding, including affected AAC/M4A files. Pausing after a gapless transition also keeps the mini player's progress bar at the correct position.
- A song that cannot play shows its error once, in the “Couldn’t play” dialog, instead of stacking extra notifications.
- A finished queue no longer flashes the seekbar or repeatedly reloads its last track.
- **Linux:** With the visualizer's **Colours** set to **Album art**, it follows the cover again instead of the theme colour.

### Offline, Now Playing, and Navidrome

- Album pages show track ratings set in other apps, such as a phone client or the Navidrome web UI.
- Restoring a queue saved by another client no longer overwrites the Continue listening point of the album or playlist you were in.
- Editing a smart playlist retains the album rules and refresh delay added in **Navidrome 0.64**. If an earlier edit dropped rules, check the playlist and add those rules again.
- Song Info loads for downloaded and cached tracks when the server is reachable; it remains unavailable offline.
- Artist pages use the server's Top Songs ranking with all libraries selected, instead of falling back to your own most-played tracks.
- Servers other than Navidrome, such as MusicTagWeb, no longer get stuck behind a false migration notice.

### Themes and integrations

- Songs with several artists scrobble to Last.fm, Libre.fm, Rocksky, GNU FM and Maloja's Audioscrobbler API under the main artist. Songs loved earlier under such a combined name show as not loved, and older scrobbles keep the combined name.
- Servers behind header-auth gates such as Pangolin or Cloudflare Access can be paired with a local address again, including a local address behind a reverse proxy that is strict about CORS.
- Server setup rejects incorrect Bandcamp credentials instead of saving an unusable connection. Login and server forms also warn about leading or trailing password spaces without changing the password.

### Browse and library

- Albums and Artists update in place after a background sync instead of emptying and sending you back to the top.
- Featured-artist links open that artist's own page and albums, rather than a mixed page or an error.
- Originals and reissues tagged with the same original year remain separate when Navidrome reports their different release years. Libraries read through the Subsonic API still rely on the year tag; album groups rebuild once after updating.
- Album covers recover after retagging: old server placeholders are checked again after 30 minutes, and an album's own cover takes priority over an earlier external image on its page.
- Non-square covers and playlist cards stay sharp in grids. Existing cached covers are redrawn once in the background from local copies, including while offline.
- The Composers view lists composers for Navidrome libraries synced through Navidrome's own API instead of showing none. The list rebuilds once on the next start.

### Other

- In windows narrower than 800 px, a long song title no longer pushes the top bar buttons and playback controls off screen.
- Device Sync lists tracks skipped because of filename conflicts, the track keeping each file and its path. An occupied destination path is identified correctly instead of being blamed on two tracks.
- Radio station cards show a play button and use a radio icon when artwork is missing, instead of cast icons.
- **Linux:** Media widgets can find Psysonic's icon instead of showing a generic or blank one.

## Under the hood

- Artist biographies and album notes from the server are filtered more strictly, and their links open in your browser. The app window can only read and write files in its own data folder and in files you pick.
- Theme imports, backups, network redirects, the in-app updater and the page router gain security fixes.
- The Mainstage banner pauses while it is out of view, so scrolling does less background work.
