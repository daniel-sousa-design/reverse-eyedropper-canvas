# Reverse Eyedropper Canvas

Pick a color and get six images that match it, from Are.na, Flickr, Wikipedia, museums and archives. Place the ones you like on a large canvas, and keep a canvas for each project.

**[Open the app](https://daniel-sousa-design.github.io/reverse-eyedropper-canvas/)**

## Credit

The idea comes from **[Reverse Eyedropper](https://jakeweber.net/reverse-eyedropper.html) by Jake Weber**, which pulls Wikipedia images out of colors. Read [the original post](https://substack.com/@readpolymathematics/note/c-413664232) and see [the original code](https://github.com/polymathematics/reverse-eyedropper). This project is a separate implementation, made for graphic design research.

## How to use it

1. Choose a color in the bar at the bottom. The color square opens a picker for the exact shade. Six images appear as cards above the bar.
2. Drag a card onto the canvas to place it. Press Esc to let go.
3. Click a card to see it large. Scroll to zoom, and drag to move around. **More like this one** keeps it and replaces the other five.
4. Open **Filters** to choose sources and narrow the search. Images fit *any* of the tags you turn on, such as *packaging* or *poster*, and you can write your own tags too. They must have *all* of your keywords, such as *burger*.

Flickr's own search is paid, so the app shows the openly licensed Flickr photos on Wikimedia Commons. Pinterest and Google Images don't allow their results inside other apps. The links in Filters open those sites with a search for your color, tags and keywords. To add an image from anywhere else, right-click the canvas, use the plus button or paste a link. An image address shows the image, a pin shows Pinterest's own card, and any other page becomes a card with its link.

| Key | Action |
| --- | --- |
| Click and drag | Move around |
| Scroll, or pinch | Zoom |
| Drag the frame in the map, bottom left | Move across the whole canvas |
| Click a result | Open it large, with the others at the sides |
| Left and right arrows, sideways scroll, or a click on a side image | Move between results in the large view |
| Shift 1 | Show everything |
| Shift click, or Shift and drag | Select several |
| Corner handles | Resize |
| Delete | Delete |
| Ctrl or Cmd + Z, Shift to redo | Undo |
| Ctrl or Cmd + D | Duplicate |

## How the matching works

The app searches the sources with your words, then reads the pixels of each preview in your browser. An image scores by how much of it looks like your color. Shades that are close count partly, using the OKLab color space, where distance follows how different two colors look.

## Where things are saved

Projects hold links, positions and sizes, never copies of images. If an image is removed at its source, it disappears from the canvas too. Without an account, projects live in your browser. The owner of the site can sign in to keep theirs online.

## Sources

| Source | Key |
| --- | --- |
| Are.na public channels, Flickr photos on Wikimedia Commons, Wikipedia and Wikimedia Commons, Art Institute of Chicago, Internet Archive | None |
| Europeana, Openverse, Pexels | Free key. Each one shows up in the app once its key is saved |
| Brand New, as cards that only link to the picture | None |

Brand New has no search for apps and its pictures can't be shown here. The `scan` function in Supabase reads its public lists and lead pictures one at a time, every 30 seconds, and keeps the link, the title and up to 32 color measurements for each, never the picture. It follows robots.txt, doesn't sign in, and stops for three days if the site refuses. To stop it for good, run `select cron.unschedule('scan')` in the Supabase SQL editor.

The keys are secrets of the `images` function in Supabase: `EUROPEANA_KEY`, `PEXELS_KEY`, `OPENVERSE_CLIENT_ID` and `OPENVERSE_CLIENT_SECRET`.

## Canvas size

Each canvas is a square of 8,000 by 8,000 pixels at 100% zoom, which is `CANVAS_SIZE` in `src/lib/geometry.ts`. A project that already has images further out gets a larger one, so nothing is lost.

## Branches

Work happens on `dev`, and every push to it publishes the live app. `main` is empty for now.

## Run it yourself

```
npm install
npm run dev
```

`npm test` runs the tests. To use your own Supabase project, apply `supabase/migrations`, deploy `supabase/functions/images`, and change the two values in `src/config.ts`. A signed-in user can only save online if their id is in `private.members`.
