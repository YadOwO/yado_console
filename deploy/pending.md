# 下次发布要做的事

<!-- 上线时要额外做的事（加环境变量、改 nginx、执行 SQL）一条一行写在这里，发布后会挪进 deploy/releases/ -->

- nginx：换上仓库里的 `deploy/nginx/console.yado1225.top.conf`（CSP 的 `media-src` 加公告视频的两个域名，旧公告的视频才放得出来），`nginx -t` 通过后重载
