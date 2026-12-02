---

description: Deploy a client extension, module, or theme to the running Liferay server (Tomcat or Docker) and verify it started. Use at the end of any skill that produces deployable artifacts, when the user asks to deploy, when verifying that a previous deployment took effect, or when troubleshooting a bundle that does not appear in Liferay.
name: deploy-and-verify

---

# Deploy and Verify

Package a target, push it to the running Liferay runtime, and confirm OSGi started the bundle.

## When to Invoke

- A build skill (`scaffold-client-extension`, `scaffold-fragment`, `theme-and-design`, etc.) finishes producing source files.
- The user says "deploy", "redeploy", "push to Liferay".
- A previously deployed bundle is missing or in an inconsistent state.

## Hybrid Execution Paths

Pick the path that matches your current capabilities.

### Path A: CLI Capable Agent

Run the deploy command and verify via logs and HTTP. Continue with the Workflow below.

### Path B: Text Only Agent

Provide the user with the exact command, run in the directory that holds the client extension's `client-extension.yaml` (Tomcat: `cd client-extensions/<name> && blade gw deploy`; Docker: `cd client-extensions/<name> && blade gw deploy "-Ddeploy.docker.container.id=$(docker compose ps --quiet liferay)"`). Ask them to paste back any lines containing `STARTED` or `Error`. For UI verification, instruct them to check the "Client Extensions" or "App Manager" Control Panel.

## Workflow

### Identify the Target

Target type drives the command:

| Target type | Detection | Tomcat command | Docker command |
| --- | --- | --- | --- |
| Client extension | `client-extension.yaml` under `client-extensions/<name>` | `cd client-extensions/<name> && blade gw deploy` | `cd client-extensions/<name> && blade gw deploy "-Ddeploy.docker.container.id=$(docker compose ps --quiet liferay)"` |
| OSGi module | `bnd.bnd` and `build.gradle` under `modules/<name>` | `cd modules/<name> && blade gw deploy` | Same as client extension (run from module dir) |
| Theme | `liferay-theme.json` under `themes/<name>` | `cd themes/<name> && blade gw deploy` | Same as client extension (run from theme dir) |
| Fragment collection (file based) | `fragments/group/<collection>` under a site initializer | Deploys via the parent `siteInitializer` client extension | Same |

Run a client extension's deploy in the directory that holds its `client-extension.yaml`, for Tomcat and Docker alike. From the workspace root, the same task deploys every client extension in the workspace. When the target lives across multiple modules (siteInitializer with batch + layouts + fragments), deploy from the client extension root.

**Docker note**: do NOT use `docker cp` or `docker exec` for deployment. `blade gw deploy` targets the running container directly via `-Ddeploy.docker.container.id`. The container must be running and healthy first.

**Do not run `dockerDeploy` on its own.** `blade gw deploy` already runs it: it only stages the zip into `build/docker/client-extensions` on the host, which reaches Liferay only through the next image build (`buildDockerImage`). The step that copies the zip into the running container is `dockerCopy`, which `deploy` adds only when `-Ddeploy.docker.container.id` is set. Verified on 2026.Q3.8: `dockerDeploy` alone left the container's `osgi/client-extensions` unchanged.

**Initial Docker startup**: start the containers first and wait until `/c/portal/status` answers, then deploy each client extension with the command above, in its own directory:

```
docker compose up --detach
cd client-extensions/<name> && blade gw deploy "-Ddeploy.docker.container.id=$(docker compose ps --quiet liferay)"
```

A deploy run before the container exists only stages the zip in `build/docker/client-extensions`; the workspace's compose file does not mount that directory, so the zip reaches Liferay only through an image build.

### Run the Deploy

Always invoke through Blade (`blade gw deploy`, with `-Ddeploy.docker.container.id` for Docker), never `./gradlew`, and run it in the directory that holds the client extension's `client-extension.yaml`. Capture the build output. A failure here is a build problem; surface the message and stop.

**Parallel execution**: run the deploy command as a nonblocking background process so log watching can happen concurrently. Use whatever background execution mechanism your tool provides.

### Tail for STARTED

Watch the log until either of these markers appears:

- `STARTED <bundle-symbolic-name>_<version>` — success (for a `batch` or `siteInitializer` CET, only that the bundle started: see below)
- `Error processing <path>` or stack trace mentioning the bundle — failure

