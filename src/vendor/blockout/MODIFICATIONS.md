# Modifications

This distribution is derived from Blockout by Sam Wasserman and retains the
original `LICENSE`, `NOTICE`, credits, and citation metadata.

Frozen upstream base: `6a85105101a0504e38c330b0caae010c957b2321`.

Portable desktop work added in 2026, contributed by
**Gumbii Digital** ([github.com/GumbiiDigital](https://github.com/GumbiiDigital)):

- Windows 11 x64 packaging with a per-user NSIS installer and native window chrome.
- Portable project-relative paths, Windows-safe filenames, and cross-platform UI labels.
- Shared platform configuration and FFmpeg discovery with deterministic asset checks.
- Versioned local-control discovery compatible with existing unversioned descriptors.
- Process-tree-aware export cancellation and cross-platform FFmpeg concat files.
- Windows/macOS/Linux CI, packaging provenance, third-party notices, and SBOM generation.

Downstream distributors should append their own branding and behavioral changes
to this file rather than replacing the original attribution.

Every upstream file changed by this port and capable of carrying comments has
a prominent first-lines notice pointing back to this manifest. The following
changed structured/generated files cannot accept comments without invalidating
their format, so this manifest is their file-level change notice:

- `package.json`
- `package-lock.json`
- `tsconfig.json`
- `tsconfig.node.json`

New binary and structured release artifacts are likewise identified here:
`build/icon.ico` and `ASSET_MANIFEST.json`. Patch inputs retain their exact
patch syntax and are documented by path under `third_party/ffmpeg/`.

A stable or commercial distribution remains gated on upstream/trademark
permission, platform code signing/notarization, a final FFmpeg/H.264
distribution review, and the ordinary complete third-party compliance review.

---

# Magic Booklet's changes

Everything above the line is upstream's `MODIFICATIONS.md`, byte for byte. This
section is ours, appended as that file asks of downstream distributors.

## Source

- Work: Blockout by Sam Wasserman (wassermanproductions.com), Apache-2.0.
- Repository: https://github.com/wassermanproductions/blockout
- Pinned commit: `3f2d0564fd575f70fc28e9bfaa7e94b05e3955d9`, taken on 2026-12-20.
- `LICENSE` and `NOTICE` in this folder are upstream's files, unchanged.

## Files taken

Twenty-two source files. The engine's twenty are at the paths they have upstream
under `src/`; the viewport's two are upstream's `src/renderer/viewport/`, here
`viewport/`:

- `engine/action-presets.ts`, `engine/assets.ts`, `engine/camera-moves.ts`,
  `engine/camera.ts`, `engine/choreography.ts`, `engine/easing.ts`,
  `engine/evaluate.ts`, `engine/gaits.ts`, `engine/ids.ts`, `engine/motions.ts`,
  `engine/path.ts`, `engine/profiles.ts`, `engine/prompt.ts`, `engine/random.ts`,
  `engine/rigs.ts`, `engine/schema.ts`, `engine/sequences.ts`,
  `engine/strings.ts`, `engine/types.ts`
- `shared/portable-paths.ts`, which `engine/schema.ts` imports
- `viewport/SceneManager.ts` and `viewport/builders.ts`, the three.js viewport:
  the class that draws a scene and plays a shot, and the code that builds every
  asset's grey-box geometry

Nothing else of upstream is in this repository: not its panels, styles or
other interface code, its exporter, its desktop shell, its control server, its
build scripts or its other `src/shared` files.

## Files changed from the pin

Fourteen of the twenty-two files are byte-identical to the pinned commit. Eight
are changed, and each says so in its first line:

- `engine/assets.ts`: one asset added to the catalogue, `person.actor`, the
  stand-in with a face ("A stand-in with a face" below); four more shapes, the
  built thing, a height read from a size by axis, and `giantPace` ("Real sizes"
  below); and the stand-ins named in "Added stand-ins". Nothing else in the file
  differs.
- `engine/camera-moves.ts`: the five moves that set no aim lock (`static-pan-across`,
  `whip-pan`, `slow-tilt-reveal`, `snap-zoom-punch`, `crash-zoom-out`) aim their keys
  where the app says, if it does (`CameraMoveContext.composedAt`), in place of 0.8 of
  the subject's height ("A lock that composes its picture" below). Nothing else in
  the file differs.
- `engine/choreography.ts`: the sixteen removed presets (below) are no longer
  named in the dance move lists `DANCE_VOCAB` and `FREEZE_MOVES`, and the dance
  style `robot` is gone from `DanceStyle`, `DANCE_VOCAB`, the style check in
  `danceRoutine` and `choreoStyles('dance')`. A routine asked for that style is
  staged as `mixed`, which is what upstream already does for a style it does
  not know. Nothing else in the file differs.
- `engine/evaluate.ts`: a leg whose arrival mark says `keepFacing` turns from one
  mark's heading to the next instead of facing the way it travels, stands
  instead of walking, and is warned of only past a running pace. A giant is held
  to a giant's pace ("Real sizes" below). Whoever stands
  still after such a leg keeps the facing they came to ("Footwork" below). A
  track's `layers` are added to the pose of whoever has them, last, after the
  marks, the boardings and the riders (`layeredJoints`, in the same file); a head
  goes no further with its layers than a neck does. A track with none is
  evaluated as before. An aim lock that says `trackComposes` aims by how much of
  its subject the frame holds, and one that does not aims as before ("A lock that
  composes its picture" below). For it `evaluate` has its first half, everyone's
  state without the camera, in `entitiesAt`, which can be asked for some of them
  alone. A track's marks are no longer sorted each time it is
  asked where somebody is: its legs are in order already, and the result is the
  same. An evaluator can take over the paths another one of the same document has
  built (the third argument of `ShotEvaluator`), and of the very same scene the
  bodies its cameras were aimed at; and `cameraOver` works a shot's camera out over
  entities that are worked out already. Neither changes a result.
  A camera may flow through its keys ("A camera that flows" below), be shaken at
  moments of the shot ("A camera shaken at a moment" below), have a mark put
  into its way that changes nothing before it ("A mark that is a part of a
  travel" below) and have a lock that composes ("A lock that composes its
  picture" below). A shot with none of them is evaluated by upstream's own lines.
- `engine/motions.ts`: sixteen dance presets removed, whole object literals
  and nothing else. The 178 presets that remain are unchanged and in
  upstream's order.
- `engine/types.ts`: `ActorMark.keepFacing`, the two whole-body channels named in
  the note on `joints`, `PoseBeat`, `layers` on an entity's track, and for the
  camera `ShotCamera.trackComposes`, `ShotCamera.path`, `ShotCamera.shakes` and
  `CameraShake`, `CameraMark.partOf`, `CameraTravel` and `CameraTravelEnd`; and an
  entity may have `parts` ("Real sizes" below). Nothing else in the file differs.
- `viewport/SceneManager.ts`: the viewport class, rewritten where it met
  upstream's editor. "The viewport" below says what changed and why.
- `viewport/builders.ts`: its two engine imports name the engine's files by
  relative path (`../engine/types`, `../engine/assets`) where upstream used a
  build alias (`@engine/*`), and `buildAsset` asks Magic Booklet's own shapes
  first ("Real sizes" below). In `animatePerson`, the bends upstream drew back to
  front are turned round, each by the angle it had: a sitter's hips and knees
  (the legs went out through the back of the chair), the elbows of a walk, a jog
  and a run, the raised arm of `gesture`, and the lean of a run and a crouch.
  A saved layout that uses those gaits is drawn differently from before, and so
  is one that names none of them: `engine/evaluate.ts` plays anyone between two
  marks as `walk`, also where the marks say `stand` and nobody moves. So the
  elbows of saved ready-made motions, dances and the engine's own fights are
  drawn 0.6 rad (34 degrees) from where they were, between their marks. The
  older person (`person.elderly`) stoops ahead by `baseLean` where upstream had
  them lean back by it, from 2026-12-25, and lies as flat as anyone: the stoop
  goes as the body tips over. In a layout saved before, an older person is drawn
  with their back 0.36 rad (21 degrees) further ahead, in a fight too, where
  their blows end lower than they were aimed until it is staged again; the report
  and the prompt still tell those blows as they were aimed. The notes on
  `AnimInput.overrides` give each joint the sign it is drawn with; those at the
  top of `engine/motions.ts` are upstream's and are not to be trusted for signs.
  `animatePerson` also reads two more pose channels, `bodyPitch` and `bodyLift`
  ("Footwork" below).
  `buildPerson` gives a stand-in with a face a sculpted head and a slope to the
  shoulders in place of the neck and ball, and `animatePerson` hands that head the
  pose it was given, after the joints, and whose it is (`AnimInput.who`), since no
  two people blink together. That stand-in's torso is shorter by the
  0.14 of its scale that upstream's neck and pelvis add above the catalogue's
  height, so its crown stands at that height, where a close-up is aimed. Its
  torso's capsule also ends just under the base of the neck: upstream's rises past
  it, which a ball of a head hides and a chin would sink into.
  Nothing else in the file differs.

## The viewport

`viewport/SceneManager.ts` is upstream's three.js viewport with the parts that
belonged to upstream's desktop editor taken out and four defects fixed. It went
from 2,505 lines to about 1,990.

How it is driven:

- **A host is handed in.** The constructor is `new SceneManager(canvas, host)`.
  Upstream imported a module-level store (`../store`) and an event bus
  (`../bus`); the class now reads `host.getState()`, subscribes with
  `host.subscribe()` and has no module-level state. The host's types are
  `src/lib/layout-view-host.ts`. The bus's commands became methods
  (`focusSelection`, `viewPose`).
- **It never writes the document.** Upstream edited the whole document from
  inside the renderer in eleven places. Each is gone or became one
  `host.report(gesture)`: a press that picks (`picked`), the place tool
  (`placed`), the mark tool (`markDropped`, `cameraMarkDropped`), the end of a
  gizmo drag and the drop to the ground (`moved`), a drag of the camera body
  (`cameraMoved`). `revertToDocument()` puts the visuals back when the owner of
  the document refuses a move.
- **It shows no words.** Upstream's toasts are gone: the view reports, and the
  studio's own module holds every sentence a creator reads.
- **Posing is a module beside it.** What `applyTime` did to put each stand-in
  where the evaluator says, let attached ones ride their parent and aim the
  shot's camera is `src/lib/layout-scene-pose.ts`: upstream's lines, moved (see
  "Code adapted from upstream outside this folder"), which `applyTime` calls and anything else that draws a layout can
  call too. What a drag holds still is decided in `applyTime`, as before.
- **A speaker's mouth moves.** `applyTime` hands the evaluator's state through
  `withSpokenMouths` (`src/lib/layout-face-speech.ts`), which opens the mouth of
  a stand-in with a face to the lines the shot has them say.
- **No picture from inside a head.** The scene's `onBeforeRender` leaves a sculpted
  head out while the camera of that page is inside it (`beforeHeadsAreDrawn` in
  `src/lib/layout-face-head.ts`).

Removed, because the studio does not have the feature or does it elsewhere:

- 3D scans (Gaussian splats) and the package they need, and loading a custom
  glTF model from a project folder.
- Recording a camera flight or a performance by hand, with its wheel and
  pointer-move listeners.
- Setting the lens, auto-framing, the framing presets and applying a
  camera-move preset: each wrote the document, and the studio's operations do
  that now. Duplicate, delete and select-all went with the key handler.
- The `window` keydown listener: the studio hears keys on its own root.
- The top-down diagram render, and the `window.__blockout_scene` global.

Defects fixed:

1. **Nothing could be placed once any entity had a label** (upstream issue 8).
   Two rays with no camera ran through entity roots that hold label sprites,
   and three.js throws on a sprite when the ray has no camera. Label sprites,
   time labels and mark numbers are taken out of ray tests where they are made
   (`makeUnpickable`), and both rays are given a camera as a second guard.
2. **Selection boxes reached exported frames.** The boxes around the other
   members of a multi-selection were added to the scene's root, which
   `renderFrameAt` did not hide. Every editor aid (grid, marks, paths, camera
   body, every selection box, the gizmo) now hangs under one group, hidden as
   one.
3. **The export renderer's tone mapping differed from the viewport's.** The
   viewport set ACES at 1.45 and upstream's export renderer set none. Every
   renderer is now set up by `configureRenderer` in
   `src/lib/layout-view-looks.ts`, from one table.
4. **Every edit rebuilt far too much.** An edit hands the view new objects for
   every entity, and upstream compared them by identity, so every person with
   parameters was rebuilt, every label's canvas drawn again and every mark and
   path rebuilt, on every edit anywhere. They are compared by value now
   (`src/lib/layout-view-diff.ts`): an entity is rebuilt when its asset or
   parameters change, a label when its words or colour change, the marks and
   paths when what they are drawn from changes, the lights when the
   environment changes.

Also changed:

- The shadow type is `PCFShadowMap`, named outright. three 0.187 no longer
  draws the `PCFSoftShadowMap` upstream asked for and warns on every renderer.
- three's add-ons are imported from `three/addons/*`.
- A press picks on the way up and only if it stayed put, so starting an orbit
  over a subject no longer selects it.
- A shot that does not loop stops on its last moment.
- **It draws when something changed, not every frame.** Upstream rendered at
  the display's rate whether or not anything moved. The loop still runs, but a
  frame is drawn only when the host's state changed, the view's own camera is
  moving, a shot is playing, a gizmo is hovered or dragged, or the canvas
  changed size; `requestRender()` asks for one more. The orbit controls' own
  `change` event asks too: they apply a wheel zoom inside their event handler,
  which the loop's own `update()` cannot see. An idle studio draws nothing
  (`counts.frames` stands still), which `tests/e2e/layout-studio.spec.ts`
  holds.
- **The glide after a drag is bounded by the clock.** Upstream stepped the
  orbit controls once a frame with a fixed damping factor, so a glide lasted
  by the count of frames: about a second at sixty a second, seven at ten, and
  through its tail the camera moved by less than the controls call a move for
  a few frames, then by enough, so frames were drawn at odd moments long after
  the pointer was let go (CI's software renderer drew four in 400 ms, 1.2 s
  after a drag). The loop now steps the controls through
  `src/lib/layout-view-glide.ts`: the damping is taken by the clock, and
  0.6 s after the controls' `end` event the last of the glide is applied in
  one undamped step. `atRest` says when no frame was drawn in the loop's last
  turn, none is asked for, and the camera is neither held nor gliding.
- **A drag is reported as a distance.** `moved` carries how far each subject
  was moved and turned (`dx`, `dy`, `dz`, `dRotationY`), not where it ended. A
  subject with marks is drawn where the shot has it at the playhead, which is
  not where its transform says, so only the distance is true of both, and the
  document's owner moves the transform and the marks by it.
- **It says while the gizmo is held.** `gizmoHeld` is true from the press on
  the gizmo to its release. A drag is reported when it ends, and as a distance,
  so the document's owner must not take a step back or bring one on under it:
  Undo pressed mid-drag had that distance written onto the document from
  before the step (`tests/e2e/layout-studio.spec.ts` holds it).
- **A drag the gizmo leaves standing is ended.** three's `TransformControls`
  puts its drag down only on a `pointerup` whose button is the first. A drag
  let go under another button (the browser tells the last release as that
  button's), a `pointercancel` or a lost capture stood for ever: the move was
  never reported and `gizmoHeld` stayed true until a whole new click on the
  view. The view now ends such a drag itself (`endGizmoDrag`: on a `pointerup`
  that leaves no button down, on `pointercancel` and `lostpointercapture`),
  where the hand left it, and reports it as any other. Not on the window's
  `blur`: the button is still down then, the orbit controls heard the same
  press and are only kept still by being switched off while the gizmo drags,
  and a drag ended there swung the free view round at the next move of the
  pointer. A window left in mid-drag keeps its drag, which ends at the release.
- **The clock runs while the live view stands down.** `suspendLive` stopped
  the whole loop, the clock with it. Deliver shows the clip's own clean frames
  in place of the live view and plays the shot from the same clock, so the
  loop now advances the clock first and stands down after.
- **A set is picked, never dragged.** The gizmo does not attach to an
  environment kit, and a kit in a group selection is left where it is.
- Through the shot camera, the camera's own key marks and the boxes around the
  other members of a multi-selection are not drawn: a key's mark stands where
  the camera does, and the nearest one filled a third of the frame.
- The canvas's size is kept by a `ResizeObserver`; upstream measured layout on
  every frame.
- `dispose()` frees the scene's geometries, materials and textures and gives
  the WebGL context back. Upstream disposed the renderer alone.
- `counts` totals what was built and drawn, and `onFirstFrame` fires once, for
  the page and its tests.
- The boxes around the other members of a multi-selection follow their
  subjects while a shot plays. Upstream updated only the last-picked one's.
- The device pixel ratio is read again whenever the canvas is measured, so a
  window moved to a screen of another density is drawn at that screen's.
  Upstream read it once.
- **Subjects come and go, and effects are drawn.** `src/lib/layout-effects-view.ts`
  is called when the layout changes, at the end of `applyTime`, for the scene's
  fog and at `dispose`. A subject that is not there is not drawn, picked or
  stood on. An effect is picked by its shape (`picked` with an effect), boxed,
  and dragged by the gizmo where it has a place of its own (`effectMoved`), by
  the handles that move it in Turn mode too, since it faces no way. The mark
  tool lets an effect be. The scene's light is told with its fog, for an effect's
  fog to be as dark as the night. The depth and normal passes leave effects out. A layout with neither is drawn as
  it was.
- **A transform can be held from outside the view.** `beginModal`,
  `modalSample`, `modalPivot`, `previewModal` and `endModal` let the studio's
  keys move, turn and size the selection with the pointer (G, R and S, as 3D
  tools have them; the rules are `src/lib/layout-view-modal.ts`, the session
  `src/lib/layout-studio-modal.ts`). The view only draws what it is told and
  says where the pointer's ray lands: on the level plane at the held thing's
  height, and on the upright plane through it that faces the view. While
  something is held the orbit controls and the gizmo stand down, the shot's
  pose is not applied to it, and a press picks nothing, one that was already
  down when the hold began included. Kept, the hold is
  reported as a gizmo drag is (`moved`, with each subject's size as a ratio in
  `scale`, or `cameraMoved`); put back, `revertToDocument` runs. A group is
  turned and sized about its anchor, the subject the gizmo sits on, and
  `previewModal` answers the size it drew the anchor at, as a ratio of what
  it was, which the layout's limits may have held short of the one asked for.
- `viewFrom` looks at the view's centre from the front, the back, a side or
  the top, `frameSelection` fits the selection, or every subject, into the
  free view, and `orbitBy` and `zoomBy` turn it and bring it nearer by a step,
  for the number pad. Upstream had `focusSelection` alone, which moved the
  centre and kept the distance.
- **Subjects can be put out of sight in the free view.** The host's state
  carries `hidden`, the ids of subjects the studio is not drawing in the free
  view so that what is behind them can be worked on. It is an aid and no part
  of the layout: the shot's own camera, the corner preview and
  `renderFrameAt` draw every subject as ever (`showHidden`), a hidden subject
  is not picked in the free view, and neither the gizmo nor a selection box,
  its own or a group's, is put on one. Through the shot's camera it is drawn
  and can be pressed; the host brings what is picked back into sight. A thing
  placed, or dropped to the ground, in the free view does not land on a
  hidden subject.
- The middle button turns the free view and, with Shift, slides it, as well as
  the left and the right ones. Upstream left the middle button to zoom, which
  the wheel does.
- **Through the shot's camera a press is on the picture.** `pointerNdc`
  measures a press on the letterboxed rectangle the shot is drawn in, where
  upstream measured it on the whole canvas, so a thing placed, a mark dropped
  or a subject picked in the camera's view landed beside the press; a press on
  the bars does nothing. The camera's own body is not offered to a pick made
  through that camera: it stands exactly where the camera is, a raycaster does
  not ask whether a thing is drawn, and its lens was the nearest hit of almost
  every press.
- **The corner preview's corner is the preview's.** The orientation helper is
  asked about a press only where it is drawn, which is where no corner preview
  is: upstream asked it always, and with the preview open a press on it swung
  the free view round to an axis. A press on the preview itself does nothing in
  the scene behind it (`pipRect`).
- **The selection boxes are fitted before the frame is drawn.** Upstream fitted
  them after it and drew every frame. Drawn on demand, a jump of the playhead
  left the boxes where their subjects had stood until something else caused a
  frame.
- **The flat look's handles.** `subjects()` gives every entity's root with its
  asset and its label's colour, and the ground, the sky, the sun's target and
  the aids group carry names (`SCENE_GROUND_NAME`, `SCENE_SKY_NAME`,
  `SCENE_SUN_TARGET_NAME`, `SCENE_AIDS_NAME`), all for
  `src/lib/layout-view-looks.ts`, which draws the clean frame from this scene
  and has to find them.
- **A scene's own light.** The main light takes `environment.sunColor` where a
  layout has one, else the preset's as before, and up to four lamps
  (`environment.lamps`) are drawn by `src/lib/layout-light-view.ts`, which this
  class calls when the environment changes and as time is applied. With no lamps
  no light is made. The two fields are declared beside the engine's own in
  `src/lib/layout-light.ts`, so `engine/types.ts` is as it came.

## Footwork

Upstream turns everyone to face the way they travel, so a fighter who steps back
turns their back, and it has no way to lower a body or tip it over. Magic
Booklet's fights (`src/lib/layout-fight.ts`, 2026-12-24) need both:

- A mark may say `keepFacing: true`. On the way to it the body turns the short
  way from the heading of the mark before to its own, and the legs are posed by
  `joints` alone, with no walk under them. The engine still tells a step that is
  faster than a run.
- Upstream takes the facing of somebody who stands, and whose mark says none,
  from the last way they travelled. After footwork that is the wrong way round:
  somebody knocked down, or backing off, travelled backwards. So a mark at the
  same place after footwork keeps the facing the footwork ended with, and they
  stand on the way to it, whatever they do there once the mark's time has come,
  instead of holding a stride (2026-12-25). Three things
  are drawn otherwise by it in a layout saved before, all of them for somebody at
  the place where a fight, a fall or a chase left them: the way they face there;
  their legs on the way to the first mark there; and, where that mark gives a
  facing, that they stand as the footwork left them and turn at the mark. Only the
  first mark there is put right: on the way to a second one in the same place they
  hold a stride still, as upstream has it.
- `joints` may hold `bodyPitch`, the whole body tipped about the ground it stands
  on in radians (positive: onto its back), and `bodyLift`, its height in metres
  (negative: knees bent). They are blended between marks as every joint is.

A track with none of these plays exactly as it did, which
`src/__tests__/layout-saved-playback.test.ts` holds for a fight staged before them.
The engine's own fight and foot chase (`engine/choreography.ts`) are unchanged, and
no longer used: `src/lib/layout-fight-routine.ts` and `src/lib/layout-chase.ts` are.
Nor are `choreographMotion` (`engine/sequences.ts`), whose work `src/lib/layout-motion-play.ts`
does, and six of its motions, `crawl`, `crawl-fast-military`, `slide-under`,
`slide-feet-first`, `sit-ups` and `low-sweep`: `src/lib/layout-motions-own.ts` has them.

One thing to know before writing a pose: the notes in `engine/motions.ts` say a
negative shoulder or hip raises the limb to the front. As `viewport/builders.ts`
draws it, a negative one swings it to the back, where the toes do not point.
They say a positive sideways shoulder or hip takes the limb out to its side; drawn,
it goes across the body.
The library's own file is left as it is, and so is every stored layout: a motion is
turned the right way, and put on the floor, as it is applied
(`src/lib/layout-motion-pose.ts`). A new pose follows the drawing
(`src/lib/layout-mannequin.ts`).

## A stand-in with a face

Upstream's people have a plain ball for a head. Magic Booklet adds one stand-in,
`person.actor`, whose head is sculpted and whose face moves, so that a close-up
can carry a performance (2026-12-24).

- The head is Magic Booklet's own code, `src/lib/layout-face-head.ts`: rings
  from the neck to the crown, a mouth that opens on teeth and a tongue, lids
  and brows. It is drawn by code as every asset here is: no file is loaded and
  nothing is random, so an export stays reproducible.
- A face is a layer over the marks, not a part of them, so a walk or a motion
  and a face each keep out of the other's way. Its channels are
  `src/lib/layout-face.ts`'s (`faceSmile`, `faceJaw` and ten more, each from 0
  to 1), and they reach the drawing code in the pose a joint's angle does.
- The two hooks in `viewport/builders.ts` are the whole of the change to
  upstream's drawing code, and every other asset is built as before.

## Real sizes

Upstream sizes everything by one scale. In Magic Booklet (2026-12-24) a shape
has a size by axis, kept in `params` as `sizeX`, `sizeY` and `sizeZ` in metres,
and anything may be 0.02 to 100 times its natural size:

- `entityHeight` answers `sizeY` where there is one.
- `buildAsset` first asks `src/lib/layout-models.ts`, which draws all that is
  Magic Booklet's own: a shape that has a size and the shapes upstream has not
  (`prim.sphere`, `prim.cone`, `prim.ring`, `prim.capsule`), and what "Added
  stand-ins" below names. A shape of upstream's with no size of its own is drawn
  by upstream's code as before.
- A built thing (`prim.object`, made by `build_object`) is a list of simple
  solids in `parts`, with their size together in `params`. `buildAsset` takes
  the parts as a third argument.
- The plausible speed of a person or an animal grows with it past four times
  its natural size (`giantPace`), and one that is slow for its gait is not told so.
- The viewport puts its near and far planes, and the width of the sun's shadows,
  where the scene needs them (`src/lib/layout-view-range.ts`). A scene with
  nothing larger or farther than upstream's scale allowed keeps upstream's own
  numbers. A held size may be of one side of a shape (`sizeAxis`), and a shape's
  label grows with it. In a larger scene the working grid is drawn a hundredth
  of the camera's height below the ground, because a line's own pixels lie off it
  and showed through a thin slab from far away.

`src/__tests__/layout-saved-before-sizes.test.ts` holds a layout stored before
any of this to how it was read, reported on and drawn.

## Added stand-ins

`engine/assets.ts` lists, in Magic Booklet's own blocks (2026-12-24), a crowd
(`crowd.people`), seven animals and creatures, four vehicles and three stages of
any size (`env.openGround`, `env.room`, `env.corridor`). Each is drawn by
Magic Booklet's code in `src/lib`: `layout-crowd-models.ts`,
`layout-creature-models.ts`, `layout-vehicle-models.ts` and
`layout-stage-models.ts`, all asked through `layout-models.ts`. For them
`AnimInput` has two fields more, `above` (how high the thing is, so that a
dragon flies and folds its wings when it lands) and `scale` (so that a giant's
feet are planted). A stage takes the sun's shadows itself, so the viewport's own
shadow plane goes under it. Upstream's `animal.horse` and `prop.helicopter` are
drawn as before and are not offered in the Library.

## Sets and what is looked through

From 2026-12-25 `viewport/builders.ts` draws four things otherwise than upstream,
in every layout: a goal's net is strands from the bar to the ground (it was one
flat panel that floated behind the goal), a gazebo has a railing on three sides
(it was a plate across the whole floor), the cemetery's iron fence is bars (it
was a solid board), and the shop windows of `env.downtown` lie along the shops
(they stood across the pavement on one side of the street and behind the houses
on the other). The strands and bars come from `src/lib/layout-strip-models.ts`.

`buildAsset` hands a set to `carrySetOn` (`src/lib/layout-onward-models.ts`),
which adds the rest of a street, an alley or a hallway where the entity's
`params` say how far it goes on, and returns it untouched otherwise.
`engine/assets.ts` lists one set more, `env.home`, drawn by
`src/lib/layout-home-models.ts`. Upstream's `env.houseInterior` and
`env.houseFull` are drawn as before and are not offered in the Library.

## A lock that composes its picture

Upstream's aim lock points the camera four fifths of the way up its subject,
whatever the frame holds: at the chest of somebody it is close to, and from afar
so high that their feet are cut under an empty sky. A camera that says
`trackComposes: true` beside its `trackEntityId` aims as the named shot sizes do
(2026-12-25, `composedAim` in `engine/evaluate.ts`):

- The aim is on the line from the subject's crown to their feet, and under the
  crown by `min(L / 2, max(f, 0.46 H))`: `H` is how much the frame holds from its
  top to its bottom at that distance and through that lens, `L` the length of the
  body and `f` the least it is ever under the crown: a 25th of a height, and on
  the person who has a face as far as the middle of it. So a body that fits is in
  the middle, a crown keeps a little headroom, and a face that does not fit is
  seen by its eyes and its mouth.
  From a side those are well in front of the middle of the head: the aim goes over
  to them as the narrower side of the frame gets too small for all of the head.
  Of a car, or anything else that reaches further than a metre and is longer than it
  is tall (a giant or a tree is not), `H` is measured
  halfway to its near end, or it would lose its roof, and `f` is a fifth of its
  height: the top of a plane is its fin, with the sky under it, so nothing that long
  is aimed at higher than upstream's lock would.
- Crown, feet and face are those of the body as it is drawn, in every gait and pose,
  a step at its highest (`drawnEnds`): the proportions of `viewport/builders.ts`
  a second time, which `src/__tests__/layout-camera-lock.test.ts` holds to it.
- The body is read every 0.15 s of the shot, and the aim goes along a smooth curve
  by those readings; by every fourth of them where the frame has room around the
  body. It depends on the time asked for and on nothing before it. Before the shot
  and after its end they go on as they went, so that whoever runs through a cut is
  not left behind before it. What is driven, and whoever rides it, has no steps to
  smooth and is followed exactly.
- Right over its subject or under it, a camera keeps the pan of its own keys, and the
  picture turns round as it passes. In a frame taller than it is wide they get to 0.9
  of the way to its side for a few frames then. A turn begun nearer to the middle
  would keep them from there only by going too fast to be seen as one.

`src/lib/layout-ops.ts` says it of every lock it sets. A lock stored without it
aims as it did, which `src/__tests__/layout-saved-playback.test.ts` holds.

A key that is written to look at somebody without a lock, by hand (`lookAt`) or by
one of the five moves that set none, gets the pan and tilt a lock would have at that
moment of its shot, from that place and through that lens (`composedLook`). A key keeps
what it was written with, so the keys of a saved layout stay as they are.

## A camera that flows

Upstream eases every leg of the camera by itself, and blends its aim and lens
with a further smoothstep, so a camera with three keys comes to a stop at the
second, whatever its easing. With `ShotCamera.path` set to `'flow'`
(2026-12-24) `ShotEvaluator` reads the camera from `CameraFlow`, at the end of
`engine/evaluate.ts`: one curve in time through every key, which passes a middle
key at speed, at its exact time and place, rests at the first and the last key,
at a key with a hold and on both sides of a jump (two keys less than 0.05 s
apart), and never goes beyond the keys on either side of it.
A move of two keys is eased as its keys say, its aim and lens with it. `paths()`
draws the same curve. Every document stored without the field plays as before
(`src/__tests__/layout-camera-flow.test.ts`).

## A camera shaken at a moment

Upstream shakes a camera by its rig, evenly and all through the shot.
`ShotCamera.shakes` (2026-12-24) adds moments: a `hit`, which jumps at once and
settles, or a `rumble`, which swells and dies away, each with a time, a length
and a strength, on top of whatever the rig does. The movement is the engine's
own seeded noise and a pure function of the shot's time, so a clip drawn twice
is the same and slow motion slows it. `layoutShakesAt`, at the end of
`engine/evaluate.ts`, is the one list of what shakes a shot's camera; a source
with a place is felt less from farther off. An explosion, a shockwave and
lightning among the layout's own effects (`scene.effects`, which the engine
otherwise knows nothing of) are on it, unless the shot's own list is there and
empty: then nothing shakes the camera. What shakes it at one moment is scaled
down together where it would throw it further than one hit of full strength
right at it. `ShotEvaluator.evaluate(t, false)` is the camera without any of
them, for whatever keys it, measures it or plans it. Every document stored without the field plays as before (`src/__tests__/layout-camera-shake.test.ts`).

## A mark that is a part of a travel

Each leg between two camera marks is eased, or bent, by itself, so a mark put
into the middle of one changes how the camera goes before it. `CameraMark.partOf`
(2026-12-25) holds the travel the mark was put into, both ends of it, and up to
the mark the camera goes as that travel did, also at the speed it goes through
the mark before with. `cameraTravels` in `engine/evaluate.ts` reads it only
while the mark before is still where the travel starts and the mark itself lies
on it; moved, retimed or eased otherwise, it is a mark like any other. So it is
where the travel ends at speed on a mark the camera now rests at: held there, or
with no mark after it.
`cameraTravelAt` gives the travel for a mark to be put in. The lines that blend
a stopping camera's aim and lens moved into `stoppingCamera`, unchanged. Every
document stored without the field plays as before
(`src/__tests__/layout-camera-window.test.ts`).

## Removed motion presets

Magic Booklet ships the motion library without the presets named after
well-known dances (the owner's decision, 2026-12-20). Upstream has 194 presets,
40 of them in the `dance` category. A preset was removed when its id or its
title is the proper name of one particular dance: doing "the X" means one
recognisable routine or signature move. Sixteen were:

| Preset id | Upstream title | Named after |
|---|---|---|
| `macarena` | Macarena | the Macarena, the dance to the song of that name |
| `moonwalk-lean` | Moonwalk Lean | the Moonwalk, the step Michael Jackson made famous |
| `floss-dance` | Floss Dance | the Floss, the viral dance of 2017 |
| `dab` | Dab | the Dab, the pose that spread from hip-hop in 2015 |
| `twist` | The Twist | the Twist, the dance craze of the early 1960s |
| `charleston` | Charleston | the Charleston, the dance of the 1920s |
| `c-walk` | C-Walk | the Crip Walk |
| `running-man` | Running Man | the Running Man |
| `robot` | Robot | the Robot |
| `robot-wave` | Robot Wave | the Robot |
| `vogue-pose-chain` | Vogue Pose Chain | Vogue, the ballroom dance style and the 1990 song |
| `vogue-frames` | Vogue Frames | Vogue |
| `sprinkler` | Sprinkler | the Sprinkler |
| `swim-dance` | Swim Dance | the Swim, a dance craze of the 1960s |
| `shopping-cart` | Shopping Cart | the Shopping Cart |
| `raise-the-roof` | Raise the Roof | Raise the Roof |

The 24 dance presets that stay are named in one of three other ways:

- by description: `groove-loop`, `arms-up-party`, `mosh-jump`, `slow-sway`,
  `headbang`, `freestyle-dance`, `body-roll`, `chest-pop`, `arm-wave`,
  `shoulder-bounce`, `hip-sway-groove`, `spin-freeze`, `clap-groove`,
  `slow-sway-partner`;
- by a genre and a description: `disco-point`, `hip-hop-bounce`, `salsa-step`,
  `breakdance-freeze`;
- by a step that dance classes teach under that name: `grapevine`, `two-step`,
  `shuffle-step`, `top-rock`, `kick-ball-change`, `jazz-square`.

`src/__tests__/layout-engine-removed-presets.test.ts` keeps the sixteen out by
id and by title.

## Tests ported

Upstream's twelve engine-only unit test files live in `src/__tests__/`, flat, as
this repository keeps its tests. Each carries a first-lines notice. They differ
from upstream in three ways only: that notice, a line selecting the `node` test
environment upstream ran them under, and the engine import paths (`@engine/*`
became `@/vendor/blockout/engine/*`).

| Upstream `tests/unit/` | Here, `src/__tests__/` |
|---|---|
| `action-presets.test.ts` | `layout-engine-action-presets.test.ts` |
| `audit-fixes.test.ts` | `layout-engine-audit-fixes.test.ts` |
| `camera-moves.test.ts` | `layout-engine-camera-moves.test.ts` |
| `camera.test.ts` | `layout-engine-camera.test.ts` |
| `choreography.test.ts` | `layout-engine-choreography.test.ts` |
| `engine.test.ts` | `layout-engine-primitives.test.ts` |
| `evaluate.test.ts` | `layout-engine-evaluate.test.ts` |
| `round3.test.ts` | `layout-engine-round3.test.ts` |
| `round4.test.ts` | `layout-engine-round4.test.ts` |
| `schema.test.ts` | `layout-engine-schema.test.ts` |
| `sequences.test.ts` | `layout-engine-sequences.test.ts` |
| `tracking.test.ts` | `layout-engine-tracking.test.ts` |

Not ported: `platform-portability.test.ts` (desktop paths and FFmpeg) and
`sbom-utils.test.ts` (a build script), which test code that was not taken.

## Code adapted from upstream outside this folder

Three modules in `src/lib` hold logic of upstream's that is not in this folder
as files, and each says in its header what it takes and from where.

One is upstream's own code, moved out of a file that is here:

- `src/lib/layout-scene-pose.ts`: posing the stand-ins, attached ones riding
  their parent, and aiming the shot's camera are `applyTime`'s lines
  (`src/renderer/viewport/SceneManager.ts`). Changed: they are functions that
  are handed what they need and not a method of the view, which entities have
  marks is worked out once a call, and what a drag holds still is a question
  the caller answers. The same numbers are set in the same order.

Two re-implement logic of upstream's editor, which was not taken as files. They
are Magic Booklet's code, written against this folder's engine:

- `src/lib/layout-ops.ts`: applying a camera move, a motion or an action preset
  and staging a routine follow what `applyCameraMove`
  (`src/renderer/viewport/SceneManager.ts`) and `spawnChoreography`,
  `choreographEntities`, `applyMotionToEntities` and `applyActionToEntities`
  (`src/renderer/store.ts`) do with the engine's generators. Changed: the
  subject is named by id where the editor took the selection, and ids and
  seeds are given or derived where the editor drew them at random.
- `src/lib/layout-camera-framing.ts`: the two-shot, over-the-shoulder and
  top-down framing rules follow `applyFraming`
  (`src/renderer/viewport/SceneManager.ts`), as plain maths with no three.js.

## How a change to this folder is made

`PINS.json` records, for every file here, its SHA-256 and git blob id at the
pinned commit and its SHA-256 now. `src/__tests__/layout-engine-vendor-pins.test.ts`
fails when a file's bytes stop matching its pin, when a file is added or removed
without its pin, when a changed file is missing from "Files changed from the
pin" above or lacks its first-lines notice, and when `LICENSE`, `NOTICE` or
upstream's part of this file change at all. So a change here has four parts:

1. the edit;
2. a first-lines notice in the edited file: `Modified by Magic Booklet in <year>; see MODIFICATIONS.md.`
   (the notices upstream's contributors left stay where they are);
3. the file's path and what changed, under "Files changed from the pin";
4. the file's new SHA-256 in `PINS.json`.
