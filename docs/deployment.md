# LKL-OneTap 部署与运维手册

面向负责部署、运维的同学。按本文顺序操作即可完成：**编译 → 配置 → 运行 → 校验**。业务架构说明见 `docs/two-platform-architecture.md`、`docs/mcp-first-architecture.md`，这里只讲落地。

---

## 1. 应用概览

| 项 | 说明 |
|----|------|
| 类型 | Next.js 16 全栈应用（App Router），前端页面与后端 API 在同一个 Node 进程里 |
| 语言 | TypeScript（构建后运行），另有一个 Python 签名脚本 `scripts/sign_request.py` 由 Node 子进程调用 |
| 包管理 | pnpm（`preinstall` 强制只能用 pnpm） |
| 默认端口 | `5002`（环境变量 `PORT` 可改） |
| 入口 | 默认挂在 `/onetap` 下（`/onetap` 重定向到 `/onetap/ai/onetap` 作业台），管理台在 `/onetap/ai/admin/*`，API 在 `/onetap/api/*` |
| 数据库 | MySQL **独立库**（建议库名 `lkl_onetap`），与开发者平台的库分开，账号也独立 |
| 本地磁盘 | 运行时会写上传文件（见 §6.4），必须持久化 |

运行时依赖关系：

```text
浏览器 ──HTTPS──> Nginx ──HTTP──> Node(next start :5002)
                                   ├── MySQL（独立库 lkl_onetap）
                                   ├── 本地磁盘：public/uploads/、uploads/skill-packages/
                                   ├── python3 子进程：scripts/sign_request.py（拉卡拉请求签名）
                                   ├── 可选 uvx 子进程：部分 stdio 类 MCP 连接器
                                   └── 出站 HTTPS：拉卡拉开放平台、大模型服务、MCP 连接器等
```

---

## 2. 运行环境要求

### 2.1 构建机 / 运行机

| 组件 | 版本要求 | 用途 | 是否必需 |
|------|----------|------|----------|
| Node.js | **≥ 20.9**（推荐 20 LTS；已用 20.20.2 验证） | 构建与运行。Next.js 16 不支持 Node 18 及以下 | 必需 |
| pnpm | **9.x**（已用 9.15.9 验证） | 安装依赖 | 构建机必需 |
| Python | ≥ 3.8，并安装 `scripts/requirements.txt`（`cryptography`、`gmssl`） | 拉卡拉开放平台请求签名与 SM4 全报文加密 | 运行机必需（否则 Skill 调拉卡拉接口会失败） |
| uv / uvx | 最新版 | 仅当启用 MOSS、易宝 YOP 等 stdio 类连接器时需要 | 可选 |
| 操作系统 | Linux x86_64 / arm64（macOS 可用于本地） | — | — |
| 内存 | 运行 ≥ 1 GB；**构建 ≥ 2 GB** | — | — |

安装 pnpm（任选一种）：

```bash
corepack enable && corepack prepare pnpm@9 --activate
# 或
npm i -g pnpm@9
```

### 2.2 MySQL

- **MySQL 8.0.13 及以上**（建表语句使用了 `DEFAULT (UUID())` 表达式默认值，5.7 不支持）。
- 字符集 `utf8mb4`。
- 应用账号需要 `SELECT / INSERT / UPDATE / DELETE`，以及 **`CREATE / ALTER / INDEX`**：应用访问各模块时会自动 `CREATE TABLE IF NOT EXISTS` 并补列。如果 DBA 不允许应用自己建表，见 §5 的方式二。

### 2.3 网络（出站白名单）

运行机需能访问以下地址（按实际启用的功能开通）：