For Tomcat, the log is `bundles/logs/liferay.<YYYY-MM-DD>.log`. For Docker, use `docker compose logs --follow liferay`.

**catalina.out caveat (Tomcat only)**: `bundles/tomcat*/logs/catalina.out` is append only across reboots — a previous boot's `Server startup in` line will false positive on a naive grep. Bookmark the line count before booting and check only lines added after:

```bash
START_LINE=$(wc --lines < bundles/tomcat*/logs/catalina.out 2>/dev/null || echo 0)
blade server start
until tail --lines +$(( ${START_LINE} + 1 )) bundles/tomcat*/logs/catalina.out 2>/dev/null \
      | grep --quiet "Server startup in"; do sleep 3; done
```

Use `until grep` rather than `tail --follow=name --retry` polling.

The bundle symbolic name comes from `Bundle-SymbolicName` in `bnd.bnd`. A client extension project's bundle is named after the **project directory with its dashes removed**, not after an entry key: a project `acme-theme` logs `STARTED acmetheme_7.4.13` (seen on 2026.Q2.7 with workspace plugin 17.1.5), so a barrier grepping for `STARTED acme-theme` never matches. For a frontend CET, also wait for `/o/<project directory>` to answer `200`: that is when its CETs are registered.

**For a `batch` or `siteInitializer` CET, `STARTED` is not the end of its work.** Wait for what the bundle does after it starts:

- **`batch`:** each file logs `Started batch engine import task <id>` and `Finished batch engine import task <id> in N ms` (`BatchEngineImportTaskExecutorImpl`). On a **redeploy** the bundle logs `STARTED` first and the tasks run seconds later, after its OAuth application's configuration event; on a first deploy they ran before `STARTED`. So wait until as many tasks have finished, since your own deploy, as there are batch files, then read each task's `executeStatus` (`GET /o/headless-batch-engine/v1.0/import-task/{id}`): "Finished" is logged for a failed task too, and a failed file does not stop the later ones. Measured on 2026.Q2.7.
- **`siteInitializer`:** wait for `Initialized <siteName> for group <id> in N ms` (`BundleSiteInitializer`), taking the log mark just before your own deploy, one initializer at a time (`rules/site-initializer-runs.md`).

### Smoke Check

After STARTED:

- **Custom element / iframe / globalCSS / globalJS**: hit a page that hosts the resource and confirm three things — the network panel loads the asset (HTTP `200 OK`), the page HTML actually contains a `<script>` or `<link>` tag referencing the CE asset, and API calls from the widget still succeed when the page is viewed as a nonadmin user (catches Guest visibility gaps).
- **Theme**: visit a site using the theme and confirm the styles applied.
- **Object action / workflow action / notification type / object validation rule / object entry manager**: visit Control Panel and confirm the entry appears in the relevant admin panel (Objects → Actions, Workflow → Definitions, etc.).
- **Batch / site initializer**: verify the configured site or data exists by listing it via REST (e.g. `GET /o/headless-admin-site/v1.0/sites`).

For Headless APIs and Client Extension assets, success means HTTP `200 OK` on the resource URL — not just a successful deploy exit code.

### Troubleshoot

When STARTED never appears:

- **Tomcat down**: probe `http://localhost:${PORT}`. If down, start it.
- **Bundle in `INSTALLED` state but not `ACTIVE`**: open a Gogo shell with `telnet localhost 11311` and run `lb | grep <bsn>` to see the wired state, then `diag <id>` to read the resolution error.
  - **In a Docker container whose 11311 is not published**, script it with the container's own `telnet`, which answers Gogo's option negotiation: `docker exec <container> sh -c '(sleep 3; printf "lb -s <bsn>\r\n"; sleep 4; printf "disconnect\r\n"; sleep 1; printf "y\r\n") | telnet localhost 11311'`. A bash `/dev/tcp/localhost/11311` socket gets the echo of the command and never its output (verified on a 2026.Q2.7 image).
  - **A core bundle replaced at boot logs no `STARTED` line.** A patched `osgi/portal` jar shows `STOPPED …_<old>` / `STARTED …_<new>` when hotswapped, but after a container restart it starts silently with the framework, so check `lb -s <bsn>` (state `Active`, the patched version) rather than grepping the log.
