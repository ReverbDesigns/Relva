# Watch an attempt in the playground

Open [the playground](https://reverbdesigns.github.io/Relva/#debugger) or open the built `docs/index.html` locally. Choose **Trace a rollback**. The editor shows [the program](../examples/rollback.rv) and the debugger starts at its first `attempt`.

1. Press **Play** or use the right arrow to advance one recorded step. Ada moves from the Local to the Express. The changed link shows both trains.
2. Ben appears in green. Closing Park marks the station for deletion in red. The following `cascade()` marks the Local too, and says why: it goes with Park.
3. **Before rollback** shows everything the attempt changed. One more step restores Ada's link, removes Ben and clears the deletion marks. A struck-through row labelled **Undone** shows what disappeared. It no longer counts towards the table size.
4. Use the left arrow, slider or step menu to revisit any point. **Changes only** hides unaffected rows. Edit the program and press **Debug** to record again.

Try **What if?** with **Debug**. At each `reject` you can see the price that comes out of the question and the shifts that go back. **All or nothing** shows both outcomes of an attempt. **Delete a city** shows what a real `commit` takes away, and which link it empties.

## Reading a step

The highlighted line has run. The debugger records table changes and the boundaries of attempts, including ones inside functions. During an attempt, changes are relative to its start. Depth 2 means an attempt inside another one. Changes kept by the inner one can still be undone by the outer one. A rollback compares the restored tables with the last state before `reject` took effect.

Every row keeps the number it got first. A `commit` moves the rows in memory, but that changes nothing for a program, so the debugger doesn't show it. A link shows the first text field of its row and the row's number, such as Park #1. A deleted row still belongs to the table until a commit removes it. If it wasn't deleted by the program itself, **Goes with** names a row that it needs and that is going too.

While a function has a field as `mut`, the table shows what was there before the call. The new value arrives when the function returns.

**Final program output** is the output of the entire run. Moving around the recording never runs the program again. Local variables, the call stack and intermediate printed text aren't recorded. The playground runs parallel loops in sequence and can't debug programs with a `frame` function.

## How it works

Only **Debug** uses the [tracing compiler pass](../src/trace_lower.js). It extends the ordinary lowering pass and uses its optional `traceStep` hook to observe transactions and compaction. It emits calls at statement and transaction boundaries, after the answer of a `reject` is evaluated, and after the runtime restores the data. The [recorder](../src/trace.js) in the worker reads table columns using the compiler's layout and copies display values before WebAssembly can free or reuse the memory. The [replay controls](../web/debugger.js) use the resulting snapshots. **Run** and native builds have no trace calls.

This tool is for small examples. It records up to 500 steps, with at most 100 rows per table. Work and storage budgets can stop recording sooner. A warning identifies an incomplete trace. The recording opens as soon as a limit is reached, so a program that never ends has one too. The program itself runs on until you press **Stop**. Long text, long lists and deeply nested values can be abbreviated. Changes beyond an ellipsis may be invisible.

Run `node tests/trace.mjs` to check the recorder and `npm run build` to regenerate the playground.
