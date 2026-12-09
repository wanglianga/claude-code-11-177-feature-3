# 甲客户 · 私人相册成册预览（177-3）

纯前端静态站点 + 一个零依赖静态服务器 `lab.py`。制作员在浏览器里为**客户甲**排一本私人相册：样例为**甲一人一册、固定六页**，六张已批准成片从 **P1** 开始连续编号，**封面固定为 P1**，**P7 是获准替换稿**。每页都保留**实际图像**与**配文**，并提供可操作的**成册预览**（六页页卡 + 可翻页、可当场确认的大预览）。

本题针对 0-1 基线的两个缺陷做了修复：

1. **换掉第 2 页时旧页从头生成整册缩图** —— 原册六张页图 `dist/pages/P1.png…P6.png` 是服务器上的真实 240×160 PNG，冷开直接以 `<img>`/blob 展示，**不做任何 canvas 重编码**；只有发生局部修改的页才走唯一编码入口 `encodePage()` 重新编码 240×160 预览。页面内置「预览编码台账」，逐次记录**编码的页、当时可见内容（照片+配文+像素指纹）、像素数与编码结果占用（PNG 字节/sha256/落盘产物）**。
2. **第 2 页旧校样上的批准被留给新照片** —— 确认按「页 + 当前内容版本」生效：执行「换为 P7」或「保存配文」都会立即把该页 `confirmed` 置 false 并写明失效原因；`制作并下载` 对任一未按当前内容确认的页直接拒绝且不产生下载。**其余五页的已核状态始终不受影响**。只有六页全部为当前版本已核时，制作才接收，下载一个 ZIP：`manifest.json`（页序清单）+ `P1.png…P6.png`（六张真实 PNG）。

> 题面规定的脚本化时序已由 `verify/accept.mjs` 在 Chromium 中完整跑通：逐页审并确认六页 → 第 2 页 P2 换 P7（确认失效、制作被拒）→ 重新确认 → 仅把第 2 页配文改为「窗边终稿」（确认再次失效、制作再被拒）→ 再次确认 → 制作取得当前全确认的册。

## 本地启动

需要 Python 3（本环境固定入口 `/opt/python-3.12/bin/python3`，默认 PATH 已指向 3.12.10）。

```bash
# 方式一：随机端口，脚本输出 http://127.0.0.1:<端口>
python lab.py dist

# 方式二：固定端口（README / 验收脚本使用）
python lab.py dist --host 127.0.0.1 --port 8000
# 浏览器打开 http://127.0.0.1:8000
```

## Docker 一键启动

交付物包含可一键启动的 `Dockerfile` 与 `docker-compose.yml`（容器入口与本地开发是同一份 `lab.py` 和 `dist/`）：

```bash
docker compose up --build        # 或：docker build -t album . && docker run -p 8000:8000 album
# 打开 http://localhost:8000
```

> 本验证容器内没有 Docker 守护进程（`docker info` 不可用、也无 docker CLI），因此**镜像构建未在本机实际执行**；容器启动命令与上面的本地固定端口命令完全一致，已用同一入口在 8000 端口实测通过。

## 测试账号

**无登录体系、无测试账号、无项目切换**。本题样例只有「客户甲」一册，页面顶部与页序清单中的收件人均固定为 `客户甲`。

## 界面操作（与题面时序对应）

1. 首屏即原册六页：P1（封面，赤褐山景）、P2（青灰帆船）、P3（蓝紫拱廊）、P4（金黄午后）、P5（紫暮归途）、P6（绿色花园），每张都是 240×160 真实 PNG 且底部带配文条；页卡下方有配文输入框与「确认本页 / 保存配文」。
2. 点「从 P1 开始逐页审」打开成册大预览，可用「上一页 / 下一页」、键盘 ←/→ 或点击页卡审看；在灯箱内可直接「确认本页」。六页确认后右上角进度为 `6/6`。
3. 在第 2 页页卡点「第 2 页换为获准替换稿 P7」：第 2 页预览只重编码一次（P7 的窗边图 + 当前配文「第 2 页 · 初见」），徽章变为红色「确认已失效」，卡片琥珀高亮并显示原因；此时点「制作并下载成册」出现红色拒绝提示、**无下载**。
4. 点第 2 页「确认本页」恢复「已核」；把该页配文改成 **窗边终稿** 后点「保存配文」（回车亦可）：只重编码第 2 页一次（P7 图 + 新配文），确认再次失效；再次点制作仍被拒、无下载。
5. 再次「确认本页」使进度回到 `6/6`，点「制作并下载成册（ZIP：六张 PNG + 页序清单）」即下载 `客户甲-成册.zip`。解包得到：
   - `manifest.json`：`kind="页序清单"`、`recipient="客户甲"`、6 页顺序，每页含 `page / file / photo / caption / recipient`；
   - `P1.png…P6.png`：按**页序**命名的六张 240×160 PNG。其中第 2 页 `P2.png` 的照片字段为 `P7`、配文为「窗边终稿」；P1、P3–P6 与 `dist/pages/` 原册文件逐字节一致。

