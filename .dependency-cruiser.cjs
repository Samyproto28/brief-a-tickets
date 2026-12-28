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
      name: "web-no-api",
      severity: "error",
      comment: "apps/web cannot import apps/api.",
      from: { path: "^apps/web/" },
      to: { path: "^apps/api/" },
    },
    {
      name: "no-deep-contracts-imports",
      severity: "error",
      comment: "Consume @brief-a-tickets/contracts through its public entry only.",
      from: { path: "^apps/" },
      to: { path: "^packages/contracts/(src|dist)/" },
    },
    {
      name: "no-local-dist-or-node-modules",
      severity: "error",
      comment: "Local imports must not reach into dist or node_modules internals.",
      from: { path: "^apps/|^packages/" },
      to: {
        path: "(^|/)(dist|node_modules)/",
        dependencyTypesNot: ["npm", "npm-dev", "npm-peer", "npm-optional", "npm-bundled", "core"],
      },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "apps/web/tsconfig.json" },
    exclude: {
      path: "(^|/)node_modules/|(^|/)\\.next/|(^|/)dist/|(^|/)coverage/",
    },
  },
};
