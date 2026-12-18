// Cloudflare Cron Trigger：每 2 小時呼叫 GitHub API，手動執行一次「更新新聞」workflow。

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(dispatch(env));
  }
};

async function dispatch(env) {
  if (!env.NEWS_DISPATCH_TOKEN) throw new Error("尚未設定 NEWS_DISPATCH_TOKEN");

  const url = `https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/${env.WORKFLOW}/dispatches`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${env.NEWS_DISPATCH_TOKEN}`,
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "news-cron-worker"
    },
    // scheduled=true 讓 workflow 跳過每次都不必做的步驟（設定閱讀全文密碼）
    body: JSON.stringify({ ref: env.BRANCH, inputs: { scheduled: "true" } })
  });

  // 成功時 GitHub 回 204 No Content
  if (res.status !== 204) {
    throw new Error(`GitHub 回應 ${res.status}：${await res.text()}`);
  }
  console.log("已觸發更新新聞");
}
