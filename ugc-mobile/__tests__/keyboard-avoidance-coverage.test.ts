import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { SCROLLER } from './fixtures/jsx-syntax';

const mobileRoot = path.resolve(__dirname, '..');
const sourceRoots = ['app', 'components'] as const;

function sourceFiles(root: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(root)) {
    const absolutePath = path.join(root, entry);
    const stats = statSync(absolutePath);
    if (stats.isDirectory()) {
      files.push(...sourceFiles(absolutePath));
    } else if (/\.tsx$/.test(entry)) {
      files.push(absolutePath);
    }
  }
  return files;
}

function relativePath(filePath: string) {
  return path.relative(mobileRoot, filePath).replaceAll(path.sep, '/');
}

const screenFiles = sourceRoots.flatMap((root) => sourceFiles(path.join(mobileRoot, root)));

/**
 * Files whose fields legitimately reach no avoidance inside the file, because
 * every screen that draws them provides it.
 */
const PROVIDED_BY_ANCESTOR = new Set([
  // The shared primitive itself; screens opt in via `<Screen keyboardAware>`.
  'components/ui.tsx',
  // The hosted sheets' own field: swept where a sheet draws it (`FIELD` names it).
  'components/overlay-text-input.tsx',
  // The post composer's field primitives, shared with the name-and-handle
  // card: each `<ComposerInput>` is swept where it is drawn.
  'components/composer-fields.tsx',
  // The name-and-handle card: swept as a field where it is drawn, on the
  // composer's step 2 and in the sheet a list opens (`FIELD` names it).
  'components/public-identity-card.tsx',
  // The creator's publish card: swept as a field where it is drawn, in the
  // result pane of a two-pane window (`FIELD` names it).
  'components/creation-publish-card.tsx',
  // The box of the studio templates: swept as a field where each template draws it.
  'components/studio-template-screen.tsx',
  // The fields the composers of a post of several and of a project share, and a
  // project's shots with their titles: swept as fields where a composer draws them.
  'components/creations-composer-parts.tsx',
  'components/project-shot-list.tsx',
]);

// The text inputs, and a component made of them that more than one surface draws.
const FIELD = /(?:^|\.)(?:TextInput|OverlayTextInput|AppTextInput|ProfileTextField|ComposerInput|WorkspaceInput|PublicIdentityCard|CreationPublishCardBody|StudioBox|TitleField|StoryField|ProjectShotList)$/;
/** Surfaces drawn somewhere else (the overlay host, a Modal's window): an area around one does not reach inside. */
const ELSEWHERE = new Set(['Overlay', 'Modal']);
/** Screens of this app's that make the room themselves for whatever they are given, each shown to below. */
const MAKES_ROOM = new Set(['StudioTemplateScreen']);

type Walk = {
  /** Whether the field sits in a scroll view: only one can make the room on iOS. */
  scrolls: boolean;
  /** Whether one of the scroll views passed carries `automaticallyAdjustKeyboardInsets`. */
  adjustsInsets: boolean;
  /** Set once the field has met its area: the walk goes on up to check no scroll view holds the area. */
  area: number | null;
  /** Set once something made the room for good (a lift, a keyboard-aware `Screen`): only an `Overlay` further up is still looked for. */
  roomMade: boolean;
  trail: string[];
  /**
   * Declarations and components already followed on this way up, so one that draws itself is not
   * followed forever. Kept by node, not name: another `body` in another component is a new way up.
   */
  followed: ReadonlySet<ts.Node>;
};

/**
 * Every text field in one file, and each way it can be drawn with nothing
 * giving way to the keyboard, as `file:line <Tag>: why (path)`.
 *
 * A field is followed up through what draws it: the elements around it, a
 * variable or function that holds it to every place that uses that name, and
 * an in-file component up to each `<Component>` that draws it, until something
 * gives way (`KeyboardAvoidingArea`, `KeyboardLift`, `<Screen keyboardAware>`)
 * or nothing is left above. Every way up has to meet one: a sheet's area makes
 * no room for the page under it, which is how the post composer's own Title,
 * Story and package fields sat under the keyboard while the file passed on the
 * resource sheet's area (Pixel 9a emulator, 2026-10-21 and 22). What is passed
 * to an in-file component, as children or as another prop, is followed from
 * where that component reads it; one it cannot be followed into is taken as
 * drawn where the element is, unless the component draws an `Overlay` or a
 * `Modal`. An area outside an `Overlay` or a `Modal` does not reach the surface
 * inside it, which is drawn elsewhere. And an area that leaves iOS to
 * `automaticallyAdjustKeyboardInsets` has to be met through a vertical scroll
 * view that carries it, or iOS gets nothing; a field outside any (the model
 * picker's search field, above its list) needs one after it in the area, as a
 * field below the list stays where it is while the list makes room.
 * The area itself must not sit inside a vertical scroll view: there it pads the
 * scroll view's content and the view keeps its height, so Android never brings
 * the field up. The props this relies on (`keyboardAware`,
 * `automaticallyAdjustKeyboardInsets`, `horizontal`, `<Screen scroll>`) count
 * only as written literally: an expression may come out the other way.
 */
