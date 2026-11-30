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
| 入口 | `/` 重定向到 `/ai/labao`（拉宝作业台），管理台在 `/ai/admin/*`，API 在 `/api/*` |
| 数据库 | MySQL，与「开发者平台」（`LKL-developer` 仓）**共用同一个库**，默认库名 `lkl-developer` |
| 本地磁盘 | 运行时会写上传文件（见 §6.4），必须持久化 |

运行时依赖关系：

```text
浏览器 ──HTTPS──> Nginx ──HTTP──> Node(next start :5002)
                                   ├── MySQL（共用 lkl-developer 库）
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
| Python | ≥ 3.8，并安装 `cryptography` 包 | 拉卡拉开放平台请求签名 | 运行机必需（否则 Skill 调拉卡拉接口会失败） |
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
- 应用账号需要 `SELECT / INSERT / UPDATE / DELETE`，以及 **`CREATE / ALTER / INDEX`**：应用启动后访问各模块时会自动 `CREATE TABLE IF NOT EXISTS` 并补列。如果 DBA 不允许应用自己建表，请先手工执行 `scripts/migrations/*.sql`（见 §5）。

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
| `NEXT_PUBLIC_BASE_PATH` | 应用挂载的子路径。**独立域名部署时不要设置**（挂在根路径 `/`）；如果要挂在同域名的子路径下，例如 `/onetap`，则构建前设置，必须以 `/` 开头。修改后必须重新构建 |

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
| `JWT_SECRET` | 登录令牌签名密钥，缺失时登录接口直接报错。**必须与开发者平台（`LKL-developer`）一致**，否则两边的登录状态不互通。使用 32 位以上随机串 |
| `DB_HOST` / `DB_PORT` / `DB_USER` / `DB_PASSWORD` / `DB_NAME` | MySQL 连接信息。`DB_NAME` 默认 `lkl-developer`。也兼容 `MYSQL_HOST` / `MYSQL_PORT` / `MYSQL_USER` / `MYSQL_PASSWORD` / `MYSQL_DATABASE` 写法 |
| `NODE_ENV` | 固定为 `production`（`next start` 默认就是） |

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

以下配置在**管理台页面**里维护，保存在数据库，迁移环境时随数据库一起迁移：

- 大模型服务商、模型、API Key（运营台 → 模型配置）；
- 向量化（Embedding）设置；
- MCP 连接器目录、Skill 包、Agent；
- 各用户自己的拉卡拉凭证（`lakala-open` 连接器）。

---

## 5. 数据库初始化

1. **用户表来自开发者平台**：`users`、`user_activity_logs` 等账号相关表由 `LKL-developer` 仓创建（`LKL-developer/public/mysql-migration.sql`）。本应用与开发者平台连同一个库，直接复用其中的账号。管理员账号也在开发者平台那边创建。
2. **本应用自己的表**（`ai_chat_*`、`ox_*`、`rag_*`、`system_config` 等）在首次访问相关功能时自动创建，不需要手工处理，前提是账号有建表权限。
3. 如果 DBA 要求预先建表，按文件名顺序执行：

   ```bash
   for f in scripts/migrations/*.sql; do
     mysql -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" -p "$DB_NAME" < "$f"
   done
   ```

   这些脚本都是 `CREATE TABLE IF NOT EXISTS` / 幂等补列，重复执行是安全的。

---

## 6. 运行

### 6.1 准备 Python 签名环境（运行机）

应用会**优先使用项目根目录下的 `.venv/bin/python3`**，找不到时才用系统 `python3`。推荐：

```bash
cd /path/to/LKL-OneTap
python3 -m venv .venv
.venv/bin/pip install cryptography
.venv/bin/python3 -c "import cryptography; print('ok')"
```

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
| `.venv/` | Python 签名环境（可重建） |

### 6.5 Nginx 反向代理

```nginx
server {
    listen 443 ssl http2;
    server_name onetap.example.com;

    client_max_body_size 20m;              # 应用内单文件上限：对话附件 10MB、Skill 包 2MB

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

如果设置了 `NEXT_PUBLIC_BASE_PATH`（例如 `/onetap`），上面的 `location` 都要加上该前缀。

---

## 7. 校验

### 7.1 代码校验（构建前 / 合并前）

| 命令 | 要求 | 说明 |
|------|------|------|
| `pnpm install --frozen-lockfile` | 成功 | 锁文件与 `package.json` 一致 |
| `pnpm ts-check` | **0 错误** | TypeScript 类型检查 |
| `pnpm build` | **退出码 0** | 生产构建，内部会再做一次类型检查 |
| `pnpm lint` | 参考 | ESLint。目前存量问题较多（见 §9），暂不作为阻断项，新代码不要再增加 |

### 7.2 部署后冒烟检查

把 `BASE` 换成实际地址（带上 `NEXT_PUBLIC_BASE_PATH`，如有）：

```bash
BASE=http://127.0.0.1:5002

# 1) 进程存活：根路径应 307 重定向到 /ai/labao
curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" $BASE/

# 2) 页面可用：应返回 200
curl -s -o /dev/null -w "%{http_code}\n" $BASE/ai/labao

# 3) 数据库连通：database.connected 应为 true
curl -s $BASE/api/db-status
```

`/api/db-status` 正常示例：

```json
{"database":{"type":"mysql","connected":true,...},"environment":{"node_env":"production","has_mysql":true,"db_host":"...","db_name":"lkl-developer"},...}
```

`connected:false` 时 `error` 字段会给出原因（账号密码错误、网络不通等）。该接口会返回数据库主机名，建议在 Nginx 上只对内网开放。

```bash
# 4) Python 签名环境
cd /path/to/LKL-OneTap && .venv/bin/python3 -c "import cryptography; print('ok')"
```

### 7.3 功能验收（浏览器）

1. 打开 `/ai/labao`，用开发者平台的账号登录；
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

- 数据库：日常备份 `lkl-developer` 库（与开发者平台共用，由 DBA 统一备份即可）；
- 文件：定期备份 `public/uploads/` 与 `uploads/skill-packages/`；
- 配置：`.env.production.local` 里有密钥，要单独妥善保管，不要提交到 git。

### 8.6 常见问题

| 现象 | 排查 |
|------|------|
| 启动时报 `pnpm requires at least Node.js v18.12` 或 Next 报 Node 版本不符 | Node 版本过低，升级到 20 LTS |
| `preinstall` 报 `Use "pnpm install"` | 用了 npm / yarn，改用 pnpm |
| 登录报「缺少 JWT_SECRET」 | 未配置 `JWT_SECRET` |
| 登录成功但刷新又掉线 | HTTP 环境下 Cookie 带了 `Secure`：确认 Nginx 传了 `X-Forwarded-Proto`，或设 `AUTH_COOKIE_SECURE=false` |
| 两个平台登录不互通 | 两边 `JWT_SECRET` 不一致 |
| `/api/db-status` 显示 `connected:false` | 看 `error` 字段；检查 `DB_*`、网络、账号权限 |
| 报 `Table ... doesn't exist` 或建表失败 | 账号缺 `CREATE` / `ALTER` 权限，手工执行 `scripts/migrations/*.sql` |
| 调拉卡拉接口报签名失败 / `No module named cryptography` | 按 §6.1 准备 `.venv` |
| 对话回复不是逐字出现而是一次性出来 | Nginx 没关 `proxy_buffering` |
| 上传后图片 / 报告 404 | `public/uploads/` 不可写，或 Nginx 未按 §6.5 配置 `/uploads/` |
| 接口返回 429 | 触发限流（全局 300 次 / 分钟 / IP）；检查 Nginx 是否正确传了 `X-Real-IP`，否则所有用户会被算作同一个 IP |
| MOSS / 易宝连接器不可用 | 运行机未安装 `uvx`，或无法访问 PyPI |

---

## 9. 已知问题（交接时请知悉）

1. **缺少 `scripts/sm4_util.py`**：`sign_request.py` 在调用「全报文 SM4 加密」类拉卡拉接口时会导入该文件，但本仓没有（开发者平台仓 `LKL-developer/scripts/sm4_util.py` 有）。在补齐之前，这类接口会失败；普通签名接口不受影响。
2. **ESLint 存量问题**：`pnpm lint` 当前约 90 个 error，不影响构建和运行，后续逐步清理。
3. **构建告警**：构建时 Turbopack 会对 `src/app/api/isvs/logo-file`、`connectors/logo-file` 中的动态文件路径给出「pattern 过宽」告警，不影响结果。
