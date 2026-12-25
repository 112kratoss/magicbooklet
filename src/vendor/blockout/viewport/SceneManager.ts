// Modified by Magic Booklet in 2026; see MODIFICATIONS.md.
/**
 * SceneManager — the imperative three.js world behind the Viewport.
 *
 * Owns: renderer, scene graph, lighting presets, entity objects, marks &
 * path visuals, the shot camera, playback (applying ShotEvaluator state),
 * selection/placement/mark-drop interactions, and the render hooks the
 * exporter reuses (renderFrameAt with clean/depth/normal passes).
 *
 * Magic Booklet: the view is handed a host (src/lib/layout-view-host.ts). It
 * reads the host's state and reports gestures to it; it never writes the
 * document. No React and no module-level store.
 */

import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { Sky } from 'three/addons/objects/Sky.js'
import { ViewHelper } from 'three/addons/helpers/ViewHelper.js'
import { ShotEvaluator } from '../engine/evaluate'
import { ASPECT_RATIOS } from '../engine/camera'
import { entityHeight } from '../engine/assets'
import { headingOf } from '../engine/path'
import type { Entity, LightingPresetId, Scene as DocScene, Shot } from '../engine/types'
import {
  isKitAsset,
  sceneOf,
  selectedEntityIds,
  shotOf,
  type ViewEntityMove,
  type ViewportHost,
  type ViewportHostState
} from '@/lib/layout-view-host'
import { entityLabelKey, entityVisualKey, environmentKey, overlayKey } from '@/lib/layout-view-diff'
import { LayoutTimedLayer } from '@/lib/layout-effects-view'
import { beforeHeadsAreDrawn } from '@/lib/layout-face-head'
import { withSpokenMouths } from '@/lib/layout-face-speech'
import { aimShotCamera, followParents, poseStandIns, trackedEntityIds } from '@/lib/layout-scene-pose'
import { createViewGlide, VIEW_DAMPING_AT_60, type ViewGlide } from '@/lib/layout-view-glide'
import {
  configureRenderer,
  SCENE_AIDS_NAME,
  SCENE_GROUND_NAME,
  SCENE_SKY_NAME,
  SCENE_SUN_TARGET_NAME,
  type FlatLookSubject
} from '@/lib/layout-view-looks'
import { isClick, makeUnpickable } from '@/lib/layout-view-picking'
import { createLampRig, type LayoutLampRig } from '@/lib/layout-light-view'
import { peopleInCrowds } from '@/lib/layout-crowd'
import { LAYOUT_LIMITS } from '@/lib/layout-doc-limits'
import { isLayoutShape, isSizedThing, layoutEntityBox } from '@/lib/layout-entity-size'
import { gridDrop, hasStage, isLargeScene, shadowReach, viewRange, type PlacedAt } from '@/lib/layout-view-range'
import { buildAsset, markMesh, labelSprite, type BuiltAsset } from './builders'

/** The near planes of the free view and of the shot's camera; a scene of large things moves them out (layout-view-range.ts). */
const FREE_NEAR_M = 0.1
const SHOT_NEAR_M = 0.05
/** Farther from the held thing than this, a point on its level is the horizon's and no place to move it to. */
const MODAL_REACH_M = 200
const MODAL_LARGE_REACH_M = 2000
/** The sizes a held subject is drawn between: the layout's own limits (layout-doc-limits.ts). */
const MODAL_SIZE_MIN = LAYOUT_LIMITS.scaleMin
const MODAL_SIZE_MAX = LAYOUT_LIMITS.scaleMax

interface EntityVisual {
  entity: Entity
  built: BuiltAsset
  root: THREE.Group
  label?: THREE.Sprite
  /** What the built geometry and the label sprite were made from (layout-view-diff.ts). */
  visualKey: string
  labelKey: string
}

/** How much the view has built, counted so a test can hold "an edit rebuilds nothing it need not". */
export interface ViewBuildCounts {
  entities: number
  labels: number
  overlays: number
  environments: number
  frames: number
}

export type RenderPass = 'clean' | 'depth' | 'normal'

export class SceneManager {
  readonly scene = new THREE.Scene()
  readonly renderer: THREE.WebGLRenderer
  private canvas: HTMLCanvasElement
  private host: ViewportHost
  /** Running totals of what was built and drawn (see ViewBuildCounts). */
  readonly counts: ViewBuildCounts = { entities: 0, labels: 0, overlays: 0, environments: 0, frames: 0 }
  /** Called once, after the first frame is on the canvas. */
  onFirstFrame?: () => void
  private overlayBuiltFor: string | null = null
  private environmentAppliedFor: string | null = null
  private resizeObserver: ResizeObserver | null = null
  /** The canvas's size in CSS pixels, kept by the observer so the loop never measures layout. */
  private viewSize = { w: 1, h: 1 }
  private sizeScratch = new THREE.Vector2()

  /** Free navigation camera. */
  private freeCam: THREE.PerspectiveCamera
  private controls: OrbitControls
  /** The shot camera — what gets exported. */
  readonly shotCam: THREE.PerspectiveCamera

