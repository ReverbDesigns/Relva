# Watch an attempt in the playground

Open [the playground](https://reverbdesigns.github.io/Relva/#debugger) or open the built `docs/index.html` locally. Choose **Trace a rollback**. The editor shows [the program](../examples/rollback.rv) and the debugger starts at its first `attempt`.

1. Press **Play** or use the right arrow to advance one recorded step. Ada moves from the Local to the Express. The changed link shows both train numbers.
2. Ben appears in green. Closing Park marks the station for deletion in red. The following `cascade()` marks the Local too, because it needs that station.
3. **Before rollback** shows everything the attempt changed. One more step restores Ada's link, removes Ben and clears the deletion marks. A struck-through row labelled **Undone** shows what disappeared. It no longer counts towards the table size.
4. Use the left arrow, slider or step menu to revisit any point. **Changes only** hides unaffected rows. Edit the program and press **Debug** to record again.

Try **What if?** with **Debug**. At each `reject` you can see the price that comes out of the question and the shifts that go back. **All or nothing** shows both outcomes of an attempt. **Delete a city** shows what happens to links across a real `commit`.

## Reading a step

The highlighted line has run. The debugger records table changes and the boundaries of attempts, including ones inside functions. During an attempt, changes are relative to its start. Depth 2 means an attempt inside another one. Changes kept by the inner one can still be undone by the outer one. A rollback compares the restored tables with the last state before `reject` took effect.

Row numbers start at 1 and refer to the current snapshot. At `commit`, the debugger matches the surviving rows in order as they move up to fill the gaps. Link numbers can change. A pending row still belongs to the table until a commit removes it.

**Final program output** is the output of the entire run. Moving around the recording never runs the program again. Local variables, the call stack and intermediate printed text aren't recorded. The playground runs parallel loops in sequence and can't debug programs with a `frame` function.

## How it works

Only **Debug** uses the [tracing compiler pass](../src/trace_lower.js). It extends the ordinary lowering pass and uses its optional `traceStep` hook to observe transactions and compaction. It emits calls at statement and transaction boundaries, after the answer of a `reject` is evaluated, and after the runtime restores the data. The [recorder](../src/trace.js) in the worker reads table columns using the compiler's layout and copies display values before WebAssembly can free or reuse the memory. The [replay controls](../web/debugger.js) use the resulting snapshots. **Run** and native builds have no trace calls.

This tool is for small examples. It records up to 500 steps, with at most 100 rows per table. Work and storage budgets can stop recording sooner. A warning identifies an incomplete trace. Execution continues and **Stop** cancels a running program. Long text, long lists and deeply nested values can be abbreviated. Changes beyond an ellipsis may be invisible.

Run `node tests/trace.mjs` to check the recorder and `npm run build` to regenerate the playground.