- **Stale cache**: stop Tomcat, delete `bundles/osgi/state` and `work`, start Tomcat. This is a restart under `liferay-rules.md` → "Server Restarts".
- **Missing dependency**: read `bnd.bnd` `Import-Package` against the OSGi registry.
- **`STARTED` appears, yet the module does nothing: an optional import that missed at resolve time.** A package imported `resolution:=optional` is wired only if its provider is already installed when the bundle resolves, and stays unwired after the provider arrives until the bundle is refreshed. Then any DS component with a field of that package's type cannot be built: SCR logs `Field [_x] not found` for **every** field of the class, and a JAX-RS application holding it is not registered (its path answers `404`). Verified on 2026.Q2.7: a fresh build deployed a bridge module before the module exporting its API (deploy order is alphabetical by project), `inspect requirement osgi.wiring.package <bsn>` listed no provider for that package, and a later hot redeploy of the bridge wired it. When the module is useless without the package anyway, import it as mandatory, with a mandatory `@Reference`: the bundle then resolves whenever the provider is installed, in either order (FileInstall resolves waiting bundles), and is refreshed with it on a redeploy. Measured on a second fresh build with the same order: it started after the provider, wired.
- **A module's log lines never appear.** The base `portal-log4j.xml` sets `<Logger level="ERROR" name="com.liferay" />`. So a custom module whose packages start with `com.liferay.` logs nothing below ERROR: its `_log.warn` and `_log.info` lines are dropped, and `isInfoEnabled()` is false (verified on 2026.Q2.7: a probe's WARN lines were missing while its `System.out` lines showed). There are three choices:
  - Add a `<Logger level="INFO" name="<your package>" />` to `META-INF/portal-log4j-ext.xml` on the portal classpath, which is read only at startup.
  - Log what must be seen at ERROR.
  - Set the level for the session in Server Administration → Log Levels.

  To debug, check by effect, for example a field the module writes, rather than by its log.

## Site Initializer Changes

The facts behind these steps, what another run does and how to read its log, are in `rules/site-initializer-runs.md`. The tree's format is in `rules/site-initializer-format.md`.

On Docker, every `blade gw deploy` and `blade gw clean deploy` in this section also takes `-Ddeploy.docker.container.id=$(docker compose ps --quiet liferay)`, run in the client extension's directory (see "Identify the Target"). The `bundles/` paths in the commands below are Tomcat's; on Docker, read the log with `docker compose logs liferay`.

The site initializer CET tree is the **single source of truth** for the site. Build the site by triggering the initializer, then iterate by editing the source tree and applying each change by the cheapest reliable path. Always edit the source files first; never hand edit the live site as the authoritative copy.

| Change Type | How to Apply It | Delete the Site? |
| --- | --- | --- |
| Theme CSS content (CET already bound to the master) | Deploy the `themeCSS` CET (`blade gw deploy`) — it serves CSS live | No |
| Binding a `themeCSS` CET or style book onto the master | Edit the master `page-definition.json` `settings`, then redeploy the initializer with a clean build | No |
| Object definition or data | `object-admin` API, or edit the `object-definitions` directory and redeploy with a clean build | No |
| Fragment content, new fragment, page composition | Edit the source tree, then **redeploy the initializer with a clean build** — the new run upserts | No |
| Removing a page, or a broken/ambiguous upsert | Full reprovision: delete the site, recreate from the initializer | Yes |

### Fire the Initializer Again

Edit the source tree, then `blade gw clean deploy` the initializer. A bare `deploy` ships the stale zip, and a fragment change and a page change need a deploy order (`rules/site-initializer-runs.md` → "Firing the Initializer Again").

### Apply a Fragment Change

Fragments live in the initializer tree under `fragments/group/<collection-key>/fragments/<fragment-name>`. To change a fragment, edit those source files and fire the initializer again (clean redeploy) — and keep the deploy order from `rules/site-initializer-runs.md` → "Firing the Initializer Again" when the fragment is placed on initializer pages: fragment initializer first (upserts the FragmentEntry), the initializer that has the pages second (snapshots the code into `fragmententrylink` again).

### Reprovision

For removals, or when an upsert leaves the site in a doubtful state, delete the site and redeploy the initializer:

