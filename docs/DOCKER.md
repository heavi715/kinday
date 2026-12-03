# Docker 部署

## 兼容性结论

宿主机无需安装 Node，镜像使用 `node:24-bookworm-slim`。本项目依赖 Node 24；不能通过改成 Node 16 镜像来适配旧服务器。

提供的 Compose 文件采用 `version: '2.1'`，不使用 profiles、init、BuildKit 或多阶段构建等较新特性。Dockerfile 采用单阶段构建，便于旧版解析，但镜像体积比多阶段方案大。这只是语法兼容处理，不代表 Docker 1.13.1 已经过实测或能够运行该镜像。

在服务器先检查：

```sh
uname -r
uname -m
cat /etc/os-release
docker version
docker-compose --version
```

Node 24 官方对 GNU/Linux x64 要求内核至少 4.18、glibc 至少 2.28。Debian 镜像提供用户态 glibc，容器共享宿主机内核，不能修复过旧内核。若服务器为 CentOS 7 常见的 3.10 内核，不作为本项目支持的部署环境；需要升级/迁移系统与 Docker，而不只是升级 Compose。

即使内核满足要求，Docker 1.13.1 仍可能遇到镜像格式或旧运行时/seccomp 的兼容问题。建议先升级到所选受支持系统上的受维护 Docker 版本。不要默认使用 privileged 或关闭 seccomp 作为部署方案。

在符合要求的服务器上先验证基础镜像：

```sh
docker run --rm node:24-bookworm-slim node -e "console.log(process.version, process.arch); const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync(':memory:'); console.log(db.prepare('SELECT 1 AS ok').get()); db.close()"
```

该命令通过只能证明 Node/SQLite 的基本启动，不代表完整项目或老 Docker 已得到支持。当前本地环境无法访问 Docker daemon，本文件没有容器实测通过的声明。

参考：[Node 24 支持平台](https://github.com/nodejs/node/blob/v24.x/BUILDING.md#platform-list)、[Docker 17.05 新增多阶段构建及 start-period](https://docs.docker.com/engine/release-notes/17.05/)。

## 配置并启动

进入项目根目录，首次部署时创建 `.env`；已有配置时不要覆盖：

```sh
cp -n .env.example .env
chmod 600 .env
vi .env
```

小程序后端至少填写真实值：

```dotenv
KINDAY_PUBLIC_ORIGIN=https://你的后端域名
KINDAY_MINIPROGRAM_APP_ID=你的小程序AppID
KINDAY_MINIPROGRAM_APP_SECRET=你的小程序AppSecret
```

公网请求仅在已配置的微信登录域名上接受；单独填写 PUBLIC_ORIGIN 而不配置对应应用凭证不足以开放 API。公众号 H5 登录使用另外一组 `KINDAY_WECHAT_APP_ID`、`KINDAY_WECHAT_APP_SECRET`，与小程序独立配置。

```sh
docker-compose config --quiet
docker-compose up -d --build
docker-compose ps
docker-compose logs --tail=100 web
curl -f http://127.0.0.1:3000/api/v1/square
```

`docker-compose config` 不带 `--quiet` 可能打印解析后的环境变量，不要把包含密钥的输出发到聊天或日志平台。现代 Compose 可以把上述命令的 `docker-compose` 替换成 `docker compose`。

应用在容器内监听 `0.0.0.0:3000`；宿主机仅绑定 `127.0.0.1:3000`。这是给宿主机 HTTPS 反向代理使用的地址，不是可以直接给手机访问的地址。公网使用前仍需完成审核、限流和正式运营鉴权等上线遗留工作；容器化不代表产品已达到上线标准。

## HTTPS 反向代理

在宿主机现有的 HTTPS Nginx `server` 中加入/调整下列 location，证书与域名由服务器配置负责：

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_cache off;
}

# 当前运营接口仅用于本地，不通过公网代理提供。
location ^~ /api/v1/admin/ {
    return 403;
}
```

保留真实 Host，不要统一替换为 localhost；否则会绕过应用的公网/本地边界。小程序的 `miniprogram/config.js` 使用同一 HTTPS 域名，并在平台后台配置 request 合法域名。若 Nginx 也在容器内，该配置需改为同一 Docker 网络中的 `web:3000`，不能使用该容器自己的 127.0.0.1。

## 可选 AI Worker

默认只启动 Web，使用编辑签文。需要 AI 时，在 `.env` 中配置：

```dotenv
KINDAY_AI_URL=https://你的模型服务/v1/chat/completions
KINDAY_AI_KEY=你的服务端密钥
KINDAY_AI_MODEL=你的模型名
```

然后使用两个文件启动：

```sh
docker-compose -f docker-compose.yml -f docker-compose.ai.yml config --quiet
docker-compose -f docker-compose.yml -f docker-compose.ai.yml up -d --build
docker-compose -f docker-compose.yml -f docker-compose.ai.yml logs --tail=100 worker
```

Web 和 Worker 使用同一镜像及同一数据库卷。请先填写完整 AI 配置，避免 Worker 因未配置而反复重启。只配置 Web 的 AI 变量而不启动 Worker 时，用户等待到期限后得到编辑兜底。

## 数据、更新与备份

- SQLite 数据和 WAL 文件保存到命名卷 `kinday-data`（实际名称由 Compose 项目名前缀决定）；重建容器仍保留数据。现有项目 `.data` 不会自动导入。
- 镜像使用非 root 的 node 用户，命名卷首次创建从镜像目录初始化权限。不要未经权限核验直接改为宿主机目录挂载；CentOS 的 SELinux 标签也需按实际策略处理。
- 保持同一 Compose 项目名/部署目录管理数据卷；不要执行 `docker-compose down -v`，它会删除数据库卷。
- 修改 `.env` 后执行 `docker-compose up -d` 使配置生效；修改源码后执行 `docker-compose up -d --build`。使用 Worker 时始终携带两个 `-f` 参数。
- 一次只运行一套 Web/Worker，暂不横向扩容 SQLite 部署。
- `node:24-bookworm-slim` 会随官方更新变化；正式发布应记录镜像 ID，并在验证后固定基础镜像 digest 和应用版本标签。

备份示例会短暂停机：先用实际数据卷名替换 `<数据卷名>`，再执行。只复制运行中的 `.sqlite` 文件可能遗漏 WAL 数据，因此先停止所有写入进程，再归档完整目录。

```sh
docker-compose -f docker-compose.yml -f docker-compose.ai.yml stop
docker volume ls
mkdir -p backups
chmod 700 backups
docker run --rm -v <数据卷名>:/source:ro -v "$PWD/backups:/backup" node:24-bookworm-slim sh -c 'umask 077; tar -czf /backup/kinday-data.tgz -C /source .'
docker-compose -f docker-compose.yml -f docker-compose.ai.yml up -d
```

只部署 Web 时使用单个 Compose 文件执行 stop/up。备份含私密日记，需受控保存；该示例固定文件名，下一次归档前应另存上一份。正式运行前需在隔离数据卷验证恢复，不把“已备份”等同于“已验证可恢复”。
