# 下次发布要做的事

<!-- 上线时要额外做的事（加环境变量、改 nginx、执行 SQL）一条一行写在这里，发布后会挪进 deploy/releases/ -->

- 订阅图标页：要等 yado_ai 带 `/v1/admin/yadoa/subscription-icons` 的版本在两台上线（含 `ADMIN_USER_IDS`）之后再发布。
- nginx：用新的 `deploy/nginx/console.yado1225.top.conf`（CSP 加了两台 yado_ai 的 connect-src，img-src 加了 `*.mzstatic.com` 和两台 yado_ai），`nginx -t` 后 reload。
- 发布后管理员要退出再登录一次（美国、广州各一次）：yado_ai 的 API 资源要在登录时申请。
- 订阅图标页的「改图标」：要等 yado_ai 带 `/aliases/*`、`/tasks/*` 的版本（迁移 0016）在两台上线之后再发布；「让 agent 去找」还要 yado_ai 配好 `ICON_AGENT_TOKENS`、Air 上装好 agent。
- AI 模型页：要等 yado_ai 带 `/v1/admin/ai/model` 的版本在两台上线之后再发布（美国那台也要有，页面要查它显示在用哪个）；yado_ai 的 CORS `allowMethods` 要放行 `PUT`，否则浏览器切换会被拦。