```bash
# Step 1. Delete the existing site — address it by its EXTERNAL REFERENCE CODE in the path,
#    not its numeric ID (a numeric ID in this path returns 404).

curl \
	--request DELETE \
	--silent \
	--url "http://localhost:${PORT}/o/headless-admin-site/v1.0/sites/<site-erc>" \
	--user "test@liferay.com:test"

# Step 2. Redeploy the initializer CET. A siteInitializer CET that declares a
#    siteExternalReferenceCode autoprovisions the site on deploy.
#
#    Liferay retriggers the initializer when the file install watcher sees a CHANGED
#    zip in bundles/osgi/client-extensions — not when the Gradle task runs. Gradle's
#    up to date check is content based, so with no source edit `blade gw deploy`
#    prints BUILD SUCCESSFUL / "N up to date", rewrites nothing, and the site stays
#    deleted. Force a new artifact when reprovisioning without a source change:

rm -f bundles/osgi/client-extensions/<name>.zip

cd client-extensions/<name> && blade gw clean deploy
```

Confirm the initializer actually ran — the count must increase, and `BUILD SUCCESSFUL` alone does not prove it did:

```bash
grep --count "Initializing <Site Name>" bundles/tomcat/logs/catalina.out
```

#### Do the Whole Cycle in One Command

Run the steps by hand and you will eventually wait on a counter that already advanced, or read the previous run's log as if it were this one. Both cost minutes and neither announces itself. Capture the count **before** deleting, then block until it exceeds that:

```bash
#!/usr/bin/env bash

#
# reprovision.sh — delete the site, redeploy the initializer, wait, report.
#

set -o errexit
set -o nounset
set -o pipefail

SITE_ERC="${SITE_ERC:?set SITE_ERC}"
SITE_NAME="${SITE_NAME:?set SITE_NAME}"     # The "Initializing <SITE_NAME>" log string
CET="${CET:?set CET}"                       # The client-extensions/<CET> directory
PORT="${PORT:-8080}"
LOG=bundles/tomcat/logs/catalina.out

before=$(grep --count "Initializing ${SITE_NAME}" "${LOG}" || echo 0)

curl \
	--output /dev/null \
	--request DELETE \
	--silent \
	--url "http://localhost:${PORT}/o/headless-admin-site/v1.0/sites/${SITE_ERC}" \
	--user "test@liferay.com:test"

rm -f "bundles/osgi/client-extensions/${CET}.zip"
(cd "client-extensions/${CET}" && blade gw clean deploy >/dev/null)

for _ in $(seq 1 100); do
	[[ $(grep --count "Initializing ${SITE_NAME}" "${LOG}" || echo 0) -gt ${before} ]] && break
	sleep 3
done

sleep 6   # Let the handlers finish after the "Initializing" line appears

awk -v n=$((before + 1)) '/Initializing '"${SITE_NAME}"'/{c++} c>=n' "${LOG}" \
	| grep --extended-regexp 'Invoking|Initialized|InitializationException|MustNotBeReserved'
```

Two details that are easy to get wrong by hand:

- **`before` must be read before the delete**, not after the deploy. Reading it late means comparing the new run against itself, and the loop spins until it times out on a build that actually succeeded.
- **The `Initializing` line is not the end of the run.** Handlers keep logging after it, so sampling immediately shows a partial list and a missing handler reads as a failure. The `sleep 6` covers this; for a large tree, assert on the `Initialized <Site> ... in N ms` line instead.

The final `awk` prints only the newest run, which is the comparison that matters — see "Verify the Run" below, and `rules/site-initializer-runs.md` → "Reading the Log" for reading the timings.

### Verify the Run

Grep the handler log for whatever you just added, not only the object ones:

```bash
grep --extended-regexp 'Initializing|Invoking (addOrUpdateListTypeDefinitions|addObjectDefinitions|addOrUpdateObjectRelationships|addOrUpdateLayouts|addOrUpdateLayoutsContent|addLayoutPageTemplates|addStyleBookEntries|addFragmentEntries|addOrUpdateResourcePermissions)' \
	bundles/tomcat/logs/catalina.out | tail -20
```

When a handler you expected is simply missing from the output, dump every line for the run before concluding it did not fire:

```bash
awk '/Initializing <Site Name>/{n++} n>=1' bundles/tomcat/logs/catalina.out \
	| grep --extended-regexp 'Invoking|Initializing'
```

`n>=1` prints from the first run onward, so raise the threshold to skip earlier runs — `n>=2` means "the second run and everything after it", not the second run alone. Set it to the total number of `Initializing` lines to see only the latest.

Search for the cause of a rollback (a failed run leaves no site):

