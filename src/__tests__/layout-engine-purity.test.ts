// @vitest-environment node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// The vendored engine (src/vendor/blockout/) has to run unchanged in the browser, where the studio
// draws a layout, and on the server, where a layout is checked and its camera report is computed
// with nothing to draw on. That holds only while the engine is plain TypeScript: it imports nothing
// but its own files, and its code names nothing that only a browser, Node or three.js provides.
// Both are checked through TypeScript itself, so a `window` in a comment or in the asset id
// 'furniture.window' is not a finding and a `window` in code is.
const VENDOR = path.join(process.cwd(), 'src/vendor/blockout');

function sourcesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourcesUnder(full);
    return /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(name) ? [full] : [];
  });
}

// The engine's own folders. The viewport beside them (viewport/) is the opposite kind of code: it
// draws with three.js on a canvas, runs only in the browser, and is held to the studio's lazy chunk
// by layout-studio-lazy-boundary.test.ts.
const ENGINE_FOLDERS = ['engine', 'shared'];
const SOURCES = ENGINE_FOLDERS.flatMap((folder) => sourcesUnder(path.join(VENDOR, folder))).sort();
const relative = (full: string): string => path.relative(VENDOR, full).split(path.sep).join('/');
const parse = (full: string): ts.SourceFile =>
  ts.createSourceFile(full, readFileSync(full, 'utf8'), ts.ScriptTarget.ESNext, true);

function eachNode(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  node.forEachChild((child) => eachNode(child, visit));
}

/** Every module a file reaches for, in any form: import, re-export, `import()`, a type import, `require`. */
function moduleSpecifiers(source: ts.SourceFile): string[] {
  const found: string[] = [];
  const take = (expression: ts.Node | undefined): void => {
    found.push(expression && ts.isStringLiteralLike(expression) ? expression.text : '<not a string literal>');
  };
  eachNode(source, (node) => {
    if (ts.isImportDeclaration(node)) take(node.moduleSpecifier);
    else if (ts.isExportDeclaration(node) && node.moduleSpecifier) take(node.moduleSpecifier);
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      take(node.moduleReference.expression);
    } else if (ts.isImportTypeNode(node)) {
      take(ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined);
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require')) {
        take(node.arguments[0]);
      }
    }
  });
  return found;
}

/**
 * Every triple-slash directive of a file that brings something in from outside it:
 * `/// <reference lib="dom" />`, `types="node"`, `path="…"`, `no-default-lib`, `<amd-dependency>`.
 * A file can widen its own compile with one, which no import shows.
 */
function referenceDirectives(source: ts.SourceFile): string[] {
  return [
    ...source.libReferenceDirectives.map((reference) => `lib="${reference.fileName}"`),
    ...source.typeReferenceDirectives.map((reference) => `types="${reference.fileName}"`),
    ...source.referencedFiles.map((reference) => `path="${reference.fileName}"`),
    ...source.amdDependencies.map((dependency) => `amd-dependency="${dependency.path}"`),
    ...(source.hasNoDefaultLib ? ['no-default-lib'] : []),
  ];
}

// The engine's own compile, with only the language's library loaded: no DOM, no Node types, no
// package types. Under it a name the language itself does not define cannot be found.
const LANGUAGE_ONLY: ts.CompilerOptions = {
  noEmit: true,
  strict: true,
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ['lib.esnext.d.ts'],
  types: [],
  skipLibCheck: true,
};

function problems(program: ts.Program): string[] {
  return ts.getPreEmitDiagnostics(program).map((diagnostic) => {
    const where = diagnostic.file ? `${relative(diagnostic.file.fileName)}: ` : '';
    return `${where}TS${diagnostic.code} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`;
  });
}

