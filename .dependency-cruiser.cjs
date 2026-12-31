/** @type {import("dependency-cruiser").IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment: "Circular imports make ownership and testing unclear.",
      from: {},
      to: { circular: true },
    },
    {
      name: "contracts-only-zod",
      severity: "error",
      comment: "packages/contracts is framework-free and may only depend on zod.",
      from: { path: "^packages/contracts/" },
      to: {
        pathNot: "^packages/contracts/|^node_modules/zod/",
      },
    },
    {
      name: "contracts-no-node-core",
      severity: "error",
      comment: "packages/contracts must stay free of Node runtime APIs.",
      from: { path: "^packages/contracts/" },
      to: { dependencyTypes: ["core"] },
    },
    {
      name: "contracts-no-apps",
      severity: "error",
      comment: "packages/contracts cannot depend on applications.",
      from: { path: "^packages/contracts/" },
      to: { path: "^apps/" },
    },
    {
      name: "api-no-web",
      severity: "error",
      comment: "apps/api cannot import apps/web.",
      from: { path: "^apps/api/" },
      to: { path: "^apps/web/" },
    },
    {
      name: "api-no-other-packages",
      severity: "error",
      comment: "apps/api may only depend on its own modules and packages/contracts.",
      from: { path: "^apps/api/" },
      to: { path: "^packages/(?!contracts/)" },
    },
    {
      name: "web-no-api",
      severity: "error",
      comment: "apps/web cannot import apps/api.",
      from: { path: "^apps/web/" },
      to: { path: "^apps/api/" },
    },
    {
      name: "contracts-public-entry-only",
      severity: "error",
      comment: "Consume @brief-a-tickets/contracts through its public entry only.",
      from: { path: "^apps/" },
      to: {
        path: "^node_modules/@brief-a-tickets/contracts/",
        pathNot: "^node_modules/@brief-a-tickets/contracts/dist/index\\.(js|d\\.ts)$",
      },
    },
    {
      name: "no-deep-contracts-imports",
      severity: "error",
      comment: "Consume packages/contracts through its public entry only.",
      from: { path: "^apps/" },
      to: { path: "^packages/contracts/(src|dist)/" },
    },
    {
      name: "evals-api-public-entry-only",
      severity: "error",
      comment: "evals may consume @brief-a-tickets/api through its ./eval public entry only.",
      from: { path: "^evals/" },
      to: {
        path: "^(?:node_modules/)?@brief-a-tickets/api(?:/|$)",
        pathNot: "^@brief-a-tickets/api/eval$",
      },
    },
    {
      name: "evals-contracts-public-entry-only",
      severity: "error",
      comment: "evals may consume @brief-a-tickets/contracts through its public entry only.",
      from: { path: "^evals/" },
      to: {
        path: "^(?:node_modules/)?@brief-a-tickets/contracts(?:/|$)",
        pathNot:
          "^(?:@brief-a-tickets/contracts|node_modules/@brief-a-tickets/contracts/dist/index\\.(js|d\\.ts))$",
      },
    },
    {
      name: "evals-no-deep-api-imports",
      severity: "error",
      comment: "evals cannot import apps/api source or build output directly.",
      from: { path: "^evals/" },
      to: { path: "^apps/api/" },
    },
    {
      name: "evals-no-deep-contracts-imports",
      severity: "error",
      comment: "evals cannot import packages/contracts source or build output directly.",
      from: { path: "^evals/" },
      to: { path: "^packages/contracts/" },
    },
    {
      name: "evals-no-web",
      severity: "error",
      comment: "evals cannot depend on apps/web.",
      from: { path: "^evals/" },
      to: {
        path: "^(?:apps/web/|(?:node_modules/)?@brief-a-tickets/web(?:/|$))",
      },
    },
    {
      name: "evals-no-other-packages",
      severity: "error",
      comment: "evals may only depend on its own modules, API eval entry, and contracts.",
      from: { path: "^evals/" },
      to: {
        path: "^(?:node_modules/)?@brief-a-tickets/(?!api(?:/|$)|contracts(?:/|$)|web(?:/|$))|^packages/(?!contracts/)",
      },
    },
    {
      name: "apps-no-evals",
      severity: "error",
      comment: "apps cannot depend on the evals workspace.",
      from: { path: "^apps/" },
      to: { path: "^(?:evals/|(?:node_modules/)?@brief-a-tickets/evals(?:/|$))" },
    },
    {
      name: "packages-no-evals",
      severity: "error",
      comment: "packages cannot depend on the evals workspace.",
      from: { path: "^packages/" },
      to: { path: "^(?:evals/|(?:node_modules/)?@brief-a-tickets/evals(?:/|$))" },
    },
    {
      name: "env-config-no-nest-or-prisma",
      severity: "error",
      comment:
        "apps/api/src/config/env.ts is a pure environment boundary: only zod is allowed, never Nest or Prisma.",
      from: { path: "^apps/api/src/config/env\\.ts$" },
      to: {
        pathNot: "^apps/api/src/config/env\\.ts$|^node_modules/zod/",
      },
    },
    {
      name: "no-local-dist-or-node-modules",
      severity: "error",
      comment: "Local imports must not reach into dist or node_modules internals.",
      from: { path: "^apps/|^packages/|^evals/" },
      to: {
        path: "(^|/)(dist|node_modules)/",
        dependencyTypesNot: ["npm", "npm-dev", "npm-peer", "npm-optional", "npm-bundled", "core"],
      },
    },
  ],
  options: {
    preserveSymlinks: true,
    doNotFollow: { path: "(^|/)node_modules/|(^|/)dist/" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "apps/web/tsconfig.json" },
    exclude: {
      path: "(^|/)\\.next/|(^|/)coverage/",
    },
  },
};
