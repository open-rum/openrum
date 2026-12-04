import http from "k6/http";
import { check } from "k6";

const rate = Number(__ENV.QUERY_RATE || 100);
const duration = __ENV.DURATION || "15m";
const baseURL = (__ENV.OPENRUM_API_URL || "http://127.0.0.1:8080").replace(/\/$/, "");
const projectID = __ENV.OPENRUM_PROJECT_ID;
const session = __ENV.OPENRUM_SESSION;
const queryProfile = __ENV.QUERY_PROFILE || "legacy";

export const options = {
  scenarios: {
    query: {
      executor: "constant-arrival-rate",
      rate,
      timeUnit: "1s",
      duration,
      preAllocatedVUs: Number(__ENV.PREALLOCATED_VUS || 100),
      maxVUs: Number(__ENV.MAX_VUS || 500),
    },
  },
  thresholds: {
    checks: ["rate==1"],
    dropped_iterations: ["count==0"],
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<2000", "p(99)<5000"],
  },
};

const legacyPaths = ["overview", "issues", "performance", "apis", "usage"];
// Weighted console traffic mix: dashboard/issue/API/performance views dominate;
// full-table session listings represent a realistic ~3% share rather than 17%.
const realisticWeightedPaths = [
  ...Array(30).fill("overview"),
  ...Array(25).fill("issues"),
  ...Array(20).fill("apis"),
  ...Array(15).fill("performance"),
  ...Array(7).fill("usage"),
  ...Array(3).fill("analytics/sessions"),
];

function pickWindowHours() {
  if (queryProfile !== "realistic") return 1;
  const r = Math.random();
  if (r < 0.6) return 1;
  if (r < 0.85) return 6;
  return 24;
}

export function setup() {
  if (!projectID || !session) {
    throw new Error("OPENRUM_PROJECT_ID and OPENRUM_SESSION are required");
  }
}

export default function () {
  const pool = queryProfile === "realistic" ? realisticWeightedPaths : legacyPaths;
  const resource = pool[Math.floor(Math.random() * pool.length)];
  const windowHours = pickWindowHours();
  const now = new Date();
  const from = new Date(now.getTime() - windowHours * 60 * 60 * 1000).toISOString();
  const query = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(now.toISOString())}&environment=production`;
  const response = http.get(`${baseURL}/api/v1/projects/${projectID}/${resource}?${query}`, {
    headers: { Cookie: `openrum_session=${session}` },
    tags: { name: `GET /api/v1/projects/{projectId}/${resource}` },
  });
  check(response, { "authorized query succeeds": (current) => current.status === 200 });
}