| 地址 | 用途 |
|------|------|
| `api.lakala.com`、`s2.lakala.com` | 拉卡拉开放平台生产 |
| `test.wsmsd.cn` | 拉卡拉开放平台测试 |
| `developer.lakala.com` | API 档案同步（`ARCHIVE_BASE_URL`） |
| `m2.lakala.com`、`o.lakala.com`、`open.lakala.com` | 拉卡拉开放文档抓取 |
| `aiagent.lakala.com` | 拉卡拉 AI Agent（`LAKALA_AI_BASE_URL`） |
| 管理台中配置的大模型服务地址 | 对话 / 向量化（在「运营台」里配置，存数据库） |
| 管理台中启用的 MCP 连接器地址（如 `mcp.tianyancha.com` 等） | 连接器调用 |
| `pypi.org` 等 | 仅 uvx 首次拉取 stdio 连接器包时 |

浏览器侧另会加载 `cdn.jsdelivr.net`（报告页里的 echarts）。

---

## 3. 编译

### 3.1 获取代码并安装依赖

```bash
git clone git@github.com:jerrywoo-1/LKL-OneTap.git
cd LKL-OneTap
pnpm install --frozen-lockfile     # 严格按 pnpm-lock.yaml 安装，不要用 npm / yarn
```

### 3.2 准备构建期环境变量

只有一个变量会在**构建时**写进产物，构建后再改无效：

| 变量 | 说明 |
|------|------|
| `NEXT_PUBLIC_BASE_PATH` | 应用挂载的子路径，**不设置时默认 `/onetap`**（与开发者平台 `/developer`、八爪鱼 `/connector` 共用同一域名，按路径分开）。改成别的前缀时填写且必须以 `/` 开头；确实要挂在域名根路径时设为 `/`。修改后必须重新构建 |

其他变量都是运行时读取，构建阶段不需要（构建不连数据库）。

### 3.3 执行构建

```bash
pnpm ts-check   # TypeScript 类型检查，必须 0 错误
pnpm build      # 生产构建，产物在 .next/
```

构建成功的标志：输出末尾出现路由表（`Route (app)` …），命令退出码为 0。

### 3.4 部署产物

本项目**没有**开启 Next.js `standalone` 输出，运行机上需要完整的项目目录。最少需要保留：

```text
.next/                 构建产物
node_modules/          依赖（在与运行机同平台的机器上安装）
public/                静态资源
skills/                仓库内置 Skill 包（运行时读取，不可删）
scripts/               sign_request.py 等运行时脚本
src/data/              静态 API 配置（运行时读取）
docs/oxagent-pipeline.md  管理台文档页读取
package.json  pnpm-lock.yaml  next.config.ts
```

最简单可靠的做法：**直接在运行机上 `git pull` → `pnpm install --frozen-lockfile` → `pnpm build`**，就地运行。

---

## 4. 运行时配置（环境变量）

完整模板见仓库根目录的 `.env.example`。复制为 `.env.production.local`（已被 git 忽略）后填写；Next.js 在 `next start` 时会自动从项目根目录加载。也可以用 systemd 的 `EnvironmentFile` 或 PM2 的 `env` 注入。

### 4.1 必填

| 变量 | 说明 |
|------|------|
| `JWT_SECRET` | 登录令牌签名密钥，缺失时登录接口直接报错。使用 32 位以上随机串，**每个环境各用一个**（测试、生产不要相同） |
| `DB_HOST` / `DB_PORT` / `DB_USER` / `DB_PASSWORD` / `DB_NAME` | MySQL 连接信息。**`DB_NAME` 必须显式设置**（如 `lkl_onetap`），不设时代码默认连 `lkl-developer`。也兼容 `MYSQL_HOST` / `MYSQL_PORT` / `MYSQL_USER` / `MYSQL_PASSWORD` / `MYSQL_DATABASE` 写法 |
| `NODE_ENV` | 固定为 `production`（`next start` 默认就是）。**构建时也不能是 `development`**，否则 `pnpm build` 会失败 |
| `SIGN_PYTHON_BIN` | 拉卡拉签名用的 Python 路径，指向项目目录外的虚拟环境，见 §6.1 |

> 注意：如果没配 `DB_HOST` 和 `DB_USER`，程序会尝试读 `.env`，再尝试调用 Coze 平台的 Python SDK 取变量（仅在 Coze 托管环境有效），最后回退到 `localhost:3306 root`。生产环境务必显式配置。

