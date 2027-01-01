# 自定义 Fork 维护与升级方案

> 记录时间: 2026-12-25。记录人: Totti（配合 AWS Quick 整理）。

## 背景

本仓库 `Totti0135/sub2api` 是 `Wei-Shaw/sub2api`（上游，upstream）的 GitHub fork，
用于承载我们自己的定制功能（第一个定制功能：基于 ModelTrace 的账号模型指纹检测）。
因为后续上游会持续发布修复/新功能，需要一套能让我们的定制代码长期跟着上游更新的方案。

## Git 分支结构

- `upstream` （remote，只读）→ `https://github.com/Wei-Shaw/sub2api.git`
- `origin` （remote，我们的 fork）→ `git@github.com:Totti0135/sub2api.git`
- 本地/远程分支：
  - `main`：**纯跟随上游**，`git branch --set-upstream-to=upstream/main main`，不做任何修改，只用来同步上游。
  - `custom-main`：**长期定制分支**，基于 `main` 创建，所有自定义功能合并到这里，是实际部署镜像的构建来源。
  - `feature/xxx`：每个定制功能单独开分支，从 `custom-main` 切出，完成后合并回 `custom-main`。

当前状态（创建时）：三个分支都在上游 `7c874acaf`（2026-12-25 fetch 时的 `upstream/main` 最新提交，
比最新 tag `v0.2.32` 新 34 个提交）。

## 同步上游更新的标准流程

```bash
cd /path/to/sub2api
git checkout main
git fetch upstream
git merge --ff-only upstream/main   # main 分支应始终可以 fast-forward
git push origin main                # 同步到 fork,留作记录

git checkout custom-main
git merge main                       # 把上游新提交合入定制分支,处理冲突（预期很少,改动集中在新增文件/菜单项）
# 解决冲突后：
git push origin custom-main
```

如果某次上游更新和我们的改动冲突较大，优先 `git rebase main`（而不是 merge）以保持提交历史干净，
但 rebase 后记得 `git push --force-with-lease origin custom-main`。

## 镜像构建与发布

上游官方镜像发布到 `weishaw/sub2api`（Docker Hub）和 `ghcr.io/wei-shaw/sub2api`（GHCR），
由 `.goreleaser.yaml` 在打 tag 时通过 GitHub Actions 自动构建。

我们的定制镜像计划发布到：`ghcr.io/totti0135/sub2api`（GHCR，免费、与 GitHub 账号绑定，不需要额外的 Docker Hub 账号）。

两种构建方式，先用方式 A 跑起来，有需要再升级到方式 B：

**方式 A（手动，当前默认）**：本地或任意一台能跑 Docker 的机器上，在 `custom-main` 分支执行仓库自带的
`deploy/build_image.sh`（需要确认脚本支持自定义镜像名/tag，必要时加参数或改一份本地脚本），
构建后 `docker push ghcr.io/totti0135/sub2api:<tag>`。

**方式 B（自动，后续可选）**：在 fork 仓库里新增一个 GitHub Actions workflow（可以参考上游 `.goreleaser.yaml`
裁剪），在 push 到 `custom-main` 或打自定义 tag 时自动构建并推送到 `ghcr.io/totti0135/sub2api`。
好处是以后合并上游更新、推送后全自动出镜像，不需要本地手动构建。

## vps-new 的升级方式（从「拉官方镜像」切换为「拉自建镜像」）

当前 `deploy/docker-compose.yml` 里写死 `image: weishaw/sub2api:latest`（官方镜像）。
切换后，vps-new 上的 `docker-compose.yml`（或 `.env`）里把镜像改成：

```yaml
image: ghcr.io/totti0135/sub2api:latest   # 或固定某个 tag，如 :custom-2026-12-25
```

之后升级流程和官方文档描述的「方式二：Docker Compose」完全一样，不需要改变操作习惯：

```bash
docker compose pull
docker compose up -d
```

只是 pull 的目标换成了我们自己的镜像仓库。

## ⚠️ 已知坑：内置「检查更新 / 在线升级」功能

后端 `backend/internal/service/update_service.go` 里硬编码了
`githubRepo = "Wei-Shaw/sub2api"`，管理后台的「检查更新」按钮会直接查询**上游官方仓库**的
GitHub Release，并下载官方原版二进制替换掉当前正在运行的进程文件。

