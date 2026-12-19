// A stand-in for unpack-worker.cjs that throws at once, which the parent sees as the worker's 'error' event.
throw new Error('worker crashed on purpose')
