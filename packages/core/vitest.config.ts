import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    testTimeout: 20000,
    pool: 'forks',
    // Los tests no arrancan el FreeLLMAPI real (baja catálogos de internet); el suyo usa un servidor falso.
    env: { LEGION_FREELLMAPI: '0' },
  },
});