这个功能主要是为「脚本安装（systemd 二进制部署）」设计的；在我们用 Docker 部署定制镜像的场景下，
如果管理员手滑点了这个「一键更新」，会把容器内正在跑的进程临时替换成官方原版二进制（直到下次
`docker compose pull && up -d` 用我们的镜像重建容器才会恢复），期间我们的定制功能会消失，
也可能和数据库 schema 对不上。

**建议**：合并上游后,在 `custom-main` 上追加一个小补丁,把管理后台「检查更新」入口隐藏/禁用掉
(或者把 `githubRepo` 改成指向我们自己 fork 的 release,如果以后也用 GitHub Actions 出 release 的话)。
这个补丁本身改动很小,后续合并上游时几乎不会冲突。

## 这次改动范围（ModelTrace 模型指纹检测功能）

- 来源：`https://github.com/xqy2006/ModelTrace`（MIT 协议）。
- 集成方式：纯前端，复用账号「测试连接」SSE 接口发 3 条挑战 prompt,拿到 3 段完整回复,
  本地用移植过来的 `fingerprint-core.js` 打分,不需要后端改动,不需要起 Python 服务。
- 入口：账号管理页「操作」菜单新增「模型指纹检测」。
- 覆盖范围：不限制 platform,所有账号都显示入口（指纹库只覆盖 GPT/Claude,其他 platform 会显示
  「暂不支持」提示,而不是隐藏入口）。
- 体积处理：指纹库数据 `unified_bank.json`（约 3MB）放在 `frontend/public/modeltrace/`,运行时才
  `fetch`,不打进主 JS；`fingerprint-core.js` / `challenge-browser.js`（vendored 源码约 120KB）
  在 `useModelFingerprint.ts` 里用动态 `import()` 懒加载,构建后会被 Vite 拆成独立的
  `fingerprint-core-*.js` / `challenge-browser-*.js` chunk,只有管理员真正点开检测弹窗才下载,
  不影响账号管理页本身的加载体积。
- 验证：`pnpm run typecheck`（通过）、`pnpm run build`（通过,确认 `unified_bank.json` 和上述两个
  懒加载 chunk 都正常出现在 `backend/internal/web/dist/`）、现有账号相关 vitest 用例
  （`AccountActionMenu.*.spec.ts`、`AccountTestModal.spec.ts`、`AccountsView.lite.spec.ts`,共 5
  个文件 47 个用例全部通过,未新增回归）。
- 已提交：`feature/model-fingerprint-detection`（commit `d3ef9c66b`）→ 合并进 `custom-main`
  （merge commit `348cd2691`）→ 已推送到 `origin`。

### ⚠️ 顺带修的坑：`.gitignore` 里的 `vendor/` 规则会吞掉前端 vendored 代码

仓库根 `.gitignore` 里为 Go 后端依赖写的 `vendor/` 规则没有加路径前缀,默认会匹配仓库任意层级下
名为 `vendor` 的目录——包括这次新增的 `frontend/src/vendor/modeltrace/`。如果不处理,这些
vendored 源码文件会被 `git status` 悄悄忽略掉,看起来“已经写好了”,但实际上永远不会被提交,
别人 clone 下来这个功能会直接报错（模块找不到）。

已经加了白名单修复（搜 `.gitignore` 里 `frontend/src/vendor/` 那两行 `!` 开头的规则）。
**以后在 `frontend/src/vendor/` 之外的路径再放前端 vendored 代码时,记得检查一下是否也被这条
`vendor/` 规则误伤。**

### ⚠️ 顺带发现但没有采用的改动：`pnpm install --no-frozen-lockfile` 产生的 lockfile 漂移

为了跑 `pnpm install`（解决 `approve-builds` 交互式审批 esbuild/vue-demi）,中途用过
`--no-frozen-lockfile`,这会导致 `frontend/pnpm-lock.yaml` 产生大量和本次功能无关的漂移,其中包括
**移除了 `overrides` 里的安全版本锁定**（js-cookie/form-data/postcss/dompurify 等）以及个别包的
版本号变化（如 `marked` 17.0.1→17.0.6）。这类改动风险较高（可能重新引入已知漏洞或引入未经测试的
版本升级）,和这次功能完全无关,**最终没有提交**,已用 `git checkout -- frontend/package.json
frontend/pnpm-lock.yaml` 还原。只保留了必要的 `frontend/pnpm-workspace.yaml`（`allowBuilds`
审批列表,避免每次 `pnpm install` 都要交互式审批 esbuild/vue-demi 的 postinstall 脚本）。

