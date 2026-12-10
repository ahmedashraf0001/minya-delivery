/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "domain-no-outer-layers",
      severity: "error",
      comment: "domain/ must not depend on application/, adapters/, http/, or entrypoints.",
      from: { path: "^src/modules/[^/]+/domain/" },
      to: {
        path: [
          "^src/modules/[^/]+/(application|adapters|http)/",
          "^src/modules/[^/]+/index\\.ts$",
          "^src/index\\.ts$",
          "^src/env\\.ts$",
        ],
      },
    },
    {
      name: "domain-no-cloudflare-or-io",
      severity: "error",
      comment: "domain/ must stay pure: no Cloudflare, Node, Supabase, or Google modules.",
      from: { path: "^src/modules/[^/]+/domain/" },
      to: {
        path: [
          "^cloudflare:",
          "^node:",
          "@cloudflare/",
          "@supabase/",
          "@google",
        ],
      },
    },
    {
      name: "application-no-outer-layers",
      severity: "error",
      comment: "application/ must not depend on adapters/, http/, or Cloudflare runtime modules.",
      from: { path: "^src/modules/[^/]+/application/" },
      to: {
        path: [
          "^src/modules/[^/]+/(adapters|http)/",
          "^cloudflare:",
          "@cloudflare/",
        ],
      },
    },
    {
      name: "module-public-index-only",
      severity: "error",
      comment: "A module may depend on another module only through its public index.ts.",
      from: { path: "^src/modules/([^/]+)/" },
      to: {
        path: "^src/modules/([^/]+)/.+",
        pathNot: [
          "^src/modules/$1/",
          "^src/modules/[^/]+/index\\.ts$",
        ],
      },
    },
    {
      name: "entrypoint-uses-module-index",
      severity: "error",
      comment: "src/index.ts must import modules through their public index.ts.",
      from: { path: "^src/index\\.ts$" },
      to: {
        path: "^src/modules/[^/]+/.+",
        pathNot: "^src/modules/[^/]+/index\\.ts$",
      },
    },
    {
      name: "no-circular",
      severity: "error",
      comment: "No circular dependencies within src/.",
      from: { path: "^src/" },
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: {
      path: "node_modules",
    },
    tsPreCompilationDeps: true,
    tsConfig: {
      fileName: "tsconfig.json",
    },
  },
};
