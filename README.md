# CAM · 构图助手

在浏览器中点选或圈选拍摄主体，再根据目标圈调整取景。支持演示场景、照片和实时摄像头；适合先在安卓 Chrome 中测试交互。

第一版使用本地图像区域跟踪和三分、居中、留白等构图规则，没有接入语义识别或图像分割模型。圈选定义跟踪区域，不会自动抠出物体。光线变化、遮挡、快速移动、相似纹理或主体大小变化可能导致跟踪丢失，需要重新选择。

画面处理在当前设备的浏览器中完成，应用不会把照片或摄像头画面发送到服务器。相机需要用户授权；页面必须通过 HTTPS 或电脑本机的 localhost 打开。

## 本机开发

安装 Node.js 20 或更新版本。项目没有第三方运行依赖，不需要安装 npm 包。

```sh
node server.mjs
```

在这台电脑打开 <http://127.0.0.1:4173>。预览服务只监听本机地址；它不是手机访问地址。

```sh
node scripts/build.mjs
```

静态发布文件会生成在 `dist/`，只包括网页、样式、JavaScript 模块和 `.nojekyll`。Git 配置、开发服务器和其他工作区文件不会进入发布产物。

## 用 GitHub Pages 在三星手机测试

1. 将项目推送到自己的 GitHub 仓库的 `main` 分支。
2. 打开仓库 **Settings → Pages → Build and deployment → Source**，选择 **GitHub Actions**。
3. 在 **Actions** 中运行 **Deploy CAM to GitHub Pages**，或再次推送到 `main`。工作流会生成 `dist/` 并发布。
4. 等待部署成功，在 **Settings → Pages** 或工作流的部署结果中打开 HTTPS 地址。
5. 用三星手机的 Chrome 打开该地址，点击打开摄像头并允许相机权限。手机无需安装或登录 GPT。

普通项目地址的格式通常是 `https://你的用户名.github.io/仓库名/`。网页使用相对路径，支持仓库子目录部署。GitHub Free 可使用公开仓库发布；其他仓库可用性取决于 GitHub 方案。GitHub Pages 会按其服务规则记录访问日志，例如访客 IP；应用本身没有分析脚本。

若拒绝过权限，在 Chrome 的网站设置中重新允许相机。若网页无法访问相机，检查地址是 HTTPS，并尝试关闭正在使用相机的其他应用。首次验证可先用演示场景或选择照片，再测试后置摄像头。

参考：[GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)、[GitHub Actions 部署 Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)、[浏览器相机权限](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)。
