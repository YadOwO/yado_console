# 下次发布要做的事

<!-- 上线时要额外做的事（加环境变量、改 nginx、执行 SQL）一条一行写在这里，发布后会挪进 deploy/releases/ -->
- nginx：换上仓库里的 `deploy/nginx/console.yado1225.top.conf`（CSP 的 `img-src` 加 `blob:`，新增 `media-src blob:`，公告预览要用），`nginx -t` 通过后重载
- 先发 yado_ai、yado_hub 的公告（两台都要），再发管理端
- 先发 yado_ai 的「帮忙改进 AI」（两台都要），再发管理端的「AI 错题」页
- 反馈图片：先发 yado_hub（两台都要，带迁移 0010），再发管理端；图片用 `blob:` 地址显示，靠上面那条 nginx 的 `img-src blob:`
