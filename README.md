# 分支 Chat（Branch Chat）

在手机上用「无限画布 + 分支对话树」与 DeepSeek 对话的安卓 App。

- 前端：React 19 + Vite 8 + TypeScript + React Flow（@xyflow/react 13）+ zustand + Dexie
- 原生壳：Capacitor 9（Android）
- 模型：DeepSeek API（deepseek-chat / deepseek-flash，后者支持图片输入）

## 功能

- 会话列表：新建 / 重命名 / 删除 / 置顶
- 无限画布：自动布局 + 手动拖拽 + 一键重排，双指缩放、单指平移
- 分支对话：任意节点下继续追问形成兄弟分支，互不干扰
- 上下文继承：混合（根全文 + 摘要 + 最近 3 轮）/ 全量 / 仅摘要 / 仅根
- 拍照或相册选图提问（自动压缩到最长边 1280px）
- 流式回答、思考过程、token 用量显示
- Markdown 渲染、导出 JSON / Markdown / 长图 PNG
- 深色 / 浅色主题；画布左右边缘 24dp 系统手势排除

## 开发

```bash
npm install
npm run dev            # 浏览器调试
npm run build          # 构建 web 资源到 dist/
npm run cap:sync       # 构建并同步到 android/
npm run android:apk    # 本地出 debug APK（需 JDK21 + Android SDK 37）
```

## 构建环境

- Node.js ≥ 24（`@capacitor/cli` 9.x 硬性要求，Node 22 无法执行 `cap sync`）
- JDK 21
- Android SDK：platform 37、build-tools 37.0.0
- 环境变量：`JAVA_HOME`、`ANDROID_HOME`

## CI

推送到 `main` 或打 `v*` tag 时，GitHub Actions 自动构建 debug APK；打 tag 会上传为 Release 资产。

## 使用

1. 安装 APK 后打开，进入「设置」填写 DeepSeek API Key（仅保存在本机 IndexedDB）。
2. 新建对话 → 画布空态输入第一句 → 生成回答。
3. 点节点查看完整问答；点「＋分支」或抽屉底部输入框继续追问，生成独立分支。
4. 双指缩放、单指拖动画布、拖节点标题栏移动节点。

## 目录

```
src/
  api/deepseek.ts   DeepSeek 流式接口
  canvas/           React Flow 画布、节点卡片、dagre 布局
  chat/send.ts      发送/重生成/停止 + 上下文摘要与预算裁剪
  components/       抽屉、Markdown、图片查看器
  pages/            会话列表、设置
  context.ts        分支上下文拼装（4 种继承模式）
  db.ts             Dexie 存储
  store.ts          zustand 状态
  native.ts         Capacitor 原生桥（状态栏、手势排除、常亮）
android/            Capacitor 安卓工程（含 MainActivity 原生改造）
docs/               需求、技术方案、环境与验收文档
```
