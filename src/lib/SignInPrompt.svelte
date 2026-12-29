<script lang="ts">
  /**
   * 没登录这套服务器，或登录时还没申请这个后端的权限：一句说明加一个登录按钮。
   */
  import { signIn } from './auth';
  import { serverName, type ServerId } from './config';

  const { server }: { server: ServerId } = $props();

  const name = $derived(serverName(server));
</script>

<div class="empty sign-in">
  <p>要用{name}的管理员账号再登录一次才能看</p>
  <button class="btn btn-primary" type="button" onclick={() => void signIn(server)}>登录{name}</button>
</div>
