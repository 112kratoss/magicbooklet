# Third-party notices

Packages installed from npm carry their own licence files in `node_modules` and are not listed here, with one exception: Mediabunny, whose licence is not one of the permissive ones the rest carry. No code written by other people is kept inside this repository's source tree.

## Mediabunny (the video editor's files)

- **What:** the `mediabunny` npm package, pinned at `1.66.8`, by Vanilagy (https://mediabunny.dev, https://github.com/Vanilagy/mediabunny). The video editor uses it to read the pictures and the sound of a clip and to write a finished film into an MP4.
- **How it is used:** unmodified, as a dependency. No file of it is copied into this repository or changed. In the browser it is imported by one file, `src/lib/video-edit-media.ts`, which is fetched only when a file is opened or a film is made; on the server by `src/lib/video-edit-film-files.ts` and `src/lib/video-edit-film-sources.ts` (`src/__tests__/video-edit-lazy-boundary.test.ts`).
- **Licence:** the Mozilla Public License 2.0 (`node_modules/mediabunny/LICENSE`). Its source is public at the address above. A change to one of its files, if one is ever made, would have to be published under the same licence; code of ours that only imports it is not covered.
