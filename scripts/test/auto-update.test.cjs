const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const files = {
  installer: readFileSync(path.join(root, "scripts/install-auto-update.sh"), "utf8"),
  updateScript: readFileSync(path.join(root, "update.sh"), "utf8"),
  api: readFileSync(path.join(root, "artifacts/api-server/src/routes/system-settings.ts"), "utf8"),
  legacyApi: readFileSync(path.join(root, "scripts/legacy-auto-update-routes.cjs"), "utf8"),
  adminUi: readFileSync(path.join(root, "artifacts/solana-explorer/src/pages/AdminDashboard.tsx"), "utf8"),
  serverGuide: readFileSync(path.join(root, "SERVER_SETUP.md"), "utf8"),
  projectGuide: readFileSync(path.join(root, "replit.md"), "utf8"),
  todo: readFileSync(path.join(root, "todo.md"), "utf8"),
};

test("monthly auto-update scheduler, API, UI, and guides use day 15", () => {
  assert.match(files.installer, /OnCalendar=\*\-\*\-15 03:00:00 America\/Guyana/);
  assert.match(files.installer, /day 15 at 03:00 America\/Guyana time/);
  assert.match(files.api, /15th of each month at 03:00/);
  assert.match(files.legacyApi, /15th of each month at 03:00/);
  assert.match(files.adminUi, /On the 15th/);
  assert.match(files.adminUi, /15th of each month at 03:00/);
  assert.match(files.serverGuide, /15th of each month at 03:00/);
  assert.match(files.projectGuide, /15th at 03:00 America\/Guyana time/);
  assert.match(files.todo, /on the 15th of each month at 03:00/i);
});

test("manual update installs the scheduler and the API detects the installed timer", () => {
  assert.match(files.updateScript, /scripts\/install-auto-update\.sh/);
  assert.match(files.api, /existsSync\(AUTO_UPDATE_TIMER_FILE\)/);
  assert.match(files.api, /if \(!isAutoUpdateSchedulerInstalled\(\)\)/);
  assert.doesNotMatch(files.api, /AUTO_UPDATE_SCHEDULER_AVAILABLE/);
});

test("admin Update now button queues a request that only the root runner executes", () => {
  assert.match(files.installer, /gyds-explorer-update-request\.timer/);
  assert.match(files.installer, /update\.sh --requested/);
  assert.match(files.updateScript, /--requested\)\s+REQUESTED=true/);
  assert.match(files.updateScript, /flock -n 9/);
  assert.match(files.updateScript, /value::jsonb->>'status' = 'requested'/);
  assert.match(files.updateScript, /trap record_requested_result EXIT/);
  for (const source of [files.api, files.legacyApi]) {
    assert.match(source, /manual-update/);
    assert.match(source, /gyds-explorer-update-request\.timer/);
    assert.doesNotMatch(source, /child_process|execSync|spawn\(/);
  }
  assert.match(files.api, /router\.post\("\/manual-update", requireAdmin/);
  assert.match(files.legacyApi, /app\.post\("\/api\/system\/manual-update", requireAdmin/);
  assert.match(files.adminUi, /<ManualUpdatePanel \/>/);
});

test("application updates always install, rebuild, restart, and check service health", () => {
  assert.doesNotMatch(files.updateScript, /--skip-deps|--skip-build|--no-restart/);
  assert.match(files.updateScript, /npm install --legacy-peer-deps/);
  assert.match(files.updateScript, /npm run build --workspace=@workspace\/solana-explorer/);
  assert.match(files.updateScript, /npm run build --workspace=@workspace\/api-server/);
  assert.match(files.updateScript, /pm2 restart gyds-api --update-env/);
  assert.match(files.updateScript, /nginx -t \|\| err/);
  assert.match(files.updateScript, /\$\{HEALTH_CHECK\}.*\|\| err/s);
  assert.doesNotMatch(files.updateScript, /Skipping frontend build|Skipping service restart/);
});
