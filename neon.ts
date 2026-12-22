import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  // FailSafe uses its own Go JWT + bcrypt + API key auth; only Postgres and Functions are declared here.
  functions: {
    share: { name: "Public Share Report API", source: "./functions/share.ts" },
  },
  // Branch policy: per-branch tuning
  branch: (branch) => {
    if (branch.isDefault) {
      return {};
    }
    if (!branch.exists) {
      return { ttl: "7d" };
    }
    return {};
  },
});