## 验证方式（本题）

依赖 Node 22 与 Playwright（Chromium）。本环境已全局安装 Playwright 与 Chromium（`/opt/node-22/lib/node_modules/playwright`，浏览器缓存 `~/.cache/ms-playwright/chromium-*`），验收脚本通过 `createRequire('/opt/node-22/lib/node_modules/')` 加载。

```bash
# 终端 1：启动服务
python lab.py dist --host 127.0.0.1 --port 8000

# 终端 2：Chromium 冷开跑 56 项验收（全 PASS 退出码 0）
node verify/accept.mjs http://127.0.0.1:8000

# 或一条命令（脚本自动在随机端口启动 lab.py，跑完关闭）
node verify/accept.mjs
```

验收覆盖：冷开六页稳定且零 canvas 编码；灯箱逐页审与逐页确认（含第 2 页灯箱图与 `dist/pages/P2.png` 逐像素一致）；两次编辑后第 2 页确认两次失效、两次制作被拒且无下载事件；其余五页始终已核；独立钩子 + 应用台账双路记录每次编码的页/可见内容/字节与 sha；**测量窗口累计重新编码像素 76,800 ≤ 180,000**（仅 2 次、均为第 2 页、每张 240×160）；最终 ZIP 解包后逐页核对六张 PNG 与 `manifest.json` 的图像、配文、收件人（含第 2 页照片区与 P7 逐像素一致、两次编码仅配文条变化 987 像素差异而照片区 0 差异、未编辑五页与 dist 逐字节相同）。

**已实际执行的验证结论**（2026-12-09，本容器内）见 [`verify/验收记录.md`](verify/验收记录.md)；结构化结果在 [`verify/results.json`](verify/results.json)，编码台账在 [`verify/encode-log.json`](verify/encode-log.json)，0-1 缺陷基线阴性对照在 [`verify/baseline-negative-control.json`](verify/baseline-negative-control.json)，编码产物在 `verify/encodes/`，下载包与解包六图在 `verify/downloads/`，关键截图在 `verify/shots/`。

## 目录结构

```
dist/
  index.html              页面结构（页卡容器、工具栏、编码台账、成册灯箱）
  styles.css              样式（状态徽章、失效高亮、灯箱）
  app.js                  状态/逐页确认与失效/增量编码台账/ZIP 打包/灯箱
  lab.json                静态服务器配置（无延迟、无额外头）
  pages/P1.png … P6.png   原册六张页图（240×160，合成图，含配文条）
  pages/P7.png            获准替换稿（窗边场景，240×160）
tools/make-assets.mjs     用本机 Chromium Canvas 重新生成 pages/*.png（可选，非运行依赖）
lab.py                    静态服务器（本地开发 / Docker 同一入口，支持 --host/--port）
Dockerfile                python:3.12-slim，COPY lab.py 与 dist/，暴露 8000
docker-compose.yml        一键 compose（8000:8000）
verify/accept.mjs         本题 Chromium 验收（56 项，可传 URL 或自动起服务）
verify/results.json       最近一次验收的结构化结果（56/56 PASS）
verify/encode-log.json    两次编码的完整台账与像素预算
verify/baseline-negative-control.json  fixture 0-1 缺陷版的阴性对照实测
verify/验收记录.md         实测过程、数据与逐页核对结论
verify/encodes/           两次局部编码捕获的 PNG（01 换 P7 / 02 窗边终稿）
verify/downloads/          最终 客户甲-成册.zip 与 extracted/ 解包六图+manifest
verify/shots/             7 张关键步骤截图
```
