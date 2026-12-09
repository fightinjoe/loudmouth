import base from './vitest.config.js'
import { defineConfig } from 'vitest/config'

// Runs only the library fixture capture or check
// (src/__tests__/library-compat/capture.fixture.js), never the unit tests.
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ['src/__tests__/library-compat/capture.fixture.js'],
  },
})
