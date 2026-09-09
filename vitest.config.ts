import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["nextcloud-mailbox/tests/**/*.{test,spec}.{js,ts}"],
    clearMocks: true,
    restoreMocks: true,
    mockReset: true,
  },
});