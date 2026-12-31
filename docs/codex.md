# 在 Codex 中打开 Teacher

Teacher 使用仓库内的本地插件市场。插件提供 `home` 和[学习与练习](learning-workflow.md)两个技能，实际课程服务由已有的 `bin/mcp.js` 提供。两者共用同一份学习记录。插件缓存只包含插件清单和技能，不复制教材、课程数据或 Node 依赖。

## 安装

在 Teacher 仓库根目录使用 Node.js 22.13+ 或 24 和支持 `codex plugin` 的 Codex CLI。已按 README 安装依赖时可跳过第一行。

```sh
npm ci --ignore-scripts --omit=dev
node plugins/install.mjs
codex plugin list --marketplace teacher-local
```

安装脚本调用本机 Codex CLI，在当前 Codex 用户配置中注册本地市场、安装并启用 `teacher@teacher-local`。首次安装会用当前 Node 和仓库的绝对路径注册 `teacher` MCP。默认数据目录是仓库的 `.teacher`，也可在安装前将 `TEACHER_DATA_DIR` 设置为已有数据目录的绝对路径。脚本不移动文件。

如果同名服务已经使用本仓库的入口，脚本保留原有 MCP 配置和数据路径。若服务已停用、路径不同、同一入口已有其他名称或市场指向另一个仓库，脚本会停止。用 `codex mcp get teacher` 和 `codex plugin marketplace list` 私下核对。旧仓库仍能使用时，可在原位置更新代码后重新安装。切换路径前请备份原有配置与数据，尤其注意未设置数据路径时记录在旧仓库的 `.teacher` 中。

## 使用

在新的 Codex CLI 会话输入 `$teacher`，从候选项选择 **`teacher:home`**，也可用 `/skills` 查找。发送 `$teacher:home` 打开工作台，或加上“继续上次的课”。支持插件提及的桌面界面可在 `@` 菜单中寻找 Teacher。若没有该入口，直接说“请调用 teacher_home，打开学习工作台”。工作台地址含本机访问令牌，请勿转发。

本机验证使用 Codex CLI 0.153.4。运行 `node scripts/verify-codex-bridge.mjs --plugin` 时，脚本将插件安装到临时 Codex 配置中，检查 App Server 能发现并启用 `teacher:home`，核对 `teacher_home` 和 `teacher_workspace` 共用工作台，并测试一次固定回复。此过程不调用模型，不验证桌面端菜单或自动选用技能。

## 移除

```sh
codex plugin remove teacher@teacher-local
codex plugin marketplace remove teacher-local
```

这两步保留独立的 MCP 服务。仅当不再使用该服务时，才需要 `codex mcp remove teacher`。移除注册不会删除课程。

实现依据见 OpenAI 的[本地插件打包和市场配置](https://developers.openai.com/plugins/build/plugins)、[技能调用方式](https://learn.chatgpt.com/docs/build-skills)和[插件使用说明](https://learn.chatgpt.com/docs/plugins)。本项目使用兼容 Codex CLI 0.153.4 的 `.codex-plugin/plugin.json` 格式，未发布到公共目录。
