// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// The layout modules run in two places. The editor applies an operation in the browser, at once,
// and the server applies the same operation again before it saves, and reads a shot report it has
// nothing to draw with. So src/lib/layout-*.ts may import zod, the vendored engine and each other,
// and nothing that exists only on one side: no `server-only`, no Node module, no Supabase client,
// no React. three.js may be named in an `import type` alone, which the compiler erases. And their code may name nothing that only a browser or only Node provides, which is
// checked the way the engine's purity is: they compile with the language's library alone.
const ROOT = process.cwd();
const LIB = path.join(ROOT, 'src/lib');
// Named one by one, not found by pattern: a module that only the server runs (a service, a route
// adapter) can be called layout-something too, and does not belong in this list.
const MODULES = [
  'layout-asset-extents.ts',
  'layout-assistant.ts',
  'layout-camera-framing.ts',
  'layout-camera-scale.ts',
  'layout-camera-stops.ts',
  'layout-camera-jumps.ts',
  'layout-camera-window.ts',
  'layout-doc-limits.ts',
  'layout-doc-validator.ts',
  'layout-doc.ts',
  'layout-face.ts',
  'layout-face-moments.ts',
  'layout-face-report.ts',
  'layout-face-speech.ts',
  'layout-entity-size.ts',
  'layout-creatures.ts',
  'layout-crowd.ts',
  'layout-seats.ts',
  'layout-seeded.ts',
  'layout-stages.ts',
  'layout-set-onward.ts',
  'layout-features.ts',
  'layout-chase.ts',
  'layout-motion-once.ts',
  'layout-motion-play.ts',
  'layout-motion-pose.ts',
  'layout-motions-own.ts',
  'layout-fight-moves.ts',
  'layout-fight-routine.ts',
  'layout-fight.ts',
  'layout-mannequin.ts',
  'layout-effects-blows.ts',
  'layout-effects-hosts.ts',
  'layout-effects-moments.ts',
  'layout-effects-report.ts',
  'layout-effects-shape.ts',
  'layout-effects-words.ts',
  'layout-effects.ts',
  'layout-film-frames.ts',
  'layout-film-words.ts',
  'layout-camera-report-lines.ts',
  'layout-film-ops.ts',
  'layout-film-report.ts',
  'layout-film-view.ts',
  'layout-op-schemas.ts',
  'layout-ops.ts',
  'layout-presence.ts',
  'layout-projects.ts',
  'layout-report-lines.ts',
  'layout-scene-pose.ts',
  'layout-seats.ts',
  'layout-shot-report.ts',
  'layout-cues.ts',
  'layout-handoff-camera.ts',
  'layout-handoff-moments.ts',
  'layout-handoff-movement.ts',
  'layout-handoff-providers.ts',
  'layout-handoff-view.ts',
  'layout-handoff.ts',
  'layout-light.ts',
  'layout-look.ts',
  'layout-direction-group.ts',
  'layout-make-group.ts',
  'layout-handoff-looks.ts',
  'layout-direction-report.ts',
  'layout-handoff-fight.ts',
  'layout-handoff-crowd.ts',
  'layout-handoff-size.ts',
  'layout-size-report.ts',
  'layout-built-overlap.ts',
  'layout-view-range.ts',
  'layout-handoff-film.ts',
  'layout-in-steps.ts',
  'layout-handoff-film-runs.ts',
];

function importsOf(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(path.join(LIB, file), 'utf8'), ts.ScriptTarget.ESNext, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      const specifier = (node.moduleSpecifier as ts.StringLiteral).text;
      const erased = ts.isImportDeclaration(node) ? node.importClause?.isTypeOnly === true : node.isTypeOnly;
      found.push(erased ? `${specifier} (types)` : specifier);
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require')) {
        const argument = node.arguments[0];
        found.push(argument && ts.isStringLiteralLike(argument) ? argument.text : '<not a string literal>');
      }
    }
    node.forEachChild(visit);
  };
  visit(source);
  return found;
}

describe('the layout modules run in the browser and on the server', () => {
  it('are all there', () => {
    expect(MODULES.filter((file) => !existsSync(path.join(LIB, file)))).toEqual([]);
  });

  it('import only zod, the vendored engine, each other and three.js’s types', () => {
    const other: string[] = [];
    for (const file of MODULES) {
      for (const imported of importsOf(file)) {
        if (imported === 'three (types)') continue;
        const specifier = imported.replace(/ \(types\)$/, '');
        const isZod = specifier === 'zod';
        const isEngine =
          specifier.startsWith('@/vendor/blockout/engine/') &&
          existsSync(path.join(ROOT, 'src', `${specifier.slice(2)}.ts`));
        const isSibling =
          /^\.\/layout-[a-z-]+$/.test(specifier) && existsSync(path.join(LIB, `${specifier.slice(2)}.ts`));
        if (!isZod && !isEngine && !isSibling) other.push(`${file} imports '${specifier}'`);
      }
    }
    expect(other).toEqual([]);
  });

  it('name no browser or Node global in code', () => {
    const options: ts.CompilerOptions = {
      noEmit: true,
      strict: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      lib: ['lib.esnext.d.ts'],
      types: [],
      skipLibCheck: true,
      baseUrl: ROOT,
      paths: { '@/*': ['src/*'] },
    };
    const program = ts.createProgram(
      MODULES.map((file) => path.join(LIB, file)),
      options,
    );
    // Only our own files and the engine: a package's declarations may mention a DOM type it never needs here.
    const problems = ts
      .getPreEmitDiagnostics(program)
      .filter((diagnostic) => diagnostic.file && !diagnostic.file.fileName.includes('/node_modules/'))
      .map(
        (diagnostic) =>
          `${path.relative(ROOT, diagnostic.file!.fileName)}: TS${diagnostic.code} ` +
          ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '),
      );
    expect(problems).toEqual([]);
    // The compile really did reach the engine and zod through these modules.
    const compiled = program.getSourceFiles().map((file) => file.fileName);
    expect(compiled.some((name) => name.endsWith('src/vendor/blockout/engine/evaluate.ts'))).toBe(true);
    expect(compiled.some((name) => name.includes('/node_modules/zod/'))).toBe(true);
  });
});