function sweep(name: string, source: string) {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lineOf = (node: ts.Node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
  const tagOf = (element: ts.JsxElement | ts.JsxSelfClosingElement) =>
    (ts.isJsxElement(element) ? element.openingElement : element).tagName.getText(file);
  const attributesOf = (element: ts.JsxElement | ts.JsxSelfClosingElement) =>
    (ts.isJsxElement(element) ? element.openingElement : element).attributes;
  /** Present, and not written `={false}`: the reading that makes a check stricter. */
  const flagged = (element: ts.JsxElement | ts.JsxSelfClosingElement, wanted: string) =>
    attributesOf(element).properties.some((property) => ts.isJsxAttribute(property)
      && property.name.getText(file) === wanted
      && !(property.initializer
        && ts.isJsxExpression(property.initializer)
        && property.initializer.expression?.kind === ts.SyntaxKind.FalseKeyword));
  /** The attribute's literal value: true written bare or `={true}`, false for `={false}`, else undefined (unknown). */
  const literal = (element: ts.JsxElement | ts.JsxSelfClosingElement, wanted: string): boolean | undefined => {
    const properties = attributesOf(element).properties;
    const index = properties.findIndex((property) => ts.isJsxAttribute(property) && property.name.getText(file) === wanted);
    // A spread written after the prop can take it back: in JSX the later one wins.
    if (index < 0 || properties.slice(index + 1).some(ts.isJsxSpreadAttribute)) return undefined;
    const value = (properties[index] as ts.JsxAttribute).initializer;
    if (!value) return true;
    const kind = ts.isJsxExpression(value) ? value.expression?.kind : undefined;
    return kind === ts.SyntaxKind.TrueKeyword ? true : kind === ts.SyntaxKind.FalseKeyword ? false : undefined;
  };
  /** On in every state: the reading for a prop the check relies on. */
  const on = (element: ts.JsxElement | ts.JsxSelfClosingElement, wanted: string) => literal(element, wanted) === true;
  /** A scroll view that leaves the keyboard to iOS: `KeyboardInsetScrollView` always does, and sets the prop itself. */
  const adjustsInsets = (element: ts.JsxElement | ts.JsxSelfClosingElement) =>
    tagOf(element) === 'KeyboardInsetScrollView' || on(element, 'automaticallyAdjustKeyboardInsets');
  /**
   * A scroll view that may scroll vertically: anything not written `horizontal`. A pager's row
   * (`components/pager-row-scroll-view.tsx`) is horizontal by itself and takes no such prop.
   */
  const vertical = (element: ts.JsxElement | ts.JsxSelfClosingElement) =>
    SCROLLER.test(tagOf(element)) && tagOf(element) !== 'PagerRowScrollView' && !on(element, 'horizontal');
  /** `<Screen>` draws a scroll view unless told `scroll={false}`, and reads `keyboardAware` only then. */
  const screenScrolls = (element: ts.JsxElement | ts.JsxSelfClosingElement, certainly: boolean) => {
    const scroll = attributesOf(element).properties.some((property) => ts.isJsxAttribute(property) && property.name.getText(file) === 'scroll')
      ? literal(element, 'scroll')
      : true;
    return certainly ? scroll === true : scroll !== false;
  };

  const fields: Array<ts.JsxElement | ts.JsxSelfClosingElement> = [];
  const functions = new Map<string, ts.FunctionLikeDeclaration>();
  const collect = (node: ts.Node) => {
    if ((ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) && FIELD.test(tagOf(node))) fields.push(node);
    const bound = boundName(node);
    if (bound && ts.isFunctionLike(node)) functions.set(bound, node as ts.FunctionLikeDeclaration);
    ts.forEachChild(node, collect);
  };

  /** The name a function or a value is held under, when the walk can follow it to its uses. */
  function boundName(node: ts.Node): string | null {
    if (ts.isFunctionDeclaration(node)) return node.name?.text ?? null;
    if (ts.isVariableDeclaration(node)) return ts.isIdentifier(node.name) ? node.name.text : null;
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
      // `const Row = memo(() => …)`, `const render = useCallback(() => …)`: the call hands it to the name.
      let holder: ts.Node = node.parent;
      while (ts.isCallExpression(holder) || ts.isParenthesizedExpression(holder) || ts.isAsExpression(holder)) {
        holder = holder.parent;
      }
      return ts.isVariableDeclaration(holder) && ts.isIdentifier(holder.name) ? holder.name.text : null;
    }
    return null;
  }

  /** The component a field is written in. */
  function ownerOf(field: ts.Node): string {
    for (let node: ts.Node = field.parent; node; node = node.parent) {
      if (ts.isFunctionLike(node) && ts.isSourceFile(node.parent)) return boundName(node) ?? '?';
      if (ts.isVariableStatement(node) && ts.isSourceFile(node.parent)) return node.declarationList.declarations[0].name.getText(file);
    }
    return '?';
  }

  /** Where a name declared at `declaration` is used: tags and values, within the block that declares it. */
  function usesOf(nameText: string, declaration: ts.Node): ts.Node[] {
    let scope: ts.Node = declaration.parent;
    while (!ts.isBlock(scope) && !ts.isSourceFile(scope) && !ts.isModuleBlock(scope)) scope = scope.parent;
    const uses: ts.Node[] = [];
    const visit = (node: ts.Node) => {
      if (node === declaration) return;
      if (ts.isIdentifier(node) && node.text === nameText) {
        const parent = node.parent;
        const isName = (ts.isPropertyAccessExpression(parent) || ts.isPropertyAssignment(parent)
          || ts.isJsxAttribute(parent) || ts.isBindingElement(parent) || ts.isParameter(parent)
          || ts.isVariableDeclaration(parent) || ts.isFunctionDeclaration(parent)) && parent.name === node;
        if (!isName && !ts.isJsxClosingElement(parent)) uses.push(node);
      }
      ts.forEachChild(node, visit);
    };
    visit(scope);
    return uses;
  }

  /** Where an in-file component reads a prop it is given (`children` for what is nested in it). */
  function propSlots(component: ts.FunctionLikeDeclaration, prop: string): ts.Node[] {
    const slots: ts.Node[] = [];
    const named = new Set([prop]);
    const read = (name: string) => {
      const visit = (node: ts.Node) => {
        // A type names the prop without drawing it (`{ children: React.ReactNode }`).
        if (ts.isTypeNode(node)) return;
        if (ts.isIdentifier(node) && node.text === name) {
          const parent = node.parent;
          if (ts.isBindingElement(parent) && parent.propertyName === node) {
            // `{ children: body }`: the prop is drawn wherever `body` is.
            if (ts.isIdentifier(parent.name) && !named.has(parent.name.text)) {
              named.add(parent.name.text);
              read(parent.name.text);
            }
          } else if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
            slots.push(parent); // `props.children`
          } else if (!((ts.isBindingElement(parent) || ts.isParameter(parent) || ts.isVariableDeclaration(parent)
            || ts.isPropertyAssignment(parent) || ts.isJsxAttribute(parent)) && parent.name === node)) {
            slots.push(node);
          }
        }
        ts.forEachChild(node, visit);
      };
      // The parameters too: a prop can be renamed where it is destructured.
      component.parameters.forEach(visit);
      if (component.body) visit(component.body);
    };
    read(prop);
    return slots;
  }

  /**
   * Whether some element under `root` matches, without looking inside a surface drawn elsewhere or another area.
   * `after` keeps only elements that start after that position.
   */
  function drawsAny(root: ts.Node, matches: (element: ts.JsxElement | ts.JsxSelfClosingElement) => boolean, after = -1): boolean {
    let found = false;
    const visit = (node: ts.Node) => {
      if (found) return;
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
        if (node.getStart(file) >= after && matches(node)) {
          found = true;
          return;
        }
        if (node !== root && (ELSEWHERE.has(tagOf(node)) || tagOf(node) === 'KeyboardAvoidingArea')) return;
      }
      ts.forEachChild(node, visit);
    };
    ts.forEachChild(root, visit);
    return found;
  }

  /** Whether an in-file component draws an Overlay or a Modal, itself or through the in-file components it draws. */
  function drawsElsewhere(component: ts.FunctionLikeDeclaration, seen = new Set<ts.Node>()): boolean {
    if (seen.has(component)) return false;
    seen.add(component);
    let found = false;
    const visit = (node: ts.Node) => {
      if (found) return;
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = tagOf(node);
        const inner = functions.get(tag);
        if (ELSEWHERE.has(tag) || (inner !== undefined && drawsElsewhere(inner, seen))) {
          found = true;
          return;
        }
      }
      ts.forEachChild(node, visit);
    };
    ts.forEachChild(component, visit);
    return found;
  }

  type Outcome = { failures: string[]; resumes: Walk[] };

  /** The field being followed, the components it is drawn through, and the fields some way up takes into an `Overlay`. */
  let swept: ts.Node | null = null;
  let drawnThrough = new Set<string>();
  const hosted = new Set<ts.Node | null>();

  /**
   * Follows `start` upward. Without `boundary` every way up ends in a decision; with one (a component's
   * own function, entered at its `children`), a way that reaches it comes back as a walk to resume
   * from the element that drew the component.
   */
  function follow(start: ts.Node, walk: Walk, boundary?: ts.Node): Outcome {
    let current = walk;
    const fail = (why: string): Outcome => ({
      failures: [current.trail.length > 0 ? `${why} (through ${current.trail.join(' < ')})` : why],
      resumes: [],
    });
    let previous: ts.Node = start;
    let node: ts.Node | undefined = start.parent;
    // The prop the walk came up through, read when it reaches the element that takes it.
    let attribute: string | null = null;
    while (node && node !== boundary) {
      if (ts.isJsxAttribute(node)) attribute = node.name.getText(file);
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = tagOf(node);
        if (tag === 'Overlay') hosted.add(swept);
        if (current.roomMade) {
          if (ELSEWHERE.has(tag)) return { failures: [], resumes: [] };
        } else if (current.area !== null) {
          // Above the field's area: only a scroll view holding it matters, up to a surface drawn elsewhere.
          if (ELSEWHERE.has(tag)) return { failures: [], resumes: [] };
          if (vertical(node) || (tag === 'Screen' && screenScrolls(node, false))) {
            return fail(`the KeyboardAvoidingArea at line ${current.area} is inside the ${tag} at line ${lineOf(node)}: it pads that scroll view's content instead of shortening it`);
          }
        } else if (tag === 'KeyboardAvoidingArea') {
          // Outside any vertical scroll view the field stays where it is on iOS, so the one making room must come after it.
          if (flagged(node, 'iosScrollViewAdjustsInsets') && !(current.scrolls
            ? current.adjustsInsets
            : drawsAny(node, (inner) => vertical(inner) && adjustsInsets(inner), start.getEnd()))) {
            return fail(`the KeyboardAvoidingArea at line ${lineOf(node)} leaves iOS to a scroll view's automaticallyAdjustKeyboardInsets, and ${current.scrolls ? 'the field\'s scroll view does not carry it' : 'no scroll view after the field in it carries it'}`);
          }
          // Met: what is left to check is what holds the area.
          return follow(node, { ...current, area: lineOf(node), trail: [...current.trail, `area at line ${lineOf(node)}`], followed: new Set() }, boundary);
        } else {
          if (tag === 'KeyboardLift' || (MAKES_ROOM.has(tag) && !functions.has(tag)) || (tag === 'Screen' && screenScrolls(node, true) && on(node, 'keyboardAware'))) {
            return follow(node, { ...current, roomMade: true, followed: new Set() }, boundary);
          }
          if (ELSEWHERE.has(tag)) return fail(`drawn in the ${tag} at line ${lineOf(node)} with nothing inside it giving way`);
          if (vertical(node)) {
            current = { ...current, scrolls: true, adjustsInsets: current.adjustsInsets || adjustsInsets(node) };
          }
        }
        const component = functions.get(tag);
        const prop = ts.isJsxElement(node) && node.children.includes(previous as ts.JsxChild)
          ? 'children'
          : previous === (ts.isJsxElement(node) ? node.openingElement : node.attributes) ? attribute : null;
        if (component && prop && !current.followed.has(component)) {
          const slots = propSlots(component, prop);
          if (slots.length === 0) {
            // Not read by name (a spread passes it on): only a surface drawn elsewhere, here or further in, can hide it.
            if (drawsElsewhere(component)) {
              if (current.roomMade) {
                hosted.add(swept);
                return { failures: [], resumes: [] };
              }
              return fail(`given to the ${tag} at line ${lineOf(node)} as \`${prop}\`, which it may draw in an Overlay or a Modal where the sweep cannot follow`);
            }
          } else {
            // The prop is drawn where the component reads it.
            const inside = { ...current, trail: [...current.trail, `${tag} ${prop}`], followed: new Set([...current.followed, component]) };
            const outcomes = slots.map((slot) => follow(slot, inside, component));
            const failures = outcomes.flatMap((outcome) => outcome.failures);
            const resumed = outcomes.flatMap((outcome) => outcome.resumes)
              .map((resume) => follow(node as ts.Node, { ...resume, trail: current.trail, followed: current.followed }, boundary));
            return {
              failures: [...failures, ...resumed.flatMap((outcome) => outcome.failures)],
              resumes: resumed.flatMap((outcome) => outcome.resumes),
            };
          }
        }
        attribute = null;
      }
      const bound = boundName(node);
      if (bound && (ts.isFunctionLike(node) || ts.isVariableDeclaration(node))) {
        drawnThrough.add(bound);
        const declaration = ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node)
          ? node
          : (() => {
            let holder: ts.Node = node.parent;
            while (!ts.isVariableDeclaration(holder)) holder = holder.parent;
            return holder;
          })();
        if (current.followed.has(declaration)) return { failures: [], resumes: [] };
        const uses = usesOf(bound, declaration);
        if (uses.length === 0) {
          return current.roomMade || current.area !== null ? { failures: [], resumes: [] } : fail(`nothing gives way on the way up to ${bound}`);
        }
        const next = { ...current, followed: new Set([...current.followed, declaration]) };
        const outcomes = uses.map((use) => follow(use, { ...next, trail: [...current.trail, `${bound} at line ${lineOf(use)}`] }, boundary));
        return {
          failures: outcomes.flatMap((outcome) => outcome.failures),
          resumes: outcomes.flatMap((outcome) => outcome.resumes),
        };
      }
      previous = node;
      node = node.parent;
    }
    if (node === boundary && boundary) return { failures: [], resumes: [current] };
    return current.roomMade || current.area !== null ? { failures: [], resumes: [] } : fail('nothing gives way on the way up to the file');
  }

  collect(file);
  return fields.map((field) => {
    swept = field;
    drawnThrough = new Set([ownerOf(field)]);
    const { failures } = follow(field, { scrolls: false, adjustsInsets: false, area: null, roomMade: false, trail: [], followed: new Set() });
    return { field: `${name}:${lineOf(field)} <${tagOf(field)}>`, tag: tagOf(field), owner: ownerOf(field), drawnThrough, hosted: hosted.has(field), failures };
  });
}

