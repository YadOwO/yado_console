# 下次发布要做的事

<!-- 上线时要额外做的事（加环境变量、改 nginx、执行 SQL）一条一行写在这里，发布后会挪进 deploy/releases/ -->
- 「AI 模型」页的「暂停 AI」要 yado_ai 先上线（两台都执行迁移 `0019_ai_pause_changes.sql` 并部署 feat/ai-pause），再发管理端；yado_ai 没上线时这一块会显示出错，页面其他部分不受影响。
