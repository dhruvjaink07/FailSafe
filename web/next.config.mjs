/** @type {import('next').NextConfig} */
const isGithubPages = process.env.DEPLOY_TARGET === "github-pages"
const repository = process.env.GITHUB_REPOSITORY?.split("/")[1] ?? "FailSafe"
const pagesBasePath = isGithubPages ? `/${repository}` : ""

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
]

const nextConfig = {
  typescript: {
    ignoreBuildErrors: false,
  },
  images: {
    unoptimized: true,
  },
  ...(isGithubPages
    ? {
      output: "export",
      basePath: pagesBasePath,
      assetPrefix: `${pagesBasePath}/`,
      trailingSlash: true,
    }
    : {
      async headers() {
        return [{ source: "/(.*)", headers: securityHeaders }]
      },
    }),
}

export default nextConfig