**结论：以后升级依赖版本（含安全补丁）要单独开一次 PR,明确看 diff,不要和功能开发混在一起,
更不要图省事用 `--no-frozen-lockfile` 之后直接把整份 lockfile diff 提交。**

## 2026-12-25: vps-new deployed on custom fork image (item 4 complete)

Deployed `ghcr.io/totti0135/sub2api@sha256:37f3aee3d64d7a821491249a647790aba994a2cf875793d5f7f30857f589af60`
(built from `custom-main` commit `82b9e52c7` by the `Build & publish custom fork image` Action) to `vps-new`
(SSH alias `new-vps`, `/opt/sub2api-deploy`).

Steps taken (repeatable runbook for future updates):

1. Merge/land the change into `custom-main` and push. This triggers `.github/workflows/custom-image.yml`,
   which builds the root `Dockerfile` (linux/amd64) and pushes to `ghcr.io/totti0135/sub2api` tagged
   `:latest` and `:custom-main-<short-sha>`.
2. Wait for the Action to finish: `gh run watch <run-id> --repo Totti0135/sub2api --exit-status`
   (or check the Actions tab). The frontend build (pnpm) + Go build + docker buildx push together take
   roughly 6 minutes.
3. GHCR package visibility: confirmed **publicly pullable** — `docker pull ghcr.io/totti0135/sub2api:latest`
   succeeded on vps-new with no `docker login`. If this ever changes (GitHub sometimes defaults new
   container packages to private), either flip visibility to public in GitHub web UI
   (repo → Packages → sub2api → Package settings → Change visibility), or `docker login ghcr.io` on
   vps-new with a PAT that has the `read:packages` scope (our current `gh` token does not have it).
4. On vps-new: `ssh new-vps`, then `cd /opt/sub2api-deploy`.
5. Pull the new image and resolve its digest:
   `docker pull ghcr.io/totti0135/sub2api:latest`
   `docker inspect ghcr.io/totti0135/sub2api:latest --format '{{index .RepoDigests 0}}'`
6. Back up the compose file, then pin the `sub2api` service's `image:` line to that digest (keeping the
   same digest-pinning style already used for postgres/redis — avoids silent drift from `:latest` moving):
   `cp docker-compose.yml docker-compose.yml.bak-$(date +%Y%m%d-%H%M%S)`
   `sed -i 's|image: ghcr.io/totti0135/sub2api@sha256:.*|image: ghcr.io/totti0135/sub2api@sha256:<new-digest>|' docker-compose.yml`
7. `docker compose up -d sub2api` (postgres/redis untouched, container is recreated in place).
8. Verify: `docker ps` shows `sub2api ... Up ... (healthy)`; `docker logs sub2api --tail 50` shows a clean
   boot (no panics, `Server started on [::]:8080`); `curl -s -o /dev/null -w '%{http_code}' http://localhost:8080/`
   returns `200`.
9. **Always manually spot-check the actual feature in the browser** (e.g. open Account Management → an
   account → the new model-fingerprint detection entry) — the automated checks above only prove the
   container is healthy and serving HTTP, not that a specific frontend feature renders correctly.

Result of this run: container `sub2api` recreated on the new image, reports `(healthy)`, and was already
serving live gateway traffic (chat completions requests visible in logs) within seconds of starting.
Health check returned `200`. Old compose file backed up at
`/opt/sub2api-deploy/docker-compose.yml.bak-20261225-165126` on vps-new (rollback: restore that file and
`docker compose up -d sub2api` again).

### Why fork + GHCR Actions beats other upgrade options (final decision)

Considered three ways to keep vps-new updated against our customized sub2api:

- **Patch the upstream image in place / cherry-pick onto `weishaw/sub2api` releases**: rejected — no
  stable place to publish our own image without a registry presence of our own anyway, and every upstream
  release would need our patch reapplied and rebuilt manually with no CI.