### 4.2 常用可选

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `PORT` | `5002` | 监听端口 |
| `MYSQL_CONNECTION_LIMIT` | `10` | 连接池上限 |
| `AUTH_COOKIE_SECURE` | 自动 | 登录 Cookie 是否带 `Secure`。默认按 `X-Forwarded-Proto` 判断；HTTP 直连的测试环境可设 `false` |
| `ARCHIVE_APP_KEY` | 空 | 开发者平台 Archives Open API 的 Key（`ark_…`），用于把 API 档案同步进知识库 |
| `ARCHIVE_BASE_URL` | `https://developer.lakala.com/developer` | 开发者平台地址 |
| `LAKALA_AI_APP_ID` / `LAKALA_AI_APP_SECRET` / `LAKALA_AI_BOT_ID` | 空 | 拉卡拉 AI Agent 通道凭证 |
| `LAKALA_AI_BASE_URL` | `https://aiagent.lakala.com` | 拉卡拉 AI Agent 地址 |
| `LAKALA_OPEN_DOC_API_BASE` | `https://m2.lakala.com/m/parnter` | 开放平台文档接口 |
| `DOC_FETCH_ALLOWED_HOSTS` | 空 | 文档抓取允许的额外域名（逗号分隔），默认只允许 `o.lakala.com`、`open.lakala.com` |
| `DEBUG_SIGN_MAX_CONCURRENT` | `4` | Python 签名子进程最大并发 |
| `VISITOR_CREATE_LIMIT_HOURLY` / `VISITOR_CREATE_LIMIT_DAILY` | 内置默认 | 访客账号创建频率限制 |
| `LKL_PRIVATE_KEY` / `LKL_SM4_KEY` | 空 | 全局覆盖调试参数里的拉卡拉私钥 / SM4 密钥。一般不配，由用户在「连接器 → lakala-open」里填写 |

### 4.3 不在环境变量里的配置

以下配置在**管理台页面**里维护，保存在数据库（Skill 包文件在磁盘）。从测试环境搬到生产见 §9：

- 大模型服务商、模型、API Key（运营台 → 模型配置）；
- 向量化（Embedding）设置；
- MCP 连接器目录、Skill 包、Agent；
- 各用户自己的拉卡拉凭证（`lakala-open` 连接器）。

---

## 5. 数据库初始化

先由 DBA 建空库：

