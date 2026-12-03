# 下次发布要做的事

<!-- 上线时要额外做的事（加环境变量、改 nginx、执行 SQL）一条一行写在这里，发布后会挪进 deploy/releases/ -->

- 美国服务器：用本仓库的 `deploy/nginx/console.yado1225.top.conf` 覆盖 `/opt/yado/nginx/conf.d/console.yado1225.top.conf`（CSP 的 connect-src 加了 `https://cn-hub-api.yado1225.top`、`https://cn-accounts.yado1225.top`），再 `docker exec yado-nginx-1 nginx -t && docker exec yado-nginx-1 nginx -s reload`。不改的话切到广州时浏览器会拦下请求。广州那边的 Logto 应用、回调地址、hub 跨域和管理员名单都已经是现成的，不用动。
