# AGENTS.md

## Tests

- 不删除任何现有测试：测试文件和用例都不删，也不加 `skip` / `todo`。以前的测试和以后新加的测试都适用这条规则。
- 功能挪位置时（例如从 Desk 移到 Bots），测试跟着功能走：保留原文件和用例，只改被测对象（import、数据准备、接口路径、表名）。断言尽量不改；非改不可的，在提交说明里逐条写出来。
- 不为了换实现另外复制一份测试，直接复用原测试。
- 每次提交前跑 `bun test`：全部通过，并且用例总数不少于上一次提交。
- 详见 `docs/plan/bot-model.md` §1.6。

## 格式与 Lint

- 格式化用 Prettier（`.prettierrc.json`：无分号、单引号、行宽 120），Lint 用 oxlint（`.oxlintrc.json`）。不再使用 ESLint。
- 改过的文件提交前要格式化：`bunx prettier --write <文件>`，或者全量 `bun run format`。Markdown 不格式化（见 `.prettierignore`）。
- `bun run lint` 不能有 error；warning 尽量不新增。
- 不要在仓库外的配置下跑 Prettier（比如 `npx prettier` 不带本仓库配置），否则会把引号和分号改成默认风格。
- 一次跑完所有检查：`bun run check`（格式、lint、类型、测试）。
- PR 和推到 `main` 时，GitHub Actions 会自动跑同样的检查，外加前端构建（`.github/workflows/ci.yml`）。本地先跑 `bun run check` 能省一轮等待。
- 纯格式化的提交记进 `.git-blame-ignore-revs`；本地执行一次 `git config blame.ignoreRevsFile .git-blame-ignore-revs`，`git blame` 就会跳过它们。

## 发版

- 版本号用 CalVer `YY.MMDD.R`（tag `vYY.MMDD.R`，例如 `v26.0105.1`、`v26.1226.1`）。日期按 `Asia/Shanghai`：`YY` 是两位年，`MMDD` 是补零的月和日（1–9 月也是 `01`–`09`），`R` 是当天从 1 起的序号，取已有 `vYY.MMDD.*` tag 的最大 `R` 加一。三个 `package.json` 的 `version` 不再随发版改写。
- 合并到 `main` 之后自动发版，不手改版本号，也不往 `main` 推提交（`main` 的保护规则要求走 pull request）。`.github/workflows/release.yml` 在 `main` 的 push（以及手动 `workflow_dispatch`）上先跑 `.github/workflows/ci.yml`，通过了才执行 `bun run release --auto`：按上一个 `v*` tag 以来的提交生成说明（feat / fix / 其他，自动模式不留 `TODO:`），在当前 `HEAD` 上打带注释的 tag `vYY.MMDD.R`，只 `git push origin vYY.MMDD.R`，再创建同名 GitHub Release。`HEAD` 已经有 `v[0-9]*` tag 时跳过，避免同一提交打两次。连续合并靠 `concurrency`（`cancel-in-progress: false`）排队，避免抢同一个 `R`。
- 仍可在 `main` 上手动发：
  1. `bun run release calver`：把上个 tag 以来的提交按 feat / fix / 其他整理成发版说明草稿，放在 `.git/RELEASE_NOTES.md`。加 `--dry-run` 只看结果、不改文件。不改 `package.json`，也不提交。
  2. 改写草稿：第一段写这次发版讲什么（替换 `TODO:` 那行），下面的列表按需删改；`#` 开头的行会被去掉。
  3. `bun run release publish`：在当前 `HEAD` 上打同名带注释的 tag 并只推送该 tag（`--no-push` 只打 tag）。tag 推上去之后，Release workflow 看到 `HEAD` 已有 tag 会跳过再次切割，并用 tag 说明创建 GitHub Release。
- 检查没过就不会发：在 `main` 上修好，再发下一个版本，不要挪动已经推上去的 tag。
- 服务端的 `VERSION`（`apps/server/src/version.ts`，由 `types.ts` 再导出）优先取当前提交能走到的最新 `v[0-9]*` tag，去掉开头的 `v`（例如 tag `v26.1226.1` 得到 `26.1226.1`）。git 不可用、不是 git 仓库、或没有匹配的 tag 时，退回 `apps/server/package.json` 的 `version`。启动时解析一次并缓存，`/api/health` 不再每次跑 git。

## 移动端适配

- 把某个页面、表单、卡片或面板适配到手机（< 768px）时，按 `.agents/skills/phone-adaptation/SKILL.md` 的流程走：先在 iPhone 视口里量出问题，再选手机模式、复用 `components/mobile/phone-form.tsx` 等共用组件，最后在手机浏览器里浅色、深色各走一遍再提 PR。
- 设计依据是 `.agents/skills/apple-design`（HIG），规格写在 `DESIGN.md` → Phone，每次改动都要同步更新。
