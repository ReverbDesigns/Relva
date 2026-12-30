// node --expose-gc repro.js
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function callbacksArrive() {
  let calls = 0;
  const registry = new FinalizationRegistry(() => calls++);
  (() => { for (let i = 0; i < 10; i++) registry.register({}, i); })();
  for (let i = 0; i < 40 && !calls; i++) { gc(); await wait(5); }
  globalThis.keep = registry; // this registry itself stays reachable
  return calls > 0;
}

(async () => {
  console.log('before:', await callbacksArrive());

  let registry = new FinalizationRegistry(() => {});
  (() => { for (let i = 0; i < 10; i++) registry.register({}, i); })();
  await wait(5);
  gc();            // finds the objects dead and posts the cleanup task
  registry = null;
  gc();            // finds the registry itself dead before that task has run
  await wait(20);

  console.log('after:', await callbacksArrive());
})();
