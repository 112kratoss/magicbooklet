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
import { GAITS } from '../engine/gaits'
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
import { buildAsset, markMesh, labelSprite, type BuiltAsset } from './builders'

const RAD2DEG = 180 / Math.PI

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
  private sun: THREE.DirectionalLight
  private ambient: THREE.HemisphereLight
  private clubLights: THREE.PointLight[] = []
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

  constructor(canvas: HTMLCanvasElement, host: ViewportHost) {
    this.canvas = canvas
    this.host = host
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    // Shadow type, tone mapping and colour space come from one table shared
    // with every other renderer the studio makes (layout-view-looks.ts).
    configureRenderer(this.renderer, 'editor')

    this.scene.background = new THREE.Color(0x1a1c20)

    this.freeCam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 500)
    this.freeCam.position.set(9, 7, 9)
    this.shotCam = new THREE.PerspectiveCamera(35, 16 / 9, 0.05, 500)
    this.shotCam.rotation.order = 'YXZ'

    this.controls = new OrbitControls(this.freeCam, canvas)
    this.controls.enableDamping = true
    this.controls.dampingFactor = VIEW_DAMPING_AT_60
    this.controls.maxPolarAngle = Math.PI / 2 - 0.02
    this.controls.target.set(0, 1, 0)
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
    this.evaluator = docScene && shot ? new ShotEvaluator(docScene, shot) : null

    // --- diff entities
    const wanted = new Map((docScene?.entities ?? []).map((e) => [e.id, e]))
    for (const [id, visual] of this.visuals) {
      if (!wanted.has(id)) {
        this.removeEntityVisual(visual)
        this.visuals.delete(id)
      }
    }
    for (const entity of wanted.values()) {
      const existing = this.visuals.get(entity.id)
      // By value, not by identity: every edit hands the view new objects for
      // every entity, and upstream's `existing.entity.params !== entity.params`
      // rebuilt each person that had parameters on every edit anywhere.
      if (!existing || existing.visualKey !== entityVisualKey(entity)) {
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
    this.applyTime(s.time)
    this.syncSelection()
  }

  /** Remove a visual and free its GPU resources (long sessions must not leak). */
  private removeEntityVisual(visual: EntityVisual): void {
    this.scene.remove(visual.root)
    visual.root.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Line) {
        o.geometry.dispose()
        const mats = Array.isArray(o.material) ? o.material : [o.material]
        for (const m of mats) m.dispose()
      }
      if (o instanceof THREE.Sprite) {
        o.material.map?.dispose()
        o.material.dispose()
      }
    })
  }

  private addEntityVisual(entity: Entity): void {
    const built = buildAsset(entity.assetId, entity.params)
    const root = new THREE.Group()
    root.add(built.group)
    root.userData.entityId = entity.id
    this.scene.add(root)
    const visual: EntityVisual = { entity, built, root, visualKey: entityVisualKey(entity), labelKey: '' }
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
    this.sun.color.set(p.sunColor)
    this.scene.background = new THREE.Color(p.bg)
    for (const l of this.clubLights) l.intensity = p.club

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

    this.scene.fog = env.fog > 0.01 ? new THREE.FogExp2(p.bg, env.fog * 0.06) : null
  }

  /* ------------------------------ interaction --------------------------- */

  private pointerNdc(e: PointerEvent): THREE.Vector2 {
    const rect = this.canvas.getBoundingClientRect()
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
    // Pointer is on the transform gizmo (axis set on hover) — the gizmo owns
    // this interaction; running selection logic would detach it mid-grab.
    if (this.transform.dragging || this.transform.axis) return
    if (this.currentState().mode === 'deliver') return
    this.pressed = { x: e.clientX, y: e.clientY, pointerId: e.pointerId }
  }

  private onPointerUp = (e: PointerEvent): void => {
    const pressed = this.pressed
    this.pressed = null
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
    if (!s.lookThrough && this.viewHelper) {
      this.viewHelper.center.copy(this.controls.target)
      if (this.viewHelper.handleClick(e)) return
    }
    const ndc = this.pointerNdc(e)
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
    if (!s.readOnly && s.tool?.kind === 'mark' && s.selection) {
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
    for (const v of this.visuals.values()) pickables.push(v.root)
    pickables.push(this.cameraBody)
    const hits = this.raycaster.intersectObjects(pickables, true)
    // Label sprites float above heads — picking through them selects what
    // the user actually aimed at.
    const hit = hits.find((h) => !(h.object instanceof THREE.Sprite))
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
      new THREE.Vector3(point.x, 50, point.z),
      new THREE.Vector3(0, -1, 0)
    )
    // Labels are out of ray tests where they are made (makeUnpickable); a ray
    // with a camera is the second guard against upstream issue 8.
    down.camera = this.freeCam
    const meshes: THREE.Object3D[] = []
    for (const v of this.visuals.values()) meshes.push(v.root)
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
    return null
  }

  /** Set the gizmo mode; entities rotate around Y only (they stay upright). */
  setGizmoMode(mode: 'translate' | 'rotate'): void {
    this.needsRender = true
    this.transform.setMode(mode)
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
    const obj = this.selectedObject()
    this.transform.detach()
    this.selectionBox.visible = false
    for (const box of this.extraSelectionBoxes) {
      this.overlay.remove(box)
      box.dispose()
    }
    this.extraSelectionBoxes = []

    const isEntitySel = s.selection?.kind === 'entity' || s.selection?.kind === 'entities'
    if (obj && !s.lookThrough && s.mode !== 'deliver' && !s.readOnly) {
      // Entities are transformable in BOTH Stage and Shoot (move/rotate);
      // the camera body likewise (drags commit to the active camera mark).
      // A set is the room, not a thing in it: it is picked, never dragged.
      const kitOnly = selectedEntityIds(s.selection).every((id) => isKitAsset(this.visuals.get(id)?.entity.assetId))
      if (isEntitySel && !kitOnly) this.transform.attach(obj)
      if (s.selection?.kind === 'camera') this.transform.attach(this.cameraBody)
      this.applyGizmoAxisLimits()
    }
    if (obj) {
      this.selectionBox.setFromObject(obj)
      this.selectionBox.visible = true
    }
    // Extra boxes for the other members of a multi-selection. Not through the
    // shot camera, where the main box is hidden too.
    if (s.selection?.kind === 'entities' && !s.lookThrough && s.mode !== 'deliver') {
      for (const id of s.selection.entityIds.slice(0, -1)) {
        const visual = this.visuals.get(id)
        if (!visual) continue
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
      for (const [otherId, v] of this.visuals) if (otherId !== id) others.push(v.root)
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
    if (!this.evaluator || !this.shot) return
    const state = this.evaluator.evaluate(t)

    for (const es of state.entities) {
      const visual = this.visuals.get(es.entityId)
      if (!visual) continue
      // An active gizmo drag owns this object's transform — re-applying the
      // evaluator pose every frame would freeze the drag in place. Same for
      // every member of a live group drag.
      if (this.transform.dragging && this.dragStart?.has(es.entityId)) continue
      if (this.transform.dragging && this.transform.object === visual.root) continue
      visual.root.position.set(es.position.x, es.position.y, es.position.z)
      // Static entities keep their authored Y (a lamp stays on its table);
      // tracked and MARRIED entities take the evaluator's Y (a rider keeps
      // its height offset on a moving vehicle).
      if (!this.entityHasTrack(es.entityId) && !visual.entity.attachedTo) {
        visual.root.position.y = visual.entity.transform.position.y
      }
      visual.root.rotation.y = es.heading
      // Stage-level pose (params.pose: a person sits on the bus without any
      // marks) and manual joint offsets (params.joint_*: fight/dance poses).
      const params = visual.entity.params
      let gait = es.gait
      if (!this.entityHasTrack(es.entityId) && typeof params?.pose === 'string') {
        gait = params.pose as typeof es.gait
      }
      let overrides: Record<string, number> | undefined
      if (params) {
        for (const key of Object.keys(params)) {
          const v = params[key]
          if (key.startsWith('joint_') && typeof v === 'number' && v !== 0) {
            (overrides ??= {})[key.slice(6)] = v
          }
        }
      }
      // Mark-keyframed joints (pose-per-mark choreography, interpolated by
      // the evaluator) layer additively on the entity's static pose offsets.
      if (es.joints) {
        for (const [key, v] of Object.entries(es.joints)) {
          if (v === 0) continue
          ;(overrides ??= {})[key] = (overrides?.[key] ?? 0) + v
        }
      }
      const stride = GAITS[gait].strideLength * Math.max(visual.entity.transform.scale, 0.2)
      const phase = stride > 0 ? (es.distanceTravelled / stride) % 1 : 0
      visual.built.animate?.({
        gait,
        phase,
        speed: es.speed,
        distance: es.distanceTravelled,
        time: t,
        overrides
      })
    }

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

    // Marriage live-follow: attached entities ride their parent's CURRENT
    // visual (covers gizmo drags before commit; matches the evaluator at
    // rest). Three passes settle rider-on-cart-on-truck chains.
    for (let pass = 0; pass < 3; pass++) {
      for (const visual of this.visuals.values()) {
        const e = visual.entity
        if (!e.attachedTo || !e.attachedLocal) continue
        if (this.entityHasTrack(e.id)) continue
        if (this.transform.dragging && this.dragStart?.has(e.id)) continue // being adjusted
        const parent = this.visuals.get(e.attachedTo)
        if (!parent) continue
        const h = parent.root.rotation.y
        const cos = Math.cos(h)
        const sin = Math.sin(h)
        const l = e.attachedLocal
        visual.root.position.set(
          parent.root.position.x + l.x * cos + l.z * sin,
          parent.root.position.y + l.y,
          parent.root.position.z - l.x * sin + l.z * cos
        )
        visual.root.rotation.y = h + l.rotY
      }
    }

    // Shot camera
    const c = state.camera
    this.shotCam.position.set(c.position.x, c.position.y, c.position.z)
    this.shotCam.rotation.set(c.tilt, c.pan, c.roll, 'YXZ')
    this.shotCam.fov = c.vfov * RAD2DEG
    this.shotCam.aspect = ASPECT_RATIOS[this.shot.aspect]
    this.shotCam.updateProjectionMatrix()

    // Camera body visual follows the shot camera — unless the user is
    // dragging it (the drag commits to a camera mark on release).
    if (!(this.transform.dragging && this.transform.object === this.cameraBody)) {
      this.cameraBody.position.copy(this.shotCam.position)
      this.cameraBody.rotation.copy(this.shotCam.rotation)
    }
  }

  private entityHasTrack(entityId: string): boolean {
    const take = this.docScene?.blocking.find((b) => b.id === this.shot?.blockingTakeId)
    return !!take?.tracks.some((tr) => tr.entityId === entityId && tr.marks.length > 0)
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
        this.overlay.visible = overlayWas
        this.onPipRect?.({ x: px, y: h - py - ph, w: pw, h: ph })
      } else {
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

    // Keep selection box tracking its object. Hide it entirely in
    // look-through/deliver (a camera-selection helper drawn from inside the
    // camera reads as a stray line across the frame).
    if (s.lookThrough || s.mode === 'deliver') {
      this.selectionBox.visible = false
    } else if (s.selection) {
      const obj = this.selectedObject()
      if (obj) {
        this.selectionBox.setFromObject(obj)
        this.selectionBox.visible = true
      }
      // The boxes of the rest of a multi-selection follow their subjects too
      // (upstream updated only the last-picked one's, so the others stayed
      // where their subjects stood when they were picked).
      for (const box of this.extraSelectionBoxes) box.update()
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
    this.applyTime(t)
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
