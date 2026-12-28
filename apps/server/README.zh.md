# 自部署 Server

[English](README.md) · **中文**

此版本支持多账号、设备管理、WebRTC（LAN / P2P / TURN）和端到端加密 Relay。Server 需独立于 Host 插件部署。Web 不提供远程会话界面。

**公网多人部署** 使用 [SSH 命令行管理](#ssh-命令行管理)。下文的网页入口只适用于单服务和共享令牌双入口部署。

## 账号与管理后台

1. 在 `.env` 中设置部署者账号 `DSH_SERVER_ACCOUNT` 和 `DSH_SERVER_PASSWORD`。已有部署沿用原账号，升级前请先停服并备份数据卷和原配置。
2. 登录后，在“我的设备”点击“管理后台”（`/app/admin`）。用邮箱和至少 12 个字符的初始密码创建普通账号。邮箱按小写保存，不发送邮件，不开放自行注册。请通过安全渠道交付初始密码。
3. 普通用户在“我的设备”中修改密码，再让 Host 和客户端登录自己的账号。管理员可以搜索账号、停用或启用、重置密码、查看设备及在线状态，并永久撤销设备。管理员身份不授予跨账号连接权限。
4. 停用、重置或修改普通账号密码会清除该账号的 Web 会话和设备令牌，断开服务器控制连接。启用后需重新登录，扫码受限设备需重新配对。已有设备归属和撤销记录保留。部署者密码只能通过环境变量更换，重启后部署者设备需要重新授权，普通用户设备令牌保留，所有短期配对恢复记录会清空。

**升级与回滚**　旧版 v1 数据沿用原有 v2 迁移。首次创建普通账号时状态文件升级为 v3，旧版无法读取。此后不可更改 `DSH_SERVER_ACCOUNT`，配置不符时服务拒绝启动。回滚需要停服并恢复升级前的备份。状态文件包含加盐的 scrypt 密码校验值，请限制文件和备份的访问权限。

## 自部署页面

首页地址是 `/`，点击“开始使用”进入登录页；登录成功后进入 `/app/remote` 设备列表。Host 和客户端都填写同一个 Server 地址，并使用相同的账号密码登录。设备凭据由 Server 保存，Web 登录会话使用 HttpOnly Cookie。

设备列表可改动设备名称，也可撤销不再使用的设备（`DELETE /api/v1/account/devices/:id`，需 Web 登录会话）。撤销后该设备立即从列表消失、原有 access/refresh 凭据全部失效，设备记录保留为已撤销状态（同一 `deviceId` 不能再用原密钥或新密钥重新登记）；设备侧收到 `DEVICE_REVOKED` 后会清除本地凭据，重新登录即轮换新身份重新登记。

## 扫码配对与升级

[扫码配对](../../docs/device-pairing-v1.md)默认开启。需要关闭时在 `.env` 中设置 `DSH_SERVER_DEVICE_PAIRING_ENABLED=0` 并重新创建容器。关闭后会清除配对恢复记录，已授权设备仍需单独解绑。

每个账号可配对多台设备。扫码时，Host 和手机至少有一台已在有效账号下登记且未被撤销。两端都已登记时必须属于同一账号。如果两台都是新设备，请先在任一端登录该账号并登记设备，再扫码。每次确认只授权本次配对的两台设备。单独解绑后须重新扫码确认，普通登录不会恢复关系。

自部署 Server 不再创建独立的 `device_only` 账号。升级后保留这类旧设备的身份记录，但旧凭据不能继续使用，设备也不会自动转入部署者账号。

单进程 Server 将短期配对记录加密保存在状态文件中，密钥由配置密码独立派生。保持账号和密码不变时，重启后可在原有期限内继续配对或取回同一份凭据。

## 刷新响应丢失恢复

刷新成功但响应丢失时，重试旧 refresh token 会返回同一组后继凭据，Server 重启后也可恢复。恢复要求旧凭据仍在有效期内，后继再次轮换、撤销或过期时也会停止恢复，不延长任何 token 的生命周期。若恢复的 access token 已过期，可用恢复的 refresh token 再次轮换。更早的旧 token 会被拒绝，但不撤销当前有效凭据。

已有设备数据保持兼容。升级前已经消耗的 token 没有恢复元数据，无法恢复；已撤销或过期的凭据仍需重新登录。仅更新 Plugin 不会增加此 Server 行为。恢复元数据不保存明文 bearer token，详见 [刷新协议](../../docs/protocol.md#82-refresh)。

## 无头 Host 重新授权

Headless Host 的 refresh token 过期后，可用已有身份重新取得设备凭据而不登记新设备：

```http
POST /api/v1/devices/reauthorize
Authorization: Bearer <webAccountToken>
```

请求 body 与 `/api/v1/devices/register` 相同；Server 仅在该 `deviceId` 已存在、未撤销且 `role` /
`identityKey` 完全匹配时签发新 token pair，并保留原身份，使已配对客户端继续信任原公钥。
记录缺失返回 `404 DEVICE_NOT_FOUND`，已撤销返回 `403 DEVICE_REVOKED`，身份不匹配返回
`409 PEER_IDENTITY_MISMATCH`，均不会创建新设备。旧版 Server 返回 `404 METHOD_NOT_FOUND`，
插件会 fail-closed 报告不支持而不会回退普通注册。

本机可直接运行：

```bash
DSH_REMOTE_SERVER=https://remote.example.com \
  ds-harness-remote reauthorize --email owner@example.com
```

命令只为已有 Host 身份更新凭据，保留设备名称和版本信息。已启用自动重连、正在等待凭据的 Host 会在成功后恢复上线，其他情况请启动或重启 Harness 实例。详见
[Host 插件接入指南](../../docs/plugin-integration.md#55-已有设备的重新授权不新建登记)。

## 公网 IP 部署和多人共用

适用于一台有公网 IPv4 和现成 IP 证书的云服务器，每人从自己的手机连接自己家里的电脑。云端只部署 Remote 和网关中继。家里的电脑保持在线并允许出站 HTTPS 和 WebSocket，家用路由器无需开放端口。

### 云服务器

使用 Docker Compose 2.24.4 或更高版本。下列配置独立接管 HTTPS 端口，不需要再套外层反向代理。已有部署先备份 `.env` 和 `server-data`，在原项目下用原来的 Compose 文件组合执行 `down`，不要加 `-v`。新配置和下文的共享令牌方案二选一。

1. 将证书链 `fullchain.pem` 和匹配的私钥 `privkey.pem` 放在仓库外的专用目录。证书的 IP SAN 要包含服务器公网 IP。只挂载这两个文件所在的目录，跨目录的软链接在容器内可能无法解析。限制私钥和目录权限。
2. 在 `apps/server` 内运行 `umask 077 && cp -n .env.example .env`。设置原有的 `DSH_SERVER_ACCOUNT`、`DSH_SERVER_PASSWORD`，再添加以下配置。示例地址请换成真实公网 IP。

```dotenv
DSH_PUBLIC_IP=203.0.113.10
DSH_HTTPS_PORT=443
DSH_TLS_DIR=/etc/dsh/tls
DSH_GO_MAX_STREAMS_PER_ACCOUNT=32
```

3. 首次运行时生成独立主密钥，和数据卷一起安全备份。云防火墙为此服务只需放行所选的 TCP 端口。启动并从可访问该 IP 的网络运行自检。

```bash
grep -q '^DSH_GO_RELAY_MASTER_KEY=.' .env || printf '\nDSH_GO_RELAY_MASTER_KEY=%s\n' "$(openssl rand -hex 32)" >> .env
docker compose -f compose.yaml -f compose.friends.yaml up -d --build --wait
node --env-file=.env check-dual.mjs --friends
```

这套配置从 IP 和端口生成访问地址，覆盖单服务的监听端口和 `DSH_SERVER_PUBLIC_URL`。默认地址是 `https://203.0.113.10`，其他端口需加上端口号。自检需 Node.js 22.4+，校验证书、Remote 和中继控制通道。需要检查个人鉴权时可临时设置 `DSH_GO_PERSONAL_ID`（个人地址最后一段）和 `DSH_GO_PERSONAL_TOKEN`。无需把个人令牌保存在服务器配置中。

**证书续期**由原有证书工具负责。更新挂载目录内的两份文件后执行 `docker compose -f compose.yaml -f compose.friends.yaml restart edge`，再运行自检。重启入口会短暂中断连接。升级源码使用上面两个文件的启动命令，修改 Caddy 配置后另加 `--force-recreate`。中继使用与下文相同的固定上游版本和本地源码选项。

### 使用 GitHub Actions 镜像

在 [Self-hosted Docker images](https://github.com/xzl01/ds-harness-remote/actions/workflows/selfhost-images.yml) 下载成功构建的 `dsh-go-friends-…` 部署包并解压，也可直接使用本仓库的 `apps/server` 目录。按照上面步骤准备证书、账号和主密钥。在所选目录用下面命令替换源码构建命令。升级时沿用原目录或原 Compose 项目名，以便使用原数据卷。

```bash
# 私有 GHCR 镜像需要在提示时输入有 read:packages 权限的令牌
docker login ghcr.io -u YOUR_GITHUB_USER
docker compose -f compose.yaml -f compose.friends.yaml -f compose.images.yaml pull
docker compose -f compose.yaml -f compose.friends.yaml -f compose.images.yaml up -d --no-build --wait
node --env-file=.env check-dual.mjs --friends
```

部署包的 `.env.example` 已固定对应的 `DSH_IMAGE_TAG=sha-<完整提交号>`。更新时保留原有密码、IP、证书目录及中继主密钥，只从同一个新部署包复制 `DSH_IMAGE_TAG`、`DSH_SERVER_DIGEST`、`DSH_GATEWAY_DIGEST`、`DSH_EDGE_DIGEST` 四行到原有 `.env`，替换旧值。摘要以 `@sha256:` 开头。未指定标签时拒绝启动。以后操作服务时保留全部三个 `-f` 参数，包括证书更新后的 `restart edge`。构建支持 Linux AMD64 和 ARM64。工作流在 main 相关源码变动或手动触发时运行，校验两种架构的清单并在 AMD64 上运行 HTTPS 检查后才更新 `latest`。

### 安全升级

- 先备份数据卷和原配置。必须替换旧示例密码，新密码去掉首尾空白后至少 12 位。服务端会拒绝旧示例值。部署者若更换密码，需要重新授权自己的设备。
- CLI 调用本地服务，敏感操作沿用当前账号的密码校验。默认从服务容器内读取部署者凭据，使用 `--as` 时交互输入账号密码。默认日志级别下可用 `docker compose logs server | grep security_audit` 查看审计事件。日志用 SHA-256 标识操作者和目标，记录动作与时间，不记录密码和中继令牌。请将日志送往独立保存位置，云端管理员可改动本机记录。
- 入口镜像 `edge` 从官方 Caddy 源码和更新后的 Go 依赖构建，继续使用原有证书和 Caddyfile。发布工作流扫描 server、gateway-relay、Caddy 的 AMD64 和 ARM64 镜像。存在已提供修复版本的高危或严重问题时停止推广。Actions 的 `image-security-*` 包含 Trivy 报告和 CycloneDX 清单。
- **使用 Remote 插件时还须更新家庭主机上的插件**。仅更新云端容器无法改变现有主机的信任策略。保留原来已经固定的设备公钥，升级前请核对设备并撤销不认识的设备。新装插件不预填站点，已有安装请核对地址。远程终端默认关闭，确需终端时在主机手动开启，使用非管理员系统账号运行。CLI 需要显式设置 `DSH_REMOTE_SERVER`。
- 新手机优先使用插件内的 DSH Go 扫码，在主机核对手机指纹后输入手机显示的确认码。普通账号直连也可以在主机配置 `approvedClientKeys` 数组，或给主机进程设置 `DSH_REMOTE_APPROVED_CLIENT_KEYS`（逗号分隔的完整公钥）后重启。必须通过独立渠道核对手机端的客户端公钥。只凭中转提供的信息无法防范云端替换身份。预授权仅用于首次固定，移除预授权不会删除已固定的身份，丢失设备时还应撤销设备并清理本地信任。独立 DSH Go 桌面网关沿用原有桌面扫码流程，无需安装插件。

### SSH 命令行管理

`compose.friends.yaml` 的公网入口只转发原生客户端需要的 Remote 和中继请求。网页、静态资源、管理员 API、密码修改和个人中继管理都返回 404。登录仍提供客户端所需的 Bearer 令牌，入口不转发会话 Cookie。保持服务仅监听容器内的回环地址，不要另行代理或发布 8081。升级旧部署时需一并更新 `Caddyfile.friends`、`dshctl`、`admin-cli.mjs`、`check-dual.mjs` 并重启 edge。

通过 SSH 登录 Linux 服务器，在原部署目录使用 Bash、flock 和 Docker Compose。使用自定义项目名时，保持相同的 `COMPOSE_PROJECT_NAME`。命令默认使用部署者权限，只有可信运维人员应有 Docker 权限。

```bash
chmod 700 dshctl
./dshctl help
./dshctl list
./dshctl relay show
./dshctl add friend@example.com
./dshctl --as friend@example.com passwd --yes
./dshctl --as friend@example.com relay create
```

`add` 输出随机初始密码。让本人通过 SSH 修改初始密码后再创建中继。密码通过终端隐藏输入，勿放在命令参数里。`relay create` 已有配置时会显示原配置，`relay rotate --yes` 才会替换。输出包含敏感信息，切勿粘贴到群聊或日志。更换部署者密码仍需更新环境变量并重建服务。

`grant 邮箱` 和 `demote 邮箱` 管理应用内角色。`disable 邮箱 --yes`、`enable 邮箱`、`reset 邮箱 --yes` 和 `revoke 设备ID --yes` 分别用于停用、启用、重置普通账号密码和撤销设备。应用内管理员不能互相停用、重置密码或撤销对方设备。Docker 权限持有者可以直接运行部署者命令，应用内角色无法限制他们。

### 分配权限和连接主机

1. 每人使用独立账号。使用个人中继无需授予应用管理员角色。
2. **Remote 插件**　在家里的 DeepSeek Harness 启用 Remote 插件并选择 Host。手机端的 DSH Go 登录根地址，在家庭主机完成上述扫码确认或本地预授权，再选在线主机。每人只用自己的账号。
3. **DSH Go 桌面网关**　本人执行 `./dshctl --as 邮箱 relay create`，部署者省略 `--as 邮箱`。把完整的 `https://203.0.113.10/relay/<个人编号>` 和令牌填到电脑端“设备 → 自建中继”。用手机扫新配对码，按提示填同一令牌。旧的共享 `/relay` 地址和令牌在此模式下不可用。不要分发主密钥或共用配对码。
4. 关闭手机 Wi-Fi，用移动网络验证各自的主机。测试时两人各开一个会话，撤销其中一人的个人中继，确认另一人仍可继续。每个账号独立管理主机注册、连接票据和并发流数。默认 32 条并发流，取值 1–1024，仅作用于桌面网关，不限制带宽。

**撤权边界**　收回管理权限只注销该账号的登录会话。停用账号、重置或修改密码会同时撤销个人中继。重新启用账号后需要创建新配置。更换或撤销中继会断开该账号的中继连接，其他账号不受影响。控制通道中断时网关关闭全部中继，心跳超时为 12 秒。取消中继不会删除电脑上的配对，也无法切断独立的局域网或 P2P 直连。丢失手机时还要从家里的电脑端移除设备，并撤销相应的 Remote 设备。

**云服务器信任边界**　应用角色不能限制拥有 root 或 Docker 管理权限的人。共同运维者可以读取部署密钥、替换服务或修改账号数据。每个人应使用独立密码，在自己的电脑上核对配对设备，保护主机本地密钥。若要防范云服务器管理员修改服务，请使用独立运维的实例。

## DSH Go 双入口部署

同一域名可同时连接两种桌面端。只用 Remote 插件时，按下文普通 Docker 部署即可。

| 电脑端 | 手机端 DSH Go | 地址与凭据 |
| --- | --- | --- |
| DeepSeek Harness 安装并启用 Remote 插件，选择 Host | 选择自建服务端，使用邮箱登录，选择在线 Host | 两端填写 `https://remote.example.com`，使用同一个后台账号 |
| DSH Go 桌面端，在“设备”中配置并开启“自建中继” | 扫描电脑新生成的配对码，提示时输入中继令牌 | 桌面端填写 `https://remote.example.com/relay` 和独立的 `DSH_GO_RELAY_TOKEN` |

双入口沿用原有的 `server-data` 卷和宿主机端口。先备份已有配置和数据。由单入口切换时，先在原目录执行 `docker compose down`，保留数据卷。

```bash
cd apps/server
umask 077
cp -n .env.example .env
# 设置管理员邮箱、强密码和 DSH_SERVER_PUBLIC_URL，例如 https://remote.example.com
# 仅在没有中继令牌时生成一次
grep -q '^DSH_GO_RELAY_TOKEN=.' .env || printf '\nDSH_GO_RELAY_TOKEN=%s\n' "$(openssl rand -hex 32)" >> .env
docker compose -f compose.yaml -f compose.dual.yaml up -d --build --wait
# Node.js 22.4+，在公网反代配置好之后运行
node --env-file=.env check-dual.mjs
```

- 外层 HTTPS 反代将整个域名转到默认的 `127.0.0.1:8080`，保留 Host、Origin、路径、查询参数和 WebSocket 升级，勿去掉 `/relay`。公网使用可信证书，手机上填写可达域名。双入口内的 Caddy 只提供 HTTP，Remote 仅在容器内回环地址监听。
- 双入口会覆盖 `DSH_SERVER_TRUSTED_PROXY_IPS`。如需按真实来源 IP 限流，将 `DSH_GO_TRUSTED_PROXIES` 设为 Caddy 实际看到的外层代理 IP（多个用空格分隔），并让外层代理用真实客户端 IP 覆盖 `X-Forwarded-For`。只信任受控代理，避免客户端直连。默认仅信任回环地址，经过外层代理的用户可能共享限流额度。
- 自检读取 `DSH_SERVER_PUBLIC_URL`，仅对 HTTPS 或本机回环 HTTP 发送令牌。它检查两套健康接口、Remote 能力发现、WebSocket 和中继鉴权。真机验收时关闭手机 Wi-Fi，再分别打开远程会话，避免局域网直连掩盖中继问题。
- 网关配对由电脑管理。后台停用账号或撤销 Remote 设备不会取消网关配对。请在桌面端移除对应设备。中继令牌由使用该中继的设备共享，独立于登录密码和配对码。妥善保管 `.env`，禁止把令牌放进 URL。轮换后重新创建中继并更新各端。
- 中继复用 STUN 列表。可另设 `DSH_GO_TURN_URLS` 和 `DSH_GO_TURN_SECRET`（coturn REST），不支持静态 TURN 用户名和密码。两项留空仍可使用 WebSocket 中继。
- 双入口的更新、重建和停止都使用两个 `-f` 参数，更新时运行上面的完整启动命令。切回单入口前先执行 `docker compose -f compose.yaml -f compose.dual.yaml down`，不要加 `-v`。下文仅针对单入口的命令请勿混用。

Compose 从固定版本的 [DSH Go Gateway Relay](https://github.com/ccch1mneyyy/dsh-go/tree/8d197d8a9f0f77bdcaf953cc5c05e514425a1032/services/gateway-relay) 独立构建中继（AGPL-3.0），默认构建时从 GitHub 拉取源码。如果 Docker 无法访问 GitHub，可将同一版本的源码放在本机，在 `.env` 里设置 `DSH_GO_RELAY_CONTEXT=/path/to/dsh-go/services/gateway-relay`。双入口不需要会员、知乎或 OAuth。

## Docker 部署

多账号功能需使用本分支源码构建。上游预构建镜像不包含本分支的管理后台。

```bash
cd apps/server
# 仅首次部署时复制，升级时保留原 .env
cp -n .env.example .env
# 编辑 .env，设置管理员账号、强密码和访问地址
docker compose up -d --build server
```

打开 <http://localhost:8080>。账号和设备保存在 `server-data` 卷。更新源码后再次运行上述构建命令。停止服务使用 `docker compose down`，保留数据卷。

若镜像启动时无法解析 `@ds-harness-remote/protocol`（旧镜像为 `@dsh-remote/protocol`），更新源码后执行 `docker compose build --no-cache server && docker compose up -d server`。镜像显式包含 protocol 编译产物，并在构建阶段校验 Server 的模块加载；重建会保留数据卷。

生产环境应使用 HTTPS 反向代理，不要直接把 Node 监听端口暴露到公网。

### 页面白屏或静态资源返回 403

`DSH_SERVER_PUBLIC_URL` 必须与浏览器实际访问的 origin 一致，包括 `http` / `https`、域名和非默认端口；不要填写容器内部地址或页面路径。例如通过 `https://remote.example.com` 访问时，在 `.env` 设置：

```dotenv
DSH_SERVER_PUBLIC_URL=https://remote.example.com
```

修改后执行 `docker compose up -d --force-recreate server`；仅 `docker compose restart` 不会更新环境变量。保留现有数据卷，不要执行 `down -v`。

如果 JS/CSS 返回 403，且响应 JSON 中为 `AUTH_INVALID`，优先核对上述配置与请求的 `Origin`。Server 在静态资源处理前执行 origin 校验；因此首页可能打开，JS/CSS 却被拒绝，浏览器随后报告 MIME 为 `application/json` 并白屏。不要通过修改 MIME 或删除 origin 校验来绕过。若响应来自反向代理，则检查代理访问规则；代理应保留浏览器原始 `Origin`。

源码 Docker 构建报 protocol 入口无法解析时，也检查文件权限（`ls -ld packages/protocol packages/protocol/package.json`）。镜像会规范化发布文件的读取/目录遍历权限，并在最终 `node` 用户下校验模块加载。

## 本地启动

需要 Node.js 22、pnpm 9.15.4。在仓库根目录执行：

```bash
pnpm install
pnpm --filter @ds-harness-remote/protocol build
pnpm --filter @ds-harness-remote/server build
cp apps/server/.env.example apps/server/.env
```

编辑 `apps/server/.env`，设置账号和至少 12 字符的密码，然后启动：

```bash
cd apps/server
node --env-file=.env dist/main.js
```

打开 <http://localhost:8080>。Host 和客户端填写同一 Server 地址，使用同一账号密码登录。建议账号使用邮箱格式，以兼容现有客户端。

| 环境变量 | 用途 / 默认值 |
| --- | --- |
| `DSH_SERVER_ACCOUNT` | 必填，登录账号 |
| `DSH_SERVER_PASSWORD` | 必填，至少 12 字符 |
| `DSH_SERVER_PUBLIC_URL` | 浏览器访问地址，默认 `http://localhost:8080` |
| `DSH_SERVER_HOST` | 监听/端口映射地址，默认 `127.0.0.1`；局域网设为 `0.0.0.0` |
| `DSH_SERVER_PORT` | 默认 `8080` |
| `DSH_SERVER_DATA_FILE` | 默认 `data/state.json`，相对启动目录 |
| `DSH_SERVER_TRUSTED_PROXY_IPS` | 受信任反向代理 peer IP 列表，逗号分隔；留空（默认）时忽略转发 IP |
| `DSH_SERVER_P2P_ENABLED` | 独立信令服务，默认 `0`。仅设为 `1` 时开放 `/ws/v1/p2p` |
| `DSH_SERVER_WEBRTC_ENABLED` | 主连接 `/ws/v1/connect` 的 WebRTC，默认 `1`。设为 `0` 时关闭服务端 WebRTC 协调并声明仅 Relay（完整禁止带内 `remote.transport.upgrade.v1` 升级还需配套新版 Host 插件或客户端），不改变独立 `/ws/v1/p2p` 接口 |
| `DSH_SERVER_STUN_URLS` | 下发给 Host/Client 的 STUN URL，逗号分隔；留空（默认）时只使用 host candidate |
| `DSH_SERVER_WEBRTC_FALLBACK_TIMEOUT_MS` | 在 `hello.ack` 下发的 WebRTC 回退超时提示，单位毫秒（整数 1–2147483647）。留空时，仅支持直连 WebRTC 的握手下发 3000，其余下发 12000。实际等待时间由客户端按自身规则决定。 |
| `DSH_SERVER_TURN_URLS` | TURN URL，逗号分隔；必须同时配置 `DSH_SERVER_TURN_SECRET` 或 `DSH_SERVER_TURN_USERNAME` + `DSH_SERVER_TURN_PASSWORD` |
| `DSH_SERVER_TURN_SECRET` | coturn REST API 共享密钥；不会下发给客户端 |
| `DSH_SERVER_TURN_USERNAME` | 无法使用共享密钥的部署的静态 TURN 用户名；与 `DSH_SERVER_TURN_SECRET` 互斥 |
| `DSH_SERVER_TURN_PASSWORD` | 静态 TURN 密码；必须与 `DSH_SERVER_TURN_USERNAME` 同时配置 |
| `DSH_SERVER_TURN_TTL_SECONDS` | TURN credential 有效期秒数，60–3600，默认 `300`（仅对短期凭据生效） |
| `DSH_SERVER_MAX_UPLOAD_BYTES` | 可选的 TURN/Relay 文件传输上限（字节，1–1073741824）。留空保持插件默认额度（20 MiB，会员 100 MiB）；LAN/P2P 仍由插件限制为 1 GiB。 |
| `DSH_SERVER_ATTENTION_WEBHOOK_URL` | 可选，零明文盲唤醒 Webhook 地址；留空（默认）关闭。仅允许 `https:` 或本机回环 `http://127.0.0.1` / `http://localhost` / `http://[::1]`，禁止内嵌用户名/密码且不跟随 HTTP 重定向 |
| `DSH_SERVER_DEVICE_PAIRING_ENABLED` | 设备扫码配对（`dsh-pairing-v1` / `fragment-ticket-v1`），默认 `1`。设为 `0` 时关闭 `/api/v1/device-pairing/*` 并不在 `/api/v1/auth/oauth/providers` 中声明配对能力 |
| `DSH_SERVER_REFRESH_SLIDING_ENABLED` | 默认 `0`，设备凭据自首次授权起固定有效 30 天。设为 `1` 后，每次成功轮换 refresh token 都从当时起续期 30 天。过期后不能续期。被盗凭据若持续使用，可能一直有效到设备撤销或达到总期限。 |
| `DSH_SERVER_REFRESH_MAX_LIFETIME_DAYS` | 仅开启滑动续期时可选。填入 30 至 36500 的整数（如 `365`），从本次设备授权起限制续期总天数。留空表示不限。配置变更在轮换时生效，已签发凭据的期限不会被改写。 |

公网使用 HTTPS 反向代理，并将 `DSH_SERVER_PUBLIC_URL` 设为实际域名；代理需支持 `/ws/v1/connect` 的 WebSocket Upgrade，空闲超时大于 75 秒。

## 可选的独立 P2P 信令

默认关闭。只在需要为两个外部客户端提供打洞服务时，在 `.env` 中设置 `DSH_SERVER_P2P_ENABLED=1`，并让反向代理转发 `/ws/v1/p2p` 的 WebSocket Upgrade。此开关不影响原有 `/ws/v1/connect` 和 DSH 的 WebRTC、TURN、Relay。独立接口只使用 `DSH_SERVER_STUN_URLS`，留空时仅使用本机候选。浏览器的 Origin 必须匹配 `DSH_SERVER_PUBLIC_URL`。

此接口无需 DSH 登录。双方在 5 秒内发送 `{"type":"join","roomId":"…","deviceId":"…"}`。房间标识是双方约定的 32 字节随机值的无填充 base64url 编码，也可由共享密钥在本地派生。可选的 `deviceId` 为安装时随机生成的 UUID，省略时每次分配新标识。第一端收到 `waiting`，匹配后双方收到 `matched`、角色、会话 ID 和 STUN 配置。双方交换 `offer`、`answer` 和 `ice`，各发 `ready` 后关闭信令。房间最多保留 60 秒。房间匹配不验证身份，客户端应在传输业务数据前自行完成双向认证，切勿发送共享密钥。

沿用现有数据卷。每次加入向 `<DSH_SERVER_DATA_FILE>.p2p-devices.jsonl` 追加一条设备摘要和时间记录，每次信令结束向 `<DSH_SERVER_DATA_FILE>.p2p-connections.jsonl` 追加一条连接摘要。两份文件按会话 ID 关联，长期保留，不写入原始设备 ID、房间标识、IP、SDP 或 ICE。请按磁盘容量安排轮转。异常停机可能缺少结束记录。

## WebRTC 与 TURN

### 可选的自建 STUN

同一局域网内的设备可直接使用本地地址。跨网时，STUN 帮助双方发现公网映射地址，能否直连还取决于两端网络。以下示例保留原来的 TCP 9443，同时使用 UDP 9443。无需启用独立的 `/ws/v1/p2p` 或 TURN。

在部署目录中单独启动 STUN。默认仅绑定本机，以下配置会公开 UDP 服务。请在云防火墙放行 UDP 9443，按需限制来源和速率。该服务只响应 STUN 请求，不转发会话流量。

```bash
printf 'DSH_STUN_BIND=0.0.0.0\nDSH_STUN_PORT=9443\n' > .env.stun
docker compose --env-file .env.stun -p dsh-stun -f compose.stun.yaml up -d
```

在客户端网络运行自检，将示例 IP 换成服务器公网 IPv4。若超时，检查 UDP 入站、VPN 路由和容器状态。HTTPS 可用并不能证明 UDP 可达。

```bash
DSH_PUBLIC_IP=203.0.113.10 DSH_STUN_PORT=9443 node check-stun.mjs
```

成功后，在主服务的 `.env` 更新以下各项并重新执行原部署方式的 `docker compose … up -d --wait`，使 Remote 和 DSH Go 中继加载新配置。仅执行 `restart` 不会更新容器环境。

```dotenv
DSH_SERVER_WEBRTC_ENABLED=1
DSH_SERVER_STUN_URLS=stun:203.0.113.10:9443
DSH_SERVER_WEBRTC_FALLBACK_TIMEOUT_MS=5000
```

若 Remote 直连经常在默认的 3 秒超时，可试用上面的 5 秒设置。直连不可用时，等待中继的时间也会延长。切回家庭 Wi-Fi 后，已有的中继连接可能继续使用。等网络稳定，在空闲时断开主机再重连，查看是否显示 LAN。若刚发生直连失败，DSH Go 可能在约 45 秒内跳过重试。要停用 STUN，先移除对应 URL 并重新应用主服务配置，再用同一条 STUN 命令将 `up -d` 换成 `down`。

### 连接路径与 TURN 配置

Server 协调与托管 Server 相同的四条路径：`LAN -> P2P -> TURN -> Relay`。

- 在已授权连接的两台设备之间转发 WebRTC `signal.offer` / `signal.answer` / `signal.ice`，并转发发起方的 `transport.selected`（包含对旧 Host 的 `lan -> p2p` 兼容降级）。
- 仅向正在建立的连接的两台设备签发短期 STUN/TURN 配置：`GET /api/v1/turn/credentials`。TURN credential 采用 coturn REST API：`username=<过期秒级时间戳>:<deviceId>`，`credential=base64(HMAC-SHA1(secret, username))`。
- `DSH_SERVER_MAX_UPLOAD_BYTES` 可覆盖 TURN/Relay 文件传输上限。Server 在 `connect.incoming` 中下发给 Host，Host 将生效值以能力声明给 Client，两端共同校验。留空保持原有 20 MiB / 会员 100 MiB 分档；LAN/P2P 不经过 Server，仍由插件限制为 1 GiB。
- Server 不读取也不解密业务流量：WebRTC 直接承载 Noise 密文，TURN 只转发 WebRTC 数据包，Relay 通过 WebSocket 转发密文。
- WebRTC/TURN 不可用时客户端会自动回退到加密 Relay。STUN 和 TURN 留空时，局域网设备仍可通过 host candidate 直连。在 `/ws/v1/connect` 关闭服务端 WebRTC 协调并下发 `webrtcEnabled: false`，请设置 `DSH_SERVER_WEBRTC_ENABLED=0`。由于 Server 盲转发 Noise 密文，完整禁止带内 WebRTC 升级（`remote.transport.upgrade.v1`）还需 Host 插件或客户端任一端升级到支持该门禁的版本（否则自动模式的移动端对旧版 Host 仍可能发起带内直连升级）。

需要单独部署 coturn，配置 `use-auth-secret` 且 `static-auth-secret` 与 `DSH_SERVER_TURN_SECRET` 一致，开放 TURN 端口（通常为 3478/UDP、TCP 以及 relay 端口段），并让 STUN/TURN URL 指向 Host 与 Client 都能访问的地址。HTTPS 反向代理只需承载控制 WebSocket 与 REST API，WebRTC/TURN 流量不经过它。

无法使用共享密钥的 TURN 部署可改设 `DSH_SERVER_TURN_USERNAME` + `DSH_SERVER_TURN_PASSWORD`（与 `DSH_SERVER_TURN_SECRET` 互斥，二者不可同时配置）；Server 会把静态凭据下发给连接参与方。优先使用 REST API 短期凭据——静态凭据在轮换前被所有连接共用。

### 反向代理下的限流

默认按 socket peer IP 限流并忽略 `X-Forwarded-For`。使用反向代理时所有连接都来自代理，全部客户端会共用 240/min 的 API 限额和 20/min 的登录限额。将 `DSH_SERVER_TRUSTED_PROXY_IPS` 设为受信任代理 peer IP 的逗号分隔列表，即可按真实客户端 IP 分别限流：

```dotenv
DSH_SERVER_TRUSTED_PROXY_IPS=172.18.0.2,2001:db8::2
```

只接受纯 IPv4 / IPv6 字面量；端口（`10.0.0.1:8080`）、CIDR 网段（`10.0.0.0/8`）和域名会在启动时报错，也不会默认信任任何私网网段。IPv4-mapped IPv6（`::ffff:127.0.0.1`）会规范化为 `127.0.0.1`，两种写法匹配同一条配置。

来自受信任 peer 的请求必须带且仅带一个 `X-Forwarded-For` 头，且值为单个 IP 字面量。缺失、重复、逗号分隔多 IP、`IP:port` 或域名都会返回 HTTP 400 `INVALID_MESSAGE`。其他 peer 的请求一律按 socket IP 处理，客户端无法自行伪造该头来冒充别的地址。

受信任代理必须**覆盖** `X-Forwarded-For` 为真实客户端 IP（不要追加或透传客户端自带的值），并且 Server 端口不能直接暴露到公网，否则信任边界会被绕过。在 Docker 中应填写代理**在 Server 容器内看到的地址**（可用 `docker network inspect <网络名>` 查看），不是 `127.0.0.1`：容器内该地址是 Server 自身。WebSocket 连接和共享同一公网 NAT IP 的客户端仍按同一 IP 共享限额。

修改后执行 `docker compose up -d --force-recreate server`；`docker compose restart` 不会重新加载环境变量。

## 功能

- 支持设备注册、凭据刷新、设备发现、Control、WebRTC LAN/P2P/TURN 协调与端到端加密 Relay。
- 单进程运行；持久化保存 `data` 目录。重启后设备凭据保留，Web 需重新登录；修改密码后设备需重新授权。

验证：`pnpm --filter @ds-harness-remote/server test`。真实跨机与长期连接仍待回归。UI 复用来源见 [web/UPSTREAM.md](web/UPSTREAM.md)。

## 发布 Tag 检查

发布 Tag 必须与根 `package.json` 和 `packages/plugin/package.json` 的版本一致，例如 `v0.4.15`。Tag 工作流会执行 workspace check、测试、构建、插件 npm 打包、Browser 扩展打包和 SHA256 校验；Server Docker 镜像也从同一个 Tag 构建。

本地可先运行：

```bash
pnpm --filter './packages/**' -r build
pnpm -r check
pnpm -r test
NODE_ENV=production pnpm --workspace-concurrency=1 -r build
node scripts/verify-dsh-plugin.mjs
pnpm --dir packages/plugin pack --pack-destination /tmp/dsh-release-assets
```