```bash
grep --extended-regexp 'InitializationException|MustNotBeReserved|Unable to transform' \
	bundles/tomcat/logs/catalina.out | head
```

## MultiCET Deployment Sequencing

When deploying multiple client extensions in the same cycle, deploy in this order so each later layer can resolve everything it depends on:

1. **Branding / CSS CETs** (`themeCSS`, `themeFavicon`, `globalCSS`) — must be live before any markup references them.

1. **Data layer Batch CETs** (`batch`) — Object Definitions and seed data must exist before pages or widgets reference them.

1. **Custom Element CETs** (`customElement`) — must be `STARTED` before a Site Initializer tries to place them on a page.

1. **Site Initializers** (`siteInitializer`) — last, after every CET they depend on is verified active.

**Site Initializer timing pitfall.** Site Initializers place Custom Element widgets onto pages during deploy. If a Custom Element CET is not yet `STARTED` when the Site Initializer runs, the widget placement is **silently skipped**: `catalina.out` shows a `Cannot invoke` warning and the initializer reports success anyway. If widgets are missing on the provisioned site, redeploy the Site Initializer once every referenced CE shows `STARTED` in the log. Treat any `Cannot invoke` line in `catalina.out` during initializer deploy as a hard failure even when the overall task reports success.

## Starting and Stopping the Liferay Server

**Tomcat only**: `blade server run` (foreground, real time logs) or `blade server start` (background). Prefer `blade server run` when debugging — `blade server start` can silently exit without console output. These commands do **not** work for Docker.

**Docker**: `docker compose up` (foreground) or `docker compose up --detach` (background), or the workspace's `scripts/bootstrap/start.sh`. To stop Liferay, stop only its service: `docker compose stop liferay`. A Liferay container started with `docker run` rather than Compose stops with `docker stop <container>`.

**Never use `docker compose down` to stop or restart Liferay.** It removes the containers, and a database service without a named volume comes back empty on the next `up`: the workspace's `database` service keeps Postgres in an anonymous volume, which Compose does not reattach. Liferay then starts on an empty database while the named `liferay_data` volume still holds the old document library and search index. Verified with Docker Compose: the data survived `stop` and `up`, and was gone after `down` and `up`.

## Environment Specifics

- **Tomcat**: if `configs/local/portal-ext.properties` changed, copy it to `bundles/portal-ext.properties` and restart the server, following `liferay-rules.md` → "Server Restarts". Do NOT use `blade gw initBundle` — it deletes the entire bundle directory.
- **Docker, an image the workspace builds** (`image: liferay:local`, which `scripts/bootstrap/build.sh` tags, or `build:`): the image bakes in `configs/`, and at startup the container copies `configs/<env>` into Liferay home, where `<env>` is the `LIFERAY_WORKSPACE_ENVIRONMENT` the compose file sets (`local` in this workspace). To change a portal property, edit `configs/<env>/portal-ext.properties`, rebuild the image with `scripts/bootstrap/build.sh`, then replace the container, following `liferay-rules.md` → "Server Restarts":
  - **Started with Compose**: `docker compose stop liferay`, then `docker compose up --detach liferay`. Compose recreates only `liferay`, from the rebuilt image, and leaves `database` and its data running.
  - **Started with `docker run`**: `docker stop <container>`, then remove it and run it again from the rebuilt image. `docker start` alone reuses the old image.
- **Docker, a prebuilt `liferay/dxp` image**: configure via `liferay.env` environment variables, which apply only when the compose file declares `liferay.env` as an `env_file`. Then `docker compose stop liferay`, then `docker compose up --detach liferay`, under the same restart policy.

## portal-ext.properties Sync (Tomcat)

Copying `configs/local/portal-ext.properties` to `bundles/portal-ext.properties` is destructive. If any property exists only in `bundles/portal-ext.properties` (e.g. added via the portal UI or a manual runtime edit), a blind copy silently deletes it. Diff the two files before syncing and migrate any properties found only in `bundles` to `configs/local` first. Verify the property is honored at runtime after restart — matching file contents is not the same as runtime activation.

## Success Signal

TODO / inferred — verify against a running bundle. The Tail for STARTED and Smoke Check steps above are the observable completion checks; confirm on a live bundle.

## References

- Blade CLI: `https://learn.liferay.com/w/dxp/development/tooling/blade-cli`
- Client extensions: `https://learn.liferay.com/w/dxp/development/client-extensions`