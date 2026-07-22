import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    pool: "forks",
    poolOptions: {
      forks: {
        execArgv: ["--experimental-ffi"],
      },
    },
    server: {
      deps: {
        inline: ["@opentui/react", "react-reconciler"],
      },
    },
  },
})