```sql
CREATE DATABASE lkl_onetap DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

然后按情况二选一：

- **要沿用测试环境配好的数据**：直接按 §9 迁移，它会一并建好所有表，**跳过下面两种方式**。
- **全新空库**：用下面的方式一或方式二。

**方式一：应用账号有建表权限（推荐）**

```bash
mysql -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" -p "$DB_NAME" < scripts/migrations/000-base-schema.sql
```

这个脚本只建应用不会自动创建的 7 张基础表（`users`、`user_activity_logs`、`lkl_api_config`、`lkl_appid`、`chat_sessions`、`chat_messages`、`ai_channel_config`），不含任何默认账号和默认 Agent。其余表在首次访问相关功能时由应用自动创建。

**方式二：DBA 不允许应用建表**

从已经跑过一段时间的测试环境导出完整表结构，导入到新库：只执行 §9.1 导出得到的 `01-schema.sql`，不导 `02-config-data.sql` 即可。

> `scripts/migrations/` 下其余 `add-*.sql` 是给旧环境做增量升级用的，彼此有先后依赖，**不要在新库上批量执行**。

**创建管理员**（库建好后、首次登录前执行一次）：

```bash
cd /path/to/LKL-OneTap
pnpm create-admin --username admin --email admin@lakala.com
# 按提示输入两次密码：至少 12 位，含大小写字母、数字和特殊字符
```

**登录用的是邮箱**，所以 `--email` 必填。脚本读取 `.env.production.local` 里的数据库配置。忘记密码时执行 `pnpm create-admin --username admin --reset` 重置。其他账号由管理员登录后在管理台创建。

---

## 6. 运行

### 6.1 准备 Python 签名环境（运行机）

虚拟环境**必须建在项目目录之外**。建在项目根目录（`.venv/`）会让 `pnpm build` 失败，报错 `Symlink .venv/bin/python is invalid`。

```bash
python3 -m venv /opt/lkl-onetap-venv
/opt/lkl-onetap-venv/bin/pip install -r /path/to/LKL-OneTap/scripts/requirements.txt
/opt/lkl-onetap-venv/bin/python3 -c "import cryptography, gmssl; print('ok')"
```

然后在 `.env.production.local` 里指定：

```bash
SIGN_PYTHON_BIN=/opt/lkl-onetap-venv/bin/python3
```

应用选择 Python 的顺序：`SIGN_PYTHON_BIN` → 项目根目录 `.venv`（仅供本地开发）→ 系统 `python3`。

### 6.2 启动

```bash
pnpm start          # 等价于 next start --port ${PORT:-5002}
```

不要在生产使用 `pnpm dev`，那是开发模式，并且会强杀占用端口的进程。

### 6.3 进程守护（二选一）

**PM2**（必须用 `fork` 模式、单实例，原因见 §8.4）：

```bash
pm2 start pnpm --name lkl-onetap --cwd /path/to/LKL-OneTap -- start
pm2 save && pm2 startup
```

**systemd**（`/etc/systemd/system/lkl-onetap.service`）：

```ini
[Unit]
Description=LKL-OneTap
After=network.target