const tree = screenFiles.map((filePath) => ({
  name: relativePath(filePath),
  fields: sweep(relativePath(filePath), readFileSync(filePath, 'utf8')),
}));

/**
 * The scroll views that may carry `automaticallyAdjustKeyboardInsets`, by the module that exports
 * them, each with what its module must say for it to hand the prop to the correction:
 * `KeyboardInsetScrollView` itself, and `MediaViewportScrollView`, which `Screen` draws as
 * `ScrollView` and which draws `KeyboardInsetScrollView` while it is given the prop.
 */
const KEYBOARD_INSET_SCROLL_VIEWS: Record<string, { from: string; handsOn: RegExp }> = {
  KeyboardInsetScrollView: { from: '@/components/keyboard-aware', handsOn: /export function KeyboardInsetScrollView\b/ },
  MediaViewportScrollView: { from: '@/components/media-viewport-scroll-view', handsOn: /automaticallyAdjustKeyboardInsets \? KeyboardInsetScrollView : ScrollView/ },
};

/**
 * Each element in one file that asks for iOS's keyboard insets by the prop itself, as
 * `file:line <Tag>`, unless its tag is imported, under any local name, as one of
 * `KEYBOARD_INSET_SCROLL_VIEWS` from its own module. React Native's own scroll views, any other
 * package's, and any other wrapper of this app's would leave the inset short in an iPad window
 * below the screen's top, and the field iOS brings up under the keys (fault C).
 */