describe('the vendored layout engine is plain TypeScript', () => {
  it('is the twenty files that were taken', () => {
    // Every folder of the vendored tree is either the engine's or the viewport's: a new one has to
    // be put on one side or the other here.
    expect(readdirSync(VENDOR).filter((name) => statSync(path.join(VENDOR, name)).isDirectory()).sort()).toEqual([
      ...ENGINE_FOLDERS,
      'viewport',
    ]);
    expect(SOURCES.map(relative)).toHaveLength(20);
    expect(SOURCES.map(relative).filter((file) => !file.startsWith('engine/'))).toEqual(['shared/portable-paths.ts']);
  });

  it('imports nothing but its own files', () => {
    const outside: string[] = [];
    const crossFolder: string[] = [];
    for (const file of SOURCES) {
      for (const specifier of moduleSpecifiers(parse(file))) {
        const target = path.resolve(path.dirname(file), `${specifier}.ts`);
        const isSibling = specifier.startsWith('.') && target.startsWith(VENDOR + path.sep) && existsSync(target);
        if (!isSibling) outside.push(`${relative(file)} imports '${specifier}'`);
        else if (path.dirname(target) !== path.dirname(file)) {
          crossFolder.push(`${relative(file)} -> ${relative(target)}`);
        }
      }
    }
    expect(outside).toEqual([]);
    // The one import that leaves engine/: the reason shared/portable-paths.ts was taken with it.
    expect(crossFolder).toEqual(['engine/schema.ts -> shared/portable-paths.ts']);
  });

  it('refuses a browser, Node or three.js name under the compile the next test uses', () => {
    // The detector's own check: the same options must fail on the names they are there to catch,
    // or a passing compile below would prove nothing.
    const names = ['window', 'document', 'navigator', 'fetch', 'setTimeout', 'console', 'process', 'Buffer', 'THREE'];
    const control = path.join(VENDOR, 'engine/__purity_control__.ts');
    const host = ts.createCompilerHost(LANGUAGE_ONLY);
    const readSource = host.getSourceFile.bind(host);
    host.fileExists = (file) => file === control || ts.sys.fileExists(file);
    host.getSourceFile = (file, languageVersion, ...rest) =>
      file === control
        ? ts.createSourceFile(file, `export const used = [${names.join(', ')}];\n`, languageVersion, true)
        : readSource(file, languageVersion, ...rest);
    const found = problems(ts.createProgram([control], LANGUAGE_ONLY, host));
    expect(found).toHaveLength(names.length);
    for (const name of names) {
      // TS2304, or TS2580 and TS2584 where TypeScript also suggests the library that would define it.
      expect(found.filter((line) => line.includes(`Cannot find name '${name}'`))).toHaveLength(1);
    }
  });

  it('names no browser, Node or three.js global in code', () => {
    expect(problems(ts.createProgram(SOURCES, LANGUAGE_ONLY))).toEqual([]);
  });

  it('loads no library or types by a triple-slash directive, which would switch that check off', () => {
    // Why this is its own check: the compile above is strict only about what it was told to load.
    // One line at the top of a file loads the DOM back in, and a `window` after it compiles clean.
    const control = path.join(VENDOR, 'engine/__purity_control__.ts');
    const withDirective = '/// <reference lib="dom" />\nexport const used = [window, document];\n';
    const host = ts.createCompilerHost(LANGUAGE_ONLY);
    const readSource = host.getSourceFile.bind(host);
    host.fileExists = (file) => file === control || ts.sys.fileExists(file);
    host.getSourceFile = (file, languageVersion, ...rest) =>
      file === control
        ? ts.createSourceFile(file, withDirective, languageVersion, true)
        : readSource(file, languageVersion, ...rest);
    expect(problems(ts.createProgram([control], LANGUAGE_ONLY, host))).toEqual([]);

    // The detector finds each kind of directive, and is not fooled by one in an ordinary comment.
    const directives = (text: string): string[] =>
      referenceDirectives(ts.createSourceFile(control, text, ts.ScriptTarget.ESNext, true));
    expect(directives(withDirective)).toEqual(['lib="dom"']);
    expect(
      directives(
        [
          '/// <reference types="node" />',
          '/// <reference path="./globals.d.ts" />',
          '/// <reference lib="webworker" />',
          '/// <reference no-default-lib="true" />',
          '/// <amd-dependency path="three" />',
          'export const one = 1;',
        ].join('\n'),
      ),
    ).toEqual(['lib="webworker"', 'types="node"', 'path="./globals.d.ts"', 'amd-dependency="three"', 'no-default-lib']);
    expect(directives('// see <reference lib="dom" /> in the handbook\nexport const one = 1;\n')).toEqual([]);
    expect(directives('export const one = 1;\n/// <reference lib="dom" />\n')).toEqual([]);

    const found = SOURCES.flatMap((file) =>
      referenceDirectives(parse(file)).map((directive) => `${relative(file)}: /// <reference ${directive} />`),
    );
    expect(found).toEqual([]);
  });

  it('reads the clock and unseeded randomness only where a new id or a new seed is made', () => {
    // Evaluating a shot is a pure function of the document and the time. These two files are the
    // engine's only impure calls, and both run when something is created, never when it is played:
    // ids.ts makes an id, schema.ts gives a new shot's camera its noise seed. Our operations pass
    // ids and seeds in, so the same operations give the same document. A new entry here is a new
    // place a document can stop being reproducible.
    const impure: Record<string, string[]> = {};
    for (const file of SOURCES) {
      const calls = new Set<string>();
      eachNode(parse(file), (node) => {
        if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
          const call = `${node.expression.text}.${node.name.text}`;
          if (call === 'Math.random' || node.expression.text === 'Date') calls.add(call);
        } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Date') {
          calls.add('new Date');
        }
      });
      if (calls.size > 0) impure[relative(file)] = [...calls].sort();
    }
    expect(impure).toEqual({
      'engine/ids.ts': ['Date.now', 'Math.random'],
      'engine/schema.ts': ['Math.random'],
    });
  });
});