- **Keep relying on the app's built-in self-updater (`UPDATE_GITHUB_TOKEN` / self-update check)** pointed
  at upstream: rejected outright — this is the landmine already fixed in `06dfabb20`. It would silently
  overwrite our custom binary (frontend fingerprint feature, self-update fix itself) with a stock upstream
  release the moment someone clicked "update" in the admin UI.
- **Fork (`Totti0135/sub2api`) + our own GitHub Actions building `custom-main` straight to our own GHCR
  namespace, deployed via a digest-pinned `docker-compose.yml`** (chosen): gives us full CI (frontend
  build, Go build, security scan) on every change, a durable public image we fully control, digest pinning
  for safe/auditable rollback, and a clean path to periodically sync upstream by merging
  `Wei-Shaw/sub2api:main` into our `custom-main` and letting CI rebuild — no manual image surgery, no
  dependence on upstream's release cadence or registry.

To pull future upstream changes: `git fetch upstream && git checkout custom-main && git merge upstream/main`,
resolve conflicts (expect friction in `update_service.go` and the account page where our additions live),
rerun `go build ./... && go test ./...` and the frontend `pnpm run build`, push, then follow the runbook above.


## 2026-12-25 (later): fixed fingerprint probe sending wrong prompt to the model

**Symptom**: using the model-fingerprint probe on an account returned a generic chatty reply
(e.g. "Hey! What are we working on today?") instead of the model's answer to ModelTrace's
random-integer challenge, making the fingerprint meaningless.

