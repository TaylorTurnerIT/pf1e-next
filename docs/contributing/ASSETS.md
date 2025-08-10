# Assets

Graphics, icons, sounds, etc.

## Existing

### Font Awesome

_Foundry VTT_ bundles itself with [Font Awesome v6](https://fontawesome.com/v6/search?ic=free). Only _free_ icons are available for the system use however, we do not have a general license for _Pro_ icon use.

### RPG Awesome

The system bundles latest [RPG Awesome](https://nagoshiashumari.github.io/Rpg-Awesome/), all of its icons are freely available for use.

### Images bundled by Foundry VTT

Actual graphics bundled by _Foundry VTT_ found in their `icons` folder are free to use in this project.

## New Assets

New assets _MUST be credited_ in [CREDITS.md](../../CREDITS.md) or any other appropriate documentation file.

Icons meant for use with items should not be excessively large. We only display item icons at about 64×64 pixels size, so 512×512 sized icons are completely overblown and cause unnecessary data transfer for what they are.

Good compression of assets is desirable, using `webp` for example for images with appropriate settings can result in very well compressed images with no noticeable quality loss. However `png` can in some cases outperform `webp` so there's no singular format that must be used. Similarly `svg` is an excellent format that scales to any size with zero artefacting.

Assets with noticeable artefacting are not desirable to be added no matter how good they otherwise are.

### SVG image issues

SVG images must contain standard sizing properties such as `width="512" height="512"` in the `<svg>` element. Seemingly many outlets of free SVG images only include sizing in `style` property but that is not correct for SVGs. This can be manually fixed. Chrome can deduce the size from style or other data, but this doesn't help other supported browsers.