  private transform: TransformControls
  private raycaster = new THREE.Raycaster()
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)

  private visuals = new Map<string, EntityVisual>()
  // Every editor aid hangs under this one group: grid, marks, paths, camera
  // body, the selection boxes and the gizmo. Hiding it hides them all, so no
  // aid can be forgotten by a render that must not show one.
  private overlay = new THREE.Group()
  /** Spike-tape mark visuals (toggled by the HUD "Marks" eye). */
  private marksGroup = new THREE.Group()
  /** Path ribbons + chevrons + time labels (toggled by the HUD "Paths" eye). */
  private pathsGroup = new THREE.Group()
  /** Chevron/time-label decorations for the SELECTED lane's path only. */
  private selectionPathObjects: THREE.Object3D[] = []
  private cameraBody: THREE.Group
  private selectionBox = new THREE.BoxHelper(new THREE.Object3D(), 0xf5a524)
  /** Additional boxes for multi-selection members. */
  private extraSelectionBoxes: THREE.BoxHelper[] = []
  /** Doc transforms snapshotted when a gizmo drag starts (group moves). */
  private dragStart: Map<string, { pos: THREE.Vector3; rotY: number }> | null = null
  private dragAnchorId: string | null = null
  /**
   * A transform held from outside the view (layout-view-modal.ts): the
   * selection follows the pointer from `beginModal` to `endModal`. The
   * subjects' starts are in `dragStart`, as for a gizmo drag.
   */
  private modal: {
    target: 'subjects' | 'camera'
    /** The held thing when the hold began: what a move is measured from. */
    pivot: THREE.Vector3
    cameraStart: { pos: THREE.Vector3; rotation: THREE.Euler } | null
    /** Each held subject's size when the hold began. */
    scales: Map<string, number>
    /** Everything held is a shape, which can be sized by one side; and the side being sized. */
    shapes?: boolean
    axis?: 'x' | 'y' | 'z' | null
  } | null = null
  private sun: THREE.DirectionalLight
  private shadowGround: THREE.Mesh
  private grid: THREE.GridHelper
  private ambient: THREE.HemisphereLight
  private clubLights: THREE.PointLight[] = []
  /** The scene's own lamps: no lights at all until a layout has one. */
  private lamps: LayoutLampRig
  /** Physical-sky dome for the *Sky lighting presets. Part of the clean export
   *  (deterministic scattering from the sun position); hidden in depth/normal
   *  passes and whenever a non-sky preset is active. */
  private sky: Sky
  private skyEnabled = false
  /** Bottom-right orientation gizmo (editor-only; never rendered into exports). */
  private viewHelper: ViewHelper | null = null
  /** Emissive tint applied to the selected entity in the editor. Cleared during
   *  every export pass so selection never affects exported pixels. */
  private tintedMaterials: { mat: THREE.MeshStandardMaterial; emissive: number; intensity: number }[] = []

  private evaluator: ShotEvaluator | null = null
  private docScene: DocScene | null = null
  private shot: Shot | null = null

  /**
   * Depth pass material: LINEAR view-space depth normalized to the scene's
   * actual near/far range, white-near black-far (the inverted-depth
   * convention depth ControlNets expect). Three's MeshDepthMaterial packs
   * non-linear frag depth, which over a 0.05..500 camera range crushes
   * everything past arm's length into a handful of gray levels — useless
   * for conditioning. Cached; uniforms set per frame (finding of the audit).
   */
  private depthMaterial = new THREE.ShaderMaterial({
    uniforms: { uNear: { value: 0.5 }, uFar: { value: 30 } },
    vertexShader: `
      varying float vViewZ;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewZ = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uNear;
      uniform float uFar;
      varying float vViewZ;
      void main() {
        float d = 1.0 - clamp((vViewZ - uNear) / (uFar - uNear), 0.0, 1.0);
        gl_FragColor = vec4(vec3(d), 1.0);
      }`
  })
  private normalMaterial = new THREE.MeshNormalMaterial()

  /** Magic Booklet: subjects that appear and fade, and effects. */
  private timed = new LayoutTimedLayer(this.scene)

  private raf = 0
  private lastFrameAt = 0
  // Upstream drew every frame of every second. The view now draws when
  // something it shows has changed: the document, the session, the clock, the
  // view's own camera, a drag, its size. An idle studio draws nothing.
  private needsRender = true
  // The glide of the free camera after a drag, bounded by the clock
  // (layout-view-glide.ts). Upstream stepped the controls once a frame with a
  // fixed damping, so the glide lasted by the frame count: seconds on a slow
  // machine, with frames drawn at odd moments through its tail.
  private glide: ViewGlide
  // The loop's last turn drew nothing.
  private stillTick = false
  private disposed = false
  private unsubscribers: (() => void)[] = []
  /** True while an export owns the scene — the live loop stands down. */
  suspendLive = false

  /** Set by Viewport for overlay layout (letterbox rect in CSS px). */
  onViewRect?: (rect: { x: number; y: number; w: number; h: number } | null) => void
  /** Set by Viewport: the PiP shot-preview rect in CSS px (null = hidden). */
  onPipRect?: (rect: { x: number; y: number; w: number; h: number } | null) => void
  /** Where the corner preview was last drawn, in the view's own pixels from its top left: a press there is the preview's. */
  private pipRect: { x: number; y: number; w: number; h: number } | null = null

  constructor(canvas: HTMLCanvasElement, host: ViewportHost) {
    this.canvas = canvas
    this.host = host
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    // Shadow type, tone mapping and colour space come from one table shared
    // with every other renderer the studio makes (layout-view-looks.ts).
    configureRenderer(this.renderer, 'editor')

    this.scene.background = new THREE.Color(0x1a1c20)
    // Magic Booklet: whichever camera a page is drawn through, not from inside somebody's head.
    this.scene.onBeforeRender = (_renderer, _scene, camera) => beforeHeadsAreDrawn(this.visuals.values(), camera)

    this.freeCam = new THREE.PerspectiveCamera(50, 16 / 9, FREE_NEAR_M, 500)
    this.freeCam.position.set(9, 7, 9)
    this.shotCam = new THREE.PerspectiveCamera(35, 16 / 9, SHOT_NEAR_M, 500)
    this.shotCam.rotation.order = 'YXZ'

    this.controls = new OrbitControls(this.freeCam, canvas)
    this.controls.enableDamping = true
    this.controls.dampingFactor = VIEW_DAMPING_AT_60
    this.controls.maxPolarAngle = Math.PI / 2 - 0.02
    this.controls.target.set(0, 1, 0)
    // The middle button turns the view too, and with Shift it slides it, as 3D
    // tools have it; the wheel zooms. Upstream left the middle button to zoom.
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.PAN }
    // A wheel or a middle-button zoom is applied by the controls' own update,
    // inside their event handler, so the loop's update that follows finds
    // nothing changed and the on-demand loop drew no frame: the zoom showed at
    // the next unrelated one. The controls say when the camera has moved.
    this.controls.addEventListener('change', () => this.requestRender())
    this.glide = createViewGlide(this.controls)
    this.controls.addEventListener('start', () => this.glide.began())
    this.controls.addEventListener('end', () => this.glide.ended(performance.now()))

    // Ground: soft grid (editor chrome — lives in overlay so exports never
    // include it) + shadow-catching plane (stays: contact shadows read well)
    const grid = new THREE.GridHelper(60, 60, 0x33343a, 0x27282d)
    this.grid = grid
    ;(grid.material as THREE.Material).transparent = true
    ;(grid.material as THREE.Material).opacity = 0.6
    this.overlay.add(grid)
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(200, 200),
      new THREE.ShadowMaterial({ opacity: 0.3 })
    )
    ground.rotation.x = -Math.PI / 2
    ground.receiveShadow = true
    ground.name = SCENE_GROUND_NAME
    this.shadowGround = ground
    this.scene.add(ground)

    // Lights
    this.ambient = new THREE.HemisphereLight(0xbfd4e6, 0x3a3a40, 0.7)
    this.scene.add(this.ambient)
    this.sun = new THREE.DirectionalLight(0xffffff, 2.2)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(2048, 2048)
    this.sun.shadow.camera.left = -25
    this.sun.shadow.camera.right = 25
    this.sun.shadow.camera.top = 25
    this.sun.shadow.camera.bottom = -25
    this.sun.shadow.camera.far = 100
    this.sun.shadow.bias = -0.0004
    this.scene.add(this.sun)
    this.sun.target.name = SCENE_SUN_TARGET_NAME
    this.scene.add(this.sun.target)
    for (let i = 0; i < 4; i++) {
      const colors = [0xe5484d, 0x3b82f6, 0x46a758, 0xd6409f]
      const light = new THREE.PointLight(colors[i]!, 0, 18)
      light.position.set(Math.cos((i / 4) * Math.PI * 2) * 4, 3.4, Math.sin((i / 4) * Math.PI * 2) * 4)
      this.clubLights.push(light)
      this.scene.add(light)
    }

    this.lamps = createLampRig(this.scene, this.overlay)

    // Physical sky dome (huge, backside). Invisible until a *Sky preset is
    // active. Kept out of the overlay so it CAN reach the clean export pass.
    this.sky = new Sky()
    this.sky.scale.setScalar(45000)
    this.sky.visible = false
    this.sky.name = SCENE_SKY_NAME
    this.scene.add(this.sky)

    // Camera body visual (selectable, draggable in shoot mode)
    this.cameraBody = this.buildCameraBody()
    // Marks + paths live in their own toggleable sub-groups of the overlay.
    this.overlay.add(this.marksGroup)
    this.overlay.add(this.pathsGroup)
    this.overlay.add(this.cameraBody)
    this.overlay.name = SCENE_AIDS_NAME
    this.scene.add(this.overlay)

    this.selectionBox.visible = false
    this.overlay.add(this.selectionBox)

    // Gizmo
    this.transform = new TransformControls(this.freeCam, canvas)
    this.transform.setTranslationSnap(0.05)
    this.transform.setRotationSnap(THREE.MathUtils.degToRad(15))
    // The gizmo tells of a hover that lights an axis and of every step of a drag.
    this.transform.addEventListener('change', () => this.requestRender())
    this.transform.addEventListener('dragging-changed', (e) => {
      const dragging = (e as unknown as { value: boolean }).value
      this.controls.enabled = !dragging
      if (dragging) this.beginGizmoDrag()
      else this.commitGizmo()
    })
    this.overlay.add(this.transform.getHelper())

    // Orientation gizmo (bottom-right). Rendered in its own corner viewport in
    // the live loop only — it is never part of this.scene, so exports are clean.
    this.viewHelper = new ViewHelper(this.freeCam, canvas)
    this.viewHelper.setLabels('X', 'Y', 'Z')

    canvas.addEventListener('pointerdown', this.onPointerDown)
    canvas.addEventListener('pointerup', this.onPointerUp)
    // After the gizmo's own listeners, which were added as it was made: these
    // end a drag it left standing.
    canvas.addEventListener('pointerup', this.onEveryButtonUp)
    canvas.addEventListener('pointercancel', this.endGizmoDrag)
    canvas.addEventListener('lostpointercapture', this.endGizmoDrag)
    // Keys are not the view's: the studio's own key map hears them on its root
    // element, so a shortcut never fires from another part of the app.

    this.measureCanvas()
    this.resizeObserver = new ResizeObserver(() => this.measureCanvas())
    this.resizeObserver.observe(canvas)

    // Store subscriptions: rebuild world on doc/scene/shot change.
    this.unsubscribers.push(
      this.host.subscribe((state, prev) => {
        this.needsRender = true
        if (
          state.doc !== prev.doc ||
          state.sceneId !== prev.sceneId ||
          state.shotId !== prev.shotId
        ) {
          this.syncFromStore()
        }
        if (
          state.selection !== prev.selection ||
          state.mode !== prev.mode ||
          state.readOnly !== prev.readOnly ||
          state.lookThrough !== prev.lookThrough
        ) {
          this.syncSelection()
        }
        if (state.showMarks !== prev.showMarks || state.showPaths !== prev.showPaths) {
          this.applyOverlayToggles()
        }
        // A subject put out of sight is not held by the gizmo either.
        if (state.hidden !== prev.hidden) this.syncSelection()
      })
    )

    this.syncFromStore()
    this.lastFrameAt = performance.now()
    this.loop()
  }

  /** Asks for one more frame. For whoever changed something the view cannot see change. */
  /**
   * Nothing is being drawn and nothing is waiting to be: the last turn of the
   * loop drew no frame, no frame is asked for, and the free camera is neither
   * held nor gliding. What a test waits for in place of a guessed time.
   */
  get atRest(): boolean {
    return this.stillTick && !this.needsRender && this.glide.atRest
  }

  requestRender(): void {
    this.needsRender = true
  }

  /** Points the free view at what is selected. */
  focusSelection(): void {
    this.needsRender = true
    const target = this.selectedObject()
    if (target) {
      const p = new THREE.Vector3()
      target.getWorldPosition(p)
      this.controls.target.copy(p)
    }
  }

  /** Every entity's root with what the flat look needs to know about it. */
  subjects(): FlatLookSubject[] {
    return [...this.visuals.values()].map((visual) => ({
      root: visual.root,
      assetId: visual.entity.assetId,
      labelColor: visual.entity.label?.color ?? null
    }))
  }

  private measureCanvas(): void {
    const rect = this.canvas.getBoundingClientRect()
    this.viewSize = { w: Math.max(1, Math.floor(rect.width)), h: Math.max(1, Math.floor(rect.height)) }
    // The window may have moved to a screen of another density: the ratio is
    // read again here (upstream read it once, as the view was made, so the view
    // stayed blurry, or drew four times the pixels, after such a move).
    const ratio = Math.min(window.devicePixelRatio, 2)
    if (ratio !== this.renderer.getPixelRatio()) this.renderer.setPixelRatio(ratio)
    this.needsRender = true
  }

  /* ------------------------------ lifecycle ----------------------------- */

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    cancelAnimationFrame(this.raf)
    this.unsubscribers.forEach((u) => u())
    this.resizeObserver?.disconnect()
    this.canvas.removeEventListener('pointerdown', this.onPointerDown)
    this.canvas.removeEventListener('pointerup', this.onPointerUp)
    this.canvas.removeEventListener('pointerup', this.onEveryButtonUp)
    this.canvas.removeEventListener('pointercancel', this.endGizmoDrag)
    this.canvas.removeEventListener('lostpointercapture', this.endGizmoDrag)
    this.transform.detach()
    this.controls.dispose()
    this.transform.dispose()
    this.viewHelper?.dispose()
    // Free what the scene holds on the GPU: upstream disposed the renderer
    // alone and left every geometry, material and texture to the collector.
    this.clearSelectionTint()
    this.scene.traverse((o) => {
      const drawn = o as THREE.Mesh
      if (drawn.geometry) drawn.geometry.dispose()
      const mats = drawn.material ? (Array.isArray(drawn.material) ? drawn.material : [drawn.material]) : []
      for (const m of mats) {
        ;(m as THREE.SpriteMaterial).map?.dispose()
        m.dispose()
      }
    })
    this.timed.dispose()
    this.depthMaterial.dispose()
    this.normalMaterial.dispose()
    this.visuals.clear()
    this.markObjects = []
    this.cameraMarkObjects = []
    this.selectionPathObjects = []
    this.extraSelectionBoxes = []
    this.renderer.dispose()
    // A browser keeps only so many WebGL contexts alive. Give this one back
    // now instead of when the canvas is collected.
    this.renderer.forceContextLoss()
  }

  /* ------------------------------- helpers ------------------------------ */

  private buildCameraBody(): THREE.Group {
    const g = new THREE.Group()
    const mat = new THREE.MeshBasicMaterial({ color: 0xf5f5f7, wireframe: false })
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.24, 0.4), mat)
    body.name = '__camera'
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.18, 12), mat)
    lens.rotation.x = Math.PI / 2
    lens.position.z = -0.28
    lens.name = '__camera'
    g.add(body, lens)
    // Frustum direction hint
    const coneGeo = new THREE.ConeGeometry(0.5, 1.2, 4, 1, true)
    const cone = new THREE.Mesh(
      coneGeo,
      new THREE.MeshBasicMaterial({ color: 0xf5a524, wireframe: true, transparent: true, opacity: 0.35 })
    )
    cone.rotation.x = -Math.PI / 2
    cone.rotation.y = Math.PI / 4
    cone.position.z = -1.0
    g.add(cone)
    return g
  }

  private currentState(): ViewportHostState {
    return this.host.getState()
  }

  private syncFromStore(): void {
    const s = this.currentState()
    const docScene = sceneOf(s)
    const shot = shotOf(s)
    this.docScene = docScene
    this.shot = shot
    this.timed.sync(docScene, shot)
    this.evaluator = docScene && shot ? new ShotEvaluator(docScene, shot) : null

    // --- diff entities
    const wanted = new Map((docScene?.entities ?? []).map((e) => [e.id, e]))
    for (const [id, visual] of this.visuals) {
      if (!wanted.has(id)) {
        this.removeEntityVisual(visual)
        this.visuals.delete(id)
      }
    }
    this.scenePeople = peopleInCrowds([...wanted.values()])
    for (const entity of wanted.values()) {
      const existing = this.visuals.get(entity.id)
      // By value, not by identity: every edit hands the view new objects for
      // every entity, and upstream's `existing.entity.params !== entity.params`
      // rebuilt each person that had parameters on every edit anywhere.
      if (!existing || existing.visualKey !== entityVisualKey(entity, this.scenePeople)) {
        if (existing) this.removeEntityVisual(existing)
        this.addEntityVisual(entity)
      } else {
        existing.entity = entity
        this.applyEntityBase(existing)
        this.syncLabel(existing)
      }
    }

    // The marks and paths are rebuilt only when what they are drawn from
    // changed, and the lights only when the environment did.
    const overlayFor = overlayKey(docScene, shot)
    if (overlayFor !== this.overlayBuiltFor) {
      this.overlayBuiltFor = overlayFor
      this.rebuildOverlay()
    }
    const environmentFor = environmentKey(docScene?.environment)
    if (environmentFor !== this.environmentAppliedFor) {
      this.environmentAppliedFor = environmentFor
      this.applyEnvironment()
    }
    this.fitShadows()
    this.applyTime(s.time)
    this.syncSelection()
  }

  /** How many people the scene's crowds have between them: how finely each is drawn. */
  private scenePeople = 0

  /** Remove a visual and free its GPU resources (long sessions must not leak). */
  private removeEntityVisual(visual: EntityVisual): void {
    this.scene.remove(visual.root)
    visual.root.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Line) {
        o.geometry.dispose()
        const mats = Array.isArray(o.material) ? o.material : [o.material]
        for (const m of mats) m.dispose()
        // Where its people or its trees stand is a buffer of its own.
        if (o instanceof THREE.InstancedMesh) o.dispose()
      }
      if (o instanceof THREE.Sprite) {
        o.material.map?.dispose()
        o.material.dispose()
      }
    })
  }

  private addEntityVisual(entity: Entity): void {
    const built = buildAsset(entity.assetId, entity.params, entity.parts, this.scenePeople)
    const root = new THREE.Group()
    root.add(built.group)
    root.userData.entityId = entity.id
    this.scene.add(root)
    const visual: EntityVisual = { entity, built, root, visualKey: entityVisualKey(entity, this.scenePeople), labelKey: '' }
    this.visuals.set(entity.id, visual)
    this.counts.entities++
    this.applyEntityBase(visual)
    this.syncLabel(visual)
  }

  private applyEntityBase(visual: EntityVisual): void {
    const t = visual.entity.transform
    visual.root.position.set(t.position.x, t.position.y, t.position.z)
    visual.root.rotation.y = t.rotationY
    visual.root.scale.setScalar(t.scale)
    visual.built.setTint(visual.entity.label?.color ?? null)
  }

  private syncLabel(visual: EntityVisual): void {
    // A label's canvas is drawn again only when its words or colour changed.
    const labelKey = entityLabelKey(visual.entity)
    if (labelKey === visual.labelKey) return
    visual.labelKey = labelKey
    if (visual.label) {
      visual.root.remove(visual.label)
      visual.label.material.map?.dispose()
      visual.label.material.dispose()
      visual.label = undefined
    }
    const label = visual.entity.label
    if (label && label.text) {
      // Out of every ray test: a label is not a surface and not a pick target,
      // and a ray without a camera throws on a sprite (upstream issue 8).
      const sprite = makeUnpickable(labelSprite(label.text, label.color))
      this.counts.labels++
      const h = entityHeight(visual.entity.assetId, 1, visual.entity.params)
      sprite.position.y = h + 0.35
      // A label for a man is a speck beside a tower: a shape's grows with it.
      if (isLayoutShape(visual.entity.assetId) && isSizedThing(visual.entity)) sprite.scale.multiplyScalar(Math.max(1, h / 6))
      visual.root.add(sprite)
      visual.label = sprite
    }
  }

  /** Marks + paths + camera path visuals. */
  private markObjects: THREE.Object3D[] = []
  /** The camera's own key marks, a subset of markObjects. */
  private cameraMarkObjects: THREE.Object3D[] = []

  private rebuildOverlay(): void {
    // This runs on every mutation — dispose or the mark sprites' canvas
    // textures and path geometries pile up on the GPU all session.
    for (const o of this.markObjects) {
      o.parent?.remove(o)
      o.traverse((child) => {
        if (child instanceof THREE.Mesh || child instanceof THREE.Line) {
          child.geometry.dispose()
          const mats = Array.isArray(child.material) ? child.material : [child.material]
          for (const m of mats) m.dispose()
        }
        if (child instanceof THREE.Sprite) {
          child.material.map?.dispose()
          child.material.dispose()
        }
      })
    }
    this.markObjects = []
    this.cameraMarkObjects = []
    this.counts.overlays++
    const scene = this.docScene
    const shot = this.shot
    if (!scene || !shot || !this.evaluator) return

    const take = scene.blocking.find((b) => b.id === shot.blockingTakeId)
    if (take) {
      for (const track of take.tracks) {
        const entity = scene.entities.find((e) => e.id === track.entityId)
        const color = entity?.label?.color ?? '#f5a524'
        const sorted = [...track.marks].sort((a, b) => a.time - b.time)
        sorted.forEach((mark, i) => {
          const m = makeUnpickable(markMesh(color, i + 1))
          m.position.set(mark.position.x, mark.position.y + 0.01, mark.position.z)
          m.userData.markId = mark.id
          m.userData.entityId = track.entityId
          this.marksGroup.add(m)
          this.markObjects.push(m)
        })
      }
    }
    const sortedCam = [...shot.camera.marks].sort((a, b) => a.time - b.time)
    sortedCam.forEach((mark, i) => {
      const m = makeUnpickable(markMesh('#7dd3fc', i + 1))
      m.position.set(mark.position.x, mark.position.y + 0.01, mark.position.z)
      m.userData.markId = mark.id
      m.userData.entityId = 'camera'
      this.marksGroup.add(m)
      this.markObjects.push(m)
      this.cameraMarkObjects.push(m)
    })

    // Paths
    for (const path of this.evaluator.paths()) {
      const pts = path.points.map((p) => new THREE.Vector3(p.x, p.y + 0.02, p.z))
      if (pts.length < 2) continue
      const geo = new THREE.BufferGeometry().setFromPoints(pts)
      const isCam = path.entityId === 'camera'
      const line = new THREE.Line(
        geo,
        new THREE.LineDashedMaterial({
          color: isCam ? 0x7dd3fc : new THREE.Color(path.color ?? '#f5a524'),
          dashSize: 0.15,
          gapSize: 0.1,
          transparent: true,
          opacity: 0.8
        })
      )
      line.computeLineDistances()
      this.pathsGroup.add(line)
      this.markObjects.push(line)
    }

    this.rebuildSelectionDecorations()
    this.applyOverlayToggles()
  }

  /** Store-driven visibility for the Marks and Paths overlay groups. */
  private applyOverlayToggles(): void {
    const s = this.currentState()
    this.marksGroup.visible = s.showMarks
    this.pathsGroup.visible = s.showPaths
  }

  /**
   * Direction chevrons + "t=2.4s" time labels along the SELECTED lane's path.
   * Editor chrome (lives in pathsGroup, hidden in every export). Rebuilt on
   * both blocking changes and selection changes so it always tracks the pick.
   */
  private rebuildSelectionDecorations(): void {
    for (const o of this.selectionPathObjects) {
      o.parent?.remove(o)
      o.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.geometry.dispose()
          const mats = Array.isArray(child.material) ? child.material : [child.material]
          for (const m of mats) m.dispose()
        }
        if (child instanceof THREE.Sprite) {
          child.material.map?.dispose()
          child.material.dispose()
        }
      })
    }
    this.selectionPathObjects = []
    if (!this.evaluator || !this.docScene || !this.shot) return

    // Which lane is selected? (entity id or 'camera')
    const sel = this.currentState().selection
    let laneId: string | null = null
    if (sel?.kind === 'entity') laneId = sel.entityId
    else if (sel?.kind === 'entities') laneId = sel.entityIds[sel.entityIds.length - 1] ?? null
    else if (sel?.kind === 'camera') laneId = 'camera'
    if (!laneId) return

    const path = this.evaluator.paths().find((p) => p.entityId === laneId)
    const isCam = laneId === 'camera'
    const color = new THREE.Color(isCam ? '#7dd3fc' : (path?.color ?? '#f5a524'))

    // Chevrons: small arrowheads pointing along travel at even path samples.
    if (path && path.points.length >= 2) {
      const pts = path.points.map((p) => new THREE.Vector3(p.x, p.y + 0.03, p.z))
      const chevronCount = Math.min(10, Math.max(3, Math.floor(pts.length / 6)))
      const chevMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9 })
      for (let c = 1; c <= chevronCount; c++) {
        const idx = Math.min(pts.length - 2, Math.floor((c / (chevronCount + 1)) * (pts.length - 1)))
        const a = pts[idx]!
        const b = pts[idx + 1]!
        const dir = b.clone().sub(a)
        if (dir.lengthSq() < 1e-6) continue
        dir.normalize()
        const cone = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.28, 4), chevMat)
        cone.position.copy(a)
        // Cone points +Y by default; rotate to face the travel direction.
        cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir)
        this.pathsGroup.add(cone)
        this.selectionPathObjects.push(cone)
      }
    }

    // Time labels at every mark of the selected lane.
    const marks = isCam
      ? this.shot.camera.marks
      : (this.docScene.blocking
          .find((b) => b.id === this.shot!.blockingTakeId)
          ?.tracks.find((t) => t.entityId === laneId)?.marks ?? [])
    for (const mark of [...marks].sort((a, b) => a.time - b.time)) {
      const sprite = makeUnpickable(
        labelSprite(`t=${mark.time.toFixed(1)}s`, isCam ? '#7dd3fc' : (path?.color ?? '#f5a524'))
      )
      sprite.position.set(mark.position.x, mark.position.y + 0.55, mark.position.z)
      sprite.scale.multiplyScalar(0.8)
      this.pathsGroup.add(sprite)
      this.selectionPathObjects.push(sprite)
    }
  }

  /* ----------------------------- environment ---------------------------- */

  /**
   * How wide the sun's shadows reach, which goes with what stands in the scene.
   * Where the sun is and what light it gives are the environment's: this moves
   * it along its own line and no other way.
   */
  private fitShadows(): void {
    if (!this.docScene) return
    const { half, sun, far } = shadowReach(this.docScene)
    const camera = this.sun.shadow.camera
    if (camera.right !== half) {
      camera.left = -half
      camera.right = half
      camera.top = half
      camera.bottom = -half
      camera.far = far
      camera.updateProjectionMatrix()
      // The bias is a share of `far`, and so grows with a shadow's own grain: left as it is.
      this.shadowGround.scale.setScalar(Math.max(1, half / 100))
    }
    // A stage of our own takes the shadows itself, and its water dips below 0.
    this.shadowGround.position.y = hasStage(this.docScene) ? -1 : 0
    if (Math.abs(this.sun.position.length() - sun) > 1e-6) this.sun.position.setLength(sun)
  }

  /** Where the view has a subject now, for the range its cameras draw. */
  private placedAt: PlacedAt = (entity) => {
    const root = this.visuals.get(entity.id)?.root
    return root
      ? { position: root.position, heading: root.rotation.y }
      : { position: entity.transform.position, heading: entity.transform.rotationY }
  }

  private fitRange(camera: THREE.PerspectiveCamera, least: number): void {
    if (!this.docScene) return
    const { near, far } = viewRange(this.docScene, camera.position, least, this.placedAt)
    if (camera.near === near && camera.far === far) return
    camera.near = near
    camera.far = far
    camera.updateProjectionMatrix()
  }

  private applyEnvironment(): void {
    const env = this.docScene?.environment
    if (!env) return
    this.counts.environments++
    const presets: Record<
      LightingPresetId,
      { sky: number; sun: number; sunColor: number; ambient: number; bg: number; club: number }
    > = {
      day: { sky: 0xcfe0ef, sun: 3.2, sunColor: 0xfff4e0, ambient: 1.15, bg: 0x394048, club: 0 },
      goldenHour: { sky: 0xf5c396, sun: 2.8, sunColor: 0xff9a3c, ambient: 0.8, bg: 0x3a2d1e, club: 0 },
      night: { sky: 0x2c3e5a, sun: 0.7, sunColor: 0x7a9cc6, ambient: 0.4, bg: 0x11151c, club: 0 },
      interiorWarm: { sky: 0xffe0b3, sun: 1.6, sunColor: 0xffd9a0, ambient: 0.95, bg: 0x27231d, club: 0 },
      interiorCool: { sky: 0xd0e4f5, sun: 1.7, sunColor: 0xe8f2ff, ambient: 1.0, bg: 0x212528, club: 0 },
      club: { sky: 0x281a35, sun: 0.2, sunColor: 0x8844ff, ambient: 0.3, bg: 0x0b0810, club: 40 },
      // Physical-sky presets: base scene lights approximate the sky's own key.
      middaySky: { sky: 0xbcd6f0, sun: 3.4, sunColor: 0xfff6e8, ambient: 1.2, bg: 0x8fb4dc, club: 0 },
      goldenHourSky: { sky: 0xf0c79a, sun: 2.6, sunColor: 0xffb15a, ambient: 0.85, bg: 0xcaa070, club: 0 },
      blueHourSky: { sky: 0x53617f, sun: 1.0, sunColor: 0x9fb6d8, ambient: 0.6, bg: 0x2c3550, club: 0 }
    }
    // Deterministic atmospheric-scattering parameters per sky preset (no time /
    // random inputs → byte-identical renders every export).
    const SKY_PARAMS: Partial<
      Record<LightingPresetId, { turbidity: number; rayleigh: number; mieCoefficient: number; mieDirectionalG: number }>
    > = {
      middaySky: { turbidity: 2.2, rayleigh: 1.2, mieCoefficient: 0.005, mieDirectionalG: 0.8 },
      goldenHourSky: { turbidity: 6.5, rayleigh: 2.6, mieCoefficient: 0.008, mieDirectionalG: 0.86 },
      blueHourSky: { turbidity: 4.0, rayleigh: 3.4, mieCoefficient: 0.006, mieDirectionalG: 0.9 }
    }
    const p = presets[env.lighting]
    this.ambient.color.set(p.sky)
    this.ambient.intensity = p.ambient
    this.sun.intensity = p.sun
    this.sun.color.set(env.sunColor ?? p.sunColor)
    this.scene.background = new THREE.Color(p.bg)
    for (const l of this.clubLights) l.intensity = p.club
    this.lamps.set(env.lamps)

    // Sun direction from azimuth/elevation.
    const r = 30
    const sunDir = new THREE.Vector3(
      Math.cos(env.sunAzimuth) * Math.cos(env.sunElevation) * r,
      Math.sin(env.sunElevation) * r,
      Math.sin(env.sunAzimuth) * Math.cos(env.sunElevation) * r
    )
    this.sun.position.copy(sunDir)
    this.sun.target.position.set(0, 0, 0)

    // Physical sky dome. Enabled only for the *Sky presets; the sun uniform is
    // a pure function of the scene's sun direction, so it stays deterministic.
    const skyCfg = SKY_PARAMS[env.lighting]
    this.skyEnabled = !!skyCfg
    this.sky.visible = this.skyEnabled
    if (skyCfg) {
      const u = this.sky.material.uniforms
      u.turbidity!.value = skyCfg.turbidity
      u.rayleigh!.value = skyCfg.rayleigh
      u.mieCoefficient!.value = skyCfg.mieCoefficient
      u.mieDirectionalG!.value = skyCfg.mieDirectionalG
      u.sunPosition!.value.copy(sunDir).normalize()
    }

    this.timed.setSceneFog(env.fog > 0.01 ? new THREE.FogExp2(p.bg, env.fog * 0.06) : null, { ambient: p.ambient, sun: p.sun, background: p.bg })
  }

  /* ------------------------------ interaction --------------------------- */

  private pointerNdc(e: PointerEvent): THREE.Vector2 {
    const rect = this.canvas.getBoundingClientRect()
    // Through the shot's camera the picture is letterboxed (the loop's
    // viewport), so a press is measured on the picture and not on the canvas,
    // or it lands beside what was pressed. Outside -1..1 is a press on the bars.
    if (this.currentState().lookThrough) {
      const aspect = this.shot ? ASPECT_RATIOS[this.shot.aspect] : 16 / 9
      let vw = rect.width
      let vh = rect.width / aspect
      if (vh > rect.height) {
        vh = rect.height
        vw = rect.height * aspect
      }
      const left = rect.left + (rect.width - vw) / 2
      const top = rect.top + (rect.height - vh) / 2
      return new THREE.Vector2(((e.clientX - left) / vw) * 2 - 1, -((e.clientY - top) / vh) * 2 + 1)
    }
    return new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    )
  }

  /** Where a press went down, until it comes up: a press is a click only if it stayed put. */
  private pressed: { x: number; y: number; pointerId: number } | null = null

  private onPointerDown = (e: PointerEvent): void => {
    this.pressed = null
    if (e.button !== 0) return
    // A held transform owns the pointer: its press confirms it, and picks nothing.
    if (this.modal) return
    // Pointer is on the transform gizmo (axis set on hover) — the gizmo owns
    // this interaction; running selection logic would detach it mid-grab.
    if (this.transform.dragging || this.transform.axis) return
    if (this.currentState().mode === 'deliver') return
    this.pressed = { x: e.clientX, y: e.clientY, pointerId: e.pointerId }
  }

  /**
   * Ends a gizmo drag the gizmo did not end itself, where the hand left it:
   * the move is kept and reported as any drag's is. The gizmo puts its drag
   * down only on a release of the first button, so one let go under another
   * button (the browser tells that last release as the other button's), a
   * touch the browser took away or a lost capture stood for ever: never kept,
   * and `gizmoHeld` true until a whole new click on the view.
   *
   * Not on the window's `blur`: the button is still down then, and the free
   * view's own controls heard that press too and wait in their turning state,
   * kept still only by being switched off while the gizmo drags. A drag ended
   * under a held button switched them on again, and the next move of the
   * pointer swung the view round by the whole way from the press. A window
   * left in mid-drag keeps its drag, which ends at the release.
   */
  private endGizmoDrag = (): void => {
    if (this.transform.dragging) this.transform.pointerUp(null)
  }

  /** A release that leaves no button down ends the drag, whichever button it names. */
  private onEveryButtonUp = (e: PointerEvent): void => {
    if (e.buttons === 0) this.endGizmoDrag()
  }

  private onPointerUp = (e: PointerEvent): void => {
    const pressed = this.pressed
    this.pressed = null
    // A press that was down when a hold began is let go under it: it picks nothing.
    if (this.modal) return
    if (!pressed || pressed.pointerId !== e.pointerId) return
    // A press that travelled was an orbit of the view, and picks nothing.
    if (!isClick(pressed, { x: e.clientX, y: e.clientY })) return
    this.onClick(e)
  }

  private onClick(e: PointerEvent): void {
    const s = this.currentState()
    if (s.mode === 'deliver') return
    // Orientation gizmo (bottom-right) gets first refusal: a hit snaps the free
    // camera to that axis (orbiting the current target) and consumes the click.
    // Only where it is drawn: the corner preview takes its corner whenever a
    // shot is open, and a press there reached the unseen helper and swung the
    // whole view round.
    const pipOpen = s.pipSize !== 'off' && this.shot !== null
    if (!s.lookThrough && !pipOpen && this.viewHelper) {
      this.viewHelper.center.copy(this.controls.target)
      if (this.viewHelper.handleClick(e)) return
    }
    // A press on the corner preview is on the preview, not on what the free
    // view has behind it.
    if (!s.lookThrough && this.pipRect) {
      const rect = this.canvas.getBoundingClientRect()
      const x = e.clientX - rect.left
      const y = e.clientY - rect.top
      const pip = this.pipRect
      if (x >= pip.x && x <= pip.x + pip.w && y >= pip.y && y <= pip.y + pip.h) return
    }
    const ndc = this.pointerNdc(e)
    // The bars beside the shot's picture are not part of it.
    if (Math.abs(ndc.x) > 1 || Math.abs(ndc.y) > 1) return
    this.raycaster.setFromCamera(ndc, s.lookThrough ? this.shotCam : this.freeCam)

    // 1) Placement
    if (!s.readOnly && s.tool?.kind === 'place') {
      const point = this.groundHit()
      if (point) {
        const y = this.surfaceHeightAt(point)
        this.host.report({ kind: 'placed', assetId: s.tool.assetId, x: point.x, y, z: point.z, keepTool: e.altKey })
      }
      return
    }

    // 2) Mark dropping
    if (!s.readOnly && s.tool?.kind === 'mark' && s.selection && s.selection.kind !== 'effect') {
      const point = this.groundHit()
      if (point) {
        if (s.selection.kind === 'entity') {
          this.host.report({ kind: 'markDropped', entityId: s.selection.entityId, time: s.time, x: point.x, z: point.z })
        } else if (s.selection.kind === 'camera') {
          // Keep the shot cam's current height/orientation/lens; move to click.
          this.host.report({
            kind: 'cameraMarkDropped',
            time: s.time,
            x: point.x,
            y: this.shotCam.position.y,
            z: point.z,
            pan: this.shotCam.rotation.y,
            tilt: this.shotCam.rotation.x,
            focalLength: this.currentLens()
          })
        }
      }
      return
    }

    // 3) Selection
    const pickables: THREE.Object3D[] = []
    // What is out of sight in the free view is not there to be pressed.
    for (const [id, v] of this.visuals) if ((s.lookThrough || !s.hidden.includes(id)) && this.timed.shows(id)) pickables.push(v.root)
    // Not through the shot's camera: the body stands exactly where that camera
    // is, a raycaster does not ask whether a thing is drawn, and its lens was
    // the nearest hit of almost every press, so no subject could be picked.
    if (!s.lookThrough) pickables.push(this.cameraBody)
    const hits = this.raycaster.intersectObjects(pickables, true)
    // Label sprites float above heads — picking through them selects what
    // the user actually aimed at.
    const hit = hits.find((h) => !(h.object instanceof THREE.Sprite))
    const effect = this.timed.pick(this.raycaster)
    if (effect && (!hit || effect.distance < hit.distance)) {
      this.host.report({ kind: 'picked', target: { kind: 'effect', effectId: effect.effectId }, additive: false })
      return
    }
    if (hit) {
      let o: THREE.Object3D | null = hit.object
      while (o) {
        if (o.userData.entityId) {
          const id = o.userData.entityId as string
          // Shift-click: build/extend a multi-selection.
          this.host.report({ kind: 'picked', target: { kind: 'entity', entityId: id }, additive: e.shiftKey })
          return
        }
        if (o === this.cameraBody) {
          this.host.report({ kind: 'picked', target: { kind: 'camera' }, additive: false })
          return
        }
        o = o.parent
      }
    }
    // Clicked empty space (shift-click on empty keeps the multi-selection)
    if (!e.shiftKey) this.host.report({ kind: 'picked', target: null, additive: false })
  }

  private groundHit(): THREE.Vector3 | null {
    const target = new THREE.Vector3()
    return this.raycaster.ray.intersectPlane(this.groundPlane, target) ? target : null
  }

  /** Gravity-aware placement: stack on whatever is under the cursor. */
  private surfaceHeightAt(point: THREE.Vector3): number {
    const down = new THREE.Raycaster(
      new THREE.Vector3(point.x, this.docScene && isLargeScene(this.docScene) ? LAYOUT_LIMITS.sizeMaxTallM * 2 : 50, point.z),
      new THREE.Vector3(0, -1, 0)
    )
    // Labels are out of ray tests where they are made (makeUnpickable); a ray
    // with a camera is the second guard against upstream issue 8.
    down.camera = this.freeCam
    const meshes: THREE.Object3D[] = []
    // Not on what the free view has out of sight: a thing put down where a
    // hidden table stands would be left in the air. Through the shot's camera
    // everything is drawn, and is a surface.
    const { hidden, lookThrough } = this.currentState()
    for (const [id, v] of this.visuals) if ((lookThrough || !hidden.includes(id)) && this.timed.shows(id)) meshes.push(v.root)
    const hits = down.intersectObjects(meshes, true).filter((h) => !(h.object instanceof THREE.Sprite))
    return hits.length > 0 ? Math.max(0, hits[0]!.point.y) : 0
  }

  private selectedObject(): THREE.Object3D | null {
    const sel = this.currentState().selection
    if (!sel) return null
    if (sel.kind === 'entity') return this.visuals.get(sel.entityId)?.root ?? null
    if (sel.kind === 'entities') {
      // The last subject that is not the set: the gizmo sits on it, and the
      // rest of the group follows it.
      const ids = sel.entityIds.filter((id) => !isKitAsset(this.visuals.get(id)?.entity.assetId))
      const last = ids[ids.length - 1] ?? sel.entityIds[sel.entityIds.length - 1]
      return last ? (this.visuals.get(last)?.root ?? null) : null
    }
    if (sel.kind === 'mark') return sel.entityId === 'camera' ? this.cameraBody : (this.visuals.get(sel.entityId)?.root ?? null)
    if (sel.kind === 'camera') return this.cameraBody
    if (sel.kind === 'effect') return this.timed.chosenRoom
    return null
  }

  /** Magic Booklet: an effect faces no way, so its handles are those that move it, whatever the mode is. */
  private gizmoMode: 'translate' | 'rotate' = 'translate'
  private applyGizmoMode(): void {
    this.transform.setMode(this.currentState().selection?.kind === 'effect' ? 'translate' : this.gizmoMode)
  }

  /** Set the gizmo mode; entities rotate around Y only (they stay upright). */
  setGizmoMode(mode: 'translate' | 'rotate'): void {
    this.needsRender = true
    this.gizmoMode = mode
    this.applyGizmoMode()
    this.applyGizmoAxisLimits()
  }

  private applyGizmoAxisLimits(): void {
    const sel = this.currentState().selection
    const isEntity = sel?.kind === 'entity' || sel?.kind === 'entities'
    if (this.transform.mode === 'rotate' && isEntity) {
      this.transform.showX = false
      this.transform.showZ = false
      this.transform.showY = true
    } else {
      this.transform.showX = true
      this.transform.showY = true
      this.transform.showZ = true
    }
  }

  private syncSelection(): void {
    const s = this.currentState()
    this.transform.detach()
    this.timed.choose(s.selection?.kind === 'effect' ? s.selection.effectId : null)
    if (s.selection?.kind === 'effect') this.applyTime(s.time)
    this.applyGizmoMode()
    const obj = this.selectedObject()
    this.selectionBox.visible = false
    for (const box of this.extraSelectionBoxes) {
      this.overlay.remove(box)
      box.dispose()
    }
    this.extraSelectionBoxes = []

    const isEntitySel = s.selection?.kind === 'entity' || s.selection?.kind === 'entities'
    const outOfSight = selectedEntityIds(s.selection).some((id) => s.hidden.includes(id))
    if (obj && !s.lookThrough && s.mode !== 'deliver' && !s.readOnly && !this.modal && !outOfSight) {
      // Entities are transformable in BOTH Stage and Shoot (move/rotate);
      // the camera body likewise (drags commit to the active camera mark).
      // A set is the room, not a thing in it: it is picked, never dragged.
      const kitOnly = selectedEntityIds(s.selection).every((id) => isKitAsset(this.visuals.get(id)?.entity.assetId))
      if (isEntitySel && !kitOnly) this.transform.attach(obj)
      if (s.selection?.kind === 'camera') this.transform.attach(this.cameraBody)
      if (s.selection?.kind === 'effect' && this.timed.chosenMoves) this.transform.attach(obj)
      this.applyGizmoAxisLimits()
    }
    if (obj && !outOfSight) {
      this.selectionBox.setFromObject(obj)
      this.selectionBox.visible = true
    }
    // Extra boxes for the other members of a multi-selection. Not through the
    // shot camera, where the main box is hidden too.
    if (s.selection?.kind === 'entities' && !s.lookThrough && s.mode !== 'deliver') {
      for (const id of s.selection.entityIds.slice(0, -1)) {
        const visual = this.visuals.get(id)
        // No box round a subject the free view is not drawing.
        if (!visual || s.hidden.includes(id)) continue
        const box = new THREE.BoxHelper(visual.root, 0x7dd3fc)
        // Under the aids group with the rest: at the scene's root, as upstream
        // had them, they were drawn into exported frames.
        this.overlay.add(box)
        this.extraSelectionBoxes.push(box)
      }
    }

    // Subtle emissive tint on the selected entities (editor-only; cleared in
    // every export pass by renderFrameAt). Cheaper/safer than an OutlinePass —
    // no EffectComposer on the render path.
    this.clearSelectionTint()
    if (!s.lookThrough && s.mode !== 'deliver') {
      const ids = selectedEntityIds(s.selection)
      for (const id of ids) {
        const visual = this.visuals.get(id)
        // Env kits are room-scale — a whole-asset glow paints the entire set.
        // Their selection reads fine from the selection box alone.
        if (visual && !visual.entity.assetId.startsWith('env.')) this.tintEntity(visual.root)
      }
    }

    this.rebuildSelectionDecorations()
  }

  /** Apply a faint emissive glow to every standard material under a root. */
  private tintEntity(root: THREE.Object3D): void {
    const seen = new Set(this.tintedMaterials.map((t) => t.mat))
    root.traverse((child) => {
      const mesh = child as THREE.Mesh
      if (!mesh.isMesh) return
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      for (const m of mats) {
        const std = m as THREE.MeshStandardMaterial
        if (!std || !('emissive' in std) || !std.emissive) continue
        // A material shared across meshes must be recorded once — a second
        // push would remember the TINTED values as "original".
        if (seen.has(std)) continue
        seen.add(std)
        this.tintedMaterials.push({
          mat: std,
          emissive: std.emissive.getHex(),
          intensity: std.emissiveIntensity ?? 1
        })
        std.emissive.setHex(0x2b6cff)
        std.emissiveIntensity = 0.12
      }
    })
  }

  /** Restore every tinted material to its pre-selection emissive. */
  private clearSelectionTint(): void {
    for (const t of this.tintedMaterials) {
      t.mat.emissive.setHex(t.emissive)
      t.mat.emissiveIntensity = t.intensity
    }
    this.tintedMaterials = []
  }

  /** Snapshot doc transforms of every selected entity when a drag starts. */
  private beginGizmoDrag(): void {
    const s = this.currentState()
    if (s.selection?.kind === 'effect' && this.transform.dragging) this.timed.hold()
    const ids = selectedEntityIds(s.selection).filter((id) => !isKitAsset(this.visuals.get(id)?.entity.assetId))
    if (ids.length === 0) {
      this.dragStart = null
      this.dragAnchorId = null
      return
    }
    this.dragAnchorId = ids[ids.length - 1]!
    this.dragStart = new Map()
    for (const id of ids) {
      const visual = this.visuals.get(id)
      if (visual) {
        this.dragStart.set(id, {
          pos: visual.root.position.clone(),
          rotY: visual.root.rotation.y
        })
      }
    }
  }

  /** Rigid-group transform: apply the anchor's drag delta to a member. */
  private groupTransformed(
    start: { pos: THREE.Vector3; rotY: number },
    anchorStart: { pos: THREE.Vector3; rotY: number },
    anchorNow: { pos: THREE.Vector3; rotY: number }
  ): { pos: THREE.Vector3; rotY: number } {
    const dRot = anchorNow.rotY - anchorStart.rotY
    const rel = start.pos.clone().sub(anchorStart.pos)
    const cos = Math.cos(dRot)
    const sin = Math.sin(dRot)
    // Y-rotation of the offset about the anchor pivot (matches heading math)
    const rx = rel.x * cos + rel.z * sin
    const rz = -rel.x * sin + rel.z * cos
    return {
      pos: new THREE.Vector3(anchorNow.pos.x + rx, anchorNow.pos.y + rel.y, anchorNow.pos.z + rz),
      rotY: start.rotY + dRot
    }
  }

  private commitGizmo(): void {
    const s = this.currentState()
    const sel = s.selection
    if (!sel) return

    if (sel.kind === 'camera') {
      // Dragging the camera body is reported with the pose it was left in;
      // whoever owns the document writes the camera key. Rotation reports
      // pan/tilt/roll too (R to rotate).
      const pos = this.cameraBody.position
      const e = new THREE.Euler().setFromQuaternion(this.cameraBody.quaternion, 'YXZ')
      this.host.report({ kind: 'cameraMoved', time: s.time, x: pos.x, y: pos.y, z: pos.z, pan: e.y, tilt: e.x, roll: e.z })
      return
    }

    if (sel.kind === 'effect') {
      const moved = this.timed.letGo()
      if (moved) this.host.report({ kind: 'effectMoved', effectId: moved.effectId, dx: moved.by.x, dy: moved.by.y, dz: moved.by.z })
      this.requestRender()
      return
    }

    const ids = selectedEntityIds(sel).filter((id) => !isKitAsset(this.visuals.get(id)?.entity.assetId))
    if (ids.length === 0) return
    const anchorId = this.dragAnchorId ?? ids[ids.length - 1]!
    const anchorVisual = this.visuals.get(anchorId)
    const anchorStart = this.dragStart?.get(anchorId)
    if (!anchorVisual) return
    const anchorNow = {
      pos: anchorVisual.root.position.clone(),
      rotY: anchorVisual.root.rotation.y
    }
    const dragStart = this.dragStart
    this.dragStart = null
    this.dragAnchorId = null

    const moves: ViewEntityMove[] = []
    for (const id of ids) {
      const start = dragStart?.get(id)
      const next =
        id === anchorId ? anchorNow : anchorStart && start ? this.groupTransformed(start, anchorStart, anchorNow) : null
      if (!next || !start) continue
      // How far the hand moved it, not where it ended: a subject that walks
      // is drawn where its path has it, which is not where the document's
      // transform is, and the owner of the document moves both by this much.
      moves.push({
        entityId: id,
        dx: next.pos.x - start.pos.x,
        dy: next.pos.y - start.pos.y,
        dz: next.pos.z - start.pos.z,
        dRotationY: next.rotY - start.rotY
      })
    }
    if (moves.length > 0) this.host.report({ kind: 'moved', moves })
    this.requestRender()
  }

  /**
   * Puts every subject back where the document says it is. For the owner of
   * the document to call when a reported move was refused: the drag left the
   * visuals where the hand let go, and nothing else would move them back.
   */
  revertToDocument(): void {
    for (const visual of this.visuals.values()) this.applyEntityBase(visual)
    this.applyTime(this.currentState().time)
    this.syncSelection()
    this.requestRender()
  }

  /**
   * Ground snap: rest each selected entity's base on whatever is under it
   * (the floor, a table, a truck bed) — one click, no fiddling with Y.
   */
  snapSelectionToGround(): void {
    const s = this.currentState()
    const ids = selectedEntityIds(s.selection)
    if (ids.length === 0 || s.readOnly) return
    const moves: ViewEntityMove[] = []
    for (const id of ids) {
      const visual = this.visuals.get(id)
      if (!visual || visual.entity.attachedTo) continue
      const box = new THREE.Box3().setFromObject(visual.root)
      if (box.isEmpty()) continue
      // Surface under the entity's center, ignoring itself.
      const center = box.getCenter(new THREE.Vector3())
      const down = new THREE.Raycaster(
        new THREE.Vector3(center.x, box.min.y - 0.01, center.z),
        new THREE.Vector3(0, -1, 0)
      )
      // Labels are out of ray tests where they are made (makeUnpickable); a ray
      // with a camera is the second guard against upstream issue 8.
      down.camera = this.freeCam
      const others: THREE.Object3D[] = []
      for (const [otherId, v] of this.visuals) {
        if (otherId !== id && (s.lookThrough || !s.hidden.includes(otherId))) others.push(v.root)
      }
      const hits = down
        .intersectObjects(others, true)
        .filter((h) => !(h.object instanceof THREE.Sprite))
      const surfaceY = hits.length > 0 ? Math.max(0, hits[0]!.point.y) : 0
      const dy = surfaceY - box.min.y
      if (Math.abs(dy) < 1e-4 || isKitAsset(visual.entity.assetId)) continue
      moves.push({ entityId: id, dx: 0, dy, dz: 0, dRotationY: 0 })
    }
    if (moves.length > 0) this.host.report({ kind: 'moved', moves })
  }


  /* --------------------------- held transforms -------------------------- */

  /** A gizmo drag or a held transform has the selection: the shot's own pose is not applied to it. */
  private get holding(): boolean {
    return this.transform.dragging || this.modal !== null
  }

  /**
   * The gizmo has the selection by the pointer, its button down. For the owner
   * of the document: a drag is reported as a distance when it ends, so a step
   * taken back or brought on under it would have that distance written onto
   * another document.
   */
  get gizmoHeld(): boolean {
    return this.transform.dragging
  }

  /**
   * Takes hold of the selection for a transform driven from outside the view
   * (layout-view-modal.ts): the selected subjects, or the camera. Null where
   * there is nothing to hold, or the view is not one to edit in.
   */
  beginModal(): { target: 'subjects' | 'camera'; shapes?: boolean } | null {
    if (this.modal || this.transform.dragging) return null
    const s = this.currentState()
    if (s.readOnly || s.mode === 'deliver' || s.lookThrough) return null
    if (s.selection?.kind === 'camera') {
      this.modal = {
        target: 'camera',
        pivot: this.cameraBody.position.clone(),
        cameraStart: { pos: this.cameraBody.position.clone(), rotation: this.cameraBody.rotation.clone() },
        scales: new Map()
      }
    } else {
      this.beginGizmoDrag()
      const anchor = this.dragAnchorId ? this.dragStart?.get(this.dragAnchorId) : undefined
      if (!this.dragStart || !anchor) {
        this.dragStart = null
        this.dragAnchorId = null
        return null
      }
      const scales = new Map<string, number>()
      for (const id of this.dragStart.keys()) scales.set(id, this.visuals.get(id)?.root.scale.x ?? 1)
      const held = [...this.dragStart.keys()].map((id) => this.visuals.get(id)?.entity)
      const shapes = held.every((entity) => entity !== undefined && isLayoutShape(entity.assetId))
      this.modal = { target: 'subjects', pivot: anchor.pos.clone(), cameraStart: null, scales, shapes, axis: null }
    }
    // The hold owns the pointer: no orbit under it, and no gizmo to grab.
    this.controls.enabled = false
    this.transform.detach()
    this.requestRender()
    return { target: this.modal.target, shapes: this.modal.shapes }
  }

  /**
   * What the pointer at a place on the page says to a held transform: where
   * its ray meets the level plane at the held thing's height, the height at
   * which it meets the upright plane through the held thing that faces the
   * view, and the pointer in the view's own pixels.
   */
  modalSample(clientX: number, clientY: number): { ground: { x: number; z: number } | null; height: number | null; screen: { x: number; y: number } } {
    const rect = this.canvas.getBoundingClientRect()
    const screen = { x: clientX - rect.left, y: clientY - rect.top }
    const pivot = this.modal?.pivot
    if (!pivot || rect.width === 0 || rect.height === 0) return { ground: null, height: null, screen }
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2((screen.x / rect.width) * 2 - 1, -(screen.y / rect.height) * 2 + 1), this.freeCam)
    const point = new THREE.Vector3()
    const level = new THREE.Plane(new THREE.Vector3(0, 1, 0), -pivot.y)
    // Near the horizon the ray meets the level a long way off: no place to move a thing to.
    const ground = ray.ray.intersectPlane(level, point) && point.distanceTo(pivot) < (this.docScene && isLargeScene(this.docScene) ? MODAL_LARGE_REACH_M : MODAL_REACH_M) ? { x: point.x, z: point.z } : null
    const facing = new THREE.Vector3()
    this.freeCam.getWorldDirection(facing)
    facing.y = 0
    let height: number | null = null
    // Straight down there is no upright plane that faces the view.
    if (facing.lengthSq() > 1e-4) {
      const upright = new THREE.Plane().setFromNormalAndCoplanarPoint(facing.normalize(), pivot)
      if (ray.ray.intersectPlane(upright, point)) height = point.y
    }
    return { ground, height, screen }
  }

  /** Where the held thing was when the hold began, in the view's own pixels. */
  modalPivot(): { x: number; y: number } | null {
    if (!this.modal) return null
    const rect = this.canvas.getBoundingClientRect()
    const at = this.modal.pivot.clone().project(this.freeCam)
    return { x: ((at.x + 1) / 2) * rect.width, y: ((1 - at.y) / 2) * rect.height }
  }

  /**
   * Draws the held selection this far from where the hold began. A group is
   * carried round its anchor, as a gizmo drag carries it, and sized about it.
   * Answers the size the anchor was drawn at, as a ratio of what it was: the
   * layout's limits may have held it short of the one asked for.
   */
  previewModal(delta: { dx: number; dy: number; dz: number; dRotationY: number; scale: number; sizeAxis?: 'x' | 'y' | 'z' }): number | undefined {
    const modal = this.modal
    if (!modal) return undefined
    let drawn: number | undefined
    if (modal.cameraStart) {
      const start = modal.cameraStart
      this.cameraBody.position.set(start.pos.x + delta.dx, Math.max(Math.min(0.1, start.pos.y), start.pos.y + delta.dy), start.pos.z + delta.dz)
      this.cameraBody.rotation.copy(start.rotation)
      this.cameraBody.rotation.y = start.rotation.y + delta.dRotationY
    } else if (this.dragStart && this.dragAnchorId) {
      const anchor = this.dragStart.get(this.dragAnchorId)
      if (!anchor) return undefined
      modal.axis = delta.sizeAxis ?? null
      const cos = Math.cos(delta.dRotationY)
      const sin = Math.sin(delta.dRotationY)
      for (const [id, start] of this.dragStart) {
        const visual = this.visuals.get(id)
        if (!visual) continue
        const was = modal.scales.get(id) ?? 1
        // One side of a shape: it stays where it stands and grows along that axis alone.
        if (delta.sizeAxis) {
          const box = layoutEntityBox(visual.entity)
          const side = box.max[delta.sizeAxis] - box.min[delta.sizeAxis]
          const most = delta.sizeAxis === 'y' ? LAYOUT_LIMITS.sizeMaxTallM : LAYOUT_LIMITS.sizeMaxM
          const ratio = THREE.MathUtils.clamp(delta.scale, LAYOUT_LIMITS.sizeMinM / side, most / side)
          visual.root.position.copy(start.pos)
          visual.root.rotation.y = start.rotY
          visual.root.scale.setScalar(was)
          visual.root.scale[delta.sizeAxis] = was * ratio
          if (id === this.dragAnchorId) drawn = ratio
          continue
        }
        const size = THREE.MathUtils.clamp(was * delta.scale, MODAL_SIZE_MIN, MODAL_SIZE_MAX)
        const rel = start.pos.clone().sub(anchor.pos).multiplyScalar(was > 0 ? size / was : 1)
        visual.root.position.set(
          anchor.pos.x + delta.dx + rel.x * cos + rel.z * sin,
          Math.max(0, anchor.pos.y + delta.dy + rel.y),
          anchor.pos.z + delta.dz - rel.x * sin + rel.z * cos
        )
        visual.root.rotation.y = start.rotY + delta.dRotationY
        visual.root.scale.setScalar(size)
        if (id === this.dragAnchorId) drawn = was > 0 ? size / was : 1
      }
    }
    // The boxes are fitted after a frame is drawn, which is a frame late for a
    // view that draws only when asked: they go with the selection here.
    const held = this.selectedObject()
    if (held) this.selectionBox.setFromObject(held)
    for (const box of this.extraSelectionBoxes) box.update()
    this.requestRender()
    return drawn
  }

  /**
   * Lets go of the held selection. Confirmed, it is reported as a gizmo drag
   * is, with how each subject's size changed as well; cancelled, everything
   * goes back to where the document has it.
   */
  endModal(commit: boolean): void {
    const modal = this.modal
    if (!modal) return
    this.modal = null
    this.controls.enabled = true
    const dragStart = this.dragStart
    this.dragStart = null
    this.dragAnchorId = null
    if (!commit) {
      this.revertToDocument()
      return
    }
    const real = (value: number): number => (Math.abs(value) < 1e-9 ? 0 : value)
    if (modal.cameraStart) {
      const pos = this.cameraBody.position
      const e = new THREE.Euler().setFromQuaternion(this.cameraBody.quaternion, 'YXZ')
      // A hold confirmed where it began is no move of the camera, and keys nothing.
      if (pos.distanceTo(modal.cameraStart.pos) > 1e-9 || Math.abs(e.y - modal.cameraStart.rotation.y) > 1e-9) {
        this.host.report({ kind: 'cameraMoved', time: this.currentState().time, x: pos.x, y: pos.y, z: pos.z, pan: e.y, tilt: e.x, roll: e.z })
      }
    } else {
      const moves: ViewEntityMove[] = []
      for (const [id, start] of dragStart ?? []) {
        const visual = this.visuals.get(id)
        if (!visual) continue
        const was = modal.scales.get(id) ?? 1
        const ratio = was > 0 ? visual.root.scale[modal.axis ?? 'x'] / was : 1
        moves.push({
          entityId: id,
          dx: real(visual.root.position.x - start.pos.x),
          dy: real(visual.root.position.y - start.pos.y),
          dz: real(visual.root.position.z - start.pos.z),
          dRotationY: real(visual.root.rotation.y - start.rotY),
          ...(Math.abs(ratio - 1) < 1e-9 ? {} : { scale: ratio, ...(modal.axis ? { sizeAxis: modal.axis } : {}) })
        })
      }
      if (moves.length > 0) this.host.report({ kind: 'moved', moves })
    }
    // The document may not have changed (a hold confirmed where it began):
    // the gizmo comes back all the same.
    this.syncSelection()
    this.requestRender()
  }

  /* ----------------------------- view commands -------------------------- */

  /**
   * Looks at the view's centre from along an axis, from as far as it was: the
   * front is seen from +Z, the right from +X, the top from above.
   */
  viewFrom(side: 'front' | 'back' | 'left' | 'right' | 'top'): void {
    const target = this.controls.target
    const distance = Math.max(0.5, this.freeCam.position.distanceTo(target))
    const along: Record<typeof side, [number, number, number]> = {
      front: [0, 0, 1],
      back: [0, 0, -1],
      right: [1, 0, 0],
      left: [-1, 0, 0],
      top: [0, 1, 0]
    }
    const [x, y, z] = along[side]
    this.freeCam.position.set(target.x + x * distance, target.y + y * distance, target.z + z * distance)
    this.viewMoved()
  }

  /**
   * The free camera was put somewhere by a command. Its matrices are brought
   * up to date here and not at the next frame: a hold begun, or a subject's
   * place on the page asked for, before that frame reads the camera as it is.
   */
  private viewMoved(): void {
    this.controls.update()
    this.freeCam.updateMatrixWorld()
    this.requestRender()
  }

  /**
   * Fits what is selected into the free view, or every subject where nothing
   * is selected. The view keeps the direction it was looking in.
   */
  frameSelection(): void {
    const s = this.currentState()
    const box = new THREE.Box3()
    const ids = selectedEntityIds(s.selection)
    if (s.selection?.kind === 'mark' && s.selection.entityId !== 'camera') ids.push(s.selection.entityId)
    for (const id of ids) {
      const visual = this.visuals.get(id)
      if (visual) box.expandByObject(visual.root)
    }
    const effectRoom = s.selection?.kind === 'effect' ? this.timed.chosenRoom : null
    if (effectRoom) box.expandByObject(effectRoom)
    // Weather has no place: everything is fitted, as with nothing selected.
    if (box.isEmpty() && s.selection && s.selection.kind !== 'effect') box.expandByObject(this.cameraBody)
    if (box.isEmpty()) {
      for (const [id, visual] of this.visuals) {
        if (!isKitAsset(visual.entity.assetId) && !s.hidden.includes(id)) box.expandByObject(visual.root)
      }
    }
    if (box.isEmpty()) for (const visual of this.visuals.values()) box.expandByObject(visual.root)
    if (box.isEmpty()) return
    const sphere = box.getBoundingSphere(new THREE.Sphere())
    const radius = Math.max(sphere.radius, 0.75)
    const vfov = THREE.MathUtils.degToRad(this.freeCam.fov)
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.freeCam.aspect)
    const distance = (radius / Math.sin(Math.min(vfov, hfov) / 2)) * 1.15
    const direction = this.freeCam.position.clone().sub(this.controls.target)
    if (direction.lengthSq() < 1e-6) direction.set(1, 0.8, 1)
    direction.normalize()
    this.controls.target.copy(sphere.center)
    this.freeCam.position.copy(sphere.center).addScaledVector(direction, distance)
    this.viewMoved()
  }

  /**
   * Turns the free view about its centre by these angles, in radians: to the
   * side, and up or down as far as straight above and the floor.
   */
  orbitBy(azimuth: number, polar: number): void {
    const offset = this.freeCam.position.clone().sub(this.controls.target)
    const around = new THREE.Spherical().setFromVector3(offset)
    around.theta += azimuth
    around.phi = THREE.MathUtils.clamp(around.phi + polar, 0.01, this.controls.maxPolarAngle)
    this.freeCam.position.copy(this.controls.target).add(offset.setFromSpherical(around))
    this.viewMoved()
  }

  /** Brings the free view nearer its centre (a factor under 1) or takes it farther. */
  zoomBy(factor: number): void {
    const offset = this.freeCam.position.clone().sub(this.controls.target)
    const from = offset.length()
    // A giant is looked at from farther off than that, and zooming out never brings it nearer.
    offset.setLength(THREE.MathUtils.clamp(from * factor, Math.min(0.5, from), Math.max(400, from)))
    this.freeCam.position.copy(this.controls.target).add(offset)
    this.viewMoved()
  }

  /** Draws the subjects the studio has put out of sight (`show`), or leaves them out. */
  private showHidden(show: boolean): void {
    const hidden = this.currentState().hidden
    for (const [id, visual] of this.visuals) visual.root.visible = (show || !hidden.includes(id)) && this.timed.shows(id)
  }

  /* --------------------------- camera commands -------------------------- */

  private currentLens(): number {
    if (!this.evaluator || !this.shot) return 35
    return this.evaluator.evaluate(this.currentState().time).camera.focalLength
  }
  /** Where the view's own camera is and how it is aimed: the pose a "set camera here" keys. */
  viewPose(): { x: number; y: number; z: number; pan: number; tilt: number; focalLength: number } {
    const cam = this.currentState().lookThrough ? this.shotCam : this.freeCam
    const pos = cam.position
    // Extract pan/tilt from the camera's world direction.
    const dir = new THREE.Vector3()
    cam.getWorldDirection(dir)
    const pan = headingOf({ x: dir.x, y: 0, z: dir.z })
    const tilt = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1))
    return { x: pos.x, y: pos.y, z: pos.z, pan, tilt, focalLength: this.currentLens() }
  }

  /**
   * Where the editor camera is looking, on the ground, facing back at the
   * camera — the natural spot to drop a staged sequence.
   */
  viewCenterOnGround(): { x: number; z: number; heading: number } {
    const dir = new THREE.Vector3()
    this.freeCam.getWorldDirection(dir)
    const heading = headingOf({ x: -dir.x, y: 0, z: -dir.z })
    const ray = new THREE.Ray(this.freeCam.position.clone(), dir)
    const point = new THREE.Vector3()
    if (ray.intersectPlane(this.groundPlane, point)) {
      return { x: point.x, z: point.z, heading }
    }
    // Looking at the horizon: use a spot 12m ahead at ground level.
    const ahead = this.freeCam.position.clone().add(dir.multiplyScalar(12))
    return { x: ahead.x, z: ahead.z, heading }
  }

  /* ------------------------------- playback ----------------------------- */

  private applyTime(t: number): void {
    if (!this.evaluator || !this.docScene || !this.shot) return
    const state = withSpokenMouths(this.evaluator.evaluate(t), this.docScene, this.shot, t)

    // An active gizmo drag owns this object's transform: re-applying the
    // evaluator pose every frame would freeze the drag in place. Same for
    // every member of a live group drag.
    const tracked = trackedEntityIds(this.docScene, this.shot)
    const adjusted = ({ entity }: { entity: Entity }): boolean => this.holding && !!this.dragStart?.has(entity.id)
    poseStandIns(
      this.visuals,
      state,
      t,
      tracked,
      (visual) => adjusted(visual) || (this.transform.dragging && this.transform.object === visual.root)
    )

    // Live group drag: the other members of a multi-selection follow the
    // anchor rigidly while the gizmo moves it.
    if (this.transform.dragging && this.dragStart && this.dragAnchorId) {
      const anchorVisual = this.visuals.get(this.dragAnchorId)
      const anchorStart = this.dragStart.get(this.dragAnchorId)
      if (anchorVisual && anchorStart) {
        const anchorNow = {
          pos: anchorVisual.root.position.clone(),
          rotY: anchorVisual.root.rotation.y
        }
        for (const [id, start] of this.dragStart) {
          if (id === this.dragAnchorId) continue
          const member = this.visuals.get(id)
          if (!member) continue
          const next = this.groupTransformed(start, anchorStart, anchorNow)
          member.root.position.copy(next.pos)
          member.root.rotation.y = next.rotY
        }
      }
    }

    // Attached entities ride their parent's CURRENT visual, but for one that is
    // being adjusted.
    followParents(this.visuals, tracked, adjusted)

    // A lamp on something goes where that is drawn, a drag of it included.
    this.lamps.follow((entityId) => this.visuals.get(entityId)?.root)

    aimShotCamera(this.shotCam, state.camera, this.shot)
    this.fitRange(this.shotCam, SHOT_NEAR_M)

    // Camera body visual follows the shot camera — unless the user is
    // dragging it (the drag commits to a camera mark on release).
    if (!(this.transform.dragging && this.transform.object === this.cameraBody) && this.modal?.target !== 'camera') {
      this.cameraBody.position.copy(this.shotCam.position)
      this.cameraBody.rotation.copy(this.shotCam.rotation)
    }

    this.timed.apply(t, this.shotCam.position, (id) => this.visuals.get(id)?.root ?? null)
  }

  private loop = (): void => {
    if (this.disposed) return
    this.raf = requestAnimationFrame(this.loop)
    const now = performance.now()
    const dt = Math.min(0.1, (now - this.lastFrameAt) / 1000)
    this.lastFrameAt = now
    let s = this.currentState()
    if (s.playing && this.shot) {
      const t = s.time + dt
      if (t < this.shot.duration) this.host.setClock({ time: t })
      else if (s.loop) this.host.setClock({ time: 0 })
      // A shot that does not loop stops on its last moment.
      else this.host.setClock({ time: this.shot.duration, playing: false })
      s = this.currentState()
    }
    // While something else draws the scene (an export, Deliver's clean view),
    // it owns scene state; rendering the live view concurrently would perturb
    // it mid-frame. The clock above still runs: Deliver plays the shot from it.
    if (this.suspendLive) return
    // true while the view's camera is still moving: a drag, or the glide after
    // one, which ends a set time after the pointer is let go.
    const cameraMoved = this.glide.step(now, dt)
    const helperMoving = !!this.viewHelper?.animating
    if (helperMoving) this.viewHelper!.update(dt)

    // Resize
    const { w, h } = this.viewSize
    const size = this.renderer.getSize(this.sizeScratch)
    const resized = size.x !== w || size.y !== h
    if (resized) {
      this.renderer.setSize(w, h, false)
      this.freeCam.aspect = w / h
      this.freeCam.updateProjectionMatrix()
    }

    if (!(this.needsRender || cameraMoved || helperMoving || resized || s.playing || this.transform.dragging)) {
      this.stillTick = true
      return
    }
    this.stillTick = false
    this.needsRender = false
    this.applyTime(s.time)

    this.overlay.visible = s.mode !== 'deliver'
    this.cameraBody.visible = !s.lookThrough && s.mode !== 'deliver'
    // A camera key's mark is drawn where the camera stands, so through the
    // lens the nearest one filled a third of the frame.
    for (const mark of this.cameraMarkObjects) mark.visible = !s.lookThrough

    // Fitted before the frame is drawn. Upstream fitted them after it and drew
    // every frame, so the next one showed them; drawn on demand, a jump of the
    // playhead left the boxes where their subjects had stood.
    // Keep selection box tracking its object. Hide it entirely in
    // look-through/deliver (a camera-selection helper drawn from inside the
    // camera reads as a stray line across the frame).
    if (s.lookThrough || s.mode === 'deliver') {
      this.selectionBox.visible = false
    } else if (s.selection) {
      const obj = this.selectedObject()
      if (obj && !selectedEntityIds(s.selection).some((id) => s.hidden.includes(id))) {
        this.selectionBox.setFromObject(obj)
        this.selectionBox.visible = true
      }
      // The boxes of the rest of a multi-selection follow their subjects too
      // (upstream updated only the last-picked one's, so the others stayed
      // where their subjects stood when they were picked).
      for (const box of this.extraSelectionBoxes) box.update()
    }

    // The shot's camera sees every subject; the free view leaves out the ones
    // put out of sight (ViewportHostState.hidden).
    this.showHidden(s.lookThrough || s.mode === 'deliver')
    if (s.lookThrough || s.mode === 'deliver') {
      // Letterboxed shot-camera view.
      const aspect = this.shot ? ASPECT_RATIOS[this.shot.aspect] : 16 / 9
      let vw = w
      let vh = Math.round(w / aspect)
      if (vh > h) {
        vh = h
        vw = Math.round(h * aspect)
      }
      const vx = Math.floor((w - vw) / 2)
      const vy = Math.floor((h - vh) / 2)
      this.renderer.setScissorTest(true)
      this.renderer.setClearColor(0x000000)
      this.renderer.setScissor(0, 0, w, h)
      this.renderer.setViewport(0, 0, w, h)
      this.renderer.clear()
      this.renderer.setScissor(vx, vy, vw, vh)
      this.renderer.setViewport(vx, vy, vw, vh)
      this.renderer.render(this.scene, this.shotCam)
      this.renderer.setScissorTest(false)
      this.onViewRect?.({ x: vx, y: h - vy - vh, w: vw, h: vh })
    } else {
      this.renderer.setViewport(0, 0, w, h)
      this.fitRange(this.freeCam, FREE_NEAR_M)
      this.grid.position.y = this.docScene ? -gridDrop(this.docScene, this.freeCam.position.y) : 0
      this.renderer.render(this.scene, this.freeCam)
      this.onViewRect?.(null)

      // Picture-in-picture live shot preview (bottom-right): always shows
      // what the SHOT camera sees — chrome-free, like the export will be.
      // (mode is never 'deliver' in this branch — that renders look-through)
      if (s.pipSize !== 'off' && this.shot) {
        const frac = s.pipSize === 'small' ? 0.18 : s.pipSize === 'large' ? 0.42 : 0.28
        const aspect = ASPECT_RATIOS[this.shot.aspect]
        const pw = Math.max(120, Math.round(w * frac))
        const ph = Math.round(pw / aspect)
        const margin = 14
        const px = w - pw - margin
        const py = margin // GL viewport origin is bottom-left

        // The aids group holds the camera body, the selection boxes and the
        // gizmo too, so hiding it is hiding them all.
        const overlayWas = this.overlay.visible
        this.overlay.visible = false
        this.showHidden(true)

        // The PiP mirrors the shot as it will export — selection tint is
        // editor chrome and must not color it.
        for (const t of this.tintedMaterials) {
          t.mat.emissive.setHex(t.emissive)
          t.mat.emissiveIntensity = t.intensity
        }

        this.shotCam.aspect = aspect
        this.shotCam.updateProjectionMatrix()
        this.renderer.setScissorTest(true)
        this.renderer.setScissor(px, py, pw, ph)
        this.renderer.setViewport(px, py, pw, ph)
        this.renderer.render(this.scene, this.shotCam)
        this.renderer.setScissorTest(false)

        for (const t of this.tintedMaterials) {
          t.mat.emissive.setHex(0x2b6cff)
          t.mat.emissiveIntensity = 0.12
        }
        this.showHidden(false)
        this.overlay.visible = overlayWas
        this.pipRect = { x: px, y: h - py - ph, w: pw, h: ph }
        this.onPipRect?.(this.pipRect)
      } else {
        this.pipRect = null
        this.onPipRect?.(null)
      }

      // Orientation gizmo, bottom-right. Editor-only: its own corner viewport,
      // rendered after the scene, never part of any export. (This branch is the
      // free-cam view — mode is already stage/shoot here.)
      // Skip it while the PiP is open: three's ViewHelper hardcodes the same
      // bottom-right corner the PiP overlay occupies.
      const pipOpen = s.pipSize !== 'off' && this.shot !== null
      if (!pipOpen) {
        this.renderer.setViewport(0, 0, w, h)
        // autoClear must be off here: the helper's internal render() would
        // otherwise clear the whole canvas (clears ignore viewports), wiping
        // the scene that was just drawn. It clearDepth()s on its own.
        const autoClearWas = this.renderer.autoClear
        this.renderer.autoClear = false
        this.viewHelper?.render(this.renderer)
        this.renderer.autoClear = autoClearWas
      }
    }


    this.counts.frames++
    if (this.counts.frames === 1) this.onFirstFrame?.()
  }

  /* -------------------------- export render hook ------------------------ */

  /** Camera-to-scene distance range at the CURRENT applied time. */
  private measureDepthRange(): { near: number; far: number } {
    const camPos = this.shotCam.position
    let minD = Infinity
    let maxD = 0
    const box = new THREE.Box3()
    for (const v of this.visuals.values()) {
      box.setFromObject(v.root)
      if (box.isEmpty()) continue
      minD = Math.min(minD, Math.max(0.1, box.distanceToPoint(camPos)))
      const center = box.getCenter(new THREE.Vector3())
      const radius = box.getSize(new THREE.Vector3()).length() / 2
      maxD = Math.max(maxD, camPos.distanceTo(center) + radius)
    }
    if (!isFinite(minD)) return { near: 0.5, far: 30 }
    return { near: minD, far: maxD }
  }

  /**
   * Shot-wide depth range: union of per-frame ranges sampled across the
   * duration, so the exported depth gradient never re-normalizes mid-shot.
   */
  computeShotDepthRange(duration: number, samples = 24): { near: number; far: number } {
    let near = Infinity
    let far = 0
    for (let i = 0; i <= samples; i++) {
      this.applyTime((i / samples) * duration)
      const r = this.measureDepthRange()
      near = Math.min(near, r.near)
      far = Math.max(far, r.far)
    }
    if (!isFinite(near)) return { near: 0.5, far: 30 }
    return { near, far }
  }

  /**
   * Deterministically render one frame at time t into an export renderer.
   * Used by the exporter (offscreen canvas) and stills/diagram generation.
   */
  renderFrameAt(
    exportRenderer: THREE.WebGLRenderer,
    t: number,
    width: number,
    height: number,
    pass: RenderPass,
    opts: { showLabels: boolean; camera?: THREE.Camera; depthRange?: { near: number; far: number } } = {
      showLabels: true
    }
  ): void {
    // A clip is of the layout, not of what the studio has put out of sight.
    // After the shot is put at t, which says who is there then.
    this.applyTime(t)
    this.showHidden(true)
    // Editor aids must never reach an export. All of them hang under this one
    // group: grid, marks, paths, camera body, every selection box, the gizmo.
    const overlayWas = this.overlay.visible
    this.overlay.visible = false
    // Entities the filmmaker excluded from exports stay editor-only.
    const excludedStates: [THREE.Object3D, boolean][] = []
    for (const v of this.visuals.values()) {
      if (v.entity.excludeFromExport) {
        excludedStates.push([v.root, v.root.visible])
        v.root.visible = false
      }
    }
    const labelStates: [THREE.Sprite, boolean][] = []
    for (const v of this.visuals.values()) {
      if (v.label) {
        labelStates.push([v.label, v.label.visible])
        v.label.visible = opts.showLabels && pass === 'clean'
      }
    }
    // Selection emissive tint must never reach exported pixels — neutralize it
    // for the duration of the render, then restore the editor glow.
    const tintWas = this.tintedMaterials.map((t) => ({ hex: t.mat.emissive.getHex(), intensity: t.mat.emissiveIntensity }))
    for (const t of this.tintedMaterials) {
      t.mat.emissive.setHex(t.emissive)
      t.mat.emissiveIntensity = t.intensity
    }
    // The physical sky belongs in the clean plate only — as a giant textured
    // box it would swamp the depth/normal passes (background, not geometry).
    const skyWas = this.sky.visible
    if (pass !== 'clean') this.sky.visible = false
    const effectsBack = pass === 'clean' ? null : this.timed.standAside()
    const bgWas = this.scene.background
    const fogWas = this.scene.fog
    if (pass === 'depth') {
      // Use the shot-wide range when provided (exporter precomputes it so
      // the gradient is temporally stable); fall back to this frame's range.
      const range = opts.depthRange ?? this.measureDepthRange()
      this.depthMaterial.uniforms.uNear!.value = range.near
      this.depthMaterial.uniforms.uFar!.value = Math.max(range.far, range.near + 1)
      this.scene.overrideMaterial = this.depthMaterial
      this.scene.background = new THREE.Color(0x000000)
      this.scene.fog = null
    } else if (pass === 'normal') {
      this.scene.overrideMaterial = this.normalMaterial
      this.scene.background = new THREE.Color(0x000000)
      this.scene.fog = null
    }

    const cam = (opts.camera as THREE.PerspectiveCamera) ?? this.shotCam
    if (cam === this.shotCam) {
      this.shotCam.aspect = width / height
      this.shotCam.updateProjectionMatrix()
    }
    exportRenderer.setSize(width, height, false)
    exportRenderer.setViewport(0, 0, width, height)
    // Render twice: the first render after another GL context has touched
    // shared three.js state can differ by one warm-up frame; the second is
    // always converged. Byte-determinism is worth one extra rasterization.
    exportRenderer.render(this.scene, cam)
    exportRenderer.render(this.scene, cam)

    this.scene.overrideMaterial = null
    this.scene.background = bgWas
    this.scene.fog = fogWas
    this.sky.visible = skyWas
    effectsBack?.()
    // Restore the editor selection tint.
    this.tintedMaterials.forEach((t, i) => {
      const w = tintWas[i]
      if (w) {
        t.mat.emissive.setHex(w.hex)
        t.mat.emissiveIntensity = w.intensity
      }
    })
    this.overlay.visible = overlayWas
    for (const [sprite, was] of labelStates) sprite.visible = was
    for (const [root, was] of excludedStates) root.visible = was
  }

}
