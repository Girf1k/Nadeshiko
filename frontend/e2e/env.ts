import { existsSync } from 'node:fs';

export function getE2EBaseUrl(fallback?: string): string {
  const baseUrl = process.env.E2E_BASE_URL || process.env.BASE_URL || fallback;

  if (!baseUrl) {
    throw new Error('E2E_BASE_URL or BASE_URL must be set (loaded from backend/.env)');
  }

  return baseUrl;
}

// Independent, optional bypasses: x-rate-limit-bypass passes the origin HTML limiter
// (frontend/server/utils/ipRateLimit.ts); x-nadeshiko-ci passes Cloudflare's skip_ci_e2e
// rule (brigadasos-infra/terraform/cloudflare-security.tf). One cannot replace the other.
// Without each secret, requests remain subject to that layer's throttling/challenges.
export function e2eBypassHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};

  const rateLimitSecret = process.env.E2E_RATE_LIMIT_BYPASS_SECRET;
  if (rateLimitSecret) headers['x-rate-limit-bypass'] = rateLimitSecret;

  const wafSecret = process.env.E2E_CI_BYPASS_SECRET;
  if (wafSecret) headers['x-nadeshiko-ci'] = wafSecret;

  return headers;
}

// Prefer real Chrome (including CI codecs); local machines may select an explicit
// E2E_BROWSER_PATH or Brave. Fall back to Playwright's installed Chromium.
// Everything that launches a browser (the projects and the global teardown) must use
// this: CI installs no Playwright Chromium when the runner image ships Chrome.
const BRAVE_PATHS = [
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/usr/bin/brave-browser',
  '/usr/bin/brave',
  'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
];
const CHROME_PATHS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/opt/google/chrome/chrome',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];

export function chromiumLauncher(): { channel?: string; executablePath?: string } {
  const explicit = process.env.E2E_BROWSER_PATH;
  if (explicit) return { executablePath: explicit };
  if (CHROME_PATHS.some((path) => existsSync(path))) return { channel: 'chrome' };

  const brave = BRAVE_PATHS.find((path) => existsSync(path));
  if (brave) return { executablePath: brave };

  // No channel/path selects Playwright's bundled Chromium.
  return {};
}
