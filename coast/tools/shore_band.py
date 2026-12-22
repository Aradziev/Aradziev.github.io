"""Builds coast/shore-band.webp: where SD3D may tint the tide zone as sand/rock.

The tide zone is ground between the map's zero (about low tide) and the average high tide. On the open coast and in the
bays that ground is beach or reef that dries out. In rivers and lagoons the elevation data holds the water's surface at the
same heights, so tinting there would turn water into sand. This marks a band along water that is really open to the sea:

  1. sea  = seafloor below zero (zoom 13 elevation tiles, ~8 m per pixel)
  2. drop anything reached only through a gap narrower than ~80 m (lagoon and river mouths)
  3. band = tide ground within ~130 m of what's left, fading out by ~210 m (the widest tide zones here are ~120 m). Distance
     is measured over sea and tide ground, never across land, so a lagoon right behind the beach stays out

Output: greyscale, 0 = never tint, 255 = tint; Web Mercator, ~32 m per pixel, position printed below and used in index.html.
Run from the site's root:  python3 coast/tools/shore_band.py
"""
import glob, numpy as np
from PIL import Image
from scipy import ndimage as nd
Z, HIGH = 13, 1.56
fs = [(int(f.split('/')[-2]), int(f.split('/')[-1][:-5]), f) for f in glob.glob('depth/t/dem/%d/*/*.webp' % Z)]
x0, x1 = min(f[0] for f in fs), max(f[0] for f in fs); y0, y1 = min(f[1] for f in fs), max(f[1] for f in fs)
E = np.full(((y1 - y0 + 1) * 512, (x1 - x0 + 1) * 512), np.nan, np.float32)
for x, y, f in fs:
    a = np.asarray(Image.open(f).convert('RGBA')).astype(np.float32)
    e = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768; e[a[..., 3] < 128] = np.nan
    E[(y - y0) * 512:(y - y0 + 1) * 512, (x - x0) * 512:(x - x0 + 1) * 512] = e
m = 40075016.686 * np.cos(np.radians(32.95)) / 2 ** Z / 512                       # metres per pixel
sea = E < 0
core = nd.distance_transform_edt(sea) * m > 40                                      # at least 40 m from any shore
lab, n = nd.label(core); big = np.argmax(np.bincount(lab.ravel())[1:]) + 1          # the open sea (and bays joined to it)
opened = (nd.distance_transform_edt(lab != big) * m <= 45) & sea                    # grow back out to the shore
wet = E < HIGH + 0.2                                                                 # ground the tide can reach (or sea)
d = np.where(opened, 0, 9999).astype(np.float32); front = opened.copy()
for k in range(1, int(210 / m) + 2):                                                # walk inland one pixel at a time
    front = nd.binary_dilation(front, nd.generate_binary_structure(2, 1 + k % 2)) & wet; new = front & (d > 9000)
    d[new] = k * m * 1.1                                                            # alternating + and x steps: ~10% short on average
band = np.clip((210 - d) / 80, 0, 1)
band = nd.grey_dilation(band, size=(9, 9))                                          # ~32 m of slack so thin strips keep full strength
if __name__ == '__main__':
    tide = (E > -0.3) & (E < HIGH); print('m/px %.2f | tide ground inside the band: %.0f%%' % (m, 100 * (tide & (band > 0.5)).sum() / tide.sum()))
    s = band[:band.shape[0] // 4 * 4, :band.shape[1] // 4 * 4].reshape(band.shape[0] // 4, 4, band.shape[1] // 4, 4).mean((1, 3))
    Image.fromarray((s * 255).round().astype(np.uint8)).save('coast/shore-band.webp', lossless=True, method=6)
    print('x0,y0 (zoom %d tiles):' % Z, x0, y0, '| tiles wide/tall:', x1 - x0 + 1, y1 - y0 + 1, '| size', s.shape[::-1])
