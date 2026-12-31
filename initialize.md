# Teacher 新会话启动

在 [xiaobin118/Teacher](https://github.com/xiaobin118/Teacher) 仓库根目录开始。这里是开发入口。要使用 Teacher 学习，请看 [README](README.md) 和 [Codex 插件安装](docs/codex.md)。

## 给下一次 Codex 会话

如果还没有新的任务，可以直接发送这段话。

> 继续开发 xiaobin118/Teacher，中文汇报。先读 initialize.md，完整阅读 handoff.md 和 process.md，再核对 progress.md、NextStep.md 与当前 Git 状态。优先复现真实备考中题目偏浅、操作繁琐的问题。分别检查主会话和浏览器生成路径，先复用现有能力，再根据证据修改。请说明实测了什么、哪些仍是模拟结果。不要使用我的真实学习数据做回归。

| 文件 | 什么时候看 |
| --- | --- |
| [handoff.md](handoff.md) | 理解用户偏好、教学流程、关键模块和 DSH 复用边界 |
| [process.md](process.md) | 准备依赖、执行回归、检查变更及交付 |
| [progress.md](progress.md) | 核对最近一次功能提交、测试证据和下一项验收 |
| [NextStep.md](NextStep.md) | 查产品路线、尚未交付的目标和验收要求 |

## 确认工作目录

原开发工作区中的仓库在 `outputs/Teacher`。如果已经直接打开克隆目录，留在当前仓库根目录。先做只读检查。

```powershell
git rev-parse --show-toplevel
git remote get-url origin
git status -sb
git log -5 --oneline
node --version
npm --version
```

核对远端、分支和已有改动。功能基线见 [进度记录](progress.md)，文档提交或后续工作会使 HEAD 更新。需要同步时按 [开工流程](process.md#开工) 检查远端差异并保留本地修改。

## 建立可复现的开发环境

使用 Node 22.13+ 的 22 系列或 Node 24。全新克隆、锁文件变动或缺开发依赖时运行 `npm ci --ignore-scripts`。该命令会重建 `node_modules`。在依赖齐全的检出中直接检查下面的基线。

```powershell
npm ls --depth=0
node -p "require('./node_modules/dsh-quiz-tutorial/package.json').version"
node --test test/exam-session.test.js test/worksheet-review.test.js test/browser-launch.test.js test/mcp-contract.test.js test/learning-generator.test.js
```

预期 DSH 原版为 3.5.0。备考测试使用临时数据和模拟模型。安装了 Edge 或 Chrome 时，再运行 `node scripts/bridge-ui.mjs`。需要检查真实 Codex 插件发现时，可运行 `node scripts/verify-codex-bridge.mjs --plugin`，它使用临时配置和固定回复。完整质量门禁见 [process.md](process.md#本地与-ci-质量检查)。

## 避免测到旧安装

- 开发检出、Codex 注册的 MCP 入口、插件技能缓存和学习数据目录可以分开。用 `codex mcp get teacher`、`codex plugin marketplace list` 在本机核对路径，避免把配置原文粘到报告中。
- 本次用户反馈来自另一台电脑或远程环境。本机没有那门课时，先确认实际运行位置。手工实验可用 `npm run demo`，或在独立进程中把 `TEACHER_DATA_DIR` 指向新建的临时目录。无配置时默认读取仓库的 `.teacher`。
- 开发测试不需要重装用户插件。若任务包含更新安装，按 [插件说明](docs/codex.md) 核对原安装目录与数据路径，在对应检出执行 `node plugins/install.mjs`，然后新开 Codex 会话。旧会话可能仍连接旧进程。
