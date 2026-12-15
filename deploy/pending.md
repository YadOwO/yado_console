# 下次发布要做的事

<!-- 上线时要额外做的事（加环境变量、改 nginx、执行 SQL）一条一行写在这里，发布后会挪进 deploy/releases/ -->

- 订阅图标页：要等 yado_ai 带 `/v1/admin/yadoa/subscription-icons` 的版本在两台上线（含 `ADMIN_USER_IDS`）之后再发布。
- nginx：用新的 `deploy/nginx/console.yado1225.top.conf`（CSP 加了两台 yado_ai 的 connect-src，img-src 加了 `*.mzstatic.com` 和两台 yado_ai），`nginx -t` 后 reload。
- 发布后管理员要退出再登录一次（美国、广州各一次）：yado_ai 的 API 资源要在登录时申请。
- 订阅图标页的「改图标」：要等 yado_ai 带 `/aliases/*`、`/tasks/*` 的版本（迁移 0016）在两台上线之后再发布；「让 agent 去找」还要 yado_ai 配好 `ICON_AGENT_TOKENS`、Air 上装好 agent。
- AI 模型页（按档改 JSON）：要等 yado_ai 带 `/v1/admin/ai/tiers` 的版本在两台上线之后再发布（旧的 `/v1/admin/ai/model` 已去掉，这一页不再用它）；yado_ai 的 CORS `allowMethods` 要放行 `POST`、`PUT`，否则浏览器测试、发布会被拦；测试要带图片，两台 yado_ai 前面 nginx 的 `client_max_body_size` 要不小于 6 MB。
