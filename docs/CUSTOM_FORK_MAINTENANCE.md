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
