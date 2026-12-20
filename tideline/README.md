# Tideline

A free, installable tide chart. Swipe the curve to move through time; the readout, moon, sun times, wind and swell follow the centered marker.

- Tides: NOAA CO-OPS predictions (6-minute curve for reference stations, high/low for subordinate ones), MLLW, feet. 3,500+ US stations, searchable or nearest-to-you.
- Wind, air temp, swell, sea temperature: Open-Meteo (free, no key, non-commercial use).
- Works offline: the app itself is cached by `sw.js`, and tides for the months you've viewed plus the next few months for your station are saved on the phone.
- Pinch or ctrl+scroll to zoom; +/− buttons show on computers.

Live at https://aradziev.github.io/tideline/ — open in Chrome on Android → ⋮ → Install app.

Updating: change files and push. Bump `CACHE` in `sw.js` (and the `?v=` on `app.js` in index.html) so installed copies pick up the new version.

Not for navigation.