**Root cause**: the admin test-connection endpoint (`POST /admin/accounts/:id/test`) already
accepted a `prompt` field end-to-end at the HTTP/service dispatch layer, but several of the
concrete probe implementations it dispatches to never used it -- they built their payload with
a hardcoded `"hi"` (or the fixed Claude Code system prompt) regardless of what was passed in.
Affected paths: the main Claude probe (OAuth + API key + Bedrock + Vertex service account), the
main OpenAI Responses probe, and the CN-adaptive/model-routed secondary native-endpoint checks
(Anthropic + Responses). This is exactly the contract already documented and tested for every
*other* platform (see account_test_service_antigravity_test.go's
TestAntigravityBuildGeminiTestRequest_UsesPromptAndRoomToAnswer comment: "every other
platform's connection test sends the admin's prompt... and lets the model answer") -- these
paths were the exceptions, not an intentional design choice.

**Fix** (commit 817a69efb): threaded `prompt` through every payload builder / probe function
that was dropping it (createTestPayload, createClaudeAccountTestPayload,
buildBedrockTestPayload, createOpenAITestPayload, testClaudeAccountConnection and its
Bedrock/Vertex sub-paths, testCNProviderAnthropicConnection,
testCNProviderAdaptiveAnthropicConnection, testCNProviderAdaptiveResponsesConnection,
testNativeResponsesConnection), plus the two dispatch call sites that fall through to the
Claude tester. Every path defaults to "hi" when prompt is empty, so the existing manual
"Test Connection" button behavior is unchanged. Left untouched on purpose:
AccountUsageService.probeOpenAICodexSnapshot (an unrelated Codex usage-snapshot probe) now
explicitly passes "" to keep its behavior pinned.

Verified: go build ./..., go vet ./..., and go test ./internal/service/... filtered to
every touched function family -- all green, zero failures. Rebuilt via the usual
custom-main -> Actions -> GHCR flow and redeployed to vps-new (new digest
sha256:5e56440d48ae...); container healthy, clean boot log, health check 200.


## 2026-12-26: shortened the displayed version to match upstream

**Symptom**: the app showed a long version string like
`custom-20261225-817a69efbb5a` (date + 12-char commit hash) instead of a
normal-looking version number.

**Root cause**: `.github/workflows/custom-image.yml` computed its own
`VERSION` build-arg (`custom-<date>-<short sha>`) and passed it into the
Docker build. Per `backend/scripts/resolve-version.sh`'s precedence rule
(build-arg VERSION > exact git tag > `backend/cmd/server/VERSION` file),
that build-arg always won, overriding the much simpler fallback that was
already sitting there: `backend/cmd/server/VERSION` (currently `0.2.32`),
which tracks whatever upstream release our `custom-main` is currently based
on.

**Fix** (commit `efa348cb8`): removed the custom `VERSION=` build-arg (and
its date/sha computation) from the workflow entirely. The Docker build now
falls through resolve-version.sh's existing fallback and picks up the
`VERSION` file, so the app simply reports the upstream version it's based
on (e.g. `0.2.32`) with no custom suffix. `COMMIT` is still passed and shown
in parentheses in the startup log line for traceability
(`Sub2API 0.2.32 (commit: efa348c..., built: ...)`), it's just not part of
the headline version number anymore.

**Maintenance implication**: `backend/cmd/server/VERSION` is upstream's
file; merging a new upstream release into `custom-main` will normally bring
in upstream's bump of that file automatically, so this stays in sync without
extra work on our part. If a future upstream merge does NOT touch that file
for some reason, bump it manually to match the upstream tag being merged.

Verified: rebuilt via the usual `custom-main` -> Actions -> GHCR flow,
redeployed to vps-new (digest `sha256:bc60e359...`), confirmed via
`docker exec sub2api /app/sub2api --version` -> `Sub2API 0.2.32 (commit:
efa348cb8..., built: 2026-12-26T15:21:24Z)`. Container healthy, health
check 200.

## Online-update check: current behavior (as of this fork)

The built-in "check for update" feature (top-left update banner /
one-click self-update) is driven by `UpdateService.CheckUpdate`
(`backend/internal/service/update_service.go`), which calls the GitHub
Releases API for whatever repo is in the `githubRepo` constant. We
repointed that constant from upstream (`Wei-Shaw/sub2api`) to our own fork
(`Totti0135/sub2api`) -- see the 2026-12-25 entry above ("self-update
landmine"). Consequences:

- Our fork does not publish GitHub Releases (we only push Docker images via
  Actions), so `GET /repos/Totti0135/sub2api/releases/latest` 404s. The
  service treats that as a benign error and returns `HasUpdate: false`
  (see the `CheckUpdate` fallback path), so **no update banner is ever
  shown, period** -- not for our own commits, and not when upstream
  (Wei-Shaw/sub2api) cuts a new release. This is intentional: the old
  behavior (checking upstream directly) is exactly the landmine we removed,
  because a user clicking "update now" would have downloaded and installed
  upstream's unmodified official binary over our customized build, silently
  discarding the fingerprint-detection feature and any other fork-only
  code.
- There is currently no separate, read-only "upstream has a newer version"
  indicator. If that's wanted later, it would need to be a new, distinct
  check (e.g. compare `backend/cmd/server/VERSION` against
  `Wei-Shaw/sub2api`'s latest tag, purely for display) that is explicitly
  NOT wired to the one-click binary-swap `PerformUpdate` path, to avoid
  recreating the same landmine. Not implemented yet -- raise it as a
  follow-up if desired.


## 2026-12-26 (later): read-only "upstream has a newer version" notice

**Ask**: the self-update check was deliberately repointed at our own fork
(no GitHub Releases -> always "up to date"), which correctly disabled the
one-click binary-swap risk, but also meant we'd never be told when upstream
cuts a release worth merging in. Wanted a notice back, without reopening
that risk.

**Design**: added a second, fully independent check inside the SAME
`UpdateService.CheckUpdate` call:
- `upstreamGithubRepo = "Wei-Shaw/sub2api"` (real upstream) vs. `githubRepo
  = "Totti0135/sub2api"` (our fork, drives the self-update/rollback flow).
- New `UpdateService.checkUpstreamVersion` does a best-effort
  `FetchLatestRelease` against upstream only, never calls
  `applyReleaseAssets`/`PerformUpdate`, and a failure there never fails the
  self-check.
- `UpdateInfo` gained `UpstreamLatestVersion` / `HasUpstreamUpdate` /
  `UpstreamReleaseURL`, fully separate from `LatestVersion` / `HasUpdate` /
  `ReleaseInfo` (which stay scoped to our fork, always reporting no update).
- Both results are merged into one struct and cached together under the
  existing single-slot Redis key (`update:latest`), so the upstream lookup
  is bounded to once per 20 min cache TTL / explicit refresh, not once per
  page load.
- Frontend (`VersionBadge.vue` top-left badge): a separate blue pulsing dot
  (amber dot is reserved for `hasUpdate`, which never fires on our fork) and
  a dropdown card linking to upstream's release page when
  `hasUpstreamUpdate` is true. Purely a link -- no update/download button is
  rendered for it. Wired through `frontend/src/stores/app.ts`
  (`upstreamLatestVersion` / `hasUpstreamUpdate` / `upstreamReleaseUrl`) and
  `frontend/src/api/admin/system.ts`'s `VersionInfo` type. New i18n keys:
  `version.upstreamUpdateAvailable`, `version.upstreamLatestVersion` (en +
  zh).

**Invariant to preserve on future upstream merges**: `checkUpstreamVersion`
must stay wired only to display fields. Never pass its result to
`applyReleaseAssets`, `PerformUpdate`, or any download path -- that would
recreate the exact landmine `githubRepo` was repointed to avoid (fixed in
commit `06dfabb20`, see the 2026-12-25 entry above).

Verified: `go build ./...`, `go vet ./internal/service/...`, `go test -tags
unit ./internal/service/... -run TestUpdateService` and `./internal/handler/
admin/... -run System` all green (existing stub GitHub client ignores the
repo argument and returns the same fixture release for both calls, so no
test needed updating). Frontend: `pnpm run typecheck`, `pnpm run build`,
and the `VersionBadge`/`app` store spec files all green. Rebuilt via the
usual `custom-main` -> Actions -> GHCR flow and redeployed to vps-new (new
digest `sha256:67b06a258f02...`); container healthy, version line reads
`Sub2API 0.2.32 (commit: 338f11bbe..., built: ...)`, health check 200.

## 2026-12-27: synced custom-main with upstream (101 commits) and redeployed

Ran the standard "pull future upstream changes" runbook end-to-end, no feature work this time
-- just catching `custom-main` up with everything upstream shipped since the fork point.

**Sync**: `git checkout main && git fetch upstream && git merge --ff-only upstream/main` advanced
`main` from `7c874acaf` to `c14f577e8` (101 commits, still `v0.2.32` as the latest upstream tag --
no new tag cut yet, just commits past it) and pushed to `origin/main`. Then
`git checkout custom-main && git merge main --no-edit` merged cleanly with **zero conflicts**
(merge commit `156511dbb`) -- none of the 101 upstream commits touched the files our fork-only
code lives in (`update_service.go`, the account page, etc.) this time.

**Verification** before pushing: `go build ./...` and `go vet ./...` clean; `go test ./...` full
suite green (zero failures, longest package `internal/service` at ~167s); frontend
`pnpm run typecheck` clean; `pnpm run build` succeeded and `unified_bank.json` +
`fingerprint-core-*.js` / `challenge-browser-*.js` chunks confirmed present in
`backend/internal/web/dist/`.

**Build & deploy**: pushed `custom-main` -> Actions run `51978823315` (`custom-image.yml`, `gh run
list/watch --repo Totti0135/sub2api`) built and pushed in 3m30s. On vps-new (`ssh new-vps`,
`/opt/sub2api-deploy`): pulled `ghcr.io/totti0135/sub2api:latest`, new digest
`sha256:1af0ca79d30c2e4a63b107750f4b90fdd0030b8a22a56105226a5f8ee93881b0`; backed up compose file
to `docker-compose.yml.bak-20261227-010109`, pinned the `sub2api` service to the new digest,
`docker compose up -d sub2api`. Result: container `sub2api` recreated, `(healthy)`, clean boot
log (`Sub2API 0.2.32 (commit: 156511dbb..., built: 2026-12-26T16:58:32Z)`), health check `200`.
Rollback if needed: restore `docker-compose.yml.bak-20261227-010109` and `docker compose up -d
sub2api` again.

**Not done yet**: did not manually spot-check the UI in a browser after this deploy (no browser
access in this session) -- per the existing runbook note, that's still worth doing once someone
is at the admin UI, especially the account-management -> model-fingerprint-detection entry, since
automated checks only prove the container is healthy and serving HTTP.

## 2026-12-27 (follow-up): synced custom-main with upstream v0.2.33 (56 commits) and redeployed to new-vps

- Upstream had advanced 56 commits past the previous sync (merge commit `156511dbb`), cutting tag `v0.2.33` (`efc24fdc0`).
- `git fetch upstream` -> `git checkout main && git merge --ff-only upstream/main` -> fast-forwarded cleanly to `efc24fdc0`, pushed to `origin/main`.
- `git checkout custom-main && git merge main --no-edit` -> **clean merge, zero conflicts**, merge commit `de183a50c`. `backend/cmd/server/VERSION` now reads `0.2.33` (bumped by upstream as part of the merge, consistent with the "use upstream-aligned VERSION" decision from the prior sync).
- Verified custom guardrails survived the merge unchanged:
  - `backend/internal/service/update_service.go`: `githubRepo = "Totti0135/sub2api"` (self-update target, our fork only) and `upstreamGithubRepo = "Wei-Shaw/sub2api"` (read-only version-check source) both intact.
  - `.github/workflows/custom-image.yml` still has no `VERSION=` build-arg override -> version keeps resolving from the VERSION file.
- Verification: `go build ./...`, `go vet ./...`, and the full `go test -tags unit ./...` suite all green (an initial run showed spurious import failures from a stale/corrupted local `go build` cache on a handful of packages -- not a real merge regression, confirmed by re-running after the cache had settled, and by `go build`/`go vet` already passing clean on the identical tree). Frontend: `corepack prepare pnpm@9 --activate && pnpm run typecheck && pnpm run build` both green.
- Pushed `custom-main` (`de183a50c`) to origin.
- **CI anomaly discovered and resolved**: after pushing, GitHub Actions did not trigger any workflow run at all for the new commit (`total_count: 0` after ~20 min). Root cause: GitHub had disabled Actions for the repository at the platform level (`HTTP 422: Actions has been disabled for this repository` on `workflow_dispatch`), despite `repos/.../actions/permissions` reporting `enabled: true` and a `PUT` to force it back to `true` reporting success -- this is a platform-side suspension (commonly an automated abuse/usage-limit flag on forks), not a repo-setting toggle fixable via the API. The user re-enabled it from the GitHub web UI; afterwards `gh workflow run custom-image.yml --repo Totti0135/sub2api --ref custom-main` dispatched successfully (run `52126515319`) and completed with `conclusion: success`.
  - **Takeaway for next time**: if a push to `custom-main` doesn't produce any workflow run within a couple of minutes, check for this platform-level disablement first (`gh api repos/Totti0135/sub2api/actions/workflows/<id>/dispatches` dry-run style, or just try `gh workflow run` and read the error) before assuming a webhook delivery glitch.
- New image digest: `ghcr.io/totti0135/sub2api@sha256:4028c0114ade70cd9e1112b861f109862d8a152c1c27aa485fca885c9a94c6c3`.
- Deployed to `new-vps` (`/opt/sub2api-deploy/docker-compose.yml`, service `sub2api`): backed up compose file, updated the `image:` digest pin, `docker compose up -d sub2api`. Verified: `docker ps` shows `sub2api` `Up ... (healthy)`, `curl localhost:8080/` returns `200`, and `docker exec sub2api /app/sub2api --version` reports `Sub2API 0.2.33 (commit: de183a50cb7f3fb9892300b794fa8ef288facc8f, built: 2026-12-27T15:00:25Z)`.

## 2027-01-01 — Deployed upstream v0.2.34 with the custom fork

- Fast-forwarded `main` by 46 commits to `73c6954c4` (v0.2.34). The merge into `custom-main` produced `c18bc816d` with no conflicts. The fork still owns the self-update path and the upstream release check remains read-only.
- Go build and vet passed. The first unit run timed out in `TestOpenAIWSConnPool_IdleConnReleasesLastRequestContext`. Five isolated runs and a full rerun passed without changes. Frontend typecheck, build and 80 targeted tests passed.
- [Actions run 53120362834](https://github.com/Totti0135/sub2api/actions/runs/53120362834) published `custom-main-c18bc816d5dd`. Verified the version and commit offline and pinned `ghcr.io/totti0135/sub2api@sha256:7beff9912c07589f4dafe85308fb9ac65b00969169b60aa6321c90734fd72009` on `new-vps`.
- Rehearsed migration 255 on a restored PostgreSQL backup. Only the application image changed. PostgreSQL and Redis stayed up. The previous image is retained with `docker-compose.yml.bak-20270101-174837` for application rollback.
- Health, public version and a real Codex Responses request passed. One usage request received a 502 during the switch and subsequent checks returned 200. Playwright opened the fingerprint dialog using fixture data against the deployed frontend. The public bank matched the Git blob byte for byte. Compare against `git show HEAD:frontend/public/modeltrace/unified_bank.json` to avoid working-tree line ending differences.
