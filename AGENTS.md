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
- 纯格式化的提交记进 `.git-blame-ignore-revs`；本地执行一次 `git config blame.ignoreRevsFile .git-blame-ignore-revs`，`git blame` 就会跳过它们。
