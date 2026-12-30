A small example for a bug report to Node.js: after one `FinalizationRegistry` is dropped at the wrong moment, no other one in the process gets a callback any more. It needs nothing from Relva.

Run it with `node --expose-gc repro.js`.