function rawKeyboardInsets(name: string, source: string, readModule: (specifier: string) => string | null) {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const imported = new Map<string, { name: string; from: string }>();
  for (const statement of file.statements) {
    const bindings = ts.isImportDeclaration(statement) ? statement.importClause?.namedBindings : undefined;
    if (bindings && ts.isNamedImports(bindings)) {
      const from = (statement as ts.ImportDeclaration).moduleSpecifier.getText(file).slice(1, -1);
      for (const element of bindings.elements) imported.set(element.name.text, { name: (element.propertyName ?? element.name).text, from });
    }
  }
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxAttribute(node) && node.name.getText(file) === 'automaticallyAdjustKeyboardInsets') {
      const tag = (node.parent.parent as ts.JsxOpeningLikeElement).tagName.getText(file);
      const binding = imported.get(tag);
      const known = binding ? KEYBOARD_INSET_SCROLL_VIEWS[binding.name] : undefined;
      const handsOn = known && binding?.from === known.from && known.handsOn.test(readModule(known.from) ?? '');
      if (!handsOn) found.push(`${name}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1} <${tag}>`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** The fields of a source with at least one way up that meets nothing, as `line <Tag>`. */
function uncovered(source: string) {
  return sweep('case.tsx', source)
    .filter(({ failures }) => failures.length > 0)
    .map(({ field }) => field.replace('case.tsx:', ''));
}

/**
 * Android 15 forces edge-to-edge, which stopped the window resizing for the
 * keyboard, and iOS never resized it at all. A screen that takes text input and
 * does nothing about the keyboard will cover its own focused field — the field
 * still accepts typing, so this fails silently and only shows up on a device.
 */
describe('keyboard avoidance coverage', () => {
  it('follows each field up to what makes room for it', () => {
    // The post composer as it was on 2026-10-21: its page draws the fields from
    // components and a variable inside a plain ScrollView, and the only area in
    // the file is the hosted resource sheet's. The file held the marker, so a
    // check per file passed it.
    const composerShape = `
      function ComposerInput() { return <TextInput />; }
      function DetailsPage() {
        const titleField = (<View><ComposerInput /></View>);
        return <View>{titleField}<ComposerInput multiline /></View>;
      }
      function ResourceSheet() {
        return (
          <Overlay visible={presentation.rendered}>
            <KeyboardAvoidingArea iosScrollViewAdjustsInsets followsKeyboard={presentation.settled}>
              <ScrollView automaticallyAdjustKeyboardInsets><ComposerInput /></ScrollView>
            </KeyboardAvoidingArea>
          </Overlay>
        );
      }
      export default function Composer() {
        return (
          <View>
            <ScrollView keyboardShouldPersistTaps="handled"><DetailsPage /></ScrollView>
            <Footer />
            <ResourceSheet />
          </View>
        );
      }`;
    expect(uncovered(composerShape)).toEqual(['2 <TextInput>', '4 <ComposerInput>', '5 <ComposerInput>']);

    // The same page with its own area: every way up meets one.
    expect(uncovered(composerShape.replace(
      '<ScrollView keyboardShouldPersistTaps="handled"><DetailsPage /></ScrollView>\n            <Footer />',
      '<KeyboardAvoidingArea iosScrollViewAdjustsInsets><ScrollView automaticallyAdjustKeyboardInsets><DetailsPage /></ScrollView><Footer /></KeyboardAvoidingArea>',
    ))).toEqual([]);
  });

  it('sees what does not reach a field', () => {
    const unreached = [
      // Nothing at all.
      'function Page() { return <ScrollView><TextInput /></ScrollView>; }',
      // An area beside the field rather than around it.
      'function Page() { return <View><KeyboardAvoidingArea><Header /></KeyboardAvoidingArea><TextInput /></View>; }',
      // An area outside a surface drawn elsewhere.
      'function Page() { return <KeyboardAvoidingArea><Modal visible><TextInput /></Modal></KeyboardAvoidingArea>; }',
      'function Page() { return <KeyboardAvoidingArea><Overlay visible={p.rendered}><TextInput /></Overlay></KeyboardAvoidingArea>; }',
      // iOS left to a scroll view that does not adjust its insets.
      'function Page() { return <KeyboardAvoidingArea iosScrollViewAdjustsInsets><ScrollView><TextInput /></ScrollView></KeyboardAvoidingArea>; }',
      'function Page() { return <KeyboardAvoidingArea iosScrollViewAdjustsInsets><FlatList renderItem={() => <TextInput />} /></KeyboardAvoidingArea>; }',
      // A Screen that does not opt in, may not, or draws no scroll view to give way with.
      'function Page() { return <Screen><AppTextInput /></Screen>; }',
      'function Page() { return <Screen keyboardAware={false}><AppTextInput /></Screen>; }',
      'function Page() { return <Screen keyboardAware={editing ? true : undefined}><AppTextInput /></Screen>; }',
      'function Page() { return <Screen keyboardAware scroll={false}><AppTextInput /></Screen>; }',
      // The native prop iOS is left to, written so that it can come out off.
      'function Page() { return <KeyboardAvoidingArea iosScrollViewAdjustsInsets><ScrollView automaticallyAdjustKeyboardInsets={open ? undefined : true}><TextInput /></ScrollView></KeyboardAvoidingArea>; }',
      'function Page() { return <KeyboardAvoidingArea iosScrollViewAdjustsInsets><ScrollView automaticallyAdjustKeyboardInsets {...rest}><TextInput /></ScrollView></KeyboardAvoidingArea>; }',
      // An area inside the scroll view it should shorten pads the content instead.
      'function Page() { return <ScrollView><KeyboardAvoidingArea><TextInput /></KeyboardAvoidingArea></ScrollView>; }',
      'function Form() { return <KeyboardAvoidingArea><TextInput /></KeyboardAvoidingArea>; }\nfunction Page() { return <ScrollView><Form /></ScrollView>; }',
      // iOS left to a scroll view the area does not hold.
      'function Page() { return <KeyboardAvoidingArea iosScrollViewAdjustsInsets><View><TextInput /></View></KeyboardAvoidingArea>; }',
      // Names reused by unrelated declarations are separate ways up.
      'function Row() { const content = <TextInput />; return <View>{content}</View>; }\nfunction Page() { const content = <ScrollView><Row /></ScrollView>; return <View>{content}</View>; }',
      'function Shell({ children }) { const body = <View>{children}</View>; return body; }\nfunction Page() { const body = <TextInput />; return <Shell>{body}</Shell>; }',
      // A component that draws what it is given in its own Overlay, however it reads it.
      'function Sheet({ open, children }) { return <Overlay visible={open}>{open ? children : null}</Overlay>; }\nfunction Page() { return <KeyboardAvoidingArea><Sheet open><TextInput /></Sheet></KeyboardAvoidingArea>; }',
      'function Sheet({ field }) { return <Overlay visible>{field}</Overlay>; }\nfunction Page() { return <KeyboardAvoidingArea><Sheet field={<TextInput />} /></KeyboardAvoidingArea>; }',
      'function Sheet(props) { return <Overlay visible {...props} />; }\nfunction Page() { return <KeyboardAvoidingArea><Sheet><TextInput /></Sheet></KeyboardAvoidingArea>; }',
      'function Sheet(props) { const { children: body } = props; return <Overlay visible>{body}</Overlay>; }\nfunction Page() { return <KeyboardAvoidingArea><Sheet><TextInput /></Sheet></KeyboardAvoidingArea>; }',
      'function Sheet({ children: body }) { return <Overlay visible>{body}</Overlay>; }\nfunction Page() { return <KeyboardAvoidingArea><Sheet><TextInput /></Sheet></KeyboardAvoidingArea>; }',
      'function Frame({ children }) { return <Overlay visible>{children}</Overlay>; }\nfunction Sheet(props) { return <Frame {...props} />; }\nfunction Page() { return <KeyboardAvoidingArea><Sheet><TextInput /></Sheet></KeyboardAvoidingArea>; }',
      // Props the check relies on, written as expressions that may come out the other way.
      'function Page() { return <Screen keyboardAware={editing}><AppTextInput /></Screen>; }',
      'function Page() { return <Screen keyboardAware scroll={expanded}><AppTextInput /></Screen>; }',
      'function Page() { return <KeyboardAvoidingArea iosScrollViewAdjustsInsets><ScrollView automaticallyAdjustKeyboardInsets={!sheetOpen}><TextInput /></ScrollView></KeyboardAvoidingArea>; }',
      'function Page() { return <ScrollView horizontal={wide}><KeyboardAvoidingArea><TextInput /></KeyboardAvoidingArea></ScrollView>; }',
      // iOS: a field below the list that makes room stays under the keys; a horizontal row makes none.
      'function Sheet() { return <KeyboardAvoidingArea iosScrollViewAdjustsInsets><FlatList automaticallyAdjustKeyboardInsets /><TextInput /></KeyboardAvoidingArea>; }',
      'function Page() { return <KeyboardAvoidingArea iosScrollViewAdjustsInsets><ScrollView horizontal automaticallyAdjustKeyboardInsets><TextInput /></ScrollView></KeyboardAvoidingArea>; }',
      'function Page() { return <KeyboardAvoidingArea iosScrollViewAdjustsInsets><PagerRowScrollView automaticallyAdjustKeyboardInsets><TextInput /></PagerRowScrollView></KeyboardAvoidingArea>; }',
      // One use covered and one not.
      'function Field() { return <TextInput />; }\nfunction Page() { return <View><KeyboardLift><Field /></KeyboardLift><Field /></View>; }',
      // A component that puts its children outside its area.
      'function Shell({ children }) { return <View><KeyboardAvoidingArea><Header /></KeyboardAvoidingArea>{children}</View>; }\nfunction Page() { return <Shell><TextInput /></Shell>; }',
    ];
    for (const source of unreached) expect(uncovered(source), source).not.toEqual([]);
  });

  it('passes a field that something makes room for', () => {
    const reached = [
      'function Page() { return <KeyboardAvoidingArea><ScrollView><TextInput /></ScrollView></KeyboardAvoidingArea>; }',
      'function Page() { return <KeyboardAvoidingArea iosScrollViewAdjustsInsets><ScrollView automaticallyAdjustKeyboardInsets><TextInput /></ScrollView></KeyboardAvoidingArea>; }',
      'function Page() { return <KeyboardAvoidingArea iosScrollViewAdjustsInsets><ScrollView automaticallyAdjustKeyboardInsets><ScrollView horizontal><TextInput /></ScrollView></ScrollView></KeyboardAvoidingArea>; }',
      // The scroll view that carries the prop itself (`KeyboardInsetScrollView`), around a field and after one.
      'function Page() { return <KeyboardAvoidingArea iosScrollViewAdjustsInsets><KeyboardInsetScrollView><TextInput /></KeyboardInsetScrollView></KeyboardAvoidingArea>; }',
      'function Sheet() { return <KeyboardAvoidingArea iosScrollViewAdjustsInsets><TextInput /><KeyboardInsetScrollView /></KeyboardAvoidingArea>; }',
      'function Page() { return <KeyboardAvoidingArea iosScrollViewAdjustsInsets><ScrollView automaticallyAdjustKeyboardInsets><PagerRowScrollView><TextInput /></PagerRowScrollView></ScrollView></KeyboardAvoidingArea>; }',
      // Outside any scroll view a field stays where its layout puts it on iOS (the model picker's search
      // field, above its list): that is not read here.
      'function Sheet() { return <KeyboardAvoidingArea iosScrollViewAdjustsInsets><TextInput /><ScrollView automaticallyAdjustKeyboardInsets /></KeyboardAvoidingArea>; }',
      'function Page() { return <KeyboardLift><TextInput /></KeyboardLift>; }',
      'function Page() { return <Screen keyboardAware><AppTextInput /></Screen>; }',
      // Inside a surface drawn elsewhere, with its own area.
      'function Sheet() { return <Overlay visible={p.rendered}><KeyboardAvoidingArea><TextInput /></KeyboardAvoidingArea></Overlay>; }',
      // Through a variable, a callback, a render prop and a memo.
      'function Page() { const field = <TextInput />; return <KeyboardAvoidingArea>{field}</KeyboardAvoidingArea>; }',
      'function Page() { return <KeyboardAvoidingArea>{rows.map((row) => <TextInput key={row} />)}</KeyboardAvoidingArea>; }',
      'function Page() { const renderRow = useCallback(() => <TextInput />, []); return <KeyboardAvoidingArea iosScrollViewAdjustsInsets><FlatList automaticallyAdjustKeyboardInsets renderItem={renderRow} /></KeyboardAvoidingArea>; }',
      'const Field = memo(() => <TextInput />);\nfunction Page() { return <KeyboardAvoidingArea><Field /></KeyboardAvoidingArea>; }',
      // A component that draws its children inside its area (the profile editor's form).
      'function Form({ children }) { return <KeyboardAvoidingArea iosScrollViewAdjustsInsets><ScrollView automaticallyAdjustKeyboardInsets>{children}</ScrollView></KeyboardAvoidingArea>; }\nfunction Page() { return <Form><AppTextInput /></Form>; }',
      // A prop drawn inside the component's area, and a plain wrapper that passes children on unread.
      'function Form({ field }) { return <KeyboardAvoidingArea>{field}</KeyboardAvoidingArea>; }\nfunction Page() { return <Form field={<TextInput />} />; }',
      'function Card(props) { return <View {...props} />; }\nfunction Page() { return <KeyboardAvoidingArea><Card><TextInput /></Card></KeyboardAvoidingArea>; }',
      // A typed children prop (the type names it, the body draws it), and a field above the list in one panel.
      'function Form({ children }: { children: React.ReactNode }) { return <KeyboardAvoidingArea><ScrollView>{children}</ScrollView></KeyboardAvoidingArea>; }\nfunction Page() { return <Form><TextInput /></Form>; }',
      'function Sheet() { return <KeyboardAvoidingArea iosScrollViewAdjustsInsets><View><TextInput /><ScrollView automaticallyAdjustKeyboardInsets /></View></KeyboardAvoidingArea>; }',
      // Each page of a horizontal pager with its own area.
      'function Pager() { return <FlatList horizontal renderItem={() => <KeyboardAvoidingArea><TextInput /></KeyboardAvoidingArea>} />; }',
      // The variable the Screen primitive uses, and a name reused in another component.
      'function Page() { const scroller = <ScrollView><TextInput /></ScrollView>; return <KeyboardAvoidingArea>{scroller}</KeyboardAvoidingArea>; }\nfunction Other() { const scroller = <View />; return scroller; }',
    ];
    for (const source of reached) expect(uncovered(source), source).toEqual([]);
  });

  it('makes room for the box of every studio template on the screen they share', () => {
    const screen = readFileSync(path.join(mobileRoot, 'components/studio-template-screen.tsx'), 'utf8');
    const failures = (source: string) => (
      sweep('case.tsx', `${source}\nfunction Page() { return <StudioTemplateScreen><TextInput /></StudioTemplateScreen>; }`).at(-1)?.failures
    );
    expect(failures(screen)).toEqual([]);
    expect(failures(screen.replaceAll('KeyboardAvoidingArea', 'View'))).toHaveLength(1);
    expect(failures(screen.replaceAll('<KeyboardInsetScrollView', '<ScrollView').replaceAll('</KeyboardInsetScrollView', '</ScrollView'))).toHaveLength(1);
  });

  it('reads the real tree', () => {
    // A positive control: a sweep that found no fields would pass the next test.
    const fields = tree.flatMap((file) => file.fields.map(({ field }) => field));
    expect(fields.length).toBeGreaterThanOrEqual(30);
    expect(fields.filter((field) => field.startsWith('app/post/new.tsx:')).length).toBeGreaterThanOrEqual(10);
    expect(fields.filter((field) => field.startsWith('components/media-creation-screen.tsx:')).length).toBeGreaterThanOrEqual(5);
  });

  it('gives every text field in app/ and components/ a way to clear the keyboard', () => {
    const unprotected = tree
      .filter(({ name }) => !PROVIDED_BY_ANCESTOR.has(name))
      .flatMap(({ fields }) => fields.flatMap(({ field, failures }) => failures.map((why) => `${field}: ${why}`)));

    expect(unprotected).toEqual([]);
  });

  it('draws every field of a hosted sheet with one that keeps up with the overlay host', () => {
    // The host draws a sheet a commit after its owner, and React Native sets a plain field back to its old text
    // at every key meanwhile: Android's caret slipped a place at each key typed inside the text
    // (`components/overlay-text-input.tsx`). A component keeps up when every field it draws does, and a
    // reference's name is held by its own field, under the host. One file is read at a time: a plain field in
    // a panel of another file, not named in `FIELD`, is not seen from the sheet that draws it.
    const keepsUpIn = (fields: ReturnType<typeof sweep>) => {
      const drawnBy = new Map<string, string[]>();
      for (const { tag, drawnThrough } of fields) {
        for (const name of drawnThrough) drawnBy.set(name, [...(drawnBy.get(name) ?? []), tag]);
      }
      const keepsUp = (tag: string): boolean => tag === 'OverlayTextInput' || (drawnBy.get(tag)?.every(keepsUp) ?? false);
      return keepsUp;
    };
    const card = (row: string) => keepsUpIn(sweep('case.tsx', `function Row() { return ${row}; }\nfunction Card() { return <View><OverlayTextInput /><Row /></View>; }`))('Card');
    expect([card('<OverlayTextInput />'), card('<TextInput />')]).toEqual([true, false]);
    const keepsUp = keepsUpIn(tree.flatMap(({ fields }) => fields));
    expect(['ComposerInput', 'PublicIdentityCard', 'TitleField', 'TextInput', 'AppTextInput'].filter(keepsUp)).toEqual(['ComposerInput', 'PublicIdentityCard', 'TitleField']);
    const holdsItsOwnText = new Set(['ReferenceNameField']);
    const plain = (fields: ReturnType<typeof sweep>) => fields
      .filter(({ tag, owner, hosted }) => hosted && !keepsUp(tag) && !holdsItsOwnText.has(owner))
      .map(({ field }) => field);

    expect(tree.flatMap(({ fields }) => plain(fields))).toEqual([]);

    // Each sheet with a field is seen: the reference details, the model picker, the comments, the name and handle, the item editor.
    const seen = new Set(tree.flatMap(({ name, fields }) => fields.filter(({ hosted }) => hosted).map(({ owner }) => `${name} ${owner}`)));
    expect([...seen].sort()).toEqual([
      'app/post/new.tsx ResourceComposerContent',
      'components/comments-sheet.tsx PostComments',
      'components/media-creation-screen.tsx ReferenceNameField',
      'components/media-creation-screen.tsx SearchableModelPickerSheet',
      'components/public-identity-sheet.tsx PublicIdentitySheet',
    ]);

    // A plain field is found in the sheet's own JSX, through a component and through a variable, whatever makes
    // its room, and a page's is left alone.
    const found = (source: string) => plain(sweep('case.tsx', source));
    expect(found('function Sheet() { return <Overlay visible><KeyboardAvoidingArea><TextInput /></KeyboardAvoidingArea></Overlay>; }')).toEqual(['case.tsx:1 <TextInput>']);
    expect(found('function Body() { return <AppTextInput />; }\nfunction Sheet() { return <Overlay visible><Body /></Overlay>; }')).toEqual(['case.tsx:1 <AppTextInput>']);
    expect(found('function Sheet({ docked }) { const field = <TextInput />; if (docked) return field; return <Overlay visible>{field}</Overlay>; }')).toEqual(['case.tsx:1 <TextInput>']);
    expect(found('function Sheet() { return <Overlay visible><KeyboardLift><TextInput /></KeyboardLift></Overlay>; }')).toEqual(['case.tsx:1 <TextInput>']);
    expect(found('function Sheet() { return <Overlay visible><Screen keyboardAware><AppTextInput /></Screen></Overlay>; }')).toEqual(['case.tsx:1 <AppTextInput>']);
    expect(found('function Bar({ children }) { return <KeyboardLift>{children}</KeyboardLift>; }\nfunction Sheet() { return <Overlay visible><Bar><TextInput /></Bar></Overlay>; }')).toEqual(['case.tsx:2 <TextInput>']);
    expect(found('function Sheet(props) { return <Overlay visible {...props} />; }\nfunction Page() { return <Sheet><KeyboardLift><TextInput /></KeyboardLift></Sheet>; }')).toEqual(['case.tsx:2 <TextInput>']);
    expect(found('function Page() { return <View><TextInput /><KeyboardLift><TextInput /></KeyboardLift><Overlay visible><OverlayTextInput /></Overlay></View>; }')).toEqual([]);
  });

  it('pairs the iOS opt-out with the native prop it defers to', () => {
    // `iosScrollViewAdjustsInsets` makes the wrapper contribute nothing on iOS,
    // on the promise that a ScrollView inside carries
    // `automaticallyAdjustKeyboardInsets`. Half of that pairing is worse than
    // neither: the field simply stays under the keyboard on iOS. The sweep above
    // reads this per field in a scroll view; this holds a file whose area has none.
    const mismatched = screenFiles
      .map((filePath) => ({ filePath, source: readFileSync(filePath, 'utf8') }))
      .filter(({ source }) => source.includes('iosScrollViewAdjustsInsets')
        && !source.includes('automaticallyAdjustKeyboardInsets')
        && !source.includes('<KeyboardInsetScrollView'))
      .map(({ filePath }) => relativePath(filePath));

    expect(mismatched).toEqual([]);
  });

  it('takes iOS’s keyboard insets through the scroll view that corrects them', () => {
    // React Native's `automaticallyAdjustKeyboardInsets` mixes the window's coordinates with the
    // screen's: in an iPad window 90 pt below the screen's top it left the sign-in wall's Cancel and
    // terms line under the keys (C7, 2026-12-05). `KeyboardInsetScrollView` sets the prop and puts
    // back what it leaves short, so no scroll view of React Native's carries the prop by itself.
    const readModule = (specifier: string) => {
      try {
        return readFileSync(path.join(mobileRoot, `${specifier.replace(/^@\//, '')}.tsx`), 'utf8');
      } catch {
        return null;
      }
    };
    const raw = screenFiles
      .filter((filePath) => relativePath(filePath) !== 'components/keyboard-aware.tsx')
      .flatMap((filePath) => rawKeyboardInsets(relativePath(filePath), readFileSync(filePath, 'utf8'), readModule));
    expect(raw).toEqual([]);

    // The sweep sees what it should: React Native's scroll view with the prop is caught, and so is a
    // wrapper of this app's that is not one of the two, even from a module that draws the
    // correction elsewhere (PR 1065's review, finding 11); the two pass under any local name, and
    // `MediaViewportScrollView` only while its module still hands the prop on.
    const local = (specifier: string) => ({
      '@/components/keyboard-aware': 'export function KeyboardInsetScrollView() {}',
      '@/components/media-viewport-scroll-view': 'const V = automaticallyAdjustKeyboardInsets ? KeyboardInsetScrollView : ScrollView;',
      '@/components/media-creation-screen': 'export const ResultList = (p) => <FlatList {...p} />;\nconst x = <KeyboardInsetScrollView />;',
    })[specifier] ?? null;
    expect(rawKeyboardInsets('a.tsx', "import { ScrollView } from 'react-native';\nconst a = <ScrollView automaticallyAdjustKeyboardInsets />;", local)).toEqual(['a.tsx:2 <ScrollView>']);
    expect(rawKeyboardInsets('b.tsx', "import { FlashList } from '@shopify/flash-list';\nconst b = <FlashList automaticallyAdjustKeyboardInsets />;", local)).toEqual(['b.tsx:2 <FlashList>']);
    expect(rawKeyboardInsets('c.tsx', "import { KeyboardInsetScrollView } from '@/components/keyboard-aware';\nconst c = <KeyboardInsetScrollView automaticallyAdjustKeyboardInsets />;", local)).toEqual([]);
    expect(rawKeyboardInsets('d.tsx', "import { MediaViewportScrollView as ScrollView } from '@/components/media-viewport-scroll-view';\nconst d = <ScrollView automaticallyAdjustKeyboardInsets />;", local)).toEqual([]);
    expect(rawKeyboardInsets('e.tsx', "import { ResultList } from '@/components/media-creation-screen';\nconst e = <ResultList automaticallyAdjustKeyboardInsets />;", local)).toEqual(['e.tsx:2 <ResultList>']);
    expect(rawKeyboardInsets('f.tsx', "import { MediaViewportScrollView } from '@/components/media-viewport-scroll-view';\nconst f = <MediaViewportScrollView automaticallyAdjustKeyboardInsets />;", () => null)).toEqual(['f.tsx:2 <MediaViewportScrollView>']);

    // And the real tree is read: every form's scroll view is the wrapper, `Screen`'s through its own.
    const wrapped = screenFiles.reduce((count, filePath) => count + (readFileSync(filePath, 'utf8').match(/<KeyboardInsetScrollView\b/g)?.length ?? 0), 0);
    expect(wrapped).toBeGreaterThanOrEqual(16);
    expect(readFileSync(path.join(mobileRoot, 'components/ui.tsx'), 'utf8')).toMatch(/MediaViewportScrollView as ScrollView[\s\S]*automaticallyAdjustKeyboardInsets/);
  });

  it('holds a hosted sheet’s area still while the sheet slides', () => {
    // A sheet that owns its entrance and exit (`useSheetPresentation`) slides
    // while a keyboard is leaving whenever it opens over the page's keyboard
    // or closes with its own up. An area that follows the keys then moves and
    // resizes the sheet at every frame of its slide: on the emulator a sheet
    // opened over a keyboard came into view part-way up, sank and rose again,
    // and the Reference details sheet did that on main (films, 2026-10-05).
    // So the area of every such sheet takes `followsKeyboard` from the
    // presentation that shows it.
    const areas = screenFiles
      .map((filePath) => ({ filePath, source: readFileSync(filePath, 'utf8') }))
      .flatMap(({ filePath, source }) => [...source.matchAll(/<Overlay visible=\{(\w+)\.rendered\}>([\s\S]*?)<\/Overlay>/g)]
        .flatMap(([, presentation, hosted]) => [...hosted.matchAll(/<KeyboardAvoidingArea\b[^>]*>/g)]
          .map(([tag]) => ({
            area: `${relativePath(filePath)}: ${tag.match(/testID="([^"]+)"/)?.[1] ?? tag.slice(0, 60)}`,
            held: tag.includes(`followsKeyboard={${presentation}.settled}`),
          }))));

    // The three there are today, so the search above is known to find them.
    expect(areas.map(({ area }) => area)).toEqual(expect.arrayContaining([
      'app/post/new.tsx: resource-editor-keyboard-area',
      'components/media-creation-screen.tsx: model-picker-keyboard-area',
      'components/media-creation-screen.tsx: reference-details-keyboard-area',
    ]));
    expect(areas.filter(({ held }) => !held).map(({ area }) => area)).toEqual([]);
  });

  it('keeps the avoidance geometry in one place', () => {
    // Two mechanisms drifting apart is how the original bug survived: several
    // screens each hand-rolled a keyboardDidShow listener and only some worked.
    const handRolled = screenFiles
      .map((filePath) => ({ filePath, source: readFileSync(filePath, 'utf8') }))
      // The shared module is where the listener belongs.
      .filter(({ filePath }) => relativePath(filePath) !== 'components/keyboard-aware.tsx')
      .filter(({ source }) => /addListener\(\s*['"]keyboard(Will|Did)(Show|Hide)['"]/.test(source))
      .map(({ filePath }) => relativePath(filePath));

    expect(handRolled).toEqual([]);
  });
});
