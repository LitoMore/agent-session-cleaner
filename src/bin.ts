#!/usr/bin/env -S node --experimental-ffi

import { registerHooks } from "node:module"

// @opentui/react 0.4.5 publishes this ESM import without its .js extension.
// Keep the workaround at the process boundary until the upstream package fixes it.
registerHooks({
  resolve(specifier, context, nextResolve) {
    return nextResolve(
      specifier === "react-reconciler/constants"
        ? "react-reconciler/constants.js"
        : specifier,
      context,
    )
  },
})

await import("./cli.js")