[Service]
Type=simple
User=www
WorkingDirectory=/path/to/LKL-OneTap
EnvironmentFile=/path/to/LKL-OneTap/.env.production.local
Environment=NODE_ENV=production
Environment=PATH=/path/to/node20/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=/path/to/node20/bin/pnpm start
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
systemctl daemon-reload && systemctl enable --now lkl-onetap
```

> 工作目录必须是项目根目录：Skill 包、签名脚本、上传目录都按「当前工作目录」定位。

### 6.4 需要持久化的目录

运行时会写入以下目录，**重新部署、换机、容器重建时都要保留**（容器部署请挂载卷）：

| 目录 | 内容 |
|------|------|
| `public/uploads/` | Agent 头像、Skill / 连接器 / ISV Logo、对账上传文件（`recon/`）、生成的 HTML 报告（`reports/`）等 |
| `uploads/skill-packages/` | 运营台上传的 Skill 包 |
| `/opt/lkl-onetap-venv/`（项目目录外） | Python 签名环境（可重建） |

### 6.5 Nginx 反向代理

```nginx
server {
    listen 443 ssl http2;
    server_name onetap.example.com;

    client_max_body_size 80m;              # 对话附件以 JSON base64 上报，体积约 ×1.33；图片会先客户端压缩

    # 运行时上传的文件：Next.js 生产模式只保证提供构建时已存在的 public 文件，
    # 这里优先直接读磁盘，读不到再交给 Next（/uploads/agents、/uploads/scenarios 由 API 处理）
    location /uploads/ {
        root /path/to/LKL-OneTap/public;
        try_files $uri @next;
    }
    location /uploads/reports/ {
        root /path/to/LKL-OneTap/public;
        add_header Content-Security-Policy "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self' https:; frame-ancestors 'self'; base-uri 'self'; form-action 'self'";
        add_header X-Frame-Options SAMEORIGIN;
        try_files $uri @next;
    }

    location / {
        proxy_pass http://127.0.0.1:5002;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;          # 限流按此取客户端 IP，必须用 $remote_addr 覆盖
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;       # 决定登录 Cookie 是否带 Secure
        proxy_set_header Connection "";
        proxy_buffering off;                               # 对话为流式（SSE）输出，不能缓冲
        proxy_read_timeout 300s;                           # 长任务 / 大模型生成
    }
    location @next {
        proxy_pass http://127.0.0.1:5002;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

上面是挂在域名根路径时的写法。默认部署在 `/onetap` 下（与同域名的其他项目按路径分开），三个 `location` 都要加上该前缀：`location /onetap/uploads/reports/`、`location /onetap/uploads/`、`location /onetap/`，`proxy_pass` 保持 `http://127.0.0.1:5002` 不变（末尾不要加斜杠，前缀由应用自己处理）。前缀改成别的值时，`location` 跟着改。

---

## 7. 校验

### 7.1 代码校验（构建前 / 合并前）

| 命令 | 要求 | 说明 |
|------|------|------|
| `pnpm install --frozen-lockfile` | 成功 | 锁文件与 `package.json` 一致 |
| `pnpm ts-check` | **0 错误** | TypeScript 类型检查 |
| `pnpm build` | **退出码 0** | 生产构建，内部会再做一次类型检查 |
| `pnpm lint` | 参考 | ESLint。目前存量问题较多（见 §10），暂不作为阻断项，新代码不要再增加 |

### 7.2 部署后冒烟检查

`BASE` 为实际地址加挂载前缀，默认是 `/onetap`（直连进程端口时同样要带前缀）：

```bash
BASE=http://127.0.0.1:5002/onetap

# 1) 进程存活：应 307 重定向到 /onetap/ai/onetap
curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" $BASE/

# 2) 页面可用：应返回 200
curl -s -o /dev/null -w "%{http_code}\n" $BASE/ai/onetap

# 3) 数据库连通：database.connected 应为 true
curl -s $BASE/api/db-status
```

`/api/db-status` 正常示例：

```json
{"database":{"type":"mysql","connected":true,...},"environment":{"node_env":"production","has_mysql":true,"db_host":"...","db_name":"lkl_onetap"},...}
```

`connected:false` 时 `error` 字段会给出原因（账号密码错误、网络不通等）。该接口会返回数据库主机名，建议在 Nginx 上只对内网开放。

```bash
# 4) Python 签名环境
/opt/lkl-onetap-venv/bin/python3 -c "import cryptography, gmssl; print('ok')"
```

### 7.3 功能验收（浏览器）

1. 打开 `/onetap/ai/onetap`，用 §5 创建的管理员邮箱和密码登录；
2. 新建对话，发送一句话，确认有流式回复（经过 Nginx 时也要逐字出现，否则检查 `proxy_buffering off`）；
3. 管理员进入 `/ai/admin/skill`，确认 Skill 列表能加载；
4. 在「工具 → 连接器」开通 `lakala-open` 并填测试环境凭证，运行一个拉卡拉相关 Skill，确认能拿到接口返回（验证签名脚本和出站网络）；
5. 上传一个头像或 Logo，刷新后仍能显示（验证 `public/uploads/` 可写且能被访问）。

---

## 8. 日常运维

### 8.1 发布新版本

```bash
cd /path/to/LKL-OneTap
git fetch && git checkout <tag 或 commit>
pnpm install --frozen-lockfile
pnpm ts-check && pnpm build
pm2 restart lkl-onetap          # 或 systemctl restart lkl-onetap
# 然后执行 §7.2 冒烟检查
```

构建期间旧进程仍在运行，但 `.next/` 会被覆盖。想要零中断，可以在另一个目录构建好之后切换软链再重启。

### 8.2 回滚

`git checkout` 到上一个版本，重新 `pnpm install --frozen-lockfile && pnpm build`，然后重启。

应用自动执行的表结构变更以新增表、新增列为主，少量是扩宽字段（如 `MODIFY COLUMN ... MEDIUMTEXT`），一般不影响旧版本运行。稳妥起见，**每次发布前先备份数据库**。

### 8.3 日志

应用日志输出到 stdout / stderr：

- PM2：`pm2 logs lkl-onetap`，建议安装 `pm2-logrotate`；
- systemd：`journalctl -u lkl-onetap -f`。

用户操作审计写在数据库 `user_activity_logs` 表，管理台可查询、导出。

### 8.4 扩容注意（目前请保持单实例）

当前实现有几处状态在**进程内存或本机磁盘**里，多实例会出问题：

- 接口限流计数在进程内存；
- 上传文件、Skill 包、生成的报告写在本机磁盘；
- 数据库连接池按进程创建。

所以 PM2 不要用 `cluster` 模式。确实需要多实例时，要先把 `public/uploads/`、`uploads/` 放到共享存储（NFS 等），并接受限流按实例单独计数。

### 8.5 备份

- 数据库：日常备份 `lkl_onetap` 库；
- 文件：定期备份 `public/uploads/` 与 `uploads/skill-packages/`；
- 配置：`.env.production.local` 里有密钥，要单独妥善保管，不要提交到 git。

### 8.6 常见问题

| 现象 | 排查 |
|------|------|
| 启动时报 `pnpm requires at least Node.js v18.12` 或 Next 报 Node 版本不符 | Node 版本过低，升级到 20 LTS |
| `preinstall` 报 `Use "pnpm install"` | 用了 npm / yarn，改用 pnpm |
| 登录报「缺少 JWT_SECRET」 | 未配置 `JWT_SECRET` |
| 登录成功但刷新又掉线 | HTTP 环境下 Cookie 带了 `Secure`：确认 Nginx 传了 `X-Forwarded-Proto`，或设 `AUTH_COOKIE_SECURE=false` |
| 登录提示用户不存在 | 新库还没有账号，按 §5 执行 `pnpm create-admin` |
| `/api/db-status` 显示 `connected:false` | 看 `error` 字段；检查 `DB_*`、网络、账号权限 |
| `/api/db-status` 里 `db_name` 是 `lkl-developer` | 没设置 `DB_NAME`，连错了库 |
| 报 `Table 'users' doesn't exist` 等 | 没执行 `000-base-schema.sql`，见 §5 |
| 报其他 `Table ... doesn't exist` 或建表失败 | 账号缺 `CREATE` / `ALTER` 权限，按 §5 方式二导入完整表结构 |
| 调拉卡拉接口报签名失败 / `No module named cryptography` / `缺少 gmssl 依赖` | 按 §6.1 准备虚拟环境并配置 `SIGN_PYTHON_BIN` |
| `pnpm build` 报 `Symlink .venv/bin/python is invalid` | 项目根目录下有 `.venv`，删除后按 §6.1 建到项目目录外 |
| `pnpm build` 报 `Cannot read properties of null (reading 'useContext')` | 构建时环境变量里有 `NODE_ENV=development`，去掉后重新构建 |
| 对话回复不是逐字出现而是一次性出来 | Nginx 没关 `proxy_buffering` |
| 上传后图片 / 报告 404 | `public/uploads/` 不可写，或 Nginx 未按 §6.5 配置 `/uploads/` |
| 接口返回 429 | 触发限流（全局 300 次 / 分钟 / IP）；检查 Nginx 是否正确传了 `X-Real-IP`，否则所有用户会被算作同一个 IP |
| MOSS / 易宝连接器不可用 | 运行机未安装 `uvx`，或无法访问 PyPI |

---

## 9. 从测试环境迁移到生产

把测试环境里调好的**平台配置**（Skill、模型、连接器目录、Agent、知识库等）搬到生产的空库，生产不用从头配置。

### 9.1 迁什么、不迁什么

| 类别 | 内容 | 处理 |
|------|------|------|
| 平台配置 | `system_config`（Skill 定义、模型服务商、向量化、分类）、`ai_channel_config`（Agent）、`ox_connector_catalog`、`ox_isv`、`lkl_business_scenario`、`lkl_api_product_items`、`platform_menu_visibility`、`ox_credential_field_schemas` | **迁** |
| 知识库 | `rag_documents`、`rag_chunks`、`lkl_api_config`（API 档案） | **迁** |
| 上传文件 | `public/uploads/` 下的 `skills/`、`connectors/`、`agents/`、`isv/`，以及 `uploads/skill-packages/` | **迁** |
| 账号 | `users` 及用户开通记录 `ox_skill_user_enables`、`ox_agent_user_enables` | 不迁，生产用 `pnpm create-admin` 重建 |
| 拉卡拉凭证 | `ox_connector_accounts`、`ox_credential_assets`、`ox_credential_profiles`、`ox_experience_configs`、`lkl_appid` | 不迁，生产重新填写生产凭证 |
| 开放接口应用和 Key | `ox_skill_apps`、`ox_agent_apps` 及对应的 `*_app_keys`、`*_entitlements` | 不迁，生产重新创建（避免测试 Key 在生产可用） |
| 测试过程数据 | 会话、运行记录、调用日志、操作日志，`public/uploads/recon/`、`public/uploads/reports/` | 不迁 |

不迁的表只迁**表结构**（空表），生产上线后自然产生数据。

### 9.2 在测试环境导出

在测试环境的**项目根目录**执行（需要 `mysql` 和 `mysqldump` 客户端）：

```bash
SRC_DB_HOST=<测试库地址> SRC_DB_PORT=3306 SRC_DB_USER=<账号> SRC_DB_NAME=<测试库名> \
  bash scripts/export-config.sh /tmp/onetap-export
# 按提示输入测试库密码
```

产物：

| 文件 | 内容 |
|------|------|
| `01-schema.sql` | OneTap 全部表的结构（不含数据，不含 `DROP TABLE`） |
| `02-config-data.sql` | 9.1 中「迁」的配置数据 |
| `03-uploads.tar.gz` | 需要迁的上传文件 |

> **导出文件按机密文件处理**：模型 API Key、Agent 平台 Token 等配置是**明文**存在库里的。通过内部安全渠道传输，导入完成后两边都删除。

### 9.3 在生产导入

前提：生产空库已建好（§5 第一步），**不要**执行 `000-base-schema.sql`。

```bash
cd /path/to/LKL-OneTap
mysql -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" -p "$DB_NAME" < /tmp/onetap-export/01-schema.sql
mysql -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" -p "$DB_NAME" < /tmp/onetap-export/02-config-data.sql
tar xzf /tmp/onetap-export/03-uploads.tar.gz -C /path/to/LKL-OneTap
pnpm create-admin --username admin --email admin@lakala.com
```

`01-schema.sql` 不带 `DROP TABLE`，误导入到已有数据的库会因「表已存在」直接中止，不会覆盖数据。

### 9.4 导入后必须替换的配置

用管理员登录生产，逐项检查并替换为生产值：

1. **模型 API Key**：运营台 → 模型配置，把测试 Key 换成生产 Key；向量化设置同样检查；
2. **Agent 配置**：检查各 Agent 的接入地址和 Token 是否为生产值；
3. **拉卡拉凭证**：用户在「工具 → 连接器 → lakala-open」重新填写**生产**商户凭证，网关环境选生产；
4. **开放接口**：如需对外开放，在「开放 → APP & Keys」重新创建应用和 Key。

### 9.5 迁移校验

- 按 §7.2 做冒烟检查，`db_name` 应为生产库名；
- 管理台 Skill 列表、连接器目录、Agent 列表、知识库文档数与测试环境一致；
- Skill / 连接器 Logo、Agent 头像能正常显示；
- 用生产凭证跑一个拉卡拉 Skill，确认请求打到生产网关。

> 生产使用独立的 `JWT_SECRET`，测试环境的登录状态在生产自动失效。迁移前确认两个环境部署的是**同一版本代码**。

---

## 10. 已知问题（交接时请知悉）

1. **ESLint 存量问题**：`pnpm lint` 当前约 90 个 error，不影响构建和运行，后续逐步清理。
2. **构建告警**：构建时 Turbopack 会对 `src/app/api/isvs/logo-file`、`connectors/logo-file` 中的动态文件路径给出「pattern 过宽」告警，不影响结果。
