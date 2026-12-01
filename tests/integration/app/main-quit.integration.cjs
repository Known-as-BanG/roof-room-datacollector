const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');
const entry = fs.readFileSync(path.join(process.argv[2], 'main.js'), 'utf8');
const parsed = ts.createSourceFile('main.js', entry, ts.ScriptTarget.Latest, true);
const registration = parsed.statements.find(statement => ts.isExpressionStatement(statement)
  && ts.isCallExpression(statement.expression)
  && ts.isPropertyAccessExpression(statement.expression.expression)
  && statement.expression.expression.name.text === 'on'
  && statement.expression.arguments[0]?.text === 'before-quit');
assert.ok(registration, 'Test the actual compiled main Quit handler');
const turn = () => new Promise(resolve => setImmediate(resolve));

function fixture({ phase = 'IDLE', deferred = false, failClose = false } = {}) {
  const state = { quitting: false, windows: true, exited: false, requests: 0 };
  let context;
  // Electron v43 Browser::Quit assigns HandleBeforeQuit's result after callbacks
  // and their microtasks; a nested Quit can be overwritten by the outer veto.
  const quit = () => {
    state.requests += 1;
    context.event = { preventDefault: () => { context.prevented = true; } };
    const outerPrevented = context.prevented;
    context.prevented = false;
    vm.runInContext('handler(event)', context);
    const allowed = !context.prevented;
    context.prevented = outerPrevented;
    state.quitting = allowed;
    if (allowed) setImmediate(() => {
      state.windows = false;
      if (state.quitting) state.exited = true;
    });
  };
  context = vm.createContext({ electron_1: { app: { on: (_, callback) => { context.handler = callback; }, quit } },
    setImmediate, console: { error: () => {} }, phase, deferred, failClose }, { microtaskMode: 'afterEvaluate' });
  vm.runInContext(`
    let googleTrendsShutdownPromise = null;
    const calls = [];
    let finishClose;
    let googleTrendsRuntime = { browser_manager: { close: async () => {
      calls.push('close');
      if (deferred) await new Promise(resolve => { finishClose = resolve; });
      if (failClose) throw new Error('synthetic close failure');
      calls.push('closed');
    } } };
    let googleTrendsController = {
      getState: () => ({ phase }),
      cancel: async () => { calls.push('cancel'); },
      waitForIdle: async () => { calls.push('idle'); }
    };
    ${registration.getText(parsed)}
  `, context);
  return { state, quit, run: code => vm.runInContext(code, context), calls: () => Array.from(vm.runInContext('calls', context)) };
}

test('one native Quit exits after an immediately settled cleanup, outside the native callback', async () => {
  const f = fixture(); f.quit();
  await turn(); await turn();
  assert.equal(f.state.exited, true, 'Native Quit must not require a second user request');
  assert.deepEqual(f.calls(), ['idle', 'close', 'closed']);
});

test('active cancellation and delayed cleanup finish before Quit; repeated requests stay blocked', async () => {
  const f = fixture({ phase: 'RUNNING', deferred: true }); f.quit(); f.quit();
  await turn(); assert.equal(f.state.exited, false);
  assert.deepEqual(f.calls(), ['cancel', 'idle', 'close']);
  f.run('finishClose()'); await turn(); await turn();
  assert.equal(f.state.exited, true);
  assert.deepEqual(f.calls(), ['cancel', 'idle', 'close', 'closed']);
});

test('a cleanup rejection still permits the deferred native shutdown', async () => {
  const f = fixture({ failClose: true }); f.quit();
  await turn(); await turn();
  assert.equal(f.state.exited, true);
});
