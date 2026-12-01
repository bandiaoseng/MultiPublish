# MultiPublish 多平台发布助手

Windows 10/11 64 位桌面应用。支持管理平台账号、发布图文和视频、收取消息、登记制作记录和查看团队近五天作品数据。项目基于 MultiPublish，保留原作者的 MIT 许可。[上游仓库](https://github.com/whut09/MultiPublish)

## 安装与升级

首次安装或正在使用 0.1.58 及更早版本时，从正式版页面下载 MultiPublish-Setup 开头的 exe，退出原助手并安装到原位置。[下载最新正式版](https://github.com/bandiaoseng/MultiPublish/releases/latest)

从 0.1.59 起，助手启动后和持续运行时每四小时检查一次新版。出现提醒后可以继续使用当前版本，也可以在「软件更新」查看说明，点击「下载新版」，并在方便时选择「安装并重启」。无法连接 GitHub 时可以稍后在同一页面重试。

每台电脑的账号、浏览器会话、发布任务和制作记录保存在本机。通用版默认使用当前 Windows 用户的应用数据目录下的 MultiPublish。原个人版就地升级时会识别原安装目录旁带存储标记的 data 目录。已有自定义配置优先使用 MULTIPUBLISH_USER_DATA_DIR 指定的绝对路径。

## 给同事发布新版

1. 在此仓库完成开发，更新 package.json 和 package-lock.json 的版本号，在 docs/releases 下添加同版本号的 Markdown 更新说明。
2. 在 GitHub 的 Actions 中选择「准备 Windows 正式版」，点击 Run workflow。构建流程执行类型检查和测试，准备包含安装包、latest.yml 和 SHA256SUMS.txt 的 Release 草稿。
3. 安装体验后将草稿发布为最新正式版。已安装 0.1.59 或更新版本的同事，下次检查时会收到提醒。

也可以在 Windows 使用 Node.js 24 本地构建。运行 npm ci、npm run typecheck、npm test 和 npm run dist -- --publish never，随后运行 node scripts/prepare-release.mjs release，把上述三个文件上传到对应版本标签的 Release。

源码和发布数据的处理约定见 [上传规则](UPLOAD_POLICY.md)。引用的开源项目见 [第三方说明](docs/THIRD_PARTY.md)。
