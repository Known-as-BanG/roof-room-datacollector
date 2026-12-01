// Explicit artifact check: node <this-file> <app.asar> <project-root>.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { isBuiltin } = require('node:module');
const asar = require('@electron/asar');
const ts = require('typescript');

const [archive, projectRoot] = process.argv.slice(2);
assert.ok(archive && projectRoot, 'Expected app.asar and authoritative project root.');
const files = new Set(asar.listPackage(archive).map((file) => file.replace(/^\//u, '')));
const readJson = (file) => JSON.parse(asar.extractFile(archive, file).toString());
const pkg = readJson('package.json');
const lock = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package-lock.json'), 'utf8'));
const main = ts.createSourceFile(pkg.main, asar.extractFile(archive, pkg.main).toString(), ts.ScriptTarget.Latest, true);
const external = new Set();
function visit(node) {
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'require'
    && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) {
    const name = node.arguments[0].text;
    if (name !== 'electron' && !name.startsWith('node:') && !isBuiltin(name) && !name.startsWith('.')) external.add(name);
  }
  ts.forEachChild(node, visit);
}
visit(main);
for (const name of external) {
  assert.ok(files.has(`node_modules/${name}/package.json`), `Missing packaged runtime dependency: ${name}`);
}

const checked = new Set();
function checkDependencies(parent, directory) {
  for (const name of Object.keys(parent.dependencies ?? {})) {
    if (Object.hasOwn(parent.optionalDependencies ?? {}, name)) continue;
    let location = directory;
    let packageFile;
    for (;;) {
      const candidate = path.posix.join(location, 'node_modules', name, 'package.json');
      if (files.has(candidate)) { packageFile = candidate; break; }
      assert.notEqual(location, '.', `Missing packaged transitive runtime dependency: ${name} from ${directory}`);
      location = path.posix.dirname(location);
    }
    if (checked.has(packageFile)) continue;
    checked.add(packageFile);
    const child = readJson(packageFile);
    const packageDirectory = path.posix.dirname(packageFile);
    assert.equal(child.version, lock.packages[packageDirectory]?.version, `Packaged ${name} must match the lockfile.`);
    checkDependencies(child, packageDirectory);
  }
}
checkDependencies(pkg, '.');
for (const name of ['playwright', 'playwright-core']) {
  assert.ok(files.has(`node_modules/${name}/index.js`), `Missing ${name} runtime entrypoint.`);
}
console.log(`PASS packaged runtime dependencies: ${[...external].join(', ')}; ${checked.size} locked production packages, including required transitives.`);
