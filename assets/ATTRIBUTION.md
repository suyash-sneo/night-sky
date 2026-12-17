# Milky Way photography

**ESO/S. Brunier** photographed the all-sky panorama used in Interactive Cosmos. The image is [The Milky Way panorama (eso0932a)](https://www.eso.org/public/images/eso0932a/), published by the European Southern Observatory on September 14, 2009. We downloaded ESO’s [6000 × 3000 large JPEG](https://cdn.eso.org/images/large/eso0932a.jpg) on December 16, 2026.

ESO links this image to its [usage terms](https://www.eso.org/public/outreach/copyright/), including credit and modification disclosures. The publicly distributed image carries the [Creative Commons Attribution 4.0 International license](https://creativecommons.org/licenses/by/4.0/). ESO reserves the unpublished 800-megapixel original.

The bundled copy is resized to 4096 × 2048 and recompressed with metadata removed. The renderer adjusts the orientation and brightness and overlays simulated stars and effects. The original attribution also appears in the settings panel.

To recreate the asset from the repository root with ImageMagick installed, run

```sh
curl -fsSL https://cdn.eso.org/images/large/eso0932a.jpg -o /tmp/cosmos-original.jpg
magick /tmp/cosmos-original.jpg -resize 4096x2048 -strip -sampling-factor 4:4:4 -quality 90 public/assets/milky-way.jpg
```

Bundled file SHA-256 is `0ca7547cdc6c9b3d616da1970659232da70dc62a2dcafcb7c921fd15ade095b9`.
